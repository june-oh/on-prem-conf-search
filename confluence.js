// confluence.js — 사내 Confluence AI 검색 탭
// 흐름: 질문 → 규칙 기반 키워드 → CQL 검색(후보 100) → 제목·발췌로 1차 정렬 → 상위 20개 본문 수집
//       → BM25+신선도 → KURE-Reranker-nano(교차 인코더)로 상위 10개 재정렬 → 핵심 답변 문장(추출형) → (선택) 350M 요약
// 모든 계산은 이 탭(확장 페이지)의 CPU에서 하고, 네트워크는 사내 Confluence 주소로만 나간다.
import { Wllama } from './wllama/index.js';
import { search, parseSynonymLines, setExtraSynonyms } from './csearch-core.js';

const CF_DEFAULTS = {
  baseUrl: '',                 // 예: https://wiki.company.local  (Confluence Server/DC, 컨텍스트 경로 포함 가능)
  spaces: '',                  // 예: HR,IT  (비우면 전체)
  token: '',                   // 개인 액세스 토큰(PAT, DC 7.9+) — 비우면 브라우저 로그인 세션 쿠키 사용
  rerankModel: 'KURE-Reranker-nano.Q8_0.gguf',
  aiSummary: false,            // 350M 모델 요약 (기본 끔: 느리고 추출 문장보다 정확도 낮음)
  synonyms: '',                // 사내 용어집: 한 줄에 같은 뜻의 말을 쉼표로 (예: 아들, 자녀)
};
let cf = { ...CF_DEFAULTS };
let rr = null;                 // 교차 인코더 wllama 인스턴스
let rrReady = false;
let rrLoading = false;
let busy = false;
const embedCache = new Map();

const $ = (id) => document.getElementById(id);

document.addEventListener('DOMContentLoaded', async () => {
  const { cfSettings } = await chrome.storage.local.get('cfSettings');
  cf = { ...CF_DEFAULTS, ...(cfSettings || {}) };
  fillForm();
  $('cf-form').addEventListener('submit', (e) => { e.preventDefault(); runQuery($('cf-input').value.trim()); });
  $('cf-settings-form').addEventListener('submit', onSave);
  $('cf-opt-ai').checked = cf.aiSummary;
  $('cf-opt-ai').addEventListener('change', async () => { cf.aiSummary = $('cf-opt-ai').checked; await chrome.storage.local.set({ cfSettings: cf }); });
  $('btn-load').addEventListener('click', () => loadReranker(true));
  // 예시 질문 칩: 누르면 그대로 검색
  document.querySelectorAll('#cf-empty .chip').forEach((c) => c.addEventListener('click', () => {
    $('cf-input').value = c.textContent.trim();
    runQuery($('cf-input').value);
  }));
  $('cf-go-settings').addEventListener('click', () => {
    document.querySelector('.tab[data-view="settings"]')?.click();
    setTimeout(() => $('cf-settings-form')?.elements.baseUrl?.focus(), 50);
  });
  updateSetupNotice();
  // 생성/임베딩 모델 로드와 겹치지 않게 약간 늦게 시작
  setTimeout(() => loadReranker(false), 500);
});

// 주소가 없으면 검색 대신 설정 안내를 보여 준다
function updateSetupNotice() {
  const missing = !cf.baseUrl;
  $('cf-setup').classList.toggle('hidden', !missing);
  $('cf-empty').classList.toggle('hidden', missing || $('cf-results').children.length > 0);
}

function fillForm() {
  const f = $('cf-settings-form');
  for (const k of Object.keys(CF_DEFAULTS)) {
    const el = f.elements[k];
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = !!cf[k]; else el.value = cf[k] ?? '';
  }
}

async function onSave(e) {
  e.preventDefault();
  const f = $('cf-settings-form');
  const next = { ...cf };
  for (const k of Object.keys(CF_DEFAULTS)) {
    const el = f.elements[k];
    if (!el) continue;
    next[k] = el.type === 'checkbox' ? el.checked : String(el.value).trim();
  }
  next.baseUrl = next.baseUrl.replace(/\/+$/, '');
  // Confluence 주소에 대한 접근 권한을 이 자리에서 요청 (사용자 클릭이 있어야 요청 가능)
  if (next.baseUrl) {
    try {
      const origin = new URL(next.baseUrl).origin + '/*';
      const ok = await chrome.permissions.request({ origins: [origin] });
      if (!ok) { status(`권한 거부됨: ${origin} 접근을 허용해야 검색할 수 있습니다.`, true); saveNote(`권한이 거부됐어요. ${origin} 접근을 허용해야 검색할 수 있습니다.`, true); return; }
    } catch (err) { status(`주소 형식 오류: ${err.message}`, true); saveNote('주소 형식이 올바르지 않아요. 예: https://wiki.company.local', true); return; }
  }
  const modelChanged = next.rerankModel !== cf.rerankModel;
  // 주소를 바꿨으면 이전 주소에 대한 접근 권한은 거둔다 (권한이 쌓이지 않게)
  try {
    const prevOrigin = cf.baseUrl ? new URL(cf.baseUrl).origin : '';
    const nextOrigin = next.baseUrl ? new URL(next.baseUrl).origin : '';
    if (prevOrigin && prevOrigin !== nextOrigin) await chrome.permissions.remove({ origins: [prevOrigin + '/*'] });
  } catch { /* 이미 없으면 무시 */ }
  cf = next;
  await chrome.storage.local.set({ cfSettings: cf });
  $('cf-opt-ai').checked = cf.aiSummary;
  status('Confluence 설정을 저장했습니다.');
  const plain = /^http:\/\//i.test(cf.baseUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(cf.baseUrl);
  saveNote(plain ? '저장했어요. 다만 http:// 주소라 문서와 토큰이 암호화 없이 오갑니다. 가능하면 https:// 주소를 쓰세요.' : '저장했어요. 검색 탭으로 이동합니다.', plain);
  updateSetupNotice();
  if (cf.baseUrl) setTimeout(() => { document.querySelector('.tab[data-view="confluence"]')?.click(); $('cf-input')?.focus(); }, plain ? 2500 : 700);
  if (modelChanged) loadReranker(true);
}

// ───────────── 모델 ─────────────
async function loadParts(base) {
  // .001 조각 / 단일 파일 모두 지원 (app.js 와 같은 규칙, Blob 그대로 이어 붙여 메모리 사본 없음)
  const tryFetch = async (name) => { try { const r = await fetch(chrome.runtime.getURL(`models/${name}`)); return r.ok ? r : null; } catch { return null; } };
  const single = await tryFetch(base);
  if (single) return new File([await single.blob()], base);
  const parts = [];
  for (let i = 1; i < 999; i++) {
    const r = await tryFetch(`${base}.${String(i).padStart(3, '0')}`);
    if (!r) break;
    parts.push(await r.blob());
  }
  if (!parts.length) throw new Error(`모델 파일 없음: models/${base} (.001 조각도 없음)`);
  return new File(parts, base);
}

function threads() {
  if (!self.crossOriginIsolated) return 1;
  const s = window.localLLM?.getSettings?.();
  if (s?.nThreads > 0) return s.nThreads;
  return Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2)));
}

async function loadReranker(force) {
  if (rrReady && !force) return true;
  rrLoading = true;
  try {
    setModelStatus('파일 읽는 중…', 10);
    if (rr) { try { await rr.exit(); } catch {} rr = null; rrReady = false; }
    const file = await loadParts(cf.rerankModel);
    setModelStatus('로드 중…', 60);
    rr = new Wllama({ default: chrome.runtime.getURL('wllama/wllama.wasm') }, { suppressNativeLog: true, logger: { debug() {}, log() {}, warn: console.warn, error: console.error } });
    rr.setCompat(null); // CDN compat 빌드 사용 금지 (오프라인)
    await rr.loadModel([file], { embeddings: true, pooling_type: 'rank', n_ctx: 512, n_batch: 512, n_ubatch: 512, n_threads: threads(), n_gpu_layers: 0, n_parallel: 1 });
    rrReady = true;
    setModelStatus(`준비됨 · ${(file.size / 1048576).toFixed(0)}MB · ${rr.getNumThreads()}스레드`, 100);
    return true;
  } catch (e) {
    rrReady = false;
    setModelStatus('로드 실패 (재정렬 없이 검색은 가능)', 0);
    console.error(e);
    return false;
  } finally { rrLoading = false; }
}
function setModelStatus(text, pct) {
  const s = $('rr-status'), p = $('rr-progress');
  if (s) s.textContent = text;
  if (p) p.value = pct;
}

// ───────────── Confluence 호출 ─────────────
const FETCH_TIMEOUT_MS = 20000; // 사내망 응답이 없을 때 검색이 영원히 멈추지 않게
const NOT_JSON = 'Confluence가 JSON이 아닌 응답을 보냈습니다. 로그인이 풀렸을 수 있어요. Confluence에 다시 로그인한 뒤 시도하세요.';

async function fetchJson(path) {
  if (!cf.baseUrl) throw new Error('설정 탭에서 Confluence 주소를 먼저 입력하세요.');
  const url = cf.baseUrl + path;
  const headers = { Accept: 'application/json' };
  if (cf.token) headers.Authorization = `Bearer ${cf.token}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  const timeoutError = () => new Error(`Confluence 응답이 ${FETCH_TIMEOUT_MS / 1000}초 안에 오지 않았습니다. 사내망(VPN) 연결을 확인하세요.`);
  let res;
  try {
    try {
      res = await fetch(url, { credentials: 'include', headers, signal: ctrl.signal });
    } catch (e) {
      if (ctrl.signal.aborted) throw timeoutError();
      // 직접 호출이 막히는 환경 대비: 백그라운드 서비스 워커(COEP 없음)를 통해 재시도
      const r = await chrome.runtime.sendMessage({ type: 'confluenceFetch', url, headers });
      if (!r?.ok) {
        if (r?.status === 401 || r?.status === 403) throw new Error('Confluence 로그인/권한 필요 (이 브라우저에서 Confluence에 로그인하거나 토큰을 설정하세요)');
        if (r?.status === 400) return { __status: 400, __body: r.body };
        if (/권한 없음/.test(r?.error || '')) throw new Error(`이 주소에 접근 권한이 없습니다 (${cf.baseUrl}). 설정 탭에서 "Confluence 설정 저장"을 눌러 접근을 허용하세요.`);
        throw new Error(`Confluence 접속 실패 (${cf.baseUrl}): ${r?.error || r?.status}. 주소와 사내망 연결을 확인하세요.`);
      }
      try { return JSON.parse(r.body); } catch { throw new Error(NOT_JSON); }
    }
    if (res.status === 401 || res.status === 403) throw new Error('Confluence 로그인/권한 필요 (이 브라우저에서 Confluence에 로그인하거나 토큰을 설정하세요)');
    if (!res.ok) return { __status: res.status, __body: (await res.text()).slice(0, 300) };
    try { return await res.json(); } catch (e) { throw ctrl.signal.aborted ? timeoutError() : new Error(NOT_JSON); }
  } finally { clearTimeout(timer); }
}

async function rerank(q, docs) {
  const r = await withTimeout(rr.createRerank({ query: q, documents: docs }), 20000, '재정렬 시간 초과');
  const out = new Array(docs.length).fill(0);
  r.results.forEach((x) => { out[x.index] = x.relevance_score; });
  return out;
}

async function chat(messages, { maxTokens = 160 } = {}) {
  const gen = window.localLLM?.getGen?.();
  if (!gen) throw new Error('생성 모델이 로드되지 않았습니다.');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000); // 소형 모델이 멈추는 경우 대비
  try {
    const r = await gen.createChatCompletion({ messages, max_tokens: maxTokens, temperature: 0, abortSignal: ctrl.signal });
    return r.choices[0].message.content || '';
  } finally { clearTimeout(timer); }
}

function withTimeout(p, ms, msg) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
}

// ───────────── 검색 실행 + 화면 ─────────────
async function runQuery(q) {
  if (!q || busy) return;
  if (!cf.baseUrl) { updateSetupNotice(); return; }
  busy = true;
  window.__cfBusy = true; // 방문기록 인덱싱 일시 정지
  $('cf-btn').disabled = true;
  $('view-confluence').classList.add('is-busy');
  $('cf-empty').classList.add('hidden');
  $('cf-answer').innerHTML = '';
  $('cf-results').innerHTML = '';
  status('Confluence 검색 중…');
  const t0 = performance.now();
  const spaces = cf.spaces ? cf.spaces.split(',').map((x) => x.trim()).filter(Boolean) : null;
  setExtraSynonyms(parseSynonymLines(cf.synonyms)); // 사내 용어집 반영
  if (cf.aiSummary && !window.localLLM?.getGen?.()) {
    status('AI 요약용 생성 모델 로드 중… (처음 한 번)');
    try { await window.localLLM?.loadGen?.(); } catch {}
  }
  const useGen = cf.aiSummary && !!window.localLLM?.getGen?.();
  try {
    const r = await search(q, {
      fetchJson,
      rerank: rrReady ? rerank : null,
      chat: useGen ? chat : null,
      embedCache,
      onStage: (stage, data) => {
        if (stage === 'candidates') {
          // 1차 결과를 먼저 보여 준다 (재정렬 전)
          renderDocs(data.map((d) => ({ ...d, best: d.excerpt })), true);
          showAnswerSkeleton(); // 답변이 뒤늦게 끼어들며 카드가 밀리지 않게 자리를 먼저 잡는다
          status(`문서 ${data.length}건을 찾았어요 · 내용을 읽고 순서를 정리하는 중…`);
        } else if (stage === 'docs') {
          renderDocs(data, false);
          status(useGen ? '핵심 답변과 요약을 만드는 중…' : '핵심 답변을 찾는 중…');
        }
      },
    }, { spaces, generate: useGen, crossK: rrReady ? 10 : 0, answerSelect: rrReady ? "cross" : "mix" });
    const srcId = r.answer?.sources?.[(r.answer?.keyLine?.n || 1) - 1]?.id;
    if (srcId) { for (const d of r.docs) d.isSource = d.id === srcId; renderDocs(r.docs, false); }
    renderAnswer(r);
    if (!r.docs.length) renderNoResult();
    const tm = r.timings;
    status(`${(tm.total / 1000).toFixed(1)}초 · 문서 ${r.docs.length}건${rrReady ? '' : rrLoading ? ' · 모델 준비 중이라 기본 순서로 찾았어요' : ' · 재정렬 모델을 불러오지 못해 기본 순서예요'}`);
    $('cf-status').title = `검색 ${tm.searched}ms · 본문 ${tm.fetched}ms · 재정렬 ${tm.ranked}ms${tm.answered ? ` · 답변 ${tm.answered}ms` : ''}`;
  } catch (e) {
    status(String(e.message || e), true);
    if (/로그인|권한 필요/.test(String(e.message)) && cf.baseUrl) {
      // 로그인 필요 → Confluence 로그인 페이지를 새 탭으로 (로그인 후 다시 검색하면 그 세션 쿠키가 쓰인다)
      const s = $('cf-status');
      s.append(' ');
      const a = document.createElement('a');
      a.href = '#';
      a.textContent = 'Confluence 로그인 페이지 열기 →';
      a.addEventListener('click', (ev) => { ev.preventDefault(); chrome.tabs.create({ url: cf.baseUrl + '/login.action' }); });
      s.appendChild(a);
    }
  } finally {
    busy = false;
    window.__cfBusy = false;
    document.querySelector('#cf-answer .answer-skeleton')?.remove(); // 오류 등으로 끝났으면 자리표시 제거
    $('cf-btn').disabled = false;
    $('view-confluence').classList.remove('is-busy');
  }
}

function link(href, text) {
  const a = document.createElement('a');
  a.textContent = text;
  a.href = absUrl(href); // 실제 주소를 달아 두면 가운데 클릭·Ctrl+클릭·주소 미리보기가 된다
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.addEventListener('click', (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button !== 0) return; // 브라우저 기본 동작(새 탭 등)
    ev.preventDefault();
    chrome.tabs.create({ url: absUrl(href) });
  });
  return a;
}
function absUrl(u) {
  if (!u) return cf.baseUrl;
  return /^https?:/.test(u) ? u : cf.baseUrl + u;
}

function renderDocs(docs, prelim) {
  const ol = $('cf-results');
  ol.innerHTML = '';
  ol.classList.toggle('prelim', prelim);
  ol.setAttribute('aria-busy', prelim ? 'true' : 'false');
  for (const d of docs) {
    const li = document.createElement('li');
    li.className = 'result';
    // 카드 전체가 하나의 링크처럼 동작 (제목 링크가 실제 포커스 대상)
    const a = link(d.url, d.title || '(제목 없음)');
    a.className = 'res-link';
    const head = document.createElement('div');
    head.className = 'res-head';
    const t = document.createElement('span');
    t.className = 'res-title';
    t.appendChild(a);
    head.appendChild(t);
    const meta = document.createElement('span');
    meta.className = 'res-meta';
    if (d.type === 'attachment') { const b = document.createElement('span'); b.className = 'badge'; b.textContent = '첨부'; meta.appendChild(b); }
    if (d.space) { const sp = document.createElement('span'); sp.className = 'space'; sp.textContent = d.space; meta.appendChild(sp); }
    if (d.lastModified) { const lm = document.createElement('span'); lm.className = 'res-date'; lm.textContent = String(d.lastModified).slice(0, 10); lm.title = '문서 수정일'; meta.appendChild(lm); }
    if (d.isSource) { const b = document.createElement('span'); b.className = 'badge source'; b.textContent = '답변 출처'; meta.prepend(b); }
    if (meta.childNodes.length) head.appendChild(meta);
    const s = document.createElement('div');
    s.className = 'snippet';
    s.textContent = String(d.best || '').slice(0, 180);
    li.append(head, s);
    li.addEventListener('click', (ev) => { if (ev.target !== a) a.click(); });
    ol.appendChild(li);
  }
}

function showAnswerSkeleton() {
  const box = $('cf-answer');
  box.innerHTML = '';
  const s = document.createElement('div');
  s.className = 'answer-skeleton';
  s.textContent = '핵심 답변을 찾는 중이에요…';
  box.appendChild(s);
}

// 결과가 0건일 때: 다음에 할 일을 안내 (다른 말로 묻기 / 공간 키 확인 / 사내 용어집)
function renderNoResult() {
  const box = $('cf-answer');
  box.innerHTML = '';
  const n = document.createElement('div');
  n.className = 'notice';
  const p = document.createElement('p');
  p.textContent = '관련 문서를 찾지 못했어요. 다른 말로 물어보거나, 공간 키(설정)가 맞는지 확인해 보세요. 문서에는 다른 표현으로 적혀 있다면 사내 용어집에 같은 뜻의 말을 적어 두면 함께 찾습니다. (예: 아들, 자녀)';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'secondary';
  btn.textContent = '사내 용어집 열기';
  btn.addEventListener('click', () => {
    document.querySelector('.tab[data-view="settings"]')?.click();
    setTimeout(() => { const f = $('cf-settings-form')?.elements.synonyms; f?.scrollIntoView({ block: 'center' }); f?.focus(); }, 50);
  });
  n.append(p, btn);
  box.appendChild(n);
}

function renderAnswer(r) {
  const box = $('cf-answer');
  box.innerHTML = '';
  const a = r.answer;
  if (!a?.keyLine && !a?.final?.text) return;
  const h = document.createElement('div');
  h.className = 'answer-label';
  h.textContent = '핵심 답변 (문서 원문)';
  const key = document.createElement('blockquote');
  key.className = 'key-line';
  key.textContent = String(a.keyLine?.text || a.final.text).replace(/\s+\d{1,2}[.)]\s*$/, ''); // 목록 번호 꼬리 제거
  const src = a.sources?.[(a.keyLine?.n || 1) - 1];
  const from = document.createElement('div');
  from.className = 'hint';
  if (src) { from.append('출처: '); from.appendChild(link(r.docs.find((d) => d.id === src.id)?.url, `${src.title}${src.heading ? ' > ' + src.heading : ''}`)); }
  const verify = document.createElement('div');
  verify.className = 'hint verify';
  verify.textContent = '맞는지 아래 문서에서 한 번 확인하세요. 수정일이 다른 문서도 함께 보여 드려요.';
  box.append(h, key, from, verify);
  if (a.alts?.length) {
    // 1등 줄이 틀렸을 때를 위해 다음 후보 줄도 접어서 보여 준다
    const d = document.createElement('details');
    d.className = 'alts';
    const sm = document.createElement('summary');
    sm.textContent = `다른 후보 줄 ${a.alts.length}개 보기`;
    d.appendChild(sm);
    for (const alt of a.alts) {
      const row = document.createElement('div');
      row.className = 'alt';
      const text = document.createElement('div');
      text.className = 'alt-text';
      text.textContent = String(alt.text).replace(/\s+\d{1,2}[.)]\s*$/, '');
      const src = document.createElement('div');
      src.className = 'hint alt-src';
      src.append('출처: ');
      src.appendChild(link(r.docs.find((x) => x.id === alt.id)?.url, `${alt.title}${alt.heading ? ' > ' + alt.heading : ''}`));
      row.append(text, src);
      d.appendChild(row);
    }
    box.appendChild(d);
  }
  if (a.text && a.final?.mode === 'generated') {
    const g = document.createElement('div');
    g.className = 'answer';
    g.textContent = `AI 요약: ${a.text}`;
    box.appendChild(g);
  } else if (a.text) {
    // 검증(질문 반복·문서에 없는 숫자·수치 누락 등)을 통과하지 못한 요약은 숨기고, 원하면 펼쳐 볼 수 있게
    const d = document.createElement('details');
    d.className = 'hint';
    const sm = document.createElement('summary');
    sm.textContent = 'AI 요약은 원문과 맞지 않아 숨겼습니다 (펼쳐 보기)';
    const t = document.createElement('div');
    t.textContent = a.text;
    d.append(sm, t);
    box.appendChild(d);
  }
}

function saveNote(text, isError = false) {
  const n = $('cf-save-status');
  if (!n) return;
  n.textContent = text;
  n.classList.toggle('error-text', isError);
}
function status(text, isError = false) {
  const s = $('cf-status');
  s.textContent = text;
  s.classList.toggle('error-text', isError);
}
