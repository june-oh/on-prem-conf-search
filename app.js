// app.js — 확장 탭 페이지(app.html)에서 실행. 모델을 여기서 로드하고 탭이 열려 있는 동안 유지한다.
//
// 사용 라이브러리: @wllama/wllama 4.0.0 (npm 패키지의 esm/index.js + esm/wasm/wllama.wasm 를 그대로 복사)
//   - v4.0.0 기준으로 API를 확인함 (패키지 소스 src/wllama.ts, src/types/*.ts 에서 직접 확인).
//   - 버전별 차이는 [버전차이] 주석으로 표시.
//   - 확인하지 못한 부분은 [확인 필요] 로 표시.

import { Wllama } from './wllama/index.js';

const WLLAMA_VERSION = '4.0.0';

// ───────────────────────────── 설정 ─────────────────────────────
// [확인 필요] 모델 파일명은 예시이다. 실제 반입한 GGUF 파일명으로 설정 화면에서 바꿀 것.
//   LFM2.5-350M / LFM2.5-Embedding-350M 의 정확한 GGUF 배포 파일명과
//   임베딩 모델의 pooling 방식은 확인하지 못했다.
const DEFAULTS = {
  genModel: 'LFM2.5-350M-Q4_K_M-00001-of-00002.gguf',
  embModel: 'LFM2.5-Embedding-350M-Q4_K_M-00001-of-00002.gguf',
  poolingType: '', // '' = GGUF 메타데이터 값 사용
  nThreads: 0, // 0 = 자동
  nCtx: 2048,
  embCtx: 512,
  maxTokens: 256,
  historyDays: 30,
  maxHistory: 5000,
  useGen: true,
  autoLoad: true,
};
const LIMITS = { nCtxMax: 2048, maxHistoryMax: 5000, maxTokensMax: 512 };
const TOP_K = 5;
const EMB_BATCH = 16; // 한 번에 임베딩할 문서 수
const DOC_MAX_CHARS = 300; // 히스토리 문서(title+url) 최대 길이
const QUERY_PREFIX = 'query: ';
const DOC_PREFIX = 'document: ';

let settings = { ...DEFAULTS };

// ───────────────────────────── 상태 ─────────────────────────────
let embWllama = null;
let genWllama = null;
let embReady = false;
let genReady = false;
let loading = false;
let indexing = false;
let indexCache = new Map(); // url -> { url, title, lastVisitTime, vec: Float32Array }
let lastIndexUpdate = 0;
let summaryAbort = null;
let askAbort = null;

// ───────────────────────────── DOM ─────────────────────────────
const $ = (id) => document.getElementById(id);
const el = {};

document.addEventListener('DOMContentLoaded', init);

// confluence.js 가 생성 모델·설정을 공유하도록 노출 (모델을 두 번 올리지 않기 위함)
window.localLLM = { getGen: () => (genReady ? genWllama : null), getSettings: () => settings, loadGen: () => loadGenModel() };

async function init() {
  [
    'env', 'emb-progress', 'emb-status', 'gen-progress', 'gen-status', 'idx-progress', 'idx-status',
    'error-box', 'btn-load', 'btn-index', 'btn-reindex', 'search-form', 'search-input', 'btn-search',
    'opt-include-page', 'opt-use-gen', 'target-tab-label', 'page-result', 'results', 'summary-wrap',
    'summary', 'btn-stop-summary', 'ask-target-label', 'ask-form', 'ask-input', 'btn-ask', 'btn-stop-ask',
    'ask-context', 'ask-answer', 'settings-form', 'btn-reset-settings', 'footer',
  ].forEach((id) => (el[id] = $(id)));

  await loadSettings();
  fillSettingsForm();
  el['opt-use-gen'].checked = settings.useGen;
  renderEnv();
  bindEvents();
  await refreshTargetTab();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && changes.targetTab) refreshTargetTab();
  });

  el.footer.textContent =
    `모델은 이 PC에서만 실행 · 사내 Confluence 외 접속 없음 · wllama ${WLLAMA_VERSION}`;

  // 메모리 절약: 시작 시에는 Confluence 검색용 재정렬 모델(confluence.js)만 올리고,
  // 임베딩 모델은 '방문기록 검색' 탭을 처음 열 때, 생성 모델은 요약·질문을 처음 쓸 때 올린다.
  // (세 모델을 모두 올리면 실측 +2.7GB, 재정렬 모델만이면 수백 MB)
  setStatus('emb', '방문기록 검색 탭을 열면 로드', 0);
  setStatus('gen', '요약·질문을 처음 쓸 때 로드', 0);
  setStatus('idx', '임베딩 모델 로드 후 갱신', 0);
  if (settings.autoLoad) {
    document.querySelector('.tab[data-view="search"]')?.addEventListener('click', () => {
      if (!embReady && !loading) loadModels();
    });
  }
}

function bindEvents() {
  document.querySelectorAll('.tab').forEach((btn) =>
    btn.addEventListener('click', () => switchView(btn.dataset.view))
  );
  // 탭 방향키 이동 (←/→, Home/End): 이동한 탭을 바로 선택하고 포커스
  document.querySelector('.tabs')?.addEventListener('keydown', (e) => {
    const tabs = [...document.querySelectorAll('.tab')];
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    const to = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length
      : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    switchView(tabs[to].dataset.view);
    tabs[to].focus();
  });
  el['btn-load'].addEventListener('click', () => loadModels({ force: true }));
  el['btn-index'].addEventListener('click', () => updateHistoryIndex());
  el['btn-reindex'].addEventListener('click', () => updateHistoryIndex({ full: true }));
  el['search-form'].addEventListener('submit', (e) => {
    e.preventDefault();
    runSearch(el['search-input'].value.trim());
  });
  el['opt-use-gen'].addEventListener('change', async () => {
    settings.useGen = el['opt-use-gen'].checked;
    await saveSettings();
    fillSettingsForm();
    if (settings.useGen && !genReady && embReady && !loading) loadGenModel();
  });
  el['btn-stop-summary'].addEventListener('click', () => summaryAbort?.abort());
  el['ask-form'].addEventListener('submit', (e) => {
    e.preventDefault();
    askAboutPage(el['ask-input'].value.trim());
  });
  el['btn-stop-ask'].addEventListener('click', () => askAbort?.abort());
  el['settings-form'].addEventListener('submit', onSaveSettings);
  el['btn-reset-settings'].addEventListener('click', async () => {
    settings = { ...DEFAULTS };
    await saveSettings();
    fillSettingsForm();
    el['opt-use-gen'].checked = settings.useGen;
  });
  // 탭으로 돌아왔을 때 5분 이상 지났으면 증분 업데이트
  window.addEventListener('focus', () => {
    if (embReady && !indexing && Date.now() - lastIndexUpdate > 5 * 60 * 1000) {
      updateHistoryIndex();
    }
  });
}

function switchView(name) {
  document.querySelectorAll('.tab').forEach((b) => {
    const on = b.dataset.view === name;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1; // 탭 목록은 한 칸만 Tab 키로 들어가고, 안에서는 방향키로 이동
  });
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('hidden', v.id !== `view-${name}`));
}

// ───────────────────────────── 설정 저장/로드 ─────────────────────────────
async function loadSettings() {
  const { settings: saved } = await chrome.storage.local.get('settings');
  settings = sanitizeSettings({ ...DEFAULTS, ...(saved || {}) });
}

async function saveSettings() {
  settings = sanitizeSettings(settings);
  await chrome.storage.local.set({ settings });
}

function sanitizeSettings(s) {
  const int = (v, d) => (Number.isFinite(+v) ? Math.round(+v) : d);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  return {
    genModel: String(s.genModel || DEFAULTS.genModel).trim(),
    embModel: String(s.embModel || DEFAULTS.embModel).trim(),
    poolingType: ['', 'mean', 'cls', 'last'].includes(s.poolingType) ? s.poolingType : '',
    nThreads: clamp(int(s.nThreads, 0), 0, 32),
    nCtx: clamp(int(s.nCtx, DEFAULTS.nCtx), 256, LIMITS.nCtxMax),
    embCtx: clamp(int(s.embCtx, DEFAULTS.embCtx), 128, LIMITS.nCtxMax),
    maxTokens: clamp(int(s.maxTokens, DEFAULTS.maxTokens), 16, LIMITS.maxTokensMax),
    historyDays: clamp(int(s.historyDays, DEFAULTS.historyDays), 1, 365),
    maxHistory: clamp(int(s.maxHistory, DEFAULTS.maxHistory), 100, LIMITS.maxHistoryMax),
    useGen: !!s.useGen,
    autoLoad: !!s.autoLoad,
  };
}

function fillSettingsForm() {
  const f = el['settings-form'];
  for (const [k, v] of Object.entries(settings)) {
    const input = f.elements[k];
    if (!input) continue;
    if (input.type === 'checkbox') input.checked = !!v;
    else input.value = v;
  }
}

async function onSaveSettings(e) {
  e.preventDefault();
  const f = el['settings-form'];
  const next = { ...settings };
  for (const k of Object.keys(DEFAULTS)) {
    const input = f.elements[k];
    if (!input) continue;
    next[k] = input.type === 'checkbox' ? input.checked : input.value;
  }
  settings = next;
  await saveSettings();
  fillSettingsForm();
  el['opt-use-gen'].checked = settings.useGen;
  showInfo('설정을 저장했습니다. 모델 관련 변경은 "모델 로드"를 눌러야 적용됩니다.');
}

// ───────────────────────────── 환경 표시 ─────────────────────────────
function autoThreads() {
  if (!self.crossOriginIsolated) return 1; // SharedArrayBuffer 없음 → 단일 스레드
  if (settings.nThreads > 0) return settings.nThreads;
  const hw = navigator.hardwareConcurrency || 2;
  return Math.max(1, Math.min(4, Math.floor(hw / 2)));
}

function renderEnv() {
  const coi = self.crossOriginIsolated;
  el.env.innerHTML = '';
  const items = [
    `wllama ${WLLAMA_VERSION}`,
    `crossOriginIsolated: ${coi ? '예 (멀티스레드 가능)' : '아니오 (단일 스레드)'}`,
    `코어: ${navigator.hardwareConcurrency || '?'}`,
    `사용 스레드: ${autoThreads()}`,
  ];
  for (const t of items) {
    const s = document.createElement('span');
    s.textContent = t;
    el.env.appendChild(s);
  }
}

// ───────────────────────────── 오류 처리 ─────────────────────────────
function explainError(err) {
  const msg = String(err?.message || err || '알 수 없는 오류');
  const type = err?.type ? ` [${err.type}]` : '';
  const hints = [];
  if (/모델 파일 없음|ERR_FILE_NOT_FOUND|Failed to fetch|404/i.test(msg))
    hints.push('models/ 폴더에 해당 파일이 있는지, 설정의 파일명(대소문자 포함)과 분할 조각 수가 맞는지 확인하세요.');
  if (/Content Security Policy|Refused to|wasm-unsafe-eval|CompileError.*not allowed/i.test(msg))
    hints.push("CSP 오류: manifest.json의 extension_pages CSP에 'wasm-unsafe-eval'이 있는지 확인하고 확장을 새로고침하세요.");
  if (/SharedArrayBuffer|crossOriginIsolated|pthread/i.test(msg))
    hints.push('멀티스레드 오류: manifest의 COEP/COOP 설정을 확인하거나 설정에서 n_threads를 1로 바꾸세요.');
  if (/version_mismatch|does not match the expected version/i.test(msg))
    hints.push('wllama/index.js 와 wllama/wllama.wasm 의 버전이 다릅니다. 같은 npm 패키지에서 두 파일을 함께 복사하세요.');
  if (/exception handling|SIMD/i.test(msg))
    hints.push('브라우저가 WASM SIMD/예외 처리를 지원하지 않습니다. Edge를 최신 버전으로 업데이트하세요.');
  if (/Failed to load model|load_error|No model file|non-empty Blob/i.test(msg))
    hints.push('GGUF 로드 실패: 파일 손상(해시 확인), 분할 조각 누락, wllama가 지원하지 않는 아키텍처일 수 있습니다.');
  if (/Embeddings is not enabled/i.test(msg))
    hints.push('임베딩 모델이 embeddings:true 로 로드되지 않았습니다.');
  if (/memory|OOM|Aborted\(|RangeError/i.test(msg))
    hints.push('메모리 부족: n_ctx를 줄이거나 다른 탭을 닫으세요. 생성 모델을 끄고 임베딩 검색만 써도 됩니다.');
  if (/Cannot access|cannot be scripted|chrome:\/\/|edge:\/\/|No tab with id|permission/i.test(msg))
    hints.push('페이지 접근 불가: 대상 탭에서 확장 아이콘을 다시 클릭하세요(activeTab은 클릭한 탭에만, 페이지 이동 전까지만 유효). edge:// 등 내부 페이지와 확장 스토어는 읽을 수 없습니다.');
  if (/Worker|blob:/i.test(msg))
    hints.push('wllama는 Blob URL로 Web Worker를 만든다(Edge 158 + 이 manifest CSP에서 동작 확인). 오류가 나면 Edge 버전과 그룹 정책의 CSP/워커 제한을 확인하세요.');
  return { msg: msg + type, hints };
}

function showError(where, err) {
  console.error(where, err);
  const { msg, hints } = explainError(err);
  const box = el['error-box'];
  box.classList.remove('hidden', 'info');
  box.innerHTML = '';
  const h = document.createElement('b');
  h.textContent = `${where}: ${msg}`;
  box.appendChild(h);
  if (hints.length) {
    const ul = document.createElement('ul');
    for (const t of hints) {
      const li = document.createElement('li');
      li.textContent = t;
      ul.appendChild(li);
    }
    box.appendChild(ul);
  }
}

function showInfo(text) {
  const box = el['error-box'];
  box.classList.remove('hidden');
  box.classList.add('info');
  box.textContent = text;
}

function clearError() {
  el['error-box'].classList.add('hidden');
  el['error-box'].textContent = '';
}

function setStatus(kind, text, pct) {
  el[`${kind}-status`].textContent = text;
  if (typeof pct === 'number') el[`${kind}-progress`].value = Math.max(0, Math.min(100, pct));
}

// ───────────────────────────── 모델 파일 로드 (분할 GGUF) ─────────────────────────────
// llama-gguf-split 형식: <이름>-00001-of-00003.gguf, -00002-of-00003.gguf, ...
// 첫 조각의 이름만 받으면 나머지 조각 이름을 계산한다. 분할되지 않은 단일 파일도 그대로 지원.
function expandShardNames(firstName) {
  const m = firstName.match(/^(.*)-(\d{5})-of-(\d{5})\.gguf$/i);
  if (!m) return [firstName];
  const total = parseInt(m[3], 10);
  if (!total || total > 999) throw new Error(`분할 파일명 형식 오류: ${firstName}`);
  if (m[2] !== '00001') {
    throw new Error(`분할 모델은 첫 조각(-00001-of-${m[3]}.gguf) 이름을 입력해야 합니다: ${firstName}`);
  }
  const names = [];
  for (let i = 1; i <= total; i++) {
    names.push(`${m[1]}-${String(i).padStart(5, '0')}-of-${m[3]}.gguf`);
  }
  return names;
}

// 확장 내부 파일 존재 여부 (본문은 읽지 않고 바로 취소)
async function modelFileExists(name) {
  try {
    const res = await fetch(chrome.runtime.getURL(`models/${name}`));
    res.body?.cancel();
    return res.ok;
  } catch {
    return false;
  }
}

// 설정에 적힌 이름을 실제 파일 목록으로 바꾼다. 지원 형식 3가지:
//  1) gguf-split 조각:  name-00001-of-0000N.gguf  → wllama에 조각 여러 개로 전달
//  2) 단일 파일:        name.gguf
//  3) 바이트 단순 분할: name.gguf.001, .002, ...  (7-Zip "분할"/PowerShell로 자른 것)
//     → 앱이 이어 붙여 파일 1개로 만든다. 텐서 크기와 무관하게 몇 MB로든 자를 수 있어
//       메일 첨부 한도(50MB, base64 고려 시 조각 35MB 이하) 반입에 적합하다.
async function resolveModelParts(name) {
  if (/-\d{5}-of-\d{5}\.gguf$/i.test(name)) {
    return { kind: 'gguf-split', names: expandShardNames(name) };
  }
  const base = name.replace(/\.\d{3}$/, ''); // 실수로 .001 까지 입력한 경우
  if (base === name && (await modelFileExists(name))) {
    return { kind: 'single', names: [name] };
  }
  const parts = [];
  for (let i = 1; i <= 999; i++) {
    const p = `${base}.${String(i).padStart(3, '0')}`;
    if (!(await modelFileExists(p))) break;
    parts.push(p);
  }
  if (parts.length) return { kind: 'byte-parts', names: parts, joinedName: base };
  throw new Error(`모델 파일 없음: models/${name} (단일 파일, -00001-of- 조각, .001 조각 모두 없음)`);
}

// 확장 폴더(models/)에서 조각들을 순서대로 읽어 File 배열로 반환.
// gguf-split: File 여러 개 (wllama가 이름의 -0000N-of- 로 정렬)
// byte-parts: 모든 조각을 순서대로 이어 붙인 File 1개
async function fetchModelFiles(firstName, onProgress) {
  const plan = await resolveModelParts(firstName);
  const names = plan.names;
  const files = [];
  const joinedChunks = [];
  let loadedAll = 0;
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    const url = chrome.runtime.getURL(`models/${name}`);
    let res;
    try {
      res = await fetch(url);
    } catch (e) {
      // 확장 내부 파일이 없으면 fetch 가 TypeError(Failed to fetch)를 던진다
      throw new Error(`모델 파일 없음: models/${name} (${e.message})`);
    }
    if (!res.ok) throw new Error(`모델 파일 없음: models/${name} (HTTP ${res.status})`);

    // 조각을 JS 배열로 복사하지 않고 Blob 그대로 받는다.
    // (예전 방식은 모델 크기만큼 JS 힙 사본이 하나 더 생겨 메모리를 크게 늘렸다.)
    const blob = await res.blob();
    if (blob.size === 0) throw new Error(`모델 파일이 비어 있음: models/${name}`);
    loadedAll += blob.size;
    onProgress?.({
      pct: ((i + 1) / names.length) * 100,
      text: `파일 ${i + 1}/${names.length} 읽음 · ${(loadedAll / 1048576).toFixed(1)} MB`,
    });
    if (plan.kind === 'byte-parts') {
      joinedChunks.push(blob); // Blob을 이어 붙여도 데이터 복사는 일어나지 않는다
    } else {
      files.push(new File([blob], name, { type: 'application/octet-stream' }));
    }
  }
  if (plan.kind === 'byte-parts') {
    files.push(new File(joinedChunks, plan.joinedName, { type: 'application/octet-stream' }));
  }
  onProgress?.({
    pct: 100,
    text: `파일 ${names.length}개 읽기 완료 (${plan.kind}) · ${(loadedAll / 1048576).toFixed(1)} MB`,
  });
  return files;
}

function createWllama() {
  const w = new Wllama(
    // [버전차이] v2.x: { 'single-thread/wllama.wasm': ..., 'multi-thread/wllama.wasm': ... } 두 파일이 필요했다.
    //            v4.0.0: wasm 1개를 'default' 키로 넘긴다(옛 키는 deprecated).
    { default: chrome.runtime.getURL('wllama/wllama.wasm') },
    {
      // [버전차이] allowOffline / parallelDownloads 는 loadModelFromUrl 용. 여기서는 Blob으로 직접 로드하므로 영향 없음.
      allowOffline: true,
      suppressNativeLog: true,
      logger: {
        debug: () => {},
        log: (...a) => console.log('[wllama]', ...a),
        warn: (...a) => console.warn('[wllama]', ...a),
        error: (...a) => console.error('[wllama]', ...a),
      },
    }
  );
  // [버전차이][중요] v3.1+/v4.0.0: 생성자가 setCompat('default')를 호출해서,
  //   JSPI 또는 relaxed SIMD가 없는 브라우저에서는 jsdelivr CDN의 compat wasm을 받으려고 한다.
  //   오프라인 환경이므로 반드시 끈다. (Edge 최신 버전은 JSPI·relaxed SIMD를 지원하므로 compat이 필요 없다.)
  w.setCompat(null);
  return w;
}

// ───────────────────────────── 모델 로드 ─────────────────────────────
async function loadModels({ force = false } = {}) {
  if (loading) return;
  clearError();
  if (force) await unloadModels();
  renderEnv();
  const ok = await loadEmbModel();
  if (ok) {
    await loadIndexFromDB();
    updateHistoryIndex(); // 백그라운드로 증분 업데이트
  }
  // 생성 모델은 '모델 로드' 버튼(강제)일 때만 즉시, 평소에는 요약·질문 시점에 로드
  if (force && settings.useGen) await loadGenModel();
  else if (!settings.useGen) setStatus('gen', '사용 안 함 (설정에서 꺼짐)', 0);
}

async function unloadModels() {
  try { await embWllama?.exit(); } catch (e) { console.warn(e); }
  try { await genWllama?.exit(); } catch (e) { console.warn(e); }
  embWllama = genWllama = null;
  embReady = genReady = false;
}

async function loadEmbModel() {
  if (embReady) return true;
  loading = true;
  try {
    setStatus('emb', '모델 파일 읽는 중…', 0);
    const files = await fetchModelFiles(settings.embModel, ({ pct, text }) =>
      setStatus('emb', text, pct * 0.7)
    );
    setStatus('emb', 'wasm 초기화 및 모델 로드 중…', 75);
    embWllama = createWllama();
    const params = {
      embeddings: true,
      n_ctx: settings.embCtx,
      // 임베딩은 한 입력이 한 번의 배치에 들어가야 하므로 n_batch/n_ubatch를 n_ctx와 같게 둔다
      n_batch: settings.embCtx,
      n_ubatch: settings.embCtx,
      n_threads: autoThreads(),
      n_gpu_layers: 0, // [버전차이] v3.1+ 는 WebGPU가 기본 ON. 0이면 WebGPU 초기화 자체를 건너뛴다(CPU 전용).
      n_parallel: 1, // 메모리 절약 (v4 기본값은 4)
    };
    if (settings.poolingType) params.pooling_type = settings.poolingType;
    await embWllama.loadModel(files, params);
    embReady = true;
    const info = embWllama.getModelMetadata();
    setStatus(
      'emb',
      `준비됨 · 차원 ${info.hparams.nEmbd} · ${embWllama.isMultithread() ? `${embWllama.getNumThreads()}스레드` : '단일 스레드'}`,
      100
    );
    return true;
  } catch (e) {
    setStatus('emb', '로드 실패', 0);
    showError('임베딩 모델 로드 실패', e);
    try { await embWllama?.exit(); } catch {}
    embWllama = null;
    return false;
  } finally {
    loading = false;
  }
}

async function loadGenModel() {
  if (genReady || loading) return genReady;
  loading = true;
  try {
    setStatus('gen', '모델 파일 읽는 중…', 0);
    const files = await fetchModelFiles(settings.genModel, ({ pct, text }) =>
      setStatus('gen', text, pct * 0.7)
    );
    setStatus('gen', 'wasm 초기화 및 모델 로드 중…', 75);
    genWllama = createWllama();
    await genWllama.loadModel(files, {
      n_ctx: Math.min(settings.nCtx, LIMITS.nCtxMax),
      n_batch: 512,
      n_threads: autoThreads(),
      n_gpu_layers: 0, // CPU 전용
      n_parallel: 1,
    });
    genReady = true;
    const tmpl = genWllama.getChatTemplate();
    setStatus(
      'gen',
      `준비됨 · n_ctx ${effectiveGenCtx()} · ${genWllama.isMultithread() ? `${genWllama.getNumThreads()}스레드` : '단일 스레드'}${tmpl ? '' : ' · 채팅 템플릿 없음(경고)'}`,
      100
    );
    return true;
  } catch (e) {
    setStatus('gen', '로드 실패 (임베딩 검색은 계속 사용 가능)', 0);
    showError('생성 모델 로드 실패', e);
    try { await genWllama?.exit(); } catch {}
    genWllama = null;
    return false;
  } finally {
    loading = false;
  }
}

// 실제로 쓸 수 있는 컨텍스트 크기. 학습 컨텍스트(n_ctx_train)가 설정값보다 작은 모델은
// llama.cpp가 그 값으로 제한하므로 둘 중 작은 값을 쓴다.
function effectiveGenCtx() {
  let n = Math.min(settings.nCtx, LIMITS.nCtxMax);
  try {
    const info = genWllama.getLoadedContextInfo();
    if (info.n_ctx > 0) n = Math.min(n, info.n_ctx);
    if (info.n_ctx_train > 0) n = Math.min(n, info.n_ctx_train);
  } catch {}
  return n;
}

// 출력 상한: 설정값과 (컨텍스트 - 프롬프트 토큰 - 여유) 중 작은 값
async function outputBudget(messages) {
  const promptTokens = (await genWllama.tokenize(messages.map((m) => m.content).join('\n'))).length;
  return Math.min(settings.maxTokens, effectiveGenCtx() - promptTokens - 48);
}

// ───────────────────────────── 임베딩 ─────────────────────────────
async function embedTexts(texts) {
  if (!embReady) throw new Error('임베딩 모델이 로드되지 않았습니다.');
  // OpenAI 호환 응답: { data: [{ index, embedding: number[] }] }
  const res = await embWllama.createEmbedding({
    input: texts,
    encoding_format: 'float',
    embd_normalize: 2, // L2 정규화 (v4 기본값도 2)
  });
  return res.data
    .slice()
    .sort((a, b) => a.index - b.index)
    .map((d) => Float32Array.from(d.embedding));
}

function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

function prettyUrl(url) {
  try {
    const u = new URL(url);
    let path = u.pathname;
    try { path = decodeURIComponent(path); } catch {}
    return (u.hostname + path).replace(/\/$/, '');
  } catch {
    return url;
  }
}

function historyDocText(title, url) {
  return (DOC_PREFIX + `${title || ''}\n${prettyUrl(url)}`).slice(0, DOC_MAX_CHARS);
}

// ───────────────────────────── IndexedDB ─────────────────────────────
const DB_NAME = 'local-llm-history-index';
const DB_VERSION = 1;
let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('history')) db.createObjectStore('history', { keyPath: 'url' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function idbTx(store, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const os = tx.objectStore(store);
    let result;
    Promise.resolve(fn(os)).then((r) => (result = r));
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const reqP = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const idbGet = (store, key) => idbTx(store, 'readonly', (os) => reqP(os.get(key)));
const idbGetAll = (store) => idbTx(store, 'readonly', (os) => reqP(os.getAll()));
const idbPut = (store, value) => idbTx(store, 'readwrite', (os) => { os.put(value); });
const idbPutMany = (store, values) => idbTx(store, 'readwrite', (os) => { for (const v of values) os.put(v); });
const idbDeleteMany = (store, keys) => idbTx(store, 'readwrite', (os) => { for (const k of keys) os.delete(k); });
const idbClear = (store) => idbTx(store, 'readwrite', (os) => { os.clear(); });

async function loadIndexFromDB() {
  try {
    const all = await idbGetAll('history');
    indexCache = new Map(all.map((e) => [e.url, e]));
    setStatus('idx', `캐시 ${indexCache.size}건 로드`, indexCache.size ? 100 : 0);
  } catch (e) {
    showError('인덱스 캐시 읽기 실패', e);
  }
}

function indexModelKey() {
  return `${settings.embModel}|${settings.poolingType || 'auto'}|${settings.embCtx}`;
}

// ───────────────────────────── 히스토리 인덱싱 (증분) ─────────────────────────────
async function updateHistoryIndex({ full = false } = {}) {
  if (indexing) return;
  if (!embReady) {
    showInfo('임베딩 모델을 먼저 로드하세요.');
    return;
  }
  indexing = true;
  el['btn-index'].disabled = el['btn-reindex'].disabled = true;
  try {
    const now = Date.now();
    const windowStart = now - settings.historyDays * 86400000;
    let meta = await idbGet('meta', 'index');
    const modelKey = indexModelKey();

    // 임베딩 모델이 바뀌면 벡터 호환이 안 되므로 전체 재구축
    if (full || !meta || meta.modelKey !== modelKey) {
      await idbClear('history');
      indexCache.clear();
      meta = { key: 'index', modelKey, lastIndexed: 0 };
    }

    // 증분: 마지막 인덱싱 시각 이후만 조회. 기간을 늘린 경우를 위해 기간 시작점이 더 이르면 다시 조회.
    const incrementalStart =
      meta.lastIndexed && meta.windowStart !== undefined && meta.windowStart <= windowStart
        ? Math.max(windowStart, meta.lastIndexed - 60 * 1000)
        : windowStart;

    setStatus('idx', '방문기록 조회 중…', 0);
    const items = await chrome.history.search({
      text: '',
      startTime: incrementalStart,
      endTime: now,
      maxResults: settings.maxHistory,
    });

    const selfOrigin = chrome.runtime.getURL('');
    const toEmbed = [];
    const touchOnly = [];
    for (const it of items) {
      if (!it.url || it.url.startsWith(selfOrigin)) continue;
      if (!/^(https?|file|ftp):/i.test(it.url)) continue;
      const title = (it.title || '').trim();
      const prev = indexCache.get(it.url);
      const entry = { url: it.url, title, lastVisitTime: it.lastVisitTime || now };
      if (prev && prev.title === title && prev.vec) {
        touchOnly.push({ ...prev, lastVisitTime: entry.lastVisitTime });
      } else {
        toEmbed.push(entry);
      }
    }

    // 방문 시각만 갱신
    if (touchOnly.length) {
      await idbPutMany('history', touchOnly);
      for (const e of touchOnly) indexCache.set(e.url, e);
    }

    // 임베딩 (배치)
    for (let i = 0; i < toEmbed.length; i += EMB_BATCH) {
      // Confluence 검색 중에는 CPU를 양보 (같은 CPU를 나눠 쓰면 검색이 2배 가까이 느려지는 것을 확인)
      while (window.__cfBusy) await new Promise((r) => setTimeout(r, 200));
      const batch = toEmbed.slice(i, i + EMB_BATCH);
      const vecs = await embedTexts(batch.map((e) => historyDocText(e.title, e.url)));
      const rows = batch.map((e, j) => ({ ...e, vec: vecs[j] }));
      await idbPutMany('history', rows);
      for (const r of rows) indexCache.set(r.url, r);
      const done = Math.min(i + EMB_BATCH, toEmbed.length);
      setStatus('idx', `임베딩 ${done}/${toEmbed.length} (신규·변경)`, (done / toEmbed.length) * 100);
    }

    // 기간 밖 / 최대 건수 초과분 삭제
    const all = [...indexCache.values()].sort((a, b) => b.lastVisitTime - a.lastVisitTime);
    const remove = [];
    all.forEach((e, idx) => {
      if (e.lastVisitTime < windowStart || idx >= settings.maxHistory) remove.push(e.url);
    });
    if (remove.length) {
      await idbDeleteMany('history', remove);
      for (const u of remove) indexCache.delete(u);
    }

    meta.lastIndexed = now;
    meta.windowStart = windowStart;
    await idbPut('meta', meta);
    lastIndexUpdate = now;
    setStatus(
      'idx',
      `총 ${indexCache.size}건 · 이번에 ${toEmbed.length}건 임베딩 · 최근 ${settings.historyDays}일`,
      100
    );
  } catch (e) {
    setStatus('idx', '인덱싱 실패', 0);
    showError('방문기록 인덱싱 실패', e);
  } finally {
    indexing = false;
    el['btn-index'].disabled = el['btn-reindex'].disabled = false;
  }
}

// ───────────────────────────── 대상 탭 / 페이지 텍스트 ─────────────────────────────
async function getTargetTab() {
  const { targetTab } = await chrome.storage.session.get('targetTab');
  return targetTab || null;
}

async function refreshTargetTab() {
  const t = await getTargetTab();
  const label = t ? `${t.title || '(제목 없음)'} — ${prettyUrl(t.url)}` : '(없음: 대상 페이지에서 아이콘 클릭)';
  el['target-tab-label'].textContent = label;
  el['ask-target-label'].textContent = label;
}

async function getPageText() {
  const t = await getTargetTab();
  if (!t) throw new Error('대상 탭이 없습니다. 읽을 페이지에서 확장 아이콘을 클릭하세요.');
  const results = await chrome.scripting.executeScript({
    target: { tabId: t.id },
    files: ['content.js'],
  });
  const r = results?.[0]?.result;
  if (!r) throw new Error('페이지 텍스트를 가져오지 못했습니다(Cannot access).');
  return r;
}

function chunkText(text, size = 400) {
  const chunks = [];
  for (let i = 0; i < text.length; i += size) chunks.push(text.slice(i, i + size));
  return chunks.filter((c) => c.trim().length > 20);
}

// ───────────────────────────── 검색 ─────────────────────────────
async function runSearch(q) {
  if (!q) return;
  clearError();
  if (!embReady) {
    showInfo('임베딩 모델이 아직 로드되지 않았습니다.');
    return;
  }
  el['btn-search'].disabled = true;
  el.results.innerHTML = '';
  el['page-result'].innerHTML = '';
  el['summary-wrap'].classList.add('hidden');
  try {
    const [qv] = await embedTexts([QUERY_PREFIX + q]);

    // (1) 현재 탭 내용
    let pageHit = null;
    if (el['opt-include-page'].checked) {
      try {
        const page = await getPageText();
        const chunks = chunkText(page.text);
        if (chunks.length) {
          const vecs = await embedTexts(chunks.map((c) => DOC_PREFIX + c));
          let best = -1, bestIdx = 0;
          vecs.forEach((v, i) => {
            const s = cosine(qv, v);
            if (s > best) { best = s; bestIdx = i; }
          });
          pageHit = { title: page.title, url: page.url, score: best, snippet: chunks[bestIdx] };
          renderPageHit(pageHit);
        }
      } catch (e) {
        const p = document.createElement('p');
        p.className = 'hint';
        p.textContent = `현재 탭 비교 생략: ${explainError(e).hints[0] || e.message}`;
        el['page-result'].appendChild(p);
      }
    }

    // (2) 방문기록 — 코사인 유사도 상위 5개
    if (!indexCache.size) {
      const p = document.createElement('p');
      p.className = 'hint';
      p.textContent = '방문기록 인덱스가 비어 있습니다. "증분 업데이트"를 눌러 주세요.';
      el['page-result'].appendChild(p);
    }
    const scored = [];
    for (const e of indexCache.values()) {
      if (!e.vec) continue;
      scored.push({ url: e.url, title: e.title, lastVisitTime: e.lastVisitTime, score: cosine(qv, e.vec) });
    }
    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, TOP_K);
    renderResults(top);

    // (3) 선택: 생성 모델로 후보 정리
    if (el['opt-use-gen'].checked && settings.useGen) {
      if (!genReady) await loadGenModel();
      if (genReady && (top.length || pageHit)) {
        try {
          await summarizeCandidates(q, top, pageHit);
        } catch (e) {
          // 요약 실패는 검색 결과와 분리해서 표시한다
          el['summary-wrap'].classList.remove('hidden');
          el.summary.textContent = `요약 실패: ${explainError(e).msg}`;
        }
      }
    }
  } catch (e) {
    showError('검색 실패', e);
  } finally {
    el['btn-search'].disabled = false;
  }
}

function openUrl(url) {
  chrome.tabs.create({ url });
}

function renderPageHit(hit) {
  const div = document.createElement('div');
  div.className = 'page-hit';
  const head = document.createElement('div');
  head.className = 'res-head';
  const badge = document.createElement('span');
  badge.className = 'badge';
  badge.textContent = '현재 탭';
  const title = document.createElement('span');
  title.className = 'res-title';
  title.textContent = hit.title || hit.url;
  const score = document.createElement('span');
  score.className = 'score';
  score.textContent = hit.score.toFixed(3);
  head.append(badge, title, score);
  const snip = document.createElement('div');
  snip.className = 'snippet';
  snip.textContent = hit.snippet.slice(0, 200) + (hit.snippet.length > 200 ? '…' : '');
  div.append(head, snip);
  el['page-result'].appendChild(div);
}

function renderResults(list) {
  el.results.innerHTML = '';
  if (!list.length) {
    const li = document.createElement('li');
    li.className = 'hint';
    li.textContent = '결과 없음';
    el.results.appendChild(li);
    return;
  }
  for (const r of list) {
    const li = document.createElement('li');
    li.className = 'result';
    li.tabIndex = 0;
    li.title = '클릭하면 새 탭에서 엽니다';
    const head = document.createElement('div');
    head.className = 'res-head';
    const title = document.createElement('span');
    title.className = 'res-title';
    title.textContent = r.title || '(제목 없음)';
    const score = document.createElement('span');
    score.className = 'score';
    score.textContent = r.score.toFixed(3);
    head.append(title, score);
    const url = document.createElement('div');
    url.className = 'res-url';
    url.textContent = r.url;
    const when = document.createElement('div');
    when.className = 'res-when';
    when.textContent = r.lastVisitTime ? `마지막 방문: ${new Date(r.lastVisitTime).toLocaleString('ko-KR')}` : '';
    li.append(head, url, when);
    li.addEventListener('click', () => openUrl(r.url));
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter') openUrl(r.url); });
    el.results.appendChild(li);
  }
}

// ───────────────────────────── 생성: 후보 요약 ─────────────────────────────
// 소형 모델용: 프롬프트를 짧게, 출력 상한(max_tokens) 고정.
async function summarizeCandidates(q, top, pageHit) {
  const lines = [];
  if (pageHit) lines.push(`0. [현재 탭] ${trunc(pageHit.title, 60)}: ${trunc(pageHit.snippet, 150)}`);
  top.forEach((r, i) => lines.push(`${i + 1}. ${trunc(r.title || '(제목 없음)', 70)} (${trunc(prettyUrl(r.url), 50)})`));
  const build = () => [
    { role: 'system', content: '너는 검색 도우미다. 한국어로 짧게 답한다.' },
    {
      role: 'user',
      content:
        `질문: ${trunc(q, 200)}\n후보:\n${lines.join('\n')}\n\n` +
        '질문과 가장 관련 있는 후보 번호를 먼저 말하고, 각 후보를 한 줄로 정리해.',
    },
  ];
  el['summary-wrap'].classList.remove('hidden');
  el.summary.textContent = '';
  // 컨텍스트가 모자라면 순위가 낮은 후보부터 뺀다
  let messages = build();
  let maxTokens = await outputBudget(messages);
  while (maxTokens < 64 && lines.length > 1) {
    lines.pop();
    messages = build();
    maxTokens = await outputBudget(messages);
  }
  if (maxTokens < 16) throw new Error(`n_ctx(${effectiveGenCtx()})가 너무 작아 요약할 수 없습니다.`);
  await streamChat(messages, el.summary, (c) => (summaryAbort = c), maxTokens);
}

// ───────────────────────────── 생성: 현재 페이지 질문 ─────────────────────────────
async function askAboutPage(q) {
  if (!q) return;
  clearError();
  el['ask-answer'].textContent = '';
  el['ask-context'].textContent = '';
  if (!genReady) {
    if (!settings.useGen) {
      showInfo('생성 모델이 꺼져 있습니다. 설정에서 "생성 모델 사용"을 켜세요.');
      return;
    }
    el['ask-answer'].textContent = '생성 모델 로드 중…';
    if (!(await loadGenModel())) return;
  }
  el['btn-ask'].disabled = true;
  try {
    const page = await getPageText();
    if (!page.text.trim()) throw new Error('페이지에 읽을 텍스트가 없습니다.');

    // n_ctx(≤2048) 안에 들어가도록 토큰 수 기준으로 자른다.
    // 예산 = n_ctx - 출력 상한 - (채팅 템플릿+지시문+질문 여유분)
    const qTrim = trunc(q, 300);
    const nCtx = effectiveGenCtx();
    const qTokens = (await genWllama.tokenize(qTrim)).length;
    const budget = Math.max(32, nCtx - settings.maxTokens - qTokens - 160);
    const ctx = await fitToTokens(page.text, budget);
    el['ask-context'].textContent = ctx + (page.truncated ? '\n\n(원문 2000자에서 잘림)' : '');

    const messages = [
      {
        role: 'system',
        content: "주어진 웹페이지 내용만 근거로 한국어로 간결하게 답하라. 내용에 없으면 '페이지에서 찾을 수 없습니다'라고 답하라.",
      },
      { role: 'user', content: `[페이지: ${trunc(page.title, 80)}]\n${ctx}\n\n[질문]\n${qTrim}` },
    ];
    el['ask-answer'].textContent = '';
    const maxTokens = await outputBudget(messages);
    if (maxTokens < 16) throw new Error(`n_ctx(${nCtx})가 너무 작습니다. 설정에서 n_ctx를 늘리세요.`);
    await streamChat(messages, el['ask-answer'], (c) => (askAbort = c), maxTokens);
  } catch (e) {
    showError('페이지 질문 실패', e);
    if (!el['ask-answer'].textContent.trim()) el['ask-answer'].textContent = '';
  } finally {
    el['btn-ask'].disabled = false;
  }
}

async function fitToTokens(text, budget) {
  const toks = await genWllama.tokenize(text); // v4: number[] 반환 (addSpecial 기본 false)
  if (toks.length <= budget) return text;
  return await genWllama.detokenize(toks.slice(0, budget));
}

// 스트리밍 채팅 생성. v4.0.0: createChatCompletion({ stream: true, onData }) 는 청크마다 onData 호출.
// [버전차이] v2.x 는 createCompletion(prompt, { nPredict, onNewToken }) 형태로 API가 완전히 달랐다.
async function streamChat(messages, outEl, setAbort, maxTokens = settings.maxTokens) {
  const ctrl = new AbortController();
  setAbort(ctrl);
  const hang = setTimeout(() => ctrl.abort(), 20000); // 소형 모델 호출이 멈추는 경우 대비 (테스트 베드에서 실제로 발생)
  let text = '';
  try {
    await genWllama.createChatCompletion({
      messages,
      stream: true,
      max_tokens: maxTokens, // 출력 토큰 상한
      temperature: 0.3,
      top_p: 0.9,
      abortSignal: ctrl.signal,
      onData: (chunk) => {
        const delta = chunk?.choices?.[0]?.delta?.content;
        if (delta) {
          text += delta;
          outEl.textContent = text;
        }
      },
    });
  } catch (e) {
    if (e?.name === 'WllamaAbortError' || e?.name === 'AbortError' || /abort/i.test(e?.message || '')) {
      outEl.textContent = text + ' …(중지됨)';
      return text;
    }
    throw e;
  } finally {
    clearTimeout(hang);
    setAbort(null);
  }
  if (!text.trim()) outEl.textContent = '(응답 없음)';
  return text;
}

function trunc(s, n) {
  s = String(s || '');
  return s.length > n ? s.slice(0, n) + '…' : s;
}

// 탭을 닫을 때 워커 정리
window.addEventListener('pagehide', () => {
  embWllama?.exit();
  genWllama?.exit();
});
