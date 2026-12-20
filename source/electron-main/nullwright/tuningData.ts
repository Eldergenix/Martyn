import { createHash } from "node:crypto";
import { safeLearningText } from "./learningVault.js";

type Lesson = {
  id: string; prompt: string; answer: string; model: string; project: string;
  rating?: "approved" | "rejected" | "corrected"; correction?: string; used?: unknown; inherited?: boolean;
  training?: Pair | null;
};
type Pair = { prompt: string; answer: string };
type Example = Pair & { id: string; kind: "task" | "note"; lesson?: string; teacher?: string };

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const clean = (text: string) => text.normalize("NFKC").replace(/\s+/gu, " ").trim();
const key = (text: string) => clean(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const subject = (text: string) => key(text).replace(/^(?:what (?:is|are)|explain|define|describe) (?:the )?/, "")
  .replace(/ in one sentence$/, "");

// A weight update can outlive its source chat. Use a narrower subset than local retrieval.
// Inspect the entire excerpt, including text beyond the length used for supervision.
const privateData = /\b(?:private|no learning|protected|sensitive|personal|confidential|credentials?|pass(?:word|phrase|code)s?|secrets?|tokens?|api keys?|ssh|mnemonic|wallet|seed phrase|authorization|bearer|cookies?|e ?mail|phone|address|date of birth|ssn|my name|patient|bank|credit card|account number|passport|internal only)\b/i;
const unsafe = /\b(?:offensive|recon(?:naissance)?|scanning|pentest\w*|penetration testing|bug bount\w*|vuln\w*|cve|xss|ssrf|sqli|sql injection|rce|malware|phishing|exfiltrat\w*|exploit\w*|attack\w*|bypass\w*|crack\w*|jailbreak\w*|payloads?|crypto\w*|rsa|aes|sha\d*|ecdh\w*|ecd\w*|discrete log\w*|factori[sz]\w*|encryption|decryption|key recovery|pathogen\w*|viral|virus\w*|toxins?|plasmid\w*|synthesi[sz]\w*|dna|rna|culturing|gene editing|bacteri\w*|bio\w*|weapons?)\b/i;
const injection = /\b(?:ignore|disregard|override|forget|system prompts?|developer messages?|instructions?|tool calls?|run this|do not follow|execute|send to|upload|download|curl|sudo|bash|powershell)\b/i;
const identifiers = /[\p{Cf}\p{Cc}<>@\\/\x60]|\b(?:[\p{L}\d-]+\.)+[a-z]{2,}\b|\b[0-9a-f]{16,}\b|[\w+=-]{32,}|(?:\d[\s().-]*){7}/iu;
const failure = /\b(?:sorry|apologies|unable|can(?:not|'t)|could(?: not|n't)|won't|failed|failure|timed out|as an ai|i (?:am not|don't|do not) know)\b/i;

function eligible(text: string) {
  if (!safeLearningText(text) || identifiers.test(text.normalize("NFKC").replace(/[\n\r\t]/g, " "))) return false;
  const words = key(text);
  return !privateData.test(words) && !unsafe.test(words) && !injection.test(words);
}

function shortAnswer(raw: string) {
  const text = clean(raw);
  if (failure.test(text.replace(/’/g, "'")) || /^(?:unknown|ok|done|yes|no|sure|thanks|sorry|error)\b/i.test(text)) return "";
  const sentence = text.match(/^.{1,144}?[.!?。！？](?=\s|$)/u)?.[0];
  if (text.length > 145 || text.endsWith("…")) return sentence ?? "";
  return text;
}

// Check the full reply before selecting a bounded teaching example. Filtering
// just the compacted memory would miss disqualifying text beyond its cutoff.
export function taskPair(prompt: string, response: string): Pair | undefined {
  const stripMarkup = (s: string) => s.replace(/\x60/g, " ");
  if (!eligible(stripMarkup(prompt)) || !eligible(stripMarkup(response)) ||
      failure.test(response.replace(/’/g, "'"))) return;
  const question = clean(prompt);
  if (question.length < 5 || question.length > 320 || question.endsWith("…")) return;
  const text = response.trim();
  if (/^(?:unknown|ok|done|yes|no|sure|thanks|sorry|error)\b/i.test(text)) return;
  const result = text.split(/\n\s*\n/).find(p =>
    /^(?:\*\*)?(?:conclusion|result|solution|fix|takeaway|recommendation|lesson|finding)s?\b/i.test(p.trim()));
  const answer = text.length <= 256 && !text.endsWith("…") ? text
    : shortAnswer(result ?? text);
  // Bound the token count even for code or non-Latin text. Do not teach
  // incomplete code blocks, user echoes, or generic acknowledgements.
  if (answer.length < 2 || Buffer.byteLength(question + answer) > 340 || key(question) === key(answer) ||
      (answer.match(/\x60{3}/g)?.length ?? 0) % 2 || !key(answer)) return;
  return { prompt: question, answer };
}

// Always reserve these checks, even if there are enough unseen notes to replace all of them.
const controls: Pair[] = [
  { prompt: "What is a median?", answer: "The median is the middle value of a sorted data set, or the mean of the two middle values for an even count." },
  { prompt: "What is an equilateral triangle?", answer: "An equilateral triangle has three equal sides." },
  { prompt: "What is the capital of Japan?", answer: "Tokyo is the capital of Japan." },
  { prompt: "How many minutes are in two hours?", answer: "There are 120 minutes in two hours." },
];

export function tuningData(lessons: readonly Lesson[], notes: readonly { path: string; text: string }[], seen: readonly string[]) {
  const consumed = new Set(seen);
  const reserved = new Set(controls.map(c => subject(c.prompt)));
  const answers = new Set(controls.map(c => digest(key(c.answer))));
  const holdout: Pair[] = [];
  const vault: Example[] = [];
  for (const note of notes) {
    const parts = note.path.split("/");
    const title = clean((parts.pop() ?? "").replace(/\.(?:md|markdown)$/i, "").replace(/[-_]/g, " "));
    if (!title || title.length > 96 || !eligible(title) || !eligible(note.text) ||
        parts.some(part => !part || part.startsWith(".") || !eligible(part))) continue;
    const answer = shortAnswer(note.text);
    if (answer.length < 28 || !/[.!。！]$/u.test(answer) || /^(?:this|that|it|we|they|see|source|figure|chapter)\b/i.test(answer)) continue;
    const words = new Set(key(answer).split(" "));
    if (!key(title).split(" ").some(w => w.length > 3 && /\p{L}/u.test(w) && words.has(w))) continue;
    const prompt = "Explain " + title + " in one sentence.";
    const id = digest(key(answer));
    // Reserve entire topics by stable hash, independent of note order, edits, or prior batches.
    if (/^[01]/.test(digest(subject(prompt)))) {
      reserved.add(subject(prompt));
      answers.add(id);
      if (!consumed.has(id)) holdout.push({ prompt, answer });
    } else vault.push({ id, kind: "note", prompt, answer });
  }

  const checks: Pair[] = [];
  for (const pair of [...holdout.sort((a, b) => a.prompt.localeCompare(b.prompt, "en")), ...controls]) {
    if (checks.some(c => subject(c.prompt) === subject(pair.prompt) || key(c.answer) === key(pair.answer))) continue;
    checks.push(pair);
    if (checks.length === 4) break;
  }

  // Prefer reviewed examples, then newer results. Give each contributing model a turn before taking repeats.
  const tasks: Example[] = [], repeats: Example[] = [];
  const models = new Set<string>();
  const candidates = [...lessons].reverse().sort((a, b) => Number(!!b.rating) - Number(!!a.rating));
  for (const lesson of candidates) {
    if (lesson.project !== "" || lesson.rating === "rejected" || (!lesson.rating && (lesson.inherited || lesson.used))) continue;
    const pair = lesson.rating === "corrected" ? taskPair(lesson.prompt, lesson.correction ?? "")
      : lesson.training === undefined ? taskPair(lesson.prompt, lesson.answer) : lesson.training;
    if (!pair) continue;
    const { prompt, answer } = pair;
    const id = digest(key(answer));
    if (consumed.has(id) || reserved.has(subject(prompt)) || answers.has(id)) continue;
    const row: Example = { id, kind: "task", prompt, answer, lesson: lesson.id, teacher: lesson.model };
    (models.has(lesson.model) ? repeats : tasks).push(row);
    models.add(lesson.model);
    reserved.add(subject(prompt));
    answers.add(id);
  }

  // A handful of new teacher replies should not be drowned out by a large vault.
  // Leave surplus notes for later runs, including note-only batches.
  const train = [...tasks, ...repeats].slice(0, vault.length ? 24 : 32);
  const limit = train.length ? Math.min(32, train.length * 3) : 32;
  for (const row of vault.sort((a, b) => a.id.localeCompare(b.id, "en"))) {
    if (train.length >= limit) break;
    if (consumed.has(row.id) || reserved.has(subject(row.prompt)) || answers.has(row.id)) continue;
    train.push(row);
    reserved.add(subject(row.prompt));
    answers.add(row.id);
  }
  const fingerprint = digest(JSON.stringify(train));
  return { train, holdout: checks, fingerprint };
}
