/// <reference path="./flight.d.ts" />
export type Chart = {type: "bars" | "metrics"; title: string; items: {label:string; value:number}[]};
export type Checklist = {type: "checklist"; title: string; items: {label:string}[]};

// Only scalar fields from a small, declared schema can reach the React tree.
export function parseCard(block: string): Chart | Checklist | undefined {
  if (typeof block !== "string" || block.length > 32000) return;
  try {
    const data = JSON.parse(block);
    if (!data || !["bars", "metrics", "checklist"].includes(data.type) || typeof data.title !== "string" ||
        data.title.length > 300 || !Array.isArray(data.items) || !data.items.length || data.items.length > 40) return;
    for (const item of data.items) {
      if (typeof item?.label !== "string" || item.label.length > 300) return;
      if (data.type !== "checklist" && !Number.isFinite(item.value)) return;
      if (data.type === "bars" && item.value < 0) return;
    }
    return data.type === "checklist"
      ? { type: "checklist", title: data.title, items: data.items.map((m:{label:string}) => ({label:m.label})) }
      : { type:data.type, title:data.title, items:data.items.map((m:{label:string;value:number}) => ({label:m.label, value:m.value})) };
  } catch { return; }
}
