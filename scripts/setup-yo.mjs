// Fills in what the Yo Wellness site already says about the studio. It creates
// no login: open /setup afterwards to choose the owner email and password.
// Prices, passes and terms are the studio's price list. Capacity isn't
// published, so set it in Admin before opening.
import { whatsappNumber } from '../src/services/instapay.js';
import { openDb, getSetting, setSetting } from '../src/db/index.js';

const TERMS = `### Terms and conditions

**Class reservations**

Advance booking and payment is required for all classes.

**Payments and refunds**

- Payments are refundable within 24 hours of payment only, provided the credit has not been used.
- After 24 hours, payments are non-refundable, even if the credit remains unused.
- Unused credit may be used within its applicable validity period.

**Package sharing**

- Reformer classes can be shared by 2 individuals only.
- A 4-class package can be shared by up to 2 individuals.
- Packages of 8, 12 and 24 can be shared by a maximum of 4 individuals.
- Shared packages expire sooner: 2 weeks for 4 and 8 classes, 3 weeks for 12 classes, 4 weeks for 24 classes.

**Medical emergencies**

Package validity may be extended with a valid medical report.

**Cancellation policy**

To avoid a no-show charge, cancel at least 3 hours before a studio class, or 6 hours before a reformer class.
`;
const EGP = 100;

const db = openDb();
if (getSetting(db, 'setup_complete', '0') === '1' || db.prepare('SELECT 1 FROM class_types').get()) {
  console.log('Studio details are already there; left as they are.');
} else db.transaction(() => {
  const settings = {
    studio_name: 'Yo Wellness',
    studio_tagline: 'Not a studio. A ritual. Classes for women, by women.',
    timezone: 'Africa/Cairo',
    currency: 'EGP',
    brand_color: '#333333',
    studio_website: 'https://yo-wellness.myshopify.com',
    instapay_address: process.env.INSTAPAY_ADDRESS || '',
    instapay_link: process.env.INSTAPAY_LINK || '',
    cancellation_window_hours: '3',
    blend_discount_percent: '10',
    policies_markdown: TERMS,
    whatsapp_number: whatsappNumber(process.env.WHATSAPP_NUMBER) || '',
  };
  for (const [k, v] of Object.entries(settings)) setSetting(db, k, v);
  db.prepare('INSERT INTO instructors (name) VALUES (?)').run('Yomna');
  db.prepare('INSERT INTO locations (name, timezone) VALUES (?, ?)').run('Alexandria', 'Africa/Cairo');
  const add = db.prepare('INSERT INTO class_types (name, description, duration_min, capacity, drop_in_price_cents, color, category, cancel_window_hours) VALUES (?, ?, ?, 10, ?, ?, ?, ?)');
  const studio = (name, color) => add.run(name, '', 60, 450 * EGP, color, 'studio', 3);
  const reformer = (name) => add.run(name, '', 60, 650 * EGP, '#7a4b48', 'reformer', 6);
  studio('Yoga', '#8a7350');
  studio('Intro to Yoga', '#8a7350');
  studio('Yoga Fitness', '#8a7350');
  studio('Yoga for Stress Relief', '#8a7350');
  studio('Yoga for Better Sleep', '#8a7350');
  studio('Flexibility', '#a58a5c');
  studio('Sculpt Burn', '#a05252');
  studio('Aerial Hammock Foundation', '#6f8064');
  studio('Aerial Hammock', '#6f8064');
  studio('Aerial Fusion', '#6f8064');
  studio('Belly Dance Foundation', '#c07a5b');
  studio('Belly Dance', '#c07a5b');
  studio('Mat Pilates (Contemporary)', '#5f7488');
  studio('Mat Pilates (Classical)', '#5f7488');
  reformer('Reformer Pilates (Contemporary)');
  reformer('Reformer Pilates (Classical)');

  const pack = db.prepare('INSERT INTO pack_products (category, name, credits, price_cents, validity_days, note, badge) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const [category, credits, price, days, note, badge = ''] of [
    ['studio', 1, 450, null, 'valid for one studio class'],
    ['studio', 4, 1200, 30, 'expires in 1 month'],
    ['studio', 8, 2000, 30, 'expires in 1 month, max hold 5 days', 'Most loved'],
    ['studio', 12, 2500, 45, 'expires in 45 days, max hold 7 days'],
    ['studio', 24, 4300, 60, 'expires in 2 months, max hold 10 days'],
    ['reformer', 1, 650, null, 'valid for one reformer class'],
    ['reformer', 4, 2200, 30, 'expires in 1 month'],
    ['reformer', 8, 4150, 30, 'expires in 1 month, max hold 5 days'],
  ]) {
    const name = credits === 1 ? `Single ${category} class` : `${credits} ${category} classes`;
    pack.run(category, name, credits, price * EGP, days, note, badge);
  }
})();
console.log('Open /setup to create the owner login if you have not yet.');
db.close();
