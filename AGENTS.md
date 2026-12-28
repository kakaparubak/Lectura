# Lectura — Pedoman pengembangan

## Scope dan sumber

- Baca [README](README.md) untuk bootstrap dan [audit/rencana](IMPLEMENTATION_PLAN.md) untuk baseline, gap, dan urutan kerja. Gunakan PRD terbaru dan jawaban tim untuk keputusan produk, Figma untuk UI/UX, dan guidebook untuk submission.
- Bedakan keputusan disepakati (D), usulan (U), keputusan terbuka (TBD), dan hasil uji yang dilaporkan (T). Catat konflik, keputusan baru, sumber yang tidak dapat diakses, dan dampaknya pada pekerjaan. Lanjutkan pekerjaan yang independen dari keputusan tersebut.
- Perubahan fitur dan penerapan patch dimulai setelah persetujuan rencana. Pertahankan React/Vite/TypeScript, Bun, Supabase, PDF.js dan Excalidraw selama memenuhi requirement. Jangan push, merge ke `main`, atau menghapus fitur existing tanpa persetujuan.
- Scope MVP materi ialah PDF statis maksimal 20 MiB per file dan multi-deck. Join memakai kode dan link. Pi Agent Core adalah target runtime AI. Query/PDF lokal, mode sesi privat dan spike Pi CLI perlu dibedakan dari kemampuan rilis.

## Backend dan data

- Cek identity, role, approval, ownership dan membership pada server untuk setiap route, file, sitasi dan tool. Role yang dipilih di UI, URL, dan ID pada payload bukan bukti otorisasi.
- Gunakan private Storage, credential layanan di server, dan akses paling sempit. Jangan commit atau mencetak API key, credential atau `.env`. Contoh konfigurasi hanya memakai placeholder. Uji migrasi pada Supabase development khusus sebelum deployment.
- Gunakan migrasi aditif dan periksa skema kosong serta upgrade dari versi sebelumnya. Pertahankan data yang sudah ada. Validasi hubungan sesi/deck/halaman dan uji transaksi, retry, concurrent writes dan cleanup untuk jalur yang relevan.
- Pisahkan posisi LIVE, tampilan projector dan pilihan slide Student. Pastikan review privat, isi board/chat dan identitas Anonymous tidak bocor lewat respons, log atau telemetry. Admin memakai jalur akses identitas terotorisasi.
- Perlakukan PDF, web dan keluaran model sebagai data tak tepercaya. Validasi argumen tool, sumber dan akses pada server. Gunakan proposal terstruktur dan persetujuan spesifik sebelum edit board, cek revisi dan cegah replay. Pertahankan Undo. Tampilkan status tool tanpa membocorkan penalaran privat atau isi data pribadi.

## Pengujian dan rilis

- Pasang dependensi dengan `bun install --frozen-lockfile`. Jalankan `bun test` dan `bun run build` sebelum handoff. Uji perubahan melalui entry point normal dengan fixture aman.
- Uji minimal dua sesi dan beberapa akun untuk fitur yang membaca/menulis data sesi. Untuk live, jalankan smoke multi-browser, reload/reconnect dan End. Untuk projector, cek layar kedua. Untuk AI, cek sitasi, kegagalan provider dan preview/Accept/Dismiss/Undo.
- Catat hasil aktual beserta environment, versi dan cakupan. Pisahkan unit test dengan fake store/model, integrasi Supabase, dan tes end-to-end. Jangan mengandalkan mock untuk membuktikan kesiapan demo juri.
- Untuk rilis lomba, gunakan data fiktif/open data sesuai lisensi atau data nyata dengan persetujuan yang dipersyaratkan. Tim perlu mencatat penggunaan alat AI dan memverifikasi cakupannya terhadap aturan orisinalitas. Jaga kesesuaian commit antara deployment, repo dan video saat submission. Ikuti ketentuan pembekuan versi setelah submission.
