# Karar Kaydı (ADR)

Bu dosya `prd.md` §0.1 ve §0.3 uyarınca alınan mimari ve uygulama kararlarını kaydeder.

## 2026-12-12 — ADR-001: Çalışma Branch'i Seçimi (`dev`)

- **Bağlam:** `prd.md` §0.5 korumalı `main` / `master` branch'lerine commit ve push yapılmasını yasaklar; repo başlangıçta git deposu değildi.
- **Karar:** Git deposu doğrudan `dev` branch'i üzerinde başlatıldı. Tüm milestone commit'leri ve `m0`..`m16` etiketleri `dev` geçmişinde tutulur.
- **Alternatif:** `main` branch'i açıp yan branch oluşturmak. Korumalı branch'e yanlışlıkla commit riskini sıfırlamak için `dev` tek başlangıç branch'i olarak seçildi.

## 2026-12-12 — ADR-002: Monorepo ve Sözleşme İlkeleri (M0)

- **Bağlam:** `prd.md` §6 ve §20.1 tüm monorepo yapısını, TypeScript (`strict` + `noUncheckedIndexedAccess`), Biome, Vitest, Playwright ve Zod v4 sözleşmelerini tanımlar.
- **Karar:** Tüm domain, event, RPC zarfı ve hata sözleşmeleri `packages/contracts` altında Zod v4 şemaları olarak tek kaynakta toplanır; TS tipleri `z.infer` ile türetilir. `tsconfig.base.json` `NodeNext` + `verbatimModuleSyntax` kullanır; web arayüzü kendi Vite bundler tsconfig'inde `bundler` çözümlemesini kullanır.
- **Alternatif:** Ortak tek `tsconfig` paylaşmak. Node 24 ESM ile Vite frontend ihtiyaçları ayrıştığından temel dosyada `NodeNext` tutup `apps/web` için uyarlanmış ayar kullanmak daha sadedir.

## 2026-12-12 — ADR-003: Vitest 4 `test.projects` Yapılandırması (M0)

- **Bağlam:** Vitest 4.1.12'de workspace tanımı `vitest.config.ts` içindeki `test.projects` üzerinden doğrudan desteklenmektedir.
- **Karar:** Ayrı `vitest.workspace.ts` yerine kök `vitest.config.ts` içinde `test.projects: ['apps/*', 'packages/*', 'packages/adapters/*']` kullanıldı.
- **Alternatif:** Eski `vitest.workspace.ts` dosyasını tutmak; gereksiz ikiliği önlemek için tek yapılandırma dosyası tercih edildi.

## 2026-12-12 — ADR-004: `cross-spawn` v8 Adlandırılmış Export (M0)

- **Bağlam:** `cross-spawn@8.0.0` saf ESM TypeScript paketidir ve default export yerine adlandırılmış `{ spawn }` export'u sunar.
- **Karar:** Tüm alt süreç başlatmalarında `import { spawn } from 'cross-spawn'` kullanılır (`shell: false`).
- **Alternatif:** `cross-spawn` v7 + `@types/cross-spawn`; modern Node 24 ESM ile uyum için v8 tercih edildi.

## 2026-12-27 — ADR-005 · Yerel sağlayıcı oturumları

Kullanıcı kodlama planlarıyla çalışmak istiyor. Resmi istemci kendi oturumunu yönetir. Doğrudan OAuth belirteci saklama ve otomatik API anahtarına geçiş seçilmedi. Claude için yerel CLI, Google için Antigravity ACP kullanılır. ACP salt okunur rol alamaz. Abonelik hakkı sağlayıcıya bağlıdır.

## 2026-12-27 — ADR-006 · Çökme ve eşzamanlılık

Uzun süren tek bir onayın diğer işleri engellememesi için thread başına sıra ve ayrı kontrol komutları seçildi. Sonucu bilinmeyen çağrıları yeniden denemek çifte işlem ve ek tüketim doğurabilir. Bu durumda çalışma kesilir. Eski PID üzerinden süreç sonlandırma yerine SQLite yazıcı kilidi kullanılır.

## 2026-12-27 — ADR-007 · Plan, değerlendirme ve dosyalar

Salt okunur roller yanıt döndürür. Üretici gözetimli çalışır. Modelin nihai kararı yerine onaylı kriterlerle birebir eşleşme aranır. Otomatik merge yoktur. Git geri yükleme öncesi kayıt alınır. Zorla temizleme yerine kirli, yok sayılan dosya içeren veya paylaşılan çalışma dizinleri korunur.

## 2026-12-27 — ADR-008 · Sağlayıcı ve model seçimi

Kota ölçüleri sağlayıcılar arasında karşılaştırılabilir token bütçeleri sunmuyor. Bilinmeyen kotaya sayı atamıyoruz. Kota tükenmişse hesap öneri dışında kalır. %10 eşiği bir yerel tercih olup sağlayıcı kuralı değildir. Aktif iş sayısı ve bağımsız değerlendirme tercihi eşit adayları ayırır. Sessiz hesap değiştirme yerine kullanıcı işe başlamadan önce seçimi görür. Proje içeriğini öneri için başka bir modele göndermiyoruz.

## 2026-12-27 — ADR-009 · Kesilen rolü sürdürme ve bağımsız kontrol

Hesap değiştirmek yeni bir veri paylaşımı anlamına gelir. Bu yüzden devir açık seçim gerektirir. Yarım kalan dosyalar aynı worktree üzerinde durur. İstek eski thread kimliğine aitse reddedilir. Yeni sağlayıcıya önceki konuşmanın tamamı gönderilmez.

İlk tarayıcı kontrolü için Playwright doğrudan tek bir HTML yanıtı sunar. Çevrimdışı tarayıcı bağlamı her kontrol için yeniden oluşturulur. Proje komutları ve ayrı sunucu yaşam döngüsü bu kapsamda çalıştırılmaz.

## 2026-12-27 — ADR-010 · Statik çıktı ve düzeltme bağlamı

Çok dosyalı önizlemede proje sunucusu açmadan Playwright istekleri yalnızca seçilen çıktı klasöründen karşılanır. Tek dosyalık denetimler mevcut davranışını korur. Statik denetim sunucu işlevlerini ve farklı sayfalara geçişi kapsamaz.

Düzeltme turlarında kabul kriterleri ve onaylı plan korunur. Başarılı maddelerde tekrar eden kanıtlar yerine kimlikler gönderilir. Özet 1000, bekleyen işlerin kanıtları toplam 8000 Unicode kod noktası ile sınırlıdır. Her kanıt için üst sınır 2000'dir. Bu sınırlar token ölçümü değildir. Tam rapor olay günlüğünde kalır.

## 2026-12-27 — ADR-011 · Ortak proje notları ve devir

Ana projede kaydedilmiş notların yeni worktree oturumlarına ulaşması için tüm roller onaylanmış ana proje notlarını okur. Bu sayede kullanıcı her not için commit oluşturmak zorunda kalmaz. Harici agent dosyalarının güncellenmesi ayrı ve açık bir eylemdir. Önceden derlenmiş bölümün özeti değişirse işlem durdurulur. Kullanıcı metni olaylara eklenmez.

Genel görev devri için ikinci bir model çağrısı yerine son yanıt düzenlenebilir taslak olarak kullanılır. Aynı çalışma alanındaki işler sırayla yürür. Farklı çalışma alanlarının değişen dosyaları istek üzerine karşılaştırılır, böylece sürekli Git taraması yapılmaz.

## 2026-12-27 — ADR-012 · Paralel işler ve bağımsız inceleme

Paralel grup başlamadan önce tek bir Git commit kimliği çözülür. İşler, çalışma dizinleri ve grup kaydı aynı olay işleminde sıraya alınır. Her görev kendi çalışma dizininde çalışır. Ayrı alt görevlerde kazanan seçimi uygulanmaz. Karşılaştırma için kullanıcı seçimi yalnızca diğer adayların konuşmalarını arşivler.

İnceleme yeni bir salt okunur oturumda yapılır. Bulgu metni güvenilmeyen veri olarak gönderilir. Kullanıcının seçtiği yorumların durumu, düzeltme turu ve iş kuyruğu tek işlemde kaydedilir. Kaynak tur kimliği eskiyse işlem reddedilir. İnceleme yapan konuşma yeni görev için tekrar kullanılamaz.

## ADR-013 · Kullanıcının incelediği değişikliklerin uygulanması

Hafıza önerileri proje olay akışından okunur. Metnin özeti aynı projenin farklı görevlerinden gelen tekrarları eler. Kabul ve ret için güncel belge sürümü gerekir. Öneri kabulünde dosya yazımı ile veritabanı kaydı arasında kesinti olursa aynı satır yeniden eklenmez.

Paralel görevlerde birleştirme yalnızca ortak başlangıç commit'ine bağlı son kayıtlardan yapılır. Önizleme ve onay arasında Git ağacının kimliği değişirse işlem durur. Yeni dal oluşturma eski bir dalın üzerine yazamaz. Dal oluşturma ve olay kaydı ayrı işlemlerdir. Kesinti durumunda yeniden denemeden önce yerel dalı kontrol edin.

## ADR-014 · Yerel açılış ve model seçimi

Başlatıcı komut satırına yerel yönetici anahtarını eklemez. Yalnızca tek kullanımlık, bir dakika geçerli kod tarayıcıya iletilir. Tarayıcı kodu adresten kaldırır. Sunucu yalnızca doğru 127.0.0.1 adresi, port ve Origin ile gelen POST isteğini kabul eder.

Canlı testte CLI'ın yapılandırılmış modeli mevcut ChatGPT hesabında 400 hatasına yol açtı. Kullanıcı model belirtmediğinde adaptör hesap kataloğundaki görünür varsayılanı veya ilk görünür modeli seçer. Kullanıcı açıkça model belirttiğinde bu tercih korunur. Sağlayıcılar arasında kullanıcıdan habersiz geçiş yapılmaz.

## ADR-015 · Yerel değişiklikleri teslim etme

Mevcut dosya farkı, checkpoint ile aynı geçici indeks ve dışlama kurallarıyla hazırlanır. Kaydetme sırasında HEAD ve ağaç yeniden doğrulanır. Çalışma dalı, ana proje ve kullanıcı indeksi korunur. Yeni dal yalnızca beklenen eski referans sıfır olduğunda oluşturulur. Bu akış için admin kapsamı gerekir.

## ADR-016 · Claude için onaylı komutlar

Claude Code 2.1.316 ile `can_use_tool` akışı gerçek oturumda doğrulandı. Bash yalnızca yazma izni olan turlarda açılır ve `--restricted` korunur. Oturum iznini CLI'ın kural önerileri yerine Dümen tutar. Böylece her çağrı aynı politika denetiminden geçer. İzin birebir aynı komut ve dizinle veya aynı dosyayla sınırlıdır. Bileşik komutlar hatırlanmaz.

Komut dizini her çağrıda sabitlenir, çünkü önceki bir `cd` onay kartındaki dizini yanlış gösterebilirdi. Arka plan komutları kapatıldı, çünkü CLI turla birlikte kapanır. Windows yalnızca ana süreci sonlandırdığı için durdurma işlemi `taskkill /T` kullanır. Diğer sistemlerde ayrı süreç grubu sonlandırılır. Bu değişiklik Codex ve Antigravity süreçlerini de kapsar.

Yerleşik ret kuralları kök dizin silme, korumalı dala zorla gönderim ve anahtar dosyalarını kapsar. Metin eşlemesi olduğu için güvenlik sınırı sayılmaz. Alternatif olarak bütün Bash çağrıları için CLI'a `ask` kuralı verilebilirdi. `ls` gibi komutlarda gereksiz onay doğuracağı için seçilmedi.

**Güncelleme (ADR-026):** `--restricted` kaldırıldı, bütün Bash çağrıları için `ask` kuralı verildi. Salt okunur komutlar artık Dümen'in kendi kuralıyla sorulmadan geçiyor.

## Windows masaüstü istemcisi (ADR-018 ile güncellendi)

Windows x64 ana dağıtım hedefidir. PRD'deki Electron önerisinin yerini .NET 10 ve WPF aldı. Arayüz tarayıcı veya WebView başlatmaz. Mevcut orkestrasyon motoru, Git işlemleri ve sağlayıcı adaptörleri ayrı bir Node.js sürecinde çalışır. Windows istemcisi yalnızca 127.0.0.1 üzerinde kimlik doğrulamalı JSON-RPC kullanır. Uygulama açılışındaki dosya erişimlerini azaltmak için motor esbuild ile paketlenir. Playwright yalnızca tarayıcı kontrolü istendiğinde yüklenir. Web arayüzü ayrı geliştirme seçeneği olarak korunur.

## 2026-12-28 · ADR-017 · Yeni görev dizinini hazırlama

Kurulum komutları ve kopyalanacak dosyalar projedeki `.dumen/config.jsonc` içindedir ve güven parmak izine dahildir. Dosya değişirse güven yeniden istenir. Yalnızca Git'in yok saydığı dosyalar kopyalanır, bağlantılar izlenmez. Kopyalanan `.env` dosyasını model okuyabilir; ekran bunu söyler. `env.passthrough` yalnızca kurulum komutlarına uygulanır, modellere uygulanmaz.

Başlangıç noktası verilmezse görev projenin o anki hâlinden başlar. Commit edilmemiş dosyalar geçici indeksle "Uncommitted project changes" commit'ine alınır, kullanıcının dalı ve indeksi değişmez. PRD §11.1 HEAD'den başlamayı öngörüyordu. Bu depoda HEAD'de 95, klasörde 256 dosya vardı, yani model eski kodu görecekti. Bu yüzden sapıldı. Dal push edilirse bu commit de gider; form bunu gösterir.

## 2026-12-28 · ADR-018 · Tek arayüz: WebView2 içinde React

`Dumen.exe` motoru başlatır ve React arayüzünü WebView2 penceresinde açar. Her özelliği iki kez yazmamak için WPF ekranları donduruldu; `--classic` ile açılır. Dış bağlantılar varsayılan tarayıcıda açılır. Electron'a göre paket küçük kalır (yaklaşık 8 MB ZIP), karşılığında Windows'a bağlıdır.

## 2026-12-28 · ADR-019 · Araçlar ve ortak MCP listesi

MCP sunucuları `~/.dumen/mcp.json` dosyasında bir kez tanımlanır ve üç sağlayıcıya da verilir. Projedeki `.mcp.json` ve `.dumen/mcp.json` güven denetiminden sonra okunur. Sağlayıcının kendi yapılandırması değişmez. Gizli değerler arayüze gönderilmez, yalnızca adları görünür. Claude ve Gemini ağ kısıtını uygulayamadığı için ağ onlarda açık gösterilir. Codex'te varsayılan kapalıdır.

## 2026-12-28 · ADR-020 · Orkestratör ve worker

Orkestratör sıradan bir görevdir. Daemon ona `/mcp/team` adresinde yedi araç sunar. Anahtar göreve özeldir. Kurallar istemde değil daemon'da uygulanır: yalnızca kullanıcının seçtiği modeller, en çok 4 etkin ve istek başına 12 worker, orkestratörden geniş olmayan izin, iç içe worker yok. Worker onayları kullanıcıya gelir. Çakışan birleştirme hiçbir dosyayı değiştirmez. Birleşik kontrolü orkestratör kendi dizininde çalıştırır, daemon ayrıca doğrulamaz. Araştırma gerekçeleri [yol haritasında](ROADMAP.md).

## 2026-12-28 · ADR-021 · Konuşma ortasında sağlayıcı değiştirme ve dallandırma

Sağlayıcı oturumları taşınamaz. Yeni sağlayıcının ilk mesajına konuşmanın kaydı eklenir: mesajlar, değişen dosyalar, komutlar, yanıtlar ve retler. Kayıt 48.000 karakterle sınırlıdır, eski bölüm atılır. Dallandırma aynı kaydı kullanır ve dosyaları görevin başlangıç commit'i üzerine kopyalar. Ham araç çıktıları taşınmaz. Eski mesajı düzenleme de bir dallandırmadır: kopya o turun başındaki dosyalarla ve ondan önceki konuşmayla açılır. Yerinde geri sarma yapılmaz, çünkü sağlayıcı oturumu geri alınamaz ve sonraki iş kaybolurdu.

## 2026-12-28 · ADR-022 · Terminal ve teslim

Terminal, commit, push ve PR `admin` kapsamı ister; terminal `control` ile açılsaydı uzaktan erişim tam kabuk demek olurdu. Terminal çıktısı yalnızca açan istemciye gider. Projeye aktarma üç yönlü birleştirmedir, sonuç commit edilmez ve kullanıcının hazırladığı dosyalar olduğu gibi kalır. Commit kullanıcının Git kimliğiyle ayrı dala yapılır. `main` ve `master` reddedilir, zorla gönderim yoktur. PR için `gh` kullanılır, yoksa sağlayıcının web formu açılır.

## 2026-12-28 · ADR-023 · Zamanlanmış görevler

Zamanlama `croner` ile hesaplanır, 15 saniyelik tek bir denetim döngüsü çalıştırır. Aynı döngü uyku sonrası kaçırılan işi de yakalar: yalnızca en son kaçırılan zaman, 12 saati geçmediyse. Önceki çalışma sürüyorsa yenisi atlanır. Model `DUMEN_NOOP` yazar ve dosya değişmemişse görev arşivlenir. İki koşul birlikte aranır, çünkü modelin sözü tek başına kanıt değildir. İşletim sistemi servisi kurulmaz; Dümen açık olmalıdır.

## 2026-12-28 · ADR-024 · Kota görünümü

Kota sağlayıcının kendi aracından okunur: Codex `account/rateLimits/read`, Gemini `agy usage`, Claude yanıtla gelen `rate_limit_event`. Claude'un değeri bu yüzden ilk yanıttan sonra görünür. Sıfırlanma saati geçen pencere gösterilmez.

## 2026-12-28 · ADR-025 · Kalıcı izin kuralları

Kullanıcının kuralları `~/.dumen/policy.jsonc` dosyasında durur, her kural isteğe bağlı bir proje yolu taşır. "Bu projede hep izin ver" depoya yazmaz, çünkü depoya yazılan bir izin başkasının bilgisayarında da geçerli olurdu. Projenin getirdiği `.dumen/policy.jsonc` yalnızca güven onayından geçen baytlardan okunur ve güven penceresi izin verdiği komutları gösterir. İki dosya da `deny` > `ask` > `allow` sırasıyla birlikte değerlendirilir.

Bileşik komut parçalarına ayrılır ve her parçanın izinli olması gerekir. Aynı metin Bash, PowerShell veya cmd'de çalışabildiği için yalnızca üçünün de aynı okuduğu yazım kabul edilir; değişken, alt komut, yönlendirme ve belirsiz tırnak içeren her şey sorulur. PRD'deki `shell-quote` bu ayrımı yapmadığı için kullanılmadı. Kişisel dosya okunamazsa hiçbir kural uygulanmaz ve her istek sorulur, çünkü neyin yasaklandığı bilinemez. Kurallar anahtar dosyalarına, `.git` ve `.env` dosyalarına veya görev dizininin dışına izin veremez.

## 2026-12-28 · ADR-026 · Sağlayıcının kendi notları, becerileri ve komutları

Claude `--restricted` ile çalışınca `CLAUDE.md`, beceriler, komutlar ve alt ajanlar da yüklenmiyordu. Bu seçenek kaldırıldı. Yerine `--settings` ile `Bash`, `WebFetch`, `mcp__*` ve (her adımda sor modunda) dosya araçları için `ask` kuralı verilir. `ask` kuralı bütün izin kurallarından ve modlardan önce gelir. Hook'lar, becerilerin içindeki otomatik kabuk komutları, `bypassPermissions` ve CLI'ın kendi hafızası kapatılır. Gerçek CLI ile denendi: hook çalışmadı, `bypassPermissions` isteyen alt ajan ve `allowed-tools: Bash(*)` taşıyan komut Dümen'e sordu.

Komut listesi sağlayıcının aracından okunur (`initialize`, `skills/list`, `available_commands_update`) ve yalnızca güvenilen projede istenir. Komut ancak mesajın başında tanındığı için Dümen'in eklediği bağlam ayrı bir blokta önden gönderilir. `CLAUDE.md` Codex'e `project_doc_fallback_filenames`, Gemini'ye sistem istemi eki olarak verilir.

## 2026-12-28 · ADR-027 · Sorular ve hata metinleri

Gemini ve MCP sunucuları soruları form (elicitation) olarak gönderir. Bunlar Claude ve Codex sorularıyla aynı karta çevrilir. Gizli bilgi isteyen sorular yanıtlanmaz, çünkü yanıtlar konuşmada saklanır. Daemon hataları İngilizce kalır; web istemcisi sık görülenleri tek tabloda çevirir ve bir test tablodaki her metnin kodda hâlâ bulunduğunu denetler.

## 2026-12-28 · ADR-028 · Hazır tarayıcı

Codex Desktop, Antigravity ve Claude Desktop modele tarayıcı verir; Dümen'de bu yalnızca kullanıcı bir MCP sunucusu eklerse vardı. Paketteki Playwright `playwright mcp` komutunu içerdiği için ek indirme olmadan üç sağlayıcıya aynı `dumen_browser` sunucusu verilir. Windows'ta kurulu Edge, her turda boş bir profille ve penceresiz açılır; kullanıcının oturumları görülmez.

- Sunucu adı ayrılmıştır. Proje dosyası bu adı kullanamaz, kullanıcı yalnızca kapatabilir. Ad ayrılmasaydı onaysız geçen araçlar başka bir programa ait olabilirdi.
- Bu bilgisayardaki adresleri açmak, sayfayı okumak ve ekran görüntüsü sormadan geçer. Başka siteye gitmek ağ erişimi sayılır ve sitenin adıyla sorulur. Tıklama, yazma ve sayfada kod çalıştırma sorulur. `browser_run_code_unsafe` sayfa dışında kod çalıştırdığı için hep reddedilir.
- Görevde ağ kapalıysa tarayıcı ölü bir vekil sunucuyla açılır; yerel sayfa dışındaki hiçbir istek çıkamaz. Ağ açıkken yerel bir sayfanın kendi kodu dışarıya istek gönderebilir.
- Pipeline aşamaları, gözden geçirenler ve salt okunur görevler tarayıcı almaz.

Araçların döndürdüğü görseller yüklenen görsellerle aynı yerde saklanır ve sohbette gösterilir. Gemini görseli kendi klasörüne yazıp yalnızca adresini bildirir; Dümen yalnızca o klasördeki görselleri okur.

## 2026-12-28 · ADR-029 · Görevin uygulaması

Sağlayıcı araçları tur sonunda kapandığı için modelin başlattığı geliştirme sunucusu da kapanıyordu. Artık her görevin bir uygulaması vardır ve onu daemon çalıştırır. Model `dumen_app` araçlarını (`start_app`, `app_output`, `stop_app`), kullanıcı Önizleme sekmesini kullanır; ikisi aynı süreci görür.

`start_app` izin sırasında sıradan bir komuta çevrilir. Böylece engeller, kurallar ve "Bu projede hep izin ver" aynen geçerlidir ve kullanıcı aracın adını değil komutu görür. Okuma ve durdurma sorulmaz, çünkü yalnızca bu uygulamayı etkiler. Araç anahtarı görev çalışırken geçerlidir.

Uygulama görev dizininde, gizli ortam değişkenleri çıkarılmış olarak çalışır. Görev arşivlenince veya Dümen kapanınca bütün alt süreçleriyle durur. Adres çıktıdan okunur; bulunamazsa 20 saniye sonra uygulama çalışmaya devam eder ve araç o ana kadarki çıktıyı döndürür. Ekip araçlarıyla ortak MCP kodu `tool-server.ts` içindedir.

## 2026-12-28 · ADR-030 · Eklenen dosyalar

Görseller modele doğrudan verilir. Diğer dosyalar görev dizinindeki `.dumen-artifacts/files/` altına kopyalanır ve yolu mesajın önünde bildirilir, çünkü üç sağlayıcının ortak yeteneği çalışma dizinindeki dosyayı okumaktır. Bu klasör kendini Git'ten gizler; commit'e ve projeye aktarılan değişikliklere girmez. Aynı adlı farklı dosyanın üzerine yazılmaz. Sınırı aşan yükleme kesilmez, reddedilir.

## 2026-12-28 · ADR-031 · Codex ve Gemini farklarının kapatılması

- Codex her komutu bir kabuk çağrısına sararak bildirir. Bağdaştırıcı sarmalı çözer, çünkü izin kuralları ve kullanıcı asıl komutu görmelidir. Bilinmeyen bir seçenek içeren çağrı çözülmez, olduğu gibi gösterilir.
- Codex MCP onayında araç adını yalnızca soru metninde verir. Ad oradan okunur; yoksa tarayıcı ve uygulama kuralları Codex'e uygulanmaz.
- Codex ve Antigravity ret yanıtında neden alanı yoktur. Kullanıcının notu Codex'e çalışan tura yönlendirme olarak, Antigravity'ye aynı turda ikinci istem olarak gider.
- Codex'in yapılacaklar aracı varsayılan olarak kapalıdır, Dümen `tools.update_plan.enabled` ile açar.
- Antigravity'nin araç tanımlarını kendi klasöründen okuması zaman çizgisinde gösterilmez.
- Ekip seçiliyken liderin kendi alt ajanları kapatılır (Codex `agents.enabled`, Claude `Task`). Açıkken Codex işi seçilen worker yerine kendi alt ajanına verebiliyordu. Antigravity'de böyle bir ayar yok, yalnızca talimatla istenir.

## 2026-12-28 · ADR-032 · Üç sistemde CI

İlk CI koşusu üç sistemde de düştü. Hataların çoğu testte değil üründeydi:

- **Kapanış:** Bir araç çağrısının yanıtı yazılırken Dümen kapanırsa bağlantı 72 saniye açık kalıyor ve kapanış onu bekliyordu. Sunucu artık bütün işler bittikten sonra açık bağlantıları keser.
- **Bağlantı arkasındaki klasör:** Ev klasörü bir bağlantı ya da kısa Windows adı (`RUNNER~1`) üzerinden açılırsa görevin dosyaları görevin dışında sayılıyor, görev hiç başlamıyordu. Daemon ev klasörünü açılışta gerçek yoluna çevirir.
- **macOS terminali:** `node-pty` paketi yardımcı programını çalıştırma izni olmadan dağıtıyor. İzin ilk terminalde verilir. Düzeltilmiş kararlı sürüm çıkınca kaldırılabilir.
- **`better-sqlite3`:** Hazır dosyaları paketin içindedir. pnpm yine de boş bir derleme adımı çalıştırıyor ve Visual Studio arıyordu. Derlenmeyecek paketler listesine alındı.
- **Satır sonları:** `.gitattributes` her sistemde LF verir. Windows'ta CRLF gelen dosyalar biçim denetiminden geçmiyordu.

E2E, Ubuntu makinesinde kurulu Chrome'u kullanır (`DUMEN_BROWSER=chrome`). Tarayıcı kontrolü yalıtımı açık tutar; Ubuntu bunu Playwright'ın indirdiği Chromium için engeller.
