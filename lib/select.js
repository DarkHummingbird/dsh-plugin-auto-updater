/**
 * Why one listed release cannot be installed automatically, or undefined.
 * With a release-age gate, a missing or invalid publication time is refused
 * rather than silently treated as old enough.
 * @param {object} version A PluginVersion returned by pluginManager.listVersions().
 * @param {ReturnType<import('./options.js').normalizeOptions>} options
 * @param {number} now Milliseconds since the epoch.
 */
export function ineligibleReason(version, options, now = Date.now()) {
  if (version === null || typeof version !== 'object') return 'invalid-version'
  if (typeof version.version !== 'string' || version.version === '') return 'invalid-version'
  if (version.bundle !== true) return 'not-a-bundle'
  if (version.deprecated) return 'deprecated'
  if (version.incompatible) return 'incompatible'
  if (version.prerelease && !options.includePrerelease) return 'prerelease'
  if (options.minimumReleaseAgeHours > 0) {
    const publishedAt = typeof version.publishedAt === 'string'
      ? Date.parse(version.publishedAt)
      : Number.NaN
    if (!Number.isFinite(publishedAt)) return 'release-age-unknown'
    if (now - publishedAt < options.minimumReleaseAgeHours * 60 * 60 * 1000) return 'release-age'
  }
  return undefined
}

/** Whether one listed release can be installed by this automatic updater. */
export function isEligibleVersion(version, options, now = Date.now()) {
  return ineligibleReason(version, options, now) === undefined
}

/**
 * Pick the newest eligible release. listVersions() already returns newest first.
 * @param {readonly object[]} versions
 */
export function chooseVersion(versions, options, now = Date.now()) {
  if (!Array.isArray(versions)) return undefined
  return versions.find(version => isEligibleVersion(version, options, now))
}

/**
 * Collect installed third-party registry bundles that should be checked, with
 * this plugin last so it cannot interrupt its own run by updating itself.
 * @param {readonly object[]} bundles BundleInfo records from listBundles().
 * @param {ReturnType<import('./options.js').normalizeOptions>} options
 * @param {string} selfName
 */
export function selectCandidates(bundles, options, selfName) {
  if (!Array.isArray(bundles)) return []
  const byName = new Map()
  for (const bundle of bundles) {
    if (bundle === null || typeof bundle !== 'object') continue
    if (bundle.installed !== true) continue
    if (bundle.availability !== 'profile') continue
    if (bundle.official === true) continue
    if (typeof bundle.name !== 'string' || bundle.name === '') continue
    if (typeof bundle.version !== 'string' || bundle.version === '') continue
    if (typeof bundle.source !== 'string' || bundle.source === '') continue
    if (/^(?:link|file|workspace|portal|git\+|git|https?|ssh|github|gitlab|bitbucket):/i.test(bundle.source)) continue
    if (bundle.source.startsWith('/') || /^[A-Za-z]:[\\/]/.test(bundle.source)) continue
    if (bundle.error !== undefined || bundle.readOnlyReason !== undefined) continue
    if (bundle.update === 'git') continue
    if (!options.includeDisabled && bundle.enabled !== true) continue
    if (byName.has(bundle.name)) continue
    byName.set(bundle.name, {
      name: bundle.name,
      version: bundle.version,
      enabled: bundle.enabled === true,
      source: bundle.source,
    })
  }
  return [...byName.values()].sort((left, right) => {
    const leftSelf = left.name === selfName ? 1 : 0
    const rightSelf = right.name === selfName ? 1 : 0
    return leftSelf - rightSelf || left.name.localeCompare(right.name)
  })
}
