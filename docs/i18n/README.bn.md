<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/martyn/Martyn-Dark.png">
    <img src="../assets/martyn/Martyn-Light.png" width="116" height="116" alt="Martyn">
  </picture>

# Martyn

[English](README.en.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Deutsch](README.de.md)<br>
[Русский](README.ru.md) · [Türkçe](README.tr.md) · [العربية](README.ar.md) · [اردو](README.ur.md) · [हिन्दी](README.hi.md) · **বাংলা**<br>
[简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md)

</div>

**একটি ডেস্কটপ অ্যাপেই বিভিন্ন AI মডেলের সঙ্গে কথা বলুন, নোটগুলোর মধ্যে সংযোগ তৈরি করুন আর রিপোর্ট লিখুন।**

PDF বা টেবিলের পাশে চ্যাট খোলা রাখুন। যে অংশটুকু পড়ছেন তা চোখের সামনে রেখেই মূল সূত্র যাচাই করুন, প্রাসঙ্গিক অংশটুকু সংরক্ষণ করুন আর নিজের নোট থেকে Markdown ফরম্যাটে রিপোর্ট তৈরি করুন।

[৫৩ সেকেন্ডের ডেমো দেখুন](https://martyn-ai.com/) · [ভিডিও ডাউনলোড করুন](../assets/martyn/martyn-tour.mp4?raw=true) · [GitHub-এ রিলিজ দেখুন](https://github.com/Eldergenix/Martyn/releases/latest)

![প্রজেক্টের কথোপকথনের পাশে একটি CSV টেবিল ও কাজের তালিকা](../assets/martyn/tour-panels.png)

## Martyn ডাউনলোড করুন

| কম্পিউটার | ডাউনলোড |
| --- | --- |
| Apple silicon চিপযুক্ত Mac (M সিরিজ) | [DMG · arm64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-arm64.dmg) |
| Intel প্রসেসরযুক্ত Mac | [DMG · x64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-x64.dmg) |
| Windows · x64 | [ইনস্টলার](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Windows-x64.exe) |
| Linux · x64 | [AppImage](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.AppImage) · [Debian / Ubuntu](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.deb) |

Mac-এ ডিস্ক ইমেজ খুলে Martyn-কে টেনে Applications ফোল্ডারে নিয়ে যান। Windows-এ ইনস্টলার চালান। Linux-এ Debian প্যাকেজ ইনস্টল করুন অথবা AppImage ফাইলটি চালানোর অনুমতি দিয়ে তারপর খুলুন।

**ইনস্টল করার আগে**

Mac-এর জন্য Martyn 0.18.5-এর দুটি সংস্করণেই Developer ID দিয়ে স্বাক্ষর করা হয়েছে এবং Apple সেগুলো নোটারাইজ করেছে। Windows-এর ইনস্টলারে ডিজিটাল স্বাক্ষর নেই, তাই সতর্কবার্তা দেখা যেতে পারে। [ফাইলগুলোর SHA-256 চেকসাম মিলিয়ে নিন](https://github.com/Eldergenix/Martyn/releases/latest/download/SHA256SUMS.txt)।

## আপনার প্রথম প্রজেক্ট

1. Martyn স্বয়ংক্রিয়ভাবে আপনার সিস্টেমের ভাষা ব্যবহার করে। অন্য ভাষা বেছে নিতে **সেটিংস → ভাষা** খুলুন। কিছু প্যানেল এখনো ইংরেজিতে দেখানো হয়।
2. **সেটিংস → প্রোভাইডার** খুলুন। Claude Code বা OpenAI Codex CLI-তে আগে থেকেই সাইন ইন করা থাকলে সেটি Martyn-এর সঙ্গে যুক্ত করুন। চাইলে নিজের API কী-ও ব্যবহার করতে পারেন। আপনি OpenRouter, Hugging Face, NVIDIA, Vercel AI Gateway, Cloudflare AI Gateway, LiteLLM অথবা OpenAI-এর সঙ্গে সামঞ্জস্যপূর্ণ কোনো এন্ডপয়েন্ট ব্যবহার করতে পারেন। কোন মডেল কত দামে পাবেন, তা আপনার অ্যাকাউন্টের ওপর নির্ভর করে।
3. **নতুন প্রজেক্ট** বেছে নিয়ে প্রজেক্টটির একটি নাম দিন। **জ্ঞান ভান্ডার** খুলে Markdown ফাইল, Obsidian ভল্ট অথবা GitHub-এর কোনো পাবলিক রিপোজিটরি ইমপোর্ট করুন। গ্রাফের লিংক ধরে এক নোট থেকে অন্য নোটে যান।
4. **নতুন চ্যাট** খুলুন, একটি মডেল বেছে নিন এবং লেখার কোনো অংশ যোগ করতে `@` টাইপ করুন। এভাবে জিজ্ঞেস করে দেখুন, “কোন কোন পর্যবেক্ষণ এই সিদ্ধান্তকে সমর্থন করে? প্রাসঙ্গিক সারিগুলো হুবহু উদ্ধৃত করুন আর কোন তথ্য অনুপস্থিত তা দেখিয়ে দিন।”

## গবেষণা ও লেখালেখি

- **গবেষণাপত্র খোঁজা** — Crossref ও OpenAlex-এ গবেষণাপত্র খুঁজুন। খসড়ায় কোনো অংশ উদ্ধৃত করার আগে মূল সূত্র যাচাই করুন।
- **মডেলগুলোর তুলনা** — LLM Council দিয়ে উত্তরগুলো তুলনা করুন এবং সব কটি উত্তর মিলিয়ে তৈরি সারসংক্ষেপটি পর্যালোচনা করুন। একাধিক মডেলে অনুরোধ পাঠালে প্রতিটি অনুরোধের জন্য আলাদা খরচ হতে পারে।
- **ডকুমেন্ট** — PDF ও DOCX ফাইল পড়ুন, CSV ও TSV টেবিল ফিল্টার করুন আর চ্যাটের পাশে কাজের তালিকা খোলা রাখুন। প্যানেল ভাগ করুন অথবা কোনো ট্যাব আলাদা উইন্ডোতে নিয়ে যান।
- **রিপোর্ট** — Markdown খসড়া সম্পাদনা করুন, বিভিন্ন সংস্করণ সংরক্ষণ করুন এবং একটি কপি এক্সপোর্ট করুন। চ্যাট ইতিহাসে খুঁজুন অথবা আর্কাইভ করা চ্যাট পুনরুদ্ধার করুন।
- **এক্সটেনশন** — কমান্ড দেখতে `/` টাইপ করুন। Markdown-এ লেখা স্কিল, লেখালেখির প্লাগইন ও MCP কানেক্টর থেকে পাওয়া টেক্সট রিসোর্স যোগ করুন।

![কথোপকথনের পাশে Markdown-এ লেখা সংক্ষিপ্ত রিপোর্ট ও তার সংরক্ষিত সংস্করণগুলো](../assets/martyn/tour-brief.png)

## কিবোর্ড শর্টকাট

| কাজ | macOS | Windows / Linux |
| --- | --- | --- |
| নতুন চ্যাট | `⌘ N` | `Ctrl N` |
| খুঁজুন | `⌘ K` | `Ctrl K` |
| সেটিংস | `⌘ ,` | `Ctrl ,` |
| উত্তর থামান | `Esc` | `Esc` |

## গোপনীয়তা ও প্রাপ্যতা

আপনার নোট, চ্যাট ও রিপোর্ট আপনার কম্পিউটারেই আপনার প্রোফাইলে সংরক্ষিত থাকে। কোনো মডেল প্রোভাইডারের অ্যাকাউন্ট ছাড়াও নোট ও রিপোর্ট নিয়ে কাজ করতে পারবেন। অ্যাপের সঙ্গে কোনো API কী দেওয়া হয় না। রিমোট মডেলের কাছে আপনার সাম্প্রতিক বার্তা, প্রজেক্টের মেমোরি, সংযুক্ত ফাইল ও বাছাই করা অংশগুলো পাঠানো হতে পারে। ক্যাটালগ, গবেষণাপত্র খোঁজা ও রিমোট কানেক্টরের জন্যও নেটওয়ার্ক ব্যবহার করা হয়।

সেটিংস থেকে অনুমতি দিয়ে স্যান্ডবক্সে সংখ্যার পরিসংখ্যান হিসাব করতে পারেন।

প্রতিটি ডাউনলোডে ARTEX পেনটেস্ট, NotHoly-এর গবেষণা ও রিকন টুল, Hinoki, Abliteration ও Lysios প্রোভাইডার, এক ক্লিকে OBLITERATUS, ক্লাউড স্যান্ডবক্স এবং ডেস্কটপ নিয়ন্ত্রণ রয়েছে। প্রতিটি স্যান্ডবক্স, ডেস্কটপ সেশন, পোর্ট স্ক্যান, ফাইল আপলোড এবং ARTEX সেটআপ আগে আপনার অনুমোদন চায়। শুধু আপনার নিজের বা পরীক্ষার অনুমতি থাকা সিস্টেমই পরীক্ষা করুন।

[মূল ইংরেজি নির্দেশিকা](../../README.md) · [নিরাপত্তাজনিত সমস্যা জানান](../../SECURITY.md) · [প্রজেক্টের বিজ্ঞপ্তি](../../NOTICE.md)
