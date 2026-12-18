import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ApprovalGrant } from "../../shared/agentControl.js";
import type { Approval, Confirm } from "./agentTools.js";

const fileName = "approvals.json";
const idPattern = /^[a-z_]+(:[\w.@/:-]{1,200})?$/;
const maxGrants = 200;

/**
 * "Always allow" answers, kept in the profile. Anything unreadable or malformed counts as no
 * grant, so a damaged file makes Nullwright ask again rather than allow.
 */
export class ApprovalGrants {
  private grants: ApprovalGrant[];
  private writing: Promise<unknown> = Promise.resolve();
  constructor(private readonly folder: string) {
    this.grants = load(join(folder, fileName));
  }
  list(): ApprovalGrant[] { return this.grants.map(grant => ({ ...grant })); }
  allows(approval: Approval) {
    const scope = approval.scope;
    if (!scope) return false;
    return [scope.id, ...scope.impliedBy ?? []].some(id => this.grants.some(grant => grant.id === id));
  }
  async add(approval: Approval) {
    const scope = approval.scope;
    if (!scope || !idPattern.test(scope.id)) return;
    this.grants = [...this.grants.filter(grant => grant.id !== scope.id),
      { id: scope.id, title: scope.title.slice(0, 200), granted: Date.now() }].slice(-maxGrants);
    await this.save();
  }
  async revoke(id?: string) {
    this.grants = id === undefined ? [] : this.grants.filter(grant => grant.id !== id);
    await this.save();
    return this.list();
  }
  private save() {
    const body = JSON.stringify({ version: 1, grants: this.grants }, null, 2);
    const path = join(this.folder, fileName);
    // Writes are queued so the file always holds the latest list, written atomically.
    this.writing = this.writing.catch(() => undefined).then(async () => {
      await mkdir(this.folder, { recursive: true });
      await writeFile(path + ".tmp", body, { mode: 0o600 });
      await rename(path + ".tmp", path);
    });
    return this.writing;
  }
}

function load(path: string): ApprovalGrant[] {
  try {
    const data = JSON.parse(readFileSync(path, "utf8")) as { version?: unknown; grants?: unknown };
    if (data.version !== 1 || !Array.isArray(data.grants)) return [];
    return data.grants.filter((grant): grant is ApprovalGrant => !!grant && typeof grant === "object" &&
      typeof grant.id === "string" && idPattern.test(grant.id) && typeof grant.title === "string" &&
      typeof grant.granted === "number").slice(-maxGrants);
  } catch { return []; }
}

export type Answer = "deny" | "once" | "always" | "session";
/** Shows the question. `always` is offered only for approvals that carry a scope. */
export type Ask = (approval: Approval, offerAlways: boolean) => Promise<Answer>;

/** A Confirm that skips the question for granted scopes and records "Always allow" answers. */
export function gatedConfirm(grants: ApprovalGrants, ask: Ask): Confirm {
  return async approval => {
    if (grants.allows(approval)) return true;
    const answer = await ask(approval, !!approval.scope);
    if (answer === "always" && approval.scope) {
      // The answer still applies to this call if the profile cannot be written.
      await grants.add(approval).catch(() => undefined);
    }
    if (answer === "session") approval.session?.grant();
    return answer === "once" || answer === "always" || (answer === "session" && !!approval.session);
  };
}

/** A stable, readable part of a scope id built from model-supplied text. */
export function scopePart(text: string) {
  return text.toLowerCase().replace(/\s+/g, " ").trim().replace(/[^\w.@/:-]+/g, "_").slice(0, 120) || "_";
}
