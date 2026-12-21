# F50 广电流量校准

**导入不是在线直连。** 入口：数据流量 → 联网校准 / 官方营业厅 →「导入广电查询结果」，或直接点「手动校准」填写官方 App/营业厅显示的剩余 GB 与可选余额。

## 手动校准（推荐，拿不到 JSON 时）

- 数据流量 →「手动校准（填写剩余量）」或联网校准页的「手动校准」。输入剩余流量 GB、可选话费余额，保存后按 F50 当前卡蜂窝用量自动扣减。
- JSON 导入仅适用于已有 `qryUserInfo` 结果或 `.json` 证据文件：选择文件或粘贴已解码响应，浏览器本地解析（128 KiB 上限、不上传原文、不读取短信/验证码）。支持 `cbn-10099-capture-evidence-v1` 中唯一一条官方查询成功记录。超过 5 分钟只可预览不可保存。
- 用户导入/手动输入值未经运营商签名验证，也不是账单凭证；请确认结果对应当前 SIM。

## 接口契约

- 登录后两个入口：`POST /api/flow/cbn`、`POST /cgi-bin/flow/cbn`（云端只转发到 F50，以设备 `flow.json` 为准）。普通页面加载/刷新、预览均不修改校准值。
- 导入仅接受该最小 JSON（`timestamp` 为查询时的 Unix 毫秒；示例为占位）：

```json
{"ok":true,"status":"000000","timestamp":0,"data":{"respCode":"000000","userData":{"fee":1234,"finBalance":"12.34","flowAll":8388608,"flowUserd":2621440,"flow":5767168}}}
```

- `flow + flowUserd == flowAll`（KiB）；`fee` 单位分、`finBalance` 元；两层状态码成功；5 分钟内且不早于上次校准；保存要求流量计在 180 秒内更新且与当前卡一致。保存时用当前卡的匿名计量计数 `C` 作为 `meterBase`，写 `meterTag`，之后按该卡扣减；换卡/卡槽变化（由 tag 识别）时旧预览会被拒绝。同一时间戳重复提交被拒绝。
- `{"action":"query"}` 只读查询：仅当设备 chroot 的私有 Unix socket `/root/f50-cbn.sock` 存在时可用（12 秒超时、64 KiB 上限，固定 `POST /contact-web/api/busi/qryUserInfo`，本机 `{}`，不携带网页登录凭据，只返回白名单字段）；未配置返回 503。
- 停止旧流程：`/api/flow/calibrate`、`/cgi-bin/flow/calibrate` 现返回 410。新的短信/HTTPS 校准见 `docs/FLOW-CARRIERS.md`。

真实在线签名查询需运营商授权的客户端；公开抓包没有提供可独立使用且获授权的请求客户端；不要将明文、密文样本或历史签名充当授权客户端，也不要向页面粘贴登录凭据/验证码。拿不到 JSON 时直接手动校准即可。
