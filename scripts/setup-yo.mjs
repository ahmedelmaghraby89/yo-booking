// Fills in what the Yo Wellness site already says about the studio. It creates
// no login: open /setup afterwards to choose the owner email and password.
// Capacity and prices aren't published, so set them in Admin before opening.
import { whatsappNumber } from '../src/services/instapay.js';
import { openDb, getSetting, setSetting } from '../src/db/index.js';

const db = openDb();
if (getSetting(db, 'setup_complete', '0') === '1' || db.prepare('SELECT 1 FROM class_types').get()) {
  console.log('Studio details are already there; left as they are.');
} else db.transaction(() => {
  const settings = {
    studio_name: 'Yo Wellness',
    studio_tagline: 'Not a studio. A ritual. Choose what calls to you.',
    timezone: 'Africa/Cairo',
    currency: 'EGP',
    brand_color: '#333333',
    studio_website: 'https://yo-wellness.myshopify.com',
    instapay_address: process.env.INSTAPAY_ADDRESS || '',
    instapay_link: process.env.INSTAPAY_LINK || '',
    whatsapp_number: whatsappNumber(process.env.WHATSAPP_NUMBER) || '',
  };
  for (const [k, v] of Object.entries(settings)) setSetting(db, k, v);
  db.prepare('INSERT INTO instructors (name) VALUES (?)').run('Yomna');
  db.prepare('INSERT INTO locations (name, timezone) VALUES (?, ?)').run('Alexandria', 'Africa/Cairo');
  const add = db.prepare('INSERT INTO class_types (name, description, duration_min, capacity, drop_in_price_cents, color) VALUES (?, ?, ?, 10, 0, ?)');
  add.run('Morning Flow', 'Energising yoga flow to start your week.', 60, '#8a7350');
  add.run('Restorative', 'Slow, grounding practice for deep release.', 60, '#6f8064');
  add.run('Breathwork', '20-minute pranayama and meditation.', 20, '#5f7488');
})();
console.log('Open /setup to create the owner login if you have not yet.');
db.close();
