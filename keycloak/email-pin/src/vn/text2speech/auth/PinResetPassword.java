package vn.text2speech.auth;

import org.keycloak.authentication.AuthenticationFlowContext;
import org.keycloak.authentication.authenticators.resetcred.ResetCredentialEmail;
import org.keycloak.models.DefaultActionTokenKey;
import org.keycloak.models.KeycloakSessionFactory;
import org.keycloak.models.utils.KeycloakModelUtils;
import org.keycloak.models.utils.PostMigrationEvent;
import org.keycloak.services.messages.Messages;
import org.keycloak.authentication.requiredactions.UpdateEmail;

public final class PinResetPassword extends ResetCredentialEmail {
    @Override
    public int order() {
        return EmailPin.PROVIDER_ORDER;
    }

    @Override
    public void authenticate(AuthenticationFlowContext context) {
        var user = context.getUser();
        if (!useNativeFlow(context) && user != null && !context.getSession().singleUseObjects()
                .putIfAbsent("tts-reset:" + context.getRealm().getId() + ":" + user.getId(), 60)) {
            context.forkWithSuccessMessage(new org.keycloak.models.utils.FormMessage(Messages.EMAIL_SENT));
            return;
        }
        super.authenticate(context);
    }

    @Override
    public void postInit(KeycloakSessionFactory factory) {
        super.postInit(factory);
        // Realm imports do not update existing databases. Apply only the app's mail settings.
        factory.register(event -> {
            if (!(event instanceof PostMigrationEvent)) return;
            KeycloakModelUtils.runJobInTransaction(factory, session -> {
                var realm = session.realms().getRealmByName("tts-local");
                if (!EmailPin.enabled(realm)) return;
                session.getContext().setRealm(realm);
                if (!"text2speech".equals(realm.getEmailTheme())) realm.setEmailTheme("text2speech");
                if (!realm.isVerifyEmail()) realm.setVerifyEmail(true);
                if (realm.getActionTokenGeneratedByUserLifespan() != EmailPin.LIFETIME)
                    realm.setActionTokenGeneratedByUserLifespan(EmailPin.LIFETIME);
                var action = realm.getRequiredActionProviderByAlias("UPDATE_EMAIL");
                if (action == null) throw new IllegalStateException("UPDATE_EMAIL provider missing");
                if (!action.isEnabled()) {
                    action.setEnabled(true);
                    realm.updateRequiredActionProvider(action);
                }
                var config = realm.getRequiredActionConfigByAlias("UPDATE_EMAIL");
                if (config == null) {
                    config = new org.keycloak.models.RequiredActionConfigModel();
                    config.setAlias(action.getAlias());
                    config.setProviderId(action.getProviderId());
                }
                var values = new java.util.HashMap<String,String>();
                if (config.getConfig() != null) values.putAll(config.getConfig());
                values.put(UpdateEmail.CONFIG_VERIFY_EMAIL, "true");
                values.put("emailResendCooldownSeconds", "60");
                if (!values.equals(config.getConfig())) {
                    config.setConfig(values);
                    realm.updateRequiredActionConfig(config);
                }
            });
        });
    }

    private boolean useNativeFlow(AuthenticationFlowContext context) {
        return !EmailPin.enabled(context.getRealm()) || (context.getUser() != null && context.getUser().getId().equals(
                context.getAuthenticationSession().getAuthNote(DefaultActionTokenKey.ACTION_TOKEN_USER_ID)));
    }

}
