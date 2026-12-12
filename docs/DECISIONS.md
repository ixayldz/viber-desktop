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
