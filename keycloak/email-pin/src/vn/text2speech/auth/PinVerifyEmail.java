package vn.text2speech.auth;

import org.keycloak.authentication.RequiredActionContext;
import org.keycloak.authentication.requiredactions.VerifyEmail;
import org.keycloak.events.EventType;

public final class PinVerifyEmail extends VerifyEmail {
    @Override
    public int order() {
        return EmailPin.PROVIDER_ORDER;
    }

    @Override
    public void requiredActionChallenge(RequiredActionContext context) {
        if (!EmailPin.enabled(context.getRealm()) || context.getUser().isEmailVerified()) {
            super.requiredActionChallenge(context);
            return;
        }
        EmailPin pin = pin(context);
        context.challenge(pin.form(context.form(), pin.start()));
    }

    @Override
    public void processAction(RequiredActionContext context) {
        if (!EmailPin.enabled(context.getRealm()) || context.getUser().isEmailVerified()) {
            super.processAction(context);
            return;
        }
        var form = context.getHttpRequest().getDecodedFormParameters();
        EmailPin pin = pin(context);
        if (EmailPin.resend(form)) {
            context.challenge(pin.form(context.form(), pin.send()));
        } else if (pin.verify(form.getFirst("pin"))) {
            context.getUser().setEmailVerified(true);
            context.getEvent().clone().event(EventType.VERIFY_EMAIL).user(context.getUser()).success();
            context.success();
        } else {
            context.challenge(pin.form(context.form(), "ttsPinInvalid"));
        }
    }

    private EmailPin pin(RequiredActionContext context) {
        return new EmailPin(context.getSession(), context.getAuthenticationSession(), context.getUser(), EmailPin.Purpose.REGISTER);
    }
}
