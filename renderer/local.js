'use strict';
// Local music: the "Local music" pages and a player for audio files on this PC.
// Files play in an <audio> element (MP3, FLAC, WAV, AAC/M4A, OGG, Opus). The Rust
// side scans folders, reads tags and cover art, and only lets this page read
// folders the user added or files they opened or dropped.
//
// Uses helpers from app.js: $, esc, fmt, toast, api, state, navigate, render, views, isLocal.

(() => {
  const bridge = window.spyclean;
  const audio = $('localAudio');
  const supportedHere = !!bridge.localLibrary;

  const lib = { folders: [], tracks: [], loaded: false, scanning: false };
  const covers = new Map(); // album key -> Promise<data URL> (only once a cover was found)
  const L = { queue: [], order: [], pos: -1, shuffle: false, repeat: 'off', current: null, errors: 0, since: 0, spotifyPlayingSeen: 0 };
  let tab = 'songs';
  let filter = '';
  let shown = []; // tracks in the list on screen, in order

  const NOTE_ICON = '<svg viewBox="0 0 24 24" class="lm-note" aria-hidden="true"><circle cx="8" cy="17" r="3"/><path d="M11 17V5l9-2v12"/><circle cx="17" cy="15" r="3"/></svg>';

  // ---------------- helpers ----------------
  const albumKey = (t) => `${(t.albumArtist || t.artist || '').toLowerCase()}\u241f${(t.album || '').toLowerCase()}`;
  const byAlbumOrder = (a, b) =>
    (a.albumArtist || a.artist).localeCompare(b.albumArtist || b.artist) ||
    a.album.localeCompare(b.album) || a.discNo - b.discNo || a.trackNo - b.trackNo || a.title.localeCompare(b.title);
  const matches = (t, q) => !q || `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(q);

  // An album's cover is remembered once any of its songs has one; songs without
  // embedded art are looked up one by one until then.
  const pathCovers = new Map(); // path -> Promise<data URL | null>
  function coverFor(t) {
    const k = albumKey(t);
    if (covers.has(k)) return covers.get(k);
    if (!pathCovers.has(t.path)) {
      pathCovers.set(t.path, bridge.localCover(t.path).catch(() => null).then((url) => {
        if (url && !covers.has(k)) covers.set(k, Promise.resolve(url));
        return url || null;
      }));
    }
    return pathCovers.get(t.path).then((url) => url || (covers.has(k) ? covers.get(k) : null));
  }

  // Fills <img data-cover="path"> elements a few at a time.
  async function loadCovers(root) {
    const imgs = [...root.querySelectorAll('img[data-cover]')];
    const byPath = new Map(lib.tracks.concat(L.queue).map((t) => [t.path, t]));
    let next = 0;
    const worker = async () => {
      while (next < imgs.length) {
        const im = imgs[next++];
        const t = byPath.get(im.dataset.cover);
        const url = t && await coverFor(t);
        if (url) { im.src = url; im.closest('.lm-art')?.classList.add('has-art'); }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  }

  async function ensureLibrary() {
    if (lib.loaded) return;
    const r = await bridge.localLibrary();
    lib.folders = r.folders || [];
    lib.tracks = r.tracks || [];
    lib.loaded = true;
    if (lib.folders.length && !lib.tracks.length) scan();
  }

  async function scan() {
    if (lib.scanning) return;
    lib.scanning = true;
    rerender();
    try {
      lib.tracks = await bridge.localScan();
      toast(`Found ${lib.tracks.length} song${lib.tracks.length === 1 ? '' : 's'}.`);
    } catch (e) { toast(e.message); }
    lib.scanning = false;
    rerender();
  }

  const rerender = () => {
    if (state.current?.type === 'local' || state.current?.type === 'localAlbum') render(state.current);
  };

  // ---------------- views ----------------
  function trackRows(list, { showAlbum = true } = {}) {
    if (!list.length) return '<div class="empty">No songs match.</div>';
    const rows = list.map((t, i) => `<tr class="row local-row ${t.supported ? '' : 'unsupported'}" data-li="${i}" data-lpath="${esc(t.path)}"
        title="${t.supported ? '' : `Spyclean can't play ${esc(t.ext.toUpperCase())} files (Windows' audio engine doesn't support them).`}">
      <td><span class="num">${i + 1}</span><span class="eq"><i></i><i></i><i></i></span></td>
      <td><div class="tt"><div style="min-width:0"><div class="name">${esc(t.title)}</div>
        <div class="sub">${esc(t.artist || 'Unknown artist')}${t.supported ? '' : ` · <span class="lm-badge">${esc(t.ext.toUpperCase())} not supported</span>`}</div></div></div></td>
      ${showAlbum ? `<td class="muted"><a class="artist-link" data-lalbum="${esc(albumKey(t))}">${esc(t.album)}</a></td>` : ''}
      <td>${t.durationMs ? fmt(t.durationMs) : ''}</td></tr>`).join('');
    return `<table class="tracks local-tracks"><thead><tr><th style="text-align:right">#</th><th>Title</th>${showAlbum ? '<th class="album">Album</th>' : ''}<th style="text-align:right">Time</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  function albumsOf(tracks) {
    const map = new Map();
    for (const t of tracks) {
      const k = albumKey(t);
      if (!map.has(k)) map.set(k, { key: k, name: t.album, artist: t.albumArtist || t.artist, tracks: [] });
      map.get(k).tracks.push(t);
    }
    return [...map.values()].sort((a, b) => a.artist.localeCompare(b.artist) || a.name.localeCompare(b.name));
  }

  function drawList() {
    const box = $('lmList');
    if (!box) return;
    const q = filter.trim().toLowerCase();
    const tracks = lib.tracks.filter((t) => matches(t, q)).sort(byAlbumOrder);
    if (tab === 'albums') {
      const albums = albumsOf(tracks);
      shown = [];
      box.innerHTML = albums.length ? `<div class="grid">${albums.map((a, i) => `
        <button class="card lm-album" data-lalbum="${esc(a.key)}" style="--i:${Math.min(i, 24)}">
          <div class="art-wrap lm-art"><img data-cover="${esc(a.tracks[0].path)}" alt="">${NOTE_ICON}</div>
          <div class="t">${esc(a.name)}</div><div class="s">${esc(a.artist || 'Unknown artist')} · ${a.tracks.length} song${a.tracks.length === 1 ? '' : 's'}</div>
        </button>`).join('')}</div>` : '<div class="empty">No albums match.</div>';
      loadCovers(box);
    } else {
      shown = tracks;
      box.innerHTML = trackRows(tracks);
    }
    markPlayingLocal();
  }

  async function renderLocal(el, view) {
    if (!supportedHere) { el.innerHTML = '<div class="empty">Local files are only available in the desktop app.</div>'; return; }
    await ensureLibrary();
    if (state.current !== view) return;
    const folders = lib.folders.map((f) => `<span class="lm-folder" title="${esc(f)}">${esc(f.split(/[\\/]/).filter(Boolean).pop() || f)}
        <button class="lm-remove" data-remove="${esc(f)}" title="Remove this folder from Spyclean (files stay on your PC)">&times;</button></span>`).join('');
    el.innerHTML = `
      <h1 style="margin:8px 0 4px">Local music</h1>
      <p class="muted" style="margin:0 0 16px">${lib.scanning ? 'Scanning your folders…' : `${lib.tracks.length} song${lib.tracks.length === 1 ? '' : 's'} on this PC`}</p>
      <div class="lm-actions">
        <button class="btn primary" id="lmAdd">Add folder</button>
        <button class="btn" id="lmOpen">Open files</button>
        <button class="btn" id="lmRescan" ${lib.folders.length && !lib.scanning ? '' : 'disabled'}>Rescan</button>
      </div>
      ${lib.folders.length ? `<div class="lm-folders">${folders}</div>` : ''}
      ${!lib.folders.length ? `<div class="lm-empty"><div class="lm-empty-icon">${NOTE_ICON}</div>
        <div><b>Add the folders where your music is</b><div class="muted">MP3, FLAC, WAV, AAC/M4A, OGG and Opus files play right here. You can also drag files or folders onto this window.</div></div></div>` : `
      <div class="lm-toolbar">
        <div class="seg" id="lmTabs"><button data-tab="songs" class="${tab === 'songs' ? 'on' : ''}">Songs</button><button data-tab="albums" class="${tab === 'albums' ? 'on' : ''}">Albums</button></div>
        <input id="lmFilter" class="search" placeholder="Filter your music" value="${esc(filter)}" spellcheck="false">
      </div>
      <div id="lmList"></div>`}`;
    drawList();
  }

  async function renderLocalAlbum(el, view) {
    await ensureLibrary();
    const tracks = lib.tracks.concat(L.queue).filter((t, i, all) => albumKey(t) === view.id && all.findIndex((x) => x.path === t.path) === i).sort(byAlbumOrder);
    if (state.current !== view) return;
    if (!tracks.length) { el.innerHTML = '<div class="empty">This album isn\'t in your library any more.</div>'; return; }
    const first = tracks[0];
    const total = tracks.reduce((s, t) => s + t.durationMs, 0);
    shown = tracks;
    el.innerHTML = `
      <div class="hero"><div class="lm-art lm-hero-art"><img data-cover="${esc(first.path)}" alt="">${NOTE_ICON}</div>
        <div><div class="kind">Album · on this PC</div><h1>${esc(first.album)}</h1>
        <div class="muted">${esc(first.albumArtist || first.artist || 'Unknown artist')} · ${tracks.length} song${tracks.length === 1 ? '' : 's'}${total ? ` · ${Math.round(total / 60000)} min` : ''}</div></div></div>
      <div class="hero-actions"><button class="big-play" id="lmPlayAll" title="Play">&#9654;</button></div>
      ${trackRows(tracks, { showAlbum: false })}`;
    loadCovers(el);
    markPlayingLocal();
  }

  views.local = renderLocal;
  views.localAlbum = renderLocalAlbum;

  // ---------------- clicks on the local pages ----------------
  $('view').addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('#lmAdd')) {
      try {
        const added = await bridge.localAddFolder();
        if (added) { lib.folders = (await bridge.localLibrary()).folders; await scan(); }
      } catch (err) { toast(err.message); }
      return;
    }
    if (t.closest('#lmOpen')) {
      try {
        const tracks = await bridge.localOpenFiles();
        if (tracks.length) playList(tracks, 0);
      } catch (err) { toast(err.message); }
      return;
    }
    if (t.closest('#lmRescan')) return scan();
    if (t.closest('#lmPlayAll')) return playList(shown, 0);
    const rm = t.closest('[data-remove]');
    if (rm) {
      if (!confirm(`Remove "${rm.dataset.remove}" from Spyclean? The files stay on your PC.`)) return;
      try { await bridge.localRemoveFolder(rm.dataset.remove); lib.loaded = false; await ensureLibrary(); rerender(); } catch (err) { toast(err.message); }
      return;
    }
    const tabBtn = t.closest('#lmTabs [data-tab]');
    if (tabBtn) {
      tab = tabBtn.dataset.tab;
      document.querySelectorAll('#lmTabs button').forEach((b) => b.classList.toggle('on', b === tabBtn));
      return drawList();
    }
    const alb = t.closest('[data-lalbum]');
    if (alb) { e.stopPropagation(); return navigate({ type: 'localAlbum', id: alb.dataset.lalbum }); }
  });
  $('view').addEventListener('input', (e) => {
    if (e.target.id === 'lmFilter') { filter = e.target.value; drawList(); }
  });
  $('view').addEventListener('dblclick', (e) => {
    const row = e.target.closest('tr.local-row');
    if (row) playList(shown, Number(row.dataset.li));
  });

  // Files or folders dropped onto the window.
  bridge.onLocalDrop?.(async (paths) => {
    try {
      const tracks = await bridge.localTracksForPaths(paths);
      if (!tracks.length) return toast('There were no audio files in what you dropped.');
      playList(tracks, 0);
      toast(`Playing ${tracks.filter((t) => t.supported).length} file${tracks.length === 1 ? '' : 's'}.`);
    } catch (err) { toast(err.message); }
  });

  // ---------------- player ----------------
  function playList(list, index) {
    const start = list[index];
    if (start && !start.supported) return toast(`Spyclean can't play ${start.ext.toUpperCase()} files. Convert it to FLAC or MP3 to play it here.`);
    const playable = list.filter((t) => t.supported);
    if (!playable.length) return toast('None of these files can be played here.');
    L.queue = playable;
    buildOrder(Math.max(0, playable.indexOf(start)));
    load(true);
  }

  function buildOrder(startIndex) {
    const n = L.queue.length;
    L.order = [...Array(n).keys()];
    if (L.shuffle) {
      L.order.splice(startIndex, 1);
      for (let i = L.order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [L.order[i], L.order[j]] = [L.order[j], L.order[i]]; }
      L.order.unshift(startIndex);
      L.pos = 0;
    } else {
      L.pos = startIndex;
    }
  }

  // Hands the player bar to local playback and pauses Spotify.
  function activate() {
    if (isLocal()) return;
    try {
      if (state.player) state.player.pause();
      else if (state.remote && state.playback && !state.playback.paused) api('/me/player/pause', { method: 'PUT' }).catch(() => {});
    } catch {}
    state.source = 'local';
    L.since = Date.now();
    L.spotifyPlayingSeen = 0;
    document.body.classList.add('local-mode');
  }

  function stop() {
    if (!isLocal()) return;
    audio.pause();
    state.source = 'spotify';
    document.body.classList.remove('local-mode');
    updateQualityBadge('');
    document.querySelectorAll('tr.local-row.playing').forEach((r) => r.classList.remove('playing'));
    onPlayerState(state.playback); // show Spotify's track again
  }

  async function load(autoplay) {
    const t = L.queue[L.order[L.pos]];
    if (!t) return;
    activate();
    L.current = t;
    audio.src = bridge.fileUrl(t.path);
    audio.volume = Number($('volume').value) / 100;
    renderBar(t);
    if (autoplay) {
      try { await audio.play(); L.errors = 0; }
      catch (e) { if (e.name !== 'AbortError') failed(t); }
    }
  }

  function failed(t) {
    L.errors++;
    toast(`Couldn't play "${t.title}".`);
    if (L.errors < Math.min(5, L.queue.length)) setTimeout(() => next(true), 400);
  }

  async function renderBar(t) {
    $('npTitle').textContent = t.title;
    $('npArtist').textContent = t.artist || 'Unknown artist';
    $('durTime').textContent = fmt(t.durationMs);
    $('posTime').textContent = '0:00';
    updateQualityBadge(qualityText(t));
    $('shuffleBtn').classList.toggle('on', L.shuffle);
    $('repeatBtn').classList.toggle('on', L.repeat !== 'off');
    $('repeatBtn').innerHTML = L.repeat === 'track' ? '&#8635;<sup style="font-size:9px">1</sup>' : '&#8635;';
    document.title = `${t.title}${t.artist ? ` · ${t.artist}` : ''}`;
    for (const id of ['npArt', 'npTitle', 'npArtist']) { const n = $(id); n.classList.remove('swap'); void n.offsetWidth; n.classList.add('swap'); }
    $('npArt').removeAttribute('src');
    markPlayingLocal();
    const url = await coverFor(t);
    if (L.current !== t) return;
    if (url) { $('npArt').src = url; $('npArt').dataset.full = url; } else delete $('npArt').dataset.full;
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title, artist: t.artist, album: t.album, artwork: url ? [{ src: url, sizes: '512x512' }] : [],
      });
    }
  }

  // e.g. "FLAC · 24-bit / 96 kHz" or "MP3 · 320 kbps"
  function qualityText(t) {
    const ext = (t.ext || '').toUpperCase();
    const lossless = ['FLAC', 'WAV', 'ALAC', 'AIFF'].includes(ext);
    if (lossless && t.sampleRate) return `${ext} · ${t.bitDepth ? `${t.bitDepth}-bit / ` : ''}${+(t.sampleRate / 1000).toFixed(1)} kHz`;
    if (t.bitrateKbps) return `${ext} · ${t.bitrateKbps} kbps`;
    return ext;
  }

  function markPlayingLocal() {
    const p = isLocal() ? L.current?.path : null;
    document.querySelectorAll('tr.local-row').forEach((r) => r.classList.toggle('playing', !!p && r.dataset.lpath === p));
  }

  function syncPlayIcon() {
    if (!isLocal()) return;
    $('playBtn').innerHTML = audio.paused ? '&#9654;' : '&#10074;&#10074;';
    document.body.classList.toggle('is-paused', audio.paused);
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
  }
  audio.addEventListener('play', syncPlayIcon);
  audio.addEventListener('pause', syncPlayIcon);
  audio.addEventListener('loadedmetadata', () => { if (isLocal()) $('durTime').textContent = fmt(audio.duration * 1000); });
  audio.addEventListener('ended', () => {
    if (L.repeat === 'track') { audio.currentTime = 0; audio.play(); } else next(true);
  });
  audio.addEventListener('error', () => { if (isLocal() && L.current && audio.src) failed(L.current); });

  function next(auto = false) {
    if (!L.queue.length) return;
    if (L.pos + 1 < L.order.length) L.pos++;
    else if (L.repeat === 'all' || !auto) {
      if (L.shuffle) buildOrder(L.order[0]); // fresh shuffle for the next round
      L.pos = 0;
    } else {
      audio.pause(); audio.currentTime = 0; // reached the end
      return;
    }
    load(true);
  }

  function prev() {
    if (!L.queue.length) return;
    if (audio.currentTime > 3 || L.pos === 0) { audio.currentTime = 0; return; }
    L.pos--;
    load(true);
  }

  window.localPlayer = {
    stop,
    playing: () => isLocal() && !audio.paused,
    // Spotify takes the bar back only if it keeps playing well after the local song
    // started (someone pressed play on another device), not because of a status
    // report sent before our pause request landed.
    shouldYield: (s) => {
      if (!s || s.paused) { L.spotifyPlayingSeen = 0; return false; }
      if (Date.now() - L.since < 5000) return false;
      return ++L.spotifyPlayingSeen >= 2;
    },
    toggle: () => { if (!L.current) return; audio.paused ? audio.play().catch(() => failed(L.current)) : audio.pause(); },
    next: () => next(false),
    prev,
    seek: (frac) => { if (audio.duration) audio.currentTime = frac * audio.duration; },
    previewSeek: (frac) => { $('posTime').textContent = fmt(frac * (audio.duration || 0) * 1000); },
    setVolume: (v) => { audio.volume = Math.max(0, Math.min(1, v)); },
    tick: () => {
      if (state.seeking || !audio.duration) return;
      $('seek').value = Math.round((audio.currentTime / audio.duration) * 1000);
      $('seek').style.setProperty('--pct', `${$('seek').value / 10}%`);
      $('posTime').textContent = fmt(audio.currentTime * 1000);
    },
    toggleShuffle: () => {
      L.shuffle = !L.shuffle;
      if (L.queue.length) { const cur = L.order[L.pos]; buildOrder(cur); }
      $('shuffleBtn').classList.toggle('on', L.shuffle);
    },
    cycleRepeat: () => {
      L.repeat = { off: 'all', all: 'track', track: 'off' }[L.repeat];
      $('repeatBtn').classList.toggle('on', L.repeat !== 'off');
      $('repeatBtn').innerHTML = L.repeat === 'track' ? '&#8635;<sup style="font-size:9px">1</sup>' : '&#8635;';
    },
    openCurrentAlbum: () => { if (L.current) navigate({ type: 'localAlbum', id: albumKey(L.current) }); },
  };
})();
