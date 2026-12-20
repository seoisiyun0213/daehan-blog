/* ============================================================================
 * 블로그 딸깍 메이커 — 사이드 패널 로직 (sidepanel.js)
 * ----------------------------------------------------------------------------
 * · 글쓰기 탭: 주제/메모/사진/말투/길이/서식 옵션 → AI 초안 생성
 * · 결과·편집 탭: 제목/본문/해시태그 편집, 복사, 네이버 블로그 에디터 자동 입력
 * · 설정·프리셋 탭: AI 제공자/모델/API 키(로컬 저장), 대한승강기 기본 프리셋
 * · 자동 발행(게시) 기능은 존재하지 않습니다. 기존 글 덮어쓰기 전에는 항상 확인합니다.
 * ========================================================================== */
(function () {
  'use strict';

  var AI = window.BlogAI;

  var STORAGE = {
    settings: 'nba_settings_v1',
    preset: 'nba_preset_v1',
    form: 'nba_form_v1',
    draft: 'nba_draft_v1',
    remoteConfig: 'nba_remote_config_v1'
  };

  /* 기본 원격 설정 주소 — 공개 저장소에 config.json 이 올라오면 별도 설정 없이 자동 반영됨.
   * 파일이 없거나 오프라인이면 오류 없이 조용히 내장 기본값으로 동작합니다. */
  var DEFAULT_REMOTE_CONFIG_URL = 'https://raw.githubusercontent.com/seoisiyun0213/daehan-blog-ext-config/main/config.json';

  var el = {};

  /* ---------------------------------------------------------------------------
   * 기본값 (대한승강기 프리셋 내장)
   * ------------------------------------------------------------------------- */
  function defaultSettings() {
    return {
      provider: 'gemini',
      models: {
        gemini: 'gemini-3.5-flash-lite',
        openai: 'gpt-6.1-terra',
        anthropic: 'claude-sonnet-5-5'
      },
      apiKeys: { gemini: '', openai: '', anthropic: '' },
      blogId: 'elevator119_',
      remoteConfigUrl: DEFAULT_REMOTE_CONFIG_URL
    };
  }

  function defaultPreset() {
    return {
      tone: 'daesung',
      length: 'medium',
      signature: AI.DAESUNG_SIGNATURE,
      hashtags: AI.DAESUNG_HASHTAGS,
      styleSamples: AI.DAESUNG_STYLE_SAMPLES
    };
  }

  function defaultForm(preset) {
    return {
      topic: '',
      notes: '',
      tone: (preset && preset.tone) || 'daesung',
      length: (preset && preset.length) || 'medium',
      options: { subheadings: true, shortParagraphs: true, hashtags: true, closing: true },
      autoInject: null
    };
  }

  var state = {
    tab: 'write',
    settings: defaultSettings(),
    preset: defaultPreset(),
    form: defaultForm(defaultPreset()),
    savedForm: {},
    photos: [],
    draft: { title: '', body: '', hashtags: '', thumbnail: { badge: '', line1: '', line2: '', footer: '' } },
    generating: false,
    autoInjectTouched: false,
    connection: { status: 'checking', tabId: null, tabUrl: '', info: null },
    injecting: false,
    testRunning: false,
    remoteConfig: null,
    remoteSyncBusy: false,
    remoteSyncError: '',
    remoteLastCheckFailed: false
  };

  /* ---------------------------------------------------------------------------
   * 작은 유틸
   * ------------------------------------------------------------------------- */
  function $(id) { return document.getElementById(id); }

  function mergeSettings(base, saved) {
    var out = {};
    var k;
    for (k in base) {
      if (Object.prototype.hasOwnProperty.call(base, k)) out[k] = base[k];
    }
    if (saved && typeof saved === 'object') {
      for (k in saved) {
        if (!Object.prototype.hasOwnProperty.call(saved, k)) continue;
        if (saved[k] === undefined) continue;
        if (base[k] && typeof base[k] === 'object' && !Array.isArray(base[k]) &&
            saved[k] && typeof saved[k] === 'object' && !Array.isArray(saved[k])) {
          out[k] = mergeSettings(base[k], saved[k]);
        } else {
          out[k] = saved[k];
        }
      }
    }
    return out;
  }

  function storageGet(keys) {
    return new Promise(function (resolve) {
      try {
        chrome.storage.local.get(keys, function (data) {
          void chrome.runtime.lastError;
          resolve(data || {});
        });
      } catch (e) { resolve({}); }
    });
  }

  function storageSet(obj) {
    return new Promise(function (resolve) {
      try {
        chrome.storage.local.set(obj, function () {
          void chrome.runtime.lastError;
          resolve();
        });
      } catch (e) { resolve(); }
    });
  }

  function oneKey(key, value) {
    var o = {};
    o[key] = value;
    return o;
  }

  function debounce(fn, ms) {
    var timer = null;
    return function () {
      var args = arguments;
      var self = this;
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () { timer = null; fn.apply(self, args); }, ms);
    };
  }

  var toastTimer = null;
  function toast(msg) {
    if (!el.toast) return;
    el.toast.textContent = msg;
    el.toast.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.classList.add('hidden'); }, 2600);
  }

  function setSaveStatus(node, msg, ok) {
    if (!node) return;
    node.textContent = msg || '';
    if (ok) node.classList.add('ok');
    else node.classList.remove('ok');
  }

  /* ---------------------------------------------------------------------------
   * DOM 수집 · 초기화
   * ------------------------------------------------------------------------- */
  function collectEls() {
    var ids = [
      'statusDot', 'statusText', 'btnRefreshStatus', 'btnOpenWrite',
      'topicInput', 'notesInput', 'toneSelect', 'lengthSelect',
      'optSubheadings', 'optShortParagraphs', 'optHashtags', 'optClosing',
      'photoCount', 'photoDropzone', 'photoInput', 'photoEmpty', 'photoList',
      'generateError', 'generateErrorText', 'btnErrorGoSettings',
      'autoInjectToggle', 'autoInjectHint', 'btnGenerate',
      'resultEmpty', 'resultEditor', 'titleInput', 'titleCount', 'bodyInput', 'bodyCount',
      'tagsInput', 'bodyPreview', 'btnCopyTitle', 'btnCopyBody', 'btnCopyTags', 'btnRegenerate',
      'thumbPreview', 'thumbPrevBadge', 'thumbPrevLine1', 'thumbPrevLine2', 'thumbPrevFooter',
      'thumbBadge', 'thumbLine1', 'thumbLine2', 'thumbFooter', 'btnCopyThumb',
      'closingBannerImg', 'closingBannerLink', 'closingKakaoLink', 'closingPhoneLink', 'closingYoutubeLink', 'btnCopyBannerImg', 'btnCopyClosingLinks',
      'remoteConfigUrlInput', 'btnRemoteSync', 'remoteConfigStatus',
      'overwriteConfirm', 'existingPreview', 'btnConfirmOverwrite', 'btnCancelOverwrite',
      'injectStatus', 'btnInject', 'btnInjectLabel',
      'providerSelect', 'modelSelect', 'customModelWrap', 'customModelInput', 'getKeyLink',
      'apiKeyInput', 'btnToggleKey', 'btnSaveKey', 'keySaveStatus', 'btnTestApi', 'testResult',
      'presetToneSelect', 'presetLengthSelect', 'presetSignature', 'presetHashtags', 'presetSamples',
      'blogIdInput', 'btnSavePreset', 'btnLoadPreset', 'btnResetPreset', 'presetStatus',
      'toast'
    ];
    ids.forEach(function (id) { el[id] = $(id); });
    el.tabBtns = Array.prototype.slice.call(document.querySelectorAll('.tab-btn'));
    el.tabPanels = Array.prototype.slice.call(document.querySelectorAll('.tab-panel'));
  }

  async function init() {
    collectEls();
    await loadStorage();
    state.form = mergeSettings(defaultForm(state.preset), state.savedForm || {});

    fillToneLengthSelects();
    fillProviderSelect();
    bindEvents();

    applyFormToUI();
    renderProviderUI();
    renderPresetFields();
    renderDraftUI();
    renderPhotos();
    renderStatus({ status: 'checking' });
    updateInjectButton();
    applyClosingBannerLinks();
    renderRemoteConfigStatus();

    refreshConnection();

    /* 원격 설정 URL이 있으면 패널을 열 때 한 번 조용히 확인 (6초 제한 · 실패 시 내장/캐시 기본값 유지) */
    if (String(state.settings.remoteConfigUrl || '').trim()) {
      setTimeout(function () { syncRemoteConfig(false); }, 250);
    }

    setInterval(function () {
      if (!document.hidden) refreshConnection({ silent: true });
    }, 4000);

    try {
      chrome.tabs.onActivated.addListener(function () {
        setTimeout(function () { refreshConnection({ silent: true }); }, 200);
      });
      chrome.tabs.onUpdated.addListener(function (tabId, changeInfo) {
        if (changeInfo && (changeInfo.status === 'complete' || changeInfo.url)) {
          setTimeout(function () { refreshConnection({ silent: true }); }, 400);
        }
      });
      chrome.runtime.onMessage.addListener(function (msg) {
        if (msg && msg.type === 'NBA_EDITOR_READY') {
          refreshConnection({ silent: true });
        }
      });
    } catch (e) {}
    window.addEventListener('focus', function () { refreshConnection({ silent: true }); });
  }

  async function loadStorage() {
    var data = await storageGet([STORAGE.settings, STORAGE.preset, STORAGE.form, STORAGE.draft, STORAGE.remoteConfig]);
    state.settings = mergeSettings(defaultSettings(), data[STORAGE.settings] || {});
    /* 이전 버전에서 종료/교체된 모델명이 저장되어 있으면 최신 기본 모델로 자동 전환 */
    var deprecatedModels = {
      gemini: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
      openai: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1'],
      anthropic: ['claude-sonnet-4-20250514', 'claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest']
    };
    var migrated = false;
    ['gemini', 'openai', 'anthropic'].forEach(function (p) {
      var cur = state.settings.models && state.settings.models[p];
      if (deprecatedModels[p].indexOf(cur) !== -1) {
        state.settings.models[p] = defaultSettings().models[p];
        migrated = true;
      }
    });
    if (migrated) saveSettingsNow();
    state.preset = mergeSettings(defaultPreset(), data[STORAGE.preset] || {});
    /* 1) 저장된 참고 글 예시가 없거나 예전 짧은 기본값이면 → 대한승강기 실제 글 전체 50편 예시로 자동 업그레이드 */
    var savedSamples = String(state.preset.styleSamples || '');
    if (savedSamples.indexOf('블로그 실제 글 전체 50편') === -1) {
      state.preset.styleSamples = AI.DAESUNG_STYLE_SAMPLES;
      savePresetNow();
    }
    state.savedForm = data[STORAGE.form] || {};
    var d = data[STORAGE.draft] || {};
    var dThumb = AI.normalizeThumbnail(d.thumbnail);
    state.draft = {
      title: String(d.title || ''),
      body: String(d.body || ''),
      hashtags: String(d.hashtags || ''),
      thumbnail: dThumb || { badge: '', line1: '', line2: '', footer: '' }
    };

    /* 원격 설정 URL이 설정되어 있고 캐시(nba_remote_config_v1)가 있으면 먼저 적용 (오프라인도 최신 원격값 유지) */
    state.remoteConfig = null;
    var remoteUrl = String(state.settings.remoteConfigUrl || '').trim();
    var cached = data[STORAGE.remoteConfig];
    if (remoteUrl && cached && cached.config && (!cached.url || cached.url === remoteUrl)) {
      var cachedCfg = AI.sanitizeRemoteConfig(cached.config);
      if (cachedCfg) {
        state.remoteConfig = {
          url: String(cached.url || remoteUrl),
          version: String(cached.version || cachedCfg.version || ''),
          updatedAt: String(cached.updatedAt || cachedCfg.updatedAt || ''),
          fetchedAt: String(cached.fetchedAt || ''),
          config: cachedCfg
        };
        applyRemoteConfigToState(cachedCfg);
        saveSettingsNow();
        savePresetNow();
      }
    }
  }

  var saveSettingsTimer = null;
  function saveSettingsDebounced() {
    if (saveSettingsTimer) clearTimeout(saveSettingsTimer);
    saveSettingsTimer = setTimeout(function () {
      saveSettingsTimer = null;
      storageSet(oneKey(STORAGE.settings, state.settings));
    }, 450);
  }

  async function saveSettingsNow() {
    await storageSet(oneKey(STORAGE.settings, state.settings));
  }

  function savePresetNow() {
    return storageSet(oneKey(STORAGE.preset, state.preset));
  }

  var formTimer = null;
  function saveFormDebounced() {
    if (formTimer) clearTimeout(formTimer);
    formTimer = setTimeout(function () {
      formTimer = null;
      storageSet(oneKey(STORAGE.form, state.form));
    }, 400);
  }

  var draftTimer = null;
  function saveDraftDebounced() {
    if (draftTimer) clearTimeout(draftTimer);
    draftTimer = setTimeout(function () {
      draftTimer = null;
      saveDraftNow();
    }, 450);
  }

  function saveDraftNow() {
    storageSet(oneKey(STORAGE.draft, state.draft));
  }

  /* ---------------------------------------------------------------------------
   * 탭 전환
   * ------------------------------------------------------------------------- */
  function switchTab(name) {
    if (name !== 'write' && name !== 'result' && name !== 'settings') name = 'write';
    state.tab = name;
    el.tabBtns.forEach(function (b) {
      var on = b.getAttribute('data-tab') === name;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    el.tabPanels.forEach(function (p) {
      p.classList.toggle('active', p.id === 'tab-' + name);
    });
    if (name === 'result') renderPreview();
    window.scrollTo(0, 0);
  }

  /* ---------------------------------------------------------------------------
   * 셀렉트 채우기
   * ------------------------------------------------------------------------- */
  function fillOptions(select, items) {
    select.innerHTML = '';
    items.forEach(function (it) {
      var opt = document.createElement('option');
      opt.value = it.value;
      opt.textContent = it.label;
      select.appendChild(opt);
    });
  }

  function fillToneLengthSelects() {
    fillOptions(el.toneSelect, AI.TONES);
    fillOptions(el.presetToneSelect, AI.TONES);
    fillOptions(el.lengthSelect, AI.LENGTHS);
    fillOptions(el.presetLengthSelect, AI.LENGTHS);
  }

  function fillProviderSelect() {
    el.providerSelect.innerHTML = '';
    Object.keys(AI.PROVIDERS).forEach(function (id) {
      var opt = document.createElement('option');
      opt.value = id;
      opt.textContent = AI.PROVIDERS[id].label;
      el.providerSelect.appendChild(opt);
    });
  }

  /* ---------------------------------------------------------------------------
   * 글쓰기 폼
   * ------------------------------------------------------------------------- */
  function applyFormToUI() {
    el.topicInput.value = state.form.topic || '';
    el.notesInput.value = state.form.notes || '';

    var tone = state.form.tone || (state.preset && state.preset.tone) || 'daesung';
    if (!findOptionValue(AI.TONES, tone)) tone = 'daesung';
    el.toneSelect.value = tone;

    var len = state.form.length || (state.preset && state.preset.length) || 'medium';
    if (!findOptionValue(AI.LENGTHS, len)) len = 'medium';
    el.lengthSelect.value = len;

    var o = state.form.options || {};
    el.optSubheadings.checked = o.subheadings !== false;
    el.optShortParagraphs.checked = o.shortParagraphs !== false;
    el.optHashtags.checked = o.hashtags !== false;
    el.optClosing.checked = o.closing !== false;

    if (typeof state.form.autoInject === 'boolean') {
      state.autoInjectTouched = true;
      el.autoInjectToggle.checked = state.form.autoInject;
    } else {
      state.autoInjectTouched = false;
      el.autoInjectToggle.checked = false;
    }
    updateAutoInjectHint();
  }

  function findOptionValue(list, value) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].value === value) return true;
    }
    return false;
  }

  function readFormFromUI() {
    state.form.topic = el.topicInput.value;
    state.form.notes = el.notesInput.value;
    state.form.tone = el.toneSelect.value;
    state.form.length = el.lengthSelect.value;
    state.form.options = {
      subheadings: el.optSubheadings.checked,
      shortParagraphs: el.optShortParagraphs.checked,
      hashtags: el.optHashtags.checked,
      closing: el.optClosing.checked
    };
    if (state.autoInjectTouched) state.form.autoInject = el.autoInjectToggle.checked;
    return state.form;
  }

  function updateAutoInjectHint() {
    if (!el.autoInjectHint) return;
    if (el.autoInjectToggle.checked) {
      el.autoInjectHint.textContent = '초안을 만들면 바로 에디터에 자동 입력돼요. 기존 글이 있으면 덮어쓰기 전에 꼭 확인하며, 발행 버튼은 절대 누르지 않습니다.';
    } else {
      el.autoInjectHint.textContent = '생성만 하고 결과 탭에서 확인한 뒤 [네이버 블로그에 자동 입력] 버튼으로 직접 입력합니다.';
    }
  }

  function updateAutoInjectDefault(conn) {
    if (state.autoInjectTouched) return;
    var want = !!(conn && conn.status === 'connected');
    if (el.autoInjectToggle.checked !== want) {
      el.autoInjectToggle.checked = want;
      updateAutoInjectHint();
    }
  }

  /* ---------------------------------------------------------------------------
   * 사진 첨부
   * ------------------------------------------------------------------------- */
  function handleFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    var images = files.filter(function (f) { return /^image\//.test(f.type || ''); });
    if (!images.length) {
      if (files.length) toast('이미지 파일(JPG/PNG/WEBP)만 첨부할 수 있어요.');
      return;
    }
    var remain = AI.MAX_PHOTOS - state.photos.length;
    if (remain <= 0) {
      toast('사진은 최대 ' + AI.MAX_PHOTOS + '장까지 첨부할 수 있어요.');
      return;
    }
    var use = images.slice(0, remain);
    if (images.length > remain) {
      toast('사진은 최대 ' + AI.MAX_PHOTOS + '장까지라서 ' + use.length + '장만 추가했어요.');
    }

    (async function () {
      for (var i = 0; i < use.length; i++) {
        if (state.photos.length >= AI.MAX_PHOTOS) break;
        try {
          var photo = await processImageFile(use[i]);
          state.photos.push(photo);
          renderPhotos();
        } catch (err) {
          toast('사진을 불러오지 못했어요: ' + use[i].name + ' (지원하지 않는 이미지 형식일 수 있어요)');
        }
      }
    })();
  }

  function processImageFile(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var MAX_SIDE = 1024;
          var w = img.naturalWidth || img.width;
          var h = img.naturalHeight || img.height;
          if (!w || !h) throw new Error('이미지 크기를 읽지 못했어요');
          var scale = Math.min(1, MAX_SIDE / Math.max(w, h));
          w = Math.max(1, Math.round(w * scale));
          h = Math.max(1, Math.round(h * scale));
          var canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          var dataUrl = canvas.toDataURL('image/jpeg', 0.84);
          URL.revokeObjectURL(url);
          resolve({
            id: 'photo_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
            name: file.name || 'photo.jpg',
            mime: 'image/jpeg',
            dataUrl: dataUrl,
            memo: '',
            width: w,
            height: h
          });
        } catch (e) {
          URL.revokeObjectURL(url);
          reject(e);
        }
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('이미지를 해석하지 못했어요'));
      };
      img.src = url;
    });
  }

  function makePhotoCtrl(label, title, disabled, onClick) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'photo-ctrl';
    b.textContent = label;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.disabled = !!disabled;
    b.addEventListener('click', function (ev) {
      ev.stopPropagation();
      onClick();
    });
    return b;
  }

  function movePhoto(index, delta) {
    var to = index + delta;
    if (to < 0 || to >= state.photos.length) return;
    var item = state.photos[index];
    state.photos.splice(index, 1);
    state.photos.splice(to, 0, item);
    renderPhotos();
  }

  function removePhoto(index) {
    state.photos.splice(index, 1);
    renderPhotos();
  }

  function renderPhotos() {
    if (!el.photoList) return;
    el.photoCount.textContent = state.photos.length + '/' + AI.MAX_PHOTOS;
    el.photoEmpty.classList.toggle('hidden', state.photos.length > 0);
    el.photoList.innerHTML = '';

    state.photos.forEach(function (p, idx) {
      var card = document.createElement('div');
      card.className = 'photo-card';

      var thumb = document.createElement('div');
      thumb.className = 'photo-thumb';

      var img = document.createElement('img');
      img.src = p.dataUrl;
      img.alt = '사진 ' + (idx + 1);
      thumb.appendChild(img);

      var badge = document.createElement('span');
      badge.className = 'photo-badge';
      badge.textContent = '사진 ' + (idx + 1);
      thumb.appendChild(badge);

      var controls = document.createElement('div');
      controls.className = 'photo-controls';
      controls.appendChild(makePhotoCtrl('↑', '앞으로 이동', idx === 0, function () { movePhoto(idx, -1); }));
      controls.appendChild(makePhotoCtrl('↓', '뒤로 이동', idx === state.photos.length - 1, function () { movePhoto(idx, 1); }));
      controls.appendChild(makePhotoCtrl('✕', '사진 삭제', false, function () { removePhoto(idx); }));
      thumb.appendChild(controls);

      var memo = document.createElement('input');
      memo.type = 'text';
      memo.className = 'text-input photo-memo';
      memo.placeholder = '한 줄 메모 (예: 카페 외관 / 제어반 점검)';
      memo.value = p.memo || '';
      memo.addEventListener('input', function () { p.memo = memo.value; });

      card.appendChild(thumb);
      card.appendChild(memo);
      el.photoList.appendChild(card);
    });
  }

  /* ---------------------------------------------------------------------------
   * 결과 · 편집
   * ------------------------------------------------------------------------- */
  function renderDraftUI() {
    el.titleInput.value = state.draft.title || '';
    el.bodyInput.value = state.draft.body || '';
    el.tagsInput.value = state.draft.hashtags || '';
    /* 예전에 저장된 초안 등 썸네일 문구가 비어 있으면 제목·본문에서 기본값을 채움 */
    var th = state.draft.thumbnail || {};
    if (!th.badge && !th.line1 && !th.line2 && !th.footer &&
        ((state.draft.title || '').trim() || (state.draft.body || '').trim())) {
      th = AI.buildThumbnail(null, state.draft.title || '', { topic: state.form.topic || '' }, state.draft.body || '');
      state.draft.thumbnail = th;
    }
    renderThumbnailUI();
    renderPreview();
    updateCounts();
  }

  function onDraftInput() {
    state.draft.title = el.titleInput.value;
    state.draft.body = el.bodyInput.value;
    state.draft.hashtags = el.tagsInput.value;
    var th = state.draft.thumbnail || {};
    if (!th.badge && !th.line1 && !th.line2 && !th.footer && (state.draft.title || '').trim()) {
      state.draft.thumbnail = AI.buildThumbnail(null, state.draft.title, { topic: state.form.topic || '' }, state.draft.body || '');
      renderThumbnailUI();
    }
    renderPreview();
    updateCounts();
    saveDraftDebounced();
  }

  /* ---------------------------------------------------------------------------
   * 썸네일 이미지 문구 (badge / line1 / line2 / footer)
   * ------------------------------------------------------------------------- */
  function setThumbPreviewText(node, value, placeholder) {
    if (!node) return;
    var v = String(value || '').trim();
    node.textContent = v || placeholder;
    node.classList.toggle('thumb-placeholder', !v);
  }

  function renderThumbnailPreview() {
    var th = state.draft.thumbnail || {};
    setThumbPreviewText(el.thumbPrevBadge, th.badge, '배지 문구');
    setThumbPreviewText(el.thumbPrevLine1, th.line1, '메인 문구 1');
    setThumbPreviewText(el.thumbPrevLine2, th.line2, '/ 메인 문구 2');
    setThumbPreviewText(el.thumbPrevFooter, th.footer, '하단 바 문구 | 대한승강기');
  }

  function renderThumbnailUI() {
    var th = state.draft.thumbnail || {};
    if (el.thumbBadge) el.thumbBadge.value = th.badge || '';
    if (el.thumbLine1) el.thumbLine1.value = th.line1 || '';
    if (el.thumbLine2) el.thumbLine2.value = th.line2 || '';
    if (el.thumbFooter) el.thumbFooter.value = th.footer || '';
    renderThumbnailPreview();
  }

  function onThumbInput() {
    state.draft.thumbnail = {
      badge: el.thumbBadge.value,
      line1: el.thumbLine1.value,
      line2: el.thumbLine2.value,
      footer: el.thumbFooter.value
    };
    renderThumbnailPreview();
    saveDraftDebounced();
  }

  function thumbnailCopyText() {
    var th = state.draft.thumbnail || {};
    var lines = [th.badge, th.line1, th.line2, th.footer].map(function (x) { return String(x || '').trim(); });
    if (!lines[0] && !lines[1] && !lines[2] && !lines[3]) return '';
    return lines.join('\n');
  }

  function updateCounts() {
    var t = el.titleInput.value || '';
    var b = el.bodyInput.value || '';
    el.titleCount.textContent = t.length + '자';
    var markers = b.match(/\[사진\s*\d+\]/g) || [];
    el.bodyCount.textContent = '공백 포함 ' + b.length.toLocaleString() + '자' + (markers.length ? ' · 사진 마커 ' + markers.length + '개' : '');
    updateResultVisibility();
  }

  function updateResultVisibility() {
    var hasDraft = !!(el.titleInput.value.trim() || el.bodyInput.value.trim());
    el.resultEmpty.classList.toggle('hidden', hasDraft);
    el.resultEditor.classList.toggle('hidden', !hasDraft);
    updateInjectButton();
  }

  function updateInjectButton() {
    if (!el.btnInject) return;
    var hasBoth = !!(el.titleInput.value.trim() && el.bodyInput.value.trim());
    el.btnInject.disabled = state.injecting || !hasBoth;
    el.btnInjectLabel.textContent = state.injecting ? '에디터에 입력하는 중…' : '네이버 블로그에 자동 입력';
  }

  function buildClosingPreviewNode() {
    var wrap = document.createElement('div');
    wrap.className = 'preview-closing';

    var note = document.createElement('div');
    note.className = 'preview-closing-note';
    note.textContent = '🖼️ 마무리 배너 이미지 + 클릭되는 링크가 본문 끝에 자동으로 들어갑니다';
    wrap.appendChild(note);

    var a = document.createElement('a');
    a.href = AI.CLOSING_BANNER_LINK;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.title = '카카오톡 오픈채팅 상담 열기';
    var img = document.createElement('img');
    img.src = AI.CLOSING_BANNER_LOCAL;
    img.alt = AI.CLOSING_BANNER_ALT;
    a.appendChild(img);
    wrap.appendChild(a);

    var links = document.createElement('div');
    links.className = 'preview-closing-links';
    var items = [
      { href: 'tel:' + AI.CLOSING_PHONE, text: '📞 대표번호 ' + AI.CLOSING_PHONE },
      { href: AI.CLOSING_BANNER_LINK, text: '💬 카카오톡 오픈채팅 상담' },
      { href: AI.CLOSING_YOUTUBE_URL, text: '▶️ 대한엘리베이터 유튜브' }
    ];
    items.forEach(function (it) {
      var a2 = document.createElement('a');
      a2.href = it.href;
      if (it.href.indexOf('http') === 0) {
        a2.target = '_blank';
        a2.rel = 'noopener noreferrer';
      }
      a2.textContent = it.text;
      links.appendChild(a2);
    });
    wrap.appendChild(links);
    return wrap;
  }

  function renderPreview() {
    if (!el.bodyPreview) return;
    el.bodyPreview.innerHTML = '';
    var body = el.bodyInput.value || '';
    if (!body.trim()) {
      var p = document.createElement('p');
      p.className = 'preview-empty';
      p.textContent = '본문을 입력하면 여기에 미리보기가 표시돼요.';
      el.bodyPreview.appendChild(p);
      return;
    }
    var tokens = AI.tokenizeBody(body);
    var contact = AI.hasClosingContact(body);
    var bannerPlaced = false;
    tokens.forEach(function (tk) {
      var node;
      if (tk.type === 'heading') {
        node = document.createElement('div');
        node.className = 'preview-heading';
        node.textContent = tk.text;
      } else if (tk.type === 'subheading') {
        node = document.createElement('div');
        node.className = 'preview-subheading';
        node.textContent = tk.text;
      } else if (tk.type === 'photo') {
        node = document.createElement('div');
        node.className = 'preview-photo';
        node.textContent = '📷 ' + tk.text + ' 위치 — 이 자리에 사진을 직접 넣어 주세요';
      } else {
        var lines = tk.text.split('\n');
        var buf = [];
        for (var j = 0; j < lines.length; j++) {
          if (AI.isBannerMarker(lines[j])) {
            if (buf.length) {
              node = document.createElement('p');
              node.className = 'preview-paragraph';
              node.innerHTML = buf.join('<br>');
              el.bodyPreview.appendChild(node);
              buf = [];
            }
            if (contact) {
              el.bodyPreview.appendChild(buildClosingPreviewNode());
              bannerPlaced = true;
            }
            continue;
          }
          buf.push(AI.linkifyHtml(lines[j]));
        }
        if (buf.length) {
          node = document.createElement('p');
          node.className = 'preview-paragraph';
          node.innerHTML = buf.join('<br>');
          el.bodyPreview.appendChild(node);
        }
        return;
      }
      el.bodyPreview.appendChild(node);
    });
    if (contact && !bannerPlaced) el.bodyPreview.appendChild(buildClosingPreviewNode());
  }

  /* ---------------------------------------------------------------------------
   * 복사 기능
   * ------------------------------------------------------------------------- */
  async function copyText(text, okMsg) {
    var s = String(text || '');
    if (!s.trim()) { toast('복사할 내용이 없어요.'); return; }
    try {
      await navigator.clipboard.writeText(s);
      toast(okMsg || '복사했어요.');
    } catch (e) {
      toast('복사하지 못했어요. 내용을 직접 선택해 복사해 주세요.');
    }
  }

  function legacyCopyText(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      return !!ok;
    } catch (e2) {
      return false;
    }
  }

  async function copyBodyFormatted(silent) {
    var body = el.bodyInput.value || '';
    var html = AI.buildBodyHtml(body);
    var text = AI.bodyToPlainText(body);
    try {
      if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
        var item = new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([text], { type: 'text/plain' })
        });
        await navigator.clipboard.write([item]);
      } else {
        await navigator.clipboard.writeText(text);
      }
      if (!silent) toast('본문을 서식과 함께 복사했어요.');
      return true;
    } catch (e) {
      try {
        await navigator.clipboard.writeText(text);
        if (!silent) toast('본문을 텍스트로 복사했어요. (서식 복사는 브라우저 권한 때문에 실패)');
        return true;
      } catch (e2) {
        /* 사용자 제스처가 만료된 경우 등: 확장 clipboardWrite 권한으로 예전 방식 복사 시도 */
        if (legacyCopyText(text)) {
          if (!silent) toast('본문을 텍스트로 복사했어요. (서식 복사는 실패)');
          return true;
        }
        if (!silent) toast('본문을 복사하지 못했어요. 본문을 직접 선택해 복사해 주세요.');
        return false;
      }
    }
  }

  /* 마무리 배너 이미지를 캔버스로 PNG 변환 후 이미지 클립보드에 복사 (에디터에 Ctrl+V 가능) */
  function loadBannerImage() {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('배너 이미지를 불러오지 못했어요.')); };
      img.src = AI.CLOSING_BANNER_LOCAL;
    });
  }

  async function copyBannerImage() {
    try {
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard || typeof navigator.clipboard.write !== 'function') {
        throw new Error('이 브라우저에서는 이미지 클립보드 복사를 지원하지 않아요.');
      }
      var img = await loadBannerImage();
      var w = img.naturalWidth || img.width;
      var h = img.naturalHeight || img.height;
      if (!w || !h) throw new Error('배너 이미지 크기를 읽지 못했어요.');
      var canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      var ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      var blob = await new Promise(function (resolve, reject) {
        canvas.toBlob(function (b) {
          if (b) resolve(b);
          else reject(new Error('PNG 변환에 실패했어요.'));
        }, 'image/png');
      });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      toast('배너 이미지를 복사했어요. 에디터에서 Ctrl+V(맥은 ⌘V)로 붙여넣어 주세요.');
    } catch (e) {
      toast('배너 이미지를 복사하지 못했어요. 아래 배너 이미지를 마우스 오른쪽 클릭 → "이미지 복사"로 복사해 붙여넣어 주세요.');
    }
  }

  function copyClosingLinks() {
    var text = [
      '📞 대표번호: ' + AI.CLOSING_PHONE,
      '💬 카카오톡 오픈채팅 상담 👉 ' + AI.CLOSING_BANNER_LINK,
      '▶️ 대한엘리베이터 유튜브: ' + AI.CLOSING_YOUTUBE_URL
    ].join('\n');
    copyText(text, '마무리 링크를 복사했어요.');
  }

  /* ---------------------------------------------------------------------------
   * 원격 설정 자동 동기화 (Remote Config)
   * ------------------------------------------------------------------------- */
  function formatRemoteTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    function pad(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function applyClosingBannerLinks() {
    var link = AI.CLOSING_BANNER_LINK;
    var phone = AI.CLOSING_PHONE;
    var yt = AI.CLOSING_YOUTUBE_URL;
    if (el.closingBannerLink) el.closingBannerLink.href = link;
    if (el.closingKakaoLink) el.closingKakaoLink.href = link;
    if (el.closingBannerImg) el.closingBannerImg.alt = AI.CLOSING_BANNER_ALT;
    if (el.closingPhoneLink) {
      el.closingPhoneLink.href = 'tel:' + phone;
      el.closingPhoneLink.textContent = '📞 대표번호 ' + phone;
    }
    if (el.closingYoutubeLink) el.closingYoutubeLink.href = yt;
  }

  function renderRemoteConfigStatus() {
    if (!el.remoteConfigStatus) return;
    var url = String(state.settings.remoteConfigUrl || '').trim();
    var rec = state.remoteConfig;
    var text = '';
    var isError = false;
    if (state.remoteSyncBusy) {
      text = '원격 설정을 확인하는 중…';
    } else if (state.remoteSyncError) {
      text = '⚠️ ' + state.remoteSyncError + ' (내장/캐시 기본값으로 계속 동작)';
      isError = true;
    } else if (rec && rec.config) {
      var recUrlOk = !rec.url || rec.url === url;
      text = '마지막 동기화: ' + (formatRemoteTime(rec.fetchedAt) || '알 수 없음') +
        (rec.version ? ' · 버전 ' + rec.version : '') +
        (rec.updatedAt ? ' · 원격 수정 ' + rec.updatedAt : '');
      if (!recUrlOk) text += ' (주소가 바뀌어 새 주소로 다시 동기화가 필요합니다)';
    } else if (!url) {
      text = '원격 URL이 비어 있어 내장 기본값만으로 동작 중입니다.';
    } else if (state.remoteLastCheckFailed) {
      text = '내장 기본값으로 동작 중입니다. (원격 설정이 아직 게시되지 않았거나 오프라인 — 게시되면 자동으로 반영)';
    } else {
      text = '원격 설정을 아직 확인하지 않았습니다. 패널을 다시 열거나 [지금 동기화]를 눌러 주세요.';
    }
    el.remoteConfigStatus.textContent = text;
    el.remoteConfigStatus.classList.toggle('error', isError);
  }

  /* 적용된 원격 설정을 상태(프리셋·모델 선택)에 반영.
   * 사용자가 직접 바꾼 프리셋 값과 API 키·블로그 아이디는 건드리지 않음. */
  function applyRemoteConfigToState(cfg) {
    var res = AI.applyRemoteConfig(cfg);
    if (!res) return null;
    if (!state.preset) state.preset = defaultPreset();
    var prev = res.previous || {};
    var applied = res.applied || {};

    if (applied.signature) {
      var curSig = String(state.preset.signature || '');
      if (!curSig.trim() || curSig === prev.signature || curSig === applied.signature) state.preset.signature = applied.signature;
    }
    if (applied.hashtags) {
      var curTags = String(state.preset.hashtags || '');
      if (!curTags.trim() || curTags === prev.hashtags || curTags === applied.hashtags) state.preset.hashtags = applied.hashtags;
    }
    if (applied.styleSamples) {
      var curSamples = String(state.preset.styleSamples || '');
      if (!curSamples.trim() || curSamples === prev.styleSamples || curSamples === applied.styleSamples) state.preset.styleSamples = applied.styleSamples;
    }

    var newDefaults = res.defaultModels || {};
    var prevDefs = prev.defaultModels || {};
    if (!state.settings.models) state.settings.models = {};
    ['gemini', 'openai', 'anthropic'].forEach(function (p) {
      var info = AI.PROVIDERS[p];
      if (!info) return;
      var cur = state.settings.models[p];
      if ((!cur || cur === prevDefs[p]) && newDefaults[p]) state.settings.models[p] = newDefaults[p];
    });
    return res;
  }

  function refreshUiAfterRemote() {
    if (el.presetSignature) el.presetSignature.value = state.preset.signature || '';
    if (el.presetHashtags) el.presetHashtags.value = state.preset.hashtags || '';
    if (el.presetSamples) el.presetSamples.value = state.preset.styleSamples || '';
    if (el.providerSelect) renderModelSelect(el.providerSelect.value || state.settings.provider || 'gemini');
    applyClosingBannerLinks();
    renderPreview();
    renderRemoteConfigStatus();
  }

  async function syncRemoteConfig(manual) {
    var url = String((el.remoteConfigUrlInput && el.remoteConfigUrlInput.value) || state.settings.remoteConfigUrl || '').trim();
    if (!url) {
      if (manual) {
        state.remoteSyncError = '';
        renderRemoteConfigStatus();
        toast('원격 설정 URL을 먼저 입력해 주세요. (비워 두면 내장 기본값으로 동작)');
      }
      return null;
    }
    if (state.remoteSyncBusy) return null;
    state.remoteSyncBusy = true;
    state.remoteSyncError = '';
    renderRemoteConfigStatus();
    try {
      var cfg = await AI.fetchRemoteConfig(url, manual ? 12000 : 6000);
      var fetchedAt = new Date().toISOString();
      state.remoteConfig = { url: url, version: cfg.version || '', updatedAt: cfg.updatedAt || '', fetchedAt: fetchedAt, config: cfg };
      await storageSet(oneKey(STORAGE.remoteConfig, state.remoteConfig));
      applyRemoteConfigToState(cfg);
      await saveSettingsNow();
      await savePresetNow();
      state.remoteSyncError = '';
      state.remoteLastCheckFailed = false;
      refreshUiAfterRemote();
      if (manual) toast('원격 설정을 동기화했어요' + (cfg.version ? ' (버전 ' + cfg.version + ')' : ''));
      return cfg;
    } catch (err) {
      var emsg = (err && err.message) || '원격 설정을 불러오지 못했어요.';
      if (manual) {
        state.remoteSyncError = emsg;
        toast(emsg);
      } else {
        /* 배경 자동 동기화 실패(404·오프라인 등)는 눈에 띄지 않게 조용히 내장/캐시 기본값 유지 */
        state.remoteSyncError = '';
        state.remoteLastCheckFailed = true;
      }
      return null;
    } finally {
      state.remoteSyncBusy = false;
      renderRemoteConfigStatus();
    }
  }

  /* ---------------------------------------------------------------------------
   * AI 초안 생성
   * ------------------------------------------------------------------------- */
  function showGenerateError(msg, showSettingsLink) {
    el.generateErrorText.textContent = msg;
    el.generateError.classList.remove('hidden');
    el.btnErrorGoSettings.classList.toggle('hidden', !showSettingsLink);
  }

  function clearGenerateError() {
    el.generateErrorText.textContent = '';
    el.generateError.classList.add('hidden');
    el.btnErrorGoSettings.classList.add('hidden');
  }

  function setGenerating(on, fromResult) {
    state.generating = !!on;
    el.btnGenerate.disabled = state.generating;
    el.btnRegenerate.disabled = state.generating;
    el.btnGenerate.classList.toggle('loading', state.generating);
    if (state.generating) {
      el.btnGenerate.innerHTML = '<span class="btn-emoji">✨</span> AI가 대한승강기 스타일로 쓰는 중…';
      el.btnRegenerate.textContent = '↻ 생성 중…';
    } else {
      el.btnGenerate.innerHTML = '<span class="btn-emoji">✨</span> AI 초안 생성';
      el.btnRegenerate.textContent = '↻ 초안 다시 생성';
    }
    updateInjectButton();
  }

  async function handleGenerate(opts) {
    opts = opts || {};
    if (state.generating) return;

    clearGenerateError();
    clearInjectStatus();
    hideOverwriteConfirm();

    await commitSettingsFromUI();
    var cfg = currentProviderConfig();
    var topic = el.topicInput.value.trim();
    var notes = el.notesInput.value.trim();
    readFormFromUI();
    saveFormDebounced();

    if (!topic && !notes && state.photos.length === 0) {
      var needMsg = '주제·참고 메모·사진 중 하나는 입력해 주세요. 짧은 주제 한 줄만 있어도 대한승강기 스타일로 완성돼요.';
      if (opts.fromResult) { switchTab('write'); }
      showGenerateError(needMsg, false);
      el.topicInput.focus();
      return;
    }
    if (!cfg.apiKey) {
      var keyMsg = 'API 키가 아직 없어요. [설정 · 프리셋] 탭에서 먼저 ' + cfg.label + ' API 키를 입력해 주세요.';
      if (opts.fromResult) { switchTab('write'); }
      showGenerateError(keyMsg, true);
      return;
    }

    setGenerating(true, opts.fromResult);
    try {
      var photosPayload = state.photos.map(function (p) {
        return { dataUrl: p.dataUrl, mime: p.mime, memo: p.memo };
      });

      var result = await AI.generateDraft({
        provider: cfg.provider,
        model: cfg.model,
        apiKey: cfg.apiKey,
        topic: topic,
        notes: notes,
        tone: el.toneSelect.value,
        length: el.lengthSelect.value,
        options: {
          subheadings: el.optSubheadings.checked,
          shortParagraphs: el.optShortParagraphs.checked,
          hashtags: el.optHashtags.checked,
          closing: el.optClosing.checked
        },
        signature: state.preset.signature || '',
        fixedHashtags: state.preset.hashtags || '',
        styleSamples: state.preset.styleSamples || '',
        photos: photosPayload
      });

      state.draft = {
        title: result.title || '',
        body: result.body || '',
        hashtags: result.hashtagsText || '',
        thumbnail: result.thumbnail || AI.buildThumbnail(null, result.title || '', { topic: topic }, result.body || '')
      };
      renderDraftUI();
      saveDraftNow();
      switchTab('result');
      clearInjectStatus();
      toast('초안을 만들었어요 (' + state.draft.body.length.toLocaleString() + '자)');

      if (el.autoInjectToggle.checked) {
        await attemptAutoInject();
      }
    } catch (err) {
      var msg = (err && err.message) || '글을 생성하지 못했어요. 잠시 후 다시 시도해 주세요.';
      var isKeyIssue = err && (err.code === 'NO_API_KEY' || err.code === 'INVALID_KEY' || err.code === 'FORBIDDEN');
      if (opts.fromResult) {
        switchTab('result');
        showInjectStatus('error', msg);
      } else {
        showGenerateError(msg, isKeyIssue);
      }
    } finally {
      setGenerating(false, opts.fromResult);
    }
  }

  /* ---------------------------------------------------------------------------
   * 네이버 블로그 탭 통신
   * ------------------------------------------------------------------------- */
  function getActiveTab() {
    return new Promise(function (resolve) {
      try {
        chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
          void chrome.runtime.lastError;
          resolve(tabs && tabs[0] ? tabs[0] : null);
        });
      } catch (e) { resolve(null); }
    });
  }

  function sendTabMessage(tabId, msg, timeoutMs) {
    return new Promise(function (resolve) {
      var settled = false;
      var timer = setTimeout(function () {
        if (!settled) { settled = true; resolve(null); }
      }, timeoutMs || 4000);
      function done(resp) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(resp || null);
      }
      try {
        chrome.tabs.sendMessage(tabId, msg, function (resp) {
          void chrome.runtime.lastError;
          done(resp);
        });
      } catch (e) {
        done(null);
      }
    });
  }

  function isBlogUrl(url) {
    return typeof url === 'string' && url.indexOf('https://blog.naver.com/') === 0;
  }

  async function injectContentScript(tabId) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tabId, allFrames: true }, files: ['content.js'] });
      return true;
    } catch (e) {
      try {
        await chrome.scripting.executeScript({ target: { tabId: tabId }, files: ['content.js'] });
        return true;
      } catch (e2) {
        return false;
      }
    }
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  async function pingActiveTab() {
    var tab = await getActiveTab();
    if (!tab) return { status: 'disconnected', tabId: null, tabUrl: '', info: null };
    var url = tab.url || '';
    var blog = isBlogUrl(url);

    var resp = await sendTabMessage(tab.id, { type: 'NBA_PING' }, 2200);
    if (!resp && blog) {
      /* 확장 설치/재로드 전에 열려 있던 탭: content.js 를 직접 주입 후 재시도 */
      var injected = await injectContentScript(tab.id);
      if (injected) {
        await sleep(350);
        resp = await sendTabMessage(tab.id, { type: 'NBA_PING' }, 2200);
      }
    }
    if (resp && resp.isEditor) {
      return { status: 'connected', tabId: tab.id, tabUrl: url, info: resp };
    }
    if (blog) return { status: 'blog_not_editor', tabId: tab.id, tabUrl: url, info: null };
    return { status: 'disconnected', tabId: tab.id, tabUrl: url, info: null };
  }

  var connectionBusy = false;
  async function refreshConnection(opts) {
    if (connectionBusy) return state.connection;
    connectionBusy = true;
    if (!opts || !opts.silent) renderStatus({ status: 'checking' });
    var conn;
    try {
      conn = await pingActiveTab();
    } catch (e) {
      conn = { status: 'disconnected', tabId: null, tabUrl: '', info: null };
    }
    connectionBusy = false;
    state.connection = conn;
    renderStatus(conn);
    updateAutoInjectDefault(conn);
    return conn;
  }

  function renderStatus(conn) {
    var status = (conn && conn.status) || 'checking';
    var text = '연결 확인 중…';
    var dot = 'status-checking';
    if (status === 'connected') {
      dot = 'status-connected';
      text = '네이버 블로그 글쓰기 화면 연결됨';
      if (conn.info && conn.info.hasExistingContent) text += ' · 기존 글 있음';
    } else if (status === 'blog_not_editor') {
      dot = 'status-warn';
      text = '블로그 페이지 감지 · [글쓰기] 화면을 열어 주세요';
    } else if (status === 'disconnected') {
      dot = 'status-off';
      text = '네이버 블로그 글쓰기 화면에 연결되지 않음';
    }
    el.statusDot.className = 'status-dot ' + dot;
    el.statusText.textContent = text;
    el.statusText.title = text;
  }

  async function openWritePage() {
    var tab = await getActiveTab();
    var blogId = (el.blogIdInput.value || state.settings.blogId || '').trim();
    if (!blogId && tab && tab.url) {
      var u = tab.url;
      var m = /[?&]blogId=([A-Za-z0-9_]+)/.exec(u);
      if (!m) m = /blog\.naver\.com\/([A-Za-z0-9_]+)(?:[/?#]|$)/.exec(u);
      if (m && !/^(Post|GoBlog|MyBlog|PostList|PostWriteForm|PostView|ProYellow|api|widget)/i.test(m[1])) {
        blogId = m[1];
      }
    }
    var url = blogId
      ? 'https://blog.naver.com/PostWriteForm.naver?blogId=' + encodeURIComponent(blogId)
      : 'https://blog.naver.com/GoBlogWrite.naver';
    try {
      await chrome.tabs.create({ url: url });
    } catch (e) {
      window.open(url, '_blank');
    }
  }

  /* ---------------------------------------------------------------------------
   * 자동 입력 (★ 발행 버튼은 절대 누르지 않음)
   * ------------------------------------------------------------------------- */
  function showInjectStatus(kind, msg) {
    el.injectStatus.className = 'alert ' + kind;
    el.injectStatus.textContent = msg;
    el.injectStatus.classList.remove('hidden');
  }

  function clearInjectStatus() {
    el.injectStatus.textContent = '';
    el.injectStatus.className = 'alert hidden';
  }

  function hideOverwriteConfirm() {
    el.overwriteConfirm.classList.add('hidden');
    el.existingPreview.innerHTML = '';
  }

  function showOverwriteConfirm(existing) {
    el.existingPreview.innerHTML = '';
    function addLine(text) {
      var d = document.createElement('div');
      d.textContent = text;
      el.existingPreview.appendChild(d);
    }
    addLine('현재 제목: ' + (existing.title ? existing.title : '(비어 있음)'));
    addLine('현재 본문: ' + (existing.bodyLength || 0) + '자' + (existing.bodyPreview ? ' — "' + existing.bodyPreview + '"' : ''));
    if (existing.hasNonText) {
      addLine('사진·표 등 텍스트 외 요소도 포함되어 있어 함께 지워질 수 있습니다.');
    }
    el.overwriteConfirm.classList.remove('hidden');
    try { el.overwriteConfirm.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
  }

  async function sendToBlog(payload) {
    var tab = await getActiveTab();
    if (!tab) return null;
    var resp = await sendTabMessage(tab.id, { type: 'NBA_INJECT', payload: payload }, 45000);
    if (!resp && isBlogUrl(tab.url || '')) {
      var injected = await injectContentScript(tab.id);
      if (injected) {
        await sleep(350);
        resp = await sendTabMessage(tab.id, { type: 'NBA_INJECT', payload: payload }, 45000);
      }
    }
    return resp;
  }

  async function fallbackToClipboard(message) {
    var copied = await copyBodyFormatted(true);
    var suffix = copied
      ? ' 본문은 서식과 함께 클립보드에 복사해 두었어요.'
      : ' [본문 복사] 버튼으로 본문을 복사한 뒤 붙여넣어 주세요.';
    showInjectStatus('warn', message + suffix);
  }

  function hasPhotoMarkers() {
    return /\[사진\s*\d+\]/.test(el.bodyInput.value || '');
  }

  async function requestInject(overwrite) {
    if (state.injecting) return;

    var title = el.titleInput.value.trim();
    var body = el.bodyInput.value.trim();
    if (!title) { showInjectStatus('error', '제목을 먼저 입력해 주세요.'); return; }
    if (!body) { showInjectStatus('error', '본문을 먼저 입력해 주세요.'); return; }

    hideOverwriteConfirm();
    state.injecting = true;
    updateInjectButton();
    showInjectStatus('info', '네이버 블로그 에디터에 입력하는 중… 잠시만 기다려 주세요.');

    var payload = {
      title: title,
      body: body,
      bodyHtml: AI.buildBodyHtml(body),
      bodyText: AI.bodyToPlainText(body),
      overwrite: !!overwrite
    };

    var res = await sendToBlog(payload);
    state.injecting = false;
    updateInjectButton();

    if (!res) {
      await fallbackToClipboard('네이버 블로그 글쓰기 화면에 연결되지 않았어요. 글쓰기 화면을 연 뒤 다시 시도하거나, 아래 방법으로 직접 붙여넣어 주세요: 글쓰기 화면에서 제목을 입력하고 본문을 클릭한 뒤 Ctrl+V(맥은 ⌘V). 제목은 [제목 복사] 버튼으로 복사할 수 있어요.');
      return;
    }

    if (res.needConfirm) {
      showOverwriteConfirm(res.existing || {});
      showInjectStatus('warn', '에디터에 기존 내용이 있어요. 덮어쓸지 아래에서 확인해 주세요. (취소하면 에디터 내용은 그대로 남습니다)');
      return;
    }

    if (res.ok) {
      var msg = '✅ 네이버 블로그에 입력했어요! 제목 ' + (res.titleInjected ? '완료' : '확인 필요') + ' · 본문 ' + (res.bodyInjected ? '완료' : '확인 필요');
      if (res.warnings && res.warnings.length) msg += ' (' + res.warnings.join(' / ') + ')';
      if (!res.verified) msg += ' — 본문 일치 여부를 완전히 확인하지 못했으니 에디터 내용을 한번 확인해 주세요.';
      if (hasPhotoMarkers()) msg += ' 사진은 [사진 N] 표시 위치에 직접 추가해 주세요.';
      msg += ' 발행 버튼은 직접 눌러 주세요 (자동 발행 없음).';
      showInjectStatus(res.verified ? 'success' : 'warn', msg);
      toast('에디터에 입력했어요! 발행은 직접 눌러 주세요.');
      refreshConnection({ silent: true });
      return;
    }

    var reasonMap = {
      NO_EDITOR: '글쓰기 화면을 찾지 못했어요.',
      CLEAR_FAILED: '기존 내용을 자동으로 지우지 못했어요.',
      NO_BODY_AREA: '본문 입력 영역을 찾지 못했어요.',
      NO_INPUT_BUFFER: '에디터 입력 영역(Input Buffer)을 찾지 못했어요.',
      INJECT_FAILED: '자동 입력이 반영되지 않았어요.',
      MISMATCH: '본문 일부만 입력되었거나 내용이 예상과 달라요.',
      EMPTY_BODY: '입력할 본문이 없어요.'
    };
    var reason = reasonMap[res.code] || res.message || '자동 입력에 실패했어요.';
    var guide = res.code === 'CLEAR_FAILED' || res.code === 'MISMATCH'
      ? ' 에디터에 잘못 들어간 내용이 있다면 에디터에서 Ctrl+A → Backspace로 지워 주세요.'
      : '';
    await fallbackToClipboard(reason + guide + ' 대신 클립보드에 복사한 본문을 에디터 본문에 클릭한 뒤 Ctrl+V(맥은 ⌘V)로 붙여넣어 주세요. 제목은 [제목 복사] 버튼으로 복사할 수 있어요.');
  }

  async function attemptAutoInject() {
    if (!el.titleInput.value.trim() || !el.bodyInput.value.trim()) return;
    await refreshConnection({ silent: true });
    var conn = state.connection;
    if (!conn || conn.status !== 'connected') {
      /* 폴링과 겹쳐 이전 상태일 수 있으므로 한 번 직접 확인 */
      try {
        conn = await pingActiveTab();
        state.connection = conn;
        renderStatus(conn);
        updateAutoInjectDefault(conn);
      } catch (e) { conn = state.connection; }
    }
    if (!conn || conn.status !== 'connected') {
      showInjectStatus('warn', '초안은 완성됐지만 지금은 네이버 블로그 글쓰기 화면이 연결되어 있지 않아 자동 입력을 건너뛰었어요. 글쓰기 화면을 연 뒤 [네이버 블로그에 자동 입력] 버튼을 눌러 주세요.');
      return;
    }
    await requestInject(false);
  }

  /* ---------------------------------------------------------------------------
   * 설정 · API 키 · 연결 테스트
   * ------------------------------------------------------------------------- */
  function renderProviderUI() {
    var provider = state.settings.provider || 'gemini';
    if (!AI.PROVIDERS[provider]) provider = 'gemini';
    el.providerSelect.value = provider;
    renderModelSelect(provider);
    var keys = state.settings.apiKeys || {};
    el.apiKeyInput.value = keys[provider] || '';
    el.apiKeyInput.type = 'password';
    el.btnToggleKey.textContent = '👁';
    setSaveStatus(el.keySaveStatus, '', false);
    el.testResult.className = 'alert hidden';
    el.testResult.textContent = '';
  }

  function renderModelSelect(provider) {
    var info = AI.PROVIDERS[provider];
    var current = (state.settings.models && state.settings.models[provider]) || info.defaultModel;
    el.modelSelect.innerHTML = '';
    var isPreset = false;
    info.models.forEach(function (m) {
      var opt = document.createElement('option');
      opt.value = m.value;
      opt.textContent = m.label;
      if (m.value === current) isPreset = true;
      el.modelSelect.appendChild(opt);
    });
    var customOpt = document.createElement('option');
    customOpt.value = '__custom__';
    customOpt.textContent = '직접 입력…';
    el.modelSelect.appendChild(customOpt);

    if (isPreset) {
      el.modelSelect.value = current;
      el.customModelWrap.classList.add('hidden');
      el.customModelInput.value = '';
    } else {
      el.modelSelect.value = '__custom__';
      el.customModelWrap.classList.remove('hidden');
      el.customModelInput.value = current;
    }
    el.getKeyLink.href = info.keyUrl;
  }

  function currentProviderConfig() {
    var provider = el.providerSelect.value || state.settings.provider || 'gemini';
    var info = AI.PROVIDERS[provider] || AI.PROVIDERS.gemini;
    var mv = el.modelSelect.value;
    var model = mv === '__custom__' ? el.customModelInput.value.trim() : mv;
    if (!model) model = (state.settings.models && state.settings.models[provider]) || info.defaultModel;
    return {
      provider: provider,
      model: model,
      apiKey: el.apiKeyInput.value.trim(),
      label: info.label
    };
  }

  async function commitSettingsFromUI() {
    var provider = el.providerSelect.value || state.settings.provider || 'gemini';
    if (!AI.PROVIDERS[provider]) provider = 'gemini';
    if (!state.settings.models) state.settings.models = {};
    if (!state.settings.apiKeys) state.settings.apiKeys = {};
    state.settings.provider = provider;

    var mv = el.modelSelect.value;
    if (mv === '__custom__') {
      var custom = el.customModelInput.value.trim();
      if (custom) state.settings.models[provider] = custom;
    } else if (mv) {
      state.settings.models[provider] = mv;
    }
    state.settings.apiKeys[provider] = el.apiKeyInput.value.trim();
    state.settings.blogId = el.blogIdInput.value.trim();
    await saveSettingsNow();
    return state.settings;
  }

  var keyAutoSaveTimer = null;
  function scheduleKeyAutoSave() {
    var provider = el.providerSelect.value || 'gemini';
    if (keyAutoSaveTimer) clearTimeout(keyAutoSaveTimer);
    keyAutoSaveTimer = setTimeout(async function () {
      keyAutoSaveTimer = null;
      if (!state.settings.apiKeys) state.settings.apiKeys = {};
      state.settings.apiKeys[provider] = el.apiKeyInput.value.trim();
      await saveSettingsNow();
      setSaveStatus(el.keySaveStatus, '자동 저장됨 ✓', true);
    }, 650);
  }

  async function saveApiKeyNow(showMsg) {
    if (keyAutoSaveTimer) { clearTimeout(keyAutoSaveTimer); keyAutoSaveTimer = null; }
    var provider = el.providerSelect.value || 'gemini';
    if (!state.settings.apiKeys) state.settings.apiKeys = {};
    state.settings.apiKeys[provider] = el.apiKeyInput.value.trim();
    await saveSettingsNow();
    if (showMsg) {
      setSaveStatus(el.keySaveStatus, '저장되었습니다 ✓', true);
      toast('API 키를 이 브라우저에만 저장했어요.');
    }
  }

  async function handleTestApi() {
    if (state.testRunning) return;
    state.testRunning = true;
    el.btnTestApi.disabled = true;
    el.testResult.className = 'alert info';
    el.testResult.textContent = 'AI 서버에 연결을 확인하는 중…';
    el.testResult.classList.remove('hidden');
    try {
      await commitSettingsFromUI();
      var cfg = currentProviderConfig();
      if (!cfg.apiKey) {
        throw new Error('API 키를 먼저 입력해 주세요.');
      }
      var res = await AI.testConnection({ provider: cfg.provider, model: cfg.model, apiKey: cfg.apiKey });
      el.testResult.className = 'alert success';
      el.testResult.textContent = '연결 성공 ✓ (' + cfg.label + ' · ' + cfg.model + ' · ' + (res.latencyMs / 1000).toFixed(1) + '초)' +
        (res.text ? ' — 응답: "' + res.text + '"' : '');
    } catch (err) {
      el.testResult.className = 'alert error';
      el.testResult.textContent = (err && err.message) || '연결 테스트에 실패했어요.';
    } finally {
      state.testRunning = false;
      el.btnTestApi.disabled = false;
    }
  }

  /* ---------------------------------------------------------------------------
   * 프리셋
   * ------------------------------------------------------------------------- */
  function renderPresetFields() {
    var tone = state.preset.tone || 'daesung';
    if (!findOptionValue(AI.TONES, tone)) tone = 'daesung';
    el.presetToneSelect.value = tone;
    var len = state.preset.length || 'medium';
    if (!findOptionValue(AI.LENGTHS, len)) len = 'medium';
    el.presetLengthSelect.value = len;
    el.presetSignature.value = state.preset.signature || '';
    el.presetHashtags.value = state.preset.hashtags || '';
    el.presetSamples.value = state.preset.styleSamples || '';
    el.blogIdInput.value = state.settings.blogId || '';
    if (el.remoteConfigUrlInput) el.remoteConfigUrlInput.value = state.settings.remoteConfigUrl || '';
  }

  async function handleSavePreset() {
    state.preset = {
      tone: el.presetToneSelect.value,
      length: el.presetLengthSelect.value,
      signature: el.presetSignature.value,
      hashtags: el.presetHashtags.value,
      styleSamples: el.presetSamples.value
    };
    await commitSettingsFromUI();
    await savePresetNow();
    el.toneSelect.value = state.preset.tone;
    el.lengthSelect.value = state.preset.length;
    readFormFromUI();
    saveFormDebounced();
    setSaveStatus(el.presetStatus, '프리셋을 저장했어요 ✓ (글쓰기 탭 기본 말투·길이에도 적용됩니다)', true);
    toast('프리셋이 저장되었어요.');
  }

  function handleLoadPreset() {
    el.toneSelect.value = state.preset.tone || 'daesung';
    el.lengthSelect.value = state.preset.length || 'medium';
    readFormFromUI();
    saveFormDebounced();
    setSaveStatus(el.presetStatus, '저장된 프리셋을 글쓰기 탭에 불러왔어요 ✓', true);
    toast('저장된 프리셋을 불러왔어요.');
  }

  async function handleResetPreset() {
    state.preset = defaultPreset();
    renderPresetFields();
    await savePresetNow();
    el.toneSelect.value = state.preset.tone;
    el.lengthSelect.value = state.preset.length;
    readFormFromUI();
    saveFormDebounced();
    setSaveStatus(el.presetStatus, '대한승강기 기본값으로 되돌렸어요 ✓', true);
    toast('대한승강기 기본 프리셋으로 되돌렸어요.');
  }

  /* ---------------------------------------------------------------------------
   * 이벤트 연결
   * ------------------------------------------------------------------------- */
  function bindEvents() {
    /* 탭 */
    el.tabBtns.forEach(function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-tab')); });
    });

    /* 상태 바 */
    el.btnRefreshStatus.addEventListener('click', function () {
      refreshConnection();
      toast('연결 상태를 다시 확인했어요.');
    });
    el.btnOpenWrite.addEventListener('click', openWritePage);

    /* 글쓰기 폼 */
    el.topicInput.addEventListener('input', function () { readFormFromUI(); saveFormDebounced(); clearGenerateError(); });
    el.notesInput.addEventListener('input', function () { readFormFromUI(); saveFormDebounced(); });
    el.toneSelect.addEventListener('change', function () { readFormFromUI(); saveFormDebounced(); });
    el.lengthSelect.addEventListener('change', function () { readFormFromUI(); saveFormDebounced(); });
    [el.optSubheadings, el.optShortParagraphs, el.optHashtags, el.optClosing].forEach(function (cb) {
      cb.addEventListener('change', function () { readFormFromUI(); saveFormDebounced(); });
    });

    /* 자동 입력 토글 */
    el.autoInjectToggle.addEventListener('change', function () {
      state.autoInjectTouched = true;
      state.form.autoInject = el.autoInjectToggle.checked;
      updateAutoInjectHint();
      saveFormDebounced();
    });

    /* 사진 */
    el.photoDropzone.addEventListener('click', function () { el.photoInput.click(); });
    el.photoDropzone.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); el.photoInput.click(); }
    });
    el.photoInput.addEventListener('change', function () {
      handleFiles(el.photoInput.files);
      el.photoInput.value = '';
    });
    ['dragenter', 'dragover'].forEach(function (type) {
      el.photoDropzone.addEventListener(type, function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        el.photoDropzone.classList.add('dragover');
      });
    });
    ['dragleave', 'dragend'].forEach(function (type) {
      el.photoDropzone.addEventListener(type, function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        el.photoDropzone.classList.remove('dragover');
      });
    });
    el.photoDropzone.addEventListener('drop', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      el.photoDropzone.classList.remove('dragover');
      if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length) {
        handleFiles(ev.dataTransfer.files);
      }
    });

    /* 생성 */
    el.btnGenerate.addEventListener('click', function () { handleGenerate({}); });
    el.btnErrorGoSettings.addEventListener('click', function () {
      switchTab('settings');
      el.apiKeyInput.focus();
    });

    /* 결과 편집 */
    el.titleInput.addEventListener('input', onDraftInput);
    el.bodyInput.addEventListener('input', onDraftInput);
    el.tagsInput.addEventListener('input', onDraftInput);

    /* 썸네일 이미지 문구 */
    [el.thumbBadge, el.thumbLine1, el.thumbLine2, el.thumbFooter].forEach(function (inp) {
      if (inp) inp.addEventListener('input', onThumbInput);
    });
    if (el.btnCopyThumb) {
      el.btnCopyThumb.addEventListener('click', function () {
        copyText(thumbnailCopyText(), '썸네일 문구를 복사했어요.');
      });
    }
    if (el.btnCopyBannerImg) el.btnCopyBannerImg.addEventListener('click', copyBannerImage);
    if (el.btnCopyClosingLinks) el.btnCopyClosingLinks.addEventListener('click', copyClosingLinks);

    el.btnCopyTitle.addEventListener('click', function () { copyText(el.titleInput.value, '제목을 복사했어요.'); });
    el.btnCopyBody.addEventListener('click', function () { copyBodyFormatted(false); });
    el.btnCopyTags.addEventListener('click', function () { copyText(el.tagsInput.value, '해시태그를 복사했어요.'); });
    el.btnRegenerate.addEventListener('click', function () { handleGenerate({ fromResult: true }); });

    el.btnInject.addEventListener('click', function () { requestInject(false); });
    el.btnConfirmOverwrite.addEventListener('click', function () {
      hideOverwriteConfirm();
      requestInject(true);
    });
    el.btnCancelOverwrite.addEventListener('click', function () {
      hideOverwriteConfirm();
      showInjectStatus('info', '덮어쓰기를 취소했어요. 에디터의 기존 내용은 그대로 남아 있습니다.');
    });

    /* 설정: 제공자/모델/키 */
    el.providerSelect.addEventListener('change', async function () {
      var provider = el.providerSelect.value;
      state.settings.provider = provider;
      renderModelSelect(provider);
      var keys = state.settings.apiKeys || {};
      el.apiKeyInput.value = keys[provider] || '';
      el.apiKeyInput.type = 'password';
      el.btnToggleKey.textContent = '👁';
      setSaveStatus(el.keySaveStatus, '', false);
      el.testResult.className = 'alert hidden';
      el.testResult.textContent = '';
      await saveSettingsNow();
    });

    el.modelSelect.addEventListener('change', async function () {
      var provider = el.providerSelect.value;
      if (el.modelSelect.value === '__custom__') {
        el.customModelWrap.classList.remove('hidden');
        if (!el.customModelInput.value.trim()) el.customModelInput.value = state.settings.models[provider] || '';
        el.customModelInput.focus();
      } else {
        el.customModelWrap.classList.add('hidden');
        state.settings.models[provider] = el.modelSelect.value;
        await saveSettingsNow();
      }
    });

    el.customModelInput.addEventListener('input', function () {
      var provider = el.providerSelect.value;
      var v = el.customModelInput.value.trim();
      if (!v) return;
      state.settings.models[provider] = v;
      saveSettingsDebounced();
    });

    el.apiKeyInput.addEventListener('input', scheduleKeyAutoSave);
    el.btnSaveKey.addEventListener('click', function () { saveApiKeyNow(true); });
    el.btnToggleKey.addEventListener('click', function () {
      var show = el.apiKeyInput.type === 'password';
      el.apiKeyInput.type = show ? 'text' : 'password';
      el.btnToggleKey.textContent = show ? '🙈' : '👁';
    });
    el.btnTestApi.addEventListener('click', handleTestApi);

    /* 프리셋 */
    el.presetToneSelect.addEventListener('change', function () { setSaveStatus(el.presetStatus, '저장 버튼을 눌러 프리셋에 반영하세요.', false); });
    el.presetLengthSelect.addEventListener('change', function () { setSaveStatus(el.presetStatus, '저장 버튼을 눌러 프리셋에 반영하세요.', false); });
    el.presetSignature.addEventListener('input', function () { setSaveStatus(el.presetStatus, '저장 버튼을 눌러 프리셋에 반영하세요.', false); });
    el.presetHashtags.addEventListener('input', function () { setSaveStatus(el.presetStatus, '저장 버튼을 눌러 프리셋에 반영하세요.', false); });
    el.presetSamples.addEventListener('input', function () { setSaveStatus(el.presetStatus, '저장 버튼을 눌러 프리셋에 반영하세요.', false); });
    el.blogIdInput.addEventListener('input', function () {
      state.settings.blogId = el.blogIdInput.value.trim();
      saveSettingsDebounced();
    });
    if (el.remoteConfigUrlInput) {
      el.remoteConfigUrlInput.addEventListener('input', function () {
        state.settings.remoteConfigUrl = el.remoteConfigUrlInput.value.trim();
        state.remoteSyncError = '';
        saveSettingsDebounced();
        renderRemoteConfigStatus();
      });
    }
    if (el.btnRemoteSync) {
      el.btnRemoteSync.addEventListener('click', async function () {
        state.settings.remoteConfigUrl = el.remoteConfigUrlInput ? el.remoteConfigUrlInput.value.trim() : state.settings.remoteConfigUrl;
        await saveSettingsNow();
        await syncRemoteConfig(true);
      });
    }
    el.btnSavePreset.addEventListener('click', handleSavePreset);
    el.btnLoadPreset.addEventListener('click', handleLoadPreset);
    el.btnResetPreset.addEventListener('click', handleResetPreset);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
