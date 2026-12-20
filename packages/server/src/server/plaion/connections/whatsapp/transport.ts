import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import {
  Browsers,
  DisconnectReason,
  jidNormalizedUser,
  makeWASocket,
  migrateAuthState,
  // Not React hooks; the aliases keep the hooks lint rule from reading them as hooks.
  useMultiFileAuthState as openFolderStore,
  useSqliteAuthState as openDatabaseStore,
  type WAMessage,
} from "baileys";
import type { Logger } from "pino";
import { hasLegacyLink, STORE_FILE } from "./link-files.js";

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
  /** The link dropped and is being opened again. `open` follows when it is back. */
  | { type: "reconnecting" }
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

/**
 * Opens the link's keys in one database file. A link made with the older one-file-per-key layout
 * is copied in first and its files removed, so the phone does not have to link again.
 */
export async function openLinkStore(authDir: string) {
  const store = await openDatabaseStore({
    dbPath: path.join(authDir, STORE_FILE),
    driver: "node:sqlite",
  });
  if (await hasLegacyLink(authDir)) {
    const folder = await openFolderStore(authDir);
    await migrateAuthState({ from: folder.state, to: store.state, verify: false });
    await store.saveCreds();
    for (const name of await readdir(authDir)) {
      if (!name.startsWith(STORE_FILE)) await rm(path.join(authDir, name), { recursive: true });
    }
  }
  return store;
}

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
  const store = await openLinkStore(authDir);
  const { state, saveCreds } = store;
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
      // Groups, broadcasts and channels never reach the agents, so their keys are not kept.
      shouldIgnoreJid: (jid) => !isDirectChat(jid),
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
      onEvent({ type: "reconnecting" });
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
    store.close();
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
      store.close();
    },
    stop,
  };
};
