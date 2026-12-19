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
Easiest: open this repo's **Releases** page and download **Spyclean Setup x.x.x.exe**.
GitHub builds it automatically on every push (see `.github/workflows/build-windows.yml`),
and picks the right castLabs Electron version for you. You can also re-run it from the
**Actions** tab with **Run workflow**.

Windows SmartScreen may warn that the app is unrecognized, because it isn't code-signed.
Click **More info → Run anyway**.

## Building it yourself (optional, on Windows)
Install Node.js 20 or newer from https://nodejs.org, then in this folder run:

    npm install
    npm start

Paste your Client ID, click **Sign in with Spotify**, approve in the browser, and you're in.

## 3. Build an installer

    npm run dist

This writes `dist\Spyclean Setup 1.0.0.exe` (installer) and a portable `.exe`.

## Why the castLabs Electron build?
Spotify's audio is DRM-protected (Widevine). Standard Electron has no Widevine, so `package.json`
uses castLabs' "Electron for Content Security" build, which includes it.
The automatic build fills in the newest version itself. If you build locally and `npm install`
says the tag in `package.json` doesn't exist, copy the version from the latest release notes on
this repo's Releases page into the `electron` line of `package.json`.

## Making playback work: Widevine signing (one-time, about 5 minutes)
Spotify only plays protected audio in apps that castLabs has Widevine "VMP"-signed. Signing is free,
but needs a castLabs EVS account. GitHub creates the account and signs every build for you:

1. In this repo, go to **Settings → Secrets and variables → Actions → New repository secret** and add:
   - `EVS_ACCOUNT_NAME`: a username you choose for castLabs (letters and numbers)
   - `EVS_PASSWD`: a new password for that account (8+ characters with upper and lower case, a number and a symbol)
   - `EVS_EMAIL`: your email address (castLabs sends a confirmation code there)
2. Go to **Actions → castLabs EVS account (one-time setup) → Run workflow**, leave the step as **signup**, and run it.
3. Check your email for the castLabs code. Run the same workflow again with step **confirm** and paste the code.
4. Go to **Actions → Build Windows app → Run workflow**. The new release's notes say **VMP-signed: 1**.
   Install that version.

## Notes
- Spotify limits apps in Development Mode to a handful of allow-listed users (you, as the owner, always work).
  Add other people under the app's **User Management** in the dashboard.
- Some Spotify-curated/algorithmic playlists aren't available to new developer apps. They show an error
  instead of tracks.
- Your sign-in token is stored encrypted with Windows DPAPI in `%APPDATA%\Spyclean\store.json`.
  **Sign out** in the sidebar clears it.
