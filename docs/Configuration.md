[![npm](https://badgen.net/npm/v/homebridge-mqttthing-ex/latest)](https://www.npmjs.com/package/homebridge-mqttthing-ex)
[![npm](https://badgen.net/npm/dt/homebridge-mqttthing-ex)](https://www.npmjs.com/package/homebridge-mqttthing-ex)

# Homebridge MQTT-Thing: Configuration

## Introduction

Configure the plugin in your homebridge `config.json` file. Configuration settings can also be entered using the plugin's
own settings screen in [Homebridge Config UI X](https://www.npmjs.com/package/homebridge-config-ui-x), including apply
functions and `custom` accessories.

MQTT topics used fall into two categories:

   * Control topics, of the form `setXXX`, are published by MQTT-Thing in order to control device state (e.g. to turn on a light).
   * Status/notification topics, of the form `getXXX`, are published by the device to notify MQTT-Thing that something has occurred (e.g. that a sensor has detected something or a control topic action has been performed).

**All values shown below (often within <>) are comments/descriptions, and should not be copied into your configuration file. For examples of actual configurations, please see [Grouped Accessories](#grouped-accessories) and [Platform Mode](#platform-mode).**

   * [General Settings](#general-settings)
   * [MQTT Settings](#mqtt-settings)
   * [MQTT Topics](#mqtt-topics)
   * [Topic Apply Functions](#apply-functions)
   * [Boolean Value Settings](#boolean-value-settings)
   * [Accessory Information](#accessory-information)
   * [Publishing Values on Start-up](#publishing-values-on-start-up)
   * [History Service](#history-service)
   * [Confirmation](#confirmation)
   * [Codecs](#codecs)
   * [JSONPath](#jsonpath)
   * [Validation](#validation)
   * [Accessories](#accessories)
   * [Grouped Accessories](#grouped-accessories)
   * [Platform Mode](#platform-mode)

## Common Settings

The following settings apply to all device types. Every per-device setting
documented below works identically in [platform mode](#platform-mode), inside
the `devices` array — without `accessory`, and with an optional `id`.

```javascript
{
    "accessory": "mqttthing-ex",
    "type": "lightbulb",
    "name": "My lightbulb",
    "url": "mqtt://192.168.1.235:1883",
    "username": "MQTT_username",
    "password": "MQTT_password",
    "mqttOptions": { "keepalive": 30 },
    "mqttPubOptions": { "retain": false },
    "logMqtt": true,
    "topics": {
        "getName": 	        "my/get/name/topic",
        "getOnline":        "my/get/online/topic",
        "getBatteryLevel":  "my/get/battery-level/topic",
        "getChargingState": "my/get/battery-charging-state/topic",
        "getStatusLowBattery": "my/get/status-low-battery/topic"
    },
    "integerValue": true,
    "onlineValue": "Online",
    "offlineValue": "Offline",
    "chargingStateValues": [ "NotCharging", "Charging", "NotChargeable" ],
    "startPub": [
        { "topic": "topic1", "message": "message1" },
        { "topic": "topic2", "message": "message2" }
    ],
    "confirmationPeriodms": 1000,
    "retryLimit": 5,
    "debounceRecvms": 200,
    "optimizePublishing": false,
    "validate": true
}
```

### General Settings

`accessory` - `mqttthing-ex` for a new accessory. Existing accessories that say `mqttthing`, the name used by homebridge-mqttthing and by this plugin before 2.1, keep working and **must not be changed**: Homebridge makes the name part of the accessory's HomeKit identity, so HomeKit would see a new accessory and lose the old one's room, scenes and automations. If homebridge-mqttthing is installed and enabled as well, it serves the `mqttthing` accessories and this plugin serves the `mqttthing-ex` ones.

`type` - one of the supported accessory types listed below

`name` - name of accessory, as displayed in HomeKit

`caption` - HomeKit caption/label (optional; accepted for compatibility but currently unused)

### MQTT Settings

`url` - URL of MQTT server if not localhost port 1883 (optional). The URL can be one of the following protocols: 'mqtt', 'mqtts', 'tcp', 'tls', 'ws', 'wss'. The url is passed to [mqtt.connect()](https://github.com/mqttjs/MQTT.js#connect).

`username` - Username for MQTT server (optional)

`password` - Password for MQTT server (optional)

`mqttOptions` - Object containing all MQTT options passed to https://www.npmjs.com/package/mqtt#client, for MQTT configuration settings not supported above (optional). Any standard settings *not* specified in an **mqttOptions** option will be set by homebridge-mqttthing.

When MQTTS (MQTT over TLS) is used, the `mqttOptions` object is passed through to tls.connect() so the options described at https://nodejs.org/api/tls.html#tls_tls_connect_options_callback may be used. `keyfile`, `certfile` and `cafile` may be used to read key, cert and ca pem files respectively. Set `insecure` to true to disable all server identity checking (e.g. when using a self-signed certificate).

`mqttPubOptions` - Option containing any MQTT publishing options required. See https://www.npmjs.com/package/mqtt#publish for details.

`logMqtt` - Set to true to enable MQTT logging for this accessory (optional, defaults to false). Logs the messages sent and received, and the host and port of the broker; no other connection setting is logged.

`debounceRecvms` - Whenever receiving a message on any configured topic, wait for the number of milliseconds specified before notifying Homekit. If a subsequent message is received during the debounce period, the debounce timer is restarted. This can be useful to filter extraneous notification messages from accessories.

`optimizePublishing` - Whenever publishing a message on any topic, don't republish the previously-published value.

#### While the broker is unavailable

A command given while the MQTT broker cannot be reached is sent if the
connection is back within 5 seconds, and is otherwise dropped with a warning in
the log. A garage door or a lock therefore never moves long after it was asked
to. This includes commands still waiting in the publish queue, confirmation
retries, and messages with QoS 1 or 2 that the broker has not acknowledged.

The Home app then goes back to the last state the accessory was known to have.
The same happens to a command that was not sent for another reason: a full
publish queue, or an `apply` function or codec that failed.

Two kinds of message do wait until the broker is back: `startPub`, and the
switch-off at the end of `turnOffAfterms` or a `durationTimer`, so that a valve
is not left open.

#### After a restart

A garage door, lock or security system has "No Response" in the Home app after
Homebridge has started, until it has reported its current state. An open door
therefore never looks closed only because nothing is known about it yet. The
target state is taken from the current state until it is reported or set.

Let the device publish its state with the MQTT *retain* flag, so that the broker
has it ready at once. Without it, the accessory has no response until the device
publishes the next time, and until then the Home app may not let you control it.

An accessory without a topic for its state (`getCurrentDoorState`,
`getLockCurrentState`, `getCurrentState`) has nothing to wait for, and shows a
default. A garage door with `getDoorMoving` has no response until its target
state is known, if there is a `getTargetDoorState` topic.

#### Outbound publish queue (mqttthing-ex)

Low-power IoT devices (e.g. ESP8266-based) can be overwhelmed when HomeKit
sends bursts of commands — a scene touching many characteristics at once, or
a brightness slider drag producing dozens of set messages. The optional
outbound publish queue paces MQTT publishing to protect such devices.
Reads are unaffected: HomeKit reads are always answered from the cached
state and never generate device traffic.

`publishMinIntervalms` - Minimum interval in milliseconds between MQTT
publishes for this accessory. Setting this enables the queue. When the queue
is idle and the interval has elapsed, the next publish is sent immediately,
so single commands keep their usual latency.

`publishQueueLimit` - Maximum number of queued messages (default 1000). When
the queue is full, the oldest message is dropped with a warning.

`publishCoalesce` - When `true` (the default while the queue is enabled), a
newer value for a topic already waiting in the queue replaces the queued
value ("latest wins"), so a slider drag delivers only the final value. Set
to `false` to deliver every message. Ordering between different topics is
always preserved.

```javascript
{
    "accessory": "mqttthing-ex",
    "type": "lightbulb",
    "name": "Bedroom Strip",
    "publishMinIntervalms": 100,
    ...
}
```

#### Env var overrides
In addition to setting the MQTT settings in config, you can also set them using environment variable overrides. Configured values in the config.json will take precedence over any environment variables.

| Environment variable | Config key |
|----------------------|------------|
| MQTTTHING_USERNAME   | `username` |
| MQTTTHING_PASSWORD   | `password` |
| MQTTTHING_URL        | `url`      |

### MQTT Topics

MQTT Topics are configured within a `topics` object. Most topics are optional (including all of the topics described in this section).

`getName` - Topic that may be published to send HomeKit the name of the accessory (optional). HomeKit doesn't show name changes dynamically, so it's generally simpler just to configure the name with `name`.

`getOnline` - Topic that may be published to tell homebridge-mqttthing whether or not the accessory is online (optional). This is a Boolean value (see below) intended to be published as false by the MQTT Last Will and Testament (LWT) feature in order to notify homebridge-mqttthing that the accessory is offline. Accessories using this feature must also publish an online true status when available. The "not responding" state is not updated immediately. This feature is a little hack... but there is no other possibility to achieve anything similar. It will be visible after closing and reopening the App or sometimes by switching the room view. The trick is to respond to a get request from the App with an exception. But this is only possible when there is a get request.

`getBatteryLevel` - Topic that may be published by an accessory to indicate its current battery level, from 0 to 100 (optional).

`getChargingState` - Topic that may be published by an accessory to indicate its charging state (optional). Default values accepted are `[ "NOT_CHARGING", "CHARGING", "NOT_CHARGEABLE" ]`. These may be changed with the `chargingStateValues` setting.

`getStatusLowBattery` - Topic that may be published by an accessory to indicate whether it has a low battery (optional).

### Apply Functions

User functions may be applied to MQTT messages for custom payload encoding/decoding. Apply functions do this within the main configuration file, and can be edited in the plugin's settings screen. Alternatively, an external codec may be used (see [Codecs](#codecs)). When parsing JSON from messages, the [JSONPath](#jsonpath) support
may be useful.

If an MQTT message is not a simple value or does not match the expected syntax, it is possible to specify a JavaScript function that is called for the message every time it is received/published. For this, the topic string in the configuration can be replaced with an object with these properties:

`topic` - Topic string

`apply` - Javascript function to apply (must be a complete function body that `return`s a value). The function is called with two arguments: `message`, holding the original message, and `state` (optional).

Returning `undefined` or `null` from an apply function suppresses the
message: nothing is forwarded to HomeKit (when receiving) and nothing is
published (when sending). This makes it easy to filter messages, e.g.
`"apply": "if( JSON.parse(message).battery ) { return message; }"`.

e.g. Decoding a JSON payload:
```javascript
  "topics": {
      "getCurrentTemperature": {
          "topic": "outdoor",
          "apply": "return JSON.parse(message).temperature.toFixed(1);"
      }
  }
```

e.g. Scaling brightness from its internal 0-100 range to an external 0-255 range:
```javascript
    "getBrightness": {
        "topic": "test/lightbulb/getBrightness",
        "apply": "return Math.round( message / 2.55 );"
    },
    "setBrightness": {
        "topic": "test/lightbulb/setBrightness",
        "apply": "return Math.round( message * 2.55 );"
    }
```

The `state` parameter holds an object which may be used to store local state used by the apply function. Additionally, `state.global` points at an object shared between all topics.

Apply functions can be edited from the topic table in the plugin's settings screen, which also checks their syntax.

### Boolean Value Settings

Homekit Boolean types like on/off use strings "true" and "false" in MQTT messages unless `"integerValue": true` is configured, in which case they use "1" and "0". Alternatively, specific values can be configured using `onValue` and `offValue` (in which case `integerValue` is ignored). Other Homekit types (integer, string, etc.) are not affected by these settings.

`integerValue` - set to **true** to use the values **1** and **0** to represent Boolean values instead of the strings **"true"** and **"false"** (optional, defaults to false)

`onValue` - configure a specific Boolean true or *on* value (optional)

`offValue` - configure a specific Boolean false or *off* value (optional)

When `onValue` and `offValue` are configured, by default any other value received on the _get_ topic will be ignored. To treat unrecognized received values as off, set `otherValueOff: true`. With `logMqtt: true`, each ignored value is logged together with the on and off values it was compared against.

Without `onValue`/`offValue`, an `apply()` function or codec may also decode a received message to the number **1** or **0** instead of **true** or **false**. This is convenient for characteristics like `Active` and `InUse` whose HomeKit values are 1 and 0. This applies only to numbers returned from code: a received MQTT payload of "1" or "0" still requires `integerValue: true`.

`onlineValue`, `offlineValue` - configure specific values representing that an accessory is online or offline (received through `getOnline`). If not specified, the configured *on* and *off* values will be used to represent online and offline states (i.e. `onValue`/`offValue` if configured, otherwise **1** / **0** with `integerValue: true` or **true** / **false** with `integerValue: false`).

In mqttthing versions before 1.0.23, receiving any value not matching the configured 'on value' for a Boolean characteristic turned it off. From 1.0.23, the received message must match the offValue to turn off a characteristic.
To turn off on any value except the onValue, omit configuration of offValue.

From version 1.0.23, mqttthing will not publish a message for a Boolean characteristic turning off if no offValue is configured.

### Accessory Information

The following configuration settings may be specified if required to change information service content:

`manufacturer` - sets the manufacturer name (defaults to *mqttthing*)

`serialNumber` - sets the serial number (defaults to hostname and accessory name)

`model` - sets the model name (defaults to the mqttthing accessory type)

`firmwareRevision` - sets the firmware revision number (defaults to mqttthing version)

### Publishing Values on Start-up

MQTT messages may be published on start-up, e.g. to reset accessories to a known initial state, with `startPub`. This should contain an array of objects with `topic` and `message`
keys, i.e.:
```javascript
"startPub": [
    { "topic": "test/lightbulb/setOn", "message": "1" },
    { "topic": "test/lightbulb/getOn", "message": "1" }
]
```

Previously this was an object containing MQTT topics as keys, and values to be published as values. This format will still work but the format above is preferred.

### History Service

For some accessory types you can enable the History Service powered by [fakegato-history](https://github.com/simont77/fakegato-history). It will show up in the Eve App. (Home.app does not support it).

Depending on the accessory type, fakegato-history may add extra entries every 10 minutes or may average the entries from the plugin and send data every 10 minutes.

History is currently supported for:
* Temperature Sensor
* Humidity Sensor
* Air Pressure Sensor
* Air Quality Sensor
* Weather Station
* Motion Sensor
* Contact Sensor
* Outlet (power consumption)
* Switch

`history` - set to **true** for enabling History Service (Boolean, optional)

History options may be specified in a `historyOptions` object containing one or more of the following properties:

`size` - maximum size of stored data points (optional), default: 4032

`noAutoTimer` - enable/disable averaging (and repeating) 10min timer (optional). Set to true to disable auto-timer.

`noAutoRepeat` - enable/disable repetition of last value if no data was received in last 10min interval (optional). Set to true to disable auto-repeat.

`mergeInterval` - set merge interval [minutes] for events, which are very close in time (optional, for motion sensor only, not in combination with autoTimer/autoRepeat), default: 0

`persistencePath` - full path of directory in which to store history data, or a path relative to the homebridge user storage path (defaults to homebridge user storage path)

Avoid the use of "/" in characteristics of the Information Service (e.g. serial number, manufacturer, etc.), since this may cause data to not appear in the history. Note that if your Eve.app is controlling more than one accessory for each type, the serial number should be unique, otherwise Eve.app will merge the histories.

### Confirmation

Some accessories support confirmation for some of their 'set' topics. When enabled by configuring `confirmationPeriodms`, the accessory *must* echo anything sent to appropriate `setX` subject(s) to the corresponding `getX` subject(s). Where homebridge-mqttthing doesn't see a confirmation within the configured confirmation period (specified in milliseconds), it will publish the set message again. Messages will be republished up to 3 times by default, but this can be changed by also specifying `retryLimit`.

Accessories supporting message confirmation list the topics supporting message confirmation below.

Mqttthing can optionally set an accessory as 'offline' when it doesn't receive confirmation messages. By default it does this if a `getOnline` topic hasn't been configured - i.e. if online state isn't already being managed explicitly. However, this behaviour can be overridden. Set `confirmationIndicateOffline` to `true` to indicate offline ('No Response') even when a `getOnline` topic is configured, or set `confirmationIndicateOffline` to `false` to disable offline indication when there is no response.

### Codecs

Rather like [apply functions](#apply-functions), a codec can be used to apply transformations to incoming and outgoing data. Unlike apply functions, a codec is written
in a separate JavaScript file which is referenced by the configuration.

For further details, please see [Codecs.md](Codecs.md).

### JSONPath

[JSONPath syntax](https://github.com/JSONPath-Plus/JSONPath#syntax-through-examples) may now be used to extract values from JSON format messages (evaluated by [jsonpath-plus](https://github.com/JSONPath-Plus/JSONPath), which supports a superset of the original JSONPath syntax). JSONPath syntax is introduced with a `$` character in the topic name. MQTT-Thing subscribes to the topic before the `$`, and decodes the received JSON using the JSONPath syntax following the `$`.

For example, using the following configuration:

```json
    {
    "type": "humiditySensor",
    "name": "Sonoff-sv-humidity",
    "topics": {
        "getCurrentRelativeHumidity": "tele/sonoff-sv/SENSOR$.DHT11.Humidity"
    },
    "accessory": "mqttthing-ex"
    },
    {
    "type": "temperatureSensor",
    "name": "Sonoff-sv-temperature",
    "topics": {
        "getCurrentTemperature": "tele/sonoff-sv/SENSOR$.DHT11.Temperature"
    },
    "accessory": "mqttthing-ex"
    }
```

Published message:

```
topic: tele/sonoff-sv/SENSOR
message: {"Time":"2021-08-26T15:35:01","DHT11":{"Temperature":19.0,"Humidity":35.0},"TempUnit":"C"}
```

Results:

```
Sonoff-sv-humidity : 35
Sonoff-sv-temperature: 19
```

### Validation

Following recent advice from Homebridge, MQTT-Thing attempts to validate that properties are only set to values of the correct types. Attempting to set a value to the wrong type or outside valid ranges will result in it being rejected with an error like "Ignoring invalid value [x] for <property> - not an integer".

You may also see validation messages like "Unable to validate x, format [y]" which indicate gaps in the validation logic. Please report these through GitHub issues.

If validation causes issues for your configuration, it can be disabled for an accessory by setting the `validate` configuration setting to `false`.

```json
    {
        "accessory": "mqttthing-ex",
        ...
        "validate": false
    }
```

## Accessories

For configuration details of supported accessories, please see [Accessories.md](Accessories.md).

## Grouped Accessories

The services provided by multiple accessories may be grouped together by creating an accessory of type `custom` containing multiple service definitions in a `services` array. For example,
the following configuration groups together two switches and a motion sensor:

```json
    {
        "accessory": "mqttthing-ex",
        "type": "custom",
        "name": "Composite",
        "url": "mqttserver",
        "logMqtt": true,
        "integerValue": true,
        "services": [
            {
                "type": "switch",
                "name": "Switch 1",
                "topics": {
                    "getOn": "home/get/switch1/POWER",
                    "setOn": "home/set/switch1/POWER"
                }
            },
            {
                "type": "switch",
                "name": "Switch 2",
                "topics": {
                    "getOn": "home/get/switch2/POWER",
                    "setOn": "home/set/switch2/POWER"
                }
            },
            {
                "type": "motionSensor",
                "name": "My PIR",
                "topics": {
                    "getMotionDetected": "home/get/pir/STATUS",
                    "getStatusActive": "home/get/pir/ACTIVE",
                    "getStatusFault": "home/get/pir/FAULT",
                    "getStatusLowBattery": "home/get/pir/BATLOW"
                }
            }
        ]
    }
```

Any settings which apply to all services may be defined within the custom-type accessory, e.g. `integerValue` above. Settings specified within individual services will override any defaults specified at the custom accessory level.

Custom accessories are only intended for use with simple services, not with accessories like 'weather station' which already combine multiple services.

Custom accessories can be configured in the plugin's settings screen.

## Platform Mode

Devices may alternatively be configured as a single platform block. This is an
addition of homebridge-mqttthing-ex; the `accessories` format above remains
fully supported and unchanged.

```javascript
{
    "platforms": [
        {
            "platform": "mqttthing-ex",
            "name": "MQTT Thing",
            "url": "mqtt://192.168.1.235:1883",
            "username": "MQTT_username",
            "password": "MQTT_password",
            "mqttOptions": {},
            "devices": [
                {
                    "id": "e5f6a7b8-1234-4abc-8def-0123456789ab",
                    "type": "lightbulb",
                    "name": "My lightbulb",
                    "topics": {
                        "getOn": "home/get/lightbulb/POWER",
                        "setOn": "home/set/lightbulb/POWER"
                    }
                },
                {
                    "id": "9c8b7a65-4321-4fed-9cba-fedcba987654",
                    "type": "switch",
                    "name": "Switch on another broker",
                    "url": "mqtt://192.168.1.240:1883",
                    "topics": {
                        "getOn": "home/get/switch/POWER",
                        "setOn": "home/set/switch/POWER"
                    }
                }
            ]
        }
    ]
}
```

A device entry takes exactly the same settings as an accessory entry, minus
`accessory` and plus the optional `id`.

### Broker settings and connections

`url`, `username`, `password` and `mqttOptions` given on the platform block
are defaults for every device. A device may override any of them; `mqttOptions`
is replaced as a whole rather than merged.

Devices whose resulting broker settings are identical share a single MQTT
connection. A device overriding any of them gets its own connection.

### Device identity

The HomeKit accessory a device resolves to is decided by its `id`:

* an `id` that is already a **UUID** *is* that accessory, used as-is;
* any other `id` is a seed, hashed as `"mqttthing:" + id`;
* without an `id`, the seed is `uuid_base` or the name — the same rule
  Homebridge applies to an `"accessory": "mqttthing"` block.

Consequences:

* A device with an `id` can be renamed freely; HomeKit keeps its rooms, scenes
  and automations.
* Moving a device from `accessories` to `devices` preserves its HomeKit
  identity when `id` is set to the UUID it already had, namely
  `uuid.generate(accessory + ":" + (uuid_base || name))`, where `accessory` is
  the value in its block. The plugin's settings UI computes and writes this for
  you.
* Changing an `id` afterwards creates a new HomeKit accessory, losing the old
  one's assignments.
* A hand-written `id` such as `"living-room"` is perfectly valid; it simply
  acts as the seed instead of the name.
* A mistake in a device's settings does not cost its accessory. If its services
  cannot be created, or its entry is ignored for a missing `name` or `type`, the
  accessory stays in HomeKit as it was, with its room and automations, and does
  not work until the entry is corrected. The log says what is wrong.

Two devices resolving to the same accessory are a configuration error: the
second one is skipped with a message in the log.

### Defining a device twice

If the same device is configured both in `accessories` and in `devices`,
Homebridge publishes the accessory and silently skips the platform copy. If the
two run on different bridges, because one of them has a `_bridge`, HomeKit shows
the device twice instead. The plugin reports both in the log. Remove one of the
two definitions.

### Child bridges

`_bridge` is honoured on a whole platform block, not on individual devices —
a platform runs in at most one child bridge. An accessory that has its own
`_bridge` therefore cannot keep it when moved into `devices`, and since every
child bridge is paired separately in HomeKit, removing one means pairing it
again. The plugin's settings UI refuses to move such accessories, and the log
warns if a `_bridge` is found on a platform device.

The same applies in the other direction. If the platform block has a `_bridge`,
an accessory moved into `devices` leaves the main bridge, and is a new accessory
to HomeKit even though its `id` is right. The settings UI refuses that too.
Adding `_bridge` to a platform block that already has devices, or removing it,
likewise makes all of them new to HomeKit.

Accessories sharing one child bridge (the same `_bridge.username`) should all
have the same `accessory` value, `mqttthing` or `mqttthing-ex`. Homebridge
identifies all of them by the value of the first, so putting a `mqttthing-ex`
accessory in front of existing `mqttthing` ones would make those new to HomeKit.

### Returning to accessory mode

There is no automatic un-migration, and it cannot be fully lossless: an
accessory block is identified by `uuid.generate(accessory + ":" + (uuid_base ||
name))`, so it cannot reproduce an arbitrary UUID. Moving a device back into
`accessories` restores its original identity only if it gets the same
`accessory` value (`mqttthing` or `mqttthing-ex`) and still has the name (or
`uuid_base`) it had before the move. Otherwise HomeKit treats it as a new
accessory.
