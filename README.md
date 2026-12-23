# BingeBoard · 追剧讨论区

给 SillyTavern 用的「论坛体」扩展：**把一部虚构作品当电视剧追**，观众在论坛里盖楼、撕角色、拉 CP、求资源。

从角色卡 / 世界书 / 聊天记录（可选柏宝书）里读出「这部剧演到哪了」，一次生成一个完整的讨论区——版块、常驻观众、30 个帖子、楼层里的楼中楼，然后每「更新一集」自动长出新贴。

> 改编自 [STForum](https://gitlab.com/meow1206xwx/stforum)（原作者 owo）的 v0.11.6，按「现实世界的观众追一部虚构剧」重写并精简。

---

## 它长什么样

- 顶栏 + 论坛首页（版块/热帖/榜单）+ 帖子页（楼层、楼中楼、点赞、举报）
- 三个私信：**求同人 / 求资源 / 对线**（只有这三种）
- 榜单：角色榜、CP 榜、二创榜
- 设定页：改讨论区名、版块、观众、模型接口、提示词、结算

入口在 **魔棒菜单（扩展菜单）里的 `BingeBoard`**，点一下打开；也支持 `/binge` 命令和扩展面板里的一张卡。

## 三层信息模型

| 层 | 是什么 | 谁能看见 |
| --- | --- | --- |
| 真相层 `work.truth` | 这部剧真实的剧情、谁做了什么、伏笔 | 只有「设定 → 剧情」和你自己看 |
| 已公开层 `work.public[]` | 观众已经看到的剧集内容 | 写帖子时**唯一**依据 |
| 读者认知层 `account.reader` | 每个观众以为的、猜错的、站队的 | 决定他说话的语气和立场 |

所以观众会**猜错**、会**站错 CP**、会为没证据的事吵架——因为他们只知道「已公开」的部分。

## 时间怎么走

不看「过了多久」，看**作品更新了几集**：点一次「更新」，新帖条数 = 2 + 3 × 更新集数。三十集以后翻页翻得动，不会一夜之间冒出两百个帖子。

## 安装

### 电脑（SillyTavern 装在电脑上）

1. 下载本仓库的 zip（或 `git clone`）。
2. 解压后把整个 `BingeBoard` 文件夹放进：
   - Windows：`SillyTavern\data\default-user\extensions\BingeBoard`
   - Linux / macOS：`SillyTavern/data/default-user/extensions/BingeBoard`
3. 确认 `extensions/BingeBoard/manifest.json` 在里面（不要多套一层文件夹）。
4. 刷新酒馆页面（Ctrl+F5），点魔棒 → `BingeBoard`。

### 手机（Android，SillyTavern 跑在手机上）

用 Termux 装的酒馆，目录同样是：

```bash
cd ~/SillyTavern/data/default-user/extensions
git clone https://github.com/FUBA86/BingeBoard.git
```

然后浏览器刷新酒馆页面即可。没有 git 就在手机浏览器里下 zip，用文件管理器解压到上面那个目录。

### 手机（酒馆在电脑上，用手机浏览器打开）

1. 电脑和手机连同一个 Wi-Fi。
2. 改 `SillyTavern/config.yaml`：
   ```yaml
   listen: true
   whitelistMode: false      # 或把手机 IP 加进 whitelist
   ```
3. 重启酒馆，手机浏览器访问 `http://电脑的局域网IP:8000`。
4. 手机上点右上/左上角菜单展开扩展栏 → 魔棒 → `BingeBoard`。

界面已经按 360–430px 做过适配：全屏、底部标签栏、输入框字号 16px（iOS 不会自动放大）、按钮 40px 起。

## 接口

两条接口，各自可以「跟随酒馆」或「用配置」：

- 建站用主接口（要吐结构化 JSON，建议聪明一点的模型）
- 楼层和私信用副接口（写字多，便宜快的就行）

「用配置」有**配置库**：填地址 + Key，点「读取模型」拉列表，点「保存这条」入库。可以存任意多套（中转站、官转、不同模型各一条），下拉选一条自动回填，垃圾桶删掉；被删掉的配置会被自动跳过并退回「跟随酒馆」。

装了 [酒馆助手（JS-Slash-Runner）](https://github.com/N0VI028/JS-Slash-Runner) 时，「跟随酒馆」的请求由它发出——你当前预设、正则、酒馆助手脚本、变量、宏都按插件那套生效。

## 提示词

- **不用预设**：只发论坛自己的规则（最省 token）
- **跟随酒馆预设**：预设里开着的条目一起发过去（装了酒馆助手就交给它跑）
- **自己挑**：在「设定 → 提示词」里逐个挑条目

「用在」可以只让它在建站时生效、或只在楼层时生效。

## 资料源

角色卡 / 世界书 / 聊天记录 / [柏宝书](https://github.com/baibai-git/ST-BaiBai-Book)（时间地点、主角状态、物品、计划、压缩历史）。装了才勾得上。

**不读**酒馆助手的变量。

## 成本

一次「建站」读资料 + 定剧 + 写观众 + 写 30 帖，按模型不同几万到十几万 token。实测：一套 77 条开着的重型预设全带上约 3 万字（≈2 万 token）/请求，所以建议只在「楼层」或「建站」之一用它。

## 已知限制

- 建站是一次性大请求，慢模型可能等几十秒；中途可以停，停下不写半成品。
- 「跟随酒馆」在酒馆助手缺失时退回酒馆自己的 `generateRaw`；某些中转站只回思考内容、正文为空，会明确报「只回了思考」而不是装作成功。

## 目录

```
manifest.json      扩展清单
index.js           入口（注册扩展、魔棒菜单项、/binge 命令）
style.css          全部样式（含手机适配）
src/
  app.js           外壳：顶栏、标签栏、路由、弹窗
  config.js        配置与 API 配置库
  llm.js           生成：跟随酒馆 / 酒馆助手 / 副接口、模型列表
  store.js         数据存取
  ui.js            小工具（图标、头像、时间、转义）
  gen/             build 建站、thread 楼层、settle 结算、prompts 提示词、context 资料
  views/           home 首页、thread 帖子、people 用户、dm 私信、rank 榜单、settings 设定、build 建站、apiform 接口表单
使用说明.md        面向使用者的中文说明书
```

## 致谢

- 原版 [STForum](https://gitlab.com/meow1206xwx/stforum) by owo —— 数据模型和大部分交互都是从这里来的
- [酒馆助手（JS-Slash-Runner）](https://github.com/N0VI028/JS-Slash-Runner) —— 生成流程适配
- 柏宝书 —— 资料源

## 许可

MIT，见 [LICENSE](LICENSE)。原版仓库未附许可证，本仓库仅对 BingeBoard 自身的改动主张 MIT；如原作者有异议请开 issue，我会立刻调整。