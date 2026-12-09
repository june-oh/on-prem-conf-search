// 실패 격리 시험: 본문 일부 실패 / 전부 실패 / 재정렬 실패에도 검색이 계속되거나 맞는 오류를 내는지 (가상 서버 127.0.0.1:8090 필요)
import { search } from '../../csearch-core.js';
const BASE = 'http://127.0.0.1:8090';
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };
const real = async (p) => { const r = await fetch(BASE + p); return r.ok ? r.json() : { __status: r.status, __body: await r.text() }; };
const Q = '출장 다녀온 다음에 며칠 안에 비용 처리해야 돼?';

let n = 0;
let r = await search(Q, { fetchJson: async (p) => { if (p.includes('/rest/api/content/') && n++ % 3 === 0) throw new Error('boom'); return real(p); } }, {});
check('본문 일부 실패해도 결과가 나온다', r.docs.length > 0, `docs ${r.docs.length}, 실패 ${r.trace.fetchFailed}건`);
check('실패 건수가 기록된다', r.trace.fetchFailed > 0);

let err = null;
try { await search(Q, { fetchJson: async (p) => { if (p.includes('/rest/api/content/')) throw new Error('Confluence 로그인/권한 필요'); return real(p); } }, {}); } catch (e) { err = e; }
check('본문 전부 실패하면 첫 오류를 그대로 올린다(로그인 안내용)', err && /로그인/.test(err.message), err?.message);

r = await search(Q, { fetchJson: real, rerank: async () => { throw new Error('재정렬 시간 초과'); } }, {});
check('재정렬이 실패해도 문서와 답이 나온다', r.docs.length > 0 && !!r.answer?.keyLine, r.answer?.keyLine?.text?.slice(0, 40));
check('재정렬 오류가 기록된다', /시간 초과/.test(r.trace.rerankError || ''));

r = await search(Q, { fetchJson: real, rerank: async (q, d) => d.map((_, i) => d.length - i) }, {});
check('정상 재정렬도 그대로 동작', r.docs.length > 0 && !r.trace.rerankError);
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
