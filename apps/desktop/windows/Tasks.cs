using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using J = System.Text.Json.JsonElement;
using static System.Windows.Visibility;
namespace ViberDesktop;

public partial class MainWindow
{
    bool modelLoading;
    int modelRequest;
    readonly Dictionary<string, (string Data, TextBox Control)> drawn = new();
    async void ProviderChanged(object sender, SelectionChangedEventArgs args)
    {
        if (Models == null) return;
        int ticket = ++modelRequest;
        modelLoading = false;
        Mode.IsEnabled = Provider != "acp";
        Effort.IsEnabled = Provider == "codex";
        Network.IsEnabled = Provider == "codex" || Provider == "mock";
        Plan.IsEnabled = Provider != "acp"; Plan.IsChecked = false;
        Worktree.IsChecked = Provider != "mock"; Mode.SelectedIndex = Effort.SelectedIndex = 0;
        Network.IsChecked = false; Models.IsEnabled = true; Models.Items.Clear(); Models.Items.Add("Varsayılan model"); Models.SelectedIndex = 0;
        LayoutTask();
        if (Provider == "mock" || !engine.Connected) return;
        modelLoading = true; Models.IsEnabled = false;
        try
        {
            await Safe(async () =>
        {
            var list = initialModels.ValueKind == System.Text.Json.JsonValueKind.Array ? initialModels : await engine.Call("provider.models", new { provider = Provider });
            initialModels = default;
            if (ticket != modelRequest) return;
            if (list.Rows().Any()) Models.Items.Clear();
            foreach (var m in list.Rows()) Models.Items.Add(new ComboBoxItem { Content = m.S("label"), Tag = m.Id() });
            Models.SelectedIndex = 0;
            if (!list.Rows().Any()) ShowError("Model listesi alınamadı. Bağlantılar ekranından oturumunuzu yenileyin.");
        });
        }
        finally { if (ticket == modelRequest) { modelLoading = false; Models.IsEnabled = true; } }
    }
    async void DraftChanged(object s, TextChangedEventArgs args)
    {
        if (Placeholder == null) return;
        Placeholder.Visibility = ShowIf(Prompt.Text.Length == 0); Suggestions.Children.Clear();
        int ticket = ++searchSeq;
        int at = Prompt.Text.LastIndexOf('@');
        if (at < 0 || project == "" || !engine.Connected || at > 0 && !char.IsWhiteSpace(Prompt.Text[at - 1])) return;
        var query = Prompt.Text[(at + 1)..];
        if (query.Length > 180 || query.Any(char.IsWhiteSpace)) return;
        await Task.Delay(200);
        if (ticket != searchSeq) return;
        await Safe(async () =>
        {
            var files = await engine.Call("file.search", new { projectId = project, threadId = thread == "" ? null : thread, query });
            if (ticket != searchSeq) return;
            foreach (var f in files.Rows().Take(4))
            {
                var file = f.ToString();
                Btn(Suggestions, file, () => { Prompt.Text = Prompt.Text[..at] + "\"" + file + "\" "; Prompt.CaretIndex = Prompt.Text.Length; Prompt.Focus(); return Task.CompletedTask; }).Padding = new Thickness(6, 3, 6, 3);
            }
        });
    }
    async Task<bool> Trust(string projectId, string provider)
    {
        var status = await engine.Call("project.trustStatus", new { projectId });
        var setup = status.Get("setup");
        if (status.Yes("trusted") || provider == "mock" && !setup.Rows("commands").Any() && !setup.Rows("verify").Any() && !setup.Rows("copy").Any() && !status.Rows("proofs").Any()) return true;
        string Section(string title, string field, bool own = false) { var rows = (own ? status : setup).Rows(field); return rows.Any() ? "\n\n" + title + "\n" + string.Join("\n", rows) : ""; }
        var extra = Section("Yeni görev dizinlerinde çalışacak komutlar:", "commands") + Section("Her görevin sonunda çalışacak kontroller:", "verify") + Section("Her görevin sonunda çalışacak kanıtlar:", "proofs", true) + Section("Görev dizinine kopyalanacak dosyalar:", "copy") + Section("Kurulum komutlarına verilecek gizli ortam değişkenleri:", "passthrough");
        if (!Confirm("Proje yapılandırmasını ve ajan talimatlarını incelediniz mi? Yalnızca güvendiğiniz klasörleri onaylayın.\n\n" + Project.S("rootPath") + "\n" + string.Join("\n", status.Rows("files")) + extra)) return false;
        await engine.Call("project.trust", new { projectId, fingerprint = status.S("fingerprint") }); return true;
    }
    async void SendClick(object s, RoutedEventArgs e) => await Safe(Submit);
    async void SendKey(object s, KeyEventArgs e)
    {
        if (e.Key == Key.Enter && Keyboard.Modifiers == ModifierKeys.None) { e.Handled = true; await Safe(Submit); }
        if (e.Key == Key.Escape && Current.Active()) { e.Handled = true; Interrupt(s, e); }
    }
    async void Interrupt(object s, RoutedEventArgs e) => await Safe(async () => { await engine.Call("turn.interrupt", new { threadId = thread }); });
    async Task Submit()
    {
        string text = Prompt.Text.Trim();
        if (sending || text.Length == 0 || project == "") return;
        if(text=="/plan"&&!Plan.IsEnabled)throw new Exception("Bu hesapta plan modu kullanılamıyor.");
        if (text is "/plan" or "/arena" or "/pipeline" or "/memory")
        {
            Prompt.Clear(); if (text == "/plan") Plan.IsChecked = true; else await Navigate(text switch { "/arena" => "Arena", "/pipeline" => "Pipeline", _ => "Hafıza" }); return;
        }
        var id = thread; var pid = project; var target = Current; var provider = id == "" ? Provider : target.S("provider");
        if (!Ready(provider) && !target.Active()) throw new Exception("Bağlantılar ekranından " + Label(provider) + " hesabına giriş yapın.");
        if (id == "" && provider != "mock" && (modelLoading || Model == null)) throw new Exception(modelLoading ? "Model listesi yükleniyor." : "Bağlantıları yenileyip kullanılabilir bir model seçin.");
        var key = DraftKey; var input = new { text, planOnly = Plan.IsChecked == true };
        var request = new
        {
            projectId = pid,
            provider,
            model = Model,
            reasoningEffort = Effort.SelectedIndex > 0 ? (Effort.SelectedItem as ComboBoxItem)?.Content.ToString() : null,
            workspaceMode = Worktree.IsChecked == true ? "worktree" : "local",
            baseRef = Worktree.IsChecked == true && BaseRef.Text.Trim().Length > 0 ? BaseRef.Text.Trim() : null,
            network = Network.IsChecked == true ? "on" : "off",
            policy = new[] { "supervised", "read_only", "auto_edits" }[Mode.SelectedIndex],
            input
        };
        sending = true; SendButton.IsEnabled = false; Prompt.IsReadOnly = true;
        try
        {
            if (!target.Active() && !await Trust(pid, provider)) return;
            if (id == "")
            {
                var next = await engine.Call("thread.start", request);
                state = await engine.Call("state.snapshot");
                if (key == DraftKey) { Prompt.Clear(); await Select(pid, next.Id()); }
            }
            else
            {
                await engine.Call(target.Active() ? "turn.steer" : "turn.start", new { threadId = id, input });
                if (key == DraftKey) Prompt.Clear();
            }
            drafts.Remove(key);
            await Refresh();
        }
        finally { sending = false; SendButton.IsEnabled = true; Prompt.IsReadOnly = false; }
    }
    void TranscriptView()
    {
        bool follow = Transcript.ScrollableHeight - Transcript.VerticalOffset < 55 || Log.Children.Count == 0;
        if (Log.Children.Count == 0) drawn.Clear();
        var items = detail.Rows("items").ToArray();
        var visible = items.TakeLast(200).ToArray();
        if (!drawn.Keys.SequenceEqual(visible.Take(drawn.Count).Select(i => i.Id()))) { Log.Children.Clear(); drawn.Clear(); }
        foreach (var i in visible)
        {
            var type = i.S("type");
            var (label, body) = type switch
            {
                "user_message" => ("SİZ", i.S("text")),
                "agent_message" => (Label(Current.S("provider")).ToUpperInvariant(), i.S("text")),
                "command" => ("KOMUT", "$ " + i.S("command") + "\n" + i.S("output")),
                "reasoning" => ("DÜŞÜNME", i.S("text")),
                "file_change" => ("DOSYA", string.Join("\n", i.Rows("changes").Select(f => f.S("kind") + "  " + f.S("path")))),
                "error" => ("HATA", i.S("message")),
                "plan" => ("PLAN", string.Join("\n", i.Rows("steps").Select(x => x.S("status") + "  " + x.S("text")))),
                "approval" => ("ONAY", i.S("status")),
                "tool_call" => ("ARAÇ", i.S("tool") + "  " + i.S("output")),
                _ => (type.ToUpperInvariant(), i.S("text") + i.S("query") + i.S("artifactId"))
            };
            if (drawn.TryGetValue(i.Id(), out var old))
            {
                if (old.Data != body) { old.Control.Text = body; drawn[i.Id()] = (body, old.Control); }
                continue;
            }
            var card = Card(Log);
            var header = Text(label, 11, type == "user_message" ? Muted : type == "error" ? ColorOf("#F78D92") : Accent, true); card.Children.Add(header);
            var field = Output(body); if (type == "command") field.FontFamily = new("Cascadia Mono, Consolas");
            card.Children.Add(field); drawn[i.Id()] = (body, field);
        }
        Queue.Text = string.Join("   ·   ", detail.Rows("queued").Select(q => "Sırada: " + q.S("text")));
        if (items.Length > 200) Queue.Text = "Son 200 kayıt   " + Queue.Text;
        if (follow) Dispatcher.InvokeAsync(Transcript.ScrollToEnd, System.Windows.Threading.DispatcherPriority.Loaded);
    }
    void Approval(Panel parent, J request)
    {
        var box = Card(parent); box.Children.Add(Text("Onay bekliyor", 14, ColorOf("#FFC27A"), true));
        box.Children.Add(Output(request.S("summary") + "\n" + request.S("command") + "\n" + string.Join("\n", request.Rows("paths"))));
        var feedback = Input(); feedback.ToolTip = "Geri bildirim"; box.Children.Add(feedback);
        var row = new WrapPanel(); box.Children.Add(row);
        foreach (var option in request.Rows("options"))
        {
            var decision = option.ToString();
            Btn(row, decision switch { "allow_once" => "Bir kez izin ver", "allow_session" => "Oturum için izin ver", "allow_project" => "Bu projede hep izin ver", _ => "Reddet" }, async () =>
            {
                await engine.Call("approval.respond", new { approvalId = request.Id(), decision, feedback = feedback.Text.Length == 0 ? null : feedback.Text });
                await Refresh();
            }, decision == "allow_once");
        }
    }
    void Pending()
    {
        Page.Children.Clear(); Page.Children.Add(Text("Onaylar", 26, Ink, true));
        if (!state.Rows("pending").Any()) Page.Children.Add(Text("Bekleyen onay yok.", 14, Muted));
        foreach (var item in state.Rows("pending")) Approval(Page, item);
    }
    string toolKey = "";
    void ShowTools()
    {
        var t = detail.Get("thread"); if (t.Id() != thread || thread == "") return;
        string revision = thread + t.S("status") + t.S("updatedAt") + detail.S("pendingApprovals") + detail.S("queued");
        if (revision == toolKey) return;
        toolKey = revision;
        var tid = thread; var pid = project; var ws = t.Get("workspace"); var path = ws.S("path");
        Tools.Children.Clear();
        foreach (var req in detail.Rows("pendingApprovals")) Approval(Tools, req);
        if (ws.Yes("setupPending") && t.S("status") is ("error" or "interrupted"))
        {
            var box = Card(Tools); box.Children.Add(Text("Kurulum tamamlanmadı, ajan başlamadı.", 14, ColorOf("#FFC27A"), true));
            var row = new WrapPanel(); box.Children.Add(row);
            foreach (var skip in new[] { false, true })
                Btn(row, skip ? "Kurulumsuz devam et" : "Yeniden dene", async () =>
                {
                    if ((!skip || t.S("provider") != "mock") && !await Trust(pid, t.S("provider"))) return;
                    await engine.Call("thread.resumeSetup", new { threadId = tid, skip }); await Refresh();
                }, !skip);
        }
        Tools.Children.Add(Text("Görev bilgisi", 17, Ink, true)); Tools.Children.Add(Text(StateName(t), 13, Tone(t)));
        Tools.Children.Add(Text(Label(t.S("provider")) + "   ·   " + (t.S("model") == "" ? "Varsayılan" : t.S("model")), 13, Ink));
        Tools.Children.Add(Text(t.S("policy") + "   ·   Ağ " + (t.S("network") == "on" ? "açık" : "kapalı"), 12, Muted));
        var usage = t.Get("usage");
        Tools.Children.Add(Text($"Girdi  {usage.S("inputTokens")}    Çıktı  {usage.S("outputTokens")}", 12, Muted));
        Tools.Children.Add(Text(path, 12, Muted)); Tools.Children.Add(Text(ws.S("branch"), 12, Accent));
        Btn(Tools, "Klasörde göster", () => { if (Directory.Exists(path)) Process.Start(new ProcessStartInfo("explorer.exe") { UseShellExecute = false, ArgumentList = { path } }); return Task.CompletedTask; });
        var area = new StackPanel();
        Btn(Tools, "Git durumu", async () => { var status = await engine.Call("git.status", new { projectId = pid, threadId = tid }); area.Children.Clear(); area.Children.Add(Output(status.ToString())); });
        if (ws.S("mode") == "worktree")
        {
            Btn(Tools, "Değişiklikler  ·  Diff", () => Diff(area, t, "thread"));
            Btn(Tools, "Kayıt noktaları", () => Points(area, t));
            if (!t.Active() && t.S("status") == "idle" && t.S("role") != "reviewer")
            {
                Btn(Tools, "Bağımsız inceleme", async () =>
                {
                    if (!await Trust(pid, t.S("provider"))) return;
                    var reviewer = t.S("provider") == "acp" ? Profiles.Select(p => p.Id()).FirstOrDefault(id => id != "acp" && Ready(id)) : t.S("provider");
                    if (reviewer == null) throw new Exception("Salt okunur inceleme için Codex veya Claude hesabı bağlayın.");
                    var review = await engine.Call("review.cross", new { threadId = tid, provider = reviewer });
                    state = await engine.Call("state.snapshot"); await Select(pid, review.Id());
                });
                Btn(Tools, "İnceleme yorumları", () => Comments(area, t));
            }
        }
        if (!t.Active() && t.S("runId") == "")
        {
            var archived = t.S("status") == "archived";
            Btn(Tools, archived ? "Arşivden çıkar" : "Arşivle", async () =>
            {
                await engine.Call(archived ? "thread.unarchive" : "thread.archive", new { threadId = tid }); Archived.IsChecked = !archived; await Refresh();
            });
        }
        Tools.Children.Add(area);
    }
    async Task Diff(StackPanel area, J t, string scope)
    {
        var tid = t.Id();
        var r = await engine.Call("diff.get", new { threadId = tid, scope });
        area.Children.Clear();
        var row = new WrapPanel(); area.Children.Add(row);
        foreach (var (id, label) in new[] { ("thread", "Görev"), ("turn", "Tur"), ("uncommitted", "Güncel") }) Btn(row, label, () => Diff(area, t, id)).Padding = new Thickness(8, 5, 8, 5);
        var patch = r.S("patch");
        var output = Output(patch.Length == 0 ? "Değişiklik yok." : patch); output.FontFamily = new("Cascadia Mono, Consolas"); output.FontSize = 12; area.Children.Add(output);
        if (r.Yes("truncated")) area.Children.Add(Text("Önizleme kısaltıldı."));
        if (scope == "uncommitted" && patch != "" && !r.Yes("truncated") && !t.Active())
        {
            var field = Input(t.S("title")); field.ToolTip = "Commit mesajı"; area.Children.Add(field);
            Btn(area, "Yeni yerel dala kaydet", async () =>
            {
                if (!Confirm("İncelenen dosyalar yeni yerel dala kaydedilsin mi?")) return;
                var result = await engine.Call("git.commit", new { threadId = tid, tree = r.S("tree"), head = r.S("head"), message = field.Text });
                area.Children.Add(Output(result.S("branch")));
            }, true);
        }
    }
    async Task Points(StackPanel area, J t)
    {
        var tid = t.Id(); var list = await engine.Call("checkpoint.list", new { threadId = tid }); area.Children.Clear();
        if (!t.Active()) Btn(area, "Kayıt oluştur", async () => { await engine.Call("checkpoint.create", new { threadId = tid }); await Points(area, t); });
        foreach (var p in list.Rows().Reverse())
        {
            var label = p.S("kind") + "  " + p.S("commitSha")[..7];
            Btn(area, "↶   " + label, async () =>
            {
                if (!Confirm("Dosyalar bu kayda döndürülsün mü?\n" + label)) return;
                await engine.Call("checkpoint.restore", new { threadId = tid, checkpointId = p.Id() }); await Points(area, t);
            });
        }
    }
    async Task Comments(StackPanel area, J t)
    {
        var tid = t.Id(); var rows = await engine.Call("comment.list", new { threadId = tid });
        area.Children.Clear(); var checks = new List<CheckBox>();
        foreach (var c in rows.Rows().Where(x => x.S("status") == "draft"))
        {
            var check = new CheckBox { Content = Text(c.S("path") + " · " + c.S("body")), Tag = c.Id() }; checks.Add(check); area.Children.Add(check);
        }
        if (checks.Count == 0) area.Children.Add(Text("Taslak yorum yok.", 12, Muted));
        else Btn(area, "Düzeltmeye gönder", async () =>
        {
            if (await Trust(t.S("projectId"), t.S("provider")))
                await engine.Call("review.send", new { threadId = tid, commentIds = checks.Where(x => x.IsChecked == true).Select(x => x.Tag).ToArray() });
        });
    }
}
