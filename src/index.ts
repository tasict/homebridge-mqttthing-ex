import type { API } from 'homebridge';

import { MqttThingAccessory } from './accessory.js';
import { legacyNameDecision } from './legacy-name.js';
import { MqttThingPlatform } from './platform.js';
import { ACCESSORY_NAME, LEGACY_ACCESSORY_NAME, PLATFORM_NAME, PLUGIN_NAME } from './settings.js';

export default (api: API): void => {
  api.registerAccessory(PLUGIN_NAME, ACCESSORY_NAME, MqttThingAccessory);

  const legacyName = legacyNameDecision(api);
  if (legacyName === 'register') {
    api.registerAccessory(PLUGIN_NAME, LEGACY_ACCESSORY_NAME, MqttThingAccessory);
  } else if (legacyName === 'left-to-original') {
    console.log(
      `[${PLUGIN_NAME}] homebridge-mqttthing is installed and serves the "accessory": "${LEGACY_ACCESSORY_NAME}" ` +
        `blocks in config.json. ${PLUGIN_NAME} takes them over, as the same HomeKit accessories, once ` +
        'homebridge-mqttthing is uninstalled or disabled.',
    );
  }

  api.registerPlatform(PLUGIN_NAME, PLATFORM_NAME, MqttThingPlatform);
};
