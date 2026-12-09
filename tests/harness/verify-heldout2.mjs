// Verifies corpus/heldout2-questions.json: gold ids exist, answer_facts appear verbatim in gold body/attachments,
// no overlap with existing questions / HO-01..40. Usage: node harness/verify-heldout2.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const corpus = path.join(here, '..', 'corpus');
const norm = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const docs = new Map(), existing = [];
for (const f of fs.readdirSync(corpus).filter((x) => /^space-.*\.json$/.test(x))) {
  const d = JSON.parse(fs.readFileSync(path.join(corpus, f), 'utf8'));
  for (const p of d.pages) {
    docs.set(String(p.id), { body: norm(p.body), title: p.title });
    for (const a of p.attachments || []) docs.set(String(a.id), { body: norm(a.text || ''), parent: String(p.id) });
  }
  existing.push(...d.questions);
}
existing.push(...JSON.parse(fs.readFileSync(path.join(corpus, 'heldout-questions.json'), 'utf8')));
const exKeys = new Set(existing.flatMap((q) => q.answer_facts.map((a) => q.gold[0] + '|' + norm(a))));
const qs = JSON.parse(fs.readFileSync(path.join(corpus, 'heldout2-questions.json'), 'utf8'));
let pass = 0; const types = {}, spaces = {}; const seen = new Set(); const errs = [];
qs.forEach((q, i) => {
  const e = [];
  if (q.qid !== 'H2-' + String(i + 1).padStart(2, '0')) e.push('qid');
  if (!['table', 'attachment', 'date', 'paraphrase'].includes(q.type)) e.push('type');
  if (!['HR', 'IT', 'FIN', 'DEV', 'CS', 'GA'].includes(q.space)) e.push('space');
  if (q.gold.length < 1 || q.gold.length > 2) e.push('gold-count');
  const text = q.gold.map((g) => docs.get(g)?.body ?? (e.push('gold-missing ' + g), '')).join(' ');
  for (const a of q.answer_facts) {
    if (!text.includes(norm(a))) e.push('fact-not-found: ' + a);
    if (exKeys.has(q.gold[0] + '|' + norm(a))) e.push('overlaps existing: ' + a);
  }
  if (seen.has(q.question)) e.push('dup question'); seen.add(q.question);
  if (e.length) errs.push(q.qid + ' ' + e.join('; ')); else pass++;
  types[q.type] = (types[q.type] || 0) + 1; spaces[q.space] = (spaces[q.space] || 0) + 1;
});
console.log('total', qs.length, 'pass', pass);
console.log('types', types); console.log('spaces', spaces);
if (errs.length) console.log(errs.join('\n'));
process.exit(errs.length ? 1 : 0);
