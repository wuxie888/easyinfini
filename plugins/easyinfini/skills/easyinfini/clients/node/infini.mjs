// Infini merchant API client (Ed25519 v2) and webhook verifier.
// Node.js 18+, no dependencies. Backend only: never bundle into a browser.
//
//   import { InfiniClient, verifyWebhook } from "./infini.mjs";
//   const infini = new InfiniClient({ origin, keyId, privateKeyPem });
//   const order = await infini.call("POST", "/v2/acquiring/order", { request_id, amount: "100" });
//   const info  = await infini.call("GET", InfiniClient.path("/v2/acquiring/order", { order_id }));
import crypto from "node:crypto";

const PROTOCOL = "INFINI-OPENAPI-V2";
const KEY_ID_RE = /^[1-9A-HJ-NP-Za-km-z]{32}$/;

export class InfiniError extends Error {
  constructor(httpStatus, code, message, body) {
    super(`Infini error http=${httpStatus} code=${code} message=${message}`);
    this.httpStatus = httpStatus;
    this.code = code;
    this.body = body;
    const d = body && typeof body === "object" ? body.data : null;
    this.error = d && typeof d === "object" ? d.error ?? null : null;
    const hinted = d && typeof d === "object" ? d.retryable : undefined;
    this.retryable = hinted !== undefined && hinted !== null
      ? Boolean(hinted) : [429, 500, 502, 503, 504].includes(httpStatus);
  }
}

export function loadPrivateKey(pem) {
  const text = String(pem).trim();
  if (!/^-----BEGIN PRIVATE KEY-----[A-Za-z0-9+/=\r\n]+-----END PRIVATE KEY-----$/.test(text)) {
    throw new Error("Expected one unencrypted PKCS#8 PEM private key (BEGIN PRIVATE KEY)");
  }
  const key = crypto.createPrivateKey({ key: text, format: "pem" });
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Private key must be Ed25519");
  return key;
}

export function newNonce() {
  return crypto.randomBytes(16).toString("base64url");
}

// Pure signing function, used by tests. body is a Buffer (empty for GET).
export function signHeaders(key, keyId, method, target, body, timestamp, nonce) {
  const digest = "SHA-256=" + crypto.createHash("sha256").update(body).digest("base64");
  const payload = [PROTOCOL, keyId, method.toUpperCase(), target, String(timestamp), nonce, digest].join("\n") + "\n";
  const signature = crypto.sign(null, Buffer.from(payload, "utf8"), key).toString("base64");
  return {
    headers: {
      "X-API-Key-ID": keyId,
      "X-API-Timestamp": String(timestamp),
      "X-API-Nonce": nonce,
      "Digest": digest,
      "Authorization": `Ed25519 signature="${signature}"`,
      "Content-Type": "application/json",
    },
    payload,
  };
}

// Check HTTP status and business code. Return `data` for {code,message,data}
// envelopes, otherwise the parsed body.
export function unwrap(status, text) {
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (body && typeof body === "object" && "code" in body) {
    if (status < 200 || status >= 300 || !(body.code === 0 || body.code === "0")) {
      throw new InfiniError(status, body.code, body.message, body);
    }
    return body.data;
  }
  if (status < 200 || status >= 300) throw new InfiniError(status, null, String(text || "").slice(0, 300), body);
  return body;
}

export class InfiniClient {
  constructor({ origin, keyId, privateKeyPem, timeoutMs = 15000 }) {
    const base = new URL(origin);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash ||
        (base.pathname !== "/" && base.pathname !== "")) {
      throw new Error("Expected an HTTPS API origin such as https://openapi-sandbox.infini.money");
    }
    if (!KEY_ID_RE.test(keyId || "")) throw new Error("Expected a 32-character Base58 Key ID");
    this.origin = base.origin;
    this.keyId = keyId;
    this.key = loadPrivateKey(privateKeyPem);
    this.timeoutMs = timeoutMs;
  }

  // Build an escaped request target. Sign and send exactly this string.
  static path(path, params = {}) {
    const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null);
    return entries.length ? `${path}?${new URLSearchParams(entries.map(([k, v]) => [k, String(v)]))}` : path;
  }

  // One signed request. Returns { status, text }. No retries, no redirects.
  async request(method, target, body = Buffer.alloc(0)) {
    method = method.toUpperCase();
    if (!/^[A-Z]+$/.test(method)) throw new Error("Invalid HTTP method");
    if (!target.startsWith("/v2/") || target.includes("#") || !/^[!-~]+$/.test(target)) {
      throw new Error("Expected an escaped /v2/ path and raw query");
    }
    const url = new URL(this.origin + target);
    if (url.pathname + url.search !== target) throw new Error("Request target changed during URL parsing");
    const { headers } = signHeaders(this.key, this.keyId, method, target, body,
      Math.floor(Date.now() / 1000), newNonce());
    const res = await fetch(url, {
      method, headers, redirect: "manual",
      body: method === "GET" || method === "HEAD" ? undefined : body,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    return { status: res.status, text: await res.text() };
  }

  // JSON in, unwrapped data out. Throws InfiniError on HTTP or business failure.
  async call(method, target, payload) {
    const body = payload === undefined || payload === null
      ? Buffer.alloc(0) : Buffer.from(JSON.stringify(payload), "utf8");
    const { status, text } = await this.request(method, target, body);
    return unwrap(status, text);
  }
}

// HMAC-SHA256 hex over "{timestamp}.{event_id}.{raw_body}". rawBody must be the
// exact bytes received (Buffer or string), before any JSON parsing.
export function verifyWebhook(secret, timestamp, eventId, signature, rawBody) {
  if (!secret || !timestamp || !eventId || !signature) return false;
  const raw = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), "utf8");
  const expected = crypto.createHmac("sha256", secret)
    .update(Buffer.concat([Buffer.from(`${timestamp}.${eventId}.`, "utf8"), raw]))
    .digest("hex");
  const given = String(signature).trim().toLowerCase();
  return given.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given));
}
