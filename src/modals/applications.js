const mongoose = require('mongoose');
const { Schema } = mongoose;

const userApplySchema = new Schema({
  name: {
    type: String,
    required: true,
    trim: true,
  },
  gender: {
    type: String,
    enum: ["Male", "Female", "Other"],
    required: true,
  },
  dateOfBirth: {
    type: Date,
    required: true,
  },
  relationType: {
    // S/O, D/O, W/O etc.
    type: String,
    trim: true,
  },
  relationWith: {
    type: String,
    trim: true,
  },
  profession: {
    type: String,
    enum: [
      "Government Job",
      "Private Job",
      "Police",
      "Army",
      "Farmer",
      "Self Business",
      "Student",
      "Social Worker",
      "House Wife",
    ],
  },
  bloodGroup: {
    type: String,
    enum: ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"],
    required: true,
  },
  state: {
    type: String,
    required: true,
  },
  district: {
    type: String,
    required: true,
  },
  mobile: {
    type: String,
    required: true,
  },
  role: {
    type: String,
    required: true,
  },
  aadharNo: {
    type: String,
    required: true,
  },
  block: {
    type: String,
  },
  village: {
    type: String,
  },
  fullAddress: {
    type: String,
    required: true,
  },
  pinCode: {
    type: String,
    required: true,
  },
  email: {
    type: String,
    lowercase: true,
    trim: true,
  },
  profilePicture: {
    type: String,
  },
  idType: {
    type: String,
    enum: [
      "Aadhar Card",
      "PAN Card",
      "Voter Card",
      "Driving Licence",
      "Rashan Card",
      "Class 10th Marksheet",
    ],
  },
  approveStatus: {
    type: String,
    enum: [
      "Approved",
      "Pending",
      "Cancelled",
    ],
    default: "Pending",
  },
  idDocument: {
    type: String,
  },
  position: {
    type: String,
  },
  assignedDistrict: {
    type: String,
    trim: true,
  },
  referrerName: {
    type: String,
  },
  otherDocument: {
    type: String,
  },
  membershipType: {
    type: String,
    enum: [
      "₹1 Per Day  Donation - Annual Contribution ₹365",
      "District Level Membership - ₹2365",
      "Block Level Membership - ₹1365",
      "Centre Level Membership - ₹865",
      "One Year Membership Donation (₹1 per day = ₹365 per year)",
      "Centre Level Lifetime Membership (₹865)",
      "Block Level Lifetime Membership (₹1,365)",
      "District Level Lifetime Membership (₹2,365)",
      "Mandal Level Lifetime Membership (₹3,365)",
      "Zone Level Lifetime Membership (₹5,365)",
      "State Level Lifetime Membership (₹11,365)",
      "National Level Lifetime Membership (₹21,365)",
      "Employment Service Membership (₹5,365)",
      "National Employment Service Membership (₹11,365)",
      "International / Overseas Employment Service Membership (₹21,365)"
    ],
    required: true,
  },
  type: String,
  referredBy: { type: String, default: null, trim: true }, // Team Leader referral code
  referralCode: { type: String, trim: true },
  teamLeaderId: { type: mongoose.Schema.Types.ObjectId, ref: "User", trim: true },
  payment: {
    mode: {
      type: String,
      enum: [
        "Cashfree",
        "Bank Transfer Slip",
        "Paytm",
        "Google Pay",
        "Phonepe",
        "Amazon Pay",
        "Cheque",
        "Cash",
        "Other"
      ],
      // required: true,
    },
    receiptUrl: {
      type: String,
    },
    transactionId: {
      type: String,
      trim: true,
      default: '',
    },

  },
  parentUser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User"
  },
  createdAt: {
    type: Date,
    default: Date.now,
  }
});

// Export the model
module.exports = mongoose.model('UserApplication', userApplySchema);
