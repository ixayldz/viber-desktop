using System.Diagnostics;
using System.ComponentModel;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using Microsoft.Win32;
using J = System.Text.Json.JsonElement;
using static System.Windows.Visibility;
namespace ViberDesktop;

public partial class MainWindow : Window
{
    readonly Engine engine;
    readonly DispatcherTimer timer = new() { Interval = TimeSpan.FromMilliseconds(160) };
    readonly bool test = Environment.GetCommandLineArgs().Contains("--smoke") && Environment.GetEnvironmentVariable("VIBER_DESKTOP_TEST") == "1";
    readonly Stopwatch clock = Stopwatch.StartNew();
    readonly Dictionary<string, string> drafts = new();
    readonly Dictionary<string, Button> tabs = new();
    J state, detail, accounts;
    string project = "", thread = "", view = "Görevler";
    int dirty, serial, searchSeq;
    bool refreshing, online, sending, inspector = true, closing;
    long retry;
    J Current => state.Rows("threads").FirstOrDefault(x => x.Id() == thread);
    J Project => state.Rows("projects").FirstOrDefault(x => x.Id() == project);
    string DraftKey => thread.Length > 0 ? thread : project;
    string Provider => (Providers.SelectedItem as ComboBoxItem)?.Tag as string ?? "mock";
    string? Model => Models.SelectedIndex >= 0 ? (Models.SelectedItem as ComboBoxItem)?.Tag as string : null;
    static Visibility ShowIf(bool show) => show ? Visible : Collapsed;
    static SolidColorBrush ColorOf(string value)
    {
        var b = new SolidColorBrush((Color)ColorConverter.ConvertFromString(value)); b.Freeze(); return b;
    }
    static readonly Brush Accent = ColorOf("#5BDFBE"), Muted = ColorOf("#98A4B0"), Ink = ColorOf("#EEF2F5"), Surface = ColorOf("#1B2025"), Line = ColorOf("#30383F");
    static TextBlock Text(string label, double size = 13, Brush? color = null, bool bold = false) => new()
    {
        Text = label,
        Foreground = color ?? Ink,
        FontSize = size,
        TextWrapping = TextWrapping.Wrap,
        FontWeight = bold ? FontWeights.SemiBold : FontWeights.Normal,
        Margin = new Thickness(0, 4, 0, 5)
    };
    static TextBox Input(string body = "", double height = 35, bool read = false) => new() { Text = body, IsReadOnly = read, MinHeight = height, AcceptsReturn = height > 40, TextWrapping = TextWrapping.Wrap, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, Margin = new Thickness(0, 5, 0, 8) };
    static TextBox Output(string body)
    {
        var field = Input(body, 22, true); field.BorderThickness = new Thickness(0); field.Padding = new Thickness(1); field.Background = Brushes.Transparent;
        field.MaxHeight = 410; field.FontSize = 14; return field;
    }
    static StackPanel Card(Panel parent)
    {
        var inner = new StackPanel();
        parent.Children.Add(new Border { Child = inner, Background = Surface, CornerRadius = new CornerRadius(12), Padding = new Thickness(15), Margin = new Thickness(0, 5, 0, 8), BorderThickness = new Thickness(1), BorderBrush = Line }); return inner;
    }
    Button Btn(Panel parent, string label, Func<Task> action, bool primary = false)
    {
        var b = new Button { Content = label, Margin = new Thickness(0, 3, 5, 3) };
        if (primary) b.Style = (Style)FindResource("Primary"); else b.Background = Surface;
        b.Click += async (_, _) => { b.IsEnabled = false; try { await Safe(action); } finally { b.IsEnabled = true; } };
        parent.Children.Add(b); return b;
    }
    Button Link(Panel p, string glyph, string name, Func<Task> action, Brush? tint = null)
    {
        var b = Btn(p, "", action); b.Background = Brushes.Transparent; b.Margin = new Thickness(0, 1, 0, 1);
        var row = new DockPanel();
        var symbol = Text(glyph, 16, tint ?? Muted); symbol.FontFamily = new("Segoe MDL2 Assets"); symbol.Margin = new Thickness(0, 1, 11, 0);
        row.Children.Add(symbol); var label = Text(name); label.Margin = new Thickness(0); label.TextWrapping = TextWrapping.NoWrap; label.TextTrimming = TextTrimming.CharacterEllipsis;
        row.Children.Add(label); b.Content = row; b.HorizontalContentAlignment = HorizontalAlignment.Stretch; return b;
    }
    void ShowError(string message) { if (Welcome.Visibility == Visible) LoginInfo.Text = message; Error.Text = message; Notice.Visibility = Visible; }
    async Task Safe(Func<Task> action)
    {
        Notice.Visibility = Collapsed;
        try { await action(); } catch (Exception ex) { ShowError(ex.Message); if (test) throw; }
    }
    bool Confirm(string message) => MessageBox.Show(this, message, "Viber Desktop", MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No) == MessageBoxResult.Yes;
    public MainWindow()
    {
        InitializeComponent();
        engine = new Engine(test);
        engine.Changed += kind => { if (kind == "item.delta") Interlocked.Or(ref dirty, 1); else Interlocked.Or(ref dirty, 2); };
        foreach (var (name, icon) in new[] { ("Görevler", "\uE8BD"), ("Pano", "\uE8A9"), ("Pipeline", "\uE8FD"), ("Arena", "\uE81E"), ("Hafıza", "\uE8F1"), ("Kurulum", "\uE90F"), ("Kullanım", "\uE9D9") })
            tabs[name] = Link(Nav, icon, name, () => Navigate(name));
        foreach (var (key, title, cap, icon, color) in new[] { ("Pipeline", "Planla ve uygula", "Adım adım ilerle", "\uE8FD", "#5BDFBE"), ("Arena", "Paralel çalış", "İki ajanı karşılaştır", "\uE81E", "#B2A3FA"), ("Hafıza", "Proje hafızası", "Kuralları düzenle", "\uE8F1", "#E2B175") })
        {
            var b = Btn(Quick, "", () => Navigate(key)); b.Padding = new Thickness(15, 12, 10, 12); b.Margin = new Thickness(6); b.BorderBrush = Line;
            var row = new DockPanel(); var iconText = Text(icon, 19, ColorOf(color)); iconText.FontFamily = new("Segoe MDL2 Assets"); iconText.Margin = new Thickness(0, 11, 13, 0); row.Children.Add(iconText);
            var stack = new StackPanel(); stack.Children.Add(Text(title, 13, Ink, true)); stack.Children.Add(Text(cap, 12, Muted)); row.Children.Add(stack); b.Content = row;
        }
        for (int i = 0; i < 32; i++)
        {
            var wave = new System.Windows.Shapes.Polyline { Stroke = Accent, StrokeThickness = .8, Opacity = .14, IsHitTestVisible = false };
            for (int x = 0; x <= 1000; x += 4) wave.Points.Add(new Point(x, 71 + (25 + i * .57) * Math.Sin(x * .011 + i * .054) + i - 11 + 9 * Math.Cos(x * .017)));
            Waves.Children.Add(wave);
        }
        Waves.OpacityMask = new LinearGradientBrush { StartPoint = new(0, 0), EndPoint = new(1, 0), GradientStops = new() { new(Colors.Transparent, 0), new(Colors.White, .19), new(Colors.Transparent, .44), new(Colors.Transparent, .56), new(Colors.White, .81), new(Colors.Transparent, 1) } };
        Side.IsEnabled = Body.IsEnabled = false;
        Providers.Items.Add(Choice("mock")); Providers.SelectedIndex = 0;
        DrawLogin(LoginRows);
        timer.Tick += Tick;
        Loaded += async (_, _) =>
        {
            if (test) { await Smoke(); return; }
            timer.Start(); await Safe(Boot);
        };
        Closing += CloseWindow;
        Closed += (_, _) => { closing = true; timer.Stop(); engine.Dispose(); };
    }
    async void CloseWindow(object? sender, CancelEventArgs args)
    {
        if (test || closing) return;
        args.Cancel = true;
        closing = true; timer.Stop();
        try
        {
            if (engine.Connected)
            {
                var last = await engine.Call("state.snapshot");
                if (!last.Rows("threads").Any(t => t.Active()) && !last.Rows("runs").Any(r => r.S("state") is "planning" or "generating" or "checking" or "evaluating")) await engine.StopOwned();
            }
        }
        catch (Exception ex) { Debug.WriteLine(ex.Message); }
        await Dispatcher.InvokeAsync(Close);
    }
    async Task Boot()
    {
        if (online) return;
        online = true;
        try
        {
            await engine.Connect();
            state = await engine.Call("state.snapshot");
            await engine.Call("events.subscribe", new { streams = "*", fromSeq = state.Get("headSeq").GetInt64() });
            if (project == "") project = state.Rows("projects").FirstOrDefault().Id();
            Lamp.Fill = Accent; Status.Text = "Yerel motor bağlı"; Notice.Visibility = Collapsed;
            await Navigate(view);
            await Accounts(true);
        }
        finally { online = false; retry = Environment.TickCount64 + 4000; }
    }
    async Task Accounts(bool first = false)
    {
        accounts = await engine.Call("provider.status");
        var count = Profiles.Count(p => Ready(p.Id()));
        Status.Text = $"Yerel motor bağlı    ·    {count} hesap hazır";
        if (Welcome.Visibility == Visible)
        {
            DrawLogin(LoginRows);
            DemoButton.IsEnabled = RetryAccounts.IsEnabled = true;
            LoginInfo.Text = count > 0 ? "Bağlı bir hesapla devam edebilir veya başka bir hesap ekleyebilirsin." : "Giriş tamamlandığında hesap durumun otomatik yenilenir.";
        }
        if (view == "Bağlantılar") await Navigate(view);
    }
    async void Tick(object? sender, EventArgs e)
    {
        if (closing || refreshing || online) return;
        if (!engine.Connected)
        {
            Lamp.Fill = ColorOf("#E2B175"); Status.Text = "Motor bağlantısı bekleniyor…";
            if (Environment.TickCount64 > retry) await Safe(Boot); return;
        }
        var flags = Interlocked.Exchange(ref dirty, 0); if (flags == 0) return;
        refreshing = true;
        try { await Refresh(flags > 1); } catch (Exception ex) { if (!closing) ShowError(ex.Message); } finally { refreshing = false; }
    }
    async Task Refresh(bool all = true)
    {
        int ticket = serial;
        if (all)
        {
            var next = await engine.Call("state.snapshot");
            if (ticket != serial) { Interlocked.Or(ref dirty, 2); return; }
            state = next; Sidebar();
            if (view == "Pano" || view == "Kullanım") Board();
            if (view == "Pipeline" || view == "Arena") Runs();
            if (view == "Onaylar") Pending();
        }
        if (thread != "" && view == "Görevler")
        {
            var data = await engine.Call("thread.get", new { threadId = thread });
            if (ticket != serial) return;
            detail = data; TranscriptView();
            if (all) { LayoutTask(); ShowTools(); }
        }
    }
    void Sidebar()
    {
        Crumb.Text = (Project.S("name") is { Length: > 0 } n ? n : "Çalışma alanı") + "    /    " + (thread != "" && view == "Görevler" ? Current.S("title") : view);
        Footer.Text = $"{state.Rows("threads").Count(x => x.Active())} aktif görev     ·     {state.Rows("projects").Count()} proje";
        Alerts.Content = "Onaylar   " + state.Rows("pending").Count();
        Alerts.Foreground = state.Rows("pending").Any() ? ColorOf("#F7B569") : Muted;
        foreach (var (name, tab) in tabs) tab.Background = name == view ? ColorOf("#1C3935") : Brushes.Transparent;
        Projects.Children.Clear();
        foreach (var p in state.Rows("projects"))
        {
            var id = p.Id(); var b = Link(Projects, "\uE838", p.S("name"), () => Select(id, ""), id == project ? Accent : Muted);
            b.ToolTip = p.S("rootPath");
            foreach (var th in state.Rows("threads").Where(x => x.S("projectId") == id && (x.S("status") == "archived") == Archived.IsChecked && x.S("title").Contains(Filter.Text, StringComparison.OrdinalIgnoreCase)).OrderByDescending(x => x.S("updatedAt")).Take(100))
            {
                var item = Link(Projects, "\uE915", th.S("title"), () => Select(id, th.Id()), Tone(th));
                item.Padding = new Thickness(22, 6, 6, 6); item.ToolTip = th.S("title") + " · " + StateName(th);
                if (th.Id() == thread) item.Background = ColorOf("#263038");
            }
        }
        if (!state.Rows("projects").Any()) Projects.Children.Add(Text("   Henüz proje yok", 12, Muted));
    }
    static Brush Tone(J th) => th.S("status") switch { "running" or "preparing" => ColorOf("#73B4FF"), "awaiting_approval" => ColorOf("#F7B569"), "error" => ColorOf("#F28589"), "idle" => Accent, _ => Muted };
    static string StateName(J th) => th.S("status") switch { "running" => "Çalışıyor", "preparing" => "Hazırlanıyor", "awaiting_approval" => "Onay bekliyor", "error" => "Hata", "interrupted" => "Kesildi", "archived" => "Arşiv", "idle" => "Tamamlandı", _ => th.S("status") };
    async Task Select(string projectId, string threadId)
    {
        drafts[DraftKey] = Prompt.Text; project = projectId; thread = threadId; detail = default; Log.Children.Clear();
        Prompt.Text = drafts.GetValueOrDefault(DraftKey, ""); Plan.IsChecked = false; Plan.IsEnabled = (threadId == "" ? Provider : Current.S("provider")) != "acp"; Advanced.Visibility = Collapsed; inspector = true;
        await Navigate("Görevler"); Prompt.Focus();
    }
    async Task Navigate(string name)
    {
        serial++; view = name; Sidebar();
        Page.Children.Clear(); PageScroll.ScrollToTop();
        PageScroll.Visibility = ShowIf(name != "Görevler"); Conversation.Visibility = ShowIf(name == "Görevler");
        InspectorToggle.Visibility = ShowIf(name == "Görevler" && thread != "");
        if (name == "Görevler") { LayoutTask(); if (thread != "") await Refresh(); return; }
        Page.Children.Add(Text(name, 26, Ink, true));
        if (name == "Bağlantılar") { SettingsPage(); return; }
        if (name == "Onaylar") { Pending(); return; }
        if (project == "") { Btn(Page, "Proje klasörü seç", () => { OpenProject(this, new()); return Task.CompletedTask; }, true); return; }
        if (name == "Hafıza") await Memory();
        else if (name == "Kurulum") await Setup();
        else if (name is "Pipeline" or "Arena") Flow();
        else Board();
    }
    void LayoutTask()
    {
        bool active = thread != "";
        Hero.Visibility = Quick.Visibility = ShowIf(!active);
        Headline.Text = project == "" ? "İlk projeni aç" : "Bugün ne geliştirelim?";
        Center.RowDefinitions[2].Height = active ? new GridLength(0) : new GridLength(1, GridUnitType.Star);
        StartPanel.Visibility = ShowIf(project == "");
        Transcript.Visibility = ShowIf(active);
        Composer.Visibility = ShowIf(project != "" && Current.S("status") != "archived" && Current.S("role") != "reviewer");
        Right.Visibility = ShowIf(active && inspector);
        Providers.Visibility = Models.Visibility = Options.Visibility = ShowIf(!active);
        if (active) Advanced.Visibility = Collapsed;
        StopButton.Visibility = ShowIf(Current.Active());
        Hint.Text = active ? Label(Current.S("provider")) + "   ·   " + Current.S("model") + "   ·   " + StateName(Current) + "   ·   " + Current.Get("workspace").S("mode") :
          Provider == "mock" ? "Deneme modu  ·  Model kullanılmaz" : Label(Provider) + "  ·  Çalışma ayarları için sürgülere tıkla";
        Prompt.MinHeight = active ? 48 : 76;
        Placeholder.Text = Current.Active() ? "Yönlendir veya sıraya ekle…" : "Görevi tarif et veya @ ile dosya ara…";
    }
    async Task AddProject(string path)
    {
        var known = state.Rows("projects").FirstOrDefault(p => string.Equals(p.S("rootPath"), path, StringComparison.OrdinalIgnoreCase));
        var p = known.Id() == "" ? await engine.Call("project.add", new { rootPath = path }) : known;
        state = await engine.Call("state.snapshot");
        await Select(p.Id(), "");
    }
    async void OpenProject(object s, RoutedEventArgs e)
    {
        var dlg = new OpenFolderDialog { Title = "Proje klasörü seç", Multiselect = false };
        if (dlg.ShowDialog(this) == true) await Safe(() => AddProject(dlg.FolderName));
    }
    async void NewTask(object s, RoutedEventArgs e) { if (project == "") OpenProject(s, e); else await Safe(() => Select(project, "")); }
    void ToggleRail(object s, RoutedEventArgs e) => RailWidth.Width = new GridLength(RailWidth.ActualWidth > 0 ? 0 : 246);
    void Search(object s, RoutedEventArgs e) { if (IsLoaded) Sidebar(); }
    async void Connections(object s, RoutedEventArgs e) => await Safe(() => Navigate("Bağlantılar"));
    async void Approvals(object s, RoutedEventArgs e) => await Safe(() => Navigate("Onaylar"));
    void Inspect(object s, RoutedEventArgs e) { inspector = !inspector; LayoutTask(); }
    void Settings(object s, RoutedEventArgs e) => Advanced.Visibility = ShowIf(Advanced.Visibility != Visible);
    void HideError(object s, RoutedEventArgs e) => Notice.Visibility = Collapsed;
    void Minimize(object s, RoutedEventArgs e) => WindowState = WindowState.Minimized;
    void Maximize(object s, RoutedEventArgs e) => WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized;
    void Exit(object s, RoutedEventArgs e) => Close();
    void Keys(object s, KeyEventArgs e)
    {
        if (Welcome.Visibility == Visible || Keyboard.Modifiers != ModifierKeys.Control) return;
        switch (e.Key)
        {
            case Key.O: OpenProject(s, e); break;
            case Key.J: NewTask(s, e); break;
            case Key.B: ToggleRail(s, e); break;
            case Key.K: RailWidth.Width = new(246); Filter.Focus(); Filter.SelectAll(); break;
            default: return;
        }
        e.Handled = true;
    }
}
