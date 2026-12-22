import { getSupabase, isConfigured } from './supabase.js'

const REPORTS_KEY = 'railgate_gate_reports_v1'
const DELAYS_KEY = 'railgate_delay_reports_v1'
const STATS_KEY = 'railgate_device_stats_v1'
const DEVICE_KEY = 'railgate_device_id_v1'
const MAX_REPORTS = 250
const REMOTE_TABLE = 'railgate_gate_reports'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* private mode or storage full: keep in memory for this session */
  }
}

function deviceId() {
  let id = null
  try {
    id = localStorage.getItem(DEVICE_KEY)
    if (!id) {
      id = globalThis.crypto?.randomUUID?.() || 'device_' + Date.now().toString(36)
      localStorage.setItem(DEVICE_KEY, id)
    }
  } catch {
    id ||= 'device_memory'
  }
  return id
}

export const CrowdService = {
  reports: [],
  delayReports: [],
  user: null,
  userStats: { totalReports: 0, points: 0, level: 1 },

  async init() {
    this.user = { id: deviceId() }
    this.reports = read(REPORTS_KEY, [])
    this.delayReports = read(DELAYS_KEY, [])
    this.userStats = read(STATS_KEY, { totalReports: 0, points: 0, level: 1 })

    // Optional cross-device reports when Supabase is configured.
    if (isConfigured) {
      try {
        const client = await getSupabase()
        if (!client) return this
        const since = new Date(Date.now() - 30 * 60 * 1000).toISOString()
        const { data } = await client
          .from(REMOTE_TABLE)
          .select('id,gate_id,status,created_at')
          .gte('created_at', since)
          .order('created_at', { ascending: false })
          .limit(300)
        if (Array.isArray(data)) {
          const known = new Set(this.reports.map((r) => r.id))
          for (const row of data) {
            if (!known.has(row.id)) {
              this.reports.push({
                id: row.id,
                gateId: row.gate_id,
                status: row.status,
                timestamp: row.created_at,
              })
            }
          }
          this.reports.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
        }
      } catch {
        /* local mode still works */
      }
    }
    return this
  },

  submitReport(gateId, gateName, status) {
    const report = {
      id: globalThis.crypto?.randomUUID?.() || 'r_' + Date.now().toString(36),
      gateId,
      gateName,
      status,
      userId: this.user?.id,
      timestamp: new Date().toISOString(),
    }
    this.reports.unshift(report)
    this.reports = this.reports.slice(0, MAX_REPORTS)
    write(REPORTS_KEY, this.reports)

    if (isConfigured) void this._pushReport(report)

    this.userStats.totalReports += 1
    this.userStats.points += 10
    this.userStats.level = Math.max(1, Math.floor(this.userStats.points / 100) + 1)
    write(STATS_KEY, this.userStats)
    return report
  },

  async submitDelayReport({ gateId, stationCode, delayBucket, trainNumber }) {
    const report = {
      id: 'd_' + Date.now().toString(36),
      gateId,
      stationCode,
      delayBucket,
      trainNumber: trainNumber || null,
      timestamp: new Date().toISOString(),
    }
    this.delayReports.unshift(report)
    this.delayReports = this.delayReports.slice(0, MAX_REPORTS)
    write(DELAYS_KEY, this.delayReports)
    this.userStats.totalReports += 1
    this.userStats.points += 20
    this.userStats.level = Math.max(1, Math.floor(this.userStats.points / 100) + 1)
    write(STATS_KEY, this.userStats)

    if (isConfigured && UUID.test(gateId)) {
      void this._pushDelay({ gate_id: gateId, station_code: stationCode, delay_bucket: delayBucket, train_number: trainNumber || null })
    }
    return report
  },

  async _pushReport(report) {
    try {
      const client = await getSupabase()
      if (!client) return
      const { error } = await client.from(REMOTE_TABLE).insert({
        gate_id: report.gateId,
        status: report.status,
        device_id: this.user?.id || null,
      })
      if (error) console.debug('RailGate report sync skipped:', error.message)
    } catch {
      /* local report remains saved */
    }
  },

  async _pushDelay(row) {
    try {
      const client = await getSupabase()
      if (!client) return
      const { error } = await client.from('train_delays').insert(row)
      if (error) console.debug('RailGate delay sync skipped:', error.message)
    } catch {
      /* local report remains saved */
    }
  },

  reportsForGate(gateId, now = Date.now(), windowMinutes = 10) {
    return this.reports.filter(
      (r) =>
        r.gateId === gateId &&
        now - new Date(r.timestamp).getTime() < windowMinutes * 60 * 1000 &&
        now - new Date(r.timestamp).getTime() >= -60_000,
    )
  },

  getRecentReports(gateId) {
    return gateId ? this.reportsForGate(gateId, Date.now(), 60) : this.reports.slice(0, 10)
  },

  getUserStats() {
    return this.userStats
  },
}

if (typeof window !== 'undefined') window.CrowdService = CrowdService
