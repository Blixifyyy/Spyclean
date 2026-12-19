using System.Text.Json.Nodes;
using System.Collections.ObjectModel;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Spyclean.Models;
using Spyclean.Services;

namespace Spyclean.Pages;

public sealed partial class SearchPage : Page
{
    readonly TrackList _songs;
    readonly ObservableCollection<CardItem> _artists, _albums, _playlists;
    CancellationTokenSource? _pending;

    public SearchPage()
    {
        InitializeComponent();
        NavigationCacheMode = Microsoft.UI.Xaml.Navigation.NavigationCacheMode.Enabled; // keep results when going back
        _songs = new TrackList(SongsList);
        _artists = Cards.Wire(ArtistsGrid);
        _albums = Cards.Wire(AlbumsGrid);
        _playlists = Cards.Wire(PlaylistsGrid);
        Loaded += (_, _) => Query.Focus(FocusState.Programmatic);
    }

    async void Query_TextChanged(AutoSuggestBox sender, AutoSuggestBoxTextChangedEventArgs args)
    {
        _pending?.Cancel();
        var cts = _pending = new CancellationTokenSource();
        try { await Task.Delay(300, cts.Token); } catch (TaskCanceledException) { return; }

        var q = sender.Text.Trim();
        if (q.Length == 0) { Show(false); return; }
        try
        {
            var r = await SpotifyApi.GetAsync($"search?q={Uri.EscapeDataString(q)}&type=track,artist,album,playlist&limit=10");
            if (cts.IsCancellationRequested) return;
            _songs.Set((r?["tracks"]?["items"]?.AsArray() ?? new JsonArray()).Select((t, i) => TrackItem.From(t, i + 1)));
            Cards.Fill(_artists, r?["artists"]?["items"]?.AsArray() ?? new JsonArray());
            Cards.Fill(_albums, r?["albums"]?["items"]?.AsArray() ?? new JsonArray());
            Cards.Fill(_playlists, r?["playlists"]?["items"]?.AsArray() ?? new JsonArray());
            Show(true);
        }
        catch (Exception ex) { App.MainWindow?.ShowMessage(ex.Message, true); }
    }

    void Show(bool hasQuery)
    {
        static Visibility V(bool b) => b ? Visibility.Visible : Visibility.Collapsed;
        SongsHeader.Visibility = V(hasQuery && _songs.Items.Count > 0);
        ArtistsHeader.Visibility = V(hasQuery && _artists.Count > 0);
        AlbumsHeader.Visibility = V(hasQuery && _albums.Count > 0);
        PlaylistsHeader.Visibility = V(hasQuery && _playlists.Count > 0);
        SongsList.Visibility = ArtistsGrid.Visibility = AlbumsGrid.Visibility = PlaylistsGrid.Visibility = V(hasQuery);
        var any = _songs.Items.Count + _artists.Count + _albums.Count + _playlists.Count > 0;
        Empty.Text = hasQuery ? "No results." : "Search for something to play.";
        Empty.Visibility = V(!hasQuery || !any);
    }
}
