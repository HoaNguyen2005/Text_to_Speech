package vn.text2speech.auth;

import org.keycloak.authentication.RequiredActionContext;
import org.keycloak.authentication.RequiredActionProvider;
import org.keycloak.authentication.requiredactions.UpdatePassword;
import org.keycloak.common.util.Time;
import org.keycloak.models.Constants;
import org.keycloak.models.KeycloakSession;

public final class PinChangePassword extends UpdatePassword {
    private static final String GRANT = "tts-email-pin:change-grant";

    @Override
    public int order() {
        return EmailPin.PROVIDER_ORDER;
    }

    @Override
    public RequiredActionProvider create(KeycloakSession session) {
        return new PinChangePassword();
    }

    @Override
    public int getMaxAuthAge(KeycloakSession session) {
        if (session != null && EmailPin.enabled(session.getContext().getRealm())) return 0;
        return super.getMaxAuthAge(session);
    }

    @Override
    public void requiredActionChallenge(RequiredActionContext context) {
        if (!requiresPin(context) || verified(context)) {
            super.requiredActionChallenge(context);
            return;
        }
        EmailPin pin = pin(context);
        context.challenge(pin.form(context.form(), pin.start()));
    }

    @Override
    public void processAction(RequiredActionContext context) {
        var auth = context.getAuthenticationSession();
        if (!requiresPin(context) || verified(context)) {
            boolean notify = EmailPin.enabled(context.getRealm()) && context.getUser().isEmailVerified()
                    && context.getUser().credentialManager().isConfiguredFor("password");
            super.processAction(context);
            if (context.getStatus() == RequiredActionContext.Status.SUCCESS) {
                auth.removeAuthNote(GRANT);
                if (notify) {
                    try {
                        context.getSession().getProvider(org.keycloak.email.EmailTemplateProvider.class)
                            .setRealm(context.getRealm()).setAuthenticationSession(auth).setUser(context.getUser())
                            .send("ttsChangedSubject", "tts-changed.ftl", new java.util.HashMap<>());
                    } catch (org.keycloak.email.EmailException error) {
                        System.getLogger(getClass().getName()).log(System.Logger.Level.WARNING,
                                "Password change notification could not be sent.");
                    }
                }
            }
            return;
        }
        var form = context.getHttpRequest().getDecodedFormParameters();
        EmailPin pin = pin(context);
        if ("cancel".equals(form.getFirst("pinAction"))) {
            auth.removeAuthNote(GRANT);
            context.cancel();
        } else if (EmailPin.resend(form)) {
            context.challenge(pin.form(context.form(), pin.send()));
        } else if (pin.verify(form.getFirst("pin"))) {
            auth.setAuthNote(GRANT, grantPrefix(context) + (Time.currentTime() + EmailPin.LIFETIME));
            super.requiredActionChallenge(context);
        } else {
            context.challenge(pin.form(context.form(), "ttsPinInvalid"));
        }
    }

    private boolean requiresPin(RequiredActionContext context) {
        return EmailPin.enabled(context.getRealm())
                && getId().equals(context.getAuthenticationSession().getClientNote(Constants.KC_ACTION));
    }

    private boolean verified(RequiredActionContext context) {
        String grant = context.getAuthenticationSession().getAuthNote(GRANT);
        String prefix = grantPrefix(context);
        return grant != null && grant.startsWith(prefix)
                && Time.currentTime() < Integer.parseInt(grant.substring(prefix.length()));
    }

    private String grantPrefix(RequiredActionContext context) {
        return context.getUser().getId() + "\n" + context.getUser().getEmail() + "\n";
    }

    private EmailPin pin(RequiredActionContext context) {
        return new EmailPin(context.getSession(), context.getAuthenticationSession(), context.getUser(), EmailPin.Purpose.CHANGE);
    }
}
