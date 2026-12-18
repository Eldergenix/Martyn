import { Box, X } from "lucide-react";

/** "reverse-engineer-anything" reads as "Reverse Engineer Anything". */
export function skillLabel(name: string) {
  return name.split(/[-_\s]+/).filter(Boolean).map(word => word[0]!.toUpperCase() + word.slice(1)).join(" ");
}

/** A skill the user added to a message, shown inline with the text. In the composer it can be removed. */
export function SkillChip({ name, remove }: { name: string; remove?: () => void }) {
  const label = skillLabel(name);
  if (remove) return <button type="button" className="skillChip" title={"/" + name} aria-label={"Remove skill " + label} onClick={remove}>
    <Box aria-hidden/>{label}<X className="skillRemove" aria-hidden/>
  </button>;
  return <span className="skillChip" title={"/" + name}><Box aria-hidden/>{label}</span>;
}
