import { useRef, useState } from "react";
// @evidence src/app/dist/renderer/assets/index-BlqerJhg.js#L1
import {
  MAX_INSTRUCTIONS_PER_BEHAVIOR,
  instructionRows,
  removeInstruction,
  saveInstruction,
  type AutoReviewInstructions,
  type InstructionBehavior,
  type InstructionRow
} from "./model";
import { SandButton } from "../../../ui/sand-kit-primitives";
import { SandSelect } from "../../../ui/sand-floating-primitives";
import { SandSwitch, SandTextField, SandTextarea } from "../../../ui/sand-form-primitives";
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=578220 (shared select trigger)

export interface AutoReviewSettings extends AutoReviewInstructions {
  isEnabled: boolean;
}

export interface AutoReviewRulesPanelProps {
  availability?: AutoReviewAvailability;
  disabled?: boolean;
  settings: AutoReviewSettings;
  onChange(settings: AutoReviewSettings): void | Promise<unknown>;
}

export type AutoReviewAvailability =
  | { status: "available" }
  | { status: "loading" | "unavailable"; message: string };

export const UNAVAILABLE_REVIEWER: AutoReviewAvailability = {
  status: "unavailable",
  message: "Automatic approval review is unavailable in this runtime. Actions that require approval still wait for your decision.",
};

export function AutoReviewRulesPanel({ availability = UNAVAILABLE_REVIEWER, disabled = false, settings, onChange }: AutoReviewRulesPanelProps) {
  const [savePending, setSavePending] = useState(false);
  const [draft, setDraft] = useState("");
  const [behavior, setBehavior] = useState<InstructionBehavior>("allow");
  const [editing, setEditing] = useState<InstructionRow | null>(null);
  const [editingText, setEditingText] = useState("");
  const [editingBehavior, setEditingBehavior] = useState<InstructionBehavior>("allow");
  const reviewerAvailable = availability.status === "available";
  const isDisabled = disabled || savePending || !reviewerAvailable;
  const current = useRef({ disabled, reviewerAvailable, onChange });
  current.current = { disabled, reviewerAvailable, onChange };
  const saveInFlight = useRef(false);
  const instructions: AutoReviewInstructions = settings;
  const rows = instructionRows(instructions);
  const activeList = behavior === "allow" ? instructions.allowInstructions : instructions.blockInstructions;
  const canAdd = !isDisabled && editing == null && draft.trim().length > 0 && activeList.length < MAX_INSTRUCTIONS_PER_BEHAVIOR;

  const commitSettings = (next: AutoReviewSettings) => {
    if (current.current.disabled || !current.current.reviewerAvailable || saveInFlight.current) return;
    const owner = current.current.onChange;
    saveInFlight.current = true;
    setSavePending(true);
    void Promise.resolve()
      .then(() => {
        const live = current.current;
        if (live.disabled || !live.reviewerAvailable || live.onChange !== owner) return;
        return owner(next);
      })
      .catch(() => undefined)
      .finally(() => { saveInFlight.current = false; setSavePending(false); });
  };

  const addRule = () => {
    if (!canAdd) return;
    const next = saveInstruction(instructions, draft.trim(), behavior, null);
    if (next == null) return;
    commitSettings({ ...settings, ...next });
    setDraft("");
    setBehavior("allow");
  };

  const beginEdit = (row: InstructionRow) => {
    if (isDisabled) return;
    setEditing(row);
    setEditingText(row.text);
    setEditingBehavior(row.behavior);
  };

  const cancelEdit = () => {
    setEditing(null);
    setEditingText("");
    setEditingBehavior("allow");
  };

  const saveEdit = () => {
    if (editing == null || isDisabled || editingText.trim().length === 0) return;
    const next = saveInstruction(instructions, editingText.trim(), editingBehavior, editing);
    if (next == null) return;
    commitSettings({ ...settings, ...next });
    cancelEdit();
  };

  return (
    <section className="sand-auto-review">
      <SandSwitch
        checked={reviewerAvailable && settings.isEnabled}
        disabled={isDisabled}
        label={<span><strong>Auto-review</strong><small>{availability.status === "available"
          ? "Review actions automatically within your permissions. Add rules to choose when to ask first."
          : availability.message}</small></span>}
        onCheckedChange={(checked) => commitSettings({ ...settings, isEnabled: checked })}
      />

      {reviewerAvailable && settings.isEnabled || rows.length > 0 || editing != null ? (
        <div className="sand-auto-review-rules">
          <div>
            <h3>{reviewerAvailable ? "Auto-review rules" : "Saved auto-review rules"}</h3>
            {/* @evidence recovered/frontend/app/assets/index-BlqerJhg.js#L291-L295 */}
            {reviewerAvailable ? <p>Write one short, natural-language rule for each action. &quot;Ask first&quot; takes priority if rules conflict.</p> : null}
          </div>

          <div className="sand-auto-review-rule-draft" hidden={!reviewerAvailable}>
            <SandTextField
              aria-label="Auto-review rule draft"
              disabled={isDisabled || editing != null}
              maxLength={1000}
              onChange={(event) => setDraft(event.currentTarget.value.slice(0, 1000))}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) addRule();
              }}
              placeholder="e.g. reply to emails for me"
              value={draft}
            />
            <SandSelect ariaLabel="Rule behavior" className="ui-select-trigger" disabled={isDisabled || editing != null} onValueChange={setBehavior} options={[{ value: "allow" as const, label: "Allow automatically" }, { value: "ask" as const, label: "Ask first" }]} placement="bottom-end" value={behavior} />
            <SandButton disabled={!canAdd} onClick={addRule} size="sm" variant="primary">Add</SandButton>
          </div>
          {reviewerAvailable && activeList.length >= MAX_INSTRUCTIONS_PER_BEHAVIOR ? <small>max {MAX_INSTRUCTIONS_PER_BEHAVIOR} rules</small> : null}

          {rows.length > 0 ? (
            <div aria-label="Auto-review rules" className="sand-auto-review-rules-table" role="table">
              <div className="sand-auto-review-rule" role="row">
                <span role="columnheader">Action</span>
                <span role="columnheader">Behavior</span>
                <span aria-hidden="true" />
              </div>
              <div role="rowgroup">
                {rows.map((row, index) => editing != null && editing.behavior === row.behavior && editing.listIndex === row.listIndex && editing.text === row.text ? (
                  <div className="sand-auto-review-rule" key={`${row.behavior}:${row.listIndex}:${row.text}`} role="row">
                    <SandTextarea aria-label={`Edit action for rule ${index + 1}`} autoFocus autoResize={false} disabled={isDisabled} maxLength={1000} minRows={1} onChange={(event) => setEditingText(event.currentTarget.value.slice(0, 1000))} rows={1} value={editingText} />
                    <SandSelect ariaLabel={`Behavior for rule ${index + 1}`} className="ui-select-trigger" disabled={isDisabled} onValueChange={setEditingBehavior} options={[{ value: "allow" as const, label: "Allow automatically" }, { value: "ask" as const, label: "Ask first" }]} placement="bottom-end" value={editingBehavior} />
                    <span>
                      <SandButton aria-label={`Cancel editing rule ${index + 1}`} onClick={cancelEdit} size="sm" variant="secondary">Cancel</SandButton>
                      <SandButton aria-label={`Save rule ${index + 1}`} disabled={isDisabled || editingText.trim().length === 0} onClick={saveEdit} size="sm" variant="primary">Save</SandButton>
                    </span>
                  </div>
                ) : (
                  <div className="sand-auto-review-rule" key={`${row.behavior}:${row.listIndex}:${row.text}`} role="row">
                    <span role="cell" title={row.text}>{row.text}</span>
                    <span role="cell">{row.behavior === "allow" ? "Allow automatically" : "Ask first"}</span>
                    <span role="cell">
                      <SandButton aria-label={`Edit rule ${index + 1}`} disabled={isDisabled || editing != null} onClick={() => beginEdit(row)} size="sm" variant="secondary">Edit</SandButton>
                      <SandButton
                        aria-label={`Delete rule ${index + 1}`}
                        disabled={isDisabled}
                        onClick={() => commitSettings({ ...settings, ...removeInstruction(instructions, row) })}
                        sentiment="danger"
                        size="sm"
                        variant="secondary"
                      >Delete</SandButton>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          {reviewerAvailable ? <small>These rules apply only to you. Computer safety checks and required approvals still apply.</small>
            : rows.length > 0 ? <small>Saved rules are retained. They are not applied by this runtime.</small> : null}
        </div>
      ) : null}
    </section>
  );
}
