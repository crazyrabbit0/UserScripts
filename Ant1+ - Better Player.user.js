// ==UserScript==
// @name         Ant1+ - Better Player
// @namespace    https://github.com/crazyrabbit0
// @version      2.15.4
// @description  Plays locked episodes via free-source JWT authorization with hash resume #s2e2, episode/quality/speed/audio/subtitle controls, 10s seek, PiP, Media Session, prefetch, theater mode, draggable panel and fullscreen controls.
// @author       CrazyRabbit
// @match        https://watch.antennaplus.gr/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=antennaplus.gr
// @grant        none
// @license      GPL-3.0-or-later; http://www.gnu.org/licenses/gpl-3.0.txt
// @copyright    2026+, CrazyRabbit (https://github.com/crazyrabbit0)
// @homepageURL  https://github.com/crazyrabbit0/UserScripts
// @supportURL   https://github.com/crazyrabbit0/UserScripts/issues/new?assignees=crazyrabbit0&labels=help+wanted&template=&title=Ant1%2B%20-%20Better%20Player%20-%20Issue
// @downloadURL  https://github.com/crazyrabbit0/UserScripts/raw/refs/heads/master/Ant1+%20-%20Better%20Player.user.js
// @updateURL    https://github.com/crazyrabbit0/UserScripts/raw/refs/heads/master/Ant1+%20-%20Better%20Player.user.js
// @require      https://cdn.jsdelivr.net/npm/shaka-player@4.12.5/dist/shaka-player.compiled.js
// @run-at       document-idle
// @noframes
// ==/UserScript==

/* global shaka */
(() => {
  'use strict';

  // ANT1 live channel. Its packages include free so a free account may mint a JWT for it.
  const FREE_SOURCE_ID = '34d7eca4-b4eb-4abd-9497-3e81526184e9';
  const ACCOUNT_ID = '6415884360001';
  const OTT = 'https://antenna-ott.brightcove.services';
  const EDGE = 'https://edge-auth.api.brightcove.com/playback/v1';
  const JWT_EXPIRY_SKEW_SEC = 30;
  const SEEK_MAX_RETRIES = 10;
  const SEEK_RETRY_MS = 300;
  const HASH_MAX_RETRIES = 30;
  const HASH_RETRY_MS = 300;
  const AUTOPLAY_MAX_ATTEMPTS = 3;
  const AUTOPLAY_RETRY_MS = 1000;
  const RESUME_INTERVAL_MS = 2000;
  const FULLSCREEN_IDLE_MS = 3000;
  const SEEK_STEP_SEC = 10;
  const NATIVE_CONTROLS_BOTTOM_PX = 60;
  const DBLCLICK_DELAY_MS = 220;
  const QUALITY_STORAGE_KEY = 'ant_quality_height';
  const SPEED_STORAGE_KEY = 'ant_playback_rate';
  const AUDIO_LANG_STORAGE_KEY = 'ant_audio_lang';
  const TEXT_LANG_STORAGE_KEY = 'ant_text_lang';
  const RESUME_INDEX_KEY = 'ant_resume_index';
  const RESUME_MAX_ENTRIES = 50;
  const META_CACHE_MAX = 50;
  const STREAM_RETRY_MAX = 3;
  const COUNTDOWN_SEC = 5;
  const VOLUME_STEP = 0.05;
  const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2];
  const PANEL_MIN_STORAGE_KEY = 'ant_panel_min';
  const PANEL_THEATER_STORAGE_KEY = 'ant_panel_theater';
  const PANEL_POS_STORAGE_KEY = 'ant_panel_pos';
  const AUTO_ADVANCE_STORAGE_KEY = 'ant_auto_advance';
  const PREFETCH_LEAD_SEC = 60;
  const RESUME_NEAR_END_SEC = 5;
  const RESUME_NEAR_END_RATIO = 0.97;
  const TOAST_MS = 2200;
  const pageWin = window;
  const doc = pageWin.document;

  function pageFetch(url, opts) {
    return pageWin.fetch.call(pageWin, url, opts || {});
  }

  function decodePayload(jwt) {
    try {
      let p = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      while (p.length % 4) p += '=';
      const bin = atob(p);
      const json = decodeURIComponent(bin.split('').map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)).join(''));
      return JSON.parse(json);
    } catch {
      return null;
    }
  }

  function edgeError(body) {
    const e = Array.isArray(body) ? body[0] : body;
    if (!e) return 'unknown error';
    return (e.error_code || e.code || '') + ' ' + (e.message || '');
  }

  async function authorize(contentId, tok) {
    const r = await pageFetch(OTT + '/api/client/v1/user/authorizations/' + encodeURIComponent(contentId), {
      method: 'PUT',
      headers: { Authorization: 'Bearer ' + tok }
    });
    const j = await r.json().catch(() => null);
    return { status: r.status, body: j };
  }

  async function edgeVideo(videoId, jwt) {
    const r = await pageFetch(EDGE + '/accounts/' + ACCOUNT_ID + '/videos/' + encodeURIComponent(videoId), {
      headers: { Authorization: 'Bearer ' + jwt, Accept: 'application/json' }
    });
    const j = await r.json().catch(() => null);
    return { status: r.status, body: j };
  }

  if (doc.getElementById('ant1-panel')) return;

  const style = doc.createElement('style');
  style.textContent =
    '#ant1-panel{position:fixed;right:12px;bottom:12px;width:430px;max-width:92vw;z-index:2147483000;background:#111;color:#eee;border:1px solid #c33;border-radius:8px;font:12px/1.5 system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.5)}' +
    '#ant1-panel.theater{width:min(900px,94vw)}' +
    '#ant1-panel .hd{display:flex;justify-content:space-between;align-items:center;background:#7a1010;color:#fff;padding:6px 10px;border-radius:8px 8px 0 0;font-weight:700;cursor:move;user-select:none}' +
    '#ant1-panel .hd-actions{display:flex;align-items:center;gap:6px}' +
    '#ant1-theater,#ant1-min,#ant1-close{background:transparent;color:#fff;border:1px solid rgba(255,255,255,.35);border-radius:4px;width:24px;height:22px;line-height:18px;padding:0;cursor:pointer;font-weight:700}' +
    '#ant1-theater:hover,#ant1-min:hover,#ant1-close:hover{background:rgba(255,255,255,.18)}' +
    '#ant1-panel .bd{padding:8px 10px}' +
    '#ant1-panel video{margin:0;width:100%;background:#000;border-radius:0;display:block}' +
    '#ant1-video-wrap:fullscreen video{height:100%;object-fit:contain}' +
    '#ant1-video::-webkit-media-controls-fullscreen-button{display:none!important}' +
    '#ant1-video-wrap{position:relative;width:100%;background:#000;border-radius:4px;overflow:hidden}' +
    '#ant1-toast{position:absolute;top:52px;left:12px;z-index:12;max-width:calc(100% - 24px);background:rgba(0,0,0,.78);color:#fff;border-radius:6px;padding:4px 8px;font-size:11px;pointer-events:none;opacity:0;transition:opacity .2s}' +
    '#ant1-toast.show{opacity:1}' +
    '#ant1-countdown{position:absolute;bottom:68px;right:12px;z-index:13;display:none;align-items:center;gap:6px;background:rgba(0,0,0,.85);color:#fff;border:1px solid rgba(255,255,255,.25);border-radius:6px;padding:6px 10px;font-size:12px}' +
    '#ant1-countdown.show{display:flex}' +
    '#ant1-countdown button{background:#c33;color:#fff;border:0;border-radius:4px;padding:3px 8px;font-size:11px;cursor:pointer}' +
    '#ant1-countdown button#ant1-cd-cancel{background:#444}' +
    '#ant1-video-wrap .ov{background:rgba(0,0,0,.55);color:#fff;border:0;border-radius:6px;cursor:pointer;opacity:0;transition:opacity .2s}' +
    '#ant1-video-wrap:hover .ov{opacity:.85}' +
    '#ant1-video-wrap .ov:hover{background:rgba(0,0,0,.8)}' +
    '#ant1-video-wrap button.ov{position:absolute;z-index:10;width:42px;height:42px;font-size:20px}' +
    '#ant1-video-wrap #ant1-prev{top:50%;left:12px;transform:translateY(-50%)}' +
    '#ant1-video-wrap #ant1-next{top:50%;right:12px;transform:translateY(-50%)}' +
    '#ant1-video-wrap #ant1-back10{top:50%;left:60px;transform:translateY(-50%);font-size:12px;font-weight:700}' +
    '#ant1-video-wrap #ant1-fwd10{top:50%;right:60px;transform:translateY(-50%);font-size:12px;font-weight:700}' +
    '#ant1-top-bar{position:absolute;top:12px;left:12px;right:12px;z-index:11;display:flex;align-items:center;justify-content:flex-end;gap:4px;flex-wrap:wrap;pointer-events:none}' +
    '#ant1-top-bar>*{pointer-events:auto}' +
    '#ant1-episode-wrap{flex:0 1 auto;min-width:0;max-width:100%;height:30px;display:flex;align-items:center;padding:0 6px;box-sizing:border-box}' +
    '#ant1-settings-menu{display:none;align-items:center;gap:4px;flex-wrap:wrap}' +
    '#ant1-settings-menu.open{display:flex;position:absolute;top:36px;right:0;z-index:14;background:rgba(0,0,0,.85);border:1px solid rgba(255,255,255,.2);border-radius:6px;padding:4px}' +
    '#ant1-video-wrap:fullscreen #ant1-settings-btn{display:none}' +
    '#ant1-video-wrap:fullscreen #ant1-settings-menu{display:flex;position:static;background:transparent;border:0;padding:0}' +
    '#ant1-quality-wrap,#ant1-speed-wrap,#ant1-audio-wrap,#ant1-subs-wrap{flex:0 0 auto;height:30px;display:flex;align-items:center;padding:0 4px;box-sizing:border-box}' +
    '#ant1-episode-wrap select,#ant1-quality-wrap select,#ant1-speed-wrap select,#ant1-audio-wrap select,#ant1-subs-wrap select{min-width:0;max-width:100%;background:transparent;color:#fff;border:none;outline:none;font-size:11px;cursor:pointer}' +
    '#ant1-episode-wrap option,#ant1-quality-wrap option,#ant1-speed-wrap option,#ant1-audio-wrap option,#ant1-subs-wrap option{background:#111;color:#fff}' +
    '#ant1-top-bar #ant1-autoplay{position:static;flex:0 0 auto;width:auto;height:30px;padding:0 8px;font-size:11px;line-height:1;display:inline-flex;align-items:center;justify-content:center;white-space:nowrap}' +
    '#ant1-top-bar #ant1-autoplay[aria-pressed="false"]{opacity:.55}' +
    '#ant1-top-bar #ant1-settings-btn,#ant1-top-bar #ant1-pip,#ant1-top-bar #ant1-fs{position:static;flex-shrink:0;width:30px;height:30px;font-size:13px;line-height:1;display:inline-flex;align-items:center;justify-content:center;padding:0}' +
    '#ant1-video-wrap.ant1-idle{cursor:none}' +
    '#ant1-video-wrap.ant1-idle .ov{opacity:0;pointer-events:none}';
  doc.head.appendChild(style);

  const panel = doc.createElement('div');
  panel.id = 'ant1-panel';
  panel.style.display = 'none';
  panel.innerHTML =
    '<div class="hd" id="ant1-hd"><span>ANT1+ — Better Player</span>' +
      '<div class="hd-actions">' +
        '<button id="ant1-theater" title="Theater mode">↔</button>' +
        '<button id="ant1-min" title="Minimize">–</button>' +
        '<button id="ant1-close" title="Close">×</button>' +
      '</div>' +
    '</div>' +
    '<div class="bd" id="ant1-body">' +
      '<div id="ant1-video-wrap"><video id="ant1-video" controls controlslist="nofullscreen" playsinline preload="auto"></video>' +
        '<div id="ant1-toast"></div>' +
        '<div id="ant1-countdown"><span id="ant1-countdown-text"></span><button id="ant1-cd-now">Play now</button><button id="ant1-cd-cancel">Cancel</button></div>' +
        '<button id="ant1-prev" class="ov" title="Previous">&lt;</button>' +
        '<button id="ant1-back10" class="ov" title="Back 10s">-10s</button>' +
        '<button id="ant1-fwd10" class="ov" title="Forward 10s">+10s</button>' +
        '<button id="ant1-next" class="ov" title="Next">&gt;</button>' +
        '<div id="ant1-top-bar">' +
          '<div id="ant1-episode-wrap" class="epwrap ov"><select id="ant1-episode"></select></div>' +
          '<button id="ant1-settings-btn" class="ov" title="Settings" aria-expanded="false">⚙</button>' +
          '<div id="ant1-settings-menu">' +
            '<div id="ant1-quality-wrap" class="ov"><select id="ant1-quality" title="Quality"><option value="auto">Auto</option></select></div>' +
            '<div id="ant1-speed-wrap" class="ov"><select id="ant1-speed" title="Speed">' +
              '<option value="0.75">0.75x</option><option value="1" selected>1x</option><option value="1.25">1.25x</option><option value="1.5">1.5x</option><option value="2">2x</option>' +
            '</select></div>' +
            '<div id="ant1-audio-wrap" class="ov" style="display:none"><select id="ant1-audio" title="Audio"></select></div>' +
            '<div id="ant1-subs-wrap" class="ov" style="display:none"><select id="ant1-subs" title="Subtitles"><option value="off">Off</option></select></div>' +
            '<button id="ant1-autoplay" class="ov" title="Auto-play next episode" aria-pressed="true">Next: ON</button>' +
          '</div>' +
          '<button id="ant1-pip" class="ov" title="Picture-in-Picture">⧉</button>' +
          '<button id="ant1-fs" class="ov" title="Fullscreen">⛶</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  doc.body.appendChild(panel);

  const videoEl = doc.getElementById('ant1-video');
  const toastEl = doc.getElementById('ant1-toast');
  const bodyEl = doc.getElementById('ant1-body');
  const hdEl = doc.getElementById('ant1-hd');
  const theaterBtn = doc.getElementById('ant1-theater');
  const settingsBtn = doc.getElementById('ant1-settings-btn');
  const settingsMenu = doc.getElementById('ant1-settings-menu');
  const autoAdvanceBtn = doc.getElementById('ant1-autoplay');
  const speedSel = doc.getElementById('ant1-speed');
  const audioWrap = doc.getElementById('ant1-audio-wrap');
  const audioSel = doc.getElementById('ant1-audio');
  const subsWrap = doc.getElementById('ant1-subs-wrap');
  const subsSel = doc.getElementById('ant1-subs');
  const pipBtn = doc.getElementById('ant1-pip');
  const countdownEl = doc.getElementById('ant1-countdown');
  const countdownText = doc.getElementById('ant1-countdown-text');
  let toastTimer = null;
  let countdownTimer = null;
  let countdownTargetIndex = -1;
  let countdownRemaining = 0;

  if (pipBtn && !doc.pictureInPictureEnabled) {
    pipBtn.style.display = 'none';
  }

  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = String(msg);
    toastEl.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastTimer = null;
      toastEl.classList.remove('show');
    }, TOAST_MS);
  }

  function log(msg) {
    const text = String(msg);
    console.log(text);
    showToast(text.trim());
  }

  function loadBoolPref(key, fallback) {
    try {
      const raw = pageWin.localStorage.getItem(key);
      if (raw === null) return fallback;
      return raw === '1';
    } catch {
      return fallback;
    }
  }

  function saveBoolPref(key, val) {
    try { pageWin.localStorage.setItem(key, val ? '1' : '0'); } catch { /* ignore */ }
  }

  function blurControl(el) {
    if (el && typeof el.blur === 'function') el.blur();
  }

  function syncAutoAdvanceBtn() {
    if (!autoAdvanceBtn) return;
    autoAdvanceBtn.setAttribute('aria-pressed', autoAdvanceEnabled ? 'true' : 'false');
    autoAdvanceBtn.textContent = autoAdvanceEnabled ? 'Next: ON' : 'Next: OFF';
  }

  let autoAdvanceEnabled = loadBoolPref(AUTO_ADVANCE_STORAGE_KEY, true);
  syncAutoAdvanceBtn();
  if (autoAdvanceBtn) {
    autoAdvanceBtn.addEventListener('click', ev => {
      autoAdvanceEnabled = !autoAdvanceEnabled;
      saveBoolPref(AUTO_ADVANCE_STORAGE_KEY, autoAdvanceEnabled);
      syncAutoAdvanceBtn();
      blurControl(ev.target || autoAdvanceBtn);
    });
  }

  let panelTheater = loadBoolPref(PANEL_THEATER_STORAGE_KEY, false);
  if (panelTheater) panel.classList.add('theater');
  if (theaterBtn) {
    theaterBtn.addEventListener('click', ev => {
      panelTheater = !panelTheater;
      panel.classList.toggle('theater', panelTheater);
      saveBoolPref(PANEL_THEATER_STORAGE_KEY, panelTheater);
      blurControl(ev.target || theaterBtn);
    });
  }

  if (settingsBtn && settingsMenu) {
    settingsBtn.addEventListener('click', ev => {
      const open = settingsMenu.classList.toggle('open');
      settingsBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      blurControl(ev.target || settingsBtn);
    });
  }

  function applyPanelPos(right, bottom) {
    const maxRight = Math.max(0, (pageWin.innerWidth || 1280) - 80);
    const maxBottom = Math.max(0, (pageWin.innerHeight || 720) - 40);
    const clampedRight = Math.max(0, Math.min(maxRight, Math.round(right)));
    const clampedBottom = Math.max(0, Math.min(maxBottom, Math.round(bottom)));
    panel.style.right = clampedRight + 'px';
    panel.style.bottom = clampedBottom + 'px';
    panel.style.left = 'auto';
    panel.style.top = 'auto';
    return { right: clampedRight, bottom: clampedBottom };
  }

  try {
    const savedPos = JSON.parse(pageWin.localStorage.getItem(PANEL_POS_STORAGE_KEY) || 'null');
    if (savedPos && Number.isFinite(savedPos.right) && Number.isFinite(savedPos.bottom)) {
      applyPanelPos(savedPos.right, savedPos.bottom);
    }
  } catch { /* ignore */ }

  if (hdEl) {
    let dragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let dragStartRight = 0;
    let dragStartBottom = 0;
    hdEl.addEventListener('mousedown', ev => {
      if (ev.button !== 0 && ev.button !== undefined) return;
      const t = ev.target;
      if (t && String(t.tagName || '').toUpperCase() === 'BUTTON') return;
      const vw = pageWin.innerWidth || 1280;
      const vh = pageWin.innerHeight || 720;
      const rect = typeof panel.getBoundingClientRect === 'function' ? panel.getBoundingClientRect() : { right: vw - 12, bottom: vh - 12 };
      dragging = true;
      dragStartX = ev.clientX;
      dragStartY = ev.clientY;
      dragStartRight = vw - rect.right;
      dragStartBottom = vh - rect.bottom;
    });
    doc.addEventListener('mousemove', ev => {
      if (!dragging) return;
      applyPanelPos(dragStartRight - (ev.clientX - dragStartX), dragStartBottom - (ev.clientY - dragStartY));
    });
    doc.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      const right = parseFloat(panel.style.right);
      const bottom = parseFloat(panel.style.bottom);
      if (Number.isFinite(right) && Number.isFinite(bottom)) {
        try { pageWin.localStorage.setItem(PANEL_POS_STORAGE_KEY, JSON.stringify({ right, bottom })); } catch { /* ignore */ }
      }
    });
  }

  let panelMinimized = loadBoolPref(PANEL_MIN_STORAGE_KEY, false);
  if (bodyEl && panelMinimized) bodyEl.style.display = 'none';

  doc.getElementById('ant1-min').addEventListener('click', () => {
    panelMinimized = !panelMinimized;
    saveBoolPref(PANEL_MIN_STORAGE_KEY, panelMinimized);
    if (bodyEl) bodyEl.style.display = panelMinimized ? 'none' : '';
  });

  doc.getElementById('ant1-close').addEventListener('click', () => {
    cancelCountdown();
    stopResumeSaving(true);
    try { videoEl.pause(); } catch { /* ignore */ }
    if (doc.fullscreenElement === wrap) {
      Promise.resolve(doc.exitFullscreen()).catch(() => { /* ignore */ });
    }
    panel.style.display = 'none';
  });

  function revealPanel() {
    panel.style.display = '';
    if (bodyEl && !panelMinimized) bodyEl.style.display = '';
  }

  let player = null;
  let polyfillInstalled = false;
  let playbackGeneration = 0;
  let pendingSeekTimer = null;
  let pendingSeekHandler = null;
  let pendingAutoplayHandler = null;
  let cachedJwt = null;
  let cachedJwtExp = 0;
  let cachedSessionTok = null;
  let autoBusy = false;
  let currentEpisodeIndex = -1;
  let resumeTimer = null;
  let currentVideoId = null;
  let seekReady = false;
  let preferredQualityHeight = loadPreferredQuality();
  let qualityTracks = [];
  let audioTracksList = [];
  let textTracksList = [];
  let streamRetryCount = 0;
  let lastOttId = null;
  let currentEpisodeTitle = '';
  let prefetchedOttId = null;
  let prefetchInFlight = false;
  const metaCache = new Map();
  const edgeCache = new Map();
  let lastCardSignature = null;

  function cacheEdge(videoId, edge) {
    if (edgeCache.size >= META_CACHE_MAX) {
      const oldestKey = edgeCache.keys().next().value;
      if (oldestKey !== undefined) edgeCache.delete(oldestKey);
    }
    edgeCache.set(String(videoId), edge);
  }

  function updateMediaSession(title) {
    const ms = pageWin.navigator && pageWin.navigator.mediaSession;
    if (!ms) return;
    try {
      if (typeof pageWin.MediaMetadata === 'function') {
        ms.metadata = new pageWin.MediaMetadata({ title: title || 'ANT1+', artist: 'ANT1+' });
      }
    } catch { /* ignore */ }
  }

  function bindMediaSessionHandlers() {
    const ms = pageWin.navigator && pageWin.navigator.mediaSession;
    if (!ms || typeof ms.setActionHandler !== 'function') return;
    const handlers = {
      play: () => Promise.resolve(videoEl.play()).catch(() => { /* ignore */ }),
      pause: () => videoEl.pause(),
      previoustrack: () => navigateEpisode(-1),
      nexttrack: () => navigateEpisode(1),
      seekbackward: d => seekRelative(-((d && Number.isFinite(d.seekOffset) && d.seekOffset > 0) ? d.seekOffset : SEEK_STEP_SEC)),
      seekforward: d => seekRelative((d && Number.isFinite(d.seekOffset) && d.seekOffset > 0) ? d.seekOffset : SEEK_STEP_SEC),
    };
    for (const [action, fn] of Object.entries(handlers)) {
      try { ms.setActionHandler(action, fn); } catch { /* ignore */ }
    }
  }
  bindMediaSessionHandlers();

  async function prefetchNextEpisode() {
    if (prefetchInFlight || currentEpisodeIndex < 0) return;
    const list = lockedCards();
    const nextIdx = currentEpisodeIndex + 1;
    if (nextIdx >= list.length) return;
    const nextCard = list[nextIdx];
    const nextOttId = extractContentId(nextCard);
    if (!nextOttId || nextOttId === prefetchedOttId) return;
    const tok = pageWin.localStorage.getItem('session-token');
    if (!tok) return;
    prefetchedOttId = nextOttId;
    prefetchInFlight = true;
    try {
      let meta = metaCache.get(nextOttId);
      if (!meta) {
        const r = await pageFetch(OTT + '/api/client/v1/content/' + encodeURIComponent(nextOttId) + '?language=el', {
          headers: { Authorization: 'Bearer ' + tok }
        });
        meta = await r.json().catch(() => null);
        if (!r.ok || !meta) return;
        cacheMeta(nextOttId, meta);
      }
      if (!meta.external_id) return;
      const vid = String(meta.external_id);
      if (edgeCache.has(vid)) return;
      const jwt = await getFreeJwt(tok, false);
      if (!jwt) return;
      const edge = await edgeVideo(vid, jwt);
      if (edge.status === 200 && edge.body && edge.body.sources) {
        cacheEdge(vid, edge);
      }
    } catch {
      // Prefetch errors must not interrupt playback.
    } finally {
      prefetchInFlight = false;
    }
  }

  function loadStringPref(key) {
    try { return pageWin.localStorage.getItem(key) || null; } catch { return null; }
  }

  function saveStringPref(key, val) {
    try {
      if (val) pageWin.localStorage.setItem(key, String(val));
      else pageWin.localStorage.removeItem(key);
    } catch { /* ignore */ }
  }

  function applyPlaybackRate(rate, announce = true) {
    const r = Number(rate);
    if (!Number.isFinite(r) || r <= 0) return;
    videoEl.playbackRate = r;
    if (speedSel) speedSel.value = String(r);
    saveStringPref(SPEED_STORAGE_KEY, r === 1 ? null : String(r));
    if (announce) showToast('Speed: ' + r + 'x');
  }

  function stepPlaybackRate(dir) {
    const cur = Number.isFinite(videoEl.playbackRate) ? videoEl.playbackRate : 1;
    let idx = SPEED_OPTIONS.findIndex(v => v >= cur - 0.001);
    if (idx < 0) idx = 1;
    idx = Math.max(0, Math.min(SPEED_OPTIONS.length - 1, idx + dir));
    applyPlaybackRate(SPEED_OPTIONS[idx], true);
  }

  const savedSpeed = parseFloat(loadStringPref(SPEED_STORAGE_KEY) || '');
  if (SPEED_OPTIONS.includes(savedSpeed)) {
    applyPlaybackRate(savedSpeed, false);
  }

  function togglePiP() {
    if (!doc.pictureInPictureEnabled) return;
    if (doc.pictureInPictureElement) {
      Promise.resolve(doc.exitPictureInPicture()).catch(() => { /* ignore */ });
    } else if (typeof videoEl.requestPictureInPicture === 'function') {
      Promise.resolve(videoEl.requestPictureInPicture()).catch(() => { /* ignore */ });
    }
  }

  function cancelCountdown() {
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    countdownTargetIndex = -1;
    countdownRemaining = 0;
    if (countdownEl) countdownEl.classList.remove('show');
  }

  function startCountdown(targetIdx) {
    cancelCountdown();
    countdownTargetIndex = targetIdx;
    countdownRemaining = COUNTDOWN_SEC;
    if (countdownText) countdownText.textContent = 'Next episode in ' + countdownRemaining + 's';
    if (countdownEl) countdownEl.classList.add('show');
    countdownTimer = setInterval(() => {
      countdownRemaining--;
      if (countdownRemaining <= 0) {
        const nextIdx = countdownTargetIndex;
        cancelCountdown();
        if (nextIdx >= 0) playCardIndex(nextIdx);
        return;
      }
      if (countdownText) countdownText.textContent = 'Next episode in ' + countdownRemaining + 's';
    }, 1000);
  }

  function cacheMeta(ottId, meta) {
    if (metaCache.size >= META_CACHE_MAX) {
      const oldestKey = metaCache.keys().next().value;
      if (oldestKey !== undefined) metaCache.delete(oldestKey);
    }
    metaCache.set(ottId, meta);
  }

  function renderAudioSelect(activePlayer) {
    if (!audioSel) return;
    audioSel.innerHTML = '';
    audioTracksList = activePlayer && typeof activePlayer.getAudioTracks === 'function'
      ? (activePlayer.getAudioTracks() || [])
      : [];
    if (audioTracksList.length <= 1) {
      if (audioWrap) audioWrap.style.display = 'none';
      return;
    }
    if (audioWrap) audioWrap.style.display = '';
    const prefLang = loadStringPref(AUDIO_LANG_STORAGE_KEY);
    let selectedId = null;
    for (const tr of audioTracksList) {
      const o = doc.createElement('option');
      o.value = String(tr.id);
      o.textContent = tr.label || tr.language || ('Audio ' + tr.id);
      audioSel.appendChild(o);
      if (prefLang && tr.language === prefLang && selectedId === null) selectedId = tr.id;
    }
    if (selectedId !== null && typeof activePlayer.selectAudioTrack === 'function') {
      const match = audioTracksList.find(tr => tr.id === selectedId);
      if (match) {
        activePlayer.selectAudioTrack(match);
        audioSel.value = String(match.id);
        return;
      }
    }
    const active = audioTracksList.find(tr => tr.active) || audioTracksList[0];
    if (active) audioSel.value = String(active.id);
  }

  function renderSubsSelect(activePlayer) {
    if (!subsSel) return;
    subsSel.innerHTML = '';
    const offOpt = doc.createElement('option');
    offOpt.value = 'off';
    offOpt.textContent = 'Off';
    subsSel.appendChild(offOpt);
    textTracksList = activePlayer && typeof activePlayer.getTextTracks === 'function'
      ? (activePlayer.getTextTracks() || [])
      : [];
    if (!textTracksList.length) {
      if (subsWrap) subsWrap.style.display = 'none';
      return;
    }
    if (subsWrap) subsWrap.style.display = '';
    const prefLang = loadStringPref(TEXT_LANG_STORAGE_KEY);
    let match = null;
    for (const tr of textTracksList) {
      const o = doc.createElement('option');
      o.value = String(tr.id);
      o.textContent = tr.label || tr.language || ('Sub ' + tr.id);
      subsSel.appendChild(o);
      if (prefLang && tr.language === prefLang && !match) match = tr;
    }
    if (match && typeof activePlayer.selectTextTrack === 'function') {
      activePlayer.selectTextTrack(match);
      if (typeof activePlayer.setTextTrackVisibility === 'function') activePlayer.setTextTrackVisibility(true);
      subsSel.value = String(match.id);
    } else {
      subsSel.value = 'off';
    }
  }

  function applyAudioChoice(val) {
    if (!player || typeof player.selectAudioTrack !== 'function') return;
    const track = audioTracksList.find(tr => String(tr.id) === String(val));
    if (!track) return;
    player.selectAudioTrack(track);
    saveStringPref(AUDIO_LANG_STORAGE_KEY, track.language || null);
    renderQualitySelect(player);
    showToast('Audio: ' + (track.label || track.language || track.id));
  }

  function applySubsChoice(val) {
    if (!player) return;
    if (val === 'off') {
      if (typeof player.setTextTrackVisibility === 'function') player.setTextTrackVisibility(false);
      saveStringPref(TEXT_LANG_STORAGE_KEY, null);
      showToast('Subtitles: Off');
      return;
    }
    const track = textTracksList.find(tr => String(tr.id) === String(val));
    if (!track) return;
    if (typeof player.selectTextTrack === 'function') player.selectTextTrack(track);
    if (typeof player.setTextTrackVisibility === 'function') player.setTextTrackVisibility(true);
    saveStringPref(TEXT_LANG_STORAGE_KEY, track.language || null);
    showToast('Subtitles: ' + (track.label || track.language || track.id));
  }

  function loadPreferredQuality() {
    try {
      const raw = pageWin.localStorage.getItem(QUALITY_STORAGE_KEY);
      if (!raw || raw === 'auto') return null;
      const h = parseInt(raw, 10);
      return Number.isFinite(h) && h > 0 ? h : null;
    } catch {
      return null;
    }
  }

  function savePreferredQuality(height) {
    preferredQualityHeight = Number.isFinite(height) && height > 0 ? height : null;
    try {
      if (preferredQualityHeight) pageWin.localStorage.setItem(QUALITY_STORAGE_KEY, String(preferredQualityHeight));
      else pageWin.localStorage.removeItem(QUALITY_STORAGE_KEY);
    } catch { /* ignore */ }
  }

  function seekRelative(deltaSec) {
    const cur = Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0;
    let next = Math.max(0, cur + deltaSec);
    if (Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
      next = Math.min(videoEl.duration, next);
    }
    try {
      videoEl.currentTime = next;
      showToast((deltaSec >= 0 ? '+' : '') + deltaSec + 's');
    } catch { /* ignore seek before metadata */ }
  }

  function dedupeVariantTracks(tracks) {
    const active = tracks.find(tr => tr.active);
    const filtered = active && active.audioId !== undefined
      ? tracks.filter(tr => tr.audioId === active.audioId)
      : (active && active.language ? tracks.filter(tr => tr.language === active.language) : tracks);
    const byHeight = new Map();
    for (const tr of filtered) {
      const h = tr.height;
      if (!Number.isFinite(h) || h <= 0) continue;
      const prev = byHeight.get(h);
      if (!prev || (tr.bandwidth || 0) > (prev.bandwidth || 0)) {
        byHeight.set(h, tr);
      }
    }
    return Array.from(byHeight.values()).sort((a, b) => b.height - a.height);
  }

  function renderQualitySelect(activePlayer) {
    const sel = doc.getElementById('ant1-quality');
    if (!sel) return;
    sel.innerHTML = '';
    const autoOpt = doc.createElement('option');
    autoOpt.value = 'auto';
    autoOpt.textContent = 'Auto';
    sel.appendChild(autoOpt);
    if (!activePlayer || typeof activePlayer.getVariantTracks !== 'function') {
      qualityTracks = [];
      sel.value = 'auto';
      return;
    }
    qualityTracks = dedupeVariantTracks(activePlayer.getVariantTracks() || []);
    for (const tr of qualityTracks) {
      const o = doc.createElement('option');
      o.value = String(tr.id);
      o.textContent = tr.height + 'p';
      sel.appendChild(o);
    }
    if (preferredQualityHeight) {
      const match = qualityTracks.find(tr => tr.height === preferredQualityHeight);
      if (match) {
        activePlayer.configure({ abr: { enabled: false } });
        activePlayer.selectVariantTrack(match, true);
        sel.value = String(match.id);
        return;
      }
    }
    sel.value = 'auto';
  }

  function applyQualityChoice(val) {
    if (!player) return;
    if (val === 'auto') {
      savePreferredQuality(null);
      player.configure({ abr: { enabled: true } });
      return;
    }
    const track = qualityTracks.find(tr => String(tr.id) === String(val));
    if (!track) return;
    savePreferredQuality(track.height);
    player.configure({ abr: { enabled: false } });
    player.selectVariantTrack(track, true);
    showToast('Quality: ' + track.height + 'p');
  }

  function resumeKey(videoId) {
    return 'ant_resume_' + String(videoId);
  }

  function touchResumeIndex(videoId) {
    try {
      const raw = pageWin.localStorage.getItem(RESUME_INDEX_KEY);
      const list = raw ? JSON.parse(raw) : [];
      const arr = Array.isArray(list) ? list.filter(e => e && e.id && e.id !== String(videoId)) : [];
      arr.push({ id: String(videoId), ts: Date.now() });
      while (arr.length > RESUME_MAX_ENTRIES) {
        const oldest = arr.shift();
        if (oldest && oldest.id) pageWin.localStorage.removeItem(resumeKey(oldest.id));
      }
      pageWin.localStorage.setItem(RESUME_INDEX_KEY, JSON.stringify(arr));
    } catch { /* ignore */ }
  }

  function saveResume(videoId, time) {
    if (!videoId || !Number.isFinite(time) || time < 0) return;
    let value = Math.round(time * 10) / 10;
    const dur = videoEl && Number.isFinite(videoEl.duration) ? videoEl.duration : 0;
    if (dur > 0 && time > 0 && (dur - time <= RESUME_NEAR_END_SEC || time / dur >= RESUME_NEAR_END_RATIO)) {
      value = 0;
    }
    try {
      pageWin.localStorage.setItem(resumeKey(videoId), String(value));
      touchResumeIndex(videoId);
    } catch { /* ignore */ }
  }

  function loadResume(videoId) {
    if (!videoId) return null;
    try {
      const raw = pageWin.localStorage.getItem(resumeKey(videoId));
      if (!raw) return null;
      const v = parseFloat(raw);
      return Number.isFinite(v) && v > 0 ? v : null;
    } catch {
      return null;
    }
  }

  function clearPendingPlaybackHooks() {
    if (pendingSeekTimer) {
      clearTimeout(pendingSeekTimer);
      pendingSeekTimer = null;
    }
    if (pendingSeekHandler) {
      videoEl.removeEventListener('loadedmetadata', pendingSeekHandler);
      pendingSeekHandler = null;
    }
    if (pendingAutoplayHandler) {
      videoEl.removeEventListener('loadedmetadata', pendingAutoplayHandler);
      pendingAutoplayHandler = null;
    }
  }

  function stopResumeSaving(saveCurrent = true) {
    if (resumeTimer) {
      clearInterval(resumeTimer);
      resumeTimer = null;
    }
    if (saveCurrent && currentVideoId && seekReady) {
      saveResume(currentVideoId, videoEl ? videoEl.currentTime : 0);
    }
    currentVideoId = null;
    seekReady = false;
  }

  function startResumeSaving(videoId, ready = true) {
    stopResumeSaving(true);
    currentVideoId = videoId ? String(videoId) : null;
    seekReady = Boolean(ready);
    if (!currentVideoId || !seekReady) return;
    resumeTimer = setInterval(function () {
      if (currentVideoId && seekReady && videoEl && !videoEl.paused && Number.isFinite(videoEl.currentTime)) {
        saveResume(currentVideoId, videoEl.currentTime);
      }
    }, RESUME_INTERVAL_MS);
  }

  // Single persistent listeners read currentVideoId so episode switches never leak handlers.
  videoEl.addEventListener('pause', function () {
    if (currentVideoId && seekReady) saveResume(currentVideoId, videoEl.currentTime);
  });
  videoEl.addEventListener('timeupdate', function () {
    const dur = Number.isFinite(videoEl.duration) ? videoEl.duration : 0;
    const cur = Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0;
    if (dur > 0 && cur > 0 && dur - cur <= PREFETCH_LEAD_SEC) {
      prefetchNextEpisode();
    }
  });
  videoEl.addEventListener('ended', function () {
    const id = currentVideoId;
    if (id) saveResume(id, 0);
    stopResumeSaving(false);
    if (autoAdvanceEnabled && currentEpisodeIndex >= 0) {
      const list = lockedCards();
      if (currentEpisodeIndex + 1 < list.length) {
        startCountdown(currentEpisodeIndex + 1);
      }
    }
  });

  function isJwtFresh(tok) {
    if (!cachedJwt || cachedSessionTok !== tok) return false;
    const nowSec = Math.floor(Date.now() / 1000);
    return cachedJwtExp > nowSec + JWT_EXPIRY_SKEW_SEC;
  }

  async function getFreeJwt(tok, forceRefresh = false) {
    if (!forceRefresh && isJwtFresh(tok)) {
      return cachedJwt;
    }
    const mint = await authorize(FREE_SOURCE_ID, tok);
    const jwt = mint.body && mint.body.playbackAuthJwt;
    if (!jwt) {
      cachedJwt = null;
      cachedJwtExp = 0;
      cachedSessionTok = null;
      log('   Mint failed. HTTP ' + mint.status + ' code=' + ((mint.body && mint.body.code) || '-'));
      return null;
    }
    const payload = decodePayload(jwt) || {};
    cachedJwt = jwt;
    cachedJwtExp = Number.isFinite(payload.exp) ? payload.exp : Math.floor(Date.now() / 1000) + 60;
    cachedSessionTok = tok;
    const ttl = payload.exp && payload.iat ? payload.exp - payload.iat : '?';
    log('   HTTP 200. JWT accid=' + payload.accid + ' conid=' + payload.conid + ' TTL=' + ttl + 's');
    return jwt;
  }

  async function attemptAutoplay(gen) {
    for (let i = 0; i < AUTOPLAY_MAX_ATTEMPTS; i++) {
      if (gen !== playbackGeneration) return;
      try {
        await videoEl.play();
        if (gen !== playbackGeneration) return;
        log('Playback started via autoplay.');
        return;
      } catch (e) {
        if (gen !== playbackGeneration) return;
        const errMsg = (e && e.message ? e.message : String(e));
        log('Autoplay attempt ' + (i + 1) + ' failed: ' + errMsg);
        // If blocked by browser autoplay policy, further retries cannot succeed.
        if (/user didn't interact|user activation/i.test(errMsg)) {
          log('Playback: autoplay is blocked by the browser. Press Play in the player.');
          return;
        }
        if (i < AUTOPLAY_MAX_ATTEMPTS - 1) {
          await new Promise(r => setTimeout(r, AUTOPLAY_RETRY_MS));
        }
      }
    }
    if (gen === playbackGeneration) {
      log('Playback: autoplay was unavailable. Press Play in the player.');
    }
  }

  function scheduleResumeSeek(videoId, saved, gen) {
    let attempts = 0;
    let done = false;

    const finishSeek = (applied) => {
      if (done || gen !== playbackGeneration) return;
      done = true;
      if (pendingSeekTimer) {
        clearTimeout(pendingSeekTimer);
        pendingSeekTimer = null;
      }
      if (pendingSeekHandler) {
        videoEl.removeEventListener('loadedmetadata', pendingSeekHandler);
        pendingSeekHandler = null;
      }
      if (applied) {
        log('Resume: continuing from ' + saved + ' seconds.');
      }
      startResumeSaving(videoId, true);
    };

    const trySeek = () => {
      if (done || gen !== playbackGeneration) return;
      try {
        videoEl.currentTime = saved;
        finishSeek(true);
      } catch {
        attempts++;
        if (attempts >= SEEK_MAX_RETRIES) {
          finishSeek(false);
          return;
        }
        pendingSeekTimer = setTimeout(trySeek, SEEK_RETRY_MS);
      }
    };

    pendingSeekHandler = trySeek;
    videoEl.addEventListener('loadedmetadata', pendingSeekHandler, { once: true });
    pendingSeekTimer = setTimeout(trySeek, SEEK_RETRY_MS);
  }

  async function playDash(dashSrc, licenseUrl, videoId) {
    const shakaLib = (typeof shaka !== 'undefined' && shaka) || pageWin.shaka || null;
    if (!shakaLib || !shakaLib.Player) {
      log('Shaka player: failed to load from CDN.');
      return false;
    }
    const gen = ++playbackGeneration;
    clearPendingPlaybackHooks();
    stopResumeSaving(true);
    let autoplayStarted = false;
    let metadataSeenDuringLoad = false;

    const onEarlyMetadata = () => {
      metadataSeenDuringLoad = true;
      if (gen === playbackGeneration && !autoplayStarted) {
        autoplayStarted = true;
        attemptAutoplay(gen);
      }
    };

    try {
      if (shakaLib.polyfill && !polyfillInstalled) {
        shakaLib.polyfill.installAll();
        polyfillInstalled = true;
      }
      if (player) {
        const oldPlayer = player;
        player = null;
        try { await oldPlayer.destroy(); } catch { /* ignore */ }
      }
      if (gen !== playbackGeneration) return false;
      streamRetryCount = 0;
      player = new shakaLib.Player();
      if (typeof player.addEventListener === 'function') {
        player.addEventListener('error', ev => {
          const detail = ev && ev.detail ? ev.detail : ev;
          const code = detail && detail.code !== undefined ? detail.code : '?';
          const msg = detail && detail.message ? ' ' + detail.message : '';
          log('Shaka error ' + code + msg);
          if (detail && detail.category === 1 && streamRetryCount < STREAM_RETRY_MAX && typeof player.retryStreaming === 'function') {
            streamRetryCount++;
            log('Retrying stream (' + streamRetryCount + '/' + STREAM_RETRY_MAX + ')...');
            player.retryStreaming();
          }
        });
      }
      await player.attach(videoEl);
      if (gen !== playbackGeneration) return false;
      if (licenseUrl) {
        player.configure({ drm: { servers: { 'com.widevine.alpha': licenseUrl } } });
      }
      pendingAutoplayHandler = onEarlyMetadata;
      videoEl.addEventListener('loadedmetadata', pendingAutoplayHandler, { once: true });
      await player.load(dashSrc);
      if (gen !== playbackGeneration) return false;
      renderAudioSelect(player);
      renderSubsSelect(player);
      renderQualitySelect(player);
      if (SPEED_OPTIONS.includes(videoEl.playbackRate)) {
        if (speedSel) speedSel.value = String(videoEl.playbackRate);
      }
      log('Playback: video loaded in player.');

      const saved = videoId ? loadResume(videoId) : null;
      if (saved) {
        // Keep currentVideoId set with seekReady=false until the seek lands.
        startResumeSaving(videoId, false);
        scheduleResumeSeek(videoId, saved, gen);
      } else {
        startResumeSaving(videoId, true);
      }

      if (!autoplayStarted && (metadataSeenDuringLoad || videoEl.readyState >= 1)) {
        autoplayStarted = true;
        if (pendingAutoplayHandler) {
          videoEl.removeEventListener('loadedmetadata', pendingAutoplayHandler);
          pendingAutoplayHandler = null;
        }
        attemptAutoplay(gen);
      }
      return true;
    } catch (e) {
      clearPendingPlaybackHooks();
      if (player) {
        const badPlayer = player;
        player = null;
        try { await badPlayer.destroy(); } catch { /* ignore */ }
      }
      log('Playback failed: ' + (e && e.message ? e.message : e));
      log('The error may be related to the DRM license or CSP.');
      return false;
    }
  }

  function extractContentId(card) {
    const html = card && card.innerHTML ? card.innerHTML : '';
    const m = html.match(/\/static\/uploads\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})[-.]/i);
    return m ? m[1] : null;
  }

  function cardLabel(card) {
    const b = card.querySelector('button[aria-label]');
    const label = (b && b.getAttribute('aria-label')) || (card.innerText || '');
    return label.replace(/\s+/g, ' ').trim().slice(0, 80) || 'locked episode';
  }

  function cardSeason(card) {
    const label = cardLabel(card);
    // Match both Latin K/k and Greek kappa (U+039A/U+03BA) season prefixes.
    const m = label.match(/[Kk\u039A\u03BA](\d+)/);
    return m ? parseInt(m[1], 10) : 1;
  }

  function lockedCards() {
    return Array.from(doc.querySelectorAll('.asset-card')).filter(c => c.querySelector('.ic-lock'));
  }

  function episodePositionInSeason(list, index) {
    const season = cardSeason(list[index]);
    let pos = 0;
    for (let i = 0; i <= index; i++) {
      if (cardSeason(list[i]) === season) pos++;
    }
    return { season, episode: pos };
  }

  function resolveHashIndex(list, hash) {
    const m = String(hash || '').match(/#s(\d+)e(\d+)|#e(\d+)/);
    if (!m) return -1;
    if (m[1] && m[2]) {
      const targetSeason = parseInt(m[1], 10);
      const targetEp = parseInt(m[2], 10);
      let seen = 0;
      for (let i = 0; i < list.length; i++) {
        if (cardSeason(list[i]) === targetSeason) {
          seen++;
          if (seen === targetEp) return i;
        }
      }
      return -1;
    }
    const ep = parseInt(m[3], 10);
    if (!Number.isFinite(ep)) return -1;
    let idx = ep - 1;
    if (idx < 0) idx = 0;
    if (idx >= list.length) idx = list.length - 1;
    return idx;
  }

  async function playVideo(targetVideoId, tok) {
    log('1) Acquiring JWT (free source)...');
    let usedCached = isJwtFresh(tok);
    let jwt = await getFreeJwt(tok, false);
    if (!jwt) return false;

    log('2) Fetching videoId ' + targetVideoId + '...');
    const edgeKey = String(targetVideoId);
    let edge = edgeCache.get(edgeKey) || null;
    if (edge) {
      edgeCache.delete(edgeKey);
    } else {
      edge = await edgeVideo(targetVideoId, jwt);
      if ((edge.status === 401 || edge.status === 403) && usedCached) {
        log('   Cached JWT rejected (' + edge.status + '), refreshing...');
        jwt = await getFreeJwt(tok, true);
        if (!jwt) return false;
        edge = await edgeVideo(targetVideoId, jwt);
      }
    }
    if (edge.status !== 200 || !edge.body || !edge.body.sources) {
      edgeCache.delete(edgeKey);
      if (lastOttId) metaCache.delete(lastOttId);
      log('   HTTP ' + edge.status + ' ' + edgeError(edge.body));
      return false;
    }
    const sources = edge.body.sources || [];
    const dash = sources.find(s => ((s.mimeType || '') + (s.type || '')).toLowerCase().includes('dash'));
    const srcTypes = sources.map(s => s.type || s.mimeType).join(' + ');
    log('   HTTP 200 — ' + edge.body.name);
    log('   Sources: ' + srcTypes);

    if (!dash || !dash.src) {
      log('   No DASH source found in this response.');
      return false;
    }

    log('3) Playing with Shaka + Widevine...');
    const wv = dash.key_systems && dash.key_systems['com.widevine.alpha'];
    const ok = await playDash(dash.src, wv && wv.license_url, targetVideoId);
    if (ok) {
      log('Playback loaded successfully.');
    }
    return ok;
  }

  function renderEpisodeSelect(force = false) {
    const sel = doc.getElementById('ant1-episode');
    if (!sel) return 0;
    const list = lockedCards();
    const signature = list.map(c => (extractContentId(c) || '') + ':' + cardLabel(c)).join('|');
    if (!force && signature === lastCardSignature) {
      if (currentEpisodeIndex >= 0 && currentEpisodeIndex < list.length) {
        sel.value = String(currentEpisodeIndex);
      }
      return list.length;
    }
    lastCardSignature = signature;
    sel.innerHTML = '';
    list.forEach((card, i) => {
      const label = cardLabel(card);
      const o = doc.createElement('option');
      o.value = String(i);
      o.textContent = (i + 1) + '. ' + label;
      sel.appendChild(o);
    });
    if (currentEpisodeIndex >= 0 && currentEpisodeIndex < list.length) {
      sel.value = String(currentEpisodeIndex);
    }
    return list.length;
  }

  let observerTimer = null;
  function initEpisodeSelect() {
    renderEpisodeSelect(true);
    if (typeof MutationObserver === 'function' && doc.body) {
      const observer = new MutationObserver(records => {
        if (Array.isArray(records) && records.length > 0 && records.every(r => r && r.target && panel.contains(r.target))) {
          return;
        }
        if (observerTimer) clearTimeout(observerTimer);
        observerTimer = setTimeout(() => {
          observerTimer = null;
          renderEpisodeSelect(false);
        }, 250);
      });
      observer.observe(doc.body, { childList: true, subtree: true });
      return;
    }
    let tries = 0;
    const t = setInterval(function () {
      if (renderEpisodeSelect(false) || tries++ > 30) clearInterval(t);
    }, 500);
  }

  function playCardIndex(index, opts) {
    const o = opts || {};
    const updateHistory = o.updateHistory !== false;
    if (autoBusy) return;
    const list = lockedCards();
    if (!list.length) return;
    if (index < 0) index = list.length - 1;
    if (index >= list.length) index = 0;
    const card = list[index];
    const ottId = extractContentId(card);
    if (!ottId) {
      log('No OTT id found on episode #' + (index + 1) + '.');
      return;
    }
    revealPanel();
    cancelCountdown();
    autoBusy = true;
    autoPlayLocked(card, ottId).then(ok => {
      if (!ok) return;
      currentEpisodeIndex = index;
      if (updateHistory) {
        const pos = episodePositionInSeason(list, index);
        const url = pageWin.location.pathname + pageWin.location.search + '#s' + pos.season + 'e' + pos.episode;
        pageWin.history.pushState(null, doc.title, url);
      }
      renderEpisodeSelect();
      const sel = doc.getElementById('ant1-episode');
      if (sel) sel.value = String(index);
    }).catch(e => {
      log('Error: ' + (e && e.message ? e.message : e));
    }).finally(() => {
      autoBusy = false;
    });
  }

  function navigateEpisode(delta) {
    const list = lockedCards();
    if (!list.length) {
      log('No locked episodes found on this page.');
      return;
    }
    playCardIndex(currentEpisodeIndex + delta);
  }

  async function autoPlayLocked(card, ottId) {
    revealPanel();
    const label = cardLabel(card);
    log('Clicked locked episode: ' + label);
    const tok = pageWin.localStorage.getItem('session-token');
    if (!tok) {
      log('No session-token found. Sign in with a free account first.');
      return false;
    }
    let meta = metaCache.get(ottId);
    if (!meta) {
      log('0) Fetching episode metadata...');
      const r = await pageFetch(OTT + '/api/client/v1/content/' + encodeURIComponent(ottId) + '?language=el', {
        headers: { Authorization: 'Bearer ' + tok }
      });
      meta = await r.json().catch(() => null);
      if (!r.ok || !meta) {
        log('   Failed HTTP ' + r.status);
        return false;
      }
      cacheMeta(ottId, meta);
    }
    lastOttId = ottId;
    prefetchedOttId = null;
    if (meta.type && meta.type !== 'episode' && meta.type !== 'movie') {
      log('   Unsupported content type: ' + meta.type);
      return false;
    }
    if (!meta.external_id) {
      log('   Content has no Brightcove external_id.');
      return false;
    }
    const targetOttId = String(meta.id || ottId);
    const targetVideoId = String(meta.external_id);
    currentEpisodeTitle = String(meta.name || label);
    updateMediaSession(currentEpisodeTitle);
    log('   ' + currentEpisodeTitle + ' — OTT=' + targetOttId + ' videoId=' + targetVideoId);
    return playVideo(targetVideoId, tok);
  }

  function onLockedClick(ev) {
    if (ev.button !== 0 && ev.button !== undefined) return;
    if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey) return;
    const raw = ev.target;
    const el = raw && raw.nodeType === 1 ? raw : raw && raw.parentElement;
    const card = el && el.closest ? el.closest('.asset-card') : null;
    if (!card || !card.querySelector('.ic-lock')) return;
    if (!pageWin.localStorage.getItem('session-token')) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    const ottId = extractContentId(card);
    if (!ottId) {
      log('No OTT id found on the episode card.');
      return;
    }
    if (autoBusy) {
      log('Playback is already loading — wait for it to finish.');
      return;
    }
    const list = lockedCards();
    playCardIndex(list.indexOf(card));
  }

  function shouldIgnoreKeyEvent(ev) {
    if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey) return true;
    const t = ev.target;
    if (!t) return false;
    if (t.isContentEditable) return true;
    const tag = String(t.tagName || '').toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'VIDEO';
  }

  const wrap = doc.getElementById('ant1-video-wrap');
  const topBar = doc.getElementById('ant1-top-bar');
  let idleTimer = null;

  function isTopBarFocused() {
    const active = doc.activeElement;
    return Boolean(topBar && active && typeof topBar.contains === 'function' && topBar.contains(active));
  }

  function resetIdleTimer() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (!wrap) return;
    wrap.classList.remove('ant1-idle');
    if (doc.fullscreenElement !== wrap) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (doc.fullscreenElement === wrap && !isTopBarFocused()) {
        wrap.classList.add('ant1-idle');
      }
    }, FULLSCREEN_IDLE_MS);
  }

  doc.addEventListener('fullscreenchange', () => {
    // Promote native <video> fullscreen to the wrapper so overlay controls stay visible.
    if (wrap && doc.fullscreenElement === videoEl && typeof wrap.requestFullscreen === 'function') {
      Promise.resolve(wrap.requestFullscreen()).catch(() => { /* ignore */ });
      return;
    }
    resetIdleTimer();
  });
  if (wrap) {
    wrap.addEventListener('mousemove', resetIdleTimer);
    wrap.addEventListener('mousedown', resetIdleTimer);
    wrap.addEventListener('touchstart', resetIdleTimer);
  }
  doc.addEventListener('keydown', () => {
    if (doc.fullscreenElement === wrap) resetIdleTimer();
  });

  let clickToggleTimer = null;

  function isEmptyVideoClick(ev) {
    if (ev.button !== 0 && ev.button !== undefined) return false;
    if (ev.target !== videoEl) return false;
    // Skip the bottom strip where native <video controls> live so play/scrub clicks don't double-toggle.
    const rect = typeof videoEl.getBoundingClientRect === 'function' ? videoEl.getBoundingClientRect() : null;
    if (rect && typeof ev.clientY === 'number' && ev.clientY >= rect.bottom - NATIVE_CONTROLS_BOTTOM_PX) return false;
    return true;
  }

  function clearClickToggleTimer() {
    if (clickToggleTimer) {
      clearTimeout(clickToggleTimer);
      clickToggleTimer = null;
    }
  }

  function toggleFullscreen() {
    if (!wrap) return;
    if (doc.fullscreenElement) {
      Promise.resolve(doc.exitFullscreen()).catch(() => { /* ignore */ });
    } else if (typeof wrap.requestFullscreen === 'function') {
      Promise.resolve(wrap.requestFullscreen()).catch(() => { /* ignore */ });
    }
  }

  function togglePlayPause(ev) {
    if (!isEmptyVideoClick(ev)) return;
    if (videoEl.readyState < 1) return;
    clearClickToggleTimer();
    clickToggleTimer = setTimeout(() => {
      clickToggleTimer = null;
      if (videoEl.paused) {
        Promise.resolve(videoEl.play()).catch(() => { /* ignore */ });
      } else {
        videoEl.pause();
      }
    }, DBLCLICK_DELAY_MS);
  }

  function onVideoDblClick(ev) {
    if (!isEmptyVideoClick(ev)) return;
    ev.preventDefault();
    clearClickToggleTimer();
    const rect = typeof videoEl.getBoundingClientRect === 'function' ? videoEl.getBoundingClientRect() : null;
    if (rect && rect.width > 0 && typeof ev.clientX === 'number') {
      const relX = (ev.clientX - rect.left) / rect.width;
      if (relX < 0.2) {
        seekRelative(-SEEK_STEP_SEC);
        return;
      }
      if (relX > 0.8) {
        seekRelative(SEEK_STEP_SEC);
        return;
      }
    }
    toggleFullscreen();
  }

  function onVideoWheel(ev) {
    if (ev.target !== videoEl) return;
    ev.preventDefault();
    const dir = ev.deltaY < 0 ? 1 : -1;
    const next = Math.max(0, Math.min(1, Math.round((videoEl.volume + dir * VOLUME_STEP) * 100) / 100));
    videoEl.volume = next;
    showToast('Volume: ' + Math.round(next * 100) + '%');
  }

  videoEl.addEventListener('click', togglePlayPause);
  videoEl.addEventListener('dblclick', onVideoDblClick);
  videoEl.addEventListener('wheel', onVideoWheel, { passive: false });

  doc.getElementById('ant1-prev').addEventListener('click', () => navigateEpisode(-1));
  doc.getElementById('ant1-back10').addEventListener('click', () => seekRelative(-SEEK_STEP_SEC));
  doc.getElementById('ant1-fwd10').addEventListener('click', () => seekRelative(SEEK_STEP_SEC));
  doc.getElementById('ant1-next').addEventListener('click', () => navigateEpisode(1));
  doc.getElementById('ant1-quality').addEventListener('change', function (ev) {
    applyQualityChoice(ev.target.value);
    blurControl(ev.target);
  });
  if (speedSel) {
    speedSel.addEventListener('change', ev => {
      applyPlaybackRate(ev.target.value, true);
      blurControl(ev.target);
    });
  }
  if (audioSel) {
    audioSel.addEventListener('change', ev => {
      applyAudioChoice(ev.target.value);
      blurControl(ev.target);
    });
  }
  if (subsSel) {
    subsSel.addEventListener('change', ev => {
      applySubsChoice(ev.target.value);
      blurControl(ev.target);
    });
  }
  if (pipBtn) {
    pipBtn.addEventListener('click', ev => {
      togglePiP();
      blurControl(ev.target || pipBtn);
    });
  }
  doc.getElementById('ant1-cd-cancel').addEventListener('click', cancelCountdown);
  doc.getElementById('ant1-cd-now').addEventListener('click', () => {
    const nextIdx = countdownTargetIndex;
    cancelCountdown();
    if (nextIdx >= 0) playCardIndex(nextIdx);
  });
  doc.getElementById('ant1-fs').addEventListener('click', ev => {
    toggleFullscreen();
    blurControl(ev.target);
  });
  doc.getElementById('ant1-episode').addEventListener('change', function (ev) {
    const i = parseInt(ev.target.value, 10);
    if (!isNaN(i)) playCardIndex(i);
    blurControl(ev.target);
  });
  doc.addEventListener('keydown', function (ev) {
    if (shouldIgnoreKeyEvent(ev)) return;
    const key = String(ev.key || '').toLowerCase();
    if (ev.key === 'ArrowLeft') {
      ev.preventDefault();
      if (doc.fullscreenElement === wrap) seekRelative(-SEEK_STEP_SEC);
      else navigateEpisode(-1);
    } else if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      if (doc.fullscreenElement === wrap) seekRelative(SEEK_STEP_SEC);
      else navigateEpisode(1);
    } else if (ev.key === ' ' && videoEl.readyState >= 1) {
      ev.preventDefault();
      if (videoEl.paused) Promise.resolve(videoEl.play()).catch(() => { /* ignore */ });
      else videoEl.pause();
    } else if (key === 'f') {
      ev.preventDefault();
      toggleFullscreen();
    } else if (key === 'm') {
      ev.preventDefault();
      videoEl.muted = !videoEl.muted;
      showToast(videoEl.muted ? 'Muted' : 'Unmuted');
    } else if (key === 'j') {
      ev.preventDefault();
      seekRelative(-SEEK_STEP_SEC);
    } else if (key === 'l') {
      ev.preventDefault();
      seekRelative(SEEK_STEP_SEC);
    } else if (ev.key === '[') {
      ev.preventDefault();
      stepPlaybackRate(-1);
    } else if (ev.key === ']') {
      ev.preventDefault();
      stepPlaybackRate(1);
    } else if (/^[0-9]$/.test(ev.key) && Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
      ev.preventDefault();
      const pct = parseInt(ev.key, 10) * 10;
      const target = (videoEl.duration * pct) / 100;
      try {
        videoEl.currentTime = target;
        showToast('Seek: ' + pct + '%');
      } catch { /* ignore seek before metadata */ }
    }
  });
  doc.addEventListener('click', onLockedClick, true);
  initEpisodeSelect();

  let hashTries = 0;
  let seasonSwitchRequested = null;

  function findSeasonPicker(season) {
    const pickers = Array.from(doc.querySelectorAll('app-season-picker-info'));
    if (!pickers.length) return null;
    const re = new RegExp('\\b' + season + '\\s*$');
    return pickers.find(el => {
      const label = (el.getAttribute && el.getAttribute('aria-label')) || '';
      const titleEl = el.querySelector && el.querySelector('.season-title');
      const title = (titleEl && titleEl.textContent) || el.innerText || '';
      return re.test(label.trim()) || re.test(title.trim());
    }) || pickers[season - 1] || null;
  }

  function startFromHash(updateHistory = false) {
    const hash = pageWin.location.hash;
    if (!hash) return;
    const list = lockedCards();
    if (!list.length) {
      if (hashTries++ < HASH_MAX_RETRIES) {
        setTimeout(() => startFromHash(updateHistory), HASH_RETRY_MS);
      }
      return;
    }
    const idx = resolveHashIndex(list, hash);
    if (idx >= 0) {
      hashTries = 0;
      seasonSwitchRequested = null;
      playCardIndex(idx, { updateHistory });
      return;
    }
    const sm = String(hash).match(/#s(\d+)e(\d+)/);
    if (sm) {
      const targetSeason = parseInt(sm[1], 10);
      const picker = findSeasonPicker(targetSeason);
      const isSelected = picker && picker.classList && typeof picker.classList.contains === 'function'
        ? picker.classList.contains('selected-season')
        : Boolean(picker && /\bselected-season\b/.test(String(picker.className || '')));
      if (picker && !isSelected && seasonSwitchRequested !== hash) {
        seasonSwitchRequested = hash;
        picker.click();
      }
      if (hashTries++ < HASH_MAX_RETRIES) {
        setTimeout(() => startFromHash(updateHistory), HASH_RETRY_MS);
        return;
      }
    }
    hashTries = 0;
  }

  pageWin.addEventListener('popstate', () => {
    hashTries = 0;
    seasonSwitchRequested = null;
    startFromHash(false);
  });
  setTimeout(() => startFromHash(false), 500);
})();
