import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import QRCode from "qrcode";
import type { Logger } from "pino";
import type { PlaionConnection } from "@getpaseo/protocol/plaion/connections";
import { WhatsAppChat, type AgentEvent, type AgentPort } from "./chat.js";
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

export type WhatsAppState = Pick<PlaionConnection, "status" | "detail" | "qr" | "allowed">;

export interface WhatsAppBridgeOptions {
  /** Holds the link's keys (`auth/`) and its settings (`config.json`). */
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
    (jid) => jid.endsWith("@s.whatsapp.net") && allowed.includes(digitsOf(jid)),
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

  constructor(private readonly options: WhatsAppBridgeOptions) {}

  attachAgents(agents: AgentPort): void {
    this.chat = new WhatsAppChat(agents, (chat, text) => this.send(chat, text));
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
    };
  }

  /** Reconnects a link made earlier. A host that was never linked stays as it is. */
  async start(): Promise<void> {
    this.allowed = await this.readAllowed();
    const linkedBefore = await access(path.join(this.authDir, "creds.json")).then(
      () => true,
      () => false,
    );
    if (linkedBefore) await this.connect();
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
    await mkdir(this.options.dir, { recursive: true });
    await writeFile(this.configPath, JSON.stringify({ allowed: this.allowed }, null, 2));
  }

  dispose(): void {
    this.transport?.stop();
    this.transport = null;
  }

  private get authDir(): string {
    return path.join(this.options.dir, "auth");
  }

  private get configPath(): string {
    return path.join(this.options.dir, "config.json");
  }

  private async readAllowed(): Promise<string[]> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.configPath, "utf8"));
      const allowed = (parsed as { allowed?: unknown }).allowed;
      return Array.isArray(allowed) ? normalizeAllowed(allowed.map(String)) : [];
    } catch {
      return [];
    }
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
        this.status = "linked";
        this.qr = undefined;
        this.detail = `+${digitsOf(event.me.phone)}`;
        this.connectedAt = this.nowSeconds();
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
      this.options.logger.info(
        { senders: message.senders.map(digitsOf) },
        "WhatsApp bridge ignored a sender that is not allowed",
      );
      return;
    }
    await this.chat.handleMessage(message.chat, message.text);
  }

  private async send(chat: string, text: string): Promise<void> {
    await this.transport?.send(chat, `${REPLY_MARK}${text}`);
  }

  private nowSeconds(): number {
    return Math.floor((this.options.now?.() ?? Date.now()) / 1000);
  }
}
