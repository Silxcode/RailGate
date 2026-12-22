const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY

export const isConfigured = Boolean(url && key && /^https?:\/\//.test(url))

let clientPromise = null

// Supabase is optional. Load its client only when configured so the local-first
// app does not pay for the SDK on first paint.
export function getSupabase() {
  if (!isConfigured) return Promise.resolve(null)
  if (!clientPromise) {
    clientPromise = import('@supabase/supabase-js').then(({ createClient }) =>
      createClient(url, key),
    )
  }
  return clientPromise
}

if (!isConfigured && typeof console !== 'undefined') {
  console.info('RailGate: running in local-first mode (Supabase not configured).')
}
