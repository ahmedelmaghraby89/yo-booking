// Fills a new Yo Wellness database with a sample timetable, passes, retreats,
// 1:1 sessions and clients. Class names and descriptions come from the shop's
// Classes page; times, dates, prices and capacities are placeholders, and
// every client is made up. It creates no login: open /setup afterwards.
//
//   npm run seed:yo                  everything
//   npm run seed:yo -- --no-clients  the catalogue only, to edit for launch
import './setup-yo.mjs';
import { openDb } from '../src/db/index.js';
import { generateInstances } from '../src/services/schedule.js';
import { book } from '../src/services/booking.js';
import { registerWorkshop } from '../src/services/workshops.js';
import { addDays, localDateStr, zonedToUtc } from '../src/lib/time.js';

const db = openDb();
const TZ = 'Africa/Cairo';
const has = (table) => db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get();
if (has('clients') || has('schedule_rules') || has('pack_products') || has('workshops')) {
  console.error('This database already has a timetable, passes or clients, so no sample data was added.');
  process.exit(1);
}

const today = localDateStr(TZ);
const at = (days, hh) => {
  const [y, m, d] = addDays(today, days).split('-').map(Number);
  return zonedToUtc(TZ, y, m, d, hh, 0).toISOString().replace(/\.\d{3}Z$/, 'Z');
};
const EGP = 100;

db.transaction(() => {
  const yomna = db.prepare("SELECT id FROM instructors WHERE name = 'Yomna'").get().id;
  const alex = db.prepare("SELECT id FROM locations WHERE name = 'Alexandria'").get().id;
  const type = (name) => db.prepare('SELECT id FROM class_types WHERE name = ?').get(name).id;

  const price = db.prepare('UPDATE class_types SET drop_in_price_cents = ? WHERE name = ?');
  price.run(250 * EGP, 'Morning Flow');
  price.run(250 * EGP, 'Restorative');
  price.run(150 * EGP, 'Breathwork');

  // Weekdays: 0 is Sunday.
  const rule = db.prepare('INSERT INTO schedule_rules (class_type_id, instructor_id, weekday, start_time, location_id) VALUES (?, ?, ?, ?, ?)');
  for (const [name, days, time] of [
    ['Morning Flow', [0, 2, 4], '09:00'], ['Restorative', [1, 3], '18:30'], ['Breathwork', [2, 6], '19:00'],
  ]) for (const d of days) rule.run(type(name), yomna, d, time, alex);

  const pack = db.prepare('INSERT INTO pack_products (name, credits, price_cents, validity_days) VALUES (?, ?, ?, ?)');
  pack.run('5 classes', 5, 1100 * EGP, 60);
  pack.run('10 classes', 10, 2000 * EGP, 90);
  db.prepare("INSERT INTO membership_plans (name, price_cents, unlimited) VALUES ('Monthly unlimited', ?, 1)").run(3000 * EGP);

  const retreat = db.prepare('INSERT INTO workshops (title, description, instructor_id, starts_at, ends_at, capacity, price_cents) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const escape = retreat.run('Day Escape Retreat', 'A full-day immersive experience combining yoga flow, sound healing and guided meditation. Includes opening circle, yoga flow, sound bath and closing meditation.',
    yomna, at(20, 9), at(20, 17), 20, 1800 * EGP).lastInsertRowid;
  retreat.run('Reset Retreat', 'A deep-dive transformation experience: yoga sessions, sound healing, trauma release, nature rituals, and the space to actually rest.',
    yomna, at(45, 10), at(50, 14), 14, 15000 * EGP);

  db.prepare('INSERT INTO appointment_types (name, description, duration_min, price_cents, color) VALUES (?, ?, 60, ?, ?)')
    .run('Private session', 'One-to-one practice with Yomna, shaped around you.', 800 * EGP, '#8a7350');
  const free = db.prepare('INSERT INTO instructor_availability (instructor_id, location_id, weekday, start_time, end_time) VALUES (?, ?, ?, ?, ?)');
  for (const d of [0, 2, 4]) free.run(yomna, alex, d, '11:00', '15:00');
})();
generateInstances(db);

if (!process.argv.includes('--no-clients')) {
  db.transaction(() => {
    const signed = new Date().toISOString();
    // example.com is reserved, so these can never reach a real person.
    const ids = ['Salma', 'Nour', 'Farida', 'Hana', 'Laila', 'Mariam'].map((n) => db.prepare(
      "INSERT INTO clients (name, email, waiver_signed_at, source, notes) VALUES (?, ?, ?, 'manual', 'Sample client')"
    ).run(`${n} (sample)`, `${n.toLowerCase()}@example.com`, signed).lastInsertRowid);
    db.prepare("INSERT INTO passes (client_id, name, credits_total, credits_remaining, expires_on, price_paid_cents, source) VALUES (?, '10 classes', 10, 10, ?, ?, 'manual')")
      .run(ids[0], addDays(today, 90), 2000 * EGP);
    db.prepare("INSERT INTO memberships (client_id, plan_id, plan_name, status, started_on, unlimited, cycle_started_on) SELECT ?, id, name, 'active', ?, 1, ? FROM membership_plans")
      .run(ids[1], today, today);
    const next = db.prepare("SELECT id FROM class_instances WHERE status = 'scheduled' AND starts_at > ? ORDER BY starts_at LIMIT 6").pluck().all(at(1, 0));
    next.forEach((inst, i) => {
      for (let k = 0; k < 2 + (i % 3); k += 1) book(db, ids[(i + k) % ids.length], inst, { recordDue: true });
    });
    const escape = db.prepare("SELECT id FROM workshops WHERE title = 'Day Escape Retreat'").get().id;
    for (const id of ids.slice(0, 3)) registerWorkshop(db, id, escape);
  })();
}
console.log('Sample data added. Times, dates, prices and capacities are placeholders: change them in Admin before opening.');
