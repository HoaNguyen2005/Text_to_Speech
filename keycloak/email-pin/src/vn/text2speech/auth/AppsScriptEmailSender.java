package vn.text2speech.auth;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.keycloak.email.EmailException;
import org.keycloak.email.EmailSenderProvider;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.UserModel;
import org.keycloak.util.JsonSerialization;

final class AppsScriptEmailSender implements EmailSenderProvider {
    private static final System.Logger LOG = System.getLogger(AppsScriptEmailSender.class.getName());
    private static final Duration TIMEOUT = Duration.ofSeconds(20);
    private static final HttpClient HTTP = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5)).followRedirects(HttpClient.Redirect.NEVER).build();
    private static final Set<String> SCRIPT_ERRORS = Set.of("auth", "request", "replay", "busy", "quota", "send");
    private final KeycloakSession session;
    private final EmailSenderProvider smtp;
    private final String url;
    private final String secret;

    AppsScriptEmailSender(KeycloakSession session, EmailSenderProvider smtp, String url, String secret) {
        this.session = session;
        this.smtp = smtp;
        this.url = url == null ? "" : url.trim();
        this.secret = secret == null ? "" : secret.trim();
    }

    private boolean useAppsScript() {
        var realm = session.getContext().getRealm();
        return realm != null && "tts-local".equals(realm.getName()) && (!url.isEmpty() || !secret.isEmpty());
    }

    @Override
    public void validate(Map<String, String> config) throws EmailException {
        if (useAppsScript()) endpoint();
        else smtp.validate(config);
    }

    @Override
    public void send(Map<String, String> config, UserModel user, String subject, String text, String html) throws EmailException {
        if (useAppsScript()) sendToGmail(user.getEmail(), subject, text, html);
        else smtp.send(config, user, subject, text, html);
    }

    @Override
    public void send(Map<String, String> config, String address, String subject, String text, String html) throws EmailException {
        if (useAppsScript()) sendToGmail(address, subject, text, html);
        else smtp.send(config, address, subject, text, html);
    }

    private URI endpoint() throws EmailException {
        if (!secret.matches("[0-9a-f]{64}") || !url.matches("https://script\\.google\\.com/macros/s/[A-Za-z0-9_-]+/exec")) {
            throw new EmailException("Text2Speech Apps Script transport configuration is invalid.");
        }
        return URI.create(url);
    }

    private void sendToGmail(String address, String subject, String text, String html) throws EmailException {
        URI endpoint = endpoint();
        try {
            String id = UUID.randomUUID().toString();
            String data = JsonSerialization.writeValueAsString(Map.of(
                    "id", id, "time", Instant.now().getEpochSecond(), "to", address == null ? "" : address,
                    "subject", subject, "text", text == null ? "" : text, "html", html == null ? "" : html));
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            String signature = HexFormat.of().formatHex(mac.doFinal(data.getBytes(StandardCharsets.UTF_8)));
            String request = JsonSerialization.writeValueAsString(Map.of("data", data, "signature", signature));
            var response = HTTP.send(HttpRequest.newBuilder(endpoint).timeout(TIMEOUT)
                    .header("Content-Type", "application/json; charset=UTF-8")
                    .POST(HttpRequest.BodyPublishers.ofString(request)).build(), HttpResponse.BodyHandlers.ofString());
            // ContentService serves the POST result at a one-time URL. Only fetch that result with GET.
            if (response.statusCode() == 302 || response.statusCode() == 303) {
                URI result = URI.create(response.headers().firstValue("Location").orElse(""));
                if (!"https".equals(result.getScheme()) || !"script.googleusercontent.com".equals(result.getHost())
                        || result.getUserInfo() != null || result.getPort() != -1) {
                    throw new EmailException("Text2Speech Apps Script web app is unavailable or requires sign-in.");
                }
                response = HTTP.send(HttpRequest.newBuilder(result).timeout(TIMEOUT).GET().build(),
                        HttpResponse.BodyHandlers.ofString());
            }
            if (response.statusCode() != 200 || response.body().length() > 2048) {
                throw new EmailException("Text2Speech Apps Script returned an unexpected HTTP response.");
            }
            Map<?, ?> result = JsonSerialization.readValue(response.body(), Map.class);
            if (!Boolean.TRUE.equals(result.get("ok")) || !id.equals(result.get("id"))) {
                Object reason = result.get("error");
                throw new EmailException("Text2Speech Apps Script refused mail (" +
                        (reason instanceof String code && SCRIPT_ERRORS.contains(code) ? code : "response") + ").");
            }
            LOG.log(System.Logger.Level.INFO, "Text2Speech Gmail transport accepted an email.");
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw new EmailException("Text2Speech Gmail request was interrupted.");
        } catch (IOException | GeneralSecurityException | IllegalArgumentException error) {
            throw new EmailException("Text2Speech Gmail request failed.");
        }
    }

    public void close() { smtp.close(); }
}
