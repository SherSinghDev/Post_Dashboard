const mongoose = require('mongoose');

const dropshippingCounterSchema = new mongoose.Schema({
    _id: {
        type: String,
        required: true
    },
    seq: {
        type: Number,
        default: 0
    }
});

module.exports = mongoose.model('DropshippingCounter', dropshippingCounterSchema);
