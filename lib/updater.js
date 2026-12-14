import { chooseVersion, ineligibleReason, selectCandidates } from './select.js'

function messageOf(error) {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

function failed(change) {
  return change?.application === 'failed' || change?.application === 'cancelled'
}

function pendingBuildsOf(update) {
  const names = new Set()
  for (const change of [update?.result, update?.restore]) {
    if (Array.isArray(change?.pendingBuilds)) {
      for (const name of change.pendingBuilds) {
        if (typeof name === 'string' && name !== '') names.add(name)
      }
    }
  }
  return [...names]
}

function describeFailure(update) {
  const result = update?.result
  const parts = []
  if (result?.application) parts.push(result.application)
  if (result?.error?.code) parts.push(result.error.code)
  if (result?.error?.diagnostic) parts.push(String(result.error.diagnostic).slice(0, 500))
  const pending = pendingBuildsOf(update)
  if (pending.length > 0) parts.push(`pending build scripts: ${pending.join(', ')}`)
  if (failed(update?.restore)) {
    const restoreError = update.restore.error
    const detail = restoreError?.diagnostic ?? restoreError?.code
    parts.push(`restore failed${detail ? `: ${String(detail).slice(0, 300)}` : ''}`)
  }
  return parts.join('; ') || 'unknown update failure'
}

async function updateBundle(pm, name, version, options, log) {
  const first = await pm.updateBundle(name, version)
  if (!options.autoApproveBuildScripts || !failed(first?.result)) return first
  const pending = pendingBuildsOf(first)
  if (pending.length === 0) return first
  log(`retrying ${name}@${version} with approved build scripts: ${pending.join(', ')}`)
  return pm.updateBundle(name, version, { approvedBuilds: pending })
}

async function restoreSelectionIfNeeded(pm, candidate, log) {
  if (!candidate.enabled) return undefined
  let current
  try {
    const bundles = await pm.listBundles()
    current = Array.isArray(bundles)
      ? bundles.find(bundle => bundle?.name === candidate.name)
      : undefined
  } catch (error) {
    return `could not verify plugin selection after the update: ${messageOf(error)}`
  }
  if (current === undefined || current.enabled !== false) return undefined
  if (typeof pm.setBundleEnabled !== 'function') {
    return 'the failed update left the plugin disabled and this plugin manager cannot re-enable it'
  }
  try {
    const result = await pm.setBundleEnabled(candidate.name, true)
    if (failed(result)) {
      const detail = result?.error?.diagnostic ?? result?.error?.code ?? result?.application
      return `the failed update left the plugin disabled and re-enabling it failed${detail ? `: ${detail}` : ''}`
    }
    log(`restored enabled selection for ${candidate.name}`)
    return undefined
  } catch (error) {
    return `the failed update left the plugin disabled and re-enabling it failed: ${messageOf(error)}`
  }
}

/**
 * Run one complete check/update pass.
 * @param {object} pm The Host pluginManager service.
 * @param {ReturnType<import('./options.js').normalizeOptions>} options
 * @param {{ log?: (message: string) => void, warn?: (message: string) => void, now?: number, signal?: AbortSignal, selfName?: string }} context
 */
export async function checkForUpdates(pm, options, context = {}) {
  const {
    log = () => {},
    warn = log,
    now = Date.now(),
    signal,
    selfName = '',
  } = context
  const bundles = await pm.listBundles()
  const candidates = selectCandidates(bundles, options, selfName)
  const summary = {
    candidates: candidates.length,
    checked: 0,
    available: [],
    updated: [],
    upToDate: [],
    deferred: [],
    refused: [],
    failed: [],
  }

  if (candidates.length === 0) {
    log('no installed third-party registry plugins to check')
    return summary
  }

  for (const candidate of candidates) {
    if (signal?.aborted) break
    summary.checked += 1

    let listing
    try {
      listing = await pm.listVersions(candidate.name, undefined, signal)
    } catch (error) {
      if (signal?.aborted) break
      const message = messageOf(error)
      summary.failed.push({ name: candidate.name, stage: 'check', message })
      warn(`could not check ${candidate.name}: ${message}`)
      continue
    }

    if (listing?.status !== 'listed') {
      const reason = listing?.reason ?? listing?.problem ?? 'version list unavailable'
      summary.refused.push({ name: candidate.name, reason })
      continue
    }

    const target = chooseVersion(listing.versions, options, now)
    if (target === undefined) {
      if (Array.isArray(listing.versions) && listing.versions.length > 0) {
        const newest = listing.versions[0]
        summary.deferred.push({
          name: candidate.name,
          version: typeof newest?.version === 'string' ? newest.version : undefined,
          reason: ineligibleReason(newest, options, now) ?? 'not-eligible',
          newerVersions: listing.versions.length,
        })
      } else {
        summary.upToDate.push(candidate.name)
      }
      continue
    }

    const detected = { name: candidate.name, from: listing.installed, to: target.version }
    summary.available.push(detected)
    log(`update available: ${detected.name} ${detected.from} -> ${detected.to}`)
    if (!options.autoUpdate) continue

    let update
    try {
      update = await updateBundle(pm, candidate.name, target.version, options, log)
    } catch (error) {
      if (signal?.aborted) break
      const message = messageOf(error)
      const selection = await restoreSelectionIfNeeded(pm, candidate, log)
      const detail = selection === undefined ? message : `${message}; ${selection}`
      summary.failed.push({ ...detected, stage: 'update', message: detail })
      warn(`update failed for ${candidate.name}: ${detail}`)
      continue
    }

    if (failed(update?.result)) {
      const selection = await restoreSelectionIfNeeded(pm, candidate, log)
      const reason = selection === undefined ? describeFailure(update) : `${describeFailure(update)}; ${selection}`
      summary.failed.push({ ...detected, stage: 'update', message: reason })
      warn(`update failed for ${candidate.name}: ${reason}`)
      continue
    }

    summary.updated.push({ ...detected, application: update?.result?.application })
    log(`updated ${candidate.name} ${detected.from} -> ${detected.to} (${update?.result?.application ?? 'done'})`)
    if (signal?.aborted) break
  }

  log(
    `check finished: ${summary.checked} checked, ${summary.available.length} available, `
      + `${summary.updated.length} updated, ${summary.deferred.length} deferred, `
      + `${summary.failed.length} failed, ${summary.refused.length} skipped`,
  )
  return summary
}
