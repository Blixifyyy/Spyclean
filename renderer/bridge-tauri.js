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
    openExternal: (url) => call('open_external', { url }),
    micaSupported: () => call('mica_supported'),
    spotifyBgStart: () => call('spotify_bg_start'),
    spotifyBgShow: () => call('spotify_bg_show'),
    spotifySetCloseOnExit: (on) => call('spotify_bg_set_close_on_exit', { on }),
    computerName: () => call('computer_name'),
    setFullscreen: (on) => call('set_fullscreen', { on }),
    setWindowTheme: (theme) => call('set_window_theme', { theme }),
    // Local music
    localLibrary: () => call('local_library'),
    localAddFolder: () => call('local_add_folder'),
    localRemoveFolder: (folder) => call('local_remove_folder', { folder }),
    localScan: () => call('local_scan'),
    localOpenFiles: () => call('local_open_files'),
    localTracksForPaths: (paths) => call('local_tracks_for_paths', { paths }),
    localCover: (path) => call('local_cover', { path }),
    onLocalDrop: (cb) => listen('local-drop', (e) => cb(e.payload)),
    fileUrl: (path) => window.__TAURI__.core.convertFileSrc(path),
    checkUpdate: () => call('update_check'),
    installUpdate: () => call('update_install'),
    onUpdateProgress: (cb) => listen('update-progress', (e) => cb(e.payload)),
  };
})();
