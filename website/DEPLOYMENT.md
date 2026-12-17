# mdduck.com 部署说明

## 产物

在本目录运行 `npm ci`、`npm run check`、`npm run build`、`npm run verify`。上传 `dist/` 内的内容作为网站根目录，不要上传整个项目、`node_modules/` 或桌面程序的数据目录。

本网站是静态站点。可以由服务器现有 Nginx、Caddy 或其他静态文件服务托管，无需启动 Astro/Node 进程。具体配置在确认现有服务器、站点目录和 HTTPS 方案后再执行。

## 站点需要的行为

1. `https://mdduck.com/` 显示中文首页，`https://mdduck.com/en/` 显示英文首页。
2. `/guide/`、`/download/`、`/en/guide/`、`/en/download/` 分别读取相应目录的 `index.html`；目录页面的无尾斜杠地址重定向到带尾斜杠版本。中英文页面都应可直接访问，不依赖浏览器语言或客户端脚本跳转。
3. 普通未知地址返回中文 `404.html`，`/en/` 下的未知地址返回英文 `en/404/index.html`，HTTP 状态均为 404。两份错误文档作为 nginx 的内部错误响应；直接访问 `/404.html` 或 `/en/404/` 也返回 404。按语言回落必须配置并验证服务器规则，不会仅因英文文件存在而自动生效。不要把未知路径重写为首页，也不要将错误响应改成 200。
4. 主站域名固定为 `mdduck.com`，HTTP 重定向到 HTTPS。`www.mdduck.com` 的 HTTP 和 HTTPS 请求以 301 永久跳转到 `https://mdduck.com`，保留原路径和查询参数；HTTP 的 ACME 验证目录保留给证书续期。
5. `robots.txt` 与 `sitemap.xml` 可直接访问。站点地图包含 6 个正文页面的中英地址与 hreflang，不包含两份错误页面。
6. HTML 和非哈希文件（图片、示例 ZIP）不设置永久缓存；`/_astro/` 中带内容哈希的文件可长期缓存。
7. 示例 ZIP 和安装包返回正确的文件类型。安装包可放在独立的 `downloads/` 目录，版本化文件名在上传后不覆盖；支持完整下载并核对 SHA-256。对较大文件检查 HTTP Range 响应，便于中断后继续下载。

## 当前目标核对（2026-11-30 的只读检查）

不要把旧发布记录中的服务器 IP 当作当前目标。每次发布前重新查询 `mdduck.com` 的 DNS，使用已有可信 SSH 主机记录连接，并对比服务器首页与公开 HTTPS 首页的字节和哈希。2026-11-30 的只读核实结果：A 记录为 `212.23.197.175`，`root@212.23.197.175` 的现有 BatchMode 认证可用；旧记录中的 `45.94.40.14` 已不是本次核实到的主站目标。不要为了重试而关闭主机身份检查或替换已有钥匙。

本次核对时，`/www/wwwroot/mdduck.com/current` 指向 `/www/wwwroot/mdduck.com/releases/20261124-spaces-workflow`，公开首页与该目录 `index.html` 的 SHA-256 相同，`downloads/` 中保留 14 个文件。主配置为 `/www/server/panel/vhost/nginx/mdduck.com.conf`，主站访问日志为 `/www/wwwlogs/mdduck.com.log`。迁移后的主站及 www HTTP-01 ACME 目录为 `/var/www/acme`；当前 www 配置使用 `/etc/letsencrypt/live/mdduck.com/fullchain.pem`，与主站共用证书，已不是原来的独立 www 证书配置。旧证书、续期任务和路径说明属于历史记录，操作前须读取当前机器的实际配置。核对证据位于 `../verification/website-onboarding-20261130/server-target-verification.json`。这些是检查时的状态，不代表后续发布已完成。

## 发布与回滚

先上传到新的版本目录，验证完整后再切换站点根目录或 `current` 链接。保留上一份产物用于回滚。不要在没有备份的情况下覆盖现有网站或修改其他站点配置。

每次上线前读取现有服务器配置与当前网站状态，确认站点目录和 HTTPS 不受其他站点影响。公开安装包不是介绍站上线的技术前提；安装包尚未验收时，页面保持准备状态。

### www 跳转与证书续期

`www` 的跳转配置位于 `/www/server/panel/vhost/nginx/mdduck-www-redirect.conf`。仓库中的 `server/www-redirect.conf` 记录的是 2026-11-20 配置，不应直接覆盖迁移后的实机文件：2026-11-30 读取到的配置使用 `/var/www/acme`，并引用主站证书 `/etc/letsencrypt/live/mdduck.com/fullchain.pem`。本次静态网站发布不需要修改这些配置。不要在其他站点配置中重复添加 `server_name www.mdduck.com`；如以后合并到面板管理，应先核对当前配置和证书。

2026-11-20 的历史部署使用 Certbot 管理 `www` 证书，证书目录为 `/etc/letsencrypt/live/www.mdduck.com/`，HTTP-01 webroot 当时是 `/www/wwwroot/mdduck.com`。2026-11-30 已核实迁移后 Nginx 的 ACME root 为 `/var/www/acme`，不能继续把旧 webroot 当作固定值。先读取当前证书、续期配置及验证目录，再执行维护；保留 `/.well-known/acme-challenge/` 的 HTTP 文件访问，不要把验证文件写进会轮换的 `current` 目录。

2026-11-20 的原服务器使用 `certbot.timer` 自动检查续期；当时独立 www 证书的 deploy hook 为 `/usr/local/sbin/mdduck-www-cert-reload`，源码是 `server/renew-www-certificate.sh`。该历史脚本仅处理 `www.mdduck.com` 证书，先检查 Nginx 配置再平滑重载；它不代表新服务器当前使用的续期链路。新服务器的 timer、hook 与证书续期配置须另行读取确认，不在本次静态发布验证范围。不要新增重复续期任务，也不要把私钥提交到仓库或放进公开目录。

原服务器曾用 `certbot renew --cert-name www.mdduck.com --dry-run --run-deploy-hooks --no-random-sleep-on-renew --non-interactive` 验证独立 www 证书续期；不要把这个历史命令直接作为迁移后共用证书的验证命令。今后维护应使用实机确认过的证书名称、webroot 和 hook。2026-11-20 配置备份与回执的历史路径为 `/www/backup/mdduck.com/www-redirect-20261120/`，本地验收记录位于 `verification/www-redirect-20261120/`；不能据此假定旧备份、timer 或 hook 已迁入新服务器。

### 发布目录清理与故障恢复

生产入口 `/www/wwwroot/mdduck.com/current` 是软链接。清理服务器文件前，必须先用 `readlink -f /www/wwwroot/mdduck.com/current` 确认当前真实目录，并检查其中的 `index.html`；`releases/` 中正在被引用的目录是线上文件，不是可删除的备份。保留当前版本、至少一份可用回滚版本，以及公开下载 URL 对应的全部安装包、源码和校验文件。不要通过面板批量清空 `releases/`。

恢复时先在新的版本目录校验网站资源与下载文件，再原子切换 `current`，随后验收中英文页面、下载与真实 404。备份必须放在 `releases/` 之外，并保留异机副本。2026-11-19 的恢复记录与脚本在仓库 `verification/site-recovery-20261119/`；服务器恢复副本在 `/www/backup/mdduck.com/recovery-20261119/`，不通过官网公开。

`0.2.0` 按免费开源版发行，官网仅提供 Mac arm64 DMG 与 Windows x64 Setup，具体是否可下载以 `release.status` 和线上验收记录为准。Mac 使用 ad-hoc 临时签名，没有 Developer ID 签名或苹果公证；Windows 没有发布者签名。保持中英文下载页与指南的安装提示。发布前核对源码版本、项目许可证和第三方声明，确认对应原生依赖的许可与源码材料，再验证平台包结构、安装与启动、空间与文章定位、原生多窗口、双语审阅、朗读依赖、完整 HTTP 下载和 SHA-256。未完成这些检查时，`release.status` 保持 `preparing`。

上传顺序：先把已经验收的安装包与同版本对应源码/朗读构建材料上传到版本目录，读取公开 HTTPS 下载 URL 并核对字节和哈希；然后填写 `src/data/release.ts` 的两条 `artifacts`、`sourceUrl` 和 `checksumsUrl`，将状态设为 `published`，重新构建并验证网站。两条安装包记录分别使用 `kind: 'mac-dmg'` 与 `kind: 'windows-setup'`，文件名须包含同一版本号和平台名；源码归档文件名为 `MD-Duck-{version}-Corresponding-Source.tar.gz`。源码归档在开源区域显示普通下载链接，准备状态不显示占位链接。不要公开 Portable 测试包，也不要在同一个版本 URL 下替换二进制。最后切换网站版本目录并保留回滚版本。

beta.10 的历史发布脚本与清单模板位于 `verification/release-beta10-20261119/website/`。当次发布的前置状态是 `current` 指向 `20261119-spaces-guide`；这是历史过程，不能未经修改直接用于后续发布。当时的顺序为：先把 beta.10 的 DMG、EXE、对应源码以及 `MD-Duck-0.1.0-beta.10-SHA256SUMS.txt` 四个版本化文件公开到已有 `downloads/`，完成完整 HTTP 下载、字节与哈希核对。之后再按清单构建 `20261119-beta10`，保留已有全部 `downloads/` 和 `_astro/` 文件的硬链接，校验完成后原子切换。私有输入与回执保存在 `/www/backup/mdduck.com/release-beta10-20261119/`。默认运行脚本仅预检，`--activate` 才切换，`--rollback` 恢复上一网站；不要删除前一版或恢复备份。

### 2026-11-30 入门与联系入口更新（已发布并验收）

这次只更新网站，不发布新的桌面版本，安装包仍为 beta.10。内容包括 `#first-read` 三分钟入门、`#save-markdown` 与 `#save-mac` / `#save-windows` 保存指南、约 33 秒真实保存后复核录屏、三种 AI 用途说明、前置下载按钮，以及共享 `#contact` Telegram / GitHub 联系区；中英文同步。

冻结产物对应源码提交 `d38619f8328905b942b280fd3357a3d48df274da`，已发布到 `/www/wwwroot/mdduck.com/releases/20261130-onboarding-community` 并原子切换 `current`；回滚目标保留为 `20261124-spaces-workflow`。私有输入、静态备份和回执保存在 `/www/backup/mdduck.com/website-onboarding-20261130/`，本机亦保存回滚副本。2026-11-30 18:13（上海）公开验收通过：153 个文件的 HTTPS 大小和 SHA-256 与冻结清单一致，14 个历史下载文件 HEAD 正常，两个 beta.10 安装包各 1 KiB Range 正常，www 跳转及中英文 404 正常。全部探针使用 `MD-Duck-Website-QA/20261130`，不当作用户下载。检查材料在 `../verification/website-onboarding-20261130/`。今后发布仍需重新核对 DNS、服务器身份与实际 `current`。

保留现有全部版本化安装包、源码、校验清单和旧哈希 `_astro/` 资源。复制或硬链接后的公开下载文件必须可供 Nginx 读取；历史上 `0600` 文件导致过 403，所以预检应同时核对文件大小、SHA-256 和读取权限。不要为本次静态内容更新改动 DNS、Nginx、证书、用户文章或程序数据。

发布后特别检查中英文 `#first-read`、`#save-markdown`、`#choose-ai`、`#contact` 锚点，确认入门 ZIP 打开目录为 `md-duck-starter`，进阶 workflow ZIP 才打开 `library/`。两条 `md-duck-save-review-{zh,en}.mp4`、字幕、文字稿和海报均应可访问；录屏说明须保留真实范围，不宣称拍到了编辑器保存对话框、AI 执行或 Windows 桌面。联系链接读取 `src/data/community.ts`，核实公开 Telegram 群身份和 GitHub 问题页，不公开个人手机号、登录令牌或私聊资料。本次没有加入下载统计脚本或桌面遥测。

### 2026-12-17 · 0.2.0 与双语官网

[v0.2.0](https://github.com/jslynn777/md-duck/releases/tag/v0.2.0) 对应桌面源码 `e009c3df26947e86c658d9a337c16609885e9121`。Apple Silicon Mac 的 DMG 安装副本和 [Windows x64 自动安装](https://github.com/jslynn777/md-duck/actions/runs/50005363745) 各通过 39 项空间、多窗口、改动与双语流程检查。Windows 实机手测、扬声器听音和付费 AI 请求未覆盖。两平台安装包、对应源码、校验清单均已从官网下载并核对 SHA-256、大小及 Range 响应，GitHub 四个附件的摘要一致。

官网构建提交为 `65da94119548ddffd8cc007b3996d2c5393438a0`。上海时间 16:20 切换到 `20261217-release-020`，保留 `20261130-onboarding-community` 供回滚。切换后 187 个站点文件与清单一致，18 个下载地址、9 项路由检查通过。中英文首页、指南和下载页在 320、390、768、1440 像素宽度下均无横向溢出。EGO 复核了双向语言切换、两平台五步指南和六段视频起播。

清单与验收记录在本机 `verification/release-020-20261217/`。上一版静态备份与部署回执同时保存在本机和服务器的 `/www/backup/mdduck.com/release-020-20261217/`，两端哈希一致。统计时排除 `MD-Duck-Website-QA/20261217` 探针。后续发布或回滚前重新确认服务器身份、当前目录与下载清单。

## 上线后验证

2026-11-24 的官网流程与成长记录更新使用 `/www/wwwroot/mdduck.com/releases/20261124-spaces-workflow`，前一版是 `20261119-beta10`。这是静态网站更新，安装包仍为已验证的 beta.10；历史下载文件与旧 `_astro/` 资源通过硬链接保留。部署输入、前一版静态备份和回执位于 `/www/backup/mdduck.com/website-workflow-20261124/`，本地证据位于 `verification/website-workflow-20261124/`。脚本默认只预检，`--activate` 校验文件清单后原子切换，`--rollback` 恢复前一版。不修改 Nginx、DNS 或证书；每次后续维护仍应先读取 `current` 的实际目标。

- 检查主域名、HTTP/HTTPS，以及 www 的有效 TLS 证书和 301 跳转；带路径、查询参数的链接应跳到主站同一地址，下载链接仍支持 Range。
- 实际打开中英文首页、指南和下载页，确认 6 个页面均可直接访问；逐页切换语言应到达对应页面。静态语言切换不保证保留当前 `#片段` 或滚动位置。
- 分别访问中文和 `/en/` 下不存在的路径，确认显示对应语言的错误页且 HTTP 状态为 404；再检查 `/404.html`、`/en/404/` 及错误页语言入口。
- 检查正文页面的 HTML `lang`、canonical、`zh-CN` / `en` / `x-default` hreflang 与站点地图地址一致，两份错误页面保留 `noindex`。
- 手机与电脑检查无横向溢出，页面导航和目录锚点可使用。
- 下载示例 ZIP，检查两份 Markdown 完整且没有额外本机文件。
- 确认生产页面没有开发工具、第三方统计脚本或私有文件。
- 若发布安装包，另外校验实际下载的大小、SHA-256、Content-Type、下载文件名和 Range 响应；确认中英文下载页提供完全相同的文件与校验值，按钮对应正确的系统、芯片和安装步骤。Windows 桌面体验、完整朗读和首次模型下载未实际验收时，保留页面中的范围说明。
