import { createHash } from "node:crypto";
import http from "node:http";

export interface ZteRouterConfig {
  host: string;
  password: string;
}

export interface SmsMessage {
  id: string;
  sender: string;
  content: string;
  receivedAt: string;
}

interface RouterMessage {
  id: string;
  number: string;
  content: string;
  tag?: string;
  date?: string;
  received_all_concat_sms?: string;
}

type RouterData = Record<string, unknown>;
type Fetcher = typeof fetch;

function routerFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input);
  return new Promise((resolve, reject) => {
    const body = init.body === undefined || init.body === null ? undefined : String(init.body);
    const request = http.request(url, {
      method: init.method ?? "GET",
      headers: {
        ...init.headers as http.OutgoingHttpHeaders,
        ...(body === undefined ? {} : { "Content-Length": Buffer.byteLength(body) }),
      },
      insecureHTTPParser: true,
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => {
        const responseHeaders = new Headers();
        for (const [name, value] of Object.entries(response.headers)) {
          if (Array.isArray(value)) value.forEach((part) => responseHeaders.append(name, part));
          else if (value !== undefined) responseHeaders.set(name, value);
        }
        resolve(new Response(Buffer.concat(chunks), {
          status: response.statusCode,
          headers: responseHeaders,
        }));
      });
    });
    request.on("error", reject);
    if (body !== undefined) request.write(body);
    request.end();
  });
}

const headers = (baseUrl: string): HeadersInit => ({
  Accept: "application/json, text/javascript, */*; q=0.01",
  Referer: `${baseUrl}/index.html`,
  "X-Requested-With": "XMLHttpRequest",
});

export function decodeSmsContent(content: string): string {
  if (!/^(?:[\da-fA-F]{4})*$/.test(content)) {
    throw new Error("Router returned SMS content that is not UTF-16 hex");
  }
  let decoded = "";
  for (let index = 0; index < content.length; index += 4) {
    decoded += String.fromCharCode(Number.parseInt(content.slice(index, index + 4), 16));
  }
  return decoded.replace(/^\uFEFF/, "");
}

function md5(value: string): string {
  return createHash("md5").update(value, "utf8").digest("hex");
}

export class ZteRouterClient {
  private readonly baseUrl: string;
  private readonly fetcher: Fetcher;
  private cookie = "";
  private rd0 = "";
  private rd1 = "";

  constructor(private readonly config: ZteRouterConfig, fetcher: Fetcher = routerFetch) {
    this.baseUrl = `http://${config.host.replace(/^https?:\/\//, "").replace(/\/$/, "")}`;
    this.fetcher = fetcher;
  }

  private rememberCookie(response: Response): void {
    const cookieHeaders = response.headers.getSetCookie?.() ?? [];
    for (const value of cookieHeaders) {
      const pair = value.split(";", 1)[0];
      if (pair.startsWith("stok=")) this.cookie = pair;
    }
    if (!cookieHeaders.length) {
      const value = response.headers.get("set-cookie");
      const match = value?.match(/(?:^|,\s*)stok=([^;,]+)/);
      if (match) this.cookie = `stok=${match[1]}`;
    }
  }

  private async request(path: string, method: "GET" | "POST", params: Record<string, string>): Promise<RouterData> {
    const url = new URL(path, this.baseUrl);
    const common = headers(this.baseUrl);
    let response: Response;
    if (method === "GET") {
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
      url.searchParams.set("_", String(Date.now()));
      response = await this.fetcher(url, { headers: { ...common, ...(this.cookie ? { Cookie: this.cookie } : {}) } });
    } else {
      const body = new URLSearchParams(params);
      response = await this.fetcher(url, {
        method: "POST",
        headers: {
          ...common,
          Origin: this.baseUrl,
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          ...(this.cookie ? { Cookie: this.cookie } : {}),
        },
        body,
      });
    }
    this.rememberCookie(response);
    if (!response.ok) throw new Error(`Router HTTP request failed (${response.status})`);
    const text = await response.text();
    try {
      return JSON.parse(path.endsWith("goform_get_cmd_process") && params.cmd === "sms_data_total"
        ? text.replace(/[^ -~]/g, " ")
        : text) as RouterData;
    } catch {
      throw new Error("Router returned an invalid response");
    }
  }

  private get(cmd: string, extra: Record<string, string> = {}): Promise<RouterData> {
    return this.request("/goform/goform_get_cmd_process", "GET", { isTest: "false", cmd, ...extra });
  }

  async login(): Promise<void> {
    const encodedPassword = Buffer.from(this.config.password, "utf8").toString("base64");
    const result = await this.request("/goform/goform_set_cmd_process", "POST", {
      isTest: "false", goformId: "LOGIN", password: encodedPassword,
    });
    if (result.result !== "0" && result.result !== "4") throw new Error("ZTE router login failed");

    const versions = await this.get("Language,cr_version,wa_inner_version", { multi_data: "1" });
    if (typeof versions.wa_inner_version !== "string" || typeof versions.cr_version !== "string") {
      throw new Error("Router did not return AD seed values");
    }
    this.rd0 = versions.wa_inner_version;
    this.rd1 = versions.cr_version;
    await this.waitForSmsReady();
  }

  private async waitForSmsReady(): Promise<void> {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const status = await this.get("sms_cmd_status_info", { sms_cmd: "1" });
      if (status.sms_cmd_status_result === "3") return;
      if (status.sms_cmd_status_result === "2") throw new Error("ZTE SMS subsystem failed to start");
      if (attempt < 29) await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw new Error("Timed out waiting for ZTE SMS subsystem");
  }

  async readUnreadSms(): Promise<SmsMessage[]> {
    const session = await this.get("loginfo");
    if (session.loginfo !== "ok") await this.login();
    const response = await this.get("sms_data_total", {
      page: "0", data_per_page: "500", mem_store: "1", tags: "1", order_by: "order by id desc",
    });
    if (!Array.isArray(response.messages)) throw new Error("Router response has no SMS message list");
    return (response.messages as RouterMessage[])
      .filter((message) => message.tag === "1" && message.received_all_concat_sms !== "0")
      .map((message) => ({
        id: String(message.id),
        sender: String(message.number ?? ""),
        content: decodeSmsContent(String(message.content ?? "")),
        receivedAt: String(message.date ?? ""),
      }));
  }

  private async freshAd(): Promise<string> {
    const challenge = await this.get("RD");
    if (typeof challenge.RD !== "string") throw new Error("Router did not return an RD challenge");
    return md5(md5(this.rd0 + this.rd1) + challenge.RD);
  }

  async deleteSms(ids: string[]): Promise<void> {
    if (!ids.length) return;
    const result = await this.request("/goform/goform_set_cmd_process", "POST", {
      isTest: "false",
      goformId: "DELETE_SMS",
      msg_id: `${ids.join(";")};`,
      notCallback: "true",
      AD: await this.freshAd(),
    });
    if (result.result !== "success") throw new Error("Router rejected SMS deletion");

    for (let attempt = 0; attempt < 30; attempt += 1) {
      const status = await this.get("sms_cmd_status_info", { sms_cmd: "6" });
      if (status.sms_cmd_status_result === "3") return;
      if (status.sms_cmd_status_result === "2") throw new Error("Router failed to delete SMS");
      if (attempt < 29) await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw new Error("Timed out waiting for router SMS deletion");
  }
}
