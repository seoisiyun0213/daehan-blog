/* ============================================================================
 * 블로그 딸깍 메이커 — 서비스 워커 (background.js)
 * ----------------------------------------------------------------------------
 * 확장 아이콘을 클릭하면 사이드 패널이 열리도록 설정만 합니다.
 * 글 발행/저장/클릭을 대신하는 코드는 어디에도 없습니다.
 * ========================================================================== */
'use strict';

function enableOpenPanelOnActionClick() {
  try {
    var result = chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    if (result && typeof result.catch === 'function') {
      result.catch(function () { /* 일부 브라우저 버전에서 미지원 시 무시 */ });
    }
  } catch (e) { /* ignore */ }
}

chrome.runtime.onInstalled.addListener(function () {
  enableOpenPanelOnActionClick();
});

chrome.runtime.onStartup.addListener(function () {
  enableOpenPanelOnActionClick();
});

enableOpenPanelOnActionClick();
