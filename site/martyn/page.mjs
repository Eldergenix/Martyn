import { header, footer, route } from "./shared.mjs";
import { homepage } from "./home.mjs";
import { pages, extra } from "./pages.mjs";
const domain = "https://martyn-ai.com";
const jsonLd = (data) => `<script type="application/ld+json">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script>`;
const software = (description) =>
  jsonLd({
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Martyn AI",
    url: domain + "/",
    description: plain(description),
    applicationCategory: "SecurityApplication",
    operatingSystem: "macOS, Windows, Linux",
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    featureList: [
      "AI penetration testing with ARTEX",
      "Deploy Hugging Face models to Inference Endpoints",
      "Automated LoRA fine-tuning on verified tasks",
      "NotHoly, Abliteration, Lysios and Hinoki model providers",
      "OBLITERATUS refusal removal for open-weight models",
    ],
  });
const plain = (text) =>
  text.replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
const faqPage = (questions) =>
  jsonLd({
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: questions.map(([name, text]) => ({
      "@type": "Question",
      name: plain(name),
      acceptedAnswer: { "@type": "Answer", text: plain(text) },
    })),
  });

export function* documents(t, code, native, dir, locales, mark) {
  const root = route(code);
  const entries = [[root, t.title, t.description, homepage(t, code, native)]];
  if (code === "en") for (const [slug, ...entry] of pages(t)) entries.push(["/" + slug + "/", ...entry]);

  for (const [path, title, description, body] of entries) {
    const titleText = path === root || title.endsWith("Martyn AI") ? title : title + " · Martyn AI";
    const landing = path === root;
    yield [
      path.slice(1) + "index.html",
      `<!doctype html>
<html lang="${code}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${titleText}</title>
<meta name="description" content="${description}">
<meta name="robots" content="index, follow, max-image-preview:large">
<meta name="theme-color" content="#000">
<link rel="canonical" href="${domain}${path}">
${
  path === root
    ? `<link rel="alternate" hreflang="x-default" href="${domain}/">
${locales.map((l) => `<link rel="alternate" hreflang="${l.code}" href="${domain}${route(l.code)}">`).join("\n")}`
    : ""
}
<link rel="icon" href="/nullwright/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/nullwright/apple-touch-icon.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Martyn AI">
<meta property="og:title" content="${titleText}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${domain}${path}">
<meta property="og:image" content="${domain}/tour-cover.png">
<meta property="og:image:alt" content="Martyn AI desktop workspace">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${titleText}">
<meta name="twitter:description" content="${description}">
${landing && code === "en" ? software(description) : ""}${path === "/faq/" ? faqPage([...t.questions, ...extra]) : ""}
<link rel="preload" as="font" href="/martyn/inter.woff2" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/martyn/style.css">
<script defer src="/martyn/site.js"></script>
<script defer src="/martyn/motion.js"></script>
${landing ? '<link rel="stylesheet" href="/martyn/demos.css"><script defer src="/martyn/demos.js"></script>' : ""}
${code === "en" ? '<link rel="stylesheet" href="/martyn/notes.css"><script defer src="/martyn/notes.js"></script>' : ""}
</head>
<body id="top" class="${path === root ? "home" : "inner"}${code === "en" ? "" : " translated"}">
${mark}${header(t, code, locales)}
<main id="main">${body}</main>
${footer(t, code, locales)}
</body></html>`,
    ];
  }
}
