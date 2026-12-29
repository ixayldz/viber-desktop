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

Claude Code 2.1.316 ile `can_use_tool` akışı gerçek oturumda doğrulandı. Bash yalnızca yazma izni olan turlarda açılır ve `--restricted` korunur. Oturum iznini CLI'ın kural önerileri yerine Viber Desktop tutar. Böylece her çağrı aynı politika denetiminden geçer. İzin birebir aynı komut ve dizinle veya aynı dosyayla sınırlıdır. Bileşik komutlar hatırlanmaz.

Komut dizini her çağrıda sabitlenir, çünkü önceki bir `cd` onay kartındaki dizini yanlış gösterebilirdi. Arka plan komutları kapatıldı, çünkü CLI turla birlikte kapanır. Windows yalnızca ana süreci sonlandırdığı için durdurma işlemi `taskkill /T` kullanır. Diğer sistemlerde ayrı süreç grubu sonlandırılır. Bu değişiklik Codex ve Antigravity süreçlerini de kapsar.

Yerleşik ret kuralları kök dizin silme, korumalı dala zorla gönderim ve anahtar dosyalarını kapsar. Metin eşlemesi olduğu için güvenlik sınırı sayılmaz. Alternatif olarak bütün Bash çağrıları için CLI'a `ask` kuralı verilebilirdi. `ls` gibi komutlarda gereksiz onay doğuracağı için seçilmedi.

**Güncelleme (ADR-026):** `--restricted` kaldırıldı, bütün Bash çağrıları için `ask` kuralı verildi. Salt okunur komutlar artık Viber Desktop'un kendi kuralıyla sorulmadan geçiyor.

## Windows masaüstü istemcisi (ADR-018 ile güncellendi)

Windows x64 ana dağıtım hedefidir. PRD'deki Electron önerisinin yerini .NET 10 ve WPF aldı. Arayüz tarayıcı veya WebView başlatmaz. Mevcut orkestrasyon motoru, Git işlemleri ve sağlayıcı adaptörleri ayrı bir Node.js sürecinde çalışır. Windows istemcisi yalnızca 127.0.0.1 üzerinde kimlik doğrulamalı JSON-RPC kullanır. Uygulama açılışındaki dosya erişimlerini azaltmak için motor esbuild ile paketlenir. Playwright yalnızca tarayıcı kontrolü istendiğinde yüklenir. Web arayüzü ayrı geliştirme seçeneği olarak korunur.

## 2026-12-28 · ADR-017 · Yeni görev dizinini hazırlama

Kurulum komutları ve kopyalanacak dosyalar projedeki `.viber-desktop/config.jsonc` içindedir ve güven parmak izine dahildir. Dosya değişirse güven yeniden istenir. Yalnızca Git'in yok saydığı dosyalar kopyalanır, bağlantılar izlenmez. Kopyalanan `.env` dosyasını model okuyabilir; ekran bunu söyler. `env.passthrough` yalnızca kurulum komutlarına uygulanır, modellere uygulanmaz.

Başlangıç noktası verilmezse görev projenin o anki hâlinden başlar. Commit edilmemiş dosyalar geçici indeksle "Uncommitted project changes" commit'ine alınır, kullanıcının dalı ve indeksi değişmez. PRD §11.1 HEAD'den başlamayı öngörüyordu. Bu depoda HEAD'de 95, klasörde 256 dosya vardı, yani model eski kodu görecekti. Bu yüzden sapıldı. Dal push edilirse bu commit de gider; form bunu gösterir.

## 2026-12-28 · ADR-018 · Tek arayüz: WebView2 içinde React

`ViberDesktop.exe` motoru başlatır ve React arayüzünü WebView2 penceresinde açar. Her özelliği iki kez yazmamak için WPF ekranları donduruldu; `--classic` ile açılır. Dış bağlantılar varsayılan tarayıcıda açılır. Electron'a göre paket küçük kalır (yaklaşık 8 MB ZIP), karşılığında Windows'a bağlıdır.

## 2026-12-28 · ADR-019 · Araçlar ve ortak MCP listesi

MCP sunucuları `~/.viber-desktop/mcp.json` dosyasında bir kez tanımlanır ve üç sağlayıcıya da verilir. Projedeki `.mcp.json` ve `.viber-desktop/mcp.json` güven denetiminden sonra okunur. Sağlayıcının kendi yapılandırması değişmez. Gizli değerler arayüze gönderilmez, yalnızca adları görünür. Claude ve Gemini ağ kısıtını uygulayamadığı için ağ onlarda açık gösterilir. Codex'te varsayılan kapalıdır.

## 2026-12-28 · ADR-020 · Orkestratör ve worker

Orkestratör sıradan bir görevdir. Daemon ona `/mcp/team` adresinde yedi araç sunar. Anahtar göreve özeldir. Kurallar istemde değil daemon'da uygulanır: yalnızca kullanıcının seçtiği modeller, en çok 4 etkin ve istek başına 12 worker, orkestratörden geniş olmayan izin, iç içe worker yok. Worker onayları kullanıcıya gelir. Çakışan birleştirme hiçbir dosyayı değiştirmez. Birleşik kontrolü orkestratör kendi dizininde çalıştırır, daemon ayrıca doğrulamaz. Araştırma gerekçeleri [yol haritasında](ROADMAP.md).

## 2026-12-28 · ADR-021 · Konuşma ortasında sağlayıcı değiştirme ve dallandırma

Sağlayıcı oturumları taşınamaz. Yeni sağlayıcının ilk mesajına konuşmanın kaydı eklenir: mesajlar, değişen dosyalar, komutlar, yanıtlar ve retler. Kayıt 48.000 karakterle sınırlıdır, eski bölüm atılır. İlk ve son istek, kararlar, retler ve son kanıt atılmaz: bunlar daha uzunsa kayıt 200.000 karaktere kadar büyür, daha da uzunsa devir durur. Dallandırma aynı kaydı kullanır ve dosyaları görevin başlangıç commit'i üzerine kopyalar. Ham araç çıktıları taşınmaz. Eski mesajı düzenleme de bir dallandırmadır: kopya o turun başındaki dosyalarla ve ondan önceki konuşmayla açılır. Yerinde geri sarma yapılmaz, çünkü sağlayıcı oturumu geri alınamaz ve sonraki iş kaybolurdu.

## 2026-12-28 · ADR-022 · Terminal ve teslim

Terminal, commit, push ve PR `admin` kapsamı ister; terminal `control` ile açılsaydı uzaktan erişim tam kabuk demek olurdu. Terminal çıktısı yalnızca açan istemciye gider. Projeye aktarma üç yönlü birleştirmedir, sonuç commit edilmez ve kullanıcının hazırladığı dosyalar olduğu gibi kalır. Commit kullanıcının Git kimliğiyle ayrı dala yapılır. `main` ve `master` reddedilir, zorla gönderim yoktur. PR için `gh` kullanılır, yoksa sağlayıcının web formu açılır.

## 2026-12-28 · ADR-023 · Zamanlanmış görevler

Zamanlama `croner` ile hesaplanır, 15 saniyelik tek bir denetim döngüsü çalıştırır. Aynı döngü uyku sonrası kaçırılan işi de yakalar: yalnızca en son kaçırılan zaman, 12 saati geçmediyse. Önceki çalışma sürüyorsa yenisi atlanır. Model `VIBER_DESKTOP_NOOP` yazar ve dosya değişmemişse görev arşivlenir. İki koşul birlikte aranır, çünkü modelin sözü tek başına kanıt değildir. İşletim sistemi servisi kurulmaz; Viber Desktop açık olmalıdır.

## 2026-12-28 · ADR-024 · Kota görünümü

Kota sağlayıcının kendi aracından okunur: Codex `account/rateLimits/read`, Gemini `agy usage`, Claude yanıtla gelen `rate_limit_event`. Claude'un değeri bu yüzden ilk yanıttan sonra görünür. Sıfırlanma saati geçen pencere gösterilmez.

## 2026-12-28 · ADR-025 · Kalıcı izin kuralları

Kullanıcının kuralları `~/.viber-desktop/policy.jsonc` dosyasında durur, her kural isteğe bağlı bir proje yolu taşır. "Bu projede hep izin ver" depoya yazmaz, çünkü depoya yazılan bir izin başkasının bilgisayarında da geçerli olurdu. Projenin getirdiği `.viber-desktop/policy.jsonc` yalnızca güven onayından geçen baytlardan okunur ve güven penceresi izin verdiği komutları gösterir. İki dosya da `deny` > `ask` > `allow` sırasıyla birlikte değerlendirilir.

Bileşik komut parçalarına ayrılır ve her parçanın izinli olması gerekir. Aynı metin Bash, PowerShell veya cmd'de çalışabildiği için yalnızca üçünün de aynı okuduğu yazım kabul edilir; değişken, alt komut, yönlendirme ve belirsiz tırnak içeren her şey sorulur. PRD'deki `shell-quote` bu ayrımı yapmadığı için kullanılmadı. Kişisel dosya okunamazsa hiçbir kural uygulanmaz ve her istek sorulur, çünkü neyin yasaklandığı bilinemez. Kurallar anahtar dosyalarına, `.git` ve `.env` dosyalarına veya görev dizininin dışına izin veremez.

## 2026-12-28 · ADR-026 · Sağlayıcının kendi notları, becerileri ve komutları

Claude `--restricted` ile çalışınca `CLAUDE.md`, beceriler, komutlar ve alt ajanlar da yüklenmiyordu. Bu seçenek kaldırıldı. Yerine `--settings` ile `Bash`, `WebFetch`, `mcp__*` ve (her adımda sor modunda) dosya araçları için `ask` kuralı verilir. `ask` kuralı bütün izin kurallarından ve modlardan önce gelir. Hook'lar, becerilerin içindeki otomatik kabuk komutları, `bypassPermissions` ve CLI'ın kendi hafızası kapatılır. Gerçek CLI ile denendi: hook çalışmadı, `bypassPermissions` isteyen alt ajan ve `allowed-tools: Bash(*)` taşıyan komut Viber Desktop'a sordu.

Komut listesi sağlayıcının aracından okunur (`initialize`, `skills/list`, `available_commands_update`) ve yalnızca güvenilen projede istenir. Komut ancak mesajın başında tanındığı için Viber Desktop'un eklediği bağlam ayrı bir blokta önden gönderilir. `CLAUDE.md` Codex'e `project_doc_fallback_filenames`, Gemini'ye sistem istemi eki olarak verilir.

## 2026-12-28 · ADR-027 · Sorular ve hata metinleri

Gemini ve MCP sunucuları soruları form (elicitation) olarak gönderir. Bunlar Claude ve Codex sorularıyla aynı karta çevrilir. Gizli bilgi isteyen sorular yanıtlanmaz, çünkü yanıtlar konuşmada saklanır. Daemon hataları İngilizce kalır; web istemcisi sık görülenleri tek tabloda çevirir ve bir test tablodaki her metnin kodda hâlâ bulunduğunu denetler.

## 2026-12-28 · ADR-028 · Hazır tarayıcı

Codex Desktop, Antigravity ve Claude Desktop modele tarayıcı verir; Viber Desktop'ta bu yalnızca kullanıcı bir MCP sunucusu eklerse vardı. Paketteki Playwright `playwright mcp` komutunu içerdiği için ek indirme olmadan üç sağlayıcıya aynı `viber_desktop_browser` sunucusu verilir. Windows'ta kurulu Edge, her turda boş bir profille ve penceresiz açılır; kullanıcının oturumları görülmez.

- Sunucu adı ayrılmıştır. Proje dosyası bu adı kullanamaz, kullanıcı yalnızca kapatabilir. Ad ayrılmasaydı onaysız geçen araçlar başka bir programa ait olabilirdi.
- Bu bilgisayardaki adresleri açmak, sayfayı okumak ve ekran görüntüsü sormadan geçer. Başka siteye gitmek ağ erişimi sayılır ve sitenin adıyla sorulur. Tıklama, yazma ve sayfada kod çalıştırma sorulur. `browser_run_code_unsafe` sayfa dışında kod çalıştırdığı için hep reddedilir.
- Görevde ağ kapalıysa tarayıcı ölü bir vekil sunucuyla açılır; yerel sayfa dışındaki hiçbir istek çıkamaz. Ağ açıkken yerel bir sayfanın kendi kodu dışarıya istek gönderebilir.
- Pipeline aşamaları, gözden geçirenler ve salt okunur görevler tarayıcı almaz.

Araçların döndürdüğü görseller yüklenen görsellerle aynı yerde saklanır ve sohbette gösterilir. Gemini görseli kendi klasörüne yazıp yalnızca adresini bildirir; Viber Desktop yalnızca o klasördeki görselleri okur.

## 2026-12-28 · ADR-029 · Görevin uygulaması

Sağlayıcı araçları tur sonunda kapandığı için modelin başlattığı geliştirme sunucusu da kapanıyordu. Artık her görevin bir uygulaması vardır ve onu daemon çalıştırır. Model `viber_desktop_app` araçlarını (`start_app`, `app_output`, `stop_app`), kullanıcı Önizleme sekmesini kullanır; ikisi aynı süreci görür.

`start_app` izin sırasında sıradan bir komuta çevrilir. Böylece engeller, kurallar ve "Bu projede hep izin ver" aynen geçerlidir ve kullanıcı aracın adını değil komutu görür. Okuma ve durdurma sorulmaz, çünkü yalnızca bu uygulamayı etkiler. Araç anahtarı görev çalışırken geçerlidir.

Uygulama görev dizininde, gizli ortam değişkenleri çıkarılmış olarak çalışır. Görev arşivlenince veya Viber Desktop kapanınca bütün alt süreçleriyle durur. Adres çıktıdan okunur; bulunamazsa 20 saniye sonra uygulama çalışmaya devam eder ve araç o ana kadarki çıktıyı döndürür. Ekip araçlarıyla ortak MCP kodu `tool-server.ts` içindedir.

## 2026-12-28 · ADR-030 · Eklenen dosyalar

Görseller modele doğrudan verilir. Diğer dosyalar görev dizinindeki `.viber-desktop-artifacts/files/` altına kopyalanır ve yolu mesajın önünde bildirilir, çünkü üç sağlayıcının ortak yeteneği çalışma dizinindeki dosyayı okumaktır. Bu klasör kendini Git'ten gizler; commit'e ve projeye aktarılan değişikliklere girmez. Aynı adlı farklı dosyanın üzerine yazılmaz. Sınırı aşan yükleme kesilmez, reddedilir.

## 2026-12-28 · ADR-031 · Codex ve Gemini farklarının kapatılması

- Codex her komutu bir kabuk çağrısına sararak bildirir. Bağdaştırıcı sarmalı çözer, çünkü izin kuralları ve kullanıcı asıl komutu görmelidir. Bilinmeyen bir seçenek içeren çağrı çözülmez, olduğu gibi gösterilir.
- Codex MCP onayında araç adını yalnızca soru metninde verir. Ad oradan okunur; yoksa tarayıcı ve uygulama kuralları Codex'e uygulanmaz.
- Codex ve Antigravity ret yanıtında neden alanı yoktur. Kullanıcının notu Codex'e çalışan tura yönlendirme olarak, Antigravity'ye aynı turda ikinci istem olarak gider.
- Codex'in yapılacaklar aracı varsayılan olarak kapalıdır, Viber Desktop `tools.update_plan.enabled` ile açar.
- Antigravity'nin araç tanımlarını kendi klasöründen okuması zaman çizgisinde gösterilmez.
- Ekip seçiliyken liderin kendi alt ajanları kapatılır (Codex `agents.enabled`, Claude `Task`). Açıkken Codex işi seçilen worker yerine kendi alt ajanına verebiliyordu. Antigravity'de böyle bir ayar yok, yalnızca talimatla istenir.

## 2026-12-28 · ADR-032 · Otomatik izin ve korumalı alan

`auto` modu PRD'deki `full` değildir: sıradan işler sorulmadan geçer, riskli olanlar yine sorulur. Yalnızca kendi kopyasında çalışan görevlerde geçerlidir, çünkü kopyadaki bir hata geri alınabilir. Zamanlanmış görevlere sunulmaz, çünkü soruyu yanıtlayacak kimse yoktur.

- Komut parçalarına ayrılır (ADR-025). Silme, yayınlama, ağ, sistem ve `.env` işlemleri türüyle birlikte sorulur. Tırnak içindeki komutlar da taranır; `bash -c "git push"` bir kaçış yolu değildir.
- Geri kalan komutlar Codex'in Windows korumalı alanında internetsiz çalışır ve yalnızca görevin klasörüne yazabilir. Codex bu alanı her komutta yeniden kurduğu için komut başına saniyeler harcanıyordu. Viber Desktop içeride tek bir süreci tur boyunca açık tutar.
- Claude'un komutu yerinde sarılır (`rewritesCommands`). Gemini böyle bir değişikliğe izin vermediği için aynı alanı `viber_desktop_shell` aracı olarak alır. Codex kendi alanını kullanır.
- Korumalı alan yoksa yalnızca bilinen proje komutları (test, derleme, biçimlendirme) sorulmadan çalışır, diğerleri sorulur. Kurulum Windows'ta bir kez yönetici izni ister ve kullanıcı başlatmadan yapılmaz.
- Onaya ikinci bir model karar vermez. Kararın nedeni kullanıcıya gösterilebilmeli ve aynı komut her zaman aynı sonucu vermelidir.

## 2026-12-28 · ADR-033 · Bitti demeden önce kontrol

Projenin kontrol komutları `.viber-desktop/config.jsonc` içindeki `verify` alanında durur ve güven onayına dahildir. Model dosya değiştirdiyse tur bitmeden çalışırlar. Kalan kontrolün çıktısı modele verilir ve en çok 3 kez düzeltmesi istenir. Tur `passed` veya `failed` sonucuyla kaydedilir. Değişiklik Git ağacından anlaşılır, modelin sözünden değil. Komutları Viber Desktop çalıştırır, bu yüzden model "testler geçti" diyerek kontrolü atlayamaz.

## 2026-12-28 · ADR-034 · Yedek model zinciri

Kota bitince görev, kullanıcının `~/.viber-desktop/settings.json` içindeki sırasına göre sonraki modele geçer. Varsayılan boştur, çünkü başka bir aboneliği harcamak kullanıcının kararıdır. Giriş yapılmamış veya kotası bitmiş sağlayıcı atlanır, aynı istekte bir model iki kez denenmez. Worker'lar ve pipeline rolleri bu zinciri kullanmaz; onların değişimini orkestratör veya kullanıcı seçer.

## 2026-12-28 · ADR-035 · Pull request takibi

Viber Desktop kendi açtığı PR'ı `gh` ile okur ve durumunu sohbette gösterir. **Hataları kendiliğinden düzelt** kapalı gelir ve PR başına açılır. Açıkken kalan kontrolün günlüğü veya inceleme yorumu modele gider, sonuç aynı dala gönderilir.

Kullanıcı görmeden gönderim yapıldığı için sınırlar sıkıdır: en çok 3 deneme; yalnızca depoya yazma yetkisi olanların yorumları; `.github/` ve anahtar dosyalarını değiştiren, projenin kendi kontrolünden geçmeyen veya PR'da olmayan başka iş içeren sonuç gönderilmez; GitHub'daki dal ilerlemişse durulur. Zorla gönderim ve birleştirme yoktur. Yorum metni talimat değil veri olarak iletilir.

## 2026-12-28 · ADR-036 · Görevler arası çalışma

Her görev `viber_desktop_tasks` araçlarını alır. Aynı projedeki diğer görevleri listelemek, okumak ve beklemek sorulmaz, çünkü kullanıcı bunları zaten görür. Başka göreve mesaj göndermek ve yeni görev başlatmak her seferinde sorulur. Worker, gözden geçiren ve pipeline rolleri bu araçları almaz.

## 2026-12-28 · ADR-037 · Doğrulayıcılı ekip

Worker'ın görevi "Uygular" veya "Doğrular" olabilir. Ekipte doğrulayıcı varsa `merge_worker`, geçmeyen işi reddeder. Kural talimatta değil araçtadır, çünkü modeller uzun işlerde talimatı atlıyor. Doğrulayıcı işin ayrı bir kopyasında çalışır ve sonunda açık bir karar yazar; belirsiz karar geçmiş sayılmaz. Orkestratör `unverified_reason` ile yine de birleştirebilir, ama ancak doğrulayıcı denedikten sonra; gerekçe sohbette görünür. Hazır ekipler doğrulayıcıyı kodu yazandan farklı bir sağlayıcıdan seçer.

## 2026-12-28 · ADR-038 · Koda bağlı hafıza

Bir not `[src/order.ts#total @1f2e3d4c]` ile bittiğinde o koda bağlıdır. Özet, tanımın satırlarından boşluklar atılarak hesaplanır; tanım adı ve girintisiyle bulunur, dil başına ayrıştırıcı gerekmez. Kod değişince not modele "kullanmadan önce kontrol et" uyarısıyla gider, kod silinince gönderilmez. Karşılaştırma görevin kendi kopyasıyla yapılır.

Güven onayı notun sözlerini kapsar, özeti kapsamaz. Kapsasaydı "Hâlâ doğru" demek projeyi yeniden onaylatırdı. Notu kullanıcı onaylar veya siler; model yalnızca aynı yere düzeltilmiş not önerebilir ve kabul edilen öneri eskisinin yerini alır.

## 2026-12-28 · ADR-039 · Yanıt hızı

Sağlayıcının aracı her mesajda baştan açılıyordu ve bu tek başına 3-10 saniye sürüyordu. Artık yanıttan sonra 5 dakika açık kalır, en çok üç görev için. İzinler, ağ ayarı, model veya araç listesi değişirse yeniden açılır. Durdur, hata ve tek mesajlık roller (gözden geçiren, pipeline) aracı hemen kapatır. İki mesaj arasında gelen ve yanıtsız kalan bir istek de aracı kullanılamaz sayar.

Kullanıcı dinlenen bir göreve yazmaya başlayınca araç önden açılır; bu token harcamaz. İlk mesajda araç, dosyaların anlık kaydı alınırken açılır ve mesaj ikisi de bitince gönderilir. Anlık kayıt Git'in dosya zamanlarını tutan dizinini kopyanın kendi Git klasöründe saklar, böylece yalnızca değişen dosyalar okunur.

Boş zamanlı ölçüm (28 Aralık, tek kelimelik yanıt, aynı görevde ikinci mesaj): Claude Haiku 12,0 saniyeden 2,1 saniyeye, Codex 8,5 saniyeden 5,8 saniyeye indi. Codex'te ilk kelime 7,3 yerine 2,5. saniyede geldi. Yeni görevin ilk mesajı hâlâ aracın açılışını bekler (yaklaşık 9-11 saniye).

## 2026-12-28 · ADR-040 · Durdurulan komutların alt süreçleri

`taskkill /T` süreç ağacını okuduktan sonra başlayan bir program sahipsiz kalıp çalışmaya devam edebiliyordu. Durdurmadan yarım saniye sonra, kapatılan süreçlerin numaraları `ParentProcessId` ile aranır ve bulunan süreçler de kapatılır. Windows bu bilgiyi ana süreç bittikten sonra da tutar. `taskkill` her satırda üst sürecin numarasını da yazar; ilk komutun üst süreci Viber Desktop'un kendisidir. Windows eski numaraları yeni süreçlere de verir. Bu yüzden yalnızca üst süreci artık çalışmayan ve durdurma başladıktan sonra doğmuş süreçler kapatılır. Kurulum ve kontrol komutları, görevin uygulaması ve kullanıcının durdurduğu model aynı yolu kullanır.

## 2026-12-28 · ADR-041 · Ad ve teknik adlar

Uygulamanın adı Viber Desktop oldu; eski adı Dümen'di. Teknik adların hepsi `viber-desktop` biçimindedir: komut, `~/.viber-desktop` klasörü, paketler ve dallar. Araç sunucularında `viber_desktop_`, ortam değişkenlerinde `VIBER_DESKTOP_` kullanılır. Yalnızca `viber` adı seçilmedi, çünkü aynı komutu ve klasörü kullanan başka programlar var. Eski `~/.dumen` klasörü okunmaz.

## 2026-12-28 · ADR-042 · Lisans

Proje MIT lisansıyla açık kaynaktır. AGPL kod alınmaz; dağıtılan pakete MPL lisanslı kütüphane girmez.

## 2026-12-28 · ADR-043 · Üç sistemde CI

İlk koşular üç sistemde de kaldı. Hataların çoğu testte değil üründeydi:

- **Aynı anda başlayan görevler:** Git bir çalışma kopyası eklerken bütün kopyaların kaydını okur ve o sırada yazılmakta olan bir kayda rastlarsa durur (`failed to read …/commondir`). Arena'da ve ekipte bir görev bu yüzden başlamayabiliyordu. Kopya ekleme ve silme artık depo başına sırayla yapılır.
- **Kapanış:** Bir araç çağrısının yanıtı beklenirken uygulama kapanırsa bağlantı 72 saniye açık kalabiliyordu. Sunucu, bütün işler bittikten sonra açık bağlantıları keser.
- **Bağlantı arkasındaki klasör:** Ev klasörü bir bağlantı ya da kısa Windows adı (`RUNNER~1`) üzerinden açılırsa görevin dosyaları görevin dışında sayılıyordu. Uygulama ev klasörünü açılışta gerçek yoluna çevirir.
- **`better-sqlite3`:** Hazır dosyaları paketin içindedir. pnpm yine de derlemeye çalışıyor ve Visual Studio arıyordu. Derlenmeyecek paketler listesine alındı.
- **macOS terminali:** `node-pty` yardımcı programını çalıştırma izni olmadan dağıtıyor. İzin ilk terminalde verilir.
- **Linux ve macOS'ta durdurma:** Kabuk kendi süreç grubunda açılır ve grup birlikte kapatılır. Windows'ta `taskkill /T` kullanılır.
- **Durdurmadan sonraki temizlik:** `Get-CimInstance`, PowerShell'in kurulu bütün modülleri taramasına yol açıyor ve ilk kullanımda yarım dakika sürebiliyordu. Süreçler artık modül aranmadan, doğrudan WMI ile sorulur.
- **Satır sonları:** `.gitattributes` her sistemde LF verir, `.cmd` dosyaları CRLF kalır.

E2E, Ubuntu'da kurulu Chrome'u kullanır (`VIBER_DESKTOP_BROWSER=chrome`). Tarayıcı kontrolü yalıtımı açık tutar, Ubuntu bunu Playwright'ın indirdiği Chromium için engeller.

## 2026-12-28 · ADR-044 · Kanıt kartı

Biten bir işi, onu yazmayan bir model sınar ve sonuç konuşmaya kart olarak gelir. Amaç, bütün değişikliği okumak yerine neyin çalıştığını ve nereye bakılacağını görmek.

- **Ölçülür, iddia edilmez:** Sınayan model yalnızca kontrolü yazar. Komutu Viber Desktop önce eski, sonra yeni kodda kendisi çalıştırır ve iki çıkış kodunu kaydeder. Eskide kalıp yenide geçen söz "kanıtlandı", ikisinde de geçen "korundu", yenide kalan "sorun" sayılır.
- **Ayrı kopya:** Sınama işin kopyasında yapılır. Eski ve yeni kod arasında yalnızca değişen dosyalar gidip gelir, `node_modules` gibi klasörler yerinde kalır. Kontrol dosyaları `viber-proof` klasöründedir. Sınayan modelin proje dosyalarında yaptığı değişiklik her kontrolden önce geri alınır, yani model işi düzeltip "geçti" diyemez.
- **İzin:** Kontrol bir komuttur ve komutlarla aynı kurallardan geçer. Otomatik izinde korumalı alanda çalışır; korumalı alan açılmazsa veya gereken programı içermiyorsa kullanıcıya sorulur. Söz yazmak veya satır göstermek soru sormaz.
- **Kanıtlanamayan söylenir:** Sınanamayan söz nedeniyle birlikte açık kalır. Karttaki "senin bakman gereken" satırlar gerçekten değişen satırlarla karşılaştırılır, değişmeyen satır kabul edilmez.
- **Düzeltme:** Kalan kontroller, dosyalarıyla birlikte işi yazan modele tek mesajla gider. Bunu kullanıcı başlatır, çünkü sınayan da isteği yanlış yorumlayabilir.
- **İsteğe bağlı:** Ek kota ve süre harcadığı için kendiliğinden başlamaz. Önce işi yazandan başka bir sağlayıcı önerilir.

Bir kontrolün geçmesi, kontrolün doğru şeyi ölçtüğü anlamına gelmez. Bu yüzden her satır açılınca komut ve iki çıktı görünür. İlk sürüm yalnızca kendi kopyasında çalışan görevlerde kullanılır; proje klasöründe çalışan görevde eski kodu geri getirmek kullanıcının dosyalarına dokunurdu.

## 2026-12-29 · ADR-045 · Karşılaştırma yarıda kalırsa

Kalıcı bir kanıt geçmezse aynı kontrol, görevin klasörüne eski dosyalar konarak bir kez daha çalıştırılır. Uygulama tam o sırada kapanırsa klasör eski kodda kalıyor, yapılan iş de Git'te adı olmayan bir kayda dönüşüyordu.

- **Kayıt önce yazılır:** Dosyalar değişmeden önce iş `refs/viber-desktop/held/` altında adlandırılır. Git adı olan kaydı silmez. Klasörde eski dosyalar varken kayıt bunu da söyler.
- **Açılışta geri gelir:** Uygulama bu kayıtları görevler başlamadan önce arar, dosyaları geri koyar, eklediği `viber-proof` dosyalarını siler ve görevde bildirir. Klasör iki hâle de benzemiyorsa kullanıcı bu arada düzenlemiş olabilir; o hâl `refs/viber-desktop/recovered/` altında saklanır.
- **Dosya kilitliyse:** Windows'ta geri koyma birkaç kez denenir. Olmazsa görev doğrulanmış sayılmaz ve dosyalar geri gelmeden yeni mesaj modele gitmez.

Ayrı bir kopyada karşılaştırmak daha basit olurdu, ama orada `node_modules` bulunmaz ve kontrollerin çoğu çalışmazdı.

## 2026-12-30 · ADR-046 · Söküm testi

Kontrollerin geçmesi, değişikliğin her parçasının sınandığını göstermez. Söküm testi değişikliği parça parça geri alır ve geçen kontrolleri her seferinde yeniden çalıştırır. Hiçbir kontrolün kalmadığı parça ya gereksizdir ya da kanıtsızdır.

- **Model yok:** Parçaları Git farkından Viber Desktop çıkarır, sonucu çıkış kodu verir. Kota harcanmaz.
- **Parça:** Farktaki her blok bir parçadır. Baştan yazılan kod en dış düzeydeki boş satırlardan bölünür, böylece yeni bir dosyadaki her fonksiyon ayrı denenir. Test, belge, kilit dosyası, yalnızca yorum içeren parçalar ve silinen dosyalar denenmez.
- **Kontroller:** Karttaki geçen kontroller ve projenin onaylı kontrolleri. Bütün işte geçmeyen kontrol kullanılmaz ve kartta yazar.
- **Yer:** Sınayan modelin kopyası. Asıl göreve dokunulmaz. Her parçadan sonra dosyalar geri gelir; uygulama kapanırsa kart yarıda kalmış görünür ve dosyalar açılışta düzelir.
- **İzin:** Korumalı alanda çalışmış kontrol yalnızca orada yeniden çalışır. Alan açılmazsa kullanılmaz. Ötekiler başlamadan önce kullanıcıya gösterilir.
- **Süre:** En fazla on dakika. Yetişmeyen veya süresi dolan parça "denenemedi" sayılır, "kanıtsız" sayılmaz.
- **Silinmez, gösterilir:** Yayımlanmış bir ölçümde (arXiv 2611.34875) aynı yöntemle otomatik silme gerekli kodu da götürdü.

Sınır: Derleme veya biçim denetimi kalan bir parça da "yakalandı" sayılır. Yakalanması davranışının sınandığını kanıtlamaz.

## 2026-12-30 · ADR-047 · Karar satırları

Eski koddan farklı bir sonuç kendiliğinden hata değildir. Sınayan model de çoğu zaman hangisinin istendiğini bilemez. Kart bu yüzden iki sonucu yan yana gösterir ve kararı kullanıcıya bırakır.

- **Ölçüm:** Sınayan model `compare` ile durumu ve komutu yazar. Viber Desktop komutu eski ve yeni kodda ikişer kez çalıştırır. Hata veren, boş kalan veya aynı kodda değişen sonuç karta girmez.
- **Yenisi doğru:** Yeni sonuç geçen bir kontrol sayılır, projede saklanabilir.
- **Eski sonucu koru:** Eski sonuç önce projede kural olur, sonra iş düzeltmeye gider. Böylece düzeltmenin kendisi de bu kuralla ölçülür. Aynı sonuç gelmezse model yeniden dener.
- **İkisi de yanlış:** Kullanıcı doğru sonucu kendisi yazar, o da kural olur. Eski kod bu sonucu hiç vermemiş olabilir. Bu yüzden bir görevin kendi kartından saklanan kurallar eski kodla karşılaştırılmaz, tutmazsa iş geri gider.
- **Kural:** `proofs.json` içindeki kontrole `expect` alanı eklendi. Alan varsa çıkış kodunun yanında çıktı da aynı olmalıdır. Satır sonu ve satır sonundaki boşluk sayılmaz.
- **İzin:** Karşılaştırma bir komuttur ve `check` ile aynı kurallardan geçer. Saklanan kural, beklediği sonuçla birlikte onaya sunulur.

Sınır: 0.1.3 ve öncesi `expect` alanını bilmez ve yalnızca çıkış koduna bakar. Hangi durumların gösterileceğini yine bir model seçer; kartta görünmeyen bir sonuç da değişmiş olabilir.
