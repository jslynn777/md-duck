# MD Duck 安装 / Installation

本版本 / This version: **0.2.0 · 本地开发验证版 / Local development build**。本轮用于本机 Mac 升级，不代表 0.2.0 已发布到官网，也不代表本轮已生成 Windows 安装包。 / This build is for a local Mac upgrade. It does not indicate a public 0.2.0 release or a newly built Windows installer.

## 中文

MD Duck 免费使用。Mac 测试包面向 **Apple Silicon Mac（M 系列芯片）**，包内最低系统声明为 macOS 13；实际验证来自一台 macOS 27 的 Mac，其他系统版本尚未验收。本机升级使用本轮核对过的应用包。公开下载的版本与文件以 [mdduck.com 下载页](https://mdduck.com/download/) 为准；该页面可能仍提供旧版本。

本版有本机 ad-hoc 签名，**没有 Developer ID 签名和 Apple 公证**。首次打开可能被 macOS 拦截，不能将其理解为已通过苹果安全检查的正式版。

### 安装与首次打开

1. 更新前退出 MD Duck，并保留旧应用和应用数据备份。把本轮核对过的 `MD Duck.app` 替换到「应用程序」，不要删除应用数据。若拿到的是 DMG，打开后拖入「应用程序」，复制完成后推出映像；若是 ZIP，先解压再放入。随后从「应用程序」打开，避免误开旧副本。
2. 如果提示无法验证开发者或无法检查恶意软件，在确认下载来源可信、文件未被篡改后，打开「系统设置 → 隐私与安全性」，找到 MD Duck 对应的「仍要打开」，再按系统提示确认。
3. 如果没有「仍要打开」，或提示文件已损坏、会损坏电脑，先停止安装，重新从发布页下载并核对校验值。仍无法打开时，将 macOS 版本、芯片型号和提示文字附在反馈中。

这些步骤只允许这一个应用打开。不需要关闭系统整体的安全检查。苹果官方说明：[在 Mac 上安全地打开 App](https://support.apple.com/zh-cn/102445)。

使用下载的安装包时，应核对同一版本提供的 SHA-256。需要核对时，在终端运行 `shasum -a 256`，随后输入一个空格，把下载文件拖进终端，再按回车；将结果与发布页上的值比较。校验值用来核对文件一致性，不替代开发者签名或安全审查。

### 开始使用

打开程序后先点「打开示例」，试试对照阅读、点击英文单词查看音标，以及选中一句话写批注。自己的文章可以用「打开文件夹」「打开文件」或拖进窗口打开。

文章分属不同项目时，点击左侧栏顶部的空间名称 →「添加文件夹…」（侧栏收起时使用左上角空间入口），把独立的本地文章目录分别添加为空间。切换时会恢复该空间上次文章、阅读位置、阅读模式和对照形态；「管理空间」可改显示名称、在独立窗口打开、重新定位搬动的目录或移除快捷入口。移除不会删除文章和阅读记录。不要同时添加互相包含的父子目录。

首次从旧版升级时，原文章库成为第一个空间，设置和阅读位置复制到该空间；旧配置另存为 `settings.pre-spaces.json`。原稿、译文和批注仍在原位置。空间不是云同步，换电脑需自行带走完整文章库，再在新电脑添加。

右侧工作抽屉统一切换「批注 / AI 任务 / 单词」，边缘可以拖动调宽。「交给 AI」提供四种引擎：Codex CLI、Claude Code CLI、Gemini CLI，以及无需 CLI 的内置 API 精准改稿。前三种使用各自的本机登录；Codex 保留沙箱与逐项审批，Windows 还需其沙箱就绪。Claude Code、Gemini CLI 和内置 API 先生成改稿预览，经确认后写回目标文章。内置 API 使用程序设置中的服务与密钥，各服务配置分别保存。

也可以复制空间说明给其他 AI。提交前核对工作目录，完成后回来审阅；停止或接管不会撤销已经保存的文件，任务不会自动完成批注或发布文章。0.2.0 的操作以程序内「使用指南」为准，官网教程可能仍对应公开旧版。

阅读和批注不需要 AI 账户。本地朗读继续使用 Kokoro q8 模型和原有五种声音，第一次请求播放时下载约 92 MB 模型（92,361,116 字节），之后在本机合成。已有模型缓存通过完整性检查后会直接复用。普通启动不会下载模型；首次下载受网络影响，网络受限时仍可阅读和写批注。

双语对照分三层处理：优先保留块 ID 和有效内容指纹锁定的配对；没有标记时根据标题、图片、代码等结构推断对应；差异太大时使用独立双栏。结构推断只影响显示，不会自动改写文件。「检查整篇」列出全文配对和标记问题，点击行号可以定位原文或译文；「锁定当前配对」会先显示预览，经确认才把标记和映射写入文件。配对检查不判断翻译意思是否准确。

0.2.0 起，界面语言、主题、字体、字号、行距、栏宽、声音和语速跨空间共享；阅读位置、当前文章、阅读模式、双语布局和侧栏排序各空间独立。旧偏好在首次启动时迁移，原文章和审阅记录保留。

AI 释义和翻译是可选功能，使用你自己选择的服务商和 API 额度。MD Duck 本身免费，服务商可能对请求收费。在程序设置中填写密钥并测试连接后使用；AI 解释和译文仍需结合原文核对。

批注、单词和译文进度保存在文章旁的 `.review/`，文件夹管理与改动快照保存在文章库的 `.mdduck/`。升级或搬移材料时一起保留这两个隐藏目录和全部文章；应用设置和草稿保存在当前电脑。更新时替换程序即可，不需要删除应用数据。详细操作见 [中文指南](https://mdduck.com/guide/)。

「有改动」筛选和段落前后对照继续保留。首次检查文章只会建立起始快照，无法还原安装前的旧稿；之后用「查看改动」复核，再「标为已查看」。仅打开文章不会清除提示。

## English

MD Duck is free to use. The Mac development build targets **Apple Silicon Macs (M-series chips)**. The package declares macOS 13 as its minimum; testing has taken place on one Mac running macOS 27, and other system versions have not been validated. Use the verified local app bundle for this upgrade. The [MD Duck download page](https://mdduck.com/en/download/) describes public files and may still offer an older version.

This build has a local ad-hoc signature, **without Developer ID signing or Apple notarization**. macOS may block the first launch. This is not a release that has passed Apple's distribution security checks.

### Install and open

1. Quit MD Duck and keep a backup of the old app and its application data. Replace `MD Duck.app` in **Applications** with the verified local bundle; do not remove application data. For a DMG, drag the app into **Applications** and eject the image after copying. For a ZIP, unzip it first. Open the installed app from **Applications** to avoid launching an old copy.
2. If macOS cannot verify the developer or check the app for malicious software, confirm that the download is from a trustworthy source and has not been altered. Open **System Settings → Privacy & Security**, find **Open Anyway** for MD Duck, and follow the confirmation prompts.
3. If **Open Anyway** is unavailable, or macOS says the app is damaged or will damage your computer, stop. Download it again from the release page and compare its checksum. If the problem remains, include your macOS version, chip model and the exact message in your report.

This permits only this app. You do not need to disable system-wide security checks. See Apple's instructions: [Safely open apps on your Mac](https://support.apple.com/en-us/102445).

For a downloaded installer, use the SHA-256 hash supplied for that exact version. To compare a file, type `shasum -a 256` in Terminal, add a space, drag the downloaded file into Terminal and press Return. Compare the output with the release page. A matching checksum confirms file consistency; it does not replace code signing or a security review.

### Start with an article

Choose **Open example** to try side-by-side reading, click an English word for phonetics, and select a sentence to leave a note. Use **Open folder**, **Open a file**, or drag a file into the window for your own articles.

For different projects, click the space name at the top of the left sidebar and choose **Add folder…**. When the sidebar is collapsed, use the compact space control at the top left. Add independent local article folders as spaces. Each space restores its last article, reading position, reading mode and bilingual layout. **Manage spaces** lets you rename the display label, open a separate window, locate a moved folder or remove the shortcut. Removing a space preserves its articles and reading records. Do not register overlapping parent and child folders.

On the first upgrade from an earlier version, the existing library becomes the first space and receives its settings and reading positions. The old configuration is backed up as `settings.pre-spaces.json`; articles, translations and annotations remain where they were. Spaces are not cloud sync: move or sync the complete library yourself, then add it on another computer.

The docked work drawer switches between **Notes / AI / Words** and can be resized from its edge. **Give to AI** offers four engines: Codex CLI, Claude Code CLI, Gemini CLI and built-in API revision. The three CLIs use their own local logins. Codex retains its sandbox and approval requests; Windows also needs its sandbox ready. Claude Code, Gemini CLI and the built-in API prepare a revision preview for your approval before writing the target article. The built-in API uses the service and key from the app settings, with separate saved configurations for each provider.

You can also copy space instructions for another AI. Check the working folder before submitting, then review the saved files. Stopping or taking over does not undo saved files. Tasks do not automatically resolve notes or publish articles. Use the app's built-in guide for 0.2.0; the website guide may still describe the older public version.

Reading and annotations need no AI account. Local speech keeps the same Kokoro q8 model and five voices. The first playback request downloads about 92 MB (92,361,116 bytes); later synthesis runs on your computer. An existing model cache is reused after an integrity check. Opening the app alone does not trigger a download. The first download depends on your network; reading and annotations remain available if it cannot finish.

Bilingual reading uses three levels: block IDs and valid content fingerprints preserve confirmed pairs; headings, images, code and other structure infer correspondence when markers are absent; very different documents fall back to independent columns. Inference affects display without rewriting files. **Check whole document** lists pairing and marker issues, with line links to locate each passage. **Lock current pairing** shows a preview and only writes markers and mappings after you confirm. Pairing checks do not judge translation accuracy.

Since 0.2.0, interface language, theme, typeface, text size, line spacing, column width, voice and speed are shared across spaces. Current article, reading position, reading mode, bilingual layout and sidebar sorting remain specific to each space. Existing preferences migrate on first launch, preserving articles and review records.

AI explanations and translations are optional and use your own provider and API credit. MD Duck is free; the provider may charge for requests. Enter API keys in the app's settings and test the connection before using AI. Check explanations and translations against the original text.

Notes, words and translation progress live in the article's nearby `.review/` folder. Library management and change snapshots live in the library's `.mdduck/` folder. Keep both hidden folders and all articles when backing up or moving your library. App settings and drafts stay on this computer. Replace the app to update; you do not need to delete its application data. See the [English guide](https://mdduck.com/en/guide/).

The **Updated** filter and paragraph comparisons remain available. The first check of an article creates a starting snapshot; it cannot recover drafts from before installation. For later edits, choose **View changes**, review them, then **Mark as viewed**. Opening an article alone does not clear its marker.

## Windows 构建说明 / Windows build guidance

以下为 Windows 构建的通用安装说明；本轮只更新本机 Mac，未生成或发布 0.2.0 Windows 安装包。 / The following describes the Windows build. This local Mac upgrade does not build or publish a Windows 0.2.0 installer.

Windows 构建面向 **Windows 10 及以上 x64**，公开文件以官网下载页为准。安装程序采用每用户安装，通常不要求管理员权限；可选择安装位置，并创建开始菜单入口。已有测试版本可安装到相同位置更新，文章及旁边的 `.review/` 保持原位。Windows ARM 暂未提供安装包。

本地朗读还需要 **Microsoft Visual C++ v14 x64 运行库**。如果未安装或朗读无法启动，可按 [微软官方说明](https://learn.microsoft.com/zh-cn/cpp/windows/latest-supported-vc-redist?view=msvc-170) 安装 x64 运行库；不需要购买 Visual Studio。运行库安装可能要求管理员权限，MD Duck 不会自动安装它。普通阅读、批注和每用户安装不需要这一步。

运行文件名含 `Windows-x64-Setup` 的 EXE 并按向导安装。文件名含 `Portable` 的 EXE 不需要安装，但目前只完成包内容检查，其实际启动和退出清理仍需验收。应用未进行 Windows 发布者签名，系统可能显示来源提示；请核对发布来源与 SHA-256，不要关闭系统防护。校验命令为 `Get-FileHash -Algorithm SHA256 "文件完整路径"`。

The Windows build targets **Windows 10 and later, x64**. Use the website's Downloads page for public files. The installer runs per user, normally without administrator privileges, allows a destination folder and creates a Start menu entry. Install updates into the same location; keep your articles and their `.review/` folders together. There is no Windows ARM installer yet.

Local speech also requires the **Microsoft Visual C++ v14 x64 runtime**. If it is missing or speech cannot start, install the x64 runtime using [Microsoft's official instructions](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist?view=msvc-170). You do not need to buy Visual Studio. Installing the runtime may require administrator privileges; MD Duck does not install it automatically. Reading, annotations and per-user installation do not require this step.

Run the EXE whose name includes `Windows-x64-Setup` and follow the installer. The `Portable` EXE needs no installation, but its launch and cleanup behavior has not yet been accepted; only its packaged payload has been checked. The app has no Windows publisher signature. Verify the download source and SHA-256 if Windows shows a source prompt; do not disable system protection. In PowerShell, use `Get-FileHash -Algorithm SHA256 "full file path"`.
