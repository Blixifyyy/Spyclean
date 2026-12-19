using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Animation;
using Spyclean.Models;
using Spyclean.Pages;
using Spyclean.Services;

namespace Spyclean;

public sealed partial class MainWindow : Window
{
    /// <summary>Raised with the URI of the track now playing (or null).</summary>
    public static event Action<string?>? NowPlayingChanged;
    public static string? NowPlayingUri { get; private set; }

    readonly DispatcherQueueTimer _poll, _tick, _volumeDebounce, _toastTimer;
    bool _updatingUi, _seeking, _liked, _navFromCode;
    string? _artUrl;

    public MainWindow()
    {
        InitializeComponent();
        ExtendsContentIntoTitleBar = true;
        SetTitleBar(AppTitleBar);
        AppWindow.SetIcon(Path.Combine(AppContext.BaseDirectory, "Assets", "icon.ico"));
        AppWindow.Resize(new Windows.Graphics.SizeInt32(1280, 840));
        ApplyTheme();

        _poll = Timer(TimeSpan.FromSeconds(2), async () => await Playback.RefreshAsync());
        _tick = Timer(TimeSpan.FromMilliseconds(250), UpdateProgress);
        _volumeDebounce = Timer(TimeSpan.FromMilliseconds(250), async () =>
        {
            _volumeDebounce.Stop();
            await Safe(() => Playback.SetVolumeAsync((int)VolumeSlider.Value));
        });
        _toastTimer = Timer(TimeSpan.FromSeconds(4), () => { Toast.IsOpen = false; _toastTimer.Stop(); });

        // Seek only when the user lets go of the slider.
        SeekSlider.AddHandler(UIElement.PointerPressedEvent, new PointerEventHandler((_, _) => _seeking = true), true);
        SeekSlider.AddHandler(UIElement.PointerReleasedEvent, new PointerEventHandler(async (_, _) => await CommitSeekAsync()), true);
        SeekSlider.AddHandler(UIElement.PointerCaptureLostEvent, new PointerEventHandler(async (_, _) => { if (_seeking) await CommitSeekAsync(); }), true);
        SeekSlider.ValueChanged += (_, e) =>
        {
            if (_seeking && Playback.State is { } st) PosText.Text = Json.Duration((int)(e.NewValue / 1000 * st.DurationMs));
        };

        Playback.Changed += st => DispatcherQueue.TryEnqueue(() => Render(st));
        ClientIdBox.Text = AppSettings.Current.ClientId;

        if (SpotifyAuth.IsSignedIn) _ = StartAsync();
        else ShowSignIn();
    }

    DispatcherQueueTimer Timer(TimeSpan interval, Action tick)
    {
        var t = DispatcherQueue.CreateTimer();
        t.Interval = interval;
        t.Tick += (_, _) => tick();
        return t;
    }

    // ---------------- startup / sign-in ----------------

    void ShowSignIn()
    {
        _poll.Stop();
        _tick.Stop();
        SignInOverlay.Visibility = Visibility.Visible;
    }

    async void SignIn_Click(object sender, RoutedEventArgs e)
    {
        var id = ClientIdBox.Text.Trim();
        if (!System.Text.RegularExpressions.Regex.IsMatch(id, "^[0-9a-fA-F]{32}$"))
        {
            SignInError.Text = "That doesn't look like a Client ID (32 letters and numbers).";
            return;
        }
        SignInError.Text = "";
        SignInButton.IsEnabled = false;
        SignInButton.Content = "Finish signing in in your browser…";
        try
        {
            AppSettings.Current.ClientId = id;
            AppSettings.Current.Save();
            await SpotifyAuth.SignInAsync();
            await StartAsync();
        }
        catch (Exception ex) { SignInError.Text = ex.Message; }
        finally
        {
            SignInButton.IsEnabled = true;
            SignInButton.Content = "Sign in with Spotify";
            Activate();
        }
    }

    async Task StartAsync()
    {
        SignInOverlay.Visibility = Visibility.Collapsed;
        SelectNav("home");
        await LoadPlaylistsAsync();
        await Playback.RefreshAsync();
        await LoadDevicesAsync();
        _poll.Start();
        _tick.Start();
    }

    public void SignOut()
    {
        SpotifyAuth.SignOut();
        foreach (var item in Nav.MenuItems.OfType<NavigationViewItem>().Where(i => (i.Tag as string)?.StartsWith("playlist:") == true).ToList())
            Nav.MenuItems.Remove(item);
        ContentFrame.BackStack.Clear();
        ContentFrame.Content = null;
        ShowSignIn();
    }

    async Task LoadPlaylistsAsync()
    {
        try
        {
            var lists = await SpotifyApi.PagesAsync("me/playlists?limit=50", 300);
            foreach (var p in lists)
            {
                if ((string?)p["id"] is not { } id) continue;
                Nav.MenuItems.Add(new NavigationViewItem
                {
                    Content = (string?)p["name"] ?? "Playlist",
                    Tag = $"playlist:{id}",
                    Icon = new FontIcon { Glyph = "\uE90B" },
                });
            }
        }
        catch (Exception ex) { ShowMessage($"Playlists: {ex.Message}", true); }
    }

    // ---------------- navigation ----------------

    public void Open(NavTarget target)
    {
        var page = target.Kind switch
        {
            "home" => typeof(HomePage),
            "search" => typeof(SearchPage),
            "settings" => typeof(SettingsPage),
            _ => typeof(CollectionPage),
        };
        ContentFrame.Navigate(page, target, new EntranceNavigationTransitionInfo());
    }

    void SelectNav(string tag)
    {
        var item = tag == "settings" ? Nav.SettingsItem
            : Nav.MenuItems.OfType<NavigationViewItem>().FirstOrDefault(i => i.Tag as string == tag);
        if (item is null) { Open(TargetFor(tag)); return; }
        if (Nav.SelectedItem == item) Open(TargetFor(tag));
        else Nav.SelectedItem = item;
    }

    static NavTarget TargetFor(string tag) => tag.Split(':', 2) is [var kind, var id] ? new NavTarget(kind, id) : new NavTarget(tag);

    void Nav_SelectionChanged(NavigationView sender, NavigationViewSelectionChangedEventArgs args)
    {
        if (_navFromCode) return;
        if (args.IsSettingsSelected) { Open(new NavTarget("settings")); return; }
        if (args.SelectedItemContainer?.Tag is string tag) Open(TargetFor(tag));
    }

    void Nav_BackRequested(NavigationView sender, NavigationViewBackRequestedEventArgs args)
    {
        if (ContentFrame.CanGoBack) ContentFrame.GoBack();
    }

    void ContentFrame_Navigated(object sender, Microsoft.UI.Xaml.Navigation.NavigationEventArgs e)
    {
        Nav.IsBackEnabled = ContentFrame.CanGoBack;
        // Keep the highlighted menu item in step (e.g. after Back).
        var tag = e.Parameter is NavTarget t ? (t.Id is null ? t.Kind : $"{t.Kind}:{t.Id}") : null;
        object? item = tag == "settings" ? Nav.SettingsItem
            : Nav.MenuItems.OfType<NavigationViewItem>().FirstOrDefault(i => i.Tag as string == tag);
        _navFromCode = true;
        Nav.SelectedItem = item;
        _navFromCode = false;
    }

    // ---------------- player bar ----------------

    void Render(PlayerState? s)
    {
        _updatingUi = true;
        NowTitle.Text = s?.Title ?? "Nothing playing";
        NowArtist.Text = s?.Artists ?? "";
        if (s?.ArtUrl != _artUrl)
        {
            _artUrl = s?.ArtUrl;
            NowArt.Source = Json.ToImage(_artUrl);
            FadeIn(NowArt);
        }
        PlayIcon.Glyph = s?.IsPlaying == true ? "\uE769" : "\uE768";
        Tint(ShuffleButton, s?.Shuffle == true);
        RepeatIcon.Glyph = s?.Repeat == "track" ? "\uE8ED" : "\uE8EE";
        Tint(RepeatButton, s is not null && s.Repeat != "off");
        DurText.Text = Json.Duration(s?.DurationMs ?? 0);
        if (s?.Volume is int v && !_volumeDebounce.IsRunning && VolumeSlider.FocusState != FocusState.Pointer) VolumeSlider.Value = v;
        UpdateProgress();
        _updatingUi = false;

        if (s?.TrackUri != NowPlayingUri)
        {
            NowPlayingUri = s?.TrackUri;
            NowPlayingChanged?.Invoke(NowPlayingUri);
            _ = RefreshLikedAsync(s?.TrackId);
        }
    }

    static Brush Accent => (Brush)Application.Current.Resources["SpycleanAccentBrush"];

    /// <summary>Accent-coloured when on; back to the theme's normal colour when off.</summary>
    static void Tint(Control c, bool on)
    {
        if (on) c.Foreground = Accent;
        else c.ClearValue(Control.ForegroundProperty);
    }

    static void FadeIn(UIElement el)
    {
        var sb = new Storyboard();
        var anim = new DoubleAnimation { From = 0, To = 1, Duration = TimeSpan.FromMilliseconds(350), EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut } };
        Storyboard.SetTarget(anim, el);
        Storyboard.SetTargetProperty(anim, "Opacity");
        sb.Children.Add(anim);
        sb.Begin();
    }

    void UpdateProgress()
    {
        if (_seeking || Playback.State is not { } s || s.DurationMs <= 0) return;
        var pos = s.ProgressMs + (s.IsPlaying ? (int)(DateTime.UtcNow - s.FetchedAt).TotalMilliseconds : 0);
        pos = Math.Min(pos, s.DurationMs);
        _updatingUi = true;
        SeekSlider.Value = 1000.0 * pos / s.DurationMs;
        _updatingUi = false;
        PosText.Text = Json.Duration(pos);
    }

    async Task CommitSeekAsync()
    {
        if (!_seeking) return;
        _seeking = false;
        if (Playback.State is { } s) await Safe(() => Playback.SeekAsync((int)(SeekSlider.Value / 1000 * s.DurationMs)));
    }

    async Task RefreshLikedAsync(string? trackId)
    {
        _liked = false;
        if (trackId is not null) { try { _liked = await Playback.IsLikedAsync(trackId); } catch { } }
        LikeIcon.Glyph = _liked ? "\uEB52" : "\uEB51";
        Tint(LikeButton, _liked);
    }

    async void Like_Click(object sender, RoutedEventArgs e)
    {
        if (Playback.State?.TrackId is not { } id) return;
        await Safe(async () =>
        {
            await Playback.SetLikedAsync(id, !_liked);
            ShowMessage(_liked ? "Removed from Liked songs" : "Added to Liked songs");
            await RefreshLikedAsync(id);
        });
    }

    async void Play_Click(object sender, RoutedEventArgs e) => await Safe(Playback.ToggleAsync);
    async void Next_Click(object sender, RoutedEventArgs e) => await Safe(Playback.NextAsync);
    async void Previous_Click(object sender, RoutedEventArgs e) => await Safe(Playback.PreviousAsync);
    async void Shuffle_Click(object sender, RoutedEventArgs e) => await Safe(() => Playback.SetShuffleAsync(Playback.State?.Shuffle != true));
    async void Repeat_Click(object sender, RoutedEventArgs e) =>
        await Safe(() => Playback.SetRepeatAsync(Playback.State?.Repeat switch { "off" => "context", "context" => "track", _ => "off" }));

    void Volume_ValueChanged(object sender, Microsoft.UI.Xaml.Controls.Primitives.RangeBaseValueChangedEventArgs e)
    {
        if (_updatingUi || _volumeDebounce is null) return; // also fires during InitializeComponent
        _volumeDebounce.Stop();
        _volumeDebounce.Start();
    }

    // ---------------- devices ----------------

    async Task LoadDevicesAsync()
    {
        try
        {
            var devices = await Playback.DevicesAsync();
            _updatingUi = true;
            DeviceBox.ItemsSource = devices;
            DeviceBox.SelectedItem = devices.FirstOrDefault(d => d.IsActive);
            DeviceBox.PlaceholderText = devices.Count == 0 ? "Open Spotify somewhere" : "Choose a device";
            _updatingUi = false;
        }
        catch { }
    }

    async void DeviceBox_DropDownOpened(object sender, object e) => await LoadDevicesAsync();

    async void DeviceBox_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_updatingUi || DeviceBox.SelectedItem is not DeviceItem d || d.IsActive) return;
        await Safe(() => Playback.TransferAsync(d.Id, Playback.State?.IsPlaying == true));
    }

    // ---------------- helpers ----------------

    public void ApplyTheme()
    {
        Root.RequestedTheme = AppSettings.Current.Theme switch
        {
            "light" => ElementTheme.Light,
            "dark" => ElementTheme.Dark,
            _ => ElementTheme.Default,
        };
    }

    public void ShowMessage(string message, bool isError = false)
    {
        Toast.Severity = isError ? InfoBarSeverity.Error : InfoBarSeverity.Informational;
        Toast.Message = message;
        Toast.IsOpen = true;
        _toastTimer.Stop();
        _toastTimer.Start();
    }

    /// <summary>Runs an action and shows any error instead of crashing.</summary>
    public async Task Safe(Func<Task> action)
    {
        try { await action(); }
        catch (Exception ex) { ShowMessage(ex.Message, true); }
    }
}
