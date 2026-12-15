import { forwardRef, useLayoutEffect, useRef, type ButtonHTMLAttributes, type HTMLAttributes } from "react";
import { mountThemeTabsMaterial, navigateThemeTabs, type ThemeTabsMaterialOptions } from "./theme-tabs-material";
import "./theme-tabs.css";

export interface ThemeTabsProps extends HTMLAttributes<HTMLDivElement>, ThemeTabsMaterialOptions {
  readonly as?: "div" | "nav";
  readonly density?: "regular" | "compact";
}

/** Existing panel state and actions stay with the caller; tabs share one material. */
export const ThemeTabs = forwardRef<HTMLDivElement, ThemeTabsProps>(function ThemeTabs({ as: Tag = "div", density = "regular", keyboardNavigation = true, preserveFocus = false, selectedSurfaceSelector, className, children, role = "tablist", onKeyDown, ...props }, forwardedRef) {
  const root = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (root.current) return mountThemeTabsMaterial(root.current, { keyboardNavigation: false, preserveFocus, selectedSurfaceSelector });
  }, [keyboardNavigation, preserveFocus, selectedSurfaceSelector]);
  return <Tag {...props} className={`praxa-tabs${className ? ` ${className}` : ""}`} data-density={density} role={role} onKeyDown={event => {
    onKeyDown?.(event);
    if (root.current && keyboardNavigation && !preserveFocus && !event.defaultPrevented && navigateThemeTabs(root.current, event.nativeEvent)) event.preventDefault();
  }} ref={node => {
    const element = node as HTMLDivElement | null;
    root.current = element;
    if (typeof forwardedRef === "function") forwardedRef(element);
    else if (forwardedRef) forwardedRef.current = element;
  }}>{children}</Tag>;
});

export interface ThemeTabProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly selected?: boolean;
}

export const ThemeTab = forwardRef<HTMLButtonElement, ThemeTabProps>(function ThemeTab({ selected, role = "tab", className, type = "button", ...props }, ref) {
  return <button {...props} className={`praxa-tab${className ? ` ${className}` : ""}`} role={role} type={type} ref={ref} data-tab-selected={selected === undefined ? undefined : String(selected)} aria-selected={props["aria-selected"] ?? (role === "tab" ? selected : undefined)} />;
});
