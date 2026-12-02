"""Generate tests/vectors.json from the Python reference client."""
import json, sys, os, hmac, hashlib
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "clients", "python"))
from infini_client import load_private_key, sign_headers
here = os.path.dirname(__file__)
key = load_private_key(open(os.path.join(here, "test-private.pem"), "rb").read())
KEY_ID = "7Xq9KfT2mNpR4sVw8YzB3cDe5FgHjL6A"
cases = [
    {"name": "post_order", "method": "POST", "target": "/v2/acquiring/order",
     "body": json.dumps({"request_id": "a759b99a-9d22-433d-bced-ab1d2e1bea1d", "amount": "100.5",
                         "client_reference": "ORDER-1001", "order_desc": "年度会员"},
                        ensure_ascii=False, separators=(",", ":"))},
    {"name": "get_order", "method": "GET", "target": "/v2/acquiring/order?order_id=ord-123", "body": ""},
    {"name": "get_list", "method": "GET", "target": "/v2/acquiring/order/list?page=1&page_size=10&status=paid", "body": ""},
]
out = {"key_id": KEY_ID, "timestamp": "1763512195", "nonce": "q3b1Yg7yQ3OeHnXkqGQe0A", "cases": []}
for c in cases:
    h, payload = sign_headers(key, KEY_ID, c["method"], c["target"], c["body"].encode("utf-8"),
                              out["timestamp"], out["nonce"])
    out["cases"].append({**c, "signing_string": payload, "digest": h["Digest"], "authorization": h["Authorization"]})
wh_body = '{"event":"order.completed","order_id":"ord-123","status":"paid","amount":"100","amount_confirmed":"100"}'
wh = {"secret": "whsec_test_only", "timestamp": "1763512573", "event_id": "evt_123", "body": wh_body}
wh["signature"] = hmac.new(wh["secret"].encode(), f'{wh["timestamp"]}.{wh["event_id"]}.{wh_body}'.encode(), hashlib.sha256).hexdigest()
out["webhook"] = wh
json.dump(out, open(os.path.join(here, "vectors.json"), "w"), ensure_ascii=False, indent=2)
print("ok", len(out["cases"]), "cases")
