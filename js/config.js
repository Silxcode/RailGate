export const CONFIG = {
  APP_NAME: 'RailGate',
  TAGLINE: 'Know before you cross.',
  PILOT_CITY: 'Belagavi, Karnataka',
  DEFAULT_STATION: 'BGM',
  DEFAULT_GATE: 'bgm-first',
  PREFERENCES_KEY: 'railgate_preferences_v1',
  STATUS_REFRESH_MS: 30 * 1000,
  CLOCK_REFRESH_MS: 15 * 1000,
  STORAGE_KEYS: {
    GATES_CACHE: 'railgate_gates_cache',
    PREFS: 'railgate_preferences_v1',
  },
}

if (typeof window !== 'undefined') window.CONFIG = CONFIG
