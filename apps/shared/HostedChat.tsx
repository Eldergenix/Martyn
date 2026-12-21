import { useEffect, useRef, useState } from 'react'
import { gpuUnits, type HostedAction, type HostedModel, type HostedReply, type HostedRequest } from './plans'

type Props = {
  models: HostedModel[]
  usage: HostedReply['usage']
  trial: boolean
  send: (request: HostedAction, signal: AbortSignal) => Promise<HostedReply>
  onUsage: (usage: HostedReply['usage']) => void
  refresh: () => Promise<void>
}

type Turn = { prompt: string; model: string; text: string; inputTokens: number; outputTokens: number }

export function HostedChat({ models, usage, trial, send, onUsage, refresh }: Props) {
  const [selection, setSelection] = useState(models[0]?.id)
  const [cap, setCap] = useState(String(Math.min(models[0]?.maxOutput ?? 512, 512)))
  const [draft, setDraft] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const log = useRef<HTMLDivElement>(null)
  const sending = useRef<AbortController | null>(null)
  const [recovered, setRecovered] = useState('')
  useEffect(() => () => sending.current?.abort(), [])
  const model = models.find(item => item.id === selection)
  const exhausted = usage.used >= usage.limit
  const percent = exhausted ? 100 : Math.floor(100 * usage.used / usage.limit)
  const maxOutput = Number(cap)
  const validCap = model && Number.isInteger(maxOutput) && maxOutput >= 1 && maxOutput <= model.maxOutput
  const ready = validCap && !usage.pendingId && !pending && !exhausted && draft.trim().length > 0

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [turns])

  async function submit(resumeId?: string) {
    if ((!resumeId && (!ready || !model)) || sending.current) return
    const controller = new AbortController()
    sending.current = controller
    setPending(true)
    setError('')
    const prompt = draft.trim()
    const messages: HostedRequest['messages'] = []
    for (const turn of turns) {
      messages.push({ role: 'user', content: turn.prompt }, { role: 'assistant', content: turn.text })
    }
    messages.push({ role: 'user', content: prompt })
    try {
      const action: HostedAction = resumeId ? { id: resumeId, poll: true } :
        { id: crypto.randomUUID(), model: model!.id, messages, maxOutput }
      const reply = await send(action, controller.signal)
      if (resumeId) setRecovered(reply.text)
      else {
        const { text, inputTokens, outputTokens } = reply
        setTurns([...turns, { prompt, model: model!.name, text, inputTokens, outputTokens }])
        setDraft('')
      }
      onUsage(reply.usage)
    } catch (err) {
      if (controller.signal.aborted) return
      setError(err instanceof Error ? err.message : 'Could not send this message.')
      void refresh()
    } finally {
      sending.current = null
      setPending(false)
    }
  }

  return <section className="mb-hosted" aria-label="Hosted chat">
    <header>
      <h3>Hosted chat</h3>
      <strong>{percent === 0 && usage.used > 0 ? '<1' : percent}% of {trial ? 'trial' : 'monthly'} allowance used</strong>
    </header>
    <progress aria-label="Hosted model usage" max={usage.limit || 1} value={usage.used}/>
    <p>Cloud and desktop share this allowance. Higher-cost models use it faster. {trial ? 'Trial ends' : 'Resets'} {new Date(usage.resets * 1000).toLocaleString()}.</p>
    {usage.pendingId && !pending && <button type="button" onClick={() => submit(usage.pendingId)}>Retrieve pending Glimmer reply</button>}
    {recovered && <div className="mb-log" role="status"><small>Previous Glimmer reply</small><div>{recovered}</div>
      <button type="button" onClick={() => setRecovered('')}>Dismiss</button></div>}
    {!models.length ? <p>Hosted models are currently unavailable.</p> : <>
      <div className="mb-models">
        <label>Model
          <select value={model?.id ?? ''} disabled={pending} onChange={event => {
            const next = models.find(item => item.id === event.target.value)
            if (next) {
              setSelection(next.id)
              setCap(String(Math.min(next.maxOutput, 512)))
              setError('')
            }
          }}>
            {!model && <option value="" disabled>Choose a model</option>}
            {models.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label>Reply limit in tokens
          <input type="number" min={1} step={1} max={model?.maxOutput} value={cap} aria-invalid={!!model && !validCap}
            disabled={pending || !model} onChange={event => setCap(event.target.value)}/>
        </label>
      </div>
      {model && !validCap && <div role="alert">Choose a reply limit from 1 to {model.maxOutput.toLocaleString()} tokens.</div>}
      {model && <p>{model.context.toLocaleString()} tokens of context · Up to {model.maxOutput.toLocaleString()} reply tokens<br/>
        Each 1,000 tokens use {model.input} units for input or {model.output} for output. Each request also uses 0.1 units.</p>}
      {model?.id === 'martyn-glimmer-30b' && <p>GPU time adds {gpuUnits.warm} units within two minutes of the last reply, otherwise {gpuUnits.cold} units. Startup can take several minutes. If you leave, return here within an hour to retrieve the reply before your allowance resets.</p>}
      {turns.length > 0 && <div className="mb-log" role="log" aria-label="Conversation" ref={log} tabIndex={0}>
        {turns.map((turn, index) => <div key={index}>
          <small>You</small>
          <div>{turn.prompt}</div>
          <small>{turn.model} · {turn.inputTokens.toLocaleString()} tokens in · {turn.outputTokens.toLocaleString()} out</small>
          <div>{turn.text}</div>
        </div>)}
      </div>}
      {error && <div role="alert">{error}</div>}
      {exhausted ? <p role="status">You’ve used your {trial ? 'trial' : 'monthly'} allowance.</p> :
        <textarea aria-label="Message for hosted model" placeholder="Ask a question…" rows={3}
          value={draft} disabled={pending} onChange={event => setDraft(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && (event.metaKey || event.ctrlKey)) {
              event.preventDefault()
              void submit()
            }
          }}/>}
      <div className="mb-actions">
        <small role="status">{pending ? 'Waiting for a reply…' : 'Sending shares this chat with the selected model.'}</small>
        {turns.length > 0 && <button type="button" disabled={pending}
          onClick={() => { setTurns([]); setError('') }}>New chat</button>}
        <button type="button" disabled={!ready} onClick={() => submit()}>{pending ? 'Sending…' : 'Send'}</button>
      </div>
    </>}
  </section>
}
