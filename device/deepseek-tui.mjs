// Simple terminal UI for the DeepSeek terminal agent. Runs inside the F50 chroot.
// Each line is sent to deepseek-chat.mjs (same history and tools as the web page).
// Commands: /clear resets memory, /exit quits.
import readline from 'node:readline';
import { spawn } from 'node:child_process';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
const ask = () => rl.setPrompt('你> '), prompt = () => { ask(); rl.prompt(); };

function turn(text) {
  return new Promise((resolve) => {
    const p = spawn('node', ['/host/f50-app/deepseek-chat.mjs'], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => resolve({ code, out: out.trim(), err: err.trim() }));
    p.stdin.end(text);
  });
}

console.log('DeepSeek 终端助手（/clear 清空记忆，/exit 退出）');
prompt();
let busy = false, closing = false;
function finish() { console.log('再见。'); process.exit(0); }
rl.on('line', async (line) => {
  const text = line.trim();
  if (!text) return prompt();
  if (text === '/exit') { rl.close(); return; }
  busy = true;
  rl.pause();
  process.stdout.write('… 思考中（可能需要十几秒）\n');
  const r = await turn(text);
  busy = false;
  if (r.code !== 0) console.log('[错误] ' + (r.err || 'agent 无回复'));
  else console.log('助手> ' + r.out);
  if (closing) return finish();
  rl.resume();
  prompt();
});
rl.on('close', () => { closing = true; if (!busy) finish(); });
