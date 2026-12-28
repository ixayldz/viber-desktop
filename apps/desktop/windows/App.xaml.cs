using System.Windows;
namespace ViberDesktop;

public partial class App : Application
{
    EventWaitHandle? show;
    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        bool test = Environment.GetEnvironmentVariable("VIBER_DESKTOP_TEST") == "1";
        if (e.Args.Contains("--classic") || (test && e.Args.Contains("--smoke"))) { new MainWindow().Show(); return; }
        if (test && e.Args.Contains("--smoke-shell")) { new ShellWindow(true).Show(); return; }
        show = new EventWaitHandle(false, EventResetMode.AutoReset, ShellWindow.InstanceName, out bool first);
        if (!first) { show.Set(); Shutdown(); return; }
        try
        {
            var window = new ShellWindow(false);
            window.Show();
            new Thread(() =>
            {
                while (show.WaitOne()) window.Dispatcher.InvokeAsync(() =>
                {
                    if (window.WindowState == WindowState.Minimized) window.WindowState = WindowState.Normal;
                    window.Activate();
                });
            }) { IsBackground = true }.Start();
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, "Viber Desktop", MessageBoxButton.OK, MessageBoxImage.Error); Shutdown(1); }
    }
}
