import { useId, useRef, useState, type KeyboardEvent } from "react";
import {
  Accessibility, Activity, AlarmClock, AppWindow, Atom, Ban, Beaker, Binoculars, Bird, Blocks, Bookmark, BookOpen,
  Box, Braces, Brush, BrushCleaning, Bug, Calendar, Camera, CaseSensitive, ChartColumn, ChartLine, Clipboard,
  Clock, Cloud, Code, Coffee, Computer, ConciergeBell, CreditCard, Database, Dna, Eraser, Eye, Feather, File,
  Flag, Folder, Ghost, Gift, Globe, GraduationCap, Hammer, Hand, HandHeart, Hash, Heart, Highlighter, House,
  IdCard, Image, Images, Keyboard, KeyRound, Landmark, Laptop, Library, Lightbulb, ListChecks, ListOrdered,
  Lock, Mail, Mailbox, MapPin, Megaphone, Mic, Moon, MoonStar, Orbit, PaintBucket, Palette, Percent, Phone,
  Pipette, Pointer, Presentation, Printer, Ruler, Scale, Scan, Scroll, Search, Send, Shapes, Signpost,
  Smartphone, Smile, Speaker, Star, StickyNote, Sun, Sunrise, Table, Target, Thermometer, ThumbsUp, Ticket,
  Timer, Users, Video, Workflow, Wrench, Zap, type LucideIcon,
} from "lucide-react";
import type { Project } from "../chat/history";
import "./menus.css";
import "./browser.css";

// Persist stable names rather than glyphs or palette values.
const icons: Record<string, LucideIcon> = {
  Folder, Code, Database, HandHeart, Beaker, Wrench, Activity, Chart: ChartColumn, Users, Book: BookOpen, Box,
  Note: StickyNote, File, Lightbulb, Palette, Star, Flag, Home: House, Sun, Clock, Calendar, Scroll, Moon,
  MoonStars: MoonStar, SunHorizon: Sunrise, Owl: Bird, Atom, DNA: Dna, Orbit, Globe, Cloud, Hammer, Key: KeyRound,
  Lock, Camera, Microphone: Mic, CoffeeCup: Coffee, Gift, Ghost, GraduationCap, Library, Slides: Presentation,
  Checklist: ListChecks, Clipboard, Image, Bookmark, Bank: Landmark, Signpost, MapPin, Mailbox, Heart,
  Lightning: Zap, Shapes, Goal: Target, Scale, Eye, Binoculars, Bullhorn: Megaphone, PaperPlane: Send,
  ChartLine, Timer, Computer: Laptop, ComputerClassic: Computer, Keyboard, MobilePhone: Smartphone, Phone,
  Table, Diagram: Workflow, Email: Mail, CreditCard, Ticket, ID: IdCard, Smiley: Smile, Speaker, Recording: Video,
  Alarm: AlarmClock, ThumbsUp, Temperature: Thermometer, Eraser, EyeDropper: Pipette, TextHighlight: Highlighter,
  Styles: Feather, Images, Concierge: ConciergeBell, TextAa: CaseSensitive, Workspace: Blocks, CodeBrackets: Braces,
  FrameHash: Hash, Press: Pointer, EyeFrame: Scan, Brush, PaintBucket, Broom: BrushCleaning, Ruler, Printer,
  HandWave: Hand, Window: AppWindow, Accessibility, Numbers: ListOrdered, PercentSign: Percent, Bug,
};
const labels: Record<string, string> = {
  HandHeart: "Heart in hand", MoonStars: "Moon and stars", SunHorizon: "Sunrise", CoffeeCup: "Coffee",
  Goal: "Target", Scale: "Scales", Bullhorn: "Megaphone", ChartLine: "Line chart", ComputerClassic: "Retro computer",
  ID: "ID card", Recording: "Video camera", Alarm: "Alarm clock", Temperature: "Thermometer", TextHighlight: "Highlighter",
  Styles: "Quill", Images: "Photos", Concierge: "Service bell", TextAa: "Letters", Workspace: "Blocks", CodeBrackets: "Braces",
  FrameHash: "Hash", Press: "Tap", EyeFrame: "Scan", HandWave: "Wave", PercentSign: "Percent",
};
const aliases: Record<string, string> = { Team: "Users", BookText: "Book", Spreadsheet: "Table" };
function canonicalIcon(icon = "Projects") {
  return Object.hasOwn(aliases, icon) ? aliases[icon] : icon;
}
function searchKey(value: string) {
  return value.normalize("NFD").toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}
const choices = ["Projects", ...Object.keys(icons)].map(icon => ({
  icon,
  label: labels[icon] || icon.replace(/([a-z])([A-Z])/g, "$1 $2"),
  keys: [icon, ...Object.keys(aliases).filter(alias => aliases[alias] === icon)].map(searchKey),
}));
const colors: Record<string, string> = {
  gray: "light-dark(#797979,#959595)", red: "light-dark(#dc3c3d,#eb6263)", orange: "light-dark(#d25f25,#f47230)",
  yellow: "light-dark(#ae7303,#d28e05)", green: "light-dark(#10a122,#33b93b)", aqua: "light-dark(#019c7f,#00b894)",
  blue: "light-dark(#257de0,#519ced)", violet: "light-dark(#785ee8,#9887ef)", magenta: "light-dark(#ce447d,#ee619b)",
};

const iconSteps: Record<string, number> = { ArrowUp: -8, ArrowDown: 8, ArrowLeft: -1, ArrowRight: 1 };

export function ProjectGlyph({ icon, size }: { icon?: string; size: number }) {
  const key = canonicalIcon(icon);
  const Icon = Object.hasOwn(icons, key) ? icons[key] : undefined;
  const style = { width: size, height: size };
  return Icon ? <Icon aria-hidden style={style}/> :
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" style={style}>
      <path d="M8 3h8M5.5 7h13M4 12a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1l-1.1 7a2 2 0 0 1-2 1.7H7.1a2 2 0 0 1-2-1.7Z"/>
    </svg>;
}

type Appearance = Pick<Project, "icon" | "color">;
type Props = { project: Partial<Project>; size?: number };

export function ProjectIcon({ project, size = 32 }: Props) {
  const color = project.color && Object.hasOwn(colors, project.color) ? colors[project.color] : undefined;
  return <span aria-hidden className="pj-tile" data-tinted={!!color} style={{ width: size, height: size, color }}>
    <ProjectGlyph icon={project.icon} size={size >= 32 ? 20 : Math.min(16, Math.round(size * .6))}/>
  </span>;
}

export function ProjectAppearance({ project, size, onChange }: Props & { onChange: (look: Appearance) => void }) {
  const id = useId();
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const color = project.color || "";
  const term = query.trim().toLocaleLowerCase();
  const key = searchKey(term);
  const matches = choices.filter(({ keys, label }) => label.toLocaleLowerCase().includes(term) ||
    !!key && keys.some(name => name.includes(key)));
  function move(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing) return;
    const items = Array.from(grid.current?.querySelectorAll("button") ?? []);
    const index = items.indexOf(e.target as HTMLButtonElement);
    if (index < 0 && e.key !== "ArrowDown" && e.key !== "Enter") return;
    if (index < 0 && e.key === "Enter") {
      e.preventDefault();
      items[0]?.click();
      return;
    }
    const horizontal = e.key === "ArrowLeft" || e.key === "ArrowRight";
    const offset = iconSteps[e.key] * (horizontal && getComputedStyle(e.currentTarget).direction === "rtl" ? -1 : 1);
    if (!offset) return;
    e.preventDefault();
    if (index < 0) items[0]?.focus();
    else if (index + offset < 0) search.current?.focus();
    else items[index + offset]?.focus();
  }
  return <>
    <button type="button" className="pj-appearance-trigger" popoverTarget={id} aria-label="Customize project icon and color">
      <ProjectIcon project={project} size={size}/>
    </button>
    <div id={id} popover="auto" className="pj-look" onToggle={e => {
      if (e.newState === "open") {
        search.current?.focus();
        grid.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: "nearest" });
      } else setQuery("");
    }}>
      <label className="pj-filter"><Search/><input ref={search} type="search" value={query} onChange={e => setQuery(e.target.value)}
        onKeyDown={move} placeholder="Search icons" aria-label="Search icons"/></label>
      <div ref={grid} className="pj-glyphs" role="group" aria-label="Project icon" onKeyDown={move} data-tinted={!!color} style={{ color: colors[color] }}>
        {matches.map(({ icon, label }) => <button type="button" key={icon} title={label} aria-label={label}
          aria-pressed={canonicalIcon(project.icon) === icon} onClick={() => onChange({ icon, color })}>
          <ProjectGlyph icon={icon} size={16}/>
        </button>)}
        {!matches.length && <p role="status">No icons match your search</p>}
      </div>
      <hr/>
      <div className="pj-swatches" role="radiogroup" aria-label="Project color">
        {["", ...Object.keys(colors)].map(key => {
          const label = key ? key[0].toUpperCase() + key.slice(1) : "No color";
          return <label key={key} title={label}>
            <input type="radio" name={id} aria-label={label} value={key} checked={key === color}
              onChange={() => onChange({ icon: project.icon, color: key })}/>
            <span style={{ backgroundColor: colors[key] }}/>
          </label>;
        })}
      </div>
      <hr/>
      <button className="pj-reset-look" type="button" onClick={() => {
        setQuery("");
        onChange({ icon: "Projects", color: "" });
        grid.current?.scrollTo({ top: 0 });
      }}><Ban/>Reset icon and color</button>
    </div>
  </>;
}
