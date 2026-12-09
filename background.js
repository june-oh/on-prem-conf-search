// background.js — MV3 서비스 워커
// 모델은 여기서 로드하지 않는다(서비스 워커는 수시로 종료되기 때문). 하는 일:
//  1) 아이콘 클릭 → 지금 보고 있는 페이지 옆에 사이드 패널(app.html)을 연다 (Confluence 옆에 띄워 쓰는 용도)
//     사이드 패널을 지원하지 않는 환경이면 예전처럼 app.html 탭을 연다
//  2) 클릭한 탭을 "대상 탭"으로 기록 (activeTab 권한이 이 탭에 임시로 부여됨 → '이 페이지' 탭에서 사용)
//  3) Confluence 프록시 (아래)

const APP_PATH = 'app.html';

chrome.action.onClicked.addListener((tab) => {
  // sidePanel.open 은 사용자 클릭에 바로 이어서 호출해야 하므로 await 전에 먼저 부른다
  if (chrome.sidePanel?.open && typeof tab?.windowId === 'number') {
    chrome.sidePanel.open({ windowId: tab.windowId }).catch((e) => {
      console.warn('사이드 패널을 열 수 없어 탭으로 엽니다:', e);
      openAppTab();
    });
  } else {
    openAppTab();
  }
  rememberTarget(tab);
});

async function rememberTarget(tab) {
  const appUrl = chrome.runtime.getURL(APP_PATH);
  if (tab && typeof tab.id === 'number' && !(tab.url || '').startsWith(appUrl)) {
    await chrome.storage.session.set({
      targetTab: { id: tab.id, title: tab.title || '', url: tab.url || '', at: Date.now() },
    });
  }
}

async function openAppTab() {
  const appUrl = chrome.runtime.getURL(APP_PATH);
  // 이미 열린 app.html 탭이 있으면 그 탭으로 (getContexts: Chrome/Edge 116+, tabs 권한 불필요)
  try {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [appUrl] });
    const ctx = contexts.find((c) => typeof c.tabId === 'number' && c.tabId >= 0);
    if (ctx) {
      await chrome.tabs.update(ctx.tabId, { active: true });
      if (typeof ctx.windowId === 'number' && ctx.windowId >= 0) await chrome.windows.update(ctx.windowId, { focused: true });
      return;
    }
  } catch (e) {
    console.warn('getContexts 실패, 새 탭을 엽니다:', e);
  }
  await chrome.tabs.create({ url: appUrl });
}

// [Confluence 프록시] 확장 페이지에서 직접 fetch가 막히는 환경 대비용.
// (테스트 베드에서는 CORS/CORP 헤더 없는 서버도 직접 fetch가 됐지만, 사내 프록시·정책에 따라 다를 수 있다)
// 허용한 Confluence 주소(optional_host_permissions 로 사용자가 승인한 곳)만 대신 호출한다.
const PROXY_TIMEOUT_MS = 20000;
const PROXY_MAX_BYTES = 8 * 1024 * 1024; // 문서 본문 하나가 이보다 클 일은 없다
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== 'confluenceFetch' || sender.id !== chrome.runtime.id) return;
  // 이 확장의 화면(app.html)에서 온 요청만, Confluence REST 경로만 대신 호출한다
  if (!(sender.url || '').startsWith(chrome.runtime.getURL(APP_PATH))) { sendResponse({ ok: false, status: 0, error: '허용되지 않은 요청' }); return; }
  (async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), PROXY_TIMEOUT_MS);
    try {
      const target = new URL(msg.url);
      if (!/\/rest\/api\//.test(target.pathname)) { sendResponse({ ok: false, status: 0, error: '허용되지 않은 경로' }); return; }
      const origin = target.origin + '/*';
      if (!(await chrome.permissions.contains({ origins: [origin] }))) {
        sendResponse({ ok: false, status: 0, error: `권한 없음: ${origin}` });
        return;
      }
      const headers = {};
      for (const k of ['Accept', 'Authorization']) if (msg.headers?.[k]) headers[k] = msg.headers[k];
      const res = await fetch(msg.url, { credentials: 'include', headers, signal: ctrl.signal });
      if (Number(res.headers.get('content-length')) > PROXY_MAX_BYTES) { sendResponse({ ok: false, status: res.status, error: '응답이 너무 큽니다' }); return; }
      const body = await res.text();
      if (body.length > PROXY_MAX_BYTES) { sendResponse({ ok: false, status: res.status, error: '응답이 너무 큽니다' }); return; }
      sendResponse({ ok: res.ok, status: res.status, body });
    } catch (e) {
      sendResponse({ ok: false, status: 0, error: ctrl.signal.aborted ? `응답 시간 초과 (${PROXY_TIMEOUT_MS / 1000}초)` : String(e) });
    } finally { clearTimeout(timer); }
  })();
  return true;
});
