/** Defaults for the auto-updater configuration. */
export const DEFAULTS = Object.freeze({
  enabled: true,
  autoUpdate: true,
  checkIntervalMinutes: 1440,
  checkOnStart: true,
  startDelaySeconds: 30,
  includePrerelease: false,
  minimumReleaseAgeHours: 24,
  includeDisabled: true,
  autoApproveBuildScripts: false,
})

function booleanOf(value, fallback) {
  return typeof value === 'boolean' ? value : fallback
}

function numberOf(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, value))
}

/** Merge user configuration over defaults, ignoring malformed values. */
export function normalizeOptions(config) {
  const raw = config !== null && typeof config === 'object' && !Array.isArray(config) ? config : {}
  return {
    enabled: booleanOf(raw.enabled, DEFAULTS.enabled),
    autoUpdate: booleanOf(raw.autoUpdate, DEFAULTS.autoUpdate),
    checkIntervalMinutes: numberOf(raw.checkIntervalMinutes, DEFAULTS.checkIntervalMinutes, 1, 1440),
    checkOnStart: booleanOf(raw.checkOnStart, DEFAULTS.checkOnStart),
    startDelaySeconds: numberOf(raw.startDelaySeconds, DEFAULTS.startDelaySeconds, 0, 3600),
    includePrerelease: booleanOf(raw.includePrerelease, DEFAULTS.includePrerelease),
    minimumReleaseAgeHours: numberOf(raw.minimumReleaseAgeHours, DEFAULTS.minimumReleaseAgeHours, 0, 8760),
    includeDisabled: booleanOf(raw.includeDisabled, DEFAULTS.includeDisabled),
    autoApproveBuildScripts: booleanOf(raw.autoApproveBuildScripts, DEFAULTS.autoApproveBuildScripts),
  }
}
