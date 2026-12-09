// 가짜 Confluence Server/DC REST API (테스트 베드용). 의존성 없음.
//   node server.mjs [port]          기본 8090
//   환경변수 MOCK_DELAY_MS=80       요청마다 지연(사내망 왕복 흉내)
//   환경변수 MOCK_NO_CORS=1         CORS/CORP 헤더 없이 응답 (COEP 문제 재현용)
// 구현 엔드포인트
//   GET /rest/api/search?cql=&limit=&start=              (검색 결과 + excerpt, 첨부 포함)
//   GET /rest/api/content/search?cql=&limit=&expand=
//   GET /rest/api/content/{id}?expand=body.storage,body.view,space,version
//   GET /rest/api/content/{id}/child/attachment
//   GET /download/attachments/{pageId}/{filename}        (실제로는 바이너리지만 여기서는 추출 텍스트를 text/plain 으로)
import http from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parse, evaluate, collectTerms, tokenize, CqlError, setPrefixExpander } from './cql.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const CORPUS = path.join(DIR, '..', 'corpus');
const PORT = Number(process.argv[2] || 8090);
const DELAY = Number(process.env.MOCK_DELAY_MS || 0);
const NO_CORS = process.env.MOCK_NO_CORS === '1';

export function htmlToText(html) {
  return String(html)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, ' $1 ')
    .replace(/<(br|\/p|\/h\d|\/li|\/tr|\/div)[^>]*>/gi, '\n')
    .replace(/<\/t[hd]>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*/g, '\n').trim();
}

// ── 코퍼스 로드 ──
const docs = [];
const byId = new Map();
// 규모 실험: CORPUS_EXTRA=../corpus-scale/10000 처럼 방해 문서 폴더를 추가로 읽는다
const files = readdirSync(CORPUS).filter((f) => /^space-.*\.json$/.test(f)).map((f) => path.join(CORPUS, f));
if (process.env.CORPUS_EXTRA) {
  const ex = path.resolve(DIR, process.env.CORPUS_EXTRA);
  files.push(...readdirSync(ex).filter((f) => f.endsWith('.json')).map((f) => path.join(ex, f)));
}
for (const fp of files) {
  const j = JSON.parse(readFileSync(fp, 'utf8'));
  const space = j.space.key;
  for (const pg of j.pages) {
    const text = htmlToText(pg.body);
    const d = {
      id: String(pg.id), type: 'page', space, spaceName: j.space.name, title: pg.title, created: pg.created,
      lastModified: pg.lastModified || pg.created, author: pg.author, labels: (pg.labels || []).map((l) => String(l).toLowerCase()),
      ancestors: pg.ancestors || [], ancestorIds: [], body: pg.body, text,
      attachments: (pg.attachments || []).map((a) => String(a.id)),
    };
    docs.push(d); byId.set(d.id, d);
    for (const a of pg.attachments || []) {
      const ad = {
        id: String(a.id), type: 'attachment', space, spaceName: j.space.name, title: a.title, created: pg.created,
        lastModified: pg.lastModified || pg.created, author: pg.author, labels: [], ancestors: [pg.title], ancestorIds: [String(pg.id)],
        mediaType: a.mediaType, text: a.text, container: String(pg.id),
      };
      docs.push(ad); byId.set(ad.id, ad);
    }
  }
}
// 토큰 색인
const df = new Map();
for (const d of docs) {
  d.toks = tokenize(`${d.title}\n${d.text}\n${d.labels.join(' ')}`);
  d.tokSet = new Set(d.toks);
  d.titleSet = new Set(tokenize(d.title));
  for (const t of d.tokSet) df.set(t, (df.get(t) || 0) + 1);
}
const N = docs.length;
// 정렬된 전체 어휘 + 접두 확장 캐시
const vocab = [...df.keys()].sort();
const prefixCache = new Map();
function expandPrefix(pre) {
  if (prefixCache.has(pre)) return prefixCache.get(pre);
  let lo = 0, hi = vocab.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (vocab[m] < pre) lo = m + 1; else hi = m; }
  const out = [];
  for (let i = lo; i < vocab.length && vocab[i].startsWith(pre); i++) out.push(vocab[i]);
  prefixCache.set(pre, out);
  return out;
}
setPrefixExpander(expandPrefix);
for (const d of docs) { d.tf = new Map(); for (const t of d.toks) d.tf.set(t, (d.tf.get(t) || 0) + 1); }
const avgLen = docs.reduce((n, d) => n + d.toks.length, 0) / Math.max(1, N);
console.log(`[mock-confluence] ${docs.filter((d) => d.type === 'page').length} pages, ${docs.filter((d) => d.type === 'attachment').length} attachments, port ${PORT}`);

function score(d, terms) {
  // BM25 (공백 토큰 기준, 접두 와일드카드는 확장 토큰 합산)
  let s = 0;
  for (const q of terms) {
    const matches = q.endsWith('*') ? expandPrefix(q.slice(0, -1)) : [q];
    for (const t of matches) {
      const tf = d.tf.get(t) || 0;
      if (!tf) continue;
      const idf = Math.log(1 + (N - (df.get(t) || 0) + 0.5) / ((df.get(t) || 0) + 0.5));
      s += idf * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * d.toks.length / avgLen));
      if (d.titleSet.has(t)) s += idf * 1.5; // 제목 가중
    }
  }
  return s;
}

function excerpt(d, terms) {
  const text = d.text.replace(/\n/g, ' ');
  const low = text.toLowerCase();
  let pos = -1;
  for (const q of terms) { const i = low.indexOf(q.replace(/\*$/, '')); if (i >= 0 && (pos < 0 || i < pos)) pos = i; }
  const start = Math.max(0, pos - 60);
  return (start > 0 ? '…' : '') + text.slice(start, start + 200) + '…';
}

function runCql(cql, limit, start) {
  const { ast, order } = parse(cql);
  const terms = collectTerms(ast);
  let hits = docs.filter((d) => evaluate(ast, d)).map((d) => ({ d, s: score(d, terms) }));
  if (order) {
    const key = order.field === 'created' ? 'created' : order.field === 'lastmodified' ? 'lastModified' : 'title';
    hits.sort((a, b) => (a.d[key] < b.d[key] ? -1 : a.d[key] > b.d[key] ? 1 : 0) * (order.dir === 'desc' ? -1 : 1));
  } else hits.sort((a, b) => b.s - a.s);
  return { total: hits.length, page: hits.slice(start, start + limit), terms };
}

function contentJson(d, expand = '') {
  const o = {
    id: d.id, type: d.type, status: 'current', title: d.title,
    space: { key: d.space, name: d.spaceName },
    history: { createdDate: d.created + 'T09:00:00.000+09:00', createdBy: { displayName: d.author } },
    version: { when: d.lastModified + 'T09:00:00.000+09:00', number: 1 },
    metadata: { labels: { results: d.labels.map((name) => ({ name })) } },
    _links: { webui: d.type === 'page' ? `/pages/viewpage.action?pageId=${d.id}` : `/download/attachments/${d.container}/${encodeURIComponent(d.title)}` },
  };
  if (d.type === 'attachment') {
    o.container = { id: d.container, type: 'page', title: byId.get(d.container)?.title };
    o.extensions = { mediaType: d.mediaType };
    o._links.download = `/download/attachments/${d.container}/${encodeURIComponent(d.title)}`;
  }
  if (expand.includes('body.storage') && d.type === 'page') o.body = { ...(o.body || {}), storage: { value: d.body, representation: 'storage' } };
  if (expand.includes('body.view') && d.type === 'page') o.body = { ...(o.body || {}), view: { value: d.body, representation: 'view' } };
  if (expand.includes('ancestors')) o.ancestors = d.ancestors.map((t) => ({ title: t }));
  return o;
}

const stats = { requests: 0, search: 0, content: 0, download: 0, errors400: 0 };

// ── 로그인 시뮬레이션 ──
const AUTH = process.env.MOCK_AUTH === '1';
const PAT = process.env.MOCK_PAT || 'demo-pat-token';
const sessions = new Map();
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function cookieSid(req) { const m = String(req.headers.cookie || '').match(/(?:^|;\s*)JSESSIONID=([^;]+)/); return m ? m[1] : null; }
function session(req) { const s = cookieSid(req); return s ? sessions.get(s) : null; }
function page(body) {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>한빛소프트 위키 (가상 Confluence)</title><style>
  body{font-family:"Segoe UI","Malgun Gothic",sans-serif;max-width:860px;margin:24px auto;padding:0 16px;color:#172b4d;line-height:1.6}
  .top{padding:8px 0;border-bottom:1px solid #dfe1e6;margin-bottom:12px} .muted{color:#6b778c;font-size:13px} .err{color:#bf2600}
  .box{max-width:360px;margin:80px auto;padding:24px;border:1px solid #dfe1e6;border-radius:8px}
  label{display:block;margin:10px 0;font-size:14px} input{display:block;width:100%;padding:8px;margin-top:4px;border:1px solid #c1c7d0;border-radius:4px;box-sizing:border-box}
  button{margin-top:12px;padding:8px 16px;background:#0052cc;color:#fff;border:0;border-radius:4px;cursor:pointer}
  table{border-collapse:collapse;margin:8px 0} th,td{border:1px solid #c1c7d0;padding:6px 10px;font-size:14px} th{background:#f4f5f7}
  a{color:#0052cc}</style></head><body>${body}</body></html>`;
}
function send(res, code, body, type = 'application/json; charset=utf-8') {
  const h = { 'Content-Type': type };
  if (!NO_CORS) Object.assign(h, {
    'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  });
  res.writeHead(code, h);
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  stats.requests++;
  if (DELAY) await new Promise((r) => setTimeout(r, DELAY));
  const u = new URL(req.url, `http://localhost:${PORT}`);
  if (req.method === 'OPTIONS') return send(res, 204, '');
  try {
    if (u.pathname === '/__stats') return send(res, 200, stats);

    // ── 로그인 시뮬레이션 (MOCK_AUTH=1) : Confluence Server/DC처럼 세션 쿠키(JSESSIONID) 또는 PAT(Bearer) 필요 ──
    {  // 문서 화면·대시보드는 항상 제공, 로그인 검사는 MOCK_AUTH=1 일 때만
      const html = (code, body, extra = {}) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', ...extra }); res.end(page(body)); };
      if (u.pathname === '/' ) { res.writeHead(302, { Location: AUTH ? '/login.action' : '/dashboard.action' }); return res.end(); }
      if (u.pathname === '/login.action') {
        const s = session(req);
        if (s) { res.writeHead(302, { Location: '/dashboard.action' }); return res.end(); }
        return html(200, `<div class="box"><h1>한빛소프트 위키 <small>(가상 Confluence)</small></h1>
          <p class="muted">테스트 계정: 아무 아이디 / 비밀번호 <b>demo</b></p>
          ${u.searchParams.get('err') ? '<p class="err">아이디 또는 비밀번호가 틀렸습니다.</p>' : ''}
          <form method="post" action="/dologin.action">
            <label>사용자 이름<input name="os_username" value="kim.minji" autofocus></label>
            <label>비밀번호<input name="os_password" type="password" placeholder="demo"></label>
            <button type="submit">로그인</button></form></div>`);
      }
      if (u.pathname === '/dologin.action' && req.method === 'POST') {
        const body = await new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(b)); });
        const f = new URLSearchParams(body);
        if (f.get('os_password') !== 'demo') { res.writeHead(302, { Location: '/login.action?err=1' }); return res.end(); }
        const sid = Math.random().toString(36).slice(2) + Date.now().toString(36);
        sessions.set(sid, { user: f.get('os_username') || 'user', at: Date.now() });
        console.log(`[auth] login ${f.get('os_username')}`);
        // 실제 Confluence처럼 SameSite 속성 없이(=브라우저 기본 Lax) HttpOnly 쿠키
        res.writeHead(302, { Location: '/dashboard.action', 'Set-Cookie': `JSESSIONID=${sid}; Path=/; HttpOnly` });
        return res.end();
      }
      if (u.pathname === '/logout.action') {
        const s = cookieSid(req); if (s) sessions.delete(s);
        res.writeHead(302, { Location: '/login.action', 'Set-Cookie': 'JSESSIONID=; Path=/; Max-Age=0' });
        return res.end();
      }
      const authed = !AUTH || session(req) || (req.headers.authorization || '') === `Bearer ${PAT}`;
      if (!authed) {
        stats.unauth = (stats.unauth || 0) + 1;
        if (u.pathname.startsWith('/rest/')) return send(res, 401, { statusCode: 401, message: 'This request requires authentication. (로그인 필요)' });
        res.writeHead(302, { Location: '/login.action' }); return res.end();
      }
      if (u.pathname === '/dashboard.action') {
        const s = session(req);
        const spaces = [...new Set(docs.filter((d) => d.type === 'page').map((d) => `${d.space}|${d.spaceName}`))];
        return html(200, `<div class="top"><b>한빛소프트 위키 (가상 Confluence)</b> <span class="muted">${AUTH ? esc(s?.user || 'PAT') + ' 로그인됨 · <a href="/logout.action">로그아웃</a>' : '로그인 없음(데모)'}</span></div>
          <h1>대시보드</h1><p>확장의 <b>Confluence 검색</b> 탭에서 질문해 보세요. 결과를 누르면 이 위키의 해당 문서가 열립니다.</p>
          <h2>공간</h2><ul>${spaces.map((x) => { const [k, n] = x.split('|'); return `<li><a href="/display/${k}">${esc(n)}</a> <span class="muted">(${k})</span></li>`; }).join('')}</ul>`);
      }
      let mm;
      if ((mm = u.pathname.match(/^\/display\/(\w+)$/))) {
        const list = docs.filter((d) => d.type === 'page' && d.space === mm[1]).sort((a, b) => (a.lastModified < b.lastModified ? 1 : -1));
        return html(200, `<div class="top"><a href="/dashboard.action">← 대시보드</a></div><h1>${esc(list[0]?.spaceName || mm[1])}</h1>
          <ul>${list.slice(0, 200).map((d) => `<li><a href="/pages/viewpage.action?pageId=${d.id}">${esc(d.title)}</a> <span class="muted">${d.lastModified}</span></li>`).join('')}</ul>`);
      }
      if (u.pathname === '/pages/viewpage.action') {
        const d = byId.get(u.searchParams.get('pageId') || '');
        if (!d) return html(404, '<h1>페이지를 찾을 수 없습니다</h1>');
        const atts = (d.attachments || []).map((id) => byId.get(id));
        return html(200, `<div class="top"><a href="/display/${d.space}">← ${esc(d.spaceName)}</a></div>
          <h1>${esc(d.title)}</h1><p class="muted">작성 ${esc(d.author || '')} · 만든 날 ${d.created} · 수정 ${d.lastModified}${d.labels.length ? ' · 레이블 ' + d.labels.map(esc).join(', ') : ''}</p>
          <div class="body">${d.body.replace(/<ac:[^>]*>|<\/ac:[^>]*>|<!\[CDATA\[|\]\]>/g, '')}</div>
          ${atts.length ? `<h2>첨부파일</h2><ul>${atts.map((a) => `<li><a href="/download/attachments/${d.id}/${encodeURIComponent(a.title)}">${esc(a.title)}</a></li>`).join('')}</ul>` : ''}`);
      }
    }

    if (u.pathname === '/rest/api/search' || u.pathname === '/rest/api/content/search') {
      stats.search++;
      const cql = u.searchParams.get('cql') || '';
      const limit = Math.min(Number(u.searchParams.get('limit') || 25), 200);
      const start = Number(u.searchParams.get('start') || 0);
      let r;
      const tq = process.hrtime.bigint();
      try { r = runCql(cql, limit, start); stats.lastSearchMs = Number(process.hrtime.bigint() - tq) / 1e6; stats.searchMsTotal = (stats.searchMsTotal || 0) + stats.lastSearchMs; }
      catch (e) {
        if (e instanceof CqlError) { stats.errors400++; return send(res, 400, { statusCode: 400, message: `Could not parse cql : ${cql} : ${e.message}` }); }
        throw e;
      }
      if (u.pathname === '/rest/api/search') {
        return send(res, 200, {
          results: r.page.map(({ d }) => ({
            content: contentJson(d), title: d.title, excerpt: excerpt(d, r.terms),
            url: contentJson(d)._links.webui, lastModified: d.lastModified,
            resultGlobalContainer: { title: d.spaceName, displayUrl: `/display/${d.space}` },
            entityType: 'content',
          })),
          start, limit, size: r.page.length, totalSize: r.total, cqlQuery: cql,
        });
      }
      return send(res, 200, { results: r.page.map(({ d }) => contentJson(d, u.searchParams.get('expand') || '')), start, limit, size: r.page.length, totalSize: r.total });
    }
    let m;
    if ((m = u.pathname.match(/^\/rest\/api\/content\/(\w+)\/child\/attachment$/))) {
      const d = byId.get(m[1]);
      if (!d) return send(res, 404, { statusCode: 404, message: 'No content found' });
      return send(res, 200, { results: (d.attachments || []).map((id) => contentJson(byId.get(id))), size: (d.attachments || []).length });
    }
    if ((m = u.pathname.match(/^\/rest\/api\/content\/(\w+)$/))) {
      stats.content++;
      const d = byId.get(m[1]);
      if (!d) return send(res, 404, { statusCode: 404, message: 'No content found' });
      return send(res, 200, contentJson(d, u.searchParams.get('expand') || ''));
    }
    if ((m = u.pathname.match(/^\/download\/attachments\/(\w+)\/(.+)$/))) {
      stats.download++;
      const page = byId.get(m[1]);
      const name = decodeURIComponent(m[2]);
      const a = page && (page.attachments || []).map((id) => byId.get(id)).find((x) => x.title === name);
      if (!a) return send(res, 404, 'not found', 'text/plain');
      return send(res, 200, a.text, 'text/plain; charset=utf-8');
    }
    return send(res, 404, { statusCode: 404, message: 'not found' });
  } catch (e) {
    console.error(e);
    return send(res, 500, { statusCode: 500, message: String(e) });
  }
});
server.listen(PORT, '127.0.0.1');
