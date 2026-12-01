# PDF Studio

Aplikasi web untuk mengolah dokumen PDF langsung di browser (100% lokal tanpa upload ke server):

- **Kompres PDF sesuai target ukuran (KB/MB):** Mencoba optimasi lossless terlebih dahulu, lalu otomatis melakukan pencarian biner (binary search) pada kualitas & resolusi DPI untuk mencapai kualitas visual terbaik di bawah target ukuran. Mendukung mode **Grayscale (Hitam Putih)** untuk penghematan ekstra.
- **Kompres Gambar sesuai target ukuran (KB/MB):** Kompres satu atau banyak gambar (JPG, PNG, WebP, GIF, BMP) sesuai target ukuran dengan pencarian biner kualitas & penyesuaian resolusi otomatis. Mendukung pilihan format output (`Otomatis`, `JPG`, `WebP`, `PNG`) serta pintasan langsung ke **Gambar ke PDF**.
- **Scan Dokumen ke PDF (Ala CamScanner):** Ambil foto dokumen dari kamera langsung atau galeri, deteksi 4 sudut otomatis + editor potong perspektif interaktif dengan kaca pembesar (loupe), filter dokumen (`Magic Color`, `Hitam Putih`, `Cerah`, `Abu-abu`, `Asli`), pengaturan kecerahan/kontras/rotasi, dan ekspor PDF multi-halaman.
- **Konversi Gambar ke PDF:** Mendukung JPG, PNG, WebP, GIF, dan BMP dengan pengurutan drag-and-drop, rotasi 90°, pilihan ukuran halaman (`A4`, `Letter`, `Sesuaikan Gambar`), orientasi, margin, serta pengaturan kualitas.
- **Gabung PDF (Merge):** Satukan banyak file PDF menjadi satu dokumen dengan pengaturan urutan drag-and-drop dan pilihan rentang halaman opsional (misalnya `1-3, 5`).

## Menjalankan Aplikasi

```bash
npm install
npm run dev
```

## Build & Pengujian

```bash
npm run build
npm test
```
