# AFFILIATE FULLSTACK — FIXED EDITION

Web Automasi Affiliate (Pegboard) — rebuild + perbaikan bug dari versi joenizar470.

**LIVE:** https://affiliate-fullstack-fixed.nizarjoe.workers.dev

## Fitur
- Login/register (multi-device session, rate-limit anti brute-force)
- Dashboard Pegboard: riset & kelola produk (manual, CSV bulk, wizard link)
- Generator konten AI (caption, hook, script per platform)
- Draft posting 3 platform (X, Threads, Facebook) + Telegram
- Jadwal posting + 5 template workflow
- Statistik dari data nyata

## Bug yang diperbaiki (vs versi lama)

| # | Bug | Sebelum | Sesudah |
|---|---|---|---|
| 1 | `/api/generate` tanpa productId | crash 500 `D1_TYPE_ERROR: undefined` | 400 dengan pesan jelas |
| 2 | Hapus/patch produk/jadwal/post yang tidak ada | 200 sukses palsu | 404 "tidak ditemukan" |
| 3 | Workflow mengabaikan nama (`Workflow ''`) | ❌ | nama tampil di pesan |
| 4 | Produk tanpa nama diterima | data rusak | 400 validasi |
| 5 | Race condition KV (token hilang saat write bersamaan) | semua 401 | KV key per-user, anti-overwrite |
| 6 | Login menendang device lain (1 token/user) | ❌ | multi-device, max 5 sesi |
| 7 | Login tanpa batas (brute-forceable) | ❌ | rate-limit 10/10 menit |
| 8 | Bulk import duplikat | dobel | skip duplikat + laporan imported/skipped/failed |
| 9 | Auto-extract marketplace menyesatkan | pura-pura scraping | jujur: butuh Marketplace API resmi |

## Struktur

```
├── index.html        # Frontend SPA (dari versi original, tanpa perubahan UI)
├── src/index.ts      # Worker backend (rewritten: KV per-user, fix semua bug)
├── wrangler.jsonc    # Konfigurasi Cloudflare Worker + KV binding
├── tsconfig.json
└── test.sh           # Test suite API (curl)
```

## Deploy

```bash
npm install -g wrangler
# buat KV namespace:
wrangler kv namespace create afffs
# masukkan id ke wrangler.jsonc → kv_namespaces[0].id
wrangler deploy
```

## Stack
- Cloudflare Workers (backend) + Workers Assets (frontend)
- Cloudflare KV (storage per-user — anti race, anti-overwrite)
- SHA-256 password hashing (WebCrypto)

## Catatan jujur
- Auto-extract Shopee/TikTok penuh butuh Marketplace API resmi (tidak disimulasikan)
- Posting otomatis ke sosmed butuh OAuth server-side per platform; saat ini draft + jadwal + Telegram-compatible
