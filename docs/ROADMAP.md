# Viber Desktop yol haritası ve orkestratör tasarımı

Güncelleme: 28 Aralık 2026, 12:00. Durum işaretleri: [ ] bekliyor, [~] sürüyor, [x] bitti ve test edildi.

## Hedef

Kullanıcı `ViberDesktop.exe`'yi açar ve Claude, Codex ve Antigravity uygulamalarında yaptığı günlük işleri tek
pencerede yapar. İstediği modeli orkestratör, istediğini worker seçer. Ekran sade kalır: gelişmiş ayarlar
ancak istenince görünür.

## Gece planı (28 Aralık)

Kullanıcı uyuyor ve "devam et" yazamaz. Adımlar sırayla, onay beklemeden yürür. Onay gerektiren işler
(commit, gerçek bir depoya push, hesap işlemleri) yapılmaz, sabah raporuna yazılır.

1. [x] Worktree kurulumu: bağımlılık komutları ve seçilen `.env` dosyaları
2. [x] Bu belge
3. [x] ViberDesktop.exe tek pencerede tam arayüzü (React) WebView2 ile açar. Eski WPF ekranları `--classic` ile kalır.
4. [x] Claude: web araçları, MCP, görsel, düşünme, efor, yapılacaklar listesi, soru, plan, yönlendirme
5. [x] Codex: oturum izni, canlı yönlendirme, görsel, MCP, web araması, yapılacaklar listesi. Hepsi gerçek modelle denendi.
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

- Gerçek denemeler kısa tutulur.
- `agy` 1.6.4 `%LOCALAPPDATA%\agy\bin` altında kurulu, PATH'te değil.
- Claude Code 2.1.316, Codex CLI 0.164.0. Gerçek Claude denemeleri Haiku ile ve kısa yapılır.

## Rakiplerin güçlü yönleri (28 Aralık)

Karşılaştırmada öne çıkan dört ürünün güçlü yönleri tek yerde toplandı. Ayrıntılar ADR-032 ile ADR-040 arasında.

| Kaynak         | Onlarda                                                  | Viber Desktop'ta                                                                                    |
| -------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| WrongStack     | Koda bağlı hafıza                                        | [x] Not tanıma bağlanır, kod değişince modele uyarı gider, kullanıcı onaylar veya siler             |
| WrongStack     | Yedek model zinciri                                      | [x] Sıra ayarlardan seçilir, kota bitince konuşma ve dosyalarla devredilir                          |
| WrongStack     | "Bitti" demeden doğrulama                                | [x] Projenin kontrolleri tur bitmeden çalışır, 3 düzeltme hakkı                                     |
| Codex          | Windows sandbox                                          | [x] Aynı koruma Claude ve Gemini komutlarında da çalışır                                            |
| Codex          | Hız                                                      | [x] Araç mesajlar arasında açık kalır. İlk mesajın açılış süresi sürüyor                            |
| Claude Desktop | PR hatalarını kendiliğinden düzeltme                     | [x] Kontroller, inceleme yorumları ve sınırlar. Gerçek bir PR ile denenmedi                         |
| Claude Desktop | Satır yorumu                                             | [x] Birden çok satır, alıntılı kod, satırında duran taslaklar                                       |
| Claude Desktop | Oturumlar arası çalışma                                  | [x] `viber_desktop_tasks` araçları                                                                  |
| Antigravity    | Planlayıcı/uygulayıcı ikilisi, doğrulayıcılı ajan takımı | [x] Üç hazır ekip. Doğrulayıcı farklı bir firmanın modelidir ve birleştirme kuralı araçta uygulanır |

## Orkestratör ve worker

### Kullanıcının gördüğü

Mesaj kutusunda tek bir **Ekip** düğmesi var. Kapalıyken tek model çalışır. Açılınca worker modelleri seçilir, mesaj
kutusundaki model orkestratör olur. Her satır aynı model listesini kullanır, yani her model her rolde olabilir.
Worker'lar orkestratörün altında durumlarıyla listelenir ve tıklanınca kendi konuşmaları açılır.

### Nasıl çalışır

1. Orkestratör sıradan bir Viber Desktop görevidir. Fazladan küçük bir araç seti alır (yerel MCP sunucusu):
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
giriş yok; Antigravity için Google'ın belgelenmemiş uç noktasını kullanıyor. Viber Desktop resmî CLI'ları kullanıcının
kendi abonelikleriyle çalıştırdığı için bu konuda daha güvenli yerde.

| WrongStack'te var                                        | Viber Desktop'ta                        | Karar            |
| -------------------------------------------------------- | --------------------------------------- | ---------------- |
| Rol/faz başına model ve yedek zinciri                    | Var, kota bitince sırayla               | Var              |
| Director ve uzman worker'lar                             | Ekip: her model orkestratör veya worker | Var              |
| Biten iş "İnceleme"ye düşer, doğrulama geçmeden kapanmaz | Var, projenin kontrol komutlarıyla      | Var              |
| Deneme/süre/maliyet sınırlı hedefler                     | Pipeline bütçesi var                    | Sonra            |
| Başka sağlayıcıdan bağımsız doğrulayıcı                  | Çapraz inceleme var                     | Var              |
| Dosya ve commit'e bağlı ortak hafıza                     | Var, dosya veya tanıma bağlı            | Var              |
| Zamanlanmış otomasyon, uzak panel                        | Otomasyon var, uzak panel yok           | Uzak panel sonra |

## Kanıt kartı (ADR-044)

Amaç: iş "bitti" denince güvenmek yerine görmek. Kodu yazmayan model sınar, sonucu Viber Desktop ölçer.

- [x] Her söz eski ve yeni kodda çalıştırılır, kart sonucu ve iki çıktıyı gösterir
- [x] Bozma denemeleri, açık kalan sözler, bakılması gereken satırlar
- [x] Kalan kontrolleri işi yazan modele geri gönderme
- [x] Söküm testi: hangi parça sökülünce hiçbir kontrol kalmıyor (ADR-046)
- [x] Karar satırları: eski ve yeni sonuç yan yana, reddedilen sonuç kural olur (ADR-047)
- [ ] İki makul yorumu ayıran en küçük örneği iş başlamadan sormak
- [ ] Arayüz işlerinde önce ve sonra ekran görüntüsü
- [x] Kanıtlanan sözlerin projede kalması ve sonraki görevlerde yeniden çalışması
- [ ] Proje klasöründe (ayrı kopya olmadan) çalışan görevlerde kanıt
- [ ] Model karnesi: hangi model hangi işte kanıttan geçiyor

## Bu geceden sonraya kalanlar

Telefondan erişim, izlenebilen canlı tarayıcı, PR çakışmalarının kendiliğinden çözülmesi, Windows 11'de gerçek deneme, Gemini/Codex için canlı değerlendirici, wiki.
