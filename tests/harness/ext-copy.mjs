// 저장소 루트의 확장을 임시 폴더에 복사해 시험용으로 만든다 (저장소는 건드리지 않음).
//  - 헤드리스 Edge 는 권한 팝업을 누를 수 없으므로 가상 서버 포트를 host_permissions 로 미리 넣는다.
//  - models/ 와 wllama/ 는 복사하지 않고 연결(junction/symlink)한다. 먼저 scripts/setup 으로 받아 둘 것.
//  - eval=true 이면 평가 페이지(evalpage.html/js)를 함께 넣는다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPO, TESTS } from './paths.mjs';

export function makeExt({ ports = [8095, 8096, 8097], eval: withEval = false } = {}) {
  for (const need of ['wllama/index.js', 'wllama/wllama.wasm']) {
    if (!fs.existsSync(path.join(REPO, need))) throw new Error(`${need} 가 없습니다. 먼저 scripts/setup.sh(또는 setup.ps1)를 실행하세요.`);
  }
  if (!fs.readdirSync(path.join(REPO, 'models')).some((f) => /KURE-Reranker-nano\.Q8_0\.gguf/.test(f))) {
    throw new Error('models/ 에 KURE-Reranker-nano.Q8_0.gguf(또는 .001 조각)가 없습니다. 먼저 scripts/setup 을 실행하세요.');
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retriever-ext-'));
  for (const f of ['app.html', 'app.js', 'background.js', 'confluence.js', 'content.js', 'csearch-core.js', 'style.css', 'ui.js']) {
    fs.copyFileSync(path.join(REPO, f), path.join(dir, f));
  }
  fs.cpSync(path.join(REPO, 'icons'), path.join(dir, 'icons'), { recursive: true });
  for (const d of ['models', 'wllama']) fs.symlinkSync(path.join(REPO, d), path.join(dir, d), 'junction');
  const m = JSON.parse(fs.readFileSync(path.join(REPO, 'manifest.json'), 'utf8'));
  m.host_permissions = ports.map((p) => `http://127.0.0.1:${p}/*`);
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m, null, 2));
  if (withEval) for (const f of ['evalpage.html', 'evalpage.js']) fs.copyFileSync(path.join(TESTS, 'eval', f), path.join(dir, f));
  return dir.replace(/\\/g, '/');
}
