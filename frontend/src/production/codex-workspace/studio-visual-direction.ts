export type DirectionCategory = "framing" | "movement" | "lighting" | "look" | "focus";
export type DirectionSelection = Partial<Record<DirectionCategory, string>>;

export interface DirectionOption {
  id: string;
  category: DirectionCategory;
  label: string;
  description: string;
  instruction: string;
  videoOnly?: boolean;
  colors?: readonly string[];
}

export const DIRECTION_CATEGORIES: readonly { id: DirectionCategory; label: string; description: string }[] = [
  { id: "framing", label: "Framing", description: "Decide where the viewer stands and what fills the frame." },
  { id: "movement", label: "Movement", description: "Describe how the camera moves through the shot." },
  { id: "lighting", label: "Lighting", description: "Shape the subject and set the atmosphere." },
  { id: "look", label: "Color & look", description: "Give the shot a consistent palette and texture." },
  { id: "focus", label: "Focus", description: "Guide attention through depth and detail." },
];

export const DIRECTION_OPTIONS: readonly DirectionOption[] = [
  { id: "wide", category: "framing", label: "Wide establishing", description: "Show the subject in its environment.", instruction: "Use a wide establishing shot, with the subject clearly situated in its environment." },
  { id: "medium", category: "framing", label: "Medium, eye level", description: "A natural, balanced view of the subject.", instruction: "Use a balanced medium shot at the subject’s eye level." },
  { id: "close", category: "framing", label: "Detail close-up", description: "Bring texture and small details forward.", instruction: "Use a close-up composition that emphasizes the subject’s texture and fine details." },
  { id: "low", category: "framing", label: "Low angle", description: "Give the subject presence and scale.", instruction: "Frame the subject from a low angle to emphasize presence and scale." },
  { id: "static", category: "movement", label: "Locked camera", description: "Keep the framing completely steady.", instruction: "Keep the camera locked in place, with no pan, zoom, or handheld movement.", videoOnly: true },
  { id: "dolly", category: "movement", label: "Slow dolly in", description: "Move gently toward the subject.", instruction: "Move the camera slowly forward toward the subject in a smooth dolly-in shot.", videoOnly: true },
  { id: "tracking", category: "movement", label: "Tracking shot", description: "Travel alongside a moving subject.", instruction: "Track smoothly alongside the moving subject, maintaining a consistent distance.", videoOnly: true },
  { id: "orbit", category: "movement", label: "Gentle orbit", description: "Reveal the subject from another angle.", instruction: "Move the camera in a slow, gentle arc around the subject, keeping it centered.", videoOnly: true },
  { id: "handheld", category: "movement", label: "Subtle handheld", description: "Add a restrained, observational feel.", instruction: "Use subtle, controlled handheld camera movement with a natural observational feel.", videoOnly: true },
  { id: "soft", category: "lighting", label: "Soft studio", description: "Even, diffused light and gentle shadows.", instruction: "Light the subject with a large, soft studio source and gentle, diffused shadows." },
  { id: "golden", category: "lighting", label: "Golden hour", description: "Low, warm light with long shadows.", instruction: "Use warm, low golden-hour sunlight with long, soft shadows." },
  { id: "rim", category: "lighting", label: "Dramatic rim", description: "Separate the silhouette from a dark scene.", instruction: "Use a strong rim light to separate the subject’s silhouette from a darker background." },
  { id: "window", category: "lighting", label: "Window light", description: "Directional daylight with natural falloff.", instruction: "Use soft directional daylight from a nearby window, with natural falloff across the subject." },
  { id: "natural", category: "look", label: "Natural color", description: "True colors, balanced contrast.", instruction: "Keep colors natural and true to the subject, with balanced contrast and clean detail.", colors: ["#504b43", "#a2a18c", "#d1c9b7", "#747e72"] },
  { id: "film", category: "look", label: "35mm warmth", description: "Fine grain, muted warmth, soft highlights.", instruction: "Use a 35mm film-inspired look with fine grain, muted warm colors, and soft highlight roll-off.", colors: ["#403b32", "#9c7152", "#c4aa82", "#e0d4b9"] },
  { id: "cool", category: "look", label: "Cool & restrained", description: "Muted blue-gray tones and calm contrast.", instruction: "Use a restrained blue-gray palette, muted saturation, and calm, controlled contrast.", colors: ["#29343d", "#586b75", "#8b9eaa", "#c9d0d1"] },
  { id: "mono", category: "look", label: "Monochrome", description: "Black and white with rich tonal detail.", instruction: "Use black-and-white tones with rich tonal separation and preserved highlight detail.", colors: ["#242424", "#666666", "#a1a1a1", "#dedede"] },
  { id: "shallow", category: "focus", label: "Shallow depth", description: "A crisp subject against soft surroundings.", instruction: "Keep the main subject sharply focused with a shallow depth of field and softly blurred surroundings." },
  { id: "deep", category: "focus", label: "Deep focus", description: "Keep foreground and background readable.", instruction: "Use deep focus so both the foreground subject and background remain clearly readable." },
  { id: "rack", category: "focus", label: "Rack focus", description: "Shift attention from near to far.", instruction: "Start focused on a foreground detail, then smoothly rack focus to the main subject farther back.", videoOnly: true },
];

const DIRECTION_HEADING = "Visual direction:\n";

function directionLines(selection: DirectionSelection): string[] {
  return DIRECTION_CATEGORIES.flatMap(category => {
    const option = DIRECTION_OPTIONS.find(candidate => candidate.category === category.id && candidate.id === selection[category.id]);
    return option ? [`${category.label}: ${option.instruction}`] : [];
  });
}

/** Only recognize a complete suffix emitted by this composer; arbitrary prose stays untouched. */
export function readVisualDirection(prompt: string): { basePrompt: string; selection: DirectionSelection } {
  const scenePlan = readStudioShotPlan(prompt);
  if (scenePlan.shots.length) {
    const direction = readVisualDirection(scenePlan.basePrompt);
    return { basePrompt: composeStudioShotPlan(direction.basePrompt, scenePlan.shots, scenePlan.duration!, Number.MAX_SAFE_INTEGER).prompt, selection: direction.selection };
  }
  const separatorAt = prompt.lastIndexOf(`\n\n${DIRECTION_HEADING}`);
  const start = separatorAt >= 0 ? separatorAt : prompt.startsWith(DIRECTION_HEADING) ? 0 : -1;
  if (start < 0) return { basePrompt: prompt, selection: {} };
  const body = prompt.slice(start + (separatorAt >= 0 ? 2 : 0) + DIRECTION_HEADING.length);
  const selection: DirectionSelection = {};
  for (const line of body.split("\n")) {
    const option = DIRECTION_OPTIONS.find(candidate => {
      const category = DIRECTION_CATEGORIES.find(item => item.id === candidate.category);
      return line === `${category?.label}: ${candidate.instruction}`;
    });
    if (!option || selection[option.category]) return { basePrompt: prompt, selection: {} };
    selection[option.category] = option.id;
  }
  if (directionLines(selection).join("\n") !== body) return { basePrompt: prompt, selection: {} };
  return { basePrompt: prompt.slice(0, start), selection };
}

export function selectionForFamily(selection: DirectionSelection, family: string): DirectionSelection {
  return Object.fromEntries(Object.entries(selection).filter(([category, id]) => DIRECTION_OPTIONS.some(option => option.category === category && option.id === id && (!option.videoOnly || family === "video"))));
}

export function composeVisualDirection(prompt: string, selection: DirectionSelection, limit: number): { prompt: string; direction: string; length: number; remaining: number; withinLimit: boolean } {
  const scenePlan = readStudioShotPlan(prompt);
  if (scenePlan.shots.length) {
    const composed = composeVisualDirection(scenePlan.basePrompt, selection, limit);
    const nextPrompt = composeStudioShotPlan(composed.prompt, scenePlan.shots, scenePlan.duration!, limit).prompt;
    return { prompt: nextPrompt, direction: composed.direction, length: nextPrompt.length, remaining: limit - nextPrompt.length, withinLimit: nextPrompt.length <= limit };
  }
  const { basePrompt } = readVisualDirection(prompt);
  const lines = directionLines(selection);
  const direction = lines.join("\n");
  const nextPrompt = lines.length ? `${basePrompt}${basePrompt.length ? "\n\n" : ""}${DIRECTION_HEADING}${direction}` : basePrompt;
  return { prompt: nextPrompt, direction, length: nextPrompt.length, remaining: limit - nextPrompt.length, withinLimit: nextPrompt.length <= limit };
}

export interface StudioShot { id: string; seconds: number; direction: string }
export const MAX_STUDIO_SHOTS = 6;

/** Only read the complete, ordered suffix written by the scene planner. */
export function readStudioShotPlan(prompt: string): { basePrompt: string; shots: StudioShot[]; duration: number | null } {
  const match = /(?:^|\n\n)Scene plan \((\d+) seconds\):\n([^]*?)$/.exec(prompt);
  if (!match) return { basePrompt: prompt, shots: [], duration: null };
  const duration = Number(match[1]);
  const lines = match[2].split("\n");
  const shots: StudioShot[] = [];
  let cursor = 0;
  if (lines.length > MAX_STUDIO_SHOTS) return { basePrompt: prompt, shots: [], duration: null };
  for (const [index, line] of lines.entries()) {
    const shot = /^Shot (\d+) \[(\d+)–(\d+)s\]: (.+)$/.exec(line);
    if (!shot || Number(shot[1]) !== index + 1 || Number(shot[2]) !== cursor || Number(shot[3]) <= cursor || !shot[4].trim()) return { basePrompt: prompt, shots: [], duration: null };
    shots.push({ id: `shot-${index + 1}`, seconds: Number(shot[3]) - cursor, direction: shot[4] });
    cursor = Number(shot[3]);
  }
  if (!shots.length || cursor !== duration || duration > 600) return { basePrompt: prompt, shots: [], duration: null };
  return { basePrompt: prompt.slice(0, match.index), shots, duration };
}

export function balanceStudioShots(shots: readonly StudioShot[], duration: number): StudioShot[] {
  if (!shots.length || !Number.isInteger(duration) || duration < shots.length) return [...shots];
  const each = Math.floor(duration / shots.length), remainder = duration % shots.length;
  return shots.map((shot, index) => ({ ...shot, seconds: each + (index < remainder ? 1 : 0) }));
}

export function composeStudioShotPlan(basePrompt: string, shots: readonly StudioShot[], duration: number, limit: number) {
  const errors: string[] = [];
  if (!Number.isInteger(duration) || duration < 1 || duration > 600) errors.push("Choose a video duration before planning scenes.");
  if (!shots.length || shots.length > MAX_STUDIO_SHOTS) errors.push(`Plan between 1 and ${MAX_STUDIO_SHOTS} scenes.`);
  if (shots.some(shot => !Number.isInteger(shot.seconds) || shot.seconds < 1)) errors.push("Each scene needs at least one whole second.");
  const total = shots.reduce((sum, shot) => sum + (Number.isFinite(shot.seconds) ? shot.seconds : 0), 0);
  if (total !== duration) errors.push(`Your scenes use ${total}s of ${duration}s. Adjust the timings or balance them evenly.`);
  if (shots.some(shot => !shot.direction.trim())) errors.push("Describe what happens in every scene.");
  let cursor = 0;
  const lines = shots.map((shot, index) => {
    const start = cursor; cursor += shot.seconds;
    return `Shot ${index + 1} [${start}–${cursor}s]: ${shot.direction.replace(/\s+/g, " ").trim()}`;
  });
  const prompt = `${basePrompt}${basePrompt ? "\n\n" : ""}Scene plan (${duration} seconds):\n${lines.join("\n")}`;
  if (prompt.length > limit) errors.push(`The complete prompt is ${prompt.length - limit} characters over the model’s limit. Shorten the brief or scene descriptions.`);
  return { prompt, errors, total };
}
