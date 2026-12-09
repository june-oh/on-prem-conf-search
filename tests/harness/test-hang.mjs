// 확장 화면에서: 응답이 안 오는 Confluence → 20초 안에 안내 문구가 뜨고 검색 버튼이 다시 살아나는지
import { launch, sleep } from './cdp.mjs';
import { makeExt } from './ext-copy.mjs';
import { tmpProfile } from './paths.mjs';
import { TESTS as TB } from './paths.mjs';
const b = await launch({ extDir: makeExt(), profile: tmpProfile('hang'), port: 9371 });
const ev = (x) => b.ev(x);
const waitFor = async (expr, ms, step = 200) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await ev(expr)) return Date.now() - t; } catch {} await sleep(step); } return -1; };
let ok = true;
try {
  await b.send('Emulation.setDeviceMetricsOverride', { width: 400, height: 720, deviceScaleFactor: 1, mobile: false });
  await ev(`chrome.storage.local.set({ settings: { genModel:'LFM2.5-350M-Q4_K_M.gguf', embModel:'LFM2.5-Embedding-350M-Q4_K_M.gguf', poolingType:'', nThreads:4, nCtx:2048, embCtx:512, maxTokens:256, historyDays:30, maxHistory:5000, useGen:true, autoLoad:false }, cfSettings: { baseUrl:'http://127.0.0.1:8097', spaces:'', token:'', rerankModel:'KURE-Reranker-nano.Q8_0.gguf', aiSummary:false } }).then(()=>1)`);
  await b.open('app.html');
  await waitFor(`/준비됨|실패/.test(document.getElementById('rr-status').textContent)`, 90000, 300);
  const t0 = Date.now();
  await ev(`(document.getElementById('cf-input').value='VPN 접속 주소', document.getElementById('cf-form').requestSubmit(), 1)`);
  const ms = await waitFor(`!document.getElementById('cf-btn').disabled`, 40000, 250);
  const msg = await ev(`document.getElementById('cf-status').textContent + ' | ' + document.getElementById('cf-answer').textContent + document.getElementById('cf-results').textContent`);
  console.log('버튼이 다시 켜지기까지(ms):', ms, '| 총', Date.now() - t0);
  console.log('화면 문구:', msg);
  const busy = await ev(`window.__cfBusy`);
  console.log('__cfBusy:', busy);
  ok = ms > 15000 && ms < 30000 && /응답이/.test(msg) && !busy;
} catch (e) { console.log('ERROR', String(e)); ok = false; } finally { b.close(); }
console.log(ok ? 'PASS' : 'FAIL'); process.exit(ok ? 0 : 1);
