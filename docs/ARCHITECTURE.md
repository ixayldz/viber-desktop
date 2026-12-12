# Dümen Mimari Özeti

Dümen, yerel öncelikli, event-sourced ve tek kullanıcılı bir çoklu-agent kontrol düzlemidir. Ayrıntılı spesifikasyon kök dizindeki [prd.md](../prd.md) dosyasındadır.

## Temel Katmanlar

1. **Sözleşmeler (`packages/contracts`)**: Zod v4 tabanlı domain modelleri (`Project`, `Thread`, `Turn`, `Item`, `ApprovalRequest`, `ApprovalDecision`, `Checkpoint`, `Artifact`, `Comment`, `Run`, `Automation`, `EvalResult`), event zarfları, JSON-RPC 2.0 hata kodları (`DumenError`) ve ULID önekli kimlik üreticileri.
2. **Çekirdek (`packages/core`)**: Saf `Orchestrator.decide(state, command)` fonksiyonları, tek SQLite transaction'ında çalışan `EventStore` + `Projector` + `Outbox`, yan etkileri yürüten `EffectWorker` ve kalıcı olmayan akışlar için `LiveBus`.
3. **Adaptörler (`packages/adapters/*`)**: `adapter-sdk` arayüzü üzerinden Codex (`codex app-server`), Claude (`@anthropic-ai/claude-agent-sdk`), ACP (`@agentclientprotocol/sdk`) ve deterministik `mock` adaptörü.
4. **Çalışma Alanı ve Politika (`packages/git`, `packages/policy`)**: Gizli ref checkpoint/restore, worktree izolasyonu, 4 kapsamlı diff, hunk/dosya geri alma, kural motoru ve ortam filtresi.
5. **Hafıza ve Doğrulama (`packages/memory`, `packages/verify`, `packages/evals`)**: `.dumen/` tek kaynak derleyicisi, drift algılama, handoff, planner → generator → evaluator pipeline, çapraz review, arena ve eval harness.
6. **İstemciler (`apps/daemon`, `apps/cli`, `apps/web`, `apps/desktop`)**: Fastify 5 WebSocket/HTTP daemon (`127.0.0.1:7420`), `dumen` CLI, React 19 PWA arayüzü ve Electron masaüstü kabuğu.
