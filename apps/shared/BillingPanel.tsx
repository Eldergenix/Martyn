import { useCallback, useEffect, useRef, useState } from 'react'
import { creditPrice, hostedUnits, plans, type Billing, type BillingAction, type Plan, type HostedAction, type HostedReply } from './plans'
import { HostedChat } from './HostedChat'
import './billing-panel.css'

const money = (cents: number) => '$' + (cents / 100).toFixed(cents % 100 ? 2 : 0)
const human = (error: unknown) => error instanceof Error ? error.message : 'Could not load billing.'
type Props = {
  request: (action: BillingAction) => Promise<Billing | null>
  send?: (request: HostedAction, signal: AbortSignal) => Promise<HostedReply>
}

export function BillingPanel({ request, send }: Props) {
  const [data, setData] = useState<Billing>()
  const [cycle, setCycle] = useState<'month' | 'year'>('month')
  const [quantity, setQuantity] = useState('25')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [confirm, setConfirm] = useState('')
  const [awaiting, setAwaiting] = useState<Billing>()
  const generation = useRef(0)
  const working = useRef(false)
  const latest = useRef(request)
  latest.current = request
  const load = useCallback(async () => {
    if (working.current) return
    const current = ++generation.current
    try {
      const fresh = await latest.current({ kind: 'balance' })
      if (current === generation.current && fresh) {
        setData(fresh)
        setError('')
      }
    } catch (err) {
      if (current === generation.current) setError(human(err))
    }
  }, [])
  useEffect(() => {
    void load()
    window.addEventListener('focus', load)
    return () => { generation.current++; window.removeEventListener('focus', load) }
  }, [load])

  // Stripe can return focus before its signed webhook reaches the workspace.
  // Only the server's balance can confirm a change. Never infer payment from a redirect.
  useEffect(() => {
    if (!awaiting) return
    const poll = window.setInterval(load, 5000)
    const timeout = window.setTimeout(() => {
      setAwaiting(undefined)
      setMessage('Refresh your balance after finishing in Stripe.')
    }, 120000)
    return () => { window.clearInterval(poll); window.clearTimeout(timeout) }
  }, [awaiting, load])
  useEffect(() => {
    if (!awaiting || !data) return
    if (data.plan !== awaiting.plan || data.canceling !== awaiting.canceling ||
        data.interval !== awaiting.interval || data.status !== awaiting.status || data.end !== awaiting.end ||
        data.purchased !== awaiting.purchased || !data.available || data.held) {
      setAwaiting(undefined)
      setMessage('')
    }
  }, [awaiting, data])

  async function act(action: BillingAction) {
    if (working.current) return
    working.current = true
    generation.current++
    setBusy(true)
    setAwaiting(undefined)
    setError('')
    setMessage('')
    try {
      const updated = await request(action)
      if (updated) setData(updated)
      else setAwaiting(data)
      setConfirm('')
      setMessage(updated ? 'Credits applied.' : 'Finish in Stripe. Your plan and balance will refresh automatically.')
    } catch (err) {
      setError(human(err))
    } finally {
      working.current = false
      setBusy(false)
    }
  }

  const disabled = busy || !data?.available || data.held
  const interval = data?.managed ? data.interval ?? 'month' : data?.annualAvailable ? cycle : 'month'
  const trial = data?.status === 'trialing'
  const offer = !!data?.trialEligible && !data.managed && data.available && !data.held
  const amount = Number(quantity)
  const valid = /^\d{1,3}$/.test(quantity) && amount >= 1 && amount <= 500
  return <section className="martyn-billing" aria-label="Plan and credits" aria-busy={busy}>
    <header>
      <h2>Plan and credits</h2>
      <button type="button" onClick={load} disabled={busy}>Refresh balance</button>
    </header>
    {error && <div role="alert">{error}</div>}
    {message && <p role="status">{message}</p>}
    {!data && !error && <p role="status">Loading billing…</p>}
    {data && <>
      {data.managed ? <div className="mb-summary">
        {data.end && (data.status === 'active' || trial) ?
          <p>{trial ? 'Free trial ends' : data.canceling ? 'Access ends' : 'Next renewal'} {new Date(data.end*1000).toLocaleString(undefined, {
            month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
          })}. {data.canceling ? 'Your subscription will not renew.' :
            trial && data.plan !== 'free' && <>Then {money(interval === 'year' ? plans[data.plan].annual : plans[data.plan].monthly)} per {interval} unless you cancel.</>}</p> :
          <p>Subscription status · {data.status?.replaceAll('_', ' ')}. Review your subscription in Stripe.</p>}
        <button type="button" disabled={!data.available || busy}
          onClick={() => act({ kind: 'portal' })}>Manage subscription ↗</button>
      </div> : data.annualAvailable && <div className="mb-cycle" role="group" aria-label="Billing frequency">
        <button type="button" aria-pressed={interval === 'month'} disabled={busy}
          onClick={() => setCycle('month')}>Monthly</button>
        <button type="button" aria-pressed={interval === 'year'} disabled={busy}
          onClick={() => setCycle('year')}>Annual · Save 30%</button>
      </div>}
      {data.held && <p role="alert">A payment is under review. Credit spending and hosted chat are paused.</p>}
      <div className="mb-plans">
        {(Object.keys(plans) as Plan[]).map(key => {
          const plan = plans[key]
          const yearly = key !== 'free' && interval === 'year'
          const price = yearly ? plans[key].annual : plan.monthly
          return <div key={key} className="mb-plan" data-current={data.plan === key}>
            <strong>{plan.name}</strong>
            <span>{money(price)}<small> / {yearly ? 'year' : 'month'}</small></span>
            <small>{key === 'free' ? 'No subscription' : yearly ?
              <>About {money(Math.round(price/12))} per month</> : 'Billed monthly'}</small>
            {data.models && key !== 'free' && <small>{hostedUnits[key].toLocaleString()} hosted units per month</small>}
            {key === data.plan ? <small className="mb-current">{trial && key !== 'free' ? 'Free trial' : 'Current plan'}</small> :
              key !== 'free' && !data.managed && <button type="button" disabled={disabled}
                onClick={() => act({ kind: key, interval, trial: offer })}>{offer ? `Try ${plan.name} free` : `Choose ${plan.name}`} ↗</button>}
          </div>
        })}
      </div>
      {!data.canceling && <p>{offer && <><strong>Try either plan free for 7 days.</strong> Your first subscription includes {hostedUnits.trial} hosted units for the trial. Card required. Cancel during the trial to avoid a charge. </>}
        Paid plans renew {interval === 'year' ? 'every 12 months' : 'monthly'} at the USD price shown until canceled.</p>}
      {send && data.models && data.usage && !data.held && data.plan !== 'free' && <HostedChat
        models={data.models} usage={data.usage} trial={trial} send={send} refresh={load}
        onUsage={usage => {
          generation.current++
          setData(previous => previous?.usage ? { ...previous, usage } : previous)
        }}/>}
      <div className="mb-balance">
        <strong>{data.held ? 'Balance on hold' : data.purchased.toLocaleString() + ' credits available'}</strong>
        <p>Credits are sold separately on all plans and carry over.</p>
      </div>
      <div className="mb-buy">
        <label>Buy credits <input type="number" min="1" max="500" step="1" inputMode="numeric"
          aria-label="Number of credits" value={quantity} onChange={e => setQuantity(e.target.value)} /></label>
        <button type="button" disabled={disabled || !valid} onClick={() => act({ kind: 'credits', quantity: amount })}>
          {valid ? 'Continue to Stripe · ' + money(amount * creditPrice) + ' ↗' : 'Choose 1–500 credits'}
        </button>
      </div>
      <p>One-time purchase · {money(creditPrice)} per credit. Each order shows its price before you approve it.</p>
      {!data.available ? <p>Stripe checkout is unavailable until billing is connected.</p> :
        data.test && <p>Stripe test mode · No real payments</p>}
      {data.orders.length > 0 && <h3>Credit activity</h3>}
      {data.orders.map(order => <div key={order.id} className="mb-order">
        <span>{order.title}<small>{order.amount} credits</small></span>
        {order.returned ? 'Returned' : order.approved ? 'Paid' :
          confirm === order.id ? <>
            <button type="button" onClick={() => setConfirm('')}>Cancel</button>
            <button type="button" disabled={disabled} onClick={() => act({kind: 'approve', id: order.id})}>Spend {order.amount} credits</button>
          </> : <button type="button" disabled={disabled || order.amount > data.purchased}
            onClick={() => setConfirm(order.id)}>{order.amount > data.purchased ? 'Insufficient credits' : 'Review'}</button>}
      </div>)}
    </>}
  </section>
}
