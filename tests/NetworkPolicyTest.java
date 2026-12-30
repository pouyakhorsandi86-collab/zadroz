package ir.zadrooz.app;

public final class NetworkPolicyTest {
    public static void main(String[] args) {
        for (String origin : new String[]{"https://staging.example.org", "http://127.0.0.1:3000"}) {
            String entry = origin + "/app/?android=1";
            NetworkPolicy policy = new NetworkPolicy(entry);
            assert policy.allows(entry, "GET", true);
            assert policy.allows(origin + "/app/zadroz-config.js", "GET", false);
            assert policy.allows(origin + "/api/v1/orders", "GET", false);
            assert policy.allows(origin + "/api/v1/orders", "POST", false);
            assert policy.allows("data:image/png;base64,", "GET", false);
            assert !policy.allows(entry, "POST", true);
            assert !policy.allows(origin + "/api/v1/orders", "DELETE", false);
            assert !policy.allows(origin + "/api/v1/orders", "GET", true);
            assert !policy.allows(origin + "/app/zadroz-config.js", "POST", false);
            for (String url : new String[]{"https://other.invalid/api/v1/orders", "file:///local",
                    "content://local", "data:text/html,", origin + "/other"}) {
                assert !policy.allows(url, "GET", true);
                assert !policy.allows(url, "GET", false);
            }
        }
    }
}
