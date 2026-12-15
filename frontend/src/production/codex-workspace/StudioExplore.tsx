import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { StudioModel } from "../../../../source/shared/content-studio";
import { ThemeTab, ThemeTabs } from "../../recovered/ui/theme-tabs";
import { SandSelect } from "../../recovered/ui/sand-floating-primitives";
import { CursorIcon, type CursorIconName } from "./CursorIcon";
import { StudioExamplePoster } from "./StudioExamples";
import { HIGGSFIELD_EXAMPLES, type StudioExample } from "./studio-examples";
import { LOOKBOARD_LIMIT, LOOKBOARD_NAME_LIMIT, persistStudioCollection, readStudioCollections, studioCollectionKeys, validateLookboardName, type StudioLookboard } from "./studio-lookboards";
import "./studio-explore.css";

const CATEGORIES = ["All looks", "Product", "People & product", "Motion", "Characters", "Video styles"] as const;
const TOOLS: { family: StudioExample["family"]; icon: CursorIconName; title: string; detail: string; exampleId: string }[] = [
  { family: "image", icon: "image", title: "Image", detail: "Marketing Studio · 1K–4K", exampleId: "marketing-fragrance" },
  { family: "video", icon: "play", title: "Video", detail: "Kling 3.0 · Text or image", exampleId: "kling-flower-field" },
  { family: "influencer", icon: "agent", title: "Character", detail: "Human & animal characters", exampleId: "influencer-character-sheet" },
  { family: "video-edit", icon: "edit", title: "Restyle", detail: "Genjutsu · Video to video", exampleId: "genjutsu-style" },
];
const KNOWN_IDS = new Set(HIGGSFIELD_EXAMPLES.map(example => example.id));
const EXPLORE_EXAMPLES = [
  ...HIGGSFIELD_EXAMPLES.filter(example => example.promptKind === "suggested"),
  ...HIGGSFIELD_EXAMPLES.filter(example => example.promptKind !== "suggested"),
];

function LookboardDialog({ title, children, onClose }: { title: string; children: ReactNode; onClose(): void }) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const initial = () => panel.current?.querySelector<HTMLElement>("[data-initial-focus]") ?? panel.current?.querySelector<HTMLElement>("input, button");
    initial()?.focus();
    const keepFocus = (event: FocusEvent) => {
      if (panel.current && event.target instanceof Node && !panel.current.contains(event.target)) initial()?.focus();
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close.current(); return; }
      if (event.key !== "Tab" || !panel.current) return;
      const fields = [...panel.current.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)")];
      const first = fields[0], last = fields.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", handleKey, true);
    document.addEventListener("focusin", keepFocus);
    return () => {
      document.removeEventListener("keydown", handleKey, true);
      document.removeEventListener("focusin", keepFocus);
      if (previous?.isConnected) previous.focus();
      else document.querySelector<HTMLElement>(".cw-studio-board-new")?.focus();
    };
  }, []);
  return createPortal(<div className="cw-studio-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="cw-studio-dialog cw-studio-board-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={panel} tabIndex={-1}>
      <header><h2 id={titleId}>{title}</h2><button type="button" className="cw-data-icon-button" aria-label="Close look board dialog" onClick={onClose}><CursorIcon name="close" size={16} /></button></header>
      {children}
    </div>
  </div>, document.querySelector(".cw-shell") ?? document.body);
}

function LookboardNameForm({ boards, board, onSave, onCancel, addingExample = false }: { boards: readonly StudioLookboard[]; board?: StudioLookboard; onSave(name: string): void; onCancel?(): void; addingExample?: boolean }) {
  const [name, setName] = useState(board?.name ?? "");
  const [error, setError] = useState<string | null>(null);
  const nameId = useId(), errorId = useId();
  return <form className="cw-studio-board-name-form" onSubmit={event => {
    event.preventDefault();
    const issue = validateLookboardName(name, boards, board?.id);
    if (issue) { setError(issue); return; }
    if (!board && boards.length >= LOOKBOARD_LIMIT) { setError("This device has reached the limit of 100 look boards. Remove an unused board first."); return; }
    onSave(name.trim());
    setName(""); setError(null);
  }}>
    <label htmlFor={nameId}>{board ? "Board name" : "New board name"}</label>
    <input data-initial-focus id={nameId} autoComplete="off" value={name} maxLength={LOOKBOARD_NAME_LIMIT} placeholder="e.g. Summer product launch" aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} onChange={event => { setName(event.target.value); setError(null); }} />
    {error && <p id={errorId} className="cw-studio-board-form-error" role="alert">{error}</p>}
    <div className="cw-studio-board-form-actions">{onCancel && <button type="button" className="cw-data-button" onClick={onCancel}>Cancel</button>}<button type="submit" className="cw-data-button cw-data-button--primary">{board ? "Save" : addingExample ? "Create" : "Create"}</button></div>
  </form>;
}

interface StudioExploreProps {
  accountKey: string;
  models: readonly StudioModel[];
  projectName?: string;
  disabled: boolean;
  providerReady: boolean;
  onCreate(family: StudioExample["family"]): void;
  onProvider(): void;
  onPreview(example: StudioExample): void;
}

/** Remounting the local collection state prevents one account's boards leaking into another. */
export function StudioExplore(props: StudioExploreProps) {
  return <StudioExploreAccount key={props.accountKey} {...props} />;
}

function StudioExploreAccount({ accountKey, models, projectName, disabled, providerReady, onCreate, onProvider, onPreview }: StudioExploreProps) {
  const keys = studioCollectionKeys(accountKey);
  const [initial] = useState(() => readStudioCollections(accountKey, KNOWN_IDS));
  const [saved, setSaved] = useState(initial.saved);
  const [boards, setBoards] = useState(initial.boards);
  const [savedIssue, setSavedIssue] = useState(initial.savedIssue);
  const [boardIssue, setBoardIssue] = useState(initial.boardIssue);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<typeof CATEGORIES[number]>("All looks");
  const [mediaType, setMediaType] = useState<"all" | "image" | "video">("all");
  const [collectionsOpen, setCollectionsOpen] = useState(false);
  const collectionsId = useId();
  const [collectionId, setCollectionId] = useState("all");
  const [editingBoard, setEditingBoard] = useState<"new" | StudioLookboard | null>(null);
  const [collectingExample, setCollectingExample] = useState<StudioExample | null>(null);
  const [removedBoards, setRemovedBoards] = useState<{ board: StudioLookboard; index: number }[]>([]);
  const [boardNotice, setBoardNotice] = useState<string | null>(null);
  const boardList = useRef<HTMLDivElement>(null);
  const newBoardButton = useRef<HTMLButtonElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const selectedBoard = boards.find(board => board.id === collectionId);
  const savedOnly = collectionId === "saved";
  const latestRemoved = removedBoards.at(-1);
  const normalized = query.trim().toLocaleLowerCase();
  const examples = EXPLORE_EXAMPLES.filter(example =>
    (!savedOnly || saved.includes(example.id)) &&
    (!selectedBoard || selectedBoard.exampleIds.includes(example.id)) &&
    (category === "All looks" || example.category === category) &&
    (mediaType === "all" || (mediaType === "video" ? example.family === "video" || example.family === "video-edit" : example.family === "image" || example.family === "influencer")) &&
    `${example.title} ${example.description} ${example.modelLabel} ${example.category}`.toLocaleLowerCase().includes(normalized));
  const selectCollection = (id: string) => { setCollectionId(id); setQuery(""); setCategory("All looks"); setMediaType("all"); };
  const updateBoards = (next: StudioLookboard[]) => {
    setBoards(next);
    setBoardIssue(persistStudioCollection(keys.boards, { version: 1, boards: next }) ? null : "Your look board changes are available for this visit. This device could not save them.");
  };
  const toggleSaved = (id: string) => {
    const next = saved.includes(id) ? saved.filter(item => item !== id) : [...saved, id];
    setSaved(next);
    setSavedIssue(persistStudioCollection(keys.saved, next) ? null : "Your saved look changes are available for this visit. This device could not save them.");
  };
  const createBoard = (name: string, exampleId?: string) => {
    const board = { id: crypto.randomUUID(), name, exampleIds: exampleId ? [exampleId] : [] };
    updateBoards([...boards, board]);
    if (exampleId) setBoardNotice(`Added this look to “${name}”.`);
    else { selectCollection(board.id); setCollectionsOpen(true); }
    setEditingBoard(null);
  };
  const toggleBoardExample = (board: StudioLookboard, example: StudioExample) => {
    const contains = board.exampleIds.includes(example.id);
    updateBoards(boards.map(item => item.id === board.id ? { ...item, exampleIds: contains ? item.exampleIds.filter(id => id !== example.id) : [...item.exampleIds, example.id] } : item));
    setBoardNotice(`${contains ? "Removed" : "Added"} “${example.title}” ${contains ? "from" : "to"} “${board.name}”.`);
  };
  const removeBoard = (board: StudioLookboard) => {
    setRemovedBoards([...removedBoards, { board, index: boards.findIndex(item => item.id === board.id) }]);
    updateBoards(boards.filter(item => item.id !== board.id));
    setBoardNotice(null);
    selectCollection("all");
    requestAnimationFrame(() => undoButton.current?.focus());
  };
  const undoRemove = () => {
    if (!latestRemoved) return;
    if (boards.length >= LOOKBOARD_LIMIT) { setBoardNotice("Remove an unused board before restoring this one. This device can keep up to 100 look boards."); return; }
    const restored = { ...latestRemoved.board };
    if (boards.some(board => board.name.toLocaleLowerCase() === restored.name.toLocaleLowerCase())) {
      const base = restored.name.slice(0, LOOKBOARD_NAME_LIMIT - 16);
      let suffix = 1;
      restored.name = `${base} (restored)`;
      while (boards.some(board => board.name.toLocaleLowerCase() === restored.name.toLocaleLowerCase())) restored.name = `${base} (restored ${++suffix})`;
    }
    const next = [...boards];
    next.splice(Math.min(latestRemoved.index, next.length), 0, restored);
    updateBoards(next);
    setRemovedBoards(removedBoards.slice(0, -1));
    setBoardNotice(`Restored “${restored.name}”.`);
    selectCollection(restored.id);
    setCollectionsOpen(true);
    requestAnimationFrame(() => boardList.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus());
  };
  const resetFilters = () => selectCollection("all");
  const emptyCollection = selectedBoard?.exampleIds.length === 0 || savedOnly && saved.length === 0;

  return <div className="cw-studio-explore">
    <section className="cw-studio-explore-intro">
      <div><h2>Start creating</h2><span>Images, motion, and characters for your next campaign.</span></div>
      <button aria-label={providerReady ? "Manage Higgsfield connection" : "Connect Higgsfield"} title={providerReady ? "Higgsfield configured" : "Higgsfield setup needed"} type="button" className="cw-studio-provider-status" data-connected={providerReady} disabled={disabled} onClick={onProvider}><span />{providerReady ? "Settings" : "Connect"}<CursorIcon name="chevron-right" size={12} /></button>
    </section>
    <section className="cw-studio-explore-tools" aria-label="Creation workflows">{TOOLS.map(tool => {
      const example = HIGGSFIELD_EXAMPLES.find(item => item.id === tool.exampleId);
      return <button type="button" className="cw-studio-featured-tool" key={tool.family} data-family={tool.family} disabled={disabled || !models.some(model => model.family === tool.family)} onClick={() => onCreate(tool.family)}>
        {example && <StudioExamplePoster example={example} />}
        <span className="cw-studio-featured-tool-kind"><CursorIcon name={tool.icon} size={13} />{tool.family === "image" ? "Image" : tool.family === "influencer" ? "Character" : "Video"}</span>
        <span className="cw-studio-featured-tool-copy"><span><strong>{tool.title}</strong><small>{tool.detail}</small></span><span className="cw-studio-featured-tool-arrow"><CursorIcon name="arrow-right" size={15} /></span></span>
      </button>;
    })}</section>
    <section aria-label="Explore Higgsfield examples">
      <div className="cw-studio-explore-heading">
        <ThemeTabs className="cw-studio-explore-collections" aria-label="Example collection" role="group"><ThemeTab role="button" type="button" selected={collectionId === "all"} aria-pressed={collectionId === "all"} onClick={() => selectCollection("all")}>Discover</ThemeTab><ThemeTab role="button" type="button" selected={savedOnly} aria-pressed={savedOnly} onClick={() => selectCollection("saved")}>Saved<span>{saved.length}</span></ThemeTab><button type="button" className="cw-studio-collections-toggle" aria-expanded={collectionsOpen} aria-controls={collectionsId} data-selected={Boolean(selectedBoard)} onClick={() => setCollectionsOpen(!collectionsOpen)}><CursorIcon name="folder" size={13} />Collections{boards.length > 0 && <span>{boards.length}</span>}<CursorIcon name={collectionsOpen ? "chevron-up" : "chevron-down"} size={11} /></button></ThemeTabs>
        <div className="cw-studio-explore-search-tools"><label className="cw-studio-search"><CursorIcon name="search" size={14} /><input type="search" aria-label="Search Higgsfield examples" placeholder={selectedBoard ? "Search this collection…" : "Search looks…"} value={query} onChange={event => setQuery(event.target.value)} /></label><SandSelect className="cw-studio-explore-media-filter" ariaLabel="Filter examples by media type" value={mediaType} onValueChange={setMediaType} options={[{ value: "all", label: "All media" }, { value: "image", label: "Images" }, { value: "video", label: "Videos" }]} /></div>
      </div>
      {collectionsOpen && <div className="cw-studio-board-bar" id={collectionsId}><ThemeTabs className="cw-studio-board-list" ref={boardList} aria-label="Your look boards" role="group" density="compact">{boards.length ? boards.map(board => <ThemeTab role="button" key={board.id} type="button" selected={collectionId === board.id} aria-pressed={collectionId === board.id} title={board.name} onClick={() => selectCollection(board.id)}><CursorIcon name="folder" size={13} /><span>{board.name}</span><small>{board.exampleIds.length}</small></ThemeTab>) : <span className="cw-studio-board-hint">Collect a visual direction for a campaign.</span>}</ThemeTabs><button type="button" className="cw-studio-board-new" ref={newBoardButton} onClick={() => setEditingBoard("new")}><CursorIcon name="plus" size={13} />New</button></div>}
      {selectedBoard && <div className="cw-studio-board-heading"><div><CursorIcon name="folder" size={14} /><h3>{selectedBoard.name}</h3><span>On this device</span></div><div><button type="button" className="cw-studio-text-button" onClick={() => setEditingBoard(selectedBoard)}><CursorIcon name="edit" size={13} />Rename</button><button type="button" className="cw-studio-text-button" onClick={() => removeBoard(selectedBoard)}><CursorIcon name="trash" size={13} />Remove</button></div></div>}
      {latestRemoved && <div className="cw-studio-board-notice" role="status"><span>“{latestRemoved.board.name}” removed. Its examples are still available.</span><button type="button" ref={undoButton} onClick={undoRemove}>Undo{removedBoards.length > 1 ? ` (${removedBoards.length})` : ""}</button><button type="button" className="cw-data-icon-button" aria-label="Dismiss removed board notice" onClick={() => { setRemovedBoards([]); requestAnimationFrame(() => newBoardButton.current?.focus()); }}><CursorIcon name="close" size={12} /></button></div>}
      {boardNotice && <p className="cw-studio-help" role="status">{boardNotice}</p>}
      {(savedIssue || boardIssue) && <div className="cw-studio-board-storage" role="status">{savedIssue && <p>{savedIssue}</p>}{boardIssue && <p>{boardIssue}</p>}</div>}
      <div className="cw-studio-explore-filter-row"><ThemeTabs className="cw-studio-explore-filters" aria-label="Example categories" role="group">{CATEGORIES.map(item => <ThemeTab role="button" type="button" key={item} selected={category === item} aria-pressed={category === item} aria-label={item} onClick={() => setCategory(item)}>{item === "All looks" ? "All" : item === "People & product" ? "People" : item === "Video styles" ? "Styles" : item}</ThemeTab>)}</ThemeTabs><span className="cw-studio-explore-count" role="status">{examples.length} {examples.length === 1 ? "look" : "looks"}</span></div>
      {examples.length ? <div className="cw-studio-explore-grid">{examples.map(example => {
        const containingBoards = boards.filter(board => board.exampleIds.includes(example.id));
        const isSaved = saved.includes(example.id);
        const isVideo = example.family === "video" || example.family === "video-edit";
        return <article key={example.id} className="cw-studio-explore-card">
          <div className="cw-studio-explore-visual">
            <button type="button" className="cw-studio-explore-preview" aria-label={`Preview and remix ${example.title}, a Higgsfield example`} onClick={() => onPreview(example)}><StudioExamplePoster example={example} /><span className="cw-studio-explore-media-kind"><CursorIcon name={isVideo ? "play" : example.family === "influencer" ? "agent" : "image"} size={11} />{isVideo ? "Video" : example.family === "influencer" ? "Character" : "Image"}</span><span className="cw-studio-explore-preview-label"><span>Use</span><CursorIcon name="arrow-right" size={14} /></span></button>
            <div className="cw-studio-explore-card-tools"><button type="button" className="cw-studio-explore-save" aria-pressed={isSaved} aria-label={`${isSaved ? "Unsave" : "Save"} ${example.title}`} title={isSaved ? "Remove from saved" : "Save this look"} onClick={() => toggleSaved(example.id)}><CursorIcon name={isSaved ? "check" : "plus"} size={14} /></button><button type="button" className="cw-studio-explore-collect" data-collected={containingBoards.length > 0} aria-label={`Choose look boards for ${example.title}`} title={containingBoards.length ? containingBoards.map(board => board.name).join(", ") : "Add to a look board"} onClick={() => { setBoardNotice(null); setCollectingExample(example); }}><CursorIcon name="folder" size={14} /></button></div>
          </div>
          <div className="cw-studio-explore-card-caption"><button type="button" className="cw-studio-explore-card-title" onClick={() => onPreview(example)}><strong>{example.title}</strong><small>{example.modelLabel.replace("Marketing Studio Image", "Marketing Studio")}</small></button>{selectedBoard && <button type="button" className="cw-studio-explore-board-remove" aria-label={`Remove ${example.title} from ${selectedBoard.name}`} title="Remove from this board" onClick={() => toggleBoardExample(selectedBoard, example)}><CursorIcon name="close" size={12} /></button>}</div>
        </article>;
      })}</div> : <div className="cw-studio-explore-empty"><CursorIcon name={selectedBoard ? "folder" : savedOnly ? "image" : "search"} size={26} /><h3>{selectedBoard && emptyCollection ? "Give this board a direction" : savedOnly && emptyCollection ? "Keep the looks you love" : "No looks match these filters"}</h3><p>{selectedBoard && emptyCollection ? "Browse examples and use the folder button to gather a visual direction for this campaign." : savedOnly && emptyCollection ? "Save any example to keep it handy, or use look boards to organize a campaign." : "Try another phrase or clear the filters to see more looks."}</p>{!emptyCollection && <button type="button" className="cw-data-button" onClick={() => { setQuery(""); setCategory("All looks"); setMediaType("all"); }}>Clear</button>}{(emptyCollection || savedOnly || selectedBoard) && <button type="button" className="cw-data-button" onClick={resetFilters}>Browse</button>}</div>}
      <div className="cw-studio-explore-caption"><span>Higgsfield showcase examples · Open a look for its source and an editable direction.</span>{projectName && <span title={projectName}>Creating for <strong>{projectName}</strong></span>}</div>
    </section>
    {editingBoard && <LookboardDialog title={editingBoard === "new" ? "Create a look board" : "Rename look board"} onClose={() => setEditingBoard(null)}><p className="cw-studio-board-dialog-description">Keep a visual direction together for a campaign, launch, or idea. Boards are stored for this account on this device.</p><LookboardNameForm boards={boards} board={editingBoard === "new" ? undefined : editingBoard} onCancel={() => setEditingBoard(null)} onSave={name => {
      if (editingBoard === "new") createBoard(name);
      else { updateBoards(boards.map(board => board.id === editingBoard.id ? { ...board, name } : board)); setEditingBoard(null); }
    }} /></LookboardDialog>}
    {collectingExample && <LookboardDialog title="Organize this look" onClose={() => setCollectingExample(null)}><div className="cw-studio-board-example"><StudioExamplePoster example={collectingExample} /><div><strong>{collectingExample.title}</strong><small>Choose one or more look boards.</small></div></div><div className="cw-studio-board-picker-list">{boards.length ? boards.map(board => <label key={board.id}><input type="checkbox" checked={board.exampleIds.includes(collectingExample.id)} onChange={() => toggleBoardExample(board, collectingExample)} /><span>{board.name}<small>{board.exampleIds.length} {board.exampleIds.length === 1 ? "look" : "looks"}</small></span></label>) : <p>No look boards yet. Create your first one below.</p>}</div>{boardNotice && <p className="cw-studio-board-picker-notice" role="status">{boardNotice}</p>}{boardIssue && <p className="cw-studio-board-picker-notice" role="status">{boardIssue}</p>}<LookboardNameForm boards={boards} addingExample onSave={name => createBoard(name, collectingExample.id)} /><footer><span>Only on this device · This account</span><button type="button" className="cw-data-button" onClick={() => setCollectingExample(null)}>Done</button></footer></LookboardDialog>}
  </div>;
}
