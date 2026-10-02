import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { SmsMessage } from "@zte-sms/zte-router";

export interface Router {
  readUnreadSms(): Promise<SmsMessage[]>;
  deleteSms(ids: string[]): Promise<void>;
}

export interface SmsDelivery {
  send(message: SmsMessage): Promise<void>;
}

export class SmsForwarder {
  private readonly delivered = new Set<string>();
  private initialized = false;
  private busy = false;

  constructor(
    private readonly router: Router,
    private readonly delivery: SmsDelivery,
    private readonly statePath: string,
  ) {}

  private async initialize(): Promise<void> {
    if (this.initialized) return;
    try {
      const stored = JSON.parse(await readFile(this.statePath, "utf8")) as unknown;
      if (Array.isArray(stored)) for (const id of stored) this.delivered.add(String(id));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    this.initialized = true;
  }

  private async saveState(): Promise<void> {
    await mkdir(dirname(this.statePath), { recursive: true });
    const temporary = `${this.statePath}.tmp`;
    await writeFile(temporary, JSON.stringify([...this.delivered]), { mode: 0o600 });
    await rename(temporary, this.statePath);
  }

  async check(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.initialize();
      const messages = await this.router.readUnreadSms();
      let forwarded = 0;
      for (const message of messages) {
        if (!this.delivered.has(message.id)) {
          await this.delivery.send(message);
          this.delivered.add(message.id);
          await this.saveState();
          forwarded += 1;
        }
        await this.router.deleteSms([message.id]);
      }
      console.info(`[sms] Check complete: ${messages.length} unread, ${forwarded} forwarded, ${messages.length} removed from router.`);
    } finally {
      this.busy = false;
    }
  }
}
