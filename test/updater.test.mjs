import test from 'node:test'
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { DEFAULTS, normalizeOptions } from '../lib/options.js'
import { chooseVersion, ineligibleReason, isEligibleVersion, selectCandidates } from '../lib/select.js'
import { checkForUpdates } from '../lib/updater.js'
import { apply } from '../index.js'

const NOW = Date.parse('2026-12-14T14:00:00Z')
const ago = hours => new Date(NOW - hours * 60 * 60 * 1000).toISOString()
const fast = overrides => normalizeOptions({ minimumReleaseAgeHours: 0, ...overrides })
const version = (value, extra = {}) => ({
  version: value,
  bundle: true,
  prerelease: false,
  tags: ['latest'],
  ...extra,
})
const bundle = (name, extra = {}) => ({
  name,
  availability: 'profile',
  official: false,
  installed: true,
  enabled: true,
  removable: true,
  version: '1.0.0',
  source: `${name}@1.0.0`,
  rows: [],
  overrides: [],
  ...extra,
})
const applied = name => ({
  from: '1.0.0',
  to: '1.1.0',
  step: 'install',
  result: { changed: true, application: 'applied', stage: 'install', target: name },
})

test('normalizeOptions applies defaults and clamps numbers', () => {
  assert.deepEqual(normalizeOptions(undefined), DEFAULTS)
  assert.equal(DEFAULTS.checkIntervalMinutes, 1440)
  const options = normalizeOptions({
    enabled: false,
    checkIntervalMinutes: 5000,
    startDelaySeconds: -4,
    minimumReleaseAgeHours: 99999,
    includePrerelease: true,
    includeDisabled: 'yes',
  })
  assert.equal(options.enabled, false)
  assert.equal(options.checkIntervalMinutes, 1440)
  assert.equal(options.startDelaySeconds, 0)
  assert.equal(options.minimumReleaseAgeHours, 8760)
  assert.equal(options.includePrerelease, true)
  assert.equal(options.includeDisabled, DEFAULTS.includeDisabled)
})

test('eligibility skips prereleases, deprecated, incompatible, and too-new releases', () => {
  const mature = fast({ minimumReleaseAgeHours: 24 })
  assert.equal(isEligibleVersion(version('1.1.0', { publishedAt: ago(1) }), mature, NOW), false)
  assert.equal(isEligibleVersion(version('1.0.9', { publishedAt: ago(25) }), mature, NOW), true)
  assert.equal(ineligibleReason(version('1.0.9', { publishedAt: ago(25) }), mature, NOW), undefined)
  assert.equal(isEligibleVersion(version('1.1.0', { publishedAt: ago(1) }), fast(), NOW), true)
  assert.equal(isEligibleVersion(version('1.2.0', { prerelease: true }), fast(), NOW), false)
  assert.equal(isEligibleVersion(version('1.2.0', { prerelease: true }), fast({ includePrerelease: true }), NOW), true)
  assert.equal(isEligibleVersion(version('1.2.0', { deprecated: 'use 2.0' }), fast(), NOW), false)
  assert.equal(isEligibleVersion(version('1.2.0', { incompatible: { name: 'x' } }), fast(), NOW), false)
  assert.equal(isEligibleVersion(version('1.2.0', { bundle: false }), fast(), NOW), false)
  assert.equal(ineligibleReason(version('1.2.0', { publishedAt: ago(1) }), mature, NOW), 'release-age')
  assert.equal(ineligibleReason(version('1.2.0'), mature, NOW), 'release-age-unknown')
  assert.equal(ineligibleReason(version('1.2.0', { prerelease: true }), mature, NOW), 'prerelease')
  assert.equal(ineligibleReason(version('1.2.0', { deprecated: 'use 2.0' }), mature, NOW), 'deprecated')
  assert.equal(ineligibleReason(version('1.2.0', { incompatible: { name: 'x' } }), mature, NOW), 'incompatible')
  assert.equal(ineligibleReason(version('1.2.0', { bundle: false }), mature, NOW), 'not-a-bundle')
})

test('chooseVersion picks the newest release that is past the age gate', () => {
  const options = fast({ minimumReleaseAgeHours: 24 })
  const chosen = chooseVersion([
    version('1.1.1', { publishedAt: ago(1) }),
    version('1.1.0', { publishedAt: ago(25) }),
    version('1.0.9', { publishedAt: ago(48) }),
  ], options, NOW)
  assert.equal(chosen?.version, '1.1.0')
})

test('selectCandidates keeps installed third-party registry bundles and puts self last', () => {
  const bundles = [
    bundle('zeta'),
    bundle('self-id'),
    bundle('disabled', { enabled: false }),
    bundle('official', { official: true }),
    bundle('git', { update: 'git', source: 'git+https://example.test/x.git#abc' }),
    bundle('local', { source: 'link:/tmp/local-plugin' }),
    bundle('tarball', { source: 'https://example.test/plugin.tgz' }),
    bundle('readonly', { readOnlyReason: 'management-required' }),
    bundle('errored', { error: { code: 'not-bundle' } }),
    bundle('not-installed', { installed: false }),
  ]
  assert.deepEqual(
    selectCandidates(bundles, fast(), 'self-id').map(item => item.name),
    ['disabled', 'zeta', 'self-id'],
  )
  assert.deepEqual(
    selectCandidates(bundles, fast({ includeDisabled: false }), 'self-id').map(item => item.name),
    ['zeta', 'self-id'],
  )
})

test('checkForUpdates updates every eligible bundle and records a summary', async () => {
  const calls = []
  const pm = {
    async listBundles() {
      return [bundle('zeta'), bundle('alpha')]
    },
    async listVersions(name) {
      calls.push(['list', name])
      return {
        status: 'listed',
        installed: '1.0.0',
        versions: [version('1.1.0', { publishedAt: ago(48) })],
      }
    },
    async updateBundle(name, target, options) {
      calls.push(['update', name, target, options])
      return applied(name)
    },
  }
  const logs = []
  const summary = await checkForUpdates(pm, fast(), { log: message => logs.push(message), now: NOW })
  assert.equal(summary.checked, 2)
  assert.deepEqual(summary.available.map(item => item.name), ['alpha', 'zeta'])
  assert.deepEqual(summary.updated.map(item => item.name), ['alpha', 'zeta'])
  assert.deepEqual(summary.failed, [])
  assert.deepEqual(
    calls.filter(call => call[0] === 'update').map(call => call[1]),
    ['alpha', 'zeta'],
  )
  assert.ok(logs.at(-1)?.includes('check finished: 2 checked'))
})

test('autoUpdate=false detects updates without installing them', async () => {
  let updateCalls = 0
  const pm = {
    async listBundles() { return [bundle('alpha')] },
    async listVersions() {
      return { status: 'listed', installed: '1.0.0', versions: [version('1.1.0', { publishedAt: ago(48) })] }
    },
    async updateBundle() {
      updateCalls += 1
      return applied('alpha')
    },
  }
  const summary = await checkForUpdates(pm, fast({ autoUpdate: false }), { now: NOW })
  assert.equal(summary.available.length, 1)
  assert.equal(summary.updated.length, 0)
  assert.equal(updateCalls, 0)
})

test('refused version lists and lookup errors are reported without stopping the pass', async () => {
  const pm = {
    async listBundles() { return [bundle('refused'), bundle('broken'), bundle('good')] },
    async listVersions(name) {
      if (name === 'refused') return { status: 'refused', problem: 'not-updatable', reason: 'git copy' }
      if (name === 'broken') throw new Error('registry unreachable')
      return { status: 'listed', installed: '1.0.0', versions: [] }
    },
    async updateBundle() { throw new Error('should not be called') },
  }
  const warnings = []
  const summary = await checkForUpdates(pm, fast(), {
    now: NOW,
    warn: message => warnings.push(message),
  })
  assert.equal(summary.checked, 3)
  assert.equal(summary.refused.length, 1)
  assert.equal(summary.failed.length, 1)
  assert.equal(summary.failed[0].stage, 'check')
  assert.deepEqual(summary.upToDate, ['good'])
  assert.equal(warnings.length, 1)
})

test('newer releases blocked by policy are deferred, not reported as up to date', async () => {
  const pm = {
    async listBundles() { return [bundle('alpha')] },
    async listVersions() {
      return {
        status: 'listed',
        installed: '1.0.0',
        versions: [version('1.1.0', { publishedAt: ago(1) })],
      }
    },
  }
  const summary = await checkForUpdates(pm, fast({ minimumReleaseAgeHours: 24 }), { now: NOW })
  assert.deepEqual(summary.upToDate, [])
  assert.equal(summary.available.length, 0)
  assert.deepEqual(summary.deferred, [{
    name: 'alpha',
    version: '1.1.0',
    reason: 'release-age',
    newerVersions: 1,
  }])
})

test('build-script approval retries only when the option is enabled', async () => {
  const buildFailure = {
    from: '1.0.0',
    to: '1.1.0',
    step: 'install',
    result: {
      changed: false,
      application: 'failed',
      stage: 'install',
      target: 'alpha',
      pendingBuilds: ['esbuild'],
      error: { code: 'operation-error', diagnostic: 'Ignored build scripts: esbuild' },
    },
    restore: { changed: true, application: 'applied', stage: 'install', target: 'alpha@1.0.0' },
  }
  const makePm = (calls) => ({
    async listBundles() { return [bundle('alpha')] },
    async listVersions() {
      return { status: 'listed', installed: '1.0.0', versions: [version('1.1.0', { publishedAt: ago(48) })] }
    },
    async updateBundle(name, target, options) {
      calls.push({ name, target, options })
      return calls.length === 1 ? buildFailure : applied(name)
    },
  })

  const deniedCalls = []
  const denied = await checkForUpdates(makePm(deniedCalls), fast(), { now: NOW })
  assert.equal(deniedCalls.length, 1)
  assert.equal(denied.failed.length, 1)
  assert.equal(denied.updated.length, 0)

  const approvedCalls = []
  const approved = await checkForUpdates(makePm(approvedCalls), fast({ autoApproveBuildScripts: true }), { now: NOW })
  assert.equal(approvedCalls.length, 2)
  assert.deepEqual(approvedCalls[1].options, { approvedBuilds: ['esbuild'] })
  assert.equal(approved.updated.length, 1)
  assert.equal(approved.failed.length, 0)
})

test('a failed update re-enables a previously enabled bundle that was deselected', async () => {
  let selected = true
  const selectionCalls = []
  const logs = []
  const pm = {
    async listBundles() { return [bundle('alpha', { enabled: selected })] },
    async listVersions() {
      return { status: 'listed', installed: '1.0.0', versions: [version('1.1.0', { publishedAt: ago(48) })] }
    },
    async updateBundle() {
      selected = false
      return {
        from: '1.0.0',
        to: '1.1.0',
        step: 'remove',
        result: {
          changed: false,
          application: 'failed',
          stage: 'remove',
          target: 'alpha',
          error: { code: 'bundle-in-use' },
        },
      }
    },
    async setBundleEnabled(name, enabled) {
      selectionCalls.push([name, enabled])
      selected = enabled
      return { changed: true, application: 'applied', stage: 'enable', target: name, enabled }
    },
  }
  const summary = await checkForUpdates(pm, fast(), { now: NOW, log: message => logs.push(message) })
  assert.deepEqual(selectionCalls, [['alpha', true]])
  assert.equal(selected, true)
  assert.equal(summary.failed.length, 1)
  assert.ok(summary.failed[0].message.includes('bundle-in-use'))
  assert.ok(logs.some(message => message.includes('restored enabled selection for alpha')))
})

test('apply starts the timer and exposes check and status actions through the tool', async () => {
  const cleanups = []
  let registered
  const pm = {
    async listBundles() { return [] },
    async listVersions() { throw new Error('should not be called') },
    async updateBundle() { throw new Error('should not be called') },
  }
  const ctx = {
    pluginManager: pm,
    effect(execute) {
      const cleanup = execute()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
    },
    inject(_dependencies, callback) {
      callback(ctx)
    },
    get() {
      return undefined
    },
    tools: {
      register(tool) {
        registered = tool
        return () => {}
      },
    },
  }
  const info = console.info
  const warn = console.warn
  console.info = () => {}
  console.warn = () => {}
  try {
    apply(ctx, { startDelaySeconds: 0.02, checkIntervalMinutes: 1440 })
    assert.equal(registered?.name, 'plugin_auto_update_check')
    const initial = await registered.execute({ action: 'status' })
    assert.equal(initial.status, 'status')
    assert.equal(initial.checking, false)
    assert.equal(initial.lastRun, null)
    assert.equal(initial.config.checkIntervalMinutes, 1440)
    await new Promise(resolve => setTimeout(resolve, 120))
    const status = await registered.execute({ action: 'status' })
    assert.equal(status.status, 'status')
    assert.equal(status.lastRun?.trigger, 'timer')
    assert.equal(status.lastRun?.status, 'done')
    assert.equal(status.lastRun?.summary?.candidates, 0)
    const manual = await registered.execute({ action: 'run' })
    assert.equal(manual.status, 'done')
    assert.equal(manual.summary.candidates, 0)
  } finally {
    for (const cleanup of cleanups.reverse()) await cleanup()
    console.info = info
    console.warn = warn
  }
})

test('scheduled checks escape an inherited HMR transaction context', async () => {
  const executing = new AsyncLocalStorage()
  const seen = []
  const cleanups = []
  const pm = {
    async listBundles() {
      seen.push(executing.getStore())
      return []
    },
    async listVersions() { throw new Error('should not be called') },
    async updateBundle() { throw new Error('should not be called') },
  }
  const ctx = {
    pluginManager: pm,
    effect(execute) {
      const cleanup = execute()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
    },
    inject(_dependencies, callback) {
      callback(ctx)
    },
    tools: {
      register() {
        return () => {}
      },
    },
    get(name) {
      if (name === 'hmr') return { executing }
      return undefined
    },
  }
  const info = console.info
  const warn = console.warn
  console.info = () => {}
  console.warn = () => {}
  try {
    executing.run({ transaction: true }, () => {
      apply(ctx, { startDelaySeconds: 0.02, checkIntervalMinutes: 1440 })
    })
    await new Promise(resolve => setTimeout(resolve, 120))
    assert.deepEqual(seen, [undefined])
  } finally {
    for (const cleanup of cleanups.reverse()) await cleanup()
    console.info = info
    console.warn = warn
  }
})

test('a single plugin update failure makes a manual run partial', async () => {
  const cleanups = []
  let registered
  const failedUpdate = {
    from: '1.0.0',
    to: '1.1.0',
    step: 'install',
    result: {
      changed: false,
      application: 'failed',
      stage: 'install',
      target: 'alpha',
      error: { code: 'operation-error', diagnostic: 'simulated failure' },
    },
  }
  const pm = {
    async listBundles() { return [bundle('alpha')] },
    async listVersions() {
      return { status: 'listed', installed: '1.0.0', versions: [version('1.1.0', { publishedAt: ago(48) })] }
    },
    async updateBundle() { return failedUpdate },
  }
  const ctx = {
    pluginManager: pm,
    effect(execute) {
      const cleanup = execute()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
    },
    inject(_dependencies, callback) {
      callback(ctx)
    },
    get() {
      return undefined
    },
    tools: {
      register(tool) {
        registered = tool
        return () => {}
      },
    },
  }
  const info = console.info
  const warn = console.warn
  console.info = () => {}
  console.warn = () => {}
  try {
    apply(ctx, {
      checkOnStart: false,
      checkIntervalMinutes: 1440,
      minimumReleaseAgeHours: 0,
    })
    const result = await registered.execute({ action: 'run' })
    assert.equal(result.status, 'partial')
    assert.equal(result.summary.failed.length, 1)
    assert.equal(result.summary.failed[0].stage, 'update')
  } finally {
    for (const cleanup of cleanups.reverse()) await cleanup()
    console.info = info
    console.warn = warn
  }
})
