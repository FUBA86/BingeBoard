/* 生成接口和提示词的表单：建站页和论坛设定共用 */
import { config, saveConfig, saveProfile, dropProfile, findProfile, profileName } from '../config.js';
import { presetPrompts, testConnection, listModels, hasHelper } from '../llm.js';
import { esc, hint, icon, seg, sw } from '../ui.js';

const CONFLICT = '不要写规定输出格式的提示词，比如思维链、状态栏、字数要求、把回复包在标签里。会和论坛自己的格式冲突，导致生成失败，或者楼层里多出奇怪的标签。';
const PRESET_CONFLICT = '照酒馆聊天请求的样子发：预设条目按原来的顺序，论坛的任务当作这次的输入放在最后。预设里的字数要求、状态栏这类和论坛格式打架时，把它们取消勾选。';
const SRC = [['st', '跟随酒馆'], ['custom', '用配置']];
const USE = [['main', '主接口'], ['sub', '副接口']];

/* 读取模型的结果按接口缓一下，重画表单时还在 */
const MODELS = new Map();

const stLength = () => {
    const c = SillyTavern.getContext();
    return c.mainApi === 'openai' ? c.chatCompletionSettings?.openai_max_tokens : null;
};

const endpoint = id => (id === 'api' ? config().api : config().api2);
const profileOf = id => findProfile(endpoint(id).profile);

const options = (list, cur) => list.map(p => `<option value="${esc(p.id)}" ${p.id === cur ? 'selected' : ''}>${esc(profileName(p))}</option>`).join('');

/* 一条接口：先选跟随酒馆还是用配置，用配置时挑一条、改字段 */
function endpointCard(id, title, ep) {
    const p = profileOf(id) ?? { url: '', key: '', model: '', maxTokens: 0 };
    const list = config().profiles;
    const models = [...(MODELS.get(id) ?? [])];
    if (p.model && !models.includes(p.model)) models.unshift(p.model);
    const stNote = id === 'api'
        ? (hasHelper() ? '走酒馆助手发：当前预设、正则、酒馆助手脚本、变量都按插件的规则生效' : '用酒馆现在这个接口和模型（没装酒馆助手，走酒馆自己的生成）')
        : '和主接口一样用酒馆现在这个接口';
    const len = stLength();
    return `
  <section class="stf-api-box stf-api-${id === 'api' ? 'main' : 'alt'}">
    <div class="stf-api-head"><b>${title}</b>${seg(`${id}_source`, SRC, ep.source)}</div>
    <div class="stf-api-st stf-subtle">${stNote}${len && id === 'api' ? ` · 回复长度 ${len}` : ''}</div>
    ${id === 'api' ? `<label class="stf-field stf-api-conc"><span>同时请求${hint('建站时同时开几个请求写帖子，两个接口都按这个走')}</span><input class="text_pole" type="number" name="api_conc" min="1" max="8" step="1" value="${esc(ep.concurrency ?? 3)}"></label>` : ''}
    <div class="stf-api-c">
      <label class="stf-field stf-span2"><span>配置库${hint('可以存好几套 API，主副接口各挑一条。改完点「保存这条」写回去')}</span>
        <div class="stf-api-pick">
          <select class="text_pole" name="${id}_pick"><option value="">＋ 新配置</option>${options(list, ep.profile)}</select>
          <button type="button" class="stf-btn stf-btn-sm" data-act="api-save" data-set="${id}">${icon('floppy-disk', 'fa-regular')}保存这条</button>
          <button type="button" class="stf-btn stf-btn-sm" data-act="api-del" data-set="${id}" ${ep.profile ? '' : 'disabled'}>${icon('trash-can', 'fa-regular')}</button>
        </div>
      </label>
      <label class="stf-field stf-span2"><span>API 地址</span><input class="text_pole" name="${id}_url" value="${esc(p.url)}" placeholder="https://api.example.com/v1" autocomplete="off"></label>
      <label class="stf-field"><span>API Key</span><input class="text_pole" type="password" name="${id}_key" value="${esc(p.key)}" autocomplete="new-password"></label>
      <label class="stf-field"><span>模型</span><input class="text_pole" name="${id}_model" value="${esc(p.model)}" list="${id}_models" placeholder="点下面读一下，或者手填" autocomplete="off">
        <datalist id="${id}_models">${models.map(m => `<option value="${esc(m)}"></option>`).join('')}</datalist></label>
      <label class="stf-field"><span>最大输出</span><input class="text_pole" type="number" name="${id}_max" min="256" max="1000000" step="256" value="${Number(p.maxTokens) > 0 ? esc(p.maxTokens) : ''}" placeholder="自动"></label>
    </div>
    <div class="stf-api-foot">
      <button type="button" class="stf-btn stf-btn-sm" data-act="api-models" data-set="${id}">${icon('list')}读取模型</button>
      <button type="button" class="stf-btn stf-btn-sm" data-act="api-test" data-set="${id}">${icon('signal')}测试</button>
      <span class="stf-api-stat" role="status"></span>
    </div>
  </section>`;
}

export function apiFields() {
    const { api, api2, use } = config();
    return `
<div class="stf-api">
  ${endpointCard('api', '主接口', api)}
  ${endpointCard('api2', '副接口', api2)}
  <section class="stf-api-box stf-api-use">
    <div class="stf-srow"><span class="stf-srow-l">建站用${hint('建站要输出结构化 JSON，建议用聪明一点的模型')}</span>${seg('use_build', USE, use.build)}</div>
    <div class="stf-srow"><span class="stf-srow-l">楼层和私信用${hint('写字多，用便宜快的就行')}</span>${seg('use_thread', USE, use.thread)}</div>
  </section>
</div>`;
}

/* 提示词：建站页只给「用不用预设」，详细的条目挑选在设定里 */
export function promptBar() {
    const pc = config().prompt;
    const pill = (n, label, v) => `<label class="stf-tog"><input type="checkbox" name="${n}" ${v ? 'checked' : ''}><span>${label}</span></label>`;
    return `
<section class="stf-api-box stf-prompt-bar">
  <div class="stf-srow"><span class="stf-srow-l">提示词${hint('不用预设：只发论坛自己的规则。跟随酒馆预设：预设里开着的条目一起发过去（装了酒馆助手就交给它跑，正则和脚本也生效）；条目的挑选在「设定 → 提示词」里。')}</span>${seg('pr_preset', [['off', '不用预设'], ['enabled', '跟随酒馆预设'], ['pick', '自己挑']], pc.preset)}</div>
  <div class="stf-srow"><span class="stf-srow-l">用在</span><div class="stf-togs">${pill('pr_build', '建站', pc.onBuild)}${pill('pr_thread', '楼层', pc.onThread)}</div></div>
</section>`;
}

export function promptFields() {
    const pc = config().prompt;
    const { name, items } = presetPrompts();
    const tag = p => p.after ? '<small>后置</small>' : '';
    const row = p => `<label class="stf-pr-item"><input type="checkbox" name="pr_pick" value="${esc(p.id)}" ${pc.picked.includes(p.id) ? 'checked' : ''}><span class="stf-pr-name">${esc(p.name)}</span>${tag(p)}</label>`;
    const on = items.filter(p => p.enabled);
    // 开着的条目默认都用，取消勾的论坛不用（预设本身不动）
    const keep = p => `<label class="stf-pr-item"><input type="checkbox" name="pr_keep" value="${esc(p.id)}" ${(pc.skip ?? []).includes(p.id) ? '' : 'checked'}><span class="stf-pr-name">${esc(p.name)}</span>${tag(p)}</label>`;
    const pill = (n, label, v) => `<label class="stf-tog"><input type="checkbox" name="${n}" ${v ? 'checked' : ''}><span>${label}</span></label>`;
    return `
<div class="stf-prompts">
  <section class="stf-pr-box">
    <div class="stf-srow"><span class="stf-srow-l">预设里的提示词${hint(PRESET_CONFLICT)}</span>${seg('pr_preset', [['off', '不使用'], ['enabled', '开着的条目'], ['pick', '自己选']], pc.preset)}</div>
    <div class="stf-srow stf-pr-scope"><span class="stf-srow-l">用在</span><div class="stf-togs">${pill('pr_build', '建站', pc.onBuild)}${pill('pr_thread', '楼层', pc.onThread)}</div></div>
    <div class="stf-pr-entries">
      <div class="stf-pr-head">${icon('feather')}<b>${esc(name || '当前预设')}</b><span class="grow"></span><small class="stf-pr-count"></small></div>
      <div class="stf-pr-on">${on.length ? on.map(keep).join('') : '<span class="stf-subtle">预设里没有开着的条目</span>'}</div>
      <div class="stf-pr-list">${items.length ? items.map(row).join('') : '<span class="stf-subtle">当前预设没有可用的条目</span>'}</div>
    </div>
  </section>
  <section class="stf-pr-box">
    <div class="stf-pr-cap">自定义提示词</div>
    <div class="stf-grid2">
      <label class="stf-field"><span>前置${hint(CONFLICT)}</span><textarea class="text_pole" name="pr_before" rows="3" placeholder="放在最前面">${esc(pc.before)}</textarea></label>
      <label class="stf-field"><span>后置${hint(CONFLICT)}</span><textarea class="text_pole" name="pr_after" rows="3" placeholder="放在最后面">${esc(pc.after)}</textarea></label>
    </div>
  </section>
</div>`;
}

/* 条目数（22 / 24）跟着勾选变 */
export function wirePrompts(host) {
    const box = host?.querySelector('.stf-prompts');
    if (!box) return;
    const update = () => {
        const mode = box.querySelector('input[name="pr_preset"]:checked')?.value;
        const list = box.querySelectorAll(mode === 'pick' ? 'input[name="pr_pick"]' : 'input[name="pr_keep"]');
        const n = [...list].filter(x => x.checked).length;
        box.querySelector('.stf-pr-count').textContent = list.length ? `${n} / ${list.length}` : '';
    };
    update();
    box.addEventListener('change', update);
}

const val = (form, n) => form.querySelector(`[name="${n}"]`)?.value.trim() ?? '';
const maxOf = (form, n) => Math.max(0, Math.round(Number(val(form, n)) || 0));
const radio = (form, n, dflt) => form.querySelector(`input[name="${n}"]:checked`)?.value ?? dflt;

/* 读一条接口：选的是哪条配置、字段要写成什么 */
export function readEndpoint(form, id) {
    return {
        source: radio(form, `${id}_source`, 'st'),
        pick: val(form, `${id}_pick`),
        data: {
            id: val(form, `${id}_pick`) || undefined,
            url: val(form, `${id}_url`), key: val(form, `${id}_key`), model: val(form, `${id}_model`),
            maxTokens: maxOf(form, `${id}_max`),
        },
        concurrency: id === 'api' ? Math.min(8, Math.max(1, Math.round(Number(val(form, 'api_conc')) || 3))) : undefined,
    };
}

export const readUse = form => ({ build: radio(form, 'use_build', 'main'), thread: radio(form, 'use_thread', 'main') });

/* 把表单选好的接口写进设置：有地址就存成配置库里的那条 */
export function saveEndpoints(form) {
    const main = readEndpoint(form, 'api'), alt = readEndpoint(form, 'api2');
    const patch = { use: readUse(form) };
    const ids = {};
    for (const [k, ep] of [['api', main], ['api2', alt]]) {
        const d = ep.data;
        if (d.url) {
            const id = saveProfile({ ...d, name: d.id ? findProfile(d.id)?.name : undefined });
            ids[k] = id;
        } else ids[k] = ep.pick;
    }
    patch.api = { source: main.source === 'custom' && ids.api ? 'custom' : 'st', profile: ids.api || '', concurrency: main.concurrency };
    patch.api2 = { source: alt.source === 'custom' && ids.api2 ? 'custom' : 'st', profile: ids.api2 || '' };
    saveConfig(patch);
    return patch;
}

export function readPrompt(form) {
    return {
        preset: radio(form, 'pr_preset', 'off'),
        onBuild: form.pr_build ? form.pr_build.checked : true,
        onThread: form.pr_thread ? form.pr_thread.checked : true,
        picked: [...form.querySelectorAll('input[name="pr_pick"]:checked')].map(x => x.value),
        skip: [...form.querySelectorAll('input[name="pr_keep"]:not(:checked)')].map(x => x.value),
        before: form.pr_before?.value ?? '',
        after: form.pr_after?.value ?? '',
    };
}

/* 建站页只有「用不用预设」和「用在」，条目保留设定里的 */
export function readQuickPrompt(form) {
    if (!form.querySelector('input[name="pr_preset"]')) return null;
    return {
        preset: radio(form, 'pr_preset', 'off'),
        onBuild: form.pr_build ? form.pr_build.checked : true,
        onThread: form.pr_thread ? form.pr_thread.checked : true,
    };
}

/* 建站页的摘要：接口一行、提示词一行 */
const epName = ep => (ep?.source === 'custom' ? profileName(findProfile(ep.profile)) : '跟随酒馆');
export function apiSummary(api = config().api, api2 = config().api2, use = config().use) {
    const main = epName(api), sub = epName(api2);
    const b = use?.build === 'sub' ? `建站：副接口（${sub}）` : `建站：主接口（${main}）`;
    const t = use?.thread === 'sub' ? `楼层：副接口（${sub}）` : `楼层：主接口（${main}）`;
    const dt = [api?.concurrency ? `同时 ${api.concurrency} 个` : '', hasHelper() ? '酒馆助手接管请求' : ''].filter(Boolean).join(' · ');
    return { ok: true, text: main, sub: dt, floor: `${b} · ${t}` };
}
export function promptSummary(pc) {
    const { name, items } = presetPrompts();
    if (pc.preset === 'off') return { text: '不用预设', sub: pc.before.trim() || pc.after.trim() ? '有自定义提示词' : '' };
    const on = items.filter(p => p.enabled);
    const n = pc.preset === 'pick' ? pc.picked.length : on.length - on.filter(p => (pc.skip ?? []).includes(p.id)).length;
    const total = pc.preset === 'pick' ? items.length : on.length;
    const where = [pc.onBuild && '建站', pc.onThread && '楼层'].filter(Boolean).join('、') || '都不用';
    return { text: pc.preset === 'pick' ? (name || '当前预设') : `跟随酒馆预设${name ? `：${name}` : ''}`, sub: `${pc.preset === 'pick' ? '选了' : '开着的条目'} ${n} / ${total} · ${where}` };
}

/* 按表单现在的样子算摘要（还没保存时用，建站页底部实时跟着变） */
export function summaryOf(form) {
    const base = config();
    const quick = readQuickPrompt(form);
    const ep = id => ({ source: radio(form, `${id}_source`, 'st'), profile: val(form, `${id}_pick`) });
    return {
        api: apiSummary(ep('api'), ep('api2'), readUse(form)),
        prompt: promptSummary(quick ? { ...base.prompt, ...quick } : base.prompt),
    };
}

const stat = el => el.closest('.stf-api-box')?.querySelector('.stf-api-stat');

/* 下拉选了一条配置：把它的地址/Key/模型填进表单，顺手把来源切到「用配置」 */
export function wireApi(host) {
    const box = host?.querySelector('.stf-api');
    if (!box) return;
    box.addEventListener('change', e => {
        const sel = e.target.closest?.('select[name$="_pick"]');
        if (!sel) return;
        const id = sel.name.replace('_pick', '');
        const p = findProfile(sel.value);
        const set = (n, v) => { const el = box.querySelector(`[name="${id}_${n}"]`); if (el) el.value = v ?? ''; };
        set('url', p?.url);
        set('key', p?.key);
        set('model', p?.model);
        set('max', Number(p?.maxTokens) > 0 ? p.maxTokens : '');
        const del = box.querySelector(`[data-act="api-del"][data-set="${id}"]`);
        if (del) del.disabled = !sel.value;
        if (p) {
            const custom = box.querySelector(`input[name="${id}_source"][value="custom"]`);
            if (custom) custom.checked = true;
        }
    });
}

export const actions = {
    'api-test': async (app, el) => {
        if (el.disabled) return;
        const id = el.dataset.set ?? 'api';
        const form = el.closest('form');
        const ep = readEndpoint(form, id);
        if (!ep.data.url) { app.toast('先填 API 地址', 'error'); return; }
        el.disabled = true;
        el.classList.add('stf-btn-busy');
        const s = stat(el);
        if (s) { s.textContent = ''; s.dataset.ok = ''; }
        try {
            const reply = await testConnection({ source: 'custom', ...ep.data });
            if (s) { s.textContent = '连接成功'; s.dataset.ok = '1'; }
            app.toast(`连接成功：${reply}`, 'success');
        } catch (e) {
            if (s) { s.textContent = '连接失败'; s.dataset.ok = '0'; }
            app.toast(`连接失败：${e?.message ?? e}`, 'error');
            console.warn('[stforum] 测试连接失败', e?.detail ?? e);
        } finally {
            el.disabled = false;
            el.classList.remove('stf-btn-busy');
        }
    },
    /* 读这个接口的模型列表，填进输入框的下拉 */
    'api-models': async (app, el) => {
        if (el.disabled) return;
        const id = el.dataset.set ?? 'api';
        const form = el.closest('form');
        const ep = readEndpoint(form, id);
        if (!ep.data.url) { app.toast('先填 API 地址', 'error'); return; }
        el.disabled = true;
        el.classList.add('stf-btn-busy');
        const s = stat(el);
        if (s) { s.textContent = '读取中…'; s.dataset.ok = ''; }
        try {
            const list = await listModels({ url: ep.data.url, key: ep.data.key });
            MODELS.set(id, list);
            const dl = form.querySelector(`#${id}_models`);
            if (dl) dl.innerHTML = list.map(m => `<option value="${esc(m)}"></option>`).join('');
            const input = form.querySelector(`[name="${id}_model"]`);
            if (input && !input.value && list.length) input.value = list[0];
            if (s) { s.textContent = `${list.length} 个模型`; s.dataset.ok = '1'; }
            app.toast(`读到 ${list.length} 个模型，点模型那一格就能选`, 'success');
        } catch (e) {
            if (s) { s.textContent = '读取失败'; s.dataset.ok = '0'; }
            app.toast(`读取失败：${e?.message ?? e}`, 'error');
            console.warn('[stforum] 读模型列表失败', e?.detail ?? e);
        } finally {
            el.disabled = false;
            el.classList.remove('stf-btn-busy');
        }
    },
    /* 把表单里这条存进配置库（改的还是新建，看下拉选的是哪条） */
    'api-save': (app, el) => {
        const id = el.dataset.set ?? 'api';
        const form = el.closest('form');
        const ep = readEndpoint(form, id);
        if (!ep.data.url) { app.toast('先填 API 地址', 'error'); return; }
        const pid = saveProfile(ep.data);
        saveConfig({ [id]: { profile: pid, source: 'custom' } });
        app.toast('已存进配置库', 'success');
        app.rerender();
    },
    /* 删掉这条配置（主副接口都指着它就一起退回跟随酒馆） */
    'api-del': (app, el) => {
        const id = el.dataset.set ?? 'api';
        const form = el.closest('form');
        const pid = val(form, `${id}_pick`);
        if (!pid) { app.toast('这条还没存，直接改就行', 'error'); return; }
        const used = [config().api, config().api2].filter(ep => ep.profile === pid).length;
        dropProfile(pid);
        const patch = { [id]: { profile: '', source: 'st' } };
        if (used > 1) {
            const other = id === 'api' ? 'api2' : 'api';
            if (config()[other].profile === pid) patch[other] = { profile: '', source: 'st' };
        }
        saveConfig(patch);
        app.toast('删掉了', 'success');
        app.rerender();
    },
};