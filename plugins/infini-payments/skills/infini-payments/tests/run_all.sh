#!/usr/bin/env bash
# Check that every client signs and verifies exactly like tests/vectors.json.
# Python needs `cryptography` (set PYTHON to a venv python if needed).
# PHP and Java run in Docker when not installed locally.
set -u
cd "$(dirname "$0")/.."
ROOT="$(pwd)"
PY="${PYTHON:-python3}"
status=0
run() { echo "== $1"; shift; "$@" || status=1; }

run python "$PY" -I tests/test_python.py
run node node tests/test_node.mjs
run go sh -c 'cd clients/go && go test ./...'

if command -v php >/dev/null; then run php php tests/test_php.php
else run "php (docker)" docker run --rm -v "$ROOT":/w:ro -w /w php:8.3-cli php tests/test_php.php; fi

python3 -I - <<'PYEOF'
import json, base64
v = json.load(open("tests/vectors.json"))
b = lambda s: base64.b64encode(s.encode()).decode()
rows = ["\t".join(["case", c["name"], v["key_id"], v["timestamp"], v["nonce"], c["method"], c["target"],
                   b(c["body"]), b(c["signing_string"]), c["digest"], c["authorization"]]) for c in v["cases"]]
w = v["webhook"]
rows.append("\t".join(["webhook", w["secret"], w["timestamp"], w["event_id"], w["signature"], b(w["body"])]))
open("/tmp/java_vectors.tsv", "w").write("\n".join(rows) + "\n")
PYEOF
JAVA_CMD='mkdir -p /tmp/out && javac -d /tmp/out clients/java/InfiniClient.java tests/TestJava.java && java -cp /tmp/out TestJava'
if command -v javac >/dev/null && javac -version >/dev/null 2>&1; then run java sh -c "$JAVA_CMD"
else run "java (docker)" docker run --rm -v "$ROOT":/w:ro -v /tmp/java_vectors.tsv:/tmp/java_vectors.tsv:ro -w /w eclipse-temurin:17-jdk sh -c "$JAVA_CMD"; fi

[ $status -eq 0 ] && echo "ALL PASS" || echo "SOME FAILED"
exit $status
