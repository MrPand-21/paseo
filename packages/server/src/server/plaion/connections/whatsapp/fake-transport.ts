import type { IncomingMessage, StartTransport } from "./transport.js";

/**
 * Plaion fork: a stand-in for WhatsApp, for tests that need a linked host without reaching
 * WhatsApp's servers. The daemon uses it only when `PLAION_WHATSAPP_FAKE=1`. Linking succeeds at
 * once, then a short scripted exchange arrives, so there is activity to show.
 */

// 555-01xx numbers are set aside for fiction.
export const FAKE_ME = { phone: "15555550100@s.whatsapp.net", lid: null };
const STRANGER = "15555550199@s.whatsapp.net";

const SCRIPT: Pick<IncomingMessage, "chat" | "senders" | "fromMe" | "text">[] = [
  { chat: FAKE_ME.phone, senders: [FAKE_ME.phone], fromMe: true, text: "agents" },
  { chat: STRANGER, senders: [STRANGER], fromMe: false, text: "hello" },
  { chat: STRANGER, senders: [STRANGER], fromMe: false, text: "anyone there?" },
  { chat: FAKE_ME.phone, senders: [FAKE_ME.phone], fromMe: true, text: "updates" },
];

export const startFakeTransport: StartTransport = async ({ onEvent }) => {
  let sent = 0;
  const timer = setTimeout(() => {
    onEvent({ type: "open", me: FAKE_ME });
    SCRIPT.forEach((message, index) => {
      onEvent({
        type: "message",
        message: { ...message, id: `fake-in-${index}`, timestamp: Math.floor(Date.now() / 1000) },
      });
    });
  }, 0);
  return {
    send: async () => `fake-out-${(sent += 1)}`,
    logout: async () => clearTimeout(timer),
    stop: () => clearTimeout(timer),
  };
};
