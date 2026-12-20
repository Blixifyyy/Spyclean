'use strict';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (ms) => { const s = Math.max(0, Math.floor((ms || 0) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const img = (images, size = 300) => {
  if (!images || !images.length) return '';
  const sorted = [...images].sort((a, b) => (a.width || 0) - (b.width || 0));
  return (sorted.find((i) => (i.width || 0) >= size) || sorted[sorted.length - 1]).url;
};
const artists = (list) => (list || []).map((a) => a.name).join(', ');
// Profile picture, or the first letter of the name on an accent circle.
function avatarHtml(me, id = '', cls = 'avatar') {
  const pic = img(me?.images, 64);
  const name = me?.display_name || me?.id || '?';
  const idAttr = id ? ` id="${id}"` : '';
  return pic
    ? `<img${idAttr} class="${cls}" src="${esc(pic)}" alt="">`
    : `<span${idAttr} class="${cls} avatar-letter" aria-hidden="true">${esc(name.trim().charAt(0).toUpperCase())}</span>`;
}

// Artist names that open the artist's page.
const artistId = (a) => a?.id || (a?.uri || '').split(':').pop();
const artistLinks = (list) => (list || []).map((a) => artistId(a)
  ? `<a class="artist-link" data-artist="${esc(artistId(a))}">${esc(a.name)}</a>` : esc(a.name)).join(', ');

let toastTimer;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3500);
}

// ---------------- Web API ----------------
// Spotify lowers the most results some endpoints return per request for
// developer-mode apps, and answers "Invalid limit" above it. Learned maximums
// are kept per endpoint so later requests (and paging) ask for an allowed amount.
const limitCaps = new Map();
const LIMIT_STEPS = [20, 10, 5, 1];
const endpointKey = (url) => url.pathname.replace(/\/[0-9A-Za-z]{22}(?=\/|$)/g, '/:id');
function withCap(url) {
  const cap = limitCaps.get(endpointKey(url));
  const limit = Number(url.searchParams.get('limit'));
  if (cap && limit > cap) url.searchParams.set('limit', String(cap));
  return url;
}

async function api(path, opts = {}) {
  const token = await window.spyclean.getToken();
  const url = withCap(new URL(path.startsWith('https://') ? path : `https://api.spotify.com/v1${path}`));
  const res = await fetch(url.toString(), {
    ...opts,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  if (res.status === 429) {
    const wait = Number(res.headers.get('Retry-After') || 1) * 1000;
    await new Promise((r) => setTimeout(r, wait));
    return api(path, opts);
  }
  const text = await res.text();
  const body = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
  const limit = Number(url.searchParams.get('limit'));
  if (res.status === 400 && limit > 1 && /invalid limit/i.test(body?.error?.message || '')) {
    const lower = LIMIT_STEPS.find((n) => n < limit);
    limitCaps.set(endpointKey(url), lower);
    return api(url.toString(), opts);
  }
  if (!res.ok) {
    const err = new Error((body && body.error && body.error.message) || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return body;
}

// Fetch every page of a paged endpoint (capped to keep things snappy).
async function pages(path, max = 500) {
  const out = [];
  let next = path;
  while (next && out.length < max) {
    const page = await api(next);
    out.push(...(page.items || []));
    next = page.next;
  }
  return out;
}

// ---------------- preferences ----------------
const prefs = Object.assign({ volume: 60, takeOver: true, useSpotifyApp: false, animations: true, autoUpdate: true, accent: '#f2a65a', theme: 'dark', spotifyBg: false, spotifyQuality: '' }, JSON.parse(localStorage.getItem('spyclean.prefs') || localStorage.getItem('tonearm.prefs') || '{}'));
const savePrefs = () => localStorage.setItem('spyclean.prefs', JSON.stringify(prefs));
$('volume').value = prefs.volume;
document.documentElement.classList.toggle('no-anim', !prefs.animations);

// ---------------- appearance ----------------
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
  window.spyclean?.setWindowTheme?.(prefs.theme === 'light' ? 'light' : 'dark').catch(() => {});
}
// Windows 11: let the Mica backdrop show through (not with Midnight, which is pure black).
window.spyclean?.micaSupported?.().then((ok) => document.documentElement.classList.toggle('mica', !!ok)).catch(() => {});
applyAppearance();

// Links marked target="_blank" open in the default browser.
function openLink(url) {
  if (window.spyclean.openExternal) window.spyclean.openExternal(url).catch((e) => toast(e.message));
  else window.open(url, '_blank');
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[target="_blank"]');
  if (a) { e.preventDefault(); openLink(a.href); }
});


// ---------------- state ----------------
const state = {
  deviceId: null,
  player: null,
  playback: null,      // last SDK state
  stateAt: 0,          // when we got it (for smooth progress)
  history: [],
  current: null,       // current view descriptor
  seeking: false,
  repeat: 'off',
  liked: false,
};

// ---------------- auth / boot ----------------
const platform = { os: 'web', mobile: false };

async function boot() {
  try {
    const info = await window.spyclean.appInfo?.();
    platform.os = info?.platform || 'web';
  } catch {}
  platform.mobile = platform.os === 'ios' || platform.os === 'android';
  document.documentElement.classList.toggle('mobile', platform.mobile);
  const s = await window.spyclean.status();
  $('redirectUri').textContent = await window.spyclean.redirectUri();
  $('clientId').value = s.clientId;
  if (!s.drm) toast('Warning: this Electron build has no Widevine DRM, so playback will not work.');
  if (s.loggedIn) {
    try { await window.spyclean.getToken(); return startApp(); } catch { /* fall through to setup */ }
  }
  $('setup').classList.remove('hidden');
}

$('loginBtn').onclick = async () => {
  const id = $('clientId').value.trim();
  const msg = $('setupMsg');
  if (!/^[0-9a-f]{32}$/i.test(id)) { msg.textContent = 'That does not look like a Client ID (32 hex characters).'; return; }
  msg.textContent = '';
  $('loginBtn').disabled = true;
  $('loginBtn').textContent = 'Finish signing in in your browser…';
  try {
    await window.spyclean.setClientId(id);
    await window.spyclean.login();
    $('setup').classList.add('hidden');
    startApp();
  } catch (e) {
    msg.textContent = e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  } finally {
    $('loginBtn').disabled = false;
    $('loginBtn').textContent = 'Sign in with Spotify';
  }
};

$('logoutBtn').onclick = async () => {
  await window.spyclean.logout();
  location.reload();
};

async function startApp() {
  $('app').classList.remove('hidden');
  if (prefs.spotifyBg && window.spyclean.spotifyBgStart) { startRemote(null); startSpotifyBackground(false); }
  else if (prefs.useSpotifyApp) startRemote('Playing through the Spotify app. Turn this off in Settings to play inside Spyclean.');
  else if (await drmStatus()) loadSdk();
  else startRemote(platform.mobile ? null : 'This window can\'t play Spotify audio itself, so Spyclean is controlling your other Spotify devices.');
  try {
    const me = await api('/me');
    $('userName').textContent = me.display_name || me.id;
    state.me = me;
    $('userAvatar').outerHTML = avatarHtml(me, 'userAvatar');
    if (me.product && me.product !== 'premium') toast('This account is not Premium, so in-app playback is unavailable.');
  } catch (e) { toast(e.message); }
  loadSidebar();
  navigate({ type: 'home' }, false);
  if (prefs.autoUpdate && !platform.mobile) setTimeout(() => checkForUpdate(false), 4000);
}

// ---------------- sidebar ----------------
async function loadSidebar() {
  try {
    const lists = await pages('/me/playlists?limit=50', 300);
    $('playlists').innerHTML = lists.filter(Boolean).map((p) =>
      `<button class="pl-item" data-pl="${esc(p.id)}" title="${esc(p.name)}">${img(p.images, 60)
        ? `<img class="pl-thumb" src="${esc(img(p.images, 60))}" alt="" loading="lazy">`
        : '<span class="pl-thumb pl-thumb-empty"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="17" r="2.6"/><path d="M10.6 17V6l8-2v11"/><circle cx="16" cy="15" r="2.6"/></svg></span>'}<span class="pl-name">${esc(p.name)}</span></button>`).join('')
      || '<div class="muted small" style="padding:8px 12px">No playlists yet</div>';
  } catch (e) { toast(`Playlists: ${e.message}`); }
}
$('playlists').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pl]');
  if (b) navigate({ type: 'playlist', id: b.dataset.pl });
});
document.querySelectorAll('[data-nav]').forEach((b) => {
  b.onclick = () => navigate({ type: b.dataset.nav });
});

// ---------------- navigation ----------------
$('menuBtn').onclick = () => document.body.classList.toggle('nav-open');
$('navScrim').onclick = () => document.body.classList.remove('nav-open');

function navigate(view, push = true) {
  document.body.classList.remove('nav-open');
  if (push && state.current) state.history.push(state.current);
  state.current = view;
  $('backBtn').disabled = state.history.length === 0;
  document.querySelectorAll('[data-nav]').forEach((b) => b.classList.toggle('active', b.dataset.nav === view.type));
  $('searchInput').classList.toggle('hidden', view.type !== 'search');
  render(view);
}
$('backBtn').onclick = () => {
  const prev = state.history.pop();
  if (prev) { state.current = null; navigate(prev, false); }
};

const views = { settings: renderSettings, home: renderHome, search: renderSearch, liked: renderLiked, playlist: renderPlaylist, album: renderAlbum, artist: renderArtist };
async function render(view) {
  const el = $('view');
  el.scrollTop = 0;
  el.innerHTML = skeleton();
  for (const k in tableData) delete tableData[k];
  try {
    await views[view.type](el, view);
  } catch (e) {
    if (state.current === view) el.innerHTML = `<div class="empty">Couldn't load this: ${esc(e.message)}</div>`;
  }
  if (state.current !== view) return;
  // Replay the page-enter animation, and stagger cards/rows in.
  el.classList.remove('enter'); void el.offsetWidth; el.classList.add('enter');
  el.querySelectorAll('.card, tr.row').forEach((n, i) => n.style.setProperty('--i', Math.min(i % 40, 24)));
  markPlaying();
}

// ---------------- render helpers ----------------
function skeleton() {
  const rows = Array.from({ length: 8 }, () => '<div class="sk-row"><div class="sk sk-art"></div><div class="sk-lines"><div class="sk sk-l1"></div><div class="sk sk-l2"></div></div></div>').join('');
  return `<div class="skeleton"><div class="sk sk-title"></div>${rows}</div>`;
}
function card(item) {
  const type = item.type;
  const sub = type === 'album' ? artists(item.artists)
    : type === 'playlist' ? `By ${item.owner?.display_name || 'unknown'}`
    : type === 'artist' ? 'Artist'
    : artists(item.artists);
  const art = img(item.images || item.album?.images);
  return `<button class="card ${type === 'artist' ? 'round' : ''}" data-open="${esc(type)}" data-id="${esc(item.id)}" data-uri="${esc(item.uri)}">
    <div class="art-wrap">${art ? `<img src="${esc(art)}" loading="lazy" alt="">` : '<div class="ph"></div>'}
      <span class="card-play" data-card-play="${esc(item.uri)}" title="Play">&#9654;</span></div>
    <div class="t">${esc(item.name)}</div><div class="s">${esc(sub)}</div></button>`;
}
function grid(title, items) {
  items = (items || []).filter(Boolean);
  if (!items.length) return '';
  return `<h2 class="section">${esc(title)}</h2><div class="grid">${items.map(card).join('')}</div>`;
}
// What each rendered track table should play when clicked.
const tableData = {};
let tableSeq = 0;
const playInfo = (table) => (table && tableData[table.dataset.key]) || {};
function trackTable(tracks, { context, showAlbum = true, showArt = true } = {}) {
  tracks = tracks.filter((t) => t && t.uri);
  if (!tracks.length) return '<div class="empty">No tracks here.</div>';
  const rows = tracks.map((t, i) => {
    const art = showArt ? img(t.album?.images, 64) : '';
    return `<tr class="row" data-uri="${esc(t.uri)}" data-index="${i}">
      <td><span class="num">${i + 1}</span><span class="eq"><i></i><i></i><i></i></span></td>
      <td><div class="tt">${art ? `<img src="${esc(art)}" loading="lazy" alt="">` : ''}
        <div style="min-width:0"><div class="name">${esc(t.name)}</div><div class="sub">${artistLinks(t.artists)}</div></div></div></td>
      ${showAlbum ? `<td class="muted">${t.album?.id ? `<a class="artist-link" data-album="${esc(t.album.id)}">${esc(t.album.name)}</a>` : esc(t.album?.name || '')}</td>` : ''}
      <td>${fmt(t.duration_ms)}</td></tr>`;
  }).join('');
  const key = String(++tableSeq);
  tableData[key] = { context, uris: tracks.map((t) => t.uri) };
  return `<table class="tracks" data-key="${key}"><thead><tr><th style="text-align:right">#</th><th>Title</th>${showAlbum ? '<th class="album">Album</th>' : ''}<th style="text-align:right">Time</th></tr></thead><tbody>${rows}</tbody></table>`;
}
function hero({ kind, title, sub, images, playAction }) {
  const art = img(images, 300);
  return `<div class="hero">${art ? `<img src="${esc(art)}" alt="">` : '<img alt="">'}
    <div><div class="kind">${esc(kind)}</div><h1>${esc(title)}</h1><div class="muted">${sub}</div></div></div>
    <div class="hero-actions"><button class="big-play" data-play="${esc(playAction)}" title="Play">&#9654;</button></div>`;
}

// Clicks inside the content area
// Artist and album names (and the player bar's cover) open their pages.
function openArtistFromClick(e) {
  const link = e.target.closest('[data-artist], [data-album]');
  if (!link) return false;
  e.preventDefault(); e.stopPropagation();
  if (link.dataset.artist) navigate({ type: 'artist', id: link.dataset.artist });
  else navigate({ type: 'album', id: link.dataset.album });
  return true;
}
$('npArtist').addEventListener('click', openArtistFromClick);
$('npArt').addEventListener('click', () => {
  if (isLocal()) return window.localPlayer.openCurrentAlbum();
  const t = state.playback?.track_window?.current_track;
  const id = t?.album?.id || (t?.album?.uri || '').split(':').pop();
  if (id) navigate({ type: 'album', id });
});

$('view').addEventListener('click', (e) => {
  if (openArtistFromClick(e)) return;
  const cp = e.target.closest('[data-card-play]');
  if (cp) {
    e.stopPropagation();
    const card = cp.closest('.card');
    return card.dataset.open === 'track' ? playUris([cp.dataset.cardPlay]) : playContext(cp.dataset.cardPlay);
  }
  const open = e.target.closest('[data-open]');
  if (open) {
    const { open: type, id } = open.dataset;
    if (type === 'track') return playUris([open.dataset.uri]);
    return navigate({ type, id });
  }
  const big = e.target.closest('[data-play]');
  if (big) {
    if (big.dataset.play.startsWith('spotify:')) return playContext(big.dataset.play);
    const p = playInfo($('view').querySelector('.tracks'));
    if (p.uris) return playUris(p.uris);
  }
});
$('view').addEventListener('dblclick', (e) => {
  const row = e.target.closest('tr.row');
  if (!row || row.classList.contains('local-row')) return; // local songs are handled in local.js
  const p = playInfo(row.closest('.tracks'));
  if (p.context) playContext(p.context, row.dataset.uri);
  else playUris(p.uris || [row.dataset.uri], row.dataset.uri);
});

// ---------------- views ----------------
async function renderHome(el, view) {
  const [recent, top, albums] = await Promise.allSettled([
    api('/me/player/recently-played?limit=30'),
    api('/me/top/artists?limit=12&time_range=short_term'),
    api('/me/albums?limit=12'),
  ]);
  if (state.current !== view) return;
  const hour = new Date().getHours();
  let html = `<h1 style="margin:8px 0 0">${hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}</h1>`;
  if (recent.status === 'fulfilled') {
    const seen = new Set();
    const tracks = recent.value.items.map((i) => i.track).filter((t) => !seen.has(t.id) && seen.add(t.id)).slice(0, 10);
    if (tracks.length) html += `<h2 class="section">Recently played</h2>${trackTable(tracks)}`;
  }
  if (top.status === 'fulfilled') html += grid('Your top artists lately', top.value.items);
  if (albums.status === 'fulfilled') html += grid('Saved albums', albums.value.items.map((i) => i.album));
  el.innerHTML = html;
}

let searchTimer;
$('searchInput').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { if (state.current?.type === 'search') render(state.current); }, 300);
});
async function renderSearch(el, view) {
  $('searchInput').focus();
  const q = $('searchInput').value.trim();
  if (!q) { el.innerHTML = '<div class="empty">Search for something to play.</div>'; return; }
  const r = await api(`/search?${new URLSearchParams({ q, type: 'track,artist,album,playlist', limit: '10' })}`);
  if (state.current !== view || $('searchInput').value.trim() !== q) return;
  el.innerHTML =
    (r.tracks?.items?.length ? `<h2 class="section">Songs</h2>${trackTable(r.tracks.items)}` : '') +
    grid('Artists', r.artists?.items) +
    grid('Albums', r.albums?.items) +
    grid('Playlists', r.playlists?.items) || '<div class="empty">No results.</div>';
}

async function renderLiked(el, view) {
  const items = await pages('/me/tracks?limit=50', 500);
  if (state.current !== view) return;
  const tracks = items.map((i) => i.track);
  el.innerHTML = hero({ kind: 'Collection', title: 'Liked songs', sub: `${tracks.length} songs`, images: [], playAction: 'uris' })
    + trackTable(tracks.slice(0, 500));
}

async function renderPlaylist(el, view) {
  const pl = await api(`/playlists/${view.id}?fields=id,name,uri,images,owner(display_name),description,tracks(total),items(total)`);
  // Newer API versions serve playlist entries at /items; older ones at /tracks.
  let entries;
  try { entries = await pages(`/playlists/${view.id}/items?limit=100`, 1000); }
  catch { entries = await pages(`/playlists/${view.id}/tracks?limit=100`, 1000); }
  if (state.current !== view) return;
  const tracks = entries.map((e) => e.track || e.item).filter((t) => t && t.type !== 'episode');
  const desc = pl.description ? ` · ${pl.description.replace(/<[^>]+>/g, '')}` : '';
  el.innerHTML = hero({ kind: 'Playlist', title: pl.name, sub: `${esc(pl.owner?.display_name || '')} · ${tracks.length} songs${esc(desc)}`, images: pl.images, playAction: pl.uri })
    + trackTable(tracks, { context: pl.uri });
}

async function renderAlbum(el, view) {
  const al = await api(`/albums/${view.id}`);
  let tracks = al.tracks.items;
  if (al.tracks.next) tracks = tracks.concat(await pages(al.tracks.next, 500));
  if (state.current !== view) return;
  tracks = tracks.map((t) => ({ ...t, album: { name: al.name, images: al.images } }));
  const year = (al.release_date || '').slice(0, 4);
  el.innerHTML = hero({ kind: al.album_type || 'Album', title: al.name, sub: `${esc(artists(al.artists))} · ${esc(year)} · ${tracks.length} songs`, images: al.images, playAction: al.uri })
    + trackTable(tracks, { context: al.uri, showAlbum: false, showArt: false });
}

async function renderArtist(el, view) {
  const ar = await api(`/artists/${view.id}`);
  if (state.current !== view) return;
  const name = ar.name || 'Artist';
  const byThisArtist = (item) => (item?.artists || []).some((a) => a.id === view.id);
  // Search can stand in when Spotify restricts the artist endpoints for developer-mode apps.
  // Search 10 at a time (the most some accounts are allowed per request) and page with offset.
  const searchFor = async (type, total) => {
    const key = `${type}s`;
    const items = [];
    for (let offset = 0; offset < total; offset += 10) {
      const r = await api(`/search?${new URLSearchParams({ q: `artist:"${name}"`, type, limit: '10', offset: String(offset) })}`);
      const page = r?.[key]?.items || [];
      items.push(...page.filter(Boolean));
      if (page.length < 10 || !r?.[key]?.next) break;
    }
    return { [key]: { items } };
  };

  const [top, albums] = await Promise.all([
    (async () => {
      try {
        const r = await api(`/artists/${view.id}/top-tracks`);
        if (r?.tracks?.length) return r.tracks;
      } catch {}
      const r = await searchFor('track', 50);
      return (r?.tracks?.items || []).filter(byThisArtist);
    })().catch((e) => ({ error: e.message })),
    (async () => {
      try {
        const items = await pages(`/artists/${view.id}/albums?include_groups=album,single&limit=10`, 200);
        if (items.length) return items;
      } catch {}
      const r = await searchFor('album', 50);
      return (r?.albums?.items || []).filter(byThisArtist);
    })().catch((e) => ({ error: e.message })),
  ]);
  if (state.current !== view) return;

  const bits = [];
  if (ar.followers?.total) bits.push(`${ar.followers.total.toLocaleString()} followers`);
  if (ar.genres?.length) bits.push(ar.genres.slice(0, 3).join(', '));
  let html = hero({ kind: 'Artist', title: name, sub: esc(bits.join(' · ')), images: ar.images, playAction: ar.uri });

  if (top.error) html += `<h2 class="section">Popular</h2><div class="empty">Couldn't load songs: ${esc(top.error)}</div>`;
  else if (top.length) {
    // Most popular first, no duplicate titles.
    const seen = new Set();
    const list = [...top].sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))
      .filter((t) => { const k = t.name.toLowerCase(); return !seen.has(k) && seen.add(k); });
    html += `<h2 class="section">Popular</h2>${trackTable(list.slice(0, 10))}`;
  }

  if (albums.error) html += `<h2 class="section">Discography</h2><div class="empty">Couldn't load albums: ${esc(albums.error)}</div>`;
  else {
    const seen = new Set();
    const unique = albums.filter((a) => { const k = `${a.album_type}:${a.name.toLowerCase()}`; return !seen.has(k) && seen.add(k); })
      .sort((a, b) => (b.release_date || '').localeCompare(a.release_date || ''));
    html += grid('Albums', unique.filter((a) => a.album_type === 'album'));
    html += grid('Singles & EPs', unique.filter((a) => a.album_type !== 'album'));
    if (!unique.length && !top.length) html += '<div class="empty">Spotify didn\'t return any music for this artist.</div>';
  }
  el.innerHTML = html;
}

async function drmStatus() {
  try {
    await navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{
      initDataTypes: ['cenc'],
      audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }],
    }]);
    return true;
  } catch { return false; }
}

async function renderSettings(el, view) {
  const [info, status, drm, me] = await Promise.all([
    window.spyclean.appInfo(), window.spyclean.status(), drmStatus(), api('/me').catch(() => null),
  ]);
  if (state.current !== view) return;
  const pill = (ok, yes, no) => `<span class="pill ${ok ? 'ok' : 'bad'}">${ok ? yes : no}</span>`;
  el.innerHTML = `<div class="settings">
    <h1 style="margin:8px 0 18px">Settings</h1>

    <div class="set-group"><h3>Account</h3>
      <div class="set-row"><div class="acct">${avatarHtml(me, '', 'avatar big')}<div><div class="lbl">${esc(me?.display_name || me?.id || 'Signed in')}</div>
        <div class="hint">${esc(me?.email || '')}</div></div></div>
        ${pill(me?.product === 'premium', 'Premium', esc(me?.product || 'unknown'))}</div>
      <div class="set-row"><div><div class="lbl">Sign out</div><div class="hint">Removes the saved login from this device.</div></div>
        <button class="btn ghost danger" id="setLogout">Sign out</button></div>
    </div>

    <div class="set-group"><h3>Appearance</h3>
      <div class="set-row"><div><div class="lbl">Accent colour</div><div class="hint">Buttons, highlights, the progress bar and the playing song.</div></div>
        <div class="swatches" id="setSwatches">
          ${ACCENTS.map(([name, c]) => `<button class="swatch ${prefs.accent.toLowerCase() === c ? 'on' : ''}" style="--c:${c}" data-accent="${c}" title="${name}"></button>`).join('')}
          <input type="color" class="color-custom" id="setAccentCustom" value="${esc(prefs.accent)}" title="Custom colour">
        </div></div>
      <div class="set-row"><div><div class="lbl">Background</div><div class="hint">Midnight uses true black, which looks great on OLED screens.</div></div>
        <div class="seg" id="setTheme">${THEMES.map(([id, name]) => `<button data-theme="${id}" class="${prefs.theme === id ? 'on' : ''}">${name}</button>`).join('')}</div></div>
    </div>

    <div class="set-group"><h3>Playback</h3>
      <div class="set-row desktop-only"><div><div class="lbl">Default volume</div><div class="hint">Used each time Spyclean opens.</div></div>
        <input type="range" id="setVolume" min="0" max="100" value="${prefs.volume}"></div>
      <div class="set-row desktop-only"><div><div class="lbl">Take over playback on launch</div>
        <div class="hint">Switch Spotify playback to Spyclean when it opens, instead of leaving it on your phone or other device.</div></div>
        <label class="switch"><input type="checkbox" id="setTakeOver" ${prefs.takeOver ? 'checked' : ''}><span></span></label></div>
      <div class="set-row desktop-only"><div><div class="lbl">Play through the Spotify app (for lossless)</div>
        <div class="hint">Spyclean becomes a remote for the official Spotify app, which does the playing. For lossless, open Spotify's Settings → Audio quality and set streaming quality to Lossless. Keep Spotify open in the background.</div></div>
        <label class="switch"><input type="checkbox" id="setSpotifyApp" ${prefs.useSpotifyApp ? 'checked' : ''}><span></span></label></div>
      <div class="set-row"><div><div class="lbl">Audio quality</div>
        <div class="hint">${platform.mobile
          ? 'Music plays in the Spotify app on this iPhone or on another device. For lossless, open Spotify → Settings → Audio quality and choose Lossless.'
          : prefs.useSpotifyApp ? 'Set in the Spotify app (lossless available there with Premium).' : 'Playing inside Spyclean uses Spotify\'s standard web quality, which third-party apps can\'t change. Use the switch above for lossless.'}</div></div></div>
    </div>

    <div class="set-group" id="bgGroup"><h3>Spotify app</h3>
      <div class="set-row"><div><div class="lbl">Run Spotify in the background</div>
        <div class="hint">Spyclean starts the Spotify app if needed, hides its window and plays through it, so only Spyclean is on screen. Spotify plays at the quality set in its own Settings → Audio quality (Lossless with Premium). Its window comes back when you close Spyclean.</div></div>
        <label class="switch"><input type="checkbox" id="setSpotifyBg" ${prefs.spotifyBg ? 'checked' : ''}><span></span></label></div>
      <div class="set-row"><div><div class="lbl">Show the Spotify window</div><div class="hint">Brings Spotify's window back, for example to change its settings.</div></div>
        <button class="btn ghost" id="setShowSpotify">Show Spotify</button></div>
      <div class="set-row"><div><div class="lbl">Quality badge</div>
        <div class="hint">Spotify doesn't tell other apps which quality it's streaming, so choose what you set in the Spotify app (Settings → Audio quality). Spyclean shows it next to the song while music plays through this PC's Spotify app.</div></div>
        <select id="setQuality" class="device-select">
          ${[['', "Don't show"], ['lossless', 'Lossless'], ['veryhigh', 'Very high'], ['high', 'High'], ['normal', 'Normal'], ['auto', 'Automatic']].map(([v, n]) => `<option value="${v}" ${prefs.spotifyQuality === v ? 'selected' : ''}>${n}</option>`).join('')}
        </select></div>
    </div>

    <div class="set-group desktop-only"><h3>Playback check</h3>
      <div class="set-row"><div><div class="lbl">Widevine DRM</div><div class="hint">Needed to play anything at all.</div></div>
        ${pill(drm, 'Available', 'Missing')}</div>
      <div class="set-row"><div><div class="lbl">Spyclean player</div><div class="hint">${state.remote ? 'Remote-control mode: playing on your other Spotify devices.' : state.deviceId ? 'Connected to Spotify as a playback device.' : 'Not connected yet.'}</div></div>
        ${state.remote ? '<span class="pill">Remote</span>' : pill(!!state.deviceId, 'Connected', 'Offline')}</div>
      <div class="set-row"><div><div class="lbl">Last playback error</div>
        <div class="hint">${state.lastPlaybackError ? esc(state.lastPlaybackError) + ' — if this mentions DRM, EME or a key system, the build needs Widevine signing (see README).' : 'None so far.'}</div></div></div>
    </div>

    <div class="set-group desktop-only"><h3>Updates</h3>
      <div class="set-row"><div><div class="lbl">Check for updates automatically</div><div class="hint">Looks for a new version a few seconds after Spyclean opens.</div></div>
        <label class="switch"><input type="checkbox" id="setAutoUpdate" ${prefs.autoUpdate ? 'checked' : ''}><span></span></label></div>
      <div class="set-row"><div><div class="lbl">Check now</div><div class="hint" id="setUpdateStatus">${updates.info ? (updates.info.available ? `Version ${esc(updates.info.latest)} is available.` : `You're on the latest version (${esc(updates.info.current)}).`) : 'Not checked yet.'}</div></div>
        <button class="btn ghost" id="setCheckUpdate">Check for updates</button></div>
    </div>

    <div class="set-group"><h3>App</h3>
      <div class="set-row"><div><div class="lbl">Animations</div><div class="hint">Page transitions, hover effects and the playing-song equalizer. Windows' "reduce motion" setting also turns them off.</div></div>
        <label class="switch"><input type="checkbox" id="setAnim" ${prefs.animations ? 'checked' : ''}><span></span></label></div>
      <div class="set-row desktop-only"><div><div class="lbl">Start Spyclean when Windows starts</div></div>
        <label class="switch"><input type="checkbox" id="setLogin" ${info.openAtLogin ? 'checked' : ''}><span></span></label></div>
      <div class="set-row"><div><div class="lbl">Spotify Client ID</div><div class="hint"><code>${esc(status.clientId)}</code></div></div>
        <button class="btn ghost" id="setClient">Change…</button></div>
      <div class="set-row"><div><div class="lbl">Version</div></div>
        <span class="muted small">Spyclean ${esc(info.version)} · Electron ${esc(info.electron)}</span></div>
    </div>
  </div>`;

  $('setLogout').onclick = () => $('logoutBtn').click();
  $('setVolume').oninput = (e) => {
    prefs.volume = Number(e.target.value); savePrefs();
    $('volume').value = prefs.volume; fillVolume(); state.player?.setVolume(prefs.volume / 100);
  };
  $('setTakeOver').onchange = (e) => { prefs.takeOver = e.target.checked; savePrefs(); };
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
  // Spotify app in the background (Windows only).
  if (info.platform && info.platform !== 'windows') $('bgGroup')?.remove();
  else {
    $('setSpotifyBg').onchange = (e) => {
      prefs.spotifyBg = e.target.checked; savePrefs();
      if (prefs.spotifyBg) startSpotifyBackground(true);
      else window.spyclean.spotifyBgShow?.().catch(() => {});
    };
    $('setShowSpotify').onclick = () => window.spyclean.spotifyBgShow?.().catch((err) => toast(err.message));
    $('setQuality').onchange = (e) => { prefs.spotifyQuality = e.target.value; savePrefs(); updateQualityBadge(); };
  }
  $('setAutoUpdate').onchange = (e) => { prefs.autoUpdate = e.target.checked; savePrefs(); };
  $('setCheckUpdate').onclick = async (e) => {
    e.target.disabled = true; e.target.textContent = 'Checking…';
    const info = await checkForUpdate(true);
    e.target.disabled = false; e.target.textContent = 'Check for updates';
    if (info && $('setUpdateStatus')) $('setUpdateStatus').textContent = info.available ? `Version ${info.latest} is available. Use the bar at the top to install it.` : `You're on the latest version (${info.current}).`;
  };
  $('setAnim').onchange = (e) => {
    prefs.animations = e.target.checked; savePrefs();
    document.documentElement.classList.toggle('no-anim', !prefs.animations);
  };
  $('setSpotifyApp').onchange = (e) => {
    prefs.useSpotifyApp = e.target.checked; savePrefs();
    toast('Switching playback mode…');
    setTimeout(() => location.reload(), 600);
  };
  $('setLogin').onchange = async (e) => { e.target.checked = await window.spyclean.setOpenAtLogin(e.target.checked); };
  $('setClient').onclick = async () => {
    if (!confirm('Changing the Client ID signs you out. Continue?')) return;
    await window.spyclean.logout();
    location.reload();
  };
}

// ---------------- updates ----------------
const updates = { info: null, installing: false };
const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;

async function checkForUpdate(manual) {
  if (!window.spyclean.checkUpdate) { if (manual) toast('Updates aren\'t supported in this build.'); return null; }
  try {
    const info = await window.spyclean.checkUpdate();
    updates.info = info;
    if (info.available) {
      $('updateText').textContent = `Spyclean ${info.latest.split(' ')[0]} is available${info.size ? ` (${mb(info.size)})` : ''}.`;
      $('updateNow').textContent = info.portable ? 'Download' : 'Update now';
      $('updateBar').classList.remove('hidden');
    } else if (manual) {
      toast('Spyclean is up to date.');
    }
    return info;
  } catch (e) {
    if (manual) toast(e.message);
    return null;
  }
}

async function installUpdate() {
  const info = updates.info;
  if (!info || updates.installing) return;
  // The portable .exe can't be replaced by the installer: just open the release page.
  if (info.portable) { openLink(info.releaseUrl); return; }
  updates.installing = true;
  $('updateNow').disabled = true;
  $('updateLater').classList.add('hidden');
  $('updateText').textContent = 'Downloading update…';
  try {
    await window.spyclean.installUpdate(); // Spyclean closes and reopens when this succeeds
    $('updateText').textContent = 'Installing in the background… Spyclean will close and reopen in a few seconds.';
  } catch (e) {
    toast(e.message);
    $('updateText').textContent = 'The update didn\'t install.';
    $('updateNow').disabled = false;
    $('updateNow').textContent = 'Try again';
    $('updateLater').classList.remove('hidden');
    updates.installing = false;
  }
}

$('updateNow').onclick = installUpdate;
$('updateLater').onclick = () => $('updateBar').classList.add('hidden');
window.spyclean.onUpdateProgress?.(({ downloaded, total }) => {
  if (!updates.installing) return;
  const pct = total ? Math.round((downloaded / total) * 100) : 0;
  $('updateText').textContent = `Downloading update… ${pct}% (${mb(downloaded)}${total ? ` of ${mb(total)}` : ''})`;
});

// ---------------- playback ----------------
function loadSdk() {
  window.onSpotifyWebPlaybackSDKReady = () => {
    const player = new Spotify.Player({
      name: 'Spyclean',
      getOAuthToken: (cb) => window.spyclean.getToken().then(cb).catch((e) => toast(e.message)),
      volume: Number($('volume').value) / 100,
    });
    state.player = player;
    player.addListener('ready', async ({ device_id }) => {
      state.deviceId = device_id;
      $('deviceState').textContent = 'Playing on Spyclean';
      // Make this app the active device, without starting music (can be turned off in Settings).
      if (prefs.takeOver) {
        try { await api('/me/player', { method: 'PUT', body: JSON.stringify({ device_ids: [device_id], play: false }) }); } catch {}
      }
    });
    player.addListener('not_ready', () => { $('deviceState').textContent = 'Player offline'; });
    player.addListener('player_state_changed', onPlayerState);
    player.addListener('initialization_error', ({ message }) => startRemote(`In-app player unavailable (${message}).`));
    player.addListener('authentication_error', ({ message }) => toast(`Auth: ${message}`));
    player.addListener('account_error', () => toast('In-app playback needs Spotify Premium.'));
    player.addListener('playback_error', ({ message }) => {
      state.lastPlaybackError = message;
      toast(`Playback: ${message}. See Settings → Playback check.`);
    });
    player.connect();
  };
  const s = document.createElement('script');
  s.src = 'https://sdk.scdn.co/spotify-player.js';
  s.onerror = () => toast('Could not load the Spotify player. Check your connection.');
  document.head.appendChild(s);
}

// "&device_id=…" for in-app playback; empty in remote mode (Spotify uses the active device).
const dev = (sep = '&') => (state.remote || !state.deviceId ? '' : `${sep}device_id=${state.deviceId}`);

// "spotify" or "local": which player the bar and controls are driving.
state.source = 'spotify';
const isLocal = () => state.source === 'local';

async function startPlayback(body) {
  if (!state.remote && !state.deviceId) return toast('The player is still starting. Try again in a moment.');
  window.localPlayer?.stop();
  try {
    await api(`/me/player/play${dev('?')}`, { method: 'PUT', body: JSON.stringify(body) });
    if (state.remote) setTimeout(pollRemote, 400);
  } catch (e) {
    toast(e.status === 404 ? 'No active Spotify device. Open Spotify on your phone or PC, or pick a device at the bottom right.' : e.message);
  }
}

// ---------------- quality badge ----------------
// Spotify's API doesn't report stream quality, so for Spotify the badge shows what
// the user says they set in the Spotify app, only while this PC's Spotify app plays.
// Local files show their real format.
const QUALITY_NAMES = { lossless: 'Lossless', veryhigh: 'Very high', high: 'High', normal: 'Normal', auto: 'Automatic' };
function updateQualityBadge(localText) {
  const b = $('npQuality');
  let text = '', tip = '', lossless = false;
  if (isLocal()) {
    text = localText ?? b.dataset.local ?? '';
    tip = 'Read from the file';
    lossless = /FLAC|WAV|ALAC|AIFF/.test(text);
  } else if (state.remote && prefs.spotifyQuality && state.playback) {
    const here = state.computerName && state.playback.deviceName &&
      state.playback.deviceName.toLowerCase() === state.computerName.toLowerCase();
    if (here) {
      text = QUALITY_NAMES[prefs.spotifyQuality] || '';
      tip = 'As set in the Spotify app (Settings → Audio quality). Spotify doesn\'t report the live quality to other apps.';
      lossless = prefs.spotifyQuality === 'lossless';
    }
  }
  if (localText !== undefined) b.dataset.local = localText;
  b.textContent = text;
  b.title = tip;
  b.classList.toggle('hidden', !text);
  b.classList.toggle('lossless', lossless);
}

// ---------------- Spotify app in the background (Windows) ----------------
async function startSpotifyBackground(announce) {
  try {
    state.computerName = state.computerName || await window.spyclean.computerName?.();
    const st = await window.spyclean.spotifyBgStart();
    if (st.started === 'not-found') return toast('Couldn\'t find the Spotify app. Install it from spotify.com or the Microsoft Store.');
    if (announce) toast(st.running ? 'Spotify is now running in the background.' : 'Starting Spotify in the background…');
    // Once this PC's Spotify shows up as a device, make it the one Spyclean plays on.
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const { devices } = await api('/me/player/devices');
      const mine = devices.find((d) => d.name.toLowerCase() === (state.computerName || '').toLowerCase());
      if (!mine) continue;
      if (!devices.some((d) => d.is_active)) await api('/me/player', { method: 'PUT', body: JSON.stringify({ device_ids: [mine.id], play: false }) });
      loadDevices?.();
      return;
    }
  } catch (e) { toast(e.message); }
}

// ---------------- remote-control mode ----------------
// Used when this window can't play protected audio: Spyclean drives another
// Spotify device (phone, PC app, speaker) through the Web API instead.
async function startRemote(reason) {
  if (state.remote) return;
  state.remote = true;
  state.player = null;
  if (reason) toast(reason);
  $('deviceSelect').classList.remove('hidden');
  $('deviceState').textContent = '';
  $('deviceSelect').onchange = async (e) => {
    try {
      await api('/me/player', { method: 'PUT', body: JSON.stringify({ device_ids: [e.target.value], play: !state.playback?.paused }) });
      setTimeout(pollRemote, 500);
    } catch (err) { toast(err.message); }
  };
  pollRemote();
  setInterval(pollRemote, 2000);
  loadDevices();
  setInterval(loadDevices, 15000);
}

async function loadDevices() {
  try {
    const { devices } = await api('/me/player/devices');
    const sel = $('deviceSelect');
    sel.innerHTML = devices.length
      ? devices.map((d) => `<option value="${esc(d.id)}" ${d.is_active ? 'selected' : ''}>${esc(d.name)}</option>`).join('')
      : '<option value="">No devices — open Spotify somewhere</option>';
    if (devices.length && !devices.some((d) => d.is_active)) sel.insertAdjacentHTML('afterbegin', '<option value="" selected>Choose a device…</option>');
  } catch {}
}

async function pollRemote() {
  if (document.hidden) return;
  try {
    const p = await api('/me/player?additional_types=track');
    if (!p || !p.item) return onPlayerState(null);
    onPlayerState({
      paused: !p.is_playing,
      position: p.progress_ms || 0,
      duration: p.item.duration_ms,
      shuffle: p.shuffle_state,
      repeat_mode: { off: 0, context: 1, track: 2 }[p.repeat_state] ?? 0,
      track_window: { current_track: p.item },
      volume: p.device?.volume_percent,
      deviceName: p.device?.name || '',
    });
  } catch {}
}
function playContext(contextUri, trackUri) {
  return startPlayback(trackUri ? { context_uri: contextUri, offset: { uri: trackUri } } : { context_uri: contextUri });
}
function playUris(uris, startUri) {
  return startPlayback(startUri ? { uris, offset: { uri: startUri } } : { uris });
}

async function onPlayerState(s) {
  if (isLocal()) {
    // A local file is playing. If Spotify starts playing somewhere else, hand the bar back to it.
    if (window.localPlayer?.shouldYield(s)) window.localPlayer.stop();
    else { state.playback = s; state.stateAt = performance.now(); return; }
  }
  const prevUri = state.playback?.track_window?.current_track?.uri;
  state.playback = s;
  state.stateAt = performance.now();
  if (!s) { $('npTitle').textContent = 'Nothing playing'; $('npArtist').textContent = ''; $('playBtn').innerHTML = '&#9654;'; return; }
  const t = s.track_window.current_track;
  $('playBtn').innerHTML = s.paused ? '&#9654;' : '&#10074;&#10074;';
  $('npTitle').textContent = t?.name || 'Nothing playing';
  $('npArtist').innerHTML = artistLinks(t?.artists);
  // A 300 px cover keeps the bar sharp on high-DPI screens; full screen uses the largest one.
  const art = img(t?.album?.images, 300);
  const full = img(t?.album?.images, 640);
  if (full) $('npArt').dataset.full = full; else delete $('npArt').dataset.full;
  if (art && $('npArt').getAttribute('src') !== art) {
    $('npArt').src = art;
    for (const id of ['npArt', 'npTitle', 'npArtist']) { const n = $(id); n.classList.remove('swap'); void n.offsetWidth; n.classList.add('swap'); }
  } else if (!art) $('npArt').removeAttribute('src');
  document.body.classList.toggle('is-paused', !!s.paused);
  $('durTime').textContent = fmt(s.duration);
  $('shuffleBtn').classList.toggle('on', s.shuffle);
  state.repeat = ['off', 'context', 'track'][s.repeat_mode] || 'off';
  $('repeatBtn').classList.toggle('on', state.repeat !== 'off');
  $('repeatBtn').innerHTML = state.repeat === 'track' ? '&#8635;<sup style="font-size:9px">1</sup>' : '&#8635;';
  document.title = t ? `${t.name} · ${artists(t.artists)}` : 'Spyclean';
  updateMediaSession(t, s);
  updateQualityBadge();
  if (t && t.uri !== prevUri) { markPlaying(); refreshLiked(t); }
}

function markPlaying() {
  const uri = state.playback?.track_window?.current_track?.uri;
  document.querySelectorAll('tr.row:not(.local-row)').forEach((r) => r.classList.toggle('playing', !!uri && r.dataset.uri === uri));
}

async function refreshLiked(track) {
  const id = track.id || track.uri.split(':').pop();
  try {
    const [liked] = await api(`/me/tracks/contains?ids=${id}`);
    state.liked = !!liked;
  } catch { state.liked = false; }
  const wasLiked = $('likeBtn').classList.contains('on');
  $('likeBtn').classList.toggle('on', state.liked);
  if (state.liked && !wasLiked) { $('likeBtn').classList.remove('pop'); void $('likeBtn').offsetWidth; $('likeBtn').classList.add('pop'); }
  $('likeBtn').innerHTML = state.liked ? '&#9829;' : '&#9825;';
}
$('likeBtn').onclick = async () => {
  const t = state.playback?.track_window?.current_track;
  if (!t) return;
  const id = t.id || t.uri.split(':').pop();
  try {
    await api(`/me/tracks?ids=${id}`, { method: state.liked ? 'DELETE' : 'PUT' });
    toast(state.liked ? 'Removed from Liked songs' : 'Added to Liked songs');
    refreshLiked(t);
  } catch (e) { toast(e.message); }
};

// Smooth progress bar between SDK updates
function tick() {
  const s = state.playback;
  if (isLocal()) window.localPlayer?.tick();
  else if (s && !state.seeking) {
    const pos = Math.min(s.duration, s.position + (s.paused ? 0 : performance.now() - state.stateAt));
    $('seek').value = s.duration ? Math.round((pos / s.duration) * 1000) : 0;
    $('seek').style.setProperty('--pct', `${$('seek').value / 10}%`);
    $('posTime').textContent = fmt(pos);
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

const fillVolume = () => $('volume').style.setProperty('--pct', `${$('volume').value}%`);
fillVolume();
$('volume').addEventListener('input', fillVolume);
$('seek').addEventListener('input', () => {
  state.seeking = true;
  $('seek').style.setProperty('--pct', `${$('seek').value / 10}%`);
  if (isLocal()) return window.localPlayer?.previewSeek(Number($('seek').value) / 1000);
  const s = state.playback;
  if (s) $('posTime').textContent = fmt((Number($('seek').value) / 1000) * s.duration);
});
$('seek').addEventListener('change', async () => {
  if (isLocal()) { window.localPlayer?.seek(Number($('seek').value) / 1000); state.seeking = false; return; }
  const s = state.playback;
  const ms = s ? Math.round((Number($('seek').value) / 1000) * s.duration) : 0;
  if (s && state.player) await state.player.seek(ms);
  else if (s && state.remote) { try { await api(`/me/player/seek?position_ms=${ms}`, { method: 'PUT' }); s.position = ms; state.stateAt = performance.now(); } catch (e) { toast(e.message); } }
  state.seeking = false;
});
let volTimer;
$('volume').addEventListener('input', () => {
  const v = Number($('volume').value);
  window.localPlayer?.setVolume(v / 100);
  if (isLocal()) return;
  if (state.player) return state.player.setVolume(v / 100);
  if (state.remote) {
    clearTimeout(volTimer);
    volTimer = setTimeout(() => api(`/me/player/volume?volume_percent=${v}`, { method: 'PUT' }).catch((e) => toast(e.message)), 250);
  }
});

const remoteCall = (method, path) => api(path, { method }).then(() => setTimeout(pollRemote, 350)).catch((e) => toast(e.message));
const controls = {
  toggle: () => isLocal() ? window.localPlayer.toggle() : state.player ? state.player.togglePlay()
    : state.remote && remoteCall('PUT', state.playback && !state.playback.paused ? '/me/player/pause' : '/me/player/play'),
  next: () => isLocal() ? window.localPlayer.next() : state.player ? state.player.nextTrack() : state.remote && remoteCall('POST', '/me/player/next'),
  prev: () => isLocal() ? window.localPlayer.prev() : state.player ? state.player.previousTrack() : state.remote && remoteCall('POST', '/me/player/previous'),
};
$('playBtn').onclick = controls.toggle;
$('nextBtn').onclick = controls.next;
$('prevBtn').onclick = controls.prev;
$('shuffleBtn').onclick = async () => {
  if (isLocal()) return window.localPlayer.toggleShuffle();
  const on = !state.playback?.shuffle;
  try { await api(`/me/player/shuffle?state=${on}${dev()}`, { method: 'PUT' }); if (state.remote) setTimeout(pollRemote, 350); } catch (e) { toast(e.message); }
};
$('repeatBtn').onclick = async () => {
  if (isLocal()) return window.localPlayer.cycleRepeat();
  const next = { off: 'context', context: 'track', track: 'off' }[state.repeat];
  try { await api(`/me/player/repeat?state=${next}${dev()}`, { method: 'PUT' }); if (state.remote) setTimeout(pollRemote, 350); } catch (e) { toast(e.message); }
};

// Hardware media keys (from main process) + Windows media overlay
window.spyclean.onMedia((action) => controls[action]?.());
function updateMediaSession(t, s) {
  if (!('mediaSession' in navigator) || !t) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: t.name, artist: artists(t.artists), album: t.album?.name || '',
    artwork: (t.album?.images || []).map((i) => ({ src: i.url, sizes: `${i.width || 300}x${i.height || 300}` })),
  });
  navigator.mediaSession.playbackState = s.paused ? 'paused' : 'playing';
}
if ('mediaSession' in navigator) {
  navigator.mediaSession.setActionHandler('play', controls.toggle);
  navigator.mediaSession.setActionHandler('pause', controls.toggle);
  navigator.mediaSession.setActionHandler('nexttrack', controls.next);
  navigator.mediaSession.setActionHandler('previoustrack', controls.prev);
}

// Space bar = play/pause (unless typing)
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
    e.preventDefault();
    controls.toggle();
  }
});

boot();
