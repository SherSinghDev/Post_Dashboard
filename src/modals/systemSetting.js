const mongoose = require('mongoose');
const { Schema } = mongoose;

const systemSettingSchema = new Schema({
    key: {
        type: String,
        required: true,
        unique: true,
        trim: true
    },
    doctorCount: {
        type: Number,
        default: 5,
        min: 1
    },
    lastPatientSeq: {
        type: Number,
        default: 0
    }
}, { timestamps: true });

const SystemSetting = mongoose.model('SystemSetting', systemSettingSchema);

/**
 * Returns the current doctor distribution config (auto-creating default if missing).
 */
async function getDoctorDistributionConfig() {
    let doc = await SystemSetting.findOne({ key: 'doctor_distribution' });
    if (!doc) {
        doc = await SystemSetting.create({
            key: 'doctor_distribution',
            doctorCount: 5,
            lastPatientSeq: 0
        });
    }
    return doc;
}

/**
 * Atomically increments lastPatientSeq and returns the next sequential formType
 * in round-robin order: form1 -> form2 -> ... -> formN -> form1.
 */
async function getNextSequentialFormType() {
    const updated = await SystemSetting.findOneAndUpdate(
        { key: 'doctor_distribution' },
        {
            $inc: { lastPatientSeq: 1 },
            $setOnInsert: { doctorCount: 5 }
        },
        { new: true, upsert: true }
    );

    const count = Math.max(1, parseInt(updated.doctorCount, 10) || 5);
    const seq = Math.max(1, parseInt(updated.lastPatientSeq, 10) || 1);
    const slot = ((seq - 1) % count) + 1;
    return `form${slot}`;
}

module.exports = {
    SystemSetting,
    getDoctorDistributionConfig,
    getNextSequentialFormType
};
