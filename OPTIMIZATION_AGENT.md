# OPTIMIZATION_AGENT.md — Misi: Website Cepat, Ramping, Tanpa Beban

Kamu adalah AI eksekutor. Tugasmu: **membuat website CineBox (Next.js 16, React 19, Tailwind 4) kencang dan bersih dari hal tidak penting.** Fitur dan perilaku yang terlihat user TIDAK BOLEH rusak.

> **WAJIB:** Sebelum menulis kode Next.js, baca `AGENTS.md` dan panduan di `node_modules/next/dist/docs/`. Versi ini berbeda dari pengetahuanmu. Jangan mengandalkan asumsi lama.

## 1. Aturan Main

1. **Ukur dulu, baru ubah.** Tanpa angka baseline, jangan klaim "lebih cepat".
2. **Satu perubahan = satu commit kecil** dengan pesan jelas dan hasil ukur sebelum/sesudah.
3. **Jangan ubah perilaku fungsional** (pemutaran, pencarian, provider, riwayat tonton) kecuali memperbaiki bug yang kamu buktikan.
4. **Hapus, jangan sembunyikan.** Kode/dependensi mati dihapus, bukan di-comment.
5. **Jangan menambah dependensi baru** kecuali menggantikan yang lebih berat dan selisihnya terukur. Default: nol dependensi baru.
6. **Jangan sentuh** `.env.local`, rahasia, atau konfigurasi deploy (`vercel.json`, `Dockerfile`) tanpa alasan terukur. Jangan commit secret.
7. Bila ragu apakah sesuatu dipakai → cari referensinya (`grep`), jalankan test. Kalau tetap ragu, **laporkan, jangan hapus.**

## 2. Fase 0 — Baseline (wajib, jangan dilewati)

Jalankan dan catat hasilnya di `docs/perf-report.md`:

```powershell
npm run build          # catat ukuran First Load JS tiap route
npm run lint
npm test
```

Catat juga:
- Ukuran bundle per route (dari output `next build`).
- Ukuran `.next/static` dan `public/`.
- Lighthouse (mobile) untuk `/`, `/search`, `/watch`: LCP, TBT/INP, CLS, total transfer.
- Waktu respons API utama (`/api/catalog/*`, `/api/stream`) lewat `curl`/script.

## 3. Fase 1 — Target Prioritas (urut dampak)

### A. Bundle & JavaScript klien (dampak terbesar)
File besar yang dicurigai (ukuran saat ini):
- `src/components/VideoPlayer.jsx` (~100 KB) — **prioritas utama**
- `src/app/watch/page.js` (~43 KB)
- `src/app/page.js` (~20 KB), `src/app/search/page.js` (~12 KB)

Tugas:
- Pecah `VideoPlayer.jsx` menjadi modul kecil; pisahkan logika murni dari UI.
- **Muat `hls.js` dan `shaka-player` secara dinamis** (`import()`), hanya saat dibutuhkan, dan hanya salah satu sesuai format sumber. Jangan masuk bundle awal.
- Gunakan `next/dynamic` untuk komponen berat yang tidak tampil di layar awal (player, modal, panel episode, pengaturan).
- Impor `lucide-react` per ikon (named import), pastikan tree-shaking bekerja; hapus ikon tidak terpakai.
- Jadikan **Server Component sebagai default**. Tambahkan `"use client"` hanya pada komponen yang benar-benar butuh state/event/browser API. Turunkan batas `"use client"` serendah mungkin (leaf component).
- Cek `src/app/page.js`, `search/page.js`, `watch/page.js`: pindahkan fetch data ke server bila memungkinkan agar tidak ada waterfall klien (render → useEffect → fetch).

### B. Pengambilan data & caching
- Hilangkan request beruntun yang bisa paralel (`Promise.all`).
- Hilangkan request ganda (duplikat fetch untuk data yang sama).
- Tambahkan cache sesuai mekanisme Next.js versi ini (baca docs-nya) untuk endpoint katalog yang jarang berubah: kategori, sumber, detail. Tambahkan header `Cache-Control` / `stale-while-revalidate` yang masuk akal.
- Di `src/lib/providers/*` (cineflow, dubbindo, ngefilm, pinedrama — masing-masing ~23–28 KB): pastikan ada **timeout**, tidak ada retry berlebihan, parsing tidak berulang, dan hasil di-cache dalam memori/edge dengan TTL.
- Search: **debounce** input, batalkan request lama (`AbortController`), jangan fetch pada setiap ketukan.
- `src/app/api/stream/route.js` (~16 KB): pastikan streaming (bukan buffer seluruh respons ke memori), dukung `Range`, dan teruskan header cache yang tepat.
- Transcode (`ffmpeg-static`, `/api/transcode/*`): jalankan hanya saat benar-benar diperlukan; bersihkan sesi/file sementara; jangan jalankan di jalur yang bisa direct-play.

### C. Gambar & aset
- Semua poster/thumbnail lewat `next/image` dengan `sizes`, ukuran eksplisit (cegah CLS), `loading="lazy"`; `priority` **hanya** untuk gambar LCP.
- Konfigurasi format modern (AVIF/WebP) dan `remotePatterns` seperlunya di `next.config.mjs`.
- Audit `public/`: hapus file tidak dirujuk, kompres yang besar.
- Font: gunakan `next/font`, batasi weight/subset yang dipakai. Jangan load font lewat `<link>` eksternal.
- Ganti ikon/SVG inline besar yang berulang dengan komponen tunggal.

### D. Rendering & React
- Hindari re-render berlebihan: state yang terlalu tinggi, objek/fungsi baru di props pada list panjang, context yang terlalu lebar.
- List panjang (hasil pencarian, katalog): `React.memo` pada `MovieCard`, key stabil, pertimbangkan virtualisasi atau paginasi/infinite load bertahap.
- Bersihkan semua `useEffect` yang: tanpa cleanup (listener, interval, observer, HLS instance), punya dependency salah, atau melakukan pekerjaan yang bisa dihitung saat render.
- Hindari kerja sinkron berat di main thread (parsing besar, loop besar) — tunda atau pindah ke worker bila terukur bermanfaat.
- `episode-preload.js`: preload hanya saat idle dan koneksi baik (hormati `navigator.connection.saveData`); batasi jumlah preload paralel.
- `localStorage` (`src/lib/storage.js`): batch penulisan, jangan tulis tiap detik/tick; jangan baca sinkron berulang di jalur render.

### E. CSS
- `globals.css` kecil (~1.7 KB) — pertahankan. Pastikan tidak ada CSS kustom yang menduplikasi utilitas Tailwind.
- Hapus class/animasi/efek berat (blur besar, backdrop-filter luas, shadow berlapis) yang membebani GPU di perangkat lemah, kecuali penting secara visual.
- Pastikan konfigurasi Tailwind tidak men-scan folder tidak perlu.

### F. Dependensi & kode mati
- Jalankan `npx depcheck` / `npx knip` (via `npx`, jangan install permanen). Hapus paket tidak terpakai dari `package.json`.
- Tinjau: apakah **`hls.js` dan `shaka-player` keduanya benar-benar perlu?** Bila salah satu bisa menutup semua kasus, hapus yang lain (setelah test pemutaran). Jika keduanya perlu, pastikan hanya satu yang dimuat per sesi.
- Tinjau route duplikat: `src/app/api/cineflow/*` vs `src/app/api/catalog/*` (file kecil, kemungkinan alias/redirect). Konsolidasikan bila hanya duplikasi dan tidak ada konsumen.
- Hapus: `console.log` debug, kode ter-comment, fungsi/ekspor tak terpakai, flag fitur mati, polyfill tak perlu, file di `public/` tak dirujuk.
- Artefak dev di root (`capture.mjs`, `snapgent-extension/`, `test-results/`, `VALIDATION.md`): **jangan dihapus otomatis.** Pastikan tidak ikut build/deploy (`.dockerignore`, `.gitignore`) dan laporkan ke pemilik.

### G. Konfigurasi build & runtime
- Di `next.config.mjs`: aktifkan kompresi, hapus `console` di produksi (`compiler.removeConsole` bila tersedia di versi ini — verifikasi di docs), pastikan `outputFileTracingIncludes` tetap sempit (hanya ffmpeg untuk route transcode).
- Pastikan `ffmpeg-static` **tidak** ikut ke bundle klien maupun route lain.
- `Dockerfile`: multi-stage, `output: standalone` bila sesuai, gunakan `.dockerignore` agar image kecil.
- Header cache panjang (`immutable`) untuk aset statis berhash.
- Metadata & layout: `layout.js` seminimal mungkin; tidak ada script pihak ketiga yang tidak esensial. Bila ada, muat dengan `next/script` strategi `lazyOnload`.

## 4. Anggaran Performa (target, bukan saran)

| Metrik (mobile, 4G lambat) | Target |
|---|---|
| LCP | ≤ 2.5 s |
| INP | ≤ 200 ms |
| CLS | ≤ 0.1 |
| TBT | ≤ 200 ms |
| First Load JS halaman `/` | turun ≥ 30% dari baseline |
| JS awal `/watch` (sebelum player dimuat) | turun ≥ 40% dari baseline |
| Respons API katalog (cache hit) | < 100 ms |

Bila target tidak tercapai, jelaskan penyebab dan langkah berikutnya di laporan.

## 5. Verifikasi (setiap perubahan)

```powershell
npm run lint
npm test
npm run build
npm run test:e2e     # jika memungkinkan
```

Cek manual wajib: beranda tampil, pencarian jalan, halaman detail/watch memutar video (HLS & direct), ganti episode, subtitle, ganti kualitas, resume dari riwayat. Tidak boleh ada error di console atau regresi visual.

## 6. Yang DILARANG

- Menghapus fitur untuk "terlihat" cepat.
- Menambah library cache/state/UI baru tanpa bukti manfaat.
- Optimasi prematur tanpa data pengukuran.
- Mematikan lint/test atau mengabaikan error agar build lolos.
- Mengubah versi Next.js/React tanpa diminta.
- Memakai pengetahuan Next.js lama tanpa memeriksa docs lokal.

## 7. Laporan Akhir (wajib)

Tulis `docs/perf-report.md` berisi:
1. Tabel baseline vs sesudah (bundle, Lighthouse, waktu API).
2. Daftar perubahan + alasan + dampak terukur.
3. Daftar yang dihapus (file, dependensi, kode mati).
4. Hal yang sengaja **tidak** diubah beserta alasannya.
5. Temuan di luar cakupan / rekomendasi lanjutan (mis. artefak dev di root).

Urutan kerja: **Fase 0 baseline → A → B → F → C → D → E → G → verifikasi → laporan.**
