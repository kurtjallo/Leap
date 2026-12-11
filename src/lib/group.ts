import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types'
import type { GroupSnapshot } from '../game'

export type Client = SupabaseClient<Database>

export const REALTIME_TABLES = [
  'group_members',
  'fear_items',
  'daily_prompts',
  'assignments',
  'completions',
  'cheers',
] as const

export type GroupEvent = { table: string; eventType: 'INSERT' | 'UPDATE' | 'DELETE' }

/** Reads the whole group in parallel. Throws if any read fails or the group is not visible to me. */
export async function loadSnapshot(client: Client, groupId: string): Promise<GroupSnapshot> {
  const [group, members, items, prompts, assignments, completions, cheers] = await Promise.all([
    client.from('groups').select('*').eq('id', groupId).maybeSingle(),
    client.from('group_members').select('user_id, role, joined_at, profiles(display_name)').eq('group_id', groupId).order('joined_at'),
    client.from('fear_items').select('*').eq('group_id', groupId).order('created_at'),
    client.from('daily_prompts').select('*').eq('group_id', groupId),
    client.from('assignments').select('*').eq('group_id', groupId),
    client.from('completions').select('*').eq('group_id', groupId),
    client.from('cheers').select('*').eq('group_id', groupId),
  ])
  const failed = [group, members, items, prompts, assignments, completions, cheers].find((r) => r.error)
  if (failed?.error) throw failed.error
  if (!group.data) throw new Error("You're not in this group, or it doesn't exist.")
  return {
    group: group.data,
    members: (members.data ?? []).map((m) => ({
      user_id: m.user_id,
      role: m.role,
      display_name: m.profiles?.display_name ?? 'Player',
    })),
    items: items.data ?? [],
    prompts: prompts.data ?? [],
    assignments: assignments.data ?? [],
    completions: completions.data ?? [],
    cheers: cheers.data ?? [],
  }
}

/**
 * One channel per group, `group:<id>`, listening to every game table filtered by group_id.
 * Realtime cannot filter DELETE events, so cheer removals are heard unfiltered; the
 * payload only carries the primary key and the listener just triggers a refetch.
 * `onSubscribed` fires each time the server confirms changes are flowing, which is later than
 * the channel's SUBSCRIBED status; writes in between are never delivered. Callers refetch there.
 */
export function subscribeGroup(
  client: Client,
  groupId: string,
  onEvent: (e: GroupEvent) => void,
  onSubscribed: () => void = () => {},
): RealtimeChannel {
  const channel = client.channel(`group:${groupId}`)
  for (const table of REALTIME_TABLES) {
    channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: `group_id=eq.${groupId}` }, (p) =>
      onEvent({ table, eventType: p.eventType }),
    )
  }
  channel.on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'cheers' }, () =>
    onEvent({ table: 'cheers', eventType: 'DELETE' }),
  )
  channel.on('system', {}, (m: { extension?: string; status?: string }) => {
    if (m.extension === 'postgres_changes' && m.status === 'ok') onSubscribed()
  })
  return channel.subscribe()
}

/** Turns a Postgres or auth error into a sentence a player can act on. */
export function plainError(error: unknown): string {
  const message = error instanceof Error ? error.message : (error as { message?: string })?.message ?? String(error)
  const known: [RegExp, string][] = [
    [/invalid invite code/i, "That code doesn't match any group. Check it and try again."],
    [/not your dare/i, "That dare isn't yours to complete."],
    [/not a member/i, "You're not in this group."],
    [/not signed in|JWT/i, 'Your session expired. Reload the page.'],
    [/anonymous.*disabled/i, 'Guest sign-in is turned off for this project right now.'],
    [/row-level security/i, "You can't do that here."],
    [/check constraint|violates/i, "That doesn't fit the rules. Try something shorter."],
    [/Failed to fetch|NetworkError/i, "Can't reach the server. Check your connection."],
  ]
  return known.find(([re]) => re.test(message))?.[1] ?? message
}
