# İlerleme Durumu

## Mevcut Aşama: M0 Tamamlandı → Sıradaki: M1

### Yapılanlar (M0)

- Monorepo iskeleti (`pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `biome.json`, `vitest.config.ts`, `playwright.config.ts`, `.github/workflows/ci.yml`) kuruldu.
- `prd.md` §20.1'deki tüm `apps/*`, `packages/*` ve `packages/adapters/*` paket iskeletleri oluşturuldu.
- `packages/contracts` içinde §7, §7.1, §8/§14 ve §9 şemaları (ULID önekli ID üretici, `DumenError`, domain modelleri, event zarfları, JSON-RPC kapsam haritası) Zod v4 ile tanımlandı ve geçerli/geçersiz örneklerle test edildi.
- `apps/cli` içinde `dumen doctor` komutu (`cross-spawn` `shell: false`, sürüm ve kimlik denetimleri, `--json` / `--strict`) ve PATH manipülasyon testi yazıldı.
- `AGENTS.md`, `README.md`, `THIRD_PARTY.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md` oluşturuldu.
- `pnpm check` (typecheck + biome + vitest) yeşil.

### Manuel Doğrulama Adımları

- **M0 AC-1 (3 OS CI):** Yerel ortam Windows üzerinde doğrulandı; `ubuntu-latest` ve `macos-latest` CI koşuları depo bir GitHub uzak deposuna push edildiğinde `.github/workflows/ci.yml` üzerinden doğrulanmalıdır.

### Kalanlar

- M1–M16 milestone'ları sırayla uygulanacak.

### Bilinen Sorunlar / Notlar

- Yerel ortamda `node v24.13.0`, `pnpm 10.14.0`, `git 2.47.1`, `codex-cli 0.164.0`, `claude 2.1.316`, `opencode 1.18.21`, `gemini 0.1.18`, `gh` kurulu; `tailscale`, `grok`, `agy` ve `python` bulunmuyor.
