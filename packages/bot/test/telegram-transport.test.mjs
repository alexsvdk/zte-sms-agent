import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { createServer as createHttpServer } from "node:http";
import { telegramClientOptions } from "../dist/telegram-transport.js";

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

test("configures supported proxy transports only when requested", () => {
  assert.deepEqual(telegramClientOptions(), {});
  for (const url of [
    "http://proxy.example:8080",
    "https://proxy.example:8443",
    "socks5://127.0.0.1:1080",
    "socks5h://127.0.0.1:1080",
  ]) {
    assert.equal(typeof telegramClientOptions(url).client.fetch, "function");
  }
  assert.throws(() => telegramClientOptions("ftp://proxy.example:21"), /TELEGRAM_PROXY/);
});

test("sends Telegram fetch traffic through the configured SOCKS5 proxy", async () => {
  const target = createHttpServer((_request, response) => response.end("proxied"));
  const targetPort = await listen(target);
  let tunneled = false;
  const proxy = net.createServer((socket) => {
    let phase = 0;
    let buffer = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (phase === 0 && buffer.length >= 2 + buffer[1]) {
        buffer = buffer.subarray(2 + buffer[1]);
        phase = 1;
        socket.write(Buffer.from([5, 0]));
      }
      if (phase !== 1 || buffer.length < 7) return;
      const type = buffer[3];
      const addressLength = type === 1 ? 4 : type === 4 ? 16 : 1 + buffer[4];
      const portOffset = 4 + addressLength;
      if (buffer.length < portOffset + 2) return;
      const host = type === 1
        ? [...buffer.subarray(4, 8)].join(".")
        : type === 3 ? buffer.subarray(5, 5 + buffer[4]).toString() : "::1";
      const port = buffer.readUInt16BE(portOffset);
      phase = 2;
      const upstream = net.connect(port, host, () => {
        tunneled = true;
        socket.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
        socket.pipe(upstream);
        upstream.pipe(socket);
      });
      upstream.on("error", (error) => socket.destroy(error));
    });
  });
  const proxyPort = await listen(proxy);
  try {
    const { client } = telegramClientOptions(`socks5://127.0.0.1:${proxyPort}`);
    const response = await client.fetch(`http://127.0.0.1:${targetPort}/`);
    assert.equal(await response.text(), "proxied");
    assert.equal(tunneled, true);
  } finally {
    await Promise.all([close(proxy), close(target)]);
  }
});
