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
