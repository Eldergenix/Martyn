import { memo, useCallback, useMemo, useState } from "react";
import type { StudioInfluencerCategory, StudioInfluencerOption, StudioInfluencerTier } from "../../../../source/shared/content-studio";
import { CursorIcon } from "./CursorIcon";
import { studioPublicUrl } from "./StudioMedia";

const EMPTY_SELECTION: readonly string[] = [];

function chooseAppearance(category: StudioInfluencerCategory, selected: readonly string[], option: StudioInfluencerOption): string[] {
  if (selected.includes(option.key)) return selected.filter(key => key !== option.key);
  if (option.exclusive || category.max === 1) return [option.key];
  const remaining = selected.filter(key => { const old = category.options.find(item => item.key === key); return old && !old.exclusive && (!option.slot || old.slot !== option.slot); });
  return remaining.length < category.max ? [...remaining, option.key] : remaining;
}

const AppearanceCategory = memo(function AppearanceCategory({ category, tier, selected, query, disabled, onChoose }: {
  category: StudioInfluencerCategory;
  tier: StudioInfluencerTier;
  selected: readonly string[];
  query: string;
  disabled: boolean;
  onChoose(category: StudioInfluencerCategory, option: StudioInfluencerOption): void;
}) {
  const [expanded, setExpanded] = useState(false);
  const options = useMemo(() => category.options.filter(option => (!option.tiers || option.tiers.includes(tier)) && (!query || `${category.label} ${option.label}`.toLocaleLowerCase().includes(query))), [category, tier, query]);
  const selectedLabels = useMemo(() => category.options.filter(option => selected.includes(option.key)).map(option => option.label), [category, selected]);
  if (!options.length) return null;
  return <details className="cw-studio-appearance-disclosure" open={query ? true : undefined} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary><span><strong>{category.label}</strong><small>{selectedLabels.length ? `${selectedLabels.slice(0, 2).join(", ")}${selectedLabels.length > 2 ? ` +${selectedLabels.length - 2} more` : ""}` : `Choose up to ${category.max}`}</small></span><b className="cw-studio-appearance-count" aria-label={`${selected.length} of ${category.max} selected`}>{selected.length}/{category.max}</b><CursorIcon name="chevron-down" size={12} /></summary>
    {(expanded || query) && <div className="cw-studio-appearance-options">{options.map(option => {
      const imageUrl = option.img ? studioPublicUrl(option.img) : undefined;
      return <button type="button" key={option.key} title={option.label} aria-pressed={selected.includes(option.key)} disabled={disabled} onClick={() => onChoose(category, option)}>{imageUrl ? <img src={imageUrl} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" /> : option.color && /^#[0-9a-fA-F]{6}$/.test(option.color) ? <i style={{ background: option.color }} /> : null}<span>{option.label}</span></button>;
    })}</div>}
  </details>;
});

export const StudioAppearanceCatalog = memo(function StudioAppearanceCatalog({ categories, tier, selection, query: rawQuery, disabled, onSelection }: {
  categories: readonly StudioInfluencerCategory[];
  tier: StudioInfluencerTier;
  selection?: Record<string, string[]>;
  query: string;
  disabled: boolean;
  onSelection(selection: Record<string, string[]>): void;
}) {
  const query = rawQuery.trim().toLocaleLowerCase();
  const onChoose = useCallback((category: StudioInfluencerCategory, option: StudioInfluencerOption) => {
    if (!disabled) onSelection({ ...selection, [category.key]: chooseAppearance(category, selection?.[category.key] ?? EMPTY_SELECTION, option) });
  }, [disabled, selection, onSelection]);
  const matches = !query || categories.some(category => category.options.some(option => (!option.tiers || option.tiers.includes(tier)) && `${category.label} ${option.label}`.toLocaleLowerCase().includes(query)));
  return <><div className="cw-studio-appearance-catalog">{categories.map(category => <AppearanceCategory key={`${tier}-${category.key}-${category.tiers.join()}-${query ? "search" : "browse"}`} category={category} tier={tier} selected={selection?.[category.key] ?? EMPTY_SELECTION} query={query} disabled={disabled} onChoose={onChoose} />)}</div>{!matches && <p className="cw-studio-help">No matching appearance options. Try a shorter search.</p>}</>;
});
