// Fills an empty database for a throwaway test site: sample data plus an
// owner login whose password comes from the host's settings.
import { openDb, setSetting } from '../src/db/index.js';
import { createUser } from '../src/services/auth.js';

const password = process.env.PREVIEW_OWNER_PASSWORD || '';
if (password.length < 12) {
  console.error('PREVIEW_MODE needs PREVIEW_OWNER_PASSWORD, at least 12 characters.');
  process.exit(1);
}
await import('./seed-yo.mjs');
const db = openDb();
createUser(db, { email: 'owner@example.com', password, name: 'Owner', role: 'owner' });
setSetting(db, 'setup_complete', '1');
db.close();
