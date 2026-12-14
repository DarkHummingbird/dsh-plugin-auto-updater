# Plugin auto-updater

Safe, low-frequency automatic updates for third-party npm plugins installed in a
DeepSeek Harness profile.

## Behavior

- Checks once about 30 seconds after the plugin is activated (DSH starts, or
  the plugin is re-enabled/reloaded), then once every 24 hours.
- Updates third-party plugins installed from the npm registry through the Host
  plugin manager. Official bundles follow the DSH version; Git, local directory
  and tarball installs are skipped.
- Only installs stable, DSH-compatible releases that have been published for at
  least 24 hours. Prereleases, deprecated releases and incompatible releases are
  skipped. If the latest version is still inside that window, a slightly older
  eligible version may be installed first and the newer one will follow later.
- Updates installed but disabled plugin rows by default; their enabled/disabled
  state is preserved.
- A release that needs unapproved build scripts is not approved automatically by
  default. The failed update is reported with the pending script names.
- If an update fails after the Host deselected the bundle, a previously enabled
  plugin is re-enabled so a failed update does not silently turn it off.
- Self-updates, when the plugin itself is installed from a registry, run last so
  they do not interrupt the rest of the pass.

## Installation

Install it from the community plugin market, or add the repository directly:

```sh
dsh plugin --profile <profile> add github:DarkHummingbird/dsh-plugin-auto-updater
```

For DSH Desktop, use **Plugins → Add plugin** instead of a CLI command aimed at a
different profile.

## Configuration

Configuration fields live under the plugin's `config`. Override the
`plugin-auto-updater` row in the profile's `cordis.patch.yml` (on Desktop this is
usually `~/.dsh/profiles/desktop/cordis.patch.yml`; other profiles use their own
directory):

```yaml
- id: plugin-auto-updater
  name: dsh-plugin-auto-updater
  config:
    startDelaySeconds: 60
    minimumReleaseAgeHours: 48
```

Unspecified fields keep their defaults:

| Field | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | Set to `false` to stop scheduling checks. |
| `autoUpdate` | `true` | Set to `false` to report available updates without installing them. |
| `checkIntervalMinutes` | `1440` | Interval in minutes between scheduled checks; default is 24 hours. Range 1–1440. |
| `checkOnStart` | `true` | Check after DSH startup / plugin reactivation. |
| `startDelaySeconds` | `30` | Delay before the startup check; range 0–3600. |
| `includePrerelease` | `false` | Also consider prerelease versions. |
| `minimumReleaseAgeHours` | `24` | Minimum age of a release before automatic installation; `0` disables the age requirement. |
| `includeDisabled` | `true` | Also update installed but disabled plugin rows. |
| `autoApproveBuildScripts` | `false` | If true, a failed build-script update is retried once after approving the scripts named in the failure. This lets third-party packages run install scripts; enable only for plugins you trust. |

Values with an invalid type fall back to the defaults. The `config` returned by
the status tool is the effective configuration. The profile patch usually
reloads automatically; if it does not take effect, disable and re-enable the
plugin row from the **Plugins** page.

## Manual check

The plugin also registers the agent tool `plugin_auto_update_check`:

- `action: "run"` (default) runs a check/update pass immediately.
- `action: "status"` returns the last background result and the effective config
  without installing anything.

Both obey `autoUpdate`, the release wait and the other settings. A check already
in progress returns `busy`. In the summary, `done` means the pass finished with
no per-plugin failures, while `partial` means at least one plugin check or update
failed. `upToDate` means there is no newer version; `deferred` means a newer
version exists but is blocked by the release-age, prerelease or compatibility
rules, with the reason attached. `lastRun` is in-memory and resets when DSH
restarts; the first scheduled check after startup writes it again. Console output
uses the prefix `[plugin-auto-updater]`, and whether it is visible depends on how
the host was started.

## Limitations

- Automatic updates depend on publishers following SemVer and declaring
  `engines.dsh` or DSH peer dependencies correctly. A release can pass the DSH
  version check and still be behaviorally incompatible.
- The Host plugin manager validates the target, performs the install and, with
  HMR, attempts to restore the previous version when an update fails. There is
  no additional rollback UI here.
- The default 24-hour release wait reduces exposure to a freshly published
  regression. Set `minimumReleaseAgeHours: 0` for a more aggressive policy; the
  wait is then not checked.
- Disable it from the **Plugins** page or set `enabled: false`. Once disabled,
  it does not modify installed plugins.

## Development

```sh
npm test
```

The package is pure ESM and has no runtime dependencies.

## License

MIT
