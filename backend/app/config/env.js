const path = require('node:path');
const dotenv = require('dotenv');

// Deployment variables have priority. A root override can select the shared
// database without replacing the credentials used by local provisioning.
const backend = path.resolve(__dirname, '../..');
dotenv.config({
    path: [path.join(backend, '../.env.local'), path.join(backend, '.env')],
    quiet: true,
});
