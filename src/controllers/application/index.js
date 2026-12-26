let express = require('express')
const router = express.Router();
let mongoose = require('mongoose')
const path = require('path');
let Users = require('../../modals/users')
const UserApplication = require('../../modals/applications'); // adjust path as needed
let { nanoid } = require('nanoid');
const multer = require('multer');
let bcrypt = require("bcrypt");
const users = require('../../modals/users');
const rojgaar = require('../../modals/rojgaar');
const AdminNote = require('../../modals/adminNote');
const stock = require('../../modals/stock');
const { sendToSuperfone } = require('../../services/superfoneWebhook');
const { sendSalaryGuideEmail } = require('../../services/resendService');
const { INDIAN_STATES, buildRojgaarStateFilter, escapeRegex } = require('../../utils/indianStates');

const fs = require('fs');

// ===== MULTER CONFIGURATION =====
const uploadDir = path.join(__dirname, '../../assets/uploads/documents');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    cb(null, `${Date.now()}-${file.originalname}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 } // 10MB limit
});

// Helper to check if an email is already registered in Users or pending in UserApplication
async function checkEmailAvailability(email) {
  const normalizedEmail = (email || '').trim();
  if (!normalizedEmail) {
    return { available: false, message: 'Email address is required.' };
  }
  const escapedEmail = normalizedEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const emailRegex = new RegExp(`^${escapedEmail}$`, 'i');

  const existingUser = await Users.findOne({ email: emailRegex });
  if (existingUser) {
    return {
      available: false,
      message: 'This email is already registered with an account. Only one account can be registered with a single email.'
    };
  }

  const existingApp = await UserApplication.findOne({
    email: emailRegex,
    approveStatus: { $ne: 'Rejected' }
  });
  if (existingApp) {
    return {
      available: false,
      message: 'An application with this email is already submitted and pending verification. Only one account can be registered with a single email.'
    };
  }

  return { available: true };
}

const ONLINE_PAYMENT_MODES = ['Bank Transfer Slip', 'Paytm', 'Google Pay', 'Phonepe', 'Amazon Pay'];

// Helper to check if a transactionId is unique across Users and UserApplication
async function checkTransactionIdAvailability(transactionId) {
  const cleanId = (transactionId || '').trim();
  if (!cleanId) {
    return { available: false, message: 'Transaction ID is required for online payments.' };
  }
  const escapedId = cleanId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const idRegex = new RegExp(`^${escapedId}$`, 'i');

  const existingUser = await Users.findOne({ 'payment.transactionId': idRegex });
  if (existingUser) {
    return {
      available: false,
      message: 'This Transaction ID is already used by a verified member. Please enter a unique Transaction ID.'
    };
  }

  const existingApp = await UserApplication.findOne({
    'payment.transactionId': idRegex,
    approveStatus: { $ne: 'Rejected' }
  });
  if (existingApp) {
    return {
      available: false,
      message: 'This Transaction ID is already submitted in another application. Please enter a unique Transaction ID.'
    };
  }

  return { available: true };
}

// ===== POST ROUTE =====
// ===== CASHFREE PAYMENT GATEWAY =====
router.post('/cashfree/create-order', async (req, res) => {
  try {
    const appId = process.env.CASHFREE_APP_ID || '';
    const secretKey = process.env.CASHFREE_SECRET_KEY || '';
    if (!appId || !secretKey) {
      return res.status(500).json({ success: false, message: 'Cashfree credentials are not configured.' });
    }

    const { amount, customerName, customerPhone, customerEmail } = req.body;
    const mode = String(process.env.CASHFREE_PAYMENT_MODE || 'demo').trim().toLowerCase();
    const parsedAmount = Number(amount);
    const chargeAmount = mode === 'production'
      ? (parsedAmount > 0 ? parsedAmount : 1)
      : 1;

    const cleanPhone = String(customerPhone || '').replace(/\D/g, '').slice(-10) || '9999999999';
    const orderId = `BSRF_CF_${Date.now()}`;

    const cfRes = await fetch('https://api.cashfree.com/pg/orders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-version': '2023-08-01',
        'x-client-id': appId,
        'x-client-secret': secretKey
      },
      body: JSON.stringify({
        order_id: orderId,
        order_amount: chargeAmount,
        order_currency: 'INR',
        customer_details: {
          customer_id: `CUST_${Date.now()}`,
          customer_name: String(customerName || 'Applicant').trim(),
          customer_email: String(customerEmail || 'applicant@bsrf.com').trim(),
          customer_phone: cleanPhone
        }
      })
    });

    const cfData = await cfRes.json();
    if (!cfRes.ok || !cfData.payment_session_id) {
      return res.status(400).json({
        success: false,
        message: cfData.message || 'Failed to create Cashfree order.',
        data: cfData
      });
    }

    return res.json({
      success: true,
      order_id: cfData.order_id,
      payment_session_id: cfData.payment_session_id,
      chargeAmount,
      mode
    });
  } catch (err) {
    console.error('Cashfree create-order error:', err);
    return res.status(500).json({ success: false, message: 'Error creating Cashfree order.' });
  }
});

router.post('/cashfree/verify-order', async (req, res) => {
  try {
    const appId = process.env.CASHFREE_APP_ID || '';
    const secretKey = process.env.CASHFREE_SECRET_KEY || '';
    const { orderId } = req.body;
    if (!orderId) {
      return res.status(400).json({ success: false, paid: false, message: 'Order ID is required.' });
    }

    const cfRes = await fetch(`https://api.cashfree.com/pg/orders/${encodeURIComponent(orderId)}`, {
      method: 'GET',
      headers: {
        'x-api-version': '2023-08-01',
        'x-client-id': appId,
        'x-client-secret': secretKey
      }
    });

    const cfData = await cfRes.json();
    if (cfRes.ok && cfData.order_status === 'PAID') {
      return res.json({
        success: true,
        paid: true,
        order_id: cfData.order_id,
        order_amount: cfData.order_amount
      });
    }

    return res.json({
      success: false,
      paid: false,
      status: cfData.order_status || 'PENDING',
      message: `Payment not completed (Status: ${cfData.order_status || 'PENDING'}).`
    });
  } catch (err) {
    console.error('Cashfree verify-order error:', err);
    return res.status(500).json({ success: false, paid: false, message: 'Error verifying Cashfree payment.' });
  }
});

// ===== ADMIN CREATE UNVERIFIED USER (NO PAYMENT REQUIRED) =====
router.post(
  '/admin-create',
  upload.fields([
    { name: 'profilePicture', maxCount: 1 },
    { name: 'idDocument', maxCount: 1 },
    { name: 'otherDocument', maxCount: 1 }
  ]),
  async (req, res) => {
    try {
      if (!req.session.userId) {
        return res.status(401).json({ created: false, message: 'Unauthorized' });
      }
      const adminUser = await Users.findOne({ _id: req.session.userId });
      if (!adminUser || adminUser.role !== 'Admin') {
        return res.status(403).json({ created: false, message: 'Only Admin can create users here.' });
      }

      const {
        name,
        gender,
        dateOfBirth,
        relationType,
        relationWith,
        profession,
        bloodGroup,
        state,
        district,
        mobile,
        aadharNo,
        block,
        village,
        fullAddress,
        pinCode,
        email,
        idType,
        membershipType,
        referredBy,
        referrerName,
        type,
        position,
        assignedDistrict
      } = req.body;

      if (!name || !email || !mobile || !gender || !dateOfBirth || !bloodGroup || !state || !district || !aadharNo || !fullAddress || !pinCode || !membershipType) {
        return res.status(400).json({ created: false, message: 'Please fill all required fields.' });
      }

      const emailCheck = await checkEmailAvailability(email);
      if (!emailCheck.available) {
        return res.status(400).json({ created: false, message: emailCheck.message });
      }

      let parentUser = null;
      let cleanRefBy = (referredBy || '').trim();
      if (cleanRefBy) {
        const refUser = await Users.findOne({
          $or: [{ userId: cleanRefBy }, { referralCode: cleanRefBy }]
        }).select('_id').lean();
        if (refUser) parentUser = refUser._id;
      }

      const profilePicture = req.files?.profilePicture ? `/uploads/documents/${req.files.profilePicture[0].filename}` : null;
      const idDocument = req.files?.idDocument ? `/uploads/documents/${req.files.idDocument[0].filename}` : null;
      const otherDocument = req.files?.otherDocument ? `/uploads/documents/${req.files.otherDocument[0].filename}` : null;

      const application = new UserApplication({
        name: String(name).trim(),
        gender,
        dateOfBirth,
        relationType: relationType || '',
        relationWith: relationWith || '',
        profession: profession || undefined,
        bloodGroup,
        state,
        district,
        mobile: String(mobile).trim(),
        role: 'Coordinator',
        aadharNo: String(aadharNo).trim(),
        block: block || '',
        village: village || '',
        fullAddress,
        pinCode: String(pinCode).trim(),
        email: String(email).trim().toLowerCase(),
        idType: idType || undefined,
        membershipType,
        type: type || 'singleorder',
        position: position || '',
        assignedDistrict: assignedDistrict || '',
        referredBy: cleanRefBy || null,
        referrerName: referrerName || '',
        parentUser,
        profilePicture,
        idDocument,
        otherDocument,
        approveStatus: 'Pending',
        payment: {
          mode: 'Other',
          receiptUrl: '',
          transactionId: ''
        }
      });

      await application.save();
      return res.status(201).json({
        created: true,
        message: 'New unverified user created successfully!',
        data: application
      });
    } catch (error) {
      console.error('Error in /applications/admin-create:', error);
      return res.status(500).json({
        created: false,
        message: error.message || 'Server error while creating user.'
      });
    }
  }
);

router.post(
  '/apply',
  upload.fields([
    { name: 'profilePicture', maxCount: 1 },
    { name: 'idDocument', maxCount: 1 },
    { name: 'otherDocument', maxCount: 1 },
    { name: 'receiptUrl', maxCount: 1 }
  ]),
  async (req, res) => {
    try {
      // console.log(req.body);

      let {
        name,
        gender,
        dateOfBirth,
        relationType,
        relationWith,
        profession,
        bloodGroup,
        state,
        district,
        mobile,
        aadharNo,
        block,
        village,
        fullAddress,
        pinCode,
        // role,
        email,
        idType,
        membershipType,
        referredBy,
        paymentMode,
        transactionId,
        referrerName,
        type,
        position,
        assignedDistrict
      } = req.body;

      // ✅ Check if email already exists in Users or UserApplication collection
      const emailCheck = await checkEmailAvailability(email);
      if (!emailCheck.available) {
        return res.status(400).json({
          created: false,
          message: emailCheck.message
        });
      }

      const cleanTxnId = (transactionId || '').trim();
      if (ONLINE_PAYMENT_MODES.includes(paymentMode)) {
        const txnCheck = await checkTransactionIdAvailability(cleanTxnId);
        if (!txnCheck.available) {
          return res.status(400).json({
            created: false,
            message: txnCheck.message
          });
        }
      } else if (cleanTxnId) {
        const txnCheck = await checkTransactionIdAvailability(cleanTxnId);
        if (!txnCheck.available) {
          return res.status(400).json({
            created: false,
            message: txnCheck.message
          });
        }
      }

      // extract file paths safely
      const profilePicture = req.files['profilePicture'] ? `/uploads/documents/${req.files['profilePicture'][0].filename}` : null;
      const idDocument = req.files['idDocument'] ? `/uploads/documents/${req.files['idDocument'][0].filename}` : null;
      const otherDocument = req.files['otherDocument'] ? `/uploads/documents/${req.files['otherDocument'][0].filename}` : null;
      const receiptUrl = req.files['receiptUrl'] ? `/uploads/documents/${req.files['receiptUrl'][0].filename}` : null;

      let referralCode = "TL-" + nanoid(6).toUpperCase()

      let parentUserDoc = null;
      if (referredBy) {
        parentUserDoc = await Users.findOne({ userId: referredBy.trim() });
        if (parentUserDoc && !referrerName) {
          referrerName = parentUserDoc.name;
        }
      }

      // create a new application document
      let newApplication = new UserApplication({
        name,
        gender,
        dateOfBirth,
        relationType,
        relationWith,
        profession,
        bloodGroup,
        state,
        district,
        mobile,
        aadharNo,
        block,
        village,
        fullAddress,
        pinCode,
        email,
        profilePicture,
        idType,
        idDocument,
        otherDocument,
        membershipType,
        referredBy: referredBy || null,
        parentUser: parentUserDoc ? parentUserDoc._id : null,
        referralCode,
        role: "Coordinator",
        referrerName: referrerName || (parentUserDoc ? parentUserDoc.name : null),
        type,
        position,
        assignedDistrict,
        payment: {
          mode: paymentMode,
          transactionId: cleanTxnId,
          receiptUrl
        }
      });

      await newApplication.save();

      res.status(201).json({
        created: true,
        message: 'Application submitted successfully!',
        data: newApplication
      });
    } catch (error) {
      console.error('Error saving user application:', error);
      res.status(500).json({
        created: false,
        // message: 'Server error while submitting application.',
        message: error.message,
        error: "Error in Server"
      });
    }
  }
);

// ===== POST ROUTE =====
router.post(
  '/rojgaar/apply',
  upload.fields([
    { name: 'selfPhoto', maxCount: 1 },
    { name: 'idProofFront', maxCount: 1 },
    { name: 'idProofBack', maxCount: 1 }
  ]),
  async (req, res) => {
    try {
      let {
        name,
        address,
        state,
        mob,
        qualification,
        isExperienced,
        experiences,
        age,
        post
      } = req.body;

      const cleanState = String(state || '').trim();

      const cleanMob = String(mob || '').replace(/\D/g, '').slice(-10);
      if (cleanMob.length !== 10) {
        return res.status(400).json({
          created: false,
          message: 'Please enter a valid 10-digit mobile number.'
        });
      }

      const existingRojgaar = await rojgaar.findOne({
        mob: { $in: [cleanMob, String(mob || '').trim()] }
      }).select('_id').lean();
      if (existingRojgaar) {
        return res.status(400).json({
          created: false,
          message: 'A Rojgaar form has already been submitted with this mobile number.'
        });
      }
      mob = cleanMob;

      // Extract file paths safely
      const selfPhotoUrl = req.files['selfPhoto'] ? `/uploads/documents/${req.files['selfPhoto'][0].filename}` : null;
      const idProofFrontUrl = req.files['idProofFront'] ? `/uploads/documents/${req.files['idProofFront'][0].filename}` : null;
      const idProofBackUrl = req.files['idProofBack'] ? `/uploads/documents/${req.files['idProofBack'][0].filename}` : null;

      // Ensure experiences is parsed properly if sent as string or array
      let parsedExperiences = [];
      if (isExperienced === 'true' || isExperienced === true) {
          if (typeof experiences === 'string') {
              try {
                  parsedExperiences = JSON.parse(experiences);
              } catch (e) {
                  console.error('Error parsing experiences:', e);
              }
          } else if (Array.isArray(experiences)) {
              parsedExperiences = experiences;
          }
      }

      // Auto-assign to matching Rojgaar Worker by state (if configured)
      let matchedWorker = null;
      if (cleanState) {
        matchedWorker = await Users.findOne({
          role: 'rojgaar_worker',
          assignedStates: { $regex: new RegExp(`^\\s*${escapeRegex(cleanState)}\\s*$`, 'i') }
        }).select('_id name').lean();
      }

      // Create a new application document
      let newApplication = new rojgaar({
        name,
        address,
        state: cleanState,
        mob,
        qualification,
        isExperienced: isExperienced === 'true' || isExperienced === true,
        experiences: parsedExperiences,
        age,
        post,
        selfPhoto: selfPhotoUrl,
        idProofFront: idProofFrontUrl,
        idProofBack: idProofBackUrl,
        ...(matchedWorker ? {
          assignedTo: matchedWorker._id,
          assignedToName: matchedWorker.name,
          handlingUser: matchedWorker.name
        } : {})
      });

      await newApplication.save();

      // Forward to Superfone webhook integration
      const nameParts = (name || '').trim().split(/\s+/);
      const firstName = nameParts[0] || '';
      const lastName = nameParts.slice(1).join(' ') || '';

      const superfonePayload = {
        first_name: firstName,
        last_name: lastName,
        email: [],
        additional_info: `Qualification: ${qualification || 'N/A'}, Age: ${age || 'N/A'}, Experienced: ${isExperienced || 'N/A'}, Post: ${post || 'N/A'}`,
        customer_phone: mob ? String(mob).trim() : '',
        source: "Rojgaar Form",
        leadgroupid: 123,
        source_type: "rojgaar_form",
        address: {
          text: address || ''
        }
      };

      sendToSuperfone(superfonePayload).catch(err => {
        console.error("Superfone rojgaar form webhook call error:", err);
      });

      res.status(201).json({
        created: true,
        message: 'Application submitted successfully!',
        data: newApplication
      });
    } catch (error) {
      console.error('Error saving user application:', error);
      res.status(500).json({
        created: false,
        message: error.message,
        error: "Error in Server"
      });
    }
  }
);

router.get('/all', async (req, res) => {
  let data = await UserApplication.find()
  res.json(data)
})

router.post('/check-email', async (req, res) => {
  try {
    const { email } = req.body;
    const result = await checkEmailAvailability(email);
    return res.json(result);
  } catch (err) {
    console.error('Error checking email availability:', err);
    res.status(500).json({ available: false, message: 'Server error checking email.' });
  }
});

router.post('/check-transaction-id', async (req, res) => {
  try {
    const { transactionId } = req.body;
    const result = await checkTransactionIdAvailability(transactionId);
    return res.json(result);
  } catch (err) {
    console.error('Error checking transaction ID availability:', err);
    res.status(500).json({ available: false, message: 'Server error checking Transaction ID.' });
  }
});

router.post('/check-district-head', async (req, res) => {
  try {
    const { assignedDistrict } = req.body;
    if (!assignedDistrict) {
      return res.status(400).json({ success: false, message: 'Assigned district is required' });
    }
    
    // Check in users first
    const existingUser = await Users.findOne({ 
      type: 'stockorder', 
      position: 'District Head',
      assignedDistrict: { $regex: new RegExp(`^${assignedDistrict}$`, 'i') },
      isSuspended: { $ne: true }
    });

    if (existingUser) {
      return res.json({ available: false, message: 'District head position is already taken for this district.' });
    }

    // Optionally, check if there is an approved or pending application as well
    const existingApp = await UserApplication.findOne({
      type: 'stockorder',
      position: 'District Head',
      assignedDistrict: { $regex: new RegExp(`^${assignedDistrict}$`, 'i') },
      approveStatus: { $ne: 'Rejected' }
    });

    if (existingApp) {
      return res.json({ available: false, message: 'District head position is already taken or under review for this district.' });
    }

    return res.json({ available: true });

  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: 'Server error' });
  }
});

// GET all applications
router.get('/applied', async (req, res) => {
  if (req.session.userId) {
    try {
      let user = await Users.findOne({ _id: req.session.userId })
      // const applications = await UserApplication.find().sort({ createdAt: -1 });
      let result;
      if (user.role == "Coordinator") {
        result = await UserApplication.aggregate([
          {
            $sort: { createdAt: -1 } // latest first
          },
          {
            $match: { approveStatus: "Pending", parentUser: user._id }
          },
          {
            $lookup: {
              from: "users",              // collection name (must match in lowercase plural)
              localField: "parentUser",   // field in UserApplication
              foreignField: "_id", // field in User
              as: "referrer",             // alias for matched user
            },
          },
          {
            $unwind: {
              path: "$referrer",
              preserveNullAndEmptyArrays: true, // keep even if no referrer found
            },
          },
          {
            $project: {
              // keep all original fields
              name: 1,
              gender: 1,
              dateOfBirth: 1,
              relationType: 1,
              relationWith: 1,
              profession: 1,
              bloodGroup: 1,
              state: 1,
              district: 1,
              mobile: 1,
              role: 1,
              aadharNo: 1,
              block: 1,
              village: 1,
              fullAddress: 1,
              pinCode: 1,
              email: 1,
              profilePicture: 1,
              idType: 1,
              approveStatus: 1,
              idDocument: 1,
              otherDocument: 1,
              membershipType: 1,
              referredBy: 1,
              referrerName: 1,
              type: 1,
              position: 1,
              assignedDistrict: 1,
              payment: 1,
              createdAt: 1,
              parentUser: 1,
              // only specific fields from referral user
              'referrer._id': 1,
              'referrer.name': 1,
              'referrer.userId': 1,
              'referrer.position': 1,
              'referrer.role': 1,
            }
          },
        ]);
      }
      else {
        result = await UserApplication.aggregate([
          {
            $sort: { createdAt: -1 } // latest first
          },
          {
            $match: { approveStatus: "Pending" }
          },
          {
            $lookup: {
              from: "users",              // collection name (must match in lowercase plural)
              localField: "parentUser",   // field in UserApplication
              foreignField: "_id", // field in User
              as: "referrer",             // alias for matched user
            },
          },
          {
            $unwind: {
              path: "$referrer",
              preserveNullAndEmptyArrays: true, // keep even if no referrer found
            },
          },
          {
            $project: {
              // keep all original fields
              name: 1,
              gender: 1,
              dateOfBirth: 1,
              relationType: 1,
              relationWith: 1,
              profession: 1,
              bloodGroup: 1,
              state: 1,
              district: 1,
              mobile: 1,
              role: 1,
              aadharNo: 1,
              block: 1,
              village: 1,
              fullAddress: 1,
              pinCode: 1,
              email: 1,
              profilePicture: 1,
              idType: 1,
              approveStatus: 1,
              idDocument: 1,
              otherDocument: 1,
              membershipType: 1,
              referredBy: 1,
              referrerName: 1,
              type: 1,
              position: 1,
              assignedDistrict: 1,
              payment: 1,
              createdAt: 1,
              parentUser: 1,
              // only specific fields from referral user
              'referrer._id': 1,
              'referrer.name': 1,
              'referrer.userId': 1,
              'referrer.position': 1,
              'referrer.role': 1,
            }
          },
        ]);
      }

      // Resolve any applications where parentUser wasn't populated but referredBy exists
      const missingRefCodes = [];
      result.forEach(app => {
        if (!app.referrer && app.referredBy) {
          missingRefCodes.push(app.referredBy.trim());
        }
      });

      if (missingRefCodes.length > 0) {
        const foundUsers = await Users.find({
          $or: [
            { userId: { $in: missingRefCodes } },
            { referralCode: { $in: missingRefCodes } }
          ]
        }).select('_id name userId position role referralCode').lean();

        const refUserMap = new Map();
        foundUsers.forEach(u => {
          if (u.userId) refUserMap.set(u.userId.toString(), u);
          if (u.referralCode) refUserMap.set(u.referralCode.toString(), u);
        });

        result.forEach(app => {
          if (!app.referrer && app.referredBy) {
            const matched = refUserMap.get(app.referredBy.trim());
            if (matched) {
              app.referrer = matched;
            }
          }
        });
      }


      // console.log(result);
      let users = await Users.find({
        $or: [
          { type: { $regex: new RegExp("^(singleorder|stockorder)$", "i") } },
          { role: { $in: ['Admin', 'stock_operator', 'Coordinator'] } },
          { position: { $exists: true, $ne: '' } }
        ]
      }).select('name referralCode userId position type role city district -_id').sort({ name: 1 }).lean();


      res.render('applications', { applications: result, page: "All Applications", user, users });
    } catch (error) {
      console.log(error);
      res.redirect('/auth/login')
    }
  }
  else {
    res.redirect('/auth/login')
  }
});

// GET all applications
router.put('/rojgaar/update-handling-user/:id', async (req, res) => {
  try {
    const { handlingUser } = req.body;
    await rojgaar.findByIdAndUpdate(req.params.id, {
      $set: { handlingUser: String(handlingUser || '').trim() }
    });
    res.json({ success: true, message: 'Assigned user updated successfully' });
  } catch (err) {
    console.error('Error updating rojgaar handlingUser:', err);
    res.json({ success: false, message: err.message });
  }
});

// ===== ROJGAAR WORKER MANAGEMENT (Rojgaar Admin & Admin) =====
const UNASSIGNED_PENDING_ROJGAAR_FILTER = {
  assignedTo: null,
  handlingUser: { $in: ['', null] },
  assignedToName: { $in: ['', null] },
  approveStatus: { $in: ['Pending', 'pending', null] }
};

let rojgaarAssignQueue = Promise.resolve();
function withRojgaarAssignLock(fn) {
  const next = rojgaarAssignQueue.then(fn, fn);
  rojgaarAssignQueue = next.catch(() => {});
  return next;
}

function normalizeAssignedStates(raw) {
  if (Array.isArray(raw)) {
    return Array.from(new Set(raw.map(s => String(s || '').trim()).filter(Boolean)));
  }
  if (typeof raw === 'string' && raw.trim()) {
    return Array.from(new Set(raw.split(',').map(s => s.trim()).filter(Boolean)));
  }
  return [];
}

async function syncRojgaarAssignmentsForWorker(worker) {
  // Remove previous assignments for this worker
  await rojgaar.updateMany(
    { assignedTo: worker._id },
    { $set: { assignedTo: null, assignedToName: '', handlingUser: '' } }
  );

  const states = normalizeAssignedStates(worker.assignedStates);
  if (states.length === 0) return 0;

  const stateFilter = buildRojgaarStateFilter(states);
  const res = await rojgaar.updateMany(
    stateFilter,
    {
      $set: {
        assignedTo: worker._id,
        assignedToName: worker.name,
        handlingUser: worker.name
      }
    }
  );
  return res.modifiedCount || 0;
}

router.get('/rojgaar/workers', async (req, res) => {
  if (!req.session.userId) return res.redirect('/auth/login');
  try {
    const user = await Users.findOne({ _id: req.session.userId });
    if (!user || (user.role !== 'rojgaar_admin' && user.role !== 'Admin')) {
      return res.redirect('/auth/login');
    }

    const workers = await Users.find({ role: 'rojgaar_worker' }).sort({ createdAt: -1 }).lean();

    const enrichedWorkers = await Promise.all(workers.map(async (w) => {
      const states = normalizeAssignedStates(w.assignedStates);
      if (states.length === 0) {
        return { ...w, assignedStates: [], assignedTotal: 0, assignedPending: 0 };
      }
      const stateFilter = buildRojgaarStateFilter(states);
      const [assignedTotal, assignedPending] = await Promise.all([
        rojgaar.countDocuments(stateFilter),
        rojgaar.countDocuments({
          ...stateFilter,
          approveStatus: { $in: ['Pending', 'pending', null] }
        })
      ]);
      return { ...w, assignedStates: states, assignedTotal, assignedPending };
    }));

    const unassignedPendingCount = await rojgaar.countDocuments(UNASSIGNED_PENDING_ROJGAAR_FILTER);

    res.render('rojgaarWorkers', {
      user,
      workers: enrichedWorkers,
      unassignedPendingCount,
      indianStates: INDIAN_STATES,
      page: 'Rojgaar Worker Management'
    });
  } catch (err) {
    console.error('Error loading rojgaar workers:', err);
    res.status(500).send('Error loading Rojgaar Worker Management');
  }
});

router.post('/rojgaar/workers', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ success: false, message: 'Unauthorized' });
  try {
    const adminUser = await Users.findOne({ _id: req.session.userId });
    if (!adminUser || (adminUser.role !== 'rojgaar_admin' && adminUser.role !== 'Admin')) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    const { name, email, mobile, password, assignedStates } = req.body;
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!name || !cleanEmail || !password) {
      return res.status(400).json({ success: false, message: 'Name, Email, and Password are required.' });
    }

    const existing = await Users.findOne({ email: cleanEmail });
    if (existing) {
      return res.status(400).json({ success: false, message: 'An account with this email already exists.' });
    }

    const cleanStates = normalizeAssignedStates(assignedStates);
    const hashedPassword = await bcrypt.hash(String(password), 10);
    const worker = await Users.create({
      name: String(name).trim(),
      email: cleanEmail,
      mobile: String(mobile || '').trim(),
      password: hashedPassword,
      role: 'rojgaar_worker',
      assignedStates: cleanStates,
      userId: `RW-${Date.now().toString().slice(-6)}`
    });

    const assignedCount = await syncRojgaarAssignmentsForWorker(worker);

    res.json({
      success: true,
      message: `Rojgaar Worker created successfully! (${assignedCount} state-matched form(s) assigned)`,
      data: worker
    });
  } catch (err) {
    console.error('Error creating rojgaar worker:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put('/rojgaar/workers/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ success: false, message: 'Unauthorized' });
  try {
    const adminUser = await Users.findOne({ _id: req.session.userId });
    if (!adminUser || (adminUser.role !== 'rojgaar_admin' && adminUser.role !== 'Admin')) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    const worker = await Users.findOne({ _id: req.params.id, role: 'rojgaar_worker' });
    if (!worker) {
      return res.status(404).json({ success: false, message: 'Rojgaar Worker not found.' });
    }

    const { name, email, mobile, password, assignedStates } = req.body;
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!name || !cleanEmail) {
      return res.status(400).json({ success: false, message: 'Name and Email are required.' });
    }

    const duplicate = await Users.findOne({ email: cleanEmail, _id: { $ne: worker._id } });
    if (duplicate) {
      return res.status(400).json({ success: false, message: 'Another account with this email already exists.' });
    }

    worker.name = String(name).trim();
    worker.email = cleanEmail;
    worker.mobile = String(mobile || '').trim();
    worker.assignedStates = normalizeAssignedStates(assignedStates);
    if (password && String(password).trim()) {
      worker.password = await bcrypt.hash(String(password), 10);
    }

    await worker.save();
    const assignedCount = await syncRojgaarAssignmentsForWorker(worker);

    res.json({
      success: true,
      message: `Rojgaar Worker updated successfully! (${assignedCount} state-matched form(s) assigned)`,
      data: worker
    });
  } catch (err) {
    console.error('Error updating rojgaar worker:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post('/rojgaar/workers/clear-assignments', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ success: false, message: 'Unauthorized' });
  try {
    const adminUser = await Users.findOne({ _id: req.session.userId });
    if (!adminUser || (adminUser.role !== 'rojgaar_admin' && adminUser.role !== 'Admin')) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    const result = await rojgaar.updateMany(
      {},
      { $set: { assignedTo: null, assignedToName: '', handlingUser: '' } }
    );
    await Users.updateMany({ role: 'rojgaar_worker' }, { $set: { assignedStates: [] } });
    res.json({
      success: true,
      message: `Cleared assignments from ${result.modifiedCount || 0} Rojgaar form(s) and reset worker states.`
    });
  } catch (err) {
    console.error('Error clearing rojgaar assignments:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

router.delete('/rojgaar/workers/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ success: false, message: 'Unauthorized' });
  try {
    const adminUser = await Users.findOne({ _id: req.session.userId });
    if (!adminUser || (adminUser.role !== 'rojgaar_admin' && adminUser.role !== 'Admin')) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    await Users.findOneAndDelete({ _id: req.params.id, role: 'rojgaar_worker' });
    await rojgaar.updateMany(
      { assignedTo: req.params.id },
      { $set: { assignedTo: null, assignedToName: '', handlingUser: '' } }
    );
    res.json({ success: true, message: 'Worker deleted successfully.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post('/rojgaar/workers/:id/assign', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ success: false, message: 'Unauthorized' });
  try {
    const adminUser = await Users.findOne({ _id: req.session.userId });
    if (!adminUser || (adminUser.role !== 'rojgaar_admin' && adminUser.role !== 'Admin')) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    const worker = await Users.findOne({ _id: req.params.id, role: 'rojgaar_worker' });
    if (!worker) {
      return res.status(404).json({ success: false, message: 'Rojgaar Worker not found.' });
    }

    const count = parseInt(req.body.count, 10);
    if (!count || count <= 0) {
      return res.status(400).json({ success: false, message: 'Please enter a valid number greater than 0.' });
    }

    const totalAssigned = await withRojgaarAssignLock(async () => {
      let assignedSoFar = 0;
      let attempts = 0;
      const maxAttempts = 10;

      while (assignedSoFar < count && attempts < maxAttempts) {
        attempts++;
        const remaining = count - assignedSoFar;
        const candidates = await rojgaar.find(UNASSIGNED_PENDING_ROJGAAR_FILTER)
          .sort({ createdAt: -1, _id: -1 })
          .limit(remaining)
          .select('_id')
          .lean();

        if (candidates.length === 0) break;

        const ids = candidates.map(f => f._id);
        const updateRes = await rojgaar.updateMany(
          { _id: { $in: ids }, ...UNASSIGNED_PENDING_ROJGAAR_FILTER },
          {
            $set: {
              assignedTo: worker._id,
              assignedToName: worker.name,
              handlingUser: worker.name
            }
          }
        );

        assignedSoFar += updateRes.modifiedCount || 0;
        if (candidates.length < remaining && (updateRes.modifiedCount || 0) === candidates.length) {
          break;
        }
      }

      return assignedSoFar;
    });

    if (totalAssigned === 0) {
      return res.status(400).json({
        success: false,
        message: 'No unassigned pending Rojgaar forms available to assign.'
      });
    }

    res.json({
      success: true,
      assignedCount: totalAssigned,
      message: `${totalAssigned} latest pending Rojgaar form(s) assigned to ${worker.name}.`
    });
  } catch (err) {
    console.error('Error assigning rojgaar data:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get('/rojgaar/notes', async (req, res) => {
  if (!req.session.userId) return res.redirect('/auth/login');
  try {
    const user = await Users.findOne({ _id: req.session.userId });
    if (!user || !['rojgaar_admin', 'rojgaar_worker', 'Admin'].includes(user.role)) {
      return res.redirect('/auth/login');
    }
    const notesQuery = { panel: 'rojgaar' };
    if (user.role === 'rojgaar_worker') {
      notesQuery.createdBy = user._id;
    }
    const notesList = await AdminNote.find(notesQuery).sort({ createdAt: -1 }).lean();
    res.render('notes', {
      user,
      panel: 'rojgaar',
      baseUrl: '/applications/rojgaar/notes',
      notesList,
      page: 'Rojgaar Sathi Notes'
    });
  } catch (err) {
    console.error('Error loading rojgaar notes:', err);
    res.status(500).send('Error loading notes');
  }
});

router.post('/rojgaar/notes', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ success: false, message: 'Unauthorized' });
  try {
    const user = await Users.findOne({ _id: req.session.userId });
    if (!user || !['rojgaar_admin', 'rojgaar_worker', 'Admin'].includes(user.role)) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    const { name, mobile, notes } = req.body;
    if (!mobile || !notes) {
      return res.status(400).json({ success: false, message: 'Mobile and Notes are required.' });
    }
    const doc = await AdminNote.create({
      panel: 'rojgaar',
      name: String(name || '').trim(),
      mobile: String(mobile).trim(),
      notes: String(notes).trim(),
      status: 'Pending',
      createdBy: user._id,
      createdByName: user.name || ''
    });
    res.json({ success: true, data: doc });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put('/rojgaar/notes/:id/status', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ success: false, message: 'Unauthorized' });
  try {
    const user = await Users.findOne({ _id: req.session.userId });
    if (!user || !['rojgaar_admin', 'rojgaar_worker', 'Admin'].includes(user.role)) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    const { status } = req.body;
    if (!['Pending', 'Interested', 'Not Interested', 'Done'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid status' });
    }
    await AdminNote.findOneAndUpdate({ _id: req.params.id, panel: 'rojgaar' }, { $set: { status } });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.delete('/rojgaar/notes/:id', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ success: false, message: 'Unauthorized' });
  try {
    const user = await Users.findOne({ _id: req.session.userId });
    if (!user || !['rojgaar_admin', 'rojgaar_worker', 'Admin'].includes(user.role)) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    await AdminNote.findOneAndDelete({ _id: req.params.id, panel: 'rojgaar' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get('/rojgaar/applied', async (req, res) => {
  if (req.session.userId) {
    try {
      let user = await Users.findOne({ _id: req.session.userId })
      
      let baseMatch = {};
      if (user.role == "Coordinator") {
        baseMatch.parentUser = user._id;
      } else if (user.role === "rojgaar_worker") {
        Object.assign(baseMatch, buildRojgaarStateFilter(user.assignedStates));
      }
      baseMatch.approveStatus = { $nin: ["Approved", "Cancelled"] };

      // Compute counts for tabs/filter buttons
      const countAgg = await rojgaar.aggregate([
        { $match: baseMatch },
        {
          $group: {
            _id: { $toLower: "$approveStatus" },
            count: { $sum: 1 }
          }
        }
      ]);

      let counts = { all: 0, pending: 0, interested: 0, notInterested: 0 };
      countAgg.forEach(c => {
        counts.all += c.count;
        if (c._id === "interested") counts.interested += c.count;
        else if (c._id === "not interested" || c._id === "not_interested") counts.notInterested += c.count;
        else counts.pending += c.count;
      });

      // Filter query based on req.query.status
      let matchQuery = { ...baseMatch };
      const currentStatus = (req.query.status || 'all').toLowerCase().trim();

      if (currentStatus === 'pending') {
        matchQuery.approveStatus = { $in: ["Pending", "pending", null] };
      } else if (currentStatus === 'interested') {
        matchQuery.approveStatus = { $in: ["Interested", "interested"] };
      } else if (currentStatus === 'not interested' || currentStatus === 'not_interested') {
        matchQuery.approveStatus = { $in: ["Not Interested", "not interested"] };
      }

      let result = await rojgaar.aggregate([
        {
          $match: matchQuery
        },
        {
          $sort: { createdAt: -1 } // latest first
        },
        {
          $lookup: {
            from: "users",              // collection name
            localField: "parentUser",   // field in UserApplication
            foreignField: "_id",        // field in User
            as: "referrer",             // alias for matched user
          },
        },
        {
          $unwind: {
            path: "$referrer",
            preserveNullAndEmptyArrays: true,
          },
        },
        {
          $project: {
            name: 1,
            address: 1,
            state: 1,
            mob: 1,
            qualification: 1,
            isExperienced: 1,
            experiences: 1,
            age: 1,
            selfPhoto: 1,
            idProofFront: 1,
            idProofBack: 1,
            post: 1,
            approveStatus: 1,
            handlingUser: 1,
            assignedTo: 1,
            assignedToName: 1,
            referredBy: 1,
            referrerName: 1,
            type: 1,
            position: 1,
            createdAt: 1,
            'referrer._id': 1,
            'referrer.name': 1,
          }
        },
      ]);

      let users = await Users.find({
        $or: [
          { type: { $regex: new RegExp("^(singleorder|stockorder)$", "i") } },
          { role: { $in: ['Admin', 'stock_operator', 'Coordinator'] } },
          { position: { $exists: true, $ne: '' } }
        ]
      }).select('name referralCode userId position type role city district -_id').sort({ name: 1 }).lean();

      res.render('rojgaarsathi', { 
        applications: result, 
        page: "Rojgaar Sathi", 
        user, 
        users,
        currentStatus,
        counts
      });
    } catch (error) {
      console.log(error);
      res.redirect('/auth/login')
    }
  }
  else {
    res.redirect('/auth/login')
  }
});



// GET single application (for View Modal)
router.get('/one/:id', async (req, res) => {
  try {
    const result = await UserApplication.aggregate([
      {
        $match: { _id: new mongoose.Types.ObjectId(req.params.id) }
      },
      {
        $lookup: {
          from: 'users',
          localField: 'parentUser',
          foreignField: '_id',
          as: 'parentDoc'
        }
      },
      {
        $unwind: {
          path: '$parentDoc',
          preserveNullAndEmptyArrays: true
        }
      },
      {
        $lookup: {
          from: 'users', // same collection name
          localField: 'referredBy',
          foreignField: 'userId',
          as: 'referralUser'
        }
      },
      {
        $unwind: {
          path: '$referralUser',
          preserveNullAndEmptyArrays: true
        }
      },
      {
        $project: {
          // all fields from main application
          name: 1,
          gender: 1,
          dateOfBirth: 1,
          relationType: 1,
          relationWith: 1,
          profession: 1,
          bloodGroup: 1,
          state: 1,
          district: 1,
          mobile: 1,
          role: 1,
          aadharNo: 1,
          block: 1,
          village: 1,
          fullAddress: 1,
          pinCode: 1,
          email: 1,
          profilePicture: 1,
          idType: 1,
          approveStatus: 1,
          idDocument: 1,
          otherDocument: 1,
          membershipType: 1,
          referredBy: 1,
          referrerName: 1,
          parentUser: 1,
          type: 1,
          position: 1,
          assignedDistrict: 1,
          payment: 1,
          createdAt: 1,

          // fields for parentDoc
          'parentDoc._id': 1,
          'parentDoc.name': 1,
          'parentDoc.userId': 1,
          'parentDoc.position': 1,
          'parentDoc.district': 1,
          'parentDoc.role': 1,

          // fields for referral user
          'referralUser._id': 1,
          'referralUser.name': 1,
          'referralUser.userId': 1,
          'referralUser.position': 1,
          'referralUser.district': 1,
        }
      }
    ]);

    if (!result.length) {
      return res.status(404).json({ success: false, message: "Application not found" });
    }

    let appData = result[0] || {};
    let resolvedParent = appData.parentDoc || appData.referralUser || null;

    if (!resolvedParent && appData.referredBy) {
      resolvedParent = await Users.findOne({
        $or: [
          { userId: appData.referredBy.toString().trim() },
          { referralCode: appData.referredBy.toString().trim() }
        ]
      }).select('_id name userId position district role').lean();
    }

    // Determine query for available parent users
    let parentQuery = {};
    if (appData.type === 'singleorder') {
      parentQuery = {
        $or: [
          { type: { $regex: new RegExp("^singleorder$", "i") } },
          { role: { $in: ['Admin', 'stock_operator', 'Coordinator'] } },
          { position: { $exists: true, $ne: '' } }
        ]
      };
    } else if (appData.type) {
      parentQuery.type = appData.type;
    } else {
      parentQuery.role = "Coordinator";
    }

    let parents = await Users.find(parentQuery).select('_id name district position userId role').sort({ name: 1 }).lean();

    // Ensure resolvedParent is included in dropdown list if not already present
    if (resolvedParent && !parents.some(p => p._id.toString() === resolvedParent._id.toString())) {
      parents.unshift(resolvedParent);
    }

    const currentParentId = (appData.parentUser ? appData.parentUser.toString() : '') || (resolvedParent ? resolvedParent._id.toString() : '');

    let options = '<option value="">Direct Came (No Parent User)</option>';
    parents.forEach((p) => {
      let isSelected = (currentParentId && currentParentId === p._id.toString()) ? 'selected' : '';
      options += `<option value="${p._id}" ${isSelected}>${p.name} - ${p.district || 'N/A'} - (${p.position || 'Member'}) [ID: #${p.userId || 'N/A'}]</option>`;
    });

    res.json({ 
      success: true, 
      data: appData, 
      options,
      parent: resolvedParent || null,
      parentId: currentParentId || ''
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: err.message });
  }
});


// GET single rojgaar application
router.get('/rojgaar/one/:id', async (req, res) => {
  try {
    const result = await rojgaar.aggregate([
      {
        $match: { _id: new mongoose.Types.ObjectId(req.params.id) }
      },
      {
        $lookup: {
          from: 'users',
          localField: 'referredBy',
          foreignField: 'userId',
          as: 'referralUser'
        }
      },
      {
        $unwind: {
          path: '$referralUser',
          preserveNullAndEmptyArrays: true
        }
      },
      {
        $project: {
          name: 1,
          address: 1,
          mob: 1,
          qualification: 1,
          isExperienced: 1,
          experiences: 1,
          age: 1,
          selfPhoto: 1,
          idProofFront: 1,
          idProofBack: 1,
          post: 1,
          approveStatus: 1,
          referredBy: 1,
          referrerName: 1,
          createdAt: 1,
          // only name and id for referral user
          'referralUser._id': 1,
          'referralUser.name': 1,
        }
      }
    ]);

    if (!result.length) {
      return res.status(404).json({ success: false, message: "Application not found" });
    }

    res.json({ success: true, data: result[0] });

  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: err.message });
  }
});


// DELETE application
router.delete('/delete/:id', async (req, res) => {
  try {
    await UserApplication.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});


router.delete('/rojgaar/delete/:id', async (req, res) => {
  try {
    await rojgaar.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Update status of Rojgaar application (pending, interested, not interested)
const handleRojgaarStatusUpdate = async (req, res) => {
  try {
    const { status } = req.body;
    let formattedStatus = "Pending";
    if (status) {
      const lower = status.toLowerCase().trim();
      if (lower === "interested") formattedStatus = "Interested";
      else if (lower === "not interested" || lower === "not_interested") formattedStatus = "Not Interested";
      else if (lower === "pending") formattedStatus = "Pending";
      else formattedStatus = status;
    }

    const updated = await rojgaar.findByIdAndUpdate(
      req.params.id,
      { $set: { approveStatus: formattedStatus } },
      { new: true }
    );

    if (!updated) {
      return res.status(404).json({ success: false, message: "Application not found" });
    }

    res.json({
      success: true,
      message: `Status updated to ${formattedStatus}`,
      status: formattedStatus
    });
  } catch (err) {
    console.error("Error updating rojgaar status:", err);
    res.status(500).json({ success: false, message: err.message });
  }
};

router.post('/rojgaar/update-status/:id', handleRojgaarStatusUpdate);
router.put('/rojgaar/update-status/:id', handleRojgaarStatusUpdate);
router.post('/rojgaar/status/:id', handleRojgaarStatusUpdate);


router.get('/type/:type', async (req, res) => {
  let type = req.params.type;
  let users;
  if (type === 'stockorder') {
    users = await Users.find({ type: 'stockorder' }).select('name userId position city district -_id');
  } else if (type === 'singleorder') {
    users = await Users.find({
      $or: [
        { type: { $regex: new RegExp("^singleorder$", "i") } },
        { role: { $in: ['Admin', 'stock_operator', 'Coordinator'] } },
        { position: { $exists: true, $ne: '' } }
      ]
    }).select('name userId position city district role -_id').sort({ name: 1 });
  } else {
    users = await Users.find({ role: "Coordinator" }).select('name referralCode userId city position district -_id');
  }
  let user = '';
  res.render('applicationform', { users, user, type });
});

router.get('/rojgaar', async (req, res) => {
  let type = 'singleorder'
  res.render('rojgaar', { type, indianStates: INDIAN_STATES })
})



router.get('/user/:id', async (req, res) => {
  let user = await Users.findOne({ userId: req.params.id }).select('name userId -_id');
  // console.log(user);
  let users = ''
  res.render('applicationform', { user, users })
})



router.post(
  '/approve/:id',
  upload.fields([
    { name: 'profilePicture', maxCount: 1 },
    { name: 'idDocument', maxCount: 1 },
    { name: 'otherDocument', maxCount: 1 },
    { name: 'receiptUrl', maxCount: 1 }
  ]),
  async (req, res) => {
    try {
      let {
        name,
        gender,
        dateOfBirth,
        relationType,
        relationWith,
        profession,
        bloodGroup,
        state,
        district,
        mobile,
        aadharNo,
        block,
        village,
        fullAddress,
        pinCode,
        // role,
        email,
        idType,
        membershipType,
        referredBy,
        referrerName,
        paymentMode,
        paymentTransactionId,
        transactionId,
        head,
        authority,
        validstart,
        validend,
        panNumber,
        amount,
        type,
        position,
        parentuser,
        assignedDistrict,
      } = req.body;

      console.log(req.body);

      if (email && email.trim()) {
        const escapedEmail = email.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const duplicateUser = await Users.findOne({ email: new RegExp(`^${escapedEmail}$`, 'i') });
        if (duplicateUser) {
          return res.status(400).json({
            success: false,
            message: 'This email is already registered to an existing verified user. Only one account can be registered with a single email.'
          });
        }
      }

      let appUser = await UserApplication.findOne({ _id: req.params.id }).select('-approveStatus -_id -__v -createdAt');
      if (!appUser) {
        appUser = await rojgaar.findOne({ _id: req.params.id }).select('-approveStatus -_id -__v -createdAt');
      }

      const incomingTxnId = (paymentTransactionId !== undefined ? paymentTransactionId : transactionId);
      const cleanTxnId = (incomingTxnId !== undefined ? String(incomingTxnId) : (appUser && appUser.payment ? (appUser.payment.transactionId || '') : '')).trim();
      if (cleanTxnId) {
        const escapedTxn = cleanTxnId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const duplicateTxnUser = await Users.findOne({ 'payment.transactionId': new RegExp(`^${escapedTxn}$`, 'i') });
        if (duplicateTxnUser) {
          return res.status(400).json({
            success: false,
            message: 'This Transaction ID is already used by an existing verified user. Please use a unique Transaction ID.'
          });
        }
      }

      // extract file paths safely, taking into account new uploads, existing files, and admin deletions
      let profilePicture = '';
      if (req.files && req.files['profilePicture']) {
        profilePicture = `/uploads/documents/${req.files['profilePicture'][0].filename}`;
      } else if (req.body.remove_profilePicture === 'true') {
        profilePicture = '';
      } else {
        profilePicture = appUser ? (appUser.profilePicture || '') : '';
      }

      let idDocument = '';
      if (req.files && req.files['idDocument']) {
        idDocument = `/uploads/documents/${req.files['idDocument'][0].filename}`;
      } else if (req.body.remove_idDocument === 'true') {
        idDocument = '';
      } else {
        idDocument = appUser ? (appUser.idDocument || '') : '';
      }

      let otherDocument = '';
      if (req.files && req.files['otherDocument']) {
        otherDocument = `/uploads/documents/${req.files['otherDocument'][0].filename}`;
      } else if (req.body.remove_otherDocument === 'true') {
        otherDocument = '';
      } else {
        otherDocument = appUser ? (appUser.otherDocument || '') : '';
      }

      let receiptUrl = '';
      if (req.files && req.files['receiptUrl']) {
        receiptUrl = `/uploads/documents/${req.files['receiptUrl'][0].filename}`;
      } else if (req.body.remove_receiptUrl === 'true') {
        receiptUrl = '';
      } else {
        receiptUrl = appUser && appUser.payment ? (appUser.payment.receiptUrl || '') : '';
      }

      let referralCode = "TL-" + nanoid(6).toUpperCase();

      await UserApplication.findByIdAndUpdate(req.params.id, {
        approveStatus: "Approved",
        profilePicture,
        idDocument,
        otherDocument,
        'payment.receiptUrl': receiptUrl
      });
      await rojgaar.findByIdAndUpdate(req.params.id, {
        approveStatus: "Approved",
        selfPhoto: profilePicture,
        idProofFront: idDocument,
        idProofBack: otherDocument
      });

      // Find the highest numeric userId among singleorder / stockorder users
      const numericUsers = await Users.find({
        type: { $in: ['singleorder', 'stockorder'] },
        userId: { $regex: /^\d+$/ }
      }).select('userId').lean();

      let maxNumber = 0;
      for (const u of numericUsers) {
        const n = parseInt(u.userId, 10);
        if (!isNaN(n) && n > maxNumber) {
          maxNumber = n;
        }
      }
      const nextNumber = maxNumber + 1;

      // 🆔 Format the new register number (formType-XX)
      let userId = `${String(nextNumber).padStart(2, "0")}`;

      // password 
      const password = await bcrypt.hash('1234', 10);

      // Resolve parent user reference
      const incomingParentUser = req.body.parentUser || req.body.parentuser || parentuser || null;
      let finalParentUser = incomingParentUser || (appUser && appUser.parentUser) || null;
      if (!finalParentUser && referredBy) {
        const foundParent = await Users.findOne({
          $or: [
            { userId: referredBy.toString().trim() },
            { referralCode: referredBy.toString().trim() }
          ]
        });
        if (foundParent) finalParentUser = foundParent._id;
      }

      // create a new application document
      let newApplication = new Users({
        name,
        gender,
        password,
        dateOfBirth,
        relationType,
        relationWith,
        profession,
        bloodGroup,
        state,
        district,
        assignedDistrict,
        mobile,
        aadharNo,
        block,
        village,
        fullAddress,
        pinCode,
        email,
        profilePicture,
        idType,
        idDocument,
        otherDocument,
        membershipType,
        referredBy,
        referrerName,
        referralCode,
        head,
        authority,
        validstart,
        validend,
        panNumber,
        amount,
        userId,
        type,
        position,
        parentUser: finalParentUser,
        role: "Coordinator",
        payment: {
          mode: paymentMode,
          transactionId: cleanTxnId,
          receiptUrl
        }
      });

      await newApplication.save();

      // after user creation
      await stock.create({
        userId: newApplication._id,
        totalStock: 0,
        OrthoCare: 0,
        DetoxCare: 0,
        ParentsWellnessCare: 0,
        ImmunityBoosterCare: 0,
        DiabetesCare: 0,
        HeartCare: 0,
        DigestiveCare: 0,
        EyeCare: 0,
        WeightLossCare: 0,
        EnergyAndWeaknessCare: 0,
        HairCare: 0,
        SkinCare: 0,
        ThyroidCare: 0,
        LiverAndKidneyCare: 0,
        LadiesWellnessCare: 0,
        InfinityMaleWellness: 0,
        InfinityFemaleWellness: 0,
        PilesCare: 0,
        AsthmaCare: 0,
        NeuroCare: 0,
        BloodPurifierCare: 0,
        BrainAndMemoryCare: 0,
        PowerWellnessCare: 0,
        TotalWellnessCare: 0,
      });

      // Send Salary Guide Email via Resend for Single Order users only (not for stock order)
      let emailStatusInfo = { sent: false, message: 'Email not sent' };
      try {
        const userType = (type || (appUser && appUser.type) || '').toLowerCase().trim();
        const isStockOrder = userType === 'stockorder' || userType === 'stock_order';
        const recipientEmail = (email || (appUser && appUser.email) || '').trim();

        if (!isStockOrder && recipientEmail) {
          const candidateName = name || (appUser && appUser.name) || 'Candidate';
          const candidatePosition = position || (appUser && appUser.position) || 'Field Officer';

          try {
            const emailResult = await sendSalaryGuideEmail({
              to: recipientEmail,
              name: candidateName,
              position: candidatePosition
            });

            if (emailResult && emailResult.success) {
              newApplication.salaryEmailStatus = 'sent';
              newApplication.salaryEmailSentAt = new Date();
              newApplication.salaryEmailError = null;
              await newApplication.save();
              console.log(`[Resend] Successfully sent salary guide to ${recipientEmail} for position ${candidatePosition}`);
              emailStatusInfo = { sent: true, message: `Salary guide email sent to ${recipientEmail}` };
            } else {
              const errDetail = emailResult && emailResult.error ? (typeof emailResult.error === 'object' ? (emailResult.error.message || JSON.stringify(emailResult.error)) : String(emailResult.error)) : 'Unknown error';
              newApplication.salaryEmailStatus = 'failed';
              newApplication.salaryEmailError = errDetail;
              await newApplication.save();
              console.error(`[Resend] Failed to send email to ${recipientEmail}:`, errDetail);
              emailStatusInfo = { sent: false, message: `Email failed: ${errDetail}` };
            }
          } catch (err) {
            newApplication.salaryEmailStatus = 'failed';
            newApplication.salaryEmailError = err.message;
            await newApplication.save();
            console.error(`[Resend] Error sending email to ${recipientEmail}:`, err.message);
            emailStatusInfo = { sent: false, message: `Email failed: ${err.message}` };
          }
        } else if (isStockOrder) {
          console.log(`[Resend] Skipping salary guide email: user "${name}" is of stock order type.`);
          emailStatusInfo = { sent: false, message: 'Stock order candidate (no salary guide email required)' };
        } else if (!recipientEmail) {
          console.log(`[Resend] Skipping salary guide email: no email address provided for user "${name}".`);
          emailStatusInfo = { sent: false, message: 'No email address provided for this user' };
        }
      } catch (emailErr) {
        console.error('[Resend] Unexpected error triggering salary guide email:', emailErr);
      }

      const alertMsg = emailStatusInfo.sent
        ? `Application verified! ✉️ Salary Guide email has been sent to ${newApplication.email}.`
        : `Application verified! (Email Status: ${emailStatusInfo.message})`;

      res.status(201).json({
        success: true,
        message: alertMsg,
        emailStatus: emailStatusInfo
      });
    } catch (error) {
      console.error('Error saving user application:', error);
      res.status(500).json({
        success: false,
        message: 'Server error while submitting application.',
        error: error.message
      });
    }
  }
);

// ===== UPDATE PAYMENT RECEIPT DIRECTLY FROM TABLE =====
router.post('/receipt/update/:id', upload.single('receiptUrl'), async (req, res) => {
  try {
    const { id } = req.params;
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No receipt file uploaded.' });
    }
    const receiptUrl = `/uploads/documents/${req.file.filename}`;

    let app = await UserApplication.findByIdAndUpdate(
      id,
      { 'payment.receiptUrl': receiptUrl },
      { new: true }
    );

    if (!app) {
      app = await rojgaar.findByIdAndUpdate(
        id,
        { 'payment.receiptUrl': receiptUrl },
        { new: true }
      );
    }

    if (!app) {
      return res.status(404).json({ success: false, message: 'Application not found.' });
    }

    res.json({
      success: true,
      message: 'Payment receipt updated successfully!',
      receiptUrl
    });
  } catch (error) {
    console.error('Error updating receipt:', error);
    res.status(500).json({ success: false, message: 'Server error updating receipt.', error: error.message });
  }
});

// ===== DELETE PAYMENT RECEIPT DIRECTLY FROM TABLE =====
router.post('/receipt/delete/:id', async (req, res) => {
  try {
    const { id } = req.params;
    let app = await UserApplication.findByIdAndUpdate(
      id,
      { 'payment.receiptUrl': '' },
      { new: true }
    );

    if (!app) {
      app = await rojgaar.findByIdAndUpdate(
        id,
        { 'payment.receiptUrl': '' },
        { new: true }
      );
    }

    if (!app) {
      return res.status(404).json({ success: false, message: 'Application not found.' });
    }

    res.json({
      success: true,
      message: 'Payment receipt deleted successfully!'
    });
  } catch (error) {
    console.error('Error deleting receipt:', error);
    res.status(500).json({ success: false, message: 'Server error deleting receipt.', error: error.message });
  }
});

module.exports = router;
