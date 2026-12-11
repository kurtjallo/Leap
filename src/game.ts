import type { Tables } from './lib/database.types'

export type Group = Tables<'groups'>
export type FearItem = Tables<'fear_items'>
export type DailyPrompt = Tables<'daily_prompts'>
export type Assignment = Tables<'assignments'>
export type Completion = Tables<'completions'>
export type Cheer = Tables<'cheers'>
export type Member = { user_id: string; role: string; display_name: string }

/** Everything the client knows about one group. Always replaced whole, never patched. */
export type GroupSnapshot = {
  group: Group
  members: Member[]
  items: FearItem[]
  prompts: DailyPrompt[]
  assignments: Assignment[]
  completions: Completion[]
  cheers: Cheer[]
}

export const CHEER = '🔥'

/** YYYY-MM-DD in the browser's time zone. */
export function localDate(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** The calendar day before a YYYY-MM-DD date. */
export function previousDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

export function nameOf(snap: GroupSnapshot, userId: string | null): string {
  return snap.members.find((m) => m.user_id === userId)?.display_name ?? 'Someone'
}

export function todayPrompt(snap: GroupSnapshot, date: string): DailyPrompt | undefined {
  return snap.prompts.find((p) => p.prompt_date === date)
}

export function assignmentsOn(snap: GroupSnapshot, date: string): Assignment[] {
  const prompt = todayPrompt(snap, date)
  return prompt ? snap.assignments.filter((a) => a.daily_prompt_id === prompt.id) : []
}

/** The dare a friend picked for me today. */
export function myDare(snap: GroupSnapshot, me: string, date: string): Assignment | undefined {
  return assignmentsOn(snap, date).find((a) => a.assignee_id === me)
}

/** The dare I picked for a friend today. */
export function myPick(snap: GroupSnapshot, me: string, date: string): Assignment | undefined {
  return assignmentsOn(snap, date).find((a) => a.picker_id === me)
}

/**
 * Consecutive calendar days, ending today, on which the user completed that day's dare.
 * If today's dare is not done yet the streak still counts back from yesterday.
 */
export function streakFor(snap: GroupSnapshot, userId: string, today: string): number {
  const promptDate = new Map(snap.prompts.map((p) => [p.id, p.prompt_date]))
  const doneDates = new Set(
    snap.assignments
      .filter((a) => a.assignee_id === userId && a.status === 'completed')
      .map((a) => promptDate.get(a.daily_prompt_id)),
  )
  let day = doneDates.has(today) ? today : previousDate(today)
  let streak = 0
  while (doneDates.has(day)) {
    streak += 1
    day = previousDate(day)
  }
  return streak
}

export type FeedEntry = {
  completion: Completion
  title: string
  assigneeName: string
  /** null when the universe picked (solo group). */
  pickerName: string | null
  cheerCount: number
  cheeredByMe: boolean
  isMine: boolean
}

/** Completions, newest first, ready to render. */
export function feed(snap: GroupSnapshot, me: string): FeedEntry[] {
  return [...snap.completions]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((completion) => {
      const assignment = snap.assignments.find((a) => a.id === completion.assignment_id)
      const item = snap.items.find((i) => i.id === assignment?.fear_item_id)
      const cheers = snap.cheers.filter((c) => c.completion_id === completion.id && c.emoji === CHEER)
      return {
        completion,
        title: item?.title ?? 'a dare',
        assigneeName: nameOf(snap, completion.user_id),
        pickerName: assignment?.picker_id ? nameOf(snap, assignment.picker_id) : null,
        cheerCount: cheers.length,
        cheeredByMe: cheers.some((c) => c.user_id === me),
        isMine: completion.user_id === me,
      }
    })
}
