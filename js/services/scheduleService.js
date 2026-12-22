// Local schedule + track engine.
// Adapted from TrainRadar's MIT-licensed core (catalog, geometry, motion, explore).
import { installNetwork, readBundle, name, stations, point } from '../core/catalog.ts'
import { installRails, leg } from '../core/geometry.ts'
import {
  passages,
  passagesOnTracks,
  nearestStations,
  nearbyTracks,
  stationMatches,
} from '../core/explore.ts'
import { clock } from '../core/time.ts'

function mapVisits(raw) {
  return raw.map((v) => ({
    id: v.id,
    train: v.t,
    day: v.day,
    index: v.index,
    at: v.at,
    until: v.until,
    distance: v.distance ?? 0,
    fromCode: v.t.stops[v.index]?.[0],
    toCode: v.t.stops[v.index + 1]?.[0] ?? v.t.stops.at(-1)?.[0],
    from: name(v.t.stops[v.index]?.[0] || ''),
    to: name(v.t.stops[v.index + 1]?.[0] ?? v.t.stops.at(-1)?.[0] ?? ''),
    time: clock(v.at),
  }))
}

export const ScheduleService = {
  ready: false,
  loading: null,
  snapshot: null,
  error: null,

  async init(onProgress) {
    if (this.ready) return this
    if (this.loading) return this.loading
    this.loading = (async () => {
      try {
        onProgress?.('Reading station and timetable index…')
        const snapshot = await fetch('/data/snapshot.json', { cache: 'no-cache' }).then((r) => {
          if (!r.ok) throw Error('Snapshot unavailable')
          return r.json()
        })
        this.snapshot = snapshot

        onProgress?.('Loading 12,411 train services…')
        const network = await readBundle('services', snapshot.version)

        onProgress?.('Loading railway track geometry…')
        const rails = await readBundle('alignments', snapshot.version).catch(() => undefined)

        installNetwork(network)
        installRails(rails)
        this.ready = true
        this.error = null
        onProgress?.('Ready')
        return this
      } catch (error) {
        this.error = error
        throw error
      } finally {
        this.loading = null
      }
    })()
    return this.loading
  },

  station(code) {
    if (!stations[code]) return null
    const [lng, lat, stationName, zone, division, state, local] = stations[code]
    return { code, name: stationName, lng, lat, zone, division, state, local }
  },

  searchStations(query, limit = 6) {
    if (!this.ready) return []
    const aliases = {
      belgaum: 'BGM',
      belagavi: 'BGM',
      hubli: 'UBL',
      hubballi: 'UBL',
      'belgaum junction': 'BGM',
    }
    const q = String(query || '')
      .trim()
      .toLowerCase()
    const codes = stationMatches(query, limit)
    const alias = aliases[q]
    if (alias && stations[alias] && !codes.includes(alias)) codes.unshift(alias)
    return codes.slice(0, limit).map((code) => this.station(code)).filter(Boolean)
  },

  nearest(lng, lat, limit = 3) {
    if (!this.ready) return []
    return nearestStations([lng, lat], limit).map((s) => ({
      ...this.station(s.code),
      distance: s.distance,
    }))
  },

  // Visits within `radiusKm` of [lng, lat] from now - earlyMin to now + lateMin.
  passagesNear(lng, lat, now = Date.now(), earlyMin = 2, lateMin = 180, radiusKm = 0.35) {
    if (!this.ready) return []
    return mapVisits(passages([lng, lat], radiusKm, now, {}, earlyMin, lateMin))
  },

  // Optimized lookup for a gate already mapped to one or more track legs by
  // the build-time gate ingestion script. Falls back to point proximity.
  passagesForGate(gate, now = Date.now(), earlyMin = 2, lateMin = 180, radiusKm = 0.35) {
    if (!this.ready || !gate) return []
    if (Array.isArray(gate.tracks) && gate.tracks.length) {
      return mapVisits(passagesOnTracks(gate.tracks, now, {}, earlyMin, lateMin))
    }
    if (gate.trackKey && Number.isFinite(gate.legKm)) {
      return mapVisits(
        passagesOnTracks(
          [{ key: gate.trackKey, at: gate.legKm, distance: gate.trackDistanceKm }],
          now,
          {},
          earlyMin,
          lateMin,
        ),
      )
    }
    return this.passagesNear(gate.lng, gate.lat, now, earlyMin, lateMin, radiusKm)
  },

  gateTrackDistance(gate) {
    if (Number.isFinite(gate?.trackDistanceMeters)) return gate.trackDistanceMeters
    if (!this.ready || !gate) return null
    return this.trackDistance(gate.lng, gate.lat, 0.8)
  },

  tracksNear(lng, lat, radiusKm = 0.8) {
    if (!this.ready) return []
    return nearbyTracks([lng, lat], radiusKm)
      .map((track) => {
        const [a, b] = track.key.split('-')
        const route = leg(a, b)
        return {
          key: track.key,
          distance: track.distance,
          match: route.match,
          points: route.xy,
        }
      })
      .filter((t) => t.match && t.points.length > 1)
  },

  // Nearest mapped track distance in metres, or null when no track is loaded.
  trackDistance(lng, lat, radiusKm = 0.8) {
    if (!this.ready) return null
    const tracks = nearbyTracks([lng, lat], radiusKm)
    return tracks.length ? Math.min(...tracks.map((t) => t.distance * 1000)) : null
  },
}

if (typeof window !== 'undefined') window.ScheduleService = ScheduleService
