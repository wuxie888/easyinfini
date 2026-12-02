// Local HTTPS server that verifies Infini v2 signatures with the test public key.
// Usage: node tests/mock_server.mjs <cert.pem> <key.pem> <port>
import https from "node:https";
import fs from "node:fs";
import crypto from "node:crypto";
const [cert, key, port] = process.argv.slice(2);
const pub = crypto.createPublicKey(fs.readFileSync(new URL("./test-public.pem", import.meta.url)));
const seen = new Set();
https.createServer({ cert: fs.readFileSync(cert), key: fs.readFileSync(key) }, (req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks);
    const h = req.headers;
    const problems = [];
    const digest = "SHA-256=" + crypto.createHash("sha256").update(body).digest("base64");
    if (h["digest"] !== digest) problems.push("digest mismatch");
    if (Math.abs(Date.now() / 1000 - Number(h["x-api-timestamp"])) > 300) problems.push("timestamp skew");
    if (!/^[A-Za-z0-9_-]{22}$/.test(h["x-api-nonce"] || "")) problems.push("nonce format");
    if (seen.has(h["x-api-nonce"])) problems.push("nonce reused"); seen.add(h["x-api-nonce"]);
    const m = /^Ed25519 signature="([A-Za-z0-9+/]+=*)"$/.exec(h["authorization"] || "");
    if (!m) problems.push("authorization format");
    const payload = ["INFINI-OPENAPI-V2", h["x-api-key-id"], req.method, req.url, h["x-api-timestamp"], h["x-api-nonce"], h["digest"]].join("\n") + "\n";
    if (m && !crypto.verify(null, Buffer.from(payload), pub, Buffer.from(m[1], "base64"))) problems.push("bad signature");
    res.setHeader("content-type", "application/json");
    if (problems.length) { res.statusCode = 401; res.end(JSON.stringify({ code: 401, message: problems.join(", "), data: null })); return; }
    res.end(JSON.stringify({ code: 0, message: "", data: { method: req.method, url: req.url, body: body.toString("utf8") } }));
  });
}).listen(Number(port), process.env.MOCK_HOST || "127.0.0.1", () => console.log("mock listening " + port));
