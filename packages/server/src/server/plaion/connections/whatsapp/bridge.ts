import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import QRCode from "qrcode";
import type { Logger } from "pino";
import type {
  PlaionConnection,
  PlaionConnectionPickedAgent,
} from "@getpaseo/protocol/plaion/connections";
import { ActivityStore, type ActivityEvent, type ActivityKind } from "./activity.js";
import { DEFAULT_UPDATES_MINUTES, WhatsAppChat, type AgentEvent, type AgentPort } from "./chat.js";
import { hasLink } from "./link-files.js";
import type {
  IncomingMessage,
  StartTransport,
  TransportEvent,
  WhatsAppIdentity,
  WhatsAppTransport,
} from "./transport.js";

/**
 * Plaion fork: one host's WhatsApp link. It owns the link's state, decides who may talk to the
 * agents, and passes allowed messages to the chat.
 */

export type WhatsAppState = Omit<PlaionConnection, "id" | "type" | "label">;

export interface WhatsAppBridgeOptions {
  /** Holds the link's keys (`auth/`), its settings (`config.json`) and `activity.json`. */
  dir: string;
  logger: Logger;
  startTransport: StartTransport;
  renderQr?: (qr: string) => Promise<string>;
  now?: () => number;
}

// Every reply starts with this invisible mark, so the bridge never reads its own words as a
// message when WhatsApp echoes them back in the owner's chat with themselves.
const REPLY_MARK = "\u200B";
const MIN_NUMBER_DIGITS = 6;
const CLOCK_SLACK_SECONDS = 10;
const TICK_MS = 60_000;
const MAX_UPDATES_MINUTES = 24 * 60;
const MAX_SENT_CHARS = 4000;
const PHONE_SUFFIX = "@s.whatsapp.net";

export function digitsOf(value: string): string {
  return value.split("@")[0]?.split(":")[0]?.replace(/\D/g, "") ?? "";
}

export function normalizeAllowed(numbers: readonly string[]): string[] {
  const digits = numbers.map(digitsOf).filter((number) => number.length >= MIN_NUMBER_DIGITS);
  return [...new Set(digits)];
}

/** The owner's chat with themselves always counts; anyone else must be on the list. */
export function isAllowedSender(
  message: Pick<IncomingMessage, "senders" | "fromMe">,
  me: WhatsAppIdentity,
  allowed: readonly string[],
): boolean {
  if (message.fromMe) {
    return message.senders.some((jid) => jid === me.phone || (me.lid !== null && jid === me.lid));
  }
  return message.senders.some(
    (jid) => jid.endsWith(PHONE_SUFFIX) && allowed.includes(digitsOf(jid)),
  );
}

export class WhatsAppBridge {
  private status: PlaionConnection["status"] = "not_linked";
  private detail: string | undefined;
  private qr: string | undefined;
  private allowed: string[] = [];
  private me: WhatsAppIdentity | null = null;
  private transport: WhatsAppTransport | null = null;
  private chat: WhatsAppChat | null = null;
  private connectedAt = 0;
  private updatesMinutes = DEFAULT_UPDATES_MINUTES;
  private ticker: ReturnType<typeof setInterval> | null = null;
  /** False from the moment the link drops until WhatsApp takes it back. */
  private online = false;
  /** The number behind each chat that is not the owner's own. Some chats go by a private id. */
  private readonly chatNumbers = new Map<string, string>();
  private readonly activity: ActivityStore;

  constructor(private readonly options: WhatsAppBridgeOptions) {
    this.activity = new ActivityStore({
      file: path.join(options.dir, "activity.json"),
      now: options.now,
      onSaveError: (err) => {
        options.logger.warn({ err }, "WhatsApp bridge could not save its activity");
      },
    });
  }

  attachAgents(agents: AgentPort): void {
    this.chat = new WhatsAppChat(agents, (chat, text, kind) => this.send(chat, text, kind), {
      updatesMinutes: this.updatesMinutes,
      now: this.options.now,
      onDeed: (kind, agentTitle) => this.activity.record({ kind, agentTitle, trusted: true }),
      onUpdatesChange: (minutes) => {
        this.updatesMinutes = minutes;
        this.saveConfig().catch((err: unknown) => {
          this.options.logger.warn({ err }, "WhatsApp bridge could not save its settings");
        });
      },
    });
    this.ticker = setInterval(() => {
      if (this.status !== "linked") return;
      this.chat?.tick().catch((err: unknown) => {
        this.options.logger.warn({ err }, "WhatsApp bridge could not send its updates");
      });
    }, TICK_MS);
    this.ticker.unref?.();
  }

  onAgentEvent(event: AgentEvent): void {
    if (this.status !== "linked") return;
    this.chat?.handleAgentEvent(event).catch((err: unknown) => {
      this.options.logger.warn({ err }, "WhatsApp bridge could not report an agent event");
    });
  }

  readState(): WhatsAppState {
    return {
      status: this.status,
      ...(this.detail ? { detail: this.detail } : {}),
      ...(this.qr ? { qr: this.qr } : {}),
      allowed: this.allowed,
      ...(this.status === "linked" && this.me
        ? {
            stats: {
              ...this.activity.stats(),
              number: digitsOf(this.me.phone),
              online: this.online,
            },
            updatesMinutes: this.updatesMinutes,
            picked: this.pickedAgents(),
          }
        : {}),
    };
  }

  /** Newest first. */
  readActivity(): ActivityEvent[] {
    return this.activity.recent();
  }

  /** Resolves once the activity recorded so far is on disk. */
  flushActivity(): Promise<void> {
    return this.activity.flush();
  }

  /** Reconnects a link made earlier. A host that was never linked stays as it is. */
  async start(): Promise<void> {
    await this.readConfig();
    await this.activity.load();
    this.chat?.setUpdatesMinutes(this.updatesMinutes);
    if (await hasLink(this.authDir)) await this.connect();
  }

  async link(): Promise<void> {
    if (this.transport) return;
    await this.connect();
  }

  async unlink(): Promise<void> {
    const transport = this.transport;
    this.transport = null;
    if (this.status === "linked") await transport?.logout();
    else transport?.stop();
    await this.forget(undefined);
  }

  async setAllowed(numbers: readonly string[]): Promise<void> {
    this.allowed = normalizeAllowed(numbers);
    await this.saveConfig();
  }

  async setUpdatesMinutes(minutes: number): Promise<void> {
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_UPDATES_MINUTES) {
      throw new Error("Updates take a whole number of minutes, up to a day");
    }
    this.updatesMinutes = minutes;
    this.chat?.setUpdatesMinutes(minutes);
    await this.saveConfig();
  }

  /** Sends what the owner wrote in the app: to their own chat, or to an allowed number. */
  async sendFromApp(text: string, to?: string): Promise<void> {
    const body = text.trim();
    if (!body) throw new Error("Write a message first");
    if (body.length > MAX_SENT_CHARS) throw new Error("The message is too long");
    if (this.status !== "linked" || !this.me) throw new Error("WhatsApp is not linked");
    if (!this.online || !this.transport) throw new Error("WhatsApp is reconnecting");
    const number = to === undefined ? null : digitsOf(to);
    if (number !== null && !this.allowed.includes(number)) {
      throw new Error("This number is not on the allowed list");
    }
    const chat = number === null ? this.me.phone : `${number}${PHONE_SUFFIX}`;
    await this.transport.send(chat, `${REPLY_MARK}${body}`);
    this.activity.record({ kind: "message_out", text: body, trusted: true });
  }

  dispose(): void {
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
    this.transport?.stop();
    this.transport = null;
  }

  private get authDir(): string {
    return path.join(this.options.dir, "auth");
  }

  private get configPath(): string {
    return path.join(this.options.dir, "config.json");
  }

  private async readConfig(): Promise<void> {
    try {
      const parsed = JSON.parse(await readFile(this.configPath, "utf8")) as {
        allowed?: unknown;
        updatesMinutes?: unknown;
      };
      if (Array.isArray(parsed.allowed))
        this.allowed = normalizeAllowed(parsed.allowed.map(String));
      if (typeof parsed.updatesMinutes === "number" && parsed.updatesMinutes >= 0) {
        this.updatesMinutes = parsed.updatesMinutes;
      }
    } catch {
      // No settings saved yet.
    }
  }

  private async saveConfig(): Promise<void> {
    await mkdir(this.options.dir, { recursive: true });
    await writeFile(
      this.configPath,
      JSON.stringify({ allowed: this.allowed, updatesMinutes: this.updatesMinutes }, null, 2),
    );
  }

  private async connect(): Promise<void> {
    this.status = "linking";
    this.detail = undefined;
    this.qr = undefined;
    try {
      await mkdir(this.authDir, { recursive: true });
      this.transport = await this.options.startTransport({
        authDir: this.authDir,
        logger: this.options.logger,
        onEvent: (event) => {
          this.onTransportEvent(event).catch((err: unknown) => {
            this.options.logger.warn({ err }, "WhatsApp bridge could not handle an event");
          });
        },
      });
    } catch (err) {
      this.transport = null;
      this.status = "error";
      this.detail = err instanceof Error ? err.message : String(err);
    }
  }

  private async forget(detail: string | undefined): Promise<void> {
    this.status = "not_linked";
    this.detail = detail;
    this.qr = undefined;
    this.me = null;
    this.online = false;
    this.chatNumbers.clear();
    this.activity.clear();
    await rm(this.authDir, { recursive: true, force: true });
  }

  private async onTransportEvent(event: TransportEvent): Promise<void> {
    switch (event.type) {
      case "qr": {
        const render = this.options.renderQr ?? ((qr) => QRCode.toDataURL(qr, { margin: 1 }));
        this.qr = await render(event.qr);
        this.status = "linking";
        return;
      }
      case "open":
        this.me = event.me;
        this.online = true;
        this.activity.markLinked();
        this.status = "linked";
        this.qr = undefined;
        this.detail = `+${digitsOf(event.me.phone)}`;
        // The owner's chat with themselves hears about agents before it has written anything.
        this.chat?.addChat(event.me.phone);
        this.connectedAt = this.nowSeconds();
        return;
      case "reconnecting":
        this.online = false;
        return;
      case "closed":
        this.transport = null;
        await this.forget(event.reason);
        return;
      case "message":
        await this.onMessage(event.message);
    }
  }

  private async onMessage(message: IncomingMessage): Promise<void> {
    if (!this.me || !this.chat) return;
    if (message.text.startsWith(REPLY_MARK)) return;
    // WhatsApp replays recent history after a reconnect.
    if (message.timestamp < this.connectedAt - CLOCK_SLACK_SECONDS) return;
    if (!isAllowedSender(message, this.me, this.allowed)) {
      // No number is logged: the account's other chats are none of the log's business.
      this.options.logger.debug("WhatsApp bridge ignored a sender that is not allowed");
      // What the owner writes to other people is not a sender to ignore.
      if (!message.fromMe) this.activity.record({ kind: "sender_ignored", trusted: false });
      return;
    }
    if (!message.fromMe) {
      const phone = message.senders.find((jid) => jid.endsWith(PHONE_SUFFIX));
      if (phone) this.chatNumbers.set(message.chat, digitsOf(phone));
    }
    this.activity.record({ kind: "message_in", text: message.text, trusted: true });
    await this.chat.handleMessage(message.chat, message.text);
  }

  private async send(chat: string, text: string, kind: ActivityKind = "reply_out"): Promise<void> {
    if (!this.transport) return;
    await this.transport.send(chat, `${REPLY_MARK}${text}`);
    this.activity.record({ kind, text, trusted: this.isTrustedChat(chat) });
  }

  private isOwnChat(chat: string): boolean {
    return this.me !== null && (chat === this.me.phone || chat === this.me.lid);
  }

  /** A chat whose number has left the list still hears from the agents; its words are not kept. */
  private isTrustedChat(chat: string): boolean {
    if (this.isOwnChat(chat)) return true;
    const number = this.chatNumbers.get(chat);
    return number !== undefined && this.allowed.includes(number);
  }

  /** The owner's chat can go by two addresses; it is listed once. */
  private pickedAgents(): PlaionConnectionPickedAgent[] {
    const picked = this.chat?.pickedAgents() ?? [];
    const own = picked.filter((one) => this.isOwnChat(one.chat));
    const ownTitle = own.find((one) => one.agentTitle)?.agentTitle;
    const others = picked.flatMap((one) => {
      const number = this.chatNumbers.get(one.chat);
      if (number === undefined || !this.allowed.includes(number)) return [];
      return [{ number, ...(one.agentTitle ? { agentTitle: one.agentTitle } : {}) }];
    });
    return [...(own.length > 0 ? [ownTitle ? { agentTitle: ownTitle } : {}] : []), ...others];
  }

  private nowSeconds(): number {
    return Math.floor((this.options.now?.() ?? Date.now()) / 1000);
  }
}
