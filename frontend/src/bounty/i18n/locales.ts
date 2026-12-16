// Supported display languages, ordered roughly by number of speakers after English.
export const locales = [
  { code: "en", name: "English", native: "English" },
  { code: "zh-CN", name: "Chinese (Simplified)", native: "简体中文" },
  { code: "zh-TW", name: "Chinese (Traditional)", native: "繁體中文" },
  { code: "hi", name: "Hindi", native: "हिन्दी" },
  { code: "es", name: "Spanish", native: "Español" },
  { code: "fr", name: "French", native: "Français" },
  { code: "ar", name: "Arabic", native: "العربية", dir: "rtl" },
  { code: "bn", name: "Bengali", native: "বাংলা" },
  { code: "pt-BR", name: "Portuguese (Brazil)", native: "Português (Brasil)" },
  { code: "ru", name: "Russian", native: "Русский" },
  { code: "ur", name: "Urdu", native: "اردو", dir: "rtl" },
  { code: "id", name: "Indonesian", native: "Bahasa Indonesia" },
  { code: "de", name: "German", native: "Deutsch" },
  { code: "ja", name: "Japanese", native: "日本語" },
  { code: "ko", name: "Korean", native: "한국어" },
  { code: "tr", name: "Turkish", native: "Türkçe" },
  { code: "vi", name: "Vietnamese", native: "Tiếng Việt" },
  { code: "it", name: "Italian", native: "Italiano" },
] as const satisfies readonly { code: string; name: string; native: string; dir?: "rtl" }[];

export type Locale = (typeof locales)[number]["code"];
export const localeCodes = locales.map(l => l.code) as readonly Locale[];

export function direction(locale: Locale): "ltr" | "rtl" {
  const entry = locales.find(l => l.code === locale);
  return entry && "dir" in entry ? entry.dir : "ltr";
}

/** Pick the best supported locale for a list of BCP 47 tags (e.g. navigator.languages). */
export function matchLocale(preferred: readonly string[]): Locale {
  for (const raw of preferred) {
    const tag = raw.trim();
    if (!tag) continue;
    const lower = tag.toLowerCase();
    const exact = localeCodes.find(code => code.toLowerCase() === lower);
    if (exact) return exact;
    const [language, ...rest] = lower.split("-");
    if (language === "zh") {
      // Traditional script for Hant, Taiwan, Hong Kong and Macau; Simplified otherwise.
      return rest.some(part => ["hant", "tw", "hk", "mo"].includes(part)) ? "zh-TW" : "zh-CN";
    }
    if (language === "pt") return "pt-BR";
    if (language === "in") return "id"; // legacy Indonesian tag
    const base = localeCodes.find(code => code.split("-")[0] === language);
    if (base) return base;
  }
  return "en";
}
