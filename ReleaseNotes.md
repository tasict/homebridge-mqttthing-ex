# Homebridge MQTT-Thing EX: Release Notes

What each release means for you, in prose. For the terse per-version list —
which is also what the Homebridge UI shows under the plugin's changelog — see
[CHANGELOG.md](CHANGELOG.md).

### Version 2.1.3

The plugin is now [Certified by Homebridge](https://github.com/homebridge/plugins/wiki/Certified-by-Homebridge).
Nothing changes for your accessories, and nothing in your `config.json` needs to
change.

**Moving an accessory to platform mode is refused if the platform runs in a child
bridge.** Every bridge is paired separately in HomeKit, so an accessory that
changes to another bridge is a new one there, without its room, scenes and
automations. The settings page used to allow this move and promised the opposite.
It already refused to move accessories that have a child bridge of their own.
Moves without a child bridge keep everything, as before.

**A device that is configured twice, on two different bridges, is reported
correctly.** The warning said that one of the two is skipped, but HomeKit gets
both.

### Version 2.1.2

The Home app no longer shows a state that nobody has confirmed. Nothing in your
`config.json` needs to change.

**Garage doors, locks and security systems say "No Response" until their state is
known.** After a restart, a garage door was shown as closed, a lock as unlocked
and an alarm as disarmed until the first message arrived, whatever their real
state was. If one of yours now has no response for a long time after a restart,
the device only publishes its state when it changes, and until then the Home app
may not let you control it. Let the device publish with the MQTT *retain* flag,
and the state is there at once.

**A command that did not get through is taken back.** Since version 2.1.0 a
command is dropped if the broker stays away for more than 5 seconds. The Home app
still showed the new state, for example a closed door that had never moved. It now
goes back to the previous state.

**The `shellyAMAX` codec says that it needs Shelly Gen 1.** With later
generations, arming the alarm seemed to work although nothing was sent. The log
now says so, and the alarm keeps its real state.

### Version 2.1.1

Fixes for four problems that the Homebridge team found while reviewing the
plugin. Nothing in your `config.json` needs to change.

**The two bundled codecs work again.** `json` and `shellyAMAX` could not be
loaded, so an accessory using one of them did nothing. Codecs of your own were
not affected.

**A power failure no longer keeps Homebridge from starting.** Contact sensors
and outlets with `history` keep a counter in a small file. If the power failed
while it was being written, Homebridge stopped at every start until the file was
deleted. Such a file is now ignored, with a warning, and the counter starts
again from 0. The file is also saved in a way that makes damage much less likely.

**A typing mistake no longer costs your automations.** In platform mode, a
mistake in a device's settings could leave its accessory empty or remove it, and
HomeKit then forgets its room, scenes and automations. The accessory now stays
as it was and works again once the mistake is corrected. The log says what is
wrong.

**The log no longer shows how you log in to your broker.** With `logMqtt` on, the
plugin wrote the broker's URL and the connection options to the log, leaving out
only the `password` setting. It now writes only the host and port. If you have shared such a log and your password
was part of the `url`, or you use a private key, consider replacing it.

### Version 2.1.0

Two changes that came out of the Homebridge team's review of this plugin.
Nothing in your `config.json` needs to change, and nothing has to be paired
again.

**A command no longer arrives long after you gave it.** When the MQTT broker
could not be reached, commands were kept and sent as soon as it was back. If
you had asked for the garage door to open and given up, it could open an hour
later. Commands now wait for 5 seconds, enough for a short interruption, and
are then dropped with a warning in the log. Two things still wait for the
broker, because leaving them out would be worse: the messages you configured
in `startPub`, and the automatic switch-off after `turnOffAfterms` or a
valve's `durationTimer`.

**The plugin has an accessory name of its own, `mqttthing-ex`.** It used to
register `mqttthing`, the same as the original homebridge-mqttthing, and with
both installed Homebridge could not tell which one was meant. Now they can be
installed together.

Please leave `"accessory": "mqttthing"` in your existing entries alone. The
name is part of what HomeKit recognises an accessory by, so changing it would
make a new accessory without a room, scenes or automations. This plugin goes
on serving those entries. Only if homebridge-mqttthing is installed and enabled
too does it leave them to that plugin. New accessories use the new name.

Also fixed: moving an accessory to platform mode kept its identity except when
its `uuid_base` was itself a UUID.

### Version 2.0.1

A stability fix, recommended for everyone who uses JSONPath topics, codecs or
`apply()` functions. Nothing in your `config.json` needs to change.

A topic such as `sensor/state$.temperature` expects JSON. If anything else
arrived on it, such as an empty message or plain text, the error was not
caught and Homebridge stopped. A codec that failed while decoding a message
did the same. Now the error is logged with the topic it came from, that one
message is skipped, and everything else carries on.

The same goes for messages on their way out: a typing mistake in an `apply()`
function, or a codec that fails while encoding, could stop Homebridge when a
device was controlled. It is now logged, and that message is not sent.

### Version 2.0.0

A maintenance and security release. It is a new major version for one
reason only: **it needs Node.js 22.12 or later**. Nothing in your
`config.json` needs to change, and your devices behave as before.

Node.js 18 and 20 have reached end of life and no longer get security
fixes, and the current Homebridge release, the Homebridge UI's plugin
library and the JSONPath library this plugin uses have all moved on to
Node.js 22. Homebridge 1.8 or later and Homebridge 2 are both still
supported. If your Homebridge still runs on Node.js 18 or 20, keep 1.2.4
until you upgrade Node.js.

Every dependency has been updated, and `npm audit` again reports no known
vulnerabilities. The MQTT library now pulls in WebSocket and IP address
handling without the issues reported against their previous releases, and
JSONPath expressions are evaluated by `jsonpath-plus` 11, which includes a
security fix in how it evaluates filter expressions. Ordinary `topic$.path`
expressions work as before; only a few unusual ones change, such as a slice
ending at `0`, which now selects nothing rather than the whole array.

Releases are now published straight from GitHub Actions with npm trusted
publishing. No npm token is stored anywhere that could leak, and the npm
page shows a provenance statement for each release, linking it to the
exact commit and workflow that built it.

### Version 1.2.4

A fix for valves, and for anything else with an on/off state whose `apply()`
function returns `1` or `0` (#1). Nothing in your `config.json` needs to
change.

Until now, an on/off state decoded by `apply()` or a codec had to come out as
`true` or `false`, unless `integerValue` was set. Returning `1` or `0` — the
natural thing to write for a valve's Active and In Use, since those are
their HomeKit values — made the plugin ignore the message without a word. The
valve still worked from the Home app, but switching it anywhere else, such
as in the Zigbee2MQTT frontend, never showed up in HomeKit. The numbers `1`
and `0` now count as on and off. A payload that arrives as the text `"1"` or
`"0"` still needs `integerValue`, as before.

If a value is ever ignored like that again, `logMqtt` now says so, and shows
the on and off values it expected.

Valves also accept `"valveType": "irrigation"` now, which gives the same
sprinkler valve as `"sprinkler"`; before, it gave a generic valve.

### Version 1.2.3

The project has a website now:
[tasict.github.io/homebridge-mqttthing-ex](https://tasict.github.io/homebridge-mqttthing-ex/),
in English, Traditional Chinese and Japanese. Nothing in your `config.json`
needs to change, and nothing behaves differently.

If the plugin is useful to you, you can now also support it with a boba
through [BobaMe](https://tasict.bobaboba.me), paid by card with no PayPal
account needed; PayPal is still there too. The settings screen mentions both
in a short note below the device list, and nowhere else.

The documentation was checked against the code, and wherever the two
disagreed, the documentation now says what the plugin does. If an option
from the docs never seemed to work, this may be why: Fan v2 reads
`currentFanValues`, not `currentFanStateValues`, and the Carbon Monoxide
Sensor's level topic is `getcarbonMonoxideLevel`, with a lower-case c. A few settings-screen
messages were also corrected, and the npm package is smaller: it no longer
carries source maps.

### Version 1.2.2

A dependency cleanup: `npm audit` now reports **zero known vulnerabilities**
of any severity. Nothing in your `config.json` needs to change, and nothing
behaves differently.

Two dependencies were behind every advisory. JSONPath expressions
(`topic$.path`) are now evaluated by the actively maintained
[jsonpath-plus](https://github.com/JSONPath-Plus/JSONPath) instead of the
unmaintained `jsonpath`, which pinned a vulnerable `underscore` release with no
fix available. `jsonpath-plus` supports a superset of the original syntax, so
existing expressions keep working.

Eve history support now uses a vendored copy of `fakegato-history` 0.6.7 with
its optional Google Drive storage backend removed. That backend was never used
— this plugin always stores history on the filesystem — but it made the npm
package depend on an old `googleapis` whose vulnerable transitive packages a
published plugin has no way to override. The rest of the code is unchanged
from upstream; `vendor/fakegato-history/README.md` lists exactly what differs.

The `MQTTTHING_URL`, `MQTTTHING_USERNAME` and `MQTTTHING_PASSWORD` environment
fallbacks are now read in a single module, so it is easy to confirm that
nothing else in the plugin touches the environment.

### Version 1.2.1

Fixes an alarming — but harmless — thing 1.2.0 could do on the settings
screen: report that you have no devices configured.

Nothing was ever lost. `config.json` was untouched and Homebridge kept serving
every device normally; only the settings screen was blind. The Homebridge UI
caches each plugin's `pluginAlias`/`pluginType` for 24 hours and does not
invalidate that cache when a plugin is updated. Since 1.2.0 changed both, the
Homebridge UI went on looking in the part of `config.json` that 1.1.0 had
declared, found nothing there, and reported an empty configuration.

The settings screen now notices when what the Homebridge UI hands it disagrees
with what is actually in `config.json`, and stops with an explanation instead
of showing an empty list. That matters for more than looks: the empty list came
with an **Add device** button, and saving from that state would have written to
the array the stale cache pointed at.

The explanation is specific about what to restart, because this is easy to get
wrong: the cache lives in the **Homebridge UI** service, not in Homebridge, so
restarting Homebridge does not clear it. Use *Restart Homebridge UI*, or
restart the Homebridge service or container as a whole. It is a one-time step
after this update; a fresh installation never sees it.

### Version 1.2.0

Housekeeping for Homebridge plugin verification, with one genuine improvement
falling out of it. **Nothing in your `config.json` needs to change**, and both
configuration formats are read exactly as before.

#### The plugin now declares itself as a platform

`config.schema.json` described an accessory block, because that is the format
inherited from homebridge-mqttthing and a plugin only gets one schema. The
Homebridge verification requirements ask for a dynamic platform, and on
reflection the requirement is right: platform mode is what this plugin is
built on, and the schema is how the Homebridge UI decides which part of your
configuration it looks after.

So the schema now declares `"pluginType": "platform"` with the alias
`mqttthing-ex`. The visible improvement is that **the Homebridge UI can now
manage a child bridge for the platform block** from its usual place — the
README previously had to tell you to add `_bridge` by hand.

Behind the settings screen the two containers swapped hands. The platform
block goes through the Homebridge UI's own configuration API; legacy
`"accessory": "mqttthing"` entries are now read and written by this plugin's
UI server, with the same care the platform block used to get: a backup before
every write, a content hash that detects an edit made in the JSON editor while
the settings window was open, a refusal to write if the change would affect
anything outside this plugin's own blocks, and an atomic replace. Saving still
writes the platform block first, so a device being moved is never removed from
`accessories[]` before the platform holds it.

If your setup is entirely accessory blocks, or entirely platform, you will not
notice any of this.

#### Also

The generated schema stated field requirements as `"required": true` on
individual properties, which is not valid JSON Schema — they are now arrays at
the object level. The package declares the `supports-hap` keyword. CI builds
the settings UI and regenerates the schema on every push, so a stale
`config.schema.json` fails the build instead of surfacing at publish time.

### Version 1.1.0

Adds **platform mode**: an optional second way to configure the same devices,
built for setups that have outgrown one config block per device. Accessory
mode is unchanged and stays fully supported — existing configurations keep
working exactly as before, and the settings screen looks the same until you
choose otherwise.

#### Fewer MQTT connections

Accessory mode opens one connection per device, because that is all a
standalone accessory block can do. Platform mode groups devices by the broker
they actually talk to and opens one connection per group.

For 24 devices on a single broker that is 24 TCP connections, keepalive
timers, reconnect loops and broker-side sessions replaced by one. Brokers that
cap connections per user, and low-powered hosts where each socket costs real
memory, both stop being a constraint. A device that overrides `url`,
`username`, `password` or `mqttOptions` transparently gets its own connection,
so nothing has to be uniform. Incoming messages are routed by topic lookup, so
a shared connection dispatches them no more slowly than a private one.

With a child bridge the saving compounds: the whole platform runs in one child
bridge instead of needing a `_bridge` block, and a separate process, per
accessory.

#### Renaming stops being destructive

In accessory mode the name *is* the identity: rename a device and HomeKit
sees a new accessory, losing its room, scenes and automations. Platform
devices carry a stable `id`, so the name becomes a label you can change at
will.

#### A configuration mistake no longer costs a device

Homebridge caches platform accessories, so a device with a broken setting
keeps its place in HomeKit — room and automations included — while you fix it.
An accessory block that fails to load simply disappears. Platform devices are
also validated at start-up, with problems named in the log instead of failing
silently.

#### Moving is safe, and the UI does it for you

Open the plugin settings and follow **About platform mode** at the bottom of
the list. You pick which accessories to move, see how many connections it
saves, and see up front which ones cannot be moved and why. Each device's `id`
is set to the UUID Homebridge had already given it, so **no re-pairing is
needed and nothing is lost**. Nothing is written until you press **Save all
changes**.

The one exception: an accessory running in its own child bridge cannot be
moved, because a platform runs in at most one child bridge and each is paired
separately in HomeKit. The UI refuses those and says so.

#### If you never migrate

Nothing changes. The settings screen keeps its wording, its buttons and the
Homebridge UI's own Save button; the only addition is a single link at the
bottom of the device list. Accessory mode is frozen, not deprecated, and
mixing both formats is fine.

#### Also in this release

+ Fixed: confirmations now happen in the page. The Homebridge UI sandboxes
  plugin settings without native dialogs, so "Apply to all" and removing a
  service from a custom accessory silently did nothing in 1.0.x
+ A device configured both as an accessory and as a platform device is
  reported in the log (Homebridge publishes the accessory and skips the
  platform copy)
+ On a shared connection the last-will message names the platform rather than
  a single device, and `logMqtt` on any device logs the received messages of
  every device on that connection

### Version 1.0.1
+ Fixed: changes applied through the accessory "Edit as JSON" editor could
  be lost when clicking Save right afterwards — click-driven edits (Apply
  JSON, delete, duplicate) are now staged to the Homebridge UI immediately
+ "Apply JSON" now validates its input before applying: the text must be a
  non-empty, valid JSON object with a non-empty `name` and `type`, and the
  accessory alias is always restored to `mqttthing`; errors are shown
  inline and as a toast notification
+ Added the plugin icon and README version badges
+ CI: tests no longer depend on a local upstream reference checkout;
  workflow actions updated to current versions

### Version 1.0.0

Ground-up TypeScript rewrite of homebridge-mqttthing. Existing
configurations work unchanged (`"accessory": "mqttthing"`).

+ Homebridge 1.8+ and 2.x support, Node 18-24, ES modules, modern HAP
  bindings (onGet/onSet), fixing upstream #681, #609, #689, #533, #666
+ All 36 accessory types plus `custom`, full codec / apply / JSONPath
  compatibility, adaptive lighting, and Eve history (without the
  homebridge-lib dependency)
+ New: outbound publish queue (`publishMinIntervalms`,
  `publishQueueLimit`, `publishCoalesce`) protecting low-power devices
  from HomeKit command bursts (upstream #648, #641)
+ New: custom configuration UI with accessory search/filter, topic table
  with apply-function editing, custom-type support, MQTT connection test
  and topic probing, replacing the schema form that destroyed apply
  configs (upstream #709, #700, #614, #453)
+ Fixed: spurious color publishes at startup (upstream #567, #552, #617,
  #686); adaptive lighting no longer turns lights on (#431) and honors
  `adaptiveLighting: "false"` (#436); temperature ranges no longer clamp
  sensor readings (#587, #592, #392); wildcard subscriptions dispatch
  (#500); null payloads and apply() null results are handled safely
  (#438, #458); StatusTampered uses UINT8 (#631); empty broker URL
  defaults to localhost (#606); clearer connection errors (#670);
  history with multiple services no longer crashes (#605); fanv2 honors
  `topics.getCurrentFanState`

Release notes below this point are inherited from the original
homebridge-mqttthing project.

# Homebridge MQTT-Thing: Release Notes

### Version 1.1.48
+ Swapped BatteryService for Battery, to fix compatability with HB2.0 (thanks, Noel Hibbard)
+ Various updates for Homebridge 1.11 and 2.0-beta

### Version 1.1.47
+ Revert: Send service names to Homekit - causes issues by replacing user name changes
+ Send service names to Homekit now uses nameOverride configuration option

### Version 1.1.46
+ Added support for Carbon Monoxide Sensors (thanks, Nick Lange)
+ Added support for Fan version 2 (thanks, Ewan Dank)
+ Fixed configuration for Irrigation System (thanks, Christian Brandlehner)
+ Corrected temperature display units documentation (thanks, Nicholas Humfrey)
+ Send service names to Homekit (thanks, Ralph Zazula)

### Version 1.1.45
+ Mark as compatible with Node.js 20

### Version 1.1.44
+ Fixed Swing Mode default

### Version 1.1.43
+ Enabled use with Node.js 18.12

### Version 1.1.42
+ Added speaker service to implement Homekit set for volume buttons (thanks, tukaloff)
+ Added characteristic_Active to thermostat (thanks, nicknicknickos)
+ Added dehumidifier (thanks, rcaceiro)

### Version 1.1.41
+ Added extendedTopic info to codec calls (thanks, Flavio De Stefano)

### Version 1.1.40
+ Added configurable minimum and maximum voltage for outlet (minVolts, maxVolts)

### Version 1.1.39
+ Fix RGB light validation errors (issue #510)

### Version 1.1.38
+ Fix to use valid initial value for airPressure (0 invalid)

### Version 1.1.37
+ Update to MQTT 4.3.2
+ Fixed characteristic_TemperatureDisplayUnits for airQualitySensor

### Version 1.1.36
+ Miscellaneous fixes to pull requests merged in version 1.1.33

### Version 1.1.35
+ Added support for MQTTTHING_ environment variables providing default MQTT settings (thanks, Robert Redgwell)

### Version 1.1.34
+ Added Door
+ Add minimum and maximum position for window, door and windowCovering

### Version 1.1.33
+ Revert change in 1.1.32. MQTT-Thing now requires Node.js 14 or later.
+ Engines updated to require Homebridge 1.3.5 and Node.js 14 (thanks, Donavan Becker)
+ Fixed typo in documentation (thanks, Brian White)
+ Fixed duration characteristic validation error message (thanks, Thomas Vandahl)
+ Moved codec loading earlier to allow codecs to manipulate the configuration (thanks, Martin)
+ Added water level characteristic to leak sensor (thanks, Moritz)
+ Added max wind and dewpoint characteristics to weather station (thanks, 2610)
+ Added jsonpath support (thanks, Antonio Yip)
+ Added Eve Room 2 support for air quality sensor (thanks, D4rk)
+ Don't set MQTT retain in example config (thanks, iGod42)
+ Added AltSensorState to alarm system (thanks, Ferme de Pommerieux)
+ Added codec for Bosch AMAX with Shelly switches (thanks, Ferme de Pommerieux)

### Version 1.1.32
+ Improve compatibility with older Node.js versions

### Version 1.1.31
+ Improve null handling (multicharacteristic) (thanks, Jakub Samek)
+ Added optimizePublishing option

### Version 1.1.30
+ Fixed out of range default voltage
+ Validation tweaks

### Version 1.1.29
+ Update Node.js dependencies - homebridge-lib now requires Node.js 14 

### Version 1.1.28
+ Validation fixes
+ Allow validation to be disabled

### Version 1.1.27
+ Added support for adaptive lighting

### Version 1.1.26 (Beta)
+ Weather Station: added ambient light level (thanks, Matt Kirman)
+ Validate characteristics when setting to avoid Homebridge 1.3 warnings
+ Lock/unlock fix with Siri and Homebridge 1.3.x (thanks, @tasict)

### Version 1.1.25
+ Fan: When setRotationSpeed is configured but not setOn, turn fan off with zero rotation speed (https://github.com/arachnetech/homebridge-mqttthing/issues/358 and https://github.com/arachnetech/homebridge-mqttthing/issues/310)
+ Lightbulb: Change `whiteMix` to `noWhiteMix` for configuration schema as items defaulting to true are populated when irrelevant
+ Fan: Tested minRotationSpeed/maxRotationSpeed - Homekit apparently doesn't like this changed
+ Added debounceRecvms setting

### Version 1.1.24
+ Lightbulb: Allow lightbulb-Dimmable to use setBrightness only (0 brightness for off) when no setOn topic configured

### Version 1.1.23
+ Thermostat: Fixed target relative humidity
+ Changed incorrect 'http' protocol in MQTT server configuration to 'mqtt' (thanks, Nicholas Humfrey)

### Version 1.1.22
+ Light: Added redThreshold, greenThreshold, blueThreshold for when whiteMix is false in an RGBWW light
+ Light: Added minColorTemperature and maxColorTemperature configuration settings
+ Light: Added switchWhites setting for RGBWW light

### Version 1.1.21
+ Updated fakegato-history dependency version
+ Added whiteMix option to configuration schema
+ Fixed publishing confirmation with Boolean values (https://github.com/arachnetech/homebridge-mqttthing/issues/363)

### Version 1.1.20
+ Added insecure option for TLS, disabling checking of certificate and server identity

### Version 1.1.19
+ Allowed TLS certificate, key and ca pem files to be loaded

### Version 1.1.18
+ Added whiteMix option for RGBWW lights. Set whiteMix to false to disable extraction of white components from colours - i.e. powering only RGB channels or WW,CW channels. (https://github.com/arachnetech/homebridge-mqttthing/issues/300)

### Version 1.1.17 (TEST BUILD)
+ Added support for grouped (custom) accessories (https://github.com/arachnetech/homebridge-mqttthing/issues/201)

### Version 1.1.16
+ Changed order of Codec and apply() used together so that on publishing values pass through apply function before codec, and on subscription values pass through codec before apply function. This allows manipulation of values like the red,green,blue string from the RGB light before codec encoding and after codec decoding. This makes the JSON codec more flexible.

### Version 1.1.15
+ Fixed weather station with homebridge-lib 4.7.7

### Version 1.1.14
+ Added air purifier (implemented by @tobekas)
+ Added irrigation system (implemented by @tobekas)
+ JSON codec: added per-topic fixed values and retain option

### Version 1.1.13
+ When using missing confirmation to set offline state, any message received after timeout sets state back to online
+ Added internal codec concept: specifying a codec with no .js suffix will load it from the mqttthing 'codecs' directory
+ Added experimental JSON codec (json)
+ RGB and HSV lights: wait for multiple property changes before publishing

### Version 1.1.12
+ Extended codecs to support ad hoc property changes and MQTT publishing
+ Codec defaults changed to apply per-function

### Version 1.1.11
+ Fixed publishing of empty messages configured through config-ui-x in startPub (#253)

### Version 1.1.10
+ Fixed crash (introduced in version 1.1.9) with confirmed publisher on/off acknowledgement (#252)

### Version 1.1.9
+ Added persistencePath to historyOptions
+ Added support for codecs
+ Added state to apply functions

### Version 1.1.8
+ Garage door add getDoorMoving option as simpler alternative to getCurrentDoorState
+ Changed default garage door state (after restart) to closed

### Version 1.1.7
+ Allow temperature sensor current temperature range to be overriden (using minTemperature and maxTemperature)
+ Added confirmationIndicateOffline option
+ Moved history options from history to historyOptions object
+ Added config-ui-x support for historyOptions

### Version 1.1.6
+ Added history support for switch (implemented by @tobekas)
+ Fixed #223 and #207 - history not working if getTotalConsumption used (implemented by @tobekas)
+ Fixed history last activation in motion and contact sensor (implemented by @tobekas)
+ Allowed config.url string without protocol, now defaulting to mqtt:// (implemented by @tobekas)

### Version 1.1.5
+ Don't throw an exception at start-up if the configuration is invalid (as this stops Homebridge unnecessarily)

### Version 1.1.4
+ Fixed excessive MQTT logging (introduced in 1.1.2). Thanks, @nzbullet.

### Version 1.1.3
+ Added lightbulb sub-types to configuration schema, allowing easier configuration of different lightbulb types.
+ Added missing otherValueOff to configuration schema.

### Version 1.1.2
+ Added configuration schema, supporting configuration of most settings through config-ui-x (thanks, @oznu). Note that 'apply' functions are not supported.
+ Added new 'startPub' format, allowing configuration through config-ui-x.

### Version 1.1.1
+ Changed Boolean value handling to support bare JavaScript Booleans returned from incoming MQTT apply() functions (`"true" != true` but both are now accepted).
+ Boolean property values passed to outgoing MQTT apply() functions are no-longer converted to strings first (for consistency with the change above). This allows easier publishing of JSON containing correctly typed values, but **may change outgoing message format with existing configurations in some situations**.
+ Added option to configure garage door target values independently of current values - thanks, Charles Powell

### Version 1.0.50
+ Stateless Programmable Switch: allow multiple buttons under a single switch - thanks, Jacob Nite

### Version 1.0.49
+ Stateless Programmable Switch: added option to restrict available switch values - thanks, Jacob Nite

### Version 1.0.48
+ Upgrade to latest homebridge-lib (4.4.10 or later)

### Version 1.0.47
+ Fix: latest homebridge-lib (introduced in last build) appears incompatible with our references to Eve.Characteristic (e.g. Eve.Characteristic.CurrentConsumption)

### Version 1.0.46
+ Suppress logging of MQTT password (issue #150)

### Version 1.0.45
+ Allow changing of default run time (duration) range for valve

### Version 1.0.44
+ Added HeaterCooler

### Version 1.0.43
+ Added option to treat unrecognized received on/off values as off when an explicit off value is configured
+ Security System: Allow target states to be restricted

### Version 1.0.42
+ Added publishing confirmation (`setOn` message must be echoed to `getOn` topic to confirm that it has been processed by the accessory), with automatic republishing
+ Added Television (implemented by tobekas)
+ Fix to characteristics with multiple states (thanks, tobekas)

### Version 1.0.41
+ Light: Add option to control dimmable white light through integer in range 0-255, so that one channel of an RGB or RGBW controller can be used more easily for a white light

### Version 1.0.40
+ Thermostat: Allow target heating/cooling states to be restricted

### Version 1.0.39
+ Valve: Added duration timer (implemented by tobekas)

### Version 1.0.38
+ Thermostat: Allow minimum and maximum target temperature to be configured

### Version 1.0.37
+ Added Thermostat

### Version 1.0.36
+ Fix to Valve remaining duration
+ Added experimental support for RGBWWCW lights (red, green, blue, warm_white and cold_white channels)

### Version 1.0.35
+ Added Valve (for Sprinkler, Shower and Faucet) - implemented by tobekas

### Version 1.0.34
+ Added Air Pressure Sensor (implemented by tobekas)
+ Added Weather Station with custom Eve characteristics (implemented by tobekas)
+ Fakegato-History fix

### Version 1.0.33
+ Added optional air quality sensor characteristics

### Version 1.0.32
+ Added resetStateAfterms option for contact sensor, leak sensor and smoke sensor

### Version 1.0.31
+ Added Eve history support for outlet power consumption (implemented by tobekas)
+ Wrap exception handling around 'apply' functions (used for encoding/decoding MQTT messages), so that errors don't crash Homebridge and messages that can't be decoded are skipped

### Version 1.0.30
+ Added Elgato history support for AirQuality (thanks, sieren)
+ Extended Eve history support (implemented by tobekas)

### Version 1.0.29
+ Added history support for Eve App (only) using fakegato-history (implemented by tobekas)

### Version 1.0.28
+ Improve behaviour of RGB, RGBW and HSV lightbulbs when not using a separate on/off topic

### Version 1.0.27
+ Added ColorTemperature to Light bulb

### Version 1.0.26
+ Added Window
+ Added Air Quality Sensor
+ Added Carbon Dioxide Sensor

### Version 1.0.25
+ Added Lock Mechanism

### Version 1.0.24
+ Added Speaker and Microphone
+ Added Window Covering (blind)

### Version 1.0.23
+ Add MQTT publishing options configuration setting (`mqttPubOptions`), to allow retain flag and QoS level to be set
+ If no offValue is specified, don't publish anything when a Boolean characteristic turns off
+ When receiving a Boolean value, require configured off value to turn it off

### Version 1.0.22
+ Added `startPub` configuration setting, allowing MQTT messages to be published on start-up

### Version 1.0.21
+ Added InformationService to populate manufacturer and other characteristics (thanks, NorthernMan54)
+ Added Leak Sensor

### Version 1.0.20
+ Added `onlineValue` configuration setting, allowing the use of a custom value to represent an online state (with `getOnline`) without the use of a custom payload decoding function.
+ Added `turnOffAfterms` support for motion sensor, allowing motion triggered by MQTT message to be self-resetting.

### Version 1.0.19
+ Changed minimum temperature for temperatureSensor to -100 degrees celsius
+ Added BatteryService supporting `getBatteryLevel`, `getChargingState` and `getStatusLowBattery` for all accessories.

### Version 1.0.18
+ Added `getOnline` topic to control whether an accessory should appear responsive or unresponsive

### Version 1.0.17
+ Added ability to encode/decode MQTT payload using custom JavaScript functions (implemented by Michael Stürmer)

### Version 1.0.16
+ Allow MQTT options to be passed directly, so that any options required can be set (not just those specifically supported by mqttthing)

### Version 1.0.15
+ Allowed Garage Door and Security System target states to be modified outside of HomeKit (thanks, brefra)

### Version 1.0.14
+ Added `turnOffAfterms` to items with an On characteristic like Switch, causing them to turn off automatically after a specified timeout (in milliseconds)

### Version 1.0.13
+ Remove non-ASCII characters from MQTT client ID (thanks, twinkelm)

### Version 1.0.12
+ Added Fan

### Version 1.0.11
+ Added Light bulb option to publish RGB and RGBW values as hex
+ Added Light bulb option to publish RGB white level separately

### Version 1.0.10
+ Allowed separate on/off topic when using combined "hue,saturation,value" topic with Light bulb
+ Added Light bulb combined "red,green,blue" topic support
+ Added Light bulb RGBW support through combined "red,green,blue,white" topic

### Version 1.0.9
+ Added option to combine Light bulb hue (0-360), saturation (0-100) and value/brightness (0-100) into a single topic containing "hue,saturation,value"

### Version 1.0.8
+ Added Stateless Programmable Switch
+ Added Garage Door Opener

### Version 1.0.7
+ Fixed Smoke Sensor

### Version 1.0.6
+ Added Temperature Sensor
+ Added Humidity Sensor

### Version 1.0.5
+ Added Security System
+ Added Smoke Sensor

### Version 1.0.4
+ Fixed Occupancy Sensor values
+ Added Doorbell

### Version 1.0.3
+ Added Contact Sensor

### Version 1.0.2
+ Added Light Sensor
+ Default sensors to 'active' state

### Version 1.0.1
+ Initial public version with Light bulb, Switch, Outlet, Motion Sensor, Occupancy Sensor
