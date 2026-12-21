# 部署教程（手动 / AI 辅助）

本文把 **F50 Pro 控制台**部署到**已 Root 的中兴 F50 Pro（MU3356，Android 15）**。支持两种方式：

- **方式 A：手动部署**（按命令逐步做，推荐首次部署）
- **方式 B：AI 辅助部署**（把下面提示词交给有终端权限的 AI，让它检查环境并执行/协助）

> ⚠️ **只适用于 F50 Pro（MU3356），必须已 Root（Magisk）。** 不提供刷机/一键 Root，不能套用到其他机型。Root 方法和风险见 [yukinsnow/f50pro-b28-root-guide](https://github.com/yukinsnow/f50pro-b28-root-guide)。刷机/改机有风险，请备份并确认能恢复。
>
> 本文以**参考部署路径** `/data/adb/openclaw/rootfs`（Debian chroot，`chroot` 内看到的是 `/host/f50-app`）为例。如果你的 chroot / 目录不同，需要同步修改 `device/` 脚本里的 `BASE` / `D` 路径；路径不匹配时先不要继续。
>
> 公开仓库不包含任何默认口令、Cookie 令牌、订阅或 API Key；部署时必须自己初始化登录（第 3 步）。

## 0. 你需要准备什么

| 项目 | 要求 |
| --- | --- |
| 设备 | 中兴 F50 Pro `MU3356`，Android 15（参考固件 `F50ProV1.0.0B28`），**已 Root** |
| 基础环境 | Magisk、`/data/adb/magisk/busybox`、原厂 WebService（192.168.0.1:8080）与官方 App 保持可用 |
| 控制台运行环境 | Debian bookworm chroot：`/data/adb/openclaw/rootfs`，其中 **Node 24**（`/usr/local/bin/node`） |
| 网络 | 同一 Wi‑Fi 可访问 `192.168.0.1:8090`；用于把文件传到 F50 的 SSH/ADB 通道 |
| 构建机（可选） | 电脑上有 `git`、`tar`；要重新编译短信桥时需 Go 1.22+ |
| 公网访问（可选） | 一台有公网 IP/Cloudflare Tunnel 的 VPS + Node 24，建议使用 HTTPS 域名 |
| 可选功能 | 外置 eSIM 卡插 **SIM 2** + eSIM 管理器；UU 官方插件；Reef 内核二进制；DeepSeek API Key |

**重要路径对照**

| 位置 | 路径 |
| --- | --- |
| F50 chroot 内的应用目录 | `/host/f50-app`（Android 实际路径 `/data/adb/openclaw/rootfs/host/f50-app`） |
| 应用网页目录 | `/host/f50-app/www/` |
| 开机脚本目录 | Android 宿主 `/data/adb/service.d/`（chroot 内可通过 `/proc/1/root/data/adb/service.d/` 访问） |
| 局域网入口 | `http://192.168.0.1:8090` |
| 私有登录文件 | `/host/f50-app/private/login.salt`、`login.sha256`；`/host/f50-app/reef/auth`（600） |

> 参考部署的 `/data/adb/service.d/` 里除了本仓库的 `97-f50-flowmeter.sh`、`98-f50-app.sh`，还需要你原有环境的 `90-ufi-tools-root.sh`、`92-f50-esim.sh`、`96-f50-ssh.sh`（分别负责 root shell、eSIM 服务、反向 SSH；详见 [BACKEND.md](BACKEND.md)）。没有 chroot / Node 时，请先按你的 Root 方案准备，或只部署静态页（会缺少流量校准、DeepSeek 等功能）。

## 1. 在电脑上准备仓库

```sh
git clone https://github.com/yukinsnow/f50-pro-app.git
cd f50-pro-app

# 可选：重新编译短信桥（ARM64 静态二进制）。
# 不编译也可以用你已有的 sms-bridge；没有它短信/电话/UU 等卡片会不可用。
cd sms-bridge
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags='-s -w' -o ../device/sms-bridge .
cd ..

# 打包要上传的文件（最后一个是登录初始化脚本）
tar czf f50-deploy.tgz device scripts/setup-auth.mjs
```

> 修改过 `public/` 里的前端文件后，先在电脑上运行 `python3 scripts/prepare-web.py`，它会同步 `device/www/` 并更新构建版本。

## 2. 把文件传到 F50

用你现有的 SSH、ADB 或其他传输方式，把 `f50-deploy.tgz` 放到 F50 的 chroot 内 `/root/`（例如 `scp f50-deploy.tgz root@<F50的SSH地址>:/root/`；有反向隧道时按你的隧道端口连接）。

以下命令都在 **F50 的 chroot 内以 root 执行**（即能看到 `/host/f50-app` 的环境）。

```sh
# 解压安装包到临时目录
mkdir -p /root/f50-deploy
tar xzf /root/f50-deploy.tgz -C /root/f50-deploy

A=/host/f50-app
mkdir -p "$A/www"

# 1) 静态页面与 CGI
cp -a /root/f50-deploy/device/www/. "$A/www/"

# 2) 设备端脚本 / Node 模块 / 短信桥
cp -a /root/f50-deploy/device/*.sh /root/f50-deploy/device/*.mjs "$A/"
cp -a /root/f50-deploy/device/cgi-auth.sh "$A/cgi-auth.sh"
cp -a /root/f50-deploy/device/sms-bridge "$A/sms-bridge"

# 3) 可执行权限
chmod 755 "$A"/*.sh "$A/sms-bridge"
find "$A/www/cgi-bin" -type f -exec chmod 755 {} +
```

### 安装开机脚本

```sh
# 如当前在 chroot 内，Android 宿主的 service.d 位于 /proc/1/root/data/adb/service.d
HOOKS=/proc/1/root/data/adb/service.d
test -d "$HOOKS"
cp -a "$A/97-f50-flowmeter.sh" "$A/98-f50-app.sh" "$HOOKS/"
chmod 755 "$HOOKS/97-f50-flowmeter.sh" "$HOOKS/98-f50-app.sh"
```

> 不要删除/覆盖你原有的 `90-ufi-tools-root.sh`、`92-f50-esim.sh`、`96-f50-ssh.sh`。

## 3. 初始化局域网登录（必须）

公开版本**没有默认口令**，也不含任何 Cookie token。必须初始化一次，否则登录会返回 401：

```sh
# 密码从标准输入读取，不会打印，也不会出现在命令历史中
printf '%s' '替换为你自己的强密码（至少8位）' | \
  /usr/local/bin/node /root/f50-deploy/scripts/setup-auth.mjs --dir "$A"
```

- 生成：`$A/private/login.salt`、`$A/private/login.sha256`、`$A/reef/auth`（目录 700、文件 600）。
- 以后改密码重复这条命令即可；加 `--rotate-token` 会轮换 Cookie 令牌，让所有旧登录立即失效。
- 浏览器登录地址：`http://192.168.0.1:8090`。局域网是 HTTP，请只在可信 Wi‑Fi 内使用。

## 4. （可选）配置各功能依赖

### 4.1 可选：公网访问（云端网关 + 自己的域名）

完整步骤见 [BACKEND.md](BACKEND.md) 第 6 节，简要流程：

1. 在 VPS 上克隆本仓库并安装依赖（Node 24）：`npm ci`。
2. 配置云端登录（**不要用弱密码**）：
   ```sh
   mkdir -p data && chmod 700 data
   printf '%s\n' '{"user":"admin","pass":"替换为独立的强随机密码"}' > data/auth.json
   chmod 600 data/auth.json
   ```
   也可用环境变量 `F50_AUTH_USER` / `F50_AUTH_PASS`（见 `server.mjs` 顶部配置）。
3. 配置并启动 systemd 服务（示例见 [BACKEND.md](BACKEND.md) 第 6 节），设置 `F50_SSH_KEY` / `F50_SSH_PORT` / `F50_SSH_USER` 连接你的 F50 反向隧道。
4. 在 F50 侧启用反向 SSH 隧道（原有 `96-f50-ssh.sh`；VPS 上建 key-only 隧道账号并限制 `permitlisten="127.0.0.1:2222"`）。
5. 用 Cloudflare Tunnel 或 Nginx + TLS 把 `https://你的域名` 反代到 `http://127.0.0.1:8090`。
6. 修改前端云端地址：把 `public/index.html` 里的 `window.F50_CLOUD_URL`（以及 `public/offline.html` 的云端重试链接）改成你的 HTTPS 地址；如同时更新设备副本，运行 `python3 scripts/prepare-web.py` 后重新复制 `device/www` 到 F50。
7. 重新部署/重启后，用 `https://你的域名` 打开并用 `data/auth.json` 的账号登录。

### 4.2 可选：eSIM 管理（外置 eSIM 卡必须插 SIM 2）

- 把 9eSIM / 5ber 类外置 eSIM 卡插入 **SIM 2（卡槽 2）**。
- 按 [yukinsnow/f50pro-esim-manager](https://github.com/yukinsnow/f50pro-esim-manager) 安装 eSIM 引擎到 `/data/adb/f50-esim/`（`manager.sh`、`lpac` 等），并确保原有 `92-f50-esim.sh` 启动了本地的 `192.168.0.1:33778` 服务。
- 刷新页面，eSIM 卡片应能读取配置（演示数据之外的真实 ICCID 不会公开展示）。
- 切换 SIM2 配置会短暂断网，180 秒内未联网会自动回退。

### 4.3 可选：UU 游戏加速

按 [BACKEND.md](BACKEND.md) 4.5 节安装**网易官方 UU 主机加速 OpenWrt aarch64 插件**到 `/host/f50-app/uu/`（`uuplugin`、`xuplugin-guardian`、`uu.conf` 等）。在 UU 官方 App 中连接本热点并绑定后才能开启加速——页面显示“插件运行中”不等于已加速。

### 4.4 可选：Reef 代理

公开仓库只有 Reef 的前端、CGI 包装与规则说明，**不含 Reef 内核二进制**。要使用代理功能，需要自备独立的 `reef` 二进制（`reef serve`，arm64 静态）并放入：

```sh
mkdir -p "$A/reef" && chmod 700 "$A/reef"
# 把 reef 二进制放到 $A/reef/reef，并保证可执行、属主为 root
chmod 700 "$A/reef/reef"
# reef/auth 已由第 3 步生成；state.json 会在首次运行后产生，不要公开它
```

没有 Reef 二进制时，仅「Reef 代理」卡片不可用，其他功能不受影响。Reef 只应在可信局域网内使用（HTTP/CONNECT + SOCKS5 TCP，不支持 UDP/TUN/透明代理）。

### 4.5 可选：DeepSeek 终端助手

需要**自己的 DeepSeek API Key** 和**云端网关**（页面与 `/api/openclaw/*` 由 `server.mjs` 提供；纯局域网模式会跳到 `F50_CLOUD_URL` 地址）。配置步骤：

1. 在 F50 chroot 内写入 Key（不回显）：
   ```sh
   install -d -m 700 /root/.deepseek-chat
   printf '%s\n' 'sk-替换为你的DeepSeek-API-Key' > /root/.deepseek-chat/key
   chmod 600 /root/.deepseek-chat/key
   ```
2. 在 VPS 的 `server.mjs` 项目目录生成 DeepSeek 页面独立密码（见 [BACKEND.md](BACKEND.md) 4.7 节），得到 `data/openclaw-chat-auth.json`。
3. 重启云端服务，用主站账号登录后打开 DeepSeek 卡片，再输入页面密码。
4. 该助手有 shell 工具，可在 chroot 中执行命令；请只给可信的人使用。

### 4.6 可选：流量校准 / CBN

- 流量校准需要第 0 节的 Node 24 chroot 与 `97-f50-flowmeter.sh`；无需额外配置即可使用手动校准。
- 短信/联网校准入口在「数据流量 → 短信校准 / 联网校准 / 手动校准」；按卡自定义 HTTPS API 或短信指令保存在 F50 上。
- 广电在线查询需要额外授权的 `/root/f50-cbn.sock` 适配器；没有时直接使用「手动校准」或 JSON 导入。详见 [FLOW-CARRIERS.md](FLOW-CARRIERS.md) 与 [CBN-FLOW.md](CBN-FLOW.md)。

## 5. 启动与验证

### 方式 1：重启设备（推荐）

```sh
sync
reboot
```

`/data/adb/service.d/` 中的 `97-f50-flowmeter.sh` 与 `98-f50-app.sh` 会在开机完成后自动拉起计量器、短信桥与 httpd。

### 方式 2：不重启，手动启动（在 Android 根 shell 执行）

```sh
/system/bin/getprop sys.boot_completed   # 需要为 1
/data/adb/magisk/busybox setsid /system/bin/sh /data/adb/service.d/97-f50-flowmeter.sh </dev/null >/dev/null 2>&1 &
/data/adb/magisk/busybox setsid /system/bin/sh /data/adb/service.d/98-f50-app.sh </dev/null >/dev/null 2>&1 &
sleep 15
/system/bin/netstat -lnt | grep -E ':8090|:8091'
```

### 验收清单

- [ ] `http://192.168.0.1:8090/` 能打开 F50 Pro 控制台登录页。
- [ ] 用第 3 步设置的密码登录成功；不带 Cookie 请求受保护接口返回 401（`curl -s -o /dev/null -w '%{http_code}\n' http://192.168.0.1:8090/cgi-bin/flow/list` 应为 `401`）。
- [ ] 首页卡片、Wi‑Fi/网络/设备三个主屏正常；网络页的数据流量卡片显示正常。
- [ ] 无短信/电话需求时，忽略相关错误；有需求时确认 `sms-bridge` 已监听 `127.0.0.1:8091`，且原厂 App/ADB 通道可用。
- [ ] 需要 eSIM / UU / Reef / DeepSeek 时按第 4 节逐项验证；没有配置的项目显示不可用是正常现象。

### 常见问题

| 现象 | 排查 |
| --- | --- |
| 登录总是 401 | 没有运行 `scripts/setup-auth.mjs`，或 `$A/private/login.*`、`$A/reef/auth` 权限不对（应 600，目录 700） |
| 局域网网页打不开 | 检查 `98-f50-app.sh` 是否在跑、`netstat -lnt | grep :8090`、权限（cgi-bin 755） |
| 流量校准失败/503 | chroot 内 `/usr/local/bin/node` 是否可运行；`flow-meter.state` 是否新鲜；`busybox chroot` 调用是否正常 |
| 短信/电话空或失败 | 没有 `sms-bridge`、原厂 WebService/ADB 路径变化，或没有把 `97/98` 启动脚本放对位置；查看 `sms-bridge.log` |
| eSIM 读取失败 | 外置 eSIM 卡是否在 SIM 2、管理器 `/data/adb/f50-esim/manager.sh` 与 33778 本地服务是否存在 |
| Reef 打不开/401 | 是否放入自备 `reef` 二进制、`reef/auth` 是否存在；登录令牌轮换后旧页面需重新登录 |
| DeepSeek 报错 | 是否配置了云端域名 `F50_CLOUD_URL`、`/root/.deepseek-chat/key` 是否有效、`data/openclaw-chat-auth.json` 是否生成 |
| 页面样式/功能是旧的 | 浏览器强刷或使用 PWA 内「强制更新网页」；确认 `device/www/version.json` 已更新 |

## 6. 更新版本

```sh
# 电脑上
git pull
# 如修改过 public/：python3 scripts/prepare-web.py
# 重新打包并传到 F50；在 F50 chroot 内覆盖静态文件与脚本（不要覆盖 private/、reef/state.json、flow*.json、data/）：
tar xzf /root/f50-deploy.tgz -C /root/f50-deploy
cp -a /root/f50-deploy/device/www/. "$A/www/"
cp -a /root/f50-deploy/device/*.mjs "$A/"
cp -a /root/f50-deploy/device/*.sh "$A/"   # 覆盖前确认没有把你的自定义改动冲掉
find "$A/www/cgi-bin" -type f -exec chmod 755 {} +
```

更新 CGI 脚本后无需重启 httpd（每次请求重新执行）；更新 `flow-*.mjs` 也无需重启；修改 `/data/adb/service.d/` 或 `98-f50-app.sh` 的守护逻辑后重启设备或对应的后台进程。更新后按第 5 节验收。

---

## 方式 B：AI 辅助部署

如果你在用 OpenClaw、Codex、Claude Code 或其他有终端/SSH 权限的 AI，可以把下面提示词贴给它。**不熟悉命令行也可以让 AI 代做，但每一步修改前应让它先报告计划；Root/刷机/恢复不在 AI 自动执行范围内。**

```text
你是一名设备部署工程师。请把公开仓库 https://github.com/yukinsnow/f50-pro-app 部署到我的中兴 F50 Pro 上。

设备事实（先核对，不一致就停止并告诉我）：
- 机型：中兴 F50 Pro MU3356 / Android 15（参考固件 F50ProV1.0.0B28）
- 已 Root（Magisk）；保留原厂 WebService（192.168.0.1:8080）与官方 App
- 参考部署使用 Debian chroot：/data/adb/openclaw/rootfs；chroot 内应用目录是 /host/f50-app；已安装 Node 24（/usr/local/bin/node）
- 如果设备没有 Root、没有该 chroot/Node、或路径不同：立即停止，报告缺什么，不要刷机、格式化或修改系统分区。

安全规则：
- 先把即将写入/覆盖的文件备份到 /root/f50-backup-<日期>/，记录 md5/sha256。
- 不要删除/覆盖现有 data、private、reef/state.json、flow*.json、sms-bridge.log 或原厂服务。
- 不要动其他代理、网关、隧道或 443 端口的服务；不要执行 reboot 等影响连接的操作，除非我明确同意。
- 密码/API Key/Token 不要打印到屏幕或写入日志；通过 stdin 传给 scripts/setup-auth.mjs。

任务：
1. 只读检查环境：id、busybox、chroot 路径、Node 版本、/host/f50-app、service.d 现有脚本、端口 8090/8091、可用工具（git/tar/go/curl）。汇报检查结果和你的执行计划，等我回复“继续”。
2. 按仓库 docs/DEPLOY.md 的方式 A 执行：下载仓库、编译/准备 sms-bridge（如果有 Go 工具链）、复制 device 文件到 /host/f50-app、安装 97/98 启动脚本到 /data/adb/service.d、执行 setup-auth（密码用我单独提供的一次性初始密码，我稍后自己改）。
3. 检查并启用需要且已经具备的可选组件：eSIM（外置卡在 SIM2 + f50-esim 引擎）、UU、Reef（若我提供二进制）、DeepSeek（Key 放 /root/.deepseek-chat/key）、云端（如果我提供 VPS 访问）。缺少的组件只报告，不要擅自安装不明软件。
4. 重启（先征得我同意）或按脚本安全启动服务；验证：登录页能打开、错误密码返回 401、正确密码登录成功、/cgi-bin/flow/list 未登录返回 401，并确认已运行的进程。
5. 最后用表格汇报：改了哪些文件、备份位置、验证结果、哪些功能没启用及原因、我接下来要自己做什么（比如在浏览器登录、改密码、填 API Key）。

不要做：刷机、改分区、安装来源不明的二进制、把密码/密钥/订阅链接发到公开地方。
```

**AI 部署时的建议**

- 先用只读检查模式让它报告环境和计划；确认路径确实为 `/host/f50-app`、`/data/adb/openclaw/rootfs` 再继续。
- 给 AI 一个**临时初始密码**；部署完成后自己在 F50 上重新运行 `setup-auth.mjs` 改成你的密码，并把 AI 使用过的密码作废。
- 让它按 [BACKEND.md](BACKEND.md) 与本文档执行，不要让它自创目录结构或修改系统服务。
- 如果你也要部署云端，再让它按 [BACKEND.md](BACKEND.md) 第 6 节操作，并确认它没有把 `data/auth.json`、SSH 私钥或 API Key 输出到对话中。

---

## 安全提醒

- 公开仓库不含任何真实凭据；你自己生成的 `private/`、`reef/auth`、`data/`、`/root/.deepseek-chat/` 秘密都要保持 600/700，**不要提交或截图公开**。
- 局域网 HTTP 只在可信 Wi‑Fi 使用；公网请使用 HTTPS 网关 + 强密码 + 登录保护。
- 不要将 F50 的 8080/8090/33778/7890 端口直接映射到公网；不要暴露云端的 `/term/` 终端给未授权的人。
- Root、刷机、修改系统分区有风险，请遵守 [Root 指南](https://github.com/yukinsnow/f50pro-b28-root-guide) 与当地法律/运营商条款。
