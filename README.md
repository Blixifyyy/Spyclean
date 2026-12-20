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
Spyclean is built with Rust and Tauri. (An earlier Electron version is in the git history.)

Download the newest release from this repo's Releases page:
- `Spyclean_x.x.x_x64-setup.exe` installs it, or
- `Spyclean-x.x.x-portable.exe` runs without installing.

GitHub builds these automatically on every push to `main`
(`.github/workflows/build-windows.yml`). Windows SmartScreen may warn because the app isn't
code-signed: click **More info → Run anyway**.

The installer is about 2 MB, because Tauri uses the
Microsoft Edge WebView2 engine that's already built into Windows.

## Local music
Spyclean also plays audio files on your PC. Open **Local music** in the sidebar, click **Add folder**
and pick the folders where your music is (Spyclean remembers them and only reads those folders).
You can also use **Open files**, or drag files or folders onto the window.

- Plays **MP3, FLAC, WAV, AAC/M4A, OGG and Opus**. WMA and Apple Lossless (ALAC) files are listed
  but can't be played, because Windows' web engine can't decode them.
- Songs and Albums views with cover art and a filter box, shuffle and repeat, media keys and the
  Windows media overlay.
- The same player bar controls whichever is playing: starting a local song pauses Spotify and
  starting a Spotify song stops the local one.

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
- `renderer/`: the interface (HTML/CSS/JS). `bridge-tauri.js` connects it to the Rust commands.

## iPhone version (test, `ios` branch)
The `ios` branch builds an **unsigned `.ipa`** for iPhone (iOS 15 or later) on every push
(`.github/workflows/build-ios.yml`) and publishes it as an **"iPhone"** pre-release.

**One-time Spotify setup:** in your app at developer.spotify.com/dashboard, open **Settings → Edit**
and add a second Redirect URI, **`spyclean://callback`**, next to the existing
`http://127.0.0.1:8898/callback`. Save.

**Installing (free Apple ID):**
1. Install **AltStore** (altstore.io) or **Sideloadly** (sideloadly.io) on your computer and follow
   its setup for your iPhone.
2. Download `Spyclean-x.x.x.ipa` from the newest iPhone pre-release and open it with AltStore or
   Sideloadly. It signs the app with your Apple ID and installs it.
3. On the iPhone, go to **Settings → General → VPN & Device Management** and trust your Apple ID.
4. Apps signed with a free Apple ID stop opening after **7 days**. AltStore can refresh them
   automatically; with Sideloadly, install it again.

**How it works on iPhone:** Spyclean controls Spotify. Music plays in the Spotify app on your iPhone
(or another device you pick at the bottom right), so open Spotify first. Lossless works if you turn
it on in Spotify → Settings → Audio quality. Launch at startup, media keys and the auto-updater are
Windows-only.

## Notes
- Spotify limits apps in Development Mode to a handful of allow-listed users (you, as the owner, always work).
  Add other people under the app's **User Management** in the dashboard.
- Some Spotify-curated/algorithmic playlists aren't available to new developer apps. They show an error
  instead of tracks.
- Your sign-in token is stored in Windows Credential Manager (entry "Spyclean").
  **Sign out** clears it.
