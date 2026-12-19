using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;

namespace Spyclean.Services;

public sealed class SpotifyException(HttpStatusCode status, string message) : Exception(message)
{
    public HttpStatusCode Status { get; } = status;
}

/// <summary>Thin wrapper around the Spotify Web API.</summary>
public static class SpotifyApi
{
    static readonly HttpClient Http = new() { BaseAddress = new Uri("https://api.spotify.com/v1/") };

    public static Task<JsonNode?> GetAsync(string path) => SendAsync(HttpMethod.Get, path);
    public static Task<JsonNode?> PutAsync(string path, JsonNode? body = null) => SendAsync(HttpMethod.Put, path, body);
    public static Task<JsonNode?> PostAsync(string path, JsonNode? body = null) => SendAsync(HttpMethod.Post, path, body);
    public static Task<JsonNode?> DeleteAsync(string path) => SendAsync(HttpMethod.Delete, path);

    public static async Task<JsonNode?> SendAsync(HttpMethod method, string path, JsonNode? body = null)
    {
        for (var attempt = 0; ; attempt++)
        {
            using var req = new HttpRequestMessage(method, path);
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", await SpotifyAuth.GetTokenAsync());
            if (body is not null) req.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
            else if (method != HttpMethod.Get) req.Content = new StringContent("", Encoding.UTF8, "application/json");

            using var res = await Http.SendAsync(req);
            if (res.StatusCode == HttpStatusCode.TooManyRequests && attempt < 3)
            {
                var wait = res.Headers.RetryAfter?.Delta ?? TimeSpan.FromSeconds(1);
                await Task.Delay(wait);
                continue;
            }
            var text = await res.Content.ReadAsStringAsync();
            JsonNode? json = null;
            if (!string.IsNullOrWhiteSpace(text)) { try { json = JsonNode.Parse(text); } catch { } }
            if (!res.IsSuccessStatusCode)
                throw new SpotifyException(res.StatusCode, (string?)json?["error"]?["message"] ?? $"Request failed ({(int)res.StatusCode})");
            return json;
        }
    }

    /// <summary>Reads every page of a paged endpoint, up to <paramref name="max"/> items.</summary>
    public static async Task<List<JsonNode>> PagesAsync(string path, int max = 500)
    {
        var items = new List<JsonNode>();
        string? next = path;
        while (next is not null && items.Count < max)
        {
            var page = await GetAsync(next);
            foreach (var i in page?["items"]?.AsArray() ?? new JsonArray()) if (i is not null) items.Add(i);
            next = (string?)page?["next"];
        }
        return items;
    }
}
