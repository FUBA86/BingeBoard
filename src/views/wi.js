/* 世界书条目勾选（v0.10.30）：建站页和论坛设定共用。列表要读世界书，是异步的：先放个空壳，渲染完再填 */
import { wiList, wiUsed } from '../gen/context.js';
import { esc, icon } from '../ui.js';

/* 建站页：折叠的一行；论坛设定（inline）：直接列出来，数字放在页头和左边的分类上 */
export const wiField = (inline = false) => inline
    ? `<div class="stf-wi stf-wi-inline" data-wi><div class="stf-wi-body"><span class="stf-subtle">读取中…</span></div></div>`
    : `<details class="stf-wi" data-wi>
  <summary><span>世界书条目</span><small class="stf-wi-count"></small>${icon('chevron-down')}</summary>
  <div class="stf-wi-body"><span class="stf-subtle">读取中…</span></div>
</details>`;

/* 读数据库表格时（v0.11.5），数据库写进世界书的条目不读，也不列出来：设定页看这个论坛，建站页看「数据库」那块勾没勾 */
const dbOn = box => box.dataset.dbon === '1' || !!box.closest('form')?.querySelector('input[name="db"]:checked');
const shown = (box, scope = box) => {
    const on = dbOn(box);
    return [...scope.querySelectorAll('input[name="wi"]')].filter(x => !(on && x.closest('[data-db]')));
};

function count(box) {
    box.classList.toggle('stf-wi-dbon', dbOn(box));
    const all = shown(box), off = all.filter(x => !x.checked).length;
    const text = all.length ? `${all.length - off} / ${all.length}` : '没有';
    for (const el of (box.closest('form') ?? box).querySelectorAll('.stf-wi-count')) el.textContent = text;
    for (const b of box.querySelectorAll('.stf-wi-book')) {
        const i = shown(box, b);
        b.querySelector('.stf-wi-n').textContent = `${i.filter(x => x.checked).length} / ${i.length}`;
    }
}

/* wi：这个论坛存的 { skip, keep }；没有就全照默认（像格式的不勾） */
export async function fillWi(host, wi, { db = false } = {}) {
    const box = host?.querySelector('[data-wi]');
    if (!box) return;
    let books = [];
    try { books = await wiList(); } catch (e) { console.warn('[stforum] 读世界书列表失败', e); }
    if (!box.isConnected) return;
    const body = box.querySelector('.stf-wi-body');
    box.dataset.dbon = db ? '1' : '';
    body.innerHTML = books.length ? books.map(b => `<div class="stf-wi-book"${b.entries.every(x => x.db) ? ' data-db="1"' : ''}>
  <div class="stf-wi-bname">${icon('book')}<b>${esc(b.book)}</b><span class="grow"></span><small class="stf-wi-n"></small></div>
  <div class="stf-wi-items">${b.entries.map(x => `<label class="stf-pr-item"${x.db ? ' data-db="1"' : ''}><input type="checkbox" name="wi" value="${esc(x.key)}"${x.auto ? ' data-auto="1"' : ''} ${wiUsed(wi, b.book, x.e) ? 'checked' : ''}><span class="stf-pr-name">${esc(x.title)}</span>${x.auto ? '<small class="stf-wi-fmt">格式</small>' : ''}</label>`).join('')}</div>
</div>`).join('') : '<span class="stf-subtle stf-wi-none">这个聊天没有世界书</span>';
    box.dataset.loaded = '1';
    count(box);
    (box.closest('form') ?? box).addEventListener('change', e => { if (e.target.name === 'wi' || e.target.name === 'db') count(box); });
}

/* 列表还没读出来（或者没有这一栏）时沿用原来的 */
export function readWi(form, prev = null) {
    const box = form.querySelector('[data-wi][data-loaded]');
    if (!box) return prev;
    const skip = [], keep = [];
    for (const x of box.querySelectorAll('input[name="wi"]')) {
        if (x.dataset.auto && x.checked) keep.push(x.value);
        else if (!x.dataset.auto && !x.checked) skip.push(x.value);
    }
    return { skip, keep };
}
