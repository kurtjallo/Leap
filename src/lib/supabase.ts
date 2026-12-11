import { createClient } from '@supabase/supabase-js'
import type { Database } from './database.types'

// Each browser tab is its own player (sessionStorage), so two windows on one machine
// can play against each other. A reload keeps the player; closing the tab drops it.
export const supabase = createClient<Database>(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
  { auth: { storage: window.sessionStorage } },
)
