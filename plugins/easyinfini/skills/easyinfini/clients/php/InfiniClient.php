<?php
// Infini merchant API client (Ed25519 v2) and webhook verifier.
// PHP 7.4+ with ext-sodium (bundled since 7.2) and ext-curl. Backend only.
//
//   $infini = new InfiniClient($origin, $keyId, file_get_contents($pemPath));
//   $order  = $infini->call('POST', '/v2/acquiring/order', ['request_id' => $rid, 'amount' => '100']);
//   $info   = $infini->call('GET', InfiniClient::path('/v2/acquiring/order', ['order_id' => $id]));

class InfiniError extends RuntimeException
{
    public $httpStatus;
    public $businessCode;
    public $errorName;
    public $retryable;
    public $body;

    public function __construct($httpStatus, $code, $message, $body = null)
    {
        parent::__construct("Infini error http={$httpStatus} code=" . json_encode($code) . " message={$message}");
        $this->httpStatus = $httpStatus;
        $this->businessCode = $code;
        $this->body = $body;
        $d = is_array($body) && isset($body['data']) && is_array($body['data']) ? $body['data'] : [];
        $this->errorName = $d['error'] ?? null;
        $this->retryable = array_key_exists('retryable', $d) && $d['retryable'] !== null
            ? (bool)$d['retryable'] : in_array($httpStatus, [429, 500, 502, 503, 504], true);
    }
}

class InfiniClient
{
    const PROTOCOL = 'INFINI-OPENAPI-V2';
    // DER prefix of an Ed25519 PKCS#8 v1 key; the 32-byte seed follows.
    const PKCS8_ED25519_PREFIX = '302e020100300506032b657004220420';

    private $origin;
    private $keyId;
    private $secretKey;
    private $timeout;

    public function __construct($origin, $keyId, $privateKeyPem, $timeout = 15)
    {
        $p = parse_url($origin);
        if (!$p || ($p['scheme'] ?? '') !== 'https' || empty($p['host']) || isset($p['user']) || isset($p['query'])
            || isset($p['fragment']) || !in_array($p['path'] ?? '', ['', '/'], true)) {
            throw new InvalidArgumentException('Expected an HTTPS API origin');
        }
        if (!preg_match('/^[1-9A-HJ-NP-Za-km-z]{32}$/', (string)$keyId)) {
            throw new InvalidArgumentException('Expected a 32-character Base58 Key ID');
        }
        $this->origin = rtrim($origin, '/');
        $this->keyId = $keyId;
        $this->secretKey = self::loadPrivateKey($privateKeyPem);
        $this->timeout = $timeout;
    }

    public static function loadPrivateKey($pem)
    {
        $pem = trim($pem);
        if (!preg_match('/^-----BEGIN PRIVATE KEY-----([A-Za-z0-9+\/=\r\n]+)-----END PRIVATE KEY-----$/', $pem, $m)) {
            throw new InvalidArgumentException('Expected one unencrypted PKCS#8 PEM private key (BEGIN PRIVATE KEY)');
        }
        $der = base64_decode(preg_replace('/\s+/', '', $m[1]), true);
        if ($der === false || strlen($der) !== 48 || bin2hex(substr($der, 0, 16)) !== self::PKCS8_ED25519_PREFIX) {
            throw new InvalidArgumentException('Private key must be an Ed25519 PKCS#8 key');
        }
        $pair = sodium_crypto_sign_seed_keypair(substr($der, 16, 32));
        return sodium_crypto_sign_secretkey($pair);
    }

    public static function newNonce()
    {
        return rtrim(strtr(base64_encode(random_bytes(16)), '+/', '-_'), '=');
    }

    /** Pure signing function, used by tests. Returns [headers, signingString]. */
    public static function signHeaders($secretKey, $keyId, $method, $target, $body, $timestamp, $nonce)
    {
        $digest = 'SHA-256=' . base64_encode(hash('sha256', $body, true));
        $payload = implode("\n", [self::PROTOCOL, $keyId, strtoupper($method), $target, (string)$timestamp, $nonce, $digest]) . "\n";
        $signature = base64_encode(sodium_crypto_sign_detached($payload, $secretKey));
        return [[
            'X-API-Key-ID' => $keyId,
            'X-API-Timestamp' => (string)$timestamp,
            'X-API-Nonce' => $nonce,
            'Digest' => $digest,
            'Authorization' => 'Ed25519 signature="' . $signature . '"',
            'Content-Type' => 'application/json',
        ], $payload];
    }

    /** Build an escaped request target. Sign and send exactly this string. */
    public static function path($path, array $params = [])
    {
        $params = array_filter($params, function ($v) { return $v !== null; });
        return $params ? $path . '?' . http_build_query($params, '', '&', PHP_QUERY_RFC3986) : $path;
    }

    /** One signed request. Returns [status, rawBody]. No retries, no redirects. */
    public function request($method, $target, $body = '')
    {
        $method = strtoupper($method);
        if (!preg_match('/^[A-Z]+$/', $method)) throw new InvalidArgumentException('Invalid HTTP method');
        if (strpos($target, '/v2/') !== 0 || strpos($target, '#') !== false || !preg_match('/^[!-~]+$/', $target)) {
            throw new InvalidArgumentException('Expected an escaped /v2/ path and raw query');
        }
        list($headers) = self::signHeaders($this->secretKey, $this->keyId, $method, $target, $body, time(), self::newNonce());
        $lines = [];
        foreach ($headers as $k => $v) $lines[] = "$k: $v";
        $ch = curl_init($this->origin . $target);
        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPHEADER => $lines,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_TIMEOUT => $this->timeout,
        ]);
        if ($method !== 'GET') curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
        $raw = curl_exec($ch);
        if ($raw === false) {
            $err = curl_error($ch);
            curl_close($ch);
            throw new RuntimeException("Infini transport error: $err");
        }
        $status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        return [$status, $raw];
    }

    /** Array in, unwrapped data out. Throws InfiniError on HTTP or business failure. */
    public function call($method, $target, $payload = null)
    {
        $body = $payload === null ? '' : json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        list($status, $raw) = $this->request($method, $target, $body);
        return self::unwrap($status, $raw);
    }

    public static function unwrap($status, $raw)
    {
        $body = json_decode($raw, true);
        if (is_array($body) && array_key_exists('code', $body)) {
            if ($status < 200 || $status >= 300 || !($body['code'] === 0 || $body['code'] === '0')) {
                throw new InfiniError($status, $body['code'], $body['message'] ?? '', $body);
            }
            return $body['data'] ?? null;
        }
        if ($status < 200 || $status >= 300) throw new InfiniError($status, null, substr((string)$raw, 0, 300), $body);
        return $body;
    }

    /** HMAC-SHA256 hex over "{timestamp}.{event_id}.{raw_body}". Use file_get_contents('php://input'). */
    public static function verifyWebhook($secret, $timestamp, $eventId, $signature, $rawBody)
    {
        if (!$secret || !$timestamp || !$eventId || !$signature) return false;
        $expected = hash_hmac('sha256', $timestamp . '.' . $eventId . '.' . $rawBody, $secret);
        return hash_equals($expected, strtolower(trim($signature)));
    }
}
