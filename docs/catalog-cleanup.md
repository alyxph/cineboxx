# Alur katalog

Frontend menggunakan `/api/catalog/{sources,categories,videos,detail,source,search}`.
Router server berada di `src/lib/catalog.js`. Setiap model diarahkan ke adapter
provider yang sesuai: CineFlow (`src/lib/providers/cineflow.js`), PineDrama,
DubbIndo, atau NgeFilm21. Modul provider dimuat saat diperlukan.

Pencarian multi-provider menjalankan permintaan CineFlow dan provider tambahan
secara bersamaan; selama minimal satu provider berhasil, hasil kosong dari
provider lain tetap dianggap respons sukses.

Tanpa konfigurasi CineFlow, sumber diambil dari provider tambahan yang aktif.
`CINEFLOW_ENABLED=0` menonaktifkan penemuan sumber CineFlow dan pencarian gabungan,
walaupun token lama masih ada di environment. `CINEFLOW_ENABLED=1` mengaktifkannya.
Jika variabel itu tidak diisi, adanya `CINEFLOW_REFRESH_TOKEN` atau
`CINEFLOW_INSTANCE_ID` mempertahankan integrasi CineFlow. Provider tambahan dapat
dinonaktifkan dengan `PINEDRAMA_ENABLED=0`, `DUBBINDO_ENABLED=0`, atau
`NGEFILM_ENABLED=0`.

Route `/api/cineflow/*` dipertahankan sebagai alias tipis ke route katalog untuk
klien/deployment lama. Tidak ada implementasi handler terpisah di alias tersebut.
Parameter `model_id` dan bentuk respons tetap sama.

Player memakai metadata `sourceCodec`/`resolution` dari katalog. HEVC yang tidak
didukung browser diarahkan ke HLS H.264 pada kualitas pilihan. Seek HLS menggunakan
timeline playlist, dan pergantian sumber/navigasi menutup sesi transcode.

Resolver binary ffmpeg dipakai bersama oleh HLS dan route stream lama. Proxy
tidak lagi mengubah pengaturan TLS global proses Node.
