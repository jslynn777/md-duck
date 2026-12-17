# Phase 5：原生多窗口

开发分支：`feat/v0.2-bilingual-studio`。保留 52px 单行顶栏与纸书阅读界面，没有增加应用内标签栏。

## 使用方式

- 文件 → 新建窗口，或 `Cmd/Ctrl+N`：打开空间选择页。
- 文章右键 / `…` → 在新窗口打开；Mac 用 `Cmd+点击`，Windows 用 `Ctrl+点击`。参考窗口默认收起侧栏。
- 空间下拉的每一项右侧都有新窗口按钮，底部也提供新建窗口。同一空间可以显式打开多次；普通切换到已打开空间时聚焦已有窗口。
- 快速切换面板中，`Enter` 当前窗口打开，`Cmd/Ctrl+Enter` 新窗口打开。
- 每个窗口各自维护文章历史，`Cmd/Ctrl+[` 后退，`Cmd/Ctrl+]` 前进。未完成的段落微调仍需先完成或取消。
- 拖入或通过 `Cmd/Ctrl+Shift+O` 打开空间之外的 Markdown 文件，会创建临时文章窗口。只有主动点击「将所在文件夹添加为空间」才登记目录。
- macOS 的「窗口」菜单保留系统窗口操作，并提供 MD Duck 实现的「合并所有窗口」和「将系统标签页移到新窗口」。合并时使用 `addTabbedWindow` 将现有窗口交给系统分组，不创建 renderer 标签或重载正文。系统标签栏实际可见时预留 64px，应用内工具栏仍为 52px；直接拖拽拆分、菜单拆分或关闭标签后，根据 AppKit 实际状态撤销不再需要的区域。系统标题使用「文章标题 — 空间名」。本次修复与验证范围见下文。

## 数据与并发边界

`reader-session.ts` 按空间共享文件监听、索引更新队列、review 存储、翻译和 AI 任务锁；`reader-view.ts` 按窗口保存文章、阅读布局、侧栏、位置和历史。同一篇文章的正文、批注与单词变更发送给正在阅读它的所有窗口；库变更发送给该空间所有窗口。

文件写入仍通过原有事务锁与路径校验。批注编辑增加保存前的原内容核对：另一窗口已经改过时保留本地草稿并显示最新内容。两窗编辑同一草稿时保留独立副本，保存或删除其中一份不会清除另一份。IPC 的旧响应也不会覆盖刚收到的新变更广播。

空间移除和重定位在其他窗口仍打开该空间时拒绝执行。将临时文章所在文件夹登记为空间也会检查其他临时窗口和后台任务，避免两个服务同时接管一份资料。外部文章定位不会切走其他窗口正在审阅的文章。

`reader-windows.json` 保存窗口恢复记录，包含空间 / 临时文章、文章路径、视图偏好、位置、历史和窗口坐标。它使用有界校验与原子写入，损坏的记录保留原文件，不覆盖；恢复时仍重新检查文件访问权限。关闭或退出前等待各窗口提交阅读位置和草稿，再保存恢复快照。现有空间默认阅读记录仍以最后聚焦的窗口为准。重启恢复为独立窗口，不保存或重建 macOS 原生标签分组。

## 关键文件

| 范围 | 文件 |
| --- | --- |
| 共享服务与独立视图 | `src/main/reader-session.ts`、`reader-view.ts` |
| 窗口路由、菜单与生命周期 | `src/main/index.ts`、`window-routing.ts`、`window-options.ts`、`window-flush.ts`、`native-window-tabs.ts` |
| macOS 真实标签栏状态 | `src/main/native-tab-observer.ts`、`native/mac-window-state/`、`src/preload/native-tabs.ts` |
| 坐标与恢复 | `src/main/window-layout.ts`、`window-state-store.ts` |
| 入口和快捷键 | `src/renderer/src/LibraryPanel.tsx`、`SpaceSwitcher.tsx`、`QuickSwitch.tsx`、`TemporaryFileNotice.tsx` |
| 跨窗口批注保护 | `src/main/review-store.ts`、`src/shared/note-edits.ts`、`src/renderer/src/note-drafts.ts`、`review-sync.ts`、`NoteEditor.tsx` |
| IPC 与退出保存 | `src/preload/index.ts`、`src/renderer/src/App.tsx`、`window-lifecycle.ts` |

## 可复跑验证

```sh
npm run typecheck
npm test
npm run build
node scripts/verify-multiwindow-runtime.cjs
node scripts/verify-bilingual-runtime.cjs
```

两个运行检查均使用临时文章库和独立配置，不读写用户真实资料，不调用付费 AI。运行报告记录当前构建摘要与截图。多窗口脚本检查退出信号后的恢复；系统菜单合并和正常菜单退出另外进行原生桌面检查。

macOS 实现说明：当前 Electron 的 `hiddenInset` 会禁用自动 tabbing，因此只配置 `tabbingIdentifier` 后调用自动合并菜单并不生效。这里保持原有窗口外观，用官方 `addTabbedWindow` 显式建立系统分组。依据：[Electron 原生窗口实现](https://github.com/electron/electron/blob/v44.4.5/shell/browser/native_window_mac.mm)、[BrowserWindow 原生分组 API](https://www.electronjs.org/docs/latest/api/browser-window#winaddtabbedwindowbrowserwindow-macos)。

## Phase 5 首次验收记录（2026-12-07，历史构建）

类型检查、全量 **1,277 项测试 / 104 个文件**和生产构建通过；`git diff --check` 通过。该次构建的证据保留如下，不替代后续原生状态修复的验证：

```text
03d3f4bccf53cb9c3f2285c91a5f9065cde1c3d85ab6b1a8e52924cfdbb89f02
```

| 检查 | 结果与证据 |
| --- | --- |
| 同构建多窗口 Electron 流程 | [run-W5gsyh/report.json](../verification/v02-multiwindow/runtime/run-W5gsyh/report.json)：7 项流程通过、6 张截图；覆盖独立视图与历史、同篇实时更新、草稿分歧与保存冲突、临时文章登记、重启恢复。独立临时配置；付费 API 请求和实际 AI 任务均为 0。 |
| 中断后的恢复 | 同一报告记录先观察窗口状态落盘，再发送 `SIGTERM` 并重启。恢复两篇独立文章、布局、位置和尺寸；此项不冒充正常退出验证。 |
| 最终阅读回归 | [run-Wqtc2y/report.json](../verification/v02-upgrade/phase5-reading-runtime/run-Wqtc2y/report.json)：同构建 12 项流程通过、17 张截图；真实鼠标跨段拖选、批注、段落微调、对照、52px 顶栏、抽屉和外观持久化。 |
| 本机 macOS 原生桌面 | 最终 CUA 实测应用菜单合并为 2 个系统标签，再用应用菜单拆分；两窗均恢复 52px 顶栏，没有残留 64px 空白。此前已实测 3 标签新增、切换、关闭，以及设置弹窗避开系统栏；[原生检查记录](../verification/v02-multiwindow/native/report.json)。 |
| 本机 macOS 正常退出 | 正常 `Cmd+Q` 后重启恢复到 `id:p9`；保存证据：[graceful-saved.json](../verification/v02-multiwindow/native/graceful-saved.json)。与脚本的中断恢复分开记录。 |

阅读运行脚本曾在启动后的首次拖选得到空选区；旧报告未包含输入诊断，原因未确认。脚本补充窗口聚焦检查及小型输入诊断后，在独占 Electron 的三次运行中均通过；没有放宽真实拖选断言或更改产品选择逻辑。

## 追加修复：系统拖拽拆分后的留白（2026-12-07）

首次验收构建仅从应用菜单、关闭与新建标签事件推断分组，因此直接拖出系统标签后可能保留 64px 空白。本次改为通过只读 Node-API 桥读取 `AppKit.tabGroup.isTabBarVisible`；主进程每 250ms 并结合窗口事件检查所有活窗口，只有状态改变才向对应窗口推送。界面继续使用原有 boolean 与 CSS 避让，不添加标签栏、不重建正文、不改动文章资料。

开发构建已经通过本机 CUA 的真实拖拽检查：2 个系统标签直接拖成 1 + 1 独立窗口，两窗均恢复 52px 顶栏且无顶部留白，第二篇文章仍停在 `id:p9`。这项检查修复了上面的历史限制，但不代表全部系统版本、全屏状态或窗口管理组合均已验收。原生桥的技术与安全细节见 [native/mac-window-state/README.md](../native/mac-window-state/README.md)。

- 类型检查、全量 **1,279 项 / 105 个文件**测试、3 项原生模块测试及生产构建通过；11 项打包配置检查通过。原生模块使用稳定 Node-API，Windows 不加载或打入该模块。
- Mac arm64 DMG / ZIP 已生成，包内模块加载、代码签名、代码内容一致性及许可检查通过。应用包 SHA-256：`b0c3435925029cd3ba26d21cd177703c5d9275e34fa5cff33b43bf54e8880ea6`（`app.asar`）。
- 最终包连续 3 次启动恢复通过；[多窗口运行报告](../verification/mac-native-tabs-upgrade-20261207/packaged-runtime/run-ApGQJQ/report.json)的 7 项流程通过。
- 最终包 CUA：原生新建第三个标签、直接拖出文章为独立窗口且剩余两窗继续正确避让；再用 AppKit 注入的 `moveTabToNewWindow` 拆分，顶部空隙自动清除；文章仍在 `id:p9`。[原生验证记录](../verification/mac-native-tabs-upgrade-20261207/native-drag-verification.json)。
- 本机已正常退出并完整备份旧应用、7 个空间的 1,412 个文件与 1,022 个配置文件；备份逐字节核验。已安装同一包，12 月 17 日只读复核确认程序已启动，7 个空间目录及两个窗口保存的文章路径均有效，两个窗口各有偏好和阅读位置记录。未调用用户的 AI 服务。具体备份位置仅保存在本地 [backup-result.json](../verification/mac-native-tabs-upgrade-20261207/backup-result.json)。

### 尚未验收与已知边界

- **Windows 原生桌面尚未测试。** 跨平台实现、类型检查和快捷键单元测试通过，不等同于真实 Windows 标题栏、文件拖入、音频、安装包与退出体验验收。
- macOS 状态现以 AppKit 的实际标签栏为准。开发构建的 2 → 1 + 1 拖拽、最终包的 3 → 2 + 1 拖拽、系统菜单拆分与原生新建已实测；全屏切换和其他系统版本仍需分别验收。
- 原生标签分组不持久化；重启恢复独立窗口。此次记录属于本地源码构建验收，不代表官网包、已安装应用或 Windows 发布包已更新。

## 本地手测清单

Mac 与 Windows 分别执行；macOS 原生合并仅在 Mac 检查。

- 同空间开 A、B 两篇文章，各自切阅读模式、对照形式、侧栏和滚动位置；确认互不跳转。
- 两窗打开同篇，在外部编辑器改稿；分别添加批注和单词，再做一次段落微调，确认另一窗实时更新。
- 两窗同时编辑同一条已保存批注：先保存一窗，另一窗应提示核对，不能静默覆盖；同段未保存草稿应各自保留。
- 检查文章右键、修饰键点击、空间项新窗口按钮、`Cmd/Ctrl+N`、快速切换的两种 Enter。
- 当前窗访问 A → B → C，后退再前进；另一窗不动。后台 AI 定位不同文章时，不应抢走现有阅读页。
- 拖入空间外的 Markdown：出现临时窗口，原空间列表不变；添加文件夹后原批注仍在。另一临时窗未关闭时应先提示关闭。
- 移除 / 重定位一个被其他窗口使用的空间，应提示先关闭其他窗口。
- 新窗口继承尺寸并错开 28px；屏幕边缘、小屏幕和多显示器切换后仍可见。
- 两窗分别滚动后立即正常退出，再启动；核对文章、侧栏、模式、位置和尺寸。只有最后聚焦窗口更新空间默认上次阅读。
- Mac 使用 MD Duck 提供的「合并所有窗口」与「将系统标签页移到新窗口」：核对标题、切窗、新增 / 关闭标签、设置弹窗避让；全部拆出后两窗应保持 52px 顶栏，无 64px 空白。重启后应恢复独立窗口。
- Mac 将 2 个系统标签直接拖成两窗；再合并、增加第 3 个标签、关闭其中一项并再次拖出。每次同时核对拆出窗口和原组剩余窗口：独立窗口无顶部空白，有系统栏时工具按钮不遮挡，文章与阅读位置不变。
- 待补测：真实 Windows 完整走完上述流程；macOS 全屏及其他系统版本的组合路径单独记录，不以单次拖拽成功替代全部验证。
