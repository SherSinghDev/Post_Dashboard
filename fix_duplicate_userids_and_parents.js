/**
 * One-time migration script to:
 * 1. Fix parentUser for users whose parent/referredBy is in 01..40 by matching same state when duplicate IDs exist.
 * 2. Reassign unique random numeric userIds (> 7000) to duplicate userId holders and sync child Users.referredBy & PatientForm.referredBy.
 *
 * Usage:
 *   node fix_duplicate_userids_and_parents.js --dry-run   (preview only)
 *   node fix_duplicate_userids_and_parents.js             (apply changes)
 */
require('dotenv').config();
const mongoose = require('mongoose');
const Users = require('./src/modals/users');
const PatientForm = require('./src/modals/patientForm');

const isDryRun = process.argv.includes('--dry-run');

function normState(s) {
  let val = String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const aliases = {
    'orissa': 'odisha',
    'uttrakhand': 'uttarakhand',
    'uttaranchal': 'uttarakhand',
    'uttranchal': 'uttarakhand',
    'chattisgarh': 'chhattisgarh',
    'maharastra': 'maharashtra',
    'rajsthan': 'rajasthan',
    'panjab': 'punjab'
  };
  return aliases[val] || val;
}

function editDistance(a, b) {
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

function isSameState(a, b) {
  const na = normState(a);
  const nb = normState(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 6 && nb.length >= 6 && editDistance(na, nb) <= 2) return true;
  return false;
}

function isIdIn01To40(idStr) {
  const raw = String(idStr || '').trim();
  if (!/^\d{1,2}$/.test(raw)) return false;
  const n = parseInt(raw, 10);
  return n >= 1 && n <= 40;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`Connected to MongoDB (${isDryRun ? 'DRY RUN' : 'LIVE MODE'})`);

  const allUsers = await Users.find({}).sort({ createdAt: 1, _id: 1 }).lean();
  const byId = new Map();
  const byUserId = new Map();
  const usedUserIds = new Set();

  for (const u of allUsers) {
    byId.set(String(u._id), u);
    if (u.userId) {
      const uid = String(u.userId).trim();
      usedUserIds.add(uid);
      if (!byUserId.has(uid)) byUserId.set(uid, []);
      byUserId.get(uid).push(u);
    }
  }

  // ===== STEP 1: Fix parentUser for IDs 01..40 by matching state =====
  let parentFixCount = 0;
  for (const u of allUsers) {
    const currentParent = u.parentUser ? byId.get(String(u.parentUser)) : null;
    const refStr = String(u.referredBy || (currentParent && currentParent.userId) || '').trim();

    if (!isIdIn01To40(refStr)) continue;

    const childState = normState(u.state);
    if (!childState) continue;

    if (currentParent && isSameState(currentParent.state, u.state)) continue;

    // Look for duplicate candidates with same userId (both padded and unpadded)
    const num = parseInt(refStr, 10);
    const candidates = [
      ...(byUserId.get(pad2(num)) || []),
      ...(pad2(num) !== String(num) ? (byUserId.get(String(num)) || []) : [])
    ];

    // Deduplicate candidate list and exclude self
    const uniqueCandidates = [];
    const seen = new Set();
    for (const c of candidates) {
      const cid = String(c._id);
      if (cid === String(u._id) || seen.has(cid)) continue;
      seen.add(cid);
      uniqueCandidates.push(c);
    }

    const sameStateParent = uniqueCandidates.find(c => isSameState(c.state, u.state));
    if (sameStateParent) {
      parentFixCount++;
      console.log(
        `[Step 1] User ${u.name} (${u.userId || u._id}, state="${u.state}"): parentUser ` +
        `${currentParent ? `${currentParent.name} (${currentParent.userId}, state="${currentParent.state}")` : 'NONE'} -> ` +
        `${sameStateParent.name} (${sameStateParent.userId}, state="${sameStateParent.state}")`
      );
      if (!isDryRun) {
        await Users.updateOne(
          { _id: u._id },
          {
            $set: {
              parentUser: sameStateParent._id,
              referrerName: sameStateParent.name || u.referrerName || '',
              referredBy: sameStateParent.userId || refStr
            }
          }
        );
      }
      u.parentUser = sameStateParent._id;
    }
  }
  console.log(`Step 1 complete: ${parentFixCount} parentUser link(s) ${isDryRun ? 'would be ' : ''}updated.\n`);

  // ===== STEP 2: Reassign unique random ID (> 7000) to duplicate userId holders =====
  function generateUniqueIdOver7000() {
    while (true) {
      const candidate = String(Math.floor(7001 + Math.random() * 92999)); // 7001..99999
      if (!usedUserIds.has(candidate)) {
        usedUserIds.add(candidate);
        return candidate;
      }
    }
  }

  let dedupCount = 0;
  for (const [uid, group] of byUserId.entries()) {
    if (group.length <= 1) continue;

    // Keep the oldest user (group[0]) with the original userId; reassign the rest
    console.log(`[Step 2] Duplicate userId "${uid}" found on ${group.length} users. Keeping oldest: ${group[0].name} (${group[0]._id})`);
    for (let i = 1; i < group.length; i++) {
      const dup = group[i];
      const newUid = generateUniqueIdOver7000();
      dedupCount++;
      console.log(`   -> Reassigning ${dup.name} (${dup._id}, state="${dup.state || ''}"): ${uid} -> ${newUid}`);

      if (!isDryRun) {
        await Users.updateOne({ _id: dup._id }, { $set: { userId: newUid } });
        // Update referredBy on child users linked to this duplicate's _id
        await Users.updateMany({ parentUser: dup._id }, { $set: { referredBy: newUid } });
        // Update PatientForms referred by old uid in the same state (if state is known)
        if (dup.state && String(dup.state).trim()) {
          const escapedState = String(dup.state).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          await PatientForm.updateMany(
            { referredBy: uid, state: new RegExp(`^${escapedState}$`, 'i') },
            { $set: { referredBy: newUid } }
          );
        }
      }
    }
  }

  console.log(`\nStep 2 complete: ${dedupCount} duplicate userId(s) ${isDryRun ? 'would be ' : ''}reassigned (> 7000).`);
  await mongoose.disconnect();
}

run().catch(err => {
  console.error('Migration failed:', err);
  process.exit(1);
});
