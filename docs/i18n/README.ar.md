<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/martyn/Martyn-Dark.png">
    <img src="../assets/martyn/Martyn-Light.png" width="116" height="116" alt="Martyn">
  </picture>

# Martyn

[English](README.en.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Deutsch](README.de.md)<br>
[Русский](README.ru.md) · [Türkçe](README.tr.md) · **العربية** · [اردو](README.ur.md) · [हिन्दी](README.hi.md) · [বাংলা](README.bn.md)<br>
[简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md)

</div>

<div dir="rtl">

**تحدّث مع نماذج ذكاء اصطناعي مختلفة، واربط ملاحظاتك بعضها ببعض، واكتب تقاريرك في تطبيق واحد لسطح المكتب.**

أبقِ المحادثة مفتوحة إلى جانب ملف PDF أو جدول. راجع المصدر واحفظ المقطع الذي يهمّك، ثم حوّل ملاحظاتك إلى تقرير بصيغة Markdown من دون أن تفقد موضعك في القراءة.

[شاهد العرض التوضيحي في 53 ثانية](https://martyn-ai.com/) · [نزّل الفيديو](../assets/martyn/martyn-tour.mp4?raw=true) · [الإصدارات على GitHub](https://github.com/Eldergenix/Martyn/releases/latest)

![محادثة ضمن مشروع إلى جانب جدول CSV وقائمة مهام](../assets/martyn/tour-panels.png)

## تنزيل Martyn

| الكمبيوتر | التنزيل |
| --- | --- |
| جهاز Mac بشريحة من Apple (سلسلة M) | [DMG · arm64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-arm64.dmg) |
| جهاز Mac بمعالج Intel | [DMG · x64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-x64.dmg) |
| Windows · x64 | [برنامج التثبيت](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Windows-x64.exe) |
| Linux · x64 | [AppImage](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.AppImage) · [Debian / Ubuntu](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.deb) |

على جهاز Mac، افتح صورة القرص واسحب Martyn إلى مجلد التطبيقات (Applications). على Windows، شغّل برنامج التثبيت. على Linux، ثبّت حزمة Debian أو امنح ملف AppImage إذن التنفيذ ثم افتحه.

**قبل التثبيت**

يحمل إصدارا Martyn 0.18.4 لأجهزة Mac توقيع Developer ID وقد وثّقتهما Apple. برنامج تثبيت Windows غير موقّع وقد يظهر تحذير عند تشغيله. [تحقّق من قيم SHA-256 للملفات](https://github.com/Eldergenix/Martyn/releases/latest/download/SHA256SUMS.txt).

## مشروعك الأول

1. يستخدم Martyn لغة نظامك تلقائيًا. لاختيار لغة أخرى، افتح **الإعدادات ← اللغة**. لا تزال بعض اللوحات تُعرض بالإنجليزية.
2. افتح **الإعدادات ← المزوّدون**. اربط Martyn بأداة Claude Code أو OpenAI Codex CLI التي سبق أن سجّلت الدخول إليها، أو استخدم مفتاح API خاصًا بك. يمكنك استخدام OpenRouter أو Hugging Face أو NVIDIA أو Vercel AI Gateway أو Cloudflare AI Gateway أو LiteLLM أو نقطة نهاية متوافقة مع OpenAI. تعتمد النماذج المتاحة وأسعارها على حسابك.
3. اختر **مشروع جديد** وسمِّ مشروعك. في **خزانة المعرفة**، استورد ملفات Markdown أو خزانة Obsidian أو مستودعًا عامًا على GitHub. تنقّل بين الملاحظات عبر الروابط في الرسم البياني.
4. افتح **محادثة جديدة** واختر نموذجًا واكتب `@` لإدراج مقطع. جرّب أن تسأل «ما المشاهدات التي تدعم هذا الاستنتاج؟ اقتبس الصفوف ذات الصلة وبيّن ما ينقص من البيانات.»

## البحث والكتابة

- **البحث في الدراسات المنشورة** — ابحث عن الأوراق العلمية عبر Crossref وOpenAlex. راجع المصادر قبل إضافة مقتطفات منها إلى مسوّدتك.
- **مقارنة النماذج** — استخدم LLM Council لمقارنة الإجابات ومراجعة خلاصة تجمع بينها. قد تُحتسب رسوم مستقلة لكل طلب عند استخدام عدة نماذج.
- **المستندات** — اقرأ ملفات PDF وDOCX، وصفِّ جداول CSV وTSV، وأبقِ مهامك ظاهرة بجوار المحادثة. اقسم اللوحة أو انقل علامة تبويب إلى نافذة مستقلة.
- **التقارير** — حرّر مسوّدة بصيغة Markdown واحفظ إصداراتها وصدّر نسخة منها. ابحث في سجل المحادثات أو استعد محادثة مؤرشفة.
- **الإضافات** — اكتب `/` لعرض الأوامر. أضف مهارات بصيغة Markdown وإضافات للكتابة وموارد نصية من موصّلات MCP.

![موجز بصيغة Markdown وإصداراته المحفوظة إلى جانب المحادثة](../assets/martyn/tour-brief.png)

## اختصارات لوحة المفاتيح

| الإجراء | macOS | Windows / Linux |
| --- | --- | --- |
| محادثة جديدة | `⌘ N` | `Ctrl N` |
| البحث | `⌘ K` | `Ctrl K` |
| الإعدادات | `⌘ ,` | `Ctrl ,` |
| إيقاف الرد | `Esc` | `Esc` |

## الخصوصية والتوافر

تُحفظ ملاحظاتك ومحادثاتك وتقاريرك محليًا في ملفك الشخصي. يمكنك العمل على الملاحظات والتقارير من دون حساب لدى مزوّد نماذج. لا يتضمّن التطبيق أي مفاتيح API. قد يتلقّى النموذج البعيد رسائلك الأخيرة وذاكرة المشروع والمرفقات والمقاطع التي تختارها. تستخدم الفهارس وعمليات البحث في الدراسات والموصّلات البعيدة الشبكة أيضًا.

يمكنك الموافقة على حساب إحصاءات للأرقام في بيئة معزولة من الإعدادات.

يتضمن كل تنزيل اختبارات الاختراق عبر ARTEX، وأدوات البحث والاستطلاع من NotHoly، والمزوّدين Hinoki وAbliteration وLysios، وOBLITERATUS بنقرة واحدة، وبيئات sandbox سحابية، والتحكّم في سطح المكتب. تطلب كل بيئة sandbox وكل جلسة لسطح المكتب وكل فحص للمنافذ وكل رفع لملف وكل إعداد لـ ARTEX موافقتك أولًا. لا تختبر إلا الأنظمة التي تملكها أو المصرَّح لك باختبارها.

[الدليل الأصلي بالإنجليزية](../../README.md) · [الإبلاغ عن مشكلة أمنية](../../SECURITY.md) · [إشعارات المشروع](../../NOTICE.md)

</div>
