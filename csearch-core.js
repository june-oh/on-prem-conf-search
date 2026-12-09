// Confluence AI 검색 파이프라인 코어 (브라우저/Node 공용 ESM, 외부 의존성 없음)

// search(query, deps, opts) 한 번으로: 질의 분석 → CQL 검색 → 본문 수집 → 문단화(표 행 단위) → BM25+신선도 → (선택)임베딩 재정렬 → (선택)답변 생성

//

// deps = {

//   fetchJson(path) -> Promise<json | {__status, __body}>   Confluence REST 호출 (base URL은 deps 쪽에서 붙임)

//   fetchText(path) -> Promise<string>

//   embed(texts[]) -> Promise<Float32Array[]>              (선택) 임베딩

//   chat(messages, {maxTokens, jsonSchema}) -> Promise<string> (선택) 생성 모델

//   now: Date                                                (선택) 기준 시각

// }



// ───────────── 일반 사무 용어 동의어 (질문을 보기 전에 작성한 범용 사전, 사내 용어에 맞게 확장) ─────────────

export const SYNONYMS = [

  ['휴가', '연차', '반차', 'pto'], ['재택', '원격근무', '재택근무', 'wfh', '원격'], ['법인카드', '회사카드', '법카'],

  ['회의실', '미팅룸', '회의룸'], ['노트북', '컴퓨터', 'pc', '랩탑'], ['정산', '환급', '청구', '돌려받'],

  ['출장비', '출장', '여비'], ['급여', '월급', '연봉', '임금'], ['비밀번호', '패스워드', '암호', 'password'],

  ['계정', '아이디', 'id', '로그인'], ['신청', '요청', '접수'], ['승인', '결재', '전결'], ['퇴사', '퇴직'],

  ['입사', '온보딩', '신규입사', '신입'], ['배포', 'deploy', '릴리즈', '릴리스'], ['장애', '에러', '오류', '다운', '먹통'],

  ['서버', '호스트'], ['주차', '주차장'], ['출입카드', '사원증', '출입증'], ['명함'], ['택배', '우편', '소포'],

  ['식대', '점심값', '밥값', '식비'], ['교육비', '교육지원', '학습지원'], ['건강검진', '검진'],

  ['요금', '가격', '요금제', '단가', '비용'], ['해지', '해약', '취소'], ['견적', '견적서'], ['계약', '계약서'],

  ['고객', '고객사', '클라이언트'], ['담당자', '담당', '연락처', '문의처'], ['기한', '마감', '데드라인', '마감일'],

  ['양식', '서식', '템플릿', '신청서'], ['규정', '정책', '기준', '가이드'], ['vpn', '원격접속', '사내망'],

  ['모니터', '디스플레이'], ['프린터', '복합기', '인쇄'], ['와이파이', 'wifi', '무선랜', '무선망', '무선'], ['한도', '상한', '최대'],

  ['손님', '방문자', '게스트', '외부인', 'guest'], ['저장공간', '스토리지', '용량', '저장소'], ['전등', '조명', '램프'], ['유출', '누출', '새어나간', '유실'], ['화재', '소방', '대피'], ['기가', 'gb', '기가바이트'],

  ['스테이징', 'staging', 'stg'], ['운영', '프로덕션', 'production', 'prod'],

];

const SYN_MAP = new Map();

for (const g of SYNONYMS) for (const w of g) SYN_MAP.set(w, g);



// 조사·어미·불용어 (규칙 기반 키워드 추출)

const PARTICLES = ['에서는', '에서도', '으로는', '이랑은', '에게서', '까지는', '부터는', '한테서', '이라도', '에서', '으로', '에게', '한테', '까지', '부터', '이랑', '하고', '처럼', '보다', '마다', '라도', '은', '는', '이', '가', '을', '를', '에', '로', '의', '도', '만', '랑', '와', '과', '께', '요'];

const ENDINGS = ['하려면', '하려고', '하는법', '하는데', '해야돼', '해야해', '해야함', '하나요', '할까요', '했는데', '했어', '해줘', '할래', '하면', '하는', '해야', '했던', '되나요', '되나', '돼요', '되요', '돼', '되는', '된', '인가요', '인가', '이야', '야', '임', '음', '는지', '은지', '나요', '까요', '려면', '면'];

const STOP = new Set(['어떻게', '어떡해', '뭐', '뭐야', '뭔가요', '무엇', '어디', '어디서', '어디야', '얼마', '얼마나', '얼마야', '언제', '누구', '누가', '왜', '몇', '방법', '알려줘', '알려', '주세요', '좀', '혹시', '우리', '회사', '사내', '관련', '내용', '문서', '페이지', '있어', '있나', '있는', '없어', '해요', '하나', '거', '것', '게', '건', '뭐가', '되는지', '하는지', '찾아줘', '찾아', '궁금', '궁금해', '이번', '그거', '저거', '이거', '최근', '최신', '올해', '작년', '요즘', '바뀐', '지금', '현재', '예전', '이전', '지난', '지난해', '새로', '새로운', '개정', '변경', '된', '하고', '그리고', '또', '근데', '만약', '보통', '다시', '먼저', '다음', '기준']);



// 서술어(동사·형용사 활용형)로 보이는 어절: 검색 키워드에서 제외

const PRED_SUFFIX = /(으면|는데|은데|던데|어서|아서|해서|었는데|았는데|했는데|을때|할때|려고|려면|으려면|니까|는지|은지|다고|라고|는다|었어|았어|했어|하면|되면|오면|가면|낳으|하게|되게|같은|같을|같아|싶어|싶은|있게|없게|넘게|부터|까지|줄래|줄|래요|나요|가요|세요|어요|아요|해요|죠|네요|어야|아야|해야|았|었|겠)$/;

const PRED_WORDS = new Set(['며칠', '몇일', '언제야', '주나', '주나요', '되나', '돼', '내야', '해야', '안에', '정도', '보통', '그냥', '제일', '가장', '많이', '얼마큼', '얼만큼', '어케', '어떻게돼', '알려줄', '쓰려면', '받으려면', '하려는데', '있을까', '있나요', '없나요', '할수', '수', '때', '경우', '다음에', '전에', '후에', '뒤에']);

function isPredicate(w) {

  if (PRED_WORDS.has(w)) return true;

  if (!/[가-힣]/.test(w)) return false;

  if (SYN_MAP.has(w)) return false;

  return w.length >= 2 && PRED_SUFFIX.test(w);

}



function stripKorean(w) {

  let s = w;

  for (let k = 0; k < 2; k++) {

    for (const e of ENDINGS) if (s.length > e.length + 1 && s.endsWith(e)) { s = s.slice(0, -e.length); break; }

    for (const p of PARTICLES) if (s.length > p.length + 1 && s.endsWith(p)) { s = s.slice(0, -p.length); break; }

  }

  return s;

}



// 질문에 자주 끼는 의미 없는 어절 (조사 하나 붙은 의문·지시어 등)

for (const w of ['나서', '하지', '어디다', '어디로', '어디에', '달에', '밖에서', '안에서', '그때', '이럴']) STOP.add(w);



// "대피하면", "신고하려면", "확인해야" 처럼 '명사+하다' 활용형은 서술어로 버리지 말고 앞의 명사만 키워드로 살린다

const HADA_STEM = /^([가-힣]{2,}?)(?:하면|하려면|하려고|하는데|하는지|하나요|하지|하고|하게|하는|한|할|해서|해야|했는데|했더니|했을때|할때)$/;

export function hadaStem(w) {

  const m = HADA_STEM.exec(w);

  if (!m) return null;

  const stem = m[1];

  return stem.length >= 2 && !STOP.has(stem) && !PRED_WORDS.has(stem) ? stem : null;

}



// 용량 단위가 붙은 숫자("100기가")는 조사 '가'를 떼지 않고, 문서에 흔한 표기("100gb")도 함께 찾는다

const UNIT_KO = /^(\d+(?:\.\d+)?)\s*(기가|메가|테라)(?:바이트)?$/;

const UNIT_EN = { 기가: 'gb', 메가: 'mb', 테라: 'tb' };



// ───────────── 사내 용어집 (설정 탭에서 사용자가 입력) ─────────────

// 한 줄에 쉼표로 같은 뜻의 말을 적는다: "아들, 자녀" / "장가, 결혼, 혼인". 질문에 그중 하나가 들어 있으면(활용형 포함) 나머지도 함께 검색한다.

let EXTRA_GROUPS = [];

export function parseSynonymLines(text) {

  return String(text || '').split(/\r?\n/).map((line) => line.split(/[,，、;]/).map((x) => x.trim().toLowerCase()).filter((x) => x.length >= 2))

    .filter((g) => g.length >= 2);

}

export function setExtraSynonyms(groups) { EXTRA_GROUPS = Array.isArray(groups) ? groups : []; }



export function analyzeQuery(q, now = new Date('2026-12-07T00:00:00')) {

  const raw = String(q).toLowerCase().replace(/[?!.,~"'()\[\]]/g, ' ');

  const words = raw.split(/\s+/).filter(Boolean);

  const keywords = [];

  for (const w of words) {

    const unit = UNIT_KO.exec(w);

    if (unit) {

      for (const k of [w, unit[1] + UNIT_EN[unit[2]]]) if (!keywords.includes(k)) keywords.push(k);

      continue;

    }

    const stem = hadaStem(w);

    if (stem && !STOP.has(w)) { if (!keywords.includes(stem)) keywords.push(stem); continue; }

    // "밤 10시" "저녁 7시" 같은 12시간제 표현은 문서에 흔한 24시간제("22시")로도 찾는다 (앞 어절이 시간대 말)

    const hm = /^(\d{1,2})시$/.exec(w);

    if (hm) {

      const prev = words[words.indexOf(w) - 1] || '';

      const h = Number(hm[1]);

      const pm = /^(오후|저녁|밤)$/.test(prev) && h < 12 ? h + 12 : null;

      for (const k of pm ? [w, `${pm}시`] : [w]) if (!keywords.includes(k)) keywords.push(k);

      continue;

    }

    if (STOP.has(w) || isPredicate(w)) continue;

    const s = /[가-힣]/.test(w) ? stripKorean(w) : w;

    if (isPredicate(s)) continue;

    if (!s || STOP.has(s)) continue;

    if (/[가-힣]/.test(s) ? s.length < 2 : s.length < 2) continue;

    if (!keywords.includes(s)) keywords.push(s);

  }

  const year = now.getFullYear();

  const yearM = raw.match(/(20\d{2})\s*년?/);

  const flags = {

    wantNew: /최근|최신|요즘|바뀐|개정|새로|올해|이번|현재|지금|신규/.test(raw),

    wantOld: /작년|지난해|예전|이전|구버전|옛날|원래/.test(raw),

    year: yearM ? Number(yearM[1]) : /작년|지난해/.test(raw) ? year - 1 : /올해/.test(raw) ? year : null,

  };

  const expanded = [];

  for (const k of keywords) {

    const g = SYN_MAP.get(k) || [...SYN_MAP.entries()].find(([w]) => w.length >= 2 && (k.startsWith(w) || w.startsWith(k)))?.[1];

    for (const w of g || [k]) if (!expanded.includes(w)) expanded.push(w);

    if (!expanded.includes(k)) expanded.push(k);

  }

  for (const g of EXTRA_GROUPS) {

    if (g.some((w) => raw.includes(w))) for (const w of g) if (!expanded.includes(w)) expanded.push(w);

  }

  return { query: q, keywords, expanded, flags };

}



// 형태소 분석기 기반 키워드 추출 (garu-ko / kiwi 등: morph(text) → [{text,pos}] 세종 품사 태그)

// 명사(NNG/NNP)·외국어(SL)·숫자+단위·어근(XR)만 남기고, 연속 명사는 복합명사로도 추가

const KEEP_POS = /^(NNG|NNP|SL|SH|XR|NNB_KEEP)$/;

export const MORPH_MODE = { union: false };

export function analyzeQueryMorph(q, morph, now = new Date('2026-12-07T00:00:00')) {

  const base = analyzeQuery(q, now); // 날짜 플래그 등은 기존 규칙 재사용

  const toks = morph(String(q));

  const kws = [];

  let run = [];

  const flush = () => {

    if (run.length > 1) { const c = run.map((t) => t.text).join(''); if (!kws.includes(c)) kws.push(c); }

    run = [];

  };

  for (let i = 0; i < toks.length; i++) {

    const t = toks[i];

    const w = String(t.text).toLowerCase();

    if (KEEP_POS.test(t.pos) && !STOP.has(w) && !PRED_WORDS.has(w) && (w.length >= 2 || t.pos === 'SL')) {

      if (!kws.includes(w)) kws.push(w);

      // 같은 어절 안에서 붙어 있는 명사만 복합명사로 (start 위치가 이어지는 경우)

      if (run.length && toks[i - 1] && toks[i - 1].start === t.start) run.push({ text: w }); else { flush(); run.push({ text: w }); }

    } else if (/^(NNG|NNP)$/.test(t.pos) && w.length === 1 && toks[i - 1]?.start === t.start && /^(NNG|NNP)$/.test(toks[i - 1]?.pos)) {

      run.push({ text: w }); // 1글자 명사는 복합명사 구성에만 사용 (예: 법인+카드)

    } else flush();

  }

  flush();

  let keywords = kws.filter((k) => !STOP.has(k));

  if (MORPH_MODE.union) for (const k of base.keywords) if (!keywords.includes(k) && !keywords.some((x) => k.startsWith(x) && k.length - x.length <= 2)) keywords.push(k);

  const expanded = [];

  for (const k of keywords) {

    const g = SYN_MAP.get(k);

    for (const w of g || [k]) if (!expanded.includes(w)) expanded.push(w);

    if (!expanded.includes(k)) expanded.push(k);

  }

  return { query: q, keywords: keywords.length ? keywords : base.keywords, expanded: expanded.length ? expanded : base.expanded, flags: base.flags, morph: true };

}



// ───────────── CQL 생성 ─────────────

const cqlEsc = (s) => String(s).replace(/["\\]/g, ' ').trim();

export function buildCql(a, { maxTerms = 12, spaces = null } = {}) {

  const terms = a.expanded.slice(0, maxTerms).filter((t) => cqlEsc(t));

  if (!terms.length) return null;

  // Lucene은 어절 단위로 색인 → 한국어는 접두 와일드카드(휴가*)로 "휴가를/휴가신청" 까지 잡는다

  const clause = terms.map((t) => `text ~ "${cqlEsc(t)}${/[가-힣]/.test(t) ? '*' : ''}"`).join(' OR ');

  let cql = `(${clause})`;

  if (spaces?.length) cql += ` AND space in (${spaces.map((s) => `"${s}"`).join(',')})`;

  return cql;

}



// LLM 슬롯 채우기(JSON) 스키마 — 모델은 문법을 쓰지 않고 칸만 채운다

export const SLOT_SCHEMA = {

  type: 'object',

  properties: {

    keywords: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 6 },

    period: { type: 'string', enum: ['none', 'this_year', 'last_year', 'recent'] },

  },

  required: ['keywords', 'period'],

};



// ───────────── HTML → 문단 (표는 행 단위 "헤더: 값" 으로 펼침) ─────────────

const decode = (s) => s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

// 줄바꿈을 살리는 stripTags: 문단·목록 항목 경계를 줄 단위로 남긴다 (stripTags 는 모든 공백을 하나로 합친다)
const stripTagsNL = (s) => decode(String(s).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, ' $1 ').replace(/<[^>]+>/g, ' ')).replace(/[ \t\r\f\v]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n+/g, '\n').trim();
const stripTags = (s) => decode(String(s).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, ' $1 ').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();



function tableToLines(tableHtml) {

  const rows = [...tableHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) =>

    [...m[1].matchAll(/<t([hd])[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((c) => ({ th: c[1].toLowerCase() === 'h', v: stripTags(c[2]) })));

  if (!rows.length) return [];

  let header = null;

  const lines = [];

  for (const r of rows) {

    if (!header && r.length && r.every((c) => c.th)) { header = r.map((c) => c.v); continue; }

    if (header && r.length >= 2) {

      // 첫 열이 th면 행 제목으로

      lines.push(r.map((c, i) => (header[i] && header[i] !== c.v ? `${header[i]}: ${c.v}` : c.v)).filter((x) => x.trim()).join(', '));

    } else lines.push(r.map((c) => c.v).join(' | '));

  }

  return lines;

}



// 실제 Confluence 저장 형식(storage format)의 매크로 태그가 본문에 섞여 들어오는 것을 정리한다:

// 매크로 매개변수(목차 maxLevel, 코드 language 등)와 작업 목록의 id·상태는 내용이 아니므로 버리고,

// <time datetime="…"/> 는 날짜 글자로 살리고, 작업·매크로 본문 끝에는 줄바꿈을 넣어 문장이 이어 붙지 않게 한다.

export function normalizeStorage(html) {

  return String(html)

    .replace(/<ac:parameter\b[^>]*>[\s\S]*?<\/ac:parameter>/gi, ' ')

    .replace(/<ac:(?:task-id|task-uuid|task-status)\b[^>]*>[\s\S]*?<\/ac:(?:task-id|task-uuid|task-status)>/gi, ' ')

    .replace(/<time\b[^>]*\bdatetime="([^"]+)"[^>]*\/?>(?:<\/time>)?/gi, ' $1 ')

    .replace(/<\/ac:(?:task-body|rich-text-body|plain-text-body)>/gi, '\n')

    .replace(/<\/ac:task>/gi, '\n');

}



export function htmlToPassages(html, { maxChars = 320, joiner = ' ' } = {}) {

  // 표를 먼저 자리표시자로 치환

  const tables = [];

  let h = normalizeStorage(html).replace(/<table[\s\S]*?<\/table>/gi, (t) => { tables.push(t); return `\n@@TABLE${tables.length - 1}@@\n`; });

  // 제목 기준 섹션 분리

  const parts = h.split(/(<h[1-4][^>]*>[\s\S]*?<\/h[1-4]>)/i);

  const sections = [];

  let cur = { heading: '', html: '' };

  for (const p of parts) {

    const m = p.match(/^<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>$/i);

    if (m) { if (cur.html.trim() || cur.heading) sections.push(cur); cur = { heading: stripTags(m[1]), html: '' }; }

    else cur.html += p;

  }

  sections.push(cur);

  const out = [];

  for (const s of sections) {

    const chunks = s.html.split(/(@@TABLE\d+@@)/);

    let buf = '';

    const flush = (kind = 'text') => { const t = buf.trim(); if (t) out.push({ heading: s.heading, text: t, kind }); buf = ''; };

    for (const c of chunks) {

      const tm = c.match(/^@@TABLE(\d+)@@$/);

      if (tm) {

        flush();

        const lines = tableToLines(tables[Number(tm[1])]);

        let tb = '';

        for (const l of lines) {

          if ((tb + l).length > maxChars && tb) { out.push({ heading: s.heading, text: tb.trim(), kind: 'table' }); tb = ''; }

          tb += l + '\n';

        }

        if (tb.trim()) out.push({ heading: s.heading, text: tb.trim(), kind: 'table' });

        continue;

      }

      const text = stripTagsNL(c.replace(/<\/(p|li|div|h\d)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n'));

      for (const sent of text.split(/(?<=[.!?。])\s+|\n/)) {

        if ((buf + sent).length > maxChars && buf) flush();

        buf += sent + joiner; // 줄 단위 채점을 하려면 joiner 를 줄바꿈으로 (마침표 없는 목록 항목도 따로 채점)
      }

      flush();

    }

  }

  return out.filter((p) => p.text.length >= 8);

}



// ───────────── BM25 (한국어 글자 2-gram + 영문/숫자 단어) ─────────────

export function grams(text) {

  const out = [];

  const s = String(text).toLowerCase();

  for (const m of s.matchAll(/[가-힣]+|[a-z0-9][a-z0-9._\-]*/g)) {

    const w = m[0];

    if (/[가-힣]/.test(w)) {

      if (w.length === 1) out.push(w);

      for (let i = 0; i + 2 <= w.length; i++) out.push(w.slice(i, i + 2));

    } else out.push(w);

  }

  return out;

}



function bm25Scores(passages, queryTerms) {

  const N = passages.length;

  const docs = passages.map((p) => grams(`${p.title} ${p.heading} ${p.text}`));

  const avg = docs.reduce((n, d) => n + d.length, 0) / Math.max(1, N);

  const df = new Map();

  docs.forEach((d) => new Set(d).forEach((t) => df.set(t, (df.get(t) || 0) + 1)));

  const qg = [...new Set(queryTerms.flatMap((t) => grams(t)))];

  return docs.map((d) => {

    const tf = new Map();

    d.forEach((t) => tf.set(t, (tf.get(t) || 0) + 1));

    let s = 0;

    for (const g of qg) {

      const f = tf.get(g);

      if (!f) continue;

      const idf = Math.log(1 + (N - df.get(g) + 0.5) / (df.get(g) + 0.5));

      s += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * d.length / avg));

    }

    return s;

  });

}



// ───────────── 한국어 수량 파싱 + 표 구간 매칭 ─────────────

// "7천만원" → {v:70000000,u:'원'}, "1억 5천만 원" → 150000000, "6년" → {v:6,u:'년'}, "3~5년" → 3,5

const MULT = { 억: 1e8, 천만: 1e7, 백만: 1e6, 십만: 1e5, 만: 1e4, 천: 1e3 };

const UNIT_RE = '(원|년|개월|일|명|시간|회|%|박)';

const NUM_RE = new RegExp(`((?:\\d[\\d,]*(?:\\.\\d+)?\\s*(?:억|천만|백만|십만|만|천)?\\s*)+)${UNIT_RE}`, 'g');

function numPart(s) {

  let v = 0;

  for (const m of s.replace(/,/g, '').matchAll(/(\d+(?:\.\d+)?)\s*(억|천만|백만|십만|만|천)?/g)) v += parseFloat(m[1]) * (MULT[m[2]] || 1);

  return v;

}

export function parseQuantities(text) {

  const out = [];

  for (const m of String(text).matchAll(NUM_RE)) out.push({ v: numPart(m[1]), u: m[2], end: m.index + m[0].length, start: m.index });

  return out;

}

// 한 줄(표 행)에 질문 수량을 포함하는 구간이 있는지

export function lineContainsQuantity(line, qNums) {

  const s = String(line);

  // "3~5년", "300만~500만원" 처럼 앞 숫자에 단위가 생략된 구간 보정

  const ranges = [];

  for (const m of s.matchAll(new RegExp(`(\\d[\\d,.]*\\s*(?:억|천만|백만|십만|만|천)?)\\s*${UNIT_RE}?\\s*[~∼\\-–]\\s*((?:\\d[\\d,.]*\\s*(?:억|천만|백만|십만|만|천)?\\s*)+)${UNIT_RE}`, 'g'))) {

    ranges.push({ lo: numPart(m[1]), hi: numPart(m[3]), u: m[4], loInc: true, hiInc: !/미만/.test(s.slice(m.index + m[0].length, m.index + m[0].length + 4)) });

  }

  const qs = parseQuantities(s).map((q) => {

    const after = s.slice(q.end, q.end + 5);

    return { ...q, qual: /이하|까지/.test(after) ? 'le' : /미만/.test(after) ? 'lt' : /이상|부터/.test(after) ? 'ge' : /초과|넘/.test(after) ? 'gt' : null };

  });

  for (const qn of qNums) {

    for (const r of ranges) if (r.u === qn.u && qn.v >= r.lo && (r.hiInc ? qn.v <= r.hi : qn.v < r.hi)) return true;

    const same = qs.filter((x) => x.u === qn.u && x.qual);

    if (!same.length) continue;

    const meets = (x) => (x.qual === 'le' ? qn.v <= x.v : x.qual === 'lt' ? qn.v < x.v : x.qual === 'ge' ? qn.v >= x.v : qn.v > x.v);

    const lower = (x) => x.qual === 'ge' || x.qual === 'gt', upper = (x) => x.qual === 'le' || x.qual === 'lt';

    // "5년 이상 ~ 7년 미만"처럼 이웃한 하한·상한은 한 구간으로 묶는다. 구간이 아닌 수치(비고의 "2026년부터" 등)는 따로 판정하고, 하나라도 맞으면 인정

    for (let i = 0; i < same.length; i++) {

      const a = same[i], b = same[i + 1];

      if (b && ((lower(a) && upper(b)) || (upper(a) && lower(b)))) { if (meets(a) && meets(b)) return true; i++; }

      else if (meets(a)) return true;

    }

  }

  return false;

}



// ───────────── 답 유형(answer type) ─────────────

// 질문이 묻는 값의 종류(시각·기간·금액·비율·이메일·주소·전화·날짜·사람)를 단서어로 읽고,

// 줄에 그 종류의 값이 들어 있는지로 가점을 준다. 단서가 없는 질문은 항상 0(순위가 바뀌지 않음).

const TYPE_CUES = [

  ['time', /몇\s*시|시간대|근무\s*시간|운영\s*시간|시각|몇시|몇\s*시까지|언제까지.*(신청|제출|마감)/],

  ['duration', /며칠|몇\s*일|몇\s*년|몇\s*개월|몇\s*달|몇\s*주|얼마\s*동안|얼마\s*안에|기간|이내|최대\s*몇|몇\s*영업일|나눠서/],

  ['money', /얼마|가격|요금|비용|금액|수수료|일비|한도|단가|월\s*회비|\d+\s*기가.*(내|쓰)/],

  ['percent', /몇\s*%|퍼센트|비율|인상|증가|인하|감소|까지\s*늘려/],

  ['email', /메일|e-?mail|이메일|신고.*(어디|어디로)|어디로.*(넘겨|보내|신고)/i],

  ['host', /주소|url|사이트|서버|접속|도메인/i],

  ['phone', /전화|연락처|내선|번호/],

  ['date', /언제|날짜|몇\s*월|며칠까지|만료|마감일|시행일/],

  ['person', /누가|누구|담당자|결재|승인|책임자|문의|맡/],

];

const TYPE_PATTERNS = {

  time: /\d{1,2}\s*:\s*\d{2}|\d{1,2}\s*시(?!간)/,

  duration: /\d+\s*(영업일|일|주|개월|달|년|시간|분)(?![가-힣]*\s*전)/,

  money: /\d[\d,]*\s*(원|만원|억|천원|달러)|USD\s*\d|\$\s*\d/i,

  percent: /\d+(\.\d+)?\s*%/,

  email: /[\w.+-]+@[\w-]+(\.[\w-]+)+/,

  host: /https?:\/\/|\b[a-z0-9-]+(\.[a-z0-9-]+)+\.(example|com|kr|net|org|io|co\.kr)\b/i,

  phone: /\d{2,4}-\d{3,4}-\d{4}|내선\s*\d+|\b\d{4}\b\s*번/,

  date: /\d{4}-\d{2}-\d{2}|\d{4}\s*년\s*\d{1,2}\s*월|\d{1,2}\s*월\s*\d{1,2}\s*일/,

  person: /(팀장|파트장|매니저|본부장|센터장|책임|CFO|CEO|CTO|담당|님)|[가-힣]{2,4}\s*(팀장|매니저|책임|님)/,

};

export function answerTypes(query) {

  const q = String(query || '');

  return TYPE_CUES.filter(([, re]) => re.test(q)).map(([t]) => t);

}

// 0~1: 질문이 요구하는 유형 중 줄이 만족하는 비율 (유형 단서가 없으면 0)

export function typeScore(types, line) {

  if (!types.length) return 0;

  const L = String(line);

  let hit = 0;

  for (const t of types) if (TYPE_PATTERNS[t].test(L)) hit += 1;

  return hit / types.length;

}



export function cosine(a, b) {

  let d = 0, na = 0, nb = 0;

  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }

  return na && nb ? d / Math.sqrt(na * nb) : 0;

}



async function pool(items, n, fn) {

  const out = new Array(items.length);

  let i = 0;

  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {

    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }

  }));

  return out;

}



// 사본·초안·보관 문서 표식 (실제 위키에도 흔한 'Copy of', '사본', '초안', 'draft', 'archive')

export const COPY_RE = /\[(초안|사본|보관|참고|회의록)\]|copy of|사본|초안|draft|archive|\(보관\)/i;



// 제목 정규화/장식 수: "[사본] 출장비 규정 2025 (부산지사)" → "출장비 규정", 장식 3

export function normTitle(t) {

  return String(t).toLowerCase().replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ').replace(/20\d\d년?/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

}

export function decoration(t) {

  const s = String(t);

  return (s.match(/\[[^\]]*\]/g) || []).length + (s.match(/\([^)]*\)/g) || []).length + (COPY_RE.test(s) ? 1 : 0);

}



// ───────────── 메인 검색 ─────────────

export const DEFAULT_OPTS = {

  // ── 테스트 베드(가상 Confluence 300~10,000페이지, 한국어 질문 72개 중 36개로 조정·36개로 최종 검증)에서 고른 기본값 ──

  mode: 'rules',          // 'rules'(권장) | 'llm-slots' | 'llm-cql' | 'llm-expand' — 350M 모델의 질의 변환은 실측상 정확도·속도 모두 손해

  prefetchLimit: 200,     // 1단계: 검색 1회로 받는 후보 수 (발췌 포함, 본문은 안 받음)

  candidateLimit: 20,     // 2단계: 본문을 받아 정밀 채점할 후보 수 (네트워크 비용 고정)

  copyPenalty: 0.4,       // 사본·초안·보관 표식 감점

  dupPenalty: 1.0,        // 장식만 다른 같은 제목 문서 중 정본이 아닌 것 감점 (팀별 사본이 정답인 조직이면 0으로)

  fetchConcurrency: 6,

  rerankK: 0,             // LFM 제목 임베딩 재정렬 (교차 인코더가 더 좋아 기본 끔)

  rerankUnit: 'doc',

  rerankText: 'title',

  rerankChars: 160,

  titleCandidates: 0,

  titleQuery: false,      // 제목 전용 추가 검색 (실측 효과 없음)

  crossK: 10,             // 교차 인코더(KURE-Reranker-nano)로 재정렬할 상위 문서 수

  crossChars: 100,        // 재정렬에 넣는 대표 문단 길이

  topDocs: 5,

  answer: true,           // 핵심 답변 문장(추출형)

  answerSelect: 'cross',  // 교차 인코더로 (질문, 문장/표 행) 채점

  lineCross: 12,

  lineChars: 120,

  answerPassages: 3,

  answerChars: 360,

  passageJoin: ' ',       // 문단 안 문장을 잇는 글자: 공백(기본). 줄바꿈 문자로 바꾸면 마침표 없는 목록 항목도 줄 단위로 채점
  typeBonus: 0,           // 질문이 묻는 값의 종류(시각·기간·이메일 등)가 줄에 있으면 주는 가점(0=끔)

  generate: false,        // 350M 모델 요약 (켜면 +3~4초, 실측상 추출 문장보다 사실 정확도 낮음)

  prompt: 'quote',

  keyLineHint: true,

  maxTokens: 160,

  spaces: null,           // ['HR','IT'] 처럼 공간 제한

  w: { bm25: 1.0, cqlRank: 0.35, recency: 0.25, emb: 1.0, title: 0.4 },

};



export async function search(query, deps, opts = {}) {

  const o = { ...DEFAULT_OPTS, ...opts, w: { ...DEFAULT_OPTS.w, ...(opts.w || {}) } };

  const now = deps.now || new Date('2026-12-07T00:00:00');

  const t = { start: Date.now() };

  const trace = { mode: o.mode };



  // 1) 질의 분석

  let a = deps.morph && o.morph !== false ? analyzeQueryMorph(query, deps.morph, now) : analyzeQuery(query, now);

  if (o.mode === 'llm-slots' && deps.chat) {

    try {

      const txt = await deps.chat([

        { role: 'system', content: '사내 위키 검색어를 뽑는다. 질문에서 핵심 명사 키워드(1~6개)와 기간을 JSON으로만 답하라.' },

        { role: 'user', content: query },

      ], { maxTokens: 80, jsonSchema: SLOT_SCHEMA });

      const j = JSON.parse(txt);

      trace.slots = j;

      const kws = (j.keywords || []).map((k) => String(k).toLowerCase().trim()).filter((k) => k.length >= 2);

      if (kws.length) {

        const merged = { ...a, keywords: [...new Set([...kws, ...a.keywords])] };

        merged.expanded = analyzeQuery(merged.keywords.join(' '), now).expanded;

        if (j.period === 'last_year') merged.flags = { ...a.flags, wantOld: true, year: now.getFullYear() - 1 };

        if (j.period === 'this_year' || j.period === 'recent') merged.flags = { ...a.flags, wantNew: true, year: j.period === 'this_year' ? now.getFullYear() : a.flags.year };

        a = merged;

      }

    } catch (e) { trace.slotError = String(e).slice(0, 120); }

  }

  trace.analysis = { keywords: a.keywords, expanded: a.expanded, flags: a.flags };

  t.analyzed = Date.now();



  // 2) CQL 검색

  let cql = buildCql(a, { spaces: o.spaces });

  if (o.mode === 'llm-cql' && deps.chat) {

    try {

      const txt = await deps.chat([

        { role: 'system', content: 'Confluence CQL 한 줄만 출력하라. 예: text ~ "휴가" AND created >= startOfYear()' },

        { role: 'user', content: query },

      ], { maxTokens: 80 });

      trace.llmCql = txt.trim().replace(/^```\w*|```$/g, '').split('\n')[0].trim();

      cql = trace.llmCql;

    } catch (e) { trace.cqlGenError = String(e).slice(0, 120); }

  }

  trace.cql = cql;

  // 2단계 후보: 검색 1회로 넓게(prefetchLimit, excerpt 포함) 받고 → 제목·발췌로 1차 정렬 → 본문은 상위 candidateLimit 개만

  const limit1 = o.prefetchLimit || o.candidateLimit;

  let res = cql ? await deps.fetchJson(`/rest/api/search?limit=${limit1}&cql=${encodeURIComponent(cql)}`) : null;

  trace.cqlStatus = res?.__status || 200;

  if (!res || res.__status || !res.results?.length) {

    // 실패/0건 → 규칙 기반 CQL로 재시도 (조용한 실패 방지)

    trace.fallback = true;

    const fb = buildCql(analyzeQuery(query, now), { spaces: o.spaces });

    if (fb && fb !== cql) res = await deps.fetchJson(`/rest/api/search?limit=${limit1}&cql=${encodeURIComponent(fb)}`);

  }

  let results = res?.results || [];

  // 2-a) llm-expand: 소형 LLM은 "동의어·관련 용어"만 제안 → 원래 검색과 별도로 검색 → RRF로 순위 융합

  //      (Query Expansion by Prompting LLMs 2023 등: 소형 모델 확장은 틀릴 수 있으므로 원 질의를 보존하고 융합)

  if (o.mode === 'llm-expand' && deps.chat) {

    try {

      const txt = await deps.chat([

        { role: 'system', content: '사내 위키 검색을 돕는다. 질문의 핵심 단어를 회사 문서에서 쓸 법한 다른 표현(동의어, 정식 명칭, 영어 표기)으로 3~6개 제안하라. JSON으로만 답하라.' },

        { role: 'user', content: query },

      ], { maxTokens: 60, jsonSchema: { type: 'object', properties: { terms: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 6 } }, required: ['terms'] } });

      const terms = (JSON.parse(txt).terms || []).map((x) => String(x).toLowerCase().trim()).filter((x) => x.length >= 2 && !a.expanded.includes(x));

      trace.expandTerms = terms;

      if (terms.length) {

        const cql2 = buildCql({ expanded: terms });

        const res2 = await deps.fetchJson(`/rest/api/search?limit=${limit1}&cql=${encodeURIComponent(cql2)}`);

        const r2 = res2?.results || [];

        const fused = new Map();

        const add = (list, w) => list.forEach((r, i) => {

          const id = String(r.content.id);

          const cur = fused.get(id) || { r, s: 0 };

          cur.s += w / (60 + i);

          fused.set(id, cur);

        });

        add(results, 1.0);

        add(r2, o.expandWeight ?? 0.7);

        results = [...fused.values()].sort((x, y) => y.s - x.s).map((x) => x.r);

        a = { ...a, expanded: [...a.expanded, ...terms] };

      }

    } catch (e) { trace.expandError = String(e).slice(0, 120); }

  }

  // 2-a') 제목 전용 검색을 한 번 더 해 RRF로 합친다 (제목은 문서 주제를 가장 잘 요약 → 본문 매칭이 흔한 단어에 묻힐 때 보완)

  if (o.titleQuery && a.keywords.length) {

    const tq = a.expanded.slice(0, 12).filter((t) => cqlEsc(t)).map((t) => `title ~ "${cqlEsc(t)}${/[가-힣]/.test(t) ? '*' : ''}"`).join(' OR ');

    let tcql = `(${tq})`;

    if (o.spaces?.length) tcql += ` AND space in (${o.spaces.map((x) => `"${x}"`).join(',')})`;

    const rt = await deps.fetchJson(`/rest/api/search?limit=${o.titleQueryLimit || 50}&cql=${encodeURIComponent(tcql)}`);

    const list2 = rt?.results || [];

    if (list2.length) {

      const fused = new Map();

      const add = (list, w) => list.forEach((r, i) => {

        const id = String(r.content.id);

        const cur = fused.get(id) || { r, s: 0 };

        cur.s += w / (60 + i);

        fused.set(id, cur);

      });

      add(results, 1.0);

      add(list2, o.titleQueryWeight ?? 1.0);

      results = [...fused.values()].sort((x, y) => y.s - x.s).map((x) => x.r);

    }

    trace.titleHits = list2.length;

  }

  trace.prefetchIds = results.map((r) => String(r.content.id));

  if (o.prefetchLimit && results.length > o.candidateLimit) {

    const qT = [...new Set([...a.keywords, ...a.expanded])];

    const pseudo = results.map((r, i) => ({ title: r.title || r.content.title, heading: '', text: String(r.excerpt || '').replace(/@@@(end)?hl@@@/g, ''), i }));

    const bmP = bm25Scores(pseudo, qT);

    const mx = Math.max(...bmP, 1e-9);

    const qGr = qT.flatMap(grams);

    // 근사 중복 묶기: 장식([사본]·(팀명)·연도)을 뺀 제목이 같은 후보끼리 묶고, 가장 덜 장식된 것을 정본으로 본다

    const dupOf = new Map();

    if (o.dupPenalty) {

      const groups = new Map();

      results.forEach((r, i) => {

        const t = pseudo[i].title;

        const key = normTitle(t);

        if (!groups.has(key)) groups.set(key, []);

        groups.get(key).push({ i, deco: decoration(t) });

      });

      for (const g of groups.values()) {

        if (g.length < 2) continue;

        const min = Math.min(...g.map((x) => x.deco));

        g.forEach((x) => { if (x.deco > min) dupOf.set(x.i, true); });

      }

      results.forEach((r, i) => { if (dupOf.get(i)) r.__dup = true; });

      trace.dupMarked = dupOf.size;

    }

    const scored = results.map((r, i) => {

      const title = pseudo[i].title;

      const tg = new Set(grams(title));

      const titleHit = qGr.length ? qGr.filter((x) => tg.has(x)).length / qGr.length : 0;

      const y = Number(String(r.lastModified || '').slice(0, 4)) || 0;

      const sc = bmP[i] / mx + 0.6 * titleHit + 0.5 / (1 + i * 0.05) + (COPY_RE.test(title) ? -0.6 : 0) - (dupOf.get(i) ? o.dupPenalty : 0)

        + (a.flags.year ? (y === a.flags.year || title.includes(String(a.flags.year)) ? 0.3 : 0) : (y - 2023) * 0.03);

      return { r, sc };

    }).sort((x, y) => y.sc - x.sc);

    results = scored.slice(0, o.candidateLimit).map((x) => x.r);

  }

  // 2-b) 의미 기반 후보 보강: 미리 임베딩해 둔 전체 제목 색인에서 질문과 가까운 제목을 추가

  //      (키워드가 하나도 겹치지 않는 "손님 무선망" ↔ "방문자·게스트 Wi-Fi" 같은 경우를 잡는다)

  let qvPre = null;

  if (deps.titleIndex?.length && deps.embed && o.titleCandidates > 0) {

    [qvPre] = await deps.embed(['query: ' + query]);

    const have = new Set(results.map((r) => String(r.content.id)));

    const sims = deps.titleIndex.map((e) => ({ e, s: cosine(qvPre, e.vec) })).sort((x, y) => y.s - x.s);

    let added = 0;

    for (const { e } of sims) {

      if (added >= o.titleCandidates) break;

      if (have.has(String(e.id))) continue;

      results.push({ content: { id: e.id, type: e.type, title: e.title, space: { key: e.space }, container: e.container ? { id: e.container } : undefined },

        title: e.title, excerpt: e.excerpt || '', url: e.url, lastModified: e.lastModified, viaTitleIndex: true });

      added++;

    }

    trace.titleAdded = added;

  }

  trace.candidates = results.length;

  deps.onStage?.('candidates', results.slice(0, 10).map((r) => ({ id: String(r.content.id), type: r.content.type, title: r.title || r.content.title, url: r.url, excerpt: String(r.excerpt || '').replace(/@@@(end)?hl@@@/g, ''), space: r.content.space?.key })));

  trace.candidateIds = results.map((r) => String(r.content.id));

  t.searched = Date.now();



  // 3) 본문 수집 → 문단화

  const passages = [];

  const fetchErrors = [];

  await pool(results, o.fetchConcurrency, async (r, rank) => {

    const c = r.content;

    const base = { dup: !!r.__dup, docId: c.id, pageId: c.type === 'attachment' ? c.container?.id : c.id, type: c.type, title: r.title || c.title, space: c.space?.key,

      lastModified: r.lastModified || c.version?.when?.slice(0, 10), cqlRank: rank, url: r.url };

    if (c.type === 'page') {

      let full;

      try { full = await deps.fetchJson(`/rest/api/content/${c.id}?expand=body.storage,version`); } catch (e) { fetchErrors.push(e); return; }

      const html = full?.body?.storage?.value || '';

      for (const p of htmlToPassages(html, { joiner: o.passageJoin })) passages.push({ ...base, ...p });

    } else {

      // 첨부: 실제 Confluence REST는 추출 텍스트를 주지 않는다 → 검색 excerpt만 사용 (현실 조건)

      const ex = String(r.excerpt || '').replace(/@@@(end)?hl@@@/g, '');

      passages.push({ ...base, heading: '첨부파일', text: ex, kind: 'attachment' });

    }

  });

  trace.passages = passages.length;

  if (fetchErrors.length) trace.fetchFailed = fetchErrors.length;

  // 페이지 본문을 하나도 못 받았으면(로그인 풀림·권한·네트워크) 첨부 발췌만 보여 주지 말고 원인을 그대로 알린다

  if (fetchErrors.length && fetchErrors.length >= results.filter((r) => r.content.type === 'page').length) throw fetchErrors[0];

  t.fetched = Date.now();

  if (!passages.length) return { query, docs: [], passages: [], answer: null, trace, timings: timing(t) };



  // 4) 1차 점수: BM25 + CQL 순위 + 신선도 + 제목

  const qTerms = [...new Set([...a.keywords, ...a.expanded])];

  const bm = bm25Scores(passages, qTerms);

  const bmMax = Math.max(...bm, 1e-9);

  const years = passages.map((p) => Number(String(p.lastModified || '').slice(0, 4)) || 0);

  const titleGr = (p) => { const g = new Set(grams(p.title)); const q = qTerms.flatMap(grams); return q.length ? q.filter((x) => g.has(x)).length / q.length : 0; };

  passages.forEach((p, i) => {

    const titleOld = /구버전|\(구[\s,)]|구 |폐기|old|이전 버전/i.test(p.title);

    const y = years[i];

    let rec = 0;

    if (a.flags.year) rec = (y === a.flags.year || p.title.includes(String(a.flags.year))) ? 1 : -0.3;

    else if (a.flags.wantOld) rec = titleOld ? 0.8 : 0;

    else rec = (titleOld ? -0.8 : 0) + (y ? (y - 2023) / 4 * (a.flags.wantNew ? 1 : 0.4) : 0);

    p.s1 = (p.dup ? -(o.dupPenalty || 0) : 0) + (o.copyPenalty && COPY_RE.test(p.title) ? -o.copyPenalty : 0) + o.w.bm25 * bm[i] / bmMax + o.w.cqlRank / (1 + p.cqlRank * 0.25) + o.w.recency * rec + o.w.title * titleGr(p);

  });

  passages.sort((x, y) => y.s1 - x.s1);



  // 5) 임베딩 재정렬 (상위 K개 문단만, 짧게 잘라서)

  if (o.rerankK > 0 && deps.embed) {

    const K = passages.slice(0, o.rerankK);

    const snippet = (p) => {

      // 질의 키워드 주변을 우선 잘라 길이 제한

      const txt = p.text;

      let pos = 0;

      for (const k of a.keywords) { const i = txt.toLowerCase().indexOf(k); if (i >= 0) { pos = Math.max(0, i - 40); break; } }

      return txt.slice(pos, pos + o.rerankChars);

    };

    // 문서 단위 재정렬: 같은 문서의 문단이 K를 다 차지하지 않도록 문서마다 대표 문단 1개

    let items = K;

    if (o.rerankUnit === 'doc') {

      const seenDoc = new Set();

      items = [];

      for (const p of passages) {

        if (seenDoc.has(p.docId)) continue;

        seenDoc.add(p.docId);

        items.push(p);

        if (items.length >= o.rerankK) break;

      }

    }

    const docText = (p) => (o.rerankText === 'title'

      ? `document: ${p.title}${p.type === 'attachment' ? ' (첨부)' : ''}`

      : `document: ${p.title} — ${p.heading ? p.heading + ': ' : ''}${snippet(p)}`);

    // 임베딩 캐시: 같은 문서 텍스트는 다시 계산하지 않는다 (실사용에서는 IndexedDB에 저장)

    const cache = deps.embedCache;

    const texts = items.map(docText);

    const missing = [...new Set(texts.filter((x) => !cache?.has(x)))];

    const off = qvPre ? 0 : 1; // 제목 색인 단계에서 이미 질의 임베딩을 했으면 재사용

    const vecs = missing.length || !qvPre ? await deps.embed([...(qvPre ? [] : ['query: ' + query]), ...missing]) : [];

    const qv = qvPre || vecs[0];

    qvPre = qv; // 이후 줄 임베딩 단계에서 재사용

    missing.forEach((x, i) => cache?.set(x, vecs[i + off]));

    const local = new Map(missing.map((x, i) => [x, vecs[i + off]]));

    trace.embedded = missing.length;

    trace.embedCacheHits = texts.length - missing.length;

    items.forEach((p, i) => { p.emb = cosine(qv, cache?.get(texts[i]) || local.get(texts[i])); });

    const embs = items.map((p) => p.emb);

    const mn = Math.min(...embs), mx = Math.max(...embs);

    const s1max = Math.max(...items.map((p) => p.s1));

    const docS2 = new Map();

    items.forEach((p) => {

      p.s2 = p.s1 / s1max + o.w.emb * (mx > mn ? (p.emb - mn) / (mx - mn) : 0);

      docS2.set(p.docId, p.s2);

    });

    if (o.rerankUnit === 'doc') {

      const inSet = passages.filter((p) => docS2.has(p.docId));

      const rest = passages.filter((p) => !docS2.has(p.docId));

      inSet.forEach((p) => { p.s2 = docS2.get(p.docId) + 0.01 * (p.s1 / s1max); });

      inSet.sort((x, y) => y.s2 - x.s2);

      passages.splice(0, passages.length, ...inSet, ...rest);

    } else {

      K.sort((x, y) => y.s2 - x.s2);

      passages.splice(0, K.length, ...K);

    }

  }

  // 5-b) (선택) 소형 교차 인코더(KURE-Reranker-nano 등)로 상위 문서 재정렬: (질문, 제목+대표 문단) 쌍을 직접 채점

  // 재정렬 모델이 멈추거나 실패해도 검색은 기본 순서로 계속한다

  const safeRerank = async (q, texts) => { try { return await deps.rerank(q, texts); } catch (e) { trace.rerankError = String((e && e.message) || e); return null; } };

  if (o.crossK > 0 && deps.rerank) {

    const seenD = new Set(), items = [];

    for (const p of passages) { if (seenD.has(p.docId)) continue; seenD.add(p.docId); items.push(p); if (items.length >= o.crossK) break; }

    const docText = (p) => {

      const txt = p.text; let pos = 0;

      for (const k of a.keywords) { const i = txt.toLowerCase().indexOf(k); if (i >= 0) { pos = Math.max(0, i - 30); break; } }

      return `${p.title}${p.heading ? ' > ' + p.heading : ''}

${txt.slice(pos, pos + (o.crossChars || 160))}`;

    };

    const scores = await safeRerank(query, items.map(docText));

    if (scores) {

    const mn = Math.min(...scores), mx = Math.max(...scores);

    const prev = items.map((p) => p.s2 ?? p.s1);

    const pmn = Math.min(...prev), pmx = Math.max(...prev);

    const dsc = new Map();

    items.forEach((p, i) => dsc.set(p.docId, (pmx > pmn ? (prev[i] - pmn) / (pmx - pmn) : 0) * (o.crossKeepPrev ?? 0.3) + (mx > mn ? (scores[i] - mn) / (mx - mn) : 0) - (p.dup ? (o.dupPenalty || 0) : 0)));

    const inSet = passages.filter((p) => dsc.has(p.docId)), rest = passages.filter((p) => !dsc.has(p.docId));

    inSet.forEach((p) => { p.s3 = dsc.get(p.docId) + 0.001 * (p.s1 || 0); });

    inSet.sort((x, y) => y.s3 - x.s3);

    passages.splice(0, passages.length, ...inSet, ...rest);

    trace.crossScored = items.length;

    }

  }

  t.ranked = Date.now();



  // 6) 문서 단위 집계 (첨부는 첨부 id로, 본문은 페이지 id로)

  const seen = new Map();

  for (const p of passages) if (!seen.has(p.docId)) seen.set(p.docId, p);

  const docs = [...seen.values()].slice(0, o.topDocs).map((p) => ({ id: p.docId, pageId: p.pageId, type: p.type, title: p.title, url: p.url, space: p.space, lastModified: p.lastModified, best: p.text.slice(0, 200) }));



  deps.onStage?.('docs', docs);

  // 7) 답변 생성 (출처는 코드가 붙임)

  const focus = (txt, n) => {

    if (txt.length <= n) return txt;

    let best = 0, bestScore = -1;

    for (let i = 0; i < txt.length - n + 1; i += 20) {

      const w = txt.slice(i, i + n);

      const sc = a.keywords.reduce((c, k) => c + (w.includes(k) ? 1 : 0), 0);

      if (sc > bestScore) { bestScore = sc; best = i; }

    }

    return txt.slice(best, best + n);

  };

  // 근거 문단 선택: 1위 문서에서 최대 2개 + 2위 문서 1개 (1위 문서가 틀렸을 때 대비)

  const pickContext = () => {

    if (o.answerSelect !== 'mix') return passages.slice(0, o.answerPassages);

    const order = [...new Set(passages.map((p) => p.docId))];

    const byDoc = (id) => passages.filter((p) => p.docId === id);

    const out = [...byDoc(order[0]).slice(0, Math.max(1, o.answerPassages - 1))];

    if (order[1]) out.push(...byDoc(order[1]).slice(0, 1));

    return out.slice(0, o.answerPassages);

  };

  // 추출형 핵심 문장: 근거 문단의 문장/표 행 중 질의 키워드 2-gram 겹침이 가장 큰 것 (생성 없이 원문 그대로)

  // + 질문의 숫자(7천만원, 6년)가 표 행의 구간(이상/이하/미만/초과/~)에 들어가면 강하게 가산

  const qg = new Set(qTerms.flatMap(grams));

  const qNums = parseQuantities(query);

  const aTypes = o.typeBonus > 0 ? answerTypes(query) : [];

  trace.answerTypes = aTypes;

  const keyLineOf = (ctx) => {

    let best = null, bs = -1;

    ctx.forEach((p, pi) => {

      for (const line of p.text.split(/\n|(?<=[.!?。])\s+/)) {

        const L = line.trim();

        if (L.length < 6) continue;

        const g = grams(L);

        const hit = g.filter((x) => qg.has(x)).length;

        const sc = hit / Math.sqrt(g.length + 4) + (pi === 0 ? 0.15 : 0) + (/\d/.test(L) ? 0.1 : 0)

          + (qNums.length && lineContainsQuantity(L, qNums) ? 2 : 0);

        if (sc > bs) { bs = sc; best = { text: L.slice(0, 220), n: pi + 1 }; }

      }

    });

    return best;

  };

  // 상위 3개 문서의 모든 문장/표 행을 점수화 → 최고 행 = 핵심 문장, 상위 행이 속한 문단 = 생성 컨텍스트

  const lineRank = () => {

    const order = [...new Set(passages.map((p) => p.docId))].slice(0, o.lineDocs || 3);

    const lines = [];

    order.forEach((id, di) => {

      for (const p of passages.filter((x) => x.docId === id)) {

        for (const line of p.text.split(/\n|(?<=[.!?。])\s+/)) {

          const L = line.trim();

          if (L.length < 6) continue;

          const g = grams(L);

          const hit = g.filter((x) => qg.has(x)).length;

          const sc = hit / Math.sqrt(g.length + 4) + ((o.linePrior || [0.35, 0.15, 0, 0, 0])[di] ?? 0) + (/\d/.test(L) ? 0.1 : 0)

            + (qNums.length && lineContainsQuantity(L, qNums) ? 2 : 0) + (p.kind === 'table' ? 0.05 : 0) + o.typeBonus * typeScore(aTypes, L);

          lines.push({ text: L.slice(0, 220), sc, p, di });

        }

      }

    });

    return lines.sort((x, y) => y.sc - x.sc);

  };

  let answer = null;

  if (o.answer) {

    let ctx, keyLine, altLines = [];

    if (o.answerSelect === 'cross' && deps.rerank) {

      // 교차 인코더로 (질문, 줄) 쌍을 직접 채점: 어휘 상위 N줄 + 숫자 구간이 맞는 줄은 무조건 포함

      const lex = lineRank();

      const pick = [];

      for (const l of lex) { if (l.sc >= 2 && !pick.includes(l)) pick.push(l); }

      for (const l of lex) { if (pick.length >= (o.lineCross || 12)) break; if (!pick.includes(l)) pick.push(l); }

      const scores = await safeRerank(query, pick.map((l) => `${l.p.title}${l.p.heading ? ' > ' + l.p.heading : ''}: ${l.text.slice(0, o.lineChars || 220)}`))

        || pick.map((l) => l.sc); // 재정렬 실패: 어휘 점수만으로 고른다

      const mn = Math.min(...scores), mx = Math.max(...scores);

      pick.forEach((l, i) => { l.sc3 = (mx > mn ? (scores[i] - mn) / (mx - mn) : 0) + (l.sc >= 2 ? 0.5 : 0) + ((o.linePrior || [0.1, 0.05, 0])[l.di] ?? 0) + o.typeBonus * typeScore(aTypes, l.text); });

      pick.sort((x, y) => y.sc3 - x.sc3);

      ctx = [];

      for (const l of pick) { if (!ctx.includes(l.p)) ctx.push(l.p); if (ctx.length >= o.answerPassages) break; }

      keyLine = pick[0] ? { text: pick[0].text, n: ctx.indexOf(pick[0].p) + 1 } : null;

      // 1등이 틀렸을 때를 대비해 다음 후보 줄 2개(같은 줄 제외)를 함께 돌려 준다 (화면에서 접어 보여 줌)

      altLines = pick.slice(1).filter((l) => l.text !== pick[0].text).slice(0, o.altLines ?? 2);

      trace.topLines = pick.slice(0, 3).map((l) => l.text);

      trace.lexLines = lex.slice(0, 60).map((l) => l.text); // 진단용: 어휘 점수 순으로 줄 60개

      trace.pickLines = pick.map((l) => l.text);             // 진단용: 교차 인코더가 채점한 줄 (정렬 후)

    } else if (o.answerSelect === 'lines') {

      let ranked = lineRank();

      if (o.lineEmbed > 0 && deps.embed) {

        // 어휘 점수 상위 N개 줄만 임베딩해 의미 점수와 섞는다 (줄 임베딩은 문서 내용이라 캐시 가능)

        const top = ranked.slice(0, o.lineEmbed);

        const cache = deps.embedCache;

        const texts = top.map((l) => `document: ${l.p.title} — ${l.text}`);

        const missing = [...new Set(texts.filter((x) => !cache?.has(x)))];

        const needQ = !qvPre;

        const vs = missing.length || needQ ? await deps.embed([...(needQ ? ['query: ' + query] : []), ...missing]) : [];

        const qv = qvPre || vs[0];

        if (!qvPre) qvPre = qv;

        const local = new Map(missing.map((x, i) => [x, vs[i + (needQ ? 1 : 0)]]));

        missing.forEach((x) => cache?.set(x, local.get(x)));

        const es = top.map((l, i) => cosine(qv, cache?.get(texts[i]) || local.get(texts[i])));

        const mn = Math.min(...es), mx = Math.max(...es);

        const smx = Math.max(...top.map((l) => l.sc)), smn = Math.min(...top.map((l) => l.sc));

        top.forEach((l, i) => {

          const lex = smx > smn ? (l.sc - smn) / (smx - smn) : 0;

          l.sc2 = lex + (o.lineEmbedW ?? 1.2) * (mx > mn ? (es[i] - mn) / (mx - mn) : 0) + (l.sc >= 2 ? 1 : 0); // 구간 매칭은 유지

        });

        top.sort((x, y) => y.sc2 - x.sc2);

        ranked = [...top, ...ranked.slice(o.lineEmbed)];

        trace.lineEmbedded = missing.length;

      }

      ctx = [];

      for (const l of ranked) { if (!ctx.includes(l.p)) ctx.push(l.p); if (ctx.length >= o.answerPassages) break; }

      keyLine = ranked[0] ? { text: ranked[0].text, n: ctx.indexOf(ranked[0].p) + 1 } : null;

      trace.topLines = ranked.slice(0, 3).map((l) => l.text);

    } else {

      ctx = pickContext();

      keyLine = keyLineOf(ctx);

    }

    const sources = ctx.map((p, i) => `[${i + 1}] ${p.title}${p.heading ? ' > ' + p.heading : ''}\n${focus(p.text, o.answerChars)}`).join('\n\n');

    trace.answerContext = sources;

    let text = '';

    if (deps.chat && o.generate !== false) {

      const prompts = {

        strict: '아래 사내 문서만 근거로 질문에 한국어 1~3문장으로 답하라. 숫자·이름·장소는 문서 표기 그대로 쓴다. 문서에 없으면 "문서에서 찾지 못했습니다"라고 답하라.',

        quote: '아래 사내 문서에서 질문의 답을 찾아 한국어 1~2문장으로 답하라. 문서에 적힌 숫자·기한·이름·주소를 그대로 옮겨 적어라.',

      };

      const hint = o.keyLineHint && keyLine ? `\n\n[가장 관련 있어 보이는 문장] ${keyLine.text}` : '';

      text = await deps.chat([

        { role: 'system', content: prompts[o.prompt] || prompts.strict },

        { role: 'user', content: `${sources}${hint}\n\n질문: ${query}` },

      ], { maxTokens: o.maxTokens });

    }

    // 생성 답변 검증: 질문 되풀이 / 문서에 없는 숫자 / 수치 질문인데 숫자 없음 / "못 찾음" → 추출형 핵심 문장으로 대체

    const gen = text.trim();

    const ctxText = ctx.map((p) => p.text).join(' ');

    const ansG = grams(gen), qG = new Set(grams(query));

    const echo = ansG.length && ansG.filter((x) => qG.has(x)).length / ansG.length > 0.6;

    const nums = gen.match(/\d[\d,.]*/g) || [];

    const unsupported = nums.some((n) => !ctxText.replace(/,/g, '').includes(n.replace(/,/g, '').replace(/\.$/, '')));

    const numericQ = /얼마|며칠|몇|언제|기한|금액|한도|번호|주소|비용|요금|기간|시간|퍼센트|%/.test(query);

    const notFound = /찾지 못|없습니다\.?$|알 수 없/.test(gen);

    const bad = !gen || echo || unsupported || notFound || (numericQ && !nums.length);

    trace.answerGuard = { echo: !!echo, unsupported, notFound, numericQ, fallback: bad };

    const final = o.guard === false ? { text: gen, mode: 'generated' } : bad && keyLine ? { text: keyLine.text, mode: 'extractive', n: keyLine.n } : { text: gen, mode: 'generated' };

    answer = { text: gen, final, keyLine, alts: altLines.map((l) => ({ text: l.text, id: l.p.docId, title: l.p.title, heading: l.p.heading })), sources: ctx.map((p, i) => ({ n: i + 1, id: p.docId, title: p.title, heading: p.heading, snippet: p.text.slice(0, 160) })) };

  }

  t.answered = Date.now();

  return { query, docs, passages: passages.slice(0, 8), answer, trace, timings: timing(t) };

}



function timing(t) {

  const r = {};

  let prev = t.start;

  for (const k of ['analyzed', 'searched', 'fetched', 'ranked', 'answered']) if (t[k]) { r[k] = t[k] - prev; prev = t[k]; }

  r.total = prev - t.start;

  return r;

}

