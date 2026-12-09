// 테스트 베드: Edge 안에서 실제 모델(wllama)로 Confluence AI 검색 파이프라인을 평가
import { Wllama } from './wllama/index.js';
import { search } from './csearch-core.js';

let BASE = 'http://127.0.0.1:8090';
window.setBase = (b) => { BASE = b; return BASE; };
let emb = null, gen = null, rr = null;

async function loadParts(base) {
  // 단일 파일(setup 스크립트 기본) 또는 35MB 조각(.001 …) 모두 지원
  try { const r = await fetch(`models/${base}`); if (r.ok) return new File([await r.blob()], base); } catch {}
  const parts = [];
  for (let i = 1; i < 999; i++) {
    let res;
    try { res = await fetch(`models/${base}.${String(i).padStart(3, '0')}`); } catch { break; }
    if (!res.ok) break;
    parts.push(await res.blob());
  }
  if (!parts.length) throw new Error('모델 없음: models/' + base);
  return new File(parts, base);
}
function mk() {
  const w = new Wllama({ default: chrome.runtime.getURL('wllama/wllama.wasm') }, { suppressNativeLog: true, logger: { debug() {}, log() {}, warn() {}, error: console.error } });
  w.setCompat(null);
  return w;
}

window.loadModels = async ({ embModel = 'LFM2.5-Embedding-350M-Q4_K_M.gguf', genModel = 'LFM2.5-350M-Q4_K_M.gguf', threads = 4, withGen = true, rerankModel = null } = {}) => {
  const t0 = performance.now();
  if (emb) { await emb.exit(); emb = null; }
  if (gen) { await gen.exit(); gen = null; }
  // 임베딩·생성 모델은 선택 사항: 없으면 건너뛴다 (재정렬 모델만으로 기본 평가가 된다)
  try {
    emb = mk();
    await emb.loadModel([await loadParts(embModel)], { embeddings: true, n_ctx: 512, n_batch: 512, n_ubatch: 512, n_threads: threads, n_gpu_layers: 0, n_parallel: 1 });
  } catch (e) { emb = null; console.warn('임베딩 모델 건너뜀:', String(e)); }
  if (withGen) {
    try {
      gen = mk();
      await gen.loadModel([await loadParts(genModel)], { n_ctx: 2048, n_batch: 512, n_threads: threads, n_gpu_layers: 0, n_parallel: 1 });
    } catch (e) { gen = null; console.warn('생성 모델 건너뜀:', String(e)); }
  }
  if (rerankModel) {
    if (rr) { await rr.exit(); rr = null; }
    rr = mk();
    await rr.loadModel([await loadParts(rerankModel)], { embeddings: true, pooling_type: 'rank', n_ctx: 512, n_batch: 512, n_ubatch: 512, n_threads: threads, n_gpu_layers: 0, n_parallel: 1 });
  }
  return { ms: Math.round(performance.now() - t0), rerank: !!rr, embThreads: (rr || emb || gen)?.getNumThreads(), embMT: (rr || emb || gen)?.isMultithread(), genThreads: gen?.getNumThreads(), models: { rerank: !!rr, emb: !!emb, gen: !!gen } };
};

const embedCache = new Map();
let titleIndex = [];
// 전체 제목 의미 색인 구축 (실사용: 백그라운드 + IndexedDB 캐시, 변경분만 증분)
window.buildTitleIndex = async () => {
  const t0 = performance.now();
  const items = [];
  for (let start = 0; ; start += 200) {
    const j = await deps.fetchJson(`/rest/api/search?limit=200&start=${start}&cql=${encodeURIComponent('type in (page, attachment) order by lastmodified desc')}`);
    for (const r of j.results || []) items.push({ id: r.content.id, type: r.content.type, title: r.title, space: r.content.space?.key, container: r.content.container?.id, url: r.url, lastModified: r.lastModified });
    if (!j.results || j.results.length < 200) break;
  }
  const tok = [];
  for (let i = 0; i < items.length; i += 16) {
    const batch = items.slice(i, i + 16);
    const vs = await deps.embed(batch.map((e) => `document: ${e.title}${e.type === 'attachment' ? ' (첨부)' : ''}`));
    batch.forEach((e, k) => { e.vec = vs[k]; });
  }
  titleIndex = items;
  return { items: items.length, ms: Math.round(performance.now() - t0) };
};
window.clearEmbedCache = () => embedCache.clear();
const deps = {
  embedCache,
  rerank: async (q, docs) => { const r = await rr.createRerank({ query: q, documents: docs }); const out = new Array(docs.length); r.results.forEach((x) => { out[x.index] = x.relevance_score; }); return out; },
  fetchJson: async (p) => { const r = await fetch(BASE + p); return r.ok ? r.json() : { __status: r.status, __body: (await r.text()).slice(0, 300) }; },
  embed: async (texts) => {
    const r = await emb.createEmbedding({ input: texts, encoding_format: 'float' });
    return r.data.sort((a, b) => a.index - b.index).map((d) => Float32Array.from(d.embedding));
  },
  chat: async (messages, { maxTokens = 160, jsonSchema } = {}) => {
    const ctrl = new AbortController();
    const p = { messages, max_tokens: maxTokens, temperature: 0, abortSignal: ctrl.signal };
    if (jsonSchema) p.response_format = { type: 'json_schema', json_schema: { name: 'slots', schema: jsonSchema, strict: true } };
    // 소형 모델 호출이 멈추는 경우 대비: 20초 제한 (초과 시 중단하고 오류 → 파이프라인은 규칙 기반으로 대체)
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
      const r = await Promise.race([gen.createChatCompletion(p), new Promise((_, rej) => setTimeout(() => rej(new Error('chat timeout 25s')), 25000))]);
      return r.choices[0].message.content || '';
    } finally { clearTimeout(timer); }
  },
};

const norm = (s) => String(s).replace(/\s+/g, '').toLowerCase();
window.runEval = async (questions, opts = {}) => {
  if (opts.coldCache) embedCache.clear();
  const rows = [];
  for (const q of questions) {
    let r, err = null;
    if (opts.coldEach) embedCache.clear();
    const t0 = performance.now();
    try { r = await search(q.question, { ...deps, rerank: rr ? deps.rerank : null, titleIndex: opts.useTitleIndex ? titleIndex : null, chat: gen ? deps.chat : null }, opts); } catch (e) { err = String(e).slice(0, 200); }
    const ms = Math.round(performance.now() - t0);
    if (err) { rows.push({ qid: q.qid, type: q.type, error: err, ms }); continue; }
    const gold = new Set(q.gold.map(String));
    const rank = r.docs.findIndex((d) => gold.has(String(d.id)) || gold.has(String(d.pageId)));
    const ans = r.answer?.text || '';
    const panel = ans + ' ' + (r.answer?.sources || []).map((s) => s.snippet).join(' ');
    const facts = q.answer_facts || [];
    rows.push({
      qid: q.qid, type: q.type, rank, hit5: rank >= 0, rr: rank >= 0 ? 1 / (rank + 1) : 0, ms, timings: r.timings,
      cands: r.trace.candidates, cqlStatus: r.trace.cqlStatus, fallback: !!r.trace.fallback, cql: r.trace.cql, slots: r.trace.slots,
      factAns: facts.length ? facts.filter((f) => norm(ans).includes(norm(f))).length / facts.length : null,
      factCtx: facts.length ? facts.filter((f) => norm(r.trace.answerContext || '').includes(norm(f))).length / facts.length : null,
      factKey: facts.length ? facts.filter((f) => norm(r.answer?.keyLine?.text || '').includes(norm(f))).length / facts.length : null,
      factAnsKey: facts.length ? facts.filter((f) => norm(ans + ' ' + (r.answer?.keyLine?.text || '')).includes(norm(f))).length / facts.length : null,
      factFinal: facts.length ? facts.filter((f) => norm(r.answer?.final?.text || '').includes(norm(f))).length / facts.length : null,
      finalMode: r.answer?.final?.mode,
      factAlt: facts.length ? facts.filter((f) => norm((r.answer?.keyLine?.text || '') + ' ' + (r.answer?.alts || []).map((a) => a.text).join(' ')).includes(norm(f))).length / facts.length : null,
      factPanel: facts.length ? facts.filter((f) => norm(panel).includes(norm(f))).length / facts.length : null,
      answer: ans.slice(0, 300), expandTerms: r.trace.expandTerms, slotsTrace: r.trace.slots, llmCql: r.trace.llmCql,
    });
  }
  return rows;
};
document.title = 'evalpage-ready';

// COEP 경로 테스트: 직접 fetch vs 백그라운드 프록시
window.testFetchPaths = async (url) => {
  const out = {};
  try { const r = await fetch(url); out.direct = { ok: r.ok, status: r.status, len: (await r.text()).length }; } catch (e) { out.direct = { error: String(e) }; }
  try { const r = await chrome.runtime.sendMessage({ type: 'confluenceFetch', url }); out.viaBackground = { ok: r.ok, status: r.status, len: r.body?.length, error: r.error }; } catch (e) { out.viaBackground = { error: String(e) }; }
  return out;
};

// 쇼케이스용 기록: 요청별 시간·단계별 화면 데이터까지 저장
window.recordRun = async (q, base = 'http://127.0.0.1:8095', opts = {}) => {
  const t0 = performance.now();
  const reqs = [];
  const stages = [];
  const fetchJson = async (p) => {
    const s = performance.now() - t0;
    const r = await fetch(base + p);
    const j = r.ok ? await r.json() : { __status: r.status };
    reqs.push({ kind: p.startsWith('/rest/api/search') ? 'search' : 'content', start: Math.round(s), end: Math.round(performance.now() - t0), status: r.status });
    return j;
  };
  const rerank = async (qq, docs) => {
    const s = performance.now() - t0;
    const out = await deps.rerank(qq, docs);
    reqs.push({ kind: 'rerank', n: docs.length, start: Math.round(s), end: Math.round(performance.now() - t0) });
    return out;
  };
  const r = await search(q, { fetchJson, rerank: rr ? rerank : null, embedCache: new Map(),
    onStage: (st, data) => stages.push({ stage: st, at: Math.round(performance.now() - t0), items: data.slice(0, 6).map((d) => ({ title: d.title, space: d.space, type: d.type, snippet: String(d.excerpt || d.best || '').slice(0, 160) })) }) },
    { prefetchLimit: 200, candidateLimit: 20, copyPenalty: 0.4, dupPenalty: 1.0, rerankK: 0, crossK: 10, crossChars: 100, answer: true, answerSelect: 'cross', lineCross: 12, lineChars: 120, generate: false, ...opts });
  const src = r.answer?.sources?.[(r.answer?.keyLine?.n || 1) - 1];
  return { q, total: Math.round(performance.now() - t0), timings: r.timings, reqs, stages,
    keyLine: r.answer?.keyLine?.text?.replace(/\s+\d{1,2}[.)]\s*$/, '') || null, source: src ? `${src.title}${src.heading ? ' > ' + src.heading : ''}` : null,
    docs: r.docs.map((d) => ({ title: d.title, space: d.space, type: d.type, snippet: d.best.slice(0, 160) })),
    keywords: r.trace.analysis.keywords, cql: r.trace.cql };
};
