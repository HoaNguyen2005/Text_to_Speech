const assert = require('node:assert/strict');
const express = require('express');
const { randomUUID } = require('node:crypto');
const User = require('../app/models/user.model');
const service = require('../app/services/keycloak.service');
const id = randomUUID();
const row = { _id:'a'.repeat(24), keycloakId:id, email:'old@example.org', fullName:'Old',
    gender:'male', authSyncPending:false, authProvisioning:false, profile_version:1, authSyncVersion:2 };
const identity = { id, email:'new@example.org', emailVerified:false, firstName:'New',
    attributes:{ mongoUserId:[row._id], gender:['female'] } };
const query = value => ({ select:async()=>structuredClone(value) });
User.findOne = filter => query(filter.keycloakId === id ? row : null);
User.findById = async()=>structuredClone(row);
User.findOneAndUpdate = (filter, update) => {
    if (Object.entries(filter).some(([key,value])=>row[key] !== value)) return query(null);
    Object.assign(row,update.$set);
    row.profile_version += update.$inc.profile_version;
    return query(row);
};
let race = false;
service.keycloakService = () => ({ request:async path => {
    assert.equal(path,'/users/'+id);
    if (race) row.profile_version++;
    return structuredClone(identity);
}});
const app = express();
app.use(express.json(), require('../app/routes/auth.route'));
process.env.TTS_PROFILE_SYNC_SECRET = randomUUID();
const server = app.listen(0,'127.0.0.1', async()=>{
    const send = async(secret=process.env.TTS_PROFILE_SYNC_SECRET) => (await fetch(
        'http://127.0.0.1:'+server.address().port+'/profile-sync',
        {method:'POST', headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},
            body:JSON.stringify({id,email:'forged@example.org',role:'admin'})})).status;
    try {
        assert.equal(await send('wrong'),401);
        assert.equal(await send(),204);
        assert.equal(row.email,'old@example.org');
        assert.equal(row.fullName,'New');
        assert.equal(row.gender,'female');
        assert.equal(row.role,undefined);
        identity.emailVerified = true;
        assert.equal(await send(),204);
        assert.equal(row.email,identity.email);
        assert.equal(await send(),204);
        assert.equal(row.profile_version,3);
        race = true;
        identity.firstName = 'Stale';
        assert.equal(await send(),409);
        assert.equal(row.fullName,'New');
        identity.attributes.mongoUserId = ['wrong'];
        assert.equal(await send(),409);
        console.log('PASS: callback authentication, verified email, profile fields, replay, stale update and mapping');
    } catch (error) { console.error(error); process.exitCode=1; }
    finally { server.close(); }
});
