# 리트리버 (Retriever) — 사내 위키 AI 검색 (Edge MV3, 완전 오프라인)

> 찾아서 물어 오는 사내 위키 AI. Confluence 옆 패널에서 답이 적힌 문장을 원문 그대로, 출처와 함께 가져옵니다.
> 로고 원본: `icons/retriever.svg`(48px 이상), `icons/retriever-small.svg`(16·32px)

- 추론 라이브러리: **@wllama/wllama 4.0.0** (llama.cpp WASM). CPU 전용(`n_gpu_layers: 0`)
- 서버, Ollama, 외부 API, CDN을 쓰지 않음. 모든 파일이 확장 폴더 안에 있음
- 모델은 `app.html` 탭에서 로드하고 유지함. 서비스 워커는 탭을 여는 일만 함

## v1.4.0 변경 사항

실제 모델(KURE 재정렬 + 줄 선택)로 같은 질문 36+36개를 수정 전/후로 돌려 비교했습니다(테스트 베드, 스레드 4).

| 질문 세트 | 정답 문서 5위 안 | 정답 문서 순위(MRR) | 답 줄에 핵심 사실 포함 |
|---|---|---|---|
| 개발(dev) | 0.861 → 0.889 | 0.819 → 0.847 | 0.583 → 0.625 |
| 테스트(test) | 0.917 → 0.917 | 0.884 → 0.884 | 0.694 → 0.694 |

- **검색 규칙**: 표 행의 구간 판정이 비고 칸의 숫자(예: "2026년부터")에 깨지던 문제 수정, 동의어(손님·방문자·게스트, 무선망·와이파이) 추가, `(구, 2023)` 같은 구버전 제목 인식.
- **키워드 추출**: "대피하면", "신고하려면" 같은 '명사+하다' 활용형이 서술어로 통째로 버려지던 문제 수정(앞의 명사를 키워드로 살림), "100기가"의 '가'를 조사로 떼던 문제 수정(+ "100gb"도 함께 검색), "밤 10시 → 22시" 같은 12시간제 표현을 24시간제로도 검색, 잡음 어절 제거.
- **사내 용어집(설정 탭)**: 문서에 쓰는 말과 사람들이 묻는 말이 다를 때("아들 장가" ↔ "자녀 결혼") 한 줄에 같은 뜻의 말을 쉼표로 적으면 함께 검색합니다. 활용형도 잡도록 질문 안에 그 말이 들어 있는지로 판단하고, 비어 있으면 동작이 전혀 바뀌지 않습니다(저장: `cfSettings.synonyms`). 결과가 0건이면 용어집을 열 수 있는 안내가 나옵니다. 가상 위키에서 "아들 장가가면 축의금 얼마"는 용어집 없이 0건, 용어집을 넣으면 "자녀 결혼 30만 원"이 1위로 나옵니다(메커니즘 확인이며 정확도 수치는 아닙니다).
- **실제 Confluence 저장 형식 대응**: 본문(`body.storage`)에 섞이는 매크로 매개변수(목차 `maxLevel`, 코드 `language` 등)와 작업 목록의 id·상태를 걷어내고, `<time datetime>`은 날짜 글자로 살리고, CDATA 코드와 작업 항목은 내용만 남깁니다(`normalizeStorage`). mock이 아닌 실제 서버로는 아직 확인하지 못했고, 형식을 흉내 낸 샘플로 시험했습니다(`harness/test-rules.mjs`).
- **접근성·로딩 화면**: 탭에 `tablist/tab/tabpanel` 역할과 방향키(←→, Home/End) 이동, 결과 카드 링크에 실제 주소(가운데 클릭·Ctrl+클릭 가능), 검색 중 답변 자리표시(결과가 뒤늦게 끼어들며 카드가 밀리지 않음), 답변 영역 `aria-live`, 작은 버튼 36px·체크 상자 18px. 시험: `harness/test-a11y.mjs`(11개 통과).
- **다른 후보 줄 보기**: 교차 인코더가 매긴 2·3위 줄을 `answer.alts`로 함께 돌려 주고, 화면에 접어서 보여 줍니다(`DEFAULT_OPTS.altLines`, 기본 2). 1등 줄에 핵심 사실이 있는 비율이 1등+후보 2개로 오릅니다: 개발 0.653→0.806, 테스트 0.722→0.944, 새 질문 1차 0.613→0.700, 새 질문 2차 0.525→0.650. 모델·용량 변화 없음.
- **질문 종류 가점(`typeBonus`)**: 질문이 묻는 값(시각·기간·금액·이메일·주소 등)이 있는 줄에 점수를 주는 규칙. 개발 세트에서만 올라 **기본은 꺼 둠(0)**. 켜려면 `DEFAULT_OPTS.typeBonus`를 0.15~0.3으로.

### 측정 요약 (실제 모델, 같은 PC, 스레드 4)
| 세트 | 정답 문서 5위 안 | 정답 문서 순위(MRR) | 답 줄에 핵심 사실 포함 | 비고 |
|---|---|---|---|---|
| 개발 36 | 0.861 → 0.917 | 0.819 → 0.875 | 0.583 → 0.653 | 원인 분석에 쓴 질문(오염) |
| 테스트 36 | 0.917 → 1.000 | 0.884 → 0.926 | 0.694 → 0.722 | 일부 질문은 원인 분석에서 봄(오염) |
| 새 질문 1차 40 | 0.950 → 0.950 | 0.900 → 0.900 | 0.613 → 0.613 | 정답 문구에 '라벨+값'이 섞여 있어 값만 비교하면 약 0.81 |
| 새 질문 2차 40 | 0.750 → 0.775 | 0.658 → 0.683 | 0.525 → 0.525 | 일상어로 바꿔 물은 질문 29개 포함 |

- 한 번도 보지 않은 질문에서는 **퇴보 없음, 작은 개선(5위 안 +1건)** 수준입니다. 큰 개선은 아직 없습니다.
- 남은 병목: 문서에 없는 말로 물은 질문("아들 장가→자녀 결혼", "쌍둥이→출산", "시범→PoC")은 후보 단계에서 문서를 못 찾습니다. 규칙·동의어로는 한계가 있어 의미 기반 검색(임베딩 모델 사용)이 필요하지만, 용량이 늘어 보류했습니다.
- **시도했지만 채택하지 않은 것** (다시 시도하기 전에 참고):
  - 줄 선택 설정(`lineCross` 12→20, `lineChars` 120→200, `linePrior` 가산): 어느 세트에서도 수치가 변하지 않음.
  - 질문 종류 가점(`typeBonus`): 개발 세트만 오르고(0.625→0.708) 테스트·새 질문에서는 효과가 오차 범위.
  - 문서 재정렬 입력 늘리기(`crossChars` 100→180/280, `crossK` 10→16): 새 질문 1차 40개에서 정답 문서 5위 안이 최대 +1건(crossK 16), 질문당 시간 +23%. 둘을 함께 올린 설정은 평가 중 멈춰서 중단함(원인 미확인). 기본값 유지.
  - 문단 안 목록 항목을 줄 단위로 분리(`passageJoin` 줄바꿈): 새 질문 2차에서 1등 줄 0.525→0.500으로 오히려 하락, 나머지 세트는 동일. 기본(공백) 유지.
  - 추가 모델(소형 QA·두 번째 교차 인코더): 용량이 늘어나서 하지 않음. 조사 노트는 테스트 베드 `research/` 폴더.
- 평가 파일: `corpus/heldout-questions.json`, `corpus/heldout2-questions.json`, 하네스 `harness/eval-edge.mjs`(EXT_DIR, heldout/heldout2).
- **멈춤 방지**: Confluence 요청에 20초 제한, 문서 한 건이나 재정렬이 실패해도 검색은 계속, 본문을 전부 못 받으면 원인(로그인 필요 등)을 그대로 안내. 서비스 워커 프록시는 이 확장의 화면에서 온 `/rest/api/` 요청만, 20초·8MB 제한으로 처리.
- **보안**: 확장 페이지 CSP에 `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`, `frame-src 'none'`, 이미지는 확장 내부·data·blob만 허용. 주소를 바꾸면 이전 주소의 접근 권한을 거두고, 암호화 없는 `http://` 주소는 저장 때 경고. (외부 요청 자체는 주소가 사용자마다 달라 CSP `connect-src`로 막지 못합니다. 사내 배포본은 `optional_host_permissions`를 사내 위키 도메인으로 좁히세요.)
- **화면**: 설정에서 Confluence 연결을 맨 위로, 모델·방문기록은 "고급 설정"으로 접음. 저장 결과를 설정 화면에 표시하고 저장 후 검색 탭으로 이동. 결과 카드에 수정일과 "답변 출처" 표시, 검색 중·모델 준비 중 문구를 쉬운 말로 변경.

## 폴더 구성

```
edge-local-llm/
├─ manifest.json
├─ background.js      아이콘 클릭 → 대상 탭 기록 + app.html 열기
├─ app.html / app.js / style.css
├─ confluence.js      Confluence AI 검색 탭 (재정렬 모델 로드·검색·화면)
├─ csearch-core.js    검색 파이프라인 (질의 분석·CQL·2단계 후보·BM25·재정렬·핵심 답변 문장)
├─ content.js         대상 탭의 body.innerText 를 2000자로 잘라 반환
├─ docs/screenshots/  동작 단계별 화면
├─ wllama/
│  ├─ index.js        ← npm 패키지 @wllama/wllama@4.0.0 의 esm/index.js
│  ├─ wllama.wasm     ← 같은 패키지의 esm/wasm/wllama.wasm (약 10.8MB)
│  └─ LICENCE
└─ models/            (35MB 바이트 조각, 총 19개 · 약 600MB)
   ├─ KURE-Reranker-nano.Q8_0.gguf.001 ~ .005      재정렬(교차 인코더) 152MB — Confluence 검색 필수
   ├─ LFM2.5-350M-Q4_K_M.gguf.001 ~ .007           생성 219MB — AI 요약·페이지 질문 (선택)
   └─ LFM2.5-Embedding-350M-Q4_K_M.gguf.001 ~ .007 임베딩 219MB — 방문기록 검색 (선택)
```

---

## Confluence AI 검색 (기본 탭)

### 동작 방식
1. 질문 → **규칙 기반 키워드 추출**(조사·어미·서술어 제거 + 사무 용어 동의어) → CQL `text ~ "키워드*" OR …`
2. **2단계 후보**: 검색 1회로 200건(발췌 포함)을 받아 제목·발췌 BM25, 사본/초안 감점, **같은 제목 사본 묶기**로 1차 정렬 → 상위 20건만 본문 수집
3. 본문을 문단·**표 행 단위("헤더: 값")**로 나눠 BM25 + 신선도(올해/작년/구버전) 점수
4. **KURE-Reranker-nano**로 상위 10개 문서를 (질문, 제목+대표 문단) 쌍으로 재정렬
5. 상위 문서의 문장·표 행 12개를 다시 교차 인코더로 채점 → **핵심 답변(문서 원문 그대로) + 출처 링크**
   - 질문의 숫자("7천만원", "6년")가 표의 구간("2,000만원 초과 ~ 1억원 이하")에 들어가는 행은 코드가 직접 찾아 우선
6. (선택) "AI 요약도 생성" → 350M 모델 요약. 질문 반복·문서에 없는 숫자·수치 누락이면 숨김
- 화면은 Confluence 1차 결과를 약 0.25초 만에 먼저 보여 주고, 재정렬이 끝나면 순서를 바꾼다.
- Confluence 검색 중에는 방문기록 인덱싱을 잠시 멈춰 CPU를 양보한다.
- 시작 시에는 재정렬 모델만 로드(Edge 전체 메모리 약 0.9GB). 임베딩·생성 모델은 해당 기능을 처음 쓸 때 로드.

### 설정
설정 탭 → Confluence: 주소(예 `https://wiki.company.local`), 공간 키(선택), 개인 액세스 토큰(선택, 비우면 브라우저 로그인 세션), 재정렬 모델 파일명.
저장할 때 그 주소에 대한 접근 권한을 한 번 묻는다(`optional_host_permissions`).
- 직접 호출이 막히면 백그라운드 서비스 워커가 대신 호출한다(승인한 주소만).
- 테스트 베드에서 CORS/CORP 헤더가 없는 서버도 확장 페이지에서 직접 호출되는 것을 확인했다.
- **확인 필요:** 사내 SSO 쿠키가 확장의 요청에 실리는지는 실제 Confluence에서 확인해야 한다. 안 되면 PAT(개인 액세스 토큰)를 쓴다.

### 테스트 베드 실측 (F:/general/edge-local-llm-testbed)
- **가상 Confluence:** REST API, CQL 해석기, 색인 기반 검색을 갖춘 시뮬레이터. 한국어 300페이지(표 118, 첨부 98)를 넣었다.
- **규모 실험:** 1만 페이지 버전도 만들었다. 숫자만 바꾼 사본과 짜깁기 문서를 방해 문서로 추가한 최악 조건이다.
- **질문:** 정답이 있는 질문 72개. 36개(HR/IT/FIN)로 조정하고, **한 번도 보지 않은 36개(DEV/CS/GA)로 최종 측정**했다.
- **측정 조건:** 4스레드, 요청당 네트워크 지연 150ms, 캐시 없음.

| 구성 | 페이지 | 상위 5위 적중 | MRR | 핵심 사실 포함 | 시간 |
|---|---|---|---|---|---|
| 처음 구성 (키워드 BM25) | 300 | 0.750 | 0.609 | 0.306 | 0.9초 |
| **현재 기본값** | 300 | **0.917** | **0.884** | **0.694** | 4.5초 |
| 처음 구성 | 10,000 | 0.500 | 0.302 | 0.167 | 1.2초 |
| **현재 기본값** | 10,000 | **0.528** | **0.400** | **0.250** | 5.1초 |

시도했지만 채택하지 않은 것과 그 이유(모두 실측):

| 방법 | 결과 |
|---|---|
| 350M 모델이 CQL을 직접 생성 | 36/36이 문법 오류 |
| 350M 모델이 JSON 슬롯 채우기 | 잡음 키워드로 1만 페이지 MRR 0.27→0.14 |
| 350M 모델 동의어 확장 + RRF | 존재하지 않는 용어 생성, 이득 없음 |
| 형태소 분석기(garu-ko) 키워드 | 오차 범위 |
| 제목 임베딩 재정렬·제목 의미 색인 | 교차 인코더보다 나쁘고 느림 |
| 제목 전용 추가 검색 | 효과 없음 |
| 생성형 답변 | 원문 문장 추출(0.72)보다 사실 정확도 낮음(0.39) |

남은 한계:
- 1만 페이지급에서 서로 거의 같은 문서가 많으면 정확도가 크게 떨어진다. 공간 키로 범위를 좁히는 것이 가장 효과적이다.
- 첨부파일은 Confluence 검색 발췌만 쓴다. REST API가 추출 텍스트를 주지 않기 때문이다.
- 다음 단계 후보:
  - 사내 질문·정답 로그로 소형 모델을 미세조정(질의 확장 증류)
  - Confluence DC 10.2.14+에서 OpenSearch + Nori 한국어 분석기 사용(서버 쪽 한국어 검색 개선)

---

## (a) 외부 PC(인터넷 가능)에서 준비

### 1. wllama 번들 (npm 설치 없이 파일만 꺼냄)

```bash
mkdir wl && cd wl
npm pack @wllama/wllama@4.0.0          # wllama-wllama-4.0.0.tgz 생성
tar xzf wllama-wllama-4.0.0.tgz        # package/ 폴더로 풀림

cp package/esm/index.js       ../edge-local-llm/wllama/index.js
cp package/esm/wasm/wllama.wasm ../edge-local-llm/wllama/wllama.wasm
cp package/LICENCE            ../edge-local-llm/wllama/LICENCE
```

- `index.js`는 import 없이 혼자 돌아가는 ESM 번들이다. 워커 코드는 JS 안에, emscripten 글루 코드는 wasm 안에 들어 있다.
- **index.js와 wllama.wasm은 꼭 같은 버전에서 꺼낸다.** 버전이 다르면 `version_mismatch` 오류가 난다.
- `wasm-from-cdn.js`, `@wllama/wllama-compat`는 쓰지 않는다. app.js가 `setCompat(null)`로 CDN 경로를 끈다.
- npm이 없으면 브라우저로 `https://registry.npmjs.org/@wllama/wllama/-/wllama-4.0.0.tgz`를 받아 7-Zip으로 풀어도 된다.

### 2. 모델 받기 (모두 wllama 4.0.0 + Edge에서 로드·동작 확인함)

| 용도 | 파일 | 출처 | 비고 |
|---|---|---|---|
| Confluence 재정렬 (필수) | `KURE-Reranker-nano.Q8_0.gguf` (152MB) | `tykan/KURE-Reranker-nano-GGUF`의 F16을 받아 직접 양자화 | 한국어·영어 교차 인코더 149M, Apache-2.0. Q4_K_M은 WASM에서 오히려 느려서 Q8_0 권장 |
| 생성 (선택) | `LFM2.5-350M-Q4_K_M.gguf` (219MB) | `LiquidAI/LFM2.5-350M-GGUF` | 라이선스 LFM Open License v1.0 — 사내 사용 전 검토 |
| 임베딩 (선택) | `LFM2.5-Embedding-350M-Q4_K_M.gguf` (219MB) | `LiquidAI/LFM2.5-Embedding-350M-GGUF` | CLS pooling(GGUF에 기록됨 → auto), `query: `/`document: ` 접두어 |

```bash
# 재정렬 모델 양자화 (llama.cpp 릴리스의 llama-quantize 사용)
llama-quantize KURE-Reranker-nano.F16.gguf KURE-Reranker-nano.Q8_0.gguf Q8_0
```

- 받은 뒤 해시를 기록한다: `sha256sum *.gguf > SHA256SUMS.txt` (Windows: `Get-FileHash *.gguf -Algorithm SHA256`)

### 3. (권장) 외부 PC에서 미리 동작 확인

인터넷이 되는 PC의 Edge에서 이 폴더를 (c)처럼 로드해 모델 로드·검색이 되는지 먼저 본다. 사내망에서 원인을 찾는 것보다 훨씬 빠르다.

---

## (b) 50MB 단위로 분할해서 반입

### 0. 바이트 단순 분할 — 권장 (메일 첨부 반입용)

메일 한 통이 50MB이고 첨부는 base64로 약 33% 커지므로 **조각당 35MB**로 자른다.
LFM2.5-350M은 토큰 임베딩 텐서 하나가 55MB라서 아래 1번(gguf-split)으로는 50MB 이하가 안 된다(실측: 55MB 이하 기준은 모두 실패).
바이트 분할은 텐서와 무관하게 자를 수 있고, **app.js가 `.001`, `.002` … 조각을 직접 이어 붙여 로드**하므로 사내에서 합칠 필요가 없다.

```bash
# 외부 PC (Git Bash / Linux)
split -b 35M -d -a 3 --numeric-suffixes=1 LFM2.5-350M-Q4_K_M.gguf LFM2.5-350M-Q4_K_M.gguf.
split -b 35M -d -a 3 --numeric-suffixes=1 LFM2.5-Embedding-350M-Q4_K_M.gguf LFM2.5-Embedding-350M-Q4_K_M.gguf.
# → *.gguf.001 ~ .007 (모델당 7개, 마지막 조각 8.7MB)
sha256sum *.gguf.0* > SHA256SUMS-parts.txt
```

7-Zip을 쓰면: 파일 우클릭 → 7-Zip → **파일 분할…** → 35M (같은 `.001` 이름이 나온다).

- 조각을 `models/`에 그대로 넣고, 설정에는 **`.001`을 뺀 원래 이름**(예: `LFM2.5-350M-Q4_K_M.gguf`)을 입력한다.
- 메일 보안 필터가 `.gguf`/`.001` 확장자나 큰 바이너리를 막을 수 있다. 반입 절차는 보안 담당 부서 규정을 따를 것.
- 반입 개수: 모델 조각 19개(재정렬 5 + 생성 7 + 임베딩 7) + 확장 폴더(약 11MB) 1개 ≈ 메일 20통. Confluence 검색만 쓰면 재정렬 5개 + 확장 폴더 = 메일 6통.

### 1. llama-gguf-split 으로 분할 (텐서가 모두 작은 모델만)

llama.cpp 릴리스 바이너리에 `llama-gguf-split`이 들어 있다.

```bash
# 45MB 기준으로 분할 (텐서 단위로 자르므로 조각 크기는 기준보다 약간 클 수 있어 여유를 둠)
llama-gguf-split --split --split-max-size 45M LFM2.5-350M-Q4_K_M.gguf LFM2.5-350M-Q4_K_M
# → LFM2.5-350M-Q4_K_M-00001-of-0000N.gguf ...

llama-gguf-split --split --split-max-size 45M LFM2.5-Embedding-350M-Q4_K_M.gguf LFM2.5-Embedding-350M-Q4_K_M

ls -l *.gguf            # 모든 조각이 50MB 이하인지 확인
sha256sum *-of-*.gguf > SHA256SUMS-split.txt
```

- 조각 이름 끝은 반드시 `-00001-of-0000N.gguf` 형식이어야 한다. app.js가 첫 조각 이름에서 나머지 이름을 계산한다.
- **주의:** gguf-split은 텐서 하나를 쪼개지 못한다. 토큰 임베딩 텐서처럼 큰 텐서가 하나 있으면 그 조각만 50MB를 넘을 수 있다. 이때는 아래 2번 방법으로 그 조각만 다시 나누어 반입한 뒤, 사내망에서 원래대로 합쳐 `models/`에 넣는다(앱이 읽는 것은 gguf-split 조각이다).

### 2. 파일 단위 분할 (보조, 반입 경로용)

```powershell
# 외부 PC (PowerShell): 45MB 단위로 자르기
$src = "LFM2.5-350M-Q4_K_M-00001-of-00002.gguf"; $size = 45MB
$fs = [IO.File]::OpenRead($src); $buf = New-Object byte[] $size; $i = 0
while (($n = $fs.Read($buf, 0, $size)) -gt 0) {
  [IO.File]::WriteAllBytes(("{0}.part{1:D3}" -f $src, $i++), $buf[0..($n-1)])
}
$fs.Close()

# 사내 PC: 합치기
cmd /c copy /b "LFM2.5-350M-Q4_K_M-00001-of-00002.gguf.part*" "LFM2.5-350M-Q4_K_M-00001-of-00002.gguf"
Get-FileHash "LFM2.5-350M-Q4_K_M-00001-of-00002.gguf" -Algorithm SHA256   # 반입 전 해시와 비교
```

(7-Zip 분할 압축 `7z a -v45m model.7z model.gguf` 도 같은 목적으로 쓸 수 있다.)

### 3. 반입 목록

- 확장 폴더 전체 (`wllama/wllama.wasm`은 약 10.8MB라 그대로 반입 가능)
- `models/` 의 모든 gguf 조각
- `SHA256SUMS*.txt` — 사내에서 반드시 해시를 다시 확인한다

---

## (c) Edge에 로드

1. 사내 PC에 폴더를 둔다. 예: `C:\extensions\edge-local-llm\`. `models/`에 조각 파일을 모두 넣는다.
2. Edge 주소창에 `edge://extensions` 입력
3. 왼쪽 아래 **개발자 모드** 켜기
4. **압축 풀린 항목 로드** → `edge-local-llm` 폴더 선택
5. 툴바의 퍼즐 아이콘에서 확장을 고정한다
6. 아무 웹 페이지에서 아이콘 클릭 → `app.html` 탭이 열리고, 클릭한 탭이 "대상 탭"이 된다
7. 설정 탭에서 모델 파일명을 실제 첫 조각 이름으로 바꾸고 저장 → **모델 로드**
8. 임베딩 모델 로드가 끝나면 방문기록 인덱싱이 자동으로 시작된다(첫 회 수천 건이면 수 분 걸림)

- 그룹 정책으로 개발자 모드가 막혀 있으면 IT 부서에 `ExtensionInstallAllowlist`, `ExtensionInstallForcelist` 등록이나 개발자 모드 허용(`DeveloperToolsAvailability`, `ExtensionDeveloperModeSettings`)을 요청해야 한다.
- 코드를 고친 뒤에는 `edge://extensions`에서 새로고침(↻)하고 app.html 탭을 다시 연다.

### 사용법 요약

- **검색 탭:** 질문을 입력하면 (1) 대상 탭 본문(2000자)을 400자 조각으로 나눠 가장 비슷한 조각을, (2) 방문기록 중 코사인 유사도 상위 5건을 보여 준다. 결과를 클릭하면 새 탭에서 열린다. "생성 모델로 결과 요약"을 켜면 후보를 한국어로 정리한다.
- **현재 페이지에 대해 질문:** 대상 탭 본문을 컨텍스트로 넣고 한국어로 답한다. n_ctx 안에 들어가도록 토큰 수로 잘라 넣는다.
- **설정:** 모델 파일명, pooling, n_threads, n_ctx(최대 2048), max_tokens, 방문기록 기간(기본 30일)과 최대 건수(최대 5000), 생성 모델 사용 여부.
- 질의에는 `query: `, 문서에는 `document: ` 접두어를 붙여 임베딩한다.

---

## (d) 흔한 오류와 해결법

| 증상 | 원인 | 해결 |
|---|---|---|
| `Refused to compile or instantiate WebAssembly module` / `CompileError` | CSP에 `'wasm-unsafe-eval'` 없음 | manifest의 `extension_pages`가 `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'`인지 확인 후 확장 새로고침 |
| `Refused to load the script` (외부 URL) | CDN을 부르는 코드가 남아 있음 | `wasm-from-cdn.js`를 쓰지 말 것. app.js의 `setCompat(null)`이 있는지 확인 |
| `Refused to create a worker from 'blob:…'` | wllama 4.0.0은 Web Worker를 Blob URL로 만든다(`src/utils.ts createWorker`) | 이 manifest CSP로 Edge 158 headless에서 워커 생성, 4스레드 멀티스레드, 모델 로드가 정상 동작함을 확인했다. 그래도 오류가 나면 Edge를 업데이트하고, 회사 그룹 정책이 확장 CSP나 워커를 제한하는지 IT에 확인 |
| 생성 결과에 `request (N tokens) exceeds the available context size` | 모델의 학습 컨텍스트(n_ctx_train)가 설정 n_ctx보다 작음 | 앱이 실제 컨텍스트 크기에 맞춰 후보 수와 출력 상한을 줄인다. 그래도 나면 n_ctx를 늘리거나 질문을 줄임 |
| `모델 파일 없음: models/…` / `Failed to fetch` | 파일명 오타, 조각 누락, 대소문자 차이 | `models/` 안의 실제 파일명과 설정값 비교. 분할 모델은 `-00001-of-` 첫 조각 이름을 입력 |
| `version_mismatch` | index.js와 wllama.wasm 버전이 다름 | 같은 tgz에서 두 파일을 다시 복사 |
| `Failed to load model` | 파일 손상, 조각 누락, 미지원 아키텍처 | SHA256 비교. 외부 PC에서 같은 파일로 로드되는지 확인 |
| `WebAssembly runtime does not support SIMD / exception handling` | 오래된 Edge | Edge 업데이트 |
| 상단에 `crossOriginIsolated: 아니오` | COEP/COOP가 적용되지 않음 → SharedArrayBuffer 없음 → 단일 스레드 | manifest의 `cross_origin_embedder_policy`/`cross_origin_opener_policy` 확인, 확장 새로고침. 단일 스레드에서도 동작은 한다 |
| `Cannot access contents of the page` | activeTab 권한 만료(페이지 이동) 또는 `edge://` 같은 내부 페이지 | 대상 페이지에서 아이콘을 다시 클릭 |
| 첫 인덱싱이 매우 느림 | 5000건 × 임베딩 | 기간·최대 건수를 줄이고 임베딩 n_ctx를 256~512로. 이후에는 신규/제목이 바뀐 항목만 임베딩한다 |
| 답변 생성이 느림 | CPU 추론, 스레드 1개 | `crossOriginIsolated: 예`인지 확인, n_threads를 물리 코어 수 정도로. max_tokens를 128~256, n_ctx를 1024로 낮춤. 요약 토글을 끄면 임베딩 검색만 함 |
| 탭이 멈추거나 메모리 부족 | 두 모델 + KV 캐시 | n_ctx를 줄이고 생성 모델을 끈다. 다른 무거운 탭을 닫는다 |
| 답이 엉뚱함 | 350M 소형 모델의 한계 | 질문을 짧고 구체적으로. 페이지 질문은 본문 앞 2000자만 보므로 필요한 부분이 뒤에 있으면 찾지 못한다 |

## wllama 버전별 API 차이 (app.js 주석과 같은 내용)

- **v2.x:** `new Wllama({ 'single-thread/wllama.wasm', 'multi-thread/wllama.wasm' })`, `createCompletion(prompt, { nPredict, sampling, onNewToken })`, `createEmbedding(text)` → `number[]`
- **v3.x:** WebGPU 기본 활성화, OpenAI 호환 API 도입, compat 빌드 CDN 기본값
- **v4.0.0 (이 확장):** wasm 1개(`default`), `createChatCompletion({ messages, max_tokens, stream, onData, abortSignal })`, `createEmbedding({ input, encoding_format, embd_normalize })` → `{ data: [{ index, embedding }] }`, `tokenize()` → `number[]`, `n_gpu_layers: 0`이면 WebGPU 초기화 생략
