<#import "template.ftl" as layout>
<@layout.registrationLayout; section>
  <#if section = "header">
    ${msg(pinTitle)}
  <#elseif section = "form">
    <p id="tts-pin-help">${msg("ttsPinHelp")}</p>
    <form id="tts-email-pin-form" action="${url.loginAction}" method="post" class="${properties.kcFormClass!}">
      <div class="${properties.kcFormGroupClass!}">
        <label for="pin" class="${properties.kcLabelClass!}">${msg("ttsPinLabel")}</label>
        <input id="pin" name="pin" type="text" inputmode="numeric" autocomplete="one-time-code"
               pattern="[0-9]{6}" maxlength="6" required autofocus aria-describedby="tts-pin-help"
               class="${properties.kcInputClass!}" />
      </div>
      <div class="${properties.kcFormGroupClass!}">
        <button type="submit" name="pinAction" value="verify"
                class="${properties.kcButtonClass!} ${properties.kcButtonPrimaryClass!} ${properties.kcButtonBlockClass!}">${msg("ttsPinVerify")}</button>
      </div>
      <div class="${properties.kcFormGroupClass!}">
        <button id="tts-resend" type="submit" name="pinAction" value="resend" formnovalidate data-wait="${pinWait?c}"
                class="${properties.kcButtonClass!} ${properties.kcButtonDefaultClass!}">${msg("ttsPinResend")}<span></span></button>
        <#if pinCanCancel>
          <button type="submit" name="pinAction" value="cancel" formnovalidate
                  class="${properties.kcButtonClass!} ${properties.kcButtonDefaultClass!}">${msg("doCancel")}</button>
        </#if>
      </div>
    </form>
  </#if>
</@layout.registrationLayout>
