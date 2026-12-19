using System.Text.Json.Nodes;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;
using Spyclean.Models;
using Spyclean.Services;

namespace Spyclean.Pages;

public sealed partial class CollectionPage : Page
{
    readonly TrackList _tracks;
    readonly System.Collections.ObjectModel.ObservableCollection<CardItem> _albums;
    string? _contextUri;

    public CollectionPage()
    {
        InitializeComponent();
        _tracks = new TrackList(Tracks);
        _albums = Cards.Wire(Discography);
    }

    protected override async void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        if (e.Parameter is not NavTarget target) return;
        try
        {
            switch (target.Kind)
            {
                case "liked": await LoadLikedAsync(); break;
                case "playlist": await LoadPlaylistAsync(target.Id!); break;
                case "album": await LoadAlbumAsync(target.Id!); break;
                case "artist": await LoadArtistAsync(target.Id!); break;
            }
        }
        catch (Exception ex)
        {
            ErrorText.Text = $"Couldn't load this: {ex.Message}";
            ErrorText.Visibility = Visibility.Visible;
        }
        LoadingRing.IsActive = false;
        LoadingRing.Visibility = Visibility.Collapsed;
    }

    void Header(string kind, string title, string subtitle, string? image)
    {
        Kind.Text = kind.ToUpperInvariant();
        Title.Text = title;
        Subtitle.Text = subtitle;
        Cover.Source = Json.ToImage(image);
    }

    async Task LoadLikedAsync()
    {
        Header("Collection", "Liked songs", "", null);
        CoverBorder.Background = (Microsoft.UI.Xaml.Media.Brush)Application.Current.Resources["SpycleanAccentBrush"];
        var items = await SpotifyApi.PagesAsync("me/tracks?limit=50", 1000);
        _tracks.ContextUri = null; // no context URI for Liked songs: play the list itself
        _tracks.Set(items.Select((i, n) => TrackItem.From(i["track"], n + 1)));
        Subtitle.Text = $"{_tracks.Items.Count} songs";
    }

    async Task LoadPlaylistAsync(string id)
    {
        var pl = await SpotifyApi.GetAsync($"playlists/{id}?fields=name,uri,images,owner(display_name),description");
        _contextUri = (string?)pl?["uri"];
        List<System.Text.Json.Nodes.JsonNode> entries;
        // Newer API versions serve playlist entries at /items; older ones at /tracks.
        try { entries = await SpotifyApi.PagesAsync($"playlists/{id}/items?limit=100", 2000); }
        catch { entries = await SpotifyApi.PagesAsync($"playlists/{id}/tracks?limit=100", 2000); }
        _tracks.ContextUri = _contextUri;
        _tracks.Set(entries.Select((e, n) => TrackItem.From(e["track"] ?? e["item"], n + 1)));
        var desc = System.Text.RegularExpressions.Regex.Replace((string?)pl?["description"] ?? "", "<[^>]+>", "");
        Header("Playlist", (string?)pl?["name"] ?? "", $"{(string?)pl?["owner"]?["display_name"]} · {_tracks.Items.Count} songs" + (desc.Length > 0 ? $" · {System.Net.WebUtility.HtmlDecode(desc)}" : ""), Json.Image(pl?["images"]));
    }

    async Task LoadAlbumAsync(string id)
    {
        var al = await SpotifyApi.GetAsync($"albums/{id}");
        var image = Json.Image(al?["images"], 64);
        var name = (string?)al?["name"] ?? "";
        var tracks = (al?["tracks"]?["items"]?.AsArray() ?? new JsonArray()).Where(t => t is not null).Select(t => t!).ToList();
        if ((string?)al?["tracks"]?["next"] is { } next) tracks.AddRange(await SpotifyApi.PagesAsync(next));
        _contextUri = (string?)al?["uri"];
        _tracks.ContextUri = _contextUri;
        _tracks.Set(tracks.Select((t, n) => TrackItem.From(t, n + 1, image, name)));
        var year = ((string?)al?["release_date"] ?? "").Split('-')[0];
        Header((string?)al?["album_type"] ?? "Album", name, $"{Json.Artists(al?["artists"])} · {year} · {_tracks.Items.Count} songs", Json.Image(al?["images"]));
    }

    async Task LoadArtistAsync(string id)
    {
        var artist = SpotifyApi.GetAsync($"artists/{id}");
        var top = SpotifyApi.GetAsync($"artists/{id}/top-tracks");
        var albums = SpotifyApi.GetAsync($"artists/{id}/albums?include_groups=album,single&limit=24");
        var a = await artist;
        _contextUri = (string?)a?["uri"];
        CoverBorder.CornerRadius = new CornerRadius(90);
        var genres = string.Join(", ", (a?["genres"]?.AsArray() ?? new JsonArray()).Take(3).Select(g => (string?)g));
        Header("Artist", (string?)a?["name"] ?? "", genres, Json.Image(a?["images"]));
        try
        {
            _tracks.ContextUri = null; // play the popular list itself
            _tracks.Set(((await top)?["tracks"]?.AsArray() ?? new JsonArray()).Take(10).Select((t, n) => TrackItem.From(t, n + 1)));
            TracksHeader.Visibility = _tracks.Items.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
        }
        catch { }
        try
        {
            Cards.Fill(_albums, (await albums)?["items"]?.AsArray() ?? new JsonArray());
            DiscographyHeader.Visibility = _albums.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
        }
        catch { }
    }

    async void PlayAll_Click(object sender, RoutedEventArgs e)
    {
        if (_contextUri is not null && _tracks.ContextUri is not null) await App.MainWindow!.Safe(() => Playback.PlayContextAsync(_contextUri));
        else if (_contextUri is not null && _tracks.Items.Count == 0) await App.MainWindow!.Safe(() => Playback.PlayContextAsync(_contextUri));
        else await _tracks.PlayAsync();
    }
}
