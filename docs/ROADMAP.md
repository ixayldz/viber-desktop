# Dümen yol haritası ve orkestratör tasarımı

Güncelleme: 28 Aralık 2026, 04:35. Durum işaretleri: [ ] bekliyor, [~] sürüyor, [x] bitti ve test edildi.

## Hedef

Kullanıcı `Dumen.exe`'yi açar ve Claude, Codex ve Antigravity uygulamalarında yaptığı günlük işleri tek
pencerede yapar. İstediği modeli orkestratör, istediğini worker seçer. Ekran sade kalır: gelişmiş ayarlar
ancak istenince görünür.

## Gece planı (28 Aralık)

Kullanıcı uyuyor ve "devam et" yazamaz. Adımlar sırayla, onay beklemeden yürür. Onay gerektiren işler
(commit, gerçek bir depoya push, hesap işlemleri) yapılmaz, sabah raporuna yazılır.

1. [x] Worktree kurulumu: bağımlılık komutları ve seçilen `.env` dosyaları
2. [x] Bu belge
3. [x] Dumen.exe tek pencerede tam arayüzü (React) WebView2 ile açar. Eski WPF ekranları `--classic` ile kalır.
4. [x] Claude: web araçları, MCP, görsel, düşünme, efor, yapılacaklar listesi, soru, plan, yönlendirme
5. [x] Codex: oturum izni, canlı yönlendirme, görsel, MCP, web araması, yapılacaklar listesi. Kota 28 Aralık 03:56’da açık bulundu, hepsi gerçek modelle denendi.
6. [x] Antigravity: `agy`'yi kendiliğinden bulma, plan ve efor, görsel, MCP, oturum izni, hazır tarayıcı (üç sağlayıcıda)
7. [x] Orkestratör/worker (aşağıdaki tasarım)
8. [x] Terminal, projeye aktarma, commit, push ve PR
9. [x] Bildirim, görsel yapıştırma, konuşma içinde model değiştirme
10. [x] Arayüzü sadeleştirme, ekran görüntüleriyle kontrol
11. [x] Zamanlanmış görevler, güncel dosyalardan başlama, kota görünümü, konuşma dallandırma, kalıcı izin
        kuralları, `CLAUDE.md` ve becerilerin üç sağlayıcıda çalışması
12. [x] Bütün testler ve üç sağlayıcıyla kısa gerçek denemeler
13. [x] Windows paketi ve sabah raporu

Notlar:

- Gerçek denemeler kısa tutulur. Gemini’nin haftalık kotası 28 Aralık 03:56’da %52 kalmıştı.
- `agy` 1.6.4 `%LOCALAPPDATA%\agy\bin` altında kurulu, PATH'te değil. Gemini haftalık kotası 01:17'de %99 boştu.
- Claude Code 2.1.316, Codex CLI 0.164.0, Claude planı Pro. Gerçek Claude denemeleri Haiku ile ve kısa yapılır.

## Orkestratör ve worker

### Kullanıcının gördüğü

Mesaj kutusunda tek bir **Ekip** düğmesi var. Kapalıyken tek model çalışır. Açılınca worker modelleri seçilir, mesaj
kutusundaki model orkestratör olur. Her satır aynı model listesini kullanır, yani her model her rolde olabilir.
Worker'lar orkestratörün altında durumlarıyla listelenir ve tıklanınca kendi konuşmaları açılır.

### Nasıl çalışır

1. Orkestratör sıradan bir Dümen görevidir. Fazladan küçük bir araç seti alır (yerel MCP sunucusu):
   `list_team`, `start_worker`, `wait_workers`, `message_worker`, `worker_result`, `merge_worker`, `stop_worker`.
2. Araçlar daemon'daki yerel HTTP MCP adresinden (`/mcp/team`) gelir. Üç CLI da bu adrese yalnızca o göreve ait bir
   anahtarla bağlanır.
3. Her worker kendi worktree'sinde, kurulumu yapılmış olarak çalışır. Politikası orkestratörünkinden geniş olamaz.
4. Worker'ın onay istekleri kullanıcıya gelir. Orkestratör onay veremez.
5. `worker_result` worker'ın son mesajını, değişen dosyaları ve çalıştırdığı komutları döndürür. Uzun çıktı kesilir.
6. `merge_worker` değişikliği orkestratörün dizinine uygular. Çakışma varsa hiçbir şey uygulanmaz.
   Birleşik kontrolü orkestratör kendi dizininde çalıştırır, daemon bunu ayrıca doğrulamaz.
7. Aynı anda en çok 4 worker, görev başına en çok 12. Worker yeni worker başlatamaz.

### Neden böyle (araştırma)

| Bulgu                                                                                                                                                          | Karar                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Harness değiştirmek görevlerin ~%13'ünü, model değiştirmek ~%26'sını etkiliyor ([2610.04433](https://arxiv.org/abs/2610.04433))                                | Modeli özgürce seçtirmek asıl değer. Sağlayıcının kendi CLI'ı korunur.             |
| Harness maliyeti medyan 1,33 kat, en çok 5,1 kat artırıyor. Alt ajanlar kazançsız 3 kat maliyet getirebiliyor ([2612.05657](https://arxiv.org/abs/2612.05657)) | Varsayılan tek model. Ekip bilinçli bir seçim.                                     |
| Merkezi olmayan ajanlar hatayı 17,2 kat, merkezi olanlar 4,4 kat büyütüyor ([2512.08296](https://arxiv.org/abs/2512.08296))                                    | Tek orkestratör, worker'lar birbirini başlatamaz.                                  |
| Worktree'de çalışan worker'lar kazandırıyor, ortak dizin tek ajandan kötü. 2-4 worker iyi, 8 kötü ([2603.21489](https://arxiv.org/abs/2603.21489))             | Ayrı worktree, en çok 4 paralel.                                                   |
| Ayrı ayrı geçen yamaların birleşimi temiz birleşse de bozulabiliyor ([2609.25396](https://arxiv.org/abs/2609.25396))                                           | Orkestratörden kontrolü birleştirmeden sonra kendi dizininde çalıştırması istenir. |
| Araç, hafıza ve ara katman modeller arasında taşınıyor, uzun sistem istemi taşınmıyor ([2604.25850](https://arxiv.org/abs/2604.25850))                         | Orkestratör talimatı kısa, işin çoğu araçlarda.                                    |

2512.08296'daki sayılar sayfa özetinden alındı, tablolardan tek tek doğrulanmadı.

## WrongStack karşılaştırması

[WrongStack](https://github.com/WrongStack/WrongStack) (MIT) kendi ajanını yazan bir araç. Claude aboneliğiyle
giriş yok; Antigravity için Google'ın belgelenmemiş uç noktasını kullanıyor. Dümen resmî CLI'ları kullanıcının
kendi abonelikleriyle çalıştırdığı için bu konuda daha güvenli yerde.

| WrongStack'te var                                        | Dümen'de                                | Karar            |
| -------------------------------------------------------- | --------------------------------------- | ---------------- |
| Rol/faz başına model ve yedek zinciri                    | Yönlendirme var, yedek zinciri yok      | Ekipten sonra    |
| Director ve uzman worker'lar                             | Ekip: her model orkestratör veya worker | Var              |
| Biten iş "İnceleme"ye düşer, doğrulama geçmeden kapanmaz | Pipeline'da kısmen                      | Sonra            |
| Deneme/süre/maliyet sınırlı hedefler                     | Pipeline bütçesi var                    | Sonra            |
| Başka sağlayıcıdan bağımsız doğrulayıcı                  | Çapraz inceleme var                     | Var              |
| Dosya ve commit'e bağlı ortak hafıza                     | Ortak hafıza var, bağ yok               | Sonra            |
| Zamanlanmış otomasyon, uzak panel                        | Otomasyon var, uzak panel yok           | Uzak panel sonra |

## Bu geceden sonraya kalanlar

Onaysız çalışma modu (kullanıcı kararı gerekir), telefondan erişim, otomatik yedek model, Gemini/Codex için canlı değerlendirici, wiki.
