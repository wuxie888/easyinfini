// Local HTTPS stand-in for the Infini acquiring API, for CLI tests.
// Verifies Ed25519 v2 signatures with the given public key.
// Usage: node tests/mock_acquiring.mjs <cert.pem> <key.pem> <port> <public-key.pem>
// FAIL_FIRST_CREATE=1 makes the first order creation return 503.
import https from "node:https";
import fs from "node:fs";
import crypto from "node:crypto";
const [cert, key, port, pubPath] = process.argv.slice(2);
const pub = crypto.createPublicKey(fs.readFileSync(pubPath));
const orders = new Map(), byRequest = new Map(), reads = new Map();
let failCreate = process.env.FAIL_FIRST_CREATE === "1", creates = 0;
const send = (res, status, body) => { res.statusCode = status; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(body)); };
https.createServer({ cert: fs.readFileSync(cert), key: fs.readFileSync(key) }, (req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    if (req.url === "/__stats") return send(res, 200, { creates });
    const body = Buffer.concat(chunks), h = req.headers;
    const digest = "SHA-256=" + crypto.createHash("sha256").update(body).digest("base64");
    const m = /^Ed25519 signature="([A-Za-z0-9+/]+=*)"$/.exec(h.authorization || "");
    const payload = ["INFINI-OPENAPI-V2", h["x-api-key-id"], req.method, req.url, h["x-api-timestamp"], h["x-api-nonce"], h.digest].join("\n") + "\n";
    if (h.digest !== digest || !m || !crypto.verify(null, Buffer.from(payload), pub, Buffer.from(m[1], "base64")))
      return send(res, 401, { code: 401, message: "Ed25519 authentication failed", data: null });
    const url = new URL(req.url, "https://x");
    if (req.method === "GET" && url.pathname === "/v2/acquiring/currency")
      return send(res, 200, { code: 0, message: "", data: { list: [{ chain: "TRON", token_id: "USDT" }, { chain: "ETHEREUM", token_id: "USDC" }] } });
    if (req.method === "POST" && url.pathname === "/v2/acquiring/order") {
      const b = JSON.parse(body.toString());
      if (failCreate) { failCreate = false; return send(res, 503, { code: 500, message: "upstream busy", data: null }); }
      if (byRequest.has(b.request_id)) return send(res, 200, { code: 0, message: "", data: byRequest.get(b.request_id) });
      creates++;
      const id = "ord_" + crypto.randomBytes(4).toString("hex");
      const o = { order_id: id, request_id: b.request_id, client_reference: b.client_reference, checkout_url: `https://checkout.example/pay/${id}` };
      orders.set(id, { ...b, order_id: id }); byRequest.set(b.request_id, o);
      return send(res, 200, { code: 0, message: "", data: o });
    }
    if (req.method === "GET" && url.pathname === "/v2/acquiring/order") {
      const o = orders.get(url.searchParams.get("order_id"));
      if (!o) return send(res, 404, { code: 40401, message: "order not found", data: null });
      const n = (reads.get(o.order_id) || 0) + 1; reads.set(o.order_id, n);
      const st = n <= 1 ? ["pending", "0", "0"] : n === 2 ? ["processing", "0", o.amount] : ["paid", o.amount, "0"];
      return send(res, 200, { code: 0, message: "", data: { order_id: o.order_id, status: st[0], order_amount: o.amount, order_currency: o.currency || "USD",
        amount_confirmed: st[1], amount_confirming: st[2], exception_tag: [], expires_at: Math.floor(Date.now() / 1000) + 3600 } });
    }
    if (url.pathname === "/__stats") return send(res, 200, { creates });
    send(res, 404, { code: 404, message: "not found", data: null });
  });
}).listen(Number(port), "127.0.0.1", () => console.log("mock acquiring on " + port));
