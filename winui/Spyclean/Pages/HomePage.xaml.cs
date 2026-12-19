using System.Text.Json.Nodes;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;
using Spyclean.Models;
using Spyclean.Services;

namespace Spyclean.Pages;

public sealed partial class HomePage : Page
{
    readonly TrackList _recent;

    public HomePage()
    {
        InitializeComponent();
        _recent = new TrackList(RecentList);
        var artists = Cards.Wire(ArtistsGrid);
        var albums = Cards.Wire(AlbumsGrid);
        Loaded += async (_, _) =>
        {
            var hour = DateTime.Now.Hour;
            Greeting.Text = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

            var recent = SpotifyApi.GetAsync("me/player/recently-played?limit=30");
            var top = SpotifyApi.GetAsync("me/top/artists?limit=12&time_range=short_term");
            var saved = SpotifyApi.GetAsync("me/albums?limit=12");

            try
            {
                var seen = new HashSet<string>();
                var tracks = ((await recent)?["items"]?.AsArray() ?? new JsonArray())
                    .Select(i => i?["track"]).Where(t => t is not null && seen.Add((string?)t["id"] ?? ""))
                    .Take(10).Select((t, n) => TrackItem.From(t, n + 1));
                _recent.Set(tracks);
                RecentHeader.Visibility = _recent.Items.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
            }
            catch { }
            try
            {
                Cards.Fill(artists, (await top)?["items"]?.AsArray() ?? new JsonArray());
                ArtistsHeader.Visibility = artists.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
            }
            catch { }
            try
            {
                Cards.Fill(albums, ((await saved)?["items"]?.AsArray() ?? new JsonArray()).Select(i => i?["album"]));
                AlbumsHeader.Visibility = albums.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
            }
            catch { }
            LoadingRing.IsActive = false;
            LoadingRing.Visibility = Visibility.Collapsed;
        };
    }
}
