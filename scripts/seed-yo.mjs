// Fills a new Yo Wellness database with its timetable, and sample retreats,
// 1:1 sessions and clients. Passes and class prices are the real price list. Class days and times are the studio's own;
// capacities, retreat dates and the retreat and 1:1 prices are placeholders, and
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
if (has('clients') || has('schedule_rules') || has('workshops')) {
  console.error('This database already has a timetable, retreats or clients, so no sample data was added.');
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

  // Weekdays: 0 is Sunday.
  // The studio's December timetable. Every class is taken to be an hour long.
  const teacher = (name) => db.prepare('SELECT id FROM instructors WHERE name = ?').get(name)?.id
    ?? db.prepare('INSERT INTO instructors (name) VALUES (?)').run(name).lastInsertRowid;
  const rule = db.prepare('INSERT INTO schedule_rules (class_type_id, instructor_id, weekday, start_time, location_id, level) VALUES (?, ?, ?, ?, ?, ?)');
  const contemporary = 'Reformer Pilates (Contemporary)';
  const classical = 'Reformer Pilates (Classical)';
  for (const [day, time, name, who, level] of [
    [6, '12:00', 'Aerial Hammock Foundation', 'Eve', 'Level 1'],
    [6, '13:00', 'Aerial Hammock', 'Eve', 'Level 2'],
    [1, '12:00', contemporary, 'Sam', 'Level 1'],
    [2, '10:00', contemporary, 'Sam', 'Level 2'],
    [3, '16:00', 'Aerial Hammock', 'Eve', 'All levels'],
    [4, '12:00', contemporary, 'Sam', 'Level 2'],
    [4, '17:00', 'Belly Dance', 'Zizi', 'All levels'],
    [5, '14:00', 'Yoga', 'Malak', 'Level 1'],
    [5, '14:30', classical, 'Farah', 'Level 1'],
    [5, '15:00', 'Belly Dance', 'Zizi', 'All levels'],
    [5, '15:30', 'Mat Pilates (Classical)', 'Farah', 'Level 2'],
    [5, '17:00', 'Aerial Hammock Foundation', 'Hana', 'Level 1'],
    // Evenings
    [6, '18:00', 'Aerial Hammock', 'Hana', 'Level 2'],
    [6, '19:00', 'Mat Pilates (Contemporary)', 'Ann', 'Level 2'],
    [6, '19:00', 'Belly Dance', 'Alaa', 'Level 2'],
    [6, '20:00', 'Yoga Fitness', 'Ebtehal', 'All levels'],
    [6, '20:00', 'Belly Dance Foundation', 'Inas', 'Level 1'],
    [6, '20:00', contemporary, 'Ann', 'Level 1'],
    [6, '21:00', 'Flexibility', 'Ebtehal', 'Levels 1-2'],
    [6, '21:00', contemporary, 'Ann', 'Level 2'],
    [0, '19:00', classical, 'Farah', 'Level 1'],
    [0, '19:00', 'Belly Dance', 'Enas', 'Level 2'],
    [0, '20:00', 'Yoga', 'Ebtehal', 'Levels 2-3'],
    [0, '20:00', classical, 'Farah', 'Level 2'],
    [0, '21:00', 'Flexibility', 'Ebtehal', 'Levels 2-3'],
    [1, '19:00', 'Intro to Yoga', 'Dina', 'Basic level'],
    [1, '19:00', 'Aerial Hammock Foundation', 'Rim', 'Level 1'],
    [1, '19:00', 'Belly Dance', 'Alaa', 'All levels'],
    [1, '20:00', 'Yoga', 'Dina', 'Level 1'],
    [1, '20:00', 'Aerial Hammock', 'Radwa', 'All levels'],
    [1, '21:00', 'Flexibility', 'Malak', 'Levels 1-2'],
    [1, '21:00', 'Yoga for Better Sleep', 'Aya', 'All levels'],
    [2, '18:00', 'Belly Dance', 'Zizi', 'All levels'],
    [2, '18:30', classical, 'Farah', 'Level 1'],
    [2, '19:00', 'Sculpt Burn', 'Ebtehal', 'All levels'],
    [2, '19:30', classical, 'Farah', 'Level 2'],
    [2, '20:00', 'Yoga', 'Ebtehal', 'Levels 2-3'],
    [2, '21:00', 'Mat Pilates (Classical)', 'Farah', 'Level 1'],
    [2, '21:00', 'Yoga for Stress Relief', 'Ebtehal', 'All levels'],
    [2, '21:00', 'Aerial Fusion', 'Rokaya', 'Levels 2-3'],
    [3, '18:00', 'Belly Dance', 'Inas', 'All levels'],
    [3, '18:00', contemporary, 'Ann', 'Level 1'],
    [3, '19:00', contemporary, 'Ann', 'Level 2'],
    [3, '19:00', 'Yoga for Stress Relief', 'Aya', 'All levels'],
    [3, '19:00', 'Intro to Yoga', 'Dina', 'Basic level'],
    [3, '20:00', 'Flexibility', 'Dina', 'Levels 1-2'],
    [3, '20:30', 'Mat Pilates (Contemporary)', 'Ann', 'Level 2'],
    [3, '21:00', 'Yoga', 'Malak', 'Level 2'],
  ]) rule.run(type(name), teacher(who), day, time, alex, level);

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
    db.prepare("INSERT INTO passes (client_id, name, credits_total, credits_remaining, expires_on, price_paid_cents, source, category) VALUES (?, '8 studio classes', 8, 8, ?, ?, 'manual', 'studio')")
      .run(ids[0], addDays(today, 30), 2000 * EGP);
    const next = db.prepare("SELECT id FROM class_instances WHERE status = 'scheduled' AND starts_at > ? ORDER BY starts_at LIMIT 6").pluck().all(at(1, 0));
    next.forEach((inst, i) => {
      for (let k = 0; k < 2 + (i % 3); k += 1) book(db, ids[(i + k) % ids.length], inst, { recordDue: true });
    });
    const escape = db.prepare("SELECT id FROM workshops WHERE title = 'Day Escape Retreat'").get().id;
    for (const id of ids.slice(0, 3)) registerWorkshop(db, id, escape);
  })();
}
console.log('Sample data added. Capacities, retreat dates and the retreat and 1:1 prices are placeholders: change them in Admin before opening.');
