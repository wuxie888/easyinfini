import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPrivateKey, signHeaders, verifyWebhook, unwrap, InfiniError, InfiniClient } from "../clients/node/infini.mjs";
const here = path.dirname(fileURLToPath(import.meta.url));
const v = JSON.parse(fs.readFileSync(path.join(here, "vectors.json"), "utf8"));
const key = loadPrivateKey(fs.readFileSync(path.join(here, "test-private.pem"), "utf8"));
let fails = 0;
const check = (ok, label) => { if (!ok) fails++; console.log(ok ? "PASS" : "FAIL", "node", label); };
for (const c of v.cases) {
  const { headers, payload } = signHeaders(key, v.key_id, c.method, c.target, Buffer.from(c.body, "utf8"), v.timestamp, v.nonce);
  check(payload === c.signing_string && headers.Authorization === c.authorization && headers.Digest === c.digest, "sign " + c.name);
}
// JSON.stringify of the same object must give the same bytes as the vector body
const order = JSON.parse(v.cases[0].body);
check(JSON.stringify(order) === v.cases[0].body, "JSON.stringify matches vector body");
check(InfiniClient.path("/v2/acquiring/order/list", { page: 1, page_size: 10, status: "paid" }) === v.cases[2].target, "path builder");
const w = v.webhook;
check(verifyWebhook(w.secret, w.timestamp, w.event_id, w.signature, Buffer.from(w.body)) === true, "webhook valid");
check(verifyWebhook(w.secret, w.timestamp, w.event_id, w.signature, w.body + " ") === false, "webhook tampered");
check(verifyWebhook("x", w.timestamp, w.event_id, w.signature, w.body) === false, "webhook wrong secret");
check(verifyWebhook(w.secret, w.timestamp, w.event_id, "abc", w.body) === false, "webhook short sig");
check(JSON.stringify(unwrap(200, '{"code":0,"message":"","data":{"order_id":"o1"}}')) === '{"order_id":"o1"}', "unwrap envelope");
check(unwrap(200, '{"order_id":"o1"}').order_id === "o1", "unwrap bare");
try { unwrap(200, '{"code":30003,"message":"x","data":null}'); check(false, "biz error"); } catch (e) { check(e instanceof InfiniError && !e.retryable, "biz error on 200"); }
try { unwrap(409, '{"code":108015,"message":"x","data":{"retryable":true}}'); check(false, "retry"); } catch (e) { check(e.retryable === true, "retryable hint"); }
process.exit(fails ? 1 : 0);
