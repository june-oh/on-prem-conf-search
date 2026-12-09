// Verifies corpus/heldout-questions.json against corpus/space-*.json.
// Usage: node harness/verify-heldout.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'corpus');
const ent = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };
const norm = s => s.replace(/<[^>]+>/g, ' ').replace(/&(lt|gt|amp|quot|nbsp|#39);/g, m => ent[m]).replace(/\s+/g, ' ').trim();
const docs = new Map(); // id -> {text, body, isAtt, space}
const existing = [];
for (const f of fs.readdirSync(dir).filter(f => /^space-.*\.json$/.test(f))) {
  const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  for (const p of j.pages) {
    docs.set(String(p.id), { text: norm(p.body), isAtt: false, space: j.space.key, parent: null });
    for (const a of p.attachments || []) docs.set(String(a.id), { text: norm(a.text), isAtt: true, space: j.space.key, parent: String(p.id) });
  }
  existing.push(...j.questions);
}
const H = JSON.parse(fs.readFileSync(path.join(dir, 'heldout-questions.json'), 'utf8'));
let pass = 0; const errs = []; const types = {}; const spaces = {};
const seenQ = new Set();
for (const q of H) {
  const e = [];
  if (!/^HO-\d\d$/.test(q.qid) || seenQ.has(q.qid)) e.push('bad/dup qid');
  seenQ.add(q.qid);
  if (!['table', 'attachment', 'date', 'paraphrase'].includes(q.type)) e.push('bad type');
  if (!q.gold?.length || q.gold.length > 2 && !q.gold.every(g => docs.has(g))) e.push('gold');
  const gd = (q.gold || []).map(g => docs.get(g));
  if (gd.some(d => !d)) e.push('gold id missing');
  else {
    if (gd.some(d => d.space !== q.space)) e.push('gold space mismatch');
    for (const fact of q.answer_facts) {
      const nf = norm(fact);
      const hit = (q.gold).filter(g => docs.get(g).text.includes(nf));
      if (!hit.length) e.push('fact not found: ' + fact);
      if (q.type === 'attachment' && hit.length && !hit.some(g => docs.get(g).isAtt)) e.push('attachment q but fact only in body: ' + fact);
    }
    if (q.type === 'attachment' && !gd.some(d => d.isAtt)) e.push('attachment q without attachment gold');
  }
  for (const x of existing) { // overlap with existing: same gold doc and same fact
    if (x.gold.some(g => (q.gold || []).includes(g)) && x.answer_facts.some(f => q.answer_facts.includes(f))) e.push('overlaps ' + x.qid);
  }
  if (e.length) errs.push(q.qid + ': ' + e.join('; ')); else pass++;
  types[q.type] = (types[q.type] || 0) + 1; spaces[q.space] = (spaces[q.space] || 0) + 1;
}
console.log('total', H.length, 'pass', pass);
console.log('types', types); console.log('spaces', spaces);
if (errs.length) { console.log(errs.join('\n')); process.exit(1); }
