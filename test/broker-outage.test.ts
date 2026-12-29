// What a real MQTT client delivers after the broker has been away. The clock is
// moved rather than waited for; the client itself runs in real time.
import net from 'node:net';
import os from 'node:os';

import * as hapNodeJs from '@homebridge/hap-nodejs';
import { Aedes } from 'aedes';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ThingConfig } from '../src/config.js';
import { COMMAND_EXPIRY_MS } from '../src/mqtt/outbox.js';
import { closeAccessories, makeAccessory, makeMockApi, waitFor } from './hap-helpers.js';

const { Characteristic, Service } = hapNodeJs;

let port: number;
let stopServer: (() => Promise<void>) | null = null;
const received: string[] = [];

async function listen(onSocket: (socket: net.Socket) => void): Promise<void> {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    onSocket(socket);
  });
  await new Promise<void>((resolve) => server.listen(port, resolve));
  port = (server.address() as net.AddressInfo).port;
  stopServer = () => {
    for (const socket of sockets) {
      socket.destroy();
    }
    return new Promise((resolve) => server.close(() => resolve()));
  };
}

async function startBroker(): Promise<void> {
  const broker = await Aedes.createBroker();
  broker.on('publish', (packet) => {
    if (!packet.topic.startsWith('$SYS') && packet.topic !== 'WillMsg') {
      received.push(`${packet.topic}=${packet.payload}`);
    }
  });
  await listen(broker.handle);
  const stop = stopServer!;
  stopServer = async () => {
    await stop();
    await new Promise<void>((resolve) => broker.close(resolve));
  };
}

/** A broker that accepts the connection and then hangs: nothing is acknowledged. */
function startHungBroker(): Promise<void> {
  return listen((socket) => socket.once('data', () => socket.write(Buffer.from([0x20, 0x02, 0x00, 0x00]))));
}

async function stopBroker(): Promise<void> {
  await stopServer!();
  stopServer = null;
}

function moveClock(ms: number): void {
  const now = Date.now;
  vi.spyOn(Date, 'now').mockImplementation(() => now() + ms);
}

function makeThing(config: Partial<ThingConfig>) {
  const { accessory, messages } = makeAccessory(
    { url: `mqtt://localhost:${port}`, mqttOptions: { reconnectPeriod: 50 }, ...config },
    makeMockApi(os.tmpdir()),
  );
  const client = (accessory as unknown as { ctx: { mqttClient: { connected: boolean } } }).ctx.mqttClient;
  return { service: accessory.getServices()[0], messages, client };
}

const garage: Partial<ThingConfig> = {
  type: 'garageDoorOpener',
  topics: { setTargetDoorState: 'garage/set' },
};

beforeEach(async () => {
  received.length = 0;
  port = 0;
  await listen(() => {}); // reserves a port number
  await stopBroker();
});

afterEach(async () => {
  vi.restoreAllMocks();
  closeAccessories();
  if (stopServer) {
    await stopBroker();
  }
});

describe('after a broker outage', () => {
  it('a garage door does not open late', async () => {
    await startBroker();
    const { service, messages, client } = makeThing(garage);
    await waitFor(() => client.connected);
    await stopBroker();
    await waitFor(() => !client.connected);

    const target = service.getCharacteristic(Characteristic.TargetDoorState)!;
    target.setValue(Characteristic.TargetDoorState.OPEN);
    moveClock(COMMAND_EXPIRY_MS);
    await waitFor(() => messages.some((message) => message.includes('dropped command [O] for topic [garage/set]')));

    await startBroker();
    await waitFor(() => client.connected);
    target.setValue(Characteristic.TargetDoorState.CLOSED);
    await waitFor(() => received.length > 0);
    expect(received).toEqual(['garage/set=C']);
  });

  it('a command survives a short interruption', async () => {
    await startBroker();
    const { service, client } = makeThing(garage);
    await waitFor(() => client.connected);
    await stopBroker();
    await waitFor(() => !client.connected);
    service.getCharacteristic(Characteristic.TargetDoorState)!.setValue(Characteristic.TargetDoorState.OPEN);

    await startBroker();
    await waitFor(() => received.length > 0);
    expect(received).toEqual(['garage/set=O']);
  });

  it.each([
    { name: 'is repeated by the client after a short interruption', away: 0, expected: ['garage/set=O', 'garage/set=C'] },
    { name: 'is not repeated once it is too old', away: COMMAND_EXPIRY_MS, expected: ['garage/set=C'] },
  ])('a QoS 1 command that was never acknowledged $name', async ({ away, expected }) => {
    await startHungBroker();
    const { service, client } = makeThing({ ...garage, mqttPubOptions: { qos: 1 } });
    await waitFor(() => client.connected);
    const target = service.getCharacteristic(Characteristic.TargetDoorState)!;
    target.setValue(Characteristic.TargetDoorState.OPEN);
    await new Promise((resolve) => setTimeout(resolve, 50));

    moveClock(away);
    await stopBroker();
    await waitFor(() => !client.connected);
    await startBroker();
    await waitFor(() => client.connected);
    target.setValue(Characteristic.TargetDoorState.CLOSED);
    await waitFor(() => received.includes('garage/set=C'));
    expect(received).toEqual(expected);
  });

  it('startPub and a timed switch-off still arrive, a switch-on does not', async () => {
    const { service, messages, client } = makeThing({
      type: 'valve',
      integerValue: true,
      turnOffAfterms: 20,
      startPub: [{ topic: 'valve/hello', message: 'up' }],
      topics: { setActive: 'valve/set' },
    });
    expect(service.UUID).toBe(Service.Valve.UUID);
    service.getCharacteristic(Characteristic.Active)!.setValue(Characteristic.Active.ACTIVE);
    await new Promise((resolve) => setTimeout(resolve, 100));
    moveClock(COMMAND_EXPIRY_MS);
    await waitFor(() => messages.some((message) => message.includes('dropped command [1] for topic [valve/set]')));

    await startBroker();
    await waitFor(() => client.connected);
    await waitFor(() => received.length >= 2);
    expect(received).toEqual(['valve/hello=up', 'valve/set=0']);
  });

  it('a valve closed by its duration timer still closes', async () => {
    await startBroker();
    const { service, client } = makeThing({
      type: 'valve',
      integerValue: true,
      durationTimer: true,
      topics: { setActive: 'valve/set' },
    });
    await waitFor(() => client.connected);
    await stopBroker();
    await waitFor(() => !client.connected);

    // the timer starts when the device reports being in use
    service.getCharacteristic(Characteristic.SetDuration)!.setValue(0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    service.getCharacteristic(Characteristic.InUse)!.updateValue(Characteristic.InUse.IN_USE);
    await new Promise((resolve) => setTimeout(resolve, 50));
    moveClock(3_600_000);

    await startBroker();
    await waitFor(() => received.length > 0);
    expect(received).toEqual(['valve/set=0']);
  });
});
