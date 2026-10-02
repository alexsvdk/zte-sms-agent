import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SmsForwarder } from "../dist/service.js";

const sms = { id: "7", sender: "sender", content: "text", receivedAt: "" };

test("forwards before deleting and persists delivery to prevent duplicates after restart", async () => {
  const dir = await mkdtemp(join(tmpdir(), "sms-forwarder-"));
  const statePath = join(dir, "state.json");
  const actions = [];
  const router = { async readUnreadSms() { return [sms]; }, async deleteSms(ids) { actions.push(["delete", ...ids]); } };
  const delivery = { async send(message) { actions.push(["send", message.id]); } };
  try {
    await new SmsForwarder(router, delivery, statePath).check();
    assert.deepEqual(actions, [["send", "7"], ["delete", "7"]]);
    assert.deepEqual(JSON.parse(await readFile(statePath, "utf8")), ["7"]);
    actions.length = 0;
    await new SmsForwarder(router, delivery, statePath).check();
    assert.deepEqual(actions, [["delete", "7"]]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("does not delete when Telegram delivery fails", async () => {
  const actions = [];
  const router = { async readUnreadSms() { return [sms]; }, async deleteSms() { actions.push("delete"); } };
  const delivery = { async send() { actions.push("send"); throw new Error("Telegram unavailable"); } };
  const dir = await mkdtemp(join(tmpdir(), "sms-forwarder-"));
  try {
    await assert.rejects(new SmsForwarder(router, delivery, join(dir, "state.json")).check(), /Telegram unavailable/);
    assert.deepEqual(actions, ["send"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
