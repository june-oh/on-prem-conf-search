// 프로덕션 확장(새 CSP·UI 포함)이 Edge에서 실제로 뜨고 모델·워커가 동작하는지: 매니페스트 오류, CSP 위반, 스레드 수
import { launch, sleep } from './cdp.mjs';
import { makeExt } from './ext-copy.mjs';
import { tmpProfile } from './paths.mjs';
import { TESTS as TB } from './paths.mjs';
const b = await launch({ extDir: makeExt(), profile: tmpProfile('load'), port: 9372 });
const ev = (x) => b.ev(x);
const waitFor = async (expr, ms, step = 250) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await ev(expr)) return Date.now() - t; } catch {} await sleep(step); } return -1; };
let ok = true;
try {
  await b.send('Emulation.setDeviceMetricsOverride', { width: 400, height: 720, deviceScaleFactor: 1, mobile: false });
  await ev(`chrome.storage.local.set({ settings: { genModel:'LFM2.5-350M-Q4_K_M.gguf', embModel:'LFM2.5-Embedding-350M-Q4_K_M.gguf', poolingType:'', nThreads:4, nCtx:2048, embCtx:512, maxTokens:256, historyDays:30, maxHistory:5000, useGen:true, autoLoad:true }, cfSettings: { baseUrl:'http://127.0.0.1:8095', spaces:'', token:'', rerankModel:'KURE-Reranker-nano.Q8_0.gguf', aiSummary:false } }).then(()=>1)`);
  await b.open('app.html');
  const ms = await waitFor(`/준비됨|실패/.test(document.getElementById('rr-status').textContent)`, 120000, 300);
  const rr = await ev(`document.getElementById('rr-status').textContent`);
  const iso = await ev(`self.crossOriginIsolated`);
  console.log('재정렬 모델 상태:', rr, '| 걸린 시간(ms):', ms, '| crossOriginIsolated:', iso);
  // 검색 한 번: 새 화면 요소(답변 출처 배지, 수정일, 확인 안내)
  await ev(`(document.getElementById('cf-input').value='종합검진 어느 병원에서 받아? 판교 쪽 예약 전화번호 좀 알려줘', document.getElementById('cf-form').requestSubmit(), 1)`);
  await waitFor(`/^[0-9.]+초 · 문서|오류|필요|실패/.test(document.getElementById('cf-status').textContent)`, 90000, 200);
  const ui = await ev(`JSON.stringify({ status: document.getElementById('cf-status').textContent, badge: !!document.querySelector('.badge.source'), dates: document.querySelectorAll('.res-date').length, verify: !!document.querySelector('#cf-answer .verify'), alts: document.querySelectorAll('#cf-answer .alts .alt').length, altsClosed: document.querySelector('#cf-answer .alts')?.open === false, cards: document.querySelectorAll('#cf-results .result').length })`);
  console.log('검색 화면:', ui);
  await ev(`(document.querySelector('#cf-answer .alts').open = true, window.scrollTo(0, 0), 1)`);
  { const r = await b.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); (await import('node:fs')).mkdirSync(`${TB}/results`, { recursive: true }), (await import('node:fs')).writeFileSync(`${TB}/results/alts-open.png`, Buffer.from(r.result.data, 'base64')); }
  // 설정 화면: 순서·고급 접힘
  await ev(`(document.querySelector('.tab[data-view="settings"]').click(), 1)`);
  await sleep(300);
  const st = await ev(`JSON.stringify({ firstH2: document.querySelector('#view-settings h2').textContent, advancedOpen: document.querySelector('.advanced').open, baseUrlTop: Math.round(document.querySelector('#cf-settings-form input[name=baseUrl]').getBoundingClientRect().top) })`);
  console.log('설정 화면:', st);
  const logs = b.logs.filter((l) => /Content Security Policy|Refused to|violat|manifest/i.test(l));
  console.log('CSP/매니페스트 오류 로그:', logs.length ? logs.slice(0, 5).join(' | ').slice(0, 600) : '없음');
  const u = JSON.parse(ui), s = JSON.parse(st);
  ok = /준비됨/.test(rr) && /[2-9]스레드|\d{2,}스레드/.test(rr) && iso === true && u.cards > 0 && u.badge && u.dates > 0 && u.verify && u.alts >= 1 && u.altsClosed && /Confluence 연결/.test(s.firstH2) && s.advancedOpen === false && s.baseUrlTop < 400 && logs.length === 0;
} catch (e) { console.log('ERROR', String(e)); ok = false; } finally { b.close(); }
console.log(ok ? 'PASS' : 'FAIL'); process.exit(ok ? 0 : 1);
