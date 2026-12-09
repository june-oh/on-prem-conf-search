// 검색 규칙 단위 시험 (모델·서버 없이): 구간 판정, 동의어, 구버전 표식
import { parseQuantities, lineContainsQuantity, SYNONYMS, answerTypes, typeScore, analyzeQuery, hadaStem, htmlToPassages } from '../../csearch-core.js';
let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const q = (s) => parseQuantities(s);
const row = (line, question) => lineContainsQuantity(line, q(question));
check('연차 6년: 비고에 2026년이 있어도 5년이상~7년미만 행이 맞음', row('근속 구간: 5년 이상 ~ 7년 미만, 연간 연차: 18일, 비고: 2026년부터 신설 구간', '입사한 지 6년 됐는데 올해 연차가 며칠이에요?'));
check('연차 6년: 3년이상~5년미만 행은 아님', !row('근속 구간: 3년 이상 ~ 5년 미만, 연간 연차: 16일', '입사한 지 6년 됐는데 올해 연차가 며칠이에요?'));
check('연차 6년: 1년 미만 행은 아님', !row('근속 구간: 입사 1년 미만, 연간 연차: 월 1일 (최대 11일)', '입사한 지 6년 됐는데 올해 연차가 며칠이에요?'));
check('연차 10년: 10년 이상 행이 맞음', row('근속 구간: 10년 이상, 연간 연차: 23일', '입사 10년차 연차 며칠?'));
check('7천만원: 2,000만원 초과~1억원 이하 행이 맞음', row('구분: 구매·지출, 금액 구간: 2,000만원 초과 ~ 1억원 이하, 전결권자: CFO', '7천만원짜리 구매 건 최종 결재'));
check('7천만원: 500만원 초과~2,000만원 이하 행은 아님', !row('구분: 구매·지출, 금액 구간: 500만원 초과 ~ 2,000만원 이하, 전결권자: 팀장', '7천만원짜리 구매 건 최종 결재'));
check('7천만원: 1억원 초과 행은 아님', !row('금액 구간: 1억원 초과, 전결권자: CEO', '7천만원짜리 구매 건 최종 결재'));
check('범위 표기 3~5년 (기존 동작 유지)', row('근속 3~5년: 16일', '4년차 연차'));
const has = (a, b) => SYNONYMS.some((g) => g.includes(a) && g.includes(b));
check('동의어 손님↔게스트', has('손님', '게스트')); check('동의어 손님↔방문자', has('손님', '방문자')); check('동의어 무선망↔와이파이', has('무선망', '와이파이'));
const OLD = /구버전|\(구[\s,)]|구 |폐기|old|이전 버전/i;
for (const t of ['비밀번호 정책 (구, 2023)', '2024 재택근무 운영 기준 (구버전)', 'VPN 접속 방법 (구 SSL VPN, 2023)', '규정 (구)']) check(`구버전 표식: ${t}`, OLD.test(t));
for (const t of ['비밀번호 정책 (2026 개정)', '구매 요청 및 발주 절차', '구글 계정 안내']) check(`최신 제목은 구버전 아님: ${t}`, !OLD.test(t));

// 답 유형: 질문 -> 유형, 줄 -> 일치
check('유형: 신고 메일 -> email', answerTypes('이상한 메일 왔는데 어디로 넘겨서 신고하면 돼?').includes('email'));
check('유형: 서버 주소 -> host', answerTypes('재택에서 회사망 붙는 서버 주소가 뭐야?').includes('host'));
check('유형: 시간대 -> time', answerTypes('꼭 자리에 있어야 하는 시간대가 언제야').includes('time'));
check('유형: 며칠 -> duration', answerTypes('연차가 며칠이에요?').includes('duration'));
check('유형: 얼마 -> money', answerTypes('한 달에 얼마 내?').includes('money'));
check('유형: 단서 없음 -> 빈 배열, 점수 0', answerTypes('연차 신청 방법 알려줘').length === 0 && typeScore([], '아무 줄 09:00') === 0);
check('줄: 이메일 있는 줄은 email 질문에 만점', typeScore(['email'], '신고 메일은 phishing@hanbit.example 로 보내세요') === 1);
check('줄: 이메일 없는 줄은 0', typeScore(['email'], "Outlook의 '피싱 신고' 버튼을 쓰세요") === 0);
check('줄: 11:00~15:00 -> time', typeScore(['time'], '코어타임은 11:00~15:00 입니다') === 1);
check('줄: vpn.hanbit.example -> host', typeScore(['host'], '서버 주소: vpn.hanbit.example') === 1);
check('줄: 4년 -> duration', typeScore(['duration'], '개발자 노트북 내용연수 4년') === 1);
check('줄: 두 유형 중 하나만 맞으면 0.5', typeScore(['email', 'phone'], '문의: help@hanbit.example') === 0.5);

// 키워드 추출: '명사+하다' 활용형, 용량 단위, 불용어
const kws = (q) => analyzeQuery(q).keywords;
check('키워드: 대피하면 -> 대피 (서술어로 버리지 않음)', kws('불 나서 대피하면 밖에서 어디로 모여야 하지?').includes('대피'));
check('키워드: 신고하면 -> 신고', kws('이상한 메일 왔는데 어디로 넘겨서 신고하면 돼?').includes('신고'));
check('키워드: 신청하려면 -> 신청', kws('휴가 신청하려면 어떻게 해?').includes('신청'));
check('키워드: 100기가 유지 + 100gb 추가', kws('저장공간 100기가 더 쓰려면 한 달에 얼마 내?').includes('100기가') && kws('저장공간 100기가 더 쓰려면 한 달에 얼마 내?').includes('100gb'));
check('키워드: 잡음 어절(나서, 하지, 달에)은 빠짐', !kws('불 나서 대피하면 밖에서 어디로 모여야 하지?').includes('나서') && !kws('저장공간 100기가 더 쓰려면 한 달에 얼마 내?').includes('달에'));
check('키워드: 기존 동작 유지(연차 신청 방법)', JSON.stringify(kws('연차 신청 방법 알려줘')) === JSON.stringify(['연차', '신청']));
check('hadaStem: 일반 명사는 건드리지 않음', hadaStem('연차') === null && hadaStem('하나') === null);
check('hadaStem: 사용하면 -> 사용', hadaStem('사용하면') === '사용');

// 시간 표현: 12시간제 -> 24시간제 변환 키워드
check('시간: 밤 10시 -> 10시와 22시', (() => { const k = analyzeQuery('밤 10시 넘어서까지 일하려면 몇 시까지 허락받아야 돼?').keywords; return k.includes('10시') && k.includes('22시'); })());
check('시간: 저녁 7시 -> 19시', analyzeQuery('저녁 7시 회식 비용 처리').keywords.includes('19시'));
check('시간: 오전 9시는 변환하지 않음', !analyzeQuery('오전 9시 출근 기준').keywords.includes('21시'));
check('시간: 앞말 없는 10시는 그대로', (() => { const k = analyzeQuery('10시 회의실 예약').keywords; return k.includes('10시') && !k.includes('22시'); })());

// 실제 Confluence 저장 형식(매크로·CDATA·작업 목록·time) 본문 변환
const SF = '<h1>휴가 규정</h1><ac:structured-macro ac:name="toc" ac:schema-version="1" ac:macro-id="a1"><ac:parameter ac:name="maxLevel">3</ac:parameter><ac:parameter ac:name="style">none</ac:parameter></ac:structured-macro><ac:structured-macro ac:name="info" ac:schema-version="1" ac:macro-id="e5"><ac:rich-text-body><p>연차는 회계연도 기준으로 부여합니다.</p></ac:rich-text-body></ac:structured-macro><p>개정일 <time datetime="2026-07-21" /> 시행. <ac:emoticon ac:name="smile" /></p><ac:structured-macro ac:name="code" ac:schema-version="1" ac:macro-id="zz"><ac:parameter ac:name="language">bash</ac:parameter><ac:plain-text-body><![CDATA[curl https://hr.example/api/leave]]></ac:plain-text-body></ac:structured-macro><ac:task-list><ac:task><ac:task-id>1</ac:task-id><ac:task-status>incomplete</ac:task-status><ac:task-body>팀장 승인을 받는다</ac:task-body></ac:task><ac:task><ac:task-id>2</ac:task-id><ac:task-status>complete</ac:task-status><ac:task-body>그룹웨어에 신청한다</ac:task-body></ac:task></ac:task-list><ac:image><ri:attachment ri:filename="flow.png" /></ac:image><h2>근속별 부여 일수</h2><table class="wrapped"><colgroup><col /><col /></colgroup><tbody><tr><th><p>근속 구간</p></th><th><p>연차</p></th></tr><tr><td><p>5년 이상 ~ 7년 미만</p></td><td><p><strong>18일</strong></p></td></tr></tbody></table>';
const sfText = htmlToPassages(SF).map((p) => p.text).join(' || ');
check('저장형식: 매크로 매개변수(maxLevel, none, bash)는 본문에 안 섞임', !/maxLevel|none|bash/.test(sfText), sfText.slice(0, 80));
check('저장형식: 작업 id·상태(incomplete/complete)는 본문에 안 섞임', !/incomplete|complete/.test(sfText));
check('저장형식: <time datetime> 은 날짜 글자로 살아남', sfText.includes('2026-07-21'));
check('저장형식: 매크로 안의 문장·CDATA 코드·작업 항목 내용은 남음', sfText.includes('연차는 회계연도') && sfText.includes('curl https://hr.example/api/leave') && sfText.includes('팀장 승인을 받는다') && sfText.includes('그룹웨어에 신청한다'));
check('저장형식: 표는 헤더: 값 행으로 변환', htmlToPassages(SF).some((p) => p.kind === 'table' && p.text.includes('근속 구간: 5년 이상 ~ 7년 미만, 연차: 18일')));
check('저장형식: joiner 줄바꿈이면 목록 항목이 줄 단위로 나뉨', htmlToPassages(SF, { joiner: String.fromCharCode(10) }).some((p) => p.text.split(String.fromCharCode(10)).includes('팀장 승인을 받는다')));
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
