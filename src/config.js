/* 插件设置（全局，存在 ST 的 extensionSettings 里）。讨论区内容按聊天存，不在这里 */
const ctx = () => SillyTavern.getContext();

const DEFAULTS = {
    // 主接口 / 副接口：source 是 st（跟随酒馆）或 custom（用配置库里的一条）
    // limits 记着每个“地址|模型”探测到的输出上限；concurrency 只管主接口的并发
    api: { source: 'st', profile: '', concurrency: 3, limits: {}, v: 4 },
    api2: { source: 'st', profile: '' },
    // 谁干活：build 建站、thread 楼层和私信。'main' 主接口、'sub' 副接口
    use: { build: 'main', thread: 'main' },
    // 配置库：可以存好几套 API（地址 / Key / 模型 / 最大输出），主副接口各挑一条
    profiles: [],
    ui: { urlbar: false },
    // auto：点进帖子自动生成；prefetch：进讨论区预生成首页；refresh：自动更新间隔（分钟，0 关）
    // newChat：新聊天自动建讨论区（要先建好过一个）；ready：建好过；lively：热闹程度
    gen: { auto: true, prefetch: true, chat: true, world: true, card: true, book: true, range: 50, newChat: false, ready: false, refresh: 0, lively: 1 },
    // preset：off 不用 / enabled 用预设里开着的条目 / pick 自己选；onBuild、onThread：建站、楼层各自带不带
    prompt: { preset: 'off', onBuild: true, onThread: true, picked: [], skip: [], before: '', after: '' },
};

const uid = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/* 一条配置：名字没给就按“域名 · 模型”起一个 */
export function makeProfile(p = {}) {
    const host = (() => { try { return new URL(p.url).host; } catch { return ''; } })();
    return {
        id: p.id || uid(),
        name: p.name || [host, p.model].filter(Boolean).join(' · ') || '未命名接口',
        url: p.url ?? '', key: p.key ?? '', model: p.model ?? '', maxTokens: Number(p.maxTokens) || 0,
    };
}

export function config() {
    const all = ctx().extensionSettings;
    const s = all.stforum ??= {};
    // v3 → v4：老版本把地址直接写在 api / api2 里，现在搬进配置库，两边只记 id
    if (s.api && s.api.v !== 4) {
        const move = (ep) => {
            if (!ep?.url) return '';
            const p = makeProfile({ name: ep.name, url: ep.url, key: ep.key, model: ep.model, maxTokens: ep.maxTokens });
            s.profiles = [...(s.profiles ?? []), p];
            delete ep.url; delete ep.key; delete ep.model; delete ep.maxTokens;
            return p.id;
        };
        const custom = s.api.source === 'custom';
        const main = move(s.api);
        const alt = s.api2 ? move(s.api2) : '';
        s.api.profile = main || '';
        s.api.source = custom && main ? 'custom' : 'st';
        if (s.api2) { s.api2.profile = alt || ''; s.api2.source = s.api2.source === 'custom' && alt ? 'custom' : 'st'; }
        s.api.v = 4;
    }
    // 更老版本的字段：副接口开关、流速、快进、数据库、私信多少、后台更新，都不用了
    if (s.api2 && 'on' in s.api2) delete s.api2.on;
    if (s.prompt && 'scope' in s.prompt) { Object.assign(s.prompt, { onBuild: true, onThread: s.prompt.scope !== 'build' }); delete s.prompt.scope; }
    for (const k of ['speed', 'skip', 'background', 'dms', 'db', 'helper']) if (s.gen && k in s.gen) delete s.gen[k];
    for (const [k, v] of Object.entries(DEFAULTS)) {
        if (Array.isArray(v)) { if (!Array.isArray(s[k])) s[k] = [...v]; continue; }
        s[k] = { ...v, ...(s[k] ?? {}) };
    }
    s.profiles = (s.profiles ?? []).map(makeProfile);
    // 指向的配置被删了：退回跟随酒馆，别让请求带着空地址去跑
    for (const ep of [s.api, s.api2]) {
        if (!s.profiles.some(p => p.id === ep.profile)) { ep.profile = ''; ep.source = 'st'; }
    }
    return s;
}

export function saveConfig(patch) {
    const s = config();
    for (const [k, v] of Object.entries(patch)) {
        if (Array.isArray(v)) s[k] = v;
        else s[k] = { ...s[k], ...v };
    }
    ctx().saveSettingsDebounced();
    document.dispatchEvent(new CustomEvent('stf-config'));
}

/* 一条配置的显示名 */
export const profileName = p => p?.name || p?.model || '未命名接口';
export const findProfile = (id) => config().profiles.find(p => p.id === id) ?? null;

/* 增 / 改 / 删配置库。返回改完之后的 id */
export function saveProfile(p) {
    const list = [...config().profiles];
    const one = makeProfile(p);
    const i = list.findIndex(x => x.id === one.id);
    if (i >= 0) list[i] = one; else list.push(one);
    saveConfig({ profiles: list });
    return one.id;
}

export function dropProfile(id) {
    saveConfig({ profiles: config().profiles.filter(p => p.id !== id) });
}