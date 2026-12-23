/* 建站：读资料 → 这部剧与讨论区 → 常驻观众 → 帖子列表。每一步失败都可以从这一步重试 */
import { ask, parseJson, parseSlots, parseFields } from '../llm.js';
import { SYSTEM, setupPrompt, setupParts, castPrompt, listPrompt, forumContext } from './prompts.js';
import { HABITS, AGES, ONLINE, TOPICS } from './corpus.js';
import { gather, wiFresh } from './context.js';
import { genSmall, PER } from './thread.js';
import { R, int, real, chance, pick, weighted, shuffle, lognormal, sampleTime, defaultName, latinName, nameStyle, avatarFor, levelOf } from './rand.js';

const M = 60e3, D = 86400e3, Y = 365 * D;
const LIST_BATCH = 15, LIST_TOTAL = 30;

export const STEPS = [
    ['read', '读取资料'],
    ['setup', '这部剧与讨论区'],
    ['cast', '常驻观众'],
    ['list', '帖子列表'],
];

/* ---------- 工具 ---------- */
const str = (v, n = 200) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const arr = v => (Array.isArray(v) ? v : []);
const uid = (f, p) => `${p}${f.seq++}`;
const dayStart = ms => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };

/* ---------- 一、这部剧与讨论区 ---------- */
const COLORS = ['#1677ff', '#389e0d', '#722ed1', '#d46b08', '#08979c', '#c41d7f', '#d48806', '#1d39c4', '#d4380d', '#7cb305'];
const KIND_ICON = { chat: 'comments', plot: 'film', char: 'user', cp: 'heart', meta: 'magnifying-glass', fan: 'palette', rant: 'triangle-exclamation', water: 'mug-hot' };
const KIND_ID = { chat: 'chat', plot: 'plot', char: 'char', cp: 'cp', meta: 'meta', fan: 'fan', rant: 'rant', water: 'water' };

function makeForum(s, hint, { wi = null, strict = false } = {}) {
    const kinds = Object.keys(KIND_ID);
    const now = Date.now();
    const scale = ['small', 'medium', 'large'].includes(s.scale) ? s.scale : 'medium';
    const members = scale === 'small' ? int(800, 3000) : scale === 'large' ? int(30000, 150000) : int(4000, 16000);
    const years = Math.min(12, Math.max(.3, Number(s.foundedYearsAgo) || real(.5, 3)));
    const founded = dayStart(now - years * Y);

    const used = new Set(['announce']);
    const colors = shuffle(COLORS);
    let boards = arr(s.boards).filter(b => b && str(b.name) && !/公告|站务|吧务/.test(b.name)).slice(0, 6).map((b, i) => {
        const kind = kinds.includes(b.kind) ? b.kind : 'chat';
        let id = KIND_ID[kind], n = 2;
        while (used.has(id)) id = `${KIND_ID[kind]}${n++}`;
        used.add(id);
        const traffic = Math.min(5, Math.max(1, Math.round(Number(b.traffic) || 3)));
        return { id, kind, name: str(b.name, 10), desc: str(b.desc, 40), traffic, color: colors[i % colors.length], mods: [] };
    });
    if (!boards.length) boards = [{ id: 'chat', kind: 'chat', name: '综合区', desc: '什么都能聊', traffic: 4, color: COLORS[0], mods: [] }];
    for (const b of boards) {
        b.icon = KIND_ICON[b.kind] ?? 'comments';
        const threads = Math.round(members * b.traffic * real(.008, .03));
        b.stats = { threads, posts: Math.round(threads * real(10, 26)), today: Math.round(b.traffic * Math.sqrt(members) * real(.05, .18)) };
    }
    const announce = { id: 'announce', kind: 'announce', name: '公告与版规', desc: '吧务公告、版规', icon: 'bullhorn', color: '#cf1322', staffOnly: true, mods: [], traffic: 0,
        stats: { threads: int(6, 30), posts: int(50, 300), today: 0 } };
    boards.unshift(announce);

    const name = str(s.name, 10) || '讨论区';
    const sum = k => boards.reduce((x, b) => x + b.stats[k], 0);
    const w = s.work && typeof s.work === 'object' ? s.work : {};
    const progressN = Math.max(1, Math.round(Number(w.progressN) || 1));
    const work = {
        title: str(w.title, 12) || '这部剧',
        type: str(w.type, 6) || '电视剧',
        platform: str(w.platform, 20),
        status: ['连载', '完结'].includes(w.status) ? w.status : '连载',
        progressLabel: str(w.progressLabel, 12) || `第${progressN}集`,
        progressN,
        truth: str(w.truth, 400),
        public: arr(w.public).map(x => str(x, 80)).filter(Boolean).slice(0, 8),
    };
    const rank = (list, n, base) => arr(list).filter(x => x && str(x.name)).slice(0, n).map((x, i) => ({
        name: str(x.name, 16), note: str(x.note, 40), score: Math.round(base - i * real(4, 9) + real(-2, 2)),
    })).sort((a, b) => b.score - a.score);

    return {
        schema: 1,
        work,
        profile: {
            name, sub: str(s.sub, 8), slogan: str(s.slogan, 24), logo: str(s.logo, 2) || name.slice(0, 1), domain: str(s.domain, 40).replace(/^https?:\/\//, ''),
            accent: '#3451b2', carrier: '互联网讨论区', founded,
            stats: { members, threads: sum('threads'), today: sum('today'), online: Math.round(members * real(.006, .02)) },
            boards,
            hot: arr(s.hot).map(x => str(x, 16)).filter(Boolean).slice(0, 6),
            memes: arr(s.memes).filter(m => m && str(m.text)).slice(0, 5).map(m => ({ text: str(m.text, 16), note: str(m.note, 40) })),
            names: { char: '角色榜', cp: 'CP榜', fan: '二创榜' },
        },
        gen: {
            world: str(s.world, 300), tone: str(s.tone, 10) || '都市情感', voice: str(s.voice, 200),
            rules: arr(s.rules).map(x => str(x, 60)).filter(Boolean).slice(0, 6),
            topics: [...new Set(arr(s.topics).map(x => str(x, 16)).filter(Boolean))].slice(0, 40),
            phrases: arr(s.phrases).map(x => str(x, 12)).filter(Boolean).slice(0, 20),
            hint: hint ?? '', strict: !!strict && !!hint?.trim(),
            wi, built: Date.now(), version: 2,
            meName: str(s.me?.name, 16), meNewbie: s.me?.newbie !== false,
        },
        ranks: { chars: rank(s.ranks?.chars, 8, 92), cps: rank(s.ranks?.cps, 5, 78), fan: rank(s.ranks?.fan, 5, 66) },
        clock: { now },
        me: 'me',
        accounts: {}, threads: {}, posts: {}, dms: {}, notices: [],
        seq: 1,
    };
}

function checkSetup(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('应该是一个对象');
    if (!str(v.name)) throw new Error('缺少 name');
    if (!v.work || !str(v.work.title)) throw new Error('缺少 work.title');
    if (!arr(v.boards).length) throw new Error('缺少 boards');
    return v;
}

/* ---------- 二、常驻观众 ----------
 * 名额、立场、说话习惯在代码里先定好，账号先建出来（名字待定），
 * 这样帖子列表不用等起名就能同时写；起名回来后再填上。 */
export const FLAVORS = [
    '话痨，一有更新就刷屏', '毒舌，但说得准', '理性分析，爱列可能性', '护角色，见不得别人骂',
    '接梗快，爱玩梗', '爱唱反调，什么都要杠一句', '潜水为主，偶尔冒泡', '一激动就打感叹号',
    '可爱向，爱用颜文字', '学生，作息混乱，半夜追剧', '考据党，记性好，爱截图', '神神秘秘，说自己有内部消息',
    '疲惫打工人，追剧靠倍速', '老观众，爱提"当年第一集"', '纯吃瓜，爱起哄', '刚入坑，问题特别多',
    '谨慎派，总提醒别人别剧透', '爱炫耀自己看得早', '佛系，什么都"随缘"', '较真，爱纠错集数',
    '嘴硬心软，边骂边追', '只看脸，演技不重要',
];
const VOICES = ['话少，一两句', '爱写长段', '句子里全是省略号', '句尾带"吧""啊"'];

function castSlots(f) {
    const p = f.profile;
    const small = p.stats.members < 3000;
    const busy = p.boards.filter(b => b.kind !== 'announce').sort((a, b) => b.traffic - a.traffic);
    const slots = [{ tier: 'admin', role: '吧主' }];
    for (const b of busy.slice(0, small ? 1 : 2)) slots.push({ tier: 'mod', role: '小吧主', board: b.name, boardId: b.id });
    for (let i = 0; i < (small ? 2 : 3); i++) slots.push({ tier: 'veteran', role: '老观众（从第一集追到现在）' });
    for (let i = 0; i < (small ? 1 : 2); i++) slots.push({ tier: 'critic', role: '考据党（爱截图、记伏笔）' });
    for (let i = 0; i < (small ? 1 : 2); i++) slots.push({ tier: 'shipper', role: 'CP 粉（站固定的一对）' });
    for (let i = 0; i < (small ? 2 : 3); i++) slots.push({ tier: 'casual', role: '普通观众（下班看两集）' });
    slots.push({ tier: 'creator', role: '二创作者（画图 / 剪视频 / 写文）' });
    for (let i = 0; i < (small ? 1 : 2); i++) slots.push({ tier: 'newbie', role: '新观众（刚入坑）' });
    const flavors = shuffle(FLAVORS), habits = shuffle(HABITS);
    slots.forEach((s, i) => {
        s.i = i + 1;
        s.flavor = s.tier === 'admin' ? pick(['话少，按规矩办事', '随和，但该删就删', '很少露面，一露面就是公告']) : flavors[i % flavors.length];
        s.voice = `${s.tier === 'admin' ? pick(VOICES) : habits[i % habits.length]}；${pick(AGES)}；常在${pick(ONLINE)}`;
        s.style = nameStyle();
    });
    return slots;
}

export function account(f, id, o) {
    return {
        id, name: o.name, kind: o.kind, level: o.level ?? 1, title: o.title ?? '', verified: !!o.verified, banned: false,
        avatar: o.avatar === undefined ? avatarFor(o.name) : o.avatar, signature: o.sig ?? '', joined: o.joined,
        stats: o.stats ?? { threads: 0, posts: 0, likes: 0 }, followed: false,
        persona: o.persona ?? null, tier: o.tier ?? null,
        reader: o.reader ?? { progress: 1, ship: null, stance: 'neutral', theory: '', since: 1 },
    };
}

const LEVEL_MIN = { admin: 10, mod: 9, veteran: 7, critic: 7, shipper: 6, creator: 5, casual: 4, newbie: 1 };

function statsFor(tier, f) {
    const now = f.clock.now, founded = f.profile.founded;
    const age = Math.max(30 * D, now - founded);
    const joinedWithin = (lo, hi) => Math.max(founded + int(0, 20) * D, now - real(lo, hi));
    const r = {
        admin: () => ({ posts: int(500, 2200), joined: founded }),
        mod: () => ({ posts: int(1200, 5000), joined: founded + real(.05, .5) * age }),
        veteran: () => ({ posts: int(900, 4000), joined: joinedWithin(.8 * Y, 3 * Y) }),
        critic: () => ({ posts: int(300, 1500), joined: joinedWithin(180 * D, 2 * Y), likeX: real(1.5, 5) }),
        shipper: () => ({ posts: int(600, 3000), joined: joinedWithin(180 * D, 2 * Y), likeX: real(1, 4) }),
        creator: () => ({ posts: int(100, 800), joined: joinedWithin(120 * D, 2 * Y), likeX: real(2, 8) }),
        casual: () => ({ posts: int(30, 400), joined: joinedWithin(60 * D, 1.2 * Y) }),
        newbie: () => ({ posts: int(1, 25), joined: now - real(1 * D, 20 * D) }),
    };
    return r[tier] ?? r.casual;
}

function readerFor(f, slot) {
    const w = f.work, top = Math.max(1, w.progressN);
    const progress = slot.tier === 'newbie' ? int(1, Math.max(1, Math.min(3, top))) : chance(.15) ? top : int(Math.max(1, top - 4), top);
    const cp = f.ranks?.cps?.[0];
    const ship = slot.tier === 'shipper' ? (f.ranks?.cps ? pick(f.ranks.cps).name : null) : chance(.35) && cp ? pick(f.ranks.cps).name : null;
    return { progress, ship, stance: chance(.3) ? 'pro' : chance(.25) ? 'con' : 'neutral', theory: '', since: Math.max(1, progress - int(0, 6)) };
}

/* 先把常驻账号建出来：名字待定 */
function seedCast(f, slots) {
    const p = f.profile, now = f.clock.now;
    for (const s of slots) {
        const st = statsFor(s.tier, f)();
        const posts = st.posts;
        const id = uid(f, 'a');
        let title = '', titleKind;
        if (s.tier === 'admin') { title = '吧主'; titleKind = 'staff'; }
        if (s.tier === 'mod') { title = '小吧主'; titleKind = 'staff'; }
        if (s.tier === 'newbie' && now - st.joined < 15 * D) { title = '新人'; titleKind = 'new'; }
        if (s.tier === 'creator') { title = '二创'; titleKind = 'plain'; }
        f.accounts[id] = account(f, id, {
            name: null, kind: ['admin', 'mod'].includes(s.tier) ? 'staff' : 'reader', tier: s.tier, title, titleKind,
            level: Math.max(LEVEL_MIN[s.tier] ?? 1, levelOf(posts)), joined: st.joined, avatar: null,
            stats: { threads: Math.max(s.tier === 'newbie' ? 1 : 0, Math.round(posts * real(.01, .05))), posts, likes: Math.round(posts * (st.likeX ?? real(.3, 2))) },
            persona: { voice: s.voice, traits: s.flavor, active: '' },
            reader: readerFor(f, s),
        });
        f.accounts[id].pending = true;
        if (s.boardId) p.boards.find(b => b.id === s.boardId)?.mods.push(id);
        s.id = id;
    }
    const admin = slots[0].id;
    p.boards.find(b => b.id === 'announce').mods.push(admin);
    for (const b of p.boards) if (!b.mods.length) b.mods.push(slots.find(s => s.tier === 'mod')?.id ?? admin);

    const sysId = uid(f, 's');
    f.accounts[sysId] = account(f, sysId, { name: `${p.name}小助手`, kind: 'system', level: 0, title: '系统', avatar: { bg: '#537ec5', text: '', icon: 'robot' }, joined: p.founded });
    f.gen.system = sysId;

    // 剧方官微：发物料、预告、声明，说话一本正经
    const offId = uid(f, 'o');
    f.accounts[offId] = account(f, offId, {
        name: `《${f.work.title}》官微`, kind: 'official', level: 0, verified: true, title: '官方', titleKind: 'verified',
        avatar: { bg: '#1f4e8c', text: '', icon: 'shield-halved' }, joined: Math.max(p.founded, now - real(.2, 1) * Y),
        stats: { threads: int(4, 15), posts: int(8, 40), likes: int(300, 2000) },
        persona: { voice: '官方口吻，措辞严谨，偶尔卖个萌', traits: '剧方官方账号，发预告、花絮、定档、声明', active: '工作日白天' },
        reader: { progress: f.work.progressN, ship: null, stance: 'neutral', theory: '', since: 1 },
    });
    f.gen.official = offId;
}

/* 起名结果填回账号；没写到的先留着，下一轮补 */
function applyCast(f, slots, got) {
    const names = new Set(Object.values(f.accounts).map(a => a.name).filter(Boolean));
    const uniq = n => {
        let x = n, k = 2;
        if (Object.values(f.accounts).some(a => a.name === x)) x = latinName();
        while (names.has(x)) x = `${n}${k++}`;
        names.add(x);
        return x;
    };
    const KEYS = ['网名', '身份', '签名', '头衔', '看法'];
    for (const s of slots) {
        const slot = got.get(String(s.i));
        if (!slot) continue;
        const v = parseFields(slot.name ? `${slot.name}：${slot.text}` : slot.text, KEYS);
        if (!str(v['网名'])) continue;
        const a = f.accounts[s.id];
        const name = uniq(!['admin'].includes(s.tier) && chance(.05) ? defaultName(f.profile.name) : str(v['网名'], 16));
        a.name = name;
        a.avatar = avatarFor(name);
        a.signature = str(v['签名'], 40).replace(/^[（(]?(空|无|留空)[)）]?$/, '');
        const title = str(v['头衔'], 8).replace(/^[（(]?(空|无|留空)[)）]?$/, '');
        if (['admin', 'mod'].includes(s.tier) && title && !/吧主/.test(title)) a.title = title;
        a.persona.traits = [s.flavor, str(v['身份'], 120)].filter(Boolean).join('；');
        a.reader.theory = str(v['看法'], 60);
        delete a.pending;
        s.done = true;
    }
}

function settleCast(f, slots) {
    for (const s of slots) {
        if (s.done) continue;
        const a = f.accounts[s.id];
        if (!a?.pending) continue;
        a.name = defaultName(f.profile.name);
        delete a.pending;
    }
    const newbie = f.gen.meNewbie;
    const names = new Set(Object.values(f.accounts).map(a => a.name));
    const now = f.clock.now;
    const meName = !newbie && f.gen.meName && !names.has(f.gen.meName) ? f.gen.meName : defaultName(f.profile.name);
    f.accounts.me ??= account(f, 'me', {
        name: meName, kind: 'user', level: newbie ? 1 : int(3, 5), title: newbie ? '新人' : '', titleKind: newbie ? 'new' : undefined, avatar: null,
        joined: newbie ? now - real(1 * D, 3 * D) : now - real(60 * D, 300 * D),
        stats: { threads: 0, posts: 0, likes: 0 },
        reader: { progress: f.work.progressN, ship: null, stance: 'neutral', theory: '', since: Math.max(1, f.work.progressN - 2) },
    });
}

/* ---------- 三、帖子列表 ---------- */
const THREAD_KINDS = {
    chat: [['闲聊', 4], ['更新感想', 3], ['提问', 2], ['玩梗', 3], ['热点', 2]],
    plot: [['更新感想', 5], ['剧情猜测', 4], ['细节考据', 3], ['吐槽', 2], ['投票', 2]],
    char: [['角色楼', 4], ['人物分析', 3], ['演员讨论', 2], ['吐槽', 2], ['投票', 1]],
    cp: [['CP安利', 4], ['CP分析', 3], ['拉踩', 2], ['求同好', 2]],
    meta: [['长文分析', 4], ['设定考据', 3], ['原著对比', 2], ['剧情猜测', 2]],
    fan: [['二创分享', 5], ['同人图', 2], ['剪辑', 2], ['求粮', 2]],
    rant: [['避雷', 4], ['弃剧', 3], ['骂编剧', 3], ['劝退', 2]],
    water: [['水帖', 5], ['打卡', 3], ['玩梗', 3], ['提问', 2]],
};
const KIND_TAG = { 避雷: '避雷', 弃剧: '弃剧', 长文分析: '长文', 设定考据: '考据', CP安利: '安利', 二创分享: '二创', 求粮: '求粮', 投票: '投票', 更新感想: '更新', 剧情猜测: '猜测' };
const REPLY_X = { 更新感想: 1.5, 剧情猜测: 1.3, 投票: 1.4, 角色楼: 1.6, CP安利: 1.2, 拉踩: 1.8, 避雷: 1.3, 弃剧: 1.2, 骂编剧: 1.4, 长文分析: .8, 二创分享: 1.1, 求粮: .7, 水帖: .8, 打卡: .6, 提问: .9, 闲聊: 1, 玩梗: 1.2, 热点: 1.6 };
const TITLE_STYLES = [['口语陈述', 5], ['问句', 3], ['带情绪，比如？？？或！', 2.5], ['很短，6字以内', 2], ['长标题，20字以上', 1.5], ['开头带【】或[]', 1], ['一句吐槽', 1.5], ['标题党', .8]];
const OP_LEN = { 投票: 'opShort', 水帖: 'opShort', 打卡: 'opShort', 玩梗: 'opShort', 更新感想: 'opMid', 剧情猜测: 'opMid', 吐槽: 'opMid', 避雷: 'opMid', 弃剧: 'opMid', 长文分析: 'opLong', 设定考据: 'opLong', 人物分析: 'opLong', CP分析: 'opMid', CP安利: 'opMid', 二创分享: 'opMid', 求粮: 'opShort', 提问: 'opShort', 闲聊: 'opShort', 热点: 'opMid' };

const activity = a => Math.sqrt((a.stats?.posts ?? 0) + 10) * ({ admin: .15, mod: .35, newbie: .8, creator: .6 }[a.tier] ?? 1);

export function passer(f, { named = null } = {}) {
    const id = uid(f, 'p');
    const name = named ?? (chance(.2) ? defaultName(f.profile.name) : latinName());
    const now = f.clock.now;
    const lvl = weighted([[1, 6], [2, 3], [3, 2], [4, 1]])[0];
    f.accounts[id] = account(f, id, {
        name, kind: 'passer', level: lvl, joined: now - (lvl === 1 ? real(1 * D, 60 * D) : real(30 * D, 700 * D)),
        avatar: /用户_/.test(name) ? null : avatarFor(name, .45), stats: { threads: 1, posts: int(lvl * 8, lvl * 90), likes: int(0, lvl * 40) },
        persona: { voice: '', traits: pick(['路人，随口一说', '路过看热闹的', '爱抬杠的路人', '热心路人', '潜水很久难得冒泡', '刚注册的', '只看不说，偶尔插一句']), active: '' },
        reader: { progress: int(1, Math.max(1, f.work.progressN)), ship: null, stance: 'neutral', theory: '', since: 1 },
    });
    return id;
}

export function pickResident(f, filter = () => true) {
    const pool = Object.values(f.accounts).filter(a => (a.kind === 'reader' || a.kind === 'staff') && filter(a));
    return pool.length ? weighted(pool, activity).id : null;
}

/* 作者的描述不用网名（可能还没起好），用立场和性格 */
export const authorDesc = a => `${a.name ?? '常驻观众'}（${[a.name ? TIER_WORD[a.tier] : '', a.alias && `外号「${a.alias}」`, a.persona?.traits?.split('；')[0], a.persona?.voice?.split('；')[0], a.reader?.ship && `磕 ${a.reader.ship}`, a.reader?.stance === 'con' ? '唱衰的' : ''].filter(Boolean).join('，')}）`;
const TIER_WORD = { admin: '吧主', mod: '小吧主', veteran: '老观众', critic: '考据党', shipper: 'CP粉', creator: '二创作者', casual: '普通观众', newbie: '新观众' };

/* 话题种子：一个讨论区里不重复地发下去 */
function topicSeed(f, used) {
    const own = f.gen.topics ?? [];
    const list = own.length ? own : TOPICS;
    const pool = list.filter(x => !used.has(x));
    const t = pick(pool.length ? pool : list);
    used.add(t);
    return t;
}

function listSlots(f, n, startI, seeds) {
    const p = f.profile, now = f.clock.now, w = f.work;
    const boards = p.boards.filter(b => b.kind !== 'announce');
    const slots = [];
    for (let k = 0; k < n; k++) {
        const b = weighted(boards, x => x.traffic);
        const kind = weighted(THREAD_KINDS[b.kind] ?? THREAD_KINDS.chat)[0];
        let author, desc, newName = null;
        const r = R();
        if (r < .34) {
            if (chance(.5)) { newName = nameStyle(); author = null; desc = `新用户（网名风格：${newName}）`; }
            else { author = passer(f); desc = f.accounts[author].name; }
        } else {
            author = pickResident(f) ?? passer(f);
            desc = authorDesc(f.accounts[author]);
        }
        // 剧透：只在剧情类版块、而且已经播了不止一集的时候
        const spoiler = w.progressN > 1 && chance({ plot: .45, char: .25, cp: .2, meta: .15, chat: .1, fan: .05, rant: .1, water: .02 }[b.kind] ?? .05);
        const chars = f.ranks?.chars?.length && chance(.55) ? [pick(f.ranks.chars).name, ...(chance(.3) ? [pick(f.ranks.chars).name] : [])] : [];
        const cp = (b.kind === 'cp' || chance(.12)) && f.ranks?.cps?.length ? pick(f.ranks.cps).name : null;
        const ageMs = Math.min(20 * D, Math.max(40 * M, lognormal(Math.log(1.6 * D), 1)));
        let at = sampleTime(dayStart(now - ageMs), now - 5 * M);
        if (at > now - 20 * M) at = now - int(20, 300) * M;
        let replies = chance(.12) ? 0 : Math.round(lognormal(1.6, 1.1) * (REPLY_X[kind] ?? 1) * Math.min(1.6, .7 + (now - at) / (3 * D)));
        replies = Math.min(600, replies);
        replies = snapReplies(replies);
        let last = { at, by: author };
        if (replies > 0) {
            const lastAgo = Math.min(now - at - M, lognormal(Math.log(replies > 40 ? 30 * M : 2 * H), 1.3));
            last = { at: Math.max(at + 2 * M, now - Math.max(M, lastAgo)), by: chance(.55) ? pickResident(f) : passer(f) };
        }
        const views = replies ? Math.round(replies * real(15, 45) + int(15, 150)) : int(4, 60);
        const topic = ['投票', '打卡', '水帖'].includes(kind) || chance(.2) ? null : `话题:${topicSeed(f, seeds)}`;
        slots.push({
            i: startI + k, board: b.id, boardName: b.name, kind, tags: KIND_TAG[kind] ? [KIND_TAG[kind]] : [], author, authorDesc: desc, newName,
            at, replies, last, views, likes: Math.round(views * real(.004, .03)), titleStyle: weighted(TITLE_STYLES)[0], topic, spoiler, chars, cp,
        });
    }
    return slots;
}

/* 别让末页只剩一楼：回复数正好落在 10/20/30（含 1 楼楼主就是 11/21/31 条）时减一，
 * 免得为了看一条回复白翻一页、白花一次请求 */
function snapReplies(n) {
    return n >= PER && (n + 1) % PER === 1 ? n - 1 : n;
}

/* 热点和炸点分给回复多的帖子（覆盖掉话题种子） */
function assignTopics(f, slots, usedTopics) {
    const p = f.profile;
    const hot = (p.hot ?? []).filter(h => !usedTopics.has(h));
    const byReplies = [...slots].filter(s => ['chat', 'plot', 'char', 'meta'].includes((f.profile.boards.find(b => b.id === s.board) ?? {}).kind)).sort((a, b) => b.replies - a.replies);
    const pool = shuffle(byReplies.slice(0, 8));
    for (const h of hot.slice(0, 2)) {
        const s = pool.shift();
        if (!s) break;
        s.topic = `热点：${h}`;
        usedTopics.add(h);
        if (s.replies < 20) s.replies += int(15, 60);
    }
}

const LIST_KEYS = ['标题', '开头', '网名', '选项'];

const titleKey = t => t.replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();

export function applyList(f, slots, got) {
    let made = 0;
    const seen = new Set(Object.values(f.threads).map(t => titleKey(t.title)));
    for (const s of slots) {
        if (s.done) continue;
        const slot = got.get(String(s.i));
        if (!slot) continue;
        const v = parseFields(slot.name ? `${slot.name}：${slot.text}` : slot.text, LIST_KEYS);
        const title = str(v['标题'], 60).replace(/^["“「]|["”」]$/g, '');
        if (!title) continue;
        if (seen.has(titleKey(title))) { s.done = true; continue; }
        seen.add(titleKey(title));
        let author = s.author;
        if (!author) {
            const want = str(v['网名'], 16).replace(/^[@＠]/, '');
            const taken = want && Object.values(f.accounts).some(a => a.name === want);
            author = passer(f, { named: want && !taken ? want : null });
        }
        const id = uid(f, 't');
        const poll = s.kind === '投票'
            ? { q: title.slice(0, 30), options: str(v['选项'], 60).split(/[｜|]/).map(x => x.trim()).filter(Boolean).slice(0, 4).map(text => ({ text, votes: int(3, 120) })), voted: null }
            : null;
        const t = {
            id, board: s.board, title, author, at: s.at, tags: s.tags, pinned: 0, digest: s.replies > 60 && chance(.25), locked: false,
            spoiler: !!s.spoiler, poll, views: s.views, replies: snapReplies(s.replies), likes: s.likes, heat: 0, last: { ...s.last, by: s.last.by ?? author }, excerpt: str(v['开头'], 120),
            floors: [], favorited: false, chars: s.chars ?? [], cp: s.cp ?? null,
            seed: { kind: s.kind, brief: s.topic ?? '', len: OP_LEN[s.kind] ?? 'opMid', total: s.replies + 1, last: null },
        };
        if (s.replies === 0) t.last = { at: s.at, by: author };
        t.seed.last = { ...t.last };
        f.threads[id] = t;
        s.done = true;
        s.tid = id;
        made++;
    }
    return made;
}

/* 至少写出一个才算这次调用有效；没写到的留给下一轮补 */
export const anySlot = text => {
    const got = parseSlots(text);
    if (!got.size) throw new Error('一个都没写出来');
    return got;
};

/* 一次要完；被截断就只为缺的那几条再要一次，最多补三轮 */
export async function fill(slots, call, apply, rounds = 4) {
    for (let r = 0; r < rounds; r++) {
        const todo = slots.filter(s => !s.done);
        if (!todo.length) return;
        const got = await call(todo, r);
        const before = todo.length;
        apply(got);
        if (slots.filter(s => !s.done).length === before) throw new Error('这一轮一条都没写成，可能是格式不对');
    }
    if (slots.some(s => !s.done)) throw new Error(`还有 ${slots.filter(s => !s.done).length} 条没写出来`);
}

/* 热度（和 store.heatOf 一致，避免循环引用这里算一次） */
const H = 3600e3;
export function heatOf(t, now) {
    const hrs = (now - t.last.at) / H;
    return Math.min(99, Math.round(Math.log2(t.replies + 1) * 14 * Math.max(.15, 1 - hrs / 48)));
}

/* 结算时的新帖：用建站的名额逻辑，再把发帖时间挪进这段时间里 */
export function listSlotsIn(f, n, from, to) {
    const slots = listSlots(f, n, 1, new Set());
    for (const s of slots) {
        s.at = sampleTime(from, to);
        const age = to - s.at;
        s.replies = snapReplies(chance(.25) ? 0 : Math.min(200, Math.round(lognormal(1.2, .9) * (REPLY_X[s.kind] ?? 1) * Math.min(1, age / D))));
        s.last = s.replies ? { at: sampleTime(Math.min(to, s.at + 2 * M), to), by: chance(.6) ? pickResident(f) : passer(f) } : { at: s.at, by: s.author };
        s.views = s.replies ? Math.round(s.replies * real(15, 45) + int(10, 80)) : int(2, 40);
        s.likes = Math.round(s.views * real(.004, .03));
    }
    return slots;
}

function finish(f) {
    const p = f.profile, now = f.clock.now;
    const rules = f.gen.rules?.length ? f.gen.rules : ['标题里别写关键剧情，剧透请标【剧透】', '不许骂演员、不许人身攻击', '二创注明出处，转载要授权'];
    const staff = Object.values(f.accounts).filter(a => a.kind === 'staff');
    const admin = staff.find(a => a.tier === 'admin') ?? staff[0];
    const rulesAt = Math.max(p.founded, now - int(20, 200) * D);
    f.threads.rules = {
        id: 'rules', board: 'announce', title: `【必读】${p.name}版规`, author: admin.id, at: rulesAt, tags: [], pinned: 2, digest: false, locked: true,
        spoiler: false, poll: null, views: Math.round(p.stats.members * real(.8, 2.5)), replies: 0, likes: Math.round(p.stats.members * real(.03, .1)), heat: 10,
        last: { at: rulesAt, by: admin.id }, excerpt: '', floors: [], favorited: false, chars: [], cp: null,
        seed: { kind: '版规', brief: `吧主发的版规。要点：${rules.join('；')}。语气像真的吧主，顺带说一句最近有人剧透被删帖。`, len: 'opMid', total: 1, last: { at: rulesAt, by: admin.id } },
    };
    f.notices.push({ id: 'n1', type: 'system', at: f.accounts.me.joined + 2 * M, from: f.gen.system, post: null, thread: 'rules', text: `欢迎来到${p.name}。发帖前先看版规，标题别剧透。`, read: false });
    for (const t of Object.values(f.threads)) {
        if (t.pinned) continue;
        t.heat = heatOf(t, now);
    }
    for (const a of Object.values(f.accounts)) delete a.pending;
}

/* ---------- 流程 ----------
 * 读资料 → 这部剧与讨论区 → 常驻观众和帖子列表同时写 */
export function newJob(chatId, { hint = '', src = {}, auto = false, strict = false, sums = null } = {}) {
    return { chatId, hint, src, auto, strict, step: 0, status: 'idle', error: '', detail: '', sub: '', data: sums ? { sums: { ...sums } } : {}, started: 0, parts: {} };
}

export const snapshot = job => ({ v: 1, hint: job.hint, src: job.src, auto: !!job.auto, strict: !!job.strict, step: job.step, status: job.status, error: job.error, detail: job.detail, parts: job.parts, data: job.data });

export function revive(chatId, s) {
    const job = newJob(chatId, { hint: s.hint ?? '', src: s.src ?? {}, auto: !!s.auto, strict: !!s.strict });
    Object.assign(job, { step: s.step ?? 0, status: s.status === 'error' ? 'error' : 'paused', error: s.error ?? '', detail: s.detail ?? '', parts: { ...(s.parts ?? {}) }, data: s.data ?? {} });
    for (const [k, v] of Object.entries(job.parts)) if (v === 'run') job.parts[k] = 'wait';
    return job;
}

export async function runJob(job, { onUpdate = () => {}, signal } = {}) {
    job.status = 'running';
    job.error = '';
    job.detail = '';
    job.started = Date.now();
    onUpdate();
    const d = job.data;
    const onProgress = (n, think) => { job.chars = n; job.think = think; };
    try {
        if (job.step === 0) {
            job.chars = 0;
            d.src = await gather(job.src, { signal, cache: d.sums ??= {}, onProgress, onSub: x => { job.sub = x; job.chars = 0; onUpdate(); } });
            job.step = 1;
            onUpdate();
        }
        if (job.step === 1) {
            job.chars = 0;
            const sp = setupParts(d.src, job.hint, job.strict);
            d.setup = await ask({ system: SYSTEM, world: sp.world, prompt: sp.task, parse: t => checkSetup(parseJson(t)), signal, onProgress });
            const f = makeForum(d.setup, job.hint, { wi: job.src?.wi ?? null, strict: !!job.strict });
            // 世界书快照：之后结算时比，新出来的才算新剧情
            try { f.gen.wiSnap = (await wiFresh(f.gen.wi, null)).snap; } catch { /* 第一次结算时再记 */ }
            const wiSum = Object.fromEntries(Object.entries(d.sums ?? {}).filter(([k]) => k.startsWith('wi:')));
            if (Object.keys(wiSum).length) f.gen.wiSum = wiSum;
            d.castSlots = castSlots(f);
            seedCast(f, d.castSlots);
            d.chars = [];
            d.listSlots = [];
            const seeds = new Set();
            const used = new Set();
            for (let b = 0; b < LIST_TOTAL / LIST_BATCH; b++) {
                const slots = listSlots(f, LIST_BATCH, b * LIST_BATCH + 1, seeds);
                assignTopics(f, slots, used);
                d.listSlots.push(slots);
            }
            d.f = f;
            job.parts = { cast: 'wait', list: 'wait' };
            job.step = 2;
            onUpdate();
        }
        if (job.step === 2) {
            const f = d.f;
            const context = forumContext(f);
            const castAll = d.castAll ??= [...d.castSlots];
            const prog = new Map();
            const track = key => (n, think) => {
                prog.set(key, [n, think]);
                job.chars = [...prog.values()].reduce((x, v) => x + v[0], 0);
                job.think = [...prog.values()].reduce((x, v) => x + (v[1] || 0), 0);
            };
            const castTask = async () => {
                job.parts.cast = 'run'; onUpdate();
                await fill(castAll, todo => ask({
                    system: SYSTEM, context, prompt: castPrompt(f, todo), parse: anySlot, signal, onProgress: track('cast'),
                }), got => applyCast(f, castAll, got));
                job.parts.cast = 'done'; onUpdate();
            };
            const listTask = async (slots, k) => {
                await fill(slots, todo => {
                    const existing = Object.values(f.threads).map(t => t.title).slice(-30);
                    return ask({ system: SYSTEM, context, prompt: listPrompt(f, todo, existing), parse: anySlot, signal, onProgress: track(`list${k}`) });
                }, got => { applyList(f, slots, got); onUpdate(); });
            };
            const lists = async () => {
                job.parts.list = 'run'; onUpdate();
                const res = await Promise.allSettled(d.listSlots.map((x, k) => (x.every(s => s.done) ? null : listTask(x, k))));
                const bad = res.find(r => r.status === 'rejected');
                if (bad) throw bad.reason;
                job.parts.list = 'done'; onUpdate();
            };
            const res = await Promise.allSettled([
                job.parts.cast === 'done' ? null : castTask().catch(e => { job.parts.cast = 'err'; throw e; }),
                job.parts.list === 'done' ? null : lists().catch(e => { job.parts.list = 'err'; throw e; }),
            ]);
            const bad = res.find(r => r.status === 'rejected');
            if (bad) throw bad.reason;
            settleCast(f, d.castSlots);
            // 回复很少的帖子（≤3 条）：建站时就写完，点进去直接有内容，也不用再为它花请求
            try {
                const small = Object.values(f.threads).filter(t => t && t.replies <= 3 && t.floors.length <= 1).map(t => t.id);
                if (small.length) {
                    job.small = `顺手补写 ${small.length} 个冷帖的回复`;
                    onUpdate();
                    await genSmall(f, small, { signal });
                    job.small = '';
                    onUpdate();
                }
            } catch (e) {
                if (e?.name === 'AbortError' || signal?.aborted) throw e;
                console.warn('[stforum] 冷帖回复没写完，留着点进去再生成', e);
                job.small = '';
            }
            finish(f);
            job.step = STEPS.length;
        }
        signal?.throwIfAborted?.();
        job.status = 'done';
        onUpdate();
        return d.f;
    } catch (e) {
        if (signal?.aborted || e?.name === 'AbortError') return null;
        job.status = 'error';
        job.error = e?.message || String(e);
        job.detail = e?.detail || e?.stack || '';
        console.error('[stforum] 建站失败', e);
        onUpdate();
        return null;
    }
}