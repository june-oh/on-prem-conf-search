// ui.js — 화면 보조: 모델 상태 한 줄 요약, 사이드 패널일 때 "새 탭으로" 버튼
// (모델·검색 로직은 app.js / confluence.js 가 담당하고, 여기서는 표시만 다룬다)

const $ = (id) => document.getElementById(id);

document.addEventListener('DOMContentLoaded', async () => {
  // 1) 사이드 패널에서 열렸는지 판별: 탭이면 chrome.tabs.getCurrent()가 탭 객체를, 패널이면 undefined를 준다
  let inTab = false;
  try { inTab = !!(await chrome.tabs.getCurrent()); } catch {}
  document.body.classList.toggle('is-panel', !inTab);
  const openTab = $('open-tab');
  if (!inTab && openTab) {
    openTab.classList.remove('hidden');
    openTab.addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('app.html') }));
  }

  // 2) 모델 상태 요약: 상세 칸의 문구를 지켜보다가 한 줄로 정리
  const ids = ['rr-status', 'gen-status', 'emb-status'];
  const summarize = () => {
    const rr = $('rr-status')?.textContent || '';
    const gen = $('gen-status')?.textContent || '';
    const emb = $('emb-status')?.textContent || '';
    const loading = /읽는 중|로드 중|초기화/.test(rr + gen + emb);
    let state = 'wait', text = '검색 모델 준비 중…';
    if (/준비됨/.test(rr)) { state = 'ok'; text = '검색 준비됨'; }
    else if (/실패/.test(rr)) { state = 'warn'; text = '재정렬 모델 없음 · 기본 검색만 사용'; }
    const extra = [];
    if (/준비됨/.test(gen)) extra.push('요약 가능');
    if (/준비됨/.test(emb)) extra.push('방문기록 검색 가능');
    if (state === 'ok' && loading) extra.push('다른 모델 로드 중');
    $('sys-summary').textContent = extra.length ? `${text} · ${extra.join(' · ')}` : text;
    $('sys-dot').dataset.state = loading && state !== 'ok' ? 'busy' : state;
  };
  const mo = new MutationObserver(summarize);
  for (const id of ids) { const el = $(id); if (el) mo.observe(el, { childList: true, characterData: true, subtree: true }); }
  summarize();

  // 3) 오류가 나면 상태 카드 상세를 펼쳐 원인(진행 막대·파일명)을 바로 보이게
  const err = $('error-box');
  if (err) new MutationObserver(() => { if (!err.classList.contains('hidden')) $('model-status').open = true; }).observe(err, { attributes: true, attributeFilter: ['class'] });
});
