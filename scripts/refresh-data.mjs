// Refresh RailGate's timetable and track bundles from the public TrainRadar
// snapshot (derived from pjay-in / OpenStreetMap). Validates the download before
// replacing local files. Run with Node 24:
//   npm run data:refresh
//   npm run data:refresh -- --force
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const force = process.argv.includes('--force')
const BASE = 'https://trainradar.co.in/data/'

async function fetchBuffer(name) {
  const response = await fetch(BASE + name, { signal: AbortSignal.timeout(120000) })
  if (!response.ok) throw Error(`${name}: HTTP ${response.status}`)
  return Buffer.from(await response.arrayBuffer())
}

async function main() {
  const localPath = join(root, 'public/data/snapshot.json')
  const local = JSON.parse(readFileSync(localPath, 'utf8'))

  const snapshotBuffer = await fetchBuffer('snapshot.json')
  const remote = JSON.parse(snapshotBuffer.toString('utf8'))
  if (!remote.version || !remote.asof || !remote.services || !remote.stations)
    throw Error('Remote snapshot is missing required metadata')
  if (!force && remote.version === local.version && remote.asof <= local.asof) {
    console.log(`Timetable snapshot is current (${local.asof}, ${local.version}).`)
    return
  }

  console.log(`Found snapshot ${remote.asof} (${remote.services} services, ${remote.stations} stations).`)
  console.log('Downloading services.bin and alignments.bin…')
  const [servicesBuffer, alignmentsBuffer] = await Promise.all([
    fetchBuffer('services.bin'),
    fetchBuffer('alignments.bin'),
  ])

  const services = JSON.parse(gunzipSync(servicesBuffer).toString('utf8'))
  const alignments = JSON.parse(gunzipSync(alignmentsBuffer).toString('utf8'))
  if (!Array.isArray(services.trains) || Object.keys(services.stations || {}).length === 0)
    throw Error('Downloaded services bundle is invalid')
  if (services.trains.length !== remote.services)
    throw Error(`Service count mismatch: ${services.trains.length} vs ${remote.services}`)
  if (Object.keys(services.stations).length !== remote.stations)
    throw Error(
      `Station count mismatch: ${Object.keys(services.stations).length} vs ${remote.stations}`,
    )
  if (!alignments.routes || !alignments.lines)
    throw Error('Downloaded alignments bundle is invalid')

  writeFileSync(localPath, snapshotBuffer)
  writeFileSync(join(root, 'public/data/services.bin'), servicesBuffer)
  writeFileSync(join(root, 'public/data/alignments.bin'), alignmentsBuffer)
  console.log(`Updated timetable data to ${remote.asof}.`)
  console.log('Run "npm run gates:ingest -- --refresh" to rebuild the gate index and tests.')
}

main().catch((error) => {
  console.error(error.message || error)
  process.exitCode = 1
})
