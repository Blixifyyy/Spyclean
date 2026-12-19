using System.ComponentModel;
using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;

namespace Spyclean.Models;

static class Json
{
    public static string Artists(JsonNode? list) =>
        string.Join(", ", (list?.AsArray() ?? new JsonArray()).Select(a => (string?)a?["name"]).Where(n => n is not null));

    /// <summary>Smallest image at least <paramref name="size"/> pixels wide.</summary>
    public static string? Image(JsonNode? images, int size = 300)
    {
        var all = (images?.AsArray() ?? new JsonArray()).Where(i => i is not null).OrderBy(i => (int?)i!["width"] ?? 0).ToList();
        if (all.Count == 0) return null;
        return (string?)(all.FirstOrDefault(i => ((int?)i!["width"] ?? 0) >= size) ?? all[^1])!["url"];
    }

    public static string Duration(int ms) => $"{ms / 60000}:{ms / 1000 % 60:00}";

    public static ImageSource? ToImage(string? url) => url is null ? null : new BitmapImage(new Uri(url));
}

public sealed class TrackItem : INotifyPropertyChanged
{
    public required string Uri { get; init; }
    public required string Name { get; init; }
    public string Artists { get; init; } = "";
    public string Album { get; init; } = "";
    public string Duration { get; init; } = "";
    public int Number { get; init; }
    public string? ImageUrl { get; init; }
    public ImageSource? Image => Json.ToImage(ImageUrl);

    bool _isPlaying;
    public bool IsPlaying
    {
        get => _isPlaying;
        set { if (_isPlaying == value) return; _isPlaying = value; Changed(); Changed(nameof(NameBrush)); Changed(nameof(NumberText)); }
    }
    public string NumberText => IsPlaying ? "\uE995" : Number.ToString(); // speaker glyph while playing
    /// <summary>Accent while playing; otherwise "unset", so the theme's normal text colour applies.</summary>
    public object NameBrush => IsPlaying
        ? Application.Current.Resources["SpycleanAccentBrush"]
        : DependencyProperty.UnsetValue;

    public static TrackItem? From(JsonNode? t, int number, string? fallbackImage = null, string? fallbackAlbum = null)
    {
        if (t is null || (string?)t["uri"] is not { } uri || (string?)t["type"] == "episode") return null;
        return new TrackItem
        {
            Uri = uri,
            Name = (string?)t["name"] ?? "",
            Artists = Json.Artists(t["artists"]),
            Album = (string?)t["album"]?["name"] ?? fallbackAlbum ?? "",
            Duration = Json.Duration((int?)t["duration_ms"] ?? 0),
            Number = number,
            ImageUrl = Json.Image(t["album"]?["images"], 64) ?? fallbackImage,
        };
    }

    public event PropertyChangedEventHandler? PropertyChanged;
    void Changed([CallerMemberName] string? p = null) => PropertyChanged?.Invoke(this, new(p));
}

public sealed class CardItem
{
    public required string Kind { get; init; } // album | artist | playlist
    public required string Id { get; init; }
    public required string Uri { get; init; }
    public string Name { get; init; } = "";
    public string Subtitle { get; init; } = "";
    public string? ImageUrl { get; init; }
    public ImageSource? Image => Json.ToImage(ImageUrl);
    public CornerRadius ArtCorner => Kind == "artist" ? new CornerRadius(80) : new CornerRadius(8);

    public static CardItem? From(JsonNode? n)
    {
        if (n is null || (string?)n["id"] is not { } id) return null;
        var kind = (string?)n["type"] ?? "album";
        return new CardItem
        {
            Kind = kind,
            Id = id,
            Uri = (string?)n["uri"] ?? "",
            Name = (string?)n["name"] ?? "",
            Subtitle = kind switch
            {
                "playlist" => $"By {(string?)n["owner"]?["display_name"] ?? "unknown"}",
                "artist" => "Artist",
                _ => Json.Artists(n["artists"]),
            },
            ImageUrl = Json.Image(n["images"]),
        };
    }
}

public sealed class DeviceItem
{
    public required string Id { get; init; }
    public required string Name { get; init; }
    public bool IsActive { get; init; }
    public override string ToString() => Name;
}

/// <summary>What a page navigation points at.</summary>
public sealed record NavTarget(string Kind, string? Id = null);
