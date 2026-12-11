import { useCallback, useEffect, useRef, useState } from 'react'
import type { GroupSnapshot } from './game'
import { loadSnapshot, plainError, subscribeGroup } from './lib/group'
import { supabase } from './lib/supabase'

export type SnapshotState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; snap: GroupSnapshot }

const COALESCE_MS = 100

/**
 * The database is the source of truth: every realtime event triggers a whole-snapshot
 * refetch, coalesced so a burst of events (a prompt plus its assignments) costs one load.
 */
export function useGroupSnapshot(groupId: string) {
  const [state, setState] = useState<SnapshotState>({ status: 'loading' })
  const latestRequest = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout>>()

  const reload = useCallback(async () => {
    const request = ++latestRequest.current
    try {
      const snap = await loadSnapshot(supabase, groupId)
      if (request === latestRequest.current) setState({ status: 'ready', snap })
    } catch (e) {
      if (request === latestRequest.current) setState({ status: 'error', message: plainError(e) })
    }
  }, [groupId])

  useEffect(() => {
    setState({ status: 'loading' })
    const scheduleReload = () => {
      if (timer.current) return
      timer.current = setTimeout(() => {
        timer.current = undefined
        void reload()
      }, COALESCE_MS)
    }
    void reload()
    const channel = subscribeGroup(supabase, groupId, scheduleReload, scheduleReload)
    return () => {
      clearTimeout(timer.current)
      timer.current = undefined
      latestRequest.current++
      void supabase.removeChannel(channel)
    }
  }, [groupId, reload])

  return { state, reload }
}
