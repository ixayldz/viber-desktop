using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using J = System.Text.Json.JsonElement;
namespace ViberDesktop;

// One window around the React client. The page only reaches the local engine and the few
// native actions in Handle. It never sees the file system or starts programs by itself.
public sealed class ShellWindow : Window
{
    readonly Engine engine;
    readonly WebView2 view = new() { DefaultBackgroundColor = System.Drawing.Color.FromArgb(16, 19, 22) };
    readonly TextBlock status = new() { Foreground = Brushes.Gainsboro, FontSize = 15, TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center, MaxWidth = 560 };
    readonly Button retry = new() { Content = "Yeniden dene", HorizontalAlignment = HorizontalAlignment.Center, Margin = new(0, 18, 0, 0), Visibility = Visibility.Collapsed };
    readonly StackPanel splash = new() { VerticalAlignment = VerticalAlignment.Center };
    readonly bool test;
    string origin = "";
    bool closing, starting;

    static string StatePath => Path.Combine(Engine.Home, "window.json");
    public ShellWindow(bool test)
    {
        this.test = test;
        engine = new Engine(test);
        Title = "Viber Desktop"; MinWidth = 420; MinHeight = 480; Width = 1360; Height = 860;
        WindowStartupLocation = WindowStartupLocation.CenterScreen;
        Background = new SolidColorBrush(Color.FromRgb(16, 19, 22));
        Icon = Compass();
        ShowActivated = !test;
        status.Text = "Viber Desktop açılıyor…";
        retry.Style = (Style)Application.Current.FindResource("Primary");
        retry.Click += async (_, _) => await Start();
        splash.Children.Add(status); splash.Children.Add(retry);
        view.Visibility = Visibility.Hidden;
        Content = new Grid { Children = { view, splash } };
        Restore();
        SourceInitialized += (_, _) => Dark(true);
        Loaded += async (_, _) => { if (test) await Smoke(); else await Start(); };
        Closing += CloseWindow;
        Closed += (_, _) => { closing = true; engine.Dispose(); };
        engine.Changed += kind => { if (kind == "closed" && !closing) Dispatcher.InvokeAsync(async () => { await Task.Delay(1500); if (!closing) await Start(); }); };
    }
    static ImageSource Compass()
    {
        var mint = new SolidColorBrush(Color.FromRgb(87, 218, 189));
        var pen = new Pen(mint, 3) { StartLineCap = PenLineCap.Round, EndLineCap = PenLineCap.Round };
        var drawing = new DrawingGroup();
        drawing.Children.Add(new GeometryDrawing(null, pen, Geometry.Parse("M 8,33 A 18,18 0 0 1 32,8 M 40,15 A 18,18 0 0 1 16,40")));
        drawing.Children.Add(new GeometryDrawing(mint, null, Geometry.Parse("M 41,5 L 28,28 7,43 19,19 Z")));
        return new DrawingImage(drawing);
    }
    void Restore()
    {
        if (test) return;
        try
        {
            var saved = JsonSerializer.Deserialize<J>(File.ReadAllBytes(StatePath));
            Width = Math.Clamp(saved.Get("width").GetDouble(), MinWidth, Math.Max(MinWidth, SystemParameters.WorkArea.Width));
            Height = Math.Clamp(saved.Get("height").GetDouble(), MinHeight, Math.Max(MinHeight, SystemParameters.WorkArea.Height));
            if (saved.Yes("maximized")) WindowState = WindowState.Maximized;
        }
        catch (Exception e) when (e is IOException or JsonException or InvalidOperationException or UnauthorizedAccessException) { }
    }
    void Remember()
    {
        if (test) return;
        try { File.WriteAllText(StatePath, JsonSerializer.Serialize(new { width = RestoreBounds.Width, height = RestoreBounds.Height, maximized = WindowState == WindowState.Maximized })); }
        catch (Exception e) when (e is IOException or ArgumentException or UnauthorizedAccessException) { }
    }
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);
    void Dark(bool dark)
    {
        int value = dark ? 1 : 0;
        _ = DwmSetWindowAttribute(new WindowInteropHelper(this).Handle, 20, ref value, sizeof(int));
    }
    void Say(string message, bool failed)
    {
        status.Text = message; retry.Visibility = failed ? Visibility.Visible : Visibility.Collapsed;
        splash.Visibility = Visibility.Visible; view.Visibility = Visibility.Hidden;
    }
    async Task Start()
    {
        if (starting || closing) return;
        starting = true;
        try
        {
            Say("Viber Desktop açılıyor…", false);
            await engine.Connect();
            if (!await ServesPages())
            {
                // An engine from an older version keeps running after an update.
                if (await Busy()) throw new Exception("Viber Desktop'un eski sürümü arka planda bir görev çalıştırıyor. Görev bitince yeniden dene.");
                await engine.StopServer(); await engine.Connect();
                if (!await ServesPages()) throw new Exception("Arayüz dosyaları bulunamadı. Viber Desktop klasörünün tamamını koruyarak yeniden aç.");
            }
            origin = $"http://127.0.0.1:{engine.Port}";
            if (view.CoreWebView2 is null) await Prepare();
            view.CoreWebView2!.Navigate(origin + "/#pair=" + Uri.EscapeDataString(engine.Token));
        }
        catch (WebView2RuntimeNotFoundException) { Say("Microsoft Edge WebView2 bulunamadı. Windows Update ile Edge'i güncelle ya da ViberDesktop.exe --classic ile eski ekranı aç.", true); }
        catch (Exception e) { Say(e.Message, true); if (test) throw; }
        finally { starting = false; }
    }
    async Task<bool> ServesPages()
    {
        using var http = new HttpClient(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(6) };
        try
        {
            using var response = await http.GetAsync($"http://127.0.0.1:{engine.Port}/");
            return response.IsSuccessStatusCode && response.Content.Headers.ContentType?.MediaType == "text/html";
        }
        catch (HttpRequestException) { return false; }
    }
    async Task Prepare()
    {
        var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Engine.Home, "webview"));
        await view.EnsureCoreWebView2Async(environment);
        var core = view.CoreWebView2;
        core.Settings.AreDevToolsEnabled = Environment.GetEnvironmentVariable("VIBER_DESKTOP_DEVTOOLS") == "1";
        core.Settings.AreBrowserAcceleratorKeysEnabled = false;
        core.Settings.AreHostObjectsAllowed = false;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.IsPasswordAutosaveEnabled = false;
        core.Settings.IsGeneralAutofillEnabled = false;
        core.NavigationStarting += (_, e) => { if (!Own(e.Uri)) { e.Cancel = true; if (e.IsUserInitiated) Open(e.Uri); } };
        core.NavigationCompleted += (_, e) => { if (e.IsSuccess) { view.Visibility = Visibility.Visible; splash.Visibility = Visibility.Collapsed; if (!test) view.Focus(); } else if (e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled) Say("Arayüz açılamadı.", true); };
        core.NewWindowRequested += (_, e) => { e.Handled = true; if (e.IsUserInitiated) Open(e.Uri); };
        core.PermissionRequested += (_, e) => e.State = Own(e.Uri) && e.PermissionKind is CoreWebView2PermissionKind.Notifications or CoreWebView2PermissionKind.ClipboardRead && Own(e.Uri) ? CoreWebView2PermissionState.Allow : CoreWebView2PermissionState.Deny;
        core.ProcessFailed += (_, e) => { if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) core.Reload(); };
        core.WebMessageReceived += async (_, e) =>
        {
            if (!Own(e.Source)) return;
            J message;
            try { message = JsonSerializer.Deserialize<J>(e.WebMessageAsJson); } catch (JsonException) { return; }
            object reply;
            try { reply = new { id = message.S("id"), value = await Handle(message) }; }
            catch (Exception ex) { reply = new { id = message.S("id"), error = ex.Message }; }
            if (!closing) core.PostWebMessageAsJson(JsonSerializer.Serialize(reply));
        };
    }
    bool Own(string address) => Uri.TryCreate(address, UriKind.Absolute, out var uri) && uri.GetLeftPart(UriPartial.Authority) == origin;
    static void Open(string address)
    {
        if (Uri.TryCreate(address, UriKind.Absolute, out var uri) && uri.Scheme is "http" or "https") Process.Start(new ProcessStartInfo(uri!.AbsoluteUri) { UseShellExecute = true });
    }
    async Task<object?> Handle(J message)
    {
        switch (message.S("type"))
        {
            case "folder":
                if(test)return Directory.CreateDirectory(Path.Combine(Engine.Home,"test-project")).FullName;
                var dialog = new Microsoft.Win32.OpenFolderDialog { Title = "Proje klasörünü seç" };
                return dialog.ShowDialog(this) == true ? dialog.FolderName : null;
            case "theme": Dark(message.Yes("dark")); return true;
            case "attention": if (!IsActive) Flash(); return true;
            case "show": if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal; Activate(); return true;
            case "login":
                var profile = MainWindow.Profiles.FirstOrDefault(p => p.Id() == message.S("provider"));
                if (profile.ValueKind != JsonValueKind.Object) throw new Exception("Bilinmeyen sağlayıcı");
                if (MainWindow.Executable(profile) is null) { Open(profile.S("install")); return "install"; }
                using (var child = MainWindow.StartLogin(profile)) await child.WaitForExitAsync();
                return "done";
            default: throw new Exception("Bilinmeyen istek");
        }
    }
    [StructLayout(LayoutKind.Sequential)] struct FlashInfo { public uint Size; public IntPtr Window; public uint Flags, Count, Timeout; }
    [DllImport("user32.dll")] static extern bool FlashWindowEx(ref FlashInfo info);
    void Flash()
    {
        var info = new FlashInfo { Window = new WindowInteropHelper(this).Handle, Flags = 2 | 12, Count = 3 };
        info.Size = (uint)Marshal.SizeOf(info); FlashWindowEx(ref info);
    }
    async Task<bool> Busy()
    {
        var last = await engine.Call("state.snapshot");
        return last.Rows("threads").Any(t => t.Active()) || last.Rows("runs").Any(r => r.S("state") is "planning" or "generating" or "checking" or "evaluating");
    }
    async void CloseWindow(object? sender, CancelEventArgs args)
    {
        if (test || closing) return;
        args.Cancel = true; closing = true; Remember(); Hide();
        // Running tasks finish in the background. The next start connects to the same engine.
        try { if (engine.Connected && !await Busy()) await engine.StopOwned(); }
        catch (Exception ex) { Debug.WriteLine(ex.Message); }
        await Dispatcher.InvokeAsync(Close);
    }
    internal static string InstanceName => "ViberDesktop-" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Engine.Home.ToLowerInvariant())))[..16];

    async Task Smoke()
    {
        var log = Path.Combine(Environment.CurrentDirectory, ".turbo", "shell-smoke.log");
        int exit = 1;
        var clock = Stopwatch.StartNew();
        try
        {
            if (!Path.GetFileName(Engine.Home).StartsWith("desktop-test-") || Directory.Exists(Engine.Home)) throw new Exception("Use a fresh test home");
            File.WriteAllText(log, "");
            await Start();
            async Task<string> Eval(string script) => await view.CoreWebView2!.ExecuteScriptAsync(script);
            async Task Until(string script, string what)
            {
                for (int i = 0; i < 260; i++) { if (view.CoreWebView2 is not null && await Eval("!!(" + script + ")") == "true") return; await Task.Delay(125); }
                throw new Exception("Timeout: " + what + " " + await Eval("document.body.innerText.slice(0,300)"));
            }
            async Task Capture(string name)
            {
                await Task.Delay(220);
                using var file=File.Create(Path.Combine(Environment.CurrentDirectory,".turbo",name+".png"));
                await view.CoreWebView2!.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,file).WaitAsync(TimeSpan.FromSeconds(8));
            }
            await Until("document.querySelector('[data-testid=start-demo]:enabled')","accounts");
            await Capture("viber-accounts");
            foreach(var id in new[]{"codex","claude","acp"}){
                var button=$"document.querySelector('[data-testid=start-{id}]')";
                if(await Eval(button+".dataset.ready==='true'")!="true")continue;
                await Eval(button+".click()");
                await Until("document.querySelector('[data-testid=start-model]')",id+" models");
                await Capture("viber-models-"+id);
                File.AppendAllText(log,id+" models "+await Eval("document.querySelectorAll('[data-testid=start-model]').length")+"\n");
                await Eval("document.querySelector('[data-testid=start-back]').click()");
                await Until("document.querySelector('[data-testid=start-demo]:enabled')","back");
            }
            await Eval("document.querySelector('[data-testid=start-demo]').click()");
            await Until("document.querySelector('[data-testid=add-project-button]')", "connected page");
            await Eval("document.querySelector('[data-testid=add-project-button]').click()");
            await Until("document.querySelector('[data-testid=composer-input]') && document.querySelector('[data-model]')?.value.startsWith('mock|')","demo composer");
            foreach(var prompt in new[]{"first-turn","second-turn"}){
                await Eval("(()=>{const box=document.querySelector('[data-testid=composer-input]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(box,'#scenario:echo "+prompt+"');box.dispatchEvent(new Event('input',{bubbles:true}));})()");
                await Until("document.querySelector('[data-testid=send-turn-button]:enabled')","send button");
                await Eval("document.querySelector('[data-testid=send-turn-button]').click()");
                await Until("document.querySelector('[data-testid=timeline-scroll]')?.innerText.includes('Mock') && document.querySelector('[data-testid=timeline-scroll]').innerText.split('"+prompt+"').length>=3",prompt);
            }
            File.AppendAllText(log,"two turns passed\n");
            File.AppendAllText(log, $"ready {clock.ElapsedMilliseconds} ms\n");
            if (await Eval("location.hash") != "\"\"") throw new Exception("Token left in address");
            await Eval("window.__reply=null;chrome.webview.addEventListener('message',e=>{window.__reply=e.data});chrome.webview.postMessage({id:'1',type:'theme',dark:true});0");
            await Until("window.__reply&&window.__reply.id==='1'&&window.__reply.value===true", "native reply");
            await Eval("chrome.webview.postMessage({id:'2',type:'run',command:'calc'});0");
            await Until("window.__reply&&window.__reply.id==='2'&&window.__reply.error", "unknown request refused");
            var before = view.Source.ToString();
            await Eval("location.href='https://example.invalid/';0"); await Task.Delay(300);
            if (view.Source.ToString() != before) throw new Exception("Left the local page");
            using (var file = File.Create(Path.Combine(Environment.CurrentDirectory, ".turbo", "shell.png")))
                await view.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, file).WaitAsync(TimeSpan.FromSeconds(10));
            File.AppendAllText(log, "PASS\n");
            exit = 0;
        }
        catch (Exception ex) { File.AppendAllText(log, ex.ToString()); }
        finally
        {
            closing = true;
            try { await engine.StopOwned(); } catch (Exception ex) { File.AppendAllText(log, ex.Message); exit = 1; }
            Application.Current.Shutdown(exit);
        }
    }
}
