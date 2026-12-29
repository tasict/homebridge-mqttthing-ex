import { EventEmitter } from 'node:events';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ThingConfig } from '../src/config.js';
import { publishStartPub } from '../src/core/thing-builder.js';
import { makeConfirmedPublisher } from '../src/mqtt/confirmation.js';
import { COMMAND_EXPIRY_MS, NEVER_EXPIRES, Outbox, type OutgoingMessage } from '../src/mqtt/outbox.js';
import { publish } from '../src/mqtt/wiring.js';
import { makeCtx } from './helpers.js';

/** An MQTT client whose connection the test controls. */
class FakeClient extends EventEmitter {
  connected = false;
  published: string[] = [];
  removed: number[] = [];
  acks = new Map<number, () => void>();
  private lastId = 0;

  publish(topic: string, message: string, options: { qos?: number }, ack?: () => void): void {
    this.published.push(`${topic}=${message}`);
    if (options.qos) {
      this.acks.set(++this.lastId, ack!);
    }
  }
  subscribe(): void {}
  getLastMessageId(): number {
    return this.lastId;
  }
  removeOutgoingMessage(id: number): void {
    this.removed.push(id);
  }

  connect(): void {
    this.connected = true;
    this.emit('connect');
  }
  disconnect(): void {
    this.connected = false;
    this.emit('close');
  }
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('Outbox', () => {
  function makeOutbox() {
    const client = new FakeClient();
    const outbox = new Outbox(client as never);
    const dropped: string[] = [];
    const send = (message: string, extra: Partial<OutgoingMessage> = {}) =>
      outbox.send({
        topic: 't',
        message,
        options: {},
        issuedAt: Date.now(),
        onSend: () => {},
        onDrop: () => dropped.push(message),
        ...extra,
      });
    return { client, send, dropped };
  }

  it('sends at once while connected', () => {
    const { client, send } = makeOutbox();
    client.connect();
    send('1');
    expect(client.published).toEqual(['t=1']);
  });

  it('delivers in order after an interruption of a few seconds', () => {
    const { client, send, dropped } = makeOutbox();
    client.connect();
    client.disconnect();
    send('1');
    vi.advanceTimersByTime(1000);
    send('2');
    vi.advanceTimersByTime(COMMAND_EXPIRY_MS - 1001);
    client.connect();
    expect(client.published).toEqual(['t=1', 't=2']);
    vi.advanceTimersByTime(60_000);
    expect(dropped).toEqual([]);
  });

  it('drops each command once it is too old, and never sends it', () => {
    const { client, send, dropped } = makeOutbox();
    client.connect();
    client.disconnect();
    send('1');
    vi.advanceTimersByTime(3000);
    send('2');
    vi.advanceTimersByTime(COMMAND_EXPIRY_MS - 3000);
    expect(dropped).toEqual(['1']);
    client.connect();
    expect(client.published).toEqual(['t=2']);
  });

  it('applies the same limit before the first connection', () => {
    const { client, send, dropped } = makeOutbox();
    send('1');
    vi.advanceTimersByTime(COMMAND_EXPIRY_MS);
    client.connect();
    expect(dropped).toEqual(['1']);
    expect(client.published).toEqual([]);
  });

  it('keeps a message that never expires until the broker is there', () => {
    const { client, send, dropped } = makeOutbox();
    send('start', { issuedAt: NEVER_EXPIRES });
    vi.advanceTimersByTime(3_600_000);
    client.connect();
    expect(client.published).toEqual(['t=start']);
    expect(dropped).toEqual([]);
  });

  it('sends an old command that no interruption delayed', () => {
    const { client, send } = makeOutbox();
    client.connect();
    const issuedAt = Date.now();
    vi.advanceTimersByTime(60_000); // held back by the publish queue
    send('paced', { issuedAt });
    expect(client.published).toEqual(['t=paced']);
  });

  it('drops an old command that surfaces after an interruption', () => {
    const { client, send, dropped } = makeOutbox();
    client.connect();
    const issuedAt = Date.now();
    client.disconnect();
    vi.advanceTimersByTime(60_000);
    client.connect();
    send('late', { issuedAt });
    expect(client.published).toEqual([]);
    expect(dropped).toEqual(['late']);
  });

  describe('with QoS 1 or 2', () => {
    const options = { qos: 1 } as const;

    it('takes an unacknowledged command back from the client once it is too old', () => {
      const { client, send, dropped } = makeOutbox();
      client.connect();
      send('1', { options });
      client.disconnect();
      expect(client.removed).toEqual([]);
      vi.advanceTimersByTime(COMMAND_EXPIRY_MS);
      expect(client.removed).toEqual([1]);
      expect(dropped).toEqual(['1']);
    });

    it('takes it back immediately when the loss is noticed late', () => {
      const { client, send, dropped } = makeOutbox();
      client.connect();
      send('1', { options });
      vi.advanceTimersByTime(20_000); // until the keepalive gives up
      expect(dropped).toEqual([]);
      client.disconnect();
      expect(client.removed).toEqual([1]);
      expect(dropped).toEqual(['1']);
    });

    it('leaves acknowledged commands and short interruptions to the client', () => {
      const { client, send, dropped } = makeOutbox();
      client.connect();
      send('1', { options });
      client.acks.get(1)!();
      send('2', { options });
      client.disconnect();
      vi.advanceTimersByTime(1000);
      client.connect(); // the client itself repeats "2" now
      vi.advanceTimersByTime(60_000);
      expect(client.removed).toEqual([]);
      expect(dropped).toEqual([]);
    });
  });
});

describe('publishing while the broker is away', () => {
  function makeOfflineCtx(config: Partial<ThingConfig> = {}) {
    const test = makeCtx(config);
    const client = new FakeClient();
    test.ctx.mqttClient = client as never;
    test.ctx.outbox = new Outbox(client as never);
    return { ...test, client };
  }

  it('logs what was dropped', () => {
    const { ctx, client, messages } = makeOfflineCtx();
    publish(ctx, 'garage/set', 'targetDoorState', 'O');
    vi.advanceTimersByTime(COMMAND_EXPIRY_MS);
    client.connect();
    expect(client.published).toEqual([]);
    expect(messages).toEqual(['WARN: MQTT broker unavailable - dropped command [O] for topic [garage/set]']);
  });

  it('lets a dropped command be given again with optimizePublishing', () => {
    const { ctx, client } = makeOfflineCtx({ optimizePublishing: true });
    publish(ctx, 'sw/set', 'on', 'true');
    vi.advanceTimersByTime(COMMAND_EXPIRY_MS);
    client.connect();
    publish(ctx, 'sw/set', 'on', 'true');
    publish(ctx, 'sw/set', 'on', 'true');
    expect(client.published).toEqual(['sw/set=true']);
  });

  it('drops commands that were waiting in the publish queue', () => {
    const { ctx, client } = makeOfflineCtx({ publishMinIntervalms: 4000 });
    client.connect();
    publish(ctx, 'a/set', 'on', '1');
    publish(ctx, 'b/set', 'on', '1'); // due after 4 s
    publish(ctx, 'c/set', 'on', '1'); // due after 8 s
    client.disconnect();
    vi.advanceTimersByTime(7000);
    client.connect();
    vi.advanceTimersByTime(60_000);
    expect(client.published).toEqual(['a/set=1']);
  });

  it('does not let confirmation retries outlive the command', () => {
    const { ctx, client } = makeOfflineCtx({ confirmationPeriodms: 4000, retryLimit: 10 });
    client.connect();
    const lock = makeConfirmedPublisher(ctx, 'lock/set', 'lock/get', 'lockTargetState', true);
    lock('U');
    client.disconnect();
    vi.advanceTimersByTime(10_000);
    client.connect();
    vi.advanceTimersByTime(60_000);
    expect(client.published).toEqual(['lock/set=U']);
  });

  it('still retries for as long as configured while connected', () => {
    const { ctx, client } = makeOfflineCtx({ confirmationPeriodms: 4000, retryLimit: 3 });
    client.connect();
    makeConfirmedPublisher(ctx, 'lock/set', 'lock/get', 'lockTargetState', true)('U');
    vi.advanceTimersByTime(60_000);
    expect(client.published).toEqual(Array(4).fill('lock/set=U'));
  });

  it('holds startPub until the broker is there, in both formats', () => {
    const { ctx, client } = makeOfflineCtx();
    publishStartPub(ctx, { startPub: [{ topic: 'a', message: '1' }] } as never);
    publishStartPub(ctx, { startPub: { b: '2' } } as never);
    vi.advanceTimersByTime(3_600_000);
    client.connect();
    expect(client.published).toEqual(['a=1', 'b=2']);
  });
});
