import { Bot } from "grammy";

const token = process.env.TELEGRAM_TOKEN;
if (!token) {
  throw new Error("TELEGRAM_TOKEN is required");
}

const bot = new Bot(token);

// TODO: wire router polling, Telegram delivery, and the force-check command.
await bot.start();
