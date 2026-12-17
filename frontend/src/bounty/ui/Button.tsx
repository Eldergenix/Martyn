import type { ButtonHTMLAttributes } from "react";
import type { LucideIcon } from "lucide-react";

// The app's button. Sizes, padding and icon spacing come from the shared .primary/.secondary/.subtle
// styles in desktop.css, so a raw <button className="secondary"> looks the same; use this component
// for new buttons so the icon and label are always laid out the same way.
export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "subtle";
  size?: "default" | "small";
  /** Drawn before the label. */
  icon?: LucideIcon;
  /** Drawn after the label, such as an arrow or chevron. */
  trailingIcon?: LucideIcon;
};

export function Button({ variant = "secondary", size = "default", icon: Leading, trailingIcon: Trailing,
                         className, children, type = "button", ...rest }: ButtonProps) {
  const classes = [variant, size === "small" ? "small" : "", className ?? ""].filter(Boolean).join(" ");
  return <button type={type} className={classes} {...rest}>
    {Leading && <Leading aria-hidden/>}
    {children !== undefined && children !== null && children !== false && <span className="buttonLabel">{children}</span>}
    {Trailing && <Trailing aria-hidden/>}
  </button>;
}
