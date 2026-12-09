# 시험과 평가

가상 Confluence 서버와 평가 질문으로 검색 품질과 화면을 시험합니다. **실제 사내 문서가 아니라 에이전트가 만든 한국어 문서 300건(표 118, 첨부 98)** 입니다.

필요: Node.js 22 이상. 모델 시험은 먼저 저장소 루트에서 `scripts/setup.sh`(또는 `setup.ps1`)로 모델과 wllama를 받아 두어야 합니다.

```
tests/
  corpus/           가상 문서(space-*.json: HR IT FIN DEV CS GA)와 질문. heldout*-questions.json 은 규칙을 만들 때 보지 않은 질문
  mock-confluence/  가짜 Confluence REST 서버 (CQL, 본문, 첨부, 로그인/토큰 시험 옵션)
  harness/          시험·평가 스크립트
  eval/             실제 모델 평가에 쓰는 평가 페이지 (평가 때만 확장 복사본에 들어감)
```

## 1. 가상 서버 켜기

```bash
node tests/mock-confluence/server.mjs 8090 &    # 검색 규칙·실패 격리·용어집 시험, 평가
node tests/mock-confluence/server.mjs 8095 &    # 화면 시험(Edge)
```

환경변수: `MOCK_DELAY_MS=80`(왕복 지연), `MOCK_AUTH=1`(로그인/토큰 요구, 토큰은 `demo-pat-token` 또는 `MOCK_PAT`), `MOCK_NO_CORS=1`.

## 2. 모델 없이 되는 시험 (Edge 불필요)

| 명령 | 내용 |
|---|---|
| `node tests/harness/test-rules.mjs` | 구간 판정, 동의어, 키워드 추출, 답 유형, 저장 형식 변환 등 단위 시험 (서버 불필요) |
| `node tests/harness/test-resilience.mjs` | 본문 일부·전부 실패, 재정렬 실패에서도 검색이 계속되는지 (8090) |
| `node tests/harness/test-synonyms.mjs` | 사내 용어집이 후보에 반영되는지 (8090) |
| `node tests/harness/verify-heldout.mjs`, `verify-heldout2.mjs` | 평가 질문의 정답 값이 문서에 실제로 있는지 검증 |
| `node tests/harness/eval-node.mjs dev` | 모델 없이 검색 단계만 평가(후보 포함률·순위), `dev` `test` `all` (8090) |

## 3. Edge에서 도는 시험 (모델 필요)

임시 프로필로 Edge를 띄우고 저장소의 확장을 임시 폴더에 복사해 로드합니다(저장소는 수정하지 않음). 가상 서버 8095가 필요합니다.

| 명령 | 내용 |
|---|---|
| `node tests/harness/test-load.mjs` | 확장이 로드되고 모델이 "준비됨"(스레드 수), 검색 화면, 설정 화면, CSP 오류 없음 |
| `node tests/harness/test-a11y.mjs` | 탭 역할·방향키, 카드의 실제 링크, 답변 자리표시, 버튼 크기 |
| `node tests/harness/test-synonyms-edge.mjs` | 용어집을 넣기 전/후로 "아들 장가" 질문이 풀리는지 |
| `node tests/harness/hang-server.mjs &` 후 `node tests/harness/test-hang.mjs` | 응답이 없는 서버에서 20초 안에 안내가 뜨고 검색 버튼이 살아나는지 |

시험이 끝나면 `powershell -File tests/harness/kill-eval-edge.ps1`로 남은 시험용 Edge와 임시 폴더를 정리하세요(다른 Edge 창은 건드리지 않습니다).

## 4. 실제 모델로 정확도 평가

```bash
# 설정 JSON 배열의 항목마다 한 번씩 질문 세트 전체를 돌린다. 스레드 4, 8090 필요
node tests/harness/eval-edge.mjs heldout '[{"answer":true,"rerankK":0}]' 4
# 세트: dev(36) test(36) all(72) heldout(40) heldout2(40). 결과 JSON 은 tests/results/ 에 저장
```

- 설정 한 개당 약 3~4분(질문 40개). 여러 설정·세트를 한꺼번에 돌리면 한 시간이 훌쩍 넘습니다. 한 번에 하나만 돌리세요(디버깅 포트 충돌).
- `dev`는 규칙을 만들 때 본 질문이라 **오염**되어 있습니다. 판단은 `heldout`, `heldout2`로 하고, 규칙을 더 손보려면 새 질문 묶음을 만들어 쓰세요. 정답(`answer_facts`)은 라벨이 아니라 **값만** 적습니다(표 행은 "헤더: 값"으로 풀려 있음).
- 출력 지표: `recall5`(정답 문서 5위 안), `mrr`, `factKey`(1등 줄에 핵심 사실 포함), `factAlt`(1등 + 후보 줄 2개), `msAvg`(질문당 ms).
