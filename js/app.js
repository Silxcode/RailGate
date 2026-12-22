import '@fontsource-variable/inter/index.css'
import '@fontsource-variable/manrope/index.css'
import '@fontsource-variable/newsreader/index.css'
import 'leaflet/dist/leaflet.css'

import { CONFIG } from './config.js'
import { CURATED_GATES, POPULAR_PLACES } from './data/gates.js'
import { ScheduleService } from './services/scheduleService.js'
import { GateService } from './services/gateService.js'
import { CrowdService } from './services/crowdService.js'
import { StatusPredictor } from './services/statusPredictor.js'
import { MapService } from './services/mapService.js'
import { clock, relative, MIN } from './core/time.ts'

const $ = (selector) => document.querySelector(selector)
const $$ = (selector) => Array.from(document.querySelectorAll(selector))

const STATUS_LABEL = {
  open: 'Open',
  closed: 'Closed',
  warning: 'Closing soon',
  unknown: 'Unknown',
}

const escapeHtml = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )

const state = {
  station: null,
  gates: [],
  selectedGate: null,
  tracks: [],
  me: null,
  view: 'home',
  indexFailed: false,
  loadingTimer: null,
}

let refreshTimer = null
let clockTimer = null
let toastTimer = null
let searchTimer = null
let stationRequest = 0

function toast(message) {
  const el = $('#toast')
  el.textContent = message
  el.classList.add('shown')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.remove('shown'), 3200)
}

function setLoading(percent, message) {
  const bar = $('#loading-bar')
  if (bar) bar.style.width = Math.max(4, Math.min(100, percent)) + '%'
  if (message) $('#loading-text').textContent = message
}

function hideLoading() {
  const el = $('#loading')
  el.classList.add('leaving')
  setTimeout(() => el.classList.add('hidden'), 320)
}

function updateClock() {
  const el = $('#clock-time')
  if (el) el.textContent = clock(Date.now())
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme
  const button = $('#theme-btn')
  if (!button) return
  button.setAttribute('aria-label', theme === 'dark' ? 'Use light theme' : 'Use dark theme')
  button.innerHTML =
    theme === 'dark'
      ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"></path></svg>`
      : `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"></path></svg>`
}

function readPrefs() {
  try {
    return JSON.parse(localStorage.getItem(CONFIG.PREFERENCES_KEY) || '{}')
  } catch {
    return {}
  }
}

function savePrefs(patch) {
  try {
    localStorage.setItem(CONFIG.PREFERENCES_KEY, JSON.stringify({ ...readPrefs(), ...patch }))
  } catch {
    /* ignore */
  }
}

function initTheme() {
  const saved = readPrefs().theme
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches
  applyTheme(saved || (prefersDark ? 'dark' : 'light'))
}

function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
  applyTheme(next)
  savePrefs({ theme: next })
}

function snapshotLabel(asof) {
  if (!asof) return '—'
  const date = new Date(asof + 'T00:00:00Z')
  if (Number.isNaN(date.getTime())) return asof
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

function statusPill(status) {
  return `<span class="status-pill ${status}">${STATUS_LABEL[status] || 'Unknown'}</span>`
}

function renderQuickRow() {
  const el = $('#quick-row')
  const items = [
    { label: 'Belagavi First Gate', gateId: 'bgm-first' },
    ...POPULAR_PLACES.map((p) => ({ label: p.label, stationCode: p.code })),
  ]
  el.innerHTML = items
    .map((item) =>
      item.gateId
        ? `<button class="chip accent" data-gate-id="${item.gateId}">${escapeHtml(item.label)}</button>`
        : `<button class="chip" data-station-code="${item.stationCode}">${escapeHtml(item.label)}</button>`,
    )
    .join('')

  el.querySelectorAll('.chip').forEach((chip) => {
    chip.onclick = () => {
      if (chip.dataset.gateId) void openGateById(chip.dataset.gateId)
      else void loadStation(chip.dataset.stationCode)
    }
  })
}

function updateAddGateCoords() {
  const note = $('#new-gate-coords')
  if (!note || !MapService.map) return
  const c = MapService.map.getCenter()
  note.textContent = `${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}`
}

function computePredictions() {
  const now = Date.now()
  for (const gate of state.gates) {
    gate.prediction = StatusPredictor.predict(gate, now, CrowdService.reports)
  }
  if (state.selectedGate) {
    state.selectedGate =
      state.gates.find((gate) => gate.id === state.selectedGate.id) || state.selectedGate
  }
}

function renderMap(fit = false) {
  MapService.render({
    gates: state.gates,
    selectedId: state.selectedGate?.id,
    tracks: state.tracks,
    me: state.me,
    onGateClick: (gate) => selectGate(state.gates.find((g) => g.id === gate.id) || gate),
  })
  if (fit && state.station) {
    MapService.fitGates(state.gates, [state.station.lat, state.station.lng])
  }
}

function renderHome() {
  if (!state.station) return
  const station = state.station
  const gates = state.gates
  $('#gates-eyebrow').textContent = `${station.state || 'India'} · ${station.zone || 'Railway'} · ${station.code}`
  $('#gates-title').textContent = `${station.name} gates`
  $('#station-meta').innerHTML = `<span>${escapeHtml(station.name)} (${escapeHtml(station.code)})</span><span>${gates.length} mapped gate${gates.length === 1 ? '' : 's'}</span>`

  const list = $('#gate-list')
  if (!gates.length) {
    list.innerHTML = `
      <div class="empty-state">
        <strong>No mapped gates near ${escapeHtml(station.name)} yet.</strong>
        <p>${
          state.indexFailed
            ? 'The gate index could not be loaded right now. Check your connection, or pan the map to a crossing and add it manually.'
            : 'Our gate index is expanding city by city. Pan the map to a crossing and add it — your gate is saved on this device.'
        }</p>
      </div>`
    return
  }

  list.innerHTML = gates
    .map((gate) => {
      const p = gate.prediction
      return `
        <button class="gate-card status-${p.status}" data-gate-id="${escapeHtml(gate.id)}">
          <span class="gate-card-stripe ${p.status}"></span>
          <span class="gate-card-body">
            <span class="gate-card-top">
              <strong>${escapeHtml(gate.name)}</strong>
              ${statusPill(p.status)}
            </span>
            <span class="gate-locality">${escapeHtml(gate.locality || 'Mapped crossing')} · ${gate.distanceMeters ?? 0} m from ${escapeHtml(station.code)}</span>
            <span class="gate-message">${escapeHtml(p.message)}</span>
          </span>
          <span class="gate-chevron" aria-hidden="true">›</span>
        </button>`
    })
    .join('')

  list.querySelectorAll('.gate-card').forEach((card) => {
    card.onclick = () => {
      const gate = state.gates.find((g) => g.id === card.dataset.gateId)
      if (gate) selectGate(gate)
    }
  })
}

function visitRow(visit, now, nextId) {
  const active = now >= visit.at - visit.lead * MIN && now <= visit.at + 2 * MIN
  const isNext = nextId === visit.id
  const diff = Math.round((visit.at - now) / MIN)
  return `
    <div class="visit-row${active ? ' active' : ''}${isNext ? ' next' : ''}">
      <div class="visit-time">
        <b>${escapeHtml(visit.time)}</b>
        <span>${escapeHtml(relative(diff))}</span>
      </div>
      <div class="visit-main">
        <strong>${escapeHtml(visit.train.num)} · ${escapeHtml(visit.train.name)}</strong>
        <span>${escapeHtml(visit.from)} → ${escapeHtml(visit.to)}</span>
      </div>
      <span class="visit-tag">${active ? 'Crossing' : isNext ? 'Next' : ''}</span>
    </div>`
}

function renderDetail(gate) {
  const p = gate.prediction
  const now = Date.now()
  const station = state.station
  const status = p.status
  const upcoming = (p.upcoming || []).filter((v) => v.at + 2 * MIN >= now)
  const nextId = p.next?.id
  const recent = CrowdService.reportsForGate(gate.id, now, 60).slice(0, 3)
  const confidence = Math.round((p.confidence || 0) * 100)

  $('#gate-detail').innerHTML = `
    <header class="detail-head">
      <p class="eyebrow">${escapeHtml(station.name)} · ${escapeHtml(station.code)} · ${gate.distanceMeters ?? 0} m from station</p>
      <h1>${escapeHtml(gate.name)}</h1>
      <p class="detail-sub">${escapeHtml(gate.locality || 'Mapped railway crossing')}</p>
    </header>

    <section class="status-card ${status}">
      <div class="status-card-top">
        <span class="status-big"><i class="dot ${status}"></i>${STATUS_LABEL[status] || 'Unknown'}</span>
        <span class="source-tag">${escapeHtml(p.dataSource || 'Estimate')}</span>
      </div>
      <p class="status-card-message">${escapeHtml(p.message)}</p>
      <div class="confidence-row">
        <span>${p.source === 'report' ? 'Recent report priority' : 'Timetable estimate'}</span>
        <b>${confidence}% confidence</b>
      </div>
      ${
        p.active
          ? `<p class="status-card-fine">Estimated crossing at ${escapeHtml(p.active.time)} IST. Stay behind the barrier until the train has fully cleared.</p>`
          : ''
      }
    </section>

    <section class="detail-section">
      <div class="section-head compact">
        <div>
          <p class="eyebrow">Next 3 hours</p>
          <h2>Trains at this gate</h2>
        </div>
        <span class="muted-count">${upcoming.length} estimated</span>
      </div>
      <div class="visit-list">
        ${
          upcoming.length
            ? upcoming
                .slice(0, 6)
                .map((visit) => visitRow(visit, now, nextId))
                .join('')
            : `<p class="empty-note">${
                p.trackDistance === null || p.trackDistance > 650
                  ? 'This gate is not close enough to a mapped railway track for a schedule estimate yet.'
                  : 'No scheduled trains in the next three hours.'
              }</p>`
        }
      </div>
    </section>

    <section class="report-card">
      <div class="section-head compact">
        <div>
          <p class="eyebrow">Help the next person</p>
          <h2>Is the gate open right now?</h2>
        </div>
      </div>
      <p class="report-copy">Your report takes priority for 10 minutes and is saved on this device.</p>
      <div class="report-actions">
        <button id="report-open" class="report-btn open">Gate is open</button>
        <button id="report-closed" class="report-btn closed">Gate is closed</button>
      </div>
      ${
        recent.length
          ? `<ul class="report-history">${recent
              .map((report) => {
                const mins = Math.max(0, Math.round((now - new Date(report.timestamp).getTime()) / MIN))
                return `<li><span class="dot ${report.status}"></span>${report.status === 'closed' ? 'Closed' : 'Open'} · ${mins === 0 ? 'just now' : mins + ' min ago'}</li>`
              })
              .join('')}</ul>`
          : ''
      }
    </section>

    <p class="detail-foot">
      ${p.trackDistance !== null && p.trackDistance !== undefined ? `Nearest mapped track: ${Math.round(p.trackDistance)} m. ` : ''}
      Gate coordinates ${gate.lat.toFixed(5)}, ${gate.lng.toFixed(5)}. Estimates only — always obey the warning signal.
    </p>
  `

  $('#report-open').onclick = () => reportStatus(gate, 'open')
  $('#report-closed').onclick = () => reportStatus(gate, 'closed')
}

function renderAll(fit = false) {
  renderMap(fit)
  if (state.selectedGate) renderDetail(state.selectedGate)
  else renderHome()
}

function showView(view) {
  state.view = view
  $('#view-home').classList.toggle('hidden', view !== 'home')
  $('#view-detail').classList.toggle('hidden', view !== 'detail')
  const panel = $('#panel')
  if (view === 'detail') panel.classList.add('detail-open')
  else panel.classList.remove('detail-open')
  scrollPanelTop()
}

function scrollPanelTop() {
  const scroller = $('#panel-scroll')
  if (scroller) scroller.scrollTop = 0
}

function selectGate(gate, { updateUrl = true } = {}) {
  state.selectedGate = gate
  showView('detail')
  renderMap(false)
  renderDetail(gate)
  MapService.setView(gate.lat, gate.lng, 16)
  if (updateUrl && state.station) {
    const url = new URL(window.location.href)
    url.search = ''
    url.searchParams.set('gate', gate.id)
    url.searchParams.set('station', state.station.code)
    history.replaceState(null, '', url)
  }
  closeSearch()
}

function backToHome({ updateUrl = true } = {}) {
  state.selectedGate = null
  showView('home')
  renderMap(true)
  renderHome()
  if (updateUrl) {
    const url = new URL(window.location.href)
    url.search = ''
    if (state.station?.code && state.station.code !== CONFIG.DEFAULT_STATION) {
      url.searchParams.set('station', state.station.code)
    }
    history.replaceState(null, '', url)
  }
}

async function reportStatus(gate, status) {
  CrowdService.submitReport(gate.id, gate.name, status)
  computePredictions()
  renderAll(false)
  toast(`Thanks — ${gate.name} marked ${status} on this device.`)
}

async function loadStation(code, { fit = true, gateId = null, quiet = false } = {}) {
  if (!code) return
  const station = ScheduleService.station(code)
  if (!station) {
    toast(`Station ${code} was not found in the timetable.`)
    return
  }
  const request = ++stationRequest
  state.station = station
  state.selectedGate = null
  state.gates = []
  state.tracks = []
  state.indexFailed = false

  // Show the new station immediately while gates are being looked up.
  showView('home')
  $('#gates-eyebrow').textContent = `${station.state || 'India'} · ${station.zone || 'Railway'} · ${station.code}`
  $('#gates-title').textContent = `${station.name} gates`
  $('#station-meta').innerHTML = `<span>${escapeHtml(station.name)} (${escapeHtml(station.code)})</span><span>Checking crossings…</span>`
  $('#gate-list').innerHTML = `<div class="empty-state loading-state"><span class="mini-spinner" aria-hidden="true"></span> Looking up railway crossings near ${escapeHtml(station.name)}…</div>`
  if (MapService.map && !quiet) MapService.focus(station.lat, station.lng, 13)

  const gates = await GateService.fetchGatesNearStation(station)
  if (request !== stationRequest) return

  state.gates = gates
  state.indexFailed = GateService.lastIndexFailed
  state.tracks = ScheduleService.tracksNear(station.lng, station.lat, 2.4).slice(0, 12)
  computePredictions()
  renderAll(fit)

  if (gateId) {
    const target = state.gates.find((g) => g.id === gateId)
    if (target) selectGate(target, { updateUrl: false })
    else if (!quiet) toast('That gate was not found near this station.')
  } else if (!quiet) {
    const url = new URL(window.location.href)
    url.search = ''
    if (station.code !== CONFIG.DEFAULT_STATION) url.searchParams.set('station', station.code)
    history.replaceState(null, '', url)
  }
}

async function openGateById(id) {
  let gate =
    state.gates.find((g) => g.id === id) ||
    CURATED_GATES.find((g) => g.id === id) ||
    GateService.getAllLocal().find((g) => g.id === id)
  if (!gate) return
  if (state.station?.code !== gate.stationCode || !state.gates.some((g) => g.id === id)) {
    await loadStation(gate.stationCode, { fit: false, quiet: true })
  }
  gate = state.gates.find((g) => g.id === id) || gate
  if (gate.prediction) selectGate(gate)
  else toast('That gate is no longer available.')
}

function closeSearch() {
  const results = $('#search-results')
  results.classList.add('hidden')
  results.innerHTML = ''
}

function renderSearch(query) {
  const results = $('#search-results')
  const clear = $('#search-clear')
  const q = query.trim().toLowerCase()
  clear.classList.toggle('hidden', !query)
  if (q.length < 2) {
    closeSearch()
    return
  }

  const gates = GateService.searchGates(q, 4)
  const stations = ScheduleService.searchStations(q, 5)

  if (!gates.length && !stations.length) {
    results.innerHTML = `<div class="search-empty">No gate or station found for “${escapeHtml(query.trim())}”. Try a station code like BGM.</div>`
    results.classList.remove('hidden')
    return
  }

  results.innerHTML = `
    ${
      gates.length
        ? `<p class="result-label">Gates</p>${gates
            .map(
              (g) => `<button class="result-item" data-result-gate="${escapeHtml(g.id)}">
                <span class="result-main"><strong>${escapeHtml(g.name)}</strong><small>${escapeHtml(g.locality || 'Railway gate')} · ${escapeHtml(g.stationCode)}</small></span>
                <span class="result-arrow">›</span>
              </button>`,
            )
            .join('')}`
        : ''
    }
    ${
      stations.length
        ? `<p class="result-label">Stations</p>${stations
            .map(
              (s) => `<button class="result-item" data-result-station="${escapeHtml(s.code)}">
                <span class="result-main"><strong>${escapeHtml(s.name)}</strong><small>${escapeHtml(s.code)}${s.state ? ' · ' + escapeHtml(s.state) : ''}</small></span>
                <span class="result-arrow">›</span>
              </button>`,
            )
            .join('')}`
        : ''
    }`

  results.querySelectorAll('[data-result-gate]').forEach((button) => {
    button.onclick = () => {
      const input = $('#search-input')
      input.value = ''
      closeSearch()
      void openGateById(button.dataset.resultGate)
    }
  })
  results.querySelectorAll('[data-result-station]').forEach((button) => {
    button.onclick = () => {
      const input = $('#search-input')
      input.value = ''
      closeSearch()
      void loadStation(button.dataset.resultStation)
    }
  })
  results.classList.remove('hidden')
}

function locateMe() {
  if (!navigator.geolocation) {
    toast('Location is not available in this browser. Search for a station instead.')
    return
  }
  const button = $('#near-me-btn')
  button.classList.add('busy')
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      button.classList.remove('busy')
      const lng = pos.coords.longitude
      const lat = pos.coords.latitude
      state.me = { lat, lng }
      const nearest = ScheduleService.nearest(lng, lat, 1)[0]
      if (!nearest) {
        toast('Could not match your location to a railway station.')
        return
      }
      toast(`Nearest station: ${nearest.name} (${nearest.code}) · ${nearest.distance.toFixed(1)} km away`)
      if (state.station?.code !== nearest.code) {
        await loadStation(nearest.code, { fit: true, quiet: true })
      } else {
        state.tracks = ScheduleService.tracksNear(state.station.lng, state.station.lat, 2.4).slice(0, 12)
        renderAll(false)
        if (MapService.map) MapService.map.flyTo([lat, lng], 14, { duration: 0.5 })
      }
    },
    () => {
      button.classList.remove('busy')
      toast('Location permission was not granted. Search for a station or gate instead.')
    },
    { enableHighAccuracy: true, timeout: 9000, maximumAge: 60_000 },
  )
}

function openAddGateModal() {
  if (!state.station) return
  $('#add-gate-modal').classList.remove('hidden')
  $('#new-gate-name').value = ''
  updateAddGateCoords()
  setTimeout(() => $('#new-gate-name').focus(), 30)
}

function closeAddGateModal() {
  $('#add-gate-modal').classList.add('hidden')
}

async function confirmAddGate() {
  const nameInput = $('#new-gate-name')
  const name = nameInput.value.trim()
  if (name.length < 2) {
    toast('Give the gate a name first.')
    nameInput.focus()
    return
  }
  if (!MapService.map || !state.station) return
  const center = MapService.map.getCenter()
  const gate = GateService.addLocalGate({
    name,
    lat: center.lat,
    lng: center.lng,
    stationCode: state.station.code,
  })
  closeAddGateModal()
  await loadStation(state.station.code, { fit: false, quiet: true })
  const saved = state.gates.find((g) => g.id === gate.id)
  if (saved) {
    selectGate(saved)
    toast(`${saved.name} saved on this device.`)
  }
}

function handlePopState() {
  void bootFromUrl()
}

async function bootFromUrl() {
  const params = new URLSearchParams(window.location.search)
  const gateId = params.get('gate')
  const stationCode = params.get('station')
  const curated = gateId ? CURATED_GATES.find((g) => g.id === gateId) : null
  const code = curated?.stationCode || stationCode || CONFIG.DEFAULT_STATION
  try {
    await loadStation(code, { fit: true, gateId, quiet: true })
  } catch (error) {
    console.error(error)
    toast('Could not open that station.')
    await loadStation(CONFIG.DEFAULT_STATION, { fit: true, quiet: true })
  }
}

function bindEvents() {
  $('#brand-btn').onclick = () => backToHome()
  $('#theme-btn').onclick = toggleTheme
  $('#near-me-btn').onclick = locateMe
  $('#locate-link').onclick = locateMe
  $('#back-btn').onclick = () => backToHome()

  const input = $('#search-input')
  input.oninput = () => renderSearch(input.value)
  input.onfocus = () => {
    if (input.value.trim().length >= 2) renderSearch(input.value)
  }
  input.onkeydown = (event) => {
    if (event.key === 'Enter') {
      const first = $('#search-results .result-item')
      if (first) first.click()
    }
    if (event.key === 'Escape') {
      input.value = ''
      closeSearch()
      input.blur()
    }
  }
  $('#search-clear').onclick = () => {
    input.value = ''
    closeSearch()
    input.focus()
  }
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.search-wrap')) closeSearch()
  })

  $('#sheet-handle').onclick = () => $('#panel').classList.toggle('expanded')
  $('#add-gate-btn').onclick = openAddGateModal
  $('#close-add-gate').onclick = closeAddGateModal
  $('#cancel-add-gate').onclick = closeAddGateModal
  $('#confirm-add-gate').onclick = confirmAddGate
  $('#add-gate-modal').addEventListener('click', (event) => {
    if (event.target.id === 'add-gate-modal') closeAddGateModal()
  })
  $('#new-gate-name').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') void confirmAddGate()
    if (event.key === 'Escape') closeAddGateModal()
  })
  $('#switch-station-btn').onclick = () => {
    scrollPanelTop()
    input.focus()
    input.select()
  }
  window.addEventListener('popstate', handlePopState)
}

async function init() {
  initTheme()
  bindEvents()
  updateClock()
  clockTimer = setInterval(updateClock, CONFIG.CLOCK_REFRESH_MS)

  try {
    setLoading(8, 'Reading station and timetable index…')
    await ScheduleService.init((message) => {
      const width = /index/.test(message)
        ? 18
        : /services/.test(message)
          ? 48
          : /track/.test(message)
            ? 78
            : 94
      setLoading(width, message)
    })
    setLoading(88, 'Loading local gate reports…')
    await CrowdService.init()
    await GateService.init()
    setLoading(96, 'Drawing the map…')

    $('#snapshot-date').textContent = snapshotLabel(ScheduleService.snapshot?.asof)
    MapService.init('map', [15.83734, 74.50135], 14)
    if (MapService.map) MapService.map.on('moveend', updateAddGateCoords)
    renderQuickRow()

    await bootFromUrl()
    setLoading(100, 'Ready')
    hideLoading()

    refreshTimer = setInterval(() => {
      computePredictions()
      renderAll(false)
    }, CONFIG.STATUS_REFRESH_MS)
  } catch (error) {
    console.error(error)
    setLoading(100, 'Railway data could not be loaded. Check your connection and retry.')
    $('#loading-text').textContent = 'Railway data could not be loaded. Check your connection and retry.'
    $('#retry-load').classList.remove('hidden')
    $('#retry-load').onclick = () => location.reload()
  }
}

document.addEventListener('DOMContentLoaded', () => {
  void init()
})
