# 시험용으로 띄운 Edge(임시 프로필 retriever-test-*)만 종료하고 임시 폴더를 지운다 (다른 Edge 창은 건드리지 않음)
for ($i = 0; $i -lt 3; $i++) {
  Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*retriever-test-*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep 2
}
Get-ChildItem $env:TEMP -Directory -Filter 'retriever-test-*' -ErrorAction SilentlyContinue | ForEach-Object { Remove-Item -Recurse -Force $_.FullName -ErrorAction SilentlyContinue }
# 확장 복사본 안의 models/·wllama/ 는 저장소로 연결된 junction 이다. 재귀 삭제하면 원본 모델까지 지워질 수 있으므로 연결만 먼저 끊는다.
Get-ChildItem $env:TEMP -Directory -Filter 'retriever-ext-*' -ErrorAction SilentlyContinue | ForEach-Object {
  foreach ($j in 'models', 'wllama') {
    $p = Join-Path $_.FullName $j
    if (Test-Path $p) { [System.IO.Directory]::Delete($p) }   # 비재귀: junction 링크만 제거
  }
  Remove-Item -Recurse -Force $_.FullName -ErrorAction SilentlyContinue
}
