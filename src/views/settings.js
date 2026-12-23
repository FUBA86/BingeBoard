/* 讨论区设定：讨论区资料、作品进度、生成、接口、提示词、数据 */
import { config, saveConfig } from '../config.js';
import { forumOf, clearForum, setForum, updateProfile, touch, flush, me } from '../store.js';
import { esc, icon, sw, hint } from '../ui.js';
import { apiFields, promptFields, readPrompt, saveEndpoints, apiSummary, promptSummary, wireApi } from './apiform.js';
import { wiField, fillWi, readWi } from './wi.js';

const TABS = [['forum', '讨论区'], ['work', '这部剧'], ['gen', '生成'], ['api', '接口'], ['prompt', '提示词'], ['data', '数据']];

function forumTab(f) {
    const p = f.profile, g = f.gen;
    return `
<section class="stf-card stf-form">
  <h3 class="stf-card-title">${icon('comments')}讨论区</h3>
  <div class="stf-grid2">
    <label class="stf-field"><span>名字</span><input class="text_pole" name="name" value="${esc(p.name)}" maxlength="12"></label>
    <label class="stf-field"><span>分区 / 副标题</span><input class="text_pole" name="sub" value="${esc(p.sub ?? '')}" maxlength="10"></label>
    <label class="stf-field"><span>标语</span><input class="text_pole" name="slogan" value="${esc(p.slogan ?? '')}" maxlength="30"></label>
    <label class="stf-field"><span>网址</span><input class="text_pole" name="domain" value="${esc(p.domain ?? '')}" maxlength="40"></label>
  </div>
  <label class="stf-field stf-span2"><span>这里的说话方式（会影响所有人怎么讲话）</span><textarea class="text_pole" name="voice" rows="2">${esc(g.voice ?? '')}</textarea></label>
  <label class="stf-field stf-span2"><span>最近在聊（用、隔开）</span><input class="text_pole" name="hot" value="${esc((p.hot ?? []).join('、'))}"></label>
  <div class="stf-grid2">
    <label class="stf-field"><span>角色榜叫什么</span><input class="text_pole" name="rank_char" value="${esc(p.names?.char ?? '角色榜')}" maxlength="8"></label>
    <label class="stf-field"><span>CP 榜叫什么</span><input class="text_pole" name="rank_cp" value="${esc(p.names?.cp ?? 'CP榜')}" maxlength="8"></label>
    <label class="stf-field"><span>二创榜叫什么</span><input class="text_pole" name="rank_fan" value="${esc(p.names?.fan ?? '二创榜')}" maxlength="8"></label>
  </div>
</section>
<section class="stf-card stf-form">
  <h3 class="stf-card-title">${icon('table-columns')}版块</h3>
  ${p.boards.filter(b => b.kind !== 'announce').map((b, i) => `
  <div class="stf-grid2 stf-board-row">
    <label class="stf-field"><span>名称</span><input class="text_pole" name="b${i}_name" value="${esc(b.name)}" maxlength="10"></label>
    <label class="stf-field"><span>简介</span><input class="text_pole" name="b${i}_desc" value="${esc(b.desc)}" maxlength="40"></label>
  </div>`).join('')}
  ${hint('版块的种类（剧情 / 角色 / CP / 考据 / 二创 / 吐槽 / 水楼）决定这里会长出什么样的帖子，改名字不会改种类。')}
</section>`;
}

function workTab(f) {
    const w = f.work;
    return `
<section class="stf-card stf-form">
  <h3 class="stf-card-title">${icon('film')}这部剧</h3>
  <div class="stf-grid2">
    <label class="stf-field"><span>剧名</span><input class="text_pole" name="w_title" value="${esc(w.title)}" maxlength="12"></label>
    <label class="stf-field"><span>类型</span><input class="text_pole" name="w_type" value="${esc(w.type)}" maxlength="8"></label>
    <label class="stf-field"><span>播出平台</span><input class="text_pole" name="w_platform" value="${esc(w.platform ?? '')}" maxlength="20"></label>
    <label class="stf-field"><span>状态</span><select class="text_pole" name="w_status">${['连载', '完结'].map(x => `<option ${w.status === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
    <label class="stf-field"><span>更新到</span><input class="text_pole" name="w_label" value="${esc(w.progressLabel)}" maxlength="12"></label>
    <label class="stf-field"><span>集数（数字）</span><input class="text_pole" type="number" name="w_n" min="1" value="${esc(w.progressN)}"></label>
  </div>
  <label class="stf-field stf-span2"><span>观众已经看到的（一行一条，最多 9 条。帖子只会用这里的内容）</span><textarea class="text_pole" name="w_public" rows="8">${esc((w.public ?? []).join('\n'))}</textarea></label>
  <label class="stf-field stf-span2"><span>真相（只有你和判断剧情的模型看得到，绝不会写进帖子里）</span><textarea class="text_pole" name="w_truth" rows="5">${esc(w.truth ?? '')}</textarea></label>
  ${hint('想让讨论区往前推进：去聊天里继续演剧情，然后点右下角刷新。判断用的就是这里的「真相」和聊天里新发生的事。')}
</section>`;
}

function genTab() {
    const g = config().gen;
    return `
<section class="stf-card stf-form">
  <h3 class="stf-card-title">${icon('sliders')}生成</h3>
  <div class="stf-togs">
    <label class="stf-tog"><input type="checkbox" name="auto" ${g.auto ? 'checked' : ''}><span>点进帖子就自动写</span></label>
    <label class="stf-tog"><input type="checkbox" name="prefetch" ${g.prefetch ? 'checked' : ''}><span>进讨论区预写首页几帖</span></label>
    <label class="stf-tog"><input type="checkbox" name="chat" ${g.chat ? 'checked' : ''}><span>建站时读聊天记录</span></label>
    <label class="stf-tog"><input type="checkbox" name="world" ${g.world ? 'checked' : ''}><span>建站时读世界书</span></label>
  </div>
  <div class="stf-grid2">
    <label class="stf-field"><span>自动更新</span><select class="text_pole" name="refresh">${[['0', '关（推荐）'], ['3', '每 3 分钟'], ['5', '每 5 分钟'], ['10', '每 10 分钟'], ['30', '每 30 分钟']].map(([v, t]) => `<option value="${v}" ${String(g.refresh) === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    <label class="stf-field"><span>热闹程度</span><select class="text_pole" name="lively">${[['0.5', '冷清'], ['1', '正常'], ['1.5', '热闹'], ['2', '很吵']].map(([v, t]) => `<option value="${v}" ${String(g.lively) === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    <label class="stf-field"><span>读几层聊天记录</span><select class="text_pole" name="range">${[20, 50, 100, 200].map(v => `<option value="${v}" ${Number(g.range) === v ? 'selected' : ''}>最近 ${v} 条</option>`).join('')}</select></label>
  </div>
  ${hint('自动更新开着会一直花调用。手动点右下角刷新更省，也更好控制节奏。')}
</section>
<section class="stf-card stf-form">
  <h3 class="stf-card-title">${icon('book')}读哪些世界书</h3>
  <div class="stf-wi-host"></div>
</section>`;
}

function dataTab(f) {
    return `
<section class="stf-card stf-form">
  <h3 class="stf-card-title">${icon('database')}数据</h3>
  ${hint(`存在这个聊天的 metadata 里：${Object.keys(f.threads).length} 个帖子、${Object.keys(f.accounts).length} 个账号。导出后可以导进别的聊天。`)}
  <div class="stf-row-btns">
    <button type="button" class="stf-btn" data-act="export">${icon('download')}导出 JSON</button>
    <label class="stf-btn stf-import">${icon('upload')}导入 JSON<input type="file" accept="application/json,.json" name="import" hidden></label>
  </div>
</section>
<section class="stf-card stf-form stf-danger">
  <h3 class="stf-card-title">${icon('triangle-exclamation')}危险</h3>
  ${hint('重建会删掉现在这个讨论区，重新建一遍。用户发过的帖子会一起清掉。')}
  <button type="button" class="stf-btn stf-btn-danger" data-act="forum-delete">${icon('trash-can', 'fa-regular')}删掉当前讨论区，重新建</button>
</section>`;
}

function view(app, r) {
    const f = app.f;
    if (!f) return '<div class="stf-narrow"><div class="stf-empty">还没有讨论区</div></div>';
    const tab = r.tab ?? 'forum';
    const { text, sub } = apiSummary(config().api, config().api2, config().use);
    const ps = promptSummary(config().prompt);
    const body = tab === 'forum' ? forumTab(f) : tab === 'work' ? workTab(f) : tab === 'gen' ? genTab() : tab === 'data' ? dataTab(f)
        : tab === 'api' ? `<section class="stf-card stf-form">${apiFields()}</section>`
            : `<section class="stf-card stf-form">${promptFields()}</section>`;
    return `
<form class="stf-narrow stf-setpage" data-form="settings">
  <div class="stf-mtabs stf-mtabs-box">
    ${TABS.map(([k, n]) => `<button type="button" class="${k === tab ? 'active' : ''}" data-act="settings-tab" data-t="${k}">${n}</button>`).join('')}
  </div>
  ${tab === 'api' ? `<div class="stf-card stf-form stf-subtle">当前：${esc(text)}${sub ? ` · ${esc(sub)}` : ''}</div>` : ''}
  ${tab === 'prompt' ? `<div class="stf-card stf-form stf-subtle">当前：${esc(ps.text)}${ps.sub ? ` · ${esc(ps.sub)}` : ''}</div>` : ''}
  ${body}
  <div class="stf-savebar"><button type="button" class="stf-btn" data-act="back">返回</button><span class="grow"></span><button class="stf-btn stf-btn-primary" type="submit">${icon('check')}保存</button></div>
</form>`;
}

const lines = s => String(s ?? '').split('\n').map(x => x.trim()).filter(Boolean);

export const views = {
    settings: {
        render: view,
        title: () => '讨论区设定',
        after: async (app, r, el) => {
            wireApi(el);
            if ((r.tab ?? 'forum') !== 'gen') return;
            const host = el.querySelector('.stf-wi-host');
            if (host) { host.innerHTML = wiField(); await fillWi(host, config().gen.wi, {}); }
        },
    },
};

export const actions = {
    'settings-tab': (app, el) => app.replace({ tab: el.dataset.t }),
    'settings-submit': (app, data, form) => {
        const f = app.f;
        const tab = app.route.tab ?? 'forum';
        const v = k => String(data.get(k) ?? '').trim();
        if (tab === 'forum') {
            const boards = {};
            f.profile.boards.filter(b => b.kind !== 'announce').forEach((b, i) => {
                const name = v(`b${i}_name`), desc = v(`b${i}_desc`);
                if (name) boards[b.id] = { name, desc: desc || b.desc };
            });
            updateProfile(f, {
                name: v('name') || f.profile.name, sub: v('sub'), slogan: v('slogan'), domain: v('domain'),
                hot: v('hot').split(/[、,，]/).map(x => x.trim()).filter(Boolean).slice(0, 6),
                names: { char: v('rank_char') || '角色榜', cp: v('rank_cp') || 'CP榜', fan: v('rank_fan') || '二创榜' },
            });
            f.gen.voice = v('voice');
            for (const b of f.profile.boards) if (boards[b.id]) Object.assign(b, boards[b.id]);
        } else if (tab === 'work') {
            Object.assign(f.work, {
                title: v('w_title') || f.work.title, type: v('w_type'), platform: v('w_platform'), status: v('w_status'),
                progressLabel: v('w_label') || f.work.progressLabel, progressN: Math.max(1, Number(v('w_n')) || f.work.progressN),
                public: lines(data.get('w_public')).slice(0, 9), truth: String(data.get('w_truth') ?? '').trim(),
            });
        } else if (tab === 'gen') {
            const wi = readWi(form, config().gen.wi);
            saveConfig({
                gen: {
                    auto: data.get('auto') === 'on', prefetch: data.get('prefetch') === 'on',
                    chat: data.get('chat') === 'on', world: data.get('world') === 'on',
                    refresh: Number(v('refresh')) || 0, lively: Number(v('lively')) || 1, range: Number(v('range')) || 50, wi,
                },
            });
            f.gen.wi = wi;
        } else if (tab === 'api') {
            saveEndpoints(form);
        } else if (tab === 'prompt') {
            saveConfig({ prompt: readPrompt(form) });
        }
        touch();
        flush();
        app.toast('已保存', 'success');
        app.rerender();
    },
    'settings': (app, el) => app.go({ v: 'settings', tab: el?.dataset?.tab ?? 'forum' }),
    export: (app) => {
        const f = app.f;
        const blob = new Blob([JSON.stringify(f, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${f.profile.name}-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    },
    import: async (app, el) => {
        const file = el.files?.[0] ?? document.querySelector('#stf-root input[name=import]')?.files?.[0];
        if (!file) return;
        try {
            const data = JSON.parse(await file.text());
            if (!data || !data.profile || !data.threads) throw new Error('这不是讨论区数据');
            data.schema = 1;
            setForum(app.chatId, data);
            app.toast('导入成功', 'success');
            app.reset({ v: 'home', board: 'all', sort: 'reply', page: 1 });
        } catch (e) {
            app.toast(`导入失败：${e?.message ?? e}`, 'error');
        }
    },
    'forum-delete': (app) => {
        if (!confirm('删掉现在这个讨论区？帖子、账号、私信都会没。')) return;
        clearForum(app.chatId);
        document.dispatchEvent(new CustomEvent('stf-close'));
        app.toast('已删除，下次打开会重新建', 'success');
    },
};