using System.Text.Json;
using Microsoft.Win32;

namespace Spyclean.Services;

/// <summary>Small JSON settings file in %LOCALAPPDATA%\Spyclean.</summary>
public sealed class AppSettings
{
    public string ClientId { get; set; } = "";
    /// <summary>"system", "light" or "dark".</summary>
    public string Theme { get; set; } = "system";

    static readonly string Dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Spyclean");
    static readonly string FilePath = Path.Combine(Dir, "settings.json");

    public static AppSettings Current { get; } = Load();

    static AppSettings Load()
    {
        try { return JsonSerializer.Deserialize<AppSettings>(File.ReadAllText(FilePath)) ?? new(); }
        catch { return new(); }
    }

    public void Save()
    {
        Directory.CreateDirectory(Dir);
        File.WriteAllText(FilePath, JsonSerializer.Serialize(this, new JsonSerializerOptions { WriteIndented = true }));
    }

    // Launch at Windows sign-in, via the per-user Run key.
    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";

    public static bool LaunchAtStartup
    {
        get
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunKey);
            return key?.GetValue("Spyclean") is string;
        }
        set
        {
            using var key = Registry.CurrentUser.CreateSubKey(RunKey);
            if (value) key.SetValue("Spyclean", $"\"{Environment.ProcessPath}\"");
            else key.DeleteValue("Spyclean", false);
        }
    }
}
