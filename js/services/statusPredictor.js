import { ScheduleService } from './scheduleService.js'
import { clock, MIN, relative } from '../core/time.ts'

export const STATUS_WINDOW = {
  REPORT_MINUTES: 10,
  WARNING_MINUTES: 12,
  LOOKAHEAD_MINUTES: 180,
  TRACK_RADIUS_M: 650,
}

export function closureLeadMinutes(train) {
  // Faster classes need a slightly earlier safety window.
  return train?.group <= 2 ? 5 : 4
}

function reportConsensus(gateId, reports, now) {
  const recent = (reports || []).filter((r) => {
    if (r.gateId !== gateId) return false
    const age = now - new Date(r.timestamp).getTime()
    return age >= -60_000 && age < STATUS_WINDOW.REPORT_MINUTES * 60_000
  })
  if (!recent.length) return null

  let open = 0
  let closed = 0
  let latest = 0
  for (const r of recent) {
    const age = Math.max(0, now - new Date(r.timestamp).getTime())
    const weight = 1 - age / (STATUS_WINDOW.REPORT_MINUTES * 60_000)
    if (r.status === 'closed') closed += weight
    else open += weight
    latest = Math.max(latest, new Date(r.timestamp).getTime())
  }
  const status = closed > open ? 'closed' : 'open'
  const total = open + closed || 1
  const confidence = Math.max(open, closed) / total
  return {
    status,
    confidence,
    reportCount: recent.length,
    latestTimestamp: latest,
    ageMinutes: Math.max(0, Math.round((now - latest) / 60000)),
  }
}

export function visitLeadMinutes(visit) {
  return closureLeadMinutes(visit.train)
}

const predictionCache = new Map()

function rememberPrediction(key, value) {
  if (predictionCache.size >= 1200) {
    const oldest = predictionCache.keys().next().value
    if (oldest !== undefined) predictionCache.delete(oldest)
  }
  predictionCache.set(key, value)
  return value
}

export function clearPredictionCache() {
  predictionCache.clear()
}

export function predictGateStatus(gate, now = Date.now(), reports = []) {
  const minute = Math.floor(now / 60000)
  const reportKey = (reports || [])
    .filter((r) => r.gateId === gate.id)
    .slice(0, 4)
    .map((r) => `${r.status}@${r.timestamp}`)
    .join('|')
  const cacheKey = `${gate.id}|${minute}|${ScheduleService.ready ? 1 : 0}|${reportKey}|${gate.updatedAt || ''}|${gate.tracks?.length || 0}|${gate.trackDistanceMeters ?? ''}`
  const cached = predictionCache.get(cacheKey)
  if (cached) return cached

  const report = reportConsensus(gate.id, reports, now)
  const upcoming = ScheduleService.ready
    ? ScheduleService.passagesForGate(gate, now, 2, STATUS_WINDOW.LOOKAHEAD_MINUTES, 0.35)
        .map((v) => ({ ...v, lead: closureLeadMinutes(v.train) }))
        .sort((a, b) => a.at - b.at)
    : []

  const base = {
    gateId: gate.id,
    upcoming,
    reports: reports || [],
    reportConsensus: report,
    trackDistance:
      ScheduleService.ready && gate && Number.isFinite(gate.lng)
        ? ScheduleService.gateTrackDistance(gate)
        : null,
  }

  if (report) {
    return rememberPrediction(cacheKey, {
      ...base,
      status: report.status,
      confidence: Math.min(0.97, 0.86 + report.confidence * 0.1),
      source: 'report',
      dataSource: 'User report',
      message: `${report.reportCount} local report${report.reportCount > 1 ? 's' : ''} · ${report.status} ${report.ageMinutes === 0 ? 'just now' : report.ageMinutes + ' min ago'}`,
      reportAge: report.ageMinutes,
    })
  }

  if (!ScheduleService.ready) {
    return rememberPrediction(cacheKey, {
      ...base,
      status: 'unknown',
      confidence: 0.2,
      source: 'none',
      dataSource: 'Waiting for timetable',
      message: 'Timetable is still loading',
    })
  }

  if (base.trackDistance === null || base.trackDistance > STATUS_WINDOW.TRACK_RADIUS_M) {
    return rememberPrediction(cacheKey, {
      ...base,
      status: 'unknown',
      confidence: 0.25,
      source: 'none',
      dataSource: 'No mapped track',
      message: 'No mapped railway track near this gate yet',
      needsUserReport: true,
    })
  }

  const active = upcoming.find(
    (v) => now >= v.at - v.lead * MIN && now <= v.at + 2 * MIN,
  )
  if (active) {
    const diff = Math.round((active.at - now) / MIN)
    return rememberPrediction(cacheKey, {
      ...base,
      status: 'closed',
      confidence: 0.84,
      source: 'schedule',
      dataSource: 'Schedule model',
      message:
        diff > 0
          ? `${active.train.num} ${active.train.name} in ${diff} min`
          : `${active.train.num} ${active.train.name} crossing now`,
      active,
    })
  }

  const next = upcoming.find((v) => v.at + 2 * MIN >= now)
  if (next) {
    const mins = Math.max(0, Math.round((next.at - now) / MIN))
    if (mins <= STATUS_WINDOW.WARNING_MINUTES) {
      return rememberPrediction(cacheKey, {
        ...base,
        status: 'warning',
        confidence: 0.76,
        source: 'schedule',
        dataSource: 'Schedule model',
        message: `Closing soon · ${next.train.num} in ${mins} min`,
        next,
      })
    }
    const rel = relative(mins)
    return rememberPrediction(cacheKey, {
      ...base,
      status: 'open',
      confidence: 0.7,
      source: 'schedule',
      dataSource: 'Schedule model',
      message: `Open · next train at ${clock(next.at)} (${rel.startsWith('In ') ? 'in ' + rel.slice(3) : rel})`,
      next,
    })
  }

  return rememberPrediction(cacheKey, {
    ...base,
    status: 'open',
    confidence: 0.55,
    source: 'schedule',
    dataSource: 'Schedule model',
    message: 'Open · no scheduled train in the next 3 hours',
    next: null,
  })
}

export const StatusPredictor = {
  predict(gate, now = Date.now(), reports = []) {
    return predictGateStatus(gate, now, reports)
  },
  closureLeadMinutes,
}

if (typeof window !== 'undefined') window.StatusPredictor = StatusPredictor
