# on-prem-conf-search (리트리버)

사내 **Confluence 옆 패널**에서 질문하면, 답이 적힌 **문장을 문서 원문 그대로** 찾아 출처와 함께 보여 주는 Edge 확장입니다.
AI 모델은 **이 PC의 CPU에서만** 돌고(WASM), 외부 API·클라우드·텔레메트리가 없습니다. 네트워크는 사내 Confluence 주소로만 나갑니다.

- 지어내지 않고 **원문 문장을 인용**합니다. 틀릴 수 있으니 출처 링크와 "다른 후보 줄"로 확인하게 만들었습니다.
- Confluence **Server/Data Center**용입니다(CQL 검색 + 로그인 쿠키 또는 개인 액세스 토큰). Cloud 인증은 아직 지원하지 않습니다.
- 모델 파일은 저장소에 없습니다. 아래 **빠른 시작**의 스크립트가 받아 줍니다.

> 현재 상태: 가상 Confluence(한국어 문서 300건)로만 검증했습니다. 실제 사내 문서로는 아직 돌려 보지 않았습니다. 수치와 한계는 [평가 요약](#평가-요약)을 보세요.

## 요구 사항

| 항목 | 내용 |
|---|---|
| 브라우저 | Microsoft Edge 116 이상(옆 패널 지원), Chromium 계열 |
| PC | 메모리 8GB 이상(16GB 권장), CPU만 사용. Confluence 검색만 쓰면 브라우저 전체 약 0.9GB |
| Confluence | Server/Data Center. 토큰(PAT)을 쓰려면 7.9 이상 |
| 설치 PC | 압축 풀린 확장을 로드할 수 있어야 합니다(사내 정책에 따라 관리자 배포가 필요할 수 있음) |
| 준비 PC | 인터넷이 되는 PC에서 한 번 실행(모델·wllama 다운로드). `curl`, `tar`, `sha256sum` 또는 PowerShell, 그리고 llama.cpp의 `llama-quantize` |

## 빠른 시작

### 1. 클론하고 모델 받기 (인터넷이 되는 PC)

```bash
git clone https://github.com/june-oh/on-prem-conf-search.git
cd on-prem-conf-search
```

재정렬 모델은 공개된 파일이 **F16(299MB)뿐이라 Q8_0(152MB)으로 직접 양자화**해야 합니다. [llama.cpp 릴리스](https://github.com/ggml-org/llama.cpp/releases)를 풀어 `llama-quantize` 경로를 지정하세요.

```bash
# Linux / macOS / Git Bash
LLAMA_QUANTIZE=/경로/llama-quantize ./scripts/setup.sh            # Confluence 검색만
LLAMA_QUANTIZE=/경로/llama-quantize ./scripts/setup.sh --all      # + AI 요약·이 페이지·방문기록
```
```powershell
# Windows PowerShell
.\scripts\setup.ps1 -LlamaQuantize C:\경로\llama-quantize.exe        # Confluence 검색만
.\scripts\setup.ps1 -LlamaQuantize C:\경로\llama-quantize.exe -All   # 전부
```

스크립트가 하는 일: ① wllama 4.0.0을 npm 레지스트리에서 받아 해시 확인 ② KURE F16을 받아 해시 확인 후 Q8_0 양자화 ③ (`--all`이면) LFM 모델 두 개를 받아 해시 확인. 해시는 `scripts/`와 `models/SHA256SUMS.txt`에 적혀 있습니다.

> Q8_0은 llama.cpp 버전에 따라 파일이 조금 달라질 수 있어 해시가 안 맞으면 경고만 합니다(기록은 build 13043, commit 6606b17dd 기준). 동작 여부는 확장 화면의 "준비됨"으로 확인하세요.

### 2. Edge에 로드

1. `edge://extensions` → **개발자 모드** 켜기 → **압축 풀린 확장 로드** → 이 폴더(`manifest.json`이 있는 곳) 선택.
2. 툴바의 퍼즐 아이콘에서 **리트리버**를 고정합니다.
3. Confluence 페이지를 연 상태에서 아이콘을 누르면 오른쪽에 패널이 열립니다.

### 3. 처음 설정 (1분)

패널의 **설정** 탭에서 **Confluence 주소**(예: `https://wiki.company.local`)를 넣고 **저장하고 검색 시작**을 누르면, Edge가 그 주소에 대한 접근 허용을 한 번 묻습니다. 허용하면 검색 화면으로 돌아옵니다.

- 그 브라우저(프로필)에서 Confluence에 **로그인되어 있으면** 로그인 세션으로 검색합니다.
- 로그인 세션이 없는 프로필에서는 **개인 액세스 토큰**을 넣으세요([아래](#프로필이-여러-개일-때)).

## 모델

| 용도 | 파일 | 크기 | 받는 곳 | 라이선스 |
|---|---|---|---|---|
| Confluence 재정렬 (**필수**) | `KURE-Reranker-nano.Q8_0.gguf` | 152MB | [tykan/KURE-Reranker-nano-GGUF](https://huggingface.co/tykan/KURE-Reranker-nano-GGUF) F16을 양자화 | Apache-2.0 |
| AI 요약·이 페이지 질문 (선택) | `LFM2.5-350M-Q4_K_M.gguf` | 219MB | [LiquidAI/LFM2.5-350M-GGUF](https://huggingface.co/LiquidAI/LFM2.5-350M-GGUF) | LFM Open License v1.0 |
| 방문기록 검색 (선택) | `LFM2.5-Embedding-350M-Q4_K_M.gguf` | 219MB | [LiquidAI/LFM2.5-Embedding-350M-GGUF](https://huggingface.co/LiquidAI/LFM2.5-Embedding-350M-GGUF) | LFM Open License v1.0 |

- **Confluence 검색만 쓰면 KURE 하나(152MB)면 충분합니다.** 선택 모델 두 개는 해당 기능을 처음 쓸 때만 로드됩니다.
- LFM 라이선스는 사내 사용 전에 직접 확인하세요. 자세한 내용은 [THIRD_PARTY.md](THIRD_PARTY.md).
- 모델 파일명을 바꿨다면 설정 탭의 **재정렬 모델 파일명**(고급 설정에서는 생성·임베딩 모델명)도 맞춰야 합니다.

## 사내망(인터넷 없음)으로 반입하기

메일 한 통 한도(예: 50MB)에 맞추려면 **35MB 조각**으로 자릅니다(base64 오버헤드 때문). 확장이 `.001`, `.002` … 조각을 직접 이어 붙여 로드하므로 사내에서 합칠 필요가 없습니다.

```bash
./scripts/setup.sh --all --split      # 또는 PowerShell: .\scripts\setup.ps1 -All -Split
# models/*.gguf.001 … 과 models/SHA256SUMS-parts.txt 가 만들어집니다
```

- 반입 개수: Confluence 검색만 = 재정렬 5조각 + 확장 폴더(약 11MB, `wllama` 포함) ≈ **메일 6통**. 전부 = 조각 19개 + 폴더 ≈ 메일 20통.
- 사내에서 받은 뒤 `models/SHA256SUMS-parts.txt`와 대조해 손상을 확인하세요.
- 조각을 `models/`에 넣고 설정에는 **`.001`을 뺀 원래 이름**(예: `KURE-Reranker-nano.Q8_0.gguf`)을 그대로 둡니다.
- 메일 보안 필터가 `.gguf`/`.001` 같은 확장자를 막을 수 있습니다. 반입 절차는 보안 담당 부서 규정을 따르세요.
- 폴더를 로컬 디스크에 두고 로드하세요(네트워크 드라이브는 로드가 막히거나 느릴 수 있습니다).

## 프로필이 여러 개일 때

확장 설치, 설정값, Confluence 로그인 세션, 방문기록 색인은 **Edge 프로필마다 따로**입니다. 예를 들어 메일은 프로필1, Confluence는 프로필2에서 열린다면:

1. 쓰려는 **모든 프로필에 같은 폴더를 로드**하면 코드와 모델 파일은 디스크에 하나만 있습니다(메모리는 프로필마다 따로 씁니다).
2. 로그인 세션이 없는 프로필에는 **개인 액세스 토큰(PAT)** 을 설정 탭에 붙여 넣으면 로그인 없이 검색됩니다. 아래 발급 방법을 보세요.
3. 설정(주소·공간 키·용어집)은 프로필마다 한 번씩 입력해야 합니다.

**토큰 발급 (Confluence Server/DC 7.9+)**: Confluence 로그인 → 프로필 사진 → **설정** → **개인 액세스 토큰** → **토큰 만들기** → 이름과 만료 기간을 정하고 생성 → **화면을 닫기 전에 복사**. 메뉴가 없으면 버전이 낮거나 관리자가 기능을 꺼 둔 것입니다.

> 토큰은 만든 사람의 권한을 그대로 갖고, 이 PC의 확장 저장소에 **평문으로** 저장됩니다. 공용 PC에서는 쓰지 말고 만료 기간을 짧게 잡으세요. 유출되면 같은 화면에서 폐기하면 바로 무효가 됩니다.
> 토큰으로 접속할 때 사내 SSO를 건너뛰는지는 실제 환경에서 확인하지 못했습니다(가상 서버로만 시험).

## 사용 요령

- 핵심 명사를 넣어 묻습니다("출장비 정산 기한"). 숫자는 그대로 씁니다("7천만원 구매", "입사 6년차").
- "올해", "작년", "최근 바뀐"을 넣으면 해당 연도 문서나 최신 개정판을 우선합니다.
- 비슷한 문서가 많으면 설정의 **검색할 공간 키**(`HR,IT`)로 좁히세요.
- **답이 이상하면** 핵심 답변 아래 **다른 후보 줄 보기**를 펼치고, 결과 카드의 출처·수정일을 확인하세요.
- 문서가 쓰는 말과 사람들이 묻는 말이 다르면("아들 장가" ↔ "자녀 결혼") 설정의 **사내 용어집**에 한 줄에 같은 뜻의 말을 쉼표로 적어 두세요.
- 결과가 0건이면 다른 말로 묻거나 공간 키를 확인하고, 용어집 안내 버튼을 쓰세요.

## 평가 요약

가상 Confluence(한국어 문서 300건, 표·첨부 포함)에서 실제 모델로 잰 값입니다(스레드 4, 질문당 약 4~5초). **실제 사내 문서에서는 다를 수 있습니다.**

| 질문 세트 | 정답 문서 5위 안 | 답 줄에 핵심 사실 포함 (1등 줄) | 1등 + 후보 줄 2개 |
|---|---|---|---|
| 처음 보는 질문 1차 (40) | 0.950 | 0.613 | 0.700 |
| 처음 보는 질문 2차 (40, 일상어 질문 29) | 0.775 | 0.525 | 0.650 |

- 핵심 한계: 문서에 없는 말로 묻는 질문은 후보 단계에서 문서를 못 찾습니다. 용어집으로 보완하지만 사내 용어를 채워야 효과가 납니다.
- 개선 과정, 채택하지 않은 시도, 조사 노트는 [docs/GUIDE.md](docs/GUIDE.md)와 [docs/](docs/)를 보세요.

## 문제 해결

| 증상 | 해결 |
|---|---|
| "로그인/권한 필요" | 같은 프로필에서 Confluence에 로그인하거나 토큰을 설정합니다. 함께 뜨는 **로그인 페이지 열기** 링크를 쓰세요. |
| "접근 권한이 없습니다" | 설정 탭에서 **저장하고 검색 시작**을 다시 누르고, Edge가 묻는 접근을 **허용**합니다. |
| "응답이 20초 안에 오지 않았습니다" | 사내망(VPN) 연결과 주소를 확인합니다. |
| 상태 줄이 계속 "준비 중" / "모델 파일 없음" | `models/`에 모델이 있는지, 설정의 파일명이 맞는지 확인합니다. `.001` 조각이면 `.001`을 뺀 이름을 씁니다. |
| 확장이 로드되지 않음 | `wllama/index.js`와 `wllama/wllama.wasm`이 있는지(setup 스크립트 실행 여부) 확인합니다. |
| 한 번에 아무 결과도 없음 | 키워드를 바꾸거나 용어집을 채웁니다. |

## 폴더 구성

```
manifest.json  background.js  content.js   확장 본체 (MV3, 옆 패널)
app.html  app.js  confluence.js  ui.js  style.css   화면과 Confluence 탭
csearch-core.js                            검색 파이프라인(질문→CQL→후보→재정렬→원문 줄)
wllama/                                    wllama 4.0.0 (setup 스크립트가 받음, git 제외)
models/                                    모델 (setup 스크립트가 받음, git 제외) + SHA256SUMS.txt
scripts/setup.sh  scripts/setup.ps1        다운로드·해시 확인·양자화·분할
docs/                                      사용설명서(HTML·PDF), 쇼케이스, 상세 가이드(GUIDE.md)
```

동작 원리: 질문 → 규칙 기반 키워드·동의어 → CQL 1회로 후보 200건(발췌) → 1차 정렬로 20건 본문 수집 → 문단·표 행 분리 → KURE 재정렬(상위 문서 10개) → 줄 12개를 같은 모델로 채점해 답 줄 선택. 생성은 하지 않습니다(AI 요약은 선택 기능).

## 보안·개인정보

- 확장은 요청한 Confluence 주소로만 통신하고, 문서 본문은 이 PC 안에서만 처리합니다. 외부 CDN·폰트·텔레메트리를 쓰지 않습니다(CSP로 스크립트·프레임·폼도 제한).
- `http://` 주소는 저장할 때 경고합니다(문서와 토큰이 암호화 없이 오감).
- 방문기록 색인은 이 PC의 브라우저 저장소(IndexedDB)에만 저장됩니다.
- 사내 배포 시 `manifest.json`의 `optional_host_permissions`(현재 모든 https/http)를 사내 위키 도메인으로 좁히는 것을 권합니다.

## 라이선스

코드 라이선스는 아직 정하지 않았습니다. 제3자 구성요소는 [THIRD_PARTY.md](THIRD_PARTY.md)를 보세요.

## 개발·시험

가상 Confluence 서버, 평가 질문 80개(보지 않은 질문 두 묶음 포함), 단위·화면·정확도 시험이 [`tests/`](tests/README.md)에 있습니다.
