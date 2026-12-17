<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/martyn/Martyn-Dark.png">
    <img src="../assets/martyn/Martyn-Light.png" width="116" height="116" alt="Martyn">
  </picture>

# Martyn

[English](README.en.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Deutsch](README.de.md)<br>
[Русский](README.ru.md) · [Türkçe](README.tr.md) · [العربية](README.ar.md) · [اردو](README.ur.md) · [हिन्दी](README.hi.md) · [বাংলা](README.bn.md)<br>
[简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · **Bahasa Indonesia** · [Tiếng Việt](README.vi.md)

</div>

**Mengobrol dengan berbagai model AI, menghubungkan catatan, dan menulis laporan dalam satu aplikasi desktop.**

Buka percakapan di samping dokumen PDF atau tabel. Anda bisa memeriksa sumber, menyimpan kutipan yang relevan, lalu menyusun laporan Markdown tanpa kehilangan konteks percakapan.

[Tonton demo 53 detik](https://martyn-ai.com/) · [Unduh video](../assets/martyn/martyn-tour.mp4?raw=true) · [Rilis di GitHub](https://github.com/Eldergenix/Martyn/releases/latest)

![Obrolan proyek di samping tabel CSV dan daftar tugas](../assets/martyn/tour-panels.png)

## Unduh Martyn

| Komputer | Unduhan |
| --- | --- |
| Mac dengan Apple silicon (seri M) | [DMG · arm64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-arm64.dmg) |
| Mac dengan prosesor Intel | [DMG · x64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-x64.dmg) |
| Windows · x64 | [Pemasang](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Windows-x64.exe) |
| Linux · x64 | [AppImage](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.AppImage) · [Debian / Ubuntu](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.deb) |

Di Mac, buka berkas DMG dan seret Martyn ke folder Aplikasi. Di Windows, jalankan berkas pemasang. Di Linux, pasang paket Debian atau berikan izin eksekusi pada berkas AppImage lalu buka berkas tersebut.

**Sebelum memasang**

Kedua versi Martyn 0.18.4 untuk Mac ditandatangani dengan Developer ID dan telah melalui proses notarisasi Apple. Pemasang Windows tidak ditandatangani dan mungkin memicu peringatan. [Periksa nilai SHA-256 berkas unduhan](https://github.com/Eldergenix/Martyn/releases/latest/download/SHA256SUMS.txt).

## Proyek pertama Anda

1. Martyn mengikuti bahasa sistem. Untuk menggantinya, buka **Pengaturan → Bahasa**. Beberapa panel masih menggunakan bahasa Inggris.
2. Buka **Pengaturan → Penyedia**. Jika Anda sudah masuk ke Claude Code atau OpenAI Codex lewat CLI, hubungkan akun tersebut. Anda juga bisa menggunakan kunci API sendiri untuk OpenRouter, Hugging Face, NVIDIA, Vercel AI Gateway, Cloudflare AI Gateway, LiteLLM, atau endpoint yang kompatibel dengan OpenAI. Pilihan model dan tarif bergantung pada akun Anda.
3. Pilih **Proyek baru** dan beri nama proyek. Di **Brankas pengetahuan**, impor berkas Markdown, vault Obsidian, atau repositori GitHub publik. Telusuri hubungan antarcatatan melalui graf.
4. Buka **Obrolan baru**, pilih model, lalu ketik `@` untuk menyisipkan kutipan. Coba tanyakan “Pengamatan mana yang mendukung kesimpulan ini? Kutip baris yang relevan dan tandai data yang belum tersedia.”

## Riset dan penulisan

- **Pencarian literatur** — Cari makalah melalui Crossref dan OpenAlex. Periksa sumbernya sebelum memasukkan kutipan ke draf.
- **Perbandingan model** — Gunakan LLM Council untuk membandingkan jawaban dan meninjau rangkumannya. Setiap permintaan ke model bisa dikenai biaya tersendiri.
- **Dokumen** — Baca berkas PDF dan DOCX, saring tabel CSV dan TSV, serta lihat tugas di samping obrolan. Bagi panel menjadi dua atau pindahkan tab ke jendela tersendiri.
- **Laporan** — Sunting draf Markdown, simpan beberapa versi, lalu ekspor salinannya. Cari percakapan dalam riwayat atau pulihkan obrolan yang diarsipkan.
- **Ekstensi** — Ketik `/` untuk melihat perintah. Tambahkan keterampilan berbasis Markdown, plugin penulisan, dan sumber teks dari konektor MCP.

![Ringkasan Markdown dan versi yang tersimpan di samping percakapan](../assets/martyn/tour-brief.png)

## Pintasan papan ketik

| Tindakan | macOS | Windows / Linux |
| --- | --- | --- |
| Obrolan baru | `⌘ N` | `Ctrl N` |
| Cari | `⌘ K` | `Ctrl K` |
| Pengaturan | `⌘ ,` | `Ctrl ,` |
| Hentikan jawaban | `Esc` | `Esc` |

## Privasi dan ketersediaan fitur

Martyn menyimpan catatan, obrolan, dan laporan di profil lokal Anda. Anda dapat mengelola catatan dan laporan tanpa akun penyedia model. Aplikasi ini tidak menyertakan kunci API. Model jarak jauh dapat menerima pesan terbaru, memori proyek, lampiran, dan kutipan yang Anda pilih. Katalog, pencarian literatur, dan konektor jarak jauh juga menggunakan jaringan.

Di Pengaturan, Anda dapat menyetujui perhitungan statistik dalam sandbox.

Setiap unduhan menyertakan pentest ARTEX, alat riset dan pengintaian NotHoly, penyedia Hinoki, Abliteration, dan Lysios, OBLITERATUS sekali klik, sandbox cloud, serta kendali desktop. Setiap sandbox, sesi desktop, pemindaian port, unggahan file, dan penyiapan ARTEX meminta persetujuan Anda terlebih dahulu. Uji hanya sistem milik Anda atau yang boleh Anda uji.

[Panduan kode sumber dalam bahasa Inggris](../../README.md) · [Laporkan masalah keamanan](../../SECURITY.md) · [Pemberitahuan proyek](../../NOTICE.md)
