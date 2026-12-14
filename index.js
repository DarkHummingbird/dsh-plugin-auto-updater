import { readFileSync } from 'node:fs'
import { normalizeOptions } from './lib/options.js'
import { checkForUpdates } from './lib/updater.js'

const FALLBACK_NAME = 'dsh-plugin-auto-updater'
let selfName = FALLBACK_NAME
try {
  const manifest = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
  if (typeof manifest.name === 'string' && manifest.name !== '') selfName = manifest.name
} catch {
  // The manifest is normally present; the fallback only labels self-update ordering.
}

export const inject = ['pluginManager']

const CHECK_TOOL = 'plugin_auto_update_check'

/**
 * Check installed profile plugins on a timer and update them through the Host
 * plugin manager. Timers live in one effect so plugin unload/HMR removes them.
 */
export function apply(ctx, config) {
  const options = normalizeOptions(config)
  if (!options.enabled) return

  const pm = ctx.pluginManager
  const log = message => console.info(`[plugin-auto-updater] ${message}`)
  const warn = message => console.warn(`[plugin-auto-updater] ${message}`)
  const outsideHmr = (callback) => {
    try {
      const executing = ctx.get('hmr')?.executing
      if (executing !== undefined
        && typeof executing.exit === 'function'
        && typeof executing.getStore === 'function'
        && executing.getStore() !== undefined) {
        return executing.exit(callback)
      }
    } catch {
      // HMR is optional; without it the manager's operations run directly.
    }
    return callback()
  }
  let stopped = false
  let running = false
  let controller
  let lastRun

  const run = async trigger => {
    if (stopped) return { status: 'stopped' }
    if (running) return { status: 'busy' }
    running = true
    controller = new AbortController()
    const current = controller
    try {
      const summary = await outsideHmr(() => checkForUpdates(pm, options, {
        log,
        warn,
        now: Date.now(),
        signal: current.signal,
        selfName,
      }))
      const status = summary.failed.length > 0 ? 'partial' : 'done'
      lastRun = { at: new Date().toISOString(), trigger, status, summary }
      return { status, summary }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!stopped) warn(`check failed: ${message}`)
      lastRun = { at: new Date().toISOString(), trigger, status: 'failed', error: message }
      return { status: 'failed', error: message }
    } finally {
      if (controller === current) controller = undefined
      running = false
    }
  }

  ctx.effect(() => {
    const timer = options.checkOnStart
      ? setTimeout(() => { void run('timer') }, options.startDelaySeconds * 1000)
      : undefined
    const interval = setInterval(() => { void run('timer') }, options.checkIntervalMinutes * 60 * 1000)

    return () => {
      stopped = true
      if (timer !== undefined) clearTimeout(timer)
      clearInterval(interval)
      controller?.abort()
    }
  })

  ctx.inject(['tools'], (toolsCtx) => {
    toolsCtx.effect(() => toolsCtx.tools.register({
      name: CHECK_TOOL,
      description: '检查或手动触发已安装插件的自动更新。action=run 立即检查并在 autoUpdate 开启时安装可用更新；action=status 只返回后台最近一次检查的结果。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['run', 'status'],
            description: 'run（默认）立即检查一次；status 只读取最近一次检查结果。',
          },
        },
        additionalProperties: false,
      },
      output: {
        schema: { type: 'object', properties: {}, additionalProperties: true },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
      },
      async execute(args) {
        const action = args?.action === 'status' ? 'status' : 'run'
        const result = action === 'status'
          ? { status: 'status', checking: running, lastRun: lastRun ?? null, config: options }
          : await run('manual')
        return JSON.parse(JSON.stringify(result))
      },
    }))
  })
}
