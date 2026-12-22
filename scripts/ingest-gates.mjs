// Build-time nationwide gate index.
//   OSM railway=level_crossing (India, cached Overpass response) + curated gates
//   → nearest timetable station + pre-mapped track legs, sharded by state.
//
// Output:
//   public/data/gates/manifest.json
//   public/data/gates/<state-slug>.json
//
// Run with Node 24:
//   npm run gates:ingest              (use cache if present)
//   npm run gates:ingest -- --refresh (refresh Overpass cache)
//   npm run gates:ingest -- --offline (never call network)
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { installNetwork, name, point, stations } from '../js/core/catalog.ts'
import { installRails, boxes, leg, nearestOn } from '../js/core/geometry.ts'
import { CURATED_GATES } from '../js/data/gates.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = new Set(process.argv.slice(2))
const offline = args.has('--offline')
const refresh = args.has('--refresh')
const cacheDir = join(root, '.cache/gates')
const outDir = join(root, 'public/data/gates')
const rawCache = join(cacheDir, 'osm-india.json')

const OVERPASS_ENDPOINTS = [
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
]

const readGz = (file) => JSON.parse(gunzipSync(readFileSync(join(root, 'public/data', file))))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function distMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s))
}

const slugify = (text) =>
  String(text || 'india')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'india'

// ─── OSM source ──────────────────────────────────────────────────────────────
async function loadOsm() {
  mkdirSync(cacheDir, { recursive: true })
  if (!refresh && existsSync(rawCache)) {
    const cached = JSON.parse(readFileSync(rawCache, 'utf8'))
    console.log(`Using cached India OSM extract: ${cached.elements?.length || 0} nodes`)
    return cached.elements || []
  }
  if (offline) throw Error('No cached India OSM extract. Run without --offline once.')
  const query =
    '[out:json][timeout:150];area["ISO3166-1"="IN"][admin_level=2]->.a;node["railway"="level_crossing"](area.a);out tags center;'
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      console.log(`Fetching India level crossings from ${new URL(endpoint).host}…`)
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'RailGate/1.0 (static gate index build)',
        },
        body: 'data=' + encodeURIComponent(query),
        signal: AbortSignal.timeout(180000),
      })
      if (!response.ok) throw Error('HTTP ' + response.status)
      const text = await response.text()
      if (!text.trim().startsWith('{')) throw Error('Non-JSON response')
      const data = JSON.parse(text)
      writeFileSync(rawCache, text)
      console.log(`Cached ${data.elements?.length || 0} OSM nodes.`)
      return data.elements || []
    } catch (error) {
      console.warn(`  ${new URL(endpoint).host} failed: ${error.message}`)
      await sleep(1000)
    }
  }
  throw Error('Could not fetch OSM level crossings from any Overpass endpoint')
}

// ─── Spatial indexes ─────────────────────────────────────────────────────────
function buildStationGrid(statefulOnly = false) {
  const cell = 0.1
  const grid = new Map()
  for (const code of Object.keys(stations)) {
    if (statefulOnly && !stations[code]?.[5]) continue
    const [lng, lat] = point(code)
    const key = `${Math.floor(lng / cell)},${Math.floor(lat / cell)}`
    let bucket = grid.get(key)
    if (!bucket) grid.set(key, (bucket = []))
    bucket.push(code)
  }
  return { cell, grid }
}

const STATE_FIXES = {
  mh: 'Maharashtra',
  'delhi nct': 'Delhi',
  uttarahand: 'Uttarakhand',
  uttarprdesh: 'Uttar Pradesh',
}
function canonicalState(raw) {
  const value = String(raw || '').trim()
  if (!value) return 'India'
  return STATE_FIXES[value.toLowerCase()] || value
}

let statefulStationIndex = null
function resolveState(nearest, lng, lat) {
  if (stations[nearest.code]?.[5]) return canonicalState(stations[nearest.code][5])
  if (!statefulStationIndex) return 'India'
  const fallback = nearestStationFast(statefulStationIndex, lng, lat)
  return canonicalState(fallback && stations[fallback.code]?.[5])
}

function nearestStationFast(stationIndex, lng, lat) {
  const { cell, grid } = stationIndex
  const cx = Math.floor(lng / cell)
  const cy = Math.floor(lat / cell)
  let best = null
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      const bucket = grid.get(`${cx + dx},${cy + dy}`)
      if (!bucket) continue
      for (const code of bucket) {
        const [slng, slat] = point(code)
        const distance = distMeters(lat, lng, slat, slng)
        if (!best || distance < best.distance) best = { code, distance }
      }
    }
  }
  return best
}

function buildTrackGrid() {
  const cell = 0.025
  const grid = new Map()
  const extents = boxes() || {}
  for (const key in extents) {
    const [w, s, e, n] = extents[key]
    const west = w / 100,
      south = s / 100,
      east = e / 100,
      north = n / 100
    const x0 = Math.floor((west - 0.003) / cell),
      x1 = Math.floor((east + 0.003) / cell)
    const y0 = Math.floor((south - 0.003) / cell),
      y1 = Math.floor((north + 0.003) / cell)
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const id = `${x},${y}`
        let bucket = grid.get(id)
        if (!bucket) grid.set(id, (bucket = new Set()))
        bucket.add(key)
      }
    }
  }
  return { cell, grid }
}

function mapToTrack(trackIndex, lng, lat) {
  const { cell, grid } = trackIndex
  const cx = Math.floor(lng / cell)
  const cy = Math.floor(lat / cell)
  const candidates = new Set()
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const bucket = grid.get(`${cx + dx},${cy + dy}`)
      if (bucket) for (const key of bucket) candidates.add(key)
    }
  const found = []
  for (const key of candidates) {
    const split = key.indexOf('-')
    if (split < 0) continue
    const a = key.slice(0, split),
      b = key.slice(split + 1)
    if (!stations[a] || !stations[b]) continue
    const line = leg(a, b)
    if (!line.match) continue
    const near = nearestOn(line, [lng, lat])
    if (near.distance <= 0.15) found.push({ key, ...near })
  }
  if (!found.length) return []
  found.sort((a, b) => a.distance - b.distance)
  const best = found[0].distance
  return found
    .filter((t) => t.distance <= Math.max(0.06, best + 0.035))
    .slice(0, 10)
    .map((t) => ({
      key: t.key,
      at: Number(t.at.toFixed(4)),
      distance: Number(t.distance.toFixed(4)),
    }))
}

function alreadyThere(outputGrid, lat, lng, thresholdMeters, osmMeters = thresholdMeters) {
  const cell = 0.001
  const cx = Math.floor(lng / cell)
  const cy = Math.floor(lat / cell)
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const bucket = outputGrid.get(`${cx + dx},${cy + dy}`)
      if (!bucket) continue
      for (const g of bucket) {
        const threshold = g.source === 'curated' ? thresholdMeters : osmMeters
        if (distMeters(lat, lng, g.lat, g.lng) < threshold) return true
      }
    }
  return false
}

function addToOutput(output, outputGrid, gate) {
  output.push(gate)
  const cell = 0.001
  const key = `${Math.floor(gate.lng / cell)},${Math.floor(gate.lat / cell)}`
  let bucket = outputGrid.get(key)
  if (!bucket) outputGrid.set(key, (bucket = []))
  bucket.push(gate)
}

async function main() {
  const t0 = Date.now()
  console.log('Installing timetable and track data…')
  installNetwork(readGz('services.bin'))
  installRails(readGz('alignments.bin'))

  const stationIndex = buildStationGrid()
  statefulStationIndex = buildStationGrid(true)
  const trackIndex = buildTrackGrid()
  const osmNodes = await loadOsm()
  console.log(`Indexed ${stationIndex.grid.size} station cells and ${trackIndex.grid.size} track cells.`)

  const output = []
  const outputGrid = new Map()
  let curatedCount = 0

  for (const gate of CURATED_GATES) {
    const nearest = nearestStationFast(stationIndex, gate.lng, gate.lat)
    if (!nearest || nearest.distance > 30000) continue
    const tracks = mapToTrack(trackIndex, gate.lng, gate.lat)
    if (!tracks.length) continue
    if (alreadyThere(outputGrid, gate.lat, gate.lng, 55, 55)) continue
    const stateName = resolveState(nearest, gate.lng, gate.lat)
    const enriched = {
      ...gate,
      stationCode: nearest.code,
      stationName: name(nearest.code),
      stationState: stateName,
      stateSlug: slugify(stateName),
      stationDistanceMeters: Math.round(nearest.distance * 1000),
      trackDistanceMeters: Math.round(tracks[0].distance * 1000),
      tracks,
      source: 'curated',
    }
    addToOutput(output, outputGrid, enriched)
    curatedCount++
  }

  let osmCount = 0
  let skippedFar = 0
  let skippedNoTrack = 0
  let skippedDuplicate = 0
  const unnamedByStation = new Map()
  const sorted = osmNodes
    .filter((n) => n.type === 'node' && Number.isFinite(n.lat) && Number.isFinite(n.lon))
    .sort((a, b) => (a.id || 0) - (b.id || 0))

  for (let n = 0; n < sorted.length; n++) {
    const node = sorted[n]
    const nearest = nearestStationFast(stationIndex, node.lon, node.lat)
    if (!nearest || nearest.distance > 25000) {
      skippedFar++
      continue
    }
    const tracks = mapToTrack(trackIndex, node.lon, node.lat)
    if (!tracks.length) {
      skippedNoTrack++
      continue
    }
    if (alreadyThere(outputGrid, node.lat, node.lon, 60, 25)) {
      skippedDuplicate++
      continue
    }

    const tags = node.tags || {}
    const rawName = String(tags.name || tags.ref || '').trim()
    const stationName = name(nearest.code)
    let displayName = rawName
    if (!displayName || /^[\d\s\-\/]+$/.test(displayName) || displayName.length < 3) {
      const count = (unnamedByStation.get(nearest.code) || 0) + 1
      unnamedByStation.set(nearest.code, count)
      const shortRef = rawName && rawName.length <= 4 ? ` (${rawName})` : ''
      displayName = `Level crossing near ${stationName}${shortRef}${count > 1 && !rawName ? ' #' + count : ''}`
    }
    const stateName = resolveState(nearest, node.lon, node.lat)
    const gate = {
      id: `osm_${node.id}`,
      name: displayName,
      aliases: rawName ? [rawName, tags['name:kn']].filter(Boolean) : [],
      lat: Number(node.lat.toFixed(7)),
      lng: Number(node.lon.toFixed(7)),
      stationCode: nearest.code,
      stationName,
      stationState: stateName,
      stateSlug: slugify(stateName),
      locality: `${stationName} · ${nearest.distance.toFixed(1)} km from station`,
      source: 'osm',
      osmId: String(node.id),
      stationDistanceMeters: Math.round(nearest.distance * 1000),
      trackDistanceMeters: Math.round(tracks[0].distance * 1000),
      tracks,
    }
    addToOutput(output, outputGrid, gate)
    osmCount++
    if ((n + 1) % 10000 === 0) console.log(`  processed ${n + 1}/${sorted.length} OSM nodes…`)
  }

  // Group into state bundles.
  const byState = new Map()
  for (const gate of output) {
    const slug = gate.stateSlug || 'india'
    let entry = byState.get(slug)
    if (!entry) byState.set(slug, (entry = { slug, name: gate.stationState || 'India', gates: [] }))
    entry.gates.push(gate)
  }

  mkdirSync(outDir, { recursive: true })
  for (const file of readdirSync(outDir)) {
    if (file.endsWith('.json')) unlinkSync(join(outDir, file))
  }

  const states = []
  for (const entry of [...byState.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    entry.gates.sort(
      (a, b) =>
        Number(b.source === 'curated') - Number(a.source === 'curated') ||
        a.stationCode.localeCompare(b.stationCode) ||
        a.distanceMeters - b.distanceMeters ||
        a.name.localeCompare(b.name),
    )
    const payload = { state: entry.name, slug: entry.slug, count: entry.gates.length, gates: entry.gates }
    writeFileSync(join(outDir, entry.slug + '.json'), JSON.stringify(payload))
    states.push({
      slug: entry.slug,
      name: entry.name,
      count: entry.gates.length,
      stations: new Set(entry.gates.map((g) => g.stationCode)).size,
    })
  }

  const stationStates = {}
  for (const gate of output) stationStates[gate.stationCode] = gate.stateSlug
  const snapshot = JSON.parse(readFileSync(join(root, 'public/data/snapshot.json'), 'utf8'))
  const manifest = {
    version: 2,
    generatedAt: new Date().toISOString(),
    snapshot: { asof: snapshot.asof, version: snapshot.version },
    stationStates,
    counts: {
      total: output.length,
      curated: curatedCount,
      osm: osmCount,
      skippedFar,
      skippedNoTrack,
      skippedDuplicate,
      states: states.length,
    },
    states,
  }
  writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest))
  // Remove the old single-file index from earlier builds.
  const legacy = join(root, 'public/data/gates.json')
  if (existsSync(legacy)) unlinkSync(legacy)

  console.log(
    `\nWrote ${output.length} gates across ${states.length} states in ${((Date.now() - t0) / 1000).toFixed(1)}s`,
  )
  console.log('Counts:', manifest.counts)
  console.log(
    'Top states:',
    states
      .slice()
      .sort((a, b) => b.count - a.count)
      .slice(0, 10)
      .map((s) => `${s.name}:${s.count}`)
      .join(', '),
  )
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
