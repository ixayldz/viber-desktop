using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
namespace ViberDesktop;

public partial class MainWindow
{
    void Picture(string name)
    {
        UpdateLayout();
        var bmp = new RenderTargetBitmap((int)ActualWidth, (int)ActualHeight, 96, 96, PixelFormats.Pbgra32);
        bmp.Render(this); var png = new PngBitmapEncoder(); png.Frames.Add(BitmapFrame.Create(bmp));
        using var stream = File.Create(Path.Combine(Environment.CurrentDirectory, ".turbo", name + ".png")); png.Save(stream);
    }
    async Task Smoke()
    {
        var log = Path.Combine(Environment.CurrentDirectory, ".turbo", "desktop-smoke.log");
        int exit = 1;
        try
        {
            Width = 1250; Height = 790;
            var home = Environment.GetEnvironmentVariable("VIBER_DESKTOP_HOME")!;
            if (!Path.GetFileName(home).StartsWith("desktop-test-") || Directory.Exists(home)) throw new Exception("Use a fresh test home");
            await Boot();
            File.WriteAllText(log, $"connected {clock.ElapsedMilliseconds} ms\n");
            await Task.Delay(300); Picture("windows-login");
            if (LoginRows.Children.Count != 3 || !DemoButton.IsEnabled) throw new Exception("Account screen");
            if (Environment.GetEnvironmentVariable("VIBER_DESKTOP_ACCOUNTS") == "1")
            {
                foreach (var p in Profiles.Where(p => Ready(p.Id())))
                {
                    await ChooseModel(p.Id());
                    await Task.Delay(160); Picture("windows-models-" + p.Id());
                    var grid = (System.Windows.Controls.Primitives.UniformGrid)LoginRows.Children[0];
                    File.AppendAllText(log, p.Id() + " " + grid.Children.Count + " models\n");
                    ((System.Windows.Controls.Button)grid.Children[0]).RaiseEvent(new RoutedEventArgs(System.Windows.Controls.Button.ClickEvent));
                    await Task.Delay(240);
                    if (Provider != p.Id() || string.IsNullOrEmpty(Model)) throw new Exception("Model selection");
                    Welcome.Visibility = Visibility.Visible; DrawLogin(LoginRows);
                }
            }
            await ContinueWith("mock");
            if (Welcome.IsVisible || Provider != "mock") throw new Exception("Demo selection");
            await Task.Delay(200); Picture("windows-start");
            var repo = Directory.CreateDirectory(Path.Combine(home, "repo")).FullName;
            void Git(params string[] args)
            {
                var pi = new ProcessStartInfo("git") { WorkingDirectory = repo, UseShellExecute = false, CreateNoWindow = true };
                foreach (var arg in args) pi.ArgumentList.Add(arg);
                using var proc = Process.Start(pi)!; proc.WaitForExit(); if (proc.ExitCode != 0) throw new Exception("Git test failed");
            }
            Git("init", "-b", "dev"); Git("-c", "user.name=Viber Desktop", "-c", "user.email=viber-desktop@localhost", "commit", "--allow-empty", "-m", "init");
            await AddProject(repo); Worktree.IsChecked = true; await Task.Delay(220); Picture("windows-workspace");
            async Task Until(Func<bool> predicate)
            {
                for (int i = 0; i < 160; i++) { await Refresh(); if (predicate()) return; await Task.Delay(250); }
                throw new Exception("Task timeout " + Current.S("status"));
            }
            Prompt.Text = "#scenario:edit-and-command Dosya oluştur"; await Submit(); await Until(() => Current.S("status") == "idle");
            if (!detail.Rows("items").Any(i => i.S("type") == "agent_message") || File.Exists(Path.Combine(repo, "hello.txt"))) throw new Exception("Worktree isolation");
            if (!File.Exists(Path.Combine(Current.Get("workspace").S("path"), "hello.txt"))) throw new Exception("Edit missing");
            await Diff(Tools, Current, "thread"); await Task.Delay(200); Picture("windows-task");
            await Select(project, ""); Worktree.IsChecked = false;
            Prompt.Text = "#scenario:approval-branch"; await Submit(); await Until(() => state.Rows("pending").Any());
            await engine.Call("approval.respond", new { approvalId = state.Rows("pending").First().Id(), decision = "deny" });
            await Until(() => Current.S("status") == "idle");
            File.WriteAllText(Path.Combine(repo, "package-lock.json"), "{}");
            await Navigate("Kurulum"); await Task.Delay(200); Picture("windows-setup");
            foreach (var screen in new[] { "Hafıza", "Kullanım", "Pipeline", "Arena", "Pano", "Bağlantılar" }) { await Navigate(screen); UpdateLayout(); }
            File.AppendAllText(log, $"working set {Process.GetCurrentProcess().WorkingSet64 / 1048576} MiB\nPASS\n");
            exit = 0;
        }
        catch (Exception ex) { File.AppendAllText(log, ex.ToString()); }
        finally
        {
            try { await engine.StopOwned(); } catch (Exception ex) { File.AppendAllText(log, ex.Message); exit = 1; }
            Application.Current.Shutdown(exit);
        }
    }
}
