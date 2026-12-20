import type { LearningTask, LearningStatus } from "../../../../source/shared/learning";
import { parseWakePrompt } from "../../../../source/shared/monitors";
import { chatProviders, type NullwrightBridge } from "../../../../source/shared/nullwright";
import type { Thread, Turn } from "./history";

// Never copy a monitor target, instructions, arbitrary page text or the model's
// commentary. Only retain a single closed-vocabulary change confirmed by both
// sides of the diff and by the teacher's before/after fields, in that order.
const serviceStatus = /^(api|database|cache|storage|search|website|dashboard|payments|notifications|cdn|queue|worker): (operational|degraded performance|partial outage|major outage|under maintenance)$/i;

function confirmedChange(prompt: string, response: string) {
  const wake = parseWakePrompt(prompt);
  if (!wake || wake.kind !== "url") return;
  const diff = /^Added:\n\+ (.+)\n\nRemoved:\n- (.+)$/.exec(wake.summary);
  if (!diff) return;
  const added = serviceStatus.exec(diff[1]!);
  const removed = serviceStatus.exec(diff[2]!);
  if (!added || !removed || added[1] !== removed[1]) return;
  const name = added[1]!, before = removed[2]!.toLowerCase(), after = added[2]!.toLowerCase();
  if (before === after) return;
  const text = response.replace(/\*\*/g, "").toLowerCase().split("\n").map(s => s.trim()).join("\n");
  const table = text.split("\n").map(s => s.split("|").slice(1,-1).map(cell => cell.trim()).join("|"));
  const fields = name.toLowerCase() + " changed status.\n\n- before: " + before + "\n- now: " + after;
  if (text !== fields && !text.startsWith(fields + "\n") &&
    !table.some((row, i) => row === "service|previous|now" && table[i + 2] === [name.toLowerCase(), before, after].join("|"))) return;
  return {
    prompt: "Which service changed status? Added: " + name + ": " + after + ". Removed: " + name + ": " + before + ".",
    answer: name + " changed from " + before + " to " + after + ".", transition: true as const,
  };
}

export function completedTask(thread: Thread, turn: Turn): LearningTask | undefined {
  if (thread.cleanSlate || turn.learnable === false || turn.inherited || turn.interrupted ||
      turn.journal?.sourcesOnly || turn.kind === "Plan" || !chatProviders.includes(turn.provider) ||
      !(turn.status === "answered" || turn.status === "verified") || !turn.response?.trim()) return;
  const pair = turn.prompt.startsWith("Monitor alert:") ? confirmedChange(turn.prompt, turn.response)
    : { prompt: turn.prompt, answer: turn.response };
  if (!pair || pair.prompt.length > 128000 || pair.answer.length > 128000) return;
  const contributors = turn.records?.filter(r => r.phase === "Opinion").map(r => ({ model: r.model, answer: r.text }))
    ?? turn.swarm?.replies.slice(0, 8).map(r => ({ model: turn.swarm!.worker, answer: r.text }));
  return {
    id: turn.id, thread: thread.id, project: thread.projectId, ...pair,
    model: turn.kind === "Council" ? turn.records?.[0]?.model ?? turn.model : turn.provider + " · " + turn.model,
    ...(contributors && { contributors }),
  };
}

// Only turns that predate the learning flag. A flagged turn may have been
// forgotten, rejected or delivered while learning was paused. Never replay it.
export async function importHistory(bridge: Pick<NullwrightBridge, "learning">, records: Map<string, Thread>) {
  let status: LearningStatus = await bridge.learning();
  if (!status.enabled || status.history?.complete) return;
  let tasks: LearningTask[] = [];
  for (const thread of [...records.values()].sort((a, b) => a.updated - b.updated)) {
    for (const turn of thread.turns) {
      if (turn.learnable !== undefined || turn.learning?.length || !records.has(thread.id)) continue;
      const task = completedTask(thread, turn);
      if (!task) continue;
      tasks.push(task);
      if (tasks.length === 16) {
        status = await bridge.learning({ type: "importHistory", tasks, more: true });
        if (!status.enabled || status.history?.complete) return;
        tasks = [];
      }
    }
  }
  await bridge.learning({ type: "importHistory", tasks, more: false });
}
