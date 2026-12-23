/* 个人主页、消息中心、私信。私信只有三种来意：求同人 / 求资源 / 对线 */
import { acc, me, me as meOf, statsOf, toggleFollow, dmWith, sendDm, readDm, readNotices, bumpRank } from '../store.js';
import { ask, parseSlots } from '../llm.js';
import { SYSTEM, dmPrompt, forumContext } from '../gen/prompts.js';
import { int, real } from '../gen/rand.js';
import { esc, ago, num, avatar, icon, badges, lvChip, userLink, plain } from '../ui.js';
import { threadList } from './home.js';

const kindLabel = { admin: '吧主', mod: '小吧主', veteran: '老观众', critic: '考据党', shipper: 'CP 粉', creator: '二创作者', casual: '普通观众', newbie: '新观众' };

function followerCount(f, a) {
    const base = Math.round((a.stats?.posts ?? 0) * real(.15, .8) + (a.tier === 'creator' ? int(200, 3000) : int(0, 120)));
    return base + (a.followed ? 1 : 0);
}

function userView(app, r) {
    const f = app.f, a = acc(f, r.id) ?? me(f), isMe = a.id === f.me, ms = statsOf(f, a);
    const mineThreads = Object.values(f.threads).filter(t => t.author === a.id && !t.pinned).sort((x, y) => y.last.at - x.last.at);
    const favs = Object.values(f.threads).filter(t => t.favorited);
    const rd = a.reader ?? {};
    const tab = r.tab ?? 'threads';
    return `
<div class="stf-narrow">
  <section class="stf-box stf-mprof">
    <div class="stf-mprof-top">${avatar(a, 'lg')}
      <div class="stf-mprof-id">
        <div class="stf-mprof-name">${esc(a.name)}${lvChip(a)}${a.verified ? `<span class="stf-verified" title="认证">${icon('circle-check', 'fa-solid')}</span>` : ''}</div>
        <div class="stf-mprof-badges">${badges(a)}${kindLabel[a.tier] ? `<span class="stf-chip">${kindLabel[a.tier]}</span>` : ''}${a.kind === 'official' ? '<span class="stf-chip">剧方</span>' : ''}</div>
        ${a.signature ? `<div class="stf-mprof-sig">${esc(a.signature)}</div>` : ''}
      </div>
      <div class="stf-mprof-acts">
        ${isMe ? '' : `<button class="stf-btn stf-btn-sm${a.followed ? ' stf-btn-on' : ''}" data-act="follow" data-id="${esc(a.id)}">${a.followed ? '已关注' : '关注'}</button>
        <button class="stf-btn stf-btn-sm" data-act="dm-with" data-id="${esc(a.id)}">私信</button>`}
      </div>
    </div>
    <div class="stf-mprof-stats">
      <div><b>${num(ms.threads)}</b><span>主题</span></div>
      <div><b>${num(ms.posts)}</b><span>回复</span></div>
      <div><b>${num(ms.likes)}</b><span>获赞</span></div>
      <div><b>${num(followerCount(f, a))}</b><span>关注者</span></div>
    </div>
    <div class="stf-mprof-meta">
      <span>注册于 ${new Date(a.joined).toISOString().slice(0, 10)}</span>
      ${rd.progress ? `<span>看到 ${esc(f.work.progressLabel)} 中的第 ${rd.progress} 集</span>` : ''}
      ${rd.ship ? `<span>磕 ${esc(rd.ship)}</span>` : ''}
      ${rd.stance === 'con' ? '<span>唱衰中</span>' : rd.stance === 'pro' ? '<span>护剧中</span>' : ''}
    </div>
    ${rd.theory ? `<div class="stf-mprof-theory">${icon('quote-left')}${esc(rd.theory)}</div>` : ''}
  </section>
  <section class="stf-box">
    <div class="stf-mtabs">
      <button class="${tab === 'threads' ? 'active' : ''}" data-act="msgs-tab" data-t="threads">主题 ${mineThreads.length}</button>
      ${isMe ? `<button class="${tab === 'favs' ? 'active' : ''}" data-act="msgs-tab" data-t="favs">收藏 ${favs.length}</button>` : ''}
    </div>
    ${threadList(app, tab === 'favs' && isMe ? favs : mineThreads, { showBoard: true, emptyText: isMe ? '你还没发过帖子' : '这个人还没发过帖子' })}
  </section>
</div>`;
}

/* ---------- 消息中心 ---------- */
const NOTE_ICON = { reply: 'comment', mention: 'at', like: 'heart', follow: 'user-plus', system: 'bullhorn', update: 'film', dm: 'envelope' };
const NOTE_WORD = { reply: '回复了你', mention: '提到了你', like: '赞了你的帖子', follow: '关注了你', system: '系统通知', update: '更新提醒', dm: '发来私信' };

function msgsView(app, r) {
    const f = app.f;
    const tab = r.tab ?? 'reply';
    if (tab === 'dm') {
        const list = Object.values(f.dms).filter(d => d.msgs.length).sort((a, b) => (b.msgs.at(-1)?.at ?? 0) - (a.msgs.at(-1)?.at ?? 0));
        return `<div class="stf-narrow">
  <div class="stf-mtabs stf-mtabs-box"><button data-act="msgs-tab" data-t="reply">提醒</button><button class="active" data-act="msgs-tab" data-t="dm">私信 ${list.length}</button></div>
  <section class="stf-box stf-imlist">${list.map(d => {
            const a = acc(f, d.with), last = d.msgs.at(-1);
            return `<div class="stf-imrow${d.unread ? ' unread' : ''}" data-act="dm-open" data-id="${esc(d.id)}">
      ${avatar(a, 'sm')}<div class="stf-imrow-main"><div class="stf-imrow-name">${esc(a.name)}${d.unread ? `<b class="stf-dotb">${d.unread}</b>` : ''}</div><div class="stf-imrow-text">${esc(plain(last.text, 40))}</div></div><div class="stf-imrow-time">${ago(last.at, f.clock.now)}</div></div>`;
        }).join('') || '<div class="stf-mempty">还没有人私信你</div>'}</section>
</div>`;
    }
    const kinds = tab === 'reply' ? ['reply', 'mention', 'update', 'system'] : ['like', 'follow'];
    const list = f.notices.filter(x => kinds.includes(x.type) && x.type !== 'dm').sort((a, b) => b.at - a.at).slice(0, 80);
    return `<div class="stf-narrow">
  <div class="stf-mtabs stf-mtabs-box"><button class="${tab === 'reply' ? 'active' : ''}" data-act="msgs-tab" data-t="reply">提醒</button><button data-act="msgs-tab" data-t="like">赞和关注</button><button data-act="msgs-tab" data-t="dm">私信 ${Object.keys(f.dms).length}</button></div>
  <section class="stf-box stf-notes">${list.map(n => {
        const a = n.from ? acc(f, n.from) : null;
        return `<div class="stf-note" data-act="note-open" data-t="${esc(n.thread ?? '')}" data-dm="${esc(n.dm ?? '')}">
    <span class="stf-note-ico">${icon(NOTE_ICON[n.type] ?? 'bell', 'fa-regular')}</span>
    ${a ? avatar(a, 'xs') : ''}
    <div class="stf-note-main"><div class="stf-note-t">${a ? `<b>${esc(a.name)}</b> ` : ''}${esc(n.text ?? NOTE_WORD[n.type] ?? '')}</div>
    <div class="stf-note-s">${ago(n.at, f.clock.now)}</div></div>
    ${n.read ? '' : '<span class="stf-dotb"></span>'}</div>`;
    }).join('') || '<div class="stf-mempty">没有新提醒</div>'}</section>
</div>`;
}

/* ---------- 私信 ---------- */
function dmView(app, r) {
    const f = app.f, d = f.dms[r.id];
    if (!d) return '<div class="stf-narrow"><div class="stf-mempty">没有这段对话</div></div>';
    const a = acc(f, d.with);
    const why = { fan: '求同人', res: '求资源', beef: '对线', reply: '' }[d.msgs.find(m => m.why)?.why] ?? '';
    return `
<div class="stf-narrow stf-impage">
  <section class="stf-box stf-imhead">
    <span data-act="user" data-id="${esc(a.id)}">${avatar(a, 'sm')}</span>
    <div><div class="stf-imname">${esc(a.name)}${why ? `<span class="stf-chip">${why}</span>` : ''}</div><div class="stf-imsub">${esc(kindLabel[a.tier] ?? '')}${a.signature ? ` · ${esc(a.signature)}` : ''}</div></div>
    <span class="grow"></span>
    <button class="stf-btn stf-btn-sm" data-act="user" data-id="${esc(a.id)}">主页</button>
  </section>
  <section class="stf-box stf-imbody">
    ${d.msgs.map(m => {
        const mine = m.from === f.me, who = acc(f, m.from);
        return `<div class="stf-imb${mine ? ' mine' : ''}">${!mine ? `<span data-act="user" data-id="${esc(who.id)}">${avatar(who, 'xs')}</span>` : ''}<div class="stf-imb-text">${esc(m.text)}</div><span class="stf-imb-time">${ago(m.at, f.clock.now)}</span></div>`;
    }).join('')}
  </section>
  <form class="stf-box stf-imform" data-form="dm">
    <textarea class="text_pole" name="text" rows="3" data-keep="dm" placeholder="回一句……"></textarea>
    <div class="stf-imacts"><span class="grow"></span><button class="stf-btn stf-btn-primary" type="submit">${icon('paper-plane')}发送</button></div>
  </form>
</div>`;
}

/* 对方回一句：用户主动发消息才花一次调用 */
async function replyDm(app, d) {
    const f = app.f, a = acc(f, d.with);
    const history = d.msgs.slice(-10).map(m => `${m.from === f.me ? me(f).name : a.name}：${plain(m.text)}`).join('\n');
    const why = d.msgs.find(m => m.why)?.why ?? 'reply';
    const got = await ask({
        system: SYSTEM, context: forumContext(f), signal: app.settleSignal(),
        prompt: dmPrompt({ who: a.name, desc: [a.tier, a.persona?.traits, a.persona?.voice].filter(Boolean).join('，'), me: me(f).name, history, why, n: int(1, 2) }),
        parse: t => { const s = parseSlots(t); if (!s.size) throw new Error('没写出来'); return s; }, role: 'thread',
    });
    const texts = [...got.values()].map(x => plain(x.text)).filter(Boolean).slice(0, 2);
    const t0 = f.clock.now;
    texts.forEach((text, i) => d.msgs.push({ from: d.with, at: t0 + i * int(20, 80) * 1000, text }));
    if (why === 'beef') bumpRank(f, 'cps', f.ranks.cps?.[0]?.name, 1);
}

export const views = {
    user: { render: userView, title: (app, r) => app.f?.accounts[r.id]?.name ?? '用户' },
    msgs: { render: msgsView, title: () => '消息' },
    dm: {
        render: dmView,
        title: (app, r) => app.f?.accounts[app.f.dms[r.id]?.with]?.name ?? '私信',
        after: (app, r) => {
            const d = app.f.dms[r.id];
            if (d) readDm(app.f, d.id);
        },
    },
};

export const actions = {
    follow: (app, el) => { toggleFollow(app.f, el.dataset.id); app.rerender(); },
    'dm-with': (app, el) => {
        const d = dmWith(app.f, el.dataset.id);
        app.go({ v: 'dm', id: d.id });
    },
    'dm-open': (app, el) => app.go({ v: 'dm', id: el.dataset.id }),
    'msgs-tab': (app, el) => app.replace({ tab: el.dataset.t }),
    'note-open': (app, el) => {
        const f = app.f;
        for (const n of f.notices) n.read = true;
        if (el.dataset.dm) return app.go({ v: 'dm', id: el.dataset.dm });
        if (el.dataset.t) return app.go({ v: 'thread', id: el.dataset.t, page: 1 });
        app.rerender();
    },
    'dm-submit': async (app, data) => {
        const f = app.f, d = f.dms[app.route.id];
        const text = String(data.get('text') ?? '').trim();
        if (!d || !text) return;
        sendDm(f, d.id, text);
        app.rerender();
        try { await replyDm(app, d); app.rerender(); } catch (e) { if (e?.name !== 'AbortError') app.toast(`对方没回：${e?.message ?? e}`, 'error'); }
    },
};