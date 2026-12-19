using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Windows.Security.Credentials;

namespace Spyclean.Services;

/// <summary>
/// Spotify sign-in with Authorization Code + PKCE through a loopback redirect,
/// token refresh, and the refresh token kept in Windows Credential Locker.
/// </summary>
public static class SpotifyAuth
{
    public const int RedirectPort = 8898;
    public const string RedirectUri = "http://127.0.0.1:8898/callback";
    const string VaultResource = "Spyclean";
    const string VaultUser = "spotify-refresh-token";
    const string Scopes = "user-read-email user-read-private user-read-playback-state user-modify-playback-state " +
        "user-read-currently-playing user-read-recently-played user-top-read user-library-read user-library-modify " +
        "playlist-read-private playlist-read-collaborative";

    static readonly HttpClient Http = new();
    static readonly SemaphoreSlim Gate = new(1, 1);
    static string? _access;
    static DateTime _expires;

    public static bool IsSignedIn => LoadRefreshToken() is not null;

    public static async Task SignInAsync(CancellationToken ct = default)
    {
        var clientId = AppSettings.Current.ClientId;
        if (string.IsNullOrWhiteSpace(clientId)) throw new InvalidOperationException("Enter your Spotify Client ID first.");

        var verifier = B64Url(RandomNumberGenerator.GetBytes(64));
        var challenge = B64Url(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)));
        var state = B64Url(RandomNumberGenerator.GetBytes(16));

        var listener = new TcpListener(IPAddress.Loopback, RedirectPort);
        try { listener.Start(); }
        catch (SocketException e) { throw new InvalidOperationException($"Could not listen on port {RedirectPort}: {e.Message}"); }

        try
        {
            var url = "https://accounts.spotify.com/authorize?" + Query(new()
            {
                ["client_id"] = clientId, ["response_type"] = "code", ["redirect_uri"] = RedirectUri,
                ["code_challenge_method"] = "S256", ["code_challenge"] = challenge, ["scope"] = Scopes, ["state"] = state,
            });
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(url) { UseShellExecute = true });

            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromMinutes(5));
            var code = await WaitForCodeAsync(listener, state, timeout.Token);

            await TokenRequestAsync(new()
            {
                ["grant_type"] = "authorization_code", ["code"] = code, ["redirect_uri"] = RedirectUri,
                ["client_id"] = clientId, ["code_verifier"] = verifier,
            });
        }
        finally { listener.Stop(); }
    }

    public static void SignOut()
    {
        _access = null;
        SaveRefreshToken(null);
    }

    public static async Task<string> GetTokenAsync()
    {
        await Gate.WaitAsync();
        try
        {
            if (_access is not null && DateTime.UtcNow < _expires) return _access;
            var refresh = LoadRefreshToken() ?? throw new InvalidOperationException("Not signed in.");
            return await TokenRequestAsync(new()
            {
                ["grant_type"] = "refresh_token", ["refresh_token"] = refresh, ["client_id"] = AppSettings.Current.ClientId,
            });
        }
        finally { Gate.Release(); }
    }

    static async Task<string> TokenRequestAsync(Dictionary<string, string> form)
    {
        using var res = await Http.PostAsync("https://accounts.spotify.com/api/token", new FormUrlEncodedContent(form));
        var body = JsonNode.Parse(await res.Content.ReadAsStringAsync()) ?? new JsonObject();
        if (!res.IsSuccessStatusCode)
            throw new InvalidOperationException((string?)body["error_description"] ?? (string?)body["error"] ?? $"Token request failed ({(int)res.StatusCode})");
        _access = (string)body["access_token"]!;
        _expires = DateTime.UtcNow.AddSeconds(((int?)body["expires_in"] ?? 3600) - 60);
        if ((string?)body["refresh_token"] is { } r) SaveRefreshToken(r);
        return _access;
    }

    static async Task<string> WaitForCodeAsync(TcpListener listener, string expectedState, CancellationToken ct)
    {
        while (true)
        {
            using var client = await listener.AcceptTcpClientAsync(ct);
            var stream = client.GetStream();
            var buf = new byte[8192];
            var n = await stream.ReadAsync(buf, ct);
            var request = Encoding.ASCII.GetString(buf, 0, n);
            var target = request.Split(' ', 3) is { Length: > 1 } parts ? parts[1] : "/";
            if (!target.StartsWith("/callback"))
            {
                await stream.WriteAsync(Encoding.ASCII.GetBytes("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n"), ct);
                continue;
            }
            var q = System.Web.HttpUtility.ParseQueryString(new Uri("http://127.0.0.1" + target).Query);
            var ok = q["code"] is not null && q["state"] == expectedState;
            var message = ok ? "You can close this tab and go back to Spyclean." : WebUtility.HtmlEncode(q["error"] ?? "State mismatch");
            var page = $"<!doctype html><body style=\"font-family:system-ui;background:#141416;color:#eee;display:grid;place-items:center;height:100vh;margin:0\">" +
                       $"<div style=\"text-align:center\"><h2>{(ok ? "Signed in to Spyclean" : "Sign-in failed")}</h2><p>{message}</p></div></body>";
            var bytes = Encoding.UTF8.GetBytes(page);
            var head = $"HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {bytes.Length}\r\nConnection: close\r\n\r\n";
            await stream.WriteAsync(Encoding.ASCII.GetBytes(head), ct);
            await stream.WriteAsync(bytes, ct);
            if (!ok) throw new InvalidOperationException(q["error"] ?? "Sign-in was cancelled.");
            return q["code"]!;
        }
    }

    static void SaveRefreshToken(string? token)
    {
        var vault = new PasswordVault();
        try { foreach (var c in vault.FindAllByResource(VaultResource)) vault.Remove(c); } catch { /* none saved */ }
        if (token is not null) vault.Add(new PasswordCredential(VaultResource, VaultUser, token));
    }

    static string? LoadRefreshToken()
    {
        try
        {
            var c = new PasswordVault().Retrieve(VaultResource, VaultUser);
            c.RetrievePassword();
            return c.Password;
        }
        catch { return null; }
    }

    static string B64Url(byte[] b) => Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    static string Query(Dictionary<string, string> p) => string.Join("&", p.Select(kv => $"{Uri.EscapeDataString(kv.Key)}={Uri.EscapeDataString(kv.Value)}"));
}
