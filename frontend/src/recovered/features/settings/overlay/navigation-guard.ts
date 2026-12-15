import { createContext, useContext, useEffect } from "react";

export const SettingsDirtyContext = createContext<(dirty: boolean) => void>(() => {});
/** Register an explicit-save form so changing settings pages cannot silently discard it. */
export function useSettingsDirty(dirty: boolean) {
  const update = useContext(SettingsDirtyContext);
  useEffect(() => { update(dirty); return () => update(false); }, [dirty, update]);
}
