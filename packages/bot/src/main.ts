import { Bot } from "grammy";
import { ZteRouterClient } from "@zte-sms/zte-router";
import { SmsForwarder } from "./service.js";
import { telegramClientOptions } from "./telegram-transport.js";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function positiveInteger(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`);
  return value;
}

const token = required("TELEGRAM_TOKEN");
const chat = required("TELEGRAM_CHAT");
const router = new ZteRouterClient({ host: required("ZTE_HOST"), password: required("ZTE_PASS") });
const interval = positiveInteger("POLL_INTERVAL_MS", 30_000);
const telegramPollingEnabled = process.env.TELEGRAM_POLLING_ENABLED !== "false";
const bot = new Bot(token, telegramClientOptions(process.env.TELEGRAM_SOCKS5_PROXY));
const forwarder = new SmsForwarder(
  router,
  {
    async send(message) {
      const timestamp = message.receivedAt ? `\nReceived: ${message.receivedAt}` : "";
      await bot.api.sendMessage(chat, `SMS from ${message.sender}:${timestamp}\n\n${message.content}`);
    },
  },
  process.env.DELIVERED_SMS_FILE ?? "./data/delivered-sms.json",
);

let pollRequested = false;
async function check(): Promise<void> {
  if (pollRequested) return;
  pollRequested = true;
  try {
    await forwarder.check();
  } finally {
    pollRequested = false;
  }
}

if (telegramPollingEnabled) {
  bot.command("check", async (ctx) => {
    try {
      await check();
      await ctx.reply("SMS check complete.");
    } catch (error) {
      console.error("Forced SMS check failed:", error instanceof Error ? error.message : "unknown error");
      await ctx.reply("SMS check failed. See service logs.");
    }
  });
}

await router.login();
try {
  await bot.api.sendMessage(chat, "🤖 SMS-агент запущен.");
} catch (error) {
  console.error("Startup notification failed:", error instanceof Error ? error.message : "unknown error");
}
if (telegramPollingEnabled) {
  void bot.start().catch((error: unknown) => console.error("Telegram polling failed:", error instanceof Error ? error.message : "unknown error"));
}
void check().catch((error: unknown) => console.error("SMS check failed:", error instanceof Error ? error.message : "unknown error"));
const timer = setInterval(() => {
  void check().catch((error: unknown) => console.error("SMS check failed:", error instanceof Error ? error.message : "unknown error"));
}, interval);

let shuttingDown = false;
async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(timer);
  try {
    await bot.api.sendMessage(chat, "👋 SMS-агент выключается.");
  } catch (error) {
    console.error("Shutdown notification failed:", error instanceof Error ? error.message : "unknown error");
  }
  if (telegramPollingEnabled) bot.stop();
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void shutdown());
}
