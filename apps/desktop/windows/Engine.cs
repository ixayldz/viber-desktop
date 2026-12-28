using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO;
using System.Net.WebSockets;
using System.Text.Json;
using System.Text.Json.Serialization;
using J = System.Text.Json.JsonElement;
namespace ViberDesktop;

internal static class JsonFields
{
    public static J Get(this J value, string key) => value.ValueKind == JsonValueKind.Object && value.TryGetProperty(key, out var child) ? child : default;
    public static string S(this J value, string key) => value.Get(key).ToString();
    public static bool Yes(this J value, string key) => value.Get(key).ValueKind == JsonValueKind.True;
    public static IEnumerable<J> Rows(this J value) => value.ValueKind == JsonValueKind.Array ? value.EnumerateArray() : [];
    public static IEnumerable<J> Rows(this J value, string key) => value.Get(key).Rows();
    public static string Id(this J value) => value.S("id");
    public static bool Active(this J value) => value.S("status") is "running" or "preparing" or "awaiting_approval";
}

// Starts the local engine and talks to it. Credentials never go into process arguments.
internal sealed class Engine : IDisposable
{
    readonly string root;
    readonly string home = Home;
    internal static string Home => Environment.GetEnvironmentVariable("VIBER_DESKTOP_HOME") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".viber-desktop");
    public int Port { get; private set; }
    public string Token => File.ReadAllText(Path.Combine(home, "local-token")).Trim();
    readonly bool demo;
    readonly ConcurrentDictionary<long, TaskCompletionSource<J>> pending = new();
    readonly SemaphoreSlim writer = new(1, 1);
    static readonly JsonSerializerOptions Json = new() { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };
    ClientWebSocket? socket;
    Process? owned;
    long next;
    public event Action<string>? Changed;
    public bool Connected => socket?.State == WebSocketState.Open;
    public Engine(bool test)
    {
        demo = test && Environment.GetEnvironmentVariable("VIBER_DESKTOP_ACCOUNTS") != "1";
        root = AppContext.BaseDirectory;
        if (!File.Exists(Path.Combine(root, "apps", "daemon", "dist", "windows.mjs"))) root = Path.GetFullPath(Path.Combine(root, "..", "..", ".."));
        if (!File.Exists(Path.Combine(root, "apps", "daemon", "dist", "windows.mjs"))) throw new Exception("Viber Desktop motoru bulunamadı. ViberDesktop.exe dosyasını dağıtım klasöründe çalıştırın.");
    }
    string Lock => Path.Combine(home, "run", "daemon.lock");
    (int Port, int Pid)? Server()
    {
        try
        {
            var data = JsonSerializer.Deserialize<J>(File.ReadAllBytes(Lock));
            int port = data.Get("port").GetInt32(), pid = data.Get("pid").GetInt32();
            using var proc = Process.GetProcessById(pid);
            if (data.S("host") == "127.0.0.1" && port is > 0 and <= 65535 && !proc.HasExited && proc.ProcessName.Equals("node", StringComparison.OrdinalIgnoreCase)) return (port, pid);
        }
        catch (Exception e) when (e is IOException or JsonException or ArgumentException or InvalidOperationException) { }
        return null;
    }
    public async Task Connect()
    {
        if (Connected) return;
        var server = Server();
        if (server is null)
        {
            var node = Path.Combine(root, "runtime", "node.exe");
            if (!File.Exists(node)) node = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe");
            if (!File.Exists(node)) throw new Exception("Node.js 24 bulunamadı.");
            var start = new ProcessStartInfo(node) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = root };
            foreach (var arg in new[] { "apps/daemon/dist/windows.mjs", "--desktop", "--headless", "--port", "0" }) start.ArgumentList.Add(arg);
            if (demo) start.ArgumentList.Add("--demo-only");
            start.Environment["VIBER_DESKTOP_HOME"] = home;
            start.Environment["PATH"] = MainWindow.CliPath();
            owned = Process.Start(start) ?? throw new Exception("Motor başlatılamadı.");
            for (int i = 0; i < 300 && server is null; i++)
            {
                await Task.Delay(100);
                server = Server();
                if (owned.HasExited && i > 10) break;
            }
        }
        if (server is null) throw new Exception("Motor hazır değil. Daemon derlemesini ve Node.js kurulumunu kontrol edin.");
        socket?.Dispose();
        var ws = socket = new ClientWebSocket();
        ws.Options.Proxy = null;
        using var ct = new CancellationTokenSource(TimeSpan.FromSeconds(6));
        await ws.ConnectAsync(new Uri($"ws://127.0.0.1:{server.Value.Port}/rpc"), ct.Token);
        if (Server() != server) { ws.Dispose(); throw new Exception("Yerel hizmet değişti."); }
        Port = server.Value.Port;
        _ = Task.Run(() => Read(ws));
        try
        {
            await Call("hello", new { clientName = "viber-desktop-windows", protocolVersion = 1, token = Token });
        }
        catch { ws.Abort(); throw; }
    }
    async Task Read(ClientWebSocket ws)
    {
        var buffer = new byte[32768];
        try
        {
            using var stream = new MemoryStream();
            while (ws.State == WebSocketState.Open)
            {
                var msg = await ws.ReceiveAsync(buffer.AsMemory(), CancellationToken.None);
                if (msg.MessageType == WebSocketMessageType.Close) break;
                stream.Write(buffer, 0, msg.Count);
                if (stream.Length > 64 * 1024 * 1024) throw new IOException("Yanıt çok büyük");
                if (!msg.EndOfMessage) continue;
                var response = JsonSerializer.Deserialize<J>(stream.GetBuffer().AsSpan(0, (int)stream.Length));
                stream.SetLength(0);
                if (response.Get("id").ValueKind == JsonValueKind.Number)
                {
                    if (!pending.TryRemove(response.Get("id").GetInt64(), out var job)) continue;
                    var error = response.Get("error").S("message");
                    if (error.Length > 0) job.TrySetException(new Exception(error));
                    else job.TrySetResult(response.Get("result"));
                }
                else Changed?.Invoke(response.Get("params").Get("event").S("type"));
            }
        }
        catch (Exception e) when (e is WebSocketException or JsonException or IOException or OperationCanceledException or ObjectDisposedException) { }
        finally
        {
            if (ReferenceEquals(ws, socket))
            {
                ws.Abort();
                foreach (var id in pending.Keys) if (pending.TryRemove(id, out var job)) job.TrySetException(new IOException("Motor bağlantısı kesildi."));
                Changed?.Invoke("closed");
            }
        }
    }
    public async Task<J> Call(string method, object? args = null)
    {
        var ws = socket;
        if (ws?.State != WebSocketState.Open) throw new IOException("Yerel hizmet bağlantısı yok.");
        long id = Interlocked.Increment(ref next);
        var promise = new TaskCompletionSource<J>(TaskCreationOptions.RunContinuationsAsynchronously);
        pending[id] = promise;
        try
        {
            var data = JsonSerializer.SerializeToUtf8Bytes(new { jsonrpc = "2.0", id, method, @params = args ?? new { } }, Json);
            await writer.WaitAsync();
            try { await ws.SendAsync(data.AsMemory(), WebSocketMessageType.Text, true, CancellationToken.None); }
            finally { writer.Release(); }
            return await promise.Task.WaitAsync(TimeSpan.FromSeconds(90));
        }
        finally { pending.TryRemove(id, out _); }
    }
    public Task StopOwned() => owned is null || owned.HasExited || Server()?.Pid != owned.Id ? Task.CompletedTask : StopServer();
    public async Task StopServer()
    {
        if (Server() is not { } server) return;
        var data = JsonSerializer.Deserialize<J>(File.ReadAllBytes(Lock));
        if (data.Get("pid").GetInt32() != server.Pid) return;
        using var process = Process.GetProcessById(server.Pid);
        using (File.Open(Path.Combine(home, "run", $"stop-{server.Pid}-{data.S("startedAt")}"), FileMode.CreateNew, FileAccess.Write)) { }
        using var ct = new CancellationTokenSource(12000);
        await process.WaitForExitAsync(ct.Token);
    }
    public void Dispose() { socket?.Dispose(); owned?.Dispose(); }
}
