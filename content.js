// content.js — chrome.scripting.executeScript({ files: ['content.js'] }) 로 대상 탭에 주입된다.
// 마지막으로 평가된 표현식의 값이 executeScript 결과(result)로 app.js에 전달된다.
// 상주형 content_scripts 가 아니므로 manifest 에 등록하지 않는다(activeTab 으로 필요할 때만 주입).
(() => {
  const MAX_CHARS = 2000;
  const raw = (document.body && document.body.innerText) || '';
  const clean = raw
    .replace(/ /g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
  return {
    title: document.title || '',
    url: location.href,
    text: clean.slice(0, MAX_CHARS),
    totalLength: clean.length,
    truncated: clean.length > MAX_CHARS,
  };
})();
