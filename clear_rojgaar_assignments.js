/**
 * One-time script to clear all existing Rojgaar form assignments (`assignedTo`, `assignedToName`, `handlingUser`)
 * and reset `assignedStates` on existing `rojgaar_worker` users so state-based assignment starts clean.
 *
 * Usage:
 *   node clear_rojgaar_assignments.js --dry-run
 *   node clear_rojgaar_assignments.js --apply
 */
require('dotenv').config();
const mongoose = require('mongoose');
const Rojgaar = require('./src/modals/rojgaar');
const Users = require('./src/modals/users');

const isApply = process.argv.includes('--apply');

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`Connected to MongoDB (${isApply ? 'LIVE APPLY' : 'DRY RUN'})`);

  const assignedFormsCount = await Rojgaar.countDocuments({
    $or: [
      { assignedTo: { $ne: null } },
      { assignedToName: { $nin: ['', null] } },
      { handlingUser: { $nin: ['', null] } }
    ]
  });

  const workerCount = await Users.countDocuments({ role: 'rojgaar_worker' });
  console.log(`Assigned Rojgaar forms found: ${assignedFormsCount}`);
  console.log(`Rojgaar workers found: ${workerCount}`);

  if (isApply) {
    const formRes = await Rojgaar.updateMany(
      {},
      { $set: { assignedTo: null, assignedToName: '', handlingUser: '' } }
    );
    const workerRes = await Users.updateMany(
      { role: 'rojgaar_worker' },
      { $set: { assignedStates: [] } }
    );
    console.log(`Cleared assignments on ${formRes.modifiedCount || 0} Rojgaar form(s).`);
    console.log(`Reset assignedStates on ${workerRes.modifiedCount || 0} Rojgaar worker(s).`);
  } else {
    console.log('Run with --apply to clear all assignments: node clear_rojgaar_assignments.js --apply');
  }

  await mongoose.disconnect();
}

run().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});
