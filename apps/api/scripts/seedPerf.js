'use strict';
/* eslint-disable no-console */
// Adds ~4,000 completed orders with paid shifts (3 per order) so reports and lists have realistic work to do.
// Direct bulk insert (no event log), for benchmarking only. Refuses to run in production.
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const config = require('../src/config');
const User = require('../src/models/User');
const AgencyOrder = require('../src/models/AgencyOrder');

const N = Number(process.env.PERF_ORDERS || 4000);
const day = 864e5;
const rnd = (a, b) => a + Math.random() * (b - a);

(async () => {
  if (config.isProd) throw new Error('seedPerf is for benchmarking only');
  await mongoose.connect(config.mongoUri);
  const hash = await bcrypt.hash('ChangeMe-12345', 4);
  const make = async (prefix, role, count) => {
    await User.deleteMany({ email: new RegExp(`^${prefix}-`) });
    return User.insertMany(Array.from({ length: count }, (_, i) => ({ name: `${prefix} ${i}`, email: `${prefix}-${i}@example.com`, role, passwordHash: hash })));
  };
  const customers = await make('perf-customer', 'customer', 25);
  const workers = await make('perf-worker', 'worker', 80);
  await AgencyOrder.deleteMany({ title: /^PERF / });
  for (let start = 0; start < N; start += 500) {
    const docs = Array.from({ length: Math.min(500, N - start) }, (_, k) => {
      const ago = rnd(0, 60);
      const out = new Date(Date.now() - ago * day);
      const crew = Array.from({ length: 3 }, () => workers[Math.floor(Math.random() * workers.length)]);
      return {
        customer: customers[(start + k) % customers.length]._id, title: `PERF order ${start + k}`, location: 'Ahmedabad', headcount: 3, billRate: Math.round(rnd(90, 220)),
        startsAt: new Date(out - 8 * 36e5), endsAt: out, status: 'completed', eventSeq: 1, staffedAt: new Date(out - 30 * 36e5), completedAt: out,
        createdAt: new Date(out - 2 * day), updatedAt: out,
        assignments: [...new Map(crew.map((w) => [String(w._id), w])).values()].map((w) => {
          const hours = Math.round(rnd(4, 10) * 2) / 2;
          return { worker: w._id, status: 'checked_out', payRate: Math.round(rnd(35, 70)), hours, checkedInAt: new Date(out - hours * 36e5), checkedOutAt: out };
        }),
      };
    });
    await AgencyOrder.insertMany(docs, { ordered: false, timestamps: false });
  }
  console.log(`Inserted ${N} benchmark orders (+25 customers, +80 workers).`);
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
