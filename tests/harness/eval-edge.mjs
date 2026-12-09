// Edge(실제 wllama 모델)에서 파이프라인 평가
// node eval-edge.mjs <dev|test|all> '<configs JSON array>' [threads] [embModel]
import { launch } from './cdp.mjs';
import { makeExt } from './ext-copy.mjs';
import { tmpProfile } from './paths.mjs';
import { loadQuestions } from './eval-lib.mjs';
import { writeFileSync, mkdirSync } from 'node:fs';

import { TESTS as TB } from './paths.mjs';
const split = process.argv[2] || 'dev';
const configs = JSON.parse(process.argv[3] || '[{}]');
const threads = Number(process.argv[4] || 8);
const embModel = process.argv[5] || 'LFM2.5-Embedding-350M-Q4_K_M.gguf';
const qs = loadQuestions(split).slice(0, Number(process.env.LIMIT || 1e9));
const b = await launch({ extDir: makeExt({ eval: true, ports: [8090] }), profile: tmpProfile('eval'), port: Number(process.env.CDP_PORT || 9345) });
mkdirSync(`${TB}/results`, { recursive: true });
try {
  await b.open('evalpage.html');
  if (process.env.BASE) console.log('base', await b.ev(`setBase(${JSON.stringify(process.env.BASE)})`));
  const lm = await b.ev(`loadModels(${JSON.stringify({ threads, embModel, rerankModel: process.env.RERANK || 'KURE-Reranker-nano.Q8_0.gguf' })})`, 300000);
  console.log('models loaded', lm, 'threads', threads, embModel);
  if (configs.some((c) => c.useTitleIndex)) console.log('title index', await b.ev('buildTitleIndex()', 1800000));
  for (const cfg of configs) {
    const rows = await b.ev(`runEval(${JSON.stringify(qs)}, ${JSON.stringify(cfg)})`, 3600000);
    const ok = rows.filter((r) => !r.error);
    const avg = (f) => +(ok.reduce((n, r) => n + f(r), 0) / Math.max(1, ok.length)).toFixed(3);
    const facts = ok.filter((r) => r.factAns !== null && cfg.answer);
    const summary = {
      cfg, split, threads, n: rows.length, errors: rows.length - ok.length,
      recall5: avg((r) => (r.hit5 ? 1 : 0)), mrr: avg((r) => r.rr),
      byType: Object.fromEntries(['table', 'attachment', 'date', 'paraphrase'].map((t) => {
        const rs = ok.filter((r) => r.type === t);
        return [t, +(rs.filter((r) => r.hit5).length / Math.max(1, rs.length)).toFixed(2)];
      })),
      cql400: ok.filter((r) => r.cqlStatus !== 200).length, fallbacks: ok.filter((r) => r.fallback).length,
      factAns: facts.length ? +(facts.reduce((n, r) => n + r.factAns, 0) / facts.length).toFixed(3) : null,
      factCtx: facts.length ? +(facts.reduce((n, r) => n + r.factCtx, 0) / facts.length).toFixed(3) : null,
      factKey: facts.length ? +(facts.reduce((n, r) => n + r.factKey, 0) / facts.length).toFixed(3) : null,
      factAnsKey: facts.length ? +(facts.reduce((n, r) => n + r.factAnsKey, 0) / facts.length).toFixed(3) : null,
      factFinal: facts.length ? +(facts.reduce((n, r) => n + r.factFinal, 0) / facts.length).toFixed(3) : null,
      extractiveShare: facts.length ? +(facts.filter((r) => r.finalMode === 'extractive').length / facts.length).toFixed(2) : null,
      factAlt: facts.length ? +(facts.reduce((n, r) => n + (r.factAlt ?? 0), 0) / facts.length).toFixed(3) : null,
      factPanel: facts.length ? +(facts.reduce((n, r) => n + r.factPanel, 0) / facts.length).toFixed(3) : null,
      msAvg: Math.round(avg((r) => r.ms)), msP90: ok.map((r) => r.ms).sort((a, b) => a - b)[Math.floor(ok.length * 0.9)] || 0,
    };
    console.log(JSON.stringify(summary));
    const tag = `${split}-${cfg.mode || 'rules'}-k${cfg.rerankK ?? 10}-${cfg.answer ? 'ans' : 'noans'}-t${threads}-${Date.now()}`;
    writeFileSync(`${TB}/results/${tag}.json`, JSON.stringify({ summary, rows }, null, 2));
  }
} catch (e) {
  console.log('ERROR', String(e));
} finally {
  if (b.logs.length) console.log('LOGS:', b.logs.filter((l) => !/모델 파일 없음|at /.test(l)).slice(-5).join(' | ').slice(0, 600));
  b.close();
}
process.exit(0);
