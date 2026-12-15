/** Short synthesized cues avoid bundling platform-owned audio assets. */
export async function playDictationCue(kind: "start" | "stop"): Promise<void> {
  const AudioContextConstructor = (globalThis as typeof globalThis & { AudioContext?: typeof AudioContext }).AudioContext;
  if (AudioContextConstructor == null) return;
  let context: AudioContext | undefined;
  try {
    context = new AudioContextConstructor();
    if (context.state === "suspended") {
      await Promise.race([context.resume(), new Promise<void>((resolve) => setTimeout(resolve, 200))]);
      if (context.state === "suspended") return;
    }
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    const start = context.currentTime;
    oscillator.frequency.setValueAtTime(kind === "start" ? 660 : 880, start);
    oscillator.frequency.setValueAtTime(kind === "start" ? 880 : 660, start + 0.065);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.045, start + 0.01);
    gain.gain.setValueAtTime(0.045, start + 0.11);
    gain.gain.linearRampToValueAtTime(0, start + 0.14);
    oscillator.connect(gain);
    gain.connect(context.destination);
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 350);
      oscillator.onended = () => { clearTimeout(timer); resolve(); };
      oscillator.start(start);
      oscillator.stop(start + 0.15);
    });
  } catch {
    // An unavailable audio output must not prevent microphone recording.
  } finally {
    if (context != null) await context.close().catch(() => undefined);
  }
}
