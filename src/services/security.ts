// securitySystem accessory type.
// Ported from upstream index.js dispatch branch (3107-3120).
import type { Service } from 'homebridge';

import type { ThingContext } from '../hap/binding.js';
import { registerServiceType } from './registry.js';
import {
  characteristic_AltSensorState,
  characteristic_StatusFault,
  characteristic_StatusTampered,
} from './shared.js';
import { currentStateCharacteristic, targetStateCharacteristic } from './state-pair.js';

// Characteristic.SecuritySystemCurrentState (upstream index.js:1864)
export function characteristic_SecuritySystemCurrentState(thing: ThingContext, service: Service): void {
  const { config, hap } = thing;
  let values = config.currentStateValues as unknown[] | undefined;
  if (!values) {
    values = ['SA', 'AA', 'NA', 'D', 'T'];
  }
  currentStateCharacteristic(thing, service, {
    property: 'currentState',
    characteristic: hap.Characteristic.SecuritySystemCurrentState,
    getTopic: config.topics?.getCurrentState,
    values,
    initialValue: hap.Characteristic.SecuritySystemCurrentState.DISARMED,
  });
}

// Characteristic.SecuritySystemTargetState (upstream index.js:1873)
export function characteristic_SecuritySystemTargetState(thing: ThingContext, service: Service): void {
  const { config, hap } = thing;
  let values = config.targetStateValues as unknown[] | undefined;
  if (!values) {
    values = ['SA', 'AA', 'NA', 'D'];
  }
  const { STAY_ARM, AWAY_ARM, NIGHT_ARM, DISARM } = hap.Characteristic.SecuritySystemTargetState;
  targetStateCharacteristic(thing, service, {
    property: 'targetState',
    characteristic: hap.Characteristic.SecuritySystemTargetState,
    setTopic: config.topics?.setTargetState,
    getTopic: config.topics?.getTargetState,
    values,
    initialValue: DISARM,
    current: { property: 'currentState', getTopic: config.topics?.getCurrentState },
    implied: [STAY_ARM, AWAY_ARM, NIGHT_ARM, DISARM], // not triggered
  });
  if (config.restrictTargetState) {
    const characteristic = service.getCharacteristic(hap.Characteristic.SecuritySystemTargetState)!;
    characteristic.props.validValues = config.restrictTargetState as number[];
  }
}

// securitySystem (upstream index.js:3107-3120)
registerServiceType('securitySystem', (thing) => {
  const { config, hap } = thing;
  const service = new hap.Service.SecuritySystem(config.name, config.subtype);
  characteristic_SecuritySystemTargetState(thing, service);
  characteristic_SecuritySystemCurrentState(thing, service);
  if (config.topics?.getStatusFault) {
    characteristic_StatusFault(thing, service);
  }
  if (config.topics?.getStatusTampered) {
    characteristic_StatusTampered(thing, service);
  }
  if (config.topics?.getAltSensorState) {
    characteristic_AltSensorState(thing);
  }
  // todo: SecuritySystemAlarmType (upstream index.js:3120)
  return { service };
});
