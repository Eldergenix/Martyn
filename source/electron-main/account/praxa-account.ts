import { createHash } from "node:crypto";
import type { PraxaClient } from "@praxa/agent-sdk";
import { ProfileUpdateSchema, ProfileActivityQuerySchema, ProfileSharingUpdateSchema, ReferralInvitationListQuerySchema, ReferralInviteRequestSchema, ReferralResendRequestSchema, ReferralInvitationSchema, type Profile, type ProfileActivity, type ProfileSharing, type ReferralInvitations } from "@praxa/agent-sdk/contracts";
import type { DesktopAccountOverview, DesktopAccountProfile, DesktopAccountReferral } from "../../shared/account-profile.js";

const MAX_AVATAR_BYTES = 8 * 1024 * 1024;
const readOptions = () => ({ signal: AbortSignal.timeout(20_000) });
const writeOptions = () => ({ signal: AbortSignal.timeout(60_000) });
export interface PraxaAccountContext {
  readonly client: PraxaClient;
  readonly userId: string;
  readonly email?: string;
  assertCurrent(): Promise<void>;
}
export interface PraxaAccountService {
  getOverview(): Promise<DesktopAccountOverview>;
  updateProfile(request: unknown): Promise<DesktopAccountProfile>;
  manageSubscription(): Promise<void>;
  getProfileActivity(query: unknown): Promise<ProfileActivity>;
  updateProfileSharing(request: unknown): Promise<ProfileSharing>;
  getReferralInvitations(range: unknown): Promise<ReferralInvitations>;
  sendReferralInvitations(request: unknown): Promise<ReferralInvitations>;
  resendReferralInvitation(request: unknown): Promise<ReferralInvitations>;
}
function message(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 500) : "This account information is unavailable. Try again.";
}
function imageInput(dataUrl: unknown): { mediaType: "image/png" | "image/jpeg"; data: string; extension: string } {
  if (typeof dataUrl !== "string" || dataUrl.length > Math.ceil(MAX_AVATAR_BYTES / 3) * 4 + 100) throw new Error("Choose a profile photo smaller than 8 MB.");
  const match = /^data:(image\/(png|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match || match[3]!.length % 4 !== 0) throw new Error("Choose a PNG or JPEG profile photo.");
  const bytes = Buffer.from(match[3]!, "base64");
  if (!bytes.byteLength || bytes.byteLength > MAX_AVATAR_BYTES || bytes.toString("base64") !== match[3]) throw new Error("The profile photo could not be read. Choose another image.");
  return { mediaType: match[1] as "image/png" | "image/jpeg", extension: match[2] === "jpeg" ? "jpg" : "png", data: match[3]! };
}
async function avatarData(context: PraxaAccountContext, id: string): Promise<string> {
  const artifact = await context.client.artifacts.get(id, readOptions());
  await context.assertCurrent();
  if (artifact.state !== "available" || artifact.size > MAX_AVATAR_BYTES || !["image/png", "image/jpeg"].includes(artifact.mediaType)) throw new Error("This profile photo is unavailable.");
  const response = await context.client.artifacts.download(id, readOptions());
  const mime = response.headers.get("content-type")?.split(";")[0]?.trim();
  if (!mime || !["image/png", "image/jpeg"].includes(mime)) { await response.body?.cancel(); throw new Error("This profile photo is unavailable."); }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("This profile photo is unavailable.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const item = await reader.read();
      await context.assertCurrent();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > MAX_AVATAR_BYTES) { await reader.cancel(); throw new Error("This profile photo is too large."); }
      chunks.push(item.value);
    }
  } finally { reader.releaseLock(); }
  if (!size) throw new Error("This profile photo is unavailable.");
  return `data:${mime};base64,${Buffer.concat(chunks).toString("base64")}`;
}
async function projectProfile(context: PraxaAccountContext, profile: Profile): Promise<DesktopAccountProfile> {
  await context.assertCurrent();
  if (profile.userId !== context.userId) throw new Error("The account profile belongs to another user.");
  return { userId: profile.userId, revision: profile.revision, displayName: profile.displayName,
    ...(profile.fullName == null ? {} : { fullName: profile.fullName }),
    ...(profile.username == null ? {} : { username: profile.username }),
    ...(profile.bio == null ? {} : { bio: profile.bio }),
    ...(profile.avatarUrl == null ? {} : { avatarUrl: profile.avatarUrl }),
    ...(profile.avatarArtifactId == null ? {} : { avatarArtifactId: profile.avatarArtifactId }),
    ...(context.email == null ? {} : { email: context.email }), updatedAt: profile.updatedAt };
}
/** All actions reuse the canonical account client and its sign-out/account-change fence. */
export function createPraxaAccountService(options: {
  readonly resolveContext: () => Promise<PraxaAccountContext>;
  readonly openExternal: (url: string) => Promise<unknown>;
  readonly fetchReferrals: (context: PraxaAccountContext) => Promise<DesktopAccountReferral>;
}): PraxaAccountService {
  return {
    async getOverview() {
      const context = await options.resolveContext();
      const [profile, billing, usage, referral, activity, sharing] = await Promise.allSettled([
        context.client.profile.get(readOptions()), context.client.billing.get(readOptions()), context.client.usage.get(readOptions()), options.fetchReferrals(context),
        context.client.profile.activity.get({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }, readOptions()), context.client.profile.sharing.get(readOptions()),
      ]);
      await context.assertCurrent();
      const errors: DesktopAccountOverview["errors"] = {};
      let projected: DesktopAccountProfile | null = null;
      if (profile.status === "fulfilled") {
        projected = await projectProfile(context, profile.value);
        if (profile.value.avatarArtifactId) {
          try { projected.avatarUrl = await avatarData(context, profile.value.avatarArtifactId); }
          catch (error) { errors.avatar = message(error); delete projected.avatarUrl; }
        }
      } else errors.profile = message(profile.reason);
      if (billing.status === "rejected") errors.billing = message(billing.reason);
      if (usage.status === "rejected") errors.usage = message(usage.reason);
      if (referral.status === "rejected") errors.referral = message(referral.reason);
      if (activity.status === "rejected") errors.activity = message(activity.reason);
      if (sharing.status === "rejected") errors.sharing = message(sharing.reason);
      await context.assertCurrent();
      return { provider: "praxa", profile: projected,
        billing: billing.status === "fulfilled" ? billing.value : null,
        usage: usage.status === "fulfilled" ? usage.value : null,
        activity: activity.status === "fulfilled" ? activity.value : null,
        sharing: sharing.status === "fulfilled" ? sharing.value : null,
        referral: referral.status === "fulfilled" ? referral.value : { available: false, message: errors.referral! },
        capabilities: { editProfile: projected !== null, editAvatar: projected !== null,
          manageSubscription: billing.status === "fulfilled" && Boolean(billing.value.manageUrl) }, errors };
    },
    async updateProfile(raw) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Enter a profile update.");
      const request = raw as Record<string, unknown>;
      if (Object.keys(request).some(key => !["revision", "displayName", "fullName", "username", "bio", "avatarDataUrl"].includes(key))) throw new Error("This profile field is not supported.");
      const { avatarDataUrl, ...fields } = request;
      // Validate the revision and every field before creating an upload.
      const update = ProfileUpdateSchema.parse(fields);
      if (!Object.keys(update).some(key => key !== "revision") && avatarDataUrl === undefined) throw new Error("Change a profile field before saving.");
      const image = avatarDataUrl === undefined ? undefined : imageInput(avatarDataUrl);
      const context = await options.resolveContext();
      if (image) {
        const current = await context.client.profile.get(readOptions());
        await context.assertCurrent();
        if (current.userId !== context.userId || current.revision !== update.revision) throw new Error("Your profile changed. Refresh before saving this photo.");
        const artifact = await context.client.artifacts.upload({ purpose: "profile_avatar", filename: `profile-photo.${image.extension}`,
          mediaType: image.mediaType, data: image.data, idempotencyKey: `profile-photo.${createHash("sha256").update(image.data).digest("hex")}` }, writeOptions());
        await context.assertCurrent();
        if (artifact.state !== "available") throw new Error("Your photo is still uploading. Refresh before saving.");
        update.avatarArtifactId = artifact.id;
      }
      const profile = await context.client.profile.update(update, writeOptions());
      const projected = await projectProfile(context, profile);
      if (image) projected.avatarUrl = avatarDataUrl as string;
      else if (profile.avatarArtifactId) {
        try { projected.avatarUrl = await avatarData(context, profile.avatarArtifactId); }
        catch { delete projected.avatarUrl; }
      }
      await context.assertCurrent();
      return projected;
    },
    async getProfileActivity(raw) {
      if (raw != null && (typeof raw !== "object" || Array.isArray(raw))) throw new Error("Choose a profile activity range.");
      const query = ProfileActivityQuerySchema.parse({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...raw as Record<string, unknown> | undefined });
      const context = await options.resolveContext();
      const result = await context.client.profile.activity.get(query, readOptions());
      await context.assertCurrent();
      return result;
    },
    async getReferralInvitations(range) {
      const query = ReferralInvitationListQuerySchema.parse(range == null ? {} : { range });
      const context = await options.resolveContext();
      const result = await context.client.referrals.list(query, readOptions());
      await context.assertCurrent();
      return result;
    },
    async sendReferralInvitations(raw) {
      const request = ReferralInviteRequestSchema.parse(raw);
      const context = await options.resolveContext();
      const result = await context.client.referrals.invite(request, writeOptions());
      await context.assertCurrent();
      return result;
    },
    async resendReferralInvitation(raw) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Choose an invitation to resend.");
      const { id, ...rest } = raw as Record<string, unknown>;
      const invitationId = ReferralInvitationSchema.shape.id.parse(id);
      const request = ReferralResendRequestSchema.parse(rest);
      const context = await options.resolveContext();
      const result = await context.client.referrals.resend(invitationId, request, writeOptions());
      await context.assertCurrent();
      return result;
    },
    async updateProfileSharing(raw) {
      const request = ProfileSharingUpdateSchema.parse(raw);
      const context = await options.resolveContext();
      const result = await context.client.profile.sharing.update(request, writeOptions());
      await context.assertCurrent();
      return result;
    },
    async manageSubscription() {
      const context = await options.resolveContext();
      const billing = await context.client.billing.get(readOptions());
      await context.assertCurrent();
      if (!billing.manageUrl) throw new Error(billing.provider === "stripe"
        ? "Subscription management is unavailable until Praxa supplies an authenticated billing portal."
        : "There is no subscription management link for this account.");
      const url = new URL(billing.manageUrl);
      if (url.protocol !== "https:" || url.username || url.password) throw new Error("The subscription management link is invalid.");
      await context.assertCurrent();
      await options.openExternal(url.toString());
    },
  };
}
