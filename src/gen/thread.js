/* 帖子内容：点进哪页生成哪页。谁在第几楼、写多长、回谁，都是代码先排好，模型只写字 */
import { ask, parseSlots } from '../llm.js';
import { SYSTEM, forumContext, pagePrompt, subsPrompt, lenText } from './prompts.js';
import { int, chance, pick, weighted, sampleTime, defaultName, latinName } from './rand.js';
import { acc, postsOf, opOf, touch } from '../store.js';

export const PER = 10;                                   // 一页几楼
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
const postOf = (f, t, n) => f.posts[`${t.id}#${n}`];

/* 这一页缺哪些floor：没生成的、或者生成了但没内容的 */
export function missingOn(f, t, page) {
    const { from, to } = pageRange(t, page);
    const out = [];
    for (let n = from; n <= Math.min(to, t.replies + 1); n++) {
        const p = postOf(f, t, n);
        if (n === 1) { if (!p?.text) out.push(1); }
        else if (!p || !p.text) out.push(n);
    }
    return out;
}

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

/* ---------- 生成一页 ---------- */
export async function genPage(f, tid, page, { signal, onProgress } = {}) {
    const t = f.threads[tid];
    if (!t) return false;
    const miss = missingOn(f, t, page);
    if (!miss.length) return true;
    if (busy.has(`${tid}:${page}`)) return false;
    busy.add(`${tid}:${page}`);
    try {
        const now = f.clock.now;
        const times = timesFor(f, t, miss);
        const slots = [];
        const castMap = new Map();
        const used = [];
        for (let k = 0; k < miss.length; k++) {
            const n = miss[k];
            const isOp = n === 1;
            const a = isOp ? acc(f, t.author) : (chance(.12) ? acc(f, t.author) : acc(f, floorAuthor(f, t, k)));
            if (!a) continue;
            castMap.set(a.id, a);
            used.push(a.id);
            const len = isOp ? lenText(t.seed?.len ?? 'opMid') : lenText(weighted(LEN_W)[0]);
            const prev = n > 1 && chance(.22) ? postOf(f, t, Math.max(2, n - int(1, 4))) : null;
            const prevA = prev ? acc(f, prev.author) : null;
            slots.push({
                key: String(n), who: `${mention(a)}${a.id === t.author ? '（楼主）' : ''}`, at: times[k], len,
                rel: prevA && prevA.id !== a.id ? `回复 ${prevA.name}` : '', author: a.id, lenKey: isOp ? (t.seed?.len ?? 'opMid') : 'normal',
                replyTo: prevA && prevA.id !== a.id ? prevA.name : null,
            });
        }
        // 前面几楼的原文：只给最近的，省 token
        const before = t.floors.slice(-6).map(id => f.posts[id]).filter(p => p?.text).map(p => `${acc(f, p.author)?.name}：${cut(plainText(p.text), 60)}`).join('\n');
        const plan = {
            world: null,
            brief: t.seed?.brief ?? '',
            before,
            cast: [...castMap.values()].map(a => ({ label: mention(a), desc: `${a.id === t.author ? '楼主。' : ''}${castDesc(a)}` })),
            slots: slots.map(s => ({ key: s.key, who: s.who, len: s.len, rel: s.rel })),
        };
        const got = await ask({
            system: SYSTEM, context: forumContext(f), prompt: pagePrompt(f, t, plan), signal, onProgress, parse: parseSlots, role: 'thread',
        });
        applyFloors(f, t, slots, got);
        if (!got.size) throw new Error('没有按格式写');
        touched(f, t);
        return true;
    } catch (e) {
        if (e?.name === 'AbortError') return false;
        failed.add(`${tid}:${page}`);
        console.error('[stforum] 生成楼层失败', e);
        throw e;
    } finally {
        busy.delete(`${tid}:${page}`);
    }
}

function plainText(s) {
    return String(s ?? '').replace(/\|\|/g, '').replace(/\[图:[^\]]*\]/g, '').replace(/\*\*/g, '');
}

function applyFloors(f, t, slots, got) {
    for (const s of slots) {
        const v = got.get(s.key) ?? got.get(s.key.replace(/^0+/, ''));
        if (!v) continue;
        const text = cut(v.text.trim(), 2000);
        if (!text) continue;
        const n = Number(s.key);
        const p = f.posts[`${t.id}#${n}`] ?? (f.posts[`${t.id}#${n}`] = {
            id: `${t.id}#${n}`, thread: t.id, floor: n, author: s.author, at: s.at, text: '', likes: 0, liked: false,
            quote: null, replyTo: s.replyTo, subs: [], subTotal: 0, deleted: null, hidden: false,
        });
        p.author = s.author;
        p.text = text;
        p.at = s.at;
        p.replyTo = p.replyTo ?? s.replyTo;
        p.likes ||= Math.round(Math.pow(n, .6) * Math.random() * 3);
        if (!t.floors.includes(p.id)) t.floors.push(p.id);
    }
    t.floors.sort((a, b) => Number(a.split('#')[1]) - Number(b.split('#')[1]));
    const op = f.posts[`${t.id}#1`];
    if (op?.text && !t.excerpt) t.excerpt = plainText(op.text).slice(0, 100);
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
        try { await genPage(f, t.id, 1); prefetch.done.add(t.id); } catch { /* 预生成失败不打扰 */ }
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