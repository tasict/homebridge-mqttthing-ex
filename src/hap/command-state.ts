// What HomeKit asked for, against what the device is known to have.
//
// A value set in HomeKit is kept in the device's state at once, before the
// command has reached the broker. If the command turns out not to have been
// sent, the state has to go back to what it was, or the Home app would go on
// showing something that never happened.
import type { Command } from '../mqtt/outbox.js';

/** A property with commands whose fate is not known yet. */
interface Pending {
  /** The value without any of these commands. */
  value: unknown;
  known: boolean;
  /** Commands on their way, oldest first, and the value each of them sets. */
  commands: Array<{ id: object; value: unknown }>;
  /** Set again since, but not yet part of a command. */
  open: boolean;
}

export class CommandState {
  /** Properties with a value that was reported or commanded, not just assumed. */
  private readonly known = new Set<string>();
  private readonly pending = new Map<string, Pending>();

  /** True while dropped commands are being taken back, which must not cause new ones. */
  undoing = false;

  constructor(
    private readonly state: Record<string, unknown>,
    private readonly onUndone: (properties: string[]) => void,
  ) {}

  isKnown(property: string): boolean {
    return this.known.has(property);
  }

  /** Sets a property for a command that is about to be made. */
  set(property: string, value: unknown): void {
    const pending = this.pending.get(property);
    if (pending) {
      pending.open = true;
    } else {
      this.pending.set(property, {
        value: this.state[property],
        known: this.known.has(property),
        commands: [],
        open: true,
      });
    }
    this.known.add(property);
    this.state[property] = value;
  }

  /** Sets a property that has no command of its own but follows from `source`. */
  follow(property: string, value: unknown, source: string): void {
    const cause = this.pending.get(source);
    this.set(property, value);
    if (!cause) {
      this.settle(property);
    } else if (!cause.open) {
      this.close(property, cause.commands[cause.commands.length - 1].id);
    }
  }

  /** The property's present value stands, whatever becomes of earlier commands. */
  settle(property: string): void {
    this.pending.delete(property);
    this.known.add(property);
  }

  /** Nothing is published for what was set last, as it changes nothing. */
  unchanged(): void {
    for (const [property, pending] of this.pending) {
      pending.open = false;
      this.forgetIfDone(property, pending);
    }
  }

  /** Runs the handler of a message from the device, which overrides earlier commands. */
  receive(property: string, handler: () => void): void {
    if (this.pending.size === 0) {
      handler();
      return;
    }
    const before = { ...this.state };
    const earlier = [...this.pending].map(([key, { commands }]) => ({ key, latest: commands[commands.length - 1] }));
    handler();
    for (const { key, latest } of earlier) {
      const commands = this.pending.get(key)?.commands;
      const isNew = commands && commands[commands.length - 1] !== latest;
      if (!isNew && (key === property || this.state[key] !== before[key])) {
        this.pending.delete(key);
      }
    }
  }

  /**
   * The command that carries `property` or, without one, everything that was
   * set and is not part of a command yet: one message can carry several
   * properties, such as hue, saturation and brightness.
   */
  makeCommand(property: string | null, issuedAt = Date.now(), onDropped?: () => void): Command {
    const id = {};
    for (const [key, pending] of this.pending) {
      if (pending.open && (property === null || property === key)) {
        this.close(key, id);
      }
    }
    return {
      issuedAt,
      onDelivered: () => this.delivered(id),
      onDropped: () => {
        onDropped?.();
        // It may have failed while HomeKit's write is still being handled,
        // which stores the new value at its end.
        setImmediate(() => this.undo(id));
      },
    };
  }

  private close(property: string, id: object): void {
    const pending = this.pending.get(property)!;
    pending.commands.push({ id, value: this.state[property] });
    pending.open = false;
  }

  private delivered(id: object): void {
    for (const [property, pending] of this.pending) {
      const index = pending.commands.findIndex((command) => command.id === id);
      if (index >= 0) {
        pending.value = pending.commands[index].value;
        pending.known = true;
        pending.commands.splice(0, index + 1); // earlier ones no longer matter
        this.forgetIfDone(property, pending);
      }
    }
  }

  private undo(id: object): void {
    const undone: string[] = [];
    for (const [property, pending] of this.pending) {
      const index = pending.commands.findIndex((command) => command.id === id);
      if (index < 0) {
        continue;
      }
      pending.commands.splice(index, 1);
      if (index === pending.commands.length && !pending.open) {
        const previous = pending.commands[index - 1];
        this.state[property] = previous ? previous.value : pending.value;
        if (!previous && !pending.known) {
          this.known.delete(property);
        }
        undone.push(property);
      }
      this.forgetIfDone(property, pending);
    }
    if (undone.length > 0) {
      this.undoing = true;
      try {
        this.onUndone(undone);
      } finally {
        this.undoing = false;
      }
    }
  }

  private forgetIfDone(property: string, pending: Pending): void {
    if (pending.commands.length === 0 && !pending.open) {
      this.pending.delete(property);
    }
  }
}
