using System.Text.Json.Nodes;
using Spyclean.Models;

namespace Spyclean.Services;

public sealed record PlayerState(
    string? TrackUri, string? TrackId, string Title, string Artists, string? ArtUrl,
    bool IsPlaying, int ProgressMs, int DurationMs, bool Shuffle, string Repeat,
    int? Volume, string? DeviceId, DateTime FetchedAt);

/// <summary>
/// Spyclean doesn't play audio itself: it drives Spotify Connect devices — the
/// official Spotify app (which supports lossless), phones and speakers.
/// </summary>
public static class Playback
{
    public static PlayerState? State { get; private set; }
    public static event Action<PlayerState?>? Changed;

    public static async Task RefreshAsync()
    {
        try
        {
            var p = await SpotifyApi.GetAsync("me/player?additional_types=track");
            var item = p?["item"];
            State = item is null ? null : new PlayerState(
                (string?)item["uri"], (string?)item["id"], (string?)item["name"] ?? "", Json.Artists(item["artists"]),
                Json.Image(item["album"]?["images"], 64), (bool?)p!["is_playing"] ?? false,
                (int?)p["progress_ms"] ?? 0, (int?)item["duration_ms"] ?? 0, (bool?)p["shuffle_state"] ?? false,
                (string?)p["repeat_state"] ?? "off", (int?)p["device"]?["volume_percent"], (string?)p["device"]?["id"],
                DateTime.UtcNow);
            Changed?.Invoke(State);
        }
        catch { /* transient network errors: keep the last state */ }
    }

    public static async Task<List<DeviceItem>> DevicesAsync()
    {
        var d = await SpotifyApi.GetAsync("me/player/devices");
        return (d?["devices"]?.AsArray() ?? new JsonArray()).Where(x => x is not null).Select(x => new DeviceItem
        {
            Id = (string?)x!["id"] ?? "", Name = (string?)x["name"] ?? "Device", IsActive = (bool?)x["is_active"] ?? false,
        }).Where(x => x.Id != "").ToList();
    }

    public static Task PlayContextAsync(string contextUri, string? trackUri = null)
    {
        var body = new JsonObject { ["context_uri"] = contextUri };
        if (trackUri is not null) body["offset"] = new JsonObject { ["uri"] = trackUri };
        return PlayAsync(body);
    }

    public static Task PlayUrisAsync(IEnumerable<string> uris, string? startUri = null)
    {
        var body = new JsonObject { ["uris"] = new JsonArray(uris.Take(500).Select(u => (JsonNode)JsonValue.Create(u)!).ToArray()) };
        if (startUri is not null) body["offset"] = new JsonObject { ["uri"] = startUri };
        return PlayAsync(body);
    }

    static async Task PlayAsync(JsonObject body)
    {
        try { await SpotifyApi.PutAsync("me/player/play", body); }
        catch (SpotifyException e) when (e.Status == System.Net.HttpStatusCode.NotFound)
        {
            throw new InvalidOperationException("No active Spotify device. Open the Spotify app (or Spotify on your phone), or pick a device at the bottom right.");
        }
        await AfterCommand();
    }

    public static async Task ToggleAsync()
    {
        await SpotifyApi.PutAsync(State?.IsPlaying == true ? "me/player/pause" : "me/player/play");
        await AfterCommand();
    }
    public static async Task NextAsync() { await SpotifyApi.PostAsync("me/player/next"); await AfterCommand(); }
    public static async Task PreviousAsync() { await SpotifyApi.PostAsync("me/player/previous"); await AfterCommand(); }
    public static async Task SeekAsync(int ms) { await SpotifyApi.PutAsync($"me/player/seek?position_ms={ms}"); await AfterCommand(); }
    public static Task SetVolumeAsync(int percent) => SpotifyApi.PutAsync($"me/player/volume?volume_percent={Math.Clamp(percent, 0, 100)}");
    public static async Task SetShuffleAsync(bool on) { await SpotifyApi.PutAsync($"me/player/shuffle?state={(on ? "true" : "false")}"); await AfterCommand(); }
    public static async Task SetRepeatAsync(string mode) { await SpotifyApi.PutAsync($"me/player/repeat?state={mode}"); await AfterCommand(); }

    public static async Task TransferAsync(string deviceId, bool play)
    {
        await SpotifyApi.PutAsync("me/player", new JsonObject { ["device_ids"] = new JsonArray(deviceId), ["play"] = play });
        await Task.Delay(500);
        await RefreshAsync();
    }

    public static async Task<bool> IsLikedAsync(string trackId)
    {
        var r = await SpotifyApi.GetAsync($"me/tracks/contains?ids={trackId}");
        return (bool?)r?[0] ?? false;
    }
    public static Task SetLikedAsync(string trackId, bool liked) =>
        liked ? SpotifyApi.PutAsync($"me/tracks?ids={trackId}") : SpotifyApi.DeleteAsync($"me/tracks?ids={trackId}");

    static async Task AfterCommand() { await Task.Delay(350); await RefreshAsync(); }
}
