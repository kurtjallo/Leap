import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './lib/supabase'
import { GroupScreen } from './GroupScreen'
import { useAction } from './useAction'
import { Arrow, DEMO_CODE, Hero } from './ui'

type Screen =
  | { kind: 'welcome' }
  | { kind: 'choose-group'; inviteCode?: string; startOwn: boolean }
  | { kind: 'group'; groupId: string }

function screenFor(session: Session | null, params: URLSearchParams): Screen {
  if (!session) return { kind: 'welcome' }
  const groupId = params.get('g')
  if (groupId) return { kind: 'group', groupId }
  return { kind: 'choose-group', inviteCode: params.get('code') ?? undefined, startOwn: params.has('start') }
}

type Go = (params: Record<string, string>, opts?: { replace?: boolean }) => void

function useUrlParams(): [URLSearchParams, Go] {
  const [search, setSearch] = useState(window.location.search)
  useEffect(() => {
    const sync = () => setSearch(window.location.search)
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])
  const go = useCallback<Go>((params, opts) => {
    const query = new URLSearchParams(params).toString()
    const url = query ? `?${query}` : window.location.pathname
    if (opts?.replace) window.history.replaceState(null, '', url)
    else window.history.pushState(null, '', url)
    setSearch(window.location.search)
  }, [])
  return [new URLSearchParams(search), go]
}

export function App() {
  // undefined = still restoring the session from storage
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [params, go] = useUrlParams()

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next))
    return () => data.subscription.unsubscribe()
  }, [])

  if (session === undefined) return <main className="shell center" aria-busy="true" />

  const screen = screenFor(session, params)
  switch (screen.kind) {
    case 'welcome':
      return <WelcomeScreen invited={params.has('code')} />
    case 'choose-group':
      return <ChooseGroupScreen key={String(screen.startOwn)} inviteCode={screen.inviteCode} startOwn={screen.startOwn} go={go} />
    case 'group':
      return (
        <GroupScreen
          key={screen.groupId}
          groupId={screen.groupId}
          me={session!.user.id}
          onLeave={() => go({})}
          onStartOwn={() => go({ start: '1' })}
        />
      )
  }
}

const HOW_IT_WORKS = [
  "List things you've been putting off.",
  'Every morning a friend picks one for you. You never pick your own.',
  'Do it, post proof, keep the group streak alive.',
]

function WelcomeScreen({ invited }: { invited: boolean }) {
  const [name, setName] = useState('')
  const { run, busy, error } = useAction()

  const submit = (e: FormEvent) => {
    e.preventDefault()
    void run(() => supabase.auth.signInAnonymously({ options: { data: { display_name: name.trim() } } }))
  }

  return (
    <main className="onboard">
      <Hero>Your friends pick what you finally do.</Hero>
      <form className="sheet" onSubmit={submit}>
        <div className="grabber" />
        <section className="section" aria-labelledby="how-title">
          <h2 id="how-title" className="eyebrow">
            How it works
          </h2>
          <ol className="steps">
            {HOW_IT_WORKS.map((step, i) => (
              <li key={i}>
                <span className="step-num" aria-hidden="true">
                  {i + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
        </section>
        <div className="divider" />
        <label className="field">
          <span className="field-label">What should friends call you?</span>
          <input autoFocus required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="Your first name" />
        </label>
        {invited && <p className="sub">A friend invited you. You'll join their group next.</p>}
        <button className="btn primary" disabled={busy || !name.trim()}>
          {busy ? 'Starting…' : 'Get started'} {!busy && <Arrow />}
        </button>
        {error && <p className="error">{error}</p>}
      </form>
    </main>
  )
}

function ChooseGroupScreen({ inviteCode, startOwn, go }: { inviteCode?: string; startOwn: boolean; go: Go }) {
  const [open, setOpen] = useState<'create' | 'join' | null>(startOwn ? 'create' : inviteCode ? 'join' : null)
  const [groupName, setGroupName] = useState('')
  const [code, setCode] = useState(inviteCode ?? '')
  const [mine, setMine] = useState<{ id: string; name: string }[]>([])
  const create = useAction()
  const join = useAction()
  const demo = useAction()

  const joinWith = useCallback(
    (run: typeof join.run, value: string) =>
      run(async () => {
        const res = await supabase.rpc('join_group', { p_code: value })
        if (!res.error) go({ g: res.data }, { replace: true })
        return res
      }),
    [go],
  )

  // An invite link joins on arrival, once.
  const autoJoined = useRef(false)
  useEffect(() => {
    if (!inviteCode || autoJoined.current) return
    autoJoined.current = true
    void joinWith(join.run, inviteCode)
  }, [inviteCode, joinWith, join.run])

  useEffect(() => {
    void supabase
      .from('groups')
      .select('id, name')
      .order('created_at', { ascending: false })
      .then(({ data }) => setMine(data ?? []))
  }, [])

  const submitCreate = (e: FormEvent) => {
    e.preventDefault()
    void create.run(async () => {
      const res = await supabase.rpc('create_group', { p_name: groupName.trim() })
      if (!res.error) go({ g: res.data.id })
      return res
    })
  }

  const submitJoin = (e: FormEvent) => {
    e.preventDefault()
    void joinWith(join.run, code)
  }

  return (
    <main className="onboard">
      <Hero eyebrow="Leap is played with friends">Pick a group to play in.</Hero>
      <div className="sheet">
        <div className="grabber" />
        {inviteCode && join.busy && <p className="sub">Joining {inviteCode.toUpperCase()}…</p>}

        {mine.length > 0 && (
          <section className="section">
            <h2 className="eyebrow">Your groups</h2>
            <div className="group-list">
              {mine.map((g) => (
                <button key={g.id} className="group-row" onClick={() => go({ g: g.id })}>
                  <span className="square-icon" aria-hidden="true">
                    {g.name.trim().charAt(0).toUpperCase()}
                  </span>
                  <span className="name">{g.name}</span>
                  <Arrow />
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="section">
          {mine.length > 0 && <h2 className="eyebrow">Or start something new</h2>}

          <div className="choice recommended">
            <span className="choice-badge">Recommended</span>
            <h3 className="choice-title">See it in action</h3>
            <p className="sub">Join a demo group with 5 friends already playing.</p>
            <button className="btn primary" disabled={demo.busy} onClick={() => void joinWith(demo.run, DEMO_CODE)}>
              {demo.busy ? 'Opening…' : 'Open the demo'} {!demo.busy && <Arrow />}
            </button>
            {demo.error && <p className="error">{demo.error}</p>}
          </div>

          <div className="choice">
            <h3 className="choice-title">Start a group</h3>
            <p className="sub">You'll get a link to send your friends.</p>
            {open === 'create' ? (
              <form className="stack" onSubmit={submitCreate}>
                <input
                  autoFocus
                  aria-label="Group name"
                  required
                  maxLength={60}
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="Name it, like Roommates"
                />
                <button className="btn" disabled={create.busy || !groupName.trim()}>
                  {create.busy ? 'Creating…' : 'Create group'}
                </button>
                {create.error && <p className="error">{create.error}</p>}
              </form>
            ) : (
              <button className="btn" onClick={() => setOpen('create')}>
                Create a group
              </button>
            )}
          </div>

          <div className="choice">
            <h3 className="choice-title">Join with a code</h3>
            <p className="sub">A friend sent you one.</p>
            {open === 'join' ? (
              <form className="stack" onSubmit={submitJoin}>
                <input
                  autoFocus={!inviteCode}
                  aria-label="Invite code"
                  className="code-input"
                  required
                  maxLength={12}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="ABC234"
                />
                <button className="btn" disabled={join.busy || !code.trim()}>
                  {join.busy ? 'Joining…' : 'Join group'}
                </button>
                {join.error && <p className="error">{join.error}</p>}
              </form>
            ) : (
              <button className="btn" onClick={() => setOpen('join')}>
                Enter a code
              </button>
            )}
          </div>
        </section>
      </div>
    </main>
  )
}
