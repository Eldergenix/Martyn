<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/martyn/Martyn-Dark.png">
    <img src="../assets/martyn/Martyn-Light.png" width="116" height="116" alt="Martyn">
  </picture>

# Martyn

[English](README.en.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Deutsch](README.de.md)<br>
[Русский](README.ru.md) · [Türkçe](README.tr.md) · [العربية](README.ar.md) · **اردو** · [हिन्दी](README.hi.md) · [বাংলা](README.bn.md)<br>
[简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md)

</div>

<div dir="rtl">

**ایک ہی ڈیسک ٹاپ ایپ میں مختلف AI ماڈلز سے بات کریں، اپنے نوٹس آپس میں جوڑیں اور رپورٹس لکھیں۔**

کسی PDF فائل یا جدول کے ساتھ چیٹ کھلی رکھیں۔ جو حصہ آپ پڑھ رہے ہیں اسے سامنے رکھتے ہوئے اصل ماخذ دیکھیں، متعلقہ اقتباس محفوظ کریں اور اپنے نوٹس سے Markdown میں رپورٹ تیار کریں۔

[53 سیکنڈ کا ڈیمو دیکھیں](https://martyn-ai.com/) · [ویڈیو ڈاؤن لوڈ کریں](../assets/martyn/martyn-tour.mp4?raw=true) · [GitHub پر دستیاب ورژن](https://github.com/Eldergenix/Martyn/releases/latest)

![پروجیکٹ کی گفتگو کے ساتھ CSV جدول اور کاموں کی فہرست](../assets/martyn/tour-panels.png)

## Martyn ڈاؤن لوڈ کریں

| کمپیوٹر | ڈاؤن لوڈ |
| --- | --- |
| Apple silicon والا Mac (M سیریز) | [DMG · arm64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-arm64.dmg) |
| Intel پروسیسر والا Mac | [DMG · x64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-x64.dmg) |
| Windows · x64 | [انسٹالر](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Windows-x64.exe) |
| Linux · x64 | [AppImage](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.AppImage) · [Debian / Ubuntu](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.deb) |

Mac پر ڈسک امیج کھولیں اور Martyn کو گھسیٹ کر Applications فولڈر میں ڈالیں۔ Windows پر انسٹالر چلائیں۔ Linux پر Debian پیکیج انسٹال کریں یا AppImage فائل کو چلانے کی اجازت دے کر اسے کھولیں۔

**انسٹال کرنے سے پہلے**

Mac کے لیے Martyn 0.18.4 کے دونوں ورژنز پر Developer ID سے دستخط کیے گئے ہیں اور Apple نے ان کی توثیق کی ہے۔ Windows کے انسٹالر پر ڈیجیٹل دستخط نہیں ہیں، اس لیے انتباہ ظاہر ہو سکتا ہے۔ [فائلوں کے SHA-256 چیک سم کا موازنہ کریں](https://github.com/Eldergenix/Martyn/releases/latest/download/SHA256SUMS.txt)۔

## آپ کا پہلا پروجیکٹ

1. Martyn خود بخود آپ کے سسٹم کی زبان استعمال کرتا ہے۔ دوسری زبان منتخب کرنے کے لیے **ترتیبات ← زبان** کھولیں۔ کچھ پینل اب بھی انگریزی میں ہیں۔
2. **ترتیبات ← پرووائیڈرز** کھولیں۔ اگر آپ نے Claude Code یا OpenAI Codex CLI میں سائن اِن کر رکھا ہے تو اسے Martyn سے جوڑیں، یا اپنی API کلید استعمال کریں۔ آپ OpenRouter، Hugging Face، NVIDIA، Vercel AI Gateway، Cloudflare AI Gateway، LiteLLM یا OpenAI سے مطابقت رکھنے والا کوئی اینڈ پوائنٹ استعمال کر سکتے ہیں۔ دستیاب ماڈلز اور ان کی قیمتوں کا انحصار آپ کے اکاؤنٹ پر ہے۔
3. **نیا پروجیکٹ** منتخب کریں اور اسے نام دیں۔ **علمی ذخیرہ** میں Markdown فائلیں، Obsidian کا والٹ یا GitHub کی کوئی عوامی ریپوزٹری امپورٹ کریں۔ گراف میں ایک نوٹ سے دوسرے نوٹ تک جانے کے لیے لنکس استعمال کریں۔
4. **نئی چیٹ** کھولیں، ماڈل منتخب کریں اور اقتباس شامل کرنے کے لیے `@` ٹائپ کریں۔ یہ سوال پوچھ کر دیکھیں، ”کون سے مشاہدات اس نتیجے کی تائید کرتے ہیں؟ متعلقہ قطاریں جوں کی توں نقل کریں اور بتائیں کہ کون سا ڈیٹا موجود نہیں ہے۔“

## تحقیق اور تحریر

- **تحقیقی مقالات کی تلاش** — Crossref اور OpenAlex کی مدد سے مقالات تلاش کریں۔ مسودے میں اقتباسات شامل کرنے سے پہلے اصل ماخذ دیکھ لیں۔
- **ماڈلز کا موازنہ** — LLM Council میں جوابات کا موازنہ کریں اور ان کا مشترکہ خلاصہ پڑھیں۔ کئی ماڈلز کو درخواستیں بھیجنے پر ہر درخواست کی الگ فیس لگ سکتی ہے۔
- **دستاویزات** — PDF اور DOCX فائلیں پڑھیں، CSV اور TSV جدولوں کو فلٹر کریں اور چیٹ کے ساتھ اپنے کاموں کی فہرست کھلی رکھیں۔ پینل کو تقسیم کریں یا کسی ٹیب کو الگ ونڈو میں منتقل کریں۔
- **رپورٹس** — Markdown میں لکھے مسودے میں ترمیم کریں، اس کے مختلف ورژن محفوظ کریں اور ایک کاپی ایکسپورٹ کریں۔ چیٹ ہسٹری میں تلاش کریں یا آرکائیو کی ہوئی چیٹ بحال کریں۔
- **ایکسٹینشنز** — کمانڈز دیکھنے کے لیے `/` ٹائپ کریں۔ Markdown میں لکھی ہوئی اسکلز، تحریر کے لیے پلگ انز اور MCP کنیکٹرز سے متنی وسائل شامل کریں۔

![گفتگو کے ساتھ Markdown میں لکھی گئی مختصر رپورٹ اور اس کے محفوظ شدہ ورژن](../assets/martyn/tour-brief.png)

## کی بورڈ شارٹ کٹس

| کام | macOS | Windows / Linux |
| --- | --- | --- |
| نئی چیٹ | `⌘ N` | `Ctrl N` |
| تلاش کریں | `⌘ K` | `Ctrl K` |
| ترتیبات | `⌘ ,` | `Ctrl ,` |
| جواب روکیں | `Esc` | `Esc` |

## رازداری اور دستیابی

آپ کے نوٹس، چیٹس اور رپورٹس آپ کے کمپیوٹر پر ہی آپ کی پروفائل میں محفوظ ہوتے ہیں۔ آپ کسی ماڈل پرووائیڈر کے اکاؤنٹ کے بغیر بھی نوٹس اور رپورٹس پر کام کر سکتے ہیں۔ ایپ کے ساتھ کوئی API کلید نہیں ملتی۔ ریموٹ ماڈل کو آپ کے حالیہ پیغامات، پروجیکٹ کی میموری، منسلک فائلیں اور منتخب اقتباسات بھیجے جا سکتے ہیں۔ کیٹلاگ، تحقیقی مقالات کی تلاش اور ریموٹ کنیکٹرز بھی نیٹ ورک استعمال کرتے ہیں۔

آپ سیٹنگز میں سینڈ باکس میں اعداد و شمار کے حساب کی اجازت دے سکتے ہیں۔

ہر ڈاؤن لوڈ میں ARTEX پین ٹیسٹ، NotHoly کے تحقیق اور ریکن ٹولز، Hinoki، Abliteration اور Lysios پرووائیڈرز، ایک کلک میں OBLITERATUS، کلاؤڈ سینڈ باکسز اور ڈیسک ٹاپ کنٹرول شامل ہیں۔ ہر سینڈ باکس، ڈیسک ٹاپ سیشن، پورٹ اسکین، فائل اپ لوڈ اور ARTEX سیٹ اپ پہلے آپ کی منظوری مانگتا ہے۔ صرف انہی سسٹمز کی جانچ کریں جو آپ کے ہیں یا جن کی جانچ کی آپ کو اجازت ہے۔

[اصل انگریزی رہنما کتابچہ](../../README.md) · [سیکیورٹی کے مسئلے کی اطلاع دیں](../../SECURITY.md) · [پروجیکٹ کے نوٹس](../../NOTICE.md)

</div>
