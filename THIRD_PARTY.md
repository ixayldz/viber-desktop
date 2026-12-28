# Üçüncü Parti Atıflar ve Lisans Notları

Dümen yalnızca MIT, Apache-2.0, ISC ve BSD uyumlu açık kaynak kütüphaneleri ve mimari desenleri kullanır; AGPL kod kopyalanmaz.

## Desen Kaynakları

- **T3 Code** (MIT): Event-sourced daemon, adaptör sınırı, gizli ref checkpoint yaklaşımı.
- **Codex CLI** (Apache-2.0): `app-server` Thread/Turn/Item protokolü ve sandbox × approval ayrımı.
- **OpenCode** (MIT): Sunucu öncelikli mimari ve ACP entegrasyonu.
- **Grok Build TUI** (Apache-2.0): Çalışma alanı ve fan-out desenleri.
- **Agent Client Protocol (ACP)**: Standart agent iletişim protokolü.

## Uygulamayla dağıtılan başlıca kütüphaneler

- **node-pty** (MIT): Windows terminali. Derlenmiş `win32-x64` dosyaları pakete girer.
- **xterm.js** (MIT): Terminal görünümü.
- **Shiki** (MIT): Kod renklendirme; TextMate dil tanımları ve GitHub temaları.
- **croner** (MIT): Zamanlanmış görevlerin saat hesabı.
- **better-sqlite3** (MIT), **Playwright** (Apache-2.0), **WebView2 SDK** (BSD benzeri Microsoft lisansı).

Paketlenen diğer kütüphanelerin lisans metinleri ZIP içindeki `apps/daemon/dist/THIRD-PARTY.txt` dosyasındadır.
