import type { PayloadBuilderResponse } from "./types.js";

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 1024 * 1024;

export class PayWayAPIError extends Error {
  readonly #statusText: string;
  readonly #body: unknown;

  constructor(public readonly status: number, statusText: string, body: unknown) {
    super(`PayWay API Error: HTTP ${status}`);
    this.name = "PayWayAPIError";
    this.#statusText = statusText;
    this.#body = body;
  }

  get statusText(): string { return this.#statusText; }
  get body(): unknown { return this.#body; }
}

async function readResponseText(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        void reader.cancel().catch(() => {});
        throw new Error("PayWay response exceeds the 1 MiB limit");
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export async function execute<T>(payload: PayloadBuilderResponse<T>): Promise<T> {
  const response = await fetch(payload.url, {
    method: payload.method,
    headers: payload.headers,
    body: JSON.stringify(payload.body),
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const text = await readResponseText(response);
  let body: unknown;
  try { body = JSON.parse(text); } catch { body = text; }
  if (!response.ok) throw new PayWayAPIError(response.status, response.statusText, body);
  if (typeof body === "string") throw new Error("PayWay returned a non-JSON response");
  return body as T;
}
