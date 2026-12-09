# 제3자 구성요소와 라이선스

이 저장소의 코드는 아래 구성요소를 **내려받아** 사용합니다. 파일 자체는 저장소에 포함하지 않습니다(`scripts/setup.*`가 받습니다).

| 구성요소 | 용도 | 라이선스 | 출처 |
|---|---|---|---|
| wllama 4.0.0 | llama.cpp WASM 실행기 | MIT | https://www.npmjs.com/package/@wllama/wllama |
| KURE-Reranker-nano (nlpai-lab) | 한국어 재정렬 교차 인코더 (Confluence 검색에 필수) | Apache-2.0 | https://huggingface.co/nlpai-lab/KURE-Reranker-nano |
| KURE-Reranker-nano GGUF F16 (tykan) | 위 모델의 GGUF 변환본(받아서 Q8_0으로 양자화) | Apache-2.0 | https://huggingface.co/tykan/KURE-Reranker-nano-GGUF |
| LFM2.5-350M (Liquid AI) | AI 요약·이 페이지 질문 (선택) | LFM Open License v1.0 | https://huggingface.co/LiquidAI/LFM2.5-350M-GGUF |
| LFM2.5-Embedding-350M (Liquid AI) | 방문기록 검색 (선택) | LFM Open License v1.0 | https://huggingface.co/LiquidAI/LFM2.5-Embedding-350M-GGUF |

- LFM 모델의 라이선스는 사용 규모·상업 이용에 조건이 있을 수 있습니다. **사내 사용 전에 모델 저장소의 LICENSE를 직접 확인하세요.** Confluence 검색만 쓰면 이 두 모델은 받지 않아도 됩니다.
- 이 저장소 자체의 코드 라이선스는 아직 정하지 않았습니다.
