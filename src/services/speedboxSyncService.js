const PatientForm = require('../modals/patientForm');
const patientOrder = require('../modals/patientOrder');

const SPEEDBOX_BASE_URL = (process.env.SPEEDBOX_BASE_URL || 'https://app.speedbox.in/api').replace(/\/+$/, '');
const SPEEDBOX_API_KEY = process.env.SPEEDBOX_API_KEY || '';

/**
 * Syncs `otherStatus.deliveryStatus` (and `patientOrder.orderStatus`) directly from SpeedBox
 * for any patient records that have an assigned `otherStatus.trackingIdStatus` and are not yet Delivered/Cancelled.
 * Mutates `records[i].otherStatus.deliveryStatus` in-place so the rendered page reflects live status immediately.
 */
async function syncSpeedboxDeliveryStatuses(records) {
    if (!SPEEDBOX_API_KEY || !Array.isArray(records) || records.length === 0) return;

    const terminalRegex = /^(delivered|cancelled|canceled|rto delivered)$/i;
    const awbToRecords = new Map();

    for (const rec of records) {
        const awb = rec && rec.otherStatus && rec.otherStatus.trackingIdStatus
            ? String(rec.otherStatus.trackingIdStatus).trim()
            : '';
        if (!awb) continue;

        const currentDeliv = rec.otherStatus.deliveryStatus ? String(rec.otherStatus.deliveryStatus).trim() : '';
        if (currentDeliv && terminalRegex.test(currentDeliv)) continue;

        if (!awbToRecords.has(awb)) {
            awbToRecords.set(awb, []);
        }
        awbToRecords.get(awb).push(rec);
    }

    if (awbToRecords.size === 0) return;

    await Promise.all(
        Array.from(awbToRecords.entries()).map(async ([awb, recs]) => {
            try {
                const controller = new AbortController();
                const timeout = setTimeout(() => controller.abort(), 4500);

                const sbRes = await fetch(`${SPEEDBOX_BASE_URL}/ShipmentTracking`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'signature': SPEEDBOX_API_KEY
                    },
                    body: JSON.stringify({ waybill: awb }),
                    signal: controller.signal
                });
                clearTimeout(timeout);

                if (!sbRes.ok) return;
                const sbData = await sbRes.json();
                const scans = Array.isArray(sbData.trackingdata) ? sbData.trackingdata : [];
                const latestScan = scans.length > 0 ? scans[scans.length - 1] : null;
                const latestStatus = (latestScan && latestScan.Status)
                    || (sbData.summary && sbData.summary.order_status)
                    || sbData.order_status
                    || '';

                if (!latestStatus) return;

                // Update in-memory records for immediate rendering
                for (const r of recs) {
                    if (!r.otherStatus) r.otherStatus = {};
                    r.otherStatus.deliveryStatus = latestStatus;
                }

                // Persist to PatientForm & patientOrder
                const isDeliveredNow = /^delivered$/i.test(String(latestStatus).trim());
                await PatientForm.updateMany(
                    { 'otherStatus.trackingIdStatus': awb },
                    { $set: { 'otherStatus.deliveryStatus': latestStatus } }
                );
                if (isDeliveredNow) {
                    await PatientForm.updateMany(
                        {
                            'otherStatus.trackingIdStatus': awb,
                            $or: [{ deliveredDate: null }, { deliveredDate: { $exists: false } }]
                        },
                        { $set: { deliveredDate: new Date() } }
                    );
                }
                await patientOrder.updateMany(
                    { awb_number: awb },
                    { $set: { orderStatus: latestStatus } }
                );

                if (isDeliveredNow) {
                    const { distributeSingleOrderCommission } = require('./singleOrderCommissionService');
                    for (const r of recs) {
                        if (r._id) {
                            await distributeSingleOrderCommission(r._id);
                        }
                    }
                }
            } catch (err) {
                // Ignore timeout/network errors so page load never fails
            }
        })
    );
}

module.exports = { syncSpeedboxDeliveryStatuses };
