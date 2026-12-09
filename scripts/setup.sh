#!/usr/bin/env bash
# 인터넷이 되는 PC에서 한 번 실행: wllama(WASM)와 모델을 받아 확장 폴더를 완성한다.
#   ./scripts/setup.sh              # Confluence 검색용만 (KURE 재정렬 모델 152MB)
#   ./scripts/setup.sh --all        # + AI 요약/이 페이지(LFM 350M) + 방문기록 검색(임베딩) 모델
#   ./scripts/setup.sh --split      # 받은 모델을 35MB 조각(.001 …)으로 잘라 메일 반입용으로 만든다
# 필요: bash, curl, tar, sha256sum, python3 없음 가능. 재정렬 모델 양자화에는 llama.cpp 의 llama-quantize 가 필요하다.
#   LLAMA_QUANTIZE=/경로/llama-quantize ./scripts/setup.sh
set -euo pipefail
cd "$(dirname "$0")/.."

WITH_ALL=0; DO_SPLIT=0
for a in "$@"; do
  case "$a" in
    --all) WITH_ALL=1 ;;
    --split) DO_SPLIT=1 ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
    *) echo "알 수 없는 옵션: $a" >&2; exit 2 ;;
  esac
done

CACHE=".cache"; mkdir -p "$CACHE" models wllama
sha() { sha256sum "$1" | cut -d' ' -f1; }
need() { command -v "$1" >/dev/null 2>&1 || { echo "필요한 프로그램이 없습니다: $1" >&2; exit 1; }; }
need curl; need tar; need sha256sum

# download <url> <출력파일> <기대 sha256 또는 빈 문자열>
download() {
  local url="$1" out="$2" want="${3:-}"
  if [ -f "$out" ] && { [ -z "$want" ] || [ "$(sha "$out")" = "$want" ]; }; then echo "  이미 있음: $out"; return; fi
  echo "  받는 중: $url"
  curl -fL --retry 3 -o "$out.part" "$url"
  mv "$out.part" "$out"
  if [ -n "$want" ] && [ "$(sha "$out")" != "$want" ]; then
    echo "해시가 맞지 않습니다: $out" >&2; echo "  기대 $want" >&2; echo "  실제 $(sha "$out")" >&2; exit 1
  fi
}

echo "[1/3] wllama 4.0.0"
download "https://registry.npmjs.org/@wllama/wllama/-/wllama-4.0.0.tgz" "$CACHE/wllama-4.0.0.tgz" ""
tar xzf "$CACHE/wllama-4.0.0.tgz" -C "$CACHE"
cp "$CACHE/package/esm/index.js" wllama/index.js
cp "$CACHE/package/esm/wasm/wllama.wasm" wllama/wllama.wasm
cp "$CACHE/package/LICENCE" wllama/LICENCE
[ "$(sha wllama/index.js)" = "062c3fbaa266dea3ee991c699c176c21cf22e7199b0cac6481182b8708fc703b" ] || { echo "wllama/index.js 해시 불일치 (버전이 다른 파일입니다)" >&2; exit 1; }
[ "$(sha wllama/wllama.wasm)" = "b012436a101ede8c877f2d26644c3181429d4fb8da4fd90c356110d86bfd74a6" ] || { echo "wllama/wllama.wasm 해시 불일치" >&2; exit 1; }
echo "  wllama 확인 완료"

echo "[2/3] 재정렬 모델 (KURE-Reranker-nano, Confluence 검색에 필수)"
HF="https://huggingface.co"
F16="$CACHE/KURE-Reranker-nano.F16.gguf"
download "$HF/tykan/KURE-Reranker-nano-GGUF/resolve/main/KURE-Reranker-nano.F16.gguf" "$F16" "ab051c4c162047b8eb263809aa5fc0f320a30f1d1ae601074c8e2209d81c9b63"
Q8="models/KURE-Reranker-nano.Q8_0.gguf"
if [ ! -f "$Q8" ]; then
  QUANT="${LLAMA_QUANTIZE:-$(command -v llama-quantize || true)}"
  if [ -z "$QUANT" ]; then
    echo "llama-quantize 가 필요합니다. https://github.com/ggml-org/llama.cpp/releases 에서 받은 릴리스를 풀고" >&2
    echo "  LLAMA_QUANTIZE=/경로/llama-quantize ./scripts/setup.sh  로 다시 실행하세요." >&2
    exit 1
  fi
  "$QUANT" "$F16" "$Q8" Q8_0
fi
GOT=$(sha "$Q8"); WANT=$(awk '$2=="KURE-Reranker-nano.Q8_0.gguf"{print $1}' models/SHA256SUMS.txt)
if [ "$GOT" = "$WANT" ]; then echo "  Q8_0 해시 일치"; else
  echo "  주의: Q8_0 해시가 기록과 다릅니다. 양자화는 llama.cpp 버전에 따라 파일이 조금 달라질 수 있습니다." >&2
  echo "        기록은 llama.cpp build 13043 (commit 6606b17dd) 기준. 동작은 확장 화면의 '준비됨'으로 확인하세요." >&2
fi

if [ "$WITH_ALL" = 1 ]; then
  echo "[3/3] 선택 모델 (LFM2.5, 라이선스: LFM Open License v1.0 — 사내 사용 전 검토)"
  download "$HF/LiquidAI/LFM2.5-350M-GGUF/resolve/main/LFM2.5-350M-Q4_K_M.gguf" "models/LFM2.5-350M-Q4_K_M.gguf" "7e6f72643caafc9a68256686638c4d7916f2cec76d1df478d4c3ddcd95a6aed4"
  download "$HF/LiquidAI/LFM2.5-Embedding-350M-GGUF/resolve/main/LFM2.5-Embedding-350M-Q4_K_M.gguf" "models/LFM2.5-Embedding-350M-Q4_K_M.gguf" "4d7aa9dc6406a10fc3dec2c11f8f06781af063bf49211b8e4132e9b876d3f32a"
else
  echo "[3/3] 선택 모델은 건너뜀 (--all 로 받을 수 있습니다)"
fi

if [ "$DO_SPLIT" = 1 ]; then
  echo "35MB 조각으로 분할 (확장이 .001, .002 … 를 직접 이어 붙여 로드합니다)"
  for f in models/*.gguf; do
    [ -f "$f" ] || continue
    split -b 35M -d -a 3 --numeric-suffixes=1 "$f" "$f."
    rm "$f"
  done
  ( cd models && sha256sum *.gguf.0* > SHA256SUMS-parts.txt )
  echo "  조각 목록과 해시: models/SHA256SUMS-parts.txt"
fi

echo "완료. 다음: Edge 의 edge://extensions → 개발자 모드 → '압축 풀린 확장 로드' → 이 폴더를 선택"
