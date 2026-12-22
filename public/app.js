/* =========================================================================
   실시간 다국어 통역 (Live Interpreter) — front-end
   One page: home / presenter / audience (?room=CODE, ?presenter=1)
   ========================================================================= */
'use strict';

/* ------------------------------ constants ------------------------------ */
const LANGS = [
  { code: 'ko', label: '한국어 원문', short: 'KO', speech: 'ko-KR' },
  { code: 'en', label: 'English', short: 'EN', speech: 'en-US' },
  { code: 'zh-CN', label: '中文', short: 'ZH', speech: 'zh-CN' },
  { code: 'ja', label: '日本語', short: 'JA', speech: 'ja-JP' },
  { code: 'vi', label: 'Tiếng Việt', short: 'VI', speech: 'vi-VN' },
  { code: 'th', label: 'ภาษาไทย', short: 'TH', speech: 'th-TH' },
];
const TARGET_CODES = ['en', 'zh-CN', 'ja', 'vi', 'th'];
const LABEL = Object.fromEntries(LANGS.map((l) => [l.code, l.label]));
const SHORT = Object.fromEntries(LANGS.map((l) => [l.code, l.short]));
const SPEECH = Object.fromEntries(LANGS.map((l) => [l.code, l.speech]));

const ROOM_RE = /^[A-Z0-9]{3,10}$/;
const PIN_RE = /^[A-Za-z0-9]{4,12}$/;
const SPEEDS = ['0.8', '0.9', '1', '1.1', '1.2', '1.3'];

/* ------------------------------ tiny helpers ------------------------------ */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad2 = (n) => String(n).padStart(2, '0');

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function clockTime(ts) {
  const d = new Date(ts);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}
function dateTimeStr(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${clockTime(ts)}`;
}
function fileStamp(d) {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}_${pad2(d.getHours())}${pad2(d.getMinutes())}`;
}
function elapsedStr(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h ? pad2(h) + ':' : ''}${pad2(m)}:${pad2(sec)}`;
}

let toastTimer = null;
function toast(msg, kind = 'info') {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'toast show' + (kind === 'error' ? ' error' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, 2600);
}

async function postJSON(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  let data = {};
  try { data = await res.json(); } catch {}
  return { status: res.status, data: data || {} };
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch { return false; }
}

function mergeItems(a, b) {
  const map = new Map();
  for (const it of [...(a || []), ...(b || [])]) {
    if (it && typeof it.seq === 'number') map.set(it.seq, it);
  }
  return Array.from(map.values()).sort((x, y) => x.seq - y.seq);
}

function textFor(item, code) {
  if (!item) return '';
  if (code === 'ko') return item.ko || '';
  return (item.translations && item.translations[code]) || item.ko || '';
}

/* ------------------------------ theme ------------------------------ */
function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}
function applyTheme(t, persist = true) {
  document.documentElement.dataset.theme = t;
  if (persist) { try { localStorage.setItem('li_theme', t); } catch {} }
  const btn = $('#aTheme');
  if (btn) btn.textContent = t === 'dark' ? '☀️' : '🌙';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t === 'dark' ? '#0a0f1d' : '#2563eb');
}

/* ------------------------------ views / router ------------------------------ */
function showView(name) {
  for (const v of ['home', 'presenter', 'audience']) {
    const el = $('#view-' + v);
    if (!el) continue;
    const on = v === name;
    el.classList.toggle('active', on);
    el.hidden = !on;
  }
  document.body.dataset.view = name;
  window.scrollTo(0, 0);
  applyTheme(currentTheme(), false);
}

function go(path) {
  history.pushState({}, '', path);
  routeFromUrl();
}

function routeFromUrl() {
  const p = new URLSearchParams(location.search);
  const room = (p.get('room') || '').trim().toUpperCase();
  if (room) { enterAudience(room); return; }
  if (p.get('presenter') === '1') { openPresenter(); return; }
  leaveAudience();
  stopPresenter();
  showView('home');
  const jc = $('#joinCode');
  if (jc) jc.value = '';
}

/* =========================================================================
   SPEAKER — browser speechSynthesis queue (audience TTS & presenter echo)
   ========================================================================= */
function splitForSpeech(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const max = 170;
  const sentences = clean.match(/[^.!?。！？…\n]+[.!?。！？…]*/g) || [clean];
  const out = [];
  let cur = '';
  for (let s of sentences) {
    s = s.trim();
    if (!s) continue;
    while (s.length > max) {
      let cut = s.lastIndexOf(' ', max);
      if (cut < max * 0.5) cut = max;
      const piece = s.slice(0, cut).trim();
      if (piece && cur && (cur + ' ' + piece).length <= max) {
        cur = (cur + ' ' + piece).trim();
      } else {
        if (cur) { out.push(cur); cur = ''; }
        if (piece) out.push(piece);
      }
      s = s.slice(cut).trim();
    }
    if (!s) continue;
    if (!cur) cur = s;
    else if ((cur + ' ' + s).length <= max) cur = (cur + ' ' + s).trim();
    else { out.push(cur); cur = s; }
  }
  if (cur) out.push(cur);
  return out.slice(0, 12);
}

function pickVoice(langCode) {
  const synth = window.speechSynthesis;
  const list = synth ? synth.getVoices() : [];
  if (!list || !list.length) return null;
  const want = String(SPEECH[langCode] || langCode || 'en-US').replace('_', '-').toLowerCase();
  const base = want.split('-')[0];
  const norm = (v) => String(v.lang || '').replace('_', '-').toLowerCase();
  let cands = list.filter((v) => norm(v) === want);
  if (!cands.length) cands = list.filter((v) => norm(v).startsWith(base + '-'));
  if (!cands.length) cands = list.filter((v) => norm(v).startsWith(base));
  if (!cands.length) return null;
  const score = (v) => (/google|natural|neural|online/i.test(v.name || '') ? 2 : 0) + (v.localService ? 0 : 1);
  cands.sort((a, b) => score(b) - score(a));
  return cands[0];
}

function hasVoiceFor(langCode) {
  const synth = window.speechSynthesis;
  const list = synth ? synth.getVoices() : [];
  if (!list || !list.length) return true; // not loaded yet — do not warn
  return !!pickVoice(langCode);
}

function createSpeaker({ onMissingVoice } = {}) {
  const synth = window.speechSynthesis || null;
  const S = {
    enabled: false,
    speed: 1,
    queue: [],
    speaking: false,
    waitingVoices: false,
    current: null,
  };

  function pump() {
    if (!synth || !S.enabled || S.speaking || !S.queue.length) return;
    const all = synth.getVoices();
    if (!all || all.length === 0) { S.waitingVoices = true; return; }
    const next = S.queue.shift();
    const voice = pickVoice(next.lang);
    if (!voice) {
      S.queue = [];
      if (typeof onMissingVoice === 'function') onMissingVoice(next.lang);
      return;
    }
    const u = new SpeechSynthesisUtterance(next.text);
    u.lang = SPEECH[next.lang] || next.lang;
    u.voice = voice;
    u.rate = Math.min(2, Math.max(0.5, S.speed || 1));
    S.speaking = true;
    S.current = u;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (S.current !== u) return; // cancelled / replaced
      S.speaking = false;
      S.current = null;
      setTimeout(pump, 60);
    };
    u.onend = finish;
    u.onerror = finish;
    try { synth.speak(u); } catch { finish(); return; }
    const est = Math.max(6000, (next.text.length * 150) / Math.max(0.6, S.speed || 1));
    setTimeout(() => { if (!done && S.current === u && !synth.speaking) finish(); }, est + 4000);
  }

  /** Speak one caption. Any chunks still waiting are replaced by this newest caption. */
  S.speakItem = function (text, langCode, speed) {
    if (!S.enabled || !synth) return;
    if (typeof speed === 'number' && isFinite(speed)) S.speed = speed;
    const chunks = splitForSpeech(text);
    if (!chunks.length) return;
    S.queue = chunks.map((t) => ({ text: t, lang: langCode }));
    pump();
  };
  S.stop = function () {
    S.queue = [];
    S.speaking = false;
    S.current = null;
    try { if (synth) synth.cancel(); } catch {}
  };
  S.setEnabled = function (v) {
    S.enabled = !!v;
    if (!S.enabled) S.stop();
  };
  S.pump = pump;

  if (synth) {
    const onVoices = () => {
      if (S.waitingVoices && S.enabled) { S.waitingVoices = false; pump(); }
    };
    try {
      if (typeof synth.addEventListener === 'function') synth.addEventListener('voiceschanged', onVoices);
      synth.onvoiceschanged = onVoices;
    } catch {}
  }
  return S;
}

/* =========================================================================
   PRESENTER
   ========================================================================= */
const PR = {
  room: null,
  pin: null,
  entries: [],
  latest: null,
  sending: false,
  queue: [],
  engine: 'free',
  keys: { gemini: '', openai: '' },
  fallback: true,
  startedAt: null,
  lastSent: null, // { norm, at } — last enqueued sentence, used to drop duplicates within 8s
};
const echoSpeaker = createSpeaker({
  onMissingVoice: (lang) => toast(`${LABEL[lang] || lang} 음성 엔진이 이 기기에 없습니다`, 'error'),
});

function loadPresenterSettings() {
  try {
    PR.engine = localStorage.getItem('li_engine') || 'free';
    if (!['free', 'gemini', 'openai'].includes(PR.engine)) PR.engine = 'free';
    PR.keys.gemini = localStorage.getItem('li_key_gemini') || '';
    PR.keys.openai = localStorage.getItem('li_key_openai') || '';
    PR.fallback = localStorage.getItem('li_fallback') !== '0';
  } catch {}
  $$('input[name="engine"]').forEach((r) => { r.checked = r.value === PR.engine; });
  $('#fallbackFree').checked = PR.fallback;
  $('#apiKey').value = PR.keys[PR.engine] || '';
  $('#pEchoLang').value = localStorage.getItem('li_pEchoLang') || 'en';
  const sp = localStorage.getItem('li_pEchoSpeed') || '1';
  $('#pEchoSpeed').value = SPEEDS.includes(sp) ? sp : '1';
  updateEngineUI();
}

function updateEngineUI() {
  const engine = PR.engine;
  $('#apiKeyWrap').hidden = engine === 'free';
  $('#apiKeyLabel').textContent = engine === 'gemini' ? 'Gemini API 키' : 'OpenAI API 키';
  $('#apiKey').placeholder = engine === 'gemini' ? 'AIza… (Gemini API 키)' : 'sk-… (OpenAI API 키)';
  const badge = $('#engineBadge');
  badge.textContent = engine === 'free' ? '무료 모드' : engine === 'gemini' ? 'Gemini API' : 'OpenAI API';
  badge.classList.toggle('warn', engine !== 'free');
}

function randCode(n = 4) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  try {
    const buf = new Uint32Array(n);
    crypto.getRandomValues(buf);
    for (let i = 0; i < n; i++) s += A[buf[i] % A.length];
  } catch {
    for (let i = 0; i < n; i++) s += A[Math.floor(Math.random() * A.length)];
  }
  return s;
}

function scriptKey(room) { return 'li_script_' + room; }
function loadLocalScript(room) {
  try {
    const raw = localStorage.getItem(scriptKey(room));
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x) => x && typeof x.seq === 'number') : [];
  } catch { return []; }
}
let scriptQuotaWarned = false;
function saveLocalScript() {
  if (!PR.room) return;
  try {
    localStorage.setItem(scriptKey(PR.room), JSON.stringify(PR.entries.slice(-2000)));
  } catch {
    if (!scriptQuotaWarned) { scriptQuotaWarned = true; toast('브라우저 저장 공간이 부족해 이 기기 기록을 일부만 보관합니다'); }
  }
}

async function openPresenter() {
  leaveAudience();
  showView('presenter');
  if (!$('#setupRoom').value) $('#setupRoom').value = randCode(4);
  if (!$('#setupPin').value) $('#setupPin').value = String(1000 + Math.floor(Math.random() * 9000));

  // Resume a session from this tab (sessionStorage) if the room + PIN still match.
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem('li_presenter') || 'null'); } catch {}
  if (saved && saved.room && saved.pin) {
    try {
      const r = await postJSON('/api/room', { room: saved.room, pin: saved.pin });
      if (r.data && r.data.ok) {
        PR.room = saved.room; PR.pin = saved.pin;
        await enterSession({ created: false });
        return;
      }
      sessionStorage.removeItem('li_presenter');
    } catch { /* offline — show setup */ }
  }
  $('#pSetup').hidden = false;
  $('#pSession').hidden = true;
  $('#pEnd').hidden = true;
  $('#setupError').hidden = true;
}

async function enterSession({ created = false } = {}) {
  showView('presenter');
  $('#pSetup').hidden = true;
  $('#pSession').hidden = false;
  $('#pEnd').hidden = false;

  $('#pRoomCode').textContent = PR.room;
  const url = `${location.origin}/?room=${PR.room}`;
  $('#pLink').value = url;

  renderQR($('#pQr'), url);
  $('#qrBigCode').textContent = PR.room;
  $('#qrBigLink').textContent = url;
  renderQR($('#qrBig'), url);

  PR.lastSent = null;
  PR.entries = loadLocalScript(PR.room);
  PR.latest = PR.entries.length ? PR.entries[PR.entries.length - 1] : null;
  renderPresenterAll();
  updateEngineUI();
  updateMicUI();

  // Server is authoritative for the last 1000 broadcasts (e.g. resumed on another device).
  try {
    const r = await postJSON('/api/history', { room: PR.room, pin: PR.pin, limit: 1000 });
    if (r.data && r.data.ok && Array.isArray(r.data.items) && r.data.items.length) {
      const merged = mergeItems(PR.entries, r.data.items);
      if (merged.length > PR.entries.length) {
        PR.entries = merged;
        saveLocalScript();
        PR.latest = PR.entries[PR.entries.length - 1];
        renderPresenterAll();
      }
    }
  } catch {}

  if (created) toast(`방 ‘${PR.room}’ 개설 완료 — 청중은 링크·QR로 입장합니다`);
  else toast(`방 ‘${PR.room}’에 다시 입장했습니다`);
}

function renderPresenterAll() {
  renderPresenterLast();
  renderPresenterHistory();
  updateEntryCount();
}

function renderPresenterLast() {
  const it = PR.latest;
  const koEl = $('#pLastKo');
  const trEl = $('#pLastTr');
  const timeEl = $('#pLastTime');
  if (!it) {
    koEl.textContent = '아직 전송된 문장이 없습니다.';
    koEl.classList.add('empty');
    trEl.innerHTML = '';
    timeEl.textContent = '';
    return;
  }
  koEl.classList.remove('empty');
  koEl.textContent = it.ko;
  timeEl.textContent = `${clockTime(it.ts)} · #${it.seq}`;
  trEl.innerHTML = TARGET_CODES.map((c) => {
    const t = it.translations && it.translations[c];
    return `<div class="tr-row"><span class="tr-lang">${SHORT[c]}</span><span class="tr-text">${t ? esc(t) : '<span class="missing">— 번역 없음</span>'}</span></div>`;
  }).join('');
}

function renderPresenterHistory() {
  const box = $('#pHistory');
  const items = PR.entries.slice(-30).reverse();
  if (!items.length) {
    box.innerHTML = '<div class="hint">전송한 자막이 여기에 최신순으로 쌓입니다.</div>';
    return;
  }
  box.innerHTML = items.map((it) => {
    const tr = TARGET_CODES.map((c) => {
      const t = it.translations && it.translations[c];
      return `<div class="tr-row"><span class="tr-lang">${SHORT[c]}</span><span class="tr-text">${t ? esc(t) : '<span class="missing">—</span>'}</span></div>`;
    }).join('');
    return `<article class="p-hist" data-seq="${it.seq}">
      <div class="p-hist-head"><span class="p-hist-time">${clockTime(it.ts)}</span><span class="p-hist-seq">#${it.seq}</span></div>
      <div class="p-hist-ko">${esc(it.ko)}</div>
      <div class="p-hist-tr">${tr}</div>
    </article>`;
  }).join('');
}

function updateEntryCount() {
  const el = $('#entryCount');
  if (!PR.entries.length) { el.textContent = '0문장'; return; }
  const first = PR.entries[0];
  const last = PR.entries[PR.entries.length - 1];
  el.textContent = `${PR.entries.length}문장 · ${clockTime(first.ts)}~${clockTime(last.ts)}`;
}

/* ------------------------------ QR ------------------------------ */
function renderQR(el, text) {
  if (!el || typeof window.qrcode !== 'function') return;
  try {
    const qr = window.qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    el.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  } catch {
    el.innerHTML = '';
  }
}

/* ------------------------------ send pipeline ------------------------------ */
function setSendStatus(text, kind = '') {
  const el = $('#sendStatus');
  el.textContent = text || '';
  el.className = 'hint' + (kind ? ' ' + kind : '');
}

function translateErrorText(err) {
  const e = String(err || '');
  if (e === 'missing_api_key') return 'API 키가 필요합니다 — 설정에서 키를 입력하거나 무료 모드로 바꾸세요.';
  if (e.startsWith('gemini_http_400') && /API key/i.test(e)) return 'Gemini API 키가 올바르지 않습니다.';
  if (e === 'free_translation_failed') return '무료 번역 서버가 응답하지 않았습니다. 잠시 후 다시 시도하세요.';
  if (e.startsWith('gemini_http_401') || e.startsWith('gemini_http_403')) return 'Gemini API 키가 올바르지 않거나 권한이 없습니다.';
  if (e.startsWith('gemini_http_429') || e.startsWith('openai_http_429')) return 'API 사용 한도에 도달했습니다. 잠시 후 다시 시도하거나 무료 모드로 전환하세요.';
  if (e.startsWith('openai_http_401') || e.startsWith('openai_http_403')) return 'OpenAI API 키가 올바르지 않거나 권한이 없습니다.';
  return e.length > 120 ? e.slice(0, 120) + '…' : e;
}

function enqueueSend(text, opts = {}) {
  const t = String(text || '').trim();
  if (!t) return false;
  const norm = normSpeech(t);
  const allowDup = !!(opts && opts.allowDup);
  const now = Date.now();
  // Android Chrome re-emits final results for the same sentence; drop an identical sentence
  // that comes back within 8s of the last enqueue. User-typed text passes allowDup so a
  // deliberate repeat is never lost.
  if (!allowDup && PR.lastSent && PR.lastSent.norm === norm && now - PR.lastSent.at < SPEECH_DUP_WINDOW_MS) {
    return false;
  }
  PR.lastSent = { norm, at: now };
  PR.queue.push(t);
  processQueue();
  return true;
}

async function processQueue() {
  if (PR.sending) return;
  PR.sending = true;
  while (PR.queue.length) {
    const text = PR.queue.shift();
    try { await sendOne(text); } catch (e) { console.error('[send]', e); }
  }
  PR.sending = false;
  setTimeout(() => { if (!PR.sending) updateSendIdleStatus(); }, 2500);
}

function updateSendIdleStatus() {
  if ($('#sendStatus').classList.contains('error')) return;
  setSendStatus('');
}

async function sendOne(text) {
  if (!PR.room || !PR.pin) return;
  setSendStatus('번역 중… (' + (PR.engine === 'free' ? '무료 모드' : PR.engine === 'gemini' ? 'Gemini API' : 'OpenAI API') + ')');
  const payload = { text, engine: PR.engine, fallback: PR.fallback };
  if (PR.engine !== 'free') {
    payload.apiKey = PR.keys[PR.engine] || '';
  }

  let tr;
  try {
    tr = await postJSON('/api/translate', payload);
  } catch (e) {
    setSendStatus('서버에 연결하지 못했습니다. 다시 시도하세요.', 'error');
    restoreText(text);
    return;
  }

  if (!tr.data || !tr.data.ok) {
    const msg = translateErrorText(tr.data && tr.data.error);
    setSendStatus('번역 실패: ' + msg, 'error');
    toast('번역 실패 — ' + msg, 'error');
    restoreText(text);
    return;
  }

  const translations = tr.data.translations || {};
  let bc;
  try {
    bc = await postJSON('/api/broadcast', {
      room: PR.room,
      pin: PR.pin,
      ko: text,
      translations,
      engine: tr.data.engine || 'free',
    });
  } catch (e) {
    setSendStatus('전송 실패 — 서버에 연결하지 못했습니다.', 'error');
    restoreText(text);
    return;
  }

  if (!bc.data || !bc.data.ok) {
    const err = (bc.data && bc.data.error) || String(bc.status);
    if (err === 'bad_pin' || bc.status === 401) {
      setSendStatus('발표자 PIN이 맞지 않아 전송하지 못했습니다. 세션을 종료하고 다시 입장하세요.', 'error');
    } else {
      setSendStatus('전송 실패: ' + err, 'error');
    }
    restoreText(text);
    return;
  }

  const item = bc.data.item;
  onBroadcastSuccess(item);

  const missing = TARGET_CODES.filter((c) => !translations[c]);
  const usedLabel = tr.data.engine === 'free' ? '무료 모드' : tr.data.engine === 'gemini' ? 'Gemini API' : 'OpenAI API';
  const fbNote = tr.data.fallback ? ' · API 실패로 무료 모드 대체' : '';
  if (missing.length) {
    setSendStatus(`전송됨 #${item.seq} · ${usedLabel}${fbNote} · 일부 언어 번역 실패(${missing.join(', ')})`, 'error');
  } else {
    setSendStatus(`전송됨 #${item.seq} · 5개 언어 번역 (${usedLabel}${fbNote})`, 'ok');
  }
}

function restoreText(text) {
  const ta = $('#textInput');
  if (!ta.value.trim()) ta.value = text;
}

function onBroadcastSuccess(item) {
  PR.latest = item;
  PR.entries = mergeItems(PR.entries, [item]);
  if (PR.entries.length > 2000) PR.entries = PR.entries.slice(-2000);
  saveLocalScript();
  renderPresenterLast();
  renderPresenterHistory();
  updateEntryCount();
  if (echoSpeaker.enabled) {
    const lang = $('#pEchoLang').value;
    const speed = parseFloat($('#pEchoSpeed').value) || 1;
    echoSpeaker.speakItem(textFor(item, lang), lang, speed);
  }
}

function submitTextInput() {
  const ta = $('#textInput');
  const t = ta.value.trim();
  if (!t) return;
  ta.value = '';
  enqueueSend(t, { allowDup: true });
}

/* ------------------------------ transcript export ------------------------------ */
function buildTranscript(entries, room) {
  const sorted = [...entries].filter((x) => x && typeof x.seq === 'number').sort((a, b) => a.seq - b.seq);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } })();
  const L = [];
  L.push('실시간 다국어 통역 대본');
  L.push(`방 코드: ${room}`);
  L.push(`일시: ${dateTimeStr(first.ts)} ~ ${dateTimeStr(last.ts)}${tz ? ` (${tz})` : ''}`);
  L.push(`문장 수: ${sorted.length}`);
  L.push('형식: 문장마다 한국어 원문(KO)과 5개 언어 번역(EN·ZH·JA·VI·TH)을 시간순으로 정리');
  L.push('');
  L.push('='.repeat(64));
  sorted.forEach((it, i) => {
    L.push('');
    L.push(`[${i + 1}] ${clockTime(it.ts)} (시작 후 +${elapsedStr(it.ts - first.ts)})`);
    L.push(`KO: ${String(it.ko || '').trim()}`);
    for (const code of TARGET_CODES) {
      const t = it.translations && it.translations[code];
      L.push(`${SHORT[code]}: ${t ? String(t).trim() : '(번역 없음)'}`);
    }
  });
  L.push('');
  return L.join('\n');
}

function downloadTextFile(name, text) {
  const blob = new Blob(['\uFEFF' + text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 2000);
}

let exporting = false;
async function downloadTranscript() {
  if (exporting) return;
  exporting = true;
  const btn = $('#downloadScriptBtn');
  const oldLabel = btn.textContent;
  btn.disabled = true;
  btn.textContent = '대본 준비 중…';
  try {
    let entries = PR.entries.slice();
    // The server keeps the last 1000 broadcasts; use it if it has more (other device / cleared storage).
    try {
      const r = await postJSON('/api/history', { room: PR.room, pin: PR.pin, limit: 1000 });
      if (r.data && r.data.ok && Array.isArray(r.data.items) && r.data.items.length > entries.length) {
        entries = mergeItems(entries, r.data.items);
      }
    } catch {}
    entries = entries.filter((x) => x && typeof x.seq === 'number').sort((a, b) => a.seq - b.seq);
    if (!entries.length) {
      toast('저장할 자막이 아직 없습니다');
      return;
    }
    const text = buildTranscript(entries, PR.room);
    const name = `통역대본_${PR.room}_${fileStamp(new Date())}.txt`;
    downloadTextFile(name, text);
    toast(`대본 저장 완료 — ${entries.length}문장 (${name})`);
  } finally {
    btn.disabled = false;
    btn.textContent = oldLabel;
    exporting = false;
  }
}

/* ------------------------------ presenter mic (Web Speech API) ------------------------------ */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition || null;
let rec = null;
let micWanted = false;
let micActive = false;

/* Speech buffer — Android Chrome's Web Speech API keeps emitting cumulative prefixes with
   isFinal=true while a sentence is still being spoken (e.g. 제일 → 제일 조선인에 → …) and
   repeats the same text. A final result is therefore never sent immediately: text is merged
   into speechBuf and flushed once as a whole sentence after a short silence. */
const SPEECH_IDLE_MS = 1800;       // buffer unchanged for 1.8s → treat the sentence as finished
const SPEECH_END_IDLE_MS = 800;    // sentence ending detected → flush sooner
const SPEECH_DUP_WINDOW_MS = 8000; // identical text within 8s of the last send is dropped
const SPEECH_END_RE = /(?:[.?!。？！]|(?:습니다|ㅂ니다|합니다|됩니다|입니다|있나요|없나요|할까요|인가요|볼까요|가요|네요|군요|세요|어요|아요|해요|돼요|죠))$/;

let speechBuf = '';      // pending final text (normalized)
let speechInterim = '';  // latest interim text (display only)
let speechTimer = null;  // pending flush timer
const speechSeen = new Set(); // finals already absorbed into the current speechBuf (stale repeats to ignore)

function normSpeech(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

function speechHasEnding(text) {
  const t = normSpeech(text);
  return t.length >= 4 && SPEECH_END_RE.test(t);
}

function renderInterim() {
  const el = $('#interim');
  if (!el) return;
  let text = speechBuf;
  if (speechInterim) {
    if (!text) text = speechInterim;
    else if (speechInterim.startsWith(text)) text = speechInterim;
    else if (!text.startsWith(speechInterim)) text = text + ' ' + speechInterim;
  }
  el.textContent = text ? '… 듣고 있음: ' + text : '';
}

function scheduleSpeechFlush() {
  clearTimeout(speechTimer);
  speechTimer = null;
  if (!speechBuf) return;
  const delay = speechHasEnding(speechBuf) ? SPEECH_END_IDLE_MS : SPEECH_IDLE_MS;
  speechTimer = setTimeout(() => {
    speechTimer = null;
    flushSpeechBuffer('timer');
  }, delay);
}

/** Merge a non-overlapping continuation into an unfinished buffer.
    "…오늘" + "오늘은" → "…오늘은", "…대해서" + "대해서 배우도록" → "…대해서 배우도록". */
function mergeSpeechContinuation(buf, add) {
  const max = Math.min(buf.length, add.length);
  for (let k = max; k >= 1; k--) {
    if (buf.slice(-k) !== add.slice(0, k)) continue;
    // Only merge on a word boundary of the existing buffer (prevents partial-word gluing).
    const before = buf[buf.length - k - 1];
    if (k === buf.length || before === ' ' || /[.?!。？！]/.test(before || '')) {
      return normSpeech(buf + add.slice(k));
    }
  }
  return normSpeech(buf + ' ' + add);
}

/** Accumulate one isFinal result: ignore repeats, keep the longest cumulative prefix, merge
    continuations, and flush when the speaker has clearly moved to a new sentence. */
function handleSpeechFinal(raw) {
  const txt = normSpeech(raw);
  if (!txt) return;
  if (speechSeen.has(txt)) {
    // Stale repeat of a final already absorbed into this buffer — ignore, keep the timer.
    return;
  }
  if (!speechBuf) {
    speechBuf = txt;
    speechSeen.add(txt);
    scheduleSpeechFlush();
    return;
  }
  if (txt === speechBuf) {
    // Same cumulative text emitted again — ignore and keep the timer (no infinite reset).
    return;
  }
  if (txt.startsWith(speechBuf)) {
    // Cumulative prefix grew (제일 → 제일 조선인에 → …): keep the longer text.
    speechBuf = txt;
    speechSeen.add(txt);
    scheduleSpeechFlush();
    return;
  }
  if (speechBuf.startsWith(txt)) {
    // Shorter prefix of what we already have (recognizer regression): ignore.
    return;
  }
  if (speechHasEnding(speechBuf)) {
    // The pending text is a finished sentence — send it and start a new buffer.
    flushSpeechBuffer('new-sentence');
    speechBuf = txt;
  } else {
    // Recognizer restarted mid-sentence (new result slot) — continue the same sentence.
    speechBuf = mergeSpeechContinuation(speechBuf, txt);
  }
  speechSeen.add(txt);
  scheduleSpeechFlush();
}

/** Send the buffered text once (or append it to the input box when 자동 전송 is off). */
function flushSpeechBuffer(reason = '') {
  clearTimeout(speechTimer);
  speechTimer = null;
  const text = normSpeech(speechBuf);
  speechBuf = '';
  speechInterim = '';
  speechSeen.clear();
  renderInterim();
  if (!text) return false;
  if ($('#autoSend').checked) {
    if (!PR.room || !PR.pin) return false;
    return enqueueSend(text, { source: 'mic' });
  }
  const ta = $('#textInput');
  const cur = normSpeech(ta.value);
  if (!cur || !cur.endsWith(text)) {
    ta.value = (ta.value ? ta.value + ' ' : '') + text;
    ta.focus();
  }
  return true;
}

function micSupported() { return !!SR; }

function updateMicButtonOnly() {
  const btn = $('#micBtn');
  if (!micSupported()) {
    btn.disabled = true;
    btn.textContent = '🎤 음성 인식 미지원 — 아래 입력 사용';
    btn.classList.remove('on');
    return;
  }
  btn.classList.toggle('on', micWanted);
  btn.textContent = micWanted ? '⏹ 마이크 중지' : '🎤 마이크로 말하기';
}

function updateMicUI() {
  updateMicButtonOnly();
  const st = $('#micStatus');
  if (!micSupported()) {
    st.textContent = '이 브라우저는 음성 인식을 지원하지 않습니다 (Chrome·Edge·Safari 권장). 아래 입력창에 글을 입력해 전송하세요.';
    st.classList.remove('on');
    return;
  }
  if (micWanted) {
    st.textContent = micActive
      ? '마이크 켜짐 — 한국어로 말씀하세요. 말씀을 잠시 멈추거나 문장이 끝나면 한 문장씩 묶어 번역·전송합니다.'
      : '마이크 준비 중…';
    st.classList.toggle('on', micActive);
  } else {
    st.textContent = '마이크 꺼짐 — 버튼을 누르고 말하면 자막이 전송됩니다.';
    st.classList.remove('on');
  }
}

function startMic() {
  if (!SR) { updateMicUI(); return; }
  micWanted = true;
  // Replace any previous recognizer without triggering its restart.
  const old = rec;
  rec = null;
  if (old) { try { old.abort(); } catch {} }

  let r;
  try { r = new SR(); } catch {
    micWanted = false; updateMicUI();
    $('#micStatus').textContent = '음성 인식기를 시작하지 못했습니다. 아래 입력창을 사용하세요.';
    return;
  }
  r.lang = 'ko-KR';
  r.continuous = true;
  r.interimResults = true;
  r.maxAlternatives = 1;
  rec = r;

  r.onstart = () => {
    if (rec !== r) return;
    micActive = true;
    updateMicUI();
  };
  r.onresult = (ev) => {
    if (rec !== r) return;
    let interim = '';
    const finals = [];
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const res = ev.results[i];
      const txt = normSpeech((res[0] && res[0].transcript) || '');
      if (res.isFinal) {
        if (txt) finals.push(txt);
      } else if (txt) {
        interim = interim ? interim + ' ' + txt : txt;
      }
    }
    const prevInterim = speechInterim;
    speechInterim = normSpeech(interim);
    for (const t of finals) handleSpeechFinal(t);
    // New interim text means the speaker is still talking — keep the pending buffer alive.
    if (speechBuf && speechInterim && speechInterim !== prevInterim) scheduleSpeechFlush();
    renderInterim();
  };
  r.onerror = (ev) => {
    if (rec !== r) return;
    const err = ev.error || '';
    if (err === 'not-allowed' || err === 'service-not-allowed') {
      micWanted = false; micActive = false;
      try { r.abort(); } catch {}
      rec = null;
      updateMicButtonOnly();
      $('#micStatus').textContent = '마이크 권한이 차단되었습니다. 주소창의 마이크 아이콘에서 허용으로 바꾸거나, 아래 입력창으로 글을 전송하세요.';
      $('#micStatus').classList.remove('on');
      return;
    }
    if (err === 'no-speech' || err === 'aborted') return;
    if (err === 'audio-capture') {
      micWanted = false; micActive = false;
      updateMicButtonOnly();
      $('#micStatus').textContent = '마이크 장치를 찾을 수 없습니다. 마이크를 연결하거나 아래 입력창을 쓰세요.';
      $('#micStatus').classList.remove('on');
      return;
    }
    if (err === 'network') {
      $('#micStatus').textContent = '음성 인식 네트워크 오류 — 자동으로 다시 시도합니다.';
    }
  };
  r.onend = () => {
    if (rec !== r) return;
    micActive = false;
    // Chrome ends continuous recognition after silence: flush any buffered text once, then restart.
    if (speechBuf) flushSpeechBuffer('recognition-end');
    speechInterim = '';
    renderInterim();
    const stillWanted = micWanted;
    if (stillWanted) {
      // Chrome ends continuous recognition after silence; restart automatically.
      setTimeout(() => { if (micWanted && rec === r) startMic(); }, 300);
    }
    updateMicUI();
  };

  try { r.start(); } catch (e) { /* already started */ }
  speechInterim = '';
  renderInterim();
  updateMicUI();
}

function stopMic({ flush = true } = {}) {
  micWanted = false;
  micActive = false;
  if (flush && speechBuf) {
    // Pressing stop sends the sentence still waiting in the buffer once.
    flushSpeechBuffer('mic-stop');
  } else {
    clearTimeout(speechTimer);
    speechTimer = null;
    speechBuf = '';
    speechInterim = '';
    speechSeen.clear();
    renderInterim();
  }
  const r = rec;
  rec = null;
  if (r) { try { r.stop(); } catch { try { r.abort(); } catch {} } }
  if ($('#micBtn')) updateMicUI();
}

function stopPresenter() {
  stopMic({ flush: false });
  echoSpeaker.setEnabled(false);
  const pe = $('#pEcho');
  if (pe && pe.checked) pe.checked = false;
}

function endSession() {
  stopPresenter();
  PR.queue = [];
  PR.lastSent = null;
  try { sessionStorage.removeItem('li_presenter'); } catch {}
  PR.room = null; PR.pin = null;
  go('/');
}

/* =========================================================================
   AUDIENCE
   ========================================================================= */
const AU = {
  room: null,
  lang: 'en',
  showKo: false,
  items: [],
  lastSeq: 0,
  pinnedSeq: null,
  newSincePin: 0,
  alive: false,
  failures: 0,
  status: 'idle',
  notFound: false,
};
const tts = createSpeaker({
  onMissingVoice: (lang) => {
    showTtsNote(`이 기기의 브라우저에 ${LABEL[lang] || lang} 음성 엔진이 없습니다. 기기 설정에서 음성 데이터를 설치해 보거나 다른 언어를 선택해 보세요.`);
  },
});

function guessLang() {
  const nav = String(navigator.language || 'en').toLowerCase();
  if (nav.startsWith('ko')) return 'ko';
  if (nav.startsWith('zh')) return 'zh-CN';
  if (nav.startsWith('ja')) return 'ja';
  if (nav.startsWith('vi')) return 'vi';
  if (nav.startsWith('th')) return 'th';
  return 'en';
}

function showTtsNote(msg) {
  const el = $('#ttsNote');
  if (el) el.textContent = msg || '';
}
function hideTtsNote() { showTtsNote(''); }

function setAudStatus(status) {
  AU.status = status;
  const dot = $('#aStatus');
  if (!dot) return;
  dot.className = 'status-dot ' + status;
  dot.title = status === 'live' ? '실시간 연결됨' : status === 'connecting' ? '연결 중…' : status === 'offline' ? '연결이 끊겼습니다 — 다시 시도 중…' : status === 'error' ? '방을 찾을 수 없습니다' : status;
}

function showAudError(msg) {
  const el = $('#aError');
  if (!el) return;
  el.textContent = msg;
  el.hidden = !msg;
}
function hideAudError() { showAudError(''); }

function updateTTSButton() {
  const btn = $('#ttsBtn');
  if (!btn) return;
  btn.classList.toggle('on', tts.enabled);
  btn.setAttribute('aria-pressed', tts.enabled ? 'true' : 'false');
  btn.textContent = tts.enabled ? '🔇 음성 듣기 끄기' : '🔊 음성 듣기 켜기';
}

function renderLangBar() {
  const bar = $('#aLangBar');
  if (!bar) return;
  bar.innerHTML = '';
  for (const L of LANGS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'lang-chip' + (AU.lang === L.code ? ' active' : '');
    b.textContent = L.label;
    b.setAttribute('aria-pressed', AU.lang === L.code ? 'true' : 'false');
    b.addEventListener('click', () => setAudLang(L.code));
    bar.appendChild(b);
  }
}

function setAudLang(code) {
  if (!LABEL[code] || AU.lang === code) return;
  AU.lang = code;
  try { localStorage.setItem('li_lang', code); } catch {}
  renderLangBar();
  renderStage();
  renderAudHistory();
  hideTtsNote();
  const latest = AU.items[AU.items.length - 1];
  if (latest && tts.enabled) speakLatest(latest);
}

function sizeClass(len) {
  if (len > 240) return 'xs';
  if (len > 150) return 's';
  if (len > 80) return 'm';
  return 'l';
}

function renderStage() {
  const capText = $('#capText');
  const capMeta = $('#capMeta');
  const capKo = $('#capKo');
  const unpin = $('#unpinBtn');
  if (!capText) return;

  let it = null;
  if (AU.pinnedSeq != null) {
    it = AU.items.find((i) => i.seq === AU.pinnedSeq) || null;
    if (!it) { AU.pinnedSeq = null; AU.newSincePin = 0; }
  }
  if (!it) it = AU.items.length ? AU.items[AU.items.length - 1] : null;

  if (!it) {
    capText.className = 'cap-text waiting';
    capText.textContent = AU.notFound ? '방을 찾을 수 없습니다.' : '발표를 기다리는 중…';
    capMeta.textContent = AU.notFound ? '방 코드를 확인한 뒤 다시 접속해 주세요.' : '발표자가 말을 시작하면 이 화면에 자막이 나옵니다.';
    capKo.hidden = true;
    unpin.hidden = true;
    return;
  }

  const lang = AU.lang;
  const tr = it.translations || {};
  let main;
  let missing = false;
  if (lang === 'ko') {
    main = it.ko || '';
  } else {
    main = tr[lang] || '';
    if (!main) { main = it.ko || ''; missing = true; }
  }
  capText.className = 'cap-text size-' + sizeClass(main.length);
  capText.textContent = main;

  const parts = [LABEL[lang], clockTime(it.ts)];
  if (missing) parts.push('번역 준비 중 · 원문 표시');
  if (AU.pinnedSeq === it.seq) parts.push('이전 자막');
  capMeta.textContent = parts.join(' · ');

  const showKo = lang !== 'ko' && AU.showKo;
  capKo.hidden = !showKo;
  if (showKo) capKo.textContent = it.ko || '';

  unpin.hidden = AU.pinnedSeq == null;
  if (AU.pinnedSeq != null) {
    unpin.textContent = AU.newSincePin ? `⤵ 최신 자막으로 (새 ${AU.newSincePin})` : '⤵ 최신 자막으로';
  }
}

function renderAudHistory() {
  const box = $('#aHistory');
  if (!box) return;
  const items = AU.items.slice(-40).reverse();
  if (!items.length) { box.innerHTML = ''; return; }
  const latestSeq = AU.items[AU.items.length - 1].seq;
  box.innerHTML = items.map((it) => {
    const text = textFor(it, AU.lang);
    const isCur = AU.pinnedSeq != null ? it.seq === AU.pinnedSeq : it.seq === latestSeq;
    const koLine = AU.showKo && AU.lang !== 'ko' ? `<span class="a-hist-ko">${esc(it.ko || '')}</span>` : '';
    return `<li><button type="button" class="a-hist${isCur ? ' current' : ''}" data-seq="${it.seq}">
      <span class="a-hist-time">${clockTime(it.ts)}</span>
      <span class="a-hist-text">${esc(text)}</span>
      ${koLine}
    </button></li>`;
  }).join('');
  $$('.a-hist', box).forEach((btn) => {
    btn.addEventListener('click', () => {
      const seq = Number(btn.dataset.seq);
      const latest = AU.items[AU.items.length - 1];
      if (latest && seq === latest.seq) AU.pinnedSeq = null;
      else AU.pinnedSeq = seq;
      AU.newSincePin = 0;
      renderStage();
      renderAudHistory();
    });
  });
}

function speakLatest(item) {
  if (!tts.enabled || !item) return;
  const code = AU.lang;
  const text = textFor(item, code);
  if (!text) return;
  const speed = parseFloat($('#ttsSpeed').value) || 1;
  tts.speed = speed;
  tts.speakItem(text, code, speed);
}

function enterAudience(room) {
  room = String(room || '').trim().toUpperCase();
  if (!room) { showView('home'); return; }
  stopPresenter();
  if (AU.alive && AU.room === room) { showView('audience'); return; }

  leaveAudience();

  AU.room = room;
  AU.alive = true;
  AU.failures = 0;
  AU.items = [];
  AU.lastSeq = 0;
  AU.pinnedSeq = null;
  AU.newSincePin = 0;
  AU.notFound = false;

  let savedLang = null;
  try { savedLang = localStorage.getItem('li_lang'); } catch {}
  AU.lang = savedLang && LABEL[savedLang] ? savedLang : guessLang();
  try { AU.showKo = localStorage.getItem('li_showko') === '1'; } catch { AU.showKo = false; }

  const showKo = $('#aShowKo');
  if (showKo) showKo.checked = AU.showKo;
  $('#aRoomCode').textContent = room;
  hideAudError();
  hideTtsNote();
  showView('audience');
  renderLangBar();
  updateTTSButton();
  setAudStatus('connecting');
  renderStage();
  renderAudHistory();

  bootAudience();
}

function leaveAudience() {
  AU.alive = false;
  AU.room = null;
  tts.setEnabled(false);
  tts.enabled = false;
  tts.stop();
  try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch {}
}

async function refreshHistory({ speak = false } = {}) {
  if (!AU.room) return false;
  try {
    const res = await fetch(`/api/history?room=${encodeURIComponent(AU.room)}&limit=40`, { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (res.status === 404 || data.error === 'not_found') {
      AU.notFound = true;
      setAudStatus('error');
      showAudError(`‘${AU.room}’ 방을 찾을 수 없습니다. 방 코드를 확인해 주세요.`);
      renderStage();
      return false;
    }
    if (!data.ok) throw new Error('history_failed');
    AU.notFound = false;
    hideAudError();
    const prevSeq = AU.lastSeq;
    AU.items = mergeItems(AU.items, data.items || []).slice(-200);
    const histSeq = Math.max(Number(data.latestSeq) || 0, AU.items.length ? AU.items[AU.items.length - 1].seq : 0);
    AU.lastSeq = Math.max(AU.lastSeq, histSeq);
    renderStage();
    renderAudHistory();
    if (speak && AU.lastSeq > prevSeq && tts.enabled) {
      const latest = AU.items[AU.items.length - 1];
      if (latest && latest.seq === AU.lastSeq) speakLatest(latest);
    }
    return true;
  } catch (e) {
    return false;
  }
}

function onNewItem(item) {
  if (!item || typeof item.seq !== 'number') return;
  if (AU.items.some((i) => i.seq === item.seq)) {
    AU.lastSeq = Math.max(AU.lastSeq, item.seq);
    return;
  }
  AU.items.push(item);
  AU.items.sort((a, b) => a.seq - b.seq);
  if (AU.items.length > 200) AU.items = AU.items.slice(-200);
  AU.lastSeq = Math.max(AU.lastSeq, item.seq);
  AU.notFound = false;
  hideAudError();
  if (AU.pinnedSeq != null) AU.newSincePin++;
  renderStage();
  renderAudHistory();
  speakLatest(item);
}

async function bootAudience() {
  // Try history a couple of times (first load can race with a cold start).
  let ok = await refreshHistory({ speak: false });
  if (!ok && AU.alive && !AU.notFound) {
    await sleep(1200);
    if (AU.alive) ok = await refreshHistory({ speak: false });
  }
  if (!AU.alive) return;
  if (AU.notFound) return; // room does not exist — stop polling
  setAudStatus('live');
  loopAudience();
}

async function loopAudience() {
  while (AU.alive) {
    const t0 = Date.now();
    try {
      const res = await fetch(`/api/stream?room=${encodeURIComponent(AU.room)}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (data.ok) {
        AU.failures = 0;
        hideAudError();
        if (AU.status !== 'live') setAudStatus('live');
        const seq = Number(data.seq) || 0;
        if (seq > AU.lastSeq) {
          if (seq > AU.lastSeq + 1) {
            // Missed one or more broadcasts (tab was in the background, etc.): fill from history.
            await refreshHistory({ speak: true });
            if (data.item && data.item.seq === seq && !AU.items.some((i) => i.seq === seq)) {
              onNewItem(data.item);
            }
          } else if (data.item && data.item.seq === seq) {
            onNewItem(data.item);
          }
        }
      } else if (data.error === 'not_found') {
        AU.alive = false;
        AU.notFound = true;
        setAudStatus('error');
        showAudError(`‘${AU.room}’ 방을 찾을 수 없습니다. 방 코드를 확인해 주세요.`);
        renderStage();
        return;
      } else {
        throw new Error(data.error || 'stream_failed');
      }
    } catch (e) {
      AU.failures++;
      if (AU.failures >= 3 && AU.status !== 'offline') setAudStatus('offline');
    }
    const elapsed = Date.now() - t0;
    await sleep(Math.max(250, 1000 - elapsed));
  }
}

/* =========================================================================
   EVENT BINDING + INIT
   ========================================================================= */
function bindEvents() {
  /* ---- home ---- */
  $('#goPresenter').addEventListener('click', () => go('/?presenter=1'));
  $('#joinForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = ($('#joinCode').value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!ROOM_RE.test(code)) { toast('방 코드를 확인하세요 (영문·숫자 3~10자, 예: K7M2)', 'error'); return; }
    go('/?room=' + encodeURIComponent(code));
  });
  $('#joinCode').addEventListener('input', (e) => {
    e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
  });

  /* ---- presenter: setup ---- */
  $('#pBack').addEventListener('click', () => { if (PR.room) endSession(); else go('/'); });
  $('#pEnd').addEventListener('click', endSession);
  $('#setupRoom').addEventListener('input', (e) => {
    e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
  });
  $('#setupPin').addEventListener('input', (e) => {
    e.target.value = e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
  });
  $('#newRoomCode').addEventListener('click', () => { $('#setupRoom').value = randCode(4); });

  $('#createRoomBtn').addEventListener('click', async () => {
    const errEl = $('#setupError');
    errEl.hidden = true;
    const room = ($('#setupRoom').value || '').trim().toUpperCase();
    const pin = ($('#setupPin').value || '').trim();
    if (!ROOM_RE.test(room)) {
      errEl.textContent = '방 코드는 영문 대문자와 숫자 3~10자로 입력하세요. (예: K7M2)';
      errEl.hidden = false;
      return;
    }
    if (!PIN_RE.test(pin)) {
      errEl.textContent = 'PIN은 영문·숫자 4~12자로 입력하세요. (예: 2468)';
      errEl.hidden = false;
      return;
    }
    const btn = $('#createRoomBtn');
    const old = btn.textContent;
    btn.disabled = true;
    btn.textContent = '방 여는 중…';
    try {
      const r = await postJSON('/api/room', { room, pin });
      if (!r.data || !r.data.ok) {
        const e = (r.data && r.data.error) || String(r.status);
        if (e === 'bad_pin') {
          errEl.textContent = `‘${room}’ 방은 이미 사용 중이고 PIN이 다릅니다. 다른 방 코드를 쓰거나, 방을 처음 만들 때 정한 PIN을 입력하세요.`;
        } else if (e === 'invalid_pin') {
          errEl.textContent = 'PIN은 영문·숫자 4~12자입니다.';
        } else if (e === 'invalid_room') {
          errEl.textContent = '방 코드는 영문 대문자·숫자 3~10자입니다.';
        } else {
          errEl.textContent = '방을 열지 못했습니다: ' + e;
        }
        errEl.hidden = false;
        return;
      }
      PR.room = room;
      PR.pin = pin;
      try { sessionStorage.setItem('li_presenter', JSON.stringify({ room, pin })); } catch {}
      await enterSession({ created: !!r.data.created });
    } catch (e) {
      errEl.textContent = '서버에 연결하지 못했습니다. 잠시 후 다시 시도하세요.';
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = old;
    }
  });

  /* ---- presenter: session ---- */
  $('#copyLinkBtn').addEventListener('click', async () => {
    const ok = await copyText($('#pLink').value);
    toast(ok ? '청중 접속 링크를 복사했습니다' : '복사하지 못했습니다 — 링크를 길게 눌러 복사하세요', ok ? 'info' : 'error');
  });
  $('#qrBigBtn').addEventListener('click', () => { $('#qrModal').hidden = false; });
  $('#qrModalClose').addEventListener('click', () => { $('#qrModal').hidden = true; });
  $('#qrModal').addEventListener('click', (e) => { if (e.target === $('#qrModal')) $('#qrModal').hidden = true; });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#qrModal').hidden) $('#qrModal').hidden = true;
  });

  $('#micBtn').addEventListener('click', () => { if (micWanted) stopMic(); else startMic(); });
  $('#autoSend').addEventListener('change', () => {
    try { localStorage.setItem('li_autosend', $('#autoSend').checked ? '1' : '0'); } catch {}
  });

  $('#sendBtn').addEventListener('click', submitTextInput);
  $('#textInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submitTextInput();
    }
  });

  /* ---- presenter: settings ---- */
  $$('input[name="engine"]').forEach((r) => {
    r.addEventListener('change', () => {
      if (!r.checked) return;
      PR.engine = r.value;
      try { localStorage.setItem('li_engine', PR.engine); } catch {}
      $('#apiKey').value = PR.keys[PR.engine] || '';
      updateEngineUI();
    });
  });
  $('#apiKey').addEventListener('input', () => {
    if (PR.engine === 'free') return;
    PR.keys[PR.engine] = $('#apiKey').value.trim();
    try { localStorage.setItem(PR.engine === 'gemini' ? 'li_key_gemini' : 'li_key_openai', PR.keys[PR.engine]); } catch {}
  });
  $('#apiKeyToggle').addEventListener('click', () => {
    const inp = $('#apiKey');
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    $('#apiKeyToggle').textContent = show ? '숨기기' : '보기';
  });
  $('#fallbackFree').addEventListener('change', () => {
    PR.fallback = $('#fallbackFree').checked;
    try { localStorage.setItem('li_fallback', PR.fallback ? '1' : '0'); } catch {}
  });

  $('#pEcho').addEventListener('change', () => {
    const on = $('#pEcho').checked;
    echoSpeaker.setEnabled(on);
    if (on && PR.latest) {
      const lang = $('#pEchoLang').value;
      const speed = parseFloat($('#pEchoSpeed').value) || 1;
      echoSpeaker.speakItem(textFor(PR.latest, lang), lang, speed);
    }
  });
  $('#pEchoLang').addEventListener('change', () => {
    try { localStorage.setItem('li_pEchoLang', $('#pEchoLang').value); } catch {}
  });
  $('#pEchoSpeed').addEventListener('change', () => {
    const v = $('#pEchoSpeed').value;
    try { localStorage.setItem('li_pEchoSpeed', v); } catch {}
    echoSpeaker.speed = parseFloat(v) || 1;
  });

  $('#downloadScriptBtn').addEventListener('click', downloadTranscript);

  /* ---- audience ---- */
  $('#aHome').addEventListener('click', () => go('/'));
  $('#unpinBtn').addEventListener('click', () => {
    AU.pinnedSeq = null;
    AU.newSincePin = 0;
    renderStage();
    renderAudHistory();
  });
  $('#aTheme').addEventListener('click', () => {
    applyTheme(currentTheme() === 'dark' ? 'light' : 'dark');
  });
  $('#aShowKo').addEventListener('change', () => {
    AU.showKo = $('#aShowKo').checked;
    try { localStorage.setItem('li_showko', AU.showKo ? '1' : '0'); } catch {}
    renderStage();
    renderAudHistory();
  });
  $('#ttsBtn').addEventListener('click', () => {
    if (tts.enabled) {
      tts.enabled = false;
      tts.setEnabled(false);
      updateTTSButton();
      hideTtsNote();
      return;
    }
    if (!window.speechSynthesis) {
      showTtsNote('이 브라우저는 음성 합성을 지원하지 않습니다.');
      return;
    }
    tts.enabled = true;
    tts.setEnabled(true);
    tts.speed = parseFloat($('#ttsSpeed').value) || 1;
    updateTTSButton();
    hideTtsNote();
    const latest = AU.items[AU.items.length - 1];
    if (latest) speakLatest(latest);
    // Warn early if the selected language has no voice on this device.
    setTimeout(() => {
      if (tts.enabled && !hasVoiceFor(AU.lang)) {
        showTtsNote(`이 기기의 브라우저에 ${LABEL[AU.lang]} 음성 엔진이 없습니다. 기기 설정에서 음성 데이터를 설치해 보거나 다른 언어를 선택해 보세요.`);
      }
    }, 400);
  });
  $('#ttsSpeed').addEventListener('change', () => {
    const v = $('#ttsSpeed').value;
    try { localStorage.setItem('li_tts_speed', v); } catch {}
    tts.speed = parseFloat(v) || 1;
  });

  window.addEventListener('popstate', routeFromUrl);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && AU.alive && AU.room) {
      refreshHistory({ speak: true });
    }
  });
}

function init() {
  applyTheme(currentTheme(), false);
  loadPresenterSettings();
  try {
    const sp = localStorage.getItem('li_tts_speed') || '1';
    $('#ttsSpeed').value = SPEEDS.includes(sp) ? sp : '1';
    tts.speed = parseFloat($('#ttsSpeed').value) || 1;
  } catch {}
  try { $('#autoSend').checked = localStorage.getItem('li_autosend') !== '0'; } catch {}
  bindEvents();
  routeFromUrl();
}

init();
