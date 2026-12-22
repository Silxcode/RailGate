import { CURATED_GATES } from '../data/gates.js'
import { getSupabase, isConfigured } from './supabase.js'

const LOCAL_GATES_KEY = 'railgate_custom_gates_v1'

const distanceMeters = (aLat, aLng, bLat, bLng) => {
  const R = 6371000
  const dLat = ((bLat - aLat) * Math.PI) / 180
  const dLng = ((bLng - aLng) * Math.PI) / 180
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((aLat * Math.PI) / 180) *
      Math.cos((bLat * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s))
}

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

const slugifyState = (text) =>
  String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

export const GateService = {
  lastIndexFailed: false,
  _manifest: null,
  _manifestPromise: null,
  _stateCache: new Map(),
  _statePromises: new Map(),
  _loadedGates: [],

  async init() {
    await this._loadManifest()
    return this
  },

  async _loadManifest() {
    if (this._manifest) return this._manifest
    if (this._manifestPromise) return this._manifestPromise
    this._manifestPromise = (async () => {
      try {
        const response = await fetch('/data/gates/manifest.json', { cache: 'default' })
        if (!response.ok) throw Error('HTTP ' + response.status)
        const data = await response.json()
        this._manifest = data
        this.lastIndexFailed = false
        return data
      } catch {
        this.lastIndexFailed = true
        this._manifest = null
        return null
      } finally {
        this._manifestPromise = null
      }
    })()
    return this._manifestPromise
  },

  async _loadState(slug) {
    if (!slug) return []
    if (this._stateCache.has(slug)) return this._stateCache.get(slug)
    if (this._statePromises.has(slug)) return this._statePromises.get(slug)
    const promise = (async () => {
      try {
        const response = await fetch(`/data/gates/${slug}.json`, { cache: 'default' })
        if (!response.ok) throw Error('HTTP ' + response.status)
        const data = await response.json()
        const gates = Array.isArray(data.gates) ? data.gates : []
        this._stateCache.set(slug, gates)
        const known = new Set(this._loadedGates.map((g) => g.id))
        for (const gate of gates) {
          if (!known.has(gate.id)) {
            known.add(gate.id)
            this._loadedGates.push(gate)
          }
        }
        this.lastIndexFailed = false
        return gates
      } catch {
        this.lastIndexFailed = true
        return []
      } finally {
        this._statePromises.delete(slug)
      }
    })()
    this._statePromises.set(slug, promise)
    return promise
  },

  async fetchGatesNearStation(station) {
    if (!station || !Number.isFinite(station.lat) || !Number.isFinite(station.lng)) return []

    this.lastIndexFailed = false
    const manifest = await this._loadManifest()
    const slug =
      manifest?.stationStates?.[station.code] || slugifyState(station.state || '') || ''
    const stateGates = slug ? await this._loadState(slug) : []
    const indexed = stateGates.filter((g) => g.stationCode === station.code)
    // Fallback seed only when the generated index cannot be read.
    const fallback = this.lastIndexFailed
      ? CURATED_GATES.filter((g) => g.stationCode === station.code)
      : []
    const local = readJson(LOCAL_GATES_KEY, []).filter((g) => g.stationCode === station.code)
    const remote = isConfigured ? await this._fetchSupabase(station.code) : []

    const merged = []
    for (const gate of [...indexed, ...fallback, ...local, ...remote]) {
      const duplicate = merged.some(
        (other) => distanceMeters(other.lat, other.lng, gate.lat, gate.lng) < 40,
      )
      if (!duplicate) merged.push(gate)
    }

    return merged
      .map((gate) => ({
        ...gate,
        distanceMeters:
          gate.stationDistanceMeters ??
          Math.round(distanceMeters(station.lat, station.lng, gate.lat, gate.lng)),
      }))
      .sort(
        (a, b) =>
          Number(b.source === 'curated') - Number(a.source === 'curated') ||
          a.distanceMeters - b.distanceMeters,
      )
  },

  async _fetchSupabase(stationCode) {
    const client = await getSupabase()
    if (!client) return []
    try {
      const { data, error } = await client
        .from('gates')
        .select('*')
        .eq('station_code', stationCode)
        .eq('status', 'approved')
      if (error) throw error
      return (data || []).map((g) => ({
        id: g.id,
        name: g.name,
        lat: g.lat,
        lng: g.lng,
        stationCode,
        locality: 'Community submitted',
        source: 'community',
      }))
    } catch {
      return []
    }
  },

  addLocalGate({ name, lat, lng, stationCode, locality = 'Community submitted' }) {
    const gate = {
      id: `local_${Date.now().toString(36)}`,
      name: name.trim(),
      lat,
      lng,
      stationCode,
      locality,
      source: 'local',
    }
    const all = readJson(LOCAL_GATES_KEY, [])
    all.push(gate)
    writeJson(LOCAL_GATES_KEY, all.slice(-100))
    return gate
  },

  getAllCurated() {
    return CURATED_GATES.slice()
  },

  getAllLocal() {
    return readJson(LOCAL_GATES_KEY, [])
  },

  searchGates(query, limit = 4) {
    const q = String(query || '')
      .trim()
      .toLowerCase()
    if (q.length < 2) return []
    const seed = this.lastIndexFailed || !this._manifest ? CURATED_GATES : []
    const all = [...this._loadedGates, ...seed, ...this.getAllLocal()]
    const seen = new Set()
    const hits = []
    for (const g of all) {
      if (seen.has(g.id)) continue
      const hay = [
        g.id,
        g.name,
        g.stationCode,
        g.stationName || '',
        g.locality || '',
        g.stateSlug || '',
        g.stationState || '',
        ...(g.aliases || []),
      ]
        .join(' ')
        .toLowerCase()
      if (!hay.includes(q)) continue
      seen.add(g.id)
      hits.push(g)
      if (hits.length >= limit) break
    }
    return hits
  },

  distanceMeters,
}
