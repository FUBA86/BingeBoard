/* 建站页：一句要求 + 选资料 + 接口/提示词 + 进度。每一步失败都能从这一步重试，关掉再回来也能接着建 */
import { config, saveConfig } from '../config.js';
import { jobOf, saveJob, clearJob, setForum, forumOf } from '../store.js';
import { newJob, runJob, revive, STEPS, snapshot } from '../gen/build.js';
import { apiFields, promptBar, apiSummary, promptSummary, readQuickPrompt, summaryOf, saveEndpoints, wireApi } from './apiform.js';
import { hasHelper } from '../llm.js';
import { hasBook } from '../gen/context.js';
import { esc, icon, hint, sw } from '../ui.js';

let job = null, ctrl = null;

const RUNNING = new Set(['read', 'setup', 'cast', 'list']);

function stepState(j, i) {
    if (j.status === 'done' || j.step > i + 1) return 'done';
    if (j.step === i + 1) return j.status === 'error' ? 'err' : j.status === 'running' ? 'run' : 'wait';
    return 'wait';
}

function view(app) {
    const f = app.f;
    const chatId = app.chatId;
    const j = job ?? (chatId ? jobOf(chatId) : null);
    const api = apiSummary(config().api, config().api2, config().use);
    const pr = promptSummary(config().prompt);
    const running = j?.status === 'running';
    if (!chatId) return `<div class="stf-narrow"><div class="stf-empty">先打开一个聊天，再来建讨论区</div></div>`;
    if (f && !j) return `<div class="stf-narrow"><div class="stf-empty">这个聊天已经有讨论区了</div><button class="stf-btn stf-btn-primary" data-act="tab" data-to="home">进去看看</button></div>`;

    const src = j?.src ?? { card: true, world: true, chat: true, book: true, range: config().gen.range };
    const bookOk = hasBook();
    const progress = `
<section class="stf-card stf-build-prog">
  <h3 class="stf-build-h">${running ? `${icon('spinner', 'fa-solid fa-spin')}正在建…` : j?.status === 'error' ? `${icon('triangle-exclamation')}建站中断了` : j?.step ? `${icon('pause')}建到一半` : '还没有开始'}</h3>
  <ol class="stf-steps">
    ${STEPS.map(([k, name], i) => {
        const st = stepState(j ?? { step: 0, status: 'idle' }, i);
        return `<li class="stf-step ${st}"><span class="stf-step-dot">${st === 'done' ? icon('check') : st === 'run' ? icon('spinner', 'fa-solid fa-spin') : i + 1}</span><span class="stf-step-name">${name}</span>${st === 'run' && j?.chars ? `<span class="stf-step-n">${Math.round(j.chars)} 字</span>` : ''}</li>`;
    }).join('')}
  </ol>
  ${j?.sub && running ? `<div class="stf-subtle">${esc(j.sub)}</div>` : ''}
  ${j?.small && running ? `<div class="stf-subtle">${icon('comment-dots', 'fa-regular')} ${esc(j.small)}</div>` : ''}
  ${j?.status === 'error' ? `<div class="stf-err"><b>${esc(j.error)}</b>${j.detail ? `<details><summary>看详细</summary><pre>${esc(String(j.detail).slice(0, 4000))}</pre></details>` : ''}</div>` : ''}
</section>`;

    if (j && (running || j.status === 'error' || j.step)) {
        return `<div class="stf-narrow stf-buildpage">
  ${progress}
  <div class="stf-row-btns">
    ${running ? `<button class="stf-btn" data-act="build-cancel">${icon('xmark')}停下</button>` : `<button class="stf-btn stf-btn-primary" data-act="build-go">${j.status === 'error' ? `${icon('rotate-right')}从这一步重试` : `${icon('play')}接着建`}</button>`}
    <button class="stf-btn" data-act="build-reset">${icon('trash-can', 'fa-regular')}重新开始</button>
  </div>
  ${hint('建站中途可以关掉页面。回来点「接着建」，已经建好的部分不会重来。')}
</div>`;
    }

    return `<form class="stf-narrow stf-buildpage" data-form="build-start">
  <section class="stf-card stf-form">
    <h3 class="stf-card-title">${icon('comments')}给这个讨论区一句话</h3>
    <textarea class="text_pole" name="hint" rows="3" data-keep="hint" placeholder="比如：一个追《…》的贴吧，现在播到第 12 集，大家在吵男主到底有没有认出女主"></textarea>
    <label class="stf-tog"><input type="checkbox" name="strict"><span>完全照这句话来</span></label>
    ${hint('不写也行：会按角色卡、世界书和聊天记录自己推。资料越清楚，建出来的讨论区越像真的。')}
  </section>
  <section class="stf-card stf-form">
    <h3 class="stf-card-title">${icon('book')}读哪些资料</h3>
    <div class="stf-togs">
      <label class="stf-tog"><input type="checkbox" name="card" ${src.card !== false ? 'checked' : ''}><span>角色卡</span></label>
      <label class="stf-tog"><input type="checkbox" name="world" ${src.world !== false ? 'checked' : ''}><span>世界书</span></label>
      <label class="stf-tog"><input type="checkbox" name="chat" ${src.chat !== false ? 'checked' : ''}><span>聊天记录</span></label>
      <label class="stf-tog${bookOk ? '' : ' stf-tog-off'}"><input type="checkbox" name="book" ${bookOk && src.book !== false ? 'checked' : ''}${bookOk ? '' : ' disabled'}><span>柏宝书</span></label>
    </div>
    <label class="stf-field"><span>聊天读多少</span><select class="text_pole" name="range">${[20, 50, 100, 200].map(v => `<option value="${v}" ${Number(src.range) === v ? 'selected' : ''}>最近 ${v} 条</option>`).join('')}</select></label>
    ${hint('这部剧是聊天里那条故事线拍出来的。角色卡和世界书决定人物和设定，聊天记录决定已经播到哪。柏宝书是「现在走到哪」的补充：时间地点、主角状态、物品、计划、压缩过的历史都在这里，装了勾上更贴。')}
    ${bookOk ? '' : `<div class="stf-subtle">没检测到柏宝书（STBaiBaiBook），这一项先关着。</div>`}
    ${j?.data?.src?.info ? `<div class="stf-subtle">上次实际读到的：角色卡 ${(j.data.src.info.chars ?? []).length} 张 · 世界书 ${j.data.src.info.world ?? 0} 字 · 聊天 ${j.data.src.info.chat ?? 0} 条 · 柏宝书 ${j.data.src.info.book ?? 0} 字</div>` : ''}
  </section>
  <section class="stf-card stf-form">
    <h3 class="stf-card-title">${icon('plug')}接口</h3>
    ${hasHelper() ? `<div class="stf-subtle">检测到酒馆助手：跟随酒馆时请求由它发，预设、正则、脚本、变量都按插件那套生效。</div>` : ''}
    ${apiFields()}
  </section>
  <section class="stf-card stf-form">
    <h3 class="stf-card-title">${icon('feather')}提示词</h3>
    ${promptBar()}
  </section>
  <section class="stf-card stf-form stf-build-api">
    <div class="stf-build-line"><span>现在</span><b>${esc(api.text)}</b><small>${esc(api.floor)}</small></div>
    <div class="stf-build-line"><span>提示词</span><b>${esc(pr.text)}</b><small>${esc(pr.sub)}</small></div>
    <button class="stf-btn stf-btn-primary stf-btn-block" type="submit">${icon('wand-magic-sparkles')}开始建</button>
    ${hint('会先读资料，再一次定下这部剧和讨论区、写常驻观众、写 30 个帖子。中途可以停下。')}
  </section>
</form>`;
}

async function start(app, opts) {
    const chatId = app.chatId;
    job = newJob(chatId, opts);
    await run(app);
}

async function run(app) {
    const chatId = app.chatId;
    if (!job || ctrl) return;
    ctrl = new AbortController();
    const save = () => saveJob(chatId, snapshot(job));
    const f = await runJob(job, { signal: ctrl.signal, onUpdate: () => { save(); app.rerender(); } });
    ctrl = null;
    save();
    if (f) {
        f.gen.built = Date.now();
        setForum(chatId, f);
        clearJob(chatId);
        job = null;
        config().gen.ready = true;
        app.toast('建好了', 'success');
        app.reset({ v: 'home', board: 'all', sort: 'reply', page: 1 });
    }
}

/* 底部那两行摘要跟着表单走：换主/副接口、换提示词，不用先提交也能看见会怎么发 */
function wireSummary(el) {
    const form = el?.querySelector('[data-form="build-start"]') ?? document.querySelector('#stf-root [data-form="build-start"]');
    const box = form?.querySelector('.stf-build-api');
    if (!form || !box) return;
    wireApi(form);
    const paint = () => {
        const s = summaryOf(form);
        const lines = box.querySelectorAll('.stf-build-line');
        if (lines[0]) lines[0].innerHTML = `<span>现在</span><b>${esc(s.api.text)}</b><small>${esc(s.api.floor)}</small>`;
        if (lines[1]) lines[1].innerHTML = `<span>提示词</span><b>${esc(s.prompt.text)}</b><small>${esc(s.prompt.sub)}</small>`;
    };
    form.addEventListener('change', paint);
    form.addEventListener('input', e => { if (e.target?.matches('input[name^="api"], input[name^="api2"]')) paint(); });
}

export const views = {
    build: {
        render: view,
        title: () => '建讨论区',
        after: (app, r, el) => {
            wireSummary(el);
            const chatId = app.chatId;
            if (job || !chatId) return;
            const snap = jobOf(chatId);
            if (snap && snap.status !== 'done') {
                job = revive(chatId, snap);
                app.rerender();
            }
        },
    },
};

export const actions = {
    'build-start-submit': async (app, data, form) => {
        // 建站页上的接口和提示词选择也存下来，下次进来还是这套
        const quick = readQuickPrompt(form);
        saveEndpoints(form);
        if (quick) saveConfig({ prompt: { ...config().prompt, ...quick } });
        const src = {
            card: data.get('card') === 'on', world: data.get('world') === 'on', chat: data.get('chat') === 'on',
            book: data.get('book') === 'on',
            range: Number(data.get('range')) || 50, wi: config().gen.wi ?? null,
        };
        await start(app, { hint: String(data.get('hint') ?? '').trim(), src, strict: data.get('strict') === 'on' });
    },
    'build-go': async (app) => {
        if (!job) {
            const snap = jobOf(app.chatId);
            if (snap) job = revive(app.chatId, snap);
        }
        if (job) await run(app);
    },
    'build-cancel': (app) => {
        ctrl?.abort();
        ctrl = null;
        if (job) { job.status = 'paused'; saveJob(app.chatId, snapshot(job)); }
        app.rerender();
    },
    'build-reset': (app) => {
        ctrl?.abort();
        ctrl = null;
        job = null;
        clearJob(app.chatId);
        app.rerender();
    },
};