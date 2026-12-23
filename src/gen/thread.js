/* 帖子内容：点进哪页生成哪页。谁在第几楼、写多长、回谁，都是代码先排好，模型只写字 */
import { ask, parseSlots } from '../llm.js';
import { SYSTEM, forumContext, pagePrompt, subsPrompt, smallThreadsPrompt, lenText } from './prompts.js';
import { int, chance, pick, weighted, sampleTime, defaultName, latinName } from './rand.js';
import { acc, postsOf, opOf, touch } from '../store.js';

export const PER = 10;                                   // 一页几楼
const BATCH = 20;                                        // 一次最多写几楼（两页一起写，翻页不再花请求）
const LEN_W = [['one', 18], ['short', 42], ['mid', 30], ['long', 10]];

/* 按字数截断（按字符算，中文一个字算一个） */
const cut = (s, n) => [...String(s ?? '').trim()].slice(0, n).join('');

/* ---------- 小工具 ---------- */
const busy = new Set();
const failed = new Set();

/* 一页的范围：第 1 到 10 楼是第 1 页 */
export function pageRange(t, page) {
    page = Math.max(1, Math.min(page, pages(t)));
    return { page, from: (page - 1) * PER + 1, to: page * PER };
}
export const pages = t => Math.max(1, Math.ceil((t.replies + 1) / PER));

/* 一次请求的范围：以 20 楼为一块。点进第 1 页就把前 20 楼一起写了，
 * 第 2 页白翻不再花请求；页数多的大帖也只在跳进新的一块时才写一次 */
export function batchRange(t, page) {
    const { from } = pageRange(t, page);
    const start = Math.floor((from - 1) / BATCH) * BATCH + 1;
    return { from: start, to: Math.min(start + BATCH - 1, t.replies + 1) };
}

const postOf = (f, t, n) => f.posts[`${t.id}#${n}`];

function missingIn(f, t, from, to) {
    const out = [];
    for (let n = from; n <= Math.min(to, t.replies + 1); n++) {
        const p = postOf(f, t, n);
        if (n === 1) { if (!p?.text) out.push(1); }
        else if (!p || !p.text) out.push(n);
    }
    return out;
}

/* 这一页缺哪些floor：没生成的、或者生成了但没内容的 */
export function missingOn(f, t, page) {
    const { from, to } = pageRange(t, page);
    return missingIn(f, t, from, to);
}

/* 这次该补哪些floor：scope=page 只补当前页，batch 补这一整块（默认） */
export function targetsOn(f, t, page, scope = 'batch') {
    const r = scope === 'page' ? pageRange(t, page) : batchRange(t, page);
    return missingIn(f, t, r.from, r.to);
}

/* ---------- 去重 ----------
 * 模型最容易出的两种毛病：把上一楼的话换个说法再说一遍、或者几句通用废话来回用。
 * 这里把「标点空格全去掉」再比：一样、互相包含、或者二元组重合度太高，都算重复 */
const norm = s => String(s ?? '').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();
const grams = s => {
    const o = new Set();
    for (let i = 0; i < s.length - 1; i++) o.add(s.slice(i, i + 2));
    return o;
};
const overlap = (A, B) => {
    if (!A.size || !B.size) return 0;
    let n = 0;
    for (const x of A) if (B.has(x)) n++;
    return n / Math.min(A.size, B.size);
};
export function tooClose(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    if (a.length < 6 || b.length < 6) return false;        // 很短的话只认完全一样
    if (a.includes(b) || b.includes(a)) return true;
    return overlap(grams(a), grams(b)) > .72;
}

/* 帖子里已经写过的文字（用来查重） */
function corpusOf(f, t) {
    const out = [];
    for (const id of t.floors) {
        const p = f.posts[id];
        if (p?.text) out.push(norm(plainText(p.text)));
    }
    return out;
}
const isDup = (n, corpus) => corpus.some(c => tooClose(n, c));

const mention = a => a?.name ?? '';

/* ---------- 排楼层 ---------- */
/* 一页的布局：存在的楼 + 缺口。views 里按这个渲染，生成时也按这个补 */
export function layout(f, t, r) {
    if (r.op) {
        const mine = postsOf(f, t).filter(p => p.author === t.author && p.text);
        return { items: [{ k: 'post', p: mine[0] ?? postOf(f, t, 1) }], page: 1, pages: 1, op: true };
    }
    const { page, from, to } = pageRange(t, r.page);
    const top = Math.min(to, t.replies + 1);
    const items = [];
    let gapFrom = 0;
    for (let n = from; n <= top; n++) {
        const p = postOf(f, t, n);
        if (p?.text && !p.hidden) {
            if (gapFrom) { items.push({ k: 'gap', from: gapFrom, to: n - 1 }); gapFrom = 0; }
            items.push({ k: 'post', p });
        } else if (!gapFrom) gapFrom = n;
    }
    if (gapFrom) items.push({ k: 'gap', from: gapFrom, to: top });
    return { items, page, pages: pages(t) };
}

/* 楼层的作者：常驻的人按活跃度，偶尔是路人；楼主也会在楼里回 */
function floorAuthor(f, t, i = 0) {
    const r = Math.random();
    const po = f.gen.official;
    const pool = Object.values(f.accounts).filter(a => a.kind === 'reader' || a.kind === 'staff');
    if (po && r < .055) return po;
    if (r < .16 || !pool.length) return passer(f, t);
    return weighted(pool, a => Math.sqrt((a.stats?.posts ?? 0) + 10) * (a.tier === 'admin' ? .2 : 1)).id;
}

function passer(f, t) {
    // 只有用户自己看到的路人楼层，名字随后就定，不保存太多
    const id = `p${f.seq++}`;
    const name = chance(.3) ? defaultName(f.profile.name) : latinName();
    f.accounts[id] = {
        id, name, kind: 'passer', level: int(1, 3), title: '', verified: false, banned: false,
        avatar: chance(.55) ? null : { bg: '#4a5568', text: name[0].toUpperCase() },
        signature: '', joined: f.clock.now - int(1, 120) * 86400e3, stats: { threads: 0, posts: int(1, 40), likes: int(0, 30) },
        followed: false, persona: { voice: '', traits: pick(['路人，随口一说', '路过的', '爱杠一句的路人', '热心人', '围观']), active: '' },
        tier: null, reader: { progress: int(1, Math.max(1, f.work.progressN)), ship: null, stance: 'neutral', theory: '', since: 1 },
    };
    return id;
}

function castDesc(a) {
    if (!a) return '';
    const bits = [a.tier === 'admin' ? '吧主' : a.tier === 'mod' ? '小吧主' : a.kind === 'official' ? '剧方官微' : a.kind === 'passer' ? '路人' : null];
    if (a.persona?.traits) bits.push(a.persona.traits);
    if (a.persona?.voice) bits.push(`说话${a.persona.voice}`);
    if (a.reader?.ship) bits.push(`磕${a.reader.ship}`);
    if (a.reader?.stance === 'con') bits.push('唱衰的');
    if (a.reader?.theory) bits.push(`坚持认为：${a.reader.theory}`);
    return bits.filter(Boolean).join('，');
}

/* 楼层的相对时间：从发帖时间到最近一次回复，均匀往前排 */
function timesFor(f, t, ns) {
    const from = t.at + 60e3, to = Math.max(from + 60e3, t.last.at);
    const arr = ns.map(() => sampleTime(from, to)).sort((a, b) => a - b);
    return arr;
}

/* ---------- 排楼层 ----------
 * 谁在第几楼、写多长、接谁的话，这里定好；模型只管写字。
 * 接话优先接「这一批里的上一楼」，这样同一次请求写出来的 20 楼是一条连贯的对话，不是 20 段各说各的 */
function planFloors(f, t, ns, round = 0) {
    const times = timesFor(f, t, ns);
    const slots = [];
    const castMap = new Map();
    const lastId = t.floors.at(-1);
    const lastP = lastId ? f.posts[lastId] : null;
    const lastA = lastP ? acc(f, lastP.author) : null;
    for (let k = 0; k < ns.length; k++) {
        const n = ns[k];
        const isOp = n === 1;
        const a = isOp ? acc(f, t.author) : (chance(.12) ? acc(f, t.author) : acc(f, floorAuthor(f, t, k)));
        if (!a) continue;
        castMap.set(a.id, a);
        const prev = slots.at(-1);
        let rel = '', replyTo = null;
        if (!isOp) {
            if (prev && prev.author !== a.id && chance(.6)) {
                rel = `回复 ${prev.name}`;
                replyTo = prev.name;
            } else if (lastA && lastA.id !== a.id && chance(.45)) {
                rel = `回复 ${lastA.name}「${cut(plainText(lastP.text), 26)}」`;
                replyTo = lastA.name;
            }
        }
        slots.push({
            key: String(n), name: mention(a), who: `${mention(a)}${a.id === t.author ? '（楼主）' : ''}`,
            at: times[k], len: isOp ? lenText(t.seed?.len ?? 'opMid') : lenText(weighted(LEN_W)[0]),
            rel, author: a.id, lenKey: isOp ? (t.seed?.len ?? 'opMid') : 'normal', replyTo,
        });
    }
    // 前面几楼的原文：只给最近的，省 token
    const recent = t.floors.slice(-6).map(id => f.posts[id]).filter(p => p?.text);
    const before = recent.map(p => `${acc(f, p.author)?.name}：${cut(plainText(p.text), 60)}`).join('\n');
    const avoid = recent.slice(-8).map(p => cut(plainText(p.text), 40));
    const plan = {
        world: null,
        brief: t.seed?.brief ?? '',
        before,
        avoid,
        retry: round > 0,
        cast: [...castMap.values()].map(a => ({ label: mention(a), desc: `${a.id === t.author ? '楼主。' : ''}${castDesc(a)}` })),
        slots: slots.map(s => ({ key: s.key, who: s.who, len: s.len, rel: s.rel })),
    };
    return { slots, plan };
}

/* ---------- 生成一块 ---------- */
export async function genPage(f, tid, page, { signal, onProgress, scope = 'batch' } = {}) {
    const t = f.threads[tid];
    if (!t) return false;
    let todo = targetsOn(f, t, page, scope);
    if (!todo.length) return true;
    const range = batchRange(t, page);
    const key = `${tid}:${scope === 'page' ? `p${page}` : `b${range.from}`}`;
    if (busy.has(key)) return false;
    busy.add(key);
    try {
        let wrote = 0;
        // 第一遍写完查重；有重复/空的就把这几楼再要一次（第二遍不再拦，免得楼永远空着）
        for (let round = 0; round < 2 && todo.length; round++) {
            const { slots, plan } = planFloors(f, t, todo, round);
            if (!slots.length) break;
            const got = await ask({
                system: SYSTEM, context: forumContext(f), prompt: pagePrompt(f, t, plan), signal, onProgress, parse: parseSlots, role: 'thread',
            });
            const res = applyFloors(f, t, slots, got, { allowDup: round > 0 });
            wrote += res.ok;
            todo = [...res.dup, ...res.empty].sort((a, b) => a - b);
        }
        if (!wrote) throw new Error('没有按格式写');
        if (scope === 'batch') trimTail(f, t);   // 有几楼实在写不出来就把帖子截到最后一个写好的楼，不留空洞
        touched(f, t);
        return true;
    } catch (e) {
        if (e?.name === 'AbortError') return false;
        failed.add(`${tid}:${page}`);
        console.error('[stforum] 生成楼层失败', e);
        throw e;
    } finally {
        busy.delete(key);
    }
}

function plainText(s) {
    return String(s ?? '').replace(/\|\|/g, '').replace(/\[图:[^\]]*\]/g, '').replace(/\*\*/g, '');
}

/* 末尾没写出来的楼：直接把帖子截到最后一个写好的楼。
 * 本意是「一次写 20 楼」——万一模型有几楼怎么都写重复了，也不能留一排空洞让后面每次都请求 */
function trimTail(f, t) {
    let top = 1;
    for (let n = 2; n <= t.replies + 1; n++) {
        if (f.posts[`${t.id}#${n}`]?.text) top = n;
    }
    if (top - 1 >= t.replies) return;
    t.replies = top - 1;
    t.floors = t.floors.filter(id => (Number(id.split('#')[1]) || 0) <= top);
    if (t.seed) {
        t.seed.total = t.replies + 1;
        if (t.seed.last) {
            const lastP = f.posts[t.floors.at(-1)];
            if (lastP) t.last = { ...t.last, at: Math.max(t.at + 60e3, lastP.at) };
        }
    }
}

/* 写进帖子。返回写了几个、哪几楼重复、哪几楼是空的 */
function applyFloors(f, t, slots, got, { allowDup = false } = {}) {
    const corpus = corpusOf(f, t);
    const dup = [], empty = [];
    let ok = 0;
    for (const s of slots) {
        const v = got.get(s.key) ?? got.get(s.key.replace(/^0+/, ''));
        const text = cut(String(v?.text ?? '').trim(), 2000);
        const n = Number(s.key);
        if (!text) { empty.push(n); continue; }
        const normed = norm(plainText(text));
        const dupe = isDup(normed, corpus);
        if (dupe && !allowDup) { dup.push(n); continue; }
        // 第二轮还是和已有的撞车：换成一句没人用过的水帖短句，总比空着一楼好
        let use = text;
        if (dupe) {
            const filler = pick((f.profile.phrases ?? []).filter(x => x && !isDup(norm(x), corpus)));
            if (!filler) { empty.push(n); continue; }
            use = filler;
        }
        corpus.push(norm(plainText(use)));
        const p = f.posts[`${t.id}#${n}`] ?? (f.posts[`${t.id}#${n}`] = {
            id: `${t.id}#${n}`, thread: t.id, floor: n, author: s.author, at: s.at, text: '', likes: 0, liked: false,
            quote: null, replyTo: s.replyTo, subs: [], subTotal: 0, deleted: null, hidden: false,
        });
        p.author = s.author;
        p.text = use;
        p.at = s.at;
        p.replyTo = p.replyTo ?? s.replyTo;
        p.likes ||= Math.round(Math.pow(n, .6) * Math.random() * 3);
        if (!t.floors.includes(p.id)) t.floors.push(p.id);
        ok++;
    }
    t.floors.sort((a, b) => Number(a.split('#')[1]) - Number(b.split('#')[1]));
    const op = f.posts[`${t.id}#1`];
    if (op?.text && !t.excerpt) t.excerpt = plainText(op.text).slice(0, 100);
    return { ok, dup, empty };
}

function touched(f, t) {
    t.views += int(1, 6);
    t.heat = Math.min(99, Math.round(Math.log2(t.replies + 1) * 14 * Math.max(.15, 1 - (f.clock.now - t.last.at) / 48 / 3600e3)));
    touch();
}

/* ---------- 楼中楼 ---------- */
export function subsState(f, p, r) {
    const subs = p.subs ?? [];
    const limit = r.expandSubs?.has?.(p.id) ? 99 : 3;
    const shown = subs.slice(0, limit);
    return { shown, folded: Math.max(0, subs.length - shown.length), missing: Math.max(0, (p.subTotal ?? 0) - subs.length), open: limit > 3 };
}

const SUBS_LEN = [['one', 80], ['one', 40], ['short', 35]];

export async function genSubs(f, pid, { signal, onProgress } = {}) {
    const p = f.posts[pid];
    if (!p) return false;
    const t = f.threads[p.thread];
    const miss = [];
    const want = Math.min(p.subTotal ?? 0, 8);
    for (let i = p.subs.length + 1; i <= want; i++) miss.push(i);
    if (!miss.length) return true;
    if (busy.has(pid)) return false;
    busy.add(pid);
    try {
        const cast = new Map();
        const slots = [];
        const from = p.at + 60e3, to = Math.max(from + 60e3, t.last.at);
        const times = miss.map(() => sampleTime(from, to)).sort((a, b) => a - b);
        miss.forEach((i, k) => {
            const pool = Object.values(f.accounts).filter(x => ['reader', 'staff'].includes(x.kind));
            const a = chance(.3) ? acc(f, t.author) : (pool.length ? acc(f, pick(pool).id) : acc(f, p.author));
            if (!a) return;
            cast.set(a.id, a);
            const toA = p.subs.length && chance(.45) ? p.subs.at(-1) : null;
            const toName = toA ? acc(f, toA.author)?.name : null;
            slots.push({ key: `${p.floor}.${i}`, who: mention(a), len: lenText(weighted(SUBS_LEN)[0]), at: times[k], author: a.id, rel: toName ? `回复 ${toName}` : '', to: toName ?? p.author });
        });
        const plan = {
            op: plainText(opOf(f, t)?.text ?? t.excerpt ?? '').slice(0, 300),
            floor: plainText(p.text).slice(0, 400),
            before: p.subs.slice(-4).map(s => `${acc(f, s.author)?.name}：${plainText(s.text)}`).join('\n'),
            cast: [...cast.values()].map(a => ({ label: mention(a), desc: castDesc(a) })),
            slots: slots.map(s => ({ key: s.key, who: s.who, len: s.len, rel: s.rel })),
        };
        const got = await ask({ system: SYSTEM, context: forumContext(f), prompt: subsPrompt(f, t, p, plan), signal, onProgress, parse: parseSlots, role: 'thread' });
        for (const s of slots) {
            const v = got.get(s.key) ?? got.get(s.key.split('.')[1]);
            if (!v?.text?.trim()) continue;
            p.subs.push({ id: `${pid}.${p.subs.length + 1}`, author: s.author, at: s.at, text: cut(v.text.trim(), 300), to: s.to, likes: int(0, 6), liked: false });
        }
        touch();
        return true;
    } finally {
        busy.delete(pid);
    }
}

/* ---------- 建站时把小帖一起写完 ----------
 * 回复不超过 3 条的帖子，建站时就写完楼层（几个小帖合成一次请求）。
 * 好处：点进去立刻有内容、不用再花一次请求，也不会出现「第 1 页 5 条、第 2 页 1 条」 */
export async function genSmall(f, ids, { signal, onProgress } = {}) {
    const picks = ids.map(id => f.threads[id]).filter(t => t && t.replies <= 3 && t.floors.length <= 1);
    if (!picks.length) return 0;
    const items = [];
    for (const t of picks) {
        const hasOp = !!f.posts[`${t.id}#1`]?.text;
        const first = hasOp ? 2 : 1;
        const from = t.at + 60e3, to = Math.max(from + 120e3, t.last?.at ?? from);
        const times = sampleTimes(from, to, t.replies + 1);
        const ns = [];
        for (let n = first; n <= t.replies + 1; n++) {
            const isOp = n === 1;
            const a = isOp ? acc(f, t.author) : (chance(.15) ? acc(f, t.author) : acc(f, floorAuthor(f, t, n)));
            if (!a) continue;
            ns.push({
                n, a, isOp, at: times[n - 1],
                len: isOp ? lenText(t.seed?.len ?? 'opMid') : lenText(weighted(LEN_W)[0]),
            });
        }
        if (!ns.length) continue;
        items.push({ i: items.length + 1, t, ns });
    }
    if (!items.length) return 0;
    const plan = items.map(it => {
        const cast = new Map();
        for (const s of it.ns) cast.set(s.a.id, s.a);
        return {
            i: it.i,
            title: it.t.title,
            board: f.profile.boards.find(b => b.id === it.t.board)?.name ?? '',
            brief: it.t.seed?.brief ?? '',
            excerpt: it.t.excerpt ?? '',
            op: mention(acc(f, it.t.author)),
            spoiler: !!it.t.spoiler,
            cast: [...cast.values()].map(a => ({ label: mention(a), desc: `${a.id === it.t.author ? '楼主。' : ''}${castDesc(a)}` })),
            slots: it.ns.map(s => ({ key: `${it.i}.${s.n}`, who: `${mention(s.a)}${s.a.id === it.t.author ? '（楼主）' : ''}`, len: s.len })),
        };
    });
    const got = await ask({
        system: SYSTEM, context: forumContext(f), prompt: smallThreadsPrompt(f, plan), signal, onProgress, parse: parseSlots, role: 'thread',
    });
    let wrote = 0;
    for (const it of items) {
        const t = it.t;
        const corpus = corpusOf(f, t);
        for (const s of it.ns) {
            const v = got.get(`${it.i}.${s.n}`);
            const text = cut(String(v?.text ?? '').trim(), 2000);
            if (!text) continue;
            const normed = norm(plainText(text));
            let use = text;
            if (isDup(normed, corpus)) {
                use = pick((f.profile.phrases ?? []).filter(x => x && !isDup(norm(x), corpus))) ?? '';
                if (!use) continue;
            }
            corpus.push(norm(plainText(use)));
            const p = f.posts[`${t.id}#${s.n}`] ?? (f.posts[`${t.id}#${s.n}`] = {
                id: `${t.id}#${s.n}`, thread: t.id, floor: s.n, author: s.a.id, at: s.at, text: '', likes: 0, liked: false,
                quote: null, replyTo: null, subs: [], subTotal: 0, deleted: null, hidden: false,
            });
            p.author = s.a.id;
            p.text = use;
            p.at = s.at;
            p.likes ||= Math.round(Math.pow(s.n, .6) * Math.random() * 3);
            if (!t.floors.includes(p.id)) t.floors.push(p.id);
            wrote++;
        }
        t.floors.sort((a, b) => Number(a.split('#')[1]) - Number(b.split('#')[1]));
        const op = f.posts[`${t.id}#1`];
        if (op?.text && !t.excerpt) t.excerpt = plainText(op.text).slice(0, 100);
    }
    touch();
    return wrote;
}

function sampleTimes(from, to, n) {
    if (n <= 1) return [from];
    return Array.from({ length: n }, (_, i) => Math.round(from + (to - from) * (i / (n - 1))));
}

/* ---------- 预生成首页 ---------- */
const prefetch = { running: false, epoch: 0, done: new Set() };

export async function prefetchHome(app, n = 6) {
    const f = app.f;
    if (!f || prefetch.running) return;
    prefetch.running = true;
    const list = Object.values(f.threads).filter(t => !t.pinned && t.replies >= 0).sort((a, b) => b.heat - a.heat).slice(0, n);
    for (const t of list) {
        if (prefetch.epoch !== app.epoch) break;
        if (!missingOn(f, t, 1).length) continue;
        // 首页只要「点进去第一屏有东西」，不顺手写满 20 楼（那是点进帖子时才做的事）
        try { await genPage(f, t.id, 1, { scope: 'page' }); prefetch.done.add(t.id); } catch { /* 预生成失败不打扰 */ }
        app.rerender?.();
    }
    prefetch.running = false;
}

export function resetPrefetch() {
    prefetch.done.clear();
}

/* 讨论区整体清空重新生成时的计数 */
export function clearBusy() {
    busy.clear();
    failed.clear();
}