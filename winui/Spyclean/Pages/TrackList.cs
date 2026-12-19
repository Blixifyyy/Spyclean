using System.Collections.ObjectModel;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Spyclean.Models;
using Spyclean.Services;

namespace Spyclean.Pages;

/// <summary>
/// Wires a ListView of tracks: double-click or Enter plays from that track,
/// and the playing track stays highlighted.
/// </summary>
public sealed class TrackList
{
    public ObservableCollection<TrackItem> Items { get; } = [];
    readonly ListView _list;
    /// <summary>Album/playlist/artist URI to play within, or null to play the list itself.</summary>
    public string? ContextUri { get; set; }

    public TrackList(ListView list)
    {
        _list = list;
        list.ItemsSource = Items;
        list.ItemTemplate = (DataTemplate)Application.Current.Resources["TrackTemplate"];
        list.SelectionMode = ListViewSelectionMode.Single;
        list.DoubleTapped += async (_, e) =>
        {
            if ((e.OriginalSource as FrameworkElement)?.DataContext is TrackItem t) await PlayAsync(t);
        };
        list.KeyDown += async (_, e) =>
        {
            if (e.Key == Windows.System.VirtualKey.Enter && list.SelectedItem is TrackItem t) await PlayAsync(t);
        };
        list.Loaded += (_, _) => MainWindow.NowPlayingChanged += Mark;
        list.Unloaded += (_, _) => MainWindow.NowPlayingChanged -= Mark;
    }

    public void Set(IEnumerable<TrackItem?> tracks)
    {
        Items.Clear();
        foreach (var t in tracks) if (t is not null) Items.Add(t);
        Mark(MainWindow.NowPlayingUri);
    }

    void Mark(string? uri)
    {
        foreach (var t in Items) t.IsPlaying = uri is not null && t.Uri == uri;
    }

    public Task PlayAsync(TrackItem? start = null) => App.MainWindow!.Safe(() =>
        ContextUri is not null
            ? Playback.PlayContextAsync(ContextUri, start?.Uri)
            : Playback.PlayUrisAsync(Items.Select(i => i.Uri), start?.Uri));
}

static class Cards
{
    /// <summary>Sets up a GridView of album/artist/playlist tiles that open on click.</summary>
    public static ObservableCollection<CardItem> Wire(GridView grid)
    {
        var items = new ObservableCollection<CardItem>();
        grid.ItemsSource = items;
        grid.ItemTemplate = (DataTemplate)Application.Current.Resources["CardTemplate"];
        grid.IsItemClickEnabled = true;
        grid.SelectionMode = ListViewSelectionMode.None;
        grid.ItemClick += (_, e) =>
        {
            if (e.ClickedItem is CardItem c) App.MainWindow!.Open(new NavTarget(c.Kind, c.Id));
        };
        return items;
    }

    public static void Fill(ObservableCollection<CardItem> target, IEnumerable<System.Text.Json.Nodes.JsonNode?> nodes)
    {
        target.Clear();
        foreach (var n in nodes) if (CardItem.From(n) is { } c) target.Add(c);
    }
}
