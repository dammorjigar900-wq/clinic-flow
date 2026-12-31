'use strict';
/* eslint-disable no-console */
// Demo data for the staffing agency: customers, workers, live orders in every status and a month of paid shifts for reports.
// Safe to re-run: replaces only agency data and the demo accounts. Password for every demo account: ChangeMe-12345
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const config = require('../src/config');
const User = require('../src/models/User');
const AgencyOrder = require('../src/models/AgencyOrder');
const OrderEvent = require('../src/models/OrderEvent');
const Broadcast = require('../src/models/Broadcast');
const Counter = require('../src/models/Counter');
const orders = require('../src/services/orderService');

const CUSTOMERS = [['Acme Logistics', 'acme@example.com'], ['Bright Events', 'bright@example.com']];
const WORKERS = [['Ravi Patel', 'ravi@example.com'], ['Neha Shah', 'neha@example.com'], ['Imran Khan', 'imran@example.com'],
  ['Priya Desai', 'priya@example.com'], ['Karan Mehta', 'karan@example.com'], ['Anita Joshi', 'anita@example.com']];
const day = 864e5;
const iso = (d) => new Date(Date.now() + d * day).toISOString();

(async () => {
  await mongoose.connect(config.mongoUri);
  const hash = await bcrypt.hash(process.env.SEED_ADMIN_PASSWORD || 'ChangeMe-12345', 10);
  const upsert = async (name, email, role) => User.findOneAndUpdate({ email }, { $set: { name, role, active: true, passwordHash: hash } }, { upsert: true, new: true, setDefaultsOnInsert: true });
  const admin = (await User.findOne({ role: 'admin' })) || (await upsert('Admin', 'admin@example.com', 'admin'));
  const customers = await Promise.all(CUSTOMERS.map(([n, e]) => upsert(n, e, 'customer')));
  const workers = await Promise.all(WORKERS.map(([n, e]) => upsert(n, e, 'worker')));
  await Promise.all([AgencyOrder.deleteMany({}), OrderEvent.deleteMany({}), Broadcast.deleteMany({}), Counter.deleteOne({ _id: 'broadcast' })]);

  const plain = (u) => ({ _id: u._id, name: u.name, role: u.role });
  const [A, B] = customers.map(plain);
  const W = workers.map(plain);
  const AD = plain(admin);
  const make = (customer, title, location, headcount, billRate, startDays, o = {}) =>
    orders.createOrder({ title, location, headcount, billRate, startsAt: iso(startDays), endsAt: iso(startDays + 0.4), ...o }, customer, { allowPast: true });
  const staff = async (order, list, pay) => { for (const w of list) await orders.assignWorker(order._id, { worker: w._id, payRate: pay }, AD); };
  const accept = async (order, list) => { for (const w of list) await orders.workerAction(order._id, 'accept', w); };

  // Paid history: shifts finished over the last weeks (hours/timestamps back-dated so the reports have something to add up)
  const history = [
    ['Warehouse loaders', 'Sanand GIDC', A, 120, 20, [[0, 8, 40], [1, 8, 42], [2, 6, 40]]],
    ['Wedding service staff', 'Vastrapur', B, 180, 12, [[3, 7, 55], [4, 7, 55], [1, 5, 50]]],
    ['Packing line', 'Naroda', A, 110, 6, [[0, 9, 38], [5, 9, 38], [2, 4, 45]]],
    ['Conference ushers', 'GIFT City', B, 200, 3, [[3, 6, 60], [4, 6, 60]]],
  ];
  for (const [title, loc, cust, rate, ago, shifts] of history) {
    const o = await make(cust, title, loc, shifts.length, rate, -ago);
    await orders.transition(o._id, 'confirmed', AD);
    for (const [wi, , pay] of shifts) await orders.assignWorker(o._id, { worker: W[wi]._id, payRate: pay }, AD);
    for (const [wi] of shifts) await orders.workerAction(o._id, 'accept', W[wi]);
    await orders.transition(o._id, 'in_progress', AD);
    for (const [wi] of shifts) { await orders.workerAction(o._id, 'check_in', W[wi]); await orders.workerAction(o._id, 'check_out', W[wi]); }
    await orders.transition(o._id, 'completed', AD);
    for (const [wi, hours] of shifts) {
      const out = new Date(Date.now() - ago * day + 18 * 36e5);
      await AgencyOrder.updateOne({ _id: o._id }, { $set: { 'assignments.$[a].hours': hours, 'assignments.$[a].checkedOutAt': out, 'assignments.$[a].checkedInAt': new Date(out - hours * 36e5) } }, { arrayFilters: [{ 'a.worker': W[wi]._id }] });
    }
    await AgencyOrder.updateOne({ _id: o._id }, { $set: { createdAt: new Date(Date.now() - (ago + 2) * day) } });
  }

  // Live orders, one per status: this is what you click around in during the demo
  await make(A, 'Festival crowd marshals', 'Kankaria Lake', 4, 140, 6, { description: 'Evening shift, uniform provided.' });             // requested
  const o2 = await make(B, 'Hotel banquet staff', 'S.G. Highway', 3, 160, 3);                                                          // confirmed, partly staffed
  await orders.transition(o2._id, 'confirmed', AD); await staff(o2, [W[0], W[1]], 50); await accept(o2, [W[0]]);
  const o3 = await make(A, 'Retail stocktake', 'Prahlad Nagar', 2, 130, 2);                                                            // staffed, ready to start
  await orders.transition(o3._id, 'confirmed', AD); await staff(o3, [W[2], W[3]], 45); await accept(o3, [W[2], W[3]]);
  const o4 = await make(B, 'Exhibition setup crew', 'Helipad Ground', 2, 150, 0.2);                                                    // in progress
  await orders.transition(o4._id, 'confirmed', AD); await staff(o4, [W[4], W[5]], 48); await accept(o4, [W[4], W[5]]);
  await orders.transition(o4._id, 'in_progress', AD); await orders.workerAction(o4._id, 'check_in', W[4]);

  console.log('Seeded agency demo data. Sign in with any of these (password ChangeMe-12345):');
  console.log('  admin@example.com   acme@example.com / bright@example.com (customers)   ravi@example.com ... anita@example.com (workers)');
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
