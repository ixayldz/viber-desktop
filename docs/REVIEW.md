# Viber Desktop yerel sürümü için kapsam incelemesi

Güncelleme: 28 Aralık 2026. Kullanım için [README](../README.md), kararların gerekçeleri için [DECISIONS](DECISIONS.md).

![Viber Desktop](workspace.png)

## Arayüz kararları

[Codex](https://openai.com/index/introducing-the-codex-app/) proje ve paralel görev ayrımına, [Claude Code](https://claude.com/resources/articles/claude-code-desktop-redesign) oturumlar arasında hızlı geçişe, [T3 Code](https://t3.codes/docs) tek alanda sağlayıcı ve çalışma dizini seçimine, [Antigravity](https://antigravity.google/blog/introducing-google-antigravity/) sonuç ve onay takibine örnek oldu. Viber Desktop için özgün pusula simgesi, ince dalga çizgileri ve turkuaz vurgu kullanıldı. Ana JavaScript paketi yaklaşık 690 kB'den 470 kB'ye indi. Konuşma, Arena ve Pipeline kodu kullanıldığında yüklenir.

## Bulgular ve doğrulama

| Alan      | Doğrulanan davranış                                                                                                                                                      | Sınır                                                                                                               |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| M0–M2     | Olay deposu, iş kuyruğu, izin ekranı, Codex oturum devamı                                                                                                                | Diğer işletim sistemleri yalnızca CI tanımında                                                                      |
| M3 ve M11 | Üç sağlayıcıda komut, dosya, görsel, MCP, web, soru, plan ve yönlendirme. Hangisinin gerçek modelle denendiği [PROGRESS](PROGRESS.md) içinde                             | Gemini'de çalışırken yazılan mesaj sıraya girer. Claude hook'ları çalıştırılmaz                                     |
| M4–M6     | İzin kuralları ve deneme kutusu, dört fark kapsamı, satır notu, parça geri alma, projeye aktarma, ayrı dala commit, push ve PR, etkileşimli terminal, masaüstü bildirimi | Gerçek bir GitHub deposuna push ve PR denenmedi. Telefona bildirim ve uzak erişim yok                               |
| M7–M9     | Hafıza, öneriler, devir, üç rollü pipeline, tarayıcı kontrolü                                                                                                            | Artifact ekranı ve sunucu gerektiren uygulamaların kontrolü yok. Pipeline kabul testi deneme sağlayıcısıyla yapıldı |
| M10–M13   | WebView2 kabuğu, ekip (orkestratör ve worker), zamanlanmış görevler, konuşma dallandırma, bağımsız inceleme                                                              | Zamanlanmış görevler yalnızca Viber Desktop açıkken çalışır. Çakışmalar otomatik çözülmez                           |
| M14–M16   | Kota ve kullanım görünümü                                                                                                                                                | Viber Desktop'u dışarıya açan MCP sunucusu, eval paketleri, repo wiki ve guardian                                   |

## Teknik sınırlar

- Onaysız çalışma modu (`auto` ve `full`) kapalıdır. Komutlar bir kez, görev boyunca veya proje için izinli yapılabilir.
- Otomatik ret kuralları metin eşlemesidir, güvenlik sınırı değildir. Claude ve Gemini için işletim sistemi yalıtımı yoktur.
- Dosya arama 15.000 girdi ve 50 sonuçla, dosya önizleme 128 KiB ile sınırlıdır.
- Yerel erişim anahtarını paylaşmayın ve uygulamayı internete açmayın. Çok kullanıcılı yalıtım denenmedi.

Sözleşmede adı olup karşılığı yazılmamış RPC metotları:

- `thread.resume`
- `git.suggestCommitMessage`
- `git.mergeInto`
- `artifact.list`
- `artifact.get`
- `memory.import.preview`
- `memory.import.apply`
- `settings.get`
- `settings.set`
- `token.list`
- `token.create`
- `token.revoke`
- `push.vapidPublicKey`
- `push.subscribe`
- `push.test`
- `worktree.usage`
- `stats.query`
- `eval.start`
- `eval.list`
- `eval.get`
