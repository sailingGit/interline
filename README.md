<div align="center">
  <img src="assets/logo.svg" width="72" height="72" alt="Interline" />
  <h1>行间翻译 Interline</h1>
  <p><strong>原文和译文一行一行对照着读。</strong></p>
  <p>Chrome 扩展：双语网页翻译、划词翻译、YouTube 双语字幕。</p>
</div>

## 功能

| 功能 | 说明 |
| --- | --- |
| 双语网页 | 译文插在每段原文下方，短标题、菜单项直接接在原文后面；只翻译滚动到附近的段落，省请求 |
| X / Twitter | 只翻推文、回复、引用和个人简介，译文另起一行；名字、@账号、按钮和计数不翻 |
| iframe 与 Web Components | 页面里的 iframe（包括跨域和后加载的）跟着整页一起翻译；Shadow DOM 组件里的文字也会翻译，开放和封闭的都支持 |
| 逐行翻译 | 推文、聊天消息这类用换行或 `<br>` 分行的文字，每一行的译文紧跟在这一行下面 |
| 悬浮按钮 | 页面右侧贴边的小按钮，点一下翻译整页，再点恢复原文；可以上下拖动，也可以在设置里关掉 |
| 动态内容 | 无限滚动、单页应用、后加载的评论都会自动翻译；文字变了会重新翻译 |
| 划词翻译 | 选中文字后出现翻译按钮，弹出卡片，可以复制、朗读；也可以用右键菜单 |
| YouTube 双语字幕 | 原文在上、译文在下，提前批量翻译后面的字幕；自动生成的字幕会重新断句 |
| 点词查词 | 点字幕里的单词会暂停视频并显示翻译 |
| 逐句暂停 | 可选：每句字幕播完自动暂停，适合跟读 |
| 翻译引擎 | Google 翻译（免费，不需要 Key）、OpenAI，或任何兼容 OpenAI 的服务（DeepSeek、Kimi、Ollama…） |
| 本机 Agent | 用本机已登录的 Kimi CLI、Codex、Antigravity (agy) 翻译，经 ACP 协议，不需要 API Key |
| 译文样式 | 普通、淡色、虚线下划线、高亮背景 |
| 总是翻译 | 按网站记住，打开就自动翻译 |
| 快捷键 | `Alt+A` 切换翻译 / 原文 |

## 安装

```bash
npm install
npm run build
```

打开 `chrome://extensions`，开启「开发者模式」，点「加载已解压的扩展程序」，选择 `dist` 目录。

## 用本机 Agent 翻译（ACP）

扩展不能直接启动本机程序，所以由一个小的桥接程序（`bridge/`，Node 写的 Chrome native messaging host）按 [Agent Client Protocol](https://agentclientprotocol.com) 启动 Agent。Agent 用的是它自己在本机的登录，扩展碰不到任何 Token。

1. 先在终端里装好并登录要用的 Agent：

   | Agent | 启动命令 | 登录 |
   | --- | --- | --- |
   | Kimi CLI | `kimi acp`（或 `kimi-cli acp`） | 运行 `kimi`（或 `kimi-cli`），输入 `/login` |
   | Codex | `codex-acp`：`npm i -g @agentclientprotocol/codex-acp`（旧包 `@zed-industries/codex-acp` 已停更，读不了新版 Codex 的配置） | `codex login` |
   | Antigravity | `agy acp` | 运行 `agy` |

   其他支持 ACP 的 Agent（比如 `opencode acp`、`gemini --acp`）可以在设置里选「自定义命令」。

2. 注册桥接程序（macOS 和 Linux；会写到本机 Chrome、Edge、Brave、Arc、Vivaldi 的配置目录）：

   ```bash
   npm run build
   npm run bridge:install
   ```

   扩展不是从本项目的 `dist` 加载的，就带上扩展 ID：`npm run bridge:install -- --id <ID>`。设置页的「检查连接」会显示带好 ID 的命令。卸载用 `npm run bridge:uninstall`。

3. 在 `chrome://extensions` 重新加载扩展，在设置里把翻译引擎换成「本机 Agent（ACP）」，选好 Agent，点「检查连接」。

翻译只需要文字，所以桥接程序不给 Agent 文件和终端能力，拒绝它的一切权限请求；Agent 有只读或计划模式时切到这个模式，并在一个空目录里运行；它一开始调用工具，这一批就作废并停下。网页上的文字可能藏着给 AI 的指令，这几条就是为此设的。Agent 比直接调 API 慢不少，每批几秒到几十秒。Agent 登录过期时，有的（比如 Kimi CLI）不报错，只回一段空内容，插件会提示「可能需要重新登录」。日志在系统临时目录的 `interline-bridge.log`。

## 开发

| 命令 | 作用 |
| --- | --- |
| `npm run build` | 打包到 `dist` |
| `npm test` | 单元测试：文本过滤、分批、引擎请求与解析、字幕解析，以及用模拟 Agent 测桥接程序 |
| `npm run test:e2e` | 在真实 Chromium 里加载扩展，用本地模拟的翻译服务和播放器跑完整流程 |
| `npm run smoke` | 调用真实的 OpenAI（或兼容接口）翻译几段网页文字和字幕，会花一点钱；Key 从 `.env.local` 读取 |
| `npm run smoke:agents` | 让本机装好的每个 Agent 经桥接程序翻译三句话，会用一点各账号的额度；可以只测几个：`npm run smoke:agents -- kimi codex` |
| `npm run package` | 打包成 `release/interline-<版本>.zip` |
| `npm run icons` | 从 `assets/*.svg` 生成图标 |

Playwright 找不到浏览器时，用 `CHROMIUM_PATH` 指向本机的 Chromium。

## 结构

| 文件 | 作用 |
| --- | --- |
| `src/background.js` | 所有翻译请求都经过这里：缓存、调用引擎、快捷键、右键菜单 |
| `src/engines.js` | Google 批量接口、OpenAI 兼容接口和本机 Agent |
| `src/agents.js` | 支持的 ACP Agent 和它们的启动命令 |
| `src/bridge.js` | 后台和本机桥接程序之间的连接 |
| `bridge/host.mjs` / `bridge/acp.mjs` | 桥接程序：启动 Agent、ACP 客户端、拦截工具调用 |
| `bridge/install.mjs` | 把桥接程序注册到浏览器 |
| `src/sites.js` | 网站规则：在界面文字多的网站（如 X）上只翻用户写的内容 |
| `src/tabs.js` | 装扩展之前就打开的标签页，第一次使用时补注入脚本 |
| `src/page.js` | 找出网页里的段落，按可见性排队翻译，监听页面变化 |
| `src/ui.js` | 划词按钮、翻译卡片、错误提示，放在 Shadow DOM 里，不受页面样式影响 |
| `src/youtube-hook.js` | 运行在 YouTube 页面里，把播放器拿到的字幕复制给扩展 |
| `src/youtube.js` / `src/subtitles.js` | 解析字幕、断句、同步渲染双语字幕 |

## 数据与隐私

要翻译的文字只发给你选的翻译引擎：Google 翻译、OpenAI、你填的 API 地址，或你选的本机 Agent（再由它发给它自己的服务）。API Key 只保存在本机浏览器里。扩展不收集任何数据。

## 还没做

- PDF 翻译、漫画（图片）翻译
- Netflix 等其他视频网站的字幕
- 只显示译文模式、输入框翻译、鼠标悬停翻译

## 许可

[MIT](LICENSE)。`src/icons/agents/` 里的 Kimi、Codex、Antigravity 图标归各自公司所有，只用来在设置里标明对应的 Agent。
