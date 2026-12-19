// Runs after electron-builder lays out the app folder, before it makes the installer.
// Widevine VMP-signs the app via castLabs EVS so Spotify accepts its DRM.
const { execFileSync } = require('child_process');

exports.default = async function afterPack(context) {
  if (process.env.EVS_SIGN !== '1') {
    console.warn('  • VMP signing skipped (no castLabs EVS account configured). Playback may fail.');
    return;
  }
  const dir = context.appOutDir;
  const py = process.env.PYTHON || 'python';
  console.log(`  • VMP signing ${dir}`);
  execFileSync(py, ['-m', 'castlabs_evs.vmp', '-n', 'sign-pkg', dir], { stdio: 'inherit' });
  execFileSync(py, ['-m', 'castlabs_evs.vmp', '-n', 'verify-pkg', dir], { stdio: 'inherit' });
};
