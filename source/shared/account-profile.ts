import type { Billing, Profile, Usage, ProfileActivity, ProfileSharing, ProfileSharingUpdate } from "@praxa/agent-sdk/contracts";
export type { ProfileActivity, ProfileSharing, ProfileSharingUpdate } from "@praxa/agent-sdk/contracts";
export type { ReferralInvitation, ReferralInvitations, ReferralInviteRequest, ReferralResendRequest } from "@praxa/agent-sdk/contracts";
export interface DesktopReferralResendRequest { id: string; idempotencyKey: string }

/** Account-owned values returned by the authenticated product API. Missing data stays missing. */
export type DesktopAccountBilling = Billing;
export type DesktopAccountUsage = Usage;
export interface DesktopAccountProfile {
  userId: string;
  revision: number;
  displayName: string;
  fullName?: string;
  username?: string;
  bio?: string;
  avatarUrl?: string;
  avatarArtifactId?: string;
  email?: string;
  updatedAt?: Profile["updatedAt"];
}
export interface DesktopAccountReferral {
  available: boolean;
  inviteUrl?: string;
  invitees?: number;
  emailAvailable?: boolean;
  remainingSendCapacity?: number;
  message?: string;
}
export interface DesktopAccountOverview {
  provider: "praxa" | "cursor";
  profile: DesktopAccountProfile | null;
  billing: DesktopAccountBilling | null;
  usage: DesktopAccountUsage | null;
  activity: ProfileActivity | null;
  sharing: ProfileSharing | null;
  referral: DesktopAccountReferral;
  capabilities: { editProfile: boolean; editAvatar: boolean; manageSubscription: boolean };
  errors: { profile?: string; billing?: string; usage?: string; referral?: string; avatar?: string; activity?: string; sharing?: string };
}
export interface DesktopProfileActivityQuery { days?: 7 | 30 | 90 | 365; timezone?: string }
export type DesktopProfileSharingUpdate = ProfileSharingUpdate;
export interface DesktopAccountProfileUpdate {
  revision: number;
  displayName?: string;
  fullName?: string;
  username?: string;
  bio?: string;
  /** PNG or JPEG selected in the native file picker; uploaded as an account-owned artifact. */
  avatarDataUrl?: string;
}
