const { app, BrowserWindow, ipcMain, shell, safeStorage, globalShortcut, dialog } = require('electron');
const electron = require('electron');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const REDIRECT_PORT = 8898;
const REDIRECT_URI = `http://127.0.0.1:${REDIRECT_PORT}/callback`;
const SCOPES = [
  'streaming',
  'user-read-email',
  'user-read-private',
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'user-read-recently-played',
  'user-top-read',
  'user-library-read',
  'user-library-modify',
  'playlist-read-private',
  'playlist-read-collaborative',
].join(' ');

let win;
let access = null; // { token, expiresAt }

// ---------- tiny persistent store ----------
const storeFile = () => path.join(app.getPath('userData'), 'store.json');
function readStore() {
  try { return JSON.parse(fs.readFileSync(storeFile(), 'utf8')); } catch { return {}; }
}
function writeStore(patch) {
  const s = { ...readStore(), ...patch };
  fs.mkdirSync(path.dirname(storeFile()), { recursive: true });
  fs.writeFileSync(storeFile(), JSON.stringify(s, null, 2));
  return s;
}
function saveRefreshToken(token) {
  if (!token) return writeStore({ refresh: null, refreshEnc: false });
  if (safeStorage.isEncryptionAvailable()) {
    writeStore({ refresh: safeStorage.encryptString(token).toString('base64'), refreshEnc: true });
  } else {
    writeStore({ refresh: token, refreshEnc: false });
  }
}
function loadRefreshToken() {
  const s = readStore();
  if (!s.refresh) return null;
  try {
    return s.refreshEnc ? safeStorage.decryptString(Buffer.from(s.refresh, 'base64')) : s.refresh;
  } catch { return null; }
}

// ---------- OAuth (Authorization Code + PKCE) ----------
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function tokenRequest(params) {
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error_description || body.error || `Token request failed (${res.status})`);
  access = { token: body.access_token, expiresAt: Date.now() + (body.expires_in - 60) * 1000 };
  if (body.refresh_token) saveRefreshToken(body.refresh_token);
  return access.token;
}

function waitForCallback(expectedState) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, REDIRECT_URI);
      if (url.pathname !== '/callback') { res.writeHead(404); return res.end(); }
      const code = url.searchParams.get('code');
      const error = url.searchParams.get('error');
      const ok = code && url.searchParams.get('state') === expectedState;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><body style="font-family:system-ui;background:#141416;color:#eee;display:grid;place-items:center;height:100vh;margin:0">
        <div style="text-align:center"><h2>${ok ? 'Signed in to Spyclean' : 'Sign-in failed'}</h2>
        <p>${ok ? 'You can close this tab and go back to the app.' : (error || 'State mismatch')}</p></div></body>`);
      clearTimeout(timer);
      server.close();
      ok ? resolve(code) : reject(new Error(error || 'Sign-in was cancelled'));
    });
    const timer = setTimeout(() => { server.close(); reject(new Error('Sign-in timed out')); }, 5 * 60 * 1000);
    server.on('error', (e) => reject(new Error(`Could not listen on port ${REDIRECT_PORT}: ${e.message}`)));
    server.listen(REDIRECT_PORT, '127.0.0.1');
  });
}

async function login() {
  const { clientId } = readStore();
  if (!clientId) throw new Error('Set your Spotify Client ID first');
  const verifier = b64url(crypto.randomBytes(64));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));
  const callback = waitForCallback(state);
  const authUrl = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    code_challenge_method: 'S256',
    code_challenge: challenge,
    scope: SCOPES,
    state,
  });
  await shell.openExternal(authUrl);
  const code = await callback;
  await tokenRequest({
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT_URI,
    client_id: clientId,
    code_verifier: verifier,
  });
  if (win) { win.show(); win.focus(); }
  return true;
}

async function getToken() {
  if (access && Date.now() < access.expiresAt) return access.token;
  const refresh = loadRefreshToken();
  const { clientId } = readStore();
  if (!refresh || !clientId) throw new Error('Not signed in');
  return tokenRequest({ grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId });
}

// ---------- IPC ----------
ipcMain.handle('auth:status', () => {
  const s = readStore();
  return { clientId: s.clientId || '', loggedIn: !!loadRefreshToken(), drm: !!electron.components };
});
ipcMain.handle('auth:setClientId', (_e, id) => { writeStore({ clientId: String(id || '').trim() }); return true; });
ipcMain.handle('auth:login', () => login());
ipcMain.handle('auth:logout', () => { access = null; saveRefreshToken(null); return true; });
ipcMain.handle('auth:token', () => getToken());
ipcMain.handle('auth:redirectUri', () => REDIRECT_URI);
ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  electron: process.versions.electron,
  openAtLogin: app.getLoginItemSettings().openAtLogin,
}));
ipcMain.handle('app:setOpenAtLogin', (_e, on) => { app.setLoginItemSettings({ openAtLogin: !!on }); return !!on; });

// ---------- window ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#111113',
    title: 'Spyclean',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#111113', symbolColor: '#d9d6d0', height: 36 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // Open external links in the default browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function registerMediaKeys() {
  const map = { MediaPlayPause: 'toggle', MediaNextTrack: 'next', MediaPreviousTrack: 'prev' };
  for (const [key, action] of Object.entries(map)) {
    try { globalShortcut.register(key, () => win && win.webContents.send('media', action)); } catch {}
  }
}

app.whenReady().then(async () => {
  // castLabs Electron ships Widevine as a component that must finish loading
  // before the Spotify Web Playback SDK can play protected audio.
  if (electron.components) {
    try { await electron.components.whenReady(); } catch (e) { console.error('Widevine failed to load', e); }
  } else {
    dialog.showErrorBox('Spyclean',
      'This build of Electron has no Widevine DRM, so music cannot play.\n' +
      'Install the castLabs Electron build (see README).');
  }
  createWindow();
  registerMediaKeys();
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());
