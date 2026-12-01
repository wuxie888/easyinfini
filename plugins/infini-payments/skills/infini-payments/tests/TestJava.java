import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.PrivateKey;
import java.util.Map;
import java.util.LinkedHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

// Minimal vector check without a JSON library: vectors are re-emitted by tests/run_all.sh as TSV.
public class TestJava {
    public static void main(String[] a) throws Exception {
        PrivateKey key = InfiniClient.loadKey(Files.readString(Path.of("tests/test-private.pem")));
        int fails = 0;
        for (String line : Files.readAllLines(Path.of("/tmp/java_vectors.tsv"))) {
            String[] f = line.split("\t", -1);
            if (f[0].equals("case")) {
                // case name keyId ts nonce method target bodyB64 signingB64 digest auth
                byte[] body = java.util.Base64.getDecoder().decode(f[7]);
                Map<String, String> h = InfiniClient.signHeaders(key, f[2], f[5], f[6], body, f[3], f[4]);
                boolean ok = h.get("Authorization").equals(f[10]) && h.get("Digest").equals(f[9]);
                if (!ok) fails++;
                System.out.println((ok ? "PASS" : "FAIL") + " java sign " + f[1]);
            } else if (f[0].equals("webhook")) {
                byte[] body = java.util.Base64.getDecoder().decode(f[5]);
                boolean ok = InfiniClient.verifyWebhook(f[1], f[2], f[3], f[4], body)
                    && !InfiniClient.verifyWebhook(f[1], f[2], f[3], f[4], (new String(body, StandardCharsets.UTF_8) + " ").getBytes(StandardCharsets.UTF_8));
                if (!ok) fails++;
                System.out.println((ok ? "PASS" : "FAIL") + " java webhook valid+tampered");
            }
        }
        Map<String, String> p = new LinkedHashMap<>();
        p.put("page", "1"); p.put("page_size", "10"); p.put("status", "paid");
        boolean ok = InfiniClient.path("/v2/acquiring/order/list", p).equals("/v2/acquiring/order/list?page=1&page_size=10&status=paid");
        if (!ok) fails++;
        System.out.println((ok ? "PASS" : "FAIL") + " java path builder");
        System.exit(fails == 0 ? 0 : 1);
    }
}
