<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/martyn/Martyn-Dark.png">
    <img src="../assets/martyn/Martyn-Light.png" width="116" height="116" alt="Martyn">
  </picture>

# Martyn

[English](README.en.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Deutsch](README.de.md)<br>
[Русский](README.ru.md) · [Türkçe](README.tr.md) · [العربية](README.ar.md) · [اردو](README.ur.md) · **हिन्दी** · [বাংলা](README.bn.md)<br>
[简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md)

</div>

**एक ही डेस्कटॉप ऐप में अलग-अलग AI मॉडलों से बातचीत करें, अपने नोट्स आपस में जोड़ें और रिपोर्ट लिखें।**

PDF या टेबल के बगल में चैट खुली रखें। जिस हिस्से को आप पढ़ रहे हैं, उसे सामने रखते हुए मूल स्रोत देखें, ज़रूरी अंश सहेजें और अपने नोट्स से Markdown में रिपोर्ट तैयार करें।

[53 सेकंड का डेमो देखें](https://martyn-ai.com/) · [वीडियो डाउनलोड करें](../assets/martyn/martyn-tour.mp4?raw=true) · [GitHub पर रिलीज़ देखें](https://github.com/Eldergenix/Martyn/releases/latest)

![प्रोजेक्ट की बातचीत के साथ CSV टेबल और कामों की सूची](../assets/martyn/tour-panels.png)

## Martyn डाउनलोड करें

| कंप्यूटर | डाउनलोड |
| --- | --- |
| Apple silicon वाला Mac (M सीरीज़) | [DMG · arm64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-arm64.dmg) |
| Intel प्रोसेसर वाला Mac | [DMG · x64](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-macOS-x64.dmg) |
| Windows · x64 | [इंस्टॉलर](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Windows-x64.exe) |
| Linux · x64 | [AppImage](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.AppImage) · [Debian / Ubuntu](https://github.com/Eldergenix/Martyn/releases/latest/download/Martyn-Linux-x64.deb) |

Mac पर डिस्क इमेज खोलें और Martyn को खींचकर Applications फ़ोल्डर में डालें। Windows पर इंस्टॉलर चलाएँ। Linux पर Debian पैकेज इंस्टॉल करें या AppImage फ़ाइल को चलाने की अनुमति देकर उसे खोलें।

**इंस्टॉल करने से पहले**

Mac के लिए Martyn 0.18.5 के दोनों संस्करणों पर Developer ID से हस्ताक्षर किए गए हैं और Apple ने उनका नोटरीकरण किया है। Windows के इंस्टॉलर पर डिजिटल हस्ताक्षर नहीं हैं, इसलिए चेतावनी दिखाई दे सकती है। [फ़ाइलों के SHA-256 चेकसम मिलाएँ](https://github.com/Eldergenix/Martyn/releases/latest/download/SHA256SUMS.txt)।

## आपका पहला प्रोजेक्ट

1. Martyn अपने आप आपके सिस्टम की भाषा अपनाता है। कोई दूसरी भाषा चुनने के लिए **सेटिंग्स → भाषा** खोलें। कुछ पैनल अभी भी अंग्रेज़ी में हैं।
2. **सेटिंग्स → प्रोवाइडर** खोलें। अगर आपने Claude Code या OpenAI Codex CLI में साइन इन किया हुआ है, तो उसे Martyn से कनेक्ट करें। आप अपनी API कुंजी भी इस्तेमाल कर सकते हैं। आपके पास OpenRouter, Hugging Face, NVIDIA, Vercel AI Gateway, Cloudflare AI Gateway, LiteLLM या OpenAI के साथ काम करने वाला कोई एंडपॉइंट चुनने का विकल्प है। कौन से मॉडल किस कीमत पर उपलब्ध हैं, यह आपके खाते पर निर्भर करता है।
3. **नया प्रोजेक्ट** चुनें और उसे एक नाम दें। **ज्ञान भंडार** में Markdown फ़ाइलें, कोई Obsidian वॉल्ट या GitHub की कोई सार्वजनिक रिपॉज़िटरी इम्पोर्ट करें। एक नोट से दूसरे पर जाने के लिए ग्राफ़ में दिए गए लिंक का इस्तेमाल करें।
4. **नई चैट** खोलें, कोई मॉडल चुनें और अंश जोड़ने के लिए `@` टाइप करें। पूछकर देखें, “कौन से अवलोकन इस निष्कर्ष का समर्थन करते हैं? संबंधित पंक्तियाँ ज्यों की त्यों उद्धृत करें और बताएँ कि कौन सा डेटा गायब है।”

## शोध और लेखन

- **शोधपत्रों की खोज** — Crossref और OpenAlex पर शोधपत्र खोजें। ड्राफ़्ट में अंश जोड़ने से पहले मूल स्रोतों की जाँच करें।
- **मॉडलों की तुलना** — LLM Council में जवाबों की तुलना करें और उनका साझा सारांश पढ़ें। कई मॉडलों को अनुरोध भेजने पर हर अनुरोध का अलग शुल्क लग सकता है।
- **दस्तावेज़** — PDF और DOCX फ़ाइलें पढ़ें, CSV और TSV टेबल फ़िल्टर करें और चैट के बगल में अपने कामों की सूची खुली रखें। पैनल को बाँटें या किसी टैब को अलग विंडो में ले जाएँ।
- **रिपोर्ट** — Markdown ड्राफ़्ट में बदलाव करें, उसके अलग-अलग संस्करण सहेजें और एक कॉपी एक्सपोर्ट करें। चैट इतिहास में खोजें या आर्काइव की गई चैट रीस्टोर करें।
- **एक्सटेंशन** — कमांड देखने के लिए `/` टाइप करें। Markdown में लिखी स्किल, लेखन के लिए प्लगइन और MCP कनेक्टर से टेक्स्ट संसाधन जोड़ें।

![बातचीत के बगल में Markdown में लिखी संक्षिप्त रिपोर्ट और उसके सहेजे गए संस्करण](../assets/martyn/tour-brief.png)

## कीबोर्ड शॉर्टकट

| काम | macOS | Windows / Linux |
| --- | --- | --- |
| नई चैट | `⌘ N` | `Ctrl N` |
| खोजें | `⌘ K` | `Ctrl K` |
| सेटिंग्स | `⌘ ,` | `Ctrl ,` |
| जवाब रोकें | `Esc` | `Esc` |

## निजता और उपलब्धता

आपके नोट्स, चैट और रिपोर्ट आपके कंप्यूटर पर ही आपकी प्रोफ़ाइल में सहेजे जाते हैं। आप किसी मॉडल प्रोवाइडर के खाते के बिना भी नोट्स और रिपोर्ट पर काम कर सकते हैं। ऐप के साथ कोई API कुंजी नहीं मिलती। रिमोट मॉडल को आपके हाल के संदेश, प्रोजेक्ट की मेमोरी, अटैचमेंट और चुने हुए अंश भेजे जा सकते हैं। कैटलॉग, शोधपत्रों की खोज और रिमोट कनेक्टर के लिए भी नेटवर्क का इस्तेमाल होता है।

सेटिंग्स में आप सैंडबॉक्स में आँकड़ों की गणना की अनुमति दे सकते हैं।

हर डाउनलोड में ARTEX पेनटेस्ट, NotHoly के शोध और रीकॉन टूल, Hinoki, Abliteration और Lysios प्रोवाइडर, एक क्लिक में OBLITERATUS, क्लाउड सैंडबॉक्स और डेस्कटॉप नियंत्रण शामिल हैं। हर सैंडबॉक्स, डेस्कटॉप सत्र, पोर्ट स्कैन, फ़ाइल अपलोड और ARTEX सेटअप पहले आपकी मंज़ूरी माँगता है। केवल उन्हीं सिस्टम की जाँच करें जो आपके हैं या जिनकी जाँच की आपको अनुमति है।

[मूल अंग्रेज़ी गाइड](../../README.md) · [सुरक्षा समस्या की रिपोर्ट करें](../../SECURITY.md) · [प्रोजेक्ट की सूचनाएँ](../../NOTICE.md)
