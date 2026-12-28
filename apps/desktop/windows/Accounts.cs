using System.Diagnostics;
using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using J = System.Text.Json.JsonElement;
namespace ViberDesktop;

public partial class MainWindow
{
    static J[] LoadProfiles()
    {
        using var stream = typeof(MainWindow).Assembly.GetManifestResourceStream("providers.json")!;
        return JsonSerializer.Deserialize<J[]>(stream)!;
    }
    internal static readonly J[] Profiles = LoadProfiles();
    static string Label(string id) => id == "mock" ? "Deneme" : Profiles.FirstOrDefault(p => p.Id() == id).S("label");
    static ComboBoxItem Choice(string id) => new() { Content = Label(id), Tag = id };
    J Account(string id) => accounts.Rows().FirstOrDefault(a => a.S("provider") == id);
    bool Ready(string id) => id == "mock" || (Account(id).Yes("installed") && Account(id).Yes("authenticated"));
    readonly HashSet<string> waiting = new();
    static IEnumerable<string> CliDirectories()
    {
        foreach (var dir in Profiles.SelectMany(p => p.Rows("directories")).Select(v => Environment.ExpandEnvironmentVariables(v.ToString())))
        {
            if (!dir.EndsWith("/*")) { yield return dir; continue; }
            var root = dir[..^2];
            if (Directory.Exists(root)) foreach (var folder in Directory.GetDirectories(root).OrderByDescending(Directory.GetLastWriteTimeUtc)) yield return folder;
        }
        foreach (var dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            var path = dir.Trim('"', ' ');
            if (Path.IsPathFullyQualified(path)) yield return path;
        }
    }
    internal static string CliPath() => string.Join(';', CliDirectories().Distinct(StringComparer.OrdinalIgnoreCase));
    internal static string? Executable(J profile)
    {
        var exe = profile.Rows("login").First().ToString() + ".exe";
        return CliDirectories().Select(d => Path.Combine(d, exe)).FirstOrDefault(File.Exists);
    }
    void DrawLogin(Panel host)
    {
        if (host == LoginRows)
        {
            host.Children.Clear();
            LoginActions.Visibility = Visibility.Visible;
            LoginTitle.Text = "Hangi hesapla başlayalım?";
            LoginSubtitle.Text = "Mevcut aboneliğini kullan. Giriş işlemi sağlayıcının kendi ekranında tamamlanır.";
        }
        int i = 0;
        foreach (var profile in Profiles)
        {
            var id = profile.Id(); var a = Account(id);
            var checking = accounts.ValueKind == JsonValueKind.Undefined;
            var busy = waiting.Contains(id);
            var ready = Ready(id);
            var missing = !a.Yes("installed") && Executable(profile) == null;
            var panel = Card(host);
            var row = new DockPanel(); panel.Children.Add(row);
            var actions = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
            DockPanel.SetDock(actions, Dock.Right); row.Children.Add(actions);
            var button = Btn(actions, checking ? "Kontrol ediliyor" : busy ? "Giriş bekleniyor" : ready ? "Devam et   →" : missing ? "Kurulumu aç" : "Giriş yap", async () =>
            {
                if (ready) { if (host == LoginRows) await ChooseModel(id); else await ContinueWith(id); }
                else if (missing) Process.Start(new ProcessStartInfo(profile.S("install")) { UseShellExecute = true });
                else await Login(profile);
            }, ready);
            button.IsEnabled = !checking && !busy;
            button.MinWidth = 120; button.HorizontalContentAlignment = HorizontalAlignment.Center;
            var tint = ColorOf(new[] { "#74E1C2", "#F4A07E", "#97AEFF" }[i++]);
            var icon = new System.Windows.Controls.Canvas {Width=48,Height=36,VerticalAlignment=VerticalAlignment.Center};
            var drawing=new System.Windows.Media.DrawingVisual();
            using(var dc=drawing.RenderOpen()){
                var pen=new System.Windows.Media.Pen(tint,2.4);
                var center=new Point(17,18);
                if(i==1){
                    dc.DrawEllipse(null,pen,center,12,12);
                    dc.DrawEllipse(null,pen,center,7,7);
                }else if(i==2){
                    for(int n=0;n<13;n++){
                        double angle=n*Math.Tau/13;
                        dc.DrawLine(pen,center,new Point(17+13*Math.Cos(angle),18+13*Math.Sin(angle)));
                    }
                }else dc.DrawGeometry(tint,null,System.Windows.Media.Geometry.Parse("M17,3 Q19,16 32,18 Q19,20 17,33 Q15,20 2,18 Q15,16 17,3 Z"));
            }
            icon.Children.Add(new Image{Source=new System.Windows.Media.DrawingImage(drawing.Drawing),Width=27,Height=36,Margin=new Thickness(4,0,0,0)});
            row.Children.Add(icon);
            var info = new StackPanel(); row.Children.Add(info);
            info.Children.Add(Text(Label(id), 16, Ink, true));
            string status = checking ? "Oturum denetleniyor…" : busy ? "Giriş penceresini tamamla" : ready ? "Bağlı" : missing ? "Komut satırı aracı gerekli" : a.Get("authenticated").ValueKind == JsonValueKind.Null ? "Hesap doğrulanamadı" : "Oturum açılmadı";
            info.Children.Add(Text(status, 12, ready ? Accent : Muted));
        }
    }
    internal static Process StartLogin(J profile)
    {
        var exe = Executable(profile) ?? throw new Exception("Resmî Windows aracını kurup Viber Desktop'u yeniden açın.");
        var start = new ProcessStartInfo(exe) { UseShellExecute = false, CreateNoWindow = false, WorkingDirectory = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile) };
        foreach (var arg in profile.Rows("login").Skip(1)) start.ArgumentList.Add(arg.ToString());
        foreach (var name in start.Environment.Keys.Where(k => k.EndsWith("_API_KEY", StringComparison.OrdinalIgnoreCase) || k.EndsWith("_TOKEN", StringComparison.OrdinalIgnoreCase)).ToList()) start.Environment.Remove(name);
        return Process.Start(start) ?? throw new Exception("Giriş ekranı açılamadı.");
    }
    async Task Login(J profile)
    {
        string id = profile.Id();
        if (!waiting.Add(id)) return;
        try
        {
            using var child = StartLogin(profile);
            if (Welcome.IsVisible) DrawLogin(LoginRows); else if (view == "Bağlantılar") await Navigate(view);
            await child.WaitForExitAsync();
        }
        finally
        {
            waiting.Remove(id);
            if (!closing) await Accounts();
        }
        if (!closing && !Ready(id)) ShowError(Label(id) + " oturumu doğrulanamadı. Giriş adımını tamamlayıp durumu yenileyin.");
    }
    J initialModels;
    async Task ChooseModel(string id)
    {
        LoginInfo.Text = "Hesabındaki modeller kontrol ediliyor…";
        var models = await engine.Call("provider.models", new { provider = id });
        if (!Welcome.IsVisible || LoginActions.Visibility != Visibility.Visible) return;
        if (!models.Rows().Any()) throw new Exception("Model bulunamadı. Hesap durumunu yenileyin.");
        LoginRows.Children.Clear();
        LoginTitle.Text = "Bir model seç";
        LoginSubtitle.Text = Label(id) + "   ·   Yeni görevde seçimini değiştirebilirsin.";
        LoginActions.Visibility = Visibility.Collapsed;
        var grid = new System.Windows.Controls.Primitives.UniformGrid { Columns = 2 };
        LoginRows.Children.Add(grid);
        foreach (var model in models.Rows())
        {
            var button = Btn(grid, "", async () =>
            {
                initialModels = models;
                await ContinueWith(id);
                Models.SelectedItem = Models.Items.OfType<ComboBoxItem>().First(m => (string)m.Tag == model.Id());
            });
            button.Margin = new(4); button.Padding = new(14, 10, 14, 10); button.HorizontalContentAlignment = HorizontalAlignment.Stretch;
            button.BorderBrush = Line;
            var stack = new StackPanel();
            stack.Children.Add(Text(model.S("label"), 15, Ink, true));
            stack.Children.Add(Text(model.Yes("supportsReasoningEffort") ? "Düşünme düzeyi ayarlanabilir" : Label(id), 12, Muted));
            button.Content = stack;
        }
        Btn(LoginRows, "←   Hesaplara dön", () => { DrawLogin(LoginRows); LoginInfo.Text = "Bir hesap seç."; return Task.CompletedTask; }).HorizontalAlignment = HorizontalAlignment.Left;
        LoginInfo.Text = id == "acp" ? "Gemini gözetimli modda çalışır." : "Model seçtiğinde çalışma alanın açılır.";
    }
    async Task ContinueWith(string id)
    {
        if (!Ready(id)) throw new Exception("Önce hesap bağlantısını tamamlayın.");
        Providers.Items.Clear();
        foreach (var p in Profiles.Where(p => Ready(p.Id()))) Providers.Items.Add(Choice(p.Id()));
        Providers.Items.Add(Choice("mock"));
        Providers.SelectedItem = Providers.Items.Cast<ComboBoxItem>().First(x => (string)x.Tag == id);
        Welcome.Visibility = Visibility.Collapsed;
        Side.IsEnabled = Body.IsEnabled = true;
        await Select(project, "");
    }
    async void CheckAgain(object s, RoutedEventArgs e)
    {
        RetryAccounts.IsEnabled = false; await Safe(() => Accounts()); RetryAccounts.IsEnabled = true;
    }
    async void Demo(object s, RoutedEventArgs e) => await Safe(() => ContinueWith("mock"));
}
