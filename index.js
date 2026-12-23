/* 入口：魔棒菜单（扩展菜单）为主，顶栏图标、扩展面板卡片、/binge 命令兜底。
 * 你的界面里顶栏抽屉被别的插件接管过（内容被设成 display:none），所以顶栏图标点击直接打开，
 * 不依赖「展开抽屉再点按钮」；也不再放右侧悬浮标签。
 */
import { openForum, closeForum, badgeCount } from './src/app.js';
import { hasForum } from './src/store.js';

const NAME = 'BingeBoard';
const MODULE_NAME = NAME;

/* 魔棒菜单里的一项：酒馆原生扩展菜单的写法 */
const wandHtml = () => `
<div class="extension_container" id="stf-wand-wrap">
  <div id="stf-wand" class="list-group-item flex-container flexGap5 interactable" tabindex="0" title="${NAME}">
    <div class="fa-fw fa-solid fa-clapperboard extensionsMenuExtensionButton"></div>
    <span>${NAME}</span>
    <b class="stf-launch-badge" hidden></b>
  </div>
</div>`;

const drawerHtml = () => `
<div class="stf-drawer drawer" id="stf-drawer" title="${NAME}">
  <div class="drawer-toggle drawer-header" id="stf-toggle">
    <div class="drawer-icon fa-regular fa-comments fa-fw closedIcon"></div>
    <div class="drawer-label">${MODULE_NAME}<b class="stf-launch-badge" hidden></b></div>
  </div>
  <div class="drawer-content" id="stf-drawer-body">
    <div class="stf-drawer-inner">
      <button type="button" id="stf-open" class="menu_button"><i class="fa-regular fa-comments"></i>打开 ${NAME}</button>
      <div class="stf-drawer-note" id="stf-note"></div>
    </div>
  </div>
</div>`;

/* 扩展面板里的一张卡 */
const panelHtml = () => `
<div id="stf-panel-card" class="stf-panel-card">
  <div class="stf-panel-row">
    <b>${NAME}</b>
    <span>把剧情当成一部正在播的剧，看网友怎么聊</span>
  </div>
  <button type="button" class="menu_button" id="stf-panel-open"><i class="fa-regular fa-comments"></i>打开 ${NAME}</button>
</div>`;

function chatId() {
    try { return SillyTavern.getContext().getCurrentChatId?.() ?? null; } catch { return null; }
}

function open() {
    if (document.getElementById('stf-root')) { closeForum(); return; }
    if (!chatId()) globalThis.toastr?.warning?.('先打开一个聊天，再来逛论坛');
    try {
        openForum();
    } catch (e) {
        console.error(`[${NAME}] 打开失败`, e);
        globalThis.toastr?.error?.(`${NAME} 打不开：${e?.message ?? e}`);
    }
}

function paintNote() {
    const note = document.getElementById('stf-note');
    if (note) {
        const id = chatId();
        note.textContent = !id ? '先打开一个聊天' : hasForum(id) ? '点开逛逛，或者在聊天里继续演剧情' : '这个聊天还没有论坛，点开是建站';
    }
    const n = badgeCount();
    for (const b of document.querySelectorAll('.stf-launch-badge')) {
        b.hidden = !n;
        b.textContent = n > 99 ? '99+' : n;
    }
}

/* 魔棒菜单：等它出现再插，插在最后 */
function mountWand() {
    if (document.getElementById('stf-wand')) return;
    const menu = document.getElementById('extensionsMenu');
    if (!menu) return;
    menu.insertAdjacentHTML('beforeend', wandHtml());
    paintNote();
}

function mountDrawer() {
    if (document.getElementById('stf-drawer')) return;
    const holder = document.getElementById('top-settings-holder');
    if (!holder) return;
    holder.insertAdjacentHTML('beforeend', drawerHtml());
    paintNote();
}

function mountPanel() {
    if (document.getElementById('stf-panel-card')) return;
    const host = document.getElementById('extensions_settings2') ?? document.getElementById('extensions_settings');
    if (!host) return;
    host.insertAdjacentHTML('beforeend', panelHtml());
}

function mountAll() {
    mountWand();
    mountDrawer();
    mountPanel();
}

/* 兜底：别的插件重画顶栏或菜单时可能把我们的节点冲掉，隔一会儿补一次 */
function keepAlive() {
    setInterval(() => {
        mountAll();
        if (!document.getElementById('stf-root')) paintNote();
    }, 3000);
}

/* 全部用事件委托：节点被重画也照样能点 */
document.addEventListener('click', e => {
    const el = e.target?.closest?.('#stf-wand, #stf-toggle, #stf-open, #stf-panel-open');
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    // 从魔棒点开的：跟原生菜单项一样把菜单收起来
    if (el.id === 'stf-wand') { const m = document.getElementById('extensionsMenu'); if (m) m.style.display = 'none'; }
    open();
}, true);

/* 键盘也能选中魔棒里的那一项 */
document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (!e.target?.closest?.('#stf-wand')) return;
    e.preventDefault();
    open();
}, true);

/* 聊天框里打 /binge 也能开 */
function addSlash() {
    try {
        const ctx = SillyTavern.getContext();
        const parser = ctx?.SlashCommandParser;
        const cmd = ctx?.SlashCommand;
        if (!parser?.addCommandObject || !cmd?.fromProps) return;
        if (parser.commandExists?.('binge')) return;
        parser.addCommandObject(cmd.fromProps({
            name: 'binge',
            callback: () => { open(); return ''; },
            helpString: `打开 ${NAME}（追剧讨论区）`,
        }));
    } catch (e) {
        console.warn(`[${NAME}] 斜杠命令没加上`, e);
    }
}

function boot() {
    mountAll();
    keepAlive();
    addSlash();
    const ctx = SillyTavern.getContext();
    const { eventSource, eventTypes } = ctx ?? {};
    if (eventSource?.on) {
        eventSource.on(eventTypes.APP_READY, () => {
            mountAll();
            for (const ev of ['CHAT_CHANGED', 'CHAT_DELETED', 'CHARACTER_EDITED']) {
                if (eventTypes[ev]) eventSource.on(eventTypes[ev], () => setTimeout(paintNote, 300));
            }
        });
    }
    /* 魔棒菜单可能在 APP_READY 之后才渲染，头几秒多扫几次 */
    let n = 0;
    const tick = setInterval(() => {
        mountWand();
        if (document.getElementById('stf-wand') || ++n > 40) clearInterval(tick);
    }, 500);
    setInterval(paintNote, 20000);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();

document.addEventListener('stf-badge', paintNote);
document.addEventListener('stf-config', paintNote);
document.addEventListener('stf-close', () => setTimeout(paintNote, 500));