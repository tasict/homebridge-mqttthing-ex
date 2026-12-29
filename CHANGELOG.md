# Changelog

## 2.1.3

### Changed

- The README shows the *Certified by Homebridge* badge, and explains what a child
  bridge means for moving accessories to platform mode.

### Fixed

- **The settings page let you move an accessory from the main bridge into a
  platform that runs in a child bridge**, and said that nothing would have to be
  paired again. To HomeKit it was a new accessory there, without its room, scenes
  and automations. The page now refuses this move and says why.
- The warning about a device that is configured as an accessory and as a platform
  device said that Homebridge skips one of them. If the two run on different
  bridges, both are in HomeKit, and the warning now says so.

## 2.1.2

### Changed

- **A garage door, lock or security system has "No Response" after a restart
  until it has reported its state.** It used to be shown as closed, unlocked or
  disarmed, so an open door could look closed. While there is no response, the
  Home app may not let you control the accessory. If that lasts, let the device
  publish its state with the MQTT *retain* flag. Accessories without a topic for
  their state are shown as before.
- Until its target state is known, such an accessory takes it from the current
  state. A closed garage door is no longer shown as opening after a restart.

### Fixed

- **A command that was dropped because the broker was away stayed visible in the
  Home app**, as if it had been carried out. The accessory now goes back to the
  last state it was known to have. This also applies to a command that a full
  publish queue discards, and to one that an `apply` function or codec fails to
  encode.
- **The `shellyAMAX` codec seemed to arm an alarm on Shelly devices other than
  Gen 1**, although nothing was sent. It now logs an error saying that only Gen 1
  is supported, and the alarm goes back to its previous state.
- `shellyAMAX` did not report a disarmed alarm after a restart until the arming
  delay was over, or never without `ArmingDelay`.

## 2.1.1

### Fixed

- **The bundled codecs `json` and `shellyAMAX` could not be loaded**, and an
  accessory using one did not work.
- **A counter file damaged by a power failure stopped Homebridge at every
  start.** This concerns contact sensors and outlets with `history`. The counter
  now starts again from 0, with a warning in the log. The file is also replaced
  as a whole when it is saved, which makes damage much less likely.
- An empty history file, also left by a power failure, kept new history from
  being recorded.
- **Platform mode: a mistake in a device's settings could cost its automations**,
  because the services were removed before the new ones were created. The
  accessory now stays as it was until the mistake is corrected. That is also the
  case when `name` or `type` is missing, or `devices` is missing or not a list,
  which used to remove the accessory from HomeKit.
- A new device whose settings give no services is no longer added to HomeKit as
  an empty accessory.

### Security

- `logMqtt` logs only the host and port of the broker. It used to log the URL and
  the connection options except `password`, and those can contain a password or a
  key too.
- The error for a broker URL that cannot be used no longer quotes the URL.

## 2.1.0

### Changed

- **Commands are no longer delivered long after they were given.** While the
  MQTT broker was away, everything published was kept and sent when it came
  back, so a garage door or a lock could move much later. A command now waits
  for at most 5 seconds and is then dropped, with a warning in the log. This
  covers the publish queue, confirmation retries and unacknowledged QoS 1 and 2
  messages too. `startPub`, and the switch-off after `turnOffAfterms` or a
  `durationTimer`, still wait for the broker.
- **The accessory name is now `mqttthing-ex`**, so this plugin and
  homebridge-mqttthing can be installed together. Until now both registered
  `mqttthing`, and with both enabled Homebridge loaded neither's accessories.
  **Existing `"accessory": "mqttthing"` entries keep working and must stay as
  they are**: the name is part of an accessory's HomeKit identity. This plugin
  serves them unless homebridge-mqttthing is installed and enabled. No
  configuration change and no re-pairing is needed.
- New accessory blocks added in the settings screen use `mqttthing-ex`.
  Existing ones are saved with the name they have.

### Fixed

- Moving an accessory whose `uuid_base` is itself a UUID to platform mode gave
  it a new HomeKit identity.

## 2.0.1

### Fixed

- **A message that is not valid JSON, received on a topic with a JSONPath
  expression (`topic$.path`), stopped Homebridge**, and so did a codec whose
  `decode()` threw. The error is now logged and only that message is skipped.
- A syntax error in the `apply()` of a topic being published to, or a codec
  whose `encode()` threw, could stop Homebridge as well. It is now logged and
  nothing is published.

## 2.0.0

### Breaking

- **Node.js 22.12 or later is now required** (Node.js 22, 24 or 26).
  Node.js 18 and 20 are past end of life, and the current Homebridge release
  and this plugin's own dependencies no longer support them. Homebridge 1.8
  or later and 2.x are still supported, and `config.json` needs no changes.
  On Node.js 18 or 20, stay on 1.2.4 until Node.js is upgraded.

### Security

- **Every dependency is updated, and `npm audit` reports no known
  vulnerabilities on a fresh install.** `mqtt` 5.17 brings `ws` and
  `ip-address` releases without the advisories reported against the
  previous ones, `jsonpath-plus` 11.3 includes a security fix for nested
  filter expressions, and `@homebridge/plugin-ui-utils` is at 2.3.
- **Releases are published from GitHub Actions with npm trusted
  publishing**, with no long-lived npm token, and every release carries a
  provenance statement linking it to the commit and workflow that built it.

### Changed

- JSONPath expressions (`topic$.path`) are evaluated by `jsonpath-plus` 11.
  Ordinary paths behave as before; a few edge cases changed, for example a
  slice with an explicit end of `0` now selects nothing instead of the whole
  array, and a filter may now use a bare `@`, as in `$.values[?(@>1)]`.
- The settings screen is built with Preact 11 and Vite 8. It looks and
  behaves the same.

## 1.2.4

### Fixed

- **A Boolean characteristic ignored an `apply()` or codec that decoded to
  `1` or `0`** unless `integerValue` was set, so, for example, a valve whose
  `getActive`/`getInUse` returned `1`/`0` never showed state changes made
  outside HomeKit (#1). The numbers `1` and `0` returned from code now count
  as on and off. A received `"1"` or `"0"` payload still needs `integerValue`,
  and configured `onValue`/`offValue` are unchanged.
- With `logMqtt`, a value that is neither the on nor the off value is now
  logged together with the values it was compared against, instead of being
  dropped silently.

### Added

- `valveType: "irrigation"`, a synonym for `"sprinkler"`, which the settings
  screen now also offers.

## 1.2.3

### Added

- **Project website** at
  [tasict.github.io/homebridge-mqttthing-ex](https://tasict.github.io/homebridge-mqttthing-ex/)
  in English, Traditional Chinese and Japanese. It is now the package
  homepage.
- **BobaMe as a way to support the project**, alongside PayPal: a quiet note
  below the device list in the settings screen (never on the editing
  screens), the README's new *Support* section, and the Homebridge UI's
  donate link. Boba is paid by card, with no PayPal account needed.

### Changed

- The npm package no longer ships source maps, whose TypeScript sources were
  never part of it.

### Fixed

- Settings screen wording: a device card with one grouped service said
  "1 services", some messages called accessory mode "legacy", the platform
  settings suggested a default name that is not the one Homebridge uses, and
  the back link of the move screen always said "All accessories".
- A typo in the log line listing codec notification properties.

### Documentation

- `docs/Accessories.md`, `docs/Codecs.md` and `docs/Configuration.md` were
  checked against the implementation: topic and option names that the code
  spells differently (Fan v2 state values, Carbon Monoxide levels, codec
  keep-alive settings, and others) are corrected, the Battery type and
  undocumented topics and options are added, and badges and links that
  pointed at the original project now point here.

## 1.2.2

### Changed

- **`npm audit` is now clean — zero known vulnerabilities of any severity.**
  The two dependencies responsible for every reported advisory were replaced:
  - **JSONPath expressions are now evaluated by
    [jsonpath-plus](https://github.com/JSONPath-Plus/JSONPath)** instead of
    the unmaintained `jsonpath`, which pinned a known-vulnerable `underscore`
    release with no fixed version reachable. `jsonpath-plus` is actively
    maintained and supports a superset of the original syntax, so existing
    `topic$.path` expressions keep working.
  - **`fakegato-history` (Eve history support) is now vendored** under
    `vendor/fakegato-history` with its optional Google Drive storage backend
    removed. The npm release hard-depends on an old `googleapis` for that
    backend — this plugin only ever stores history on the filesystem, yet the
    unused dependency carried six known-vulnerable transitive packages that
    `overrides` cannot fix from inside a published plugin. The vendored files
    are otherwise byte-for-byte identical to upstream 0.6.7 (MIT, attribution
    in `NOTICE`, details in `vendor/fakegato-history/README.md`).
- **All `MQTTTHING_URL` / `MQTTTHING_USERNAME` / `MQTTTHING_PASSWORD`
  environment lookups now live in one module** (`src/env.ts`), so it is easy
  to verify that nothing else in the plugin touches the environment.
  Behaviour is unchanged.

## 1.2.1

### Fixed

- **The settings UI could report "no devices configured" straight after
  upgrading to 1.2.0.** Nothing was lost — `config.json` was untouched and
  Homebridge kept serving every device. The Homebridge UI caches each plugin's
  `pluginAlias`/`pluginType` for 24 hours and does not invalidate that cache
  when a plugin is updated, so it went on looking in the part of `config.json`
  that 1.1.0 declared. The settings screen now detects that disagreement and
  asks for a restart of the **Homebridge UI** — which is the service holding
  that cache, so restarting Homebridge alone does not clear it — instead of
  showing an empty list with an **Add device** button that would have written
  to the wrong place.

### Documentation

- The README has an **Upgrading from 1.1.x or earlier** section covering the
  one-time Homebridge UI restart.

## 1.2.0

### Changed

- **`config.schema.json` now describes the platform block** (`pluginAlias`
  `mqttthing-ex`, `pluginType` `platform`) instead of an accessory block. This
  is what the Homebridge plugin verification checks require, and it is also
  the right way round: the platform is the format this plugin is built on, and
  declaring it here puts it under the Homebridge UI's own care — including
  **child-bridge management for the platform block**, which was previously
  unavailable.
- **The settings UI swapped which container it manages itself.** The platform
  block now goes through the Homebridge UI's config API, and legacy
  `"accessory": "mqttthing"` entries are read and written by the plugin's own
  UI server (`/config/accessories`), with the same guarded atomic write as
  before: a backup, a hash check against concurrent edits, and a refusal if
  the change would touch anything outside this plugin's blocks. Saving still
  writes the platform block before the accessory blocks, so a device being
  moved is never removed from `accessories[]` until the platform holds it.
- **Configuration is not affected.** Both formats are read exactly as before
  and nothing in `config.json` needs to change.

### Fixed

- The generated schema stated field requirements as `"required": true` on
  individual properties, which is not valid JSON Schema. Requirements are now
  arrays at the object level (`"required": ["name", "type"]`).
- The README claimed the Homebridge UI could not manage a child bridge for the
  platform block. It can, now that the schema declares the platform.

### Added

- `supports-hap` in the package keywords, declaring the transport the plugin
  supports.
- CI builds the settings UI and regenerates the schema on every push, failing
  if the committed `config.schema.json` has drifted.

## 1.1.0

### Added

- **Platform mode** — an optional second configuration format: one
  `"platform": "mqttthing-ex"` block containing a `devices` array, taking
  exactly the same per-device settings as an accessory block. Accessory
  entries keep `"accessory": "mqttthing"` and behave exactly as before.
- **One MQTT connection per broker instead of one per device.** Devices whose
  effective broker settings match share a connection; a device overriding
  `url`, `username`, `password` or `mqttOptions` gets its own. Broker settings
  on the platform block act as defaults for every device.
- **A stable device identity.** The new optional per-device `id` decides the
  HomeKit accessory, so a device can be renamed without HomeKit treating it as
  a new one. An `id` that is a UUID *is* that accessory; any other value is
  used the way a name is.
- **Moving accessories into platform mode from the settings UI**, per device
  or all at once, with a preview of which ones can be moved and how many MQTT
  connections it saves. Each device's `id` is set to the UUID Homebridge had
  already given it, so rooms, scenes and automations are preserved and nothing
  has to be paired again.
- **Start-up validation** of every platform device, reported in the log.
- A device configured both as an accessory and as a platform device is
  reported in the log, and a platform block that mistakenly uses the
  accessory alias is reported by the settings UI.

### Changed

- The settings UI adapts to the configuration in use. With only accessory
  blocks it is unchanged apart from one **About platform mode** link at the
  bottom of the list — no banner, no badges, no renamed buttons. Once a
  platform block exists it gains a settings page for the broker defaults, a
  container label on each card, and a single **Save all changes** button that
  writes both formats (the Homebridge UI's own Save button is disabled while
  that would only save part of the configuration).
- Received messages are routed by topic lookup rather than by scanning every
  subscription, so a connection shared by many devices dispatches as fast as a
  private one.

### Fixed

- Confirmations happen in the page. The Homebridge UI sandboxes plugin
  settings without native dialogs, so **Apply to all** and removing a service
  from a `custom` accessory silently did nothing in 1.0.x.

### Notes

- Accessories running in their own child bridge cannot be moved to platform
  mode: a platform runs in at most one child bridge, and each child bridge is
  paired separately in HomeKit. The settings UI refuses to move them and says
  why.
- On a shared connection the last-will message names the platform rather than
  a single device, and `logMqtt` on any device logs the received messages of
  every device on that connection.

## 1.0.1

### Fixed

- Changes applied through the accessory **Edit as JSON** editor could be lost
  when clicking Save straight afterwards; click-driven edits are now staged
  immediately.
- **Apply JSON** validates its input before applying: a non-empty JSON object
  with a non-empty `name` and `type`, with the accessory alias always restored
  to `mqttthing`. Errors are shown inline and as a toast.

### Added

- Plugin icon and README version badges.

## 1.0.0

Ground-up TypeScript rewrite of
[homebridge-mqttthing](https://github.com/arachnetech/homebridge-mqttthing).
Existing configurations work unchanged.

### Added

- Homebridge 1.8+ and 2.x support, Node 18–24, ES modules, modern HAP APIs.
- Custom configuration UI: searchable accessory list, type-aware editor with a
  topic table, `apply` function editing, full `custom` multi-service support,
  MQTT connection testing and live topic probing.
- Optional outbound publish queue (`publishMinIntervalms`) with per-topic
  coalescing, protecting low-power devices from HomeKit command bursts.

### Fixed

- Long-standing upstream bugs, including spurious colour publishes at startup,
  adaptive lighting turning lights on, temperature range clamping of sensor
  readings, wildcard subscriptions never being dispatched, null-payload
  crashes and history crashes with multiple services. See
  [docs/UpstreamIssues.md](docs/UpstreamIssues.md) for the full list with
  upstream issue references.
