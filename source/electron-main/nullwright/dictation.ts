import { execFile, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

// One composer per window. Only its validated PCM crosses the preload boundary.
export function createDictation(dist: string) {
  // execFile must launch the signed helper outside Electron's ASAR archive.
  const executable = join(dist.replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2"), "electron-main", "nullwright-dictation");
  const available = process.platform === "darwin" && existsSync(executable);
  let active: ChildProcess | undefined;

  function cancel() {
    active?.kill();
    active = undefined;
  }

  function transcribe(samples: Int16Array, language?: string) {
    if (!available) throw new Error("On-device dictation requires macOS 26 and the speech helper.");
    if (!(samples instanceof Int16Array) || !samples.length || samples.length > 16000 * 305 ||
        (language !== undefined && (typeof language !== "string" || !/^[a-z]{2}$/.test(language)))) {
      throw new Error("Invalid dictation audio or language.");
    }
    if (active) throw new Error("Another transcription is in progress.");
    return new Promise<{ text: string }>((resolve, reject) => {
      const child = execFile(executable, language ? [language] : [], { timeout: 120_000, maxBuffer: 256 * 1024 },
        (error, output) => {
          if (active === child) active = undefined;
          if (error) {
            const reason = error.code === 2 ? "On-device speech recognition is unavailable on this Mac."
              : error.code === 3 ? "Choose a supported dictation language in Voice settings."
              : error.code === 5 ? "The speech model could not be installed. Check your connection and try again."
              : error.killed ? "Transcription stopped. Try a shorter recording."
              : "This Mac could not transcribe the recording. Please try again.";
            reject(new Error(reason));
          } else if (!output.trim()) reject(new Error("No speech detected. Check your microphone and try again."));
          else resolve({ text: output.trim() });
        });
      active = child;
      // A helper that exits early reports the reason through its exit status.
      child.stdin?.on("error", () => child.stdin?.destroy());
      child.stdin?.end(Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength));
    });
  }
  function languages() {
    if (!available) return Promise.resolve([]);
    return new Promise<string[]>((resolve, reject) => {
      execFile(executable, ["--languages"], { timeout: 10000 }, (error, output) => {
        if (error) reject(new Error("Could not load dictation languages."));
        else resolve(output.trim().split(" "));
      });
    });
  }
  return { available, transcribe, cancel, languages };
}
