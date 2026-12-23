// A small Chrome DevTools client, so captures need Chrome and nothing else.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const places = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome',
  '/usr/bin/chromium', 'C:/Program Files/Google/Chrome/Application/chrome.exe'];

export async function openBrowser({ width = 1600, height = 900 } = {}) {
  const chrome = places.find(p => p && existsSync(p));
  if (!chrome) throw new Error('Chrome not found. Set CHROME to its executable.');
  const profile = await mkdtemp(path.join(tmpdir(), 'world-chrome-'));
  const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars',
    '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit', '--force-device-scale-factor=1',
    ...(process.platform === 'darwin' ? ['--use-angle=metal'] : []), `--window-size=${width},${height}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const endpoint = await new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => reject(new Error('Chrome did not start')), 20_000);
    child.stderr.on('data', d => { text += d; const m = /ws:\/\/\S+/.exec(text); if (m) { clearTimeout(timer); resolve(m[0]); } });
  });
  const socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let id = 0;
  const waiting = new Map(), problems = [];
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) problems.push(m.params.args.map(a => a.value ?? a.description).join(' '));
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    waiting.set(++id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const call = (method, params) => send(method, params, sessionId);
  await call('Page.enable'); await call('Runtime.enable');
  await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  return {
    problems, evaluate,
    goto: url => call('Page.navigate', { url }),
    async until(expression, timeout = 120_000) {
      const end = Date.now() + timeout;
      while (Date.now() < end) { if (await evaluate(expression).catch(() => false)) return; await new Promise(r => setTimeout(r, 200)); }
      throw new Error(`Timed out waiting for ${expression}\n${problems.slice(-6).join('\n')}`);
    },
    async screenshot(quality = 92) {
      const { data } = await call('Page.captureScreenshot', { format: 'jpeg', quality });
      return Buffer.from(data, 'base64');
    },
    async close() { socket.close(); child.kill(); await new Promise(r => child.once('close', r)); await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}); },
  };
}
