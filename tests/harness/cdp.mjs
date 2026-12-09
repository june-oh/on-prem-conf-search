// 최소 CDP 드라이버: Edge(headless)에 확장을 올리고 확장 페이지를 열어 JS를 평가한다. 외부 의존성 없음 (Node 22+).
import { spawn, execSync } from 'node:child_process';
import { rmSync } from 'node:fs';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

export async function launch({ extDir, profile, port = 9341, headless = true }) {
  rmSync(profile, { recursive: true, force: true });
  const args = [
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    `--load-extension=${extDir}`, '--no-first-run', '--no-default-browser-check', 'about:blank',
  ];
  if (headless) args.unshift('--headless=new');
  const proc = spawn(EDGE, args, { stdio: 'ignore' });
  let targets = [];
  for (let i = 0; i < 40; i++) {
    await sleep(1000);
    try {
      targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      if (targets.some((t) => /\/background\.js$/.test(t.url))) break;
    } catch {}
  }
  await sleep(1500);
  targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const cands = [...new Set(targets.filter((t) => /\/background\.js$/.test(t.url)).map((t) => new URL(t.url).host))];
  const page = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let mid = 0;
  const pend = new Map();
  const logs = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); }
    else if (d.method === 'Runtime.consoleAPICalled')
      logs.push(d.params.type + ': ' + d.params.args.map((a) => a.value ?? a.description).join(' '));
    else if (d.method === 'Runtime.exceptionThrown')
      logs.push('EXC: ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text));
  };
  const send = (method, params = {}) =>
    new Promise((r) => { const i = ++mid; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expression, timeoutMs = 600000) => {
    const r = await Promise.race([
      send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }),
      sleep(timeoutMs).then(() => ({ timeout: true })),
    ]);
    if (r.timeout) throw new Error('evaluate timeout');
    if (r.result?.exceptionDetails) throw new Error(r.result.result?.description || 'eval error');
    return r.result?.result?.value;
  };
  await send('Runtime.enable');
  await send('Page.enable');

  // 우리 확장 id 찾기: app.html 이 열리는 후보
  let extId = null;
  for (const c of cands) {
    await send('Page.navigate', { url: `chrome-extension://${c}/app.html` });
    await sleep(1500);
    try { if (await ev("!!document.getElementById('emb-status')", 5000)) { extId = c; break; } } catch {}
  }
  if (!extId) throw new Error('extension not found: ' + cands.join(','));

  const open = async (path) => {
    await send('Page.navigate', { url: `chrome-extension://${extId}/${path}` });
    await sleep(1500);
  };
  const memoryMB = () => {
    // 이 프로필로 뜬 Edge 프로세스들의 Working Set 합 (탭 + 워커 + GPU/유틸리티 포함)
    const out = execSync(
      `powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter \\"Name='msedge.exe'\\" | Where-Object { $_.CommandLine -like '*${profile.replace(/\//g, '\\\\').split('\\\\').pop()}*' } | Measure-Object -Property WorkingSetSize -Sum).Sum"`,
      { encoding: 'utf8' }
    ).trim();
    return Math.round(Number(out) / 1048576);
  };
  const close = () => {
    try { ws.close(); } catch {}
    try { proc.kill(); } catch {}
    try {
      execSync(
        `powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name='msedge.exe'\\" | Where-Object { $_.CommandLine -like '*${profile.replace(/\//g, '\\\\').split('\\\\').pop()}*' } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop } catch {} }"`
      );
    } catch {}
  };
  return { ev, send, open, logs, extId, memoryMB, close };
}
