# Laporan Optimasi Performa

## Baseline

Diukur sebelum perubahan optimasi baru, pada worktree yang sudah berisi perubahan
yang dibuat pemilik repo. Build produksi dijalankan lokal dengan
`CINEFLOW_ENABLED=0` agar pengukuran tidak menggunakan token eksternal.

| Route | JS awal (byte, mentah) | LCP (ms) | TBT (ms) | CLS | Transfer total (byte) |
|---|---:|---:|---:|---:|---:|
| `/` | 610,745 | 2,279 | 60 | 0.0000 | 951,497 |
| `/search` | 609,298 | 761 | 123 | 0.0000 | 182,272 |
| `/watch` | 635,558 | 760 | 128 | 0.0000 | 192,191 |

JS awal dijumlah dari file JavaScript unik yang direferensikan HTML hasil
prerender; ukuran ini belum dikompresi. Output Next.js 16.5.1 tidak menyajikan
tabel First Load JS, jadi pengukuran aset route dicatat secara eksplisit.
Lighthouse 13.8.0 memakai Edge headless dengan profil mobile default. INP tidak
tersedia dari audit lab ini karena memerlukan data field/CrUX.

| Aset | Ukuran |
|---|---:|
| `.next/static` | 2,255,309 byte (2.26 MB) |
| `public/` | 0 byte, 0 file |
| CSS statis | 44,230 byte |
| JavaScript statis | 2,195,993 byte |

### Baseline API lokal

Delapan request per route pada server produksi lokal; rata-rata di bawah ini
dibulatkan. `CINEFLOW_ENABLED=0` digunakan untuk menghindari panggilan memakai
kredensial. `/api/catalog/sources` merespons normal; empat endpoint lainnya
diukur dengan parameter wajib yang sengaja tidak disertakan, sehingga angka
tersebut hanya mencatat validasi lokal dan bukan cache hit/provider latency.

| Endpoint | Rata-rata | Rentang |
|---|---:|---:|
| `/api/catalog/sources` | 23.0 ms | 14.6–60.0 ms |
| `/api/catalog/categories` (400) | 5.3 ms | 2.4–22.0 ms |
| `/api/catalog/detail` (400) | 3.2 ms | 2.1–7.8 ms |
| `/api/catalog/source` (400) | 2.5 ms | 1.8–5.0 ms |
| `/api/stream` (400) | 2.9 ms | 2.0–6.3 ms |

### Status pemeriksaan baseline

- `npm run build`: berhasil.
- `npm test`: berhasil, 44 tes.
- `npm run lint`: gagal pada `src/components/Navbar.jsx:17` (`react-hooks/set-state-in-effect`).
- Lighthouse mobile: LCP/TBT/CLS/transfer tercatat di tabel; INP tidak tersedia di lab.

## Perubahan dan hasil sesudah

### Hasil Lighthouse dan aset sesudah

Pengukuran memakai setup yang sama dengan baseline: build produksi lokal,
`CINEFLOW_ENABLED=0`, Lighthouse 13.8.0, Edge headless, profil mobile default.

| Route | JS sesudah (byte, mentah) | Perubahan JS | LCP (ms) | TBT (ms) | CLS | Transfer total (byte) |
|---|---:|---:|---:|---:|---:|---:|
| `/` | 610,766 | +21 | 2,429 | 64 | 0.0000 | 951,460 |
| `/search` | 609,319 | +21 | 761 | 111 | 0.0000 | 182,249 |
| `/watch` | 635,667 | +109 | 762 | 121 | 0.0000 | 192,191 |

| Aset | Baseline | Sesudah | Perubahan |
|---|---:|---:|---:|
| `.next/static` | 2,255,309 byte | 2,255,587 byte | +278 byte |
| `public/` | 0 byte | 0 byte | tetap |

Perubahan antar-run kecil dan tidak konsisten: TBT turun 7–12 ms pada dua
route, tetapi LCP beranda naik 150 ms. Ini tidak membuktikan peningkatan
performa yang terukur; target pengurangan JavaScript 30% belum tercapai.
INP tetap tidak tersedia dari audit lab.

### API lokal sesudah

Delapan request per endpoint pada server produksi lokal. Empat endpoint
memakai input yang tidak lengkap dan menghasilkan HTTP 400, jadi angkanya
hanya waktu validasi lokal, bukan cache hit/provider latency.

| Endpoint | Rata-rata | Rentang |
|---|---:|---:|
| `/api/catalog/sources` | 28.3 ms | 13.7–118.7 ms |
| `/api/catalog/categories` (400) | 4.9 ms | 2.5–19.7 ms |
| `/api/catalog/detail` (400) | 3.6 ms | 2.6–8.6 ms |
| `/api/catalog/source` (400) | 3.0 ms | 2.2–6.5 ms |
| `/api/stream` (400) | 3.1 ms | 2.3–6.7 ms |

`/api/catalog/sources` mengirim `Cache-Control: public, s-maxage=300,
stale-while-revalidate=600`. Rata-rata request ini naik dari 23.0 ms menjadi
28.3 ms pada pengukuran lokal; variasi dan sampel kecil tidak menunjukkan
regresi pasti maupun peningkatan.

### Perubahan kode dan verifikasi

- `Navbar` menginisialisasi input pencarian dari query URL saat komponen
  pencarian di-remount, menggantikan sinkronisasi state melalui effect yang
  membuat lint gagal.
- Penyimpanan progress player kini dibatasi pada perubahan posisi minimal
  lima detik, termasuk seek mundur. Tes mencakup ambang batas dan seek.
- Tidak ada file atau dependensi yang dihapus.
- `npm run lint`: berhasil.
- `npm test`: berhasil, 45 tes.
- `npm run build`: berhasil.
- `PLAYWRIGHT_CHANNEL=msedge npm run test:e2e -- --output=test-results/perf-optimize`:
  berhasil, 27 tes.

Audit ukuran di worktree lokal mencatat `node_modules/` 846,304,772 byte dan
`.next/` 842,918,970 byte. Ini bukan ukuran image produksi. Docker daemon tidak
tersedia untuk mengukur atau memvalidasi image; `Dockerfile` menyalin kedua
direktori itu ke image runtime, sehingga optimasi dependencies/build output
perlu diukur pada host Docker sebelum diubah.

## Dihapus

Tidak ada file atau dependensi yang dihapus.

## Sengaja belum diubah

- `public/` kosong; tidak ada aset di dalamnya untuk dihapus.
- HLS dan Shaka dimuat dinamis di jalur pemutaran yang memerlukannya; keduanya
  dipertahankan sampai pengujian playback membuktikan salah satunya tidak perlu.
- Alias `/api/cineflow/*` dipertahankan karena dokumentasi menyebutnya kompatibilitas
  untuk klien/deployment lama.
- Artefak root `capture.mjs`, `snapgent-extension/`, `test-results/`, dan
  `VALIDATION.md` tidak dihapus. Yang tidak direferensikan di source/build
  dikecualikan dari konteks Docker lewat `.dockerignore`; `test-results/` juga
  sudah dikecualikan dari Git. File yang terlanjur tracked tetap dipertahankan.

## Rekomendasi lanjutan

- Jalankan uji playback nyata untuk direct, HLS, pergantian episode, subtitle,
  kualitas, dan resume sebelum mengubah batas komponen/player.
- Catat INP dari data field/CrUX setelah deployment; audit lab Lighthouse tidak
  menghasilkannya.
- Ukur image Docker pada host dengan daemon aktif sebelum mengubah cara
  menyalin `.next/` atau dependencies ke image runtime.
