import type { CursorAuthStatus } from "../../../contracts/desktop-bridge";

export type AccountMenuSessionAction = "sign-out" | "sign-in" | "cancel-sign-in";

/** The one session control the account menu offers for the current status, so a stuck sign-in can always be cancelled. */
export function accountMenuSessionAction(account: CursorAuthStatus | null): AccountMenuSessionAction | null {
  if (account == null) return null;
  if (account.kind === "logged-in") return "sign-out";
  if (account.kind === "logging-in") return "cancel-sign-in";
  return "sign-in";
}
