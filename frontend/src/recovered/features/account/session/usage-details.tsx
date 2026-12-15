import type { DesktopAccountUsage } from "../../../contracts/desktop-bridge";
import { accountResetLabel, accountUsageMeter } from "./account-overview";

export function AccountUsageDetails({ usage }: { usage: DesktopAccountUsage }) {
  const meter = accountUsageMeter(usage);
  const reset = accountResetLabel(usage.sparks?.resetAt ?? usage.periodEnd);
  return <div className="praxa-profile-menu__usage" role="group" aria-label="Current usage">
    {meter == null ? null : <>
      <div className="praxa-profile-menu__usage-line"><span>Daily Sparks</span><span>{meter.remaining.toLocaleString()} / {meter.limit.toLocaleString()} left</span></div>
      <progress aria-label="Daily Sparks used" max={meter.limit} value={meter.used} />
    </>}
    {usage.sparks?.includedRemaining == null ? null : <div className="praxa-profile-menu__usage-line"><span>Included Sparks</span><span>{usage.sparks.includedRemaining.toLocaleString()} left</span></div>}
    {usage.sparks?.walletBalance == null ? null : <div className="praxa-profile-menu__usage-line"><span>Wallet Sparks</span><span>{usage.sparks.walletBalance.toLocaleString()}</span></div>}
    {usage.modelTokens == null ? null : <div className="praxa-profile-menu__usage-line"><span>Tokens today</span><span>{usage.modelTokens.toLocaleString()}</span></div>}
    {usage.submissions == null ? null : <div className="praxa-profile-menu__usage-line"><span>Tasks today</span><span>{usage.submissions.toLocaleString()}</span></div>}
    {usage.usedCredits == null ? null : <div className="praxa-profile-menu__usage-line"><span>Credits used</span><span>{usage.usedCredits.toLocaleString()}</span></div>}
    {usage.walletCredits == null ? null : <div className="praxa-profile-menu__usage-line"><span>Credits available</span><span>{usage.walletCredits.toLocaleString()}</span></div>}
    {reset == null ? null : <small>{reset}</small>}
  </div>;
}
