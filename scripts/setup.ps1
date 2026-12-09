# 인터넷이 되는 Windows PC에서 한 번 실행: wllama(WASM)와 모델을 받아 확장 폴더를 완성한다.
#   .\scripts\setup.ps1              # Confluence 검색용만 (KURE 재정렬 모델 152MB)
#   .\scripts\setup.ps1 -All         # + AI 요약/이 페이지(LFM 350M) + 방문기록 검색(임베딩) 모델
#   .\scripts\setup.ps1 -Split       # 받은 모델을 35MB 조각(.001 …)으로 잘라 메일 반입용으로 만든다
# 재정렬 모델 양자화에는 llama.cpp 의 llama-quantize.exe 가 필요하다:
#   .\scripts\setup.ps1 -LlamaQuantize C:\경로\llama-quantize.exe
param([switch]$All, [switch]$Split, [string]$LlamaQuantize = '')
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest 가 큰 파일에서 느려지는 것을 막는다
Set-Location (Join-Path $PSScriptRoot '..')
$cache = '.cache'
New-Item -ItemType Directory -Force $cache, 'models', 'wllama' | Out-Null

function Get-Sha([string]$p) { (Get-FileHash $p -Algorithm SHA256).Hash.ToLower() }
function Get-Verified([string]$url, [string]$out, [string]$want = '') {
  if ((Test-Path $out) -and ((-not $want) -or ((Get-Sha $out) -eq $want))) { Write-Host "  이미 있음: $out"; return }
  Write-Host "  받는 중: $url"
  Invoke-WebRequest -Uri $url -OutFile "$out.part"
  Move-Item -Force "$out.part" $out
  if ($want -and ((Get-Sha $out) -ne $want)) { throw "해시가 맞지 않습니다: $out (기대 $want, 실제 $(Get-Sha $out))" }
}

Write-Host '[1/3] wllama 4.0.0'
Get-Verified 'https://registry.npmjs.org/@wllama/wllama/-/wllama-4.0.0.tgz' "$cache\wllama-4.0.0.tgz"
tar xzf "$cache\wllama-4.0.0.tgz" -C $cache          # Windows 10 이상 기본 tar.exe
Copy-Item -Force "$cache\package\esm\index.js" 'wllama\index.js'
Copy-Item -Force "$cache\package\esm\wasm\wllama.wasm" 'wllama\wllama.wasm'
Copy-Item -Force "$cache\package\LICENCE" 'wllama\LICENCE'
if ((Get-Sha 'wllama\index.js') -ne '062c3fbaa266dea3ee991c699c176c21cf22e7199b0cac6481182b8708fc703b') { throw 'wllama\index.js 해시 불일치 (버전이 다른 파일입니다)' }
if ((Get-Sha 'wllama\wllama.wasm') -ne 'b012436a101ede8c877f2d26644c3181429d4fb8da4fd90c356110d86bfd74a6') { throw 'wllama\wllama.wasm 해시 불일치' }
Write-Host '  wllama 확인 완료'

Write-Host '[2/3] 재정렬 모델 (KURE-Reranker-nano, Confluence 검색에 필수)'
$hf = 'https://huggingface.co'
$f16 = "$cache\KURE-Reranker-nano.F16.gguf"
Get-Verified "$hf/tykan/KURE-Reranker-nano-GGUF/resolve/main/KURE-Reranker-nano.F16.gguf" $f16 'ab051c4c162047b8eb263809aa5fc0f320a30f1d1ae601074c8e2209d81c9b63'
$q8 = 'models\KURE-Reranker-nano.Q8_0.gguf'
if (-not (Test-Path $q8)) {
  $quant = $LlamaQuantize
  if (-not $quant) { $c = Get-Command llama-quantize -ErrorAction SilentlyContinue; if ($c) { $quant = $c.Source } }
  if (-not $quant) { throw 'llama-quantize 가 필요합니다. https://github.com/ggml-org/llama.cpp/releases 의 Windows 릴리스를 풀고 -LlamaQuantize <경로> 로 다시 실행하세요.' }
  & $quant $f16 $q8 Q8_0
  if ($LASTEXITCODE -ne 0) { throw '양자화 실패' }
}
$want = (Select-String -Path 'models\SHA256SUMS.txt' -Pattern 'KURE-Reranker-nano.Q8_0.gguf').Line.Split(' ')[0]
if ((Get-Sha $q8) -eq $want) { Write-Host '  Q8_0 해시 일치' }
else { Write-Warning "Q8_0 해시가 기록과 다릅니다. 양자화는 llama.cpp 버전에 따라 파일이 조금 달라질 수 있습니다(기록: build 13043, commit 6606b17dd). 동작은 확장 화면의 '준비됨'으로 확인하세요." }

if ($All) {
  Write-Host '[3/3] 선택 모델 (LFM2.5, 라이선스: LFM Open License v1.0 — 사내 사용 전 검토)'
  Get-Verified "$hf/LiquidAI/LFM2.5-350M-GGUF/resolve/main/LFM2.5-350M-Q4_K_M.gguf" 'models\LFM2.5-350M-Q4_K_M.gguf' '7e6f72643caafc9a68256686638c4d7916f2cec76d1df478d4c3ddcd95a6aed4'
  Get-Verified "$hf/LiquidAI/LFM2.5-Embedding-350M-GGUF/resolve/main/LFM2.5-Embedding-350M-Q4_K_M.gguf" 'models\LFM2.5-Embedding-350M-Q4_K_M.gguf' '4d7aa9dc6406a10fc3dec2c11f8f06781af063bf49211b8e4132e9b876d3f32a'
} else { Write-Host '[3/3] 선택 모델은 건너뜀 (-All 로 받을 수 있습니다)' }

if ($Split) {
  Write-Host '35MB 조각으로 분할 (확장이 .001, .002 … 를 직접 이어 붙여 로드합니다)'
  $size = 35MB
  foreach ($f in Get-ChildItem models -Filter *.gguf) {
    $in = [IO.File]::OpenRead($f.FullName); $buf = New-Object byte[] $size; $i = 1
    while (($n = $in.Read($buf, 0, $size)) -gt 0) {
      $chunk = New-Object byte[] $n; [Array]::Copy($buf, $chunk, $n)
      [IO.File]::WriteAllBytes(('{0}.{1:D3}' -f $f.FullName, $i++), $chunk)
    }
    $in.Close(); Remove-Item $f.FullName
  }
  Get-ChildItem models -Filter '*.gguf.0*' | ForEach-Object { "$((Get-Sha $_.FullName))  $($_.Name)" } | Set-Content 'models\SHA256SUMS-parts.txt'
  Write-Host '  조각 목록과 해시: models\SHA256SUMS-parts.txt'
}
Write-Host '완료. 다음: Edge 의 edge://extensions → 개발자 모드 → 압축 풀린 확장 로드 → 이 폴더를 선택'
