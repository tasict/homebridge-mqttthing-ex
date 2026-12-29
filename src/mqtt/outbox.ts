// Outgoing messages of one MQTT connection.
//
// The MQTT client keeps whatever is published while the broker is away and
// sends it on reconnecting, however long that takes, and it does the same with
// a QoS 1 or 2 message that was sent but never acknowledged. For a garage door
// or a lock that means moving long after anyone asked for it. Here a command
// waits a few seconds, which covers a short interruption, and is then dropped.
import type { IClientPublishOptions, MqttClient } from 'mqtt';

/** How long a command may wait for the broker. */
export const COMMAND_EXPIRY_MS = 5000;

/** `issuedAt` of a message that waits for the broker as long as it takes. */
export const NEVER_EXPIRES = Infinity;

/** Something to publish, and what to do once its fate is known. */
export interface Command {
  /** When the command was given, which may be well before it is sent. */
  issuedAt: number;
  onDelivered?(): void;
  /** The command was not carried out: it was dropped, or could not be encoded. */
  onDropped?(): void;
}

/** For a message that carries out an earlier command as well. */
export function mergeCommands(earlier: Command, latest: Command): Command {
  return {
    issuedAt: latest.issuedAt,
    onDelivered: () => {
      earlier.onDelivered?.();
      latest.onDelivered?.();
    },
    onDropped: () => {
      earlier.onDropped?.();
      latest.onDropped?.();
    },
  };
}

export interface OutgoingMessage {
  topic: string;
  message: string;
  options: IClientPublishOptions;
  issuedAt: number;
  /** Called just before sending. Returns false if there is no need to send. */
  onSend(): boolean;
  /** Sent, and with QoS 1 or 2 also acknowledged. */
  onDelivered(): void;
  onDrop(): void;
}

export class Outbox {
  private online: boolean;
  private onlineSince = -Infinity;
  /** Published while the broker was away, in order. */
  private waiting: OutgoingMessage[] = [];
  /** Handed to the client with QoS 1 or 2 and not acknowledged, by message id. */
  private readonly unacknowledged = new Map<number, OutgoingMessage>();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly client: MqttClient) {
    this.online = client.connected;
    client.on('connect', () => {
      this.online = true;
      this.onlineSince = Date.now();
      const waiting = this.waiting;
      this.waiting = [];
      for (const message of waiting) {
        this.send(message);
      }
    });
    client.on('close', () => {
      this.online = false;
      this.dropExpired();
    });
  }

  send(message: OutgoingMessage): void {
    if (this.hasExpired(message)) {
      message.onDrop();
    } else if (this.online) {
      this.publish(message);
    } else {
      this.waiting.push(message);
      this.scheduleExpiry();
    }
  }

  /**
   * Age alone does not expire a command: the publish queue may hold one back
   * for longer on purpose. It has to have met an interruption as well.
   */
  private hasExpired(message: OutgoingMessage): boolean {
    const interrupted = !this.online || message.issuedAt < this.onlineSince;
    return interrupted && Date.now() - message.issuedAt >= COMMAND_EXPIRY_MS;
  }

  private publish(message: OutgoingMessage): void {
    const { topic, options } = message;
    if (!message.onSend()) {
      message.onDelivered();
      return;
    }
    if (!options.qos) {
      this.client.publish(topic, message.message, options);
      message.onDelivered();
      return;
    }
    let id: number | undefined;
    let settled = false;
    this.client.publish(topic, message.message, options, (error) => {
      settled = true;
      if (id !== undefined) {
        this.unacknowledged.delete(id);
      }
      if (!error) {
        message.onDelivered();
      }
    });
    if (!settled) {
      id = this.client.getLastMessageId();
      this.unacknowledged.set(id, message);
    }
  }

  private dropExpired(): void {
    if (this.online) {
      return;
    }
    const expired = this.waiting.filter((message) => this.hasExpired(message));
    this.waiting = this.waiting.filter((message) => !expired.includes(message));
    for (const [id, message] of this.unacknowledged) {
      if (this.hasExpired(message)) {
        this.unacknowledged.delete(id);
        this.client.removeOutgoingMessage(id);
        expired.push(message);
      }
    }
    for (const message of expired) {
      message.onDrop();
    }
    this.scheduleExpiry();
  }

  /** Arms the timer for whichever message expires next. */
  private scheduleExpiry(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const next = Math.min(...[...this.waiting, ...this.unacknowledged.values()].map((message) => message.issuedAt));
    if (next !== Infinity) {
      this.timer = setTimeout(() => this.dropExpired(), next + COMMAND_EXPIRY_MS - Date.now());
      this.timer.unref();
    }
  }
}
