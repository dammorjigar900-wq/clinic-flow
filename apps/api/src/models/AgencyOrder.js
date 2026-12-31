'use strict';
const { Schema, model } = require('mongoose');
const { ORDER_STATUSES, ASSIGNMENT_STATUSES } = require('@ckn/shared');

/**
 * A staffing order placed by a customer. Assignments are EMBEDDED: bounded (headcount <= 200), always read with
 * the order, and a worker's response / check-in must change atomically together with the order's event sequence.
 * `eventSeq` is the per-order, gap-free event counter that powers missed-event recovery.
 */
const assignmentSchema = new Schema({
  worker: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ASSIGNMENT_STATUSES, default: 'assigned' },
  payRate: { type: Number, required: true, min: 0 },   // what the worker earns per hour (never shown to customers)
  assignedAt: { type: Date, default: Date.now },
  respondedAt: Date,
  checkedInAt: Date,
  checkedOutAt: Date,
  hours: { type: Number, default: 0, min: 0 },
}, { _id: false });

const orderSchema = new Schema({
  customer: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, trim: true, maxlength: 500 },
  location: { type: String, required: true, trim: true, maxlength: 160 },
  headcount: { type: Number, required: true, min: 1, max: 200 },
  billRate: { type: Number, required: true, min: 0 },  // what the customer pays per hour (never shown to workers)
  startsAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  status: { type: String, enum: ORDER_STATUSES, default: 'requested' },
  assignments: { type: [assignmentSchema], default: [] },
  eventSeq: { type: Number, default: 0 },
  staffedAt: Date,
  completedAt: Date,
}, { timestamps: true });

orderSchema.index({ createdAt: -1, _id: -1 });                       // admin list
orderSchema.index({ customer: 1, createdAt: -1, _id: -1 });          // customer list
orderSchema.index({ 'assignments.worker': 1, createdAt: -1 });       // worker list
orderSchema.index({ status: 1, createdAt: -1 });                     // pipeline report
orderSchema.index({ 'assignments.status': 1, 'assignments.checkedOutAt': 1 }); // payroll / billing reports

module.exports = model('AgencyOrder', orderSchema);
