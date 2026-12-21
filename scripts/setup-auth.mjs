#!/usr/bin/env node
// 生成/更新 F50 App 的局域网登录口令哈希与 API Cookie 令牌（不打印任何密钥）。
// 用法（密码从标准输入读取，避免出现在命令历史里）：
//   printf '%s' '你的强密码' | node scripts/setup-auth.mjs --dir /host/f50-app [--rotate-token]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const di = args.indexOf('--dir');
const dir = path.resolve(di >= 0 && args[di + 1] ? args[di + 1] : (process.env.F50_APP_DIR || '/host/f50-app'));
if (!fs.existsSync(dir)) { console.error('部署目录不存在：' + dir); process.exit(1); }
const password = fs.readFileSync(0, 'utf8').replace(/\r?\n+$/, '');
if (password.length < 8) { console.error('密码至少 8 位'); process.exit(1); }
const priv = path.join(dir, 'private'), reef = path.join(dir, 'reef');
fs.mkdirSync(priv, { recursive: true, mode: 0o700 });
fs.mkdirSync(reef, { recursive: true, mode: 0o700 });
for (const d of [priv, reef]) { try { fs.chmodSync(d, 0o700); } catch {} }
const salt = crypto.randomBytes(16).toString('hex');
const hash = crypto.createHash('sha256').update(salt + ':' + password).digest('hex');
fs.writeFileSync(path.join(priv, 'login.salt'), salt + '\n', { mode: 0o600 });
fs.writeFileSync(path.join(priv, 'login.sha256'), hash + '\n', { mode: 0o600 });
fs.chmodSync(path.join(priv, 'login.salt'), 0o600);
fs.chmodSync(path.join(priv, 'login.sha256'), 0o600);
const tokenPath = path.join(reef, 'auth');
let token = '';
if (!args.includes('--rotate-token') && fs.existsSync(tokenPath)) token = fs.readFileSync(tokenPath, 'utf8').trim();
if (!/^[a-f0-9]{64}$/.test(token)) token = crypto.randomBytes(32).toString('hex');
fs.writeFileSync(tokenPath, token + '\n', { mode: 0o600 });
fs.chmodSync(tokenPath, 0o600);
console.log('已更新 ' + dir + ' 的登录密码' + (args.includes('--rotate-token') ? '，并轮换了 Cookie 令牌（旧登录全部失效）' : '（Cookie 令牌保持不变）') + '。');
