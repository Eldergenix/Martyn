<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/martyn/Martyn-Dark.png">
    <img src="../assets/martyn/Martyn-Light.png" width="116" height="116" alt="Martyn">
  </picture>

# Martyn

[English](README.en.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Deutsch](README.de.md)<br>
[Русский](README.ru.md) · **Türkçe** · [العربية](README.ar.md) · [اردو](README.ur.md) · [हिन्दी](README.hi.md) · [বাংলা](README.bn.md)<br>
[简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md)

</div>

**Farklı yapay zekâ modelleriyle sohbet et, notlarını birbirine bağla ve raporlarını yaz. Hepsi tek bir masaüstü uygulamasında.**

Bir PDF dosyasının veya tablonun yanında sohbeti açık tut. Kaldığın yeri kaybetmeden kaynağı kontrol et, ilgili bölümü kaydet ve notlarını Markdown biçiminde bir rapora dönüştür.

[53 saniyelik demoyu izle](https://martyn-ai.com/) · [Videoyu indir](../assets/martyn/martyn-tour.mp4?raw=true) · [GitHub sürümleri](https://github.com/Eldergenix/Martyn/releases/latest)

![CSV tablosu ve görev listesinin yanında bir proje sohbeti](../assets/martyn/tour-panels.png)

## Martyn’i indir

| Bilgisayar | İndir |
| --- | --- |
| Apple çipli Mac (M serisi) | [DMG · arm64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-arm64.dmg) |
| Intel işlemcili Mac | [DMG · x64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-x64.dmg) |
| Windows · x64 | [Yükleyici](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Windows-x64.exe) |
| Linux · x64 | [AppImage](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.AppImage) · [Debian / Ubuntu](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.deb) |

Mac’te disk görüntüsünü aç ve Martyn’i Uygulamalar klasörüne sürükle. Windows’ta yükleyiciyi çalıştır. Linux’ta Debian paketini kur veya AppImage dosyasına çalıştırma izni verip dosyayı aç.

**Yüklemeden önce**

Martyn 0.18.4’in her iki Mac sürümü de Developer ID ile imzalandı ve Apple’ın noter onayını aldı. Windows yükleyicisi imzasız olduğundan bir uyarı görebilirsin. [SHA-256 sağlama toplamlarını kontrol et](https://github.com/Eldergenix/Martyn/releases/latest/download/SHA256SUMS.txt).

## İlk projen

1. Martyn varsayılan olarak sistem dilini kullanır. Başka bir dil seçmek için **Ayarlar → Dil** bölümünü aç. Bazı paneller hâlâ İngilizce.
2. **Ayarlar → Sağlayıcılar** bölümünü aç. Oturum açtığın Claude Code veya OpenAI Codex CLI uygulamasını bağla ya da kendi API anahtarını gir. OpenRouter, Hugging Face, NVIDIA, Vercel AI Gateway, Cloudflare AI Gateway, LiteLLM veya OpenAI uyumlu bir uç nokta kullanabilirsin. Kullanabileceğin modeller ve fiyatlar hesabına göre değişir.
3. **Yeni proje** seçeneğine tıkla ve projene bir ad ver. **Bilgi kasası** bölümünden Markdown dosyalarını, bir Obsidian kasasını veya herkese açık bir GitHub deposunu içe aktar. Grafikteki bağlantıları izleyerek notlar arasında gezinebilirsin.
4. **Yeni sohbet** seçeneğine tıkla, bir model seç ve bir metin parçası eklemek için `@` yaz. Örneğin “Hangi gözlemler bu sonucu destekliyor? İlgili satırları alıntıla ve eksik verileri belirt.” diye sorabilirsin.

## Araştırma ve yazma

- **Literatür taraması** — Crossref ve OpenAlex üzerinden bilimsel makaleleri ara. Taslağına alıntı eklemeden önce kaynakları kontrol et.
- **Model karşılaştırması** — **Konsey** (LLM Council) ile modellerin yanıtlarını karşılaştır ve bu yanıtların sentezini incele. Birden fazla modele gönderdiğin istekler ayrı ayrı ücretlendirilebilir.
- **Belgeler** — PDF ve DOCX dosyalarını oku, CSV ve TSV tablolarını filtrele ve görevlerini sohbetin yanında görüntüle. Paneli bölebilir veya bir sekmeyi ayrı bir pencereye taşıyabilirsin.
- **Raporlar** — Markdown taslağını düzenle, sürümlerini kaydet ve bir kopyasını dışa aktar. Sohbet geçmişinde arama yap veya arşivlediğin bir sohbeti geri yükle.
- **Uzantılar** — Komutları görmek için `/` yaz. Markdown biçiminde beceriler, yazım eklentileri ve MCP bağlayıcılarından metin kaynakları ekle.

![Sohbetin yanında Markdown biçiminde kısa bir rapor ve kayıtlı sürümleri](../assets/martyn/tour-brief.png)

## Klavye kısayolları

| İşlem | macOS | Windows / Linux |
| --- | --- | --- |
| Yeni sohbet | `⌘ N` | `Ctrl N` |
| Geçmişte ara | `⌘ K` | `Ctrl K` |
| Ayarlar | `⌘ ,` | `Ctrl ,` |
| Yanıtı durdur | `Esc` | `Esc` |

## Gizlilik ve erişim

Martyn notlarını, sohbetlerini ve raporlarını bilgisayarındaki profilinde saklar. Bir model sağlayıcısında hesabın olmasa da notların ve raporların üzerinde çalışabilirsin. Uygulamayla birlikte API anahtarı verilmez. Son mesajların, proje belleğinin içeriği, ekler ve seçtiğin metin parçaları uzaktaki bir modele gönderilebilir. Kataloglar, literatür taramaları ve uzak bağlayıcılar da ağ bağlantısını kullanır.

Ayarlardan korumalı alanda istatistik hesaplamasına izin verebilirsiniz.

Her indirme; ARTEX sızma testlerini, NotHoly araştırma ve keşif araçlarını, Hinoki, Abliteration ve Lysios sağlayıcılarını, tek tıkla OBLITERATUS’u, bulut sandbox’larını ve masaüstü denetimini içerir. Her sandbox, masaüstü oturumu, port taraması, dosya yükleme ve ARTEX kurulumu önce onayınızı ister. Yalnızca size ait olan veya test etme yetkiniz bulunan sistemleri test edin.

[Özgün İngilizce kılavuz](../../README.md) · [Güvenlik sorunu bildir](../../SECURITY.md) · [Proje bildirimleri](../../NOTICE.md)
