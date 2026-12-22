import L from 'leaflet'

const escapeHtml = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )

export const MapService = {
  map: null,
  tileLayer: null,
  trackLayer: null,
  gateLayer: null,
  meLayer: null,
  onGateClick: null,

  init(elementId, center = [15.83734, 74.50135], zoom = 15) {
    if (this.map) {
      this.map.invalidateSize()
      return this.map
    }
    this.map = L.map(elementId, {
      zoomControl: false,
      attributionControl: false,
      preferCanvas: true,
    }).setView(center, zoom)

    L.control.zoom({ position: 'bottomright' }).addTo(this.map)

    this.tileLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap contributors',
    }).addTo(this.map)

    this.trackLayer = L.layerGroup().addTo(this.map)
    this.gateLayer = L.layerGroup().addTo(this.map)
    this.meLayer = L.layerGroup().addTo(this.map)
    setTimeout(() => this.map?.invalidateSize(), 150)
    return this.map
  },

  visiblePadding() {
    const mobile = window.innerWidth < 900
    return mobile
      ? { top: 96, left: 26, right: 26, bottom: Math.round(minSheetHeight()) + 18 }
      : { top: 84, left: 448, right: 42, bottom: 54 }
  },

  focus(lat, lng, zoom = 15) {
    if (!this.map) {
      this.init('map', [lat, lng], zoom)
      return
    }
    const pad = this.visiblePadding()
    const size = this.map.getSize()
    const desiredX = pad.left + (size.x - pad.left - pad.right) / 2
    const desiredY = pad.top + (size.y - pad.top - pad.bottom) / 2
    const projected = this.map.project([lat, lng], zoom)
    const centerPoint = projected
      .subtract([desiredX, desiredY])
      .add([size.x / 2, size.y / 2])
    const center = this.map.unproject(centerPoint, zoom)
    this.map.flyTo(center, zoom, { duration: 0.55 })
  },

  setView(lat, lng, zoom = 15) {
    this.focus(lat, lng, zoom)
  },

  setSelected(gate) {
    this.gateLayer?.eachLayer((marker) => {
      const el = marker.getElement?.()?.querySelector?.('.gate-marker')
      if (el) el.classList.toggle('selected', el.dataset.gateId === gate.id)
    })
  },

  render({ gates = [], selectedId, tracks = [], me, onGateClick } = {}) {
    if (!this.map) this.init('map')
    if (onGateClick) this.onGateClick = onGateClick
    this.trackLayer.clearLayers()
    this.gateLayer.clearLayers()
    this.meLayer.clearLayers()

    for (const track of tracks) {
      if (!track.points?.length) continue
      L.polyline(
        track.points.map(([lng, lat]) => [lat, lng]),
        {
          color: '#174c7a',
          weight: 3,
          opacity: 0.42,
          lineCap: 'round',
          dashArray: track.match ? undefined : '4 6',
          interactive: false,
        },
      ).addTo(this.trackLayer)
    }

    for (const gate of gates) {
      const status = gate.prediction?.status || 'unknown'
      const selected = gate.id === selectedId
      const icon = L.divIcon({
        className: 'gate-marker-shell',
        html: `<button type="button" class="gate-marker status-${status}${selected ? ' selected' : ''}" data-gate-id="${escapeHtml(gate.id)}" aria-label="${escapeHtml(gate.name)} — ${escapeHtml(status)}">
          <span class="gate-marker-pin"><i></i></span>
          <span class="gate-marker-label">${escapeHtml(gate.name)}</span>
        </button>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      })
      const marker = L.marker([gate.lat, gate.lng], {
        icon,
        zIndexOffset: selected ? 1000 : 0,
        keyboard: false,
      }).addTo(this.gateLayer)
      marker.on('click', () => this.onGateClick?.(gate))
    }

    if (me) {
      L.circleMarker([me.lat, me.lng], {
        radius: 7,
        color: '#fffdf8',
        weight: 2,
        fillColor: '#c14e23',
        fillOpacity: 1,
      }).addTo(this.meLayer)
    }
  },

  fitGates(gates, fallbackCenter) {
    if (!this.map) return
    const pad = this.visiblePadding()
    const paddingTopLeft = [pad.left, pad.top]
    const paddingBottomRight = [pad.right, pad.bottom]
    const points = gates.map((g) => [g.lat, g.lng])
    if (points.length > 1) {
      this.map.fitBounds(points, {
        paddingTopLeft,
        paddingBottomRight,
        maxZoom: 15,
        animate: true,
      })
    } else if (points.length === 1) {
      this.focus(points[0][0], points[0][1], 15)
    } else if (fallbackCenter) {
      this.focus(fallbackCenter[0], fallbackCenter[1], 13)
    }
  },
}

function minSheetHeight() {
  return Math.min(window.innerHeight * 0.6, 560)
}

if (typeof window !== 'undefined') window.MapService = MapService
