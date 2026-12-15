// Installed Codex ansi-block p/c/g: data-only text presentation. The clipboard
// and runtime retain their original source; this is not a terminal emulator.
const COLORS = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"] as const;
type BasicColor = typeof COLORS[number];
export type TerminalAnsiColor = BasicColor | `bright-${BasicColor}` | "extended";
export type TerminalAnsiDecoration = "bold" | "dim" | "italic" | "underline" | "blink" | "reverse" | "hidden" | "strikethrough";

export interface TerminalAnsiRun {
  text: string;
  foreground: TerminalAnsiColor | null;
  background: TerminalAnsiColor | null;
  decoration: TerminalAnsiDecoration | null;
}

const CSI = /\x1b\[[\d;]*[A-Za-z]/g;
const SGR = /\x1b\[[\d;]*m/g;
const CSI_OR_UNIT = /\x1b\[[\d;]*[A-Za-z]|./g;
const ERASE_SUFFIX = /\x1b\[(?:0|2)?K/;

/** Native backspace cleanup removes a preceding UTF-16 unit without crossing LF. */
function removeBackspaces(source: string): string {
  if (!source.includes("\b")) return source;
  const units: string[] = [];
  for (let index = 0; index < source.length; index += 1) {
    const unit = source[index]!;
    if (unit === "\b" && units.length > 0 && units[units.length - 1] !== "\n") units.pop();
    else units.push(unit);
  }
  return units.join("");
}

function overwriteRow(prior: string, replacement: string): string {
  const width = replacement.replace(CSI, "").length;
  const carriedStyle = prior.match(SGR)?.join("") ?? "";
  let column = 0;
  const suffix = ERASE_SUFFIX.test(replacement) ? "" : prior.replace(CSI_OR_UNIT, value => value.startsWith("\x1b") || column++ >= width ? value : "");
  const restore = suffix.length > 0 && replacement.match(SGR) != null ? "\x1b[0m" : "";
  return `${carriedStyle}${replacement}${restore}${suffix}`;
}

export function terminalDisplaySource(source: string): string {
  const cleaned = removeBackspaces(source);
  if (!cleaned.includes("\r")) return cleaned;
  return cleaned.replace(/\r+\n/g, "\n").split("\n").map(line => {
    const pieces = line.split(/(\r+)/);
    let row = pieces[0] ?? "";
    for (let index = 1; index < pieces.length; index += 2) {
      const replacement = pieces[index + 1] ?? "";
      row = replacement.length > 0 ? overwriteRow(row, replacement) : row + pieces[index];
    }
    return row;
  }).join("\n");
}

function paletteColor(index: number): TerminalAnsiColor {
  return index < 8 ? COLORS[index]! : index < 16 ? `bright-${COLORS[index - 8]!}` : "extended";
}

const ADD_DECORATION: Readonly<Record<number, TerminalAnsiDecoration>> = {
  1: "bold", 2: "dim", 3: "italic", 4: "underline", 5: "blink", 7: "reverse", 8: "hidden", 9: "strikethrough"
};
const REMOVE_DECORATION: Readonly<Record<number, readonly TerminalAnsiDecoration[]>> = {
  21: ["bold"], 22: ["bold", "dim"], 23: ["italic"], 24: ["underline"], 25: ["blink"], 27: ["reverse"], 28: ["hidden"], 29: ["strikethrough"]
};

/** Match the shipped safe React leaf, including its last-decoration presentation. */
export function terminalAnsiRuns(source: string): TerminalAnsiRun[] {
  const chunks = terminalDisplaySource(source).split("\x1b[");
  const result: TerminalAnsiRun[] = [];
  let foreground: TerminalAnsiColor | null = null;
  let background: TerminalAnsiColor | null = null;
  let decorations: TerminalAnsiDecoration[] = [];
  const append = (text: string, styled = false) => {
    if (text.length === 0) return;
    let fg = styled ? foreground : null;
    let bg = styled ? background : null;
    if (styled) for (const decoration of decorations) if (decoration === "reverse") {
      const previous = fg ?? "white";
      fg = bg ?? "black";
      bg = previous;
    }
    result.push({ text, foreground: fg, background: bg, decoration: styled ? decorations.at(-1) ?? null : null });
  };
  append(chunks[0] ?? "");
  for (const chunk of chunks.slice(1)) {
    const match = chunk.match(/^([!\x3c-\x3f]*)([\d;]*)([\x20-\x2c]*[\x40-\x7e])([\s\S]*)/m);
    // Partial CSI tails retain their neutral visible suffix; each new render
    // reparses the whole supplied source, without adding protocol buffering.
    if (match == null) { append(chunk); continue; }
    if (match[1] !== "" || match[3] !== "m") { append(match[4] ?? ""); continue; }
    const parameters = (match[2] ?? "").split(";");
    for (let index = 0; index < parameters.length; index += 1) {
      const value = Number.parseInt(parameters[index]!, 10);
      if (Number.isNaN(value) || value === 0) { foreground = null; background = null; decorations = []; }
      else if (ADD_DECORATION[value] != null) decorations.push(ADD_DECORATION[value]!);
      else if (REMOVE_DECORATION[value] != null) for (const decoration of REMOVE_DECORATION[value]!) {
        const activeIndex = decorations.indexOf(decoration);
        if (activeIndex >= 0) decorations.splice(activeIndex, 1);
      }
      else if (value === 39) foreground = null;
      else if (value === 49) background = null;
      else if (value >= 30 && value <= 37) foreground = COLORS[value - 30]!;
      else if (value >= 90 && value <= 97) foreground = `bright-${COLORS[value - 90]!}`;
      else if (value >= 40 && value <= 47) background = COLORS[value - 40]!;
      else if (value >= 100 && value <= 107) background = `bright-${COLORS[value - 100]!}`;
      else if ((value === 38 || value === 48) && index + 1 < parameters.length) {
        const mode = parameters[++index];
        let color: TerminalAnsiColor | undefined;
        if (mode === "5" && index + 1 < parameters.length) {
          const palette = Number.parseInt(parameters[++index]!, 10);
          if (palette >= 0 && palette <= 255) color = paletteColor(palette);
        } else if (mode === "2" && index + 3 < parameters.length) {
          const channels = parameters.slice(index + 1, index + 4).map(value => Number.parseInt(value, 10));
          index += 3;
          if (channels.every(value => value >= 0 && value <= 255)) color = "extended";
        }
        // The native React leaf has no indexed >=16 / truecolor styles. Their
        // presence still replaces a previous color and participates in reverse.
        if (color != null) { if (value === 38) foreground = color; else background = color; }
      }
    }
    append(match[4] ?? "", true);
  }
  return result;
}
