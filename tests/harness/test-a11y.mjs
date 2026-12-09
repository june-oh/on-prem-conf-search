// 접근성·로딩 화면: 탭 역할·방향키, 결과 카드의 실제 주소, 답변 자리표시(검색 중에만), 터치 크기
import { launch, sleep } from './cdp.mjs';
import { makeExt } from './ext-copy.mjs';
import { tmpProfile } from './paths.mjs';
import { TESTS as TB } from './paths.mjs';
const b = await launch({ extDir: makeExt(), profile: tmpProfile('a11y'), port: 9374 });
const ev = (x) => b.ev(x);
const waitFor = async (expr, ms, step = 100) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await ev(expr)) return true; } catch {} await sleep(step); } return false; };
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };
try {
  await b.send('Emulation.setDeviceMetricsOverride', { width: 400, height: 720, deviceScaleFactor: 1, mobile: false });
  await ev(`chrome.storage.local.set({ settings: { genModel:'LFM2.5-350M-Q4_K_M.gguf', embModel:'LFM2.5-Embedding-350M-Q4_K_M.gguf', poolingType:'', nThreads:4, nCtx:2048, embCtx:512, maxTokens:256, historyDays:30, maxHistory:5000, useGen:true, autoLoad:true }, cfSettings: { baseUrl:'http://127.0.0.1:8095', spaces:'', token:'', rerankModel:'KURE-Reranker-nano.Q8_0.gguf', aiSummary:false, synonyms:'' } }).then(()=>1)`);
  await b.open('app.html');
  await waitFor(`/준비됨|실패/.test(document.getElementById('rr-status').textContent)`, 90000, 300);
  // 탭
  const tabs = JSON.parse(await ev(`JSON.stringify({ list: document.querySelector('.tabs').getAttribute('role'), roles: [...document.querySelectorAll('.tab')].map(t => t.getAttribute('role')), sel: [...document.querySelectorAll('.tab')].map(t => t.getAttribute('aria-selected')), idx: [...document.querySelectorAll('.tab')].map(t => t.tabIndex), panels: [...document.querySelectorAll('.view')].map(v => v.getAttribute('role') + ':' + v.getAttribute('aria-labelledby')) })`));
  check('탭 목록·탭·패널 역할', tabs.list === 'tablist' && tabs.roles.every((r) => r === 'tab') && tabs.panels.every((p) => /^tabpanel:tab-/.test(p)));
  check('처음엔 첫 탭만 선택·Tab 키 진입', JSON.stringify(tabs.sel) === '["true","false","false","false"]' && JSON.stringify(tabs.idx) === '[0,-1,-1,-1]');
  await ev(`(document.querySelector('.tab[data-view=confluence]').focus(), document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })), 1)`);
  let st = JSON.parse(await ev(`JSON.stringify({ sel: document.querySelector('.tab[aria-selected=true]').dataset.view, focus: document.activeElement.dataset.view, visible: [...document.querySelectorAll('.view')].filter(v => !v.classList.contains('hidden')).map(v => v.id) })`));
  check('→ 키: 방문기록 탭 선택·포커스·패널 전환', st.sel === 'search' && st.focus === 'search' && st.visible.join() === 'view-search', JSON.stringify(st));
  await ev(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))`);
  st = JSON.parse(await ev(`JSON.stringify({ sel: document.querySelector('.tab[aria-selected=true]').dataset.view })`));
  check('End 키: 마지막(설정) 탭', st.sel === 'settings');
  await ev(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
  st = JSON.parse(await ev(`JSON.stringify({ sel: document.querySelector('.tab[aria-selected=true]').dataset.view })`));
  check('마지막에서 → 키: 처음(Confluence)으로 순환', st.sel === 'confluence');
  // 검색: 자리표시 → 결과
  await ev(`(document.getElementById('cf-input').value='종합검진 어느 병원에서 받아? 판교 쪽 예약 전화번호 좀 알려줘', document.getElementById('cf-form').requestSubmit(), 1)`);
  const sawSkeleton = await waitFor(`!!document.querySelector('#cf-answer .answer-skeleton')`, 20000, 50);
  check('검색 중 답변 자리표시가 먼저 보임', sawSkeleton);
  await waitFor(`/^[0-9.]+초 · 문서/.test(document.getElementById('cf-status').textContent)`, 90000, 200);
  const res = JSON.parse(await ev(`JSON.stringify({ skeleton: !!document.querySelector('#cf-answer .answer-skeleton'), key: !!document.querySelector('#cf-answer .key-line'), hrefs: [...document.querySelectorAll('#cf-results .res-link')].map(a => a.getAttribute('href')), targets: [...document.querySelectorAll('#cf-results .res-link')].map(a => a.target + '/' + a.rel), live: document.getElementById('cf-answer').getAttribute('aria-live') })`));
  check('완료 후 자리표시는 사라지고 답변이 있음', !res.skeleton && res.key);
  check('결과 카드에 실제 주소와 새 탭 속성', res.hrefs.length >= 3 && res.hrefs.every((h) => /^http:\/\/127\.0\.0\.1:8095\//.test(h)) && res.targets.every((t) => t === '_blank/noopener noreferrer'), res.hrefs[0]);
  check('답변 영역은 스크린리더에 알려짐(aria-live)', res.live === 'polite');
  // 터치 크기
  await ev(`(document.getElementById('model-status').open = true, 1)`);
  const sz = JSON.parse(await ev(`JSON.stringify({ small: [...document.querySelectorAll('button.small-btn')].filter(b => b.offsetParent).map(b => Math.round(b.getBoundingClientRect().height)), box: Math.round(document.getElementById('cf-opt-ai').getBoundingClientRect().width), label: Math.round(document.getElementById('cf-opt-ai').closest('label').getBoundingClientRect().height) })`));
  check('작은 버튼 높이 36px 이상', sz.small.length > 0 && sz.small.every((h) => h >= 36), JSON.stringify(sz.small));
  check('AI 요약 체크 상자 18px 이상, 줄 높이 32px 이상', sz.box >= 18 && sz.label >= 32, `${sz.box}px / ${sz.label}px`);
} catch (e) { console.log('ERROR', String(e)); fail++; } finally { b.close(); }
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
