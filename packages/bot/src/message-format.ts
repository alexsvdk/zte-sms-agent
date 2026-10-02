import type { SmsMessage } from "@zte-sms/zte-router";

export function formatSmsMessage(message: SmsMessage): string {
  const date = message.receivedAt.match(/^(\d{1,2}),(\d{1,2}),(\d{1,2}),(\d{1,2}),(\d{1,2})/);
  const timestamp = date
    ? `${date[3].padStart(2, "0")}.${date[2].padStart(2, "0")} ${date[4].padStart(2, "0")}:${date[5].padStart(2, "0")}`
    : "";
  const heading = [message.sender, timestamp].filter(Boolean).join(" ");
  return `${heading}\n\n${message.content}`;
}
