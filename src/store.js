/* 每个聊天一份讨论区，存在聊天的 metadata 里：跟着聊天文件走，分支、导出都会带上 */
const ctx = () => SillyTavern.getContext();
const KEY = 'stforum';
const SCHEMA = 1;

const isCurrent = chatId => !!chatId && ctx().getCurrentChatId?.() === chatId;

export function forumOf(chatId) {
    if (!isCurrent(chatId)) return null;
    const f = ctx().chatMetadata?.[KEY];
    return f && f.schema === SCHEMA ? f : null;
}

export const hasForum = chatId => !!forumOf(chatId);

/* 写入：只有还停在同一个聊天时才写，免得生成途中切了聊天，把讨论区写进别的聊天 */
export function setForum(chatId, f) {
    if (!isCurrent(chatId)) return false;
    ctx().chatMetadata[KEY] = f;
    dirty = true;
    flush();
    return true;
}

export function clearForum(chatId) {
    if (!isCurrent(chatId)) return false;
    delete ctx().chatMetadata[KEY];
    dirty = true;
    flush();
    return true;
}

/* 建站进度：每走一步存一次，关掉页面、切走聊天后回来接着建。和讨论区分开存，旧的在新的建好之前不动 */
const JOB = 'stforum_build';
export const jobOf = chatId => (isCurrent(chatId) ? ctx().chatMetadata?.[JOB] ?? null : null);
export function saveJob(chatId, snap, now = false) {
    if (!isCurrent(chatId)) return false;
    ctx().chatMetadata[JOB] = snap;
    if (now) { dirty = false; ctx().saveMetadata(); } else { dirty = true; flush(); }
    return true;
}
export function clearJob(chatId) {
    if (!isCurrent(chatId) || !ctx().chatMetadata?.[JOB]) return false;
    delete ctx().chatMetadata[JOB];
    dirty = true;
    flush();
    return true;
}

let dirty = false;
export const touch = () => { dirty = true; };
export function flush() {
    if (!dirty) return;
    dirty = false;
    ctx().saveMetadataDebounced();
}

/* 查询 */
export const acc = (f, id) => f.accounts[id];
export const me = f => f.accounts[f.me];
export const board = (f, id) => f.profile.boards.find(b => b.id === id);
export const postsOf = (f, t) => t.floors.map(id => f.posts[id]);
export const opOf = (f, t) => f.posts[`${t.id}#1`] ?? null;
export const generated = t => Math.max(0, t.floors.length - 1);
export const lastFloor = t => t.replies + 1;

export function nameMap(f) {
    const m = new Map();
    for (const a of Object.values(f.accounts)) m.set(a.name, a.id);
    return m;
}

export function unread(f) {
    const n = f.notices.filter(x => !x.read).length;
    const d = Object.values(f.dms).reduce((s, x) => s + (x.unread || 0), 0);
    return { notices: n, dms: d, total: n + d };
}

export const daysSinceJoin = f => (f.clock.now - me(f).joined) / 86400e3;

/* 讨论区的钟就是现实时间：同一秒里连发两条也分得开先后 */
export function syncClock(f) {
    const t = Date.now();
    if (f?.clock) {
        if (t - f.clock.now > 1000) f.clock.now = t;
        touch();
    }
    return f?.clock?.now ?? t;
}
export const startClock = () => {};
export const stopClock = () => {};

export const tick = f => {
    const t = Date.now();
    f.clock.now = t > f.clock.now + 1000 ? t : f.clock.now + 1000;
    return f.clock.now;
};
const uid = (f, p) => `${p}${f.seq++}`;

export function createThread(f, { board: b, title, text, tags = [], spoiler = false, poll = null, chars = [], cp = null }) {
    const now = tick(f);
    const id = uid(f, 'u');
    const op = { id: `${id}#1`, thread: id, floor: 1, author: f.me, at: now, text, likes: 0, liked: false, subs: [], subTotal: 0 };
    f.posts[op.id] = op;
    f.threads[id] = {
        id, board: b, title, author: f.me, at: now, tags, pinned: 0, digest: false, locked: false, spoiler: !!spoiler, poll,
        views: 1, replies: 0, likes: 0, heat: 0, last: { at: now, by: f.me }, excerpt: '', floors: [op.id], favorited: false, mine: true, chars, cp,
        seed: { brief: String(text ?? '').replace(/\s+/g, ' ').slice(0, 80), len: 'opMid' },
    };
    me(f).stats.threads++;
    return id;
}

export function replyThread(f, tid, text, quote = null) {
    const t = f.threads[tid];
    const now = tick(f);
    const floor = t.replies + 2;
    const id = `${tid}#${floor}`;
    f.posts[id] = { id, thread: tid, floor, author: f.me, at: now, text, likes: 0, liked: false, deleted: null, hidden: false, quote, replyTo: null, subs: [], subTotal: 0 };
    t.floors.push(id);
    t.replies++;
    t.last = { at: now, by: f.me };
    me(f).stats.posts++;
    return id;
}

export function replySub(f, pid, text, to = null) {
    const p = f.posts[pid];
    const now = tick(f);
    p.subs.push({ id: `${pid}.${p.subs.length + 1}`, author: f.me, at: now, text, to, likes: 0, liked: false, mine: true });
    p.subTotal++;
    f.threads[p.thread].last = { at: now, by: f.me };
    me(f).stats.posts++;
}

export function toggleLike(f, pid) {
    touch();
    const p = f.posts[pid];
    if (!p) return;
    p.liked = !p.liked;
    p.likes += p.liked ? 1 : -1;
}

export function vote(f, tid, i) {
    touch();
    const poll = f.threads[tid]?.poll;
    if (!poll || poll.voted !== null) return;
    poll.voted = i;
    poll.options[i].votes++;
}

export function toggleFavorite(f, tid) {
    touch();
    const t = f.threads[tid];
    t.favorited = !t.favorited;
}

export function toggleFollow(f, aid) {
    touch();
    const a = f.accounts[aid];
    a.followed = !a.followed;
}

export function dmWith(f, aid) {
    let d = Object.values(f.dms).find(x => x.with === aid);
    if (!d) {
        touch();
        const id = uid(f, 'dm');
        d = f.dms[id] = { id, with: aid, unread: 0, msgs: [] };
    }
    return d;
}

export function sendDm(f, did, text) {
    const d = f.dms[did];
    d.msgs.push({ from: f.me, at: tick(f), text });
}

export function readDm(f, did) {
    touch();
    if (f.dms[did]) f.dms[did].unread = 0;
}

export function readNotices(f, types) {
    touch();
    for (const n of f.notices) if (types.includes(n.type)) n.read = true;
}

export function updateMe(f, patch) {
    touch();
    Object.assign(me(f), patch);
}

export function updateProfile(f, patch) {
    touch();
    Object.assign(f.profile, patch);
}

export function statsOf(f, a) {
    if (!a || a.id !== f.me) return a?.stats ?? { threads: 0, posts: 0, likes: 0 };
    let threads = 0, posts = 0, likes = 0;
    for (const t of Object.values(f.threads)) if (t.author === f.me) threads++;
    for (const p of Object.values(f.posts)) {
        if (p.author === f.me && !p.deleted) {
            likes += p.likes ?? 0;
            if (p.floor > 1 && !p.hidden) posts++;
        }
        for (const s of p.subs) if (s.author === f.me) { posts++; likes += s.likes ?? 0; }
    }
    return { threads, posts, likes };
}

/* 热度：回复越多越热，两天没人回就凉下去 */
const H = 3600e3;
export const heatOf = (t, now) => {
    const hrs = (now - t.last.at) / H;
    return Math.min(99, Math.round(Math.log2(t.replies + 1) * 14 * Math.max(.15, 1 - hrs / 48))) + (t.fire ? 20 : 0);
};

/* 排序与筛选 */
export function listThreads(f, { board: b = 'all', sort = 'reply' } = {}) {
    const every = Object.values(f.threads);
    const inBoard = b === 'all' ? every : every.filter(t => t.board === b);
    // 全站置顶到处都显示，版块置顶只在本版块显示
    const pinned = every.filter(t => t.pinned === 2 || (t.pinned === 1 && b !== 'all' && t.board === b))
        .sort((x, y) => y.pinned - x.pinned || y.at - x.at);
    let rest = inBoard.filter(t => !pinned.includes(t));
    if (sort === 'digest') rest = rest.filter(t => t.digest);
    const key = { reply: t => t.last.at, new: t => t.at, hot: t => t.heat * 1e13 + t.last.at, digest: t => t.last.at, mine: t => (t.mine ? 1 : 0) * 1e13 + t.last.at }[sort] ?? (t => t.last.at);
    rest.sort((x, y) => key(y) - key(x));
    return { pinned, rest };
}

export function search(f, q) {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const hits = [];
    for (const t of Object.values(f.threads)) {
        const op = opOf(f, t);
        const hay = `${t.title} ${t.excerpt} ${op?.text ?? ''} ${(t.chars ?? []).join(' ')}`.toLowerCase();
        if (words.every(w => hay.includes(w))) hits.push({ t, inTitle: words.some(w => t.title.toLowerCase().includes(w)) });
    }
    return hits.sort((a, b) => b.inTitle - a.inTitle || b.t.last.at - a.t.last.at).map(h => h.t);
}

/* 榜单：角色 / CP / 二创，分数由代码加减（和用户发的帖子也有关系） */
export function bumpRank(f, kind, name, d) {
    const list = f.ranks?.[kind];
    if (!list || !name) return;
    const hit = list.find(x => x.name === name || x.name.includes(name) || name.includes(x.name));
    if (!hit) return;
    hit.score = Math.max(0, Math.round((hit.score ?? 0) + d));
    list.sort((a, b) => b.score - a.score);
}