/* 帖子页、发帖。点进哪页生成哪页 */
import { acc, board, me, opOf, postsOf, statsOf, toggleLike, toggleFavorite, vote, createThread, replyThread, replySub, tick } from '../store.js';
import { layout, genPage, genSubs, missingOn, subsState, pages, PER } from '../gen/thread.js';
import { int } from '../gen/rand.js';
import { esc, ago, num, avatar, userLink, lvChip, badges, icon, tagChips, prefixTag, hotMark, plain } from '../ui.js';
import { threadList, pager, boardTag } from './home.js';

const genning = new Set();
const dead = new Set();

/* 正文渲染：换行、[图:]、**粗体**、||黑幕|| */
function text(s, names) {
    let h = esc(s);
    h = h.replace(/\|\|([\s\S]+?)\|\|/g, '<span class="stf-blackout" data-act="reveal-inline">$1</span>');
    h = h.replace(/\[图:([^\]]*)\]/g, (m, g) => `<span class="stf-imgph">${icon('image', 'fa-regular')}${g || '图'}</span>`);
    h = h.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
    h = h.replace(/@([^\s，。！？、：]{1,16})/g, (m, n) => (names?.has(n) ? `<a class="stf-at" data-act="user" data-id="${esc(names.get(n))}">@${n}</a>` : m));
    return h.replace(/\n{2,}/g, '<br><br>').replace(/\n/g, '<br>');
}

const floorLabel = n => ({ 1: '楼主', 2: '沙发', 3: '板凳', 4: '地板' }[n] ?? `#${n}`);

function contentOf(f, t, p, names, r) {
    if (!p) return '';
    const hidden = t.spoiler && !(r.reveal?.has(p.id));
    const body = `<div class="stf-mtext${hidden ? ' stf-mtext-hide' : ''}">${text(p.text, names)}</div>`;
    return hidden ? `<div class="stf-mspoiler" data-act="reveal" data-pid="${esc(p.id)}">${body}<span class="stf-mspoiler-mask">${icon('eye-slash', 'fa-regular')}剧透内容，点击展开</span></div>` : body;
}

function pollBox(f, t, p) {
    if (!t.poll) return '';
    const po = t.poll, total = po.options.reduce((s, x) => s + x.votes, 0) || 1;
    const voted = po.voted !== null;
    return `<div class="stf-poll">
  <div class="stf-poll-head">${icon('square-poll-vertical', 'fa-solid')}<span>${num(total)} 人参与${voted ? ' · 你已投票' : ''}</span></div>
  ${po.options.map((o, i) => {
        const pct = Math.round(o.votes / total * 100);
        const mine = po.voted === i;
        return `<button class="stf-poll-opt${mine ? ' mine' : ''}" style="--pct:${pct}%" data-act="vote" data-i="${i}" ${voted ? 'disabled' : ''}>
  <span class="stf-poll-text">${esc(o.text)}</span><span class="stf-poll-pct">${voted ? pct + '%' : o.votes + ' 票'}</span></button>`;
    }).join('')}
</div>`;
}

function subs(f, p, r, names) {
    const st = subsState(f, p, r);
    const rows = st.shown.map(s => {
        const a = acc(f, s.author), to = s.to ? acc(f, s.to) : null;
        return `<div class="stf-msub" data-act="reply-sub" data-pid="${esc(p.id)}" data-to="${esc(s.author)}">${userLink(a)}${s.author === f.threads[p.thread].author ? '<span class="stf-chip stf-chip-op">楼主</span>' : ''}${to && to.id !== s.author ? `<span class="stf-sub-to">回复</span>${userLink(to)}` : ''}：<span class="stf-sub-text">${text(s.text, names)}</span><span class="stf-sub-time">${ago(s.at, f.clock.now)}</span></div>`;
    }).join('');
    let more = '';
    if (st.missing > 0 && !st.open) more = `<button class="stf-sub-more" data-act="subs-gen" data-pid="${esc(p.id)}">展开其余 ${p.subTotal - st.shown.length} 条回复</button>`;
    else if (st.open && st.missing > 0) more = `<button class="stf-sub-more" data-act="subs-gen" data-pid="${esc(p.id)}">加载更多回复</button>`;
    else if (!st.open && st.folded > 0) more = `<button class="stf-sub-more" data-act="subs-open" data-pid="${esc(p.id)}">查看全部 ${p.subTotal} 条回复</button>`;
    return `<div class="stf-msubs">${rows}${more}</div>`;
}

function floor(f, t, p, r, names) {
    const no = `<span class="stf-floor-no">${floorLabel(p.floor)}</span>`;
    if (p.deleted) return `<div class="stf-mfloor stf-mfloor-gone" id="stf-f${p.floor}">${icon('trash-can', 'fa-regular')}<span>该回复已被删除</span><span class="grow"></span>${no}</div>`;
    const a = acc(f, p.author);
    const canReply = !t.locked && !p.hidden;
    return `
<div class="stf-mfloor${p.author === f.me ? ' stf-mfloor-mine' : ''}" id="stf-f${p.floor}">
  <span class="stf-mfloor-av" data-act="user" data-id="${esc(a?.id ?? '')}">${avatar(a, 'md')}</span>
  <div class="stf-mfloor-body">
    <div class="stf-mfloor-head">${userLink(a)}${lvChip(a)}${p.author === t.author ? '<span class="stf-chip stf-chip-op">楼主</span>' : ''}${a?.title && !/新人/.test(a.title) ? badges({ title: a.title, level: 0 }) : ''}<span class="stf-mtime">${ago(p.at, f.clock.now)}</span><span class="grow"></span>${no}</div>
    ${p.replyTo ? `<div class="stf-mquote-to">回复 <b>${esc(p.replyTo)}</b></div>` : ''}
    ${contentOf(f, t, p, names, r)}
    ${p.subs?.length || p.subTotal ? subs(f, p, r, names) : ''}
    <div class="stf-mfloor-acts">
      ${canReply ? `<button class="stf-act" data-act="quote" data-pid="${esc(p.id)}">引用</button><button class="stf-act" data-act="reply-floor" data-pid="${esc(p.id)}">回复</button>` : ''}
      <button class="stf-act${p.liked ? ' liked' : ''}" data-act="like" data-pid="${esc(p.id)}">${icon('heart', p.liked ? 'fa-solid' : 'fa-regular')}<span>${p.likes || ''}</span></button>
    </div>
  </div>
</div>`;
}

function pending(f, t) {
    return `<div class="stf-mpending"><div class="stf-mpending-h">${icon('spinner', 'fa-solid fa-spin')}正在写这帖的内容…</div><div class="stf-mpending-t">${esc(t.excerpt || '')}</div></div>`;
}

function composer(f, t, r) {
    if (t.locked) return `<div class="stf-composer stf-composer-locked">${icon('lock')}该帖已锁定，不能回复</div>`;
    const tg = r.target;
    const target = tg ? `<div class="stf-reply-target">${icon(tg.quote ? 'quote-right' : 'reply')}<span>${esc(tg.label ?? '')}</span><button type="button" class="stf-ibtn stf-ibtn-sm" data-act="reply-cancel" title="取消">${icon('xmark')}</button></div>` : '';
    return `<form class="stf-box stf-composer" data-form="reply"><label class="stf-composer-label">${tg ? '回复' : '添加回复'}</label>
  ${target}
  <textarea class="text_pole stf-reply-input" name="text" rows="4" data-keep="reply" placeholder="${tg && !tg.quote ? '回复…' : '说点什么…… 剧透记得用 ||黑幕||'}"></textarea>
  <div class="stf-composer-row"><div class="stf-composer-tools">
    <button type="button" class="stf-act" data-act="insert" data-ins="[图:]" data-at="3">${icon('image', 'fa-regular')}<span>图片</span></button>
    <button type="button" class="stf-act" data-act="insert" data-ins="****" data-at="2">${icon('bold')}<span>粗体</span></button>
    <button type="button" class="stf-act" data-act="insert" data-ins="||||" data-at="2">${icon('eye-slash', 'fa-regular')}<span>黑幕</span></button>
  </div><span class="grow"></span><button class="stf-btn stf-btn-primary" type="submit">${icon('paper-plane')}<span>回复</span></button></div>
</form>`;
}

function threadView(app, r) {
    const f = app.f, t = f.threads[r.id];
    if (!t) return '<div class="stf-narrow"><div class="stf-empty">帖子不存在或已被删除</div></div>';
    const b = board(f, t.board), a = acc(f, t.author), op = opOf(f, t), now = f.clock.now, names = new Map(Object.values(f.accounts).map(x => [x.name, x.id]));
    const L = layout(f, t, r);
    const replies = L.items.filter(x => !(x.k === 'post' && x.p.floor === 1));
    const body = replies.map(x => x.k === 'post' ? floor(f, t, x.p, r, names) : `<div class="stf-mgap" data-act="gen-page" data-p="${L.page}">${icon('spinner', 'fa-solid fa-spin')}正在写这一页…</div>`).join('');
    return `
<div class="stf-narrow stf-thread stf-mthread">
  <article class="stf-box stf-marticle" id="stf-f1">
    <div class="stf-mcrumb"><a data-act="tab" data-to="home">${esc(f.profile.name)}</a> › <a data-act="board" data-id="${esc(b?.id ?? '')}">${esc(b?.name ?? '')}</a></div>
    <h1 class="stf-mtitle-h">${prefixTag(t)}${t.spoiler ? '<span class="stf-chip stf-chip-spoiler">剧透</span>' : ''}${esc(t.title)}${hotMark(t)}${t.digest ? '<span class="stf-mdigest">精</span>' : ''}${t.locked ? `<span class="stf-mlock" title="已锁定">${icon('lock')}</span>` : ''}</h1>
    <div class="stf-mmeta"><span data-act="user" data-id="${esc(a?.id ?? '')}">${avatar(a, 'xs')}</span>${userLink(a)}${lvChip(a)}<span>·</span><span>${ago(t.at, now)}</span><span>·</span><span>${num(t.views)} 次浏览</span><span class="grow"></span>${boardTag(b)}</div>
    ${op ? contentOf(f, t, op, names, r) : pending(f, t)}
    ${pollBox(f, t, op)}
    <div class="stf-mbar">
      ${op ? `<button class="stf-act${op.liked ? ' liked' : ''}" data-act="like" data-pid="${esc(op.id)}">${icon('heart', op.liked ? 'fa-solid' : 'fa-regular')}<span>${op.likes || '赞'}</span></button>` : ''}
      <button class="stf-act${t.favorited ? ' liked' : ''}" data-act="fav" title="${t.favorited ? '已收藏' : '收藏'}">${icon('star', t.favorited ? 'fa-solid' : 'fa-regular')}<span>${t.favorited ? '已收藏' : '收藏'}</span></button>
      <button class="stf-act${r.op ? ' liked' : ''}" data-act="only-op" title="只看楼主">${icon('user-pen')}<span>只看楼主</span></button>
      <button class="stf-act" data-act="fire" title="推热门">${icon('fire')}<span>推热门</span></button>
      ${t.replies < 12 && !t.locked ? `<button class="stf-act" data-act="bump" title="顶上去，让更多人点进来">${icon('arrow-up')}<span>顶一下</span></button>` : ''}
      <span class="grow"></span>
      ${op && !t.locked ? `<button class="stf-act" data-act="reply-floor" data-pid="${esc(op.id)}">${icon('reply')}<span>回复</span></button>` : ''}
    </div>
  </article>
  <section class="stf-box stf-mreplies">
    <div class="stf-mreplies-head"><b>${num(t.replies)} 条回复</b>${t.replies ? `<span>最后回复 ${ago(t.last.at, now)}</span>` : ''}</div>
    ${body || `<div class="stf-mempty">还没有人回复</div>`}
    ${r.op ? '' : pager(L.page, L.pages, 'tpage')}
  </section>
  ${composer(f, t, r)}
</div>`;
}

/* ---------- 发帖 ---------- */
const COMPOSE_TAGS = ['剧透', '更新', '猜测', '投票', '避雷', '二创', '求粮', '长文', '安利'];

function composeView(app, r) {
    const f = app.f;
    const tags = r.tags ?? [];
    const opts = f.profile.boards.map(b => `<option value="${b.id}" ${b.staffOnly ? 'disabled' : ''} ${r.board === b.id ? 'selected' : ''}>${esc(b.name)}${b.staffOnly ? '（仅吧务）' : ''}</option>`).join('');
    return `
<form class="stf-narrow stf-compose" data-form="compose">
  <section class="stf-card stf-form">
    <div class="stf-field"><label>版块</label><select class="text_pole" name="board">${opts}</select></div>
    <div class="stf-field"><label>标题</label><input class="text_pole" name="title" maxlength="40" data-keep="title" autocomplete="off" placeholder="别在标题里剧透"></div>
    <div class="stf-field"><label>标签</label><div class="stf-chips">${COMPOSE_TAGS.map(x => `<button type="button" class="stf-chip-btn${tags.includes(x) ? ' active' : ''}" data-act="ctag" data-t="${x}">${x}</button>`).join('')}</div></div>
    <div class="stf-field"><label>投票选项（只在选了"投票"时用，用 | 隔开，最多 4 个）</label><input class="text_pole" name="poll" data-keep="poll" autocomplete="off" placeholder="比如：男主｜男二｜女二｜都不是"></div>
    <div class="stf-field"><label>正文</label>
      <textarea class="text_pole stf-compose-text" name="text" rows="10" data-keep="text" placeholder="看到第几集、怎么想的。剧透的地方用 ||黑幕|| 包起来"></textarea>
      <div class="stf-tools">
        <button type="button" class="stf-act" data-act="insert" data-ins="[图:]" data-at="3">${icon('image', 'fa-regular')}<span>图片</span></button>
        <button type="button" class="stf-act" data-act="insert" data-ins="****" data-at="2">${icon('bold')}<span>粗体</span></button>
        <button type="button" class="stf-act" data-act="insert" data-ins="||||" data-at="2">${icon('eye-slash', 'fa-regular')}<span>黑幕</span></button>
      </div>
    </div>
    <div class="stf-form-actions"><button type="button" class="stf-btn" data-act="back">取消</button><button class="stf-btn stf-btn-primary" type="submit">${icon('paper-plane')}发布</button></div>
  </section>
</form>`;
}

/* ---------- 自动生成 ---------- */
export async function ensure(app, tid, page, { force = false, scope = 'batch' } = {}) {
    const f = app.f, t = f.threads[tid];
    if (!t) return;
    const key = `${tid}:${page}:${scope}`;
    if (force) dead.delete(key);
    if (genning.has(key) || dead.has(key)) return;
    if (!missingOn(f, t, page).length) return;
    genning.add(key);
    try {
        await genPage(f, tid, page, { signal: app.settleSignal(), scope });
        dead.delete(key);
        app.f && app.rerender();
    } catch (e) {
        if (e?.name !== 'AbortError') {
            dead.add(key);
            app.toast(`这一页没写出来：${e?.message ?? e}`, 'error');
        }
    } finally {
        genning.delete(key);
    }
}

export const views = {
    thread: {
        render: threadView,
        title: (app, r) => app.f?.threads[r.id]?.title ?? '帖子',
        after: (app, r) => {
            const t = app.f.threads[r.id];
            if (!t) return;
            const page = Math.max(1, Math.min(r.page ?? 1, pages(t)));
            if (!missingOn(app.f, t, page).length) return;
            setTimeout(() => ensure(app, r.id, page), 60);
        },
    },
    compose: { render: composeView, title: () => '发帖' },
};

export const actions = {
    compose: (app, el) => app.go({ v: 'compose', board: el.dataset.id || (app.route.board !== 'all' ? app.route.board : app.f.profile.boards.find(b => !b.staffOnly)?.id), tags: [] }),
    ctag: (app, el) => {
        const t = el.dataset.t, tags = new Set(app.route.tags ?? []);
        tags.has(t) ? tags.delete(t) : tags.add(t);
        app.replace({ tags: [...tags] });
    },
    'compose-submit': (app, data) => {
        const f = app.f;
        const b = String(data.get('board') ?? '');
        const title = String(data.get('title') ?? '').trim();
        const body = String(data.get('text') ?? '').trim();
        const tags = app.route.tags ?? [];
        if (!title) return app.toast('标题不能空着', 'error');
        if (!body) return app.toast('正文不能空着', 'error');
        const bn = f.profile.boards.find(x => x.id === b);
        if (!bn || bn.staffOnly) return app.toast('这个版块不能发帖', 'error');
        const spoiler = tags.includes('剧透') || /\|\|/.test(body);
        let poll = null;
        if (tags.includes('投票')) {
            const opts = String(data.get('poll') ?? '').split(/[|｜]/).map(x => x.trim()).filter(Boolean).slice(0, 4);
            if (opts.length >= 2) poll = { q: title.slice(0, 30), options: opts.map(text => ({ text, votes: 0 })), voted: null };
        }
        const id = createThread(f, { board: b, title, text: body, tags, spoiler, poll });
        app.toast('发布成功。点右下角刷新，看看有没有人来', 'success');
        app.reset({ v: 'thread', id, page: 1 });
        setTimeout(() => ensure(app, id, 1, { scope: 'page' }), 120);
    },
    'reply-submit': (app, data) => {
        const f = app.f, r = app.route;
        const t = f.threads[r.id];
        const body = String(data.get('text') ?? '').trim();
        if (!body || !t) return;
        if (t.locked) return app.toast('该帖已锁定', 'error');
        const tg = r.target;
        if (tg?.sub) {
            replySub(f, tg.pid, body, tg.to);
            app.replace({ target: null });
            genSubs(f, tg.pid).then(() => app.rerender()).catch(() => {});
        } else {
            const pid = replyThread(f, t.id, body, tg?.quote ? tg.pid : null);
            app.replace({ target: null, page: pages(t) });
            // 只补「你这一楼下面缺的那几楼」，不顺手写满 20 楼
            genPage(f, t.id, pages(t), { signal: app.settleSignal(), scope: 'page' }).then(() => app.rerender()).catch(() => {});
            void pid;
        }
    },
    'reply-floor': (app, el) => {
        const f = app.f, p = f.posts[el.dataset.pid];
        if (!p) return;
        app.replace({ target: { pid: p.id, label: `回复 ${acc(f, p.author)?.name ?? ''}`, quote: false, to: p.author } });
        setTimeout(() => document.querySelector('#stf-root .stf-reply-input')?.focus(), 30);
    },
    quote: (app, el) => {
        const f = app.f, p = f.posts[el.dataset.pid];
        if (!p) return;
        app.replace({ target: { pid: p.id, label: `引用第 ${p.floor} 楼`, quote: true } });
        setTimeout(() => document.querySelector('#stf-root .stf-reply-input')?.focus(), 30);
    },
    'reply-sub': (app, el) => {
        const f = app.f, p = f.posts[el.dataset.pid];
        if (!p) return;
        const to = el.dataset.to;
        app.replace({ target: { pid: p.id, sub: true, to, label: `回复 ${acc(f, to)?.name ?? '这一楼'}` } });
        setTimeout(() => document.querySelector('#stf-root .stf-reply-input')?.focus(), 30);
    },
    'reply-cancel': (app) => app.replace({ target: null }),
    insert: (app, el) => {
        const ta = document.querySelector('#stf-root textarea[name=text]');
        if (!ta) return;
        const ins = el.dataset.ins, at = Number(el.dataset.at) || ins.length;
        const s = ta.selectionStart, e = ta.selectionEnd;
        const sel = ta.value.slice(s, e);
        ta.value = ta.value.slice(0, s) + ins.slice(0, at) + sel + ins.slice(at) + ta.value.slice(e);
        ta.focus();
        ta.selectionStart = ta.selectionEnd = s + at + sel.length;
    },
    like: (app, el) => { toggleLike(app.f, el.dataset.pid); app.rerender(); },
    // 顶帖：冷帖点一下就多几个人进来回，回复一次写齐（一帖最多 20 楼内），不用翻页再等
    bump: (app) => {
        const f = app.f, t = f.threads[app.route.id];
        if (!t) return;
        if (t.locked) return app.toast('该帖已锁定', 'error');
        t.replies += int(3, 6);
        t.views += int(20, 90);
        t.last = { ...t.last, at: Math.min(f.clock.now, t.last.at + int(3, 25) * 60e3) };
        tick(f);
        app.toast('顶上去了，等人来盖楼', 'success');
        app.rerender();
        genPage(f, t.id, 1, { signal: app.settleSignal(), scope: 'batch' }).then(() => app.rerender()).catch(() => {});
    },
    fav: (app, el) => { toggleFavorite(app.f, app.route.id); app.rerender(); },
    'only-op': (app) => app.replace({ op: !app.route.op }),
    fire: (app) => {
        const t = app.f.threads[app.route.id];
        if (!t) return;
        t.fire = true;
        t.replies += 3;
        t.last = { at: app.f.clock.now, by: t.last.by };
        app.toast('已推上热门', 'success');
        app.rerender();
    },
    vote: (app, el) => { vote(app.f, app.route.id, Number(el.dataset.i)); app.rerender(); },
    reveal: (app, el) => {
        const set = new Set(app.route.reveal ?? []);
        set.add(el.dataset.pid);
        app.replace({ reveal: set });
    },
    'reveal-inline': (app, el) => el.classList.toggle('open'),
    'subs-open': (app, el) => {
        const set = new Set(app.route.expandSubs ?? []);
        set.add(el.dataset.pid);
        app.replace({ expandSubs: set });
    },
    'subs-gen': async (app, el) => {
        const set = new Set(app.route.expandSubs ?? []);
        set.add(el.dataset.pid);
        app.replace({ expandSubs: set });
        el.innerHTML = `${icon('spinner', 'fa-solid fa-spin')}加载中`;
        try { await genSubs(app.f, el.dataset.pid, { signal: app.settleSignal() }); app.rerender(); } catch (e) { app.toast(`没写出来：${e?.message ?? e}`, 'error'); }
    },
    tpage: (app, el) => app.replace({ page: Number(el.dataset.p), op: false }),
    'gen-page': (app, el) => ensure(app, app.route.id, Number(el.dataset.p), { force: true }),
    back: (app) => app.back(),
    tab: (app, el) => app.tab(el.dataset.to),
    user: (app, el) => app.go({ v: 'user', id: el.dataset.id, tab: 'threads' }),
    close: () => document.dispatchEvent(new CustomEvent('stf-close')),
    reload: (app) => app.refresh(),
    settings: (app, el) => app.go({ v: 'settings', tab: el.dataset.tab ?? 'forum' }),
};