# İlerleme Durumu

## 30 Aralık 2026

- Kanıt kartına söküm testi eklendi (ADR-046). Değişikliğin hangi parçaları sökülünce hiçbir kontrolün kalmadığını gösterir.
- Kanıt kartı değişen sonuçları yan yana gösterir, hangisinin doğru olduğuna kullanıcı karar verir (ADR-047).
- Söküm testi 0.1.3'te iki test açığı buldu ve ikisi kapatıldı: oturum dosyalarının yol engeli ve bilgi notlarının sürüm kontrolü.
- Karar satırları gerçek modellerle iki kez denendi (`VIBER_DESKTOP_WORK=order node scripts/live-proof.mjs`). Gemini (Helium), Codex (Luna) işinde kapanmış siparişin iadesini kendiliğinden karşılaştırdı ve `269.90999999999997 TL` hatasını buldu. Codex, Gemini işinde iadenin 1000 TL yerine 900 TL olduğunu gösterdi; eski sonuç seçilince Gemini düzeltti ve kural geçti.
- Aynı denemede iki sonucun da yanlış olduğu bir durum çıktı. Kullanıcı artık doğrusunu yazabilir.

## 29 Aralık 2026

Windows uygulamasının ana penceresi artık hesap ve model seçimiyle açılıyor. Hesap bağlantısı, model erişimi ve abonelik reddi ayrı durumlar. Başlangıç ekranından deneme moduna geçiş, proje açma ve art arda iki mesaj Windows paket testi kapsamında.

- Canlı konuşma denetimi için `VIBER_DESKTOP_LIVE=1 node scripts/live-conversation.mjs claude:haiku acp:gemini-helium codex:gpt-6-luna` kullanılabilir. Her sağlayıcıda iki mesaj abonelik kullanımına sayılır. Bu çalışmada Gemini ve Codex iki mesajdaki bağlam denetimini geçti. Claude oturumu açık olsa da sağlayıcı abonelik erişimini reddetti.
- Plan ve salt okunur görevler öneri yazabilen hafıza sunucusunu kullanmaz. Hazırlanan görevler araçları listeleyebilir. Araç çalıştırma talebi etkin görev gerektirir. Ekibi durdurmak ekip anahtarını geçersiz kılar.
- Kanıtlanan davranışlar projede saklanabilir ve sonraki görevlerin sonunda yeniden çalışır. Uygulama bu sırada kapanırsa görevin dosyaları açılışta geri gelir (ADR-045).
- Uzun bir istek artık başka modele geçişi engellemez. İlk ve son istek, kararlar ve retler eksiksiz aktarılır.
- Kota bitince geçiş proje bazında izin ister ve komut ya da dosya değişikliği içeren bir mesajı kendiliğinden yinelemez.

## 28 Aralık 2026

Tek pencere (WebView2 içinde React), üç sağlayıcının araçları, ekip, zamanlanmış görevler, terminal, push ve PR, kota görünümü, konuşma dallandırma, kalıcı izin kuralları ve sağlayıcı becerileri eklendi. Kullanım [README](../README.md) içinde.

Aynı gün ikinci bölümde rakiplerin güçlü yönleri eklendi: riskliyse soran otomatik izin ve korumalı alan, bitmeden kontrol, yedek model zinciri, PR takibi ve otomatik düzeltme, görevler arası çalışma, çok satırlı yorum, hazır ekipler ve zorunlu doğrulayıcı, koda bağlı hafıza, mesajlar arasında açık kalan model.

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

Otomatik izin (küçük bir düzeltme, testler korumalı alanda): Claude 22 saniyede, Gemini 29,5 saniyede soru sormadan bitirdi. Codex (GPT-6-Luna) da soru sormadan bitirdi.

### Kanıt kartı

Dört satırlık bir `slug.mjs` dosyasına Türkçe harf desteği eklendi ve iş başka modellere sınatıldı (`node scripts/live-proof.mjs`). İlk satırda kontroller onayla, ötekilerde korumalı alanda sorusuz çalıştı.

| Yazan          | Sınayan         | Sonuç                                                                                                     |
| -------------- | --------------- | --------------------------------------------------------------------------------------------------------- |
| Claude (Haiku) | Claude (Haiku)  | 10 kontrol geçti, `foo-bar` → `foobar` kararı kullanıcıya gösterildi                                      |
| Claude (Haiku) | Gemini (Helium) | 12 kontrol, 2 sorun. Biri gerçek bir gerileme: `hello-world` önceden tireli kalıyordu, artık `helloworld` |
| Codex (Luna)   | Claude (Haiku)  | 7 kontrol geçti                                                                                           |
| Codex (Luna)   | Codex (Luna)    | 4 kontrol, 1 sorun (kelime içindeki tire siliniyor mu). Kalan kontrol geri gönderildi, Codex düzeltti     |

İlk deneme iki eksiği gösterdi ve ikisi de düzeltildi: korumalı alan açılmazsa kontrol düşüyordu, artık komut gibi soruluyor. Sonuçsuz biten sınama yeniden başlatılabiliyor.

İstek belirsizse sınayanlar farklı yorumlayabilir: Gemini tirenin silinmesini, Codex silinmemesini sorun saydı. Bu yüzden düzeltme kendiliğinden gönderilmez, karar kullanıcınındır.

### Otomatik testler

28 Aralık 2026, 15:55: 369 birim testi ve 16 tarayıcı testi geçti, 1 test atlandı. Tip denetimi temiz, biçim denetiminde hata yok (174 uyarı).

### Yapılanlar (M0)

- Monorepo iskeleti (`pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `biome.json`, `vitest.config.ts`, `playwright.config.ts`, `.github/workflows/ci.yml`) kuruldu.
- `prd.md` §20.1'deki tüm `apps/*`, `packages/*` ve `packages/adapters/*` paket iskeletleri oluşturuldu.
- `packages/contracts` içinde §7, §7.1, §8/§14 ve §9 şemaları (ULID önekli ID üretici, `ViberError`, domain modelleri, event zarfları, JSON-RPC kapsam haritası) Zod v4 ile tanımlandı ve geçerli/geçersiz örneklerle test edildi.
- `apps/cli` içinde `viber-desktop doctor` komutu (`cross-spawn` `shell: false`, sürüm ve kimlik denetimleri, `--json` / `--strict`) ve PATH manipülasyon testi yazıldı.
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

- Viber Desktop içinden gerçek bir GitHub deposuna push ve PR. Yerel uzak depo ile test edildi.
- Otomatik izin modunda gerçek Codex denemesi.
- PR takibi ve otomatik düzeltme gerçek bir PR ile denenmedi. Testler gerçek Git depoları ve hazır GitHub yanıtları kullanır.
- Windows 11'de deneme. Geliştirme ve testler Windows 10'da yapıldı.
- Yeni görevin ilk mesajında sağlayıcı aracının açılış süresi.
- Telefondan erişim ve telefona bildirim, artifact ekranı, eval paketleri, repo wiki.
- Kurallar ekranı yalnızca komut kurallarını düzenler. Dosya, ağ ve MCP kuralları dosyadan okunur ve uygulanır.
- Pipeline'da her ölçüt için bağımsız kanıt denetimi ve sunucu gerektiren uygulamaların kontrolü.
- Arena'da `node --test` dışındaki test komutları ve çakışma çözüm ekranı.
- Hafıza derleyicisinde skill ve MCP hedefleri, dışarıdaki düzenlemeleri içe aktarma.
- CI: ilk koşular üç sistemde de kaldı, hatalar düzeltildi (ADR-043). Koşuların sonucu GitHub Actions sayfasındadır.
