// 확장 화면에서 사내 용어집이 저장소에서 읽혀 검색에 반영되는지 (설정 폼에 값이 채워지고, 문서에 없는 말로 물은 질문이 찾아지는지)
import { launch, sleep } from './cdp.mjs';
import { makeExt } from './ext-copy.mjs';
import { tmpProfile } from './paths.mjs';
import { TESTS as TB } from './paths.mjs';
const b = await launch({ extDir: makeExt(), profile: tmpProfile('syn'), port: 9373 });
const ev = (x) => b.ev(x);
const waitFor = async (expr, ms, step = 200) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await ev(expr)) return true; } catch {} await sleep(step); } return false; };
const settings = (syn) => `chrome.storage.local.set({ settings: { genModel:'LFM2.5-350M-Q4_K_M.gguf', embModel:'LFM2.5-Embedding-350M-Q4_K_M.gguf', poolingType:'', nThreads:4, nCtx:2048, embCtx:512, maxTokens:256, historyDays:30, maxHistory:5000, useGen:true, autoLoad:true }, cfSettings: { baseUrl:'http://127.0.0.1:8095', spaces:'', token:'', rerankModel:'KURE-Reranker-nano.Q8_0.gguf', aiSummary:false, synonyms:${JSON.stringify(syn)} } }).then(()=>1)`;
const run = async (syn) => {
  await ev(settings(syn));
  await b.open('app.html');
  await waitFor(`/준비됨|실패/.test(document.getElementById('rr-status').textContent)`, 90000, 300);
  await ev(`(document.getElementById('cf-input').value='아들 장가가면 회사에서 축의금 얼마 줘?', document.getElementById('cf-form').requestSubmit(), 1)`);
  await waitFor(`/^[0-9.]+초 · 문서|오류|필요|실패/.test(document.getElementById('cf-status').textContent)`, 90000, 200);
  return await ev(`JSON.stringify({ status: document.getElementById('cf-status').textContent, titles: [...document.querySelectorAll('#cf-results .res-title')].map(x => x.textContent), key: document.querySelector('#cf-answer .key-line')?.textContent || '', field: document.querySelector('#cf-settings-form textarea[name=synonyms]')?.value, notice: document.querySelector('#cf-answer .notice')?.textContent || '' })`);
};
let ok = true;
try {
  await b.send('Emulation.setDeviceMetricsOverride', { width: 400, height: 720, deviceScaleFactor: 1, mobile: false });
  const without = JSON.parse(await run(''));
  const withSyn = JSON.parse(await run('아들, 자녀\n장가, 결혼, 혼인'));
  console.log('용어집 없음:', without.status, '| 1위:', without.titles[0], '| 답:', without.key.slice(0, 50));
  console.log('용어집 있음:', withSyn.status, '| 1위:', withSyn.titles[0], '| 답:', withSyn.key.slice(0, 60));
  console.log('0건 안내 문구:', without.notice.slice(0, 60));
  console.log('설정 입력란에 저장값이 채워짐:', JSON.stringify(withSyn.field));
  ok = /용어집/.test(without.notice) && !/경조금 지급 기준/.test(without.titles.join('|')) && withSyn.titles[0] === '경조금 지급 기준' && /30만 원/.test(withSyn.key) && /아들, 자녀/.test(withSyn.field || '');
} catch (e) { console.log('ERROR', String(e)); ok = false; } finally { b.close(); }
console.log(ok ? 'PASS' : 'FAIL'); process.exit(ok ? 0 : 1);
