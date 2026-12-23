/* 首页（帖子列表）与搜索 */
import { acc, board, listThreads, opOf, search, me, unread, statsOf, bumpRank } from '../store.js';
import { esc, ago, num, avatar, tagChips, plain, icon, empty, badges, lvChip, prefixTag, names, hotMark } from '../ui.js';

const PAGE = 20;

export const boardTag = b => b ? `<span class="stf-btag" style="--bc:${esc(b.color ?? 'var(--stf-c1)')}" data-act="board" data-id="${esc(b.id)}">${esc(b.name)}</span>` : '';
const spoilerMark = t => t.spoiler ? `<span class="stf-chip stf-chip-spoiler" title="含最新剧情">剧透</span>` : '';
const excerptOf = (f, t) => t.pinned ? '' : (opOf(f, t)?.text ? plain(opOf(f, t).text, 80) : t.excerpt);

function row(f, t, showBoard) {
    const now = f.clock.now;
    const a = acc(f, t.author), last = acc(f, t.last.by);
    const hot = t.replies >= 50;
    return `
<div class="stf-mrow${t.pinned ? ' stf-mrow-pinned' : ''}" data-act="thread" data-id="${esc(t.id)}">
  <span class="stf-mrow-av" data-act="user" data-id="${esc(a.id)}">${avatar(a, 'mrow')}</span>
  <div class="stf-mrow-main">
    <div class="stf-mrow-title">${t.pinned ? `<span class="stf-mpin" title="置顶">${icon('thumbtack')}</span>` : ''}${prefixTag(t)}${spoilerMark(t)}<span class="stf-mrow-text">${esc(t.title)}</span>${hotMark(t)}${t.digest ? '<span class="stf-mdigest">精</span>' : ''}${t.locked ? `<span class="stf-mlock" title="已锁定">${icon('lock')}</span>` : ''}</div>
    <div class="stf-mrow-meta">
      <span class="stf-mrow-author" data-act="user" data-id="${esc(a.id)}">${esc(a.name)}</span><span>·</span><span>${ago(t.at, now)}</span>
      ${t.replies ? `<span class="stf-mrow-last"><span>·</span><span>最后回复 <b>${esc(last?.name ?? '')}</b> ${ago(t.last.at, now)}</span></span>` : ''}
    </div>
  </div>
  <div class="stf-mrow-side">
    <span class="stf-pill${t.replies ? hot ? ' stf-pill-hot' : '' : ' stf-pill-zero'}">${num(t.replies)}</span>
    ${showBoard ? boardTag(board(f, t.board)) : ''}
  </div>
</div>`;
}

export function threadList(app, items, { pinned = [], showBoard = true, flat = false, emptyText = '这里还没有帖子' } = {}) {
    const f = app.f, all = [...pinned, ...items];
    const none = empty(emptyText, 'wind');
    return `<div class="stf-mlist${flat ? '' : ' stf-box'}">${all.map(t => row(f, t, showBoard)).join('') || none}</div>`;
}

export function pager(page, pages, act = 'page') {
    if (pages <= 1) return '';
    const btn = (p, label, dis = false, cur = false) =>
        `<button class="stf-pg${cur ? ' active' : ''}" data-act="${act}" data-p="${p}" ${dis ? 'disabled' : ''}>${label}</button>`;
    const nums = [];
    for (let p = 1; p <= pages; p++) {
        if (p === 1 || p === pages || Math.abs(p - page) <= 2) nums.push(btn(p, p, false, p === page));
        else if (nums[nums.length - 1] !== '…') nums.push('…');
    }
    return `<div class="stf-pager">${btn(page - 1, icon('chevron-left'), page <= 1)}${nums.map(x => x === '…' ? '<span class="stf-pg-gap">…</span>' : x).join('')}${btn(page + 1, icon('chevron-right'), page >= pages)}</div>`;
}

function paged(f, r) {
    const { pinned, rest } = listThreads(f, r);
    const pages = Math.max(1, Math.ceil(rest.length / PAGE));
    const page = Math.min(Math.max(1, r.page ?? 1), pages);
    return { pinned: page === 1 ? pinned : [], rows: rest.slice((page - 1) * PAGE, page * PAGE), page, pages, total: rest.length + pinned.length };
}

const hotThreads = (f, n) => Object.values(f.threads).filter(t => !t.pinned && t.replies > 0).sort((a, b) => b.heat - a.heat).slice(0, n);

function side(app) {
    const f = app.f, p = f.profile, m = me(f), ms = statsOf(f, m), u = unread(f), n = names(f);
    const chars = (f.ranks?.chars ?? []).slice(0, 5);
    return `
<aside class="stf-mside">
  <section class="stf-box stf-mme">
    <div class="stf-mme-id" data-act="tab" data-to="me">${avatar(m, 'lg')}<div><div class="stf-mme-name">${esc(m.name)}</div><div class="stf-mme-badges">${badges(m)}</div></div></div>
    <div class="stf-mstats">
      <div><b>${num(ms.threads)}</b><span>主题</span></div>
      <div><b>${num(ms.posts)}</b><span>回复</span></div>
      <div><b>${num(ms.likes)}</b><span>获赞</span></div>
    </div>
    ${u.total ? `<a class="stf-mme-unread" data-act="tab" data-to="msgs">${u.total} 条未读提醒${icon('chevron-right')}</a>` : ''}
  </section>
  <section class="stf-box">
    <h3 class="stf-mside-title">${esc(f.work.title)} · 进度</h3>
    <div class="stf-mprog">
      <div class="stf-mprog-now">${esc(f.work.progressLabel)}</div>
      <div class="stf-mprog-status">${esc(f.work.status)}${f.work.platform ? ` · ${esc(f.work.platform)}` : ''}</div>
      ${(f.work.public ?? []).slice(-2).map(x => `<div class="stf-mprog-line">· ${esc(x)}</div>`).join('')}
    </div>
  </section>
  <section class="stf-box">
    <h3 class="stf-mside-title">今日热议</h3>
    <ol class="stf-mhot">${hotThreads(f, 6).map((t, i) => `<li data-act="thread" data-id="${esc(t.id)}"><span class="stf-mhot-no${i < 3 ? ' top' : ''}">${i + 1}</span><span class="stf-mhot-title">${esc(t.title)}</span></li>`).join('')}</ol>
  </section>
  <section class="stf-box">
    <h3 class="stf-mside-title">${n.char}<a class="stf-more" data-act="tab" data-to="rank">全部${icon('chevron-right')}</a></h3>
    <ol class="stf-rank-mini">${chars.map((c, i) => `<li data-act="rank" data-id="${i}"><span class="stf-mhot-no${i < 3 ? ' top' : ''}">${i + 1}</span><span class="stf-rank-name">${esc(c.name)}</span><span class="stf-rank-score">${num(c.score)}</span></li>`).join('')}</ol>
  </section>
  <section class="stf-box stf-mnums">
    <div>会员 <b>${num(p.stats.members)}</b></div><div>主题 <b>${num(p.stats.threads)}</b></div>
    <div>今日 <b>${num(p.stats.today)}</b></div><div>在线 <b>${num(p.stats.online)}</b></div>
  </section>
  <div class="stf-mfoot">© ${new Date(p.founded).getUTCFullYear()}–${new Date(f.clock.now).getUTCFullYear()} ${esc(p.name)}</div>
</aside>`;
}

function homeView(app, r) {
    const f = app.f;
    const { pinned, rows, page, pages } = paged(f, r);
    const b = r.board === 'all' ? null : board(f, r.board);
    const digest = r.sort === 'digest';
    const tabs = [['all', '全部'], ...f.profile.boards.map(x => [x.id, x.name])];
    const sorts = [['reply', '最新回复'], ['new', '最新发布'], ['hot', '热门']];
    return `
<div class="stf-mhome">
  <section class="stf-box stf-mmain">
    <div class="stf-mtabs">
      ${tabs.map(([id, name]) => `<button class="${r.board === id && !digest ? 'active' : ''}" data-act="board" data-id="${esc(id)}">${esc(name)}</button>`).join('')}
      <button class="${digest ? 'active' : ''}" data-act="sort" data-s="digest">精华</button>
    </div>
    ${b ? `<div class="stf-mboard">${boardTag(b)}<span>${esc(b.desc)}</span><span class="grow"></span><span class="stf-mboard-mods">版主 ${b.mods.map(id => `<a data-act="user" data-id="${esc(id)}">${esc(acc(f, id)?.name ?? '')}</a>`).join('、') || '暂无'}</span></div>` : ''}
    <div class="stf-msort">
      ${sorts.map(([id, name]) => `<button class="${r.sort === id ? 'active' : ''}" data-act="sort" data-s="${id}">${name}</button>`).join('')}
      <span class="grow"></span>
      <button class="stf-btn stf-btn-primary stf-btn-sm" data-act="compose">${icon('plus')}发帖</button>
    </div>
    ${threadList(app, rows, { pinned, showBoard: !b, flat: true })}
    ${pager(page, pages)}
  </section>
  ${side(app)}
</div>`;
}

function searchView(app, r) {
    const f = app.f;
    const hits = r.q ? search(f, r.q) : [];
    return `
<div class="stf-narrow">
  <form class="stf-search-page" data-form="search"><i class="fa-solid fa-magnifying-glass"></i><input class="text_pole" type="search" name="q" value="${esc(r.q ?? '')}" placeholder="搜索帖子" autocomplete="off"><button class="stf-btn stf-btn-primary">搜索</button></form>
  ${r.q ? `<div class="stf-subtle">找到 ${hits.length} 个帖子</div>${threadList(app, hits, { emptyText: '没有找到相关帖子' })}` : ''}
</div>`;
}

export const views = {
    home: { render: homeView, title: (app, r) => r.board === 'all' ? app.f.profile.name : board(app.f, r.board)?.name },
    search: {
        render: searchView, title: () => '搜索',
        after: (app, r, el) => { if (!r.q) el.querySelector('input[name=q]')?.focus(); },
    },
};

export const actions = {
    board: (app, el) => {
        const id = el.dataset.id;
        if (app.route.v === 'home') app.replace({ board: id, page: 1, sort: app.route.sort === 'digest' ? 'reply' : app.route.sort });
        else app.go({ v: 'home', board: id, sort: 'reply', page: 1 });
    },
    sort: (app, el) => app.replace({ sort: el.dataset.s, page: 1 }),
    page: (app, el) => app.replace({ page: Number(el.dataset.p) }),
    thread: (app, el) => app.go({ v: 'thread', id: el.dataset.id, page: Number(el.dataset.p) || 1 }),
    'search-submit': (app, data) => {
        const q = String(data.get('q') ?? '').trim();
        if (app.route.v === 'search') app.replace({ q });
        else app.go({ v: 'search', q });
    },
    search: (app) => app.go({ v: 'search', q: '' }),
    reload: (app) => app.refresh(),
};