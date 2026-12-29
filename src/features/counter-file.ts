// The small JSON file in which a device's Eve counters (times opened, total
// consumption, last reset) outlive a restart.
import fs from 'node:fs';

import type { Log } from '../log.js';

export class CounterFile {
  private pending: string | null = null;
  private writing = false;

  /** `what` names the counter in log messages. */
  constructor(
    private readonly file: string,
    private readonly what: string,
    private readonly log: Log,
  ) {}

  /**
   * Reads the file and hands over a lookup of the numbers in it. A file that is
   * missing, or was cut short by a power failure, has none: the caller's
   * default is used, and history goes on.
   */
  read(callback: (counter: (key: string, fallback: number) => number) => void): void {
    fs.readFile(this.file, 'utf8', (err, data) => {
      let saved: Record<string, unknown> = {};
      if (err) {
        (this.log as { debug?: (message: string) => void }).debug?.(`No data loaded for ${this.what}`);
      } else {
        try {
          saved = Object(JSON.parse(data)) as Record<string, unknown>;
        } catch {
          this.log.warn(`The file with the saved ${this.what} is damaged - starting again from 0: ${this.file}`);
        }
      }
      callback((key, fallback) => (Number.isFinite(saved[key]) ? (saved[key] as number) : fallback));
    });
  }

  /**
   * Saves the counters. The file is replaced as a whole, so that an
   * interruption leaves the old one instead of half of the new one. Counters
   * that change while a write is in progress are written after it.
   */
  write(counters: Record<string, unknown>): void {
    this.pending = JSON.stringify(counters);
    if (!this.writing) {
      this.writing = true;
      void this.flush();
    }
  }

  private async flush(): Promise<void> {
    const temporary = `${this.file}.tmp`;
    try {
      while (this.pending !== null) {
        const text = this.pending;
        this.pending = null;
        await fs.promises.writeFile(temporary, text, 'utf8');
        await fs.promises.rename(temporary, this.file);
      }
    } catch {
      this.log(`Error: cannot write file to save ${this.what}`);
    }
    this.writing = false;
  }
}
