import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react'
import {
  CHEER,
  assignmentsOn,
  feed,
  localDate,
  myDare,
  myPick,
  nameOf,
  streakFor,
  todayPrompt,
  type Assignment,
  type FeedEntry,
  type GroupSnapshot,
} from './game'
import { supabase } from './lib/supabase'
import { useAction } from './useAction'
import { useGroupSnapshot } from './useGroupSnapshot'
import { Arrow, Mark } from './ui'

type Props = { groupId: string; me: string; onLeave: () => void }
type Ctx = { snap: GroupSnapshot; me: string; reload: () => Promise<void> }

const TABS = [
  { id: 'today', label: 'Today', icon: <path d="M12 3v2M12 19v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M3 12h2M19 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" /> },
  { id: 'feed', label: 'Feed', icon: <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" /> },
  { id: 'lists', label: 'Lists', icon: <path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" /> },
  { id: 'group', label: 'Group', icon: <path d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.5a6.5 6.5 0 0 1 3.5 5.5" /> },
] as const
type Tab = (typeof TABS)[number]['id']

export function GroupScreen({ groupId, me, onLeave }: Props) {
  const { state, reload } = useGroupSnapshot(groupId)
  const burst = useNewCompletionBurst(state.status === 'ready' ? state.snap : null)
  const [tab, setTab] = useState<Tab>('today')

  if (state.status === 'loading') return <main className="shell center" aria-busy="true" />
  if (state.status === 'error')
    return (
      <main className="shell center">
        <p className="error">{state.message}</p>
        <button className="btn" onClick={onLeave}>
          Back to my groups
        </button>
      </main>
    )

  const ctx = { snap: state.snap, me, reload }
  // Every tab stays mounted so drafts and realtime updates survive switching.
  return (
    <>
      <main className="shell group-shell">
        <header className="topbar">
          <button className="icon-btn" onClick={onLeave} aria-label="All groups">
            <Icon>
              <path d="M15 5l-7 7 7 7" />
            </Icon>
          </button>
          <h1 className="topbar-title">{state.snap.group.name}</h1>
          <span className="topbar-spacer" />
        </header>
        <div hidden={tab !== 'today'}>
          <Today {...ctx} />
        </div>
        <div hidden={tab !== 'feed'}>
          <Feed {...ctx} />
        </div>
        <div hidden={tab !== 'lists'}>
          <Lists {...ctx} />
        </div>
        <div hidden={tab !== 'group'}>
          <Members {...ctx} />
        </div>
        {burst > 0 && <Burst key={burst} />}
      </main>
      <nav className="tabbar" aria-label="Sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            className="tab"
            aria-current={tab === t.id ? 'page' : undefined}
            onClick={() => {
              setTab(t.id)
              window.scrollTo({ top: 0 })
            }}
          >
            <Icon>{t.icon}</Icon>
            {t.label}
          </button>
        ))}
      </nav>
    </>
  )
}

/** Counts completions that arrived after the first load, so each one can fire a burst. */
function useNewCompletionBurst(snap: GroupSnapshot | null): number {
  const seen = useRef<Set<string> | null>(null)
  const [burst, setBurst] = useState(0)
  useEffect(() => {
    if (!snap) return
    const ids = snap.completions.map((c) => c.id)
    if (seen.current && ids.some((id) => !seen.current!.has(id))) setBurst((n) => n + 1)
    seen.current = new Set(ids)
  }, [snap])
  return burst
}

function PageHead({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="page-head">
      <h2 className="page-title">{title}</h2>
      <p className="sub">{sub}</p>
    </div>
  )
}

function Members({ snap, me }: Ctx) {
  const [copied, setCopied] = useState(false)
  const today = localDate()
  const code = snap.group.invite_code

  const copy = async () => {
    const link = `${window.location.origin}${window.location.pathname}?code=${code}`
    try {
      await navigator.clipboard.writeText(link)
    } catch {
      window.prompt('Copy this invite link', link)
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <section className="stack-lg">
      <PageHead title="Group" sub={`${snap.members.length} ${snap.members.length === 1 ? 'member' : 'members'}`} />
      <div className="row-item invite">
        <span className="square-icon" aria-hidden="true">
          <Icon>
            <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
          </Icon>
        </span>
        <div className="row-text">
          <p className="row-name">Invite friends</p>
          <p className="row-meta">
            Code <span className="invite-code">{code}</span>
          </p>
        </div>
        <button className="pill soft" onClick={copy} aria-label="Copy invite link">
          {copied ? 'Copied!' : 'Copy link'}
        </button>
      </div>
      <div>
        <h3 className="section-title">Members</h3>
        <ul className="rows">
          {snap.members.map((m) => (
            <li key={m.user_id} className="row-item member">
              <Avatar id={m.user_id} name={m.display_name} />
              <div className="row-text">
                <p className="row-name">
                  {m.display_name}
                  {m.user_id === me && <span className="row-aside"> · You</span>}
                </p>
                <p className="row-meta streak">
                  <StreakCount n={streakFor(snap, m.user_id, today)} /> day streak
                </p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

function Today({ snap, me, reload }: Ctx) {
  const today = localDate()
  const prompt = todayPrompt(snap, today)
  const todays = assignmentsOn(snap, today)
  const generate = useAction()

  if (!prompt || todays.length === 0) {
    const fearCount = snap.items.filter((i) => i.is_active).length
    return (
      <section className="stack-lg">
        <PageHead title="Today" sub={`${monthDay(today)} · Nobody has dared yet today.`} />
        <div className="today card stack">
          <div className="hero-tile" aria-hidden="true">
            <Mark />
          </div>
          <div className="stack-xs">
            <h3 className="card-title">Deal today's dares</h3>
            <p className="sub">
              {prompt
                ? "Nobody had a list when today's dares went out. Add fears in Lists, then deal again."
                : 'Each friend picks one fear from your list. You find out what you got.'}
            </p>
          </div>
          <div className="helper-row">
            <span className="dot-label">
              {fearCount} {fearCount === 1 ? 'fear' : 'fears'} listed
            </span>
            <span className="small muted">No need to decide anything now</span>
          </div>
          <button
            className="btn primary"
            disabled={generate.busy || fearCount === 0}
            onClick={() =>
              void generate.run(async () => {
                const res = await supabase.rpc('generate_daily_prompt', { p_group_id: snap.group.id, p_date: today })
                await reload()
                return res
              })
            }
          >
            {generate.busy ? 'Dealing…' : "Generate today's dare"} {!generate.busy && <Arrow />}
          </button>
          {fearCount === 0 && <p className="muted">Add at least one fear in Lists first.</p>}
          {generate.error && <p className="error">{generate.error}</p>}
        </div>
      </section>
    )
  }

  const dare = myDare(snap, me, today)
  const pick = myPick(snap, me, today)
  const itemTitle = (a: Assignment) => snap.items.find((i) => i.id === a.fear_item_id)?.title ?? 'a dare'

  return (
    <section className="stack-lg">
      <PageHead title="Today" sub={`${monthDay(prompt.prompt_date)} · Today's dares are out.`} />
      <div className="stack">
        <h3 className="section-title banner">Your dare</h3>
        {dare ? (
          <DareCard key={dare.id} snap={snap} me={me} reload={reload} dare={dare} />
        ) : (
          <div className="card muted">
            {snap.items.some((i) => i.user_id === me)
              ? "You added your list after today's dares went out. A friend picks for you tomorrow."
              : 'Your list was empty, so nobody could pick for you today. Add a fear in Lists for tomorrow.'}
          </div>
        )}
      </div>
      <div className="stack">
        <h3 className="section-title">Everyone's dares</h3>
        {pick && (
          <p className="you-picked">
            You picked for <b>{nameOf(snap, pick.assignee_id)}</b>: {itemTitle(pick)}
          </p>
        )}
        <ul className="rows picks">
          {todays.map((a) => {
            const done = a.status === 'completed'
            return (
              <li key={a.id} className="row-item">
                <Avatar id={a.assignee_id} name={nameOf(snap, a.assignee_id)} />
                <div className="row-text">
                  <p className="row-name">
                    {nameOf(snap, a.assignee_id)}
                    <span className="row-aside"> · picked by {a.picker_id ? nameOf(snap, a.picker_id) : 'the universe'}</span>
                  </p>
                  <p className="row-title">{itemTitle(a)}</p>
                </div>
                <span className={done ? 'status done' : 'status'} aria-label={a.status}>
                  {done ? '✓ Done' : 'Pending'}
                </span>
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}

/** The lime glow behind the mark grows with how much you've been avoiding it (1-5). */
const GLOW = [0.08, 0.13, 0.18, 0.24, 0.32]

function DareCard({ snap, me, reload, dare }: Ctx & { dare: Assignment }) {
  const [proving, setProving] = useState(false)
  const [proof, setProof] = useState('')
  const [celebrating, setCelebrating] = useState(false)
  const complete = useAction()
  const item = snap.items.find((i) => i.id === dare.fear_item_id)
  const done = dare.status === 'completed'
  const myProof = snap.completions.find((c) => c.assignment_id === dare.id)?.proof_text
  const picker = dare.picker_id ? nameOf(snap, dare.picker_id) : null
  const level = Math.min(Math.max(item?.difficulty ?? 3, 1), 5)
  const [month, day] = monthDay(localDate()).split(' ')

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const ok = await complete.run(async () => {
      const res = await supabase.rpc('complete_assignment', { p_assignment_id: dare.id, p_proof_text: proof.trim() })
      await reload()
      return res
    })
    if (ok) setCelebrating(true)
  }

  return (
    <article className={done ? 'dare listing flip done' : 'dare listing flip'}>
      <div className="visual" style={{ '--glow': GLOW[level - 1] } as CSSProperties}>
        <span className="badge">
          <span className="spark">✦</span> {picker ? `${picker} picked for you` : 'The universe picked'}
        </span>
        {done && <span className="badge good">✓ Done</span>}
        <Mark className="visual-mark" />
        <span className="visual-level">Avoiding it {level}/5</span>
      </div>
      <div className="listing-body">
        <div className="stack-xs">
          <p className="dare-title">{item?.title ?? 'a dare'}</p>
          <p className="sub">From your list</p>
        </div>
        <div className="stats">
          <Stat value={item ? `${item.difficulty}/5` : '–'} label="Difficulty" />
          <Stat value={<StreakCount n={streakFor(snap, me, localDate())} />} label="Streak" />
          <Stat value={picker ?? 'Universe'} label="Picked by" />
        </div>
        <div className="why">
          <p className="why-title">
            <span className="spark">✦</span> {done ? 'Your proof' : 'Why this one'}
          </p>
          <p>
            {done
              ? myProof
                ? `“${myProof}”`
                : 'Done, no words needed.'
              : `You rated this ${item?.difficulty ?? '?'}/5 dread. ${picker ?? 'The universe'} thinks today's the day.`}
          </p>
        </div>
        <div className="divider" />
        <div className="detail-row">
          <div className="detail-date">
            <span>{month}</span>
            <span className="detail-day">{day}</span>
          </div>
          <div className="detail-main">
            <p className="row-name">{done ? 'Done today' : 'Due tonight'}</p>
            {done ? (
              <p className="row-meta">Cheers land in the feed.</p>
            ) : proving ? (
              <p className="row-meta">Proof is optional.</p>
            ) : (
              <button className="link-btn" onClick={() => setProving(true)}>
                Done — prove it <Arrow />
              </button>
            )}
          </div>
        </div>
        {!done && proving && (
          <form className="stack" onSubmit={submit}>
            <div className="compose">
              <textarea
                autoFocus
                maxLength={500}
                rows={3}
                value={proof}
                onChange={(e) => setProof(e.target.value)}
                placeholder="How did it go? (optional)"
                aria-label="Proof"
              />
              <div className="compose-foot">
                <button type="button" className="text-btn" onClick={() => setProving(false)}>
                  Cancel
                </button>
                <span className="small muted">{proof.length}/500</span>
              </div>
            </div>
            <button className="btn primary" disabled={complete.busy}>
              {complete.busy ? 'Posting…' : 'Post it'} {!complete.busy && <Arrow />}
            </button>
          </form>
        )}
        {complete.error && <p className="error">{complete.error}</p>}
      </div>
      {celebrating && (
        <Sheet onClose={() => setCelebrating(false)} labelledBy="dare-done-title">
          <span className="check-circle" aria-hidden="true">
            <Icon>
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </Icon>
          </span>
          <h2 id="dare-done-title" className="title">
            Dare done
          </h2>
          <p className="sub">Your group just saw it. Cheers will roll in on the feed.</p>
          <button className="btn primary compact" onClick={() => setCelebrating(false)} autoFocus>
            Back to dares
          </button>
        </Sheet>
      )}
    </article>
  )
}

function Sheet({ onClose, labelledBy, children }: { onClose: () => void; labelledBy: string; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="scrim" onClick={onClose}>
      <div className="success-sheet" role="dialog" aria-modal="true" aria-labelledby={labelledBy} onClick={(e) => e.stopPropagation()}>
        <div className="grabber" />
        {children}
      </div>
    </div>
  )
}

function Stat({ value, label }: { value: ReactNode; label: string }) {
  return (
    <div className="stat">
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  )
}

function Feed({ snap, me, reload }: Ctx) {
  const entries = feed(snap, me)
  return (
    <section className="stack-lg">
      <PageHead title="Feed" sub="Every dare your group finished." />
      {entries.length === 0 ? (
        <div className="empty">
          <p className="card-title">Nothing yet</p>
          <p className="sub">Be the first to do your dare.</p>
        </div>
      ) : (
        <ul className="rows feed">
          {entries.map((e) => (
            <FeedItem key={e.completion.id} entry={e} snap={snap} me={me} reload={reload} />
          ))}
        </ul>
      )}
    </section>
  )
}

function FeedItem({ entry, snap, me, reload }: Ctx & { entry: FeedEntry }) {
  const cheer = useAction()
  const toggle = () =>
    void cheer.run(async () => {
      const res = entry.cheeredByMe
        ? await supabase
            .from('cheers')
            .delete()
            .match({ completion_id: entry.completion.id, user_id: me, emoji: CHEER })
        : await supabase
            .from('cheers')
            .insert({ completion_id: entry.completion.id, group_id: snap.group.id, user_id: me, emoji: CHEER })
      await reload()
      return res
    })

  return (
    <li className="row-item feed-item">
      <Avatar id={entry.completion.user_id} name={entry.assigneeName} />
      <div className="row-text stack-sm">
        <div>
          <p className="row-name">
            <b>{entry.assigneeName}</b> just did <b className="row-title">{entry.title}</b>
          </p>
          <p className="row-meta">picked by {entry.pickerName ?? 'the universe'}</p>
        </div>
        {entry.completion.proof_text && <p className="proof">“{entry.completion.proof_text}”</p>}
        <button
          className={entry.cheeredByMe ? 'cheer on' : 'cheer'}
          aria-pressed={entry.cheeredByMe}
          disabled={entry.isMine || cheer.busy}
          title={entry.isMine ? "You can't cheer yourself" : 'Cheer'}
          onClick={toggle}
        >
          <Icon>
            <path d={FLAME} />
          </Icon>
          Cheer <span key={entry.cheerCount} className="count">{entry.cheerCount}</span>
        </button>
        {cheer.error && <p className="error">{cheer.error}</p>}
      </div>
    </li>
  )
}

function Lists({ snap, me, reload }: Ctx) {
  const members = [...snap.members].sort((a, b) => Number(b.user_id === me) - Number(a.user_id === me))
  return (
    <section className="stack-lg">
      <PageHead title="Lists" sub="One list each. Friends pick from yours." />
      {members.map((m) => {
        const items = snap.items.filter((i) => i.user_id === m.user_id && i.is_active)
        const mine = m.user_id === me
        return (
          <div key={m.user_id} className="card stack">
            <div className="list-head">
              <Avatar id={m.user_id} name={m.display_name} />
              <div className="row-text">
                <h3 className="card-title">{mine ? 'Your list' : `${m.display_name}'s list`}</h3>
                <p className="row-meta">
                  {items.length} {items.length === 1 ? 'fear' : 'fears'}
                </p>
              </div>
            </div>
            {items.length === 0 ? (
              <p className="muted">{mine ? 'Nothing yet. What are you avoiding?' : 'Nothing yet.'}</p>
            ) : (
              <ul className="items">
                {items.map((i) => (
                  <li key={i.id}>
                    <span>{i.title}</span>
                    <Difficulty value={i.difficulty} />
                  </li>
                ))}
              </ul>
            )}
            {mine && <AddItem snap={snap} me={me} reload={reload} />}
          </div>
        )
      })}
    </section>
  )
}

function AddItem({ snap, me, reload }: Ctx) {
  const [title, setTitle] = useState('')
  const [difficulty, setDifficulty] = useState(2)
  const add = useAction()

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const ok = await add.run(async () => {
      const res = await supabase
        .from('fear_items')
        .insert({ group_id: snap.group.id, user_id: me, title: title.trim(), difficulty })
      await reload()
      return res
    })
    if (ok) setTitle('')
  }

  return (
    <form className="add stack" onSubmit={submit}>
      <p className="eyebrow">Add a fear</p>
      <input
        aria-label="New fear"
        required
        maxLength={120}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Call my dentist"
      />
      <p className="eyebrow">How much dread?</p>
      <div className="chips" role="radiogroup" aria-label="Dread">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={difficulty === n}
            className="chip"
            onClick={() => setDifficulty(n)}
          >
            {difficulty !== n && (
              <span className="plus" aria-hidden="true">
                +
              </span>
            )}
            {n}
          </button>
        ))}
      </div>
      <p className="small muted">1 is a shrug. 5 is a cold sweat.</p>
      <button className="btn primary" disabled={add.busy || !title.trim()}>
        {add.busy ? 'Adding…' : 'Add to my list'} {!add.busy && <Arrow />}
      </button>
      {add.error && <p className="error">{add.error}</p>}
    </form>
  )
}

function Difficulty({ value }: { value: number }) {
  return (
    <span className="difficulty" aria-label={`difficulty ${value}`} title={`difficulty ${value}`}>
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} className={i < value ? 'pip on' : 'pip'} />
      ))}
    </span>
  )
}

const AVATAR_TINTS = [
  ['#2a2f0b', '#e4f222'],
  ['#13243f', '#8db8ff'],
  ['#0f2e29', '#62e3cc'],
  ['#28193f', '#c7abff'],
  ['#331628', '#ff9fd4'],
]

function Avatar({ id, name }: { id: string; name: string }) {
  const sum = [...id].reduce((s, c) => s + c.charCodeAt(0), 0)
  const [bg, fg] = AVATAR_TINTS[sum % AVATAR_TINTS.length]
  return (
    <span className="avatar" style={{ background: bg, color: fg }} aria-hidden="true">
      {name.trim().charAt(0).toUpperCase() || '?'}
    </span>
  )
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

const BURST = ['✦', '●', '▲', '✦', '■', '✶']
const FLAME = 'M12 21c-3.9 0-6.5-2.6-6.5-6.2 0-3.4 2.6-5.6 4-8.8.5 1.8 1.5 3 2.7 3.6.3-2.4 1.6-4.6 3.3-6.1-.1 3.9 3 6.3 3 10.6 0 4.1-2.6 6.9-6.5 6.9z'

function StreakCount({ n }: { n: number }) {
  return (
    <span className="streak-count">
      <Icon>
        <path d={FLAME} />
      </Icon>
      {n}
    </span>
  )
}

function Burst() {
  const [pieces] = useState(() =>
    Array.from({ length: 28 }, (_, i) => ({
      glyph: BURST[i % BURST.length],
      x: Math.round((Math.random() - 0.5) * 320),
      y: Math.round(-160 - Math.random() * 260),
      r: Math.round((Math.random() - 0.5) * 540),
      delay: Math.round(Math.random() * 150),
    })),
  )
  return (
    <div className="burst" aria-hidden="true">
      {pieces.map((p, i) => (
        <span
          key={i}
          style={{ '--x': `${p.x}px`, '--y': `${p.y}px`, '--r': `${p.r}deg`, animationDelay: `${p.delay}ms` } as CSSProperties}
        >
          {p.glyph}
        </span>
      ))}
    </div>
  )
}

function monthDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}
