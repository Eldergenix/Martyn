import { createContext } from "react";

/** The place in the window's top strip where the open page puts its title. */
export const BarSlot = createContext<HTMLElement | null>(null);
