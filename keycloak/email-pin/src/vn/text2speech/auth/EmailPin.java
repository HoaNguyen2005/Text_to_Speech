package vn.text2speech.auth;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import jakarta.ws.rs.core.MultivaluedMap;
import jakarta.ws.rs.core.Response;
import org.keycloak.common.util.Time;
import org.keycloak.email.EmailException;
import org.keycloak.email.EmailTemplateProvider;
import org.keycloak.forms.login.LoginFormsProvider;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.RealmModel;
import org.keycloak.models.SingleUseObjectProvider;
import org.keycloak.models.UserModel;
import org.keycloak.sessions.AuthenticationSessionModel;

final class EmailPin {
    static final int PROVIDER_ORDER = 100;
    static final int LIFETIME = 300;
    private static final int SEND_COOLDOWN = 60;
    private static final int MAX_ATTEMPTS = 5;
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final System.Logger LOG = System.getLogger(EmailPin.class.getName());

    enum Purpose {
        REGISTER("ttsPinRegister"),
        CHANGE("ttsPinChange");

        final String title;
        Purpose(String title) {
            this.title = title;
        }
    }

    private final KeycloakSession session;
    private final AuthenticationSessionModel auth;
    private final UserModel user;
    private final Purpose purpose;
    private final SingleUseObjectProvider store;
    private final String note;
    private final String account;

    EmailPin(KeycloakSession session, AuthenticationSessionModel auth, UserModel user, Purpose purpose) {
        this.session = session;
        this.auth = auth;
        this.user = user;
        this.purpose = purpose;
        store = session.singleUseObjects();
        note = "tts-email-pin:" + purpose.name();
        account = "tts-email-pin:" + auth.getRealm().getId() + ":" + (user == null ? "" : user.getId());
    }

    static boolean enabled(RealmModel realm) {
        return realm != null && "tts-local".equals(realm.getName())
                && Boolean.parseBoolean(System.getenv("TTS_EMAIL_PIN_ENABLED"));
    }

    String start() {
        if (auth.getAuthNote(note) != null) return null;
        return send();
    }

    String send() {
        if (user == null || !user.isEnabled() || user.getEmail() == null || user.getEmail().isBlank()) {
            return "ttsPinUnavailable";
        }
        String email = user.getEmail();
        String prefix = "tts-email-pin:ip:" + auth.getRealm().getId() + ":" + session.getContext().getConnection().getRemoteAddr();
        if (!store.putIfAbsent(account + ":" + purpose.name() + ":send", SEND_COOLDOWN) || !reserveSlot(prefix, 30, LIFETIME)) {
            return "ttsPinCooldown";
        }

        String code = String.format(Locale.ROOT, "%06d", RANDOM.nextInt(1_000_000));
        try {
            session.getProvider(EmailTemplateProvider.class).setRealm(auth.getRealm()).setAuthenticationSession(auth)
                    .setUser(user).send(purpose.title + "Subject", "tts-pin.ftl",
                            new java.util.HashMap<>(Map.of("pin", code, "purpose", purpose.title)));
        } catch (EmailException error) {
            // SMTP errors can include recipient addresses. Keep them out of the PIN flow logs.
            LOG.log(System.Logger.Level.WARNING, "Could not send a Text2Speech verification code via realm SMTP.");
            return "ttsPinDeliveryFailed";
        }

        String id = UUID.randomUUID().toString();
        String old = auth.getAuthNote(note);
        if (old != null) store.remove(stateKey(old));
        store.put(stateKey(id), LIFETIME, Map.of("email", email, "digest", digest(id + code),
                "expires", Integer.toString(Time.currentTime() + LIFETIME)));
        auth.setAuthNote(note, id);
        return null;
    }

    boolean verify(String code) {
        if (user == null || !user.isEnabled() || code == null || !code.matches("[0-9]{6}")) return false;
        String id = auth.getAuthNote(note);
        if (id == null) return false;
        String key = stateKey(id);
        Map<String, String> state = store.get(key);
        if (state == null || Time.currentTime() >= Integer.parseInt(state.get("expires"))
                || !state.get("email").equals(user.getEmail())
                || !reserveSlot(key + ":attempt", MAX_ATTEMPTS, LIFETIME)) {
            return false;
        }
        boolean matches = MessageDigest.isEqual(digest(id + code).getBytes(StandardCharsets.US_ASCII),
                state.get("digest").getBytes(StandardCharsets.US_ASCII));
        if (!matches || store.remove(key) == null) return false;
        auth.removeAuthNote(note);
        return true;
    }

    Response form(LoginFormsProvider form, String error) {
        String id = auth.getAuthNote(note);
        Map<String,String> state = id == null ? null : store.get(stateKey(id));
        int wait = state == null ? 0 : Integer.parseInt(state.get("expires")) - LIFETIME + SEND_COOLDOWN - Time.currentTime();
        form.setAttribute("pinWait", Math.max(0, wait));
        form.setAttribute("pinTitle", purpose.title);
        form.setAttribute("pinCanCancel", purpose == Purpose.CHANGE);
        if (error != null) form.setError(error);
        return form.createForm("tts-email-pin.ftl");
    }

    static boolean resend(MultivaluedMap<String, String> form) {
        return "resend".equals(form.getFirst("pinAction"));
    }

    private boolean reserveSlot(String prefix, int count, int seconds) {
        for (int slot = 0; slot < count; slot++) {
            if (store.putIfAbsent(prefix + ":" + slot, seconds)) return true;
        }
        return false;
    }

    private String stateKey(String id) {
        return account + ":" + purpose.name() + ":code:" + id;
    }

    private static String digest(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }
}
