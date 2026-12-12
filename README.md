<img src="brand/png/app-icon-1024.png" width="72" alt="Leap">

# Leap

Your friends pick what you finally do.

Everyone in a small group lists the things they keep putting off. Every morning a friend picks one item from **your** list. You never pick your own, because you'd pick the easy one. Do it, post proof, and your friends cheer it live.

This repo is the Leap app and its backend: the Supabase database (schema, rules, daily dare engine, storage) and the client. The marketing website lives in [LeapHQ/leap-website](https://github.com/LeapHQ/leap-website).

## The one rule

You never pick your own dare. The database enforces it, not the UI:

- `CHECK (picker_id <> assignee_id)` on `assignments`.
- Row-level security blocks direct writes; clients go through RPCs that check membership.
- A trigger requires the dared item to belong to the assignee, and locks picker, assignee and item after insert.

## What's here

| Part | Where |
|---|---|
| Schema, RLS, RPCs, ownership trigger | `supabase/migrations/20261210230000_fear_list_core.sql` |
| Daily 07:00 Toronto drop (`pg_cron`) and run log | `supabase/migrations/20261210230740_daily_dare_drop.sql` |
| Private proof-photo storage | `supabase/migrations/20261210231146_proof_photos.sql` |
| Demo group (`LEAPUP`), nightly rebuild, dares for late joiners | `supabase/migrations/20261211000000_late_joiners_and_demo.sql` |
| Database rule tests (roll back, end in `ALL PASS`) | `supabase/tests/` |
| Game logic: pure functions over one group snapshot | `src/game.ts` (+ `game.test.ts`) |
| Data loading and the Realtime channel `group:<id>` | `src/lib/group.ts`, `src/useGroupSnapshot.ts` |
| Web client screens | `src/App.tsx`, `src/GroupScreen.tsx` |
| End-to-end check against the live project | `scripts/verify-loop.ts` |
| Brand kit (logo, app icons, colors, type) | `brand/` (see `brand/BRAND.md`) |

The current client is a web app. The plan is a native iOS app (Expo) on the same database; `src/game.ts` and the Supabase layer carry over.

## Run it

```sh
pnpm i
pnpm dev          # web client
pnpm test         # unit tests (streaks, feed, dares)
pnpm build        # typecheck + production build
pnpm verify:loop  # two live players: pick lands via Realtime, cheers, rejected cheats
```

`.env` points at the Supabase project **Leap** (`ptfcjkscjnqxvtnqgiyu`). It holds the project URL and publishable key, which are public by design (RLS protects the data). That project starts empty: apply `supabase/migrations/` to it before running the client, and allow anonymous sign-ins in Supabase Auth for the current web client.

The database is the only source of truth: the client refetches the whole snapshot on any change and never patches state itself.
