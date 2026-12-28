# Dümen

Claude, Codex ve Gemini'yi tek pencerede çalıştıran masaüstü uygulaması. Kendi aboneliklerinizle ve resmî komut satırı araçlarıyla çalışır. İstediğiniz modeli orkestratör, istediğinizi worker yapabilirsiniz.

![Dümen](docs/workspace.png)

## Başlangıç

1. **Dumen.exe** dosyasını açın. ZIP kullanıyorsanız önce tüm klasörü çıkarın ve EXE'yi yanındaki dosyalardan ayırmayın.
2. **Ayarlar** ekranında hesaplarınızı kontrol edin. **Giriş yap** düğmesi sağlayıcının kendi giriş penceresini açar.
3. Proje klasörünüzü ekleyin, modeli seçin ve isteğinizi yazın.

Gerekenler: Windows x64, [.NET 10 Desktop Runtime](https://dotnet.microsoft.com/download/dotnet/10.0), Node.js 24, Git ve Microsoft Edge WebView2 (Windows 10 ve 11'de genellikle kuruludur). Kullanacağınız sağlayıcının aracı da kurulu olmalıdır: Claude Code, Codex CLI veya Antigravity CLI (`agy`).

## Neler yapabilirsiniz

| İş                        | Nasıl                                                                                                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Model seçme               | Mesaj kutusundaki listede üç sağlayıcının bütün modelleri var. Konuşmanın ortasında model veya sağlayıcı değiştirebilirsiniz. Yeni sağlayıcı konuşmanın kaydını alır.  |
| Ekip kurma                | **Ekip** düğmesiyle worker modellerini seçin. Seçili model orkestratör olur, işi böler ve sonuçları birleştirir.                                                       |
| Onay verme                | Komut veya dosya değişikliği kartta tam hâliyle görünür. İzin verin, reddedin ya da nedenini yazın. **Bu projede hep izin ver** aynı türden komutları bir daha sormaz. |
| Beceri ve komutlar        | `/` yazınca Dümen'in komutları ile seçili modelin becerileri ve kayıtlı komutları listelenir.                                                                          |
| Yönlendirme               | Model çalışırken yeni mesaj yazın. Destekleniyorsa hemen iletilir, desteklenmiyorsa sıraya girer. Esc durdurur.                                                        |
| Plan                      | **Plan** açıkken model dosya değiştirmeden plan yazar.                                                                                                                 |
| Görsel                    | Yapıştırın, sürükleyin veya görsel düğmesiyle seçin.                                                                                                                   |
| Değişiklikler             | Sağ panelde renkli kodla satır satır inceleyin, satıra not ekleyip modele gönderin, dosyayı veya bölümü geri alın.                                                     |
| Teslim                    | **Projeye aktar** değişiklikleri proje klasörünüze taşır. **Commit oluştur** ayrı bir dala kaydeder. Uzak depo varsa push ve pull request de açabilir.                 |
| Terminal ve önizleme      | Sağ panelde görevin kendi dizininde PowerShell ve `localhost` önizlemesi var.                                                                                          |
| Dallandırma               | **Ayrıntılar → Dallandır** konuşmayı ve dosyalarını kopyalar. Kopyada başka bir yol veya model deneyebilirsiniz.                                                       |
| Dosya ve görsel ekleme    | Mesaj kutusuna sürükleyin, yapıştırın veya ataşa basın. PDF, CSV, günlük dosyası dahil her tür dosya olur, en çok 20 MB.                                               |
| Eski mesajı düzenleme     | Mesajın üzerine gelip kaleme basın. O mesajdan önceki konuşma ve dosyalarla bir kopya açılır, asıl görev olduğu gibi kalır.                                            |
| Kota bitince              | Hata satırındaki **Claude ile devam et** gibi bir düğme aynı konuşmayı başka modelle sürdürür. Kalan kota **Ayarlar**’da görünür.                                      |
| Tarayıcı                  | Üç model de web sayfası açar, tıklar, yazar ve ekran görüntüsünü sohbete koyar. Kurulum istemez. **Araçlar → MCP araçları** altından kapatılır.                        |
| Uygulamayı çalıştırma     | Modelden isteyin ya da sağdaki **Önizleme** sekmesinde **Çalıştır**'a basın. Uygulama tur bitince kapanmaz, sayfa sohbetin yanında açılır.                             |
| Zamanlanmış görevler      | **Araçlar** altında. İsteğiniz seçtiğiniz saatte çalışır. Dümen açık olmalıdır.                                                                                        |
| MCP araçları              | **Araçlar** altında bir kez ekleyin, üç sağlayıcı da kullansın. Projedeki `.mcp.json` da okunur.                                                                       |
| Kota                      | **Ayarlar** kalan kotayı ve yenilenme saatini gösterir. Kota azalınca mesaj kutusunun altında uyarı çıkar.                                                             |
| Karşılaştırma ve pipeline | **Arena** aynı işi birden çok modele yaptırır. **Pipeline** planlama, üretim ve değerlendirmeyi ayrı modellere verir.                                                  |

Kısayollar: Ctrl+J yeni görev, Ctrl+K arama, Ctrl+B kenar çubuğu, Shift+Enter yeni satır. `/` komutları, `@` dosyaları listeler; ok tuşları ve Enter ile seçilir.

## Dosyalarınız nerede değişir

Git kullanan bir projede her görev ayrı bir kopyada (worktree) çalışır. Kopya, projenin o anki hâlinden başlar ve commit edilmemiş değişikliklerinizi de içerir. `.env`, `.pem` ve `id_rsa` dosyaları kopyaya girmez. Siz **Projeye aktar** demeden proje klasörünüz değişmez. Aynı satırları siz de değiştirdiyseniz aktarma durur ve çakışan dosyalar listelenir.

Klasörde Git yoksa Dümen doğrudan klasörde çalışır veya **Git'i başlat** düğmesiyle ilk commit'i oluşturur. Çalışma yerini görev ayarlarından değiştirebilirsiniz.

Yeni kopyada `node_modules` ve `.env` bulunmaz. **Araçlar → Kurulum** ekranında bağımlılık komutlarını ve kopyalanacak dosyaları seçin. Kopyalanan `.env` dosyalarını model okuyabilir. Ayarlar projedeki `.dumen/config.jsonc` dosyasında durur.

Dümen `main` ve `master` dallarına commit veya push yapmaz, hiçbir dala zorla göndermez.

## İzinler

| Seçenek                    | Davranış                                                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Her adımda sor             | Dosya yazma ve komutlar onay ister.                                                                                             |
| Dosyaları sormadan düzenle | Görev dizinindeki düzenlemeler ile `mkdir`, `cp`, `mv`, `rm dosya` gibi küçük dosya komutları sorulmaz. Diğer komutlar sorulur. |
| Yalnızca oku               | Yazma ve komutlar reddedilir. Gemini desteklemez.                                                                               |

- **Bu görevde hep izin ver** yalnızca birebir aynı komut veya dosya için geçerlidir. `&&` ve `|` içeren komutlar her seferinde sorulur. İzinler Dümen kapanınca sıfırlanır.
- **Bu projede hep izin ver** komutun türünü kaydeder: `pnpm test src/a.test.ts` için `pnpm test *`. Kural kartta yazar. Kurallar **Araçlar → İzinler** ekranında görülür, eklenir, silinir ve bir komutla denenir.
- Kurallarınız `~/.dumen/policy.jsonc` dosyasında, projenin dışında durur. Proje kendi kurallarını `.dumen/policy.jsonc` ile getirebilir; güven penceresi bunların neye izin verdiğini gösterir. Engelleme her zaman izinden önce gelir.
- `ls` ve `git status` gibi salt okunur komutlar sorulmaz. Tarayıcıda bu bilgisayardaki sayfaları açmak ve bakmak da sorulmaz; başka siteler, tıklama ve yazma sorulur.
- Diski veya ev dizinini silen komutlar, `main`'e zorla gönderim ve anahtar dosyalarına erişim size sorulmadan reddedilir. Bu, hataları yakalamak içindir; güvenlik duvarı değildir.
- Claude ve Gemini'de işletim sistemi yalıtımı veya ağ engeli yoktur. Onayladığınız komutlar kendi yetkinizle çalışır. Yalnızca güvendiğiniz projeleri açın.

## Proje notları, beceriler ve komutlar

Modeller projedeki `AGENTS.md` dosyasını kendiliğinden okur. Projede yalnızca `CLAUDE.md` varsa Dümen onu Codex ve Gemini'ye de verir. Claude'da `.claude/` altındaki beceriler, komutlar ve alt ajanlar, Codex ve Gemini'de `.agents/skills` altındakiler çalışır. Kullanıcı düzeyindeki becerileriniz de listede çıkar.

Claude'un hook'ları ve becerilerin içindeki otomatik kabuk komutları Dümen'de çalışmaz, çünkü onay ekranını atlarlardı. Claude ayarlarındaki izinler de Dümen'in onayının yerine geçmez.

## Ekip nasıl çalışır

Orkestratör yalnızca seçtiğiniz modelleri worker olarak başlatabilir. Her worker kendi kopyasında çalışır ve izinleri orkestratörünkinden geniş olamaz. Onayları her zaman siz verirsiniz. Aynı anda en çok 4, istek başına en çok 12 worker çalışır. Worker'lar başka worker başlatamaz. Birleştirme çakışırsa hiçbir dosya değişmez. Ekip kotayı daha hızlı tüketir; küçük işlerde tek model yeterlidir.

## Ortak hafıza

**Araçlar → Hafıza** ekranındaki proje özeti ve kurallar bütün modellere verilir. Dosyalar `.dumen/memory/` altındadır ve Git ile paylaşılabilir, bu yüzden gizli bilgi yazmayın. **Dosyaları güncelle** aynı notları AGENTS.md ve CLAUDE.md içindeki işaretli bölüme yazar, diğer metne dokunmaz. Modellerin önerdiği notlar siz kabul edince eklenir.

## Pipeline, Arena ve inceleme

- **Pipeline:** Planı ve kabul ölçütlerini onaylarsınız, sonra üretim ve değerlendirme başlar. En çok üç deneme yapılır. Kota dolarsa rolü başka bir hesaba devredebilirsiniz.
- **Tarayıcı kontrolü:** Pipeline, statik çıktıyı (`dist/index.html` gibi) çevrimdışı bir tarayıcıda açıp beş adıma kadar düğme ve metin denetler. Sunucu gerektiren uygulamalar desteklenmez.
- **Arena:** 2-4 model aynı noktadan başlar. Sonuçları yan yana görüp kazananı seçersiniz ya da işi bölüp parçaları birleştirirsiniz.
- **Bağımsız inceleme:** Değişiklikler sekmesinde kodu başka bir modele inceletir, seçtiğiniz bulguları düzeltmeye gönderirsiniz.

## Veriler

Geçmiş, ayarlar ve görev kopyaları kullanıcı klasörünüzdeki `.dumen` dizinindedir. `DUMEN_HOME` ile değiştirebilirsiniz. Dümen yalnızca kendi bilgisayarınızdan (127.0.0.1) erişilir ve telemetri göndermez. `.dumen/local-token` dosyasını paylaşmayın. Eski WPF ekranları `Dumen.exe --classic` ile açılır.

## Terminalden kullanım

```powershell
pnpm dumen run "Kurulumu kontrol et" --project D:/projeler/ornek --mode read_only --wait
```

`pnpm dumen login claude`, `codex` veya `gemini` ile giriş yapılır. `pnpm dumen doctor` kurulumu denetler, `pnpm dumen gc` eski arşivleri temizler. Onay gerekirse uygulamada yanıtlayın.

## Geliştirme

.NET 10 SDK, pnpm 10.14.0 ve Git 2.40+ gerekir.

```powershell
pnpm install --frozen-lockfile
```

| Komut                               | İş                                                                                               |
| ----------------------------------- | ------------------------------------------------------------------------------------------------ |
| `pnpm check`                        | Tip denetimi, Biome ve birim testleri                                                            |
| `pnpm e2e`                          | Tarayıcı testleri. Playwright Chromium kurulu değilse `DUMEN_BROWSER=msedge` ile Edge kullanılır |
| `pnpm dev`                          | Geliştirme modu                                                                                  |
| `pnpm desktop:build -Package -Test` | EXE, ZIP ve açılış testi                                                                         |

Gerçek modellerle denemeler `DUMEN_LIVE=1` ister ve kotanızı kullanır: `node scripts/live-tools.mjs claude|codex|acp [model]` araçları, `node scripts/live-team.mjs` ekibi dener.

[Spesifikasyon](prd.md) · [Mimari](docs/ARCHITECTURE.md) · [Kararlar](docs/DECISIONS.md) · [İlerleme](docs/PROGRESS.md) · [Yol haritası](docs/ROADMAP.md) · [Kapsam incelemesi](docs/REVIEW.md)
