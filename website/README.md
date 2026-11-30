# MD Duck 官网

Astro + TypeScript + CSS 静态网站。站点域名为 `https://mdduck.com`，这是独立于桌面程序的构建项目。

## 本地开发

需要 Node.js 22.12 或更新版本以及 npm。

```sh
npm ci
npm run dev
```

默认地址为 `http://127.0.0.1:4321/`。当前 Astro 的开发服务在后台运行，可以使用 `npx astro dev status`、`npx astro dev logs` 和 `npx astro dev stop` 管理。

```sh
npm run check
npm run build
npm run verify
npm run preview
```

`dist/` 是完整部署产物。网站本身不需要 Node 服务、数据库、账号系统、API Key 或第三方字体服务。

开发服务与生产预览共用 4321 端口。开始开发前，如已有生产预览运行，先执行 `npx astro preview stop`；停止开发服务则使用 `npx astro dev stop`。

## 页面与内容

- 中文页面：`/`、`/guide/`、`/download/`，对应 `src/pages/` 下的页面入口。
- 英文页面：`/en/`、`/en/guide/`、`/en/download/`，对应 `src/pages/en/` 下的页面入口。
- `src/components/HomePage.astro`、`GuidePage.astro`、`DownloadPage.astro`：两种语言共用的首页、指南和下载页面结构。
- `src/layouts/Layout.astro`：共用导航、语言切换、页脚和页面元数据。
- `src/content/guide.md`、`src/content/guide.en.md`：中文与英文指南正文；两份指南使用相同的章节锚点。
- `src/i18n.ts`：语言类型和页面路径转换。
- `/404.html`、`/en/404/`：中文与英文错误页面；实际未知地址的回落行为见部署说明。
- `src/data/release.ts`：唯一的公开版本号、仓库地址和安装包配置入口。
- `src/data/preview.ts`：真实截图信息，不控制版本号或公开安装包。
- `SpacesPreview.astro`、`SpacesGuide.astro`：空间管理、每空间阅读位置、其他 AI 定位和 Codex 本地任务的中英使用说明；能力以 `../docs/SPACE-AI.md` 和当前源码为准。
- `public/examples/md-duck-starter.zip`：默认推荐的入门练习文章库，包含两篇原创双语文章、图片和说明。解压后打开 `md-duck-starter` 文件夹，先读 `01-a-slower-morning`。旧单篇示例地址保留，但不再作为另一套首次使用入口。
- `FirstReadGuide.astro`、`SaveMarkdownGuide.astro`：共享的 `#first-read` 三分钟首次阅读与 `#save-markdown` 聊天改稿保存教程。后者分别提供 `#save-mac`、`#save-windows` 步骤，讲清纯文本、原文件位置、`.md.txt` 和保存后的改动复核。
- `CommunityContact.astro`、`src/data/community.ts`：正文页面共享 `#contact` 联系区，包含 Telegram 交流群和 GitHub 问题入口。链接集中配置；错误页面导航回首页联系区。
- `HomeWalkthrough.astro`：首次阅读之后的五步进阶修改流程，包含 Mac / Windows 提示、进阶演示文件与可复制的 AI 写作/修改规范。首页与下载页的新手入口统一指向 `#first-read`；安装包按钮先于版本和可选 AI 说明。
- `src/styles/global.css`、`home.css`、`pages.css`：米白纸张与红色批注的共用样式。
- `ASSETS.md`：真实程序截图、原创装饰与自托管字体的来源和限制。

页面右上角的语言入口会打开当前页面的另一语言版本，例如 `/guide/` 对应 `/en/guide/`。站点使用静态链接，不保证保留地址中的片段（如 `#ai-setup`）或当前滚动位置。示例 ZIP 由两种语言共用；当前流程截图、录屏、字幕与文字稿分别提供中英文版本。

官网内容对应 `0.1.0-beta.10`，公开下载状态完全由 `src/data/release.ts` 控制。发布准备期间使用 `preparing` 和空下载列表；只有同版本两平台包、对应源码与校验清单验收完成后才改为 `published`，不能把页面内容完成当作安装包已发布。下载入口面向 Apple Silicon Mac（macOS 13+）和 Windows x64（Windows 10+）。Intel Mac、Windows ARM 和 Linux 暂未提供安装包。Mac 构建使用 ad-hoc 临时签名，没有 Apple Developer ID 签名或苹果公证；Windows 安装包没有发布者签名。中英文指南保留各系统的安装提示，不要求关闭系统安全检查。Mac 安装指导依据 [苹果官方说明](https://support.apple.com/zh-cn/102445)。

项目仓库为 [jslynn777/md-duck](https://github.com/jslynn777/md-duck)，项目许可证为 GPL-3.0-or-later。安装包的发布状态由 `release.status` 控制；在公开文件验收完成前保持 `preparing`，不生成下载按钮。免费程序与第三方 AI 服务额度分别说明，AI 服务按需由用户连接。

发布安装包时，先完成同版本包的测试、签名与第三方许可材料检查，再填写已验证的 `artifacts`（`kind`、名称、系统与芯片、真实 HTTPS 下载 URL、大小、SHA-256）。`kind` 只接受 `mac-dmg` 和 `windows-setup`，中英页面共用同一份文件数据，各自显示对应语言的下载与安装说明。`sourceUrl` 指向同版本的 `MD-Duck-{version}-Corresponding-Source.tar.gz`，在开源区域显示「对应源码与朗读构建材料」链接；准备阶段保留 `null`。安装包及对应源码文件实际公开下载完整并核对校验值后，再将 `status` 改为 `published`。首页和指南的版本状态会同步变化，页面不会自动请求 GitHub 或猜测平台。

「检查整篇」的指南在两种语言中使用同一个 `#pairing-check` 锚点。检查报告段落配对和标记结构问题，行号用于返回对应原文或译文，不自动配对或改写文件，也不保证译文语义准确。

文章库管理使用中英共享的 `#library` 锚点，说明真实文件夹双向同步、一次最多 50 篇批量建稿、排序和进度、移动/归档/恢复及关联数据保留。文章库记录在 `.mdduck/`，批注等记录在 `.review/`，备份应覆盖整个文章库；本机批注草稿不等于可随文件夹迁移到其他电脑的数据。

## 部署

参见 [DEPLOYMENT.md](DEPLOYMENT.md)。当前产物可以上传到用户自有服务器；没有创建外部托管项目，也没有改动域名解析。

构建检查覆盖 8 个 HTML 页面：6 个中英文正文页面和 2 个错误页面。验证范围包括文档语言、对应页面的语言切换、站内链接与锚点、静态资源、标题层级、描述和 canonical；6 个正文页面还检查 `zh-CN`、`en`、`x-default` 的 hreflang 与站点地图，错误页面检查 `noindex`。双语发布状态、安装包平台/版本/大小/校验值一致性、指南共享锚点和示例包也纳入检查。安装包可独立部署到服务器的 `downloads/` 目录，构建检查只验证其 URL 和元数据，实际 HTTP 响应、完整字节与哈希由发布步骤验收。这些检查不替代真实服务器上的 HTTPS、域名、404 HTTP 状态与下载验证。


### Practical workflow examples

The recommended first exercise is `md-duck-starter.zip`, opened at its `md-duck-starter` folder. `#first-read` gets the user through reading and saving one note without an AI account or key. `#save-markdown` then explains saving a complete chat reply back to an existing Markdown file on Mac or Windows. It includes a separate approximately 33-second real reader recording in each language, showing the saved-file update, before/after comparison and explicit marking as viewed.

The homepage retains six usage scenarios, beta.10 captures in both interface languages, and a 108-second captioned screenshot walkthrough in each language. These longer films are not continuous recordings and do not show a submitted Codex task. The advanced `md-duck-workflow.zip` contains eleven articles, per-article assets, before/after reference snapshots, and bilingual instructions/prompts. For this advanced package only, open the extracted `library/`, not the package root. Read the original first so the reader can compare a later save with its confirmed baseline.

- Build the starter, workflow and three-space example ZIPs: included in `npm run build`.
- Refresh the 108-second screenshot films manually: `python3 scripts/build-workflow-video.py` with Pillow and ffmpeg available. The new `md-duck-save-review-{zh,en}.mp4` files have separate real-capture provenance in `ASSETS.md`; do not regenerate them from still images. The site build itself does not need capture or video-production tools.
- Screenshots and media provenance: `ASSETS.md`.
- Publication steps describe handing approved files to an external tool; MD Duck remains a reader and reviewer.

### Article spaces (beta.10)

The homepage and guide explain beta.10 spaces and the optional Codex workflow. Shared anchors are `#spaces`, `#ai-location` and `#codex-tasks`. Feature notices and download metadata share the same release version and status. The guide explains per-space reading preferences, shared AI service settings, local-only identities, actual file permissions, task approvals, stopping and review before publication. The original five-step workflow and four AI prompts remain available; older beta.7 users receive an explicit update note for space switching.

`src/data/preview.ts` selects actual captures under `public/images/spaces/`, including English-interface captures for the English site. Missing captures render no mock image. The captures are from Mac and do not constitute Windows acceptance evidence. The Codex image shows a request before submission, not a running or completed task. The short silent switching video is localized, optional playback and has a readable description. See `ASSETS.md` for provenance.

### Project history and current workflow

The homepage `#history` journal uses `src/data/history.ts`, with public release dates and changes checked against each linked GitHub release. The current-download marker derives from `release.ts`. Update this data when publishing a new desktop version; website changes alone are not a new desktop release.

The guide preserves existing anchors and starts with `#first-read`, the Mac/Windows installation links and `#save-markdown`. `#choose-workflow` explains loose drafts, a series or multiple projects. `#choose-ai` now distinguishes three different purposes: external AI chat with manual saving when it lacks file access; optional local Codex tasks using an installed, signed-in CLI; and optional in-reader word explanation/translation using a provider API key. The five-step advanced walkthrough and four copyable prompts remain usable. `src/shared/authoring-guide.ts` in the desktop application is not changed by this website revision.

The spaces ZIP now builds reproducibly from `public/examples/md-duck-spaces/`. It includes the product-inquiry article shown in the updated screenshots, plus the previous three-space examples and their license. Do not include generated `.mdduck/`, `.review/`, profiles, space IDs or machine paths in the sample archives.

### Community contact

`#contact` is shared by all six content pages. `src/data/community.ts` currently points to the public Telegram group `https://t.me/mdduckcommunity` and `https://github.com/jslynn777/md-duck/issues`. The navigation label and contact copy are localized. This is an external contact link, not a chat widget, account connection or article-upload feature. Confirm the destination group identity and GitHub URL before changing either link. Do not publish a personal phone number, private messages, login tokens or API keys in website content.

This website update does not add download analytics or desktop telemetry. Download counts, unique people, installations and active use remain different measurements. Production deployment is a separate step; implementation and a successful local build do not by themselves establish that these additions are live.
