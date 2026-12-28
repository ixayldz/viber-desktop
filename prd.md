# Viber Desktop: Kişisel Çoklu-Agent Harness'ı (PRD)

Sürüm 1.1 · 12 Aralık 2026 · Sahibi: Isa

---

## 0. Bu belgeyi uygulayan coding agent için talimatlar

0.1 **Tek doğruluk kaynağı bu belgedir.** Kullanıcıya soru sorma. Belirsiz bir durumda §2'deki ilkelere uyan ve kabul kriterlerini karşılayan en basit çözümü seç. Kararı `docs/DECISIONS.md`'ye yaz (tarih, bağlam, karar, alternatif) ve devam et.

0.2 **Çalışma sırası:** §22'deki milestone'ları sırayla uygula. Bir milestone bitmeden sonrakine geçme. Her milestone sonunda şunlar tamamlanmış olmalı:
- `pnpm check` (typecheck + lint + unit/integration test) yeşil.
- Milestone'un her kabul kriteri (AC) için otomatik bir test var ve geçiyor. Otomatik test edilemeyen AC'ler `docs/PROGRESS.md`'de "manuel doğrulama adımı" olarak yazılı.
- `docs/PROGRESS.md` güncel: yapılanlar, kalanlar, bilinen sorunlar.
- Conventional commit ile commit atılmış (`feat(m4): worktree checkpoint/restore`). Milestone sonunda `git tag m4` gibi bir tag konmuş.

0.3 **Dış API'leri doğrula.** Bu belgedeki Codex app-server, Claude Code CLI, ACP, OpenCode ve Playwright MCP ayrıntıları *beklenen* şekildir; "(doğrula)" ile işaretli olanlar özellikle. Uygulamadan önce gerçek kaynağa bak:
- **Codex:** `codex app-server generate-ts --out packages/adapters/codex/src/generated` komutunu çalıştır (varsa `generate-json-schema` da). Üretilen tipler esastır.
- **Claude** — Kurulu resmi CLI için yardım çıktısı ve akış protokolü doğrulanır.
- **ACP:** Resmi ACP TypeScript paketinin (`@agentclientprotocol/sdk`; yoksa agentclientprotocol.com'daki güncel paket) tipleri esastır.

Gerçek API farklıysa ona uy. §7'deki normalize sözleşmeyi değiştirme: farkı adaptör emer. Farkı `DECISIONS.md`'ye yaz.

0.4 **Canlı testler.** Gerçek sağlayıcı testleri yalnızca `VIBER_DESKTOP_LIVE=1` iken çalışır. Varsayılan testler `mock` adaptörüyle çalışır ve ağ ya da API anahtarı istemez. `codex` veya `claude` kurulu değilse ya da oturum açık değilse canlı testleri atla; işi durdurma.

0.5 **Yasaklar:**
- Secret commit etmek.
- Telemetri ya da analitik eklemek.
- AGPL kodu kopyalamak.
- Kullanıcının korumalı branch'ine (`main`, `master`) commit veya push yapmak.
- Varsayılan izin modunu `full` yapmak.
- §3'teki kapsam dışı işleri yapmak.

0.6 Repo köküne bu projenin kendi `AGENTS.md`'sini yaz (§20.3) ve güncel tut.

0.7 UX ayrıntısı belirsizse: Türkçe arayüz, sade ve yoğun bilgi gösteren düzen, koyu tema varsayılan. Örnek olarak Claude Code Desktop'ın kenar çubuğunu ve Warp'ın diff review panelini al.

0.8 M6'dan sonra her değişikliği önce mock testleriyle doğrula. Gerçek sağlayıcıyla doğrulama yalnızca `VIBER_DESKTOP_LIVE=1` testlerinde yapılır.

---

## 1. Ürün özeti

**Viber Desktop**, tek kullanıcılı ve yerel öncelikli bir **meta-harness / kontrol düzlemi**dir. Kullanıcı birden çok AI coding agent'ını tek yerden, paralel, güvenli ve doğrulanmış şekilde yönetir: Codex, Claude Code ve ACP uyumlu agent'lar (OpenCode, Grok Build, Gemini CLI/Antigravity `agy`).

Viber Desktop kendi LLM agent loop'unu yazmaz. Modellerin birlikte eğitildiği yerel harness'ları adaptörlerle sürer. Hiçbir ürünün bir arada sunmadığı dört katmanı ekler:

1. **Birleşik hafıza ve skill derleyicisi.** Proje kuralları, kararlar ve skill'ler tek kaynakta (`.viber-desktop/`) tutulur. Her agent'ın kendi formatına derlenir.
2. **Doğrulama hattı.** Planner → generator → evaluator döngüsü, artifact'ler, tarayıcıyla gerçek test ve farklı sağlayıcıyla çapraz review.
3. **Birleşik ve katmanlı güvenlik.** Tek politika modeli. Kurallar motoru, sağlayıcının kendi sandbox'ı ve worktree izolasyonu.
4. **Üst düzey review ve her yerden yönetim.** Satır yorumlarını toplu gönderme, hunk geri alma, tek tıkla PR. Telefondan onay ve bildirim.

### 1.1 Hangi özellik nereden alındı

| Özellik | Kaynak ürün |
|---|---|
| Event-sourced daemon, adaptör sınırı, gizli ref checkpoint, mobil kontrol | T3 Code |
| Thread/Turn/Item protokolü, akan diff, sunucudan gelen onaylar, sandbox × approval ayrımı, automations | Codex |
| Hook'lar (deterministik veto), skill'ler, plan mode, rewind, çoklu oturum kenar çubuğu, canlı alt agent görünürlüğü | Claude Code |
| Artifact'ler ve artifact üzerine yorum, tarayıcıyla doğrulama, planner/executor model ayrımı | Antigravity |
| Sunucu öncelikli mimari, model özgürlüğü (ACP ile), MCP code mode fikri | OpenCode |
| Arena/fan-out, agent'lar arası mesajlaşma, başka harness'tan içe aktarma | Grok Build |
| Kanban komuta merkezi, repo wiki, PR review ve autofix | Devin |
| Diff review UX: yorumları toplu gönderme, hunk revert, panelden PR | Warp |
| Planner → generator → evaluator, sprint contract | Anthropic harness tasarım yazısı |

---

## 2. Tasarım ilkeleri

1. **Daemon tek doğruluk kaynağıdır.** Tüm arayüzler onun istemcisidir: web/PWA, Electron, CLI ve MCP. UI aptal kalır, orkestrasyon saf kalır, karmaşıklık adaptör sınırında toplanır.
2. **Event-sourced.** Kalıcı her durum değişikliği bir event'tir. Projeksiyonlar event'lerden türetilir. Yeniden başlatmada durum event log'dan kurulur.
3. **Adaptörler incedir.** Sağlayıcıya özgü her şey adaptörde kalır. Dışarı normalize Thread/Turn/Item event'leri çıkar.
4. **Güvenli varsayılanlar:**
   - Daemon yalnızca `127.0.0.1`'e bağlanır.
   - Her bağlantı token ister.
   - Ağ erişimi varsayılan olarak kapalıdır.
   - Thread'ler varsayılan olarak worktree'de çalışır.
   - `full` modu hiçbir zaman varsayılan değildir.
5. **Her harness bileşeni sökülebilir.** Bileşenler `features.*` bayraklarıyla kapatılabilir. Her bileşen modelin bir eksikliği hakkında bir varsayımdır; model geliştikçe sökülür.
6. **Kullanıcının repo'su kirletilmez.**
   - Viber Desktop'un yazdığı dosyalar işaretli bloklarda tutulur.
   - Geçici dizinler `.git/info/exclude`'a eklenir.
   - Kullanıcının branch'ine checkpoint commit'i atılmaz.
7. **Windows birinci sınıftır.** Yol, kabuk, PTY, uzun yol ve `.cmd` shim'leri baştan doğru ele alınır.
8. **Her şey ölçülür.** Her turn'ün token, maliyet, süre ve tool sayısı kaydedilir.

---

## 3. Kapsam

**Kapsamda (v1 = M0–M14):** §22'deki milestone'lar.

**Kapsam dışı:**
- Kendi LLM agent loop'u veya motoru.
- Çok kullanıcılı kullanım, ekip özellikleri, hesap sistemi.
- Bulut VM/container havuzu.
- Plugin marketplace.
- Native mobil uygulama (PWA yeterli).
- IDE eklentileri.
- Kod üzerinde vektör indeks/RAG.
- Multi-repo projeler.
- Telemetri.

---

## 4. Ana senaryolar

| # | Senaryo | Beklenen davranış |
|---|---|---|
| S1 | Paralel iş | Aynı repo'da üç thread açılır: Codex'e bug fix, Claude'a refactor, OpenCode'a (yerel model) dokümantasyon. Her biri ayrı worktree'de çalışır. Kenar çubuğunda canlı durum, süre ve maliyet görünür. |
| S2 | Review döngüsü | Diff'te birkaç satıra yorum yazılır ve toplu gönderilir. Agent düzeltir. Turn bazlı diff incelenir, bir hunk geri alınır. Commit → push → draft PR. |
| S3 | Telefondan onay | Dışarıdayken push bildirimi gelir. PWA'da onay kartı açılır, onay veya ret verilir. |
| S4 | Build pipeline | Tek cümlelik hedef → spec ve özellik listesi → sprint contract → kod → evaluator uygulamayı tarayıcıda test eder → başarısızsa en fazla 3 tur yeniden deneme → insan review'u. |
| S5 | Çapraz review | Codex'in yazdığı kodu Claude read-only olarak inceler. Bulgular diff yorumu olarak gelir. Seçilenler Codex'e gönderilir. |
| S6 | Ortak hafıza | `.viber-desktop/` güncellenir. AGENTS.md, CLAUDE.md ve skill dizinleri otomatik derlenir. Hangi agent açılırsa aynı kuralları görür. |
| S7 | Geri dönüş | Kötü giden bir turn'den sonra önceki checkpoint'e dönülür. Bu işlem de geri alınabilir. |
| S8 | Otomasyon | Her sabah 08:30'da çalışan bir görev: "Bağımlılıkları kontrol et, güncelle, testleri koş." Değişiklik varsa bildirim gelir. |
| S9 | Harness'lar arası devir | Claude'daki uzun bir thread'in bağlamı handoff özetiyle yeni bir Codex thread'ine aktarılır. |
| S10 | Arena | Aynı prompt üç sağlayıcıya paralel verilir. Diff'ler yan yana karşılaştırılır ve kazanan seçilir. |
| S11 | Dış agent erişimi | Claude Code (Viber Desktop dışında çalışan) Viber Desktop MCP'si üzerinden bir Codex thread'i başlatır. |
| S12 | Eval | Kendi görev setinde sağlayıcı/model kombinasyonları karşılaştırılır. Yönlendirme önerisi üretilir. |

---

## 5. Mimari

```
┌──────────────────── İstemciler ────────────────────┐
│ Web / PWA (React)     Electron kabuğu     viber-desktop CLI │        Dış agent'lar
└───────────────┬────────────────────────────────────┘             │
                │ WebSocket JSON-RPC 2.0 (+ token)                  │ MCP (stdio / HTTP)
┌───────────────▼───────────────────────────────────────────────────▼───┐
│ viber-desktop daemon (Node 24)                                                 │
│                                                                        │
│  RPC katmanı ─► Orchestrator.decide(state, command) ─► events[]        │
│                      │                                                 │
│                      ▼                                                 │
│  EventStore (SQLite WAL) ── aynı transaction ── Projector + Outbox     │
│                      │                                                 │
│                      ▼                                                 │
│  EffectWorker (outbox'ı tüketir): adaptör, git, süreç, bildirim        │
│                                                                        │
│  Live Bus (kalıcı olmayan delta'lar) ─► abone istemciler               │
│                                                                        │
│  Modüller: Policy · Memory · Verify/Pipeline · Automations · Git ·     │
│            Terminal · Notifier · MCP server · Evals                    │
│  Adapter Host                                                          │
└──┬───────────────┬──────────────────┬───────────────────────┬──────────┘
   │ JSON-RPC stdio │ stream-json     │ ACP stdio              │ süreç içi
 codex app-server  Claude Code CLI   opencode / grok / gemini   mock
   │                │                  │
   └──── cwd = thread çalışma alanı (~/.viber-desktop/worktrees/<proje>/<thread>) ────┘
```

### 5.1 Süreçler

- **`viber-desktop daemon`:** HTTP + WebSocket sunucusu, `127.0.0.1:7420` üzerinde. Web arayüzünün derlenmiş statik dosyalarını da sunar.
- **Codex:** Her Viber Desktop thread'i için ayrı bir `codex app-server` alt süreci açılır. Böylece süreç izole olur ve çöktüğünde yalnız o thread etkilenir.
- **Claude** — Her turda yerel CLI açılır ve kayıtlı oturum kimliğiyle devam edilir.
- **ACP:** Her thread için bir ACP agent alt süreci.
- **Süreç takibi** — Daemon tek yazıcı kilidi alır. Yalnız sahipliği doğrulanan alt süreçler kapatılabilir. Eski bir PID tek başına yeterli kanıt sayılmaz.

### 5.2 Veri akışı kuralları

- **Komutlar** (RPC'den, worker sonuçlarından, otomasyonlardan) Orchestrator'a gider. `decide` saf bir fonksiyondur: yan etki yapmaz, event üretir.
- **Event yazma:** Event ekleme, projeksiyon güncellemesi ve outbox kaydı tek SQLite transaction'ında yapılır. Daemon içinde tek yazar vardır; ekleme istekleri seri bir kuyruktan geçer.
- **Yan etkiler:** EffectWorker, outbox kayıtlarını işler (adaptör başlat, turn gönder, git işlemi, bildirim). Sonuçları yeniden komut olarak Orchestrator'a döner. Başarısız kayıtlar üstel geri çekilmeyle en fazla 5 kez denenir.
- **Adaptör event'leri:** Ingestor'dan geçip domain event'ine çevrilir ve event store'a eklenir. Token/çıktı delta'ları **kalıcı yazılmaz**: yalnızca Live Bus'tan yayınlanır. `item.completed` event'i tam metni kalıcı yazar.
- **Yeniden bağlanma:** Abone olan istemciye önce `fromSeq` sonrasındaki kalıcı event'ler gönderilir. Ardından çalışan item'ların bellekteki tampon içeriği sentetik `item.snapshot` olarak gelir, sonra canlı akış başlar.

---

## 6. Teknoloji yığını (kesin kararlar)

| Alan | Seçim |
|---|---|
| Dil / runtime | TypeScript 5.x `strict` + `noUncheckedIndexedAccess`, Node 24 LTS |
| Monorepo | pnpm workspaces, Turborepo (yalnızca task cache) |
| Lint / format | Biome |
| Test | Vitest (unit/integration), Playwright (e2e) |
| Şema / sözleşme | Zod v4 (`packages/contracts`); TS tipleri şemadan türetilir |
| Daemon HTTP/WS | Fastify 5 + `@fastify/websocket` + `@fastify/static` |
| Veritabanı | SQLite: `better-sqlite3` + Drizzle ORM + drizzle-kit migration'ları; WAL modu |
| ID | ULID, önekli: `prj_`, `thr_`, `trn_`, `itm_`, `apr_`, `cpt_`, `art_`, `cmt_`, `run_`, `aut_`, `tok_` |
| Süreç başlatma | `cross-spawn` (Windows `.cmd` shim'leri için), `tree-kill` |
| PTY | `node-pty` (Windows'ta ConPTY) |
| Komut ayrıştırma | Kendi ayrıştırıcımız (`packages/policy`, ADR-025) |
| Zamanlama | `croner` |
| Dosya izleme | `chokidar` |
| Loglama | `pino` (dosyaya + konsola) |
| Web UI | React 19, Vite, TanStack Router + Query, Zustand (event store'u besleyen istemci durumu), Tailwind CSS v4, shadcn/ui, `@tanstack/react-virtual` |
| Markdown / kod | `react-markdown` + `remark-gfm`, `shiki` |
| Diff | `@codemirror/merge` (yan yana), kendi birleşik (unified) görünümü; `diff` paketi ile parse |
| Terminal | `@xterm/xterm` + fit eklentisi |
| ANSI | `ansi-to-html` |
| Mermaid | `mermaid` (wiki ve artifact'ler için) |
| PWA / push | `vite-plugin-pwa`, `web-push` (VAPID) |
| Masaüstü | Electron + electron-builder (Win nsis, mac dmg, Linux AppImage) |
| MCP | `@modelcontextprotocol/sdk` |
| ACP | `@agentclientprotocol/sdk` (doğrula) |
| Claude | Claude Code CLI |
| Codex | Sistemde kurulu `codex` CLI'ının `app-server` alt komutu |
| Paketleme | `tsdown` veya `tsup` (daemon/cli bundle), Vite (web) |
| i18n | `i18next`; `tr` varsayılan, `en` ikincil |

Daemon, sistemdeki Node 24 ile çalışır. Bu yüzden native modüller Electron ABI'sine göre yeniden derlenmez. Electron yalnızca kabuktur.

---

## 7. Domain modeli ve normalize sözleşme

Tüm tipler `packages/contracts` içinde Zod şeması olarak tanımlanır. Aşağıdaki TypeScript özeti bağlayıcıdır.

```ts
type ProviderId = 'codex' | 'claude' | 'acp' | 'mock';
type PolicyMode = 'read_only' | 'supervised' | 'auto_edits' | 'auto' | 'full';
type NetworkMode = 'off' | 'on';
type ThreadRole = 'planner' | 'generator' | 'evaluator' | 'reviewer' | 'contender' | null;
type ThreadOrigin = 'user' | 'pipeline' | 'arena' | 'automation' | 'mcp' | 'handoff' | 'fork';

type ThreadStatus =
  | 'preparing'          // worktree/setup hazırlanıyor
  | 'idle'
  | 'running'
  | 'awaiting_approval'
  | 'awaiting_review'    // turn bitti, kullanıcı henüz görmedi
  | 'error'
  | 'interrupted'        // daemon yeniden başladı veya süreç öldü
  | 'archived';

interface Project {
  id: string; name: string; rootPath: string;
  createdAt: number; archivedAt?: number;
}

interface Thread {
  id: string; projectId: string;
  parentId?: string; runId?: string;
  role: ThreadRole; origin: ThreadOrigin; title: string;
  provider: ProviderId; acpAgent?: string;
  model?: string; reasoningEffort?: 'low' | 'medium' | 'high' | 'xhigh';
  workspace: { mode: 'local' | 'worktree'; path: string; branch?: string; baseRef?: string };
  policy: PolicyMode; network: NetworkMode;
  status: ThreadStatus;
  providerSessionId?: string;
  usage: Usage;                    // kümülatif
  createdAt: number; updatedAt: number; archivedAt?: number;
}

interface UserInput {
  text: string;
  images?: { uploadId: string }[];
  mentions?: { path: string }[];
  planOnly?: boolean;              // bu turn read_only + plan talimatı
}

interface Turn {
  id: string; threadId: string; seq: number;
  input: UserInput;
  status: 'running' | 'completed' | 'interrupted' | 'failed';
  checkpointBefore: string; checkpointAfter?: string;
  usage?: Usage; error?: string;
  startedAt: number; endedAt?: number;
}

interface Usage {
  inputTokens?: number; outputTokens?: number; cachedTokens?: number;
  costUsd?: number; contextPercent?: number;
}

type ItemBody =
  | { type: 'user_message'; text: string; images?: string[] }
  | { type: 'agent_message'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'command'; command: string; cwd: string; output: string; exitCode?: number }
  | { type: 'file_change'; changes: { path: string; kind: 'add' | 'modify' | 'delete' | 'rename'; from?: string }[] }
  | { type: 'tool_call'; server?: string; tool: string; input: unknown; output?: unknown; readOnly: boolean }
  | { type: 'web_search'; query: string }
  | { type: 'plan'; steps: { text: string; status: 'pending' | 'in_progress' | 'done' }[] }
  | { type: 'subagent'; description: string; childThreadId?: string }
  | { type: 'approval'; approvalId: string }
  | { type: 'artifact'; artifactId: string }
  | { type: 'notice'; level: 'info' | 'warn'; text: string }   // ör. "ağ kısıtı uygulanamıyor"
  | { type: 'error'; message: string; retryable: boolean };

type Item = ItemBody & {
  id: string; threadId: string; turnId: string; seq: number;
  status: 'started' | 'completed' | 'failed';
  startedAt: number; completedAt?: number;
};

interface ApprovalRequest {
  id: string; threadId: string; turnId: string;
  kind: 'command' | 'file_write' | 'file_read' | 'network' | 'mcp_tool' | 'other';
  summary: string;                 // insan okunur tek satır
  command?: string; cwd?: string; paths?: string[];
  tool?: string; input?: unknown;
  options: ('allow_once' | 'allow_session' | 'allow_project' | 'deny')[];
  rules?: string[];     // allow_project seçilirse kaydedilecek kurallar
  providerRef: unknown;            // adaptörün yanıtlamak için ihtiyaç duyduğu ham veri
}

interface ApprovalDecision {
  decision: 'allow_once' | 'allow_session' | 'allow_project' | 'deny';
  feedback?: string;
  decidedBy: 'user' | `rule:${string}` | 'guardian' | 'mode';
}
```

### 7.1 Event'ler

Her event aynı zarfla gelir: `{ seq, streamId, streamVersion, type, ts, payload }`.
- `seq`: global, monoton artan sıra numarası.
- `streamId`: thread id, project id, run id veya `system`.

| Event | Kalıcı | Payload özeti |
|---|---|---|
| `project.added` / `project.updated` / `project.archived` | ✔ | Project |
| `thread.created` / `thread.updated` / `thread.statusChanged` | ✔ | Thread / `{status, reason?}` |
| `turn.started` / `turn.completed` | ✔ | Turn |
| `item.started` / `item.completed` | ✔ | Item |
| `item.delta` | ✘ | `{itemId, field: 'text' \| 'output', append}` |
| `item.snapshot` | ✘ | Çalışan item'ın tamponu (yeniden bağlanmada) |
| `diff.updated` | ✘ | `{threadId, turnId, stats: {files, additions, deletions}}` (içerik `diff.get` ile alınır) |
| `approval.requested` / `approval.resolved` | ✔ | ApprovalRequest / ApprovalDecision |
| `usage.updated` | ✔ (turn sonunda), ✘ (ara) | Usage |
| `checkpoint.created` / `checkpoint.restored` | ✔ | Checkpoint |
| `artifact.created` | ✔ | Artifact |
| `comment.created` / `comment.updated` | ✔ | Comment |
| `queue.updated` | ✔ | `{threadId, queued: UserInput[]}` |
| `run.updated` | ✔ | Pipeline/arena/eval durumu |
| `automation.fired` / `automation.updated` | ✔ | |
| `memory.compiled` / `memory.drift` / `memory.proposal` | ✔ | |
| `terminal.data` / `terminal.exit` | ✘ | Yalnızca abone istemciye |
| `system.notice` | ✔ | Daemon uyarıları |

---

## 8. Kalıcılık

**Konumlar:**
- Veri kökü: `~/.viber-desktop/` (Windows'ta `%USERPROFILE%\.viber-desktop`). `VIBER_DESKTOP_HOME` ile değiştirilebilir.

```
~/.viber-desktop/
  viber-desktop.db            # SQLite
  config.jsonc        # global ayarlar (§18.1)
  policy.jsonc        # global kurallar
  memory/user.md      # global kullanıcı hafızası
  worktrees/<proje-slug>/<thread-id>/
  data/uploads/  data/artifacts/<threadId>/
  logs/daemon.log  logs/raw/<threadId>.jsonl   # ham sağlayıcı event'leri, 30 gün
  run/pids.json  run/daemon.lock
  vapid.json
```

### 8.1 Şema (Drizzle ile birebir karşılığı yazılır)

```sql
CREATE TABLE events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  stream_id TEXT NOT NULL, stream_version INTEGER NOT NULL,
  type TEXT NOT NULL, payload TEXT NOT NULL, ts INTEGER NOT NULL,
  UNIQUE (stream_id, stream_version));
CREATE TABLE outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT, event_seq INTEGER NOT NULL,
  kind TEXT NOT NULL, payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',      -- pending|done|failed
  attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER, last_error TEXT,
  created_at INTEGER NOT NULL);
CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, root_path TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL, archived_at INTEGER);
CREATE TABLE threads (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, parent_id TEXT, run_id TEXT,
  role TEXT, origin TEXT NOT NULL, title TEXT NOT NULL, provider TEXT NOT NULL, acp_agent TEXT,
  model TEXT, reasoning_effort TEXT, workspace_mode TEXT NOT NULL, workspace_path TEXT NOT NULL,
  branch TEXT, base_ref TEXT, policy_mode TEXT NOT NULL, network TEXT NOT NULL,
  status TEXT NOT NULL, provider_session_id TEXT, usage TEXT NOT NULL DEFAULT '{}',
  queued TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER);
CREATE TABLE turns (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, seq INTEGER NOT NULL,
  input TEXT NOT NULL, status TEXT NOT NULL, checkpoint_before TEXT, checkpoint_after TEXT,
  usage TEXT, error TEXT, started_at INTEGER NOT NULL, ended_at INTEGER, UNIQUE (thread_id, seq));
CREATE TABLE items (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, turn_id TEXT NOT NULL,
  seq INTEGER NOT NULL, type TEXT NOT NULL, status TEXT NOT NULL, body TEXT NOT NULL,
  started_at INTEGER NOT NULL, completed_at INTEGER);
CREATE INDEX items_thread ON items (thread_id, seq);
CREATE TABLE approvals (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, turn_id TEXT NOT NULL,
  kind TEXT NOT NULL, request TEXT NOT NULL, decision TEXT, decided_by TEXT,
  created_at INTEGER NOT NULL, decided_at INTEGER);
CREATE TABLE checkpoints (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, turn_id TEXT,
  kind TEXT NOT NULL,                          -- before|after|manual|pre_restore
  ref TEXT NOT NULL, commit_sha TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE artifacts (id TEXT PRIMARY KEY, thread_id TEXT, run_id TEXT, turn_id TEXT,
  kind TEXT NOT NULL,   -- plan|spec|features|contract|eval|walkthrough|screenshot|report|handoff|other
  title TEXT NOT NULL, path TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
  created_at INTEGER NOT NULL);
CREATE TABLE comments (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL,
  target_type TEXT NOT NULL,                   -- diff|artifact
  target_ref TEXT,                             -- checkpoint aralığı veya artifact id
  path TEXT, start_line INTEGER, end_line INTEGER, snippet TEXT,
  body TEXT NOT NULL, author TEXT NOT NULL,    -- user | reviewer:<provider>
  severity TEXT, status TEXT NOT NULL,         -- draft|sent|resolved|dismissed
  created_at INTEGER NOT NULL);
CREATE TABLE runs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL,
  kind TEXT NOT NULL,                          -- pipeline|arena|eval
  state TEXT NOT NULL, config TEXT NOT NULL, data TEXT NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE automations (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, name TEXT NOT NULL,
  schedule TEXT NOT NULL, timezone TEXT NOT NULL,
  kind TEXT NOT NULL,                          -- new_thread|thread_wakeup
  thread_id TEXT, provider TEXT NOT NULL, acp_agent TEXT, model TEXT,
  policy_mode TEXT NOT NULL, prompt TEXT NOT NULL,
  catch_up_hours INTEGER NOT NULL DEFAULT 12, enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at INTEGER, next_run_at INTEGER);
CREATE TABLE automation_runs (id TEXT PRIMARY KEY, automation_id TEXT NOT NULL, thread_id TEXT,
  status TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER, noop INTEGER);
CREATE TABLE tokens (id TEXT PRIMARY KEY, hash TEXT NOT NULL, label TEXT NOT NULL,
  scopes TEXT NOT NULL, created_at INTEGER NOT NULL, last_used_at INTEGER, revoked_at INTEGER);
CREATE TABLE push_subscriptions (id TEXT PRIMARY KEY, token_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE, keys TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE eval_results (id TEXT PRIMARY KEY, run_id TEXT NOT NULL, task_id TEXT NOT NULL,
  provider TEXT NOT NULL, model TEXT, attempt INTEGER NOT NULL, success INTEGER NOT NULL,
  duration_ms INTEGER, usage TEXT, thread_id TEXT, created_at INTEGER NOT NULL);
```

---

## 9. Daemon API

**Bağlantı.**
- WebSocket adresi: `ws://127.0.0.1:7420/rpc`. Token `Authorization: Bearer <token>` başlığıyla ya da (yalnızca tarayıcıda) ilk mesajdaki `hello.token` alanıyla gönderilir.
- Protokol JSON-RPC 2.0'dır.
- İlk çağrı `hello {token?, clientName, protocolVersion: 1}`, yanıtı `{serverVersion, scopes, capabilities}`.

**Hata formatı:** `{ code, message, data: { viberCode } }`. `viberCode` şu değerleri alabilir: `UNAUTHORIZED`, `FORBIDDEN_SCOPE`, `NOT_FOUND`, `INVALID_STATE`, `PROVIDER_UNAVAILABLE`, `POLICY_DENIED`, `GIT_ERROR`, `VALIDATION`.

**Scope'lar:**
- `read`: get, list, subscribe, diff ve dosya okuma.
- `control`: thread/turn işlemleri, yorum, review, git commit/push/PR, terminal.
- `approve`: onay yanıtlama.
- `admin`: ayarlar, politika, token, otomasyon, servis.

### 9.1 Metotlar

| Metot | Params | Sonuç | Scope |
|---|---|---|---|
| `hello` | `{clientName, protocolVersion, token?}` | `{serverVersion, scopes}` | — |
| `events.subscribe` | `{streams: string[] \| '*', fromSeq?}` | `{subscriptionId, headSeq}` | read |
| `events.unsubscribe` | `{subscriptionId}` | `{}` | read |
| `project.list` / `project.add` / `project.update` / `project.archive` | `{rootPath, name?}` vb. | Project | read/control |
| `fs.listDirs` | `{path}` | `{dirs}` (proje seçme otomatik tamamlama) | control |
| `file.search` | `{threadId, query, limit?}` | `{paths}` (`git ls-files` + bulanık eşleme) | read |
| `file.read` | `{threadId, path, startLine?, endLine?}` | `{content}` | read |
| `provider.status` | `{}` | Her sağlayıcı için `{installed, version, authenticated, capabilities}` | read |
| `provider.models` | `{provider, acpAgent?}` | `ModelInfo[]` | read |
| `provider.commands` | `{provider, projectId}` | `ProviderCommand[]`; proje güvenilir değilse boş | read |
| `provider.limits` | `{provider}` | `UsageWindow[]` | read |
| `thread.list` | `{projectId?, status?, includeArchived?}` | `Thread[]` | read |
| `thread.get` | `{threadId}` | `{thread, turns, items, pendingApprovals, queued}` | read |
| `thread.start` | `{projectId, provider, acpAgent?, model?, reasoningEffort?, workspaceMode?, baseRef?, policy?, network?, title?, input}` | Thread | control |
| `thread.rename` / `thread.archive` / `thread.unarchive` | | | control |
| `thread.fork` | `{threadId, beforeTurnId?}` (konuşmanın ve dosyaların o anki hâli; ADR-021) | Thread | control |
| `thread.configure` | `{threadId, provider?, model?, reasoningEffort?, policy?, network?, team?}` | Thread | control |
| `thread.handoff` | `{threadId, toProvider, toModel?, summary}` | Thread | control |
| `thread.resume` | `{threadId}` (interrupted thread'i sağlayıcı oturumundan devam ettirir) | | control |
| `turn.start` | `{threadId, input}` | Turn | control |
| `turn.steer` | `{threadId, input}` (desteklenmiyorsa kuyruğa ekler) | `{steered: boolean}` | control |
| `turn.interrupt` | `{threadId}` | | control |
| `queue.update` | `{threadId, queued: UserInput[]}` | | control |
| `approval.respond` | `{approvalId, decision, feedback?}` | | approve |
| `checkpoint.list` | `{threadId}` | `Checkpoint[]` | read |
| `checkpoint.create` | `{threadId, label?}` | Checkpoint | control |
| `checkpoint.restore` | `{threadId, checkpointId}` | `{preRestoreCheckpointId}` | control |
| `diff.get` | `{threadId, scope: 'turn' \| 'thread' \| 'uncommitted' \| 'range', turnId?, from?, to?}` | `{files: DiffFile[]}` | read |
| `diff.revertHunk` | `{threadId, path, hunkIndex, scopeRef}` | | control |
| `diff.revertFile` | `{threadId, path, toRef}` | | control |
| `comment.create` / `comment.update` / `comment.delete` / `comment.list` | | | control/read |
| `review.send` | `{threadId, commentIds, extraText?}` | Turn | control |
| `review.cross` | `{threadId, provider?, model?}` | Thread (reviewer) | control |
| `git.status` | `{threadId}` | `{branch, ahead, behind, dirty, files}` | read |
| `git.suggestCommitMessage` | `{threadId}` | `{message}` | control |
| `git.commit` | `{threadId, message, paths?}` | `{sha}` | control |
| `git.info` / `git.init` | `{projectId}` | GitInfo | read/control |
| `git.apply` | `{threadId}` (görevin dosyalarını proje klasörüne birleştirir) | MergeResult | admin |
| `git.push` | `{threadId, branch}` | PushResult | admin |
| `git.createPr` | `{threadId, branch, title, body?}` | PullRequestResult | admin |
| `git.mergeInto` | `{threadId, targetBranch, strategy: 'merge' \| 'squash'}` | | control |
| `app.status` | `{threadId}` | AppStatus | read |
| `app.start` / `app.stop` | `{threadId, command}` / `{threadId}` | AppStatus | admin |
| `terminal.open` | `{threadId, cols, rows}` | TerminalView | admin |
| `terminal.input` / `terminal.resize` / `terminal.close` | | | admin |
| `artifact.list` / `artifact.get` | `{threadId? \| runId?}` | | read |
| `memory.status` / `memory.compile` | `{projectId}` / `{projectId,revision}` | MemoryStatus | read/control |
| `memory.save` | `{projectId,revision,document,text}` | MemoryStatus | admin |
| `worktree.overlaps` | `{projectId}` | OverlapReport | read |
| `memory.import.preview` / `memory.import.apply` | `{projectId}` | `{proposedFiles: {path, content}[]}` | control |
| `memory.proposals.list` / `memory.proposals.accept` / `memory.proposals.reject` | | | control |
| `pipeline.start` | `{projectId, goal, config?}` | Run | control |
| `pipeline.control` | `{runId, action: 'approve_spec' \| 'pause' \| 'resume' \| 'abort' \| 'take_over'}` | | control |
| `arena.start` | `{projectId, input, contenders: {provider, model?, acpAgent?}[]}` | Run | control |
| `arena.pick` | `{runId, threadId}` | | control |
| `automation.list` / `automation.create` / `automation.update` / `automation.delete` / `automation.runNow` | | | admin |
| `policy.get` | `{projectId}` | `PolicyStatus` | admin |
| `policy.set` | `{projectId, revision, rules}` | `PolicyStatus` | admin |
| `policy.test` | `{projectId, command}` | `{decision, matches}` | read |
| `settings.get` / `settings.set` | | | admin |
| `token.list` / `token.create` / `token.revoke` | `{label, scopes}` | `{token}` (yalnızca bir kez gösterilir) | admin |
| `push.vapidPublicKey` / `push.subscribe` / `push.test` | | | read |
| `worktree.usage` / `worktree.gc` | | | read/admin |
| `stats.query` | `{from, to, groupBy: 'provider' \| 'model' \| 'day' \| 'project'}` | | read |
| `eval.start` / `eval.list` / `eval.get` | | | admin/read |

**Sunucudan gelen bildirimler:** `event` (tek event), `events.batch` (replay), `terminal.data`, `terminal.exit`.

**HTTP uçları:**
- `GET /`: web arayüzü.
- `GET /api/health`: kimlik doğrulamasız; yalnızca `{ok, version}` döner.
- `GET /api/artifacts/:id/raw`: token ister; artifact dosyasını döner.
- `GET /api/uploads/:id`: token ister.
- `POST /api/uploads`: multipart; görsel yükleme, en fazla 20 MB.

---

## 10. Adaptörler

### 10.1 Ortak arayüz (`packages/adapters/adapter-sdk`)

```ts
interface ProviderAdapter {
  id: ProviderId;
  detect(): Promise<{ installed: boolean; version?: string; authenticated: boolean; hint?: string }>;
  listModels(ctx?: { acpAgent?: string }): Promise<ModelInfo[]>;
  capabilities(ctx?: { acpAgent?: string }): AdapterCapabilities;
  start(opts: SessionOptions, sink: AdapterSink): Promise<ProviderSession>;
  resume(providerSessionId: string, opts: SessionOptions, sink: AdapterSink): Promise<ProviderSession>;
  oneShot?(prompt: string, opts: { cwd: string; model?: string }): Promise<string>;  // commit mesajı, guardian, handoff vb.
}

interface AdapterCapabilities {
  steer: boolean; interrupt: boolean; resume: boolean; images: boolean;
  reasoningEffort: boolean; planMode: boolean; nativeSubagents: boolean;
  enforcesNetworkOff: boolean; enforcesSandbox: boolean; canInterceptAllTools: boolean;
}

interface SessionOptions {
  cwd: string; model?: string; reasoningEffort?: string;
  policy: EffectivePolicy;            // §12.2
  systemPromptAppend: string;         // §13.6
  mcpServers: McpServerConfig[];      // .viber-desktop/mcp.json + dahili viber-desktop MCP
  env: Record<string, string>;        // filtrelenmiş ortam (§12.6)
}

interface ProviderSession {
  providerSessionId: string;
  sendTurn(input: ResolvedInput): Promise<void>;     // turn bitince sink.turnCompleted
  steer?(input: ResolvedInput): Promise<void>;
  interrupt(): Promise<void>;
  updatePolicy(policy: EffectivePolicy): Promise<void>;
  dispose(): Promise<void>;
}

interface AdapterSink {
  emit(e: AdapterEvent): void;        // itemStarted | itemDelta | itemCompleted | plan | usage | diffHint | notice | turnCompleted | error
  requestApproval(req: Omit<ApprovalRequest, 'id' | 'threadId' | 'turnId'>): Promise<ApprovalDecision>;
  raw(direction: 'in' | 'out', payload: unknown): void;   // logs/raw/<thread>.jsonl
}
```

Her adaptörün paketi şunları içerir:
1. Adaptör kodu.
2. Ham event → normalize event dönüşümünü test eden fixture testleri (`fixtures/<provider>/*.jsonl` → beklenen snapshot).
3. `VIBER_DESKTOP_LIVE=1` ile çalışan duman testi (smoke test).

`VIBER_DESKTOP_RECORD=1` açıkken canlı oturumların ham event'leri fixture olarak kaydedilir.

### 10.2 Codex adaptörü

- **Başlatma:** `codex app-server` alt süreç olarak başlatılır. Taşıma stdio üzerinden satır sonlu JSON-RPC'dir. Sıra: `initialize` → `thread/start {cwd, model, sandbox/approval ayarları, config geçersiz kılmaları}`. Devam ettirmek için `thread/resume`.
- **Turn:** `turn/start {threadId, input: [text, localImage...]}`.
- **Kesme:** `turn/interrupt`.
- **Steer:** Protokol destekliyorsa (doğrula) kullanılır. Desteklemiyorsa `capabilities.steer = false` olur ve mesaj kuyruğa alınır.
- **Model listesi:** `model/list` (doğrula). Bulunamazsa kullanıcı ayarındaki listeye düşülür.
- **MCP:** Oturum başlangıcında config geçersiz kılmasıyla verilir (doğrula). Bu mümkün değilse `-c mcp_servers.<ad>.command=...` argümanlarıyla süreç başlatılır.

**Event eşlemesi (beklenen; üretilen şemadan doğrula):**

| Codex | Viber Desktop |
|---|---|
| `thread/started` | `providerSessionId` kaydı |
| `turn/started` | `turn.started` |
| `item/started` (`agentMessage`, `reasoning`, `commandExecution`, `fileChange`, `mcpToolCall`, `webSearch`, …) | `item.started` (§7 tiplerine eşle) |
| `item/agentMessage/delta`, `item/reasoning/*Delta` | `item.delta` (text) |
| `item/commandExecution/outputDelta` | `item.delta` (output) |
| `item/completed` | `item.completed` |
| `turn/plan/updated` | `plan` item'ı (turn başına tek; güncellenir) |
| `turn/diff/updated` | `diffHint` → Viber Desktop kendi diff'ini hesaplar (§11.4) |
| `thread/tokenUsage/updated` | `usage` |
| `turn/completed` | `turnCompleted(status)` |
| Sunucudan istek: `item/commandExecution/requestApproval` | `requestApproval(kind: command)` → yanıt `accept` / `acceptForSession` / `decline` |
| Sunucudan istek: `item/fileChange/requestApproval` | `requestApproval(kind: file_write)` |
| `error` | `error` |

### 10.3 Claude adaptörü

- Yerel Claude Code süreci stream-json ile haberleşir. Oturum kimliği --resume ile sürdürülür. Aktif tura ek giriş sıraya alınır.
- Giriş resmi claude auth login akışıyla yapılır. API anahtarı ortamdan aktarılmaz. Hesap koşulları sağlayıcıya bağlıdır.
- Salt okunur tur Read, Grep ve Glob ile sınırlıdır. Üretimde Edit, Write ve Bash eklenir. Yazma ve komut talepleri stdio onay akışına gider. Oturum izinlerini CLI değil Viber Desktop hatırlar. CLI kendi salt okunur komut listesini sormadan çalıştırır.
- Her komut görev dizininde başlar (`CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR`). Arka plan komutları kapalıdır, çünkü CLI tur bitince kapanır. Durdurma ve tur sonu bütün alt süreç ağacını kapatır.
- Aşağıdaki genişletilmiş olay haritası gelecekteki araçları da içerir. Desteklenen araçlar yukarıdaki izin listesiyle sınırlıdır.

| CLI | Viber Desktop |
|---|---|
| `system` / `init` | `providerSessionId`, model, tool listesi |
| `stream_event` text delta | `agent_message` delta |
| `stream_event` thinking delta | `reasoning` delta |
| `tool_use` Bash (+ `tool_result`) | `command` (çıktı ve exit code sonuçtan ayrıştırılır) |
| `tool_use` Edit / Write / MultiEdit / NotebookEdit | `file_change` |
| `tool_use` Read / Grep / Glob / LS | `tool_call` (`readOnly: true`, sıkıştırılmış gösterim) |
| `tool_use` Task / Agent | `subagent` |
| `tool_use` TodoWrite | `plan` |
| `tool_use` WebFetch / WebSearch | `web_search` / `tool_call` |
| `tool_use` `mcp__<server>__<tool>` | `tool_call` (server ve tool ayrıştırılır) |
| `tool_use` ExitPlanMode | `artifact` (kind `plan`) + "Planı uygula" butonu |
| `result` | `usage` (`total_cost_usd` dahil) + `turnCompleted` |

### 10.4 ACP adaptörü (genel)

- Agent kayıt defteri §18.1'deki `providers.acp.agents`'tadır. Her kayıt `{id, label, command, args, env}` alanlarını içerir.
- **Akış:** `initialize` (istemci yetenekleri: `fs.readTextFile` ve `fs.writeTextFile` true, `terminal` false) → `session/new {cwd, mcpServers}`. Devam ettirme, agent destekliyorsa `session/load` ile yapılır. Turn `session/prompt` ile başlar, kesme `session/cancel` ile yapılır.
- **Dosya erişimi:** `fs/*` istekleri Viber Desktop'tan geçer. Yazma yalnızca thread çalışma alanında serbesttir; dışına yazma isteği reddedilir.
- **Event eşlemesi:**

| ACP | Viber Desktop |
|---|---|
| `session/update` `agent_message_chunk` | `agent_message` delta |
| `session/update` `agent_thought_chunk` | `reasoning` |
| `tool_call` (`kind: execute`) | `command` |
| `tool_call` (`kind: edit` / `delete` / `move`) | `file_change` |
| `tool_call` (diğer) | `tool_call` |
| `tool_call_update` | delta / completed |
| `plan` | `plan` |
| `session/request_permission` | `requestApproval` → seçenek id'sine eşle |
| `session/prompt` yanıtı (`stopReason`) | `turnCompleted` |

- **Varsayılan kayıtlar** (`viber-desktop doctor` hepsini dener; doğrula):
  - `opencode` → `opencode acp`
  - `grok` → `grok` + ACP bayrağı (Grok Build CLI dokümanından doğrula)
  - `gemini` → `agy acp`, giriş için `agy acp --login`

  Bulunamayan kayıtlar devre dışı gösterilir.

### 10.5 Mock adaptörü

- `fixtures/mock-scenarios/*.json` dosyalarındaki senaryoları zamanlamalarıyla oynatır. Senaryo adımları: `message` (delta'lı), `reasoning`, `command` (gerçekten çalıştırmaz, çıktı senaryoda), `writeFile` (çalışma alanına **gerçekten** yazar), `approval` (karar senaryoya göre dallanır), `plan`, `usage`, `fail`, `sleep`.
- Prompt metni `#scenario:<ad>` içeriyorsa o senaryo seçilir. Yoksa `echo` senaryosu çalışır.
- Tüm integration ve e2e testleri bu adaptörle çalışır.

---

## 11. Çalışma alanı: worktree, checkpoint, diff, git

### 11.1 Worktree

1. Yol: `~/.viber-desktop/worktrees/<proje-slug>/<thread-id>`. Branch: `viber-desktop/<başlık-slug>-<thread-id son 6 karakter>`. Başlangıç noktası: `baseRef` (varsayılan: proje klasörünün o anki hâli, commit edilmemiş dosyalar dahil; ADR-017).
2. Komut: `git worktree add -b <branch> <path> <baseRef>`. Windows'ta önce repo'ya `git config core.longpaths true` uygulanır.
3. `.viber-desktop/config.jsonc` içindeki `worktree.copy` listesinde olan, git'e dahil olmayan dosyalar (ör. `.env.local`) kopyalanır.
4. Proje `setup` komutları sırayla çalıştırılır. Çıktı thread zaman çizelgesinde `command` item'ı olarak görünür. Bu sırada thread durumu `preparing`'dir. Setup hata verirse thread `error` durumuna geçer; "Yeniden dene" ve "Setup'sız devam et" seçenekleri sunulur.
5. Çalışma alanının `.git/info/exclude` dosyasına `.viber-desktop-artifacts/` eklenir.
6. **Local mod:** Thread doğrudan proje kökünde çalışır. Aynı projede aynı anda yalnızca bir local thread `running` olabilir.

### 11.2 Checkpoint (gizli ref; kullanıcının branch'ine commit atılmaz)

```
capture(ws, threadId, n, kind):
  tmpIndex = <git-dir>/viber-desktop-index-<ulid>
  GIT_INDEX_FILE=tmpIndex git read-tree HEAD
  GIT_INDEX_FILE=tmpIndex git add -A                # .gitignore'a uyar, untracked dosyalar dahil
  tree   = GIT_INDEX_FILE=tmpIndex git write-tree
  commit = git commit-tree <tree> -p HEAD -m "viber-desktop <threadId> #<n> <kind>"
  git update-ref refs/viber-desktop/checkpoints/<threadId>/<n>-<kind> <commit>
  tmpIndex silinir

restore(ws, target):
  pre = capture(..., kind = pre_restore)            # restore işlemi de geri alınabilir
  aynı thread ve HEAD şartı denetlenir, staged değişiklik varsa durulur
  geçici index ile pre ve target arasında git read-tree -m -u çalıştırılır
  doğrulama: capture'ın tree'si == target^{tree}; değilse hata
```

- Her turn'den önce `before`, sonra `after` checkpoint'i alınır. Kullanıcı ayrıca `manual` checkpoint alabilir.
- HEAD değişirse (agent commit attıysa) diff'ler yine checkpoint commit'leri arasında hesaplanır.
- Worktree GC checkpoint ref'lerini korur. Ref temizliği ayrı bir karardır.

### 11.3 Diff kapsamları

| Kapsam | Hesaplama |
|---|---|
| `turn` | `git diff <before> <after>` (turn sürerken `<before>` ile geçici snapshot arası) |
| `thread` | `git diff $(merge-base baseRef HEAD) <güncel snapshot>` |
| `uncommitted` | `git diff HEAD <güncel snapshot>` |
| `range` | `git diff <from> <to>` |

- Turn sürerken `file_change` item'ları tamamlandıkça (1 sn debounce) geçici snapshot alınır (ref yazılmaz) ve `diff.updated` yayınlanır.
- `DiffFile` yapısı: `{path, oldPath?, status, additions, deletions, binary, hunks: {header, oldStart, oldLines, newStart, newLines, lines}[]}`.

### 11.4 Hunk ve dosya geri alma

- **Hunk:** Seçili hunk'tan tek hunk'lık bir patch üretilir ve çalışma alanına `git apply -R --whitespace=nowarn` ile uygulanır; index'e dokunulmaz. Uygulanamazsa `GIT_ERROR` döner ve UI "çakışma" der.
- **Dosya:** `git restore --source=<toRef> --worktree -- <path>`. Hedef ref'te dosya yoksa silinir.

### 11.5 Git işlemleri

- **`git.suggestCommitMessage`:** Kullanılan sağlayıcı sırasıyla `settings.utility.provider`, `claude` (haiku), `codex`. Diff ilk 30 KB ile kırpılır. Conventional commit formatında, Türkçe veya İngilizce (proje ayarına göre) mesaj üretilir. Hiçbir sağlayıcı yoksa şablon mesaj kullanılır.
- **Commit:** `git add -A` (veya seçili yollar) + `git commit`. Mevcut branch korumalı bir branch'se (`protectedBranches`) hata verir.
- **Push:** `git push -u origin <branch>`. Korumalı branch'e push ve `--force` her durumda engellenir.
- **PR:** `gh pr create --draft --title --body` (body = thread özeti + test sonuçları). `gh` yoksa karşılaştırma URL'si döner.
- **`git.mergeInto`:** Arena kazananı ve pipeline sonu için. Hedef branch proje kökünde checkout edilmez; geçici worktree'de merge yapılır.

### 11.6 GC ve disk

- Arşivlenmiş worktree için varsayılan bekleme süresi 7 gündür. GC yalnızca doğrulanmış, paylaşılmayan ve tamamen temiz dizinlerde git worktree remove çalıştırır. İzlenmeyen veya yok sayılan dosya varsa dizin korunur. Zorla silme yapılmaz. Branch ve checkpoint referansları saklanır.
- Disk kullanımı her worktree için asenkron hesaplanır ve 10 dakika önbelleklenir. Toplam `worktree.maxTotalGB`'ı (varsayılan 50) aşarsa UI uyarır ve yeni worktree oluşturmadan önce onay ister.
- `node_modules` şişmesine karşı README, pnpm (paylaşımlı store) kullanılmasını önerir.

---

## 12. Politika ve güvenlik

### 12.1 Modlar

| Mod | Anlam |
|---|---|
| `read_only` | Okur, yazmaz. Yazan komut ve düzenlemeler reddedilir. Plan, review ve evaluator rolleri bu modda çalışır. |
| `supervised` | Okuma serbest. Her dosya yazma ve okuma dışı komut onay ister. |
| `auto_edits` | Çalışma alanı içinde düzenleme serbest. Komutlar sağlayıcı sandbox'ı içinde serbest. Sandbox dışı işler, ağ erişimi ve sandbox'sız sağlayıcıdaki komutlar → kurallar → kullanıcı. |
| `auto` | `auto_edits` + eşleşmeyen onay istekleri guardian'a gider (açıksa ve kategori düşük riskliyse). Guardian'a gitmeyen ya da guardian'ın onaylamadığı her şey kullanıcıya düşer. |
| `full` | Her şey serbest. Deny kuralları yalnızca araya girilebilen sağlayıcılarda uygulanır. |

**Varsayılanlar:**
- Worktree thread → `auto_edits`.
- Local thread → `supervised`.
- Planner, evaluator ve reviewer → `read_only`.
- Ağ: `off`.

### 12.2 Sağlayıcı eşlemesi (doğrula ve birim testiyle sabitle)

| Mod | Codex | Claude | ACP |
|---|---|---|---|
| `read_only` | sandbox `read-only`, approval `never` | `plan` ve yalnız okuma araçları | Yazma/çalıştırma izinleri otomatik reddedilir; `fs/write` reddedilir |
| `supervised` | `read-only` + `on-request` | `manual` ve stdio onayı | Tüm izin istekleri akışa |
| `auto_edits` | `workspace-write` + `on-request`, network kapalı | `acceptEdits` + sandbox (varsa); Bash → akış | edit türü izinli, gerisi akışa |
| `auto` | `auto_edits` ile aynı | `auto_edits` ile aynı | `auto_edits` ile aynı |
| `full` | `danger-full-access` + `never` | `bypassPermissions` + PreToolUse hook'u deny kurallarını uygular | `allow_always` seçilir; deny kuralları yine uygulanır |

- "Akış" = §12.3'teki karar akışı.
- **Codex `full`:** Deny kuralları araya girilemediği için uygulanamaz. UI'da mod seçilirken bu uyarı gösterilir.
- **Ağ `off`:**
  - Codex: workspace-write network erişimi kapalı.
  - Claude: sandbox ağı kapalı; WebFetch/WebSearch akışa düşer.
  - ACP: uygulanamaz. Thread'e bir `notice` item'ı eklenir.
- Uygulanamayan kısıtlar her zaman thread başında `notice` item'ı olarak gösterilir.

### 12.3 Onay karar akışı

```
istek → normalize (ApprovalRequest)
  → kurallar motoru (builtin + global + proje)
      deny  → reddet, feedback = kural sebebi
      ask → kullanıcı
      tam oturum eşleşmesi veya allow → izin ver (allow_once)
      eşleşme yok:
        mod full                                        → allow (decidedBy: mode)
        mod auto & guardian açık & kategori uygun       → guardian → allow | kullanıcıya
        diğer                                           → kullanıcı
  → kullanıcı: approval.requested + bildirim → approval.respond
     allow_session → aynı thread içinde komutun tamamı ve cwd veya okunan ya da yazılan yolların tamamı eşleşmelidir. deny ve ask önce gelir. Tekrarında geçerli olmayacaksa seçenek gösterilmez.
```

### 12.4 Kurallar motoru

Global kurallar `~/.viber-desktop/policy.jsonc`'te, proje kuralları `<repo>/.viber-desktop/policy.jsonc`'tedir.

```jsonc
{
  "rules": [
    { "id": "allow-tests", "kind": "command", "match": "glob:pnpm test*", "decision": "allow" },
    { "id": "deny-prod-db", "kind": "command", "match": "regex:psql .*prod", "decision": "deny",
      "reason": "Prod veritabanına erişim yasak." },
    { "id": "ask-env", "kind": "file_read|file_write", "match": "glob:**/.env*", "decision": "ask" }
  ]
}
```

**Kurallar:**
- `kind`: `command`, `file_read`, `file_write`, `network`, `mcp_tool`; `|` ile birleştirilebilir.
- `match`: `glob:`, `regex:` veya `exact:` önekli.
- **Öncelik:** eşleşen tüm kurallar toplanır; `deny` > `ask` > `allow`.
- **Bileşik komutlar:** `&&`, `||`, `;`, `|` ve `$(...)` içeren komutlar parçalara ayrılır ve her parça ayrı değerlendirilir. Herhangi bir parça `deny` ise tüm komut `deny` olur. Ayrıştırma başarısız olursa karar `ask`'tir. `$(...)`, değişken ve yönlendirme ayrıştırılmaz, sorulur (ADR-025).
- **`policy.test`:** Hangi kuralların eşleştiğini gösteren bir karar izi (trace) döner. UI'daki "Bu komut ne olur?" kutusu bunu kullanır.
- **Bu projede hep izin ver:** Kural kullanıcının dosyasına proje yoluyla yazılır, depoya yazılmaz.

**Silinemeyen yerleşik kurallar (builtin):**

| id | Karar | Kapsam |
|---|---|---|
| `builtin-rm-root` | deny | `rm -rf` / `Remove-Item -Recurse`; hedef `/`, `~`, `C:\` veya ev dizini kökü |
| `builtin-force-push-protected` | deny | Korumalı branch'e `git push --force` / `-f` / `+ref` |
| `builtin-secrets-read` | deny | `~/.ssh/**`, `~/.aws/**`, `~/.viber-desktop/viber-desktop.db`, `~/.viber-desktop/vapid.json`, `**/id_rsa*` okuma |
| `builtin-outside-write` | ask | Thread çalışma alanı dışına yazma |
| `builtin-pipe-shell` | ask | `curl ... \| sh` ve `iwr ... \| iex` desenleri |
| `builtin-readonly-commands` | allow | `ls`, `cat`, `head`, `tail`, `rg`, `grep`, `find` (`-delete` ve `-exec` hariç), `git status/diff/log/show/branch`, `pwd`, `echo`, `wc`, `which`, `Get-ChildItem`, `Get-Content` |
| `builtin-file-commands` | allow | Yalnızca `auto_edits` modunda, görev dizini içinde: `mkdir`, `touch`, `cp`, `mv`, `rmdir`, `rm [-f] dosya` |

### 12.5 Guardian (opsiyonel; `features.guardian`, varsayılan kapalı)

- Kullanılan sağlayıcı `settings.utility`'dir (varsayılan Claude haiku). Çağrı `oneShot` ile yapılır, tool kullanılmaz.
- **Girdi:** İstek, son 3 kullanıcı mesajı ve thread başlığı. **Çıktı:** `{"decision":"allow"|"escalate","reason":"..."}`.
- **Kapsam:** Yalnızca `command` ve `file_write` (çalışma alanı içi) kategorilerine uygulanır. `network`, çalışma alanı dışı işler ve `mcp_tool` hiçbir zaman guardian'a gitmez.
- Guardian hiçbir zaman tek başına reddetmez; yalnızca izin verir ya da kullanıcıya yükseltir.
- Tüm kararları loglanır ve UI'da "guardian" etiketiyle gösterilir.

### 12.6 Ortam değişkeni filtresi

- Agent süreçlerine giden ortamdan `*TOKEN*`, `*SECRET*`, `*PASSWORD*`, `*_KEY` desenleri çıkarılır.
- İstisnalar: adaptöre özel izin listesi (`OPENAI_API_KEY` → codex, `ANTHROPIC_API_KEY` → claude) ve proje ayarındaki `env.passthrough`.
- `GH_TOKEN` yalnızca daemon'un kendi `gh` çağrılarında kullanılır.

### 12.7 Daemon güvenliği ve uzak erişim

- Daemon yalnızca `127.0.0.1`'e bağlanır. `--host` ile değiştirilirse büyük bir uyarı gösterilir ve TLS olmadan reddedilir.
- **İlk çalıştırma:** `admin` scope'lu yerel token üretilir. Token'ın kendisi `~/.viber-desktop/local-token`'da tutulur (dosya izni 600). Veritabanında yalnızca SHA-256 hash'i saklanır.
- **Uzak erişim:** `tailscale serve --bg 7420` ile HTTPS üzerinden. `viber-desktop pair` bunu kontrol eder ve yönlendirir.
- **`viber-desktop pair --scopes read,control,approve --label telefon`:** Yeni token üretir ve terminalde QR olarak `https://<tailscale-adı>/#pair=<token>` adresini basar. PWA bu fragment'i okur, `localStorage`'a yazar ve URL'den siler.
- **Hız sınırı:** Başarısız token denemelerinde IP başına dakikada 10 deneme.
- **CSP:** Web arayüzü sıkı Content-Security-Policy ile sunulur. Artifact HTML'leri `sandbox` iframe'de ve ayrı origin olmadan, script kapalı gösterilir.

---

## 13. Hafıza ve skill derleyicisi

**Mevcut uygulama** — Ana projenin project.md ve conventions.md dosyaları tüm worktree oturumlarına ortak referans sağlar. Kaynak değişirse güven onayı yenilenir. AGENTS.md ve CLAUDE.md için manuel derleme ve değişiklik denetimi uygulanır. Kalan derleme hedefleri, otomatik izleme, içe aktarma ve öneriler aşağıdaki genişletilmiş kapsamdadır.

### 13.1 Tek kaynak

```
<repo>/.viber-desktop/
  config.jsonc               # proje ayarları (§18.2)
  policy.jsonc
  mcp.json                   # sağlayıcıdan bağımsız MCP sunucuları: {"servers": {"ad": {command, args, env} | {url}}}
  memory/
    project.md               # harita: amaç, mimari özet, önemli dizinler, komutlar (≤ 150 satır)
    conventions.md           # kod stili, test, commit kuralları
    decisions/NNNN-baslik.md # ADR
  skills/<ad>/SKILL.md       # frontmatter: name, description (+ ek dosyalar)
  wiki/                      # M16
  eval-rubric.md             # opsiyonel evaluator kalibrasyonu
```

`.viber-desktop/` git'e dahildir (ekiple paylaşılabilir). `.viber-desktop/.compiled.json` ise `.git/info/exclude`'a eklenir ve derleme manifestini tutar: üretilen dosyaların yolları ve hash'leri.

### 13.2 Derleme hedefleri

| Hedef | İçerik |
|---|---|
| `AGENTS.md` | Yönetilen blok: `project.md` + `conventions.md` + kararlar dizini (yalnızca başlık ve yol) + skill dizini (ad, açıklama, yol) + "Ayrıntı için `.viber-desktop/` altındaki ilgili dosyayı oku." |
| `CLAUDE.md` | Yönetilen blok: `@AGENTS.md` importu (doğrula; desteklenmiyorsa içerik kopyalanır) + Claude'a özel notlar (`.viber-desktop/memory/claude.md` varsa) |
| `.agents/skills/<ad>/` | Skill dizininin kopyası + `.viber-desktop-managed` işaret dosyası |
| `.claude/skills/<ad>/` | Aynı şekilde |
| `.mcp.json` | `.viber-desktop/mcp.json` sunucuları birleştirilir. Yalnızca manifestte kayıtlı anahtarlara dokunulur. |

**Yönetilen blok sınırları:**
```
<!-- viber-desktop:begin — otomatik üretilir; düzenlemeyi .viber-desktop/ altında yap -->
...
<!-- viber-desktop:end -->
```

- Blok dışındaki kullanıcı içeriği korunur. Dosya yoksa oluşturulur.
- Symlink kullanılmaz; Windows uyumluluğu için kopyalanır.
- Öksüz kalan skill dizinleri yalnızca `.viber-desktop-managed` işareti varsa silinir.
- **Boyut bütçesi:** `AGENTS.md` yönetilen bloğu 12 KB'ı aşarsa UI uyarır.

### 13.3 Senkronizasyon

- `.viber-desktop/` değişikliği `chokidar` ile izlenir ve 500 ms debounce sonrası yeniden derlenir (`features.autoCompile`). Her thread başlamadan önce derlemenin güncel olduğu kontrol edilir.
- **Drift:** Yönetilen bloğun hash'i manifestle uyuşmuyorsa `memory.drift` event'i yayınlanır. UI iki seçenek sunar: "Değişiklikleri `.viber-desktop/`e al" (blok içeriği diff olarak gösterilir) veya "Üzerine yaz".
- Worktree thread'leri `.viber-desktop/`i kendi branch'lerinden okur. Ana repo'daki `.viber-desktop/` değişiklikleri yeni thread'lere yansır.

### 13.4 İçe aktarma

`viber-desktop memory import` veya UI üzerinden çalışır.
- **Kaynaklar:** `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.cursor/rules/*.mdc`, `.github/copilot-instructions.md`, `.claude/skills/*`, `.agents/skills/*`, `.mcp.json`.
- **Ayrıştırma:** Heuristik ayrıştırıcı başlıklara göre içeriği `project.md`'ye (mimari, dizin, komut başlıkları) ve `conventions.md`'ye (kalanlar) böler. Skill'ler doğrudan kopyalanır.
- **Önizleme:** Önerilen dosyalar diff olarak gösterilir. Uygulama kullanıcı onayıyla (veya `--yes` ile) yapılır.

### 13.5 Hafıza önerileri

- Agent'lar kalıcı bir proje bilgisi öğrendiğinde bunu `.viber-desktop-artifacts/memory-proposals.md`'ye yazar (§13.6).
- Turn sonunda bu dosya ayrıştırılır (madde başına bir öneri) ve `memory.proposal` event'i yayınlanır. UI'da "Hafıza önerileri" rozeti görünür.
- Kabul edilen öneri, kullanıcının seçtiği hedef dosyaya eklenir: `conventions.md`, `project.md` veya yeni bir ADR.

### 13.6 Oturum enjeksiyonu (`systemPromptAppend`)

Her Viber Desktop thread'ine eklenen metin (İngilizce, olduğu gibi kullan):

~~~text
You are running inside Viber Desktop, a harness that manages several coding agents in parallel.
- Workspace: {{cwd}} ({{workspaceMode}}{{#branch}}, branch {{branch}}{{/branch}}). Stay inside it.
- Put plans, reports, screenshots and other material meant for the human in ./.viber-desktop-artifacts/ (git-ignored). Prefer Markdown.
- If you learn a durable fact about this project that future agents should know, append it as one bullet to ./.viber-desktop-artifacts/memory-proposals.md with a one-line justification. Never edit the managed blocks in AGENTS.md or CLAUDE.md.
- Reply to the human in {{language}}.
{{#globalMemory}}
User notes:
{{globalMemory}}
{{/globalMemory}}
~~~

`globalMemory` = `~/.viber-desktop/memory/user.md` (en fazla 4 KB; fazlası kırpılır ve uyarı verilir).

### 13.7 Handoff (sağlayıcılar arası devir)

`thread.handoff` pipeline dışındaki etkin olmayan konuşmalara uygulanır. Kullanıcı son tamamlanan yanıttan hazırlanan taslağı düzenleyip hedef sağlayıcıyı seçer. En fazla 8000 karakterlik özeti aktarmak için kaynak modele yeni çağrı yapılmaz.

Yeni konuşma aynı çalışma alanında parentId ile açılır. Salt okunur kaynak salt okunur kalır. Diğer kaynaklar gözetimli devam eder. Aktif iş, hazırlık veya onay bekleme sırasında aynı dizine ikinci yazıcı başlatılamaz. Ayrı worktree dizinlerinde aynı yol değişirse Board karşılaştırması bu yolları gösterir.

## 14. Doğrulama: artifact'ler, pipeline, çapraz review, arena

### 14.1 Artifact'ler

- **Toplama:** Turn sonunda çalışma alanındaki `.viber-desktop-artifacts/` taranır. Yeni ya da değişmiş dosyalar `~/.viber-desktop/data/artifacts/<threadId>/<turnSeq>/` altına kopyalanır ve `artifact.created` yayınlanır.
- **Tür tespiti:** Dosya adına göre: `plan*.md` → plan, `spec.md` → spec, `features.json`, `sprint-*-contract.md`, `sprint-*-eval.json`, `walkthrough*.md`, görseller → screenshot, `handoff.md`, diğerleri → other.
- **Görüntüleme:** Markdown (mermaid dahil), görsel galerisi, JSON ağacı, HTML (script'siz sandbox iframe).
- **Yorumlar:**
  - Markdown artifact'lerinde satır aralığına yorum yazılabilir; görsellerde dosyanın tamamına.
  - Yorumlar taslak olarak birikir. "Ajana gönder" denince §14.6 formatıyla tek turn olarak gider.
- Sağlayıcının plan event'leri (Codex `turn/plan/updated`, Claude TodoWrite) ayrıca sağ paneldeki "Plan" sekmesinde canlı checklist olarak görünür.

### 14.2 Plan modu

- Composer'daki "Plan" anahtarı açılınca turn `planOnly: true` olur. Bu turn `read_only` politikada çalışır ve metne şu talimat eklenir:

  > "Investigate and return an implementation plan in your reply. Do not modify files."

- Turn bitince plan artifact'i açılır. Kullanıcı yorum yazabilir.
- "Planı uygula" butonu thread'in normal moduna geçer ve şu mesajı gönderir:

  > "Implement the approved plan supplied in this message, taking the review comments into account."

Salt okunur roller dosya yazmaz. Artifact kaydı gerektiğinde daemon doğrulanmış yanıttan üretir.

### 14.3 Build pipeline

**Roller ve varsayılan sağlayıcılar** (`pipeline.*` ayarı):

| Rol | Varsayılan sağlayıcı / model | Mod |
|---|---|---|
| planner | claude / opus | read_only |
| generator | codex / varsayılan model | auto_edits |
| evaluator | claude / sonnet (generator'dan farklı sağlayıcı tercih edilir) | read_only |

Tüm roller pipeline'a ait **tek worktree**'de sırayla çalışır. Her rol ayrı bir alt thread'dir (`parentId` = pipeline'ın ana thread'i, `runId` aynı).

**Durum makinesi:**

```
planning
  → awaiting_spec_approval          (pipeline.specApproval=false ise atlanır)
  → sprint[i]:
       contracting  (generator yazar → evaluator inceler; en fazla 2 tur)
       → generating (checks çalıştırılır; başarısızsa generator'a 1 kez geri)
       → evaluating (dev server başlatılır → evaluator → dev server kapatılır)
            pass                         → sprint[i+1] veya final_review
            fail & iter < maxIterations  → generating (eval geri bildirimiyle)
            fail & iter = maxIterations  → needs_human
  → final_review → done
Her durumdan: paused | aborted | taken_over (kullanıcı thread'i elle sürer)
```

**Uygulanan ilk kapsam** — Üretici gözetimli çalışır. İsteğe bağlı tek HTML veya çok dosyalı statik çıktı doğrulaması üretimden sonra `checking` durumunda yürütülür. Başarısızlık düzeltme bütçesini kullanır. Tarayıcı erişilemiyorsa insan incelemesi gerekir. Statik modda giriş dosyası ayrı çıktı klasöründe olmalıdır. Aynı sayfa üzerinde en çok beş adım çalışır. Aşağıdaki dev server ve MCP adımları genişletilmiş kapsamdır.

Kota nedeniyle tamamlanamayan rolün son checkpoint'i varsa `awaiting_handoff` durumunda açık onay beklenir. `pipeline.handoff` çağrısı güncel run ve thread kimliklerini, hedef sağlayıcıyı ve isteğe bağlı modeli alır. Aynı rol bir kez devredilebilir. Yeni konuşma aynı worktree'yi ve önceki kabul kriterlerini kullanır. Devir üretim denemesi sayısını artırmaz.

**Dev server yönetimi:**
1. Proje ayarındaki `run.dev` komutu, boş bir port bulunarak `{port}` yerine yazılır ve worktree'de başlatılır. `PORT` ortam değişkeni de verilir.
2. `run.url` (`{port}` yerleşik) adresine 1 saniye aralıkla HTTP isteği atılır; `readyTimeoutSec` içinde 2xx/3xx gelmezse evaluator başlatılmaz, hata eval'e "app failed to start" olarak yazılır.
3. Evaluator bitince süreç ağacı `tree-kill` ile kapatılır.

**Evaluator'ın MCP'si:** Playwright MCP enjekte edilir: `npx @playwright/mcp@latest --headless --output-dir <artifacts-dir>` (bayrakları doğrula).

**Şemalar:**

```ts
// features.json
type Feature = { id: string; title: string; description: string; acceptance: string[];
                 sprint: number; status: 'todo' | 'in_progress' | 'done' | 'failed' };

// sprint-<n>-eval.json
type SprintEval = {
  sprint: number; verdict: 'pass' | 'fail';
  criteria: { featureId: string; text: string; result: 'pass' | 'fail' | 'not_tested';
              evidence: string; screenshots?: string[] }[];
  bugs: { severity: 'blocker' | 'major' | 'minor'; description: string; repro: string; location?: string }[];
  checks: { command: string; exitCode: number }[];
  summary: string;
};

// contract incelemesi (evaluator yanıtı, ```json bloğu)
type ContractReview = { approved: boolean; changes: string[] };
```

**JSON ayrıştırma:**
1. Önce dosyaya bakılır. Dosya yoksa son mesajdaki son ```json bloğu alınır.
2. Zod doğrulaması başarısız olursa aynı thread'e bir kez şu mesaj gönderilir: "Output valid JSON matching this schema: …". İkinci başarısızlıkta durum `needs_human` olur.
3. Onaylı kriterler değiştirilemez. Her kriter kimliği tam bir kez dönmelidir. Eksik, yinelenen, fazladan veya boş kanıtlı sonuç ve `not_tested` başarısız sayılır. `verdict`, kriterlerden yeniden hesaplanır (model `pass` yazsa bile başarısız kriter varsa `fail` olur).

**Pipeline UI:**
- Aşama göstergesi (stepper) ve sprint listesi.
- Her sprint için kriter tablosu (pass/fail/not_tested), ekran görüntüsü galerisi ve bug listesi.
- Butonlar: "Spec'i onayla", "Duraklat", "Devral", "İptal".
- Run raporu `run-report.md` artifact'i olarak üretilir: süre, maliyet, iterasyon sayıları.

### 14.4 Şablonlar (`packages/verify/templates/*.md`, İngilizce, olduğu gibi kullan)

**planner.md**
~~~text
You are the PLANNER in a planner → generator → evaluator pipeline. Do not write application code.
Goal from the human: {{goal}}
Read AGENTS.md and the relevant files under .viber-desktop/ and the codebase first.
Return both sections inline without writing files. The host stores them after validation.
1. ./.viber-desktop-artifacts/spec.md: goal, users, in scope, out of scope, user flows, data model, technical approach that fits the existing codebase, risks.
2. ./.viber-desktop-artifacts/features.json: a JSON array of features matching this schema: {{featureSchema}}
   - Each feature is independently testable and has 2-6 acceptance criteria phrased as observable behavior (what a user sees or what a command outputs).
   - Order by dependency. Assign sprint numbers with at most {{sprintSize}} features per sprint.
Aim for a high-quality product, but do not invent requirements that contradict the goal. Write prose in {{language}}.
End with a 5-line summary.
~~~

**contract.md** (generator)
~~~text
You are the GENERATOR. Before writing code for sprint {{n}}, propose a sprint contract.
Write ./.viber-desktop-artifacts/sprint-{{n}}-contract.md containing, for each feature in sprint {{n}} of ./.viber-desktop-artifacts/features.json:
- the acceptance criteria (refined if needed, never weakened),
- exactly how an evaluator will verify each one (URLs, clicks, inputs, expected outputs, or commands),
- the files you expect to touch.
Do not write code yet.
{{#reviewChanges}}The evaluator requested these changes to your previous contract: {{reviewChanges}}{{/reviewChanges}}
~~~

**contract-review.md** (evaluator)
~~~text
You are the EVALUATOR. Review ./.viber-desktop-artifacts/sprint-{{n}}-contract.md against ./.viber-desktop-artifacts/spec.md and features.json.
Reject the contract if any criterion is vague, untestable, weaker than the spec, or if verification steps are missing.
Do not modify files. End your reply with a ```json block: {"approved": boolean, "changes": string[]}
~~~

**generator.md**
~~~text
Implement sprint {{n}} according to the approved contract ./.viber-desktop-artifacts/sprint-{{n}}-contract.md. Follow AGENTS.md.
Run the project checks and make them pass: {{checks}}
Do not commit; the harness snapshots your work.
When done, update ./.viber-desktop-artifacts/progress.md (done / remaining / known issues) and reply with a short summary.
{{#feedback}}
The evaluator rejected the previous attempt. Fix every failed criterion and bug below without breaking the ones that passed:
{{feedback}}
{{/feedback}}
~~~

**evaluator.md**
~~~text
You are the EVALUATOR. You did not write this code, and your job is to find what does not work. Be skeptical.
Do not modify source files.
The app is running at {{url}}. Contract: ./.viber-desktop-artifacts/sprint-{{n}}-contract.md. Rubric: .viber-desktop/eval-rubric.md (if present).
1. Use the Playwright tools to exercise every acceptance criterion as a real user would: navigate, click, type, submit, check the result, and check the browser console for errors. Save screenshots of key states.
2. Run these commands and record their exit codes: {{checks}}
A criterion passes only with direct evidence from the running app or a command output. "Implemented in code" is not evidence. If you could not test a criterion, mark it not_tested.
Return a report matching {{evalSchema}} without writing files.
End your reply with the same JSON in a ```json block.
~~~

**reviewer.md**
~~~text
You are a code reviewer. Review the changes in git range {{range}} plus uncommitted changes (use git diff).
Focus on correctness bugs, security issues, data loss, race conditions, missing or broken tests, and violations of AGENTS.md. Skip style nits unless they hide a bug.
Report only findings you are confident about. Do not modify files.
End your reply with a ```json block: {"findings":[{"path":string,"line":number,"endLine"?:number,"severity":"blocker"|"major"|"minor"|"nit","title":string,"body":string,"suggestion"?:string}]}
~~~

### 14.5 Çapraz review

Mevcut kapsam worktree tabanlı boşta bir kaynak ve tek kullanımlık inceleyici oturumudur. Seçim kullanıcıya gösterilir. Salt okunur destek gereklidir. Bulgular kaynak tur kimliğine bağlanır. Sonraki tura geçildiğinde eski taslaklar gönderilemez.

- **`review.cross`:** Reviewer alt thread'i aynı çalışma alanında `read_only` modda açılır. Kaynak thread `running` ise işlem reddedilir.
- **Sağlayıcı seçimi:** `review.provider: "auto"` ise kaynaktan farklı ve kullanılabilir ilk sağlayıcı seçilir; sıra claude → codex → acp.
- **Kapsam:** `range = merge-base(baseRef)..HEAD`.
- **Sonuç:** Bulgular `comments` tablosuna `author: reviewer:<provider>` ve `status: draft` ile yazılır. Review panelinde ayrı bir "Reviewer" filtresiyle görünür. Kullanıcı seçtiklerini `review.send` ile kaynak thread'e gönderir.
- Codex reviewer'da çıktı şeması desteği varsa kullanılır (doğrula). Yoksa JSON bloğu ayrıştırılır (§14.3'teki kurallar).

### 14.6 Yorumların mesaja dönüştürülmesi (snapshot testiyle sabitlenir)

~~~text
Review yorumları ({{count}}):

1. `{{path}}` L{{start}}–L{{end}}
```{{lang}}
{{snippet, en fazla 20 satır}}
```
→ {{body}}

2. ...

{{extraText}}
Tüm yorumları ele al. Ele almadığın varsa nedenini yaz.
~~~

### 14.7 Arena (fan-out)

İlk uygulamada 2–4 katılımcı aynı başlangıç commit'ini paylaşır. `arena.plan` isteğe bağlı bir salt okunur planlama konuşması açar. Kullanıcı işleri düzenler ve `arena.start` ile onaylar. Görevler ayrıysa tüm çıktılar korunur. Karşılaştırma modunda `arena.pick` yalnız işler durduğunda ve seçilen konuşma başarıyla tamamlandığında uygulanır. Otomatik proje testleri genişletilmiş kapsamdadır.

- **`arena.start`:** Her yarışmacı için ayrı worktree ve thread açılır (`role: contender`). Hepsine aynı girdi verilir; thread'ler paralel çalışır.
- **Karşılaştırma ekranı:** Her yarışmacının durumu, süresi, maliyeti, değişen dosya sayısı ve diff'i yan yana görünür. Projede `check` komutları varsa yarışmacı bitince otomatik çalışır ve sonuçları gösterilir.
- **`arena.pick`:** Kazanan thread'in branch'i korunur ve kullanıcı ona devam eder. Diğer thread'ler arşivlenir.

---

## 15. Otomasyonlar

- **Türler:**
  - `new_thread`: Her tetiklemede yeni bir worktree thread'i açar ve prompt'u gönderir.
  - `thread_wakeup`: Var olan bir thread'e prompt'u yeni turn olarak gönderir. Bağlam korunur.
- **Zamanlama:** `croner` ile cron ifadesi ve IANA saat dilimi (varsayılan sistem saat dilimi).
- **Kaçırılan tetiklemeler:** Daemon kapalıyken kaçırılan son tetikleme, aradan `catch_up_hours` geçmediyse açılışta bir kez çalıştırılır.
- **Eşzamanlılık:** Aynı otomasyonun önceki çalışması hâlâ sürüyorsa yeni tetikleme atlanır ve bu durum loglanır.
- **NOOP:** Prompt'a şu ek otomatik eklenir: "If there is nothing to do, make no changes and end your reply with VIBER_DESKTOP_NOOP." Turn sonunda diff boşsa ve mesaj `VIBER_DESKTOP_NOOP` içeriyorsa thread otomatik arşivlenir ve bildirim gönderilmez.
- **Bildirim:** Değişiklik varsa "Otomasyon bitti: <ad> (N dosya)" bildirimi gönderilir.
- **Servis kurulumu:** `viber-desktop service install` / `viber-desktop service uninstall`. Daemon'u kullanıcı oturumunda otomatik başlatır:
  - Windows: Task Scheduler, "oturum açılışında".
  - macOS: `~/Library/LaunchAgents/dev.viber-desktop.daemon.plist`.
  - Linux: `systemd --user` unit'i.

---

## 16. Arayüz (web/PWA ve Electron)

### 16.1 Yerleşim (masaüstü genişliği)

- **Üst çubuk:**
  - Proje seçici.
  - Görünüm geçişi: Thread'ler / Board / Pipeline'lar / İstatistik.
  - Onay kutusu (rozet sayılı).
  - Hafıza önerileri rozeti.
  - Komut paleti (`Ctrl/Cmd+K`).
- **Sol kenar çubuğu:**
  - Proje → thread ağacı. Alt thread'ler (pipeline rolleri, reviewer) girintili gösterilir.
  - Her satırda: durum noktası, sağlayıcı ikonu, başlık, geçen süre, maliyet.
  - Filtreler: Aktif / Beni bekleyen / Arşiv.
  - "Yeni thread" butonu.
- **Orta alan:** Thread zaman çizelgesi ve altında composer.
- **Sağ panel** (sekmeli, genişletilebilir): Diff · Artifact'ler · Plan · Terminal · Bilgi.
  - Bilgi sekmesi: model, mod, branch, worktree yolu, checkpoint listesi (geri dön butonuyla), kullanım.

### 16.2 Zaman çizelgesi gösterimi

- `agent_message`: Markdown + shiki.
- `reasoning`: Varsayılan kapalı.
- `command`: Daraltılabilir blok; exit code rozeti, ANSI renkleri, ilk ve son 20 satır, "tümünü göster".
- `file_change`: Dosya listesi ve +/- sayıları; tıklayınca diff sekmesinde o dosya açılır.
- `tool_call`: Tek satır (ör. "Okudu: src/a.ts"); açılınca JSON.
- `approval`: Satır içi kart. Butonlar: Onayla, Bu oturumda hep onayla, Reddet, Geri bildirimle reddet.
- `plan`: Checklist.
- `subagent`: Kart; alt thread varsa ona bağlantı.
- `notice`: Sarı bant.
- `error`: Kırmızı kart + "Yeniden dene".
- **Performans:** 10.000 item'da akıcı kaydırma (sanallaştırma). Otomatik en alta kaydırma yalnızca kullanıcı zaten en alttayken yapılır.

### 16.3 Composer

- Çok satırlı metin alanı. `Enter` gönderir, `Shift+Enter` yeni satır açar.
- `@` dosya önerisi açar (`file.search`).
- `/` komutları: `/plan`, `/review` (çapraz review), `/handoff`, `/checkpoint`, `/model`, `/mode`, `/arena`.
- Görsel yapıştırma ve sürükle-bırak.
- Seçiciler: sağlayıcı (+ ACP agent), model, reasoning effort, mod, ağ, Plan anahtarı.
- **Turn çalışırken:**
  - `Enter`: sağlayıcı destekliyorsa steer; desteklemiyorsa kuyruğa ekler.
  - Kuyruk composer'ın üstünde düzenlenebilir çipler olarak görünür.
  - `Esc` veya "Durdur" turn'ü keser.
- **Yeni thread ekranı:** Aynı composer + çalışma alanı seçimi (Worktree / Local) + baseRef seçimi.

### 16.4 Diff ve review paneli

- Dosya ağacı: durum harfi, +/- sayıları, okundu işareti.
- Kapsam seçici: Bu turn / Tüm thread / Commit edilmemiş / Checkpoint aralığı.
- Birleşik (unified) ve yan yana (split) görünüm geçişi.
- **Satır yorumu:** Satır kenarına tıklanır, aralık için sürüklenir. Yorumlar taslak olarak birikir. Panel altında "Yorumları ajana gönder (N)" butonu ve ek not alanı vardır.
- Hunk başlığında "Geri al", dosya başlığında "Dosyayı geri al".
- **Alt çubuk:** Commit mesajı (otomatik öneri + düzenleme), Commit, Push, Draft PR aç, Çapraz review.
- Reviewer bulguları önem rozetiyle görünür ve "Seç → gönder" ile ajana iletilebilir.

### 16.5 Diğer ekranlar

- **Board:** Sütunlar Hazırlanıyor · Çalışıyor · Onay bekliyor · Review bekliyor · Hata · Bitti (son 24 saat). Kartlarda başlık, sağlayıcı, proje, süre, maliyet ve son mesajın ilk satırı yer alır.
- **Onay kutusu:** Tüm thread'lerden gelen bekleyen onaylar. Klavye: `j`/`k` ile gezinme, `a` onay, `s` oturum boyu onay, `d` ret.
- **Pipeline:** §14.3.
- **Arena:** §14.7.
- **İstatistik:** Gün, sağlayıcı ve model bazında token, maliyet, turn sayısı ve ortalama süre grafikleri. Eval sonuçları tablosu (M15).
- **Ayarlar:**
  - Sağlayıcılar: algılama durumu, kimlik doğrulama ipucu, varsayılan modeller, ACP kayıtları.
  - Varsayılanlar.
  - Politika: kural editörü + "Bu komut ne olur?" test kutusu.
  - Hafıza: derleme durumu, drift, içe aktarma, global `user.md` editörü.
  - Otomasyonlar.
  - Bildirimler: Web Push etkinleştirme/test, ntfy URL'si.
  - Cihazlar ve token'lar: eşleştirme QR'ı, iptal.
  - Worktree'ler: disk kullanımı, GC.
  - Özellik bayrakları.
  - Dil ve tema.

### 16.6 Mobil (PWA, genişlik < 768 px)

- Alt sekmeler: Thread'ler · Onaylar · Board.
- Thread görünümü: zaman çizelgesi + composer + salt-okunur diff + yorum ekleme.
- Manifest ve service worker ile kurulabilir.
- `/#/t/<threadId>` ve `/#/approvals/<id>` derin bağlantıları.

### 16.7 Bildirimler

**Tetikleyiciler:**
- `approval.requested`: her zaman.
- Turn tamamlandı: kullanıcı o thread'e bakmıyorsa.
- Thread hata verdi.
- Pipeline `needs_human` veya `final_review` durumuna geçti.
- Otomasyon değişiklikle bitti.

**Kanallar:**
- Electron native bildirimi.
- Web Push (VAPID anahtarları ilk çalıştırmada üretilir).
- Opsiyonel ntfy (`notifications.ntfy.url`'ye POST).

Bildirime tıklayınca ilgili derin bağlantı açılır. Bildirim üzerinden onay verilmez; uygulama açılır.

### 16.8 Electron kabuğu

- **Açılış:** Daemon kilit dosyası ve `/api/health` kontrol edilir. Daemon çalışmıyorsa sistemdeki `node` ile `viber-desktop daemon` ayrık (detached) süreç olarak başlatılır. Node 24 bulunamazsa kurulum talimatını gösteren bir dialog açılır.
- `BrowserWindow`, `http://127.0.0.1:7420`'yi yükler. Yerel token preload üzerinden verilir.
- Native klasör seçici (`project.add`).
- Tray ikonu: onay sayısı rozeti; menüde "Göster" ve "Çık".
- Global kısayol (`Ctrl/Cmd+Shift+D`) pencereyi öne getirir.
- Oturum açılışında başlatma seçeneği.
- Pencere kapatılınca tray'e küçülür. Daemon çalışmaya devam eder.

### 16.9 Görsel dil

Koyu tema varsayılan, açık tema seçeneği var. Yazı tipleri Inter ve JetBrains Mono. Yoğun ama ferah düzen; dekoratif öğe yok. Durum renkleri:

| Durum | Renk |
|---|---|
| Çalışıyor | Mavi |
| Onay bekliyor | Turuncu |
| Review bekliyor | Mor |
| Hata | Kırmızı |
| Bitti | Yeşil |

---

## 17. CLI (`viber-desktop`)

| Komut | İşlev |
|---|---|
| `viber-desktop up` | Daemon'u başlatır (çalışmıyorsa) ve tarayıcıda arayüzü açar |
| `viber-desktop daemon [--port]` | Daemon'u ön planda çalıştırır |
| `viber-desktop stop` | Daemon'u kapatır (çalışan turn'leri keser, durumu kaydeder) |
| `viber-desktop doctor` | Node, git (≥ 2.40), codex, claude, gh, tailscale ve ACP agent'larını denetler; sürüm ve kimlik doğrulama tablosu basar |
| `viber-desktop pair [--scopes] [--label]` | Uzak cihaz token'ı + QR |
| `viber-desktop run "<prompt>" [--provider] [--model] [--local] [--mode] [--wait]` | Başsız thread başlatır; `--wait` ile bitince özet basar, çıkış kodu turn durumunu yansıtır |
| `viber-desktop memory sync \| import \| status` | Hafıza işlemleri (çalışılan dizinin projesi için) |
| `viber-desktop gc` | Worktree GC |
| `viber-desktop service install \| uninstall` | Otomatik başlatma |
| `viber-desktop mcp` | Viber Desktop'u stdio MCP sunucusu olarak açar (M14) |
| `viber-desktop eval run <glob> --matrix <p:m,...> [--repeat N]` | Eval çalıştırır (M15) |

CLI, daemon'a WebSocket istemcisi olarak bağlanır ve yerel token'ı kullanır. Daemon yoksa `run`, `memory` ve `eval` gibi komutlar onu otomatik başlatır.

---

## 18. Konfigürasyon

### 18.1 `~/.viber-desktop/config.jsonc`

```jsonc
{
  "server": { "port": 7420 },
  "providers": {
    "codex":  { "enabled": true, "command": "codex", "defaultModel": null },
    "claude": { "enabled": true, "defaultModel": "sonnet" },
    "acp": {
      "agents": [
        { "id": "opencode", "label": "OpenCode",   "command": "opencode", "args": ["acp"] },
        { "id": "grok",     "label": "Grok Build", "command": "grok",     "args": ["acp"] },
        { "id": "gemini",   "label": "Antigravity", "command": "agy", "args": ["acp"] }
      ]
    }
  },
  "defaults": {
    "provider": "codex", "workspaceMode": "worktree",
    "policyWorktree": "auto_edits", "policyLocal": "supervised", "network": "off"
  },
  "utility": { "provider": "claude", "model": "haiku" },
  "worktree": { "root": "~/.viber-desktop/worktrees", "retentionDays": 7, "maxTotalGB": 50 },
  "pipeline": {
    "planner":   { "provider": "claude", "model": "opus" },
    "generator": { "provider": "codex" },
    "evaluator": { "provider": "claude", "model": "sonnet" },
    "maxIterations": 3, "sprintSize": 2, "specApproval": true, "contractReviewRounds": 2
  },
  "review": { "provider": "auto" },
  "notifications": { "webPush": true, "ntfy": { "url": null } },
  "ui": { "language": "tr", "theme": "dark" },
  "features": {
    "autoCompile": true, "memoryProposals": true, "guardian": false,
    "pipeline": true, "arena": true, "mcpServer": true, "agentMessaging": true
  }
}
```

- ACP argümanlarını doğrula (§10.4).
- `defaultModel: null` → sağlayıcının kendi varsayılanı.

### 18.2 `<repo>/.viber-desktop/config.jsonc`

```jsonc
{
  "name": "proje-adi",
  "language": "tr",
  "setup": ["pnpm install --frozen-lockfile"],
  "worktree": { "copy": [".env.local"] },
  "run": { "dev": "pnpm dev --port {port}", "url": "http://localhost:{port}", "readyTimeoutSec": 90 },
  "check": ["pnpm typecheck", "pnpm test"],
  "protectedBranches": ["main", "master"],
  "env": { "passthrough": [] },
  "defaults": { "provider": "claude" }
}
```

- Tüm alanlar opsiyoneldir. Dosya yoksa proje varsayılanlarla çalışır.
- Ayarlar şu sırayla birleşir: global < proje < thread başlatma parametresi.

---

## 19. Gözlemlenebilirlik ve eval

### 19.1 Gözlemlenebilirlik

- **Turn başına kayıt:** token (giriş, çıkış, cache), maliyet (sağlayıcı bildiriyorsa; yoksa boş, tahmin yapılmaz), süre, komut/dosya/tool sayıları, onay sayısı ve bekleme süresi.
- **Ham event log'u:** `logs/raw/<threadId>.jsonl`, 30 gün saklanır. Sorun ayıklama ve fixture üretimi için kullanılır.
- **Daemon log'u:** pino, `logs/daemon.log`, 10 MB × 5 dosya rotasyonu.
- **Dışa aktarma:** Thread → Markdown (UI'da "Dışa aktar").

### 19.2 Eval harness (M15)

- **Görev tanımı:** `evals/<görev>/task.json`:
  ```json
  { "id": "...", "prompt": "...", "repo": "./repo veya git URL", "ref": "abc123",
    "setup": ["..."], "check": "pnpm test -- --run tests/hedef.test.ts",
    "timeoutMin": 30, "tags": ["bugfix", "typescript"] }
  ```
- **Çalıştırma:** Her (görev × yarışmacı × tekrar) için temiz bir worktree açılır. Politika `auto_edits`, ağ kapalıdır. Turn bitince ya da zaman aşımında `check` çalıştırılır; exit kodu 0 ise başarılı sayılır.
- **Sonuçlar:** `eval_results` tablosuna yazılır. UI'da matris görünümü: başarı oranı, ortalama süre ve ortalama maliyet.
- **Yönlendirme önerisi:** Etiket başına en iyi başarı/maliyet oranına sahip kombinasyon "önerilen varsayılan" olarak gösterilir. Otomatik uygulanmaz, kullanıcı tek tıkla varsayılan yapar.

### 19.3 Repo wiki (M16)

- "Wiki'yi güncelle" (manuel veya haftalık otomasyon) `read_only` bir thread başlatır. Bu thread `.viber-desktop/wiki/` altına `index.md`, `architecture.md` (mermaid diyagramlı) ve modül başına sayfalar yazar.
- `read_only` modda yazma yapılamadığı için wiki içeriği önce artifact olarak üretilir. Kullanıcı onaylayınca daemon dosyaları `.viber-desktop/wiki/`e kopyalar.
- `AGENTS.md`'ye yalnızca wiki dizininin yolu eklenir. Agent'lar ihtiyaç duyduklarında okur.
- **"Projeye sor":** Wiki'yi işaret eden bir `read_only` thread açar.

---

## 20. Repo yapısı, standartlar, projenin AGENTS.md'si

### 20.1 Yapı

```
viber-desktop/
  AGENTS.md  README.md  package.json  pnpm-workspace.yaml  turbo.json
  biome.json  tsconfig.base.json  vitest.workspace.ts  playwright.config.ts
  .github/workflows/ci.yml
  apps/
    daemon/          # composition root: Fastify, RPC router, modüllerin bağlanması
    cli/             # `viber-desktop` bin'i; daemon'u içe aktarır; web build'ini dist/web'e kopyalar
    web/             # React UI + PWA
    desktop/         # Electron kabuğu
  packages/
    contracts/       # Zod şemaları: domain, RPC, event'ler (tek kaynak)
    db/              # Drizzle şeması + migration'lar
    core/            # EventStore, Projector, Orchestrator.decide, Outbox, EffectWorker, LiveBus
    git/             # worktree, checkpoint, diff, hunk revert, commit/push/PR, GC
    policy/          # modlar, eşlemeler, kurallar motoru, komut ayrıştırıcı, guardian
    memory/          # derleyici, içe aktarma, drift, öneriler, handoff
    verify/          # pipeline durum makinesi, şablonlar, JSON ayrıştırma, çapraz review, arena
    automations/
    notifier/        # web-push, ntfy, Electron köprüsü
    terminal/        # node-pty yönetimi
    mcp-server/
    evals/
    adapters/
      adapter-sdk/  codex/  claude/  acp/  mock/
  fixtures/          # mock-scenarios/, codex/, claude/, acp/
  evals/             # örnek eval görevleri (2 adet, küçük)
  docs/  ARCHITECTURE.md  PROGRESS.md  DECISIONS.md
```

Paket adları `@viber-desktop/<ad>` biçimindedir.

### 20.2 Kod standartları

- Default export kullanılmaz. Dosya adları kebab-case'tir. Generated dosyalar dışında `any` kullanılmaz.
- **Hatalar:** `ViberError {code, message, details}` sınıfı kullanılır. RPC katmanı bunu JSON-RPC hatasına çevirir.
- **Saf orkestrasyon:** `core` paketindeki `decide` fonksiyonları I/O yapmaz. Saat ve ID üretimi enjekte edilir; testlerde deterministiktir.
- **Yollar:** Tüm dosya yolu işlemleri `node:path` ile yapılır, elle `/` birleştirmesi yoktur. Git'e giden yollar POSIX'e normalize edilir.
- **Süreçler:** Tüm süreçler `cross-spawn` ile, `shell: false` olarak başlatılır. Kullanıcının `setup`/`check`/`run` komutları istisnadır: bunlar platform kabuğunda çalışır (Windows'ta `cmd /d /s /c`, diğerlerinde `sh -c`).
- **UI durumu:** Sunucu durumu event akışından beslenen Zustand store'unda tutulur. TanStack Query yalnızca anlık görüntü (snapshot) çağrıları için kullanılır.
- **Dil dosyaları:** Tüm UI metinleri `apps/web/src/i18n/{tr,en}.json` içindedir. Koda Türkçe metin gömülmez.

### 20.3 Projenin `AGENTS.md`'si (repo köküne olduğu gibi yaz)

~~~markdown
# Viber Desktop — agent kılavuzu

Spesifikasyon: docs/../prd.md (kökte). Karar kaydı: docs/DECISIONS.md. İlerleme: docs/PROGRESS.md.

## Komutlar
- Kurulum: `pnpm install`
- Hepsi: `pnpm check` (typecheck + biome + vitest)
- E2E: `pnpm e2e` (mock sağlayıcı ile)
- Canlı sağlayıcı testleri: `VIBER_DESKTOP_LIVE=1 pnpm test:live`
- Geliştirme: `pnpm dev` (daemon + web, hot reload)

## Kurallar
- Sözleşme değişikliği önce `packages/contracts`'ta yapılır.
- `packages/core` içinde I/O yok; yan etkiler EffectWorker'da.
- Sağlayıcıya özgü kod yalnızca `packages/adapters/<sağlayıcı>` içinde.
- Her yeni davranış için test; git işlemleri gerçek geçici repo'larla test edilir.
- Windows uyumluluğu: path, spawn, PTY kurallarına uy (prd.md §20.2).
- Secret, telemetri, AGPL kod yok.
~~~

---

## 21. Test stratejisi

| Katman | Araç | Kapsam |
|---|---|---|
| Unit | Vitest | Kurallar motoru (bileşik komutlar, öncelik, builtin'ler), mod eşlemeleri (sağlayıcı başına parametre üretimi), `decide` fonksiyonları, hafıza derleyicisi (golden dosyalar), yorum → mesaj formatı (snapshot), JSON ayrıştırıcı, cron/catch-up (sahte zamanlayıcılar) |
| Git | Vitest + geçici repo'lar | worktree, checkpoint/restore (restore sonrası tree eşitliği), turn/thread diff'leri, hunk revert, GC, korumalı branch engeli |
| Adaptör sözleşmesi | Vitest + fixture'lar | ham akış → normalize event snapshot'ı; onay gidiş-dönüşü |
| Integration | Vitest + gerçek daemon + mock + WS istemcisi | thread yaşam döngüsü, onay, kesme, steer/kuyruk, daemon yeniden başlatma ve replay, scope zorlaması |
| E2E | Playwright + mock | S1, S2, S3 (390 px görünüm), S7, pipeline (mock senaryolarıyla), arena |
| Live | `VIBER_DESKTOP_LIVE=1` | Codex/Claude/OpenCode için: geçici repo'da "hello.txt oluştur" → dosya var, diff görünür, checkpoint restore çalışır; supervised modda onay gidiş-dönüşü |
| CI | GitHub Actions | `windows-latest`, `macos-latest`, `ubuntu-latest`: `pnpm check`. E2E yalnızca ubuntu'da. Electron paketleri M10'dan sonra üç OS'ta artifact olarak yüklenir. |

---

## 22. Milestone'lar ve kabul kriterleri

Sürüm hedefleri:
- **v0.1 (P0):** M0–M6
- **v0.2 (P1):** M7–M10
- **v0.3 (P2):** M11–M14
- **v0.4 (P3):** M15–M16

### M0: İskelet
- Monorepo, Biome, tsconfig, Vitest, Playwright iskeleti ve üç OS'ta CI kurulur.
- `packages/contracts` içinde §7'deki tüm şemalar tanımlanır.
- `viber-desktop doctor` yazılır.

**AC:**
1. CI üç OS'ta yeşil.
2. `viber-desktop doctor` eksik araçları doğru raporlar (PATH manipülasyonuyla test edilir).
3. Contracts şemaları geçerli ve geçersiz örneklerle test edilmiş.

### M1: Çekirdek daemon, event store, mock adaptörü, UI iskeleti
- SQLite şeması ve migration'lar.
- EventStore + Projector + Outbox tek transaction'da.
- Orchestrator ve EffectWorker.
- LiveBus.
- WS RPC: token doğrulaması, `hello`, `events.subscribe` (replay + snapshot).
- `project.*`, `thread.start/get/list` (yalnız local mod), `turn.start/interrupt`.
- Mock adaptörü ve senaryolar.
- Web UI: kenar çubuğu, proje ekleme (yol girişi + `fs.listDirs`), thread zaman çizelgesi (tüm item tipleri), composer, akan delta'lar.

**AC:**
1. Mock `echo` senaryosu beklenen sırada event üretir (integration).
2. Turn ortasında daemon öldürülüp yeniden başlatılır → thread `interrupted`, tamamlanmış item'lar eksiksiz.
3. `fromSeq` ile yeniden bağlanan istemci yalnız eksik event'leri alır, ardından çalışan item'ın snapshot'ını alır.
4. Token'sız bağlantı reddedilir.
5. E2E: mesaj gönderilir, akan yanıt görünür, "Durdur" turn'ü keser.

### M2: Codex adaptörü
- Şema üretimi, adaptör, model listesi, devam ettirme, onaylar, kullanım, fixture testleri.

**AC:**
1. Fixture testleri geçer.
2. Live: dosya oluşturma turn'ü doğru `file_change` + `command` item'larını üretir.
3. Live: supervised modda onay isteği UI'ya gelir; ret geri bildirimi agent'a ulaşır.
4. Live: kesme çalışır.
5. Live: daemon yeniden başlatılıp `thread.resume` yapılınca aynı Codex thread'iyle devam edilir.
6. Kullanım bilgisi kaydedilir.

### M3: Claude adaptörü
- §10.3 eksiksiz uygulanır.

**AC:** M2'deki kriterler + çalışırken steer (yeni mesaj aynı turn'e etki eder) + `ExitPlanMode` plan artifact'ine dönüşür + `result` maliyeti kaydedilir.

### M4: Worktree, checkpoint, diff, review, git
- §11 eksiksiz uygulanır.
- Diff paneli, satır yorumları, `review.send`.
- Commit, push, PR (`gh` testlerde mock'lanır).
- Commit mesajı önerisi.

**AC:**
1. Worktree modunda thread branch ve yol oluşturur; setup çıktısı zaman çizelgesinde görünür; `copy` dosyaları kopyalanır.
2. Her turn için before/after checkpoint'leri alınır; restore sonrası tree eşitliği testi geçer; restore geri alınabilir.
3. Dört diff kapsamı doğru sonuç verir.
4. Yorum → mesaj formatı snapshot testi geçer.
5. Hunk ve dosya geri alma çalışır.
6. Korumalı branch'e commit ve push engellenir.
7. GC, süresi dolmuş arşiv worktree'lerini ve ref'lerini siler.
8. E2E S2 senaryosu (mock) geçer.

### M5: Politika
- §12.1–12.4 ve §12.6. Onay kutusu ekranı, "Bu komut ne olur?" test kutusu, mod/ağ seçicileri, `notice` item'ları.

**AC:**
1. Beş mod × üç sağlayıcı eşleme testleri geçer.
2. Kurallar motoru testleri: bileşik komut, öncelik, builtin'lerin silinemezliği, ayrıştırma hatasında `ask`.
3. `allow_session` yalnız aynı dizindeki birebir aynı komutu hatırlar. Farklı argümanlar yeni karar gerektirir.
4. Ortam filtresi testi geçer.
5. Uygulanamayan kısıtlar için `notice` üretilir.

### M6: Terminal, bildirimler, uzak erişim
- Thread başına terminal (xterm + node-pty).
- Web Push + ntfy.
- PWA manifest + service worker + mobil yerleşim.
- `viber-desktop pair`, token yönetimi, scope zorlaması.
- `viber-desktop up/stop/run`.

**AC:**
1. Terminal üç OS'ta çalışır (CI'da node-pty duman testi).
2. `push.test` bildirim gönderir (web-push mock'lanır).
3. `read` scope'lu token onay veremez, thread başlatamaz.
4. 390 px e2e: thread listesi, onay verme, yorum ekleme.
5. `viber-desktop run --wait` mock ile doğru çıkış kodunu döner.

→ **v0.1.** README'ye kurulum (`pnpm i && pnpm build && pnpm --filter @viber-desktop/cli link --global`), Tailscale ile uzak erişim ve ilk kullanım adımları yazılır.

### M7: Hafıza derleyicisi ve handoff
- §13 eksiksiz uygulanır.

**AC:**
1. Golden testler: derleme çıktıları birebir eşleşir.
2. Blok dışı kullanıcı içeriği korunur.
3. Drift algılanır ve her iki çözüm yolu çalışır.
4. İçe aktarma önizlemesi doğru dosyaları önerir.
5. Oturum başlangıcında MCP sunucuları ve `systemPromptAppend` adaptöre iletilir (mock ile doğrulanır).
6. Hafıza önerisi kabul edilince hedef dosyaya eklenir.
7. Handoff: mock kaynak → yeni thread ilk mesajında handoff içeriği; aynı yolda iki thread aynı anda çalışamaz.

### M8: Artifact'ler ve plan modu
- §14.1–14.2.

**AC:**
1. Turn sonunda artifact'ler toplanır ve türleri doğru atanır.
2. Markdown, görsel, JSON ve HTML (script'siz) görüntülenir.
3. Artifact yorumları turn mesajına dönüşür.
4. Plan modu turn'ü `read_only` çalışır; "Planı uygula" normal moda geçer.
5. `.viber-desktop-artifacts/` exclude dosyasında yer alır.

### M9: Build pipeline, evaluator, çapraz review
- §14.3–14.6 ve pipeline UI.

**AC:**
1. Mock ile tam durum makinesi testi geçer: başarılı yol; fail → retry → pass; fail × max → `needs_human`; abort; devralma.
2. Dev server: port tahsisi, hazır olma bekleme, zaman aşımı hatası, süreç ağacının kapatılması (Windows dahil).
3. Bozuk JSON → tek düzeltme denemesi → `needs_human`.
4. `not_tested` başarısız sayılır; `verdict` yeniden hesaplanır.
5. Çapraz review bulguları reviewer yorumları olarak görünür ve seçilenler gönderilir.
6. Live (opsiyonel): küçük bir Vite uygulamasında Playwright MCP'li evaluator ekran görüntüsü üretir.

### M10: Electron
- §16.8.

**AC:**
1. CI üç OS'ta kurulum paketi üretir.
2. Uygulama daemon yoksa başlatır, varsa bağlanır.
3. Tray rozeti onay sayısını gösterir.
4. Native klasör seçici proje ekler.
5. Native bildirim tıklanınca doğru thread açılır.

→ **v0.2.**

### M11: ACP adaptörü
- §10.4 ve ayarlarda ACP agent kayıt defteri ekranı.

**AC:**
1. Fixture testleri geçer.
2. Live (OpenCode kuruluysa): M2'deki live kriterleri.
3. `fs/write` çalışma alanı dışını reddeder.
4. İzin seçenekleri doğru eşlenir.
5. `doctor` ACP agent'larını listeler.

### M12: Otomasyonlar
- §15 ve otomasyon ekranı.

**AC:**
1. Sahte zamanlayıcıyla tetikleme ve catch-up testleri.
2. Çakışan çalıştırma atlanır.
3. NOOP otomatik arşivlenir ve bildirim gitmez.
4. `thread_wakeup` mevcut thread'e turn ekler.
5. `service install` her OS için doğru dosyayı veya komutu üretir (dosya üretimi test edilir).

### M13: Board, arena, fork
- Board ekranı, §14.7 arena, `thread.fork`.

**AC:**
1. Board sütunları durumlarla eşleşir.
2. Arena: 3 mock yarışmacı paralel çalışır; karşılaştırma ekranı; `arena.pick` sonrası diğerleri arşivlenir.
3. Fork: N. turn'ün after-checkpoint'inden yeni worktree açılır; handoff özeti ilk mesaja eklenir.

### M14: MCP sunucusu ve agent'lar arası mesajlaşma
- **`viber-desktop mcp` (stdio) ve `/mcp` (HTTP, token ister).** Tool'lar:
  - `list_projects`, `list_threads`
  - `start_thread {projectPath, prompt, provider?, model?}`
  - `get_thread {threadId}` (özet + son mesaj)
  - `send_message`, `wait_for_thread {threadId, timeoutSec ≤ 600}`
  - `get_diff`
- **Kısıtlar:**
  - MCP ile açılan thread'ler her zaman worktree'de ve en fazla `auto_edits` modunda çalışır; `origin: mcp` etiketi taşır.
  - Eşzamanlı en fazla 10 MCP kaynaklı aktif thread.
  - `control` scope'u gerekir.
- **Agent'lar arası mesajlaşma** (`features.agentMessaging`): Her Viber Desktop thread'ine dahili `viber-desktop` MCP sunucusu enjekte edilir. Tool'lar: `list_sibling_threads` (aynı run veya proje), `send_to_thread {threadId, text}` (hedef boştaysa yeni turn, çalışıyorsa kuyruk), `read_thread_summary`.
- **Döngü koruması:** Run veya proje başına saatte en fazla 20 agent'tan agent'a mesaj. Mesajlar zaman çizelgesinde "X thread'inden" etiketiyle görünür.

**AC:**
1. `@modelcontextprotocol/sdk` istemcisiyle tool testleri geçer.
2. Kısıtlar zorlanır (mod tavanı, sınır, scope).
3. Döngü sınırı aşılınca mesaj reddedilir.
4. E2E: mock thread A, B'ye mesaj gönderir; B yeni turn alır.

→ **v0.3.**

### M15: Eval harness ve istatistik
- §19.2 ve istatistik ekranı.

**AC:**
1. İki örnek görevle mock matris çalışır; sonuçlar tabloda görünür.
2. Zaman aşımı başarısız sayılır.
3. Öneri hesaplaması birim testiyle doğrulanır.
4. İstatistik ekranı gruplamaları doğru toplar.

### M16: Repo wiki, guardian
- §19.3 ve §12.5.

**AC:**
1. Wiki thread'i artifact üretir; onaylanınca `.viber-desktop/wiki/` dosyaları yazılır; AGENTS.md'de wiki dizini görünür.
2. Guardian yalnızca izinli kategorilerde çağrılır; `escalate` kullanıcıya düşer; hiçbir zaman tek başına reddetmez (test edilir).

→ **v0.4.**

---

## 23. Fonksiyonel olmayan gereksinimler

| Alan | Hedef |
|---|---|
| Gecikme | Adaptör event'inden UI'ya ≤ 100 ms (yerel) |
| Ölçek | 20 eşzamanlı çalışan thread'de UI akıcı; daemon belleği (sağlayıcı süreçleri hariç) ≤ 500 MB |
| Zaman çizelgesi | 10.000 item'da 60 fps kaydırma |
| Dayanıklılık | Daemon çökmesinde veri kaybı yok (WAL). Açılışta `running` thread'ler `interrupted` olur, öksüz süreçler temizlenir, "Devam et" sunulur. |
| Başlangıç | Daemon soğuk açılış ≤ 2 sn (1.000 thread'lik veritabanında) |
| Gizlilik | Tüm veri yerelde. Daemon'un kendi dış ağ trafiği yalnızca web push, ntfy ve gh'den oluşur. Telemetri yok. |
| Erişilebilirlik | Klavye ile tam gezinme; odak halkaları; kontrast WCAG AA |
| Yedekleme | `~/.viber-desktop` kopyalanarak yedeklenir. Ayarlarda "Veritabanını dışa aktar" seçeneği. |

---

## 24. Riskler ve önlemler

| Risk | Önlem |
|---|---|
| Sağlayıcı protokolleri ve CLI'lar sık değişir | İnce adaptörler, şemadan üretilen tipler, fixture sözleşme testleri, `doctor` sürüm uyarıları, `DECISIONS.md` kaydı |
| Abonelik/kota kuralları (SDK kullanımı limitleri farklı tüketebilir) | API anahtarı seçeneği; kullanım ekranı; README'de sağlayıcı kullanım şartları notu |
| Prompt injection'a uğramış bir agent'ın başka agent'ları başlatması | MCP mod tavanı, worktree zorunluluğu, mesaj sınırı, scope'lu token'lar, builtin deny kuralları |
| Sandbox kaçışları | Sağlayıcı sandbox'ı + worktree + kurallar katmanı; `full` mod uyarısı; Docker soketi ve git hook'ları için builtin `ask` kuralı (`docker`, `.git/hooks/` yazımı) |
| Worktree disk şişmesi | Kota uyarısı, retention GC, pnpm önerisi |
| Review darboğazı (agent sayısı > insan kapasitesi) | Board, onay kutusu, çapraz review, evaluator kanıtları |
| Kalibre edilmemiş evaluator | Rubrik dosyası, `not_tested` = başarısız, kanıt zorunluluğu, insan final review'u |
| Aşırı mühendislik | Özellik bayrakları; her bileşenin kazancını eval'le ölç |
| Windows uyumsuzlukları | CI'da Windows, cross-spawn, ConPTY, longpaths, POSIX normalize |
| Lisans | Yalnızca MIT/Apache-2.0 kaynaklardan desen ve kod; atıflar `THIRD_PARTY.md`'de |

---

## 25. Referanslar (desen kaynağı; kod kopyalarken lisansa uy)

- T3 Code (MIT), event-sourced kontrol düzlemi ve adaptörler: https://github.com/pingdotgg/t3code
- Codex CLI (Apache-2.0), app-server protokolü ve sandbox: https://github.com/openai/codex
- OpenCode (MIT), sunucu öncelikli mimari ve ACP: https://github.com/sst/opencode
- Grok Build TUI (Apache-2.0), Rust workspace ve checkpoint: https://github.com/xai-org/grok-build
- Agent Client Protocol: https://agentclientprotocol.com
- Anthropic, uzun süreli uygulama geliştirme için harness tasarımı: https://www.anthropic.com/research/harness-design-long-running-apps
- LangChain, "The Anatomy of an Agent Harness": https://www.langchain.com/blog/the-anatomy-of-an-agent-harness
- Barbaste ve ark., "Harness Engineering: Anatomy, Architecture, and Evolution of Coding Agents": https://arxiv.org/html/2609.00006v1
