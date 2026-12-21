# 后端插件与部署说明

本文件说明 **F50 Pro 控制台**在真实设备上运行所需的 Root 环境、后端进程、插件、端口与配置。 首次部署请先看 **[DEPLOY.md](DEPLOY.md)**（手动 / AI 辅助）。前端页面本身是静态资源；**功能和数据都在 F50 本机上**，云端网关只是可选的反向代理/登录层。

> ⚠️ 仅适用于**中兴 F50 Pro（MU3356，Android 15；参考固件 F50ProV1.0.0B28）并已 Root（Magisk）**。Root 方法与风险见 [yukinsnow/f50pro-b28-root-guide](https://github.com/yukinsnow/f50pro-b28-root-guide)。不要在其他设备上直接照搬。

## 1. 架构总览

```
手机 / 电脑浏览器 / PWA
│
├── 局域网（同一 Wi-Fi，可信热点）
│      http://192.168.0.1:8090 ──► F50 Android 宿主：BusyBox httpd
│                                     ├─ 静态页面：/data/adb/openclaw/rootfs/host/f50-app/www/
│                                     └─ CGI（shell）──► busybox chroot /data/adb/openclaw/rootfs
│                                                          ├─ /usr/local/bin/node flow-core.mjs 等
│                                                          ├─ sms-bridge 127.0.0.1:8091
│                                                          └─ eSIM manager 192.168.0.1:33778
│
└── 公网（可选，HTTPS 域名）
       https://<your-domain> ──► Cloudflare Tunnel / Nginx+TLS ──► VPS: server.mjs (:8090)
                                                                  │  登录 / 静态页 / API 转发 / Web Push
                                                                  └─ SSH（反向隧道，127.0.0.1:2222）──► F50 chroot
```

- **F50 路径**：Android 上真实路径是 `/data/adb/openclaw/rootfs/host/f50-app`；进入 chroot 后即 `/host/f50-app`。下面的 `/host/f50-app` 均指 chroot 视角。
- **云端仅缓存/中转**：`data/flow.json` 在云端是缓存，真源在 F50；设备不可用时 `/api/flow` 返回带 `stale` 的缓存。
- **两份 CGI**：云端 `server.mjs` 通过 SSH 调用设备 `www/cgi-bin/*`；局域网由 F50 上的 httpd 直接执行同一批 CGI。CGI 用 `f50auth` 登录 Cookie 校验。

## 2. F50 前置条件

1. **Root（Magisk）**，保留原厂服务可运行（特别是原厂 WebService `192.168.0.1:8080` 与官方 App）；本项目大量依赖原厂接口和 root 通道，不能卸载官方 App / UFI‑TOOLS 环境。
2. **启动脚本**（参考部署的 `/data/adb/service.d/`）：
   - `90-ufi-tools-root.sh`：保持 UFI‑TOOLS 的 root shell（socat socket），部分设备命令/诊断用到。
   - `92-f50-esim.sh`：启动 eSIM manager 的本地 httpd `192.168.0.1:33778`（eSIM 功能需要）。
   - `96-f50-ssh.sh`：反向 SSH 隧道（公网云端模式需要；见第 6 节）。
   - `97-f50-flowmeter.sh`：开机启动流量计量器（本仓库 `device/97-f50-flowmeter.sh`）。
   - `98-f50-app.sh`：守护 `sms-bridge` 与 httpd（本仓库 `device/98-f50-app.sh`；每 15 秒检查）。
3. **Debian chroot + Node 24**：参考部署在 `/data/adb/openclaw/rootfs`，含 Node `v24.x`（`/usr/local/bin/node`）、/system 等挂载。用于：
   - 流量校准 Node CGI（`flow-core.mjs`、`flow-https.mjs`、`flow-sms.mjs`，需 `flow/cgi-bin` 包装里的 `busybox chroot` 启动）；
   - DeepSeek 终端助手（`deepseek-chat.mjs`）；
   - 设备上若没有该 chroot，流量校准、CBN 导入、DS 对话将不可用（页面其余部分仍可工作）。
4. **Go 构建环境**（可选）：仓库不包含编译好的 `sms-bridge` 二进制；需要 Go 1.22+ 按 4.2 自行构建。

## 3. 设备端文件映射（从本仓库部署）

| 本仓库 | 部署到 F50 | 说明 |
| --- | --- | --- |
| `device/www/` | `/host/f50-app/www/` | 前台静态页面与 CGI（`cgi-bin/*`；含 `flow/`、`reef/control`、`sms/`、`esim/`、`phone/`、`uu/` 等） |
| `device/*.sh`、`device/*.mjs` | `/host/f50-app/` | `flow-meter.sh`、`flow-core.mjs`、`flow-https.mjs`、`flow-sms.mjs`、`deepseek-chat.mjs`、`esim-control.sh`、`sim-control.sh` 等 |
| 构建产物 `device/sms-bridge`（不入库） | `/host/f50-app/sms-bridge` | 由 `sms-bridge/` 源码编译的 ARM64 静态 Go 桥接程序（`98-f50-app.sh` 以 `F50_SMS_DIR=$BASE` 启动） |
| `device/cgi-auth.sh`、`device/www/cgi-bin/login` | `/host/f50-app/cgi-auth.sh`、`/host/f50-app/www/cgi-bin/login` | 设备网页登录与 CGI 鉴权（读取私有 `private/` 与 `reef/auth`） |
| `device/97-f50-flowmeter.sh`、`device/98-f50-app.sh` | `/data/adb/service.d/` | 开机脚本（其他三个参考脚本不在本仓库，按你的 Root 环境保留） |
| `public/` + `device/www/` | 前端源与设备副本 | 修改 `public/` 后运行 `python3 scripts/prepare-web.py` 同步并更新 `version.json`（版本哈希、device 的 `API_ROOT='/cgi-bin'`） |
| `server.mjs`、`package.json`、`public/` | VPS 上的项目目录 | 仅公网模式；`npm ci` 安装 `web-push` |

## 4. 设备端插件/进程说明

### 4.1 BusyBox httpd（必需）

- Android 宿主进程：`busybox httpd -f -p 192.168.0.1:8090 -h /data/adb/openclaw/rootfs/host/f50-app/www`。
- 由 `98-f50-app.sh` 守护；CGI 脚本首行 `#!/system/bin/sh`。
- **httpd 跑在 Android 宿主（不是 chroot）**。因此 `www/cgi-bin/flow/{list,cbn,carrier,calibrate}` 包装脚本会执行：
  `busybox chroot /data/adb/openclaw/rootfs /usr/local/bin/node /host/f50-app/flow-core.mjs <mode>`；
  不要在只读或纯局域网且没有 Node 的环境启用流量校准。

### 4.1.1 设备网页登录（没有默认口令）

公开版本**不包含任何登录口令或 Cookie 令牌**：

- `device/www/cgi-bin/login` 校验 `$D/private/login.salt` 与 `$D/private/login.sha256`（`sha256(salt + ":" + password)`），成功后写入 `f50auth` Cookie，值读取自私有文件 `$D/reef/auth`。
- 其余 CGI 通过 `device/cgi-auth.sh` 的 `cgi_auth_check` 读取同一个 `$D/reef/auth`；Reef 控制与流量 Node CGI 也读取该文件。
- 部署后执行一次初始化/改密（密码从标准输入读取，不打印、不出现在命令行历史中）：
  ```sh
  # 在 F50 chroot 内，或在能访问部署目录且有 Node 的机器上
  printf '%s' '替换为独立强密码（至少 8 位）' | node scripts/setup-auth.mjs --dir /host/f50-app
  # 需要让所有旧 Cookie 立即失效时加 --rotate-token
  ```
  脚本写入 `private/login.salt`、`private/login.sha256`、`reef/auth`（目录 700、文件 600）。缺少这些文件时局域网登录会返回 401。
- 局域网是 HTTP，请只在可信 Wi-Fi 内使用，或通过云端 HTTPS 网关访问；不要把 8090 直接暴露到公网。

### 4.2 sms-bridge（Go，回环 127.0.0.1:8091）

- 源码在 `sms-bridge/`，构建：
  ```sh
  cd sms-bridge
  CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags='-s -w' -o ../device/sms-bridge .
  ```
- 环境变量 `F50_SMS_DIR` 指向应用目录（`/host/f50-app`）。
- 通过原厂 WebService `http://192.168.0.1:8080` 的登录签名/短信服务完成短信读取、发送、已读写回；发送不会自动重试，已读按 ID 原子确认。
- 电话/通话记录/UU 等通过原厂 App 里的 root ADB 路径（`/proc/1/root/data/user/0/com.minikano.f50_sms/files/adb`，`su -c`）执行；此路径和原厂环境强相关，不同固件版本可能不同。
- 同时还提供 `/clients`、`/cells`、`/speed`、`/uu`、`/phone`、`/events`、`/sim-slot` 等设备桥接；云端/CGI 侧做权限校验。
- 端口仅绑定 `127.0.0.1:8091`，不暴露公网。

### 4.3 eSIM 管理（需要外置 eSIM 卡在 SIM 2）

- **硬件**：外置 eSIM 卡（9eSIM / 5ber 类）插入 **SIM 2（卡槽 2）**；UI 会明确提示“当前数据走 SIM2”或在非 SIM2 时提示切换。
- **引擎**：独立项目 **[yukinsnow/f50pro-esim-manager](https://github.com/yukinsnow/f50pro-esim-manager)**，参考部署在 `/data/adb/f50-esim/`（`manager.sh`、`lpac`、本地 `httpd` 等）；`92-f50-esim.sh` 启动 `192.168.0.1:33778`。
- 本仓库 `device/esim-control.sh` / `device/esim-read.sh` 与 `device/www/cgi-bin/esim/{key,job,action,list}` 负责白名单校验、任务状态和网页桥接：
  - 切换/下载/删除均为异步任务；激活码在浏览器内用设备公钥加密为 `enc1.` 格式后提交。
  - SIM2 上切换会触发 180 秒联网看门狗，新配置失败自动恢复；删除需输入 ICCID 末 4 位；启用中的配置不可删除。
- 需要 Root ADB 通道；未安装引擎或读不到卡时页面显示错误，不伪造状态。

### 4.4 Reef 代理（自研内核）

- 设备端自研 Go 内核（独立 `reef-core` 工程，本项目不含其源码/二进制）：部署为 `/host/f50-app/reef/reef`，进程 `reef serve`；控制 socket `control.sock`。
- 配套文件（0600 / 目录 0700）：`/host/f50-app/reef/auth`（需与当前网页登录 token 同步；修改设备登录密码/token 后要同步更新，否则 Reef 请求 401）、`state.json`（订阅/节点，**不要公开**）。
- 本仓库只提供前端 `public/reef.js` + CGI `device/www/cgi-bin/reef/control` + 云端 `/api/reef/control`（只转发 `status/latency/start/stop/add/update/delete/sub/node/mode` 白名单操作）。CGI 在 chroot 中执行 `./reef`。
- 能力边界：HTTP/CONNECT + SOCKS5 TCP，经 HTTPS 订阅自动识别 Clash YAML / Base64 / URI 列表，最多 8 份 4 MiB；支持 SS AEAD、Trojan、VLESS TCP/TLS（REALITY + Vision）、普通 SOCKS5。**不支持 UDP/TUN/透明代理/DNS 劫持/GeoIP**；仅监听可信局域网，无开机自启、无定时刷新。
- 详见独立工程的 README（性能基准仅为其特定环境数据，不作通用承诺）。

### 4.5 UU 官方插件

- 使用**网易 UU 主机加速官方 OpenWrt aarch64 包**（版本以你下载时官方元数据为准）；参考部署在 `/host/f50-app/uu/`，包含 `uuplugin`、`xuplugin-guardian`、`xtables-nft-multi`、`uu.conf` 等。
- `sms-bridge` 提供 `/uu`、`/uu/start`、`/uu/stop`（经局域网/云端登录保护），启动/停止前会校验 PID 对应的可执行文件；运行偏好保存在 `uu-enabled.json`。
- **真正绑定设备/选择游戏/开启加速必须在网易 UU 主机加速 App** 中连接此热点完成，并需要自己的 UU 账号；插件进程运行 ≠ 已绑定或已加速。

### 4.6 流量计量 / 校准（可选但推荐）

- `device/flow-meter.sh`：每 30 秒读取 `sipa_eth*` 收发字节；`flow-meter.state` 保留旧按槽 `T` 并新增 `I`/`C` 匿名按卡计数（0600，不含原始 ICCID/IMSI）；`97-f50-flowmeter.sh` 开机拉起。
- 校准后端 `flow-core.mjs` 支持短信（移动 10086/CXLL、联通 10010/CXLL、电信 10001/108，先预览再确认）、每卡自定义 HTTPS API、手动填写、广电 JSON 导入；按卡 `meterTag/meterBase` 扣减，换卡不误扣。接口约定与安全边界见 [`docs/FLOW-CARRIERS.md`](FLOW-CARRIERS.md) 与 [`docs/CBN-FLOW.md`](CBN-FLOW.md)。
- 广电在线查询仅当设备 chroot 的 `/root/f50-cbn.sock` 有运营商授权适配器时可用，否则返回 503（可导入 JSON 或直接手动填剩余量）。

### 4.7 DeepSeek 终端助手（需要自备 API Key）

- 页面：`public/openclaw-chat.html`（云端 `server.mjs` 提供静态页与 `/api/openclaw/status|unlock|chat`；**纯局域网模式下前端会跳转到配置的云端地址**，见 `public/app.js` 的 `openChat()`，如仅局域网部署请自行改为局域网可达路径/反代）。
- 设备端：chroot 中 Node 24 运行 `/host/f50-app/deepseek-chat.mjs`（经 `openclaw-chat.sh` 以 base64 传用户文本）；调用 `https://api.deepseek.com/chat/completions`，模型 `deepseek-flash`；历史 `/root/.deepseek-chat/history.json`。
- **API Key 写入设备 chroot**（不是网页表单；网页不会回显）：
  ```sh
  # 在 F50 chroot 内执行；Key 仅保存在设备，权限 600
  install -d -m 700 /root/.deepseek-chat
  printf '%s\n' 'sk-你的DeepSeek-API-Key' > /root/.deepseek-chat/key
  chmod 600 /root/.deepseek-chat/key
  ```
- **对话页独立密码**：在云端网关目录执行一次（scrypt 校验值 + 随机会话 token，0600）：
  ```sh
  node - <<'JS'
  const crypto = require('node:crypto'), fs = require('node:fs');
  const password = '替换成你的对话页面密码';
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, Buffer.from(salt, 'hex'), 32).toString('hex');
  fs.mkdirSync('data', { recursive: true });
  fs.writeFileSync('data/openclaw-chat-auth.json',
    JSON.stringify({ salt, hash, token: crypto.randomBytes(32).toString('hex') }), { mode: 0o600 });
  JS
  ```
  登录：主站登录 Cookie 之外，还需在 DeepSeek 页面输入该密码换取 `ocauth` Cookie。连续错误 5 次会限流 10 分钟。
- **权限边界**：助手可使用 shell 工具在 chroot 中执行命令（系统提示要求修改系统配置/危险操作先询问，但不是硬沙箱）；请只给可信的人用，并妥善保管对话页密码与 API Key。

### 4.8 短信/电话/推送

- 短信/电话见 4.2；网页已读仅在打开会话或点击「全部已读」时写回设备。
- Web Push（可选）：`server.mjs` 首次启动生成 `data/vapid.json`（VAPID 密钥），订阅保存 `data/subs.json`，事件游标 `data/push-cursor.json`；设备侧事件来自 `sms-bridge /events` 长轮询（新短信/来电/未接）。需要浏览器订阅通知；iOS 需 16.4+ 且先“添加到主屏幕”；纯局域网 HTTP 一般无法推送（用云端 HTTPS）。

## 5. 端口一览

| 端口 | 位置 | 进程/用途 |
| --- | --- | --- |
| `8090` | F50 `192.168.0.1` | BusyBox httpd：局域网页面与 CGI |
| `8091` | F50 `127.0.0.1` | sms-bridge（仅回环） |
| `7890` | F50 局域网 | Reef 代理（HTTP/CONNECT、SOCKS5 TCP；仅可信热点） |
| `33778` | F50 `192.168.0.1` | eSIM manager 本地 httpd（独立引擎；仅局域网） |
| `8080` | F50 `192.168.0.1` | 原厂 WebService（SMS/状态等签名接口） |
| `5555` | F50 `192.168.0.1` | 原厂 App 的本地 ADB 通道（`su -c`） |
| `8090` | VPS `127.0.0.1`（对外经 Tunnel/Nginx） | `server.mjs` 云端网关（`PORT` 可改） |
| `2222` | VPS `127.0.0.1` | 反向 SSH 隧道监听（`server.mjs` 连接） |
| `7699` | VPS `127.0.0.1` | 可选终端 `ttyd`（`/term/` 代理；不用可不启） |

数据目录（各自 0600，勿公开）：F50 `/host/f50-app/flow.json`、`flow-carrier*.json`、`flow-meter.state`、`reef/state.json`、`reef/auth`、`/root/.deepseek-chat/`；云端 `data/auth.json`、`data/openclaw-chat-auth.json`、`data/vapid.json`、`data/subs.json`、`data/push-cursor.json`、`data/flow.json` 等。

## 6. 云端网关（公网访问可选）

1. 在 VPS 安装 Node 24，把 `server.mjs`、`package.json`、`public/` 放到同一应用目录，`npm ci`（依赖 `web-push`）。
2. **配置登录**（`data/` 设 0700；文件 0600）。公开版 `server.mjs` 不含默认口令：优先读取 `data/auth.json`，也可用环境变量 `F50_AUTH_USER` / `F50_AUTH_PASS`；若文件不存在，首次启动会随机生成一个密码以 0600 写入 `data/auth.json`（具体值只在该文件里，请立即改成自己的强密码）。不要把 `data/` 提交到 Git：
   ```sh
   mkdir -p data && chmod 700 data
   printf '%s\n' '{"user":"your-user","pass":"替换为独立的强随机密码"}' > data/auth.json
   chmod 600 data/auth.json
   ```
3. 常驻服务（示例，用你的实际路径）：
   ```ini
   [Unit]
   Description=F50 Pro web application
   After=network-online.target
   [Service]
   WorkingDirectory=/path/to/f50-app
   ExecStart=/usr/bin/node /path/to/f50-app/server.mjs
   Restart=always
   RestartSec=5
   [Install]
   WantedBy=default.target
   ```
   `systemctl --user daemon-reload && systemctl --user enable --now f50-app`。
4. 反向 SSH 隧道：
   - F50：`96-f50-ssh.sh` 启动 Dropbear（仅 `127.0.0.1:2222`）并通过 chroot 内 SSH 客户端连接到你的 VPS，远端转发 `127.0.0.1:2222 -> 本地 2222`。
   - VPS：创建仅密钥登录的隧道用户（`nologin` shell，`permitlisten="127.0.0.1:2222"`，密钥认证），确保只允许本地转发到指定端口。
   - `server.mjs` 通过环境变量 `F50_SSH_KEY`（默认 `~/.ssh/f50_access`）、`F50_SSH_PORT`（默认 `2222`）、`F50_SSH_USER`（默认 `root`）连接 `127.0.0.1`；主机校验使用 `StrictHostKeyChecking=accept-new`，首次连接请确认/使用受控的 known_hosts，不建议关闭校验。
   - 云端通过 `ssh ... sh -s` 在 F50 chroot 执行命令，并读取 `/host/f50-app/reef/auth` 作为局域网 CGI 的 `f50auth` Cookie。运行 `setup-auth.mjs --rotate-token` 后所有旧 Cookie 失效，云端后续请求会自动读取新令牌，无需修改脚本。
5. 公网域名 / HTTPS：
   - Cloudflare Tunnel 示例：
     ```yaml
     tunnel: <tunnel-id>
     credentials-file: /path/to/<tunnel-id>.json
     ingress:
       - hostname: f50.example.com
         service: http://127.0.0.1:8090
       - service: http_status:404
     ```
   - 或 Nginx 反向代理 + 自己的 TLS 证书；若使用 `/term/` 终端需允许 WebSocket 升级。
   - 只对外暴露 443（或 Tunnel）；**不要把 F50 的 8090/8080/33778/7890 直接映射到公网**。局域网 HTTP 只用于可信 Wi‑Fi。

## 7. 常见配置检查

- `/api/flow` 显示离线缓存：检查设备 SSH 隧道（`2222`）与云端服务；不要直接改云端 `data/flow.json` 代替设备。
- Reef/流量校准返回 401：设备网页登录 token / `reef/auth` 不一致；登录口令变更后同步。
- 流量校准总是失败：确认 `busybox chroot` + Node 24 可运行、`flow-meter.state` 新鲜（`U` 在 180 秒内），以及 `97-f50-flowmeter.sh` 已启动计量器。
- eSIM 读不到：确认外置 eSIM 卡在 SIM2、`/data/adb/f50-esim/manager.sh` 已安装、`92-f50-esim.sh` 的本地服务正常。
- UU 显示运行中但没有加速：需要在 UU 主机加速 App 里绑定与开启，插件进程不等于加速已生效。
- DeepSeek 报错：检查 `/root/.deepseek-chat/key` 是否存在且有效、chroot 内网络可达 `api.deepseek.com`、云端 `openclaw-chat-auth.json` 与页面密码是否正确。

## 8. 脱敏说明与自部署注意

**本公开副本已做源码级脱敏：**

- 不含 `data/`、`logs/`、`shots/`（旧开发截图）、`api/` 旧版、编译后的二进制、订阅、API Key 或个人部署配置。
- 不含真实域名、默认 Wi-Fi 名/密码、固定登录口令、CGI 内嵌 Cookie token 或个人主目录路径。前端云端地址由 `public/index.html` 的 `window.F50_CLOUD_URL` 配置（占位 `https://f50.example.com`）；`public/offline.html` 的云端重试链接与 `public/term.html` 可按需改为你的域名。
- 设备网页登录在部署时由 `scripts/setup-auth.mjs` 生成 `private/login.*` 与 `reef/auth`；云端登录由 `data/auth.json`（或 `F50_AUTH_USER` / `F50_AUTH_PASS`）设置；DeepSeek 页面独立密码按 4.7 生成。这些私有文件均被 `.gitignore` 排除。
- `docs/showcase/` 全部由 `scripts/capture-showcase.cjs` 使用合成数据生成；脚本本身不含真实默认值。

**自部署或二次开发时：**

- 不要把 `reef/state.json`、`private/`、`reef/auth`、`flow*.json`、`/root/.deepseek-chat/`、云端 `data/`、`openclaw-chat-auth.json`、`vapid.json` 等提交到任何仓库或贴进公开截图。
- 公开你的 Fork 前，替换 `f50.example.com` 占位域名，并检查截图/日志/issue 里没有真实账号信息或号码。
- 局域网 HTTP 只用于可信热点；公网访问请走 HTTPS 网关并设置强密码。修改配置后请在真实设备上重新验证登录、Reef 与流量校准。
- 遵守 [Root 指南](https://github.com/yukinsnow/f50pro-b28-root-guide) 的风险说明及当地法律/运营商条款。
