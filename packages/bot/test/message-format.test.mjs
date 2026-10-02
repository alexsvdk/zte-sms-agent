import test from "node:test";
import assert from "node:assert/strict";
import { formatSmsMessage } from "../dist/message-format.js";

test("formats sender and router date on one heading line", () => {
  assert.equal(formatSmsMessage({
    sender: "MegaFon",
    receivedAt: "25,08,14,03,17,55,+12",
    content: "Hello",
  }), "MegaFon 14.08 03:17\n\nHello");
});

test("omits missing date from heading", () => {
  assert.equal(formatSmsMessage({ sender: "sender", receivedAt: "", content: "text" }), "sender\n\ntext");
});
