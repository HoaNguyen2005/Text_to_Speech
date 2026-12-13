/**
 * Text2Speech email transport. Configure TTS_APPS_SCRIPT_SECRET in Script Properties.
 * The email body and subject are rendered by Keycloak before signing the request.
 */
function doPost(event) {
  const raw = event && event.postData && event.postData.contents;
  if (!raw || raw.length > 180000) return result_({ ok: false, error: 'request' });

  const secret = PropertiesService.getScriptProperties().getProperty('TTS_APPS_SCRIPT_SECRET');
  if (!secret || !/^[0-9a-f]{64}$/.test(secret)) return result_({ ok: false, error: 'auth' });
  const envelope = parse_(raw);
  if (!envelope || typeof envelope.data !== 'string' || typeof envelope.signature !== 'string' ||
      !/^[0-9a-f]{64}$/.test(envelope.signature)) return result_({ ok: false, error: 'auth' });

  const expected = Utilities.computeHmacSha256Signature(envelope.data, secret, Utilities.Charset.UTF_8)
    .map(byte => (byte & 255).toString(16).padStart(2, '0')).join('');
  let difference = 0;
  for (let index = 0; index < expected.length; index++) {
    difference |= expected.charCodeAt(index) ^ envelope.signature.charCodeAt(index);
  }
  if (difference !== 0) return result_({ ok: false, error: 'auth' });

  const message = parse_(envelope.data);
  const now = Math.floor(Date.now() / 1000);
  if (!message || typeof message.id !== 'string' ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(message.id) ||
      !Number.isInteger(message.time) || message.time < now - 90 || message.time > now + 15 ||
      typeof message.to !== 'string' || message.to.length > 254 ||
      !/^[^\s,;<>@"\\]+@[^\s,;<>@"\\]+\.[^\s,;<>@"\\]+$/.test(message.to) ||
      typeof message.subject !== 'string' || !message.subject || message.subject.length > 300 ||
      /[\r\n]/.test(message.subject) || typeof message.text !== 'string' || typeof message.html !== 'string' ||
      (!message.text && !message.html)) {
    return result_({ ok: false, error: 'request' });
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(2500)) return result_({ ok: false, error: 'busy' });
  try {
    const requests = CacheService.getScriptCache();
    const key = 'mail:' + message.id;
    if (requests.get(key)) return result_({ ok: false, error: 'replay' });
    requests.put(key, '1', 120);
  } finally {
    lock.releaseLock();
  }

  try {
    if (MailApp.getRemainingDailyQuota() < 1) return result_({ ok: false, error: 'quota' });
    const options = { name: 'Text2Speech' };
    if (message.html) options.htmlBody = message.html;
    MailApp.sendEmail(message.to, message.subject, message.text, options);
    return result_({ ok: true, id: message.id });
  } catch (_error) {
    // The platform error may include email addresses. Do not echo or log it.
    return result_({ ok: false, error: 'send' });
  }
}

function parse_(text) {
  try { return JSON.parse(text); } catch (_error) { return null; }
}

function result_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}
