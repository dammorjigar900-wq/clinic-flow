'use strict';
/**
 * Room naming. Per order there are audience sub-rooms so one emit reaches exactly the right people:
 *   order:<id>              everyone authorised on the order (presence)
 *   order:<id>:admin        agency admins
 *   order:<id>:customer     the customer who placed it
 *   order:<id>:worker       assigned workers (all of them)
 *   order:<id>:u:<userId>   one specific worker (for events only that worker may read)
 * Plus per-user and per-role rooms used for dashboards and broadcasts.
 */
const order = (id) => {
  const base = `order:${id}`;
  return { base, admin: `${base}:admin`, customer: `${base}:customer`, worker: `${base}:worker`, user: (uid) => `${base}:u:${uid}` };
};
const user = (id) => `user:${id}`;
const role = (r) => `role:${r}`;

module.exports = { order, user, role };
