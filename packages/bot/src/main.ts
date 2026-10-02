import { Bot, GrammyError, HttpError } from "grammy";
import { ZteRouterClient } from "@zte-sms/zte-router";
import { SmsForwarder } from "./service.js";
import { telegramClientOptions } from "./telegram-transport.js";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function logTelegramError(context: string, error: unknown): void {
  if (error instanceof GrammyError) {
    console.error(`[telegram] ${context} failed: ${error.method} returned ${error.error_code}: ${error.description}`);
    return;
  }
  if (error instanceof HttpError) {
    const cause = error.error;
    const details = cause instanceof Error
      ? `${cause.name}${"code" in cause ? ` (${String(cause.code)})` : ""}`
      : "unknown network error";
    console.error(`[telegram] ${context} failed: HTTP/network request error (${details})`);
    return;
  }
  console.error(`[telegram] ${context} failed:`, error);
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
const proxyUrl = process.env.TELEGRAM_PROXY ?? process.env.TELEGRAM_SOCKS5_PROXY;
const bot = new Bot(token, telegramClientOptions(proxyUrl));
const forwarder = new SmsForwarder(
  router,
  {
    async send(message) {
      const timestamp = message.receivedAt ? `\nReceived: ${message.receivedAt}` : "";
      try {
        await bot.api.sendMessage(chat, `SMS from ${message.sender}:${timestamp}\n\n${message.content}`);
      } catch (error) {
        logTelegramError("SMS delivery", error);
        throw error;
      }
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
    console.info("[telegram] Manual SMS check requested.");
    try {
      await check();
      await ctx.reply("SMS check complete.");
    } catch (error) {
      console.error("[sms] Manual SMS check failed:", error);
      await ctx.reply("SMS check failed. See service logs.");
    }
  });
}

console.info("[startup] Checking Telegram API and chat configuration.");
try {
  const me = await bot.api.getMe();
  await bot.api.getChat(chat);
  console.info(`[startup] Telegram API ready (bot @${me.username ?? me.id}); chat is accessible.`);
} catch (error) {
  logTelegramError("Startup diagnostics", error);
  throw new Error("Telegram startup check failed; router connection was not attempted.");
}

console.info(`[startup] Connecting to ZTE router at ${process.env.ZTE_HOST}.`);
await router.login();
console.info("[startup] ZTE router connected and SMS service ready.");
console.info(`[startup] SMS polling interval: ${interval} ms. Telegram command polling: ${telegramPollingEnabled ? "enabled" : "disabled"}.`);
try {
  await bot.api.sendMessage(chat, "🤖 SMS-агент запущен.");
  console.info("[telegram] Startup notification sent successfully.");
} catch (error) {
  logTelegramError("Startup notification", error);
}
if (telegramPollingEnabled) {
  console.info("[telegram] Starting bot update polling.");
  void bot.start().catch((error: unknown) => logTelegramError("Bot update polling", error));
}
console.info("[sms] Starting initial SMS check.");
void check().catch((error: unknown) => console.error("[sms] SMS check failed:", error));
const timer = setInterval(() => {
  void check().catch((error: unknown) => console.error("[sms] SMS check failed:", error));
}, interval);

let shuttingDown = false;
async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(timer);
  try {
    await bot.api.sendMessage(chat, "👋 SMS-агент выключается.");
  } catch (error) {
    logTelegramError("Shutdown notification", error);
  }
  if (telegramPollingEnabled) bot.stop();
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void shutdown());
}
