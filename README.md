<h1 align="center">
  <img src="public/icon-192.png" width="112" alt="F50 Pro 控制台应用图标"><br>
  F50 Pro 控制台
</h1>

**专为中兴 F50 Pro（MU3356 · Android 15）打造的自建卡片式 Web 控制台。**  
打开浏览器就能用，可添加到主屏幕（PWA）：局域网直连，也可以挂到自己的公网域名上。

> **⚠️ 仅适用于 F50 Pro，且需要 Root（Magisk）与基础运行环境。**  
> 不是通用 App，也不提供一键刷机包；不同固件/机型请勿直接套用。Root 与部署风险自担，操作前务必备份。  
> Root 步骤与风险说明已开源：[**yukinsnow/f50pro-b28-root-guide**](https://github.com/yukinsnow/f50pro-b28-root-guide)。

> **动手部署：** 手动部署与 AI 辅助部署教程见 **[docs/DEPLOY.md](docs/DEPLOY.md)**；后端插件与端口说明见 [docs/BACKEND.md](docs/BACKEND.md)。

<p align="center">
  <img src="docs/showcase/02-network.png" width="320" alt="网络与功能卡片">
</p>

> **关于截图与数据**：本文截图由 [`scripts/capture-showcase.cjs`](scripts/capture-showcase.cjs) 使用**合成演示数据**离线渲染，不含真实设备与账号信息。手机号、短信、ICCID、eSIM、订阅/节点、域名、Wi‑Fi 名称等均为演示值（如 `13800000001`、`f50.example.com`、`F50-Demo`）。截图中的“演示”“已脱敏”字样即为此意，请勿把真实个人数据带进公开截图。

## 特色功能

### 1. 原厂卡片式管理，免安装 Web App

- 复刻原厂 App 的信息架构与视觉：**Wi‑Fi / 网络 / 设备** 三主屏、浅蓝渐变、白色圆角卡片、顶部状态卡。
- **免安装**：手机或电脑浏览器直接访问；支持 PWA “添加到主屏幕”，全屏运行；还有离线启动页和「强制更新网页」。
- 两个入口共用一套界面与登录：设备本地 `http://192.168.0.1:8090`（同一 Wi‑Fi）、云端网关（自己的 HTTPS 域名）。
- 能力覆盖：Wi‑Fi 名称/密码/频段与二维码、移动数据/漫游开关、网络诊断与上下行测速、接入设备列表、存储/Samba、基站数据（只读）、系统版本与重启。

<p align="center">
  <img src="docs/showcase/01-wifi.png" width="300" alt="Wi-Fi 卡片式首页">
</p>

**后端配合**：F50 上的 BusyBox `httpd`（Android 宿主，8090 端口）托管静态页面并通过 `busybox chroot` 调用 Debian chroot 里的 Node CGI；`98-f50-app.sh` 负责守护 httpd 与短信桥。云端模式额外需要 VPS 上的 `server.mjs`（详见下文与 [docs/BACKEND.md](docs/BACKEND.md)）。

---

### 2. 一键 eSIM 管理 —— 外置 eSIM 卡放在卡槽 2

> **硬件前提：把外置 eSIM 卡（9eSIM / 5ber 类）插入 SIM 2（物理卡槽 2）**。页面读取的就是 SIM2 卡内配置；当前数据走 SIM1 时切换只改卡内启用状态，不影响网络；当前数据走 SIM2 时切换会断网并触发自动回退保护。

- 实时读取 SIM2 卡内配置列表、卡槽/联网状态/当前网络。
- **一键启用/切换**：在配置之间切换并等待联网结果；在 SIM2 上切换配置会短暂断网，若新配置 180 秒内未联网会自动切回原配置并核对（避免失联）。
- **添加 eSIM**：粘贴 LPA 激活码、分别填 SM‑DP+ 地址与激活码，或从二维码图片识别；激活码在浏览器内用设备公钥 RSA 加密后提交，明文不离开浏览器。
- **删除配置**：需要输入 ICCID 末 4 位确认；已启用的配置不可删除。
- 页面会展示当前数据卡槽、PPP 联网状态与运营商信息，切换任务支持轮询并在重连/刷新后继续查看（不重复提交）。

<p align="center">
  <img src="docs/showcase/03-esim.png" width="310" alt="eSIM 管理（演示数据）">
</p>

**后端配合（需要单独插件）**：
- 独立引擎：[**yukinsnow/f50pro-esim-manager**](https://github.com/yukinsnow/f50pro-esim-manager)（`manager.sh` / `lpac` / 本地 HTTP 服务），参考部署位于 `/data/adb/f50-esim/`，由 `92-f50-esim.sh` 启动（`192.168.0.1:33778`）。
- 本项目的桥接脚本 `device/esim-control.sh`、`device/esim-read.sh` 负责加密载荷解码、任务状态和 Apple/Android root ADB 调用；`device/www/cgi-bin/esim/*` 与云端 `/api/esim/*` 只对已登录用户开放。
- 需要 Root + SIM2 外置 eSIM 硬件；无卡或未切到 SIM2 时页面会明确提示读取失败。

---

### 3. 自研高性能内核代理 Reef：一键订阅与节点切换

- **Reef** 是为 F50 自研的轻量代理内核（Go 单文件静态二进制，`reef serve`），内置在「网络 → Reef 代理」卡片中，不需要外部客户端。
- **订阅**：HTTPS 链接导入，自动识别 **Clash YAML、Base64、URI 列表**；支持最多 8 份订阅、4 MiB；列表可更新/删除。
- **节点与模式**：规则 / 全局 / 直连一键切换；当前节点下拉选择；**节点延迟测试**（HTTPS 204 逐节点测试，最快高亮）；局域网设备通过 `192.168.0.1:7890`（HTTP/CONNECT、SOCKS5 TCP）使用。
- 支持 Shadowsocks AEAD（AES‑128/256‑GCM、chacha20‑ietf‑poly1305）、Trojan TCP/TLS、VLESS TCP/TLS（REALITY + Vision）、普通 SOCKS5。
- 轻量设计：初版在 arm64 VPS 上的环回基准中，采样内存约 **6.4 MiB vs Mihomo 39.5 MiB（约 −84%）**；该数字只来自特定合成基准，不代表所有场景。F50 实机烟测（2026‑12）采样 RSS 约 5.6–13.2 MiB。

<p align="center">
  <img src="docs/showcase/04-reef.png" width="320" alt="Reef 代理（演示数据）">
</p>

**边界说明**：当前是 TCP 代理原型，**不做 UDP / TUN / 透明代理 / DNS 劫持**；无 GeoIP/GeoSite（仅字面 IP CIDR 规则），未知规则组/未匹配流量走所选节点；只应在可信热点内使用（仅监听局域网）。没有定时自动更新或开机自启（需要时手动启动）。
**后端配合**：自研 `reef` 二进制与状态（`/host/f50-app/reef/`，控制 socket `control.sock`，`auth`/`state.json` 0600），由 `device/www/cgi-bin/reef/control` 做登录校验后调用；涉及内核源码/构建（独立 `reef-core` 工程），本仓库不包含 `reef` 二进制。云端 `/api/reef/control` 仅转发白名单操作。

---

### 4. 内置 UU 游戏加速器

- 将**网易 UU 主机加速插件**（官方 OpenWrt aarch64 包，版本参考 v14.11.2）作为设备插件内置：应用内「网络 → UU 游戏加速」可查看运行状态并启动/停止。
- 是否真正加速、绑定设备与选择游戏，需要在 **网易 UU 主机加速 App** 中连接本热点后完成；F50 页面负责运行插件进程与状态展示，并明确提示：**“运行中”只代表插件进程在跑，不代表已绑定或已开启加速**。

<p align="center">
  <img src="docs/showcase/05-uu.png" width="300" alt="UU 游戏加速（演示界面）">
</p>

**后端配合**：官方插件文件位于 `/host/f50-app/uu/`（`uuplugin`、`xuplugin-guardian`、`uu.conf` 等；从网易官方 OpenWrt aarch64 元数据下载并校验 MD5）；`sms-bridge` 提供 `/uu`、`/uu/start`、`/uu/stop` 回环接口（受登录保护），并记录启动偏好 `uu-enabled.json`。需要自己的 UU 账号/官方 App 完成绑定，插件运行状态**不**代表加速效果。

---

### 5. 完整的短信与拨号

- **短信**：会话聚合列表（按号码归一）、未读计数与卡片未读角标、**打开会话或点「全部已读」才把已读状态写回设备**（不会在进入列表时自动清空）；支持发送短信、会话内回复、转发（仅预填内容，需再确认发送）、发送状态（已发送/失败），正文最长 670 字符。
- **一键全部已读**：一次处理点击时所有未读收件，分批提交；途中新到的短信不误标。
- **电话**：查看最近通话记录（来电/去电/未接/拒接、时间、时长），输入号码一键**通过设备 SIM 拨号 / 挂断**（网页不提供语音收发，仅作为设备控制面板）；操作前弹出确认。
- 可选 **Web Push**：新短信、来电、未接来电通知（需要 HTTPS 的云端入口或支持的 PWA 环境；iOS 需 16.4+ 并先添加到主屏幕）。

<p align="center">
  <img src="docs/showcase/06-sms.png" width="255" alt="短信列表（演示数据）">
  <img src="docs/showcase/06b-sms-thread.png" width="255" alt="短信会话（演示数据）">
</p>
<p align="center">
  <img src="docs/showcase/07-phone.png" width="290" alt="电话与通话记录（演示数据）">
</p>

**后端配合**：
- `sms-bridge`：Go 编写的设备端桥接进程（`device/sms-bridge`，仅监听 `127.0.0.1:8091`，由 `98-f50-app.sh` 守护）。复用原厂 WebService（`192.168.0.1:8080`）的登录签名做 SMS 收发/已读写回，读取原厂短信库；电话、UU、部分设备操作通过原厂 App 提供的 root ADB 通道（`/data/user/0/com.minikano.f50_sms/files/adb`，`su -c`）执行。
- 未读数以原厂短信存储为准；发件/未知 ID 写入会被拒绝，写入失败不会自动重试。
- 网页不直接接触短信数据库文件；已读操作按 100 个 ID 分批串行。真实发送会走运营商短信网关并产生资费。
- Web Push 需在云端 `server.mjs` 配置 VAPID（首次会自动生成 `data/vapid.json`）和浏览器订阅；纯局域网 HTTP 通常无法接收 Push，使用云端 HTTPS 即可。

---

### 6. 内置精简 DeepSeek 对话客户端（自带 API Key）

- 「设备 → DeepSeek」打开独立的对话页面：轻量气泡界面，独立**页面密码**门禁；只加载文本，不依赖外部 CDN。
- 对话由 F50 chroot 内的 `deepseek-chat.mjs` 调用 **DeepSeek 官方 API**，模型 `deepseek-flash`（可在源码里调整）；最多保留最近 30 条历史，支持 `/clear` 清除记忆（TUI 为 `/clear` / `/exit`）。
- 自带一个 **shell 工具**：可让助手查看/操作 F50 chroot 内的环境（例如读取状态摘要）；系统提示要求修改系统文件/危险操作前先询问确认。执行权限等于 chroot 权限，请只给可信的人使用。
- **需要自己的 API Key 与费用**：Key 不通过本网页表单提交或回显，需在设备 chroot 中预先写入 `/root/.deepseek-chat/key`（`chmod 600`）。页面独立密码配置见 [docs/BACKEND.md](docs/BACKEND.md#deepseek-对话配置)。

<p align="center">
  <img src="docs/showcase/08-deepseek.png" width="300" alt="DeepSeek 对话（演示回复）">
</p>

**后端配合**：F50 chroot 中的 Node 24 + `deepseek-chat.mjs`、`openclaw-chat.sh`；云端 `server.mjs` 提供 `/api/openclaw/status|unlock|chat` 并转发到设备（175 秒超时）；`data/openclaw-chat-auth.json` 保存页面密码的 scrypt 校验值与会话 token。没有这个 Key 文件时对话会报错。

---

### 7. 可挂载公网域名（HTTPS 远程访问）

- 可选部署**云端网关** `server.mjs`（Node）：负责登录、Cookie 校验、静态页面、API 转发、Web Push 和反向 SSH 调用设备。设备侧通过 SSH **反向隧道**主动连到自己的服务器，**不需要公网 IP、也不需要路由器端口映射**。
- 再在服务器前挂一层 **Cloudflare Tunnel**（或自己的 Nginx + HTTPS 反向代理）即可用自己的域名访问，如 `https://f50.example.com`；没有 TLS 证书也可用 Cloudflare 边缘证书。实际域名、IP 均为示例，不在仓库中。
- 云端与局域网自动识别（页面顶部显示「云端访问 / 局域网直连」并提供切换链接）；两端的登录 Cookie 互不混用，云端 `server.mjs` 只做控制/中转，设备 `flow.json` 等状态以 F50 为准。
- 前端通过 `public/index.html` 的 `window.F50_CLOUD_URL` 配置云端地址（公开副本为占位 `https://f50.example.com`，请替换成你的域名）。
- 公网入口使用 `HttpOnly` 登录 Cookie、接口同源/JSON 校验；请使用强密码并定期更新 `data/auth.json`。敏感数据（`data/`、`reef/state.json`、`/root/.deepseek-chat/` 等）不要提交到任何公开仓库。

<p align="center">
  <img src="docs/showcase/08-public-access.png" width="760" alt="公网域名接入示意">
</p>

**后端配合**：
- VPS：Node 24 + `npm ci`（仅 `web-push` 依赖）+ `systemd` 用户服务（`server.mjs`，默认 `PORT=8090`）；`data/auth.json` 配置登录账号/密码；可选 `data/openclaw-chat-auth.json`、`data/vapid.json`、`data/subs.json`。
- 域名/HTTPS：Cloudflare Tunnel 指向 `http://127.0.0.1:8090`（WebSocket 需启用，如使用内置终端）；或 Nginx 反代 + 自己的证书。
- F50：`96-f50-ssh.sh` 启动反向 SSH 隧道（Dropbear 仅监听 `127.0.0.1:2222`，`f50tunnel` 账号 key-only、限制 `permitlisten=127.0.0.1:2222`）；`server.mjs` 用 SSH key 连本地回环端口并调用 `/host/f50-app/...`。
- 只想要局域网？完全不需要云端与隧道，直接 `http://192.168.0.1:8090`。

---

## 还有其他

- **按卡流量校准**：按插入 SIM 的归属 PLMN 自动识别运营商（可手动改选），支持短信校准（移动 10086/CXLL、联通 10010/CXLL、电信 10001/108，先预览再确认）、自定义 HTTPS API、官方营业厅 + 手动填写、广电 JSON 导入；校准后按 **F50 实际蜂窝流量** 自动扣减，换卡/换槽不误扣；详情见 [docs/FLOW-CARRIERS.md](docs/FLOW-CARRIERS.md)、[docs/CBN-FLOW.md](docs/CBN-FLOW.md)。
- **网络工具**：网络诊断、上下行测速历史、接入设备（名称/IP/MAC）、基站数据（只读当前小区 + 邻区）、Wi‑Fi 二维码/NFC、Samba/存储。
- **体验**：PWA、离线启动页、页面更新提示与强制更新、推送通知（SMS/来电/未接）。
- 部署教程见 [docs/DEPLOY.md](docs/DEPLOY.md)，更多后端桥接与实现约定见 [docs/BACKEND.md](docs/BACKEND.md)。

## 后端插件与依赖一览

> 详细部署与配置模板见 **[docs/BACKEND.md](docs/BACKEND.md)**。

| 组件 | 位置 / 端口 | 作用 | 必需性 |
| --- | --- | --- | --- |
| **Root（Magisk）+ 启动脚本** | `/data/adb/service.d/`（参考：`90-ufi-tools-root.sh`、`92-f50-esim.sh`、`96-f50-ssh.sh`、`97-f50-flowmeter.sh`、`98-f50-app.sh`） | root 权限、开机自启、root shell/adb 通道 | **必需** |
| **BusyBox httpd** | F50 `192.168.0.1:8090`（Android 宿主） | 提供静态页面与 CGI；由 `98-f50-app.sh` 守护 | **必需** |
| **sms-bridge（Go）** | F50 `127.0.0.1:8091`；源码 `sms-bridge/` | 短信收发/已读、通话、UU 控制、客户端/基站/测速等设备桥接 | **短信/电话/UU 必需** |
| **Debian chroot + Node 24** | `/data/adb/openclaw/rootfs`；`/usr/local/bin/node` | 流量校准 `flow-core.mjs`、CBN/HTTPS 查询、DeepSeek 助手 | **流量校准、DS 对话必需** |
| **流量计量** | `/host/f50-app/flow-meter.sh`；`97-f50-flowmeter.sh` | 每 30 秒按卡统计蜂窝收发字节，为流量自动扣减提供基线 | 流量自动扣减必需 |
| **eSIM 引擎** | `/data/adb/f50-esim/`（独立仓库）`192.168.0.1:33778` | eSIM 配置读取/切换/下载/删除（LPAC 等） | eSIM 功能必需 |
| **外置 eSIM 卡** | **SIM 2 卡槽** | 9eSIM / 5ber 类实体 eSIM 卡 | eSIM 功能必需 |
| **Reef 代理** | `/host/f50-app/reef/`（`reef serve`，独立 `reef-core` 源码）；本机 `192.168.0.1:7890` | 自研代理内核：订阅解析、节点/延迟、规则分流 | Reef 功能必需 |
| **UU 官方插件** | `/host/f50-app/uu/` | 网易 UU 主机加速插件（OpenWrt aarch64 官方包） | UU 功能必需（需自备 UU 账号绑定） |
| **云端网关 `server.mjs`** | VPS `:8090`（Node 24 + `web-push`）；可选 systemd | 公网登录、页面/接口转发、SSH 调用设备、Web Push | 仅公网访问需要 |
| **反向 SSH 隧道** | F50 `96-f50-ssh.sh` → VPS `127.0.0.1:2222` | 免公网 IP 的云-端通道 | 仅公网访问需要 |
| **Cloudflare Tunnel / Nginx** | VPS 前置 443 | 自定义域名、HTTPS 终止 | 仅公网访问需要 |
| **DeepSeek API Key** | F50 chroot `/root/.deepseek-chat/key`（0600） | 自带 Key 调用 DeepSeek | DS 对话必需 |

## 仓库结构

```
public/               前端（index.html / app.js / style.css / reef.js / openclaw-chat.html …）
device/               部署到 F50 的脚本、CGI、Go 源码与静态副本（device/www）
device/www/cgi-bin/   F50 上的 CGI：sms/、reef/、flow/、esim/、phone/、uu/ 等
server.mjs            可选云端网关（登录、转发、Web Push、SSH）
sms-bridge/           sms-bridge Go 源码（静态编译为 device/sms-bridge 后部署）
docs/                 部署教程（DEPLOY.md）、后端说明、流量校准文档与脱敏截图（docs/showcase）
scripts/              prepare-web.py 构建同步、capture-showcase.cjs 演示截图、setup-auth.mjs 登录初始化
tests/                离线测试（Node / Playwright / Python）
```

## 安全与免责声明

- 本项目深度依赖 **Root、原厂服务接口与个人自建脚本**，仅用于自己拥有并获授权的 F50 Pro；滥用、商业转售或违反运营商/第三方服务条款的行为与本项目无关。
- 短信、通话、UU 等会使用你的 SIM 卡/账号并产生资费；请确认操作对象。截图与文档中出现的所有具体数据均为演示值。
- **不要提交到仓库或公开发布**：`data/`、`logs/`、`/host/f50-app/reef/state.json`、`private/`、`reef/auth`、订阅链接、`/root/.deepseek-chat/`、API Key、登录 Cookie、`data/auth.json`、`openclaw-chat-auth.json`、`vapid.json` 等。本公开副本已排除这些内容，`docs/showcase/` 才是可公开的脱敏截图。
- Root/刷机/改机有变砖风险；请参考公开的 [Root 指南](https://github.com/yukinsnow/f50pro-b28-root-guide) 并自行评估。

## 赞赏

如果这个项目对你有帮助，欢迎请我喝杯咖啡 ☕

<p align="center">
  <a href="https://buy.stripe.com/aFa9AV1vKfSDfTY88Tc3m00"><img src="docs/buy-me-a-coffee.svg" width="288" alt="请我喝杯咖啡 · Buy me a coffee：点击或扫描二维码，通过 Stripe 支持 Yukinsnow 的开源项目"></a>
</p>

## 许可证

[MIT](LICENSE) © 2026 yukinsnow。本项目与中兴通讯、网易 UU、中国移动/联通/电信/广电等第三方无隶属或官方关联；相关名称仅用于说明兼容与接入对象。

---

*截图重新生成：* `NODE_PATH=/path/to/node_modules CHROME=/path/to/chrome node scripts/capture-showcase.cjs`
