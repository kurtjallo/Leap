import { useCallback, useState } from 'react'
import { plainError } from './lib/group'

/** Runs one Supabase call at a time and keeps its error as plain words. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = useCallback(async (call: () => PromiseLike<{ error: unknown }>): Promise<boolean> => {
    setBusy(true)
    setError(null)
    try {
      const { error } = await call()
      if (error) setError(plainError(error))
      return !error
    } catch (e) {
      setError(plainError(e))
      return false
    } finally {
      setBusy(false)
    }
  }, [])

  return { run, busy, error }
}
