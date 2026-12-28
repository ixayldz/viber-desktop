# Viber Desktop Mimari Özeti

Viber Desktop, yerel öncelikli, event-sourced ve tek kullanıcılı bir çoklu-agent kontrol düzlemidir. Ayrıntılı spesifikasyon kök dizindeki [prd.md](../prd.md) dosyasındadır.

## Temel Katmanlar

1. **Sözleşmeler (`packages/contracts`)**: Zod v4 tabanlı domain modelleri (`Project`, `Thread`, `Turn`, `Item`, `ApprovalRequest`, `ApprovalDecision`, `Checkpoint`, `Artifact`, `Comment`, `Run`, `Automation`, `EvalResult`), event zarfları, JSON-RPC 2.0 hata kodları (`ViberError`) ve ULID önekli kimlik üreticileri.
2. **Çekirdek (`packages/core`)**: Saf `Orchestrator.decide(state, command)` fonksiyonları, tek SQLite transaction'ında çalışan `EventStore` + `Projector` + `Outbox`, yan etkileri yürüten `EffectWorker` ve kalıcı olmayan akışlar için `LiveBus`.
3. **Adaptörler** — Codex app-server, Claude Code stream-json ve Antigravity ACP yerel alt süreçlerdir. Dış süreç her turda açılır. Sağlayıcı destekliyorsa önceki oturum kimliğiyle devam edilir. Ortam değişkenleri izin listesiyle aktarılır.
4. **Git ve politika** — Yerel iş ile worktree ayrıdır. Değişiklik kayıtları geçici Git index'i kullanır. Proje yapılandırma parmak izi ve izinler denetlenir. Koruma kapsamı sağlayıcının ilettiği araç istekleriyle sınırlıdır.
5. **Orkestrasyon** — Ekipte orkestratör, daemon'un `/mcp/team` araçlarıyla worker başlatır (`apps/daemon/src/team.ts`). Görevin uygulaması aynı yoldan `/mcp/app` araçlarıyla çalışır (`app-runner.ts`). Sınırlar daemon'da uygulanır. Zamanlanmış görevler `automations.ts` içindedir. Pipeline'da apps/daemon/src/pipelines.ts her rol için ayrı thread oluşturur. Roller aynı worktree üzerinde sırayla ilerler. packages/verify onaylı kriterleri raporla karşılaştırır. En fazla üç üretim denemesinden sonra insan kararı gerekir.
6. **İstemciler** — `ViberDesktop.exe` motoru başlatır ve React arayüzünü WebView2 içinde açar. Yerel daemon HTTP ve WebSocket üzerinden React arayüzünü sunar. Web istemcisi anlık durum ve olay sırası alır, ardından değişikliklere abone olur. CLI kurulum kontrolü ve sağlayıcı girişi sunar.

## Kesinti davranışı

Bir thread içindeki işler sıralıdır. Durdurma ve yönlendirme komutları aktif işin bitmesini beklemez. SQLite kilidi aynı veri dizininde ikinci daemon açılmasını engeller. Beklenmedik kapanışta sonucu bilinmeyen model çağrıları tekrar gönderilmez. Yarım kalan işler kullanıcı incelemesine bırakılır. Projeksiyonları olaylardan yeniden kurmak için daemon kapalıyken `node apps/daemon/dist/index.js --rebuild` çalıştırılabilir. Bu komut sunucuyu da başlatır.
