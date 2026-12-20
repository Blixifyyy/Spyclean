// Connects the interface to Spyclean's Rust side (iPhone build: music files only).
(() => {
  if (window.spyclean || !window.__TAURI__) return;
  const { invoke } = window.__TAURI__.core;
  const call = (cmd, args) => invoke(cmd, args).catch((e) => { throw new Error(typeof e === 'string' ? e : e?.message || String(e)); });
  document.documentElement.classList.add('native-frame');
  window.spyclean = {
    appInfo: () => call('app_info'),
    setFullscreen: (on) => call('set_fullscreen', { on }),
    micaSupported: () => call('mica_supported'),
    setWindowTheme: (theme) => call('set_window_theme', { theme }),
    localLibrary: () => call('local_library'),
    localScan: () => call('local_scan'),
    localImport: () => call('local_import'),
    localCover: (path) => call('local_cover', { path }),
    fileUrl: (path) => window.__TAURI__.core.convertFileSrc(path),
  };
})();
