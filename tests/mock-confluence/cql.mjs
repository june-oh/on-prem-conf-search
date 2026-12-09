// Confluence CQL 부분집합 파서/실행기 (테스트 베드용 근사 구현)
// 지원: text/title/space/type/label/created/lastmodified/id 필드, ~ !~ = != > >= < <= in, not in,
//       AND / OR / NOT, 괄호, order by, 날짜 함수 now("-1y"), startOfYear("-1"), endOfYear(), startOfMonth("-1")
// 텍스트 검색 근사: Lucene 표준 분석기처럼 공백/기호로만 토큰을 자른다 → 한국어 "휴가를" 은 "휴가" 와 매칭되지 않는다.
//                  "휴가*" 같은 접두 와일드카드는 지원. 여러 단어는 AND.

export class CqlError extends Error {}

export function tokenize(text) {
  return (String(text).toLowerCase().match(/[\p{L}\p{N}_.\-]+/gu) || [])
    .map((t) => t.replace(/^[.\-]+|[.\-]+$/g, ''))
    .filter(Boolean);
}

function lex(src) {
  const toks = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '(' || c === ')' || c === ',') { toks.push({ t: c }); i++; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1, s = '';
      while (j < src.length && src[j] !== c) { if (src[j] === '\\') j++; s += src[j++]; }
      if (j >= src.length) throw new CqlError(`unterminated string at ${i}`);
      toks.push({ t: 'str', v: s }); i = j + 1; continue;
    }
    const op = src.slice(i).match(/^(!~|!=|>=|<=|~|=|>|<)/);
    if (op) { toks.push({ t: 'op', v: op[1] }); i += op[1].length; continue; }
    const w = src.slice(i).match(/^[^\s()",'!~=<>]+/);
    if (w) { toks.push({ t: 'word', v: w[0] }); i += w[0].length; continue; }
    throw new CqlError(`unexpected character '${c}' at ${i}`);
  }
  return toks;
}

const FIELDS = new Set(['text', 'title', 'space', 'type', 'label', 'created', 'lastmodified', 'id', 'ancestor', 'creator', 'contributor']);

export function parse(src) {
  const toks = lex(src);
  let p = 0;
  const peek = () => toks[p];
  const kw = (k) => peek() && peek().t === 'word' && peek().v.toLowerCase() === k;
  const expect = (t) => { const x = toks[p++]; if (!x || x.t !== t) throw new CqlError(`expected ${t}`); return x; };

  function value() {
    const x = toks[p++];
    if (!x) throw new CqlError('missing value');
    if (x.t === 'str') return { lit: x.v };
    if (x.t === 'word') {
      if (peek() && peek().t === '(') { // function call
        p++;
        const args = [];
        while (peek() && peek().t !== ')') { const a = toks[p++]; if (a.t === ',') continue; args.push(a.v); }
        expect(')');
        return { fn: x.v, args };
      }
      return { lit: x.v };
    }
    throw new CqlError(`bad value token ${x.t}`);
  }
  function clause() {
    const f = toks[p++];
    if (!f || f.t !== 'word') throw new CqlError('expected field');
    const field = f.v.toLowerCase();
    if (!FIELDS.has(field)) throw new CqlError(`unknown field '${f.v}'`);
    let op;
    if (kw('not')) { p++; if (!kw('in')) throw new CqlError('expected in'); p++; op = 'not in'; }
    else if (kw('in')) { p++; op = 'in'; }
    else { const o = toks[p++]; if (!o || o.t !== 'op') throw new CqlError(`expected operator after ${field}`); op = o.v; }
    if (op === 'in' || op === 'not in') {
      expect('(');
      const vals = [];
      while (peek() && peek().t !== ')') { if (peek().t === ',') { p++; continue; } vals.push(value()); }
      expect(')');
      return { field, op, vals };
    }
    return { field, op, val: value() };
  }
  function primary() {
    if (peek() && peek().t === '(') { p++; const e = orExpr(); expect(')'); return e; }
    if (kw('not')) { p++; return { not: primary() }; }
    return clause();
  }
  function andExpr() {
    let l = primary();
    while (kw('and')) { p++; l = { and: [l, primary()] }; }
    return l;
  }
  function orExpr() {
    let l = andExpr();
    while (kw('or')) { p++; l = { or: [l, andExpr()] }; }
    return l;
  }
  const ast = orExpr();
  let order = null;
  if (kw('order')) {
    p++; if (!kw('by')) throw new CqlError('expected by'); p++;
    const f = toks[p++]; if (!f) throw new CqlError('expected order field');
    let dir = 'asc';
    if (kw('asc') || kw('desc')) dir = toks[p++].v.toLowerCase();
    order = { field: f.v.toLowerCase(), dir };
  }
  if (p < toks.length) throw new CqlError(`unexpected token '${toks[p].v || toks[p].t}'`);
  return { ast, order };
}

const TODAY = new Date('2026-12-07T00:00:00');
function addPeriod(d, s) {
  const m = String(s || '').match(/^([+-]?\d+)([dwmyMh]?)$/);
  if (!m) return d;
  const n = parseInt(m[1], 10), u = m[2] || 'd';
  const r = new Date(d);
  if (u === 'd') r.setDate(r.getDate() + n);
  else if (u === 'w') r.setDate(r.getDate() + 7 * n);
  else if (u === 'M' || u === 'm') r.setMonth(r.getMonth() + n);
  else if (u === 'y') r.setFullYear(r.getFullYear() + n);
  return r;
}
function dateValue(v) {
  if (v.fn) {
    const fn = v.fn.toLowerCase();
    const arg = v.args[0];
    if (fn === 'now') return addPeriod(TODAY, arg);
    if (fn === 'startofyear') { const y = TODAY.getFullYear() + parseInt(arg || '0', 10); return new Date(`${y}-01-01T00:00:00`); }
    if (fn === 'endofyear') { const y = TODAY.getFullYear() + parseInt(arg || '0', 10); return new Date(`${y}-12-31T23:59:59`); }
    if (fn === 'startofmonth') { const d = new Date(TODAY.getFullYear(), TODAY.getMonth() + parseInt(arg || '0', 10), 1); return d; }
    if (fn === 'endofmonth') { const d = new Date(TODAY.getFullYear(), TODAY.getMonth() + 1 + parseInt(arg || '0', 10), 0, 23, 59, 59); return d; }
    throw new CqlError(`unknown function ${v.fn}()`);
  }
  const s = String(v.lit);
  if (!/^\d{4}[-/]\d{2}[-/]\d{2}/.test(s)) throw new CqlError(`invalid date '${s}'`);
  return new Date(s.replace(/\//g, '-').slice(0, 10) + 'T00:00:00');
}

// 문서 하나에 대한 텍스트 매칭: 모든 질의 토큰이 문서 토큰(접두 와일드카드 허용)에 있어야 함
// 접두 와일드카드 확장기: 서버가 전체 어휘(정렬)로 한 번만 확장 → 문서마다는 집합 조회만 (Lucene의 term dictionary 방식)
let prefixExpander = null;
export function setPrefixExpander(fn) { prefixExpander = fn; }
function termMatch(docTokSet, docToks, qtok) {
  if (qtok.endsWith('*')) {
    const pre = qtok.slice(0, -1);
    if (!pre) return true;
    if (prefixExpander) { for (const t of prefixExpander(pre)) if (docTokSet.has(t)) return true; return false; }
    for (const t of docTokSet) if (t.startsWith(pre)) return true;
    return false;
  }
  return docTokSet.has(qtok);
}
function textMatch(field, doc, s) {
  const qt = (String(s).toLowerCase().match(/[\p{L}\p{N}_.\-*]+/gu) || []).filter((t) => t !== '*');
  if (!qt.length) return false;
  const set = field === 'title' ? doc.titleSet : doc.tokSet;
  return qt.every((q) => termMatch(set, null, q));
}

function evalClause(c, doc) {
  const vals = c.vals || [c.val];
  const anyEq = (getter) => vals.some((v) => String(getter()).toLowerCase() === String(v.lit).toLowerCase());
  switch (c.field) {
    case 'text':
    case 'title': {
      if (c.op === '~') return textMatch(c.field, doc, c.val.lit);
      if (c.op === '!~') return !textMatch(c.field, doc, c.val.lit);
      if (c.field === 'title' && c.op === '=') return doc.title.toLowerCase() === String(c.val.lit).toLowerCase();
      throw new CqlError(`operator ${c.op} not supported for ${c.field}`);
    }
    case 'space': case 'type': case 'id': case 'creator': case 'contributor': {
      const get = () => ({ space: doc.space, type: doc.type, id: doc.id, creator: doc.author, contributor: doc.author })[c.field];
      if (['=', 'in'].includes(c.op)) return anyEq(get);
      if (['!=', 'not in'].includes(c.op)) return !anyEq(get);
      throw new CqlError(`operator ${c.op} not supported for ${c.field}`);
    }
    case 'label': {
      const has = vals.some((v) => doc.labels.includes(String(v.lit).toLowerCase()));
      if (['=', 'in'].includes(c.op)) return has;
      if (['!=', 'not in'].includes(c.op)) return !has;
      throw new CqlError(`operator ${c.op} not supported for label`);
    }
    case 'ancestor': {
      return ['=', 'in'].includes(c.op) ? vals.some((v) => doc.ancestorIds.includes(String(v.lit))) : true;
    }
    case 'created': case 'lastmodified': {
      const dv = dateValue(c.val);
      const d = new Date((c.field === 'created' ? doc.created : doc.lastModified) + 'T00:00:00');
      if (c.op === '>') return d > dv;
      if (c.op === '>=') return d >= dv;
      if (c.op === '<') return d < dv;
      if (c.op === '<=') return d <= dv;
      if (c.op === '=') return d.toDateString() === dv.toDateString();
      throw new CqlError(`operator ${c.op} not supported for ${c.field}`);
    }
  }
  return false;
}

export function evaluate(node, doc) {
  if (node.and) return evaluate(node.and[0], doc) && evaluate(node.and[1], doc);
  if (node.or) return evaluate(node.or[0], doc) || evaluate(node.or[1], doc);
  if (node.not) return !evaluate(node.not, doc);
  return evalClause(node, doc);
}

// 관련도 점수용: AST에서 text/title ~ 값들을 모은다
export function collectTerms(node, out = []) {
  if (node.and) node.and.forEach((n) => collectTerms(n, out));
  else if (node.or) node.or.forEach((n) => collectTerms(n, out));
  else if (node.not) {}
  else if ((node.field === 'text' || node.field === 'title') && node.op === '~')
    out.push(...(String(node.val.lit).toLowerCase().match(/[\p{L}\p{N}_.\-*]+/gu) || []));
  return out;
}
