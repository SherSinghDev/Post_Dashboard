const mongoose = require('mongoose');
const Users = require('../modals/users');
const PatientForm = require('../modals/patientForm');
const CommissionHistory = require('../modals/commissionHistory');

/**
 * Maps a Single Order user's position string to their commission tier & rate.
 * Field Officer: ₹30, Block Officer: ₹10, District Officer: ₹5, State Head: ₹2.5
 */
function getSingleOrderPositionTier(position) {
    const pos = (position || '').toLowerCase().trim();
    if (pos.includes('field')) {
        return { tier: 'field', label: 'Field Officer', rate: 30, level: 1 };
    }
    if (pos.includes('block')) {
        return { tier: 'block', label: 'Block Officer', rate: 10, level: 2 };
    }
    if (pos.includes('district')) {
        return { tier: 'district', label: 'District Officer', rate: 5, level: 3 };
    }
    if (pos.includes('state')) {
        return { tier: 'state', label: 'State Head', rate: 2.5, level: 4 };
    }
    return null;
}

/**
 * Distributes Single Order commission when a patient form referred by a Field Officer
 * has deliveryStatus set to "Delivered".
 *
 * Distribution Plan:
 * - Field Officer (referrer): ₹30
 * - Block Officer (parent): ₹10
 * - District Officer (parent): ₹5
 * - State Head (parent): ₹2.5
 */
async function distributeSingleOrderCommission(patientFormId) {
    try {
        if (!patientFormId) return;

        const patient = await PatientForm.findById(patientFormId);
        if (!patient) return;

        // Only distribute once
        if (patient.commissionDistributed) return;

        // Only for Single Order (not stockorder)
        if (patient.type === 'stockorder') return;

        // Skip commission distribution for bulk patients
        if (patient.isBulk) return;

        // Must be delivered
        const deliveryStatus = (patient.otherStatus && patient.otherStatus.deliveryStatus)
            ? patient.otherStatus.deliveryStatus.trim()
            : '';
        if (!/^delivered$/i.test(deliveryStatus)) return;

        // Must have a valid referrer (not Admin / Filled By Patient)
        const refCode = (patient.referredBy || '').trim();
        if (!refCode || refCode === 'Filled By Patient' || /^admin$/i.test(refCode)) {
            return;
        }

        // Prevent duplicate commission entries
        const existingHistory = await CommissionHistory.findOne({
            patientFormId: patient._id,
            commissionType: 'singleorder'
        });
        if (existingHistory) {
            await PatientForm.updateOne({ _id: patient._id }, { $set: { commissionDistributed: true } });
            return;
        }

        // Find the referring Field Officer
        const referrerQuery = [
            { userId: refCode },
            { referralCode: refCode }
        ];
        if (mongoose.Types.ObjectId.isValid(refCode)) {
            referrerQuery.push({ _id: new mongoose.Types.ObjectId(refCode) });
        }

        const referrer = await Users.findOne({ $or: referrerQuery });
        if (!referrer || referrer.role === 'Admin' || referrer.type !== 'singleorder') {
            return;
        }

        const referrerTier = getSingleOrderPositionTier(referrer.position);
        if (!referrerTier || referrerTier.tier !== 'field') {
            // Only patient forms referred by Field Officer trigger this distribution
            return;
        }

        // Atomically claim distribution lock
        const claimed = await PatientForm.findOneAndUpdate(
            { _id: patient._id, commissionDistributed: { $ne: true } },
            { $set: { commissionDistributed: true } },
            { new: true }
        );
        if (!claimed) return;

        const creditUser = async (recipient, tierInfo) => {
            await Users.updateOne(
                { _id: recipient._id },
                { $inc: { platformWalletAmount: tierInfo.rate } }
            );

            await CommissionHistory.create({
                commissionType: 'singleorder',
                recipientId: recipient._id,
                recipientUserId: recipient.userId || '',
                recipientName: recipient.name,
                recipientPosition: recipient.position || tierInfo.label,
                fromUserId: referrer._id,
                fromUserDisplayId: referrer.userId || '',
                fromUserName: referrer.name,
                fromUserPosition: referrer.position || 'Field Officer',
                patientFormId: patient._id,
                patientName: patient.patientName,
                patientRegisterNo: patient.registerNo || '',
                level: tierInfo.level,
                stockCount: 1,
                ratePerStock: tierInfo.rate,
                commissionAmount: tierInfo.rate,
                status: 'Credited'
            });
        };

        // 1. Credit Field Officer (₹30)
        await creditUser(referrer, referrerTier);

        // 2. Walk up the parent chain: Block Officer (₹10) -> District Officer (₹5) -> State Head (₹2.5)
        const visited = new Set([referrer._id.toString()]);
        const awardedTiers = new Set(['field']);
        let currentChild = referrer;

        for (let hop = 0; hop < 10; hop++) {
            const parentQuery = [];
            if (currentChild.parentUser) {
                parentQuery.push({ _id: currentChild.parentUser });
            }
            if (currentChild.referredBy) {
                parentQuery.push({ userId: currentChild.referredBy });
                parentQuery.push({ referralCode: currentChild.referredBy });
            }
            if (parentQuery.length === 0) break;

            const parent = await Users.findOne({
                _id: { $nin: Array.from(visited).map(id => new mongoose.Types.ObjectId(id)) },
                $or: parentQuery
            });

            if (!parent) break;
            visited.add(parent._id.toString());

            if (parent.role !== 'Admin' && parent.type === 'singleorder') {
                const parentTier = getSingleOrderPositionTier(parent.position);
                if (
                    parentTier &&
                    ['block', 'district', 'state'].includes(parentTier.tier) &&
                    !awardedTiers.has(parentTier.tier)
                ) {
                    await creditUser(parent, parentTier);
                    awardedTiers.add(parentTier.tier);
                    if (parentTier.tier === 'state') break;
                }
            }

            currentChild = parent;
        }

        // Credit ₹10 commission to all stock_operator users
        const stockOperators = await Users.find({ role: 'stock_operator' });
        for (const op of stockOperators) {
            await creditUser(op, {
                tier: 'stock_operator',
                label: 'Stock Operator',
                rate: 10,
                level: 5
            });
        }

        console.log(`[SingleOrderCommission] Distributed commission for patient ${patient.registerNo} (${patient._id})`);
    } catch (err) {
        console.error('[SingleOrderCommission] Error distributing commission:', err);
    }
}

module.exports = {
    distributeSingleOrderCommission,
    getSingleOrderPositionTier
};
