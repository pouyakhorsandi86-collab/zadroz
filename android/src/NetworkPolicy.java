package ir.zadrooz.app;

/** Exact routes for the embedded client. No arbitrary third-party browsing. */
final class NetworkPolicy {
    private final String start;
    private final String config;
    private final String orders;

    NetworkPolicy(String entry) {
        String origin = java.net.URI.create(entry).resolve("/").toString();
        start = entry;
        config = origin + "app/zadroz-config.js";
        orders = origin + "api/v1/orders";
    }

    boolean allows(String url, String method, boolean mainFrame) {
        boolean get = "GET".equals(method);
        if (mainFrame) return get && start.equals(url);
        if (orders.equals(url)) return get || "POST".equals(method);
        if (!get) return false;
        return config.equals(url) || url.startsWith("data:image/")
            || url.startsWith("data:font/woff2;") || url.startsWith("data:application/manifest+json,");
    }
}
