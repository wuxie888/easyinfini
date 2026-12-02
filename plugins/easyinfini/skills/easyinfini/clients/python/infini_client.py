"""Infini merchant API client (Ed25519 v2) and webhook verifier.

Python 3.9+. Dependency: cryptography.
Copy this file into the merchant backend. Never ship it to a browser or app.

    client = InfiniClient(api_origin, key_id, private_key_pem_bytes)
    data = client.call("POST", "/v2/acquiring/order", {"request_id": rid, "amount": "100"})
    data = client.call("GET", client.path("/v2/acquiring/order", order_id=oid))
"""
import base64
import hashlib
import hmac
import http.client
import json
import re
import secrets
import time
from urllib.parse import urlencode, urlsplit

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

PROTOCOL = "INFINI-OPENAPI-V2"
_BASE58_KEY_ID = re.compile(r"[1-9A-HJ-NP-Za-km-z]{32}")


class InfiniError(Exception):
    """HTTP or business failure. `retryable` is a hint, not a guarantee."""

    def __init__(self, http_status, code, message, body=None):
        super().__init__(f"Infini error http={http_status} code={code} message={message}")
        self.http_status = http_status
        self.code = code
        self.message = message
        self.body = body
        detail = body.get("data") if isinstance(body, dict) else None
        self.error = detail.get("error") if isinstance(detail, dict) else None
        hinted = detail.get("retryable") if isinstance(detail, dict) else None
        self.retryable = bool(hinted) if hinted is not None else (
            http_status in (429, 500, 502, 503, 504))


def load_private_key(pem):
    if isinstance(pem, str):
        pem = pem.encode("utf-8")
    pem = pem.strip()
    if not re.fullmatch(rb"-----BEGIN PRIVATE KEY-----[A-Za-z0-9+/=\r\n]+-----END PRIVATE KEY-----", pem):
        raise ValueError("Expected one unencrypted PKCS#8 PEM private key (BEGIN PRIVATE KEY)")
    key = serialization.load_pem_private_key(pem, password=None)
    if not isinstance(key, Ed25519PrivateKey):
        raise ValueError("Private key must be Ed25519")
    return key


def new_nonce():
    return base64.urlsafe_b64encode(secrets.token_bytes(16)).rstrip(b"=").decode("ascii")


def sign_headers(key, key_id, method, target, body, timestamp, nonce):
    """Return (headers, signing_string). Pure function, used by tests."""
    digest = "SHA-256=" + base64.b64encode(hashlib.sha256(body).digest()).decode("ascii")
    payload = "\n".join([PROTOCOL, key_id, method.upper(), target, str(timestamp), nonce, digest]) + "\n"
    signature = base64.b64encode(key.sign(payload.encode("utf-8"))).decode("ascii")
    headers = {
        "X-API-Key-ID": key_id,
        "X-API-Timestamp": str(timestamp),
        "X-API-Nonce": nonce,
        "Digest": digest,
        "Authorization": f'Ed25519 signature="{signature}"',
        "Content-Type": "application/json",
    }
    return headers, payload


def unwrap(status, raw):
    """Check HTTP status and business code. Return `data` when the body is an
    envelope ({code, message, data}), otherwise the parsed body itself."""
    try:
        body = json.loads(raw) if raw else None
    except ValueError:
        body = None
    if isinstance(body, dict) and "code" in body:
        code = body.get("code")
        if not (200 <= status < 300) or code not in (0, "0"):
            raise InfiniError(status, code, body.get("message"), body)
        return body.get("data")
    if not (200 <= status < 300):
        raise InfiniError(status, None, raw[:300].decode("utf-8", "replace") if raw else "", body)
    return body


class InfiniClient:
    def __init__(self, origin, key_id, private_key_pem, timeout=15):
        base = urlsplit(origin)
        if (base.scheme != "https" or not base.hostname or base.username or base.password
                or base.path not in ("", "/") or base.query or base.fragment):
            raise ValueError("Expected an HTTPS API origin such as https://openapi-sandbox.infini.money")
        if not _BASE58_KEY_ID.fullmatch(key_id or ""):
            raise ValueError("Expected a 32-character Base58 Key ID")
        self.host, self.port = base.hostname, base.port
        self.key_id = key_id
        self.key = load_private_key(private_key_pem)
        self.timeout = timeout

    @staticmethod
    def path(path, **params):
        """Build an escaped request target. Sign and send exactly this string."""
        params = {k: v for k, v in params.items() if v is not None}
        return path + ("?" + urlencode(params) if params else "")

    def request(self, method, target, body=b""):
        """Send one signed request. Return (status, raw bytes). No retries, no redirects."""
        method = method.upper()
        if not re.fullmatch(r"[A-Z]+", method):
            raise ValueError("Invalid HTTP method")
        if (not target.startswith("/v2/") or "#" in target
                or any(ord(c) <= 32 or ord(c) >= 127 for c in target)):
            raise ValueError("Expected an escaped /v2/ path and raw query")
        headers, _ = sign_headers(self.key, self.key_id, method, target, body,
                                  int(time.time()), new_nonce())
        conn = http.client.HTTPSConnection(self.host, self.port, timeout=self.timeout)
        try:
            conn.request(method, target, body=body, headers=headers)
            resp = conn.getresponse()
            return resp.status, resp.read()
        finally:
            conn.close()

    def call(self, method, target, payload=None):
        """JSON in, unwrapped data out. Raises InfiniError on HTTP or business failure."""
        body = b"" if payload is None else json.dumps(
            payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        status, raw = self.request(method, target, body)
        return unwrap(status, raw)


def verify_webhook(secret, timestamp, event_id, signature, raw_body):
    """HMAC-SHA256 hex over "{timestamp}.{event_id}.{raw_body}". Use the raw body
    bytes exactly as received, before any JSON parsing."""
    if not (secret and timestamp and event_id and signature):
        return False
    if isinstance(raw_body, str):
        raw_body = raw_body.encode("utf-8")
    signed = timestamp.encode("utf-8") + b"." + event_id.encode("utf-8") + b"." + raw_body
    expected = hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature.strip().lower())
