// Node 전용 빠른 평가 (모델 없이 검색 단계만): node eval-node.mjs [dev|test|all] [optsJSON]
// 가짜 Confluence 서버(127.0.0.1:8090)가 떠 있어야 한다.
import { readFileSync, readdirSync } from 'node:fs';
import { search } from '../../csearch-core.js';

import { TESTS as TB } from './paths.mjs';
const split = process.argv[2] || 'dev';
const opts = JSON.parse(process.argv[3] || '{}');
const DEV = ['HR', 'IT', 'FIN'], TEST = ['DEV', 'CS', 'GA'];
const BASE = 'http://127.0.0.1:8090';

export function loadQuestions(which) {
  const qs = [];
  for (const f of readdirSync(`${TB}/corpus`).filter((f) => /^space-.*\.json$/.test(f))) {
    const j = JSON.parse(readFileSync(`${TB}/corpus/${f}`, 'utf8'));
    const key = j.space.key;
    if (which === 'dev' && !DEV.includes(key)) continue;
    if (which === 'test' && !TEST.includes(key)) continue;
    for (const q of j.questions) qs.push({ ...q, space: key });
  }
  return qs;
}

const deps = {
  fetchJson: async (p) => { const r = await fetch(BASE + p); return r.ok ? r.json() : { __status: r.status, __body: await r.text() }; },
};

const qs = loadQuestions(split);
const rows = [];
for (const q of qs) {
  const r = await search(q.question, deps, { ...opts, rerankK: 0, answer: false });
  const gold = new Set(q.gold.map(String));
  const ids = r.docs.flatMap((d) => [d.id, d.pageId]);
  const rank = r.docs.findIndex((d) => gold.has(d.id) || gold.has(String(d.pageId)));
  const candHit = (r.trace.candidateIds || []).some((id) => gold.has(id));
  rows.push({ candHit, qid: q.qid, type: q.type, hit5: rank >= 0, rr: rank >= 0 ? 1 / (rank + 1) : 0, rank, cands: r.trace.candidates, kw: r.trace.analysis.keywords.join(','), top: r.docs.slice(0, 3).map((d) => d.id).join(','), gold: q.gold.join(','), q: q.question });
}
const agg = (rs) => ({ n: rs.length, candRecall: +(rs.filter((r) => r.candHit).length / rs.length).toFixed(3), recall5: +(rs.filter((r) => r.hit5).length / rs.length).toFixed(3), mrr: +(rs.reduce((n, r) => n + r.rr, 0) / rs.length).toFixed(3) });
console.log(JSON.stringify({ split, all: agg(rows), byType: Object.fromEntries(['table', 'attachment', 'date', 'paraphrase'].map((t) => [t, agg(rows.filter((r) => r.type === t))])) }));
if (process.env.VERBOSE) for (const r of rows.filter((r) => !r.hit5 || process.env.VERBOSE === '2')) console.log(`${r.hit5 ? 'OK ' : 'MISS'} cand=${r.candHit ? 'Y' : 'N'} ${r.qid} [${r.type}] cands=${r.cands} rank=${r.rank} gold=${r.gold} top=${r.top} kw=${r.kw} | ${r.q}`);
