import {
  Browsers,
  DisconnectReason,
  jidNormalizedUser,
  makeWASocket,
  // Not a React hook; the alias keeps the hooks lint rule from reading it as one.
  useMultiFileAuthState as openAuthState,
  type WAMessage,
} from "baileys";
import type { Logger } from "pino";

/**
 * Plaion fork: the WhatsApp side of the bridge. The host links as a companion device, the way
 * WhatsApp Web does, so it needs no public address and no vendor account.
 */

export interface WhatsAppIdentity {
  /** The linked number's address, `<digits>@s.whatsapp.net`. */
  phone: string;
  /** WhatsApp's private id for the same account, which some chats use in place of the number. */
  lid: string | null;
}

export interface IncomingMessage {
  id: string;
  chat: string;
  /** Every address WhatsApp gave for the other side of the chat. */
  senders: string[];
  fromMe: boolean;
  text: string;
  /** Seconds since the epoch. */
  timestamp: number;
}

export type TransportEvent =
  | { type: "qr"; qr: string }
  | { type: "open"; me: WhatsAppIdentity }
  | { type: "closed"; loggedOut: boolean; reason: string }
  | { type: "message"; message: IncomingMessage };

export interface WhatsAppTransport {
  /** Resolves to the sent message's id, so the bridge can tell its own echo from a new message. */
  send(chat: string, text: string): Promise<string | undefined>;
  logout(): Promise<void>;
  stop(): void;
}

export type StartTransport = (input: {
  authDir: string;
  logger: Logger;
  onEvent: (event: TransportEvent) => void;
}) => Promise<WhatsAppTransport>;

const RECONNECT_DELAY_MS = 3000;

function statusCodeOf(error: unknown): number | undefined {
  const output = (error as { output?: { statusCode?: number } } | undefined)?.output;
  return output?.statusCode;
}

function textOf(message: WAMessage): string | null {
  const content = message.message?.ephemeralMessage?.message ?? message.message;
  return content?.conversation ?? content?.extendedTextMessage?.text ?? null;
}

function isDirectChat(jid: string): boolean {
  return jid.endsWith("@s.whatsapp.net") || jid.endsWith("@lid");
}

export function toIncomingMessage(message: WAMessage): IncomingMessage | null {
  const { key } = message;
  const chat = key.remoteJid;
  const text = textOf(message);
  if (!chat || !key.id || !text || !isDirectChat(chat)) return null;
  const senders = [chat, key.remoteJidAlt]
    .filter((jid): jid is string => typeof jid === "string" && jid.length > 0)
    .map((jid) => jidNormalizedUser(jid));
  return {
    id: key.id,
    chat,
    senders,
    fromMe: key.fromMe === true,
    text,
    timestamp: Number(message.messageTimestamp ?? 0),
  };
}

export const startBaileysTransport: StartTransport = async ({ authDir, logger, onEvent }) => {
  const { state, saveCreds } = await openAuthState(authDir);
  const quiet = logger.child({ module: "whatsapp" }, { level: "warn" });
  let stopped = false;
  let socket: ReturnType<typeof makeWASocket>;
  let retry: ReturnType<typeof setTimeout> | null = null;

  const connect = () => {
    socket = makeWASocket({
      auth: state,
      logger: quiet,
      browser: Browsers.macOS("Desktop"),
      markOnlineOnConnect: false,
      syncFullHistory: false,
    });
    socket.ev.on("creds.update", saveCreds);
    socket.ev.on("connection.update", (update) => {
      if (update.qr) onEvent({ type: "qr", qr: update.qr });
      if (update.connection === "open") {
        const user = socket.user;
        onEvent({
          type: "open",
          me: {
            phone: jidNormalizedUser(user?.id),
            lid: user?.lid ? jidNormalizedUser(user.lid) : null,
          },
        });
      }
      if (update.connection !== "close" || stopped) return;
      const code = statusCodeOf(update.lastDisconnect?.error);
      if (code === DisconnectReason.loggedOut) {
        stopped = true;
        onEvent({ type: "closed", loggedOut: true, reason: "This device was unlinked" });
        return;
      }
      // An unscanned code runs out; WhatsApp then closes the socket for good.
      if (!state.creds.registered && !state.creds.me && code !== DisconnectReason.restartRequired) {
        stopped = true;
        onEvent({ type: "closed", loggedOut: false, reason: "The code was not scanned in time" });
        return;
      }
      retry = setTimeout(
        connect,
        code === DisconnectReason.restartRequired ? 0 : RECONNECT_DELAY_MS,
      );
    });
    socket.ev.on("messages.upsert", ({ messages }) => {
      for (const raw of messages) {
        const message = toIncomingMessage(raw);
        if (message) onEvent({ type: "message", message });
      }
    });
  };
  connect();

  const stop = () => {
    stopped = true;
    if (retry) clearTimeout(retry);
    socket.end(undefined);
  };

  return {
    async send(chat, text) {
      const sent = await socket.sendMessage(chat, { text });
      return sent?.key.id ?? undefined;
    },
    async logout() {
      stopped = true;
      if (retry) clearTimeout(retry);
      await socket.logout().catch(() => socket.end(undefined));
    },
    stop,
  };
};
