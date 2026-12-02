// Infini merchant API client (Ed25519 v2) and webhook verifier.
// Java 17+, standard library only. Parse JSON with your project's JSON library.
// Backend only.
//
//   InfiniClient infini = new InfiniClient(origin, keyId, privateKeyPem);
//   HttpResponse<String> r = infini.request("POST", "/v2/acquiring/order", orderJson.getBytes(UTF_8));
//   // Check r.statusCode() is 2xx AND the JSON business code == 0, then read `data`.
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.spec.PKCS8EncodedKeySpec;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.StringJoiner;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

public class InfiniClient {
    static final String PROTOCOL = "INFINI-OPENAPI-V2";
    private static final SecureRandom RANDOM = new SecureRandom();

    public static PrivateKey loadKey(String pem) throws Exception {
        pem = pem.trim();
        if (!pem.matches("-----BEGIN PRIVATE KEY-----[A-Za-z0-9+/=\\r\\n]+-----END PRIVATE KEY-----")) {
            throw new IllegalArgumentException("Expected one unencrypted PKCS#8 PEM private key");
        }
        String encoded = pem.replace("-----BEGIN PRIVATE KEY-----", "")
            .replace("-----END PRIVATE KEY-----", "").replaceAll("\\s", "");
        return KeyFactory.getInstance("Ed25519").generatePrivate(
            new PKCS8EncodedKeySpec(Base64.getDecoder().decode(encoded)));
    }

    public static String newNonce() {
        byte[] b = new byte[16];
        RANDOM.nextBytes(b);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(b);
    }

    /** Pure signing function, used by tests. */
    public static Map<String, String> signHeaders(PrivateKey key, String keyId, String method,
            String target, byte[] body, String timestamp, String nonce) throws Exception {
        String digest = "SHA-256=" + Base64.getEncoder().encodeToString(
            MessageDigest.getInstance("SHA-256").digest(body));
        String payload = String.join("\n", PROTOCOL, keyId, method.toUpperCase(java.util.Locale.ROOT),
            target, timestamp, nonce, digest) + "\n";
        Signature signer = Signature.getInstance("Ed25519");
        signer.initSign(key);
        signer.update(payload.getBytes(StandardCharsets.UTF_8));
        Map<String, String> h = new LinkedHashMap<>();
        h.put("X-API-Key-ID", keyId);
        h.put("X-API-Timestamp", timestamp);
        h.put("X-API-Nonce", nonce);
        h.put("Digest", digest);
        h.put("Authorization", "Ed25519 signature=\"" + Base64.getEncoder().encodeToString(signer.sign()) + "\"");
        h.put("Content-Type", "application/json");
        return h;
    }

    /** Build an escaped request target. Sign and send exactly this string. */
    public static String path(String path, Map<String, String> params) {
        if (params == null || params.isEmpty()) return path;
        StringJoiner q = new StringJoiner("&");
        params.forEach((k, v) -> {
            if (v != null) q.add(URLEncoder.encode(k, StandardCharsets.UTF_8) + "=" + URLEncoder.encode(v, StandardCharsets.UTF_8));
        });
        return q.length() == 0 ? path : path + "?" + q;
    }

    private final URI origin;
    private final String keyId;
    private final PrivateKey key;
    private final HttpClient http;

    public InfiniClient(String origin, String keyId, String privateKeyPem) throws Exception {
        this.origin = URI.create(origin.replaceAll("/+$", ""));
        if (!"https".equals(this.origin.getScheme()) || this.origin.getHost() == null
                || this.origin.getRawUserInfo() != null || this.origin.getRawQuery() != null
                || this.origin.getRawFragment() != null || !this.origin.getRawPath().isEmpty()) {
            throw new IllegalArgumentException("Expected an HTTPS API origin");
        }
        if (!keyId.matches("[1-9A-HJ-NP-Za-km-z]{32}")) {
            throw new IllegalArgumentException("Expected a 32-character Base58 Key ID");
        }
        this.keyId = keyId;
        this.key = loadKey(privateKeyPem);
        this.http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15))
            .followRedirects(HttpClient.Redirect.NEVER).build();
    }

    /** One signed request with the exact body bytes (empty array for GET). No retries. */
    public HttpResponse<String> request(String method, String target, byte[] body) throws Exception {
        method = method.toUpperCase(java.util.Locale.ROOT);
        if (!method.matches("[A-Z]+") || !target.startsWith("/v2/")
                || !target.matches("[!-~]+") || target.contains("#")) {
            throw new IllegalArgumentException("Invalid method or escaped /v2/ request target");
        }
        URI uri = URI.create(origin.toString() + target);
        String requestTarget = uri.getRawPath() + (uri.getRawQuery() == null ? "" : "?" + uri.getRawQuery());
        if (!requestTarget.equals(target)) throw new IllegalArgumentException("Target changed");
        Map<String, String> headers = signHeaders(key, keyId, method, requestTarget, body,
            Long.toString(Instant.now().getEpochSecond()), newNonce());
        HttpRequest.Builder req = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(15))
            .method(method, HttpRequest.BodyPublishers.ofByteArray(body));
        headers.forEach(req::header);
        return http.send(req.build(), HttpResponse.BodyHandlers.ofString());
    }

    /** HMAC-SHA256 hex over "{timestamp}.{event_id}.{raw_body}". rawBody = exact bytes received. */
    public static boolean verifyWebhook(String secret, String timestamp, String eventId,
            String signature, byte[] rawBody) throws Exception {
        if (secret == null || secret.isEmpty() || timestamp == null || eventId == null || signature == null) return false;
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        mac.update((timestamp + "." + eventId + ".").getBytes(StandardCharsets.UTF_8));
        byte[] expected = HexFormat.of().formatHex(mac.doFinal(rawBody)).getBytes(StandardCharsets.UTF_8);
        byte[] given = signature.trim().toLowerCase(java.util.Locale.ROOT).getBytes(StandardCharsets.UTF_8);
        return MessageDigest.isEqual(expected, given);
    }
}
