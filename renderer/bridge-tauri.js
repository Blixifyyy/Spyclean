// Connects the interface to Spyclean's Rust side when running under Tauri.
// (Under Electron, preload.js defines window.spyclean instead.)
(() => {
  if (window.spyclean || !window.__TAURI__) return;
  const { invoke } = window.__TAURI__.core;
  const { listen } = window.__TAURI__.event;
  // Rust commands reject with plain strings; turn them into Errors like the rest of the app expects.
  const call = (cmd, args) => invoke(cmd, args).catch((e) => { throw new Error(typeof e === 'string' ? e : e?.message || String(e)); });
  document.documentElement.classList.add('native-frame');
  window.spyclean = {
    status: () => call('auth_status'),
    setClientId: (id) => call('auth_set_client_id', { id }),
    login: () => call('auth_login'),
    logout: () => call('auth_logout'),
    getToken: () => call('auth_token'),
    redirectUri: () => call('auth_redirect_uri'),
    appInfo: () => call('app_info'),
    setOpenAtLogin: (on) => call('app_set_open_at_login', { on }),
    onMedia: (cb) => listen('media', (e) => cb(e.payload)),
    openSoundSettings: () => call('open_sound_settings'),
    openExternal: (url) => call('open_external', { url }),
    micaSupported: () => call('mica_supported'),
    setWindowTheme: (theme) => call('set_window_theme', { theme }),
    eqStatus: () => call('eq_status'),
    eqApply: (enabled, gains) => call('eq_apply', { enabled, gains }),
    checkUpdate: () => call('update_check'),
    installUpdate: () => call('update_install'),
    onUpdateProgress: (cb) => listen('update-progress', (e) => cb(e.payload)),
  };
})();
