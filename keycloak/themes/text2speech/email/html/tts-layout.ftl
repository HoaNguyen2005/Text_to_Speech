<!doctype html>
<html lang="${msg("ttsLang")}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${msg(kind)}</title>
<style>
@media (prefers-color-scheme:dark){
  body,.canvas{background:#141312!important}
  .card{background:#211e1c!important;border-color:#403933!important}
  .title{color:#faf4ea!important}
  .copy{color:#e1d9ce!important}
  .note{color:#c0b6a8!important}
  .code{color:#ffab97!important;background:#39221c!important;border-color:#854335!important}
  .fallback{color:#ff9a83!important}
}
@media(max-width:480px){.pad{padding:26px 20px!important}.title{font-size:24px!important}}
</style>
</head>
<body style="margin:0;background:#f6f3ee;font-family:'Be Vietnam Pro','Segoe UI',Arial,sans-serif">
<table class="canvas" role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f6f3ee">
<tr><td align="center" style="padding:32px 12px">
<table class="card" width="100%" role="presentation" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:540px;border:1px solid #e2dcd0;border-radius:22px;overflow:hidden">
<tr><td bgcolor="#1c1917" style="border-radius:21px 21px 0 0;padding:22px 28px;color:#fff8ef">
<table role="presentation" cellspacing="0" cellpadding="0"><tr>
<td width="44" height="44" align="center" bgcolor="#b43424" style="border-radius:13px;font-size:0">
<#list [10,20,28,16,9] as h><span style="display:inline-block;vertical-align:middle;margin:0 1.5px;background:#fff;width:3px;height:${h}px;border-radius:3px"></span></#list>
</td>
<td style="padding-left:12px;font-size:21px;letter-spacing:-.6px;font-weight:750">Text2Speech<span style="color:#ff795f">.</span></td>
</tr></table></td></tr>
<tr><td class="pad" style="padding:36px 34px">
<div class="fallback" style="font-size:11px;color:#b43424;font-weight:700;letter-spacing:1.7px;text-transform:uppercase">${msg("ttsSecurity")}</div>
<h1 class="title" style="font-size:28px;color:#1c1917;letter-spacing:-.6px;line-height:1.3;margin:10px 0 14px">${msg(kind)}</h1>
<p class="copy" style="font-size:16px;line-height:1.65;color:#484039;margin:0">${msg(kind+"Body")}</p>
<#if pin??>
<div class="code" dir="ltr" style="background:#fff3ee;border:1px solid #efc4b9;border-radius:14px;padding:20px 0 20px 8px;text-align:center;color:#a12b1d;font:bold 34px monospace;letter-spacing:8px;margin:24px 0 14px">${pin}</div>
<div class="note" style="font-size:14px;color:#655c53;line-height:1.6">${msg("ttsPinTime")}</div>
<#elseif link??>
<table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0 12px"><tr><td bgcolor="#b43424" style="border-radius:10px">
<a href="${link}" style="display:inline-block;color:white;padding:15px 23px;font-weight:700;font-size:16px;text-decoration:none">${msg(kind+"Button")} &#8594;</a>
</td></tr></table>
<p class="note" style="color:#655c53;font-size:14px">${msg("ttsTime",linkExpiration)}</p>
<div class="note" style="font-size:12px;line-height:1.6;color:#655c53;overflow-wrap:anywhere">${msg("ttsLink")}<br><a class="fallback" href="${link}" style="color:#a12b1d;word-break:break-all">${link}</a></div>
</#if>
<#if kind != "ttsChanged">
<div class="note" style="margin-top:24px;border-top:1px solid #e2dcd0;padding-top:18px;font-size:13px;line-height:1.6;color:#655c53">${msg("ttsIgnore")}</div>
</#if>
</td></tr></table>
<p class="note" style="font-size:12px;color:#665e56;margin:20px 0">Text2Speech &nbsp; · &nbsp; ${msg("ttsBrand")}</p>
</td></tr></table>
</body></html>
