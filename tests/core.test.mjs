import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { installNetwork } from '../js/core/catalog.ts'
import { installRails } from '../js/core/geometry.ts'
import { ScheduleService } from '../js/services/scheduleService.js'
import { predictGateStatus, closureLeadMinutes } from '../js/services/statusPredictor.js'
import { CURATED_GATES } from '../js/data/gates.js'

const read = (name) =>
  JSON.parse(gunzipSync(readFileSync(new URL('../public/data/' + name, import.meta.url))))

installNetwork(read('services.bin'))
installRails(read('alignments.bin'))
ScheduleService.ready = true

const firstGate = CURATED_GATES.find((g) => g.id === 'bgm-first')
const at = (iso) => Date.parse(iso)

test('Belagavi First Gate is mapped next to the Khanapur/Londa track', () => {
  const distance = ScheduleService.trackDistance(firstGate.lng, firstGate.lat, 0.8)
  assert.ok(distance !== null && distance < 80, `expected a nearby track, got ${distance}`)
  const stations = ScheduleService.nearest(firstGate.lng, firstGate.lat, 1)
  assert.equal(stations[0].code, 'BGM')
  assert.ok(stations[0].distance > 1 && stations[0].distance < 2)
})

test('station search accepts the common Belgaum spelling and gate code', () => {
  const belgaum = ScheduleService.searchStations('Belgaum', 3)
  assert.equal(belgaum[0]?.code, 'BGM')
  const hubli = ScheduleService.searchStations('Hubli', 3)
  assert.ok(hubli.some((s) => s.code === 'UBL'))
})

test('First Gate gets scheduled trains with directions and crossing times', () => {
  const now = at('2026-12-21T17:55:00+05:30')
  const visits = ScheduleService.passagesNear(firstGate.lng, firstGate.lat, now, 2, 180, 0.35)
  assert.ok(visits.length >= 3, `expected upcoming visits, got ${visits.length}`)
  for (const visit of visits) {
    assert.ok(visit.train.num)
    assert.ok(visit.time)
    assert.ok(Number.isFinite(visit.at))
  }
  const prediction = predictGateStatus(firstGate, now, [])
  assert.ok(['open', 'warning', 'closed'].includes(prediction.status))
  assert.ok(prediction.upcoming.length >= 3)
  assert.ok(closureLeadMinutes({ group: 0 }) >= closureLeadMinutes({ group: 4 }))
})

test('state-sharded gate index maps First Gate and other cities to track legs', () => {
  const readJson = (path) => JSON.parse(readFileSync(new URL('../public/data/' + path, import.meta.url), 'utf8'))
  const manifest = readJson('gates/manifest.json')
  assert.ok(manifest.counts.total >= 10000, `expected nationwide index, got ${manifest.counts.total}`)
  assert.ok(manifest.states.length >= 30)
  assert.equal(manifest.stationStates.BGM, 'karnataka')
  const karnataka = readJson('gates/karnataka.json')
  assert.ok(karnataka.gates.some((g) => g.stationCode === 'BGM' && g.source === 'osm'))
  const indexed = karnataka.gates.find((g) => g.id === 'bgm-first')
  assert.ok(indexed, 'First Gate should be in the generated index')
  assert.ok(indexed.tracks.length >= 1)
  assert.ok(indexed.trackDistanceMeters < 100)
  const now = at('2026-12-21T17:55:00+05:30')
  const indexedVisits = ScheduleService.passagesForGate(indexed, now, 2, 180, 0.35)
  const pointVisits = ScheduleService.passagesNear(firstGate.lng, firstGate.lat, now, 2, 180, 0.35)
  assert.deepEqual(
    indexedVisits.map((v) => [v.train.num, v.at]),
    pointVisits.map((v) => [v.train.num, v.at]),
  )
  assert.equal(manifest.stationStates.LTT, 'maharashtra')
  const maharashtra = readJson('gates/maharashtra.json')
  assert.ok(maharashtra.gates.filter((g) => g.stationCode === 'LTT').length >= 5)
})

test('fresh local report takes priority, then expires', () => {
  const now = at('2026-12-21T17:55:00+05:30')
  const report = {
    gateId: firstGate.id,
    status: 'open',
    timestamp: new Date(now - 2 * 60_000).toISOString(),
  }
  const fresh = predictGateStatus(firstGate, now, [report])
  assert.equal(fresh.status, 'open')
  assert.equal(fresh.source, 'report')

  const expired = predictGateStatus(firstGate, now + 11 * 60_000, [report])
  assert.notEqual(expired.source, 'report')
})

test('a gate far from any mapped track is unknown instead of pretending', () => {
  const far = { id: 'far', lat: 28.6139, lng: 77.209, stationCode: 'NDLS' }
  const prediction = predictGateStatus(far, at('2026-12-21T17:55:00+05:30'), [])
  assert.equal(prediction.status, 'unknown')
})
