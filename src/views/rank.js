/* 榜单：角色榜 / CP 榜 / 二创榜。分数由代码加减，不额外花模型 */
import { icon, esc, num, avatar, names } from '../ui.js';

const TABS = [['char', 'chars', '角色榜'], ['cp', 'cps', 'CP榜'], ['fan', 'fan', '二创榜']];

function rankView(app, r) {
    const f = app.f, n = names(f);
    const tab = TABS.find(x => x[0] === r.tab) ?? TABS[0];
    const list = f.ranks?.[tab[1]] ?? [];
    const max = Math.max(1, ...list.map(x => x.score ?? 0));
    const label = { char: n.char, cp: n.cp, fan: n.fan }[tab[0]];
    return `
<div class="stf-narrow stf-rankpage">
  <section class="stf-box">
    <div class="stf-mtabs">
      ${TABS.map(([k, , name]) => `<button class="${k === tab[0] ? 'active' : ''}" data-act="rank-tab" data-t="${k}">${name}</button>`).join('')}
    </div>
    <div class="stf-rank-head">
      <b>${label}</b>
      <span>${tab[0] === 'char' ? '按讨论区里的提及、争吵、护和骂统计' : tab[0] === 'cp' ? '按帖子热度、产粮和拉踩统计' : '按二创发布和被转载的次数统计'}</span>
    </div>
    <ol class="stf-rk">
      ${list.map((x, i) => `
      <li class="stf-rk-row">
        <span class="stf-rk-no${i < 3 ? ' top' : ''}">${i + 1}</span>
        <div class="stf-rk-main">
          <div class="stf-rk-name">${esc(x.name)}<span class="stf-rk-score">${num(x.score ?? 0)}</span></div>
          ${x.note ? `<div class="stf-rk-note">${esc(x.note)}</div>` : ''}
          <div class="stf-rk-bar"><i style="width:${Math.round((x.score ?? 0) / max * 100)}%"></i></div>
        </div>
      </li>`).join('') || '<div class="stf-mempty">这个榜还没人</div>'}
    </ol>
  </section>
  <section class="stf-box">
    <h3 class="stf-mside-title">现在的进度</h3>
    <div class="stf-mprog"><div class="stf-mprog-now">《${esc(f.work.title)}》${esc(f.work.progressLabel)}</div>
      ${(f.work.public ?? []).slice(-4).map(x => `<div class="stf-mprog-line">· ${esc(x)}</div>`).join('')}</div>
  </section>
</div>`;
}

export const views = {
    rank: { render: rankView, title: () => '榜单' },
};

export const actions = {
    'rank-tab': (app, el) => app.replace({ tab: el.dataset.t }),
    rank: (app) => app.go({ v: 'rank', tab: 'char' }),
};