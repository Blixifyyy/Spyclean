using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Spyclean.Services;

namespace Spyclean.Pages;

public sealed partial class SettingsPage : Page
{
    bool _loading = true;

    public SettingsPage()
    {
        InitializeComponent();
        ThemeBox.SelectedItem = ThemeBox.Items.OfType<ComboBoxItem>().FirstOrDefault(i => (string)i.Tag == AppSettings.Current.Theme) ?? ThemeBox.Items[0];
        StartupSwitch.IsOn = AppSettings.LaunchAtStartup;
        ClientIdText.Text = AppSettings.Current.ClientId;
        VersionText.Text = $"Spyclean {typeof(App).Assembly.GetName().Version?.ToString(3)} · WinUI";
        _loading = false;

        Loaded += async (_, _) =>
        {
            try
            {
                var me = await SpotifyApi.GetAsync("me");
                AccountName.Text = (string?)me?["display_name"] ?? (string?)me?["id"] ?? "Signed in";
                var plan = (string?)me?["product"];
                AccountPlan.Text = plan == "premium" ? "Spotify Premium" : $"Spotify {plan ?? "account"} (Premium is needed to control playback)";
            }
            catch { }
        };
    }

    void SignOut_Click(object sender, RoutedEventArgs e) => App.MainWindow?.SignOut();

    async void ChangeClient_Click(object sender, RoutedEventArgs e)
    {
        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = "Change Client ID?",
            Content = "Changing the Client ID signs you out. You'll sign in again with the new one.",
            PrimaryButtonText = "Sign out",
            CloseButtonText = "Cancel",
            DefaultButton = ContentDialogButton.Close,
        };
        if (await dialog.ShowAsync() == ContentDialogResult.Primary) App.MainWindow?.SignOut();
    }

    void Theme_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_loading || ThemeBox.SelectedItem is not ComboBoxItem item) return;
        AppSettings.Current.Theme = (string)item.Tag;
        AppSettings.Current.Save();
        App.MainWindow?.ApplyTheme();
    }

    void Startup_Toggled(object sender, RoutedEventArgs e)
    {
        if (_loading) return;
        try { AppSettings.LaunchAtStartup = StartupSwitch.IsOn; }
        catch (Exception ex) { App.MainWindow?.ShowMessage(ex.Message, true); }
    }
}
