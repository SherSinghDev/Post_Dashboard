const mongoose = require('mongoose');

const adminNoteSchema = new mongoose.Schema({
    panel: {
        type: String,
        enum: ['rojgaar', 'dropshipping'],
        required: true,
        index: true
    },
    name: {
        type: String,
        default: '',
        trim: true
    },
    mobile: {
        type: String,
        required: true,
        trim: true
    },
    notes: {
        type: String,
        required: true,
        trim: true
    },
    status: {
        type: String,
        enum: ['Pending', 'Interested', 'Not Interested', 'Done'],
        default: 'Pending'
    },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null
    },
    createdByName: {
        type: String,
        default: ''
    }
}, { timestamps: true });

module.exports = mongoose.model('AdminNote', adminNoteSchema);
