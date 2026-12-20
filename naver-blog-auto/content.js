/* ============================================================================
 * 블로그 딸깍 메이커 — 네이버 블로그 SmartEditor ONE 입력 도우미 (content.js)
 * ----------------------------------------------------------------------------
 * 동작 방식 (2025~2026년 SmartEditor ONE 구조 기준):
 *  - 글쓰기 화면(.se-main-container / .se-documentTitle)을 찾은 프레임만 응답합니다.
 *    (#mainFrame iframe 안이든, PostWriteForm.naver 최상위 페이지든 모두 대응)
 *  - 제목/본문 문단을 클릭한 뒤, 에디터가 포커스를 옮기는 숨겨진 같은 출처 iframe
 *    (body 가 contenteditable 인 Input Buffer)의 body 에 ClipboardEvent('paste') 를
 *    DataTransfer 와 함께 보냅니다. SmartEditor ONE은 이 paste 이벤트를 읽어
 *    내부 문서 모델(Store)에 반영하고 본문 컴포넌트를 다시 그립니다.
 *  - 반영 여부는 본문 컴포넌트의 텍스트를 읽어 원고와 대조해 확인합니다.
 *  - 실패하면 execCommand('insertText') 로 한 번 더 시도하고,
 *    그래도 실패하면 사이드 패널이 클립보드 복사 + Ctrl+V 안내로 전환합니다.
 *
 * ★ 안전 원칙: 이 스크립트는 발행/저장/임시저장 등 어떤 버튼도 찾거나 클릭하지 않습니다.
 *   클릭하는 대상은 오직 제목/본문 입력 영역(포커스 이동용)뿐입니다.
 * ========================================================================== */
(function () {
  'use strict';

  var GUARD = '__NAVER_BLOG_AUTO_CONTENT_V1__';
  if (window[GUARD]) return;
  window[GUARD] = true;

  var VERSION = '1.0.0';

  var TITLE_SELECTORS = [
    '.se-documentTitle .se-text-paragraph',
    '.se-component.se-documentTitle .se-text-paragraph',
    '[data-a11y-title="제목"] .se-text-paragraph',
    '.se-title-text .se-text-paragraph',
    '.se-title-text',
    '[data-a11y-title="제목"]',
    'div.se-module.se-title-text'
  ];

  var BODY_PARAGRAPH_SELECTORS = [
    '.se-component.se-text .se-text-paragraph',
    '.se-component-content .se-text-paragraph',
    '.se-main-container .se-text-paragraph',
    '.se-text-paragraph'
  ];

  var BODY_TARGET_FALLBACKS = [
    '.se-main-container .se-component.se-text',
    '.se-main-container .se-component:not(.se-documentTitle)',
    '.se-main-container .se-content',
    '.se-main-container',
    '.se-content'
  ];

  /* ---------------------------------------------------------------------------
   * 기본 유틸
   * ------------------------------------------------------------------------- */
  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function normalizeForCompare(s) {
    return String(s || '')
      .replace(/[\u200b-\u200d\ufeff]/g, '')
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function isVisible(el) {
    if (!el || !el.getClientRects) return false;
    try {
      var rects = el.getClientRects();
      if (!rects || !rects.length) return false;
      var view = el.ownerDocument && el.ownerDocument.defaultView;
      if (view && view.getComputedStyle) {
        var cs = view.getComputedStyle(el);
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  function queryVisible(doc, selectors) {
    if (!doc || !doc.querySelectorAll) return null;
    for (var i = 0; i < selectors.length; i++) {
      var nodes;
      try { nodes = doc.querySelectorAll(selectors[i]); } catch (e) { continue; }
      for (var j = 0; j < nodes.length; j++) {
        if (isVisible(nodes[j])) return nodes[j];
      }
    }
    return null;
  }

  function cleanText(el) {
    if (!el) return '';
    var copy;
    try { copy = el.cloneNode(true); } catch (e) { return ''; }
    try {
      var ph = copy.querySelectorAll('.se-placeholder');
      for (var i = 0; i < ph.length; i++) {
        if (ph[i].parentNode) ph[i].parentNode.removeChild(ph[i]);
      }
    } catch (e2) {}
    var txt = copy.textContent || '';
    return txt.replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\u00a0/g, ' ').trim();
  }

  /* ---------------------------------------------------------------------------
   * 에디터 DOM 읽기
   * ------------------------------------------------------------------------- */
  function findTitleElement(doc) {
    return queryVisible(doc || document, TITLE_SELECTORS);
  }

  function findBodyParagraphs(doc) {
    var d = doc || document;
    var out = [];
    for (var s = 0; s < BODY_PARAGRAPH_SELECTORS.length && out.length === 0; s++) {
      var nodes;
      try { nodes = d.querySelectorAll(BODY_PARAGRAPH_SELECTORS[s]); } catch (e) { continue; }
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i];
        if (el.closest && el.closest('.se-documentTitle')) continue;
        if (!isVisible(el)) continue;
        out.push(el);
      }
    }
    return out;
  }

  function findBodyClickTarget(doc) {
    var d = doc || document;
    var paras = findBodyParagraphs(d);
    if (paras.length) return paras[0];
    return queryVisible(d, BODY_TARGET_FALLBACKS);
  }

  /* .se-main-container 아래 최상위 본문 컴포넌트 목록 (제목 컴포넌트 제외) */
  function getBodyComponents(doc) {
    var d = doc || document;
    var nodes;
    try { nodes = d.querySelectorAll('.se-component'); } catch (e) { return []; }
    var out = [];
    for (var i = 0; i < nodes.length; i++) {
      var c = nodes[i];
      if (c.classList && c.classList.contains('se-documentTitle')) continue;
      if (c.closest && c.closest('.se-documentTitle')) continue;
      var parentComp = null;
      try {
        parentComp = c.parentElement && c.parentElement.closest ? c.parentElement.closest('.se-component') : null;
      } catch (e2) { parentComp = null; }
      if (parentComp) continue;
      out.push(c);
    }
    return out;
  }

  function componentKind(c) {
    var m = String(c.className || '').match(/se-(text|table|quotation|horizontalLine|imageGroup|image|sectionTitle|oglink|video|sticker|map|link|button|file|embedly)\b/);
    return m ? m[1] : 'other';
  }

  function componentText(c) {
    var paras;
    try { paras = c.querySelectorAll('.se-text-paragraph'); } catch (e) { paras = null; }
    if (paras && paras.length) {
      var arr = [];
      for (var i = 0; i < paras.length; i++) {
        var t = cleanText(paras[i]);
        if (t) arr.push(t);
      }
      return arr.join(' ');
    }
    return cleanText(c);
  }

  function readEditorState(doc) {
    var d = doc || document;
    var container = null;
    try { container = d.querySelector('.se-main-container'); } catch (e) { container = null; }
    var titleEl = findTitleElement(d);
    var anyComp = null;
    try { anyComp = d.querySelector('.se-component'); } catch (e2) { anyComp = null; }
    var isEditor = !!(container || titleEl || anyComp && d.querySelector('.se-documentTitle'));

    var title = cleanText(titleEl);
    var comps = getBodyComponents(d);
    var bodyParts = [];
    var kinds = {};
    var hasNonText = false;
    var componentCount = 0;

    for (var i = 0; i < comps.length; i++) {
      var c = comps[i];
      var kind = componentKind(c);
      var txt = kind === 'text' ? componentText(c) : cleanText(c);
      if (kind === 'text' && !txt) continue; /* 자리표시자(.se-placeholder)만 있는 빈 문단은 내용이 아님 */
      componentCount++;
      kinds[kind] = (kinds[kind] || 0) + 1;
      if (kind !== 'text') hasNonText = true;
      if (txt) bodyParts.push(txt);
    }

    var bodyText = bodyParts.join(' ').replace(/\s+/g, ' ').trim();

    return {
      isEditor: !!isEditor,
      title: title,
      hasTitle: title.length > 0,
      hasBodyText: bodyText.length > 0,
      hasNonText: hasNonText,
      hasExistingContent: title.length > 0 || bodyText.length > 0 || hasNonText,
      bodyText: bodyText,
      bodyPreview: bodyText.slice(0, 140),
      bodyLength: bodyText.length,
      componentCount: componentCount,
      kinds: kinds,
      titleEl: titleEl
    };
  }

  /* ---------------------------------------------------------------------------
   * 숨겨진 Input Buffer iframe 찾기 (body 가 contenteditable 인 같은 출처 iframe)
   * ------------------------------------------------------------------------- */
  function findInputBuffer(rootDoc, depth) {
    depth = depth || 0;
    if (depth > 4 || !rootDoc || !rootDoc.querySelectorAll) return null;
    var iframes;
    try { iframes = rootDoc.querySelectorAll('iframe'); } catch (e) { return null; }
    for (var i = 0; i < iframes.length; i++) {
      var fr = iframes[i];
      var cd = null;
      try { cd = fr.contentDocument; } catch (e) { cd = null; }
      if (!cd) continue;
      var body = null;
      try { body = cd.body; } catch (e2) {}
      if (body && (body.isContentEditable || (body.getAttribute && body.getAttribute('contenteditable') === 'true'))) {
        return { frame: fr, doc: cd, body: body, win: cd.defaultView || fr.contentWindow };
      }
      var nested = findInputBuffer(cd, depth + 1);
      if (nested) return nested;
    }
    return null;
  }

  function resolveEditableTarget(doc, clickEl) {
    var buf = findInputBuffer(doc || document);
    if (buf) return { kind: 'buffer', doc: buf.doc, el: buf.body, buf: buf };

    var active = null;
    try { active = (doc || document).activeElement; } catch (e) { active = null; }
    if (active && active.tagName === 'IFRAME') {
      try {
        var icd = active.contentDocument;
        if (icd && icd.body && icd.body.isContentEditable) {
          return { kind: 'buffer', doc: icd, el: icd.body, buf: { frame: active, doc: icd, body: icd.body } };
        }
      } catch (e2) {}
    }
    if (active && active.isContentEditable) {
      return { kind: 'direct', doc: active.ownerDocument || doc || document, el: active };
    }
    if (clickEl) {
      if (clickEl.isContentEditable) {
        return { kind: 'direct', doc: clickEl.ownerDocument || doc || document, el: clickEl };
      }
      var ce = clickEl.closest ? clickEl.closest('[contenteditable="true"]') : null;
      if (ce) return { kind: 'direct', doc: ce.ownerDocument || doc || document, el: ce };
    }
    return null;
  }

  function ensureEditable(clickEl) {
    return new Promise(function (resolve) {
      var attempt = 0;
      function tryOnce() {
        var ed = null;
        try { ed = resolveEditableTarget(document, clickEl); } catch (e) {}
        if (ed || attempt >= 9) { resolve(ed); return; }
        attempt++;
        setTimeout(tryOnce, 150);
      }
      tryOnce();
    });
  }

  /* ---------------------------------------------------------------------------
   * 사용자 동작 시뮬레이션 (클릭 → Input Buffer 포커스, 붙여넣기, 키 입력)
   * ------------------------------------------------------------------------- */
  function simulateClick(el) {
    if (!el) return;
    try { if (el.scrollIntoView) el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e) {}
    var doc = el.ownerDocument || document;
    var view = doc.defaultView || window;
    var rect = null;
    try { rect = el.getBoundingClientRect(); } catch (e2) {}
    var x = rect ? rect.left + rect.width / 2 : 0;
    var y = rect ? rect.top + Math.min(Math.max(rect.height / 2, 2), 12) : 0;

    var base = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: view,
      clientX: x,
      clientY: y,
      screenX: x,
      screenY: y,
      button: 0,
      buttons: 1,
      detail: 1,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true
    };

    function fire(name, wantPointer, extra) {
      try {
        var init = {};
        var k;
        for (k in base) if (Object.prototype.hasOwnProperty.call(base, k)) init[k] = base[k];
        if (extra) for (k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) init[k] = extra[k];
        var P = view.PointerEvent || (typeof PointerEvent !== 'undefined' ? PointerEvent : null);
        var M = view.MouseEvent || MouseEvent;
        var ev;
        if (wantPointer && P) ev = new P(name, init);
        else ev = new M(name === 'pointerover' || name === 'pointerdown' || name === 'pointerup' ? name.replace('pointer', 'mouse') : name, init);
        el.dispatchEvent(ev);
      } catch (e3) {}
    }

    if (el.isContentEditable) {
      try { el.focus({ preventScroll: true }); } catch (e4) {}
    }

    fire('pointerover', true, { buttons: 0 });
    fire('mouseover', false, { buttons: 0 });
    fire('pointerdown', true, {});
    fire('mousedown', false, {});
    fire('pointerup', true, { buttons: 0 });
    fire('mouseup', false, { buttons: 0 });
    fire('click', false, { buttons: 0 });
  }

  function dispatchPaste(targetEl, doc, data) {
    try {
      var dt = new DataTransfer();
      if (data && data.html) dt.setData('text/html', String(data.html));
      if (data && data.text != null) dt.setData('text/plain', String(data.text));
      var win = (doc && doc.defaultView) || window;
      var Ctor = win.ClipboardEvent || (typeof ClipboardEvent !== 'undefined' ? ClipboardEvent : null);
      if (!Ctor) return false;
      var ev = new Ctor('paste', { clipboardData: dt, bubbles: true, cancelable: true, composed: true });
      if (!ev.clipboardData) {
        try { Object.defineProperty(ev, 'clipboardData', { value: dt }); } catch (e) {}
      }
      targetEl.dispatchEvent(ev);
      return true;
    } catch (e2) {
      return false;
    }
  }

  function dispatchKey(doc, targetEl, init) {
    try {
      var win = (doc && doc.defaultView) || window;
      var Ctor = win.KeyboardEvent || (typeof KeyboardEvent !== 'undefined' ? KeyboardEvent : null);
      if (!Ctor) return;
      var base = {
        bubbles: true,
        cancelable: true,
        composed: true,
        view: win,
        key: init.key,
        code: init.code,
        keyCode: init.keyCode,
        which: init.keyCode,
        ctrlKey: !!init.ctrlKey,
        metaKey: !!init.metaKey,
        shiftKey: false,
        altKey: false
      };
      targetEl.dispatchEvent(new Ctor('keydown', base));
      targetEl.dispatchEvent(new Ctor('keyup', base));
    } catch (e) {}
  }

  function waitForCondition(predicate, timeoutMs, rootDoc) {
    return new Promise(function (resolve) {
      var doc = rootDoc || document;
      var done = false;
      var observer = null;
      var poll = null;
      var timer = null;

      function finish(val) {
        if (done) return;
        done = true;
        try { if (observer) observer.disconnect(); } catch (e) {}
        if (poll) clearInterval(poll);
        if (timer) clearTimeout(timer);
        resolve(!!val);
      }

      function check() {
        var ok = false;
        try { ok = !!predicate(); } catch (e) {}
        if (ok) finish(true);
      }

      try {
        if (typeof MutationObserver !== 'undefined') {
          observer = new MutationObserver(check);
          var target = doc.querySelector('.se-main-container') || doc.body || doc.documentElement;
          if (target) {
            observer.observe(target, { childList: true, subtree: true, characterData: true });
          }
        }
      } catch (e2) {}

      poll = setInterval(check, 120);
      timer = setTimeout(function () { finish(false); }, timeoutMs);
      check();
    });
  }

  /* ---------------------------------------------------------------------------
   * 기존 내용 지우기 (덮어쓰기 확인을 받은 경우에만 호출)
   * ------------------------------------------------------------------------- */
  function currentEmpty(kind) {
    var st = readEditorState(document);
    if (kind === 'title') return !st.hasTitle;
    return !st.hasBodyText && !st.hasNonText;
  }

  async function clearCurrent(kind, editable) {
    if (currentEmpty(kind)) return true;
    var doc = editable.doc;
    var el = editable.el;

    /* 1) SmartEditor 가상 키보드: OS별 Ctrl+A(Windows/Linux) 또는 ⌘+A(Mac) → Backspace */
    var isMac = /Mac|iPhone|iPad|iPod/i.test((navigator.platform || '') + ' ' + (navigator.userAgent || ''));
    try { if (el.focus) el.focus(); } catch (e) {}
    dispatchKey(doc, el, { key: 'a', code: 'KeyA', keyCode: 65, ctrlKey: !isMac, metaKey: isMac });
    await sleep(160);
    dispatchKey(doc, el, { key: 'Backspace', code: 'Backspace', keyCode: 8 });
    await sleep(520);
    if (currentEmpty(kind)) return true;

    /* 2) 편집 영역에서 execCommand selectAll + delete */
    try {
      if (el.focus) el.focus();
      doc.execCommand('selectAll', false);
      doc.execCommand('delete', false);
    } catch (e2) {}
    await sleep(520);
    if (currentEmpty(kind)) return true;

    /* 3) Range 로 편집 영역 전체를 선택 후 delete */
    try {
      if (el.focus) el.focus();
      var sel = doc.getSelection ? doc.getSelection() : null;
      if (sel) {
        var range = doc.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
        doc.execCommand('delete', false);
      }
    } catch (e3) {}
    await sleep(520);
    return currentEmpty(kind);
  }

  /* ---------------------------------------------------------------------------
   * 제목 입력
   * ------------------------------------------------------------------------- */
  async function injectTitle(titleText) {
    var result = { ok: false, verified: false, method: '', reason: '' };
    var expected = normalizeForCompare(titleText);
    if (!expected) { result.ok = true; result.verified = true; return result; }

    var titleEl = findTitleElement(document);
    if (!titleEl) {
      result.reason = '제목 영역을 찾지 못했어요.';
      return result;
    }

    simulateClick(titleEl);
    await sleep(280);

    var editable = resolveEditableTarget(document, titleEl);
    if (!editable) {
      result.reason = '제목 입력 영역(Input Buffer)을 찾지 못했어요.';
      return result;
    }

    var st = readEditorState(document);
    if (st.hasTitle) {
      var cleared = await clearCurrent('title', editable);
      if (!cleared) {
        result.reason = '기존 제목을 자동으로 지우지 못했어요.';
        return result;
      }
      titleEl = findTitleElement(document) || titleEl;
      simulateClick(titleEl);
      await sleep(280);
      editable = resolveEditableTarget(document, titleEl) || editable;
    }

    function titleMatches() {
      return normalizeForCompare(readEditorState(document).title) === expected;
    }

    /* A) Input Buffer에 일반 텍스트 붙여넣기 */
    dispatchPaste(editable.el, editable.doc, { text: titleText });
    if (await waitForCondition(titleMatches, 4000)) {
      result.ok = true;
      result.verified = true;
      result.method = 'paste';
      return result;
    }

    /* B) execCommand('insertText') 폴백 */
    try {
      if (editable.el.focus) editable.el.focus();
      var sel = editable.doc.getSelection ? editable.doc.getSelection() : null;
      if (sel) {
        var range = editable.doc.createRange();
        range.selectNodeContents(editable.el);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      editable.doc.execCommand('delete', false);
      editable.doc.execCommand('insertText', false, titleText);
    } catch (e) {}
    if (await waitForCondition(titleMatches, 3000)) {
      result.ok = true;
      result.verified = true;
      result.method = 'execCommand';
      return result;
    }

    /* C) 제목 DOM 자체가 contenteditable 인 버전(SE ONE V2 등) */
    var titleEl2 = findTitleElement(document);
    if (titleEl2 && titleEl2.isContentEditable) {
      try {
        titleEl2.focus();
        var sel2 = document.getSelection();
        var r2 = document.createRange();
        r2.selectNodeContents(titleEl2);
        sel2.removeAllRanges();
        sel2.addRange(r2);
        document.execCommand('insertText', false, titleText);
      } catch (e2) {}
      if (await waitForCondition(titleMatches, 2500)) {
        result.ok = true;
        result.verified = true;
        result.method = 'execCommand-dom';
        return result;
      }
    }

    var nowTitle = readEditorState(document).title;
    result.reason = nowTitle ? '제목이 예상과 다르게 입력되었어요.' : '제목 입력이 반영되지 않았어요.';
    return result;
  }

  /* ---------------------------------------------------------------------------
   * 본문 입력
   * ------------------------------------------------------------------------- */
  async function injectBody(payload) {
    var out = { ok: false, verified: false, method: '', code: '', message: '', warning: '' };
    var expectedHtml = String(payload.bodyHtml || '');
    var expectedText = String(payload.bodyText != null ? payload.bodyText : '');
    var normExpected = normalizeForCompare(expectedText);

    if (!expectedHtml && !normExpected) {
      out.code = 'EMPTY_BODY';
      out.message = '입력할 본문이 비어 있어요.';
      return out;
    }

    var clickEl = findBodyClickTarget(document);
    if (!clickEl) {
      out.code = 'NO_BODY_AREA';
      out.message = '본문 입력 영역을 찾지 못했어요.';
      return out;
    }

    simulateClick(clickEl);
    await sleep(300);

    var editable = await ensureEditable(clickEl);
    if (!editable) {
      out.code = 'NO_INPUT_BUFFER';
      out.message = '본문 입력 영역(Input Buffer)을 찾지 못했어요.';
      return out;
    }

    var stBefore = readEditorState(document);
    var neededClear = stBefore.hasBodyText || stBefore.hasNonText;
    if (neededClear) {
      var cleared = await clearCurrent('body', editable);
      if (!cleared) {
        out.code = 'CLEAR_FAILED';
        out.message = '기존 본문을 자동으로 지우지 못했어요.';
        return out;
      }
      clickEl = findBodyClickTarget(document) || clickEl;
      simulateClick(clickEl);
      await sleep(300);
      editable = (await ensureEditable(clickEl)) || editable;
    }

    function checkBody() {
      var st = readEditorState(document);
      var now = normalizeForCompare(st.bodyText);
      var exact = normExpected.length > 0 && now === normExpected;
      var contains = false;
      if (normExpected.length > 0) {
        if (now.indexOf(normExpected) !== -1) contains = true;
        else if (normExpected.length > 80) {
          var head = normExpected.slice(0, 40);
          var tail = normExpected.slice(-40);
          if (now.indexOf(head) !== -1 && now.indexOf(tail) !== -1) contains = true;
        }
      }
      return { exact: exact, contains: contains, st: st };
    }

    /* A) HTML + 텍스트 붙여넣기 (SmartEditor ONE 검증 방식) */
    dispatchPaste(editable.el, editable.doc, { html: expectedHtml, text: expectedText });
    var pasted = await waitForCondition(function () {
      var c = checkBody();
      return c.exact || (!neededClear && c.contains);
    }, 15000);

    if (pasted) {
      var c1 = checkBody();
      out.ok = true;
      out.verified = true;
      out.method = 'paste';
      if (!c1.exact && c1.contains) {
        out.warning = '본문 줄바꿈 등 일부 서식이 변환되었을 수 있어요. 에디터에서 한번 확인해 주세요.';
      }
      return out;
    }

    /* B) execCommand('insertText') 폴백 */
    try {
      if (editable.el.focus) editable.el.focus();
      var doc = editable.doc;
      var sel = doc.getSelection ? doc.getSelection() : null;
      if (sel && editable.kind === 'direct') {
        var range = doc.createRange();
        range.selectNodeContents(editable.el);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      if (editable.kind === 'direct') doc.execCommand('delete', false);
      doc.execCommand('insertText', false, expectedText);
    } catch (e) {}

    var execOk = await waitForCondition(function () {
      var c = checkBody();
      return c.exact || c.contains;
    }, 8000);

    if (execOk) {
      var c2 = checkBody();
      out.ok = true;
      out.verified = true;
      out.method = 'execCommand';
      if (!c2.exact) {
        out.warning = '본문이 일부 변형되었을 수 있어요. 에디터에서 한번 확인해 주세요.';
      }
      return out;
    }

    var stAfter = readEditorState(document);
    out.code = stAfter.bodyLength > 0 ? 'MISMATCH' : 'INJECT_FAILED';
    out.message = stAfter.bodyLength > 0
      ? '본문이 일부만 입력되었거나 내용이 예상과 달라요.'
      : '본문 입력이 반영되지 않았어요.';
    return out;
  }

  /* ---------------------------------------------------------------------------
   * 전체 입력 처리
   * ------------------------------------------------------------------------- */
  async function handleInject(msg) {
    var payload = msg && msg.payload ? msg.payload : (msg || {});
    var state0 = readEditorState(document);
    if (!state0.isEditor) {
      return { ok: false, code: 'NO_EDITOR', message: '네이버 블로그 글쓰기 화면(SmartEditor)을 찾지 못했어요.' };
    }

    var existingData = {
      title: state0.title.slice(0, 120),
      bodyPreview: state0.bodyPreview,
      bodyLength: state0.bodyLength,
      hasNonText: state0.hasNonText,
      componentCount: state0.componentCount,
      kinds: state0.kinds
    };

    if (state0.hasExistingContent && !payload.overwrite) {
      return { ok: false, needConfirm: true, existing: existingData };
    }

    var titleText = String(payload.title || '').trim();
    var report = {
      ok: false,
      code: 'INJECT_FAILED',
      message: '',
      titleInjected: false,
      titleVerified: false,
      titleMethod: '',
      bodyInjected: false,
      bodyVerified: false,
      bodyMethod: '',
      verified: false,
      warnings: [],
      existing: existingData
    };

    if (titleText) {
      var tr = await injectTitle(titleText);
      report.titleInjected = !!tr.ok;
      report.titleVerified = !!tr.verified;
      report.titleMethod = tr.method || '';
      if (!tr.ok) report.warnings.push('제목: ' + (tr.reason || '자동 입력에 실패했어요.'));
    } else {
      report.titleInjected = true;
      report.titleVerified = true;
      report.warnings.push('제목이 비어 있어 제목 입력은 건너뛰었어요.');
    }

    var br = await injectBody(payload);
    report.bodyInjected = !!br.ok;
    report.bodyVerified = !!br.verified;
    report.bodyMethod = br.method || '';
    if (br.warning) report.warnings.push(br.warning);
    if (!br.ok) {
      report.code = br.code || 'INJECT_FAILED';
      report.message = br.message || '본문 자동 입력에 실패했어요.';
    }

    report.ok = !!(report.titleInjected && report.bodyInjected);
    if (report.ok) {
      report.code = 'OK';
      report.verified = !!(report.bodyVerified && (!titleText || report.titleVerified));
    }

    /* 본문 정리(전체 선택/삭제) 과정에서 제목까지 비워진 경우 제목을 한 번 더 복구합니다. */
    if (report.ok && titleText) {
      try {
        var afterTitle = readEditorState(document);
        var wantTitle = normalizeForCompare(titleText);
        var nowTitle = normalizeForCompare(afterTitle.title);
        if (!nowTitle) {
          var repaired = await injectTitle(titleText);
          report.titleInjected = !!repaired.ok;
          report.titleVerified = !!repaired.verified;
          report.titleMethod = (repaired.method || '') + '-repair';
          if (!repaired.ok) {
            report.warnings.push('제목 복구: ' + (repaired.reason || '자동 복구에 실패했어요.'));
          }
        } else if (nowTitle !== wantTitle) {
          report.titleVerified = false;
          report.warnings.push('제목이 예상과 다르게 입력되어 있어요. 에디터에서 확인해 주세요.');
        }
      } catch (e2) {}
    }

    if (report.ok) {
      report.verified = !!(report.bodyVerified && (!titleText || report.titleVerified));
    }

    try {
      var st = readEditorState(document);
      report.finalState = {
        title: st.title.slice(0, 120),
        bodyLength: st.bodyLength,
        bodyPreview: st.bodyPreview
      };
    } catch (e) {}

    return report;
  }

  /* ---------------------------------------------------------------------------
   * 사이드 패널 메시지 처리
   *  - 글쓰기 화면이 없는 프레임은 응답하지 않음 (에디터가 있는 프레임만 응답)
   * ------------------------------------------------------------------------- */
  try {
    chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
      if (!msg || typeof msg !== 'object') return false;

      if (msg.type === 'NBA_PING') {
        var st = null;
        try { st = readEditorState(document); } catch (e) { return false; }
        if (!st.isEditor) return false;
        try {
          sendResponse({
            ok: true,
            isEditor: true,
            version: VERSION,
            url: location.href,
            title: st.title.slice(0, 120),
            hasTitle: st.hasTitle,
            hasBodyText: st.hasBodyText,
            hasNonText: st.hasNonText,
            hasExistingContent: st.hasExistingContent,
            bodyPreview: st.bodyPreview,
            bodyLength: st.bodyLength,
            componentCount: st.componentCount
          });
        } catch (e2) {}
        return false;
      }

      if (msg.type === 'NBA_INJECT') {
        var isEd = false;
        try { isEd = readEditorState(document).isEditor; } catch (e3) {}
        if (!isEd) return false;
        handleInject(msg).then(function (res) {
          try { sendResponse(res); } catch (e4) {}
        }, function (err) {
          try {
            sendResponse({
              ok: false,
              code: 'INJECT_FAILED',
              message: (err && err.message) || String(err),
              titleInjected: false,
              bodyInjected: false,
              verified: false,
              warnings: []
            });
          } catch (e5) {}
        });
        return true; /* 비동기 응답 */
      }

      return false;
    });
  } catch (e) {}

  /* 에디터가 준비되면 사이드 패널에 알림 (폴링 지연을 줄이기 위함) */
  function announceReady() {
    try {
      chrome.runtime.sendMessage({ type: 'NBA_EDITOR_READY', url: location.href }, function () {
        void chrome.runtime.lastError;
      });
    } catch (e) {}
  }

  (function scheduleAnnounce() {
    var attempts = 0;
    function tick() {
      attempts++;
      var st = null;
      try { st = readEditorState(document); } catch (e) {}
      if (st && st.isEditor) { announceReady(); return; }
      if (attempts < 20) setTimeout(tick, 500);
    }
    if (document.readyState === 'complete' || document.readyState === 'interactive') {
      setTimeout(tick, 300);
    } else {
      window.addEventListener('DOMContentLoaded', function () { setTimeout(tick, 300); });
    }
  })();
})();
