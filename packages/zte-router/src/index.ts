/** Router client package scaffold. Protocol implementation is intentionally pending. */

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

/** TODO: implement login/session management, SMS listing, and deletion. */
export interface ZteRouterClient {
  login(): Promise<void>;
  readUnreadSms(): Promise<SmsMessage[]>;
  deleteSms(ids: string[]): Promise<void>;
}
