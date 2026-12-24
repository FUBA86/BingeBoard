/* 读取卡面资料：角色卡、用户人设、世界书、聊天记录。都有字数上限 */
import { complete } from '../llm.js';
import { config } from '../config.js';

const ctx = () => SillyTavern.getContext();

/* 行哈希：世界书快照用 */
function fnv(s) {
    let h = 2166136261;
    for (const c of String(s)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
    return (h >>> 0).toString(36);
}

const LIMIT = { wiNew: 4000, card: 3000, cardOther: 1200, persona: 1200, world: 30000, worldEntry: 600, index: 1500, chat: 16000, recent: 8000, msg: 1500, oldMsg: 500, chunk: 18000, chunkMax: 60000, chunks: 12, first: 1200 };

const cut = (s, n) => {
    s = String(s ?? '').trim();
    return s.length > n ? `${s.slice(0, n)}…` : s;
};

/* 提示词模板扩展（ST-Prompt-Template）的 <% %> 代码：对论坛没用；被截断的残句经过酒馆时还会被它拿去跑、报错（v0.11.6）。
 * 整段去掉，没收尾的从 <% 去到最后，落单的 %> 也去掉 */
export const noEjs = s => String(s ?? '').replace(/<%[\s\S]*?%>/g, '').replace(/<%[\s\S]*$/, '').replace(/%>/g, '');

const sub = s => {
    const t = noEjs(s);
    try { return ctx().substituteParams(t); } catch { return t; }
};

/* 聊天消息里常有状态栏、HTML、代码块，只留文字 */
export function cleanMessage(text) {
    return noEjs(text)
        .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function chatMessages() {
    return (ctx().chat ?? []).filter(m => m && !m.is_system && typeof m.mes === 'string' && m.mes.trim());
}

/* 选中的聊天：最近 range 条，0 是全部 */
function pickChat(range) {
    const msgs = chatMessages().map((m, i) => ({ ...m, no: i + 1 }));
    return range > 0 ? msgs.slice(-range) : msgs;
}

const line = (m, cap) => `${m.name}：${cut(cleanMessage(m.mes), cap)}`;

/* 太长的部分分段让模型整理成要点 */
async function summarize(part, total, opts) {
    const { onSub, signal, cache } = opts;
    // turn：当作一条对话发时的样子。单聊里用户和角色的话不带名字（和酒馆一样），群聊、旁白带上名字
    const group = !!ctx().groupId, main = ctx().name2;
    let lines = part.map(m => ({ no: m.no, text: line(m, LIMIT.oldMsg), user: !!m.is_user,
        turn: m.is_user || (!group && m.name === main) ? cut(cleanMessage(m.mes), LIMIT.oldMsg) : line(m, LIMIT.oldMsg) }));
    const size = lines.reduce((s, x) => s + x.text.length, 0);
    // 段数有上限：先加大每段，还放不下就均匀抽样
    let chunk = Math.max(LIMIT.chunk, Math.ceil(size / LIMIT.chunks));
    if (chunk > LIMIT.chunkMax) {
        const keep = Math.floor(lines.length * LIMIT.chunkMax * LIMIT.chunks / size);
        const step = lines.length / Math.max(1, keep);
        lines = Array.from({ length: keep }, (_, k) => lines[Math.floor(k * step)]);
        chunk = LIMIT.chunkMax;
    }
    const groups = [];
    let cur = [], used = 0;
    for (const l of lines) {
        if (used + l.text.length > chunk && cur.length) { groups.push(cur); cur = []; used = 0; }
        cur.push(l); used += l.text.length;
    }
    if (cur.length) groups.push(cur);
    const out = [];
    for (let g = 0; g < groups.length; g++) {
        const grp = groups[g];
        const key = `${grp[0].no}-${grp[grp.length - 1].no}`;
        onSub?.(`整理聊天 ${g + 1}/${groups.length}`);
        if (!cache[key]) {
            const ask = which => `${which}聊天记录的第 ${key} 条（共 ${total} 条）。用要点写出：
- 发生了哪些事（按先后）
- 出现的人物、身份和关系
- 地点、组织、世界设定的细节
- 哪些事旁人可能看到或听说
400 字以内。`;
            cache[key] = await complete({
                system: '你在整理角色扮演的聊天记录，给之后设计一个论坛做参考。只写要点，不评价，不续写。',
                prompt: `${ask('下面是')}

<聊天记录>
${grp.map(x => x.text).join('\n')}
</聊天记录>`,
                // 带预设时：这段聊天照酒馆的样子一条一条放（用户说的 user、其他人说的 assistant），最后才是整理的要求
                history: grp.map(x => ({ role: x.user ? 'user' : 'assistant', content: x.turn })), histPrompt: ask('上面是'),
                maxTokens: 1500, signal, onProgress: opts.onProgress,
            });
        }
        out.push(`【第 ${key} 条的要点】\n${cache[key]}`);
    }
    onSub?.('');
    return out.join('\n\n');
}

/* 聊天记录：放得下就原文；放不下时，最新的一段留原文，更早的整理成要点 */
export async function chatContext(range, opts = {}) {
    const msgs = pickChat(range);
    if (!msgs.length) return '';
    const total = chatMessages().length;
    const full = msgs.map(m => line(m, LIMIT.msg));
    const size = full.reduce((s, x) => s + x.length + 1, 0);
    if (size <= LIMIT.chat) return full.join('\n');
    const recent = [];
    let used = 0, k = msgs.length - 1;
    for (; k >= 0; k--) {
        const l = full[k];
        if (used + l.length > LIMIT.recent && recent.length) break;
        recent.unshift(l);
        used += l.length;
    }
    const older = msgs.slice(0, k + 1);
    const sums = older.length ? await summarize(older, total, { cache: opts.cache ?? {}, ...opts }) : '';
    return [sums, `【最近的聊天原文】\n${recent.join('\n')}`].filter(Boolean).join('\n\n');
}

export const chatSize = () => chatMessages().length;

/* 角色卡：单聊是当前角色，群聊是成员 */
export function characters() {
    const c = ctx();
    const out = [];
    if (c.groupId) {
        const g = c.groups?.find(x => x.id == c.groupId);
        for (const av of g?.members ?? []) {
            const ch = c.characters.find(x => x.avatar === av);
            if (ch && !g.disabled_members?.includes(av)) out.push({ name: ch.name, text: cut(sub(ch.description), LIMIT.cardOther), world: ch.data?.extensions?.world ?? '', avatar: ch.avatar });
            if (out.length >= 5) break;
        }
        return out;
    }
    const ch = c.characters?.[c.characterId];
    if (!ch) return out;
    const fields = c.getCharacterCardFields?.() ?? {};
    const parts = [
        fields.description && cut(noEjs(fields.description), LIMIT.card),
        fields.personality && `性格：${cut(noEjs(fields.personality), 800)}`,
        fields.scenario && `情景：${cut(noEjs(fields.scenario), 800)}`,
    ].filter(Boolean);
    out.push({ name: ch.name, text: parts.join('\n'), world: ch.data?.extensions?.world ?? '', avatar: ch.avatar });
    return out;
}

export function persona() {
    const fields = ctx().getCharacterCardFields?.() ?? {};
    return cut(noEjs(fields.persona), LIMIT.persona);
}

const WORLDISH = /世界|设定|背景|组织|势力|机构|地点|地图|城|区|规则|体系|能力|异能|历史|社会|常识|势力|门派|宗|国|种族|论坛|网络|局/;

/* ---------- 世界书条目：哪些论坛不读（v0.10.30）----------
 * 有的条目是写给聊天模型的格式（状态栏、变量、HTML），读进论坛会把格式带歪。
 * 建站页和论坛设定里按条目勾；像格式的默认不勾。存法 wi = { skip: [], keep: [] }（键是「书名::uid」）：
 * skip 是用户取消勾的普通条目，keep 是用户勾回来的像格式的条目；新加的条目照默认来 */
const FORMAT_TITLE = /状态栏|格式|输出|变量|美化|前端|模板|面板|initvar|mvu|html|css|正则|思维链|\bcot\b|小剧场|选项|指令|规则.*输出/i;
const FORMAT_BODY = /状态栏|输出格式|格式要求|按以下格式|按照以下格式|<\/?(?:div|span|details|summary|style|script|table|tr|td|br|font)\b|```|\{\{(?:setvar|getvar|addvar|setglobalvar)|<UpdateVariable>|_\.set\(|StatusPlaceHolder|<\/?\w+>[\s\S]*<\/?\w+>[\s\S]*<\/?\w+>[\s\S]*<\/?\w+>/i;
const titleOf = e => (e.comment || (e.key ?? []).join('/')).trim();
export const wiKey = (book, e) => `${book}::${e.uid}`;
export const looksFormat = e => FORMAT_TITLE.test(titleOf(e)) || FORMAT_BODY.test(e.content ?? '');
export function wiUsed(wi, book, e) {
    const k = wiKey(book, e);
    return looksFormat(e) ? !!wi?.keep?.includes(k) : !wi?.skip?.includes(k);
}

/* 这个聊天会读到的世界书：角色的（含附加的）、聊天绑定的、全局选中的 */
async function bookNames() {
    const c = ctx(), out = new Set(characters().map(x => x.world).filter(Boolean));
    if (c.chatMetadata?.world_info) out.add(c.chatMetadata.world_info);
    try {
        const w = await import('/scripts/world-info.js');
        for (const n of w.selected_world_info ?? []) out.add(n);
        const avatars = new Set(characters().map(x => x.avatar).filter(Boolean));
        for (const l of w.world_info?.charLore ?? []) if (avatars.has(l.name)) for (const n of l.extraBooks ?? []) out.add(n);
    } catch { /* 拿不到全局的就算了 */ }
    return [...out];
}

async function bookEntries(names, all = false) {
    const out = [];
    for (const name of names) {
        try {
            const data = await ctx().loadWorldInfo(name);
            for (const e of Object.values(data?.entries ?? {})) if ((all || !e.disable) && e.content?.trim()) out.push({ ...e, book: name });
        } catch { /* 书不存在 */ }
    }
    return out;
}

/* 世界书快照（v0.11.3）：结算时和上次比，新出来的行当作这段时间发生的事。
 * 只存每行的哈希。快照记所有条目（关着的、不读的也记），免得改了勾选、开了条目就把老内容当新的；
 * 新内容只取开着、论坛读的条目。短行、表格分隔线不算 */
async function wiLines(wi) {
    const out = [];
    for (const e of await bookEntries(await bookNames(), true)) {
        const live = !e.disable && wiUsed(wi, e.book, e), title = titleOf(e) || '条目';
        for (const raw of noEjs(e.content).split('\n')) {
            const t = raw.trim();
            if (t.length < 8 || /^[|\-\s:=*#>]+$/.test(t)) continue;
            out.push({ h: fnv(t), t, live, title });
        }
    }
    return out;
}

/* 和快照比：snap 是新快照，text 是新出来的行（按条目分组，多了留后面的：纪要、日志往后加）。
 * 第一次（没有旧快照）、一下变了大半（换了书、刚绑上一本）只记快照，不算新内容 */
export async function wiFresh(wi, old) {
    const lines = await wiLines(wi);
    const snap = [...new Set(lines.map(l => l.h))].join(' ');
    if (old == null) return { snap, text: '', n: 0 };
    const had = new Set(old.split(' ')), seen = new Set();
    const fresh = lines.filter(l => l.live && !had.has(l.h) && !seen.has(l.h) && seen.add(l.h));
    if (fresh.length > 150 && fresh.length > lines.length / 2) return { snap, text: '', n: 0 };
    const pick = [];
    let used = 0;
    for (let i = fresh.length - 1; i >= 0 && used < LIMIT.wiNew; i--) {
        const t = cut(sub(fresh[i].t), 600);
        pick.unshift({ ...fresh[i], t });
        used += t.length;
    }
    const groups = [];
    for (const l of pick) {
        if (groups.at(-1)?.title !== l.title) groups.push({ title: l.title, rows: [] });
        groups.at(-1).rows.push(l.t);
    }
    return { snap, text: groups.map(g => `【${g.title}】\n${g.rows.join('\n')}`).join('\n'), n: fresh.length };
}

/* 给勾选列表用：每本书的条目 */
export async function wiList() {
    const names = await bookNames();
    const all = await bookEntries(names);
    return names.map(book => ({ book, entries: all.filter(e => e.book === book).map(e => ({ key: wiKey(book, e), title: titleOf(e) || `条目 ${e.uid}`, auto: looksFormat(e), e })) })).filter(b => b.entries.length);
}

/* ST 按最近聊天会激活的条目 */
async function triggered(scan = null) {
    const c = ctx();
    try {
        const lines = scan ?? chatMessages().slice(-20).map(m => `${m.name}: ${m.mes}`).reverse();
        const r = await c.getWorldInfoPrompt(lines, c.maxContext || 8192, true);
        const depth = (r?.worldInfoDepth ?? []).flatMap(d => d.entries ?? []).join('\n');
        return [r?.worldInfoString, depth].filter(Boolean).join('\n');
    } catch (e) {
        console.warn('[stforum] 读取世界书失败', e);
        return '';
    }
}

/* 世界书：先放 ST 按最近聊天会激活的条目，再补跟世界观有关的条目，剩下的只列标题。不读的条目从里面去掉 */
export async function worldInfo({ scan = null, limit = LIMIT.world, index = true, wi = null } = {}) {
    const entries = await bookEntries(await bookNames());
    const off = entries.filter(e => !wiUsed(wi, e.book, e));
    const drop = text => {
        let t = text;
        for (const e of off) for (const v of new Set([e.content.trim(), sub(e.content).trim()])) if (v) t = t.split(v).join('');
        return t.replace(/\n{3,}/g, '\n\n').trim();
    };
    let activated = await triggered(scan);
    activated = cut(drop(sub(drop(activated))), Math.round(limit * .75));
    if (!index) return activated;

    // 没被触发的条目也读（v0.10.31，原来只读标题像设定的，其余只给标题，人物、地点全靠模型猜）：
    // 设定类在前、常驻其次、其余按书里的顺序，每条最多 600 字，放不下的才只列标题
    const extra = [], titles = [];
    let used = activated.length;
    const rest = entries.filter(e => !off.includes(e) && !activated.includes(sub(e.content).trim().slice(0, 40)));
    rest.sort((a, b) => WORLDISH.test(titleOf(b)) - WORLDISH.test(titleOf(a)) || (b.constant ? 1 : 0) - (a.constant ? 1 : 0) || (a.order ?? 0) - (b.order ?? 0));
    for (const e of rest) {
        const body = `【${titleOf(e) || '条目'}】${cut(sub(e.content), LIMIT.worldEntry)}`;
        if (used + body.length <= limit) { extra.push(body); used += body.length; }
        else if (titleOf(e)) titles.push(titleOf(e));
    }
    const idx = cut(titles.join('、'), LIMIT.index);
    return [activated, extra.join('\n'), idx && `（其他条目，只有标题：${idx}）`].filter(Boolean).join('\n\n');
}

/* ---------- 酒馆助手（JS-Slash-Runner）----------
 * 不读它的变量（那是聊天状态，论坛要的是「这部剧演到哪」，由已公开剧情负责）。
 * 只用它的生成流程，见 llm.js */

/* ---------- 柏宝书（ST-BaiBai-Book）----------
 * 公开只读接口：globalThis.STBaiBaiBook。有快照（时间地点、主角、变量、物品、计划、场景、NPC、生活细节）
 * 和压缩过的历史剧情，正好是"这部剧演到哪了"最省 token 的写法 */
const bookApi = () => (typeof globalThis.STBaiBaiBook?.getSnapshot === 'function' ? globalThis.STBaiBaiBook : null);
export const hasBook = () => !!bookApi();

const asList = (arr, cap = 900) => (Array.isArray(arr) && arr.length
    ? cut(arr.map(x => (typeof x === 'string' ? x : x?.name ?? x?.title ?? x?.text ?? JSON.stringify(x))).join('；'), cap)
    : '');

/* 变量树拍平成 a.b.c=值，一行一条，省 token */
const brief = x => (typeof x === 'string' ? x : x == null ? '' : JSON.stringify(x)).slice(0, 40);
function flatVars(v, cap = 1200) {
    if (v == null) return '';
    const out = [];
    const walk = (node, path, depth) => {
        if (out.length > 120) return;
        if (Array.isArray(node)) { out.push(`${path}=${node.map(brief).join('/')}`); return; }
        if (node && typeof node === 'object') {
            const keys = Object.keys(node);
            if (!keys.length) return;
            if (depth >= 4) { out.push(`${path}=${brief(node)}`); return; }
            for (const k of keys) walk(node[k], path ? `${path}.${k}` : k, depth + 1);
            return;
        }
        if (node !== '' && node != null) out.push(`${path}=${brief(node)}`);
    };
    try { walk(v, '', 0); } catch { return ''; }
    return cut(out.join('；'), cap);
}

/* 柏宝书的「当前状态」：时间地点、主角、变量、物品、计划、NPC —— 建站时当设定用。
 * 每一块单独 try，缺一块不影响其它块（以前整块一崩就全空） */
export function baiBaiBookState() {
    const api = bookApi();
    if (!api) return '';
    const s = (() => { try { return api.getSnapshot() ?? {}; } catch (e) { console.warn('[stforum] 读柏宝书快照失败', e); return null; } })();
    if (!s) return '';
    const bits = [];
    const part = (label, fn) => {
        try {
            const t = fn();
            if (t) bits.push(`${label}：${t}`);
        } catch { /* 字段结构变了就跳过这一块 */ }
    };
    part('时间地点', () => [s.state?.time, s.state?.location].filter(Boolean).join(' · '));
    part('主角', () => (s.protagonist && typeof s.protagonist === 'object'
        ? cut(Object.entries(s.protagonist).filter(([, v]) => v).map(([k, v]) => `${k}=${String(v).slice(0, 120)}`).join('，'), 900) : ''));
    part('变量', () => flatVars(s.vars, 1200));
    for (const [label, arr] of [['物品', s.items], ['计划', s.plans], ['场景', s.scenes], ['NPC', s.npcs], ['近期事件', s.itemLog]]) {
        part(label, () => asList(arr));
    }
    part('生活细节', () => (Array.isArray(s.lifeDetails)
        ? cut(s.lifeDetails.filter(x => x?.text).map(x => `${x.subject === 'user' ? '主角' : x.subject ?? ''}：${x.text}`).join('；'), 600)
        : ''));
    part('NPC 态度', () => (Array.isArray(s.npcs) && s.npcs.length
        ? cut(s.npcs.filter(n => n?.name && (n.affinityInner != null || n.affinityOuter != null))
            .map(n => `${n.name}（内心 ${n.affinityInner ?? '?'} / 外在 ${n.affinityOuter ?? '?'}${n.affinityNote ? `，${n.affinityNote}` : ''}）`).join('；'), 600)
        : ''));
    if (Number.isFinite(s.point?.floor)) bits.push(`数据到第 ${s.point.floor + 1} 楼`);
    if (s.coverage?.complete === false && s.coverage.missingAiFloors?.length) bits.push(`（有 ${s.coverage.missingAiFloors.length} 楼缺摘要，这段记忆不完整）`);
    return bits.join('\n');
}

/* 柏宝书的「已播剧情」：压缩过的聊天历史 —— 这是观众已经看过的那部分，建站提炼 public 主要靠它。
 * 太长时保留开头 + 结尾（结尾是最新的剧情，观众聊得最多的就是这一段），中间省略 */
export function baiBaiBookHistory(limit = 7000) {
    const api = bookApi();
    if (!api) return '';
    try {
        const raw = api.getHistory?.();
        const t = String(raw?.relativeText ?? raw?.text ?? '').trim();
        if (!t) return '';
        const chars = [...t];
        if (chars.length <= limit) return t;
        const head = Math.floor(limit * .35), tail = limit - head;
        return `${chars.slice(0, head).join('')}\n……（中间省略）……\n${chars.slice(-tail).join('')}`;
    } catch (e) {
        console.warn('[stforum] 读柏宝书历史失败', e);
        return '';
    }
}

export function baiBaiBook({ history = 6000 } = {}) {
    const out = [];
    const st = baiBaiBookState();
    if (st) out.push(`【柏宝书 · 现在的状态】\n${st}`);
    const h = baiBaiBookHistory(history);
    if (h) out.push(`【柏宝书 · 之前的剧情（压缩过）】\n${h}`);
    return out.join('\n\n');
}

/* ---------- 建站读的世界书（v0.11.5）----------
 * 加起来放得下（3 万字）就整本原文（原来每条只读 600 字，放不下的只给标题）。
 * 放不下时从最大的书开始：这本书分段，每段一个请求整理成要点；
 * 要点按这段的内容存着，重建、接着建时不再整理。这本书里被最近聊天触发的条目仍放原文 */
const WI = { budget: 30000, piece: 15000, pieceMax: 60000, pieces: 16, hot: 8000, hotEntry: 1500 };
const digested = new Map();

function piecesOf(items, size) {
    const cap = Math.min(WI.pieceMax, Math.max(WI.piece, Math.ceil(size / WI.pieces)));
    const each = Math.ceil(size / Math.ceil(size / cap)), lim = Math.min(cap, Math.ceil(each * 1.15));
    // 按行装，一行不拆；一行比一段还长（整本写在一条里）才切开，切的时候把这段填满。最后剩个零头就并进上一段
    const out = [];
    let cur = '';
    const flush = () => { if (cur) out.push(cur); cur = ''; };
    for (const t of items) for (let line of t.split('\n')) {
        for (;;) {
            const room = lim - cur.length - (cur ? 1 : 0);
            if (line.length <= room) { cur += (cur ? '\n' : '') + line; break; }
            if (line.length <= lim || room < 200) { flush(); if (line.length <= lim) continue; }
            const r = lim - cur.length - (cur ? 1 : 0);
            cur += (cur ? '\n' : '') + line.slice(0, r);
            line = line.slice(r);
            flush();
        }
    }
    if (cur && out.length && cur.length < each / 4 && out.at(-1).length + cur.length < cap * 1.1) out[out.length - 1] += `\n${cur}`;
    else flush();
    return out.slice(0, WI.pieces);
}

async function pool(tasks, n) {
    const out = new Array(tasks.length);
    let next = 0;
    const run = async () => { while (next < tasks.length) { const k = next++; out[k] = await tasks[k](); } };
    await Promise.all(Array.from({ length: Math.min(n, tasks.length) }, run));
    return out;
}

export async function worldForBuild({ wi = null, cache = {}, signal, onSub, onProgress } = {}) {
    const entries = (await bookEntries(await bookNames())).filter(e => wiUsed(wi, e.book, e));
    if (!entries.length) return '';
    const books = new Map();
    for (const e of entries) {
        const body = sub(e.content).trim();
        if (!body) continue;
        const t = `【${titleOf(e) || '条目'}】${body}`;
        if (!books.has(e.book)) books.set(e.book, { name: e.book, items: [], size: 0 });
        const b = books.get(e.book);
        b.items.push({ e, t });
        b.size += t.length + 1;
    }
    // 加起来放得下就都放原文；放不下从最大的书开始整理，直到剩下的放得下
    const list = [...books.values()], long = new Set();
    let rest = list.reduce((s, b) => s + b.size, 0);
    for (const b of [...list].sort((x, y) => y.size - x.size)) {
        if (rest <= WI.budget) break;
        long.add(b);
        rest -= b.size;
    }
    if (!long.size) return list.map(b => b.items.map(x => x.t).join('\n')).join('\n\n');

    // 太长的书：被触发的条目放原文
    const act = sub(await triggered());
    const hot = [];
    let hotUsed = 0;
    for (const b of long) for (const x of b.items) {
        if (hotUsed >= WI.hot || !act.includes(sub(x.e.content).trim().slice(0, 40))) continue;
        const t = cut(x.t, WI.hotEntry);
        hot.push(t);
        hotUsed += t.length;
    }
    const jobs = [];
    for (const b of long) {
        const ps = piecesOf(b.items.map(x => x.t), b.size);
        ps.forEach((p, k) => jobs.push({ book: b.name, k: k + 1, n: ps.length, text: p, key: `wi:${fnv(p)}:${p.length}` }));
    }
    let done = jobs.filter(j => cache[j.key] || digested.has(j.key)).length;
    const prog = new Map();
    const tell = () => onSub?.(`整理世界书 ${done}/${jobs.length}`);
    tell();
    const sums = await pool(jobs.map(j => async () => {
        if (!cache[j.key] && digested.has(j.key)) cache[j.key] = digested.get(j.key);
        if (!cache[j.key]) {
            cache[j.key] = await complete({
                system: '你在整理一本世界书（角色扮演的设定资料），给之后设计一个论坛做参考。只写要点，不评价，不续写。',
                world: j.text,
                prompt: `上面是世界书「${j.book}」的第 ${j.k}/${j.n} 部分。用要点写出：
- 世界观、规则、力量或科技体系
- 地方、势力、组织、机构
- 有名的人物（身份、名声、和谁有关系）
- 发生过的大事
- 这里的人怎么生活、怎么说话、有什么常识和忌讳
没写到的就跳过，专有名词照原文。800 字以内。`,
                maxTokens: 1500, signal,
                onProgress: n => { prog.set(j.key, n); onProgress?.([...prog.values()].reduce((x, y) => x + y, 0)); },
            });
            done++;
            tell();
        }
        digested.set(j.key, cache[j.key]);
        return cache[j.key];
    }), Math.max(1, Math.min(8, Number(config().api.concurrency) || 3)));
    onSub?.('');
    const out = list.filter(b => !long.has(b)).map(b => b.items.map(x => x.t).join('\n'));
    for (const b of long) {
        const mine = jobs.map((j, i) => [j, sums[i]]).filter(([j]) => j.book === b.name);
        out.push(`【世界书「${b.name}」的要点（原文太长，分 ${mine.length} 段整理）】\n${mine.map(([, s]) => s).join('\n\n')}`);
    }
    if (hot.length) out.push(`【最近聊天里提到的条目原文】\n${hot.join('\n')}`);
    return out.join('\n\n');
}

/* 建站时用的全部资料 */
export async function gather(src = {}, opts = {}) {
    const c = ctx();
    const chars = src.card === false ? [] : characters();
    const world = src.world === false ? '' : await worldForBuild({ ...opts, wi: src.wi });
    const range = Number(src.range) || 0;
    const chat = src.chat === false ? '' : await chatContext(range, opts);
    const picked = src.chat === false ? 0 : pickChat(range).length;
    // 柏宝书：状态当设定，压缩历史当「已经播出来的剧情」——观众只看得见这一部分
    const book = src.book === false ? '' : baiBaiBookState();
    const bookHistory = src.book === false ? '' : baiBaiBookHistory();
    return {
        user: c.name1 || '用户',
        char: c.name2 || '',
        chars,
        persona: src.card === false ? '' : persona(),
        world,
        chat,
        book,
        bookHistory,
        info: { chars: chars.map(x => x.name), world: world.length, chat: picked, book: book.length + bookHistory.length },
    };
}
