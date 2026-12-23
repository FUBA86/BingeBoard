/* 结算：看聊天里又演了什么，把讨论区往前推。
 * 顺序：判断更新 → 纯数字模拟（不花钱）→ 新帖 → 回我的帖子 → 私信 → 通知 */
import { ask, parseSlots } from '../llm.js';
import { SYSTEM, JUDGE_SYSTEM, judgePrompt, ratePrompt, dmPrompt, listPrompt, forumContext } from './prompts.js';
import { listSlotsIn, applyList, anySlot, pickResident, authorDesc } from './build.js';
import { genPage, genSubs, pages, PER } from './thread.js';
import { wiFresh } from './context.js';
import { int, real, chance, pick, weighted, poisson } from './rand.js';
import { acc, me, touch, bumpRank, dmWith } from '../store.js';

const ctx = () => SillyTavern.getContext();
const M = 60e3, H = 3600e3;
const MAX_NEW = 14, MAX_MINE = 3, MAX_DM = 3;

const plainText = s => String(s ?? '').replace(/\|\|/g, '').replace(/\[图:[^\]]*\]/g, '[图]').replace(/\*\*/g, '');

function notify(f, o) {
    f.notices.push({ id: `n${f.seq++}`, read: false, at: f.clock.now, ...o });
}

/* ---------- 一、这段剧情相当于播了几集 ---------- */
function parseJudge(text) {
    const out = { delta: 0, public: [], hot: [], chars: [] };
    for (const raw of String(text ?? '').split('\n')) {
        const line = raw.replace(/^[\s\-*#•]+/, '').trim();
        if (!line) continue;
        let m;
        if ((m = line.match(/^更新\s*[：:]\s*[+＋]?\s*(\d+)/))) out.delta = Math.min(10, Number(m[1]));
        else if ((m = line.match(/^公开\s*[：:]\s*(.+)$/))) out.public.push(m[1].replace(/^[「“"]|[」”"]$/g, '').trim());
        else if ((m = line.match(/^炸点\s*[：:]\s*(.+)$/))) out.hot.push(m[1].replace(/^[「“"]|[」”"]$/g, '').trim().slice(0, 16));
        else if ((m = line.match(/^新角色\s*[：:]\s*(.+)$/))) out.chars.push(m[1].trim().slice(0, 12));
    }
    return out;
}

/* ---------- 二、纯数字模拟：老帖涨回复、涨浏览 ---------- */
/* 别让末页只剩一楼（回复数刚好是 10/20/30 这种），多补一楼把那一页填起来 */
const snapPage = n => (n >= PER && (n + 1) % PER === 1 ? n + 1 : n);

function simulate(f, elapsed) {
    const now = f.clock.now;
    const hours = Math.min(72, Math.max(0, elapsed / H));
    const lively = Number(ctx().extensionSettings?.stforum?.gen?.lively ?? 1) || 1;
    let bumped = 0;
    for (const t of Object.values(f.threads)) {
        if (t.pinned) continue;
        const heat = Math.log2(t.replies + 2);
        const newReplies = Math.round(poisson(heat * hours * .06 * lively * (t.mine ? 2.2 : 1)));
        const fresh = Math.min(12, Math.max(0, newReplies));
        t.views += Math.round(fresh * real(12, 30) + hours * real(.5, 3));
        if (fresh > 0) {
            t.replies = snapPage(t.replies + fresh);
            const at = now - int(1, Math.max(2, Math.round(hours * 30))) * M;
            t.last = { at: Math.max(t.at + M, at), by: pickResident(f) ?? t.last.by };
            t.heat = Math.min(99, Math.round(Math.log2(t.replies + 1) * 14));
            bumped++;
        } else if (hours > 2) {
            t.heat = Math.max(1, Math.round(t.heat * .96));
        }
    }
    return bumped;
}

/* ---------- 三、新帖 ---------- */
async function newThreads(f, n, from, to, signal) {
    if (n <= 0) return 0;
    const slots = listSlotsIn(f, n, from, to);
    const existing = Object.values(f.threads).map(t => t.title).slice(-30);
    await ask({
        system: SYSTEM, context: forumContext(f), prompt: listPrompt(f, slots, existing),
        parse: anySlot, signal, onProgress: () => {}, retries: 1, role: 'thread',
    }).then(got => applyList(f, slots, got));
    for (const s of slots) {
        if (!s.tid) continue;
        const t = f.threads[s.tid];
        for (const c of t.chars ?? []) bumpRank(f, 'chars', c, int(1, 3));
        if (t.cp) bumpRank(f, 'cps', t.cp, int(1, 3));
        if ((t.tags ?? []).includes('二创')) bumpRank(f, 'fan', f.ranks.fan?.[int(0, Math.max(0, (f.ranks.fan?.length ?? 1) - 1))]?.name, int(0, 2));
    }
    return slots.filter(s => s.tid).length;
}

/* ---------- 四、有人回我的帖子 ---------- */
async function replyMine(f, signal) {
    const now = f.clock.now;
    const mine = Object.values(f.threads).filter(t => t.mine && !t.locked).sort((a, b) => b.last.at - a.last.at).slice(0, MAX_MINE);
    let total = 0;
    for (const t of mine) {
        const want = t.replies === 0 ? int(1, 4) : int(0, 4);
        if (!want) continue;
        t.replies = snapPage(t.replies + want);
        t.last = { at: now - int(1, 12) * M, by: pickResident(f) ?? t.last.by };
        if (t.seed) t.seed.brief = t.replies <= 3 ? '楼主刚发的帖子，前几楼来看' : '帖子聊开了，后面几楼在接话';
        const page = pages(t);
        try { await genPage(f, t.id, page, { signal, scope: 'page' }); } catch (e) { if (e?.name === 'AbortError') return total; console.warn('[stforum] 回帖失败', e); }
        notify(f, { type: 'reply', thread: t.id, from: t.last.by, text: `有人回复了你的帖子《${t.title}》` });
        total += want;
    }
    // 我回过的楼，也偶尔有人接
    const myPosts = Object.values(f.posts).filter(p => p.author === f.me && p.floor > 1 && p.text && p.thread && f.threads[p.thread]).slice(-4);
    for (const p of myPosts) {
        if (!chance(.45)) continue;
        p.subTotal += int(1, 2);
        try { await genSubs(f, p.id, { signal }); } catch (e) { if (e?.name === 'AbortError') return total; }
        total++;
    }
    return total;
}

/* ---------- 五、给用户刚发的东西打分，决定招不招私信 ---------- */
async function rate(f, signal) {
    const fresh = Object.values(f.threads).filter(t => t.mine && !t.rate && t.at <= f.clock.now).slice(-4);
    const posts = Object.values(f.posts).filter(p => p.author === f.me && p.floor > 1 && p.text && !p.rate && f.threads[p.thread]).slice(-4);
    const items = [
        ...fresh.map((t, i) => ({ i: i + 1, where: `帖子《${t.title}》（${f.profile.boards.find(b => b.id === t.board)?.name ?? ''}）`, text: plainText(f.posts[`${t.id}#1`]?.text ?? t.excerpt ?? t.title).slice(0, 300), t })),
        ...posts.map((p, i) => ({ i: fresh.length + i + 1, where: `回复《${f.threads[p.thread].title}》`, text: plainText(p.text).slice(0, 300), p })),
    ];
    if (!items.length) return [];
    let got;
    try {
        got = await ask({
            system: SYSTEM, context: forumContext(f), prompt: ratePrompt(me(f).name, items), signal, role: 'thread',
            parse: text => {
                const out = new Map();
                for (const raw of String(text ?? '').split('\n')) {
                    const m = raw.match(/^#\s*(\d+)\s*(.+)$/);
                    if (!m) continue;
                    const f2 = {};
                    for (const seg of m[2].split(/[｜|]/)) {
                        const kv = seg.split(/[：:]/);
                        if (kv.length >= 2) f2[kv[0].trim()] = kv.slice(1).join(':').trim();
                    }
                    out.set(m[1], f2);
                }
                if (!out.size) throw new Error('没有按格式打分');
                return out;
            },
        });
    } catch (e) { console.warn('[stforum] 打分失败', e); return []; }
    for (const it of items) {
        const v = got.get(String(it.i)) ?? {};
        if (it.t) { it.t.rate = v; it.t.need = Number(v['吸引'] ?? 0); }
        else it.p.rate = v;
    }
    return items;
}

/* ---------- 六、私信：求同人 / 求资源 / 对线 ---------- */
const WHY = { 求同人: 'fan', 求资源: 'res', 对线: 'beef' };

function whoWould(f, why, item) {
    const pool = Object.values(f.accounts).filter(a => ['reader', 'staff'].includes(a.kind));
    if (!pool.length) return null;
    if (why === 'fan') {
        const c = pool.filter(a => a.tier === 'creator' || a.tier === 'shipper' || /二创|同人|剪/.test(a.persona?.traits ?? ''));
        return pick(c.length ? c : pool);
    }
    if (why === 'beef') {
        const c = pool.filter(a => a.reader?.stance === 'con' || a.tier === 'critic' || /毒舌|反调|杠/.test(a.persona?.traits ?? ''));
        return pick(c.length ? c : pool);
    }
    return pick(pool);
}

async function makeDm(f, { from, why, about, signal }) {
    const a = acc(f, from);
    if (!a || !a.name) return false;
    const d = dmWith(f, from);
    const history = d.msgs.slice(-8).map(m => `${m.from === f.me ? me(f).name : a.name}：${plainText(m.text)}`).join('\n');
    const n = int(1, 3);
    let got;
    try {
        got = await ask({ system: SYSTEM, context: forumContext(f), prompt: dmPrompt({
            who: a.name, desc: [a.tier, a.persona?.traits, a.persona?.voice].filter(Boolean).join('，'), me: me(f).name,
            about, history, why, n,
        }), signal, role: 'thread', parse: text => { const s = parseSlots(text); if (!s.size) throw new Error('没写出来'); return s; } });
    } catch (e) { console.warn('[stforum] 私信失败', e); return false; }
    const texts = [...got.values()].map(x => plainText(x.text).trim()).filter(Boolean).slice(0, 3);
    if (!texts.length) return false;
    const t0 = f.clock.now - texts.length * int(20, 90) * 1000;
    texts.forEach((text, i) => d.msgs.push({ from, at: t0 + i * int(20, 90) * 1000, text, why }));
    d.unread = (d.unread ?? 0) + texts.length;
    notify(f, { type: 'dm', from, dm: d.id, text: `${a.name} 给你发了私信` });
    return true;
}

async function talk(f, items, signal) {
    let made = 0;
    for (const it of items) {
        if (made >= MAX_DM) break;
        const r = it.t?.rate ?? it.p?.rate ?? {};
        const kind = WHY[r['叫私信']];
        if (!kind) continue;
        const from = whoWould(f, kind, it);
        if (!from || !from.id) continue;
        const about = `${me(f).name} 在《${it.t?.title ?? f.threads[it.p.thread].title}》里说：${plainText(it.text).slice(0, 200)}`;
        if (await makeDm(f, { from: from.id, why: kind, about, signal })) made++;
    }
    return made;
}

/* ---------- 主流程 ---------- */
export async function updateForum(app) {
    const f = app.f;
    if (!f) return null;
    const signal = app.settleSignal?.();
    const now = Date.now();
    const since = f.gen.lastSettle ?? now - 6 * H;
    const elapsed = Math.max(0, now - since);
    const chat = ctx().chat ?? [];
    const seen = f.gen.chatSeen ?? Math.max(0, chat.length - 10);
    const msgs = chat.slice(seen).map(m => plainText(m.mes ?? '').trim()).filter(Boolean).slice(-40);

    let judged = { delta: 0, public: [], hot: [], chars: [] };
    let wiNew = '';
    try {
        const fresh = await wiFresh(f.gen.wi ?? null, f.gen.wiSnap);
        if (fresh.text) wiNew = fresh.text;
        if (fresh.snap) f.gen.wiSnap = fresh.snap;
    } catch { /* 没绑世界书 */ }

    if (msgs.length || wiNew) {
        try {
            const text = await ask({
                system: JUDGE_SYSTEM, prompt: judgePrompt(f, msgs.length ? msgs : ['（没有新对话，但设定有更新）'], wiNew),
                signal, role: 'thread', parse: t => { const r = parseJudge(t); if (!r.delta && !r.public.length && !r.hot.length) throw new Error('没有判断出更新'); return r; },
            });
            judged = text;
        } catch (e) { if (e?.name === 'AbortError') return null; console.warn('[stforum] 判断更新失败', e); }
    }

    f.clock.now = now;
    f.gen.lastSettle = now;
    f.gen.chatSeen = chat.length;

    // 更新：集数、公开剧情、热点
    if (judged.delta > 0) {
        const w = f.work;
        w.progressN += judged.delta;
        w.progressLabel = w.status === '完结' && f.ranks ? `第${w.progressN}集` : `第${w.progressN}集`;
        if (judged.delta >= 2 && chance(.15)) w.status = '完结';
        f.gen.hot = [...new Set([...judged.hot, ...(f.gen.hot ?? []).slice(0, 4)])].slice(0, 5);
        f.profile.hot = [...new Set([...judged.hot, ...(f.profile.hot ?? [])])].slice(0, 6);
        for (const p of judged.public) if (p) w.public = [...w.public, p].slice(-9);
        for (const c of judged.chars) {
            if (c && !f.ranks.chars.some(x => x.name === c)) f.ranks.chars.push({ name: c, score: int(40, 60), note: '新出场' });
        }
    }

    simulate(f, elapsed);

    const lively = Number(ctx().extensionSettings?.stforum?.gen?.lively ?? 1) || 1;
    let created = 0;
    if (judged.delta > 0) created = await newThreads(f, Math.min(MAX_NEW, Math.round((2 + judged.delta * 3) * lively)), now - Math.max(2 * H, elapsed * .8), now - 10 * M, signal).catch(e => { if (e?.name === 'AbortError') return 0; console.warn('[stforum] 新帖失败', e); return 0; });
    else if (chance(.3)) created = await newThreads(f, 1, now - 4 * H, now - 20 * M, signal).catch(() => 0);

    const replied = await replyMine(f, signal).catch(e => { if (e?.name === 'AbortError') return 0; console.warn('[stforum] 回帖失败', e); return 0; });
    const rated = await rate(f, signal).catch(() => []);
    const dms = await talk(f, rated, signal).catch(e => { console.warn('[stforum] 私信失败', e); return 0; });

    if (judged.delta > 0) {
        notify(f, { type: 'update', text: `《${f.work.title}》更新到 ${f.work.progressLabel}` });
    }
    touch();
    return { delta: judged.delta, public: judged.public, hot: judged.hot, created, replied, dms, wiNew: !!wiNew };
}

/* 兼容：外面（app）只知道要刷新一下 */
export const settle = updateForum;