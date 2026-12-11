// Drives the whole slice against the real Supabase project with two anonymous players.
// It subscribes and reads exactly as the app does (subscribeGroup + loadSnapshot), so a
// PASS here means the live loop works. Creates real rows each run.
import { createClient } from '@supabase/supabase-js'
import type { Database } from '../src/lib/database.types'
import { loadSnapshot, subscribeGroup, type Client, type GroupEvent } from '../src/lib/group'
import { feed, localDate, myDare, myPick, streakFor } from '../src/game'

process.loadEnvFile(new URL('../.env', import.meta.url).pathname)
const SUPABASE_URL = process.env.VITE_SUPABASE_URL!
const KEY = process.env.VITE_SUPABASE_PUBLISHABLE_KEY!

type Player = { name: string; client: Client; id: string; events: GroupEvent[] }

function fail(message: string): never {
  throw new Error(message)
}

async function step<T>(name: string, run: () => Promise<T>): Promise<T> {
  try {
    const value = await run()
    console.log(`PASS  ${name}`)
    return value
  } catch (e) {
    console.log(`FAIL  ${name}\n      ${e instanceof Error ? e.message : JSON.stringify(e)}`)
    throw e
  }
}

async function signIn(name: string): Promise<Player> {
  const client = createClient<Database>(SUPABASE_URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data, error } = await client.auth.signInAnonymously({ options: { data: { display_name: name } } })
  if (error || !data.user) fail(`${name} sign-in: ${error?.message}`)
  return { name, client, id: data.user.id, events: [] }
}

/** Subscribes the way useGroupSnapshot does and resolves once the server says changes are flowing. */
function subscribe(p: Player, groupId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${p.name} channel never confirmed postgres_changes`)), 10_000)
    subscribeGroup(p.client, groupId, (e) => p.events.push(e), () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

async function waitForEvent(p: Player, table: string, eventType: GroupEvent['eventType'], after: number) {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    if (p.events.slice(after).some((e) => e.table === table && e.eventType === eventType)) return
    await new Promise((r) => setTimeout(r, 50))
  }
  fail(`${p.name} got no realtime ${eventType} on ${table} within 10s (saw: ${JSON.stringify(p.events.slice(after))})`)
}

async function main() {
  const today = localDate()
  const kurt = await step('Kurt signs in anonymously', () => signIn('Kurt'))
  const kav = await step('Kav signs in anonymously', () => signIn('Kav'))

  const group = await step('Kurt creates a group', async () => {
    const { data, error } = await kurt.client.rpc('create_group', { p_name: `Grindset ${new Date().toISOString().slice(11, 19)}` })
    if (error) fail(error.message)
    return data
  })

  await step(`Kav joins with code " ${group.invite_code.toLowerCase()} " (case and spaces ignored)`, async () => {
    const { data, error } = await kav.client.rpc('join_group', { p_code: ` ${group.invite_code.toLowerCase()} ` })
    if (error) fail(error.message)
    if (data !== group.id) fail(`joined ${data}, expected ${group.id}`)
  })

  const lists: [Player, [string, number][]][] = [
    [kurt, [['Go outside', 1], ['Solve one LeetCode', 3], ['Read one page', 1]]],
    [kav, [['Bike ride', 2], ['Study 30 min', 3], ['Touch grass', 1]]],
  ]
  for (const [p, items] of lists) {
    await step(`${p.name} adds 3 fears`, async () => {
      const rows = items.map(([title, difficulty]) => ({ group_id: group.id, user_id: p.id, title, difficulty }))
      const { error } = await p.client.from('fear_items').insert(rows)
      if (error) fail(error.message)
    })
  }

  await step('Both players see 2 members and 6 fears in the snapshot', async () => {
    for (const p of [kurt, kav]) {
      const snap = await loadSnapshot(p.client, group.id)
      const names = snap.members.map((m) => m.display_name).sort().join(',')
      if (names !== 'Kav,Kurt' || snap.items.length !== 6) fail(`${p.name} sees members=${names} items=${snap.items.length}`)
    }
  })

  await step(`Both subscribe to channel group:${group.id}`, () => Promise.all([subscribe(kurt, group.id), subscribe(kav, group.id)]))

  let mark = kav.events.length
  await step(`Kurt generates today's prompt (${today})`, async () => {
    const { error } = await kurt.client.rpc('generate_daily_prompt', { p_group_id: group.id, p_date: today })
    if (error) fail(error.message)
  })

  await step("Kav's client receives the assignment INSERT live", () => waitForEvent(kav, 'assignments', 'INSERT', mark))

  const dareId = await step("Kurt's dare is from Kurt's list, picked by Kav (as Kav's screen shows it)", async () => {
    const snap = await loadSnapshot(kav.client, group.id)
    const dare = myDare(snap, kurt.id, today) ?? fail('Kurt has no dare')
    const item = snap.items.find((i) => i.id === dare.fear_item_id) ?? fail('dare item missing')
    if (item.user_id !== kurt.id) fail(`dare item "${item.title}" belongs to ${item.user_id}`)
    if (dare.picker_id !== kav.id) fail(`picker is ${dare.picker_id}, expected Kav`)
    if (myPick(snap, kav.id, today)?.id !== dare.id) fail("Kav's pick is not Kurt's dare")
    console.log(`      Kav picked for Kurt: ${item.title} (difficulty ${item.difficulty})`)
    return dare.id
  })

  await step('Generating again is idempotent (same prompt, still 2 assignments)', async () => {
    const { error } = await kav.client.rpc('generate_daily_prompt', { p_group_id: group.id, p_date: today })
    if (error) fail(error.message)
    const snap = await loadSnapshot(kav.client, group.id)
    if (snap.prompts.length !== 1 || snap.assignments.length !== 2)
      fail(`prompts=${snap.prompts.length} assignments=${snap.assignments.length}`)
  })

  mark = kav.events.length
  const proof = 'Did 1 LeetCode, medium, 45 min'
  const completionId = await step('Kurt completes his dare with text proof', async () => {
    const { data, error } = await kurt.client.rpc('complete_assignment', { p_assignment_id: dareId, p_proof_text: proof })
    if (error) fail(error.message)
    return data
  })

  await step("Kav's client receives the completion live and the feed shows it", async () => {
    await waitForEvent(kav, 'completions', 'INSERT', mark)
    const [entry] = feed(await loadSnapshot(kav.client, group.id), kav.id)
    if (entry?.completion.id !== completionId || entry.completion.proof_text !== proof || entry.assigneeName !== 'Kurt')
      fail(`feed head: ${JSON.stringify(entry)}`)
    console.log(`      ${entry.assigneeName} just did ${entry.title} 🎉 "${entry.completion.proof_text}"`)
  })

  await step("Kurt's streak is 1", async () => {
    const streak = streakFor(await loadSnapshot(kurt.client, group.id), kurt.id, today)
    if (streak !== 1) fail(`streak ${streak}`)
  })

  mark = kurt.events.length
  await step('Kav cheers 🔥 on the completion', async () => {
    const { error } = await kav.client
      .from('cheers')
      .insert({ completion_id: completionId, group_id: group.id, user_id: kav.id, emoji: '🔥' })
    if (error) fail(error.message)
  })

  await step("Kurt's client receives the cheer live (🔥 1)", async () => {
    await waitForEvent(kurt, 'cheers', 'INSERT', mark)
    const [entry] = feed(await loadSnapshot(kurt.client, group.id), kurt.id)
    if (entry.cheerCount !== 1) fail(`cheer count ${entry.cheerCount}`)
  })

  mark = kurt.events.length
  await step("Kav un-cheers and Kurt's client hears the DELETE live (🔥 0)", async () => {
    const { error } = await kav.client.from('cheers').delete().match({ completion_id: completionId, user_id: kav.id, emoji: '🔥' })
    if (error) fail(error.message)
    await waitForEvent(kurt, 'cheers', 'DELETE', mark)
    const [entry] = feed(await loadSnapshot(kurt.client, group.id), kurt.id)
    if (entry.cheerCount !== 0) fail(`cheer count ${entry.cheerCount}`)
    const again = await kav.client
      .from('cheers')
      .insert({ completion_id: completionId, group_id: group.id, user_id: kav.id, emoji: '🔥' })
    if (again.error) fail(`re-cheer: ${again.error.message}`)
  })

  await step('Kurt cheering his own completion is rejected', async () => {
    const { error } = await kurt.client
      .from('cheers')
      .insert({ completion_id: completionId, group_id: group.id, user_id: kurt.id, emoji: '🔥' })
    if (!error) fail('self-cheer was accepted')
    console.log(`      rejected: ${error.message}`)
  })

  await step('A direct insert into assignments (self-pick) is rejected', async () => {
    const snap = await loadSnapshot(kurt.client, group.id)
    const item = snap.items.find((i) => i.user_id === kurt.id)!
    const { error } = await kurt.client.from('assignments').insert({
      daily_prompt_id: snap.prompts[0].id,
      group_id: group.id,
      picker_id: kurt.id,
      assignee_id: kurt.id,
      fear_item_id: item.id,
    })
    if (!error) fail('direct assignment insert was accepted')
    console.log(`      rejected: ${error.message}`)
  })

  console.log(`\nAll steps passed. Group "${group.name}" code ${group.invite_code} (${group.id}).`)
  await Promise.all([kurt.client.removeAllChannels(), kav.client.removeAllChannels()])
}

main().then(
  () => process.exit(0),
  () => process.exit(1),
)
