Text2Speech • ${msg("ttsSecurity")}

${msg(kind)}
${msg(kind+"Body")}

<#if pin??>
${pin}
${msg("ttsPinTime")}
<#elseif link??>
${msg(kind+"Button")}
${link?no_esc}
${msg("ttsTime",linkExpiration)}
</#if>
<#if kind != "ttsChanged">

${msg("ttsIgnore")}
</#if>
