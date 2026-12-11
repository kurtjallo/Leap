import { describe, expect, it } from 'vitest'
import { feed, localDate, myDare, myPick, streakFor, type GroupSnapshot } from './game'

const KURT = 'kurt'
const KAV = 'kav'
const T = '2026-01-01T00:00:00Z'

/** Builds a two-player group where `done` lists, per date, who completed their dare. */
function snapshot(days: Record<string, string[]>): GroupSnapshot {
  const snap: GroupSnapshot = {
    group: { id: 'g', name: 'Grindset', invite_code: 'ABC234', created_by: KURT, created_at: T },
    members: [
      { user_id: KURT, role: 'admin', display_name: 'Kurt' },
      { user_id: KAV, role: 'member', display_name: 'Kav' },
    ],
    items: [
      { id: 'i-kurt', group_id: 'g', user_id: KURT, title: 'Solve one LeetCode', difficulty: 3, is_active: true, created_at: T },
      { id: 'i-kav', group_id: 'g', user_id: KAV, title: 'Bike ride', difficulty: 2, is_active: true, created_at: T },
    ],
    prompts: [],
    assignments: [],
    completions: [],
    cheers: [],
  }
  for (const [date, done] of Object.entries(days)) {
    const promptId = `p-${date}`
    snap.prompts.push({ id: promptId, group_id: 'g', prompt_date: date, theme: null, created_at: `${date}T08:00:00Z` })
    for (const [assignee, picker] of [[KURT, KAV], [KAV, KURT]]) {
      const completed = done.includes(assignee)
      const id = `a-${date}-${assignee}`
      snap.assignments.push({
        id,
        daily_prompt_id: promptId,
        group_id: 'g',
        picker_id: picker,
        assignee_id: assignee,
        fear_item_id: `i-${assignee}`,
        status: completed ? 'completed' : 'pending',
        completed_at: completed ? `${date}T12:00:00Z` : null,
        created_at: `${date}T08:00:00Z`,
      })
      if (completed) {
        snap.completions.push({
          id: `c-${date}-${assignee}`,
          assignment_id: id,
          group_id: 'g',
          user_id: assignee,
          proof_photo_path: null,
          proof_text: `proof ${date}`,
          created_at: `${date}T12:00:00Z`,
        })
      }
    }
  }
  return snap
}

describe('localDate', () => {
  it('formats the local calendar day', () => {
    expect(localDate(new Date(2026, 11, 3, 23, 59))).toBe('2026-12-03')
  })
})

describe('myDare and myPick', () => {
  it('find the assignment for me and the one I picked', () => {
    const snap = snapshot({ '2026-12-10': [] })
    expect(myDare(snap, KURT, '2026-12-10')?.fear_item_id).toBe('i-kurt')
    expect(myPick(snap, KURT, '2026-12-10')?.assignee_id).toBe(KAV)
    expect(myDare(snap, KURT, '2026-12-11')).toBeUndefined()
  })
})

describe('streakFor', () => {
  it('is zero with no completions', () => {
    expect(streakFor(snapshot({ '2026-12-10': [] }), KURT, '2026-12-10')).toBe(0)
  })

  it('counts today once it is done', () => {
    expect(streakFor(snapshot({ '2026-12-10': [KURT] }), KURT, '2026-12-10')).toBe(1)
  })

  it('counts back from yesterday while today is still pending', () => {
    const snap = snapshot({ '2026-12-08': [KURT], '2026-12-09': [KURT], '2026-12-10': [] })
    expect(streakFor(snap, KURT, '2026-12-10')).toBe(2)
  })

  it('breaks on a missed day', () => {
    const snap = snapshot({ '2026-12-07': [KURT], '2026-12-08': [], '2026-12-09': [KURT], '2026-12-10': [KURT] })
    expect(streakFor(snap, KURT, '2026-12-10')).toBe(2)
  })

  it('breaks on a day with no prompt at all', () => {
    const snap = snapshot({ '2026-12-07': [KURT], '2026-12-09': [KURT], '2026-12-10': [KURT] })
    expect(streakFor(snap, KURT, '2026-12-10')).toBe(2)
  })

  it('is zero when the last completion is older than yesterday', () => {
    expect(streakFor(snapshot({ '2026-12-08': [KURT] }), KURT, '2026-12-10')).toBe(0)
  })

  it('crosses month and year boundaries', () => {
    const snap = snapshot({ '2025-12-31': [KURT], '2026-01-01': [KURT] })
    expect(streakFor(snap, KURT, '2026-01-01')).toBe(2)
  })

  it('only counts that user', () => {
    const snap = snapshot({ '2026-12-09': [KAV], '2026-12-10': [KAV] })
    expect(streakFor(snap, KURT, '2026-12-10')).toBe(0)
    expect(streakFor(snap, KAV, '2026-12-10')).toBe(2)
  })
})

describe('feed', () => {
  it('lists completions newest first with names, title and cheers', () => {
    const snap = snapshot({ '2026-12-09': [KAV], '2026-12-10': [KURT] })
    snap.cheers.push(
      { id: 'h1', completion_id: 'c-2026-12-10-kurt', group_id: 'g', user_id: KAV, emoji: '🔥', created_at: T },
      { id: 'h2', completion_id: 'c-2026-12-10-kurt', group_id: 'g', user_id: 'zed', emoji: '💪', created_at: T },
    )

    const [first, second] = feed(snap, KAV)

    expect(first).toMatchObject({
      title: 'Solve one LeetCode',
      assigneeName: 'Kurt',
      pickerName: 'Kav',
      cheerCount: 1,
      cheeredByMe: true,
      isMine: false,
    })
    expect(first.completion.proof_text).toBe('proof 2026-12-10')
    expect(second).toMatchObject({ title: 'Bike ride', assigneeName: 'Kav', cheerCount: 0, cheeredByMe: false, isMine: true })
  })

  it('names no picker when the universe picked', () => {
    const snap = snapshot({ '2026-12-10': [KURT] })
    snap.assignments[0].picker_id = null
    expect(feed(snap, KURT)[0].pickerName).toBeNull()
  })

  it('is empty with no completions', () => {
    expect(feed(snapshot({ '2026-12-10': [] }), KURT)).toEqual([])
  })
})
