package vn.text2speech.auth;

import org.keycloak.authentication.FormContext;
import org.keycloak.authentication.forms.RegistrationUserCreation;
import org.keycloak.models.UserModel;

public final class PinRegistration extends RegistrationUserCreation {
    @Override
    public int order() {
        return EmailPin.PROVIDER_ORDER;
    }

    @Override
    public void success(FormContext context) {
        super.success(context);
        if (EmailPin.enabled(context.getRealm())) {
            // Keep the action on the account if the registrant closes this browser tab.
            context.getUser().addRequiredAction(UserModel.RequiredAction.VERIFY_EMAIL);
        }
    }
}
