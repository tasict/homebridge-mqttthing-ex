// Accessories with a current and a target state: garage doors, locks, alarms.
//
// After a restart their state is not known until the device reports it. Showing
// a default instead could make an open garage door look closed, so HomeKit gets
// "No Response" until then. That needs a topic the state can come from: without
// one it would never be known, and the default is shown as before.
import type { Service } from 'homebridge';

import type { TopicSpec } from '../config.js';
import { multiCharacteristic, noResponse, type CharacteristicSelector, type ThingContext } from '../hap/binding.js';

export interface CurrentStateOptions {
  property: string;
  characteristic: CharacteristicSelector;
  getTopic: TopicSpec | undefined;
  values: unknown[];
  initialValue: number;
}

export function currentStateCharacteristic(thing: ThingContext, service: Service, options: CurrentStateOptions): void {
  const { property, characteristic, getTopic, values, initialValue } = options;
  const untilKnown = () => {
    throw noResponse(thing);
  };
  multiCharacteristic(
    thing, service, property, characteristic, undefined, getTopic, values, initialValue, false,
    getTopic ? untilKnown : undefined,
  );
}

export interface TargetStateOptions extends CurrentStateOptions {
  setTopic: TopicSpec | undefined;
  /** The current state, if the device reports it. */
  current: { property: string; getTopic: TopicSpec | undefined };
  /** The target state each current state implies; undefined where it implies none. */
  implied: Array<number | undefined>;
}

/**
 * Many devices report their target state only when it changes, so waiting for
 * it could take forever. Until it was reported or set, it is taken from the
 * current state, if there is a topic for that.
 */
export function targetStateCharacteristic(thing: ThingContext, service: Service, options: TargetStateOptions): void {
  const { property, characteristic, setTopic, getTopic, values, initialValue, current, implied } = options;
  const untilKnown = () => {
    if (!current.getTopic || !thing.commands.isKnown(current.property)) {
      throw noResponse(thing);
    }
    const target = implied[thing.state[current.property] as number] ?? initialValue;
    const allowed = service.getCharacteristic(characteristic)!.props.validValues;
    return !allowed || allowed.includes(target) ? target : initialValue;
  };
  const refresh = multiCharacteristic(
    thing, service, property, characteristic, setTopic, getTopic, values, initialValue, false,
    getTopic || current.getTopic ? untilKnown : undefined,
  );
  thing.events[current.property] = refresh;
}
