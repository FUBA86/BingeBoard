/* 全屏讨论区：外壳、路由、事件分发 */
import { forumOf, hasForum, unread, me, flush, syncClock } from './store.js';
import { config } from './config.js';
import { esc, icon, avatar, num } from './ui.js';
import * as home from './views/home.js';
import * as thread from './views/thread.js';
import * as rank from './views/rank.js';
import * as people from './views/people.js';
import * as settings from './views/settings.js';
import * as builder from './views/build.js';
import * as apiform from './views/apiform.js';
import { updateForum } from './gen/settle.js';
import { prefetchHome, clearBusy } from './gen/thread.js';
import { chatBusy } from './llm.js';

const VIEWS = { ...home.views, ...thread.views, ...rank.views, ...people.views, ...settings.views, ...builder.views };
const ACTIONS = { ...home.actions, ...thread.actions, ...rank.actions, ...people.actions, ...settings.actions, ...builder.actions, ...apiform.actions };

let root = null, main = null, chatId = null, stack = [], settling = null, autoTimer = null, settleAbort = null;
let scrollTop = 0;
const app = {
    get f() { return forumOf(chatId); },
    get chatId() { return chatId; },
    get open() { return !!root; },
    get route() { return stack[stack.length - 1] ?? { v: 'home' }; },
    get skin() { return 'modern'; },
    go(route) { saveScroll(); stack.push({ ...route }); render({ top: true }); },
    swap(route) { stack[stack.length - 1] = { ...route }; render({ top: true }); },
    replace(patch) { keepDrafts(); Object.assign(app.route, patch); render({ top: patch.page !== undefined }); },
    reset(route) { stack = [{ ...route }]; render({ top: true }); },
    tab(name) {
        const f = app.f;
        if (!f) return;
        const routes = {
            home: { v: 'home', board: 'all', sort: 'reply', page: 1 },
            rank: { v: 'rank', tab: 'char' },
            msgs: { v: 'msgs', tab: 'reply' },
            me: { v: 'user', id: f.me, tab: 'threads' },
        };
        stack = [routes[name] ?? routes.home];
        render({ top: true });
    },
    back() {
        saveScroll();
        if (stack.length > 1) { stack.pop(); render({ restore: true }); }
        else close();
    },
    rerender() { keepDrafts(); render(); },
    toast(msg, type = 'info') { globalThis.toastr?.[type]?.(msg); },
    settleSignal() { return settleAbort?.signal; },
    epoch: 0,
    async refresh({ silent = false } = {}) {
        const f = app.f;
        if (!f || settling) return null;
        settleAbort = new AbortController();
        settling = true;
        root?.classList.add('stf-settling');
        syncClock(f);
        try {
            const r = await updateForum(app);
            flush();
            if (r && !silent) {
                const bits = [];
                if (r.delta) bits.push(`剧情更新 ${r.delta} 集`);
                if (r.created) bits.push(`新增 ${r.created} 个帖子`);
                if (r.replied) bits.push(`${r.replied} 条新回复`);
                if (r.dms) bits.push(`${r.dms} 条私信`);
                app.toast(bits.length ? bits.join('，') : '暂时没有新动静', 'success');
            }
            app.rerender();
            return r;
        } catch (e) {
            if (e?.name !== 'AbortError') app.toast(`刷新失败：${e?.message ?? e}`, 'error');
            return null;
        } finally {
            settling = null;
            settleAbort = null;
            root?.classList.remove('stf-settling');
            paint();
        }
    },
};

export const isOpen = () => !!root;

/* ---------- 外壳 ---------- */
const I = {
    back: `<button class="stf-ibtn stf-back" data-act="back" title="返回">${icon('arrow-left')}</button>`,
    brand: '<a class="stf-brand" data-act="tab" data-to="home"><span class="stf-logo"></span><span class="stf-brand-name"></span><span class="stf-brand-sub"></span></a>',
    title: '<div class="stf-mtitle"></div>',
    search: '<form class="stf-search" data-form="search"><i class="fa-solid fa-magnifying-glass"></i><input class="stf-search-input" type="search" name="q" placeholder="搜索帖子" autocomplete="off"></form>',
    bell: `<button class="stf-ibtn stf-bell" data-act="tab" data-to="msgs" title="消息">${icon('bell', 'fa-regular')}<b class="stf-dot stf-unread"></b></button>`,
    me: '<a class="stf-head-me" data-act="tab" data-to="me" title="我"></a>',
    settings: `<button class="stf-ibtn stf-hset" data-act="settings" title="讨论区设定">${icon('sliders')}</button>`,
    close: `<button class="stf-ibtn stf-hclose" data-act="close" title="关闭">${icon('xmark')}</button>`,
};

function build() {
    const urlbar = !!config().ui.urlbar;
    root.dataset.skin = 'modern';
    root.classList.toggle('stf-urlbar-on', urlbar);
    const fab = urlbar ? '' : `<button type="button" class="stf-fab" data-act="reload" title="刷新" aria-label="刷新">${icon('rotate-right')}</button>`;
    root.innerHTML = `<div class="stf-app${urlbar ? '' : ' stf-hasfab'}" role="dialog" aria-label="讨论区">
<header class="stf-head">${I.back}${I.brand}${I.title}<nav class="stf-nav"></nav><span class="grow"></span>${I.search}${I.bell}${I.me}${I.settings}${I.close}</header>
<main class="stf-main"><div class="stf-view"></div></main>
<nav class="stf-tabbar"></nav>${fab}
<div class="stf-bgtask" hidden></div></div>`;
    main = root.querySelector('.stf-main');
}

/* 顶部、底部、角标这些框架上的东西 */
function paint() {
    const f = app.f, r = app.route;
    if (!root) return;
    root.querySelector('.stf-brand-name').textContent = f?.profile.name ?? 'BingeBoard';
    root.querySelector('.stf-brand-sub').textContent = f?.profile.sub ?? '';
    root.querySelector('.stf-logo').textContent = f?.profile.logo ?? 'B';
    root.querySelector('.stf-mtitle').textContent = VIEWS[r.v]?.title?.(app, r) ?? '';
    root.querySelector('.stf-back').style.visibility = stack.length > 1 ? '' : 'hidden';
    const u = f ? unread(f) : { total: 0 };
    root.querySelector('.stf-unread').style.display = u.total ? '' : 'none';
    root.querySelector('.stf-unread').textContent = u.total > 99 ? '99+' : u.total;
    const nav = [['home', '首页'], ...(f ? [['rank', '榜单'], ['msgs', '消息'], ['me', '我']] : [])];
    const cur = r.v === 'user' ? 'me' : r.v === 'rank' ? 'rank' : r.v === 'msgs' || r.v === 'dm' ? 'msgs' : r.v === 'build' ? '' : 'home';
    root.querySelector('.stf-head .stf-nav').innerHTML = nav.map(([k, n]) => `<a class="stf-nav-item${cur === k ? ' active' : ''}" data-act="tab" data-to="${k}">${n}</a>`).join('');
    const meA = f ? me(f) : null;
    root.querySelector('.stf-head-me').innerHTML = meA ? avatar(meA, 'xs') : '';
    root.querySelector('.stf-tabbar').innerHTML = nav.map(([k, n]) => `<a class="stf-tab${cur === k ? ' active' : ''}" data-act="tab" data-to="${k}">${icon({ home: 'house', rank: 'ranking-star', msgs: 'bell', me: 'user' }[k], 'fa-regular')}<span>${n}</span></a>`).join('');
    const shell = root.querySelector('.stf-app');
    if (shell) shell.dataset.view = r.v;
    const url = root.querySelector('.stf-url');
    if (url) url.innerHTML = `${icon('lock')}<span>${esc(f?.profile.domain ?? '')}${esc(urlOf(r))}</span>`;
}

function urlOf(r) {
    switch (r.v) {
        case 'home': return r.board === 'all' ? '/' : `/go/${r.board}`;
        case 'thread': return `/t/${r.id}${r.page > 1 ? `?p=${r.page}` : ''}`;
        case 'user': return `/u/${encodeURIComponent(app.f?.accounts[r.id]?.name ?? '')}`;
        case 'msgs': return '/messages';
        case 'rank': return '/top';
        default: return '/';
    }
}

/* 草稿：重绘前把输入框里的东西记下来 */
const DRAFTS = new Map();
function keepDrafts() {
    if (!main) return;
    for (const el of main.querySelectorAll('[data-keep]')) DRAFTS.set(`${app.route.v}:${el.dataset.keep}`, el.value);
}
const draftOf = k => DRAFTS.get(`${app.route.v}:${k}`) ?? '';

function saveScroll() { if (main) scrollTop = main.scrollTop; }

function render({ top = false, restore = false } = {}) {
    if (!root) return;
    const r = app.route;
    const view = VIEWS[r.v];
    const box = main.querySelector('.stf-view');
    if (!app.f && r.v !== 'build') { stack = [{ v: 'build' }]; return render({ top: true }); }
    box.innerHTML = view ? view.render(app, r) : '<div class="stf-empty">页面不存在</div>';
    paint();
    if (top) { main.scrollTop = 0; scrollTop = 0; } else if (restore) main.scrollTop = scrollTop;
    view?.after?.(app, r, box);
    box.querySelectorAll('[data-keep]').forEach(el => { const v = draftOf(el.dataset.keep); if (v) el.value = v; });
}

/* ---------- 打开 / 关闭 ---------- */
function show() {
    if (root) return;
    root = document.createElement('div');
    root.id = 'stf-root';
    document.body.appendChild(root);
    chatId = SillyTavern.getContext().getCurrentChatId?.() ?? null;
    build();
    const f = app.f;
    stack = [{ v: f ? 'home' : 'build', board: 'all', sort: 'reply', page: 1 }];
    requestAnimationFrame(() => root.classList.add('stf-in'));
    render({ top: true });
    if (f) {
        // 打开讨论区时补上这段时间的动静（超过 3 分钟才跑，免得反复开关一直烧钱）
        const due = Date.now() - (f.gen.lastSettle ?? 0) > 3 * 60e3;
        if (due) app.refresh({ silent: false });
        if (config().gen.prefetch) setTimeout(() => prefetchHome(app, 5).catch(() => {}), 800);
    }
    armAuto();
    document.addEventListener('keydown', onKey);
    root.addEventListener('click', onClick);
    root.addEventListener('submit', onSubmit);
}

function close() {
    if (!root) return;
    settleAbort?.abort();
    clearTimeout(autoTimer);
    document.removeEventListener('keydown', onKey);
    root.classList.add('stf-out');
    const el = root;
    root = null; main = null;
    setTimeout(() => el.remove(), 220);
    clearBusy();
}

function armAuto() {
    clearTimeout(autoTimer);
    const mins = Number(config().gen.refresh) || 0;
    if (!mins) return;
    autoTimer = setTimeout(async () => {
        if (!root) return;
        if (!chatBusy() && app.route.v !== 'build') await app.refresh({ silent: true });
        armAuto();
    }, mins * 60e3);
}

/* ---------- 事件 ---------- */
function onClick(e) {
    const el = e.target.closest('[data-act]');
    if (!el || !root.contains(el)) return;
    const act = el.dataset.act;
    if (el.tagName === 'A' && !act) return;
    if (['compose', 'reply-floor', 'reply-sub', 'quote'].includes(act) && app.route.v === 'build') return;
    const fn = ACTIONS[act];
    if (!fn) return;
    e.preventDefault();
    keepDrafts();
    Promise.resolve(fn(app, el, e)).catch(err => {
        console.error('[stforum] 动作失败', act, err);
        app.toast(err?.message ?? String(err), 'error');
    });
}

function onSubmit(e) {
    const form = e.target.closest('[data-form]');
    if (!form) return;
    const act = `${form.dataset.form}-submit`;
    const fn = ACTIONS[act];
    if (!fn) return;
    e.preventDefault();
    const data = new FormData(form);
    Promise.resolve(fn(app, data, form, e)).catch(err => {
        console.error('[stforum] 提交失败', act, err);
        app.toast(err?.message ?? String(err), 'error');
    });
}

function onKey(e) {
    if (e.key === 'Escape') {
        if (e.target.closest?.('#stf-root')) e.stopPropagation();
        app.back();
    }
}

/* ---------- 对外 ---------- */
export function openForum() {
    show();
}

export function closeForum() {
    close();
}

export function badgeCount() {
    const id = SillyTavern.getContext().getCurrentChatId?.();
    const f = id ? forumOf(id) : null;
    return f ? unread(f).total : 0;
}

/* 聊天切了：关掉，免得把别的聊天的东西写到当前聊天 */
document.addEventListener('chat_id_changed', () => {
    if (root) close();
});
document.addEventListener('stf-close', () => close());
export { app };