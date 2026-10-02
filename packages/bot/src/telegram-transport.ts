import nodeFetch from "node-fetch";
import { SocksProxyAgent } from "socks-proxy-agent";
import type { ApiClientOptions } from "grammy";

export function telegramClientOptions(proxyUrl?: string): { client?: ApiClientOptions } {
  if (!proxyUrl) return {};

  let parsed: URL;
  try {
    parsed = new URL(proxyUrl);
  } catch {
    throw new Error("TELEGRAM_SOCKS5_PROXY must be a valid SOCKS5 URL");
  }
  if (parsed.protocol !== "socks5:" && parsed.protocol !== "socks5h:") {
    throw new Error("TELEGRAM_SOCKS5_PROXY must use socks5:// or socks5h://");
  }

  const agent = new SocksProxyAgent(parsed);
  const proxyFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await nodeFetch(String(input), {
      ...init,
      agent,
    } as import("node-fetch").RequestInit & { agent: SocksProxyAgent });
    return response as unknown as Response;
  };
  const telegramFetch = Object.assign(proxyFetch, nodeFetch) as unknown as NonNullable<ApiClientOptions["fetch"]>;
  return { client: { fetch: telegramFetch } };
}
