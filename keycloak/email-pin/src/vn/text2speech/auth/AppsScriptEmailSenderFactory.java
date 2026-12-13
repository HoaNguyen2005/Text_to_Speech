package vn.text2speech.auth;

import org.keycloak.Config;
import org.keycloak.email.DefaultEmailSenderProviderFactory;
import org.keycloak.email.EmailSenderProvider;
import org.keycloak.email.EmailSenderProviderFactory;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.KeycloakSessionFactory;

public final class AppsScriptEmailSenderFactory implements EmailSenderProviderFactory {
    private final DefaultEmailSenderProviderFactory smtp = new DefaultEmailSenderProviderFactory();

    public String getId() { return "tts-apps-script"; }
    public void init(Config.Scope config) { smtp.init(config); }
    public void postInit(KeycloakSessionFactory factory) { smtp.postInit(factory); }
    public void close() { smtp.close(); }

    public EmailSenderProvider create(KeycloakSession session) {
        return new AppsScriptEmailSender(session, smtp.create(session), System.getenv("TTS_APPS_SCRIPT_URL"),
                System.getenv("TTS_APPS_SCRIPT_SECRET"));
    }
}
