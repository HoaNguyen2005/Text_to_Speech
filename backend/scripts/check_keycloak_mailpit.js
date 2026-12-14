const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { createAdminClient, loadLocalConfig } = require('./lib/keycloak-local');

async function getMailpit(path) {
    const response = await fetch(`http://localhost:8025/api/v1${path}`, {
        signal: AbortSignal.timeout(5000)
    });
    assert.ok(response.ok, `Mailpit returned HTTP ${response.status}.`);
    return response.json();
}

async function checkMailpit() {
    const admin = createAdminClient(loadLocalConfig());
    const { body: realm } = await admin.request('');
    assert.equal(realm.smtpServer?.host, 'mailpit', 'This check requires the local Mailpit SMTP host.');
    assert.equal(realm.smtpServer?.port, '1025', 'This check requires the local Mailpit SMTP port.');
    await getMailpit('/messages?limit=1');

    const username = `mailpit-check-${randomUUID()}`;
    const email = `${username}@tts.local`;
    const { response } = await admin.request('/users', {
        method: 'POST',
        body: JSON.stringify({ username, email, enabled: true, firstName: 'Mailpit', lastName: 'Check' })
    });
    assert.equal(response.status, 201, 'Keycloak must create the temporary account.');
    const location = response.headers.get('location') || '';
    const userId = new URL(location, admin.base).pathname.split('/').pop();
    assert.match(userId, /^[a-z0-9-]+$/i, 'Keycloak must return the temporary account ID.');
    const userPath = `/users/${encodeURIComponent(userId)}`;

    try {
        await admin.request(`${userPath}/execute-actions-email?lifespan=60`, {
            method: 'PUT',
            body: JSON.stringify(['UPDATE_PASSWORD'])
        });

        for (let attempt = 0; attempt < 10; attempt++) {
            const inbox = await getMailpit('/messages?limit=50');
            const match = inbox.messages.find(({ To }) => To?.some(({ Address }) => Address === email));
            if (match) {
                const message = await getMailpit(`/message/${encodeURIComponent(match.ID)}`);
                const actionPath = `/realms/${encodeURIComponent(admin.realm)}/login-actions/action-token`;
                assert.ok(`${message.Text || ''} ${message.HTML || ''}`.includes(actionPath),
                    'The message must contain a Keycloak action link.');
                return;
            }
            await delay(500);
        }
        throw new Error('Mailpit did not receive the test message.');
    } finally {
        await admin.request(userPath, { method: 'DELETE' });
    }
}

checkMailpit()
    .then(() => console.log('OK: Keycloak sent the test message through local Mailpit.'))
    .catch((error) => {
        console.error(error.message, error.cause?.code || '');
        process.exitCode = 1;
    });
