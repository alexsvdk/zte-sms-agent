import nodeFetch from "node-fetch";
import { HttpsProxyAgent } from "https-proxy-agent";
import { SocksProxyAgent } from "socks-proxy-agent";
import type { ApiClientOptions } from "grammy";

export function telegramClientOptions(proxyUrl?: string): { client?: ApiClientOptions } {
  if (!proxyUrl) return {};

  let parsed: URL;
  try {
    parsed = new URL(proxyUrl);
  } catch {
    throw new Error("TELEGRAM_PROXY must be a valid proxy URL");
  }
  if (!["http:", "https:", "socks5:", "socks5h:"].includes(parsed.protocol)) {
    throw new Error("TELEGRAM_PROXY must use http://, https://, socks5:// or socks5h://");
  }

  const agent = parsed.protocol.startsWith("socks")
    ? new SocksProxyAgent(parsed)
    : new HttpsProxyAgent(parsed);
  const proxyFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await nodeFetch(String(input), {
      ...init,
      agent,
    } as import("node-fetch").RequestInit & { agent: typeof agent });
    return response as unknown as Response;
  };
  const telegramFetch = Object.assign(proxyFetch, nodeFetch) as unknown as NonNullable<ApiClientOptions["fetch"]>;
  return { client: { fetch: telegramFetch } };
}
