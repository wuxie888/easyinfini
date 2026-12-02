import json, os, sys
here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(here, "..", "clients", "python"))
from infini_client import load_private_key, sign_headers, verify_webhook, unwrap, InfiniError
v = json.load(open(os.path.join(here, "vectors.json")))
key = load_private_key(open(os.path.join(here, "test-private.pem"), "rb").read())
fails = 0
for c in v["cases"]:
    h, s = sign_headers(key, v["key_id"], c["method"], c["target"], c["body"].encode(), v["timestamp"], v["nonce"])
    ok = s == c["signing_string"] and h["Authorization"] == c["authorization"] and h["Digest"] == c["digest"]
    fails += not ok; print(("PASS" if ok else "FAIL"), "python sign", c["name"])
w = v["webhook"]
for label, args, want in [("valid", (w["secret"], w["timestamp"], w["event_id"], w["signature"], w["body"].encode()), True),
                          ("uppercase sig", (w["secret"], w["timestamp"], w["event_id"], w["signature"].upper(), w["body"]), True),
                          ("tampered body", (w["secret"], w["timestamp"], w["event_id"], w["signature"], w["body"] + " "), False),
                          ("wrong secret", ("x", w["timestamp"], w["event_id"], w["signature"], w["body"]), False),
                          ("missing header", (w["secret"], "", w["event_id"], w["signature"], w["body"]), False)]:
    ok = verify_webhook(*args) == want; fails += not ok; print(("PASS" if ok else "FAIL"), "python webhook", label)
checks = [(lambda: unwrap(200, b'{"code":0,"message":"","data":{"order_id":"o1"}}') == {"order_id": "o1"}, "envelope ok"),
          (lambda: unwrap(200, b'{"order_id":"o1"}') == {"order_id": "o1"}, "bare body ok")]
for fn, label in checks:
    ok = fn(); fails += not ok; print(("PASS" if ok else "FAIL"), "python unwrap", label)
for raw, status, label, retry in [(b'{"code":30003,"message":"insufficient","data":null}', 200, "biz error on 200", False),
                                  (b'{"code":108015,"message":"busy","data":{"error":"payout_submission_in_progress","retryable":true}}', 409, "retryable hint", True),
                                  (b'oops', 503, "non-json 503", True)]:
    try:
        unwrap(status, raw); ok = False
    except InfiniError as e:
        ok = e.retryable == retry
    fails += not ok; print(("PASS" if ok else "FAIL"), "python unwrap", label)
sys.exit(1 if fails else 0)
