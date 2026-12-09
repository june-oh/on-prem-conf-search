// 사내 용어집: 문서에 없는 말로 물은 질문(H2-02 아들 장가→자녀 결혼, H2-03 쌍둥이→출산)이 용어집을 넣으면 후보에 들어오는지 (메커니즘 확인, 정확도 주장 아님)
import { search, parseSynonymLines, setExtraSynonyms, analyzeQuery } from '../../csearch-core.js';
import { readFileSync } from 'node:fs';
const BASE = 'http://127.0.0.1:8090';
const deps = { fetchJson: async (p) => { const r = await fetch(BASE + p); return r.ok ? r.json() : { __status: r.status, __body: await r.text() }; } };
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };
check('파싱: 한 줄에 쉼표 구분, 한 글자·빈 줄은 무시', JSON.stringify(parseSynonymLines('아들, 자녀\n\n가, 나\n장가, 결혼, 혼인')) === JSON.stringify([['아들', '자녀'], ['장가', '결혼', '혼인']]));
setExtraSynonyms([]);
const q2 = JSON.parse(readFileSync(new URL('../corpus/heldout2-questions.json', import.meta.url), 'utf8'));
const find = (id) => q2.find((x) => x.qid === id);
const rankOf = (r, q) => r.docs.findIndex((d) => q.gold.includes(String(d.id)) || q.gold.includes(String(d.pageId)));
for (const [id, lines] of [['H2-02', '아들, 자녀\n장가, 결혼, 혼인'], ['H2-03', '쌍둥이, 다태아, 출산\n낳, 출산']]) {
  const q = find(id);
  setExtraSynonyms([]);
  const before = await search(q.question, deps, { answer: false, rerankK: 0 });
  setExtraSynonyms(parseSynonymLines(lines));
  const ex = analyzeQuery(q.question).expanded;
  const after = await search(q.question, deps, { answer: false, rerankK: 0 });
  check(`${id}: 용어집을 넣으면 확장어에 반영`, parseSynonymLines(lines).flat().some((w) => ex.includes(w)), ex.join(','));
  check(`${id}: 용어집 전 후보 ${before.trace.candidates}건·순위 ${rankOf(before, q)} → 후 후보 ${after.trace.candidates}건·순위 ${rankOf(after, q)}`, rankOf(after, q) >= 0 && rankOf(before, q) < 0);
}
setExtraSynonyms([]);
const base = await search('연차 신청 방법 알려줘', deps, { answer: false, rerankK: 0 });
setExtraSynonyms(parseSynonymLines('아들, 자녀'));
const same = await search('연차 신청 방법 알려줘', deps, { answer: false, rerankK: 0 });
check('관련 없는 용어집은 다른 질문 결과를 바꾸지 않음', JSON.stringify(base.docs.map((d) => d.id)) === JSON.stringify(same.docs.map((d) => d.id)));
setExtraSynonyms([]);
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
