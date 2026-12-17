import type { Confidence, Location, Severity } from "../../../shared/security.js";

/** A finding from Nullwright's own checks, before it is stored. */
export type CheckFinding = {
  title: string;
  severity: Severity;
  confidence: Confidence;
  category: string;
  description: string;
  evidence: string;
  recommendation: string;
  locations: Location[];
};

const secrets: { name: string; pattern: RegExp; severity: Severity }[] = [
  { name: "Private key", pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/, severity: "critical" },
  { name: "AWS access key ID", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, severity: "high" },
  { name: "GitHub token", pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/, severity: "high" },
  { name: "GitLab token", pattern: /\bglpat-[A-Za-z0-9_-]{20,}\b/, severity: "high" },
  { name: "Slack token", pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/, severity: "high" },
  { name: "Stripe live secret key", pattern: /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}\b/, severity: "critical" },
  { name: "Google API key", pattern: /\bAIza[0-9A-Za-z_-]{35}\b/, severity: "medium" },
  { name: "Anthropic API key", pattern: /\bsk-ant-[A-Za-z0-9_-]{30,}\b/, severity: "high" },
  { name: "OpenAI API key", pattern: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{40,}\b/, severity: "high" },
  { name: "Twilio API key", pattern: /\bSK[0-9a-f]{32}\b/, severity: "medium" },
  { name: "SendGrid API key", pattern: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/, severity: "high" },
  { name: "Hardcoded password in a connection string", pattern: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s:@/'"]+:[^\s@'"$<{]{4,}@/, severity: "high" },
];

/** Shows a secret's shape without its value. */
export function redact(text: string) {
  return text.length <= 8 ? "•".repeat(text.length) : text.slice(0, 4) + "•".repeat(Math.min(12, text.length - 6)) + text.slice(-2);
}

const example = /(example|sample|dummy|placeholder|your[_-]?key|xxxx|test[_-]?key|fake)/i;
const exampleFile = /(^|\/)(test|tests|__tests__|spec|fixtures?|examples?|docs?)\/|\.(md|mdx|rst|txt)$|(^|\/)\.env\.(example|sample|template)$/i;

/** Hardcoded secrets in one file. Values are redacted in what is returned. */
export function secretFindings(path: string, text: string): CheckFinding[] {
  const out: CheckFinding[] = [];
  const lines = text.split("\n");
  const seen = new Set<string>();
  for (let i = 0; i < lines.length && out.length < 10; i++) {
    const line = lines[i]!;
    if (line.length > 4000) continue;
    for (const secret of secrets) {
      const match = secret.pattern.exec(line);
      if (!match || seen.has(secret.name)) continue;
      const placeholder = example.test(line);
      if (placeholder && secret.name !== "Private key") continue;
      seen.add(secret.name);
      const doc = exampleFile.test(path);
      out.push({
        title: secret.name + " committed in " + path,
        severity: doc ? (secret.severity === "critical" ? "medium" : "low") : secret.severity,
        confidence: doc ? "low" : secret.name === "Google API key" ? "medium" : "high",
        category: "CWE-798",
        description: "A value that looks like a " + secret.name.toLowerCase() + " is stored in " + path + ". Anyone who can read this " +
          "file, or its history, can use it." + (doc ? " The file looks like documentation or test data, so it may be a sample." : ""),
        evidence: path + ":" + (i + 1) + "  " + line.trim().replace(match[0], redact(match[0])).slice(0, 300),
        recommendation: "Revoke and rotate the credential, move it to a secret store or an untracked environment file, " +
          "and remove it from the repository history.",
        locations: [{ path, startLine: i + 1, endLine: i + 1 }],
      });
    }
  }
  return out;
}

type Headers = { get(name: string): string | null; getSetCookie?(): string[] };

/** Missing protections in one web response. */
export function headerFindings(url: URL, status: number, headers: Headers, html: string): CheckFinding[] {
  const out: CheckFinding[] = [];
  const at: Location[] = [{ path: url.toString() }];
  const add = (title: string, severity: Severity, category: string, description: string, recommendation: string, evidence: string) =>
    out.push({ title, severity, confidence: "high", category, description, recommendation, evidence, locations: at });
  const local = /^(localhost|127\.|\[::1\])/.test(url.host);
  if (url.protocol === "http:" && !local)
    add("The app is served over plain HTTP", "medium", "CWE-319",
      "Pages and any credentials or cookies sent to " + url.host + " travel unencrypted and can be read or changed on the network.",
      "Serve the app only over HTTPS and redirect HTTP to HTTPS.", "GET " + url + " → " + status);
  const csp = headers.get("content-security-policy") ?? "";
  if (url.protocol === "https:" && !headers.get("strict-transport-security"))
    add("Strict-Transport-Security is missing", "low", "CWE-523",
      "Without HSTS, a browser's first visit can be downgraded to HTTP by someone on the network.",
      "Send Strict-Transport-Security: max-age=31536000; includeSubDomains.", "No Strict-Transport-Security header on " + url);
  if (/html/i.test(headers.get("content-type") ?? "") || /<html/i.test(html)) {
    if (!csp)
      add("Content-Security-Policy is missing", "low", "CWE-1021",
        "Without a CSP, an injected script runs with the page's full privileges, which turns any HTML injection into cross-site scripting.",
        "Send a Content-Security-Policy that limits script sources, for example default-src 'self'; object-src 'none'; base-uri 'self'.",
        "No Content-Security-Policy header on " + url);
    else if (/script-src[^;]*'unsafe-inline'/.test(csp) || (!/script-src/.test(csp) && /default-src[^;]*'unsafe-inline'/.test(csp)))
      add("Content-Security-Policy allows inline scripts", "low", "CWE-1021",
        "The policy allows 'unsafe-inline' scripts, so it does not stop most injected scripts.",
        "Remove 'unsafe-inline' from script-src and use nonces or hashes instead.", "Content-Security-Policy: " + csp.slice(0, 300));
    if (!headers.get("x-frame-options") && !/frame-ancestors/.test(csp))
      add("The page can be framed by other sites", "low", "CWE-1021",
        "Neither X-Frame-Options nor a CSP frame-ancestors directive is set, so other sites can embed the page for clickjacking.",
        "Send Content-Security-Policy: frame-ancestors 'self' (or X-Frame-Options: DENY).", "No framing protection on " + url);
  }
  if ((headers.get("x-content-type-options") ?? "").toLowerCase() !== "nosniff")
    add("X-Content-Type-Options is missing", "info", "CWE-693",
      "Browsers may guess content types, which can turn uploaded files into executable content.",
      "Send X-Content-Type-Options: nosniff.", "No X-Content-Type-Options: nosniff on " + url);
  const versions = ["server", "x-powered-by", "x-aspnet-version"].map(name => [name, headers.get(name) ?? ""] as const)
    .filter(([, value]) => /\d+\.\d+/.test(value));
  if (versions.length)
    add("The server discloses software versions", "info", "CWE-200",
      "Version numbers in response headers help attackers match the server to known vulnerabilities.",
      "Remove version numbers from these headers.", versions.map(([k, v]) => k + ": " + v).join("\n"));
  const cookies = headers.getSetCookie?.() ?? [];
  for (const cookie of cookies.slice(0, 20)) {
    const name = cookie.split("=", 1)[0]!.trim();
    const flags = cookie.toLowerCase();
    const missing = [
      url.protocol === "https:" && !/;\s*secure/.test(flags) ? "Secure" : "",
      !/;\s*httponly/.test(flags) ? "HttpOnly" : "",
      !/;\s*samesite=/.test(flags) ? "SameSite" : "",
    ].filter(Boolean);
    if (!missing.length) continue;
    const session = /(sess|auth|token|sid|jwt|login)/i.test(name);
    add("Cookie " + name + " is missing " + missing.join(", "), session && missing.includes("HttpOnly") ? "medium" : "low", "CWE-1004",
      "The cookie " + name + " is set without " + missing.join(", ") + ". " +
      (missing.includes("HttpOnly") ? "Scripts on the page can read it, so a cross-site scripting bug can steal it. " : "") +
      (missing.includes("Secure") ? "It can be sent over plain HTTP. " : "") +
      (missing.includes("SameSite") ? "It is sent with cross-site requests, which helps cross-site request forgery." : ""),
      "Set the cookie with Secure; HttpOnly; SameSite=Lax (or Strict).", "Set-Cookie: " + name + "=… " +
      cookie.split(";").slice(1).join(";").trim().slice(0, 200));
  }
  return out;
}
