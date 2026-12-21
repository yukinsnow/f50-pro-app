// Minimal terminal agent over the DeepSeek API. Runs inside the F50 chroot.
// Reads the user message from stdin, may call one tool: shell (sh -c, 60s limit, output capped).
// Key: /root/.deepseek-chat/key (chmod 600). History: /root/.deepseek-chat/history.json (user/assistant text only).
import fs from 'node:fs';
import { execFile } from 'node:child_process';

const DIR = '/root/.deepseek-chat';
const HIST = DIR + '/history.json';
const KEY = fs.readFileSync(DIR + '/key', 'utf8').trim();
const msg = fs.readFileSync(0, 'utf8').trim();
if (!msg) { console.error('empty message'); process.exit(1); }

let hist = [];
try { hist = JSON.parse(fs.readFileSync(HIST, 'utf8')); } catch { hist = []; }
if (msg === '/clear') { fs.writeFileSync(HIST, '[]'); console.log('已清空对话记忆。'); process.exit(0); }

const SYS = '你是运行在 F50 Pro 上的终端助手，可以用 shell 工具执行命令。' +
  '只输出最终结论和必要说明，不要展示命令、执行过程或原始输出，除非用户明确要求。' +
  '修改系统文件（/system、/etc、/data/adb 下的配置等）前，先用一句话说明要改什么，请用户确认；用户确认后再执行，只需确认这一次。' +
  '查看路由器/设备状态时，直接运行 sh /host/f50-app/status-summary.sh，据此用中文简短回答，不要再到处翻找文件和进程，除非用户明确要求。' +
  '删除数据、停止服务等其他危险操作也先征得确认。回答用中文，简洁。';
const TOOLS = [{ type: 'function', function: {
  name: 'shell',
  description: '在 F50 的 chroot 中执行一条 shell 命令，返回退出码和输出',
  parameters: { type: 'object', properties: { command: { type: 'string', description: '要执行的命令' } }, required: ['command'] },
} }];

function runShell(cmd) {
  return new Promise((resolve) => {
    execFile('/bin/sh', ['-c', cmd], { timeout: 60000, maxBuffer: 1 << 20, cwd: '/root' }, (err, out, errout) => {
      const code = err ? (typeof err.code === 'number' ? err.code : (err.killed ? 'timeout' : 1)) : 0;
      let s = ((out || '') + (errout ? '\n[stderr]\n' + errout : '')).trim();
      if (s.length > 6000) s = s.slice(0, 6000) + '\n...[截断]';
      resolve(`[exit ${code}]\n${s}`);
    });
  });
}

async function callApi(messages, noTools = false) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120000);
  try {
    const r = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY },
      body: JSON.stringify(noTools ? { model: 'deepseek-flash', messages, max_tokens: 1024 } : { model: 'deepseek-flash', messages, tools: TOOLS, max_tokens: 2048 }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j?.choices?.[0]?.message) throw new Error('api ' + r.status + ' ' + String(j?.error?.message ?? '').slice(0, 120));
    return j.choices[0].message;
  } finally { clearTimeout(timer); }
}

const start = Date.now();
const messages = [{ role: 'system', content: SYS }, ...hist.slice(-30), { role: 'user', content: msg }];
let final = null;
try {
  for (let round = 0; round < 8 && final === null; round++) {
    if (Date.now() - start > 150000) break;
    const m = await callApi(messages);
    messages.push(m);
    if (!m.tool_calls?.length) { final = (m.content || '').trim(); break; }
    for (const tc of m.tool_calls) {
      let args = {};
      try { args = JSON.parse(tc.function?.arguments || '{}'); } catch {}
      const t0 = Date.now();
      const out = tc.function?.name === 'shell' && typeof args.command === 'string'
        ? await runShell(args.command)
        : '[error] 未知工具或参数无效';
      try { fs.appendFileSync(DIR + '/tool.log', new Date().toISOString() + ' ' + (Date.now() - t0) + 'ms ' + String(args.command || '').slice(0, 200) + ' => ' + out.split('\n')[0] + '\n'); } catch {}
      messages.push({ role: 'tool', tool_call_id: tc.id, content: out });
    }
  }
} catch (e) {
  console.error(String(e.message || e));
  process.exit(1);
}
if (!final) {
  try {
    messages.push({ role: 'user', content: '工具调用次数已到上限。请不要再调用工具，根据已有信息给出简短结论，并说明还缺什么。' });
    const m = await callApi(messages.map(x => ({ ...x })).filter(x => x.role !== 'tool' || true), true);
    final = (m.content || '').trim();
  } catch (e) { final = ''; }
}
if (!final) final = '（本轮未能得出结论，请换个更具体的问法再试）';
if (!final) { console.error('empty reply'); process.exit(1); }

hist.push({ role: 'user', content: msg }, { role: 'assistant', content: final });
fs.writeFileSync(HIST, JSON.stringify(hist.slice(-40)));
process.stdout.write(final + '\n');
