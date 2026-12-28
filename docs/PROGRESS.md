# İlerleme Durumu

## 28 Aralık 2026

Tek pencere (WebView2 içinde React), üç sağlayıcının araçları, ekip, zamanlanmış görevler, terminal, push ve PR, kota görünümü, konuşma dallandırma, kalıcı izin kuralları ve sağlayıcı becerileri eklendi. Kullanım [README](../README.md) içinde.

### Gerçek modellerle denenenler

Kısa görevler, geçici projeler. Claude için Haiku, Gemini için Helium, Codex için GPT-6-Luna kullanıldı.

| Yetenek                                      | Claude            | Gemini          | Codex            |
| -------------------------------------------- | ----------------- | --------------- | ---------------- |
| Dosya yazma, komut, onay ve ret              | ✔                 | ✔               | ✔                |
| Ret notunun modele ulaşması                  | ✔                 | ✔               | ✔                |
| Durdur (çalışan komut da kapanır)            | ✔                 | ✔               | ✔                |
| Görsel                                       | ✔                 | ✔               | ✔                |
| MCP aracı                                    | ✔                 | ✔               | ✔                |
| Web                                          | ✔                 | ✔               | ✔                |
| Dosya ekleme (CSV, PDF)                      | ✔                 | ✔               | ✔                |
| Hazır tarayıcı                               | ✔                 | ✔               | ✔                |
| Uygulamayı çalışır bırakma                   | ✔                 | ✔               | ✔                |
| Soru ve plan                                 | ✔                 | ✔               | ✔                |
| Çalışırken yönlendirme                       | ✔                 | ✔ sıraya alınır | ✔                |
| Proje notları (`CLAUDE.md`) ve beceri komutu | ✔                 | ✔               | ✔                |
| Ekipte orkestratör                           | ✔                 | ✔               | ✔                |
| Ekipte worker                                | ✔                 | ✔               | ✔                |
| Konuşma ortasında sağlayıcı değiştirme       | ✔ Claude → Gemini | ✔               | ✔ Codex → Claude |

### Otomatik testler

28 Aralık 2026, 04:41: 287 birim testi ve 14 tarayıcı testi geçti. Tip ve biçim denetimi temiz.

Biçim denetimi 148 uyarı veriyor, hata yok.

### Yapılanlar (M0)

- Monorepo iskeleti (`pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `biome.json`, `vitest.config.ts`, `playwright.config.ts`, `.github/workflows/ci.yml`) kuruldu.
- `prd.md` §20.1'deki tüm `apps/*`, `packages/*` ve `packages/adapters/*` paket iskeletleri oluşturuldu.
- `packages/contracts` içinde §7, §7.1, §8/§14 ve §9 şemaları (ULID önekli ID üretici, `DumenError`, domain modelleri, event zarfları, JSON-RPC kapsam haritası) Zod v4 ile tanımlandı ve geçerli/geçersiz örneklerle test edildi.
- `apps/cli` içinde `dumen doctor` komutu (`cross-spawn` `shell: false`, sürüm ve kimlik denetimleri, `--json` / `--strict`) ve PATH manipülasyon testi yazıldı.
- `AGENTS.md`, `README.md`, `THIRD_PARTY.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md` oluşturuldu.
- `pnpm check` (typecheck + biome + vitest) yeşil.

### Manuel Doğrulama Adımları

- **M0 AC-1 (3 OS CI):** Yerel ortam Windows üzerinde doğrulandı; `ubuntu-latest` ve `macos-latest` CI koşuları depo bir GitHub uzak deposuna push edildiğinde `.github/workflows/ci.yml` üzerinden doğrulanmalıdır.

### Çalışan akışlar

- SQLite olay günlüğü, projeksiyonlar ve outbox. Tek daemon kilidi, bağımsız thread yürütme, durdurma, yeniden bağlanma ve bekleyen onayları kapatma.
- Web arayüzünde proje, konuşma, pano, istatistikler, onay ve worktree farkı. Git için tur öncesi ve sonrası checkpoint, RPC üzerinden manuel kayıt, geri yükleme ve korumalı temizlik.
- Yerel CLI girişleri ve üç protokol için taklit taşıyıcı testleri. Codex hesabı ve model listesi gerçek CLI üzerinden kontrol edildi. `agy` PATH dışında, standart kurulum dizininde de bulunur.
- Rol dağılımı önerisi doğrulanmış oturumları, aktif işleri ve bildirilen kota yüzdesini kullanır. Her role ayrı model seçilebilir.
- İnsan onaylı plan, üretim ve ayrı değerlendirme oturumu. Mock örneği gerçek bir Git worktree üzerinde çalışır. Hatalı rapor insan incelemesine gider.

- Kota sınırı için kullanıcı onaylı rol devri, hedef oturum denetimi ve aynı worktree üzerinde devam. Sahte protokol yanıtlarıyla doğrulandı. Canlı girişler son kabul aşamasına bırakıldı.
- Tek HTML veya çok dosyalı statik çıktı için çevrimdışı Chromium kontrolü. Aynı sayfada beş adıma kadar düğme ve metin kontrolü. Gerçek React/Vite üretim derlemesi ve ayrı bir modül yükleme örneği Chrome ile denetlendi.
- Düzeltme turuna verilen raporda başarılı kriterlerin yalnız kimlikleri taşınır. Başarısız veya doğrulanamayan kriterler için sınırlı kanıt metni gönderilir. Tam rapor kayıtta kalır.

- Hafıza ekranı ve proje bazında not aktarımı. AGENTS.md ile CLAUDE.md için kontrollü derleme, dış düzenleme ve eski sürüm denetimleri.
- Konuşma devri, aynı çalışma dizini için eşzamanlı iş engeli ve ayrı worktree dizinlerinde ortak dosya uyarısı.

- Arena karşılaştırması ve düzenlenebilir görev bölümü. Aynı commit üzerinden iki ila dört ayrı worktree, yan yana diff, kazanan seçimi ve arşivleme.
- Salt okunur bağımsız inceleme. Biçim denetimli bulgular, seçili taslakları kaynak tura gönderme ve olaylardan yeniden kurma.

- Başarılı yazma turlarından hafıza önerileri, proje düzeyinde tekrar denetimi ve sürüm kontrollü kabul veya ret.
- Arena görevlerinde birleşik fark, isteğe bağlı geçici kopyada Node testleri ve yeni yerel dal.

### Açık işler

- Gerçek bir GitHub deposuna push ve PR. Yerel uzak depo ile test edildi.
- Onaysız çalışma modu, telefondan erişim ve telefona bildirim, artifact ekranı, eval paketleri, repo wiki.
- Kurallar ekranı yalnızca komut kurallarını düzenler. Dosya, ağ ve MCP kuralları dosyadan okunur ve uygulanır.
- Pipeline'da her ölçüt için bağımsız kanıt denetimi ve sunucu gerektiren uygulamaların kontrolü.
- Arena'da `node --test` dışındaki test komutları ve çakışma çözüm ekranı.
- Hafıza derleyicisinde skill ve MCP hedefleri, dışarıdaki düzenlemeleri içe aktarma.
- Üç sistemde yeşil CI koşusu. İlk koşudaki hatalar düzeltildi (ADR-032), yeni koşu bekleniyor.
