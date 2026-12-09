import { readFileSync, readdirSync } from 'node:fs';
import { TESTS as TB } from './paths.mjs';
export const DEV = ['HR', 'IT', 'FIN'], TEST = ['DEV', 'CS', 'GA'];
export function loadQuestions(which) {
  const qs = [];
  if (!which.startsWith('heldout')) for (const f of readdirSync(`${TB}/corpus`).filter((f) => /^space-.*\.json$/.test(f))) {
    const j = JSON.parse(readFileSync(`${TB}/corpus/${f}`, 'utf8'));
    const key = j.space.key;
    if (which === 'dev' && !DEV.includes(key)) continue;
    if (which === 'test' && !TEST.includes(key)) continue;
    for (const q of j.questions) qs.push({ ...q, space: key });
  }
  if (which === 'heldout2') return JSON.parse(readFileSync(`${TB}/corpus/heldout2-questions.json`, 'utf8'));
  if (which === 'heldout') {   // 규칙을 만들 때 보지 않은 새 질문 (corpus/heldout-questions.json)
    return JSON.parse(readFileSync(`${TB}/corpus/heldout-questions.json`, 'utf8'));
  }
  return qs;
}
