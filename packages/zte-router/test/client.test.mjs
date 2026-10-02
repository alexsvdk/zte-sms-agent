import http from "node:http";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { decodeSmsContent, ZteRouterClient } from "../dist/index.js";

test("decodes UTF-16 hex and strips a leading BOM", () => {
  assert.equal(decodeSmsContent("FEFF041F04400438043204350442"), "Привет");
});

test("rejects malformed SMS hex", () => {
  assert.throws(() => decodeSmsContent("041x"), /not UTF-16 hex/);
});

test("logs in, fetches unread SMS and submits protected delete", async () => {
  const calls = [];
  const responses = [
    { result: "0" },
    { Language: "ru", cr_version: "", wa_inner_version: "version" },
    { sms_cmd_status_result: "3" },
    { loginfo: "ok" },
    { messages: [{ id: "12", number: "Bank", content: "00410042", tag: "1" }, { id: "13", number: "partial", content: "0043", tag: "1", received_all_concat_sms: "0" }] },
    { RD: "challenge" },
    { result: "success" },
    { sms_cmd_status_result: "3" },
  ];
  const fakeFetch = async (url, init = {}) => {
    calls.push({ url: new URL(url), init });
    return new Response(JSON.stringify(responses.shift()), { status: 200 });
  };
  const client = new ZteRouterClient({ host: "192.168.0.1", password: "secret" }, fakeFetch);
  await client.login();
  assert.deepEqual(await client.readUnreadSms(), [{ id: "12", sender: "Bank", content: "AB", receivedAt: "" }]);
  await client.deleteSms(["12"]);
  const loginBody = new URLSearchParams(calls[0].init.body);
  assert.equal(loginBody.get("password"), Buffer.from("secret").toString("base64"));
  const deleteBody = new URLSearchParams(calls[6].init.body);
  assert.equal(deleteBody.get("msg_id"), "12;");
  assert.equal(deleteBody.get("notCallback"), "true");
  const md5 = (value) => createHash("md5").update(value).digest("hex");
  assert.equal(deleteBody.get("AD"), md5(md5("version") + "challenge"));
  assert.equal(calls[7].url.searchParams.get("sms_cmd"), "6");
});


test("re-authenticates after the router session expires", async () => {
  const calls = [];
  const responses = [
    { result: "0" }, { cr_version: "", wa_inner_version: "version" }, { sms_cmd_status_result: "3" },
    { loginfo: "" },
    { result: "0" }, { cr_version: "", wa_inner_version: "version" }, { sms_cmd_status_result: "3" },
    { messages: [] },
  ];
  const fakeFetch = async (url, init = {}) => {
    calls.push({ url: new URL(url), init });
    return new Response(JSON.stringify(responses.shift()), { status: 200 });
  };
  const client = new ZteRouterClient({ host: "192.168.0.1", password: "secret" }, fakeFetch);
  await client.login();
  assert.deepEqual(await client.readUnreadSms(), []);
  assert.equal(calls.filter(({ init }) => init.method === "POST").length, 2);
});


test("accepts the router's LF-terminated malformed HTTP headers", async () => {
  const responses = [
    { result: "0" },
    { cr_version: "", wa_inner_version: "version" },
    { sms_cmd_status_result: "3" },
  ];
  const server = http.createServer((request, response) => {
    if (request.method === "POST") {
      assert.equal(request.headers["transfer-encoding"], undefined);
      assert.equal(Number(request.headers["content-length"]), Buffer.byteLength("isTest=false&goformId=LOGIN&password=c2VjcmV0"));
    }
    const body = JSON.stringify(responses.shift());
    response.socket.write(
      `HTTP/1.1 200 OK\r\nContent-Type: text/html\n\r\n${body}`,
    );
    response.socket.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    const client = new ZteRouterClient({ host: `127.0.0.1:${address.port}`, password: "secret" });
    await client.login();
    assert.equal(responses.length, 0);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
