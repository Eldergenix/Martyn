// All amounts are USD cents. One top-up unit is one prepaid credit.
export const plans = {
  free: { name: 'Free', monthly: 0, annual: 0 },
  pro: { name: 'Pro', monthly: 2499, annual: 20992 },
  ultimate: { name: 'Ultimate', monthly: 8999, annual: 75592 },
} as const
export const creditPrice = 100
export const hostedUnits = { trial: 650, pro: 5000, ultimate: 18000 } as const
export const gpuReplySeconds = 3600
export const gpuUnits = { cold: 500, warm: 60 } as const
export type Plan = keyof typeof plans
export type Interval = 'month' | 'year'
export type HostedModel = { id: string; name: string; input: number; output: number; context: number; maxOutput: number }
export type HostedRequest = {
  id: string; model: string; maxOutput: number
  messages: { role: 'user' | 'assistant'; content: string }[]
}
export type HostedUsage = { pendingId?: string; used: number; limit: number; resets: number }
export type HostedReply = { text: string; usage: HostedUsage; inputTokens: number; outputTokens: number }
export type Purchase = { kind: 'pro' | 'ultimate'; interval?: Interval; trial?: boolean } | { kind: 'portal' } | { kind: 'credits'; quantity: number }
export type Billing = {
  available: boolean
  // Older billing responses only include monthly plans and prepaid credits.
  trialEligible?: boolean
  annualAvailable?: boolean
  interval?: Interval | null
  usage?: HostedUsage | null
  models?: HostedModel[]
  test: boolean
  plan: Plan
  managed: boolean
  status: string | null
  canceling: boolean
  end: number | null
  purchased: number
  held: boolean
  orders: { id: string; title: string; amount: number; approved: number | null; returned: number | null }[]
}
export type BillingAction = Purchase | { kind: 'approve'; id: string } | { kind: 'balance' }

export function stripeHandoff(url: unknown): url is string {
  if (typeof url !== 'string' || !/^https:\/\/(checkout|billing)\.stripe\.com\//.test(url)) return false
  const target = new URL(url)
  if (target.origin === 'https://checkout.stripe.com')
    return /^\/[cg]\/pay\/cs_[a-zA-Z0-9_-]+$/.test(target.pathname)
  if (target.origin !== 'https://billing.stripe.com') return false
  // Stripe can place the portal session in the path or in a query parameter.
  return /^\/p\/session\/[a-zA-Z0-9_-]+$/.test(target.pathname) ||
    (target.pathname === '/p/session' && !!target.searchParams.get('secret'))
}

export type HostedAction = HostedRequest | { id: string; poll: true }
export type HostedResult = HostedReply | {pending:true}

export async function hostedReply(send: (action:HostedAction)=>Promise<HostedResult>, request:HostedAction, signal?:AbortSignal) {
  let result=await send(request)
  // Only poll the existing reservation. Retrying the initial POST could pay for another GPU run.
  const deadline=Date.now()+gpuReplySeconds*1000
  while ('pending' in result) {
    if (Date.now()>deadline) throw new Error('Hosted request timed out. Refresh usage.')
    await new Promise(resolve=>setTimeout(resolve,8000))
    signal?.throwIfAborted()
    result=await send({id:request.id,poll:true})
  }
  return result
}
