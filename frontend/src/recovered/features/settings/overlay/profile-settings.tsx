import type { DesktopBridge } from "../../../contracts/desktop-bridge";
import { AccountProfilePage } from "../../account/profile/profile-page";
import "./profile-settings.css";

export interface ProfileSettingsPanelProps { readonly bridge: DesktopBridge }

export function ProfileSettingsPanel({ bridge }: ProfileSettingsPanelProps) {
  return <div className="sand-profile-settings"><AccountProfilePage bridge={bridge} embedded /></div>;
}
