'use strict';
// Spyclean for iPhone: the app shell (navigation, Settings, player bar controls).
// The library and the player itself live in local.js; full screen in fullscreen.js.

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (ms) => { const s = Math.max(0, Math.floor((ms || 0) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

let toastTimer;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3500);
}

// ---------------- preferences & appearance ----------------
const prefs = Object.assign({ animations: true, accent: '#f2a65a', theme: 'dark' }, JSON.parse(localStorage.getItem('spyclean.prefs') || '{}'));
const savePrefs = () => localStorage.setItem('spyclean.prefs', JSON.stringify(prefs));

const ACCENTS = [
  ['Amber', '#f2a65a'], ['Coral', '#ff7a6b'], ['Rose', '#f06292'], ['Violet', '#a78bfa'],
  ['Sky', '#5ab0f2'], ['Mint', '#4fd1a5'], ['Lime', '#b5d94c'], ['Gold', '#f5c542'],
];
const THEMES = [['dark', 'Dark'], ['midnight', 'Midnight'], ['light', 'Light']];

// Black or white text on the accent colour, whichever reads better.
function inkFor(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.32 ? '#14110c' : '#ffffff';
}
function applyAppearance() {
  const root = document.documentElement;
  const accent = /^#[0-9a-f]{6}$/i.test(prefs.accent) ? prefs.accent : '#f2a65a';
  root.style.setProperty('--accent', accent);
  root.style.setProperty('--accent-ink', inkFor(accent));
  for (const [id] of THEMES) root.classList.toggle(`theme-${id}`, prefs.theme === id && id !== 'dark');
  root.classList.toggle('no-anim', !prefs.animations);
}
applyAppearance();

// ---------------- state (shared with local.js) ----------------
const state = { current: null, history: [], seeking: false, source: 'idle', playback: null, remote: false, player: null };
const isLocal = () => state.source === 'local';
// There's no Spotify in this build; local.js calls these when it hands the bar back.
const api = async () => { throw new Error('Not available in this build'); };
function onPlayerState() {
  $('npTitle').textContent = 'Nothing playing';
  $('npArtist').textContent = '';
  $('playBtn').innerHTML = '&#9654;';
  $('npArt').removeAttribute('src');
}

// Format badge next to the song (e.g. "FLAC · 24-bit / 96 kHz"), set by local.js.
function updateQualityBadge(text) {
  const b = $('npQuality');
  if (!b) return;
  b.textContent = text || '';
  b.title = text ? 'Read from the file' : '';
  b.classList.toggle('hidden', !text);
  b.classList.toggle('lossless', /FLAC|WAV|ALAC|AIFF/.test(text || ''));
}

// ---------------- navigation ----------------
const views = { settings: renderSettings };

function navigate(view, push = true) {
  document.body.classList.remove('nav-open');
  if (push && state.current) state.history.push(state.current);
  state.current = view;
  $('backBtn').disabled = state.history.length === 0;
  document.querySelectorAll('[data-nav]').forEach((b) => b.classList.toggle('active', b.dataset.nav === view.type));
  render(view);
}
$('backBtn').onclick = () => {
  const prev = state.history.pop();
  if (prev) { state.current = null; navigate(prev, false); }
};
document.querySelectorAll('[data-nav]').forEach((b) => { b.onclick = () => navigate({ type: b.dataset.nav }); });
$('menuBtn').onclick = () => document.body.classList.toggle('nav-open');
$('navScrim').onclick = () => document.body.classList.remove('nav-open');

async function render(view) {
  const el = $('view');
  el.scrollTop = 0;
  try {
    await views[view.type](el, view);
  } catch (e) {
    if (state.current === view) el.innerHTML = `<div class="empty">Couldn't load this: ${esc(e.message)}</div>`;
  }
  if (state.current !== view) return;
  el.classList.remove('enter'); void el.offsetWidth; el.classList.add('enter');
  el.querySelectorAll('.card, tr.row').forEach((n, i) => n.style.setProperty('--i', Math.min(i % 40, 24)));
}

// ---------------- Settings ----------------
async function renderSettings(el) {
  const info = await window.spyclean?.appInfo?.().catch(() => null) || {};
  el.innerHTML = `<div class="settings">
    <h1 style="margin:8px 0 18px">Settings</h1>

    <div class="set-group"><h3>Appearance</h3>
      <div class="set-row"><div><div class="lbl">Accent colour</div><div class="hint">Buttons, highlights, the progress bar and the playing song.</div></div>
        <div class="swatches" id="setSwatches">
          ${ACCENTS.map(([name, c]) => `<button class="swatch ${prefs.accent.toLowerCase() === c ? 'on' : ''}" style="--c:${c}" data-accent="${c}" title="${name}"></button>`).join('')}
          <input type="color" class="color-custom" id="setAccentCustom" value="${esc(prefs.accent)}" title="Custom colour">
        </div></div>
      <div class="set-row"><div><div class="lbl">Background</div><div class="hint">Midnight uses true black, which looks great on OLED screens.</div></div>
        <div class="seg" id="setTheme">${THEMES.map(([id, name]) => `<button data-theme="${id}" class="${prefs.theme === id ? 'on' : ''}">${name}</button>`).join('')}</div></div>
      <div class="set-row"><div><div class="lbl">Animations</div><div class="hint">Page transitions and the playing-song equalizer. iOS "Reduce Motion" also turns them off.</div></div>
        <label class="switch"><input type="checkbox" id="setAnim" ${prefs.animations ? 'checked' : ''}><span></span></label></div>
    </div>

    <div class="set-group"><h3>Your music</h3>
      <div class="set-row"><div><div class="lbl">Adding songs</div>
        <div class="hint">Open the Files app and put audio files in <b>On My iPhone › Spyclean</b>, or tap <b>Import music</b> in your Library to copy them from iCloud Drive or other apps. On a computer, drag files into Spyclean in Finder (Mac) or iTunes (Windows) under File Sharing.</div></div></div>
      <div class="set-row"><div><div class="lbl">Supported formats</div>
        <div class="hint">MP3, FLAC, WAV, AAC/M4A and Apple Lossless (ALAC) play here. OGG and Opus may not play on every iOS version.</div></div></div>
    </div>

    <div class="set-group"><h3>About</h3>
      <div class="set-row"><div><div class="lbl">Version</div></div><span class="muted small">Spyclean ${esc(info.version || '')} for iPhone</span></div>
    </div>
  </div>`;

  const setAccent = (c) => {
    prefs.accent = c.toLowerCase(); savePrefs(); applyAppearance();
    document.querySelectorAll('#setSwatches .swatch').forEach((b) => b.classList.toggle('on', b.dataset.accent === prefs.accent));
    $('setAccentCustom').value = prefs.accent;
  };
  $('setSwatches').onclick = (e) => { const b = e.target.closest('[data-accent]'); if (b) setAccent(b.dataset.accent); };
  $('setAccentCustom').oninput = (e) => setAccent(e.target.value);
  $('setTheme').onclick = (e) => {
    const b = e.target.closest('[data-theme]'); if (!b) return;
    prefs.theme = b.dataset.theme; savePrefs(); applyAppearance();
    document.querySelectorAll('#setTheme button').forEach((x) => x.classList.toggle('on', x === b));
  };
  $('setAnim').onchange = (e) => { prefs.animations = e.target.checked; savePrefs(); applyAppearance(); };
}

// ---------------- player bar → local player ----------------
const controls = {
  toggle: () => window.localPlayer?.toggle(),
  next: () => window.localPlayer?.next(),
  prev: () => window.localPlayer?.prev(),
};
$('playBtn').onclick = controls.toggle;
$('nextBtn').onclick = controls.next;
$('prevBtn').onclick = controls.prev;
$('shuffleBtn').onclick = () => window.localPlayer?.toggleShuffle();
$('repeatBtn').onclick = () => window.localPlayer?.cycleRepeat();
$('npArt').addEventListener('click', () => isLocal() && window.localPlayer.openCurrentAlbum());

$('seek').addEventListener('input', () => {
  state.seeking = true;
  $('seek').style.setProperty('--pct', `${$('seek').value / 10}%`);
  window.localPlayer?.previewSeek(Number($('seek').value) / 1000);
});
$('seek').addEventListener('change', () => {
  window.localPlayer?.seek(Number($('seek').value) / 1000);
  state.seeking = false;
});
$('volume').addEventListener('input', () => window.localPlayer?.setVolume(Number($('volume').value) / 100));

function tick() {
  if (isLocal()) window.localPlayer?.tick();
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

// Lock screen / Control Center buttons
if ('mediaSession' in navigator) {
  navigator.mediaSession.setActionHandler('play', controls.toggle);
  navigator.mediaSession.setActionHandler('pause', controls.toggle);
  navigator.mediaSession.setActionHandler('nexttrack', controls.next);
  navigator.mediaSession.setActionHandler('previoustrack', controls.prev);
  try {
    navigator.mediaSession.setActionHandler('seekto', (d) => {
      const a = $('localAudio');
      if (a.duration && d.seekTime != null) a.currentTime = d.seekTime;
    });
  } catch {}
}

// ---------------- start ----------------
// Waits until every script has loaded, so local.js has registered the Library page.
window.addEventListener('DOMContentLoaded', async () => {
  const info = await window.spyclean?.appInfo?.().catch(() => null);
  document.documentElement.classList.toggle('mobile', !info || info.platform === 'ios' || info.platform === 'android');
  $('app').classList.remove('hidden');
  navigate({ type: 'local' }, false);
});
