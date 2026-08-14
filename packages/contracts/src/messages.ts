export const PROTOCOL_VERSION = 1;
export const DEFAULT_PORT = 3700;

export type RegisterMessage = {
  version: number;
  type: "register";
  id: string;
  name: string;
  capabilities?: string[];
};

export type RegisteredMessage = {
  version: number;
  type: "registered";
  id: string;
  peerId: string;
  protocolVersion: number;
};

export type ErrorMessage = {
  version: number;
  type: "error";
  id: string;
  requestId: string;
  message: string;
};

export type RequestMessage = {
  version: number;
  type: "request";
  id: string;
  peerId: string;
  requestId: string;
  command: { tool: string; params: unknown };
  confirm: boolean;
};

export type ResultMessage = {
  version: number;
  type: "result";
  id: string;
  requestId: string;
  ok: boolean;
  data?: unknown;
  error?: { code: string; message: string; suggestion?: string };
};

export type DisconnectMessage = {
  version: number;
  type: "disconnect";
  id: string;
  peerId: string;
};

export type BridgeMessage =
  | RegisterMessage
  | RegisteredMessage
  | ErrorMessage
  | RequestMessage
  | ResultMessage
  | DisconnectMessage;

export function encode(msg: BridgeMessage): string {
  return JSON.stringify(msg);
}

export function decode(frame: string): BridgeMessage {
  const msg = JSON.parse(frame) as Partial<BridgeMessage>;
  if (!msg.id || !msg.type) {
    throw new Error("Malformed bridge frame: missing id/type");
  }
  if (msg.version !== PROTOCOL_VERSION) {
    throw new Error(`Unsupported protocol version ${msg.version}; expected ${PROTOCOL_VERSION}`);
  }
  return msg as BridgeMessage;
}
