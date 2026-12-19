# Spyclean

A lightweight Windows desktop player for your Spotify account (Premium needed for in-app playback).
Search, Liked songs, your playlists, albums, artists, a now-playing bar with seek/volume/shuffle/repeat,
like/unlike, media keys, the Windows media overlay, and Space to play/pause.

## 1. Create a Spotify Client ID (about 2 minutes)
1. Go to https://developer.spotify.com/dashboard and sign in, then click **Create app**.
2. Give it any name and description.
3. **Redirect URI:** `http://127.0.0.1:8898/callback` (must match exactly).
4. Under "Which API/SDKs", tick **Web API** and **Web Playback SDK**. Save.
5. Open the app's **Settings** and copy the **Client ID**. No client secret is needed (the app uses PKCE).

## 2. Get the app
This is the **Rust (Tauri)** version of Spyclean, on the `rust` branch. The Electron version lives on `main`.

Download the newest **pre-release** named "Rust/Tauri" from this repo's Releases page:
- `Spyclean_x.x.x_x64-setup.exe` installs it, or
- `Spyclean-x.x.x-portable.exe` runs without installing.

GitHub builds these automatically on every push to the `rust` branch
(`.github/workflows/build-windows.yml`). Windows SmartScreen may warn because the app isn't
code-signed: click **More info → Run anyway**.

The installer is about 5 MB, much smaller than the Electron version, because Tauri uses the
Microsoft Edge WebView2 engine that's already built into Windows.

## How playback works here
Spyclean first checks whether the window can play Spotify's copy-protected (Widevine) audio.
- **If it can**, music plays inside Spyclean.
- **If it can't** (WebView2 may not include Widevine), Spyclean switches to **remote-control mode**:
  it controls Spotify on your phone, PC app or speaker. Pick the device from the menu at the
  bottom right. **Settings → Playback check** shows which mode you're in.

## Building it yourself (optional, on Windows)
Install Rust (https://rustup.rs) and Node.js 20+, then in this folder run:

    npx @tauri-apps/cli@2 dev      # run it
    npx @tauri-apps/cli@2 build    # make the installer in src-tauri/target/release/bundle/nsis

## Code layout
- `src-tauri/src/lib.rs`: Rust side: Spotify sign-in (PKCE), token refresh, saved login in Windows
  Credential Manager, media keys, launch at startup.
- `renderer/`: the interface (HTML/CSS/JS), shared with the Electron version. `bridge-tauri.js`
  connects it to the Rust commands.

## Notes
- Spotify limits apps in Development Mode to a handful of allow-listed users (you, as the owner, always work).
  Add other people under the app's **User Management** in the dashboard.
- Some Spotify-curated/algorithmic playlists aren't available to new developer apps. They show an error
  instead of tracks.
- Your sign-in token is stored in Windows Credential Manager (entry "Spyclean").
  **Sign out** clears it.
