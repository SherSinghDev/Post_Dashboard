/**
 * One-time migration script to merge duplicate Users sharing the same email:
 * 1. Groups Users by normalized email (lowercase + trimmed).
 * 2. Picks the best Primary account per duplicate group (most linked records/children, tie-break oldest).
 * 3. Re-points all references (Users, UserApplication, PatientForm, CommissionHistory, PayoutRequest,
 *    Stock, Rojgaar, DropshippingApplication, AdminNote) and platformWalletAmount from duplicates -> Primary.
 * 4. Deletes the duplicate User documents once all references are shifted.
 *
 * Usage:
 *   node merge_duplicate_email_users.js --dry-run   (default: preview only, no DB writes)
 *   node merge_duplicate_email_users.js --apply     (actually merge references and delete duplicates)
 */
require('dotenv').config();
const mongoose = require('mongoose');

const Users = require('./src/modals/users');
const UserApplication = require('./src/modals/applications');
const PatientForm = require('./src/modals/patientForm');
const CommissionHistory = require('./src/modals/commissionHistory');
const PayoutRequest = require('./src/modals/payoutRequest');
const Stock = require('./src/modals/stock');
const Rojgaar = require('./src/modals/rojgaar');
const DropshippingApplication = require('./src/modals/dropshippingApplication');
const AdminNote = require('./src/modals/adminNote');

const isApply = process.argv.includes('--apply');
const isDryRun = !isApply;

function normEmail(email) {
  return String(email || '').trim().toLowerCase();
}

async function countUserLinks(u) {
  const uid = String(u.userId || '').trim();
  const ref = String(u.referralCode || '').trim();
  const refValues = [uid, ref].filter(Boolean);

  const [childUsers, patients, commissions] = await Promise.all([
    Users.countDocuments({
      _id: { $ne: u._id },
      $or: [
        { parentUser: u._id },
        { teamLeaderId: u._id },
        ...(refValues.length ? [{ referredBy: { $in: refValues } }] : [])
      ]
    }),
    refValues.length ? PatientForm.countDocuments({ referredBy: { $in: refValues } }) : 0,
    CommissionHistory.countDocuments({ $or: [{ recipientId: u._id }, { fromUserId: u._id }] })
  ]);

  return { childUsers, patients, commissions, total: childUsers + patients + commissions };
}

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`Connected to MongoDB (${isDryRun ? 'DRY RUN - no changes will be written' : 'LIVE APPLY MODE'})`);

  const allUsers = await Users.find({ role: { $ne: 'Admin' } })
    .sort({ createdAt: 1, _id: 1 })
    .lean();

  const byEmail = new Map();
  for (const u of allUsers) {
    const emailKey = normEmail(u.email);
    if (!emailKey) continue;
    if (!byEmail.has(emailKey)) byEmail.set(emailKey, []);
    byEmail.get(emailKey).push(u);
  }

  const dupGroups = [];
  for (const [emailKey, group] of byEmail.entries()) {
    if (group.length > 1) {
      dupGroups.push({ emailKey, group });
    }
  }

  console.log(`\nFound ${dupGroups.length} duplicate email group(s).\n`);

  let totalDuplicatesRemoved = 0;
  let totalChildUsersMoved = 0;
  let totalPatientsMoved = 0;

  for (const { emailKey, group } of dupGroups) {
    // Score each user in the group to choose the safest Primary account
    const scored = [];
    for (let idx = 0; idx < group.length; idx++) {
      const u = group[idx];
      const links = await countUserLinks(u);
      scored.push({ u, idx, links });
    }

    // Prefer: highest total linked records, then higher wallet, then oldest (lowest idx)
    scored.sort((a, b) => {
      if (b.links.total !== a.links.total) return b.links.total - a.links.total;
      const wa = Number(a.u.platformWalletAmount || 0);
      const wb = Number(b.u.platformWalletAmount || 0);
      if (wb !== wa) return wb - wa;
      return a.idx - b.idx;
    });

    const primary = scored[0].u;
    const primaryUid = String(primary.userId || '').trim();
    const primaryRef = String(primary.referralCode || '').trim();
    const primaryTargetRef = primaryUid || primaryRef || null;

    console.log(`============================================================`);
    console.log(`Email: ${emailKey} (${group.length} accounts)`);
    console.log(
      `  [KEEP PRIMARY] ${primary.name} | userId=${primaryUid || 'N/A'} | _id=${primary._id} | state="${primary.state || ''}" | links=${scored[0].links.total} | wallet=${primary.platformWalletAmount || 0}`
    );

    for (let i = 1; i < scored.length; i++) {
      const dup = scored[i].u;
      const dupLinks = scored[i].links;
      const dupUid = String(dup.userId || '').trim();
      const dupRef = String(dup.referralCode || '').trim();
      const dupRefValues = [dupUid, dupRef].filter(v => v && v !== primaryUid && v !== primaryRef);

      console.log(
        `  [MERGE & DELETE] ${dup.name} | userId=${dupUid || 'N/A'} | _id=${dup._id} | state="${dup.state || ''}" | links=${dupLinks.total} | wallet=${dup.platformWalletAmount || 0}`
      );

      totalDuplicatesRemoved++;
      totalChildUsersMoved += dupLinks.childUsers;
      totalPatientsMoved += dupLinks.patients;

      if (isDryRun) continue;

      // 1. Users: parentUser, teamLeaderId, referredBy
      await Users.updateMany(
        { _id: { $nin: [primary._id, dup._id] }, parentUser: dup._id },
        {
          $set: {
            parentUser: primary._id,
            ...(primaryTargetRef ? { referredBy: primaryTargetRef } : {})
          }
        }
      );
      await Users.updateMany(
        { _id: { $nin: [primary._id, dup._id] }, teamLeaderId: dup._id },
        { $set: { teamLeaderId: primary._id } }
      );
      if (dupRefValues.length && primaryTargetRef) {
        await Users.updateMany(
          { _id: { $nin: [primary._id, dup._id] }, referredBy: { $in: dupRefValues } },
          { $set: { referredBy: primaryTargetRef } }
        );
      }

      // 2. UserApplication
      await UserApplication.updateMany({ parentUser: dup._id }, { $set: { parentUser: primary._id } });
      await UserApplication.updateMany({ teamLeaderId: dup._id }, { $set: { teamLeaderId: primary._id } });
      if (dupRefValues.length && primaryTargetRef) {
        await UserApplication.updateMany(
          { referredBy: { $in: dupRefValues } },
          { $set: { referredBy: primaryTargetRef } }
        );
      }

      // 3. PatientForm
      if (dupRefValues.length && primaryTargetRef) {
        await PatientForm.updateMany(
          { referredBy: { $in: dupRefValues } },
          { $set: { referredBy: primaryTargetRef } }
        );
      }

      // 4. CommissionHistory
      await CommissionHistory.updateMany(
        { recipientId: dup._id },
        {
          $set: {
            recipientId: primary._id,
            ...(primaryUid ? { recipientUserId: primaryUid } : {})
          }
        }
      );
      await CommissionHistory.updateMany({ fromUserId: dup._id }, { $set: { fromUserId: primary._id } });

      // 5. PayoutRequest, Stock, Rojgaar, DropshippingApplication, AdminNote
      await PayoutRequest.updateMany({ userId: dup._id }, { $set: { userId: primary._id } });
      await Stock.updateMany({ userId: dup._id }, { $set: { userId: primary._id } });
      await Rojgaar.updateMany({ parentUser: dup._id }, { $set: { parentUser: primary._id } });
      await Rojgaar.updateMany({ teamLeaderId: dup._id }, { $set: { teamLeaderId: primary._id } });
      await Rojgaar.updateMany({ handlingUser: dup._id }, { $set: { handlingUser: primary._id } });
      if (dupRefValues.length && primaryTargetRef) {
        await Rojgaar.updateMany(
          { referredBy: { $in: dupRefValues } },
          { $set: { referredBy: primaryTargetRef } }
        );
      }
      await DropshippingApplication.updateMany({ assignedTo: dup._id }, { $set: { assignedTo: primary._id } });
      await AdminNote.updateMany({ createdBy: dup._id }, { $set: { createdBy: primary._id } });

      // 6. Transfer wallet balance if any
      const dupWallet = Number(dup.platformWalletAmount || 0);
      if (dupWallet > 0) {
        await Users.updateOne({ _id: primary._id }, { $inc: { platformWalletAmount: dupWallet } });
      }

      // 7. Delete duplicate user document
      await Users.deleteOne({ _id: dup._id });
    }
  }

  console.log(`\n============================================================`);
  console.log(
    `Summary (${isDryRun ? 'DRY RUN' : 'APPLIED'}): ${totalDuplicatesRemoved} duplicate account(s) ${isDryRun ? 'would be merged & deleted' : 'merged & deleted'}, affecting ~${totalChildUsersMoved} child user link(s) and ~${totalPatientsMoved} patient form(s).`
  );
  if (isDryRun && totalDuplicatesRemoved > 0) {
    console.log(`Run with --apply to execute these changes: node merge_duplicate_email_users.js --apply`);
  }

  await mongoose.disconnect();
}

run().catch(err => {
  console.error('Migration failed:', err);
  process.exit(1);
});
