<p align="center">
  <img src="branding/icon.png" width="100" alt="homebridge-mqttthing-ex icon">
</p>

# homebridge-mqttthing-ex

**Website: [tasict.github.io/homebridge-mqttthing-ex](https://tasict.github.io/homebridge-mqttthing-ex/)** (English, 繁體中文, 日本語)

[![Certified by Homebridge](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/homebridge/plugins/latest/assets/badges/homebridge-mqttthing-ex.json&style=flat&logo=homebridge&logoColor=white&label=)](https://github.com/homebridge/plugins/wiki/Certified-by-Homebridge)
[![GitHub version](https://img.shields.io/github/package-json/v/tasict/homebridge-mqttthing-ex?label=GitHub)](https://github.com/tasict/homebridge-mqttthing-ex)
[![npm version](https://img.shields.io/npm/v/homebridge-mqttthing-ex?color=%23cb3837&label=npm)](https://www.npmjs.com/package/homebridge-mqttthing-ex)

A [Homebridge](https://homebridge.io) plugin supporting a wide range of HomeKit
services over MQTT — a modern, actively maintained successor to
[homebridge-mqttthing](https://github.com/arachnetech/homebridge-mqttthing).

Free and open source. If it keeps your devices talking to Apple Home, you can
[buy me a boba](https://tasict.bobaboba.me) (by card, no PayPal account
needed) or [tip with PayPal](https://paypal.me/tasict).

## Highlights

- **Drop-in replacement** — your existing `config.json` works unchanged.
  Accessory entries that say `"accessory": "mqttthing"` keep doing so.
- **One MQTT connection per broker, not per device** — the optional
  [platform mode](#platform-mode) puts every device in one config block and
  gives them a shared connection. Twenty-four accessories on one broker go
  from twenty-four TCP connections, keepalive timers and reconnect loops to
  one. Moving a device there keeps its HomeKit identity, so rooms, scenes and
  automations survive and nothing has to be paired again.
- **Renaming is no longer destructive** — platform devices carry a stable
  `id`, so the name becomes a label. In accessory mode the name *is* the
  identity, and renaming loses the device's room and automations.
- **Homebridge v2 ready** — TypeScript, ES modules, modern HAP APIs
  (`onGet`/`onSet`), works on Homebridge 1.8+ and 2.x.
- **Device protection** — optional outbound publish queue with throttling and
  message coalescing, so HomeKit scene bursts and slider drags cannot overwhelm
  low-power IoT devices.
- **Full codec & apply compatibility** — existing CommonJS codec files and
  `{ "topic": ..., "apply": ... }` expressions keep working as before.

## Migration from homebridge-mqttthing

1. Uninstall `homebridge-mqttthing`.
2. Install `homebridge-mqttthing-ex`.
3. Restart Homebridge. **No configuration changes are required.**

This plugin's own accessory name is `mqttthing-ex`, which is what new
accessories use. It also serves the `"accessory": "mqttthing"` entries already
in `config.json`, unless `homebridge-mqttthing` is installed and running: then
that plugin keeps serving them, and the two can run side by side. They change
hands when `homebridge-mqttthing` is uninstalled or disabled.

**No HomeKit re-pairing is needed.** Homebridge identifies a bridged
accessory by the `accessory` value in its entry plus its configured name
(`uuid.generate("mqttthing:" + name)`), not by the plugin package name.
As long as both stay the same, every accessory keeps its UUID — room
assignments, automations, and scenes are all preserved. To make the switch
seamless:

- Perform steps 1-3 as one operation with a **single restart**. If
  Homebridge runs without the plugin in between, the accessories disappear
  from the bridge and iOS may drop them from automations after syncing.
- Do not rename accessories during the migration (the `name` is part of the
  accessory identity, as it always was).
- **Do not change `"accessory": "mqttthing"` to `"mqttthing-ex"` in an existing
  entry.** It is part of the identity too, so HomeKit would see a new accessory.
- If you run mqttthing accessories in a child bridge (`_bridge`), keep the
  same `_bridge.username` and the pairing is preserved too.

## Upgrading from 1.1.x or earlier

One extra step, once: after the update, **restart the Homebridge UI** — not
only Homebridge.

1.2.0 changed how this plugin declares its configuration, so that the
Homebridge UI manages the platform block (see the
[changelog](CHANGELOG.md#120)). The Homebridge UI caches that declaration per
plugin and does not reload it when a plugin is updated, so until it restarts it
keeps looking in the part of `config.json` the previous version used — and the
plugin's settings screen reports no devices configured.

Nothing is lost when that happens. `config.json` is untouched and Homebridge
serves every device normally; only the settings screen is affected, and it says
so rather than showing an empty list. Use **Restart Homebridge UI** from the
menu in the top right, or restart the Homebridge service or container as a
whole. Restarting Homebridge on its own does not clear it, because the
Homebridge UI runs as a service of its own.

## Platform mode

Accessory mode (`accessories[]`) is the format inherited from
homebridge-mqttthing and is fully supported — nothing about it changes.
Platform mode is an alternative that puts every device in one block:

```json
{
  "platforms": [
    {
      "platform": "mqttthing-ex",
      "name": "MQTT Thing",
      "url": "mqtt://broker:1883",
      "username": "user",
      "password": "secret",
      "devices": [
        {
          "id": "e5f6a7b8-1234-4abc-8def-0123456789ab",
          "name": "Living Room Light",
          "type": "lightbulb",
          "topics": { "setOn": "home/light/set", "getOn": "home/light/state" }
        },
        {
          "id": "9c8b7a65-4321-4fed-9cba-fedcba987654",
          "name": "Garage Sensor",
          "type": "contactSensor",
          "url": "mqtt://other-broker:1883",
          "topics": { "getContactSensorState": "garage/door" }
        }
      ]
    }
  ]
}
```

### What it changes

| | Accessory mode | Platform mode |
|---|---|---|
| Configuration | one block per device in `accessories[]` | one block, with a `devices[]` array |
| MQTT connections | one per device | one per distinct broker |
| Child bridge | a `_bridge` block per accessory | one `_bridge` for the whole platform |
| Device identity | the name — renaming makes a new accessory | the `id` — the name is only a label |
| A device that fails to load | disappears from HomeKit | keeps its place while you fix it |
| Configuration mistakes | silently ignored | reported in the log at start-up |

The connection saving is the headline. Every MQTT connection carries its own
socket, keepalive timer, reconnect logic and broker-side session, so a
40-device setup on one broker holds 40 of each in accessory mode and one in
platform mode — and brokers that cap connections per user stop being a
problem. Devices sharing the same effective broker settings share a
connection; a device overriding `url`, `username`, `password` or
`mqttOptions` transparently gets its own. Incoming messages are routed by
topic lookup, so a shared connection dispatches them no more slowly than a
private one.

Because Homebridge caches platform accessories, a device whose configuration
is wrong keeps its HomeKit place — including its room and automations — while
you correct it, instead of vanishing and coming back as a new accessory.

A device entry is exactly an accessory block without `"accessory"`, plus the
optional `"id"`. Broker settings given on the block are defaults that any
device can override.

The block's alias is always `"mqttthing-ex"`. Homebridge prefixes the
platform's log messages with the block's `name`, or with the alias when no
name is given, so it is always clear which plugin is speaking.

### Moving accessories to platform mode

Open the plugin settings in the Homebridge UI and follow **About platform
mode** at the bottom of the accessory list. It explains what changes and what
does not, and leads to a screen where you pick which accessories to move —
each one shows up front whether it can be moved. A single accessory can also
be moved from its own editor, under **Platform mode**.

Nothing is written until you press **Save all changes** at the top of the
page; then restart Homebridge. While platform changes are pending, the
Homebridge UI's own Save button is greyed out, because it would only save
part of the configuration.

**No HomeKit re-pairing is needed**, as long as no
[child bridge](#child-bridges) is involved. Homebridge identifies an accessory block
by `uuid.generate(accessory + ":" + (uuid_base || name))`. Moving a device writes
exactly that UUID into its `id`, and a platform device whose `id` is already a
UUID *is* that accessory — nothing is hashed a second time. The device
therefore stays the accessory it was, keeping its rooms, scenes and
automations, while `name` becomes a label you can change at will.

An `id` that is not a UUID still works and is treated as a seed, so a
hand-written `"id": "living-room"` behaves the same way a name does.

Notes:

- Do not configure the same device in both `accessories[]` and `devices[]`.
  Homebridge publishes the accessory and skips the platform copy, or shows
  both in HomeKit if they run on different bridges. The plugin warns about it
  in the log, and the UI flags both entries.
- The `id` is written once, when a device is created or moved. Changing it
  later makes HomeKit treat the device as new, which is why the UI only
  allows it through "Edit as JSON" with an explicit confirmation.
- There is no automatic way back. To return a device to accessory mode, move
  its entry into `accessories[]` in config.json and restore the `"accessory"`
  value it had, `"mqttthing"` or `"mqttthing-ex"` (drop `id` only if it equals
  the name).
- On a shared connection the last-will message names the platform rather than
  a single device, and `logMqtt` on any device logs the received messages of
  every device on that connection.

### Child bridges

Every bridge is paired separately in HomeKit, and the rooms, scenes and
automations of an accessory belong to the bridge it was paired through. **An
accessory that changes to another bridge is a new accessory to HomeKit**,
whatever its `id`. The UI therefore refuses to move an accessory into the
platform block, and says why, in two cases:

- **The accessory runs in its own child bridge.** Homebridge supports `_bridge`
  on whole accessory and platform blocks, not on individual platform devices,
  so the accessory would have to leave its bridge.
- **The platform runs in a child bridge.** The accessory would have to leave the
  main bridge for that one.

Accessory mode stays fully supported, so these accessories can simply stay where
they are.

For the same reason, putting the platform into a child bridge, or taking it out
again, makes all its devices new to HomeKit. If you want the platform in a child
bridge, set that up before you add devices to it.

## What's new compared to homebridge-mqttthing

- **Custom configuration UI** for the Homebridge UI: searchable accessory
  list built for setups with dozens of accessories, a type-aware editor with
  a topic table, `apply` function editing (the old schema form destroyed
  such configs), full support for the `custom` multi-service type, MQTT
  connection testing, and live topic probing.
- **Outbound publish queue** (`publishMinIntervalms`) with per-topic
  coalescing, protecting low-power devices from HomeKit command bursts.
- **No late commands**: what was asked for while the MQTT broker was away is
  dropped after 5 seconds instead of being carried out whenever it returns.
- **Long-standing upstream bugs fixed**, including spurious color publishes
  at startup, adaptive lighting turning lights on, temperature range
  clamping of sensor readings, wildcard subscriptions, null-payload crashes,
  and history crashes with multiple services — see
  [docs/UpstreamIssues.md](docs/UpstreamIssues.md) for the complete list
  with upstream issue references.

## Documentation

- [Configuration](docs/Configuration.md)
- [Accessory types](docs/Accessories.md)
- [Codecs](docs/Codecs.md)
- [Upstream issues fixed](docs/UpstreamIssues.md)
- [Changelog](CHANGELOG.md) &middot; [Release notes](ReleaseNotes.md)

## Status

Actively maintained. See the [release notes](ReleaseNotes.md) for what is new
in each version.

## Support

If this plugin is useful to you, I'd love it if you bought me a boba:

- **[Buy me a boba](https://tasict.bobaboba.me)**: pay by card, no PayPal account needed
- **[Tip with PayPal](https://paypal.me/tasict)**

## License

Apache-2.0. This project is a ground-up rewrite of
[homebridge-mqttthing](https://github.com/arachnetech/homebridge-mqttthing)
by David Miller and contributors — see [NOTICE](NOTICE) for attribution.
