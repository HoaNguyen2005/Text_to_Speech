package vn.text2speech;

import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.Set;
import java.util.logging.Logger;
import org.keycloak.Config;
import org.keycloak.events.*;
import org.keycloak.events.admin.AdminEvent;
import org.keycloak.models.*;

public final class ProfileSync implements EventListenerProviderFactory {
    private static final Logger LOG = Logger.getLogger(ProfileSync.class.getName());
    private static final String URL = System.getenv("TTS_PROFILE_SYNC_URL");
    private static final String SECRET = System.getenv("TTS_PROFILE_SYNC_SECRET");
    private static final Set<String> EVENTS = Set.of("UPDATE_EMAIL", "VERIFY_EMAIL", "UPDATE_PROFILE");
    private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

    public String getId() { return "tts-profile-sync"; }
    public boolean isGlobal() { return true; }
    public void init(Config.Scope config) {}
    public void postInit(KeycloakSessionFactory factory) {}
    public void close() {}

    public EventListenerProvider create(KeycloakSession session) {
        return new EventListenerProvider() {
            public void close() {}
            public void onEvent(AdminEvent event, boolean includeRepresentation) {}
            public void onEvent(Event event) {
                if (event.getError() != null || event.getUserId() == null || !EVENTS.contains(event.getType().name())) return;
                RealmModel realm = session.getContext().getRealm();
                if (realm == null || !"tts-local".equals(realm.getName()) || !realm.getId().equals(event.getRealmId())) return;
                UserModel user = session.users().getUserById(realm, event.getUserId());
                if (user == null || user.isServiceAccount() || user.getEmail() == null) return;

                String name = user.getFirstName();
                if (name != null && !name.isBlank() && !name.equals(user.getFirstAttribute("fullName"))) {
                    user.setSingleAttribute("fullName", name.trim());
                }
                // UpdateEmailActionTokenHandler marks the email verified just after publishing UPDATE_EMAIL.
                // Recheck the final state before committing, while Keycloak still owns this transaction.
                session.getTransactionManager().enlistPrepare(new AbstractKeycloakTransaction() {
                    protected void rollbackImpl() {}
                    protected void commitImpl() {
                        if (!user.isEmailVerified() || user.getEmail() == null) return;
                        String email = user.getEmail().trim().toLowerCase(java.util.Locale.ROOT);
                        String login = user.getUsername();
                        if (email.isEmpty() || !login.contains("@") || login.equals(email)) return;
                        UserModel other = session.users().getUserByUsername(realm, email);
                        if (other != null && !other.getId().equals(user.getId())) throw new ModelDuplicateException();
                        user.setUsername(email);
                    }
                });
                if (URL == null || URL.isBlank() || SECRET == null || SECRET.length() < 32
                        || user.getFirstAttribute("mongoUserId") == null) return;
                String id = user.getId();
                session.getTransactionManager().enlistAfterCompletion(new AbstractKeycloakTransaction() {
                    protected void rollbackImpl() {}
                    protected void commitImpl() { notifyBackend(id); }
                });
            }
        };
    }

    private static void notifyBackend(String id) {
        try {
            URI uri = URI.create(URL);
            if (!"https".equals(uri.getScheme()) && !"host.docker.internal".equals(uri.getHost())) {
                throw new IllegalArgumentException();
            }
            HttpRequest request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(90))
                .header("Authorization", "Bearer " + SECRET).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString("{\"id\":\"" + java.util.UUID.fromString(id) + "\"}")).build();
            HTTP.sendAsync(request, HttpResponse.BodyHandlers.discarding()).whenComplete((response, error) -> {
                if (error != null || response.statusCode() != 204) LOG.warning("Profile sync deferred until next application request");
            });
        } catch (RuntimeException ex) { LOG.warning("Check profile sync configuration"); }
    }
}
