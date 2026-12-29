// The codecs shipped with the plugin, loaded the way Homebridge does.
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { loadCodec, type Codec } from '../src/codec/loader.js';
import type { ThingConfig } from '../src/config.js';
import { publish, subscribe } from '../src/mqtt/wiring.js';
import { makeCtx, repoRoot } from './helpers.js';

const device = (id: number, active: unknown) => ({ name: 'shelly', id, ACTIVE: active });

/** A working configuration for every codec in codecs/. */
const configs: Record<string, Partial<ThingConfig>> = {
  json: { jsonCodec: { properties: { on: 'state.power' }, fixed: { v: 1 } } },
  shellyAMAX: {
    type: 'securitySystem',
    ShellyGen: 1,
    AMAX: {
      ArmingDelay: 0,
      setState: { Armed: device(0, 'on'), Disarmed: device(1, 'on') },
      getState: { Armed: device(0, 1), Triggered: device(1, 0), AltTriggered: device(2, 1) },
    },
  },
};

function load(name: string, extra: Partial<ThingConfig> = {}) {
  const test = makeCtx({ ...configs[name], ...extra });
  const sent: Array<[string, unknown]> = [];
  const drops: Array<(() => void) | undefined> = [];
  test.ctx.codec = loadCodec(name, '/nowhere', {
    log: test.ctx.log,
    config: test.ctx.config,
    publish: (topic, message, onDropped) => {
      sent.push([topic, message]);
      drops.push(onDropped);
    },
    notify: () => {},
  });
  return { ...test, sent, drops };
}

describe('bundled codecs', () => {
  const names = fs
    .readdirSync(path.join(repoRoot, 'codecs'))
    .filter((file) => file.endsWith('.js'))
    .map((file) => file.slice(0, -3));

  it.each(names)('%s loads and has both functions', (name) => {
    expect(configs).toHaveProperty(name);
    const codec = load(name).ctx.codec as Codec;
    expect(codec.encode).toBeTypeOf('function');
    expect(codec.decode).toBeTypeOf('function');
  });

  it('json reads and writes a property of a JSON message', () => {
    vi.useFakeTimers();
    try {
      const { ctx, published, dispatch } = load('json');
      const received: unknown[] = [];
      subscribe(ctx, 'get', 'on', (_topic, message) => received.push(message));
      dispatch('get', '{"state":{"power":true}}');
      expect(received).toEqual([true]);

      publish(ctx, 'set', 'on', false);
      vi.advanceTimersByTime(50);
      expect(published.map(({ topic, message }) => [topic, JSON.parse(message)])).toEqual([
        ['set', { v: 1, state: { power: false } }],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shellyAMAX arms through the relay and reports the armed state', () => {
    const { ctx, sent, dispatch } = load('shellyAMAX');
    const topics = ctx.config.topics as Record<string, string>;
    publish(ctx, topics.setTargetState, 'targetState', 'AA');
    expect(sent).toEqual([['shelly/relay/0/command', 'on']]);

    const received: unknown[] = [];
    subscribe(ctx, topics.getTargetState, 'targetState', (_topic, message) => received.push(message));
    dispatch(topics.getTargetState, '1');
    expect(received).toEqual(['AA']);
  });

  it('shellyAMAX sends a request again if the first one was dropped', () => {
    const { ctx, sent, drops } = load('shellyAMAX');
    const arm = () => publish(ctx, 'set', 'targetState', 'AA');
    arm();
    arm(); // already requested
    expect(sent).toHaveLength(1);
    drops[0]!();
    arm();
    expect(sent).toHaveLength(2);
  });

  it('shellyAMAX reports a disarmed system after a restart, but not while it is arming', () => {
    const { ctx, dispatch } = load('shellyAMAX', { AMAX: { ...(configs.shellyAMAX.AMAX as object), ArmingDelay: 30 } });
    const { getTargetState, setTargetState } = ctx.config.topics as Record<string, string>;
    const received: unknown[] = [];
    subscribe(ctx, getTargetState, 'targetState', (_topic, message) => received.push(message));
    dispatch(getTargetState, '0');
    expect(received).toEqual(['D']);
    publish(ctx, setTargetState, 'targetState', 'AA');
    dispatch(getTargetState, '0');
    expect(received).toEqual(['D', 'AA']);
  });

  it.each([2, undefined])('shellyAMAX refuses to arm with ShellyGen %s', (ShellyGen) => {
    const { ctx, sent, messages } = load('shellyAMAX', { ShellyGen });
    const isError = (message: string) => message.startsWith('ERROR') && message.includes('Shelly Gen 1 devices');
    expect(messages.filter(isError)).toHaveLength(1);
    const { setTargetState } = ctx.config.topics as Record<string, string>;
    const onDropped = vi.fn();
    for (const attempt of [1, 2]) {
      publish(ctx, setTargetState, 'targetState', 'AA', { issuedAt: Date.now(), onDropped });
      expect(messages.filter(isError)).toHaveLength(1 + attempt);
      expect(onDropped).toHaveBeenCalledTimes(attempt);
    }
    expect(sent).toEqual([]);
  });
});
