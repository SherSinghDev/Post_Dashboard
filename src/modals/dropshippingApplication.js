const mongoose = require('mongoose');

const dropshippingApplicationSchema = new mongoose.Schema({
    fullName: {
        type: String,
        required: true,
        trim: true
    },
    whatsappNumber: {
        type: String,
        required: true,
        trim: true
    },
    emergencyContact: {
        type: String,
        required: true,
        trim: true
    },
    gmailId: {
        type: String,
        required: true,
        lowercase: true,
        trim: true
    },
    state: {
        type: String,
        required: true,
        trim: true
    },
    district: {
        type: String,
        required: true,
        trim: true
    },
    cityOrVillage: {
        type: String,
        required: true,
        trim: true
    },
    pinCode: {
        type: String,
        required: true,
        trim: true
    },
    assignedUserIndex: {
        type: Number,
        required: true,
        min: 1,
        max: 4
    },
    assignedTo: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null
    },
    assignedEmail: {
        type: String,
        default: ''
    },
    status: {
        type: String,
        enum: ['Pending', 'Contacted', 'Approved', 'Rejected'],
        default: 'Pending'
    },
    notes: {
        type: String,
        default: ''
    }
}, { timestamps: true });

module.exports = mongoose.model('DropshippingApplication', dropshippingApplicationSchema);
