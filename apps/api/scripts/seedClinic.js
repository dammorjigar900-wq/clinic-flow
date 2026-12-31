'use strict';
/* eslint-disable no-console */
// Seeds ONE clinic board with ~150 cards so infinite scroll and WIP warnings are visible straight away.
// Safe to re-run: it replaces only the clinic board(s) named below. Does not touch Stage 1 data.
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const config = require('../src/config');
const User = require('../src/models/User');
const Board = require('../src/models/Board');
const KanbanCard = require('../src/models/KanbanCard');
const KanbanActivity = require('../src/models/KanbanActivity');
const { CLINIC_BRANCHES, PRIORITIES } = require('@ckn/shared');

const NAME = 'Ahmedabad Clinics: Patient Flow';
const COLUMNS = [ // [name, WIP limit, how many cards to create]
  ['Registration', 40, 34], ['Triage', 20, 18], ['Consultation', 40, 46],
  ['Diagnostics', 25, 12], ['Treatment', 20, 20], ['Billing & Discharge', 30, 16],
];
const LANES = [['Cardiology', '#c2410c'], ['Orthopaedics', '#1d4ed8'], ['Dermatology', '#7e22ce'], ['Paediatrics', '#047857'], ['Gynaecology', '#be185d']];
const TASKS = ['Follow-up review', 'ECG and report check', 'X-ray reporting', 'Pre-op assessment', 'Prescription renewal', 'Lab results review',
  'Insurance pre-authorisation', 'Referral to specialist', 'Physiotherapy plan', 'Vaccination visit', 'Wound dressing', 'Discharge summary'];
const STAFF = ['Dr. Mehta', 'Dr. Shah', 'Dr. Patel', 'Dr. Desai', 'Nurse Joshi', 'Nurse Parmar', 'Front desk: Riya', 'Billing: Kunal'];
const pick = (a) => a[Math.floor(Math.random() * a.length)];

(async () => {
  await mongoose.connect(config.mongoUri);
  let admin = await User.findOne({ role: 'admin' });
  if (!admin) {
    admin = await User.create({ name: 'Admin', email: 'admin@example.com', role: 'admin', passwordHash: await bcrypt.hash(process.env.SEED_ADMIN_PASSWORD || 'ChangeMe-12345', 10) });
    console.log('Created admin@example.com (no admin existed yet)');
  }
  const old = await Board.find({ name: NAME }).select('_id');
  await KanbanCard.deleteMany({ board: { $in: old.map((b) => b._id) } });
  await KanbanActivity.deleteMany({ board: { $in: old.map((b) => b._id) } });
  await Board.deleteMany({ name: NAME });

  const board = await Board.create({
    name: NAME, wipMode: 'soft', createdBy: admin._id,
    columns: COLUMNS.map(([name, wipLimit]) => ({ name, wipLimit })),
    lanes: LANES.map(([name, color]) => ({ name, color })),
  });

  let code = 10200;
  const docs = [];
  board.columns.forEach((col, ci) => {
    const perLane = new Map(board.lanes.map((l) => [String(l._id), 0]));
    for (let i = 0; i < COLUMNS[ci][2]; i++) {
      const lane = board.lanes[i % board.lanes.length];
      const n = perLane.get(String(lane._id)) + 1;
      perLane.set(String(lane._id), n);
      docs.push({
        board: board._id, lane: lane._id, column: col._id, position: n * 1000,
        title: `${pick(TASKS)}`, patientCode: `PT-${code++}`, assignee: pick(STAFF),
        priority: Math.random() < 0.12 ? 'urgent' : pick(PRIORITIES), branch: pick(CLINIC_BRANCHES),
        description: 'Demo task. Patient identified by code only.', createdBy: admin._id,
      });
    }
  });
  await KanbanCard.insertMany(docs);
  console.log(`Seeded "${NAME}": ${docs.length} cards across ${LANES.length} swimlanes x ${COLUMNS.length} columns`);
  console.log('Consultation is over its WIP limit and Treatment is exactly at it, to show the warnings.');
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
