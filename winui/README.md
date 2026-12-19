# Spyclean — WinUI version (test)

A native Windows version of Spyclean written in C# with **WinUI 3** (Windows App SDK).
It lives on the `winui` branch; the main app (Rust/Tauri) is on `main`.

## What's different
- **Native Windows look:** Mica window background, Windows' own navigation pane, controls,
  light/dark theme and built-in animations.
- **Playback goes through Spotify Connect.** Spyclean is a controller: music plays in the official
  Spotify app on this PC (or on your phone/speaker). Pick the device at the bottom right.
  For **lossless**, set Spotify app → Settings → Audio quality → Streaming quality to **Lossless**.
- Login is kept in Windows Credential Locker (entry "Spyclean").

## Get it
Download the newest **"WinUI test"** pre-release zip from the repo's Releases page, unzip it
anywhere, and run `Spyclean.exe`. No installer needed. GitHub builds it on every push to the
`winui` branch (`.github/workflows/build-winui.yml`).

Setup is the same as the main app: create a Spotify app at developer.spotify.com/dashboard,
set the Redirect URI to `http://127.0.0.1:8898/callback`, tick **Web API**, and paste the Client ID.

## Build it yourself (Windows)
Install the .NET 10 SDK, then:

    dotnet publish winui/Spyclean/Spyclean.csproj -c Release -r win-x64 -p:Platform=x64 -o out

or open `winui/Spyclean/Spyclean.csproj` in Visual Studio 2022+ with the
"Windows application development" workload.

## Code layout
- `Services/SpotifyAuth.cs`: sign-in (PKCE, loopback redirect), token refresh, Credential Locker
- `Services/SpotifyApi.cs`: Web API calls, paging, rate-limit retry
- `Services/Playback.cs`: Spotify Connect control (play, pause, seek, volume, devices…)
- `MainWindow.xaml`: window, navigation pane, player bar, sign-in screen
- `Pages/`: Home, Search, album/playlist/artist/liked songs, Settings
