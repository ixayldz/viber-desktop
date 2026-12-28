using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using J = System.Text.Json.JsonElement;
namespace ViberDesktop;

public partial class MainWindow
{
    void SettingsPage()
    {
        DrawLogin(Page);
        Btn(Page, "Bağlantıları yenile", () => Accounts());
        var keys = Card(Page); keys.Children.Add(Text("Kısayollar", 16, Ink, true));
        keys.Children.Add(Text("Ctrl + O    Proje aç\nCtrl + J    Yeni görev\nCtrl + K    Görev ara\nCtrl + B    Kenar çubuğu\nEnter       Gönder\nEsc          Çalışan turu durdur", 14, Muted));
    }
    void Board()
    {
        Page.Children.Clear(); Page.Children.Add(Text(view, 26, Ink, true));
        var list = state.Rows("threads").Where(t => t.S("projectId") == project && t.S("status") != "archived").OrderByDescending(t => t.S("updatedAt")).ToArray();
        if (list.Length == 0) Page.Children.Add(Text("Bu projede henüz görev yok.", 14, Muted));
        foreach (var group in list.GroupBy(t => view == "Pano" ? StateName(t) : t.S("provider") + "   " + t.S("model")))
        {
            var box = Card(Page); box.Children.Add(Text(group.Key + "   ·   " + group.Count() + " görev", 16, Ink, true));
            if (view == "Kullanım")
            {
                long Sum(string field) => group.Sum(t => long.TryParse(t.Get("usage").S(field), out var n) ? n : 0L);
                box.Children.Add(Text($"Girdi  {Sum("inputTokens"):N0}     Çıktı  {Sum("outputTokens"):N0}     Önbellek  {Sum("cachedTokens"):N0}", 15, Accent));
            }
            foreach (var t in group) Link(box, "\uE915", t.S("title"), () => Select(t.S("projectId"), t.Id()), Tone(t));
        }
    }
    async Task Memory(string doc = "project")
    {
        int ticket = serial; string pid = project;
        var status = await engine.Call("memory.status", new { projectId = pid });
        var notes = await engine.Call("memory.proposals.list", new { projectId = pid });
        if (ticket != serial) return;
        Page.Children.Clear(); Page.Children.Add(Text("Proje hafızası", 26, Ink, true));
        Page.Children.Add(Text(Project.S("name") + "   ·   .viber-desktop/memory/" + doc + ".md   ·   " + status.S("bytes") + " / 12288 bayt", 12, Muted));
        var editor = Input(status.S(doc), 265); editor.MaxHeight = 450; editor.FontFamily = new("Cascadia Mono, Consolas");
        bool Clean() => editor.Text.Replace("\r\n", "\n") == status.S(doc).Replace("\r\n", "\n");
        var tabs = new WrapPanel(); Page.Children.Add(tabs);
        foreach (var (key, label) in new[] { ("project", "Proje özeti"), ("conventions", "Kurallar") })
            Btn(tabs, label, async () => { if (Clean() || Confirm("Kaydedilmemiş değişiklikler silinsin mi?")) await Memory(key); }, doc == key);
        Page.Children.Add(editor); var actions = new WrapPanel(); Page.Children.Add(actions);
        var revision = status.S("revision");
        Btn(actions, "Kaydet", async () =>
        {
            await engine.Call("memory.save", new { projectId = pid, revision, document = doc, text = editor.Text.Replace("\r\n", "\n") });
            if (serial == ticket) await Memory(doc);
        }, true);
        Btn(actions, "AGENTS.md ve CLAUDE.md güncelle", async () =>
        {
            if (!Clean()) throw new Exception("Önce açık belgeyi kaydedin.");
            if (!Confirm("Hafıza dosyaları proje talimatlarına aktarılsın mı?")) return;
            await engine.Call("memory.compile", new { projectId = pid, revision });
            if (serial == ticket) await Memory(doc);
        });
        if (status.Rows("drift").Any()) Page.Children.Add(Text("Dışarıdan değiştirildi: " + string.Join(", ", status.Rows("drift")), 13, ColorOf("#E7B15B")));
        foreach (var n in notes.Rows())
        {
            var box = Card(Page); box.Children.Add(Text(n.S("text"), 14, Ink, true)); box.Children.Add(Text(n.S("justification"), 12, Muted));
            var row = new WrapPanel(); box.Children.Add(row);
            foreach (var (key, label) in new[] { ("accept", "Açık belgeye ekle"), ("reject", "Reddet") })
                Btn(row, label, async () =>
                {
                    if (!Clean()) throw new Exception("Önce açık belgeyi kaydedin.");
                    await engine.Call("memory.proposals." + key, new { projectId = pid, revision, id = n.Id(), document = doc });
                    if (serial == ticket) await Memory(doc);
                });
        }
    }
    async Task Setup()
    {
        int ticket = serial; string pid = project;
        var status = await engine.Call("setup.status", new { projectId = pid });
        if (ticket != serial) return;
        Page.Children.Clear(); Page.Children.Add(Text("Kurulum", 26, Ink, true));
        Page.Children.Add(Text("Her görev ayrı bir Git dizininde çalışır. Yeni dizinde bağımlılıklar ve .env dosyaları bulunmaz. Buradaki adımlar ajan başlamadan önce uygulanır.", 14, Muted));
        bool editable = status.Yes("editable");
        TextBox Field(string key, string title, string hint)
        {
            var box = Card(Page); box.Children.Add(Text(title, 15, Ink, true));
            var editor = Input(string.Join("\n", status.Rows(key)), 86); editor.FontFamily = new("Cascadia Mono, Consolas"); editor.IsEnabled = editable; box.Children.Add(editor);
            box.Children.Add(Text(hint, 12, Muted));
            var row = new WrapPanel(); box.Children.Add(row);
            if (editable) foreach (var entry in status.Get("suggested").Rows(key).Select(x => x.ToString()).Where(x => !Lines(editor).Contains(x)))
            {
                Button? add = null;
                add = Btn(row, "+ " + entry, () => { editor.Text = string.Join("\n", Lines(editor).Append(entry)); row.Children.Remove(add); return Task.CompletedTask; });
            }
            return editor;
        }
        string[] Lines(TextBox box) => box.Text.Split('\n', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
        var commands = Field("commands", "Kurulum komutları", "Her satıra bir komut yaz. Komutlar sırayla çalışır. Biri hata verirse ajan başlamaz.");
        var copy = Field("copy", "Kopyalanacak yerel dosyalar", "Yolu proje klasörüne göre yaz. Yalnızca .gitignore içindeki dosyalar kopyalanır. Ajan bu dosyaları okuyabilir.");
        if (!editable) { Page.Children.Add(Text("Dosyada açıklama satırları var. Silinmemeleri için .viber-desktop/config.jsonc dosyasını elle düzenle.", 13, ColorOf("#E7B15B"))); return; }
        Btn(Page, "Kaydet", async () =>
        {
            await engine.Call("setup.save", new { projectId = pid, revision = status.S("revision"), commands = Lines(commands), copy = Lines(copy) });
            if (serial != ticket) return;
            await Setup(); Page.Children.Add(Text("Kaydedildi. Sonraki görevden önce bu ayarları onaylaman istenecek.", 13, Accent));
        }, true);
    }
    StackPanel runList = new();
    void Flow()
    {
        bool arena = view == "Arena";
        var box = Card(Page); box.Children.Add(Text(arena ? "Aynı hedefi iki ayrı Git çalışma alanında karşılaştır. İki alt görev girersen işleri paralel böl." : "Planı incele ve onayla. Üretim ve değerlendirme ayrı oturumlarda ilerler.", 14, Muted));
        var goal = Input("", 78); goal.ToolTip = "Hedef"; box.Children.Add(Text("Hedef", 13, Ink, true)); box.Children.Add(goal);
        var sources = new List<ComboBox>();
        var catalogs = new Dictionary<string, Task<J>>();
        string Source(int i) => (string)((ComboBoxItem)sources[i].SelectedItem).Tag;
        if (!arena) box.Children.Add(Text("Gemini gözetimli üretimde kullanılabilir. Planlama ve değerlendirme için salt okunur erişim gerekir.", 12, Muted));
        string[] labels = arena ? ["Birinci ajan", "İkinci ajan"] : ["Planlama", "Üretim", "Değerlendirme"];
        var models = new List<ComboBox>(); var tasks = new List<TextBox>();
        foreach (var label in labels)
        {
            var line = new DockPanel { Margin = new(0, 5, 0, 5) }; box.Children.Add(line);
            var heading = Text(label); heading.Width = 115; line.Children.Add(heading);
            var source = new ComboBox { Width = 150 };
            sources.Add(source); line.Children.Add(source);
            var selector = new ComboBox { Width = 195, HorizontalAlignment = HorizontalAlignment.Left };
            models.Add(selector); line.Children.Add(selector);
            foreach (var item in Profiles.Where(p => Ready(p.Id()) && (arena || p.Id() != "acp" || label == "Üretim"))) source.Items.Add(Choice(item.Id()));
            source.Items.Add(Choice("mock"));
            source.SelectionChanged += async (_, _) =>
            {
                var id = (string)((ComboBoxItem)source.SelectedItem).Tag;
                selector.Items.Clear(); selector.IsEnabled = false;
                if (id == "mock") { selector.Items.Add("Deneme"); selector.SelectedIndex = 0; return; }
                await Safe(async () =>
                {
                    if (!catalogs.TryGetValue(id, out var list)) catalogs[id] = list = engine.Call("provider.models", new { provider = id });
                    var entries = await list;
                    if ((string)((ComboBoxItem)source.SelectedItem).Tag != id) return;
                    foreach (var model in entries.Rows()) selector.Items.Add(new ComboBoxItem { Content = model.S("label"), Tag = model.Id() });
                    selector.SelectedItem = selector.Items.Cast<ComboBoxItem>().FirstOrDefault(m => id == Provider && (string)m.Tag == Model) ?? selector.Items.Cast<ComboBoxItem>().FirstOrDefault();
                    selector.IsEnabled = true;
                });
            };
            source.SelectedItem = source.Items.Cast<ComboBoxItem>().FirstOrDefault(i => (string)i.Tag == Provider) ?? source.Items[0];
            if (arena) { var task = Input(); task.ToolTip = "İsteğe bağlı alt görev"; tasks.Add(task); line.Children.Add(task); }
        }
        var pid = project;
        Btn(box, arena ? "Paralel başlat" : "Plan oluştur", async () =>
        {
            var ids = Enumerable.Range(0, sources.Count).Select(Source).ToArray(); var text = goal.Text.Trim();
            if (text == "") throw new Exception("Bir hedef yazın.");
            if (ids.Contains("mock") && ids.Any(x => x != "mock")) throw new Exception("Deneme ile gerçek hesapları aynı çalışmada kullanamazsın.");
            var picked = models.Select(m => (m.SelectedItem as ComboBoxItem)?.Tag as string).ToArray();
            if (ids[0] != "mock" && picked.Any(string.IsNullOrWhiteSpace)) throw new Exception("Tüm roller için bir model seçin.");
            if (!await Trust(pid, ids[0])) return;
            string? ModelAt(int i) => picked[i];
            if (arena)
            {
                var parts = tasks.Select(x => x.Text.Trim()).ToArray();
                if (parts.Any(x => x == "") && parts.Any(x => x != "")) throw new Exception("İki alt görev yazın veya ikisini de boş bırakın.");
                await engine.Call("arena.start", new { projectId = pid, goal = text, contenders = models.Select((_, i) => new { provider = ids[i], model = ModelAt(i) }).ToArray(), tasks = parts[0] == "" ? null : parts });
            }
            else await engine.Call("pipeline.start", new { projectId = pid, goal = text, planner = ids[0], generator = ids[1], evaluator = ids[2], models = new { planner = ModelAt(0), generator = ModelAt(1), evaluator = ModelAt(2) } });
            goal.Clear(); await Refresh();
        }, true);
        runList = new StackPanel(); Page.Children.Add(runList); Runs();
    }
    string runsKey = "";
    void Runs()
    {
        var list = state.Rows("runs").Where(r => r.S("projectId") == project && r.S("kind") == view.ToLowerInvariant()).OrderByDescending(r => r.S("createdAt")).ToArray();
        string key = string.Join("|", list.Select(r => r.S("updatedAt") + r.S("state"))) + string.Join("|", state.Rows("threads").Where(t => t.S("runId") != "").Select(t => t.S("status")));
        if (runsKey == key && runList.Children.Count > 0) return;
        runsKey = key; runList.Children.Clear();
        foreach (var r in list)
        {
            var id = r.Id(); var stage = r.S("state"); var data = r.Get("data");
            var box = Card(runList); box.Children.Add(Text(r.Get("config").S("goal"), 16, Ink, true));
            string name = stage switch { "planning" => "Plan hazırlanıyor", "awaiting_spec_approval" => "Plan onayı bekliyor", "generating" => "Üretiliyor", "evaluating" => "Değerlendiriliyor", "final_review" => "Son inceleme", "parallel" => "Paralel görevler", "comparing" => "Karşılaştırma", "integrated" => "Birleştirildi", "aborted" => "Durduruldu", "selected" => "Seçim kaydedildi", "needs_human" => "İnceleme gerekiyor", _ => stage };
            box.Children.Add(Text(name, 13, Accent, true));
            foreach (string field in new[] { "spec", "feedback", "error", "branch" }) if (data.S(field) != "") box.Children.Add(Output(data.S(field)));
            var controls = new WrapPanel(); box.Children.Add(controls);
            if (view == "Pipeline")
            {
                async Task Control(string action)
                {
                    await engine.Call("pipeline.control", new { runId = id, action }); await Refresh();
                }
                if (stage == "awaiting_spec_approval") Btn(controls, "Planı onayla", () => Control("approve_spec"), true);
                if (stage == "needs_human" && data.S("interruptedStage") != "") Btn(controls, "Devam et", () => Control("resume"), true);
                if (stage is not ("final_review" or "needs_human" or "aborted")) Btn(controls, "Durdur", () => Control("abort"));
            }
            var threads = state.Rows("threads").Where(t => t.S("runId") == id).ToArray();
            foreach (var t in threads)
            {
                var line = new DockPanel(); box.Children.Add(line);
                if (stage == "comparing" && t.S("status") == "idle" && !threads.Any(x => x.Active()))
                {
                    var pick = Btn(line, "Seç", async () =>
                    {
                        if (!Confirm("Diğer adaylar arşivlensin mi?")) return;
                        await engine.Call("arena.pick", new { runId = id, threadId = t.Id() }); await Refresh();
                    }); DockPanel.SetDock(pick, Dock.Right);
                }
                Link(line, "\uE8A7", StateName(t) + "    " + t.S("title"), () => Select(t.S("projectId"), t.Id()), Tone(t));
            }
            if (stage == "parallel" && threads.Length >= 2 && threads.All(t => t.S("status") == "idle"))
            {
                Btn(box, "Birleşik farkı incele", async () =>
                {
                    var diff = await engine.Call("arena.preview", new { runId = id }); box.Children.Add(Output(diff.S("patch")));
                    if (diff.Yes("truncated")) return;
                    foreach (bool runTests in new[] { true, false }) Btn(box, runTests ? "Node testleriyle dal oluştur" : "Testsiz dal oluştur", async () =>
                    {
                        if (!Confirm((runTests ? "Testler bilgisayarınızın yetkileriyle çalışacak. " : "Testler atlanacak. ") + diff.S("branch") + " oluşturulsun mu?")) return;
                        await engine.Call("arena.integrate", new { runId = id, tree = diff.S("tree"), runTests }); await Refresh();
                    });
                });
            }
        }
    }
}
