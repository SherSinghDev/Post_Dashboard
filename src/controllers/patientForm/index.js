let express = require('express')
const router = express.Router();
const multer = require('multer');
let Users = require('../../modals/users');
let Orders = require('../../modals/orders');
const PatientForm = require('../../modals/patientForm');
const { syncSpeedboxDeliveryStatuses } = require('../../services/speedboxSyncService');
const { getNextSequentialFormType } = require('../../modals/systemSetting');
const { sendToSuperfone } = require('../../services/superfoneWebhook');

// ===== MULTER CONFIGURATION =====
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, './src/assets/uploads/documents'); // ensure this folder exists
  },
  filename: (req, file, cb) => {
    cb(null, `${Date.now()}-${file.originalname}`)
  }
});

const upload = multer({ storage });

// ===== POST ROUTE =====
router.post(
  '/form',
  upload.single('medicalReport'),
  async (req, res) => {
    try {
      let {
        patientName,
        fatherOrHusbandName,
        gender,
        houseOrStreet,
        locality,
        cityOrDistrict,
        state,
        landmark,
        pinCode,
        mobileNumber,
        emergencyContact,
        diseaseName,
        referredBy,
        formType,
        duration,
        type

      } = req.body;

      let ref = referredBy || "Filled By Patient";

      // extract file paths safely
      let medicalReport = req.file ? `/uploads/documents/${req.file.filename}` : null;

      // Assign formType sequentially (form1 -> form2 -> ... -> formN -> form1)
      formType = await getNextSequentialFormType();

      // 🧩 Find the last patient entry for this formType
      const lastPatient = await PatientForm.findOne({ formType })
        .sort({ createdAt: -1 })
        .select("registerNo");

      let nextNumber = 1;

      if (lastPatient && lastPatient.registerNo) {
        const parts = lastPatient.registerNo.split("-");
        const lastNumber = parseInt(parts[1], 10);
        if (!isNaN(lastNumber)) nextNumber = lastNumber + 1;
      }

      // 🆔 Format the new register number (formType-XX)
      const registerNo = `${formType}-${String(nextNumber).padStart(2, "0")}`;

      // create a new application document
      let newApplication = new PatientForm({
        patientName,
        fatherOrHusbandName,
        gender,
        houseOrStreet,
        locality,
        cityOrDistrict,
        state,
        landmark,
        pinCode,
        mobileNumber,
        emergencyContact,
        diseaseName,
        medicalReport,
        referredBy: ref,
        formType,
        duration,
        type,
        registerNo, // add the generated register number
        otherStatus: { doctorStatus: 'pending' },
      });

      await newApplication.save();

      // Forward to Superfone webhook integration
      const nameParts = (patientName || '').trim().split(/\s+/);
      const firstName = nameParts[0] || '';
      const lastName = nameParts.slice(1).join(' ') || '';
      const fullAddressText = [houseOrStreet, locality, landmark, cityOrDistrict, state, pinCode].filter(Boolean).join(', ');

      const superfonePayload = {
        first_name: firstName,
        last_name: lastName,
        email: [],
        additional_info: `Disease: ${diseaseName || 'N/A'}, Duration: ${duration || 'N/A'}, Type: ${type || 'N/A'}, Form Type: ${formType || 'N/A'}, Register No: ${registerNo || 'N/A'}, Referred By: ${ref || 'N/A'}, Emergency Contact: ${emergencyContact || 'N/A'}`,
        customer_phone: mobileNumber ? String(mobileNumber).trim() : '',
        source: "Patient Form",
        leadgroupid: 123,
        source_type: formType || "patient_form",
        address: {
          text: fullAddressText || `${cityOrDistrict || ''}, ${state || ''}`.trim()
        }
      };

      sendToSuperfone(superfonePayload).catch(err => {
        console.error("Superfone patient form webhook call error:", err);
      });

      const payload = {
        sender: "917417271707",
        to: `+91${mobileNumber}`,
        templateId: '861990016887116',

        // If template has header
        //   headerVariables: ["https://bol7.com/logo.png"],

        bodyVariables: patientName,

        // If template has button
        //   buttonVariables: ["Verify Now"],
      };

      try {
        const response = await fetch(
          "https://chat.bol7.com/api/whatsapp/SendTemplate",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify(payload),
          }
        );

        const rawBol7 = await response.text();
        try {
          const data = JSON.parse(rawBol7);
          console.log("Bol7 Response:", data);
        } catch (parseErr) {
          console.warn("Bol7 non-JSON response:", response.status, rawBol7.slice(0, 200));
        }
      } catch (bol7Err) {
        console.warn("Bol7 WhatsApp notification failed:", bol7Err.message);
      }

      res.status(201).json({
        created: true,
        message: `Form submitted successfully! <br> Note Your Registration No. <b>${registerNo}</b>`,
        registerNo,
      });
    } catch (error) {
      console.error('Error saving user application:', error);
      res.status(500).json({
        created: false,
        message: 'Server error while submitting application.',
        error: error.message
      });
    }
  }
);


// router.get('/all', async (req, res) => {
//   let data = await UserApplication.find()
//   res.json(data)
// })

// GET all applications
router.get('/patients', async (req, res) => {
  if (req.session.userId) {
    try {
      let user = await Users.findOne({ _id: req.session.userId })

      let dateQuery = req.query.date;
      let dateMatch = {};
      if (dateQuery !== 'all') {
        if (!dateQuery) {
          const today = new Date();
          const yyyy = today.getFullYear();
          const mm = String(today.getMonth() + 1).padStart(2, '0');
          const dd = String(today.getDate()).padStart(2, '0');
          dateQuery = `${yyyy}-${mm}-${dd}`;
        }
        let startDate = new Date(dateQuery);
        startDate.setHours(0, 0, 0, 0);
        let endDate = new Date(dateQuery);
        endDate.setHours(23, 59, 59, 999);
        dateMatch = { createdAt: { $gte: startDate, $lte: endDate } };
      } else {
        dateQuery = 'all';
      }
      // const applications = await PatientForm.find().sort({ createdAt: -1 });
      let result
      let createOrder = false
      let matchQuery = {};
      if (user.type == "stockorder") {
        matchQuery = {
          referredBy: user.userId,
          "otherStatus.trackingIdStatus": { $in: [null, ""] }
        };
      } else if (user.role == "Coordinator") {
        matchQuery = {
          referredBy: user.userId,
          "otherStatus.doctorStatus": { $not: /^(done|not interested)$/i },
          "otherStatus.patientStatus": { $not: /^not interested$/i },
          "otherStatus.supportStatus": { $in: [null, "", undefined] }
        };
      } else if (user.role == "stock_operator") {
        matchQuery = {
          "otherStatus.doctorStatus": { $not: /^(done|not interested)$/i },
          "otherStatus.patientStatus": { $not: /^not interested$/i },
          "otherStatus.supportStatus": { $in: [null, "", undefined] },
          
        };
      } else if (user.role == "single_order_manager") {
        matchQuery = {
          "otherStatus.doctorStatus": { $not: /^(done|not interested)$/i },
          "otherStatus.patientStatus": { $not: /^not interested$/i },
          "otherStatus.supportStatus": { $in: [null, "", undefined] },
          type: { $regex: new RegExp("^singleorder$", "i") }
        };
      } else {
        matchQuery = {
          "otherStatus.doctorStatus": { $not: /^(done|not interested)$/i },
          "otherStatus.patientStatus": { $not: /^not interested$/i },
          "otherStatus.supportStatus": { $in: [null, "", undefined] },
          type: { $ne: "stockorder" }
        };
      }

      


      result = await PatientForm.aggregate([
        {
          $match: {
              isDeleted: { $ne: true }, isBulk: { $ne: true },
              ...dateMatch, ...matchQuery }
        },
        {
          $sort: { createdAt: -1 } // latest first
        },
        {
          $lookup: {
            from: "users",                // users collection
            localField: "referredBy",     // referral code in PatientForm
            foreignField: "userId", // referral code in User
            as: "referrer"
          }
        },
        {
          $unwind: {
            path: "$referrer",
            preserveNullAndEmptyArrays: true // keep even if no referrer
          }
        },
        {
          $graphLookup: {
            from: "users",
            startWith: "$referrer.parentUser",
            connectFromField: "parentUser",
            connectToField: "_id",
            as: "allParents",
            depthField: "level"
          }
        },
        {
          $project: {
            patientName: 1,
            handlingDoctor: 1,
            fatherOrHusbandName: 1,
            gender: 1,
            houseOrStreet: 1,
            locality: 1,
            cityOrDistrict: 1,
            state: 1,
            landmark: 1,
            pinCode: 1,
            mobileNumber: 1,
            emergencyContact: 1,
            referredBy: 1,
            diseaseName: 1,
            medicalReport: 1,
            otherStatus: 1,
            registerNo: 1,
            createdAt: 1,
            duration: 1,
            type: 1,
            // only select _id and name from the referred user
            "referrer": 1,
            "allParents": 1}
        }
      ]);
      console.log(result[0]);
      await syncSpeedboxDeliveryStatuses(result);
      res.render('forms', { applications: result, page: "Patient Form Data", user, createOrder , selectedDate: dateQuery });
    } catch (error) {
      console.log(error);
      res.redirect('/auth/login')
    }
  }
  else {
    res.redirect('/auth/login')
  }
});



// get all doctor verified
router.get('/varifiedpatients', async (req, res) => {
  if (req.session.userId) {
    try {
      let user = await Users.findOne({ _id: req.session.userId })

      let dateQuery = req.query.date;
      let dateMatch = {};
      if (dateQuery !== 'all') {
        if (!dateQuery) {
          const today = new Date();
          const yyyy = today.getFullYear();
          const mm = String(today.getMonth() + 1).padStart(2, '0');
          const dd = String(today.getDate()).padStart(2, '0');
          dateQuery = `${yyyy}-${mm}-${dd}`;
        }
        let startDate = new Date(dateQuery);
        startDate.setHours(0, 0, 0, 0);
        let endDate = new Date(dateQuery);
        endDate.setHours(23, 59, 59, 999);
        dateMatch = { createdAt: { $gte: startDate, $lte: endDate } };
      } else {
        dateQuery = 'all';
      }
      // const applications = await PatientForm.find().sort({ createdAt: -1 });
      let result
      let createOrder = true
      let matchQuery = {};
      if (user.type == "stockorder") {
        matchQuery = {
          referredBy: user.userId,
          "otherStatus.trackingIdStatus": { $nin: [null, ""] }
        };
      } else if (user.role == "Coordinator") {
        matchQuery = {
          referredBy: user.userId,
          "otherStatus.doctorStatus": { $regex: /^done$/i },
          "otherStatus.patientStatus": { $nin: [null, ""] },
          "otherStatus.trackingIdStatus": { $in: [null, ""] },
          "otherStatus.deliveryStatus": { $nin: ["delivered", "Delivered", "DELIVERED"] }
        };
      } else if (user.role == "stock_operator") {
        matchQuery = {
          "otherStatus.doctorStatus": { $regex: /^done$/i },
          "otherStatus.patientStatus": { $nin: [null, ""] },
          "otherStatus.trackingIdStatus": { $in: [null, ""] },
          "otherStatus.deliveryStatus": { $nin: ["delivered", "Delivered", "DELIVERED"] },
          
        };
      } else if (user.role == "single_order_manager") {
        matchQuery = {
          "otherStatus.doctorStatus": { $regex: /^done$/i },
          "otherStatus.patientStatus": { $nin: [null, ""] },
          "otherStatus.trackingIdStatus": { $in: [null, ""] },
          "otherStatus.deliveryStatus": { $nin: ["delivered", "Delivered", "DELIVERED"] },
          type: { $regex: new RegExp("^singleorder$", "i") }
        };
      } else {
        matchQuery = {
          "otherStatus.doctorStatus": { $regex: /^done$/i },
          "otherStatus.patientStatus": { $nin: [null, ""] },
          "otherStatus.trackingIdStatus": { $in: [null, ""] },
          "otherStatus.deliveryStatus": { $nin: ["delivered", "Delivered", "DELIVERED"] },
          type: { $ne: "stockorder" }
        };
      }

      


      result = await PatientForm.aggregate([
        {
          $match: {
              isDeleted: { $ne: true }, isBulk: { $ne: true },
              ...dateMatch, ...matchQuery }
        },
        {
          $sort: { createdAt: -1 } // latest first
        },
        {
          $lookup: {
            from: "users",                // users collection
            localField: "referredBy",     // referral code in PatientForm
            foreignField: "userId", // referral code in User
            as: "referrer"
          }
        },
        {
          $unwind: {
            path: "$referrer",
            preserveNullAndEmptyArrays: true // keep even if no referrer
          }
        },
        {
          $graphLookup: {
            from: "users",
            startWith: "$referrer.parentUser",
            connectFromField: "parentUser",
            connectToField: "_id",
            as: "allParents",
            depthField: "level"
          }
        },
        {
          $project: {
            patientName: 1,
            handlingDoctor: 1,
            fatherOrHusbandName: 1,
            gender: 1,
            houseOrStreet: 1,
            locality: 1,
            cityOrDistrict: 1,
            state: 1,
            landmark: 1,
            pinCode: 1,
            mobileNumber: 1,
            emergencyContact: 1,
            referredBy: 1,
            diseaseName: 1,
            medicalReport: 1,
            otherStatus: 1,
            registerNo: 1,
            createdAt: 1,
            duration: 1,
            type: 1,
            // only select _id and name from the referred user
            "referrer": 1,
            "allParents": 1}
        }
      ]);


      // console.log(result);
      await syncSpeedboxDeliveryStatuses(result);
      res.render('forms', { applications: result, page: "Patient Form Data", user, createOrder , selectedDate: dateQuery });
    } catch (error) {
      console.log(error);
      res.redirect('/auth/login')
    }
  }
  else {
    res.redirect('/auth/login')
  }
});



// get all doctor verified
router.get('/notinterestedpatients', async (req, res) => {
  if (req.session.userId) {
    try {
      let user = await Users.findOne({ _id: req.session.userId })

      let dateQuery = req.query.date;
      let dateMatch = {};
      if (dateQuery !== 'all') {
        if (!dateQuery) {
          const today = new Date();
          const yyyy = today.getFullYear();
          const mm = String(today.getMonth() + 1).padStart(2, '0');
          const dd = String(today.getDate()).padStart(2, '0');
          dateQuery = `${yyyy}-${mm}-${dd}`;
        }
        let startDate = new Date(dateQuery);
        startDate.setHours(0, 0, 0, 0);
        let endDate = new Date(dateQuery);
        endDate.setHours(23, 59, 59, 999);
        dateMatch = { createdAt: { $gte: startDate, $lte: endDate } };
      } else {
        dateQuery = 'all';
      }
      // const applications = await PatientForm.find().sort({ createdAt: -1 });
      let result
      let createOrder = false

      


      let notInterestedMatch = {
        $or: [
          { isDeleted: true },
          {
            "otherStatus.patientStatus": "not interested",
            "otherStatus.supportStatus": "not interested",
            "otherStatus.officeStatus": "not interested",
            "otherStatus.adminStatus": "not interested",
            "otherStatus.postOfficeStatus": "not interested",
            "otherStatus.trackingIdStatus": "not interested",
            "otherStatus.deliveryStatus": "not interested"
          }
        ]
      };

      if (user.role === 'single_order_manager') {
        notInterestedMatch.type = { $regex: new RegExp("^singleorder$", "i") };
      }

      result = await PatientForm.aggregate([
        {
          $match: {
              ...dateMatch,
              ...notInterestedMatch
          }
        }
        ,
        {
          $sort: { createdAt: -1 } // latest first
        },
        {
          $lookup: {
            from: "users",                // users collection
            localField: "referredBy",     // referral code in PatientForm
            foreignField: "userId", // referral code in User
            as: "referrer"
          }
        },
        {
          $unwind: {
            path: "$referrer",
            preserveNullAndEmptyArrays: true // keep even if no referrer
          }
        },
        {
          $graphLookup: {
            from: "users",
            startWith: "$referrer.parentUser",
            connectFromField: "parentUser",
            connectToField: "_id",
            as: "allParents",
            depthField: "level"
          }
        },
        {
          $project: {
            patientName: 1,
            handlingDoctor: 1,
            fatherOrHusbandName: 1,
            gender: 1,
            houseOrStreet: 1,
            locality: 1,
            cityOrDistrict: 1,
            state: 1,
            landmark: 1,
            pinCode: 1,
            mobileNumber: 1,
            emergencyContact: 1,
            referredBy: 1,
            diseaseName: 1,
            medicalReport: 1,
            otherStatus: 1,
            registerNo: 1,
            createdAt: 1,
            duration: 1,
            type: 1,
            // only select _id and name from the referred user
            "referrer": 1,
            "allParents": 1}
        }
      ]);



      // console.log(result);
      await syncSpeedboxDeliveryStatuses(result);
      res.render('forms', { applications: result, page: "Not Interested Patient Data", user, createOrder, notInterested: true , selectedDate: dateQuery });
    } catch (error) {
      console.log(error);
      res.redirect('/auth/login')
    }
  }
  else {
    res.redirect('/auth/login')
  }
});


// pending patient
router.get('/pendingpatients', async (req, res) => {
  if (req.session.userId) {
    try {
      let user = await Users.findOne({ _id: req.session.userId })

      let dateQuery = req.query.date;
      let dateMatch = {};
      if (dateQuery !== 'all') {
        if (!dateQuery) {
          const today = new Date();
          const yyyy = today.getFullYear();
          const mm = String(today.getMonth() + 1).padStart(2, '0');
          const dd = String(today.getDate()).padStart(2, '0');
          dateQuery = `${yyyy}-${mm}-${dd}`;
        }
        let startDate = new Date(dateQuery);
        startDate.setHours(0, 0, 0, 0);
        let endDate = new Date(dateQuery);
        endDate.setHours(23, 59, 59, 999);
        dateMatch = { createdAt: { $gte: startDate, $lte: endDate } };
      } else {
        dateQuery = 'all';
      }
      // const applications = await PatientForm.find().sort({ createdAt: -1 });
      let result
      let createOrder = true
      if (user.type == "stockorder") {
        result = await PatientForm.aggregate([
          {
            $match: {
              isDeleted: { $ne: true }, isBulk: { $ne: true },
              ...dateMatch,
              referredBy: user.userId,
              "otherStatus.trackingIdStatus": { $nin: [null, ""] },
              "otherStatus.deliveryStatus": { $nin: ["delivered", "Delivered", "DELIVERED"] }
            }
          },
          { $sort: { createdAt: -1 } },
          {
            $lookup: {
              from: "users",
              localField: "referredBy",
              foreignField: "userId",
              as: "referrer"
            }
          },
          { $unwind: { path: "$referrer", preserveNullAndEmptyArrays: true } },
          {
            $graphLookup: {
              from: "users",
              startWith: "$referrer.parentUser",
              connectFromField: "parentUser",
              connectToField: "_id",
              as: "allParents",
              depthField: "level"
            }
          },
          {
            $project: {
              patientName: 1,
            handlingDoctor: 1, fatherOrHusbandName: 1, gender: 1, houseOrStreet: 1, locality: 1, cityOrDistrict: 1, state: 1, landmark: 1, pinCode: 1, mobileNumber: 1, emergencyContact: 1, referredBy: 1, diseaseName: 1, medicalReport: 1, otherStatus: 1, registerNo: 1, createdAt: 1, duration: 1, type: 1, "referrer": 1, "allParents": 1
            }
          }
        ]);
      } else if (user.role == "Coordinator") {
        


      result = await PatientForm.aggregate([
          {
            $match: {
              isDeleted: { $ne: true }, isBulk: { $ne: true },
              ...dateMatch,
              referredBy: user.userId,
              "otherStatus.doctorStatus": { $in: [null, ""] },
              "otherStatus.supportStatus": { $nin: [null, ""] },
              "otherStatus.trackingIdStatus": { $in: [null, ""] },
              "otherStatus.deliveryStatus": { $nin: ["delivered", "Delivered", "DELIVERED"] }
            }
          }
          ,
          {
            $sort: { createdAt: -1 } // latest first
          },
          {
            $lookup: {
              from: "users",                // users collection
              localField: "referredBy",     // referral code in PatientForm
              foreignField: "userId", // referral code in User
              as: "referrer"
            }
          },
          {
            $unwind: {
              path: "$referrer",
              preserveNullAndEmptyArrays: true // keep even if no referrer
            }
          },
        {
          $graphLookup: {
            from: "users",
            startWith: "$referrer.parentUser",
            connectFromField: "parentUser",
            connectToField: "_id",
            as: "allParents",
            depthField: "level"
          }
        },
          {
            $project: {
              patientName: 1,
            handlingDoctor: 1,
              fatherOrHusbandName: 1,
              gender: 1,
              houseOrStreet: 1,
              locality: 1,
              cityOrDistrict: 1,
              state: 1,
              landmark: 1,
              pinCode: 1,
              mobileNumber: 1,
              emergencyContact: 1,
              referredBy: 1,
              diseaseName: 1,
              medicalReport: 1,
              otherStatus: 1,
              registerNo: 1,
              createdAt: 1,
              duration: 1,
              type: 1,
              // only select _id and name from the referred user
              "referrer": 1,
            "allParents": 1}
          }
        ]);
      } else if (user.role == "stock_operator") {
      result = await PatientForm.aggregate([
          {
            $match: {
              isDeleted: { $ne: true }, isBulk: { $ne: true },
              ...dateMatch,
              "otherStatus.doctorStatus": { $in: [null, ""] },
              "otherStatus.supportStatus": { $nin: [null, ""] },
              "otherStatus.trackingIdStatus": { $in: [null, ""] },
              "otherStatus.deliveryStatus": { $nin: ["delivered", "Delivered", "DELIVERED"] },
              
            }
          }
          ,
          {
            $sort: { createdAt: -1 } // latest first
          },
          {
            $lookup: {
              from: "users",                // users collection
              localField: "referredBy",     // referral code in PatientForm
              foreignField: "userId", // referral code in User
              as: "referrer"
            }
          },
          {
            $unwind: {
              path: "$referrer",
              preserveNullAndEmptyArrays: true // keep even if no referrer
            }
          },
        {
          $graphLookup: {
            from: "users",
            startWith: "$referrer.parentUser",
            connectFromField: "parentUser",
            connectToField: "_id",
            as: "allParents",
            depthField: "level"
          }
        },
          {
            $project: {
              patientName: 1,
            handlingDoctor: 1,
              fatherOrHusbandName: 1,
              gender: 1,
              houseOrStreet: 1,
              locality: 1,
              cityOrDistrict: 1,
              state: 1,
              landmark: 1,
              pinCode: 1,
              mobileNumber: 1,
              emergencyContact: 1,
              referredBy: 1,
              diseaseName: 1,
              medicalReport: 1,
              otherStatus: 1,
              registerNo: 1,
              createdAt: 1,
              duration: 1,
              type: 1,
              // only select _id and name from the referred user
              "referrer": 1,
            "allParents": 1}
          }
        ]);
      } else if (user.role == "single_order_manager") {
      result = await PatientForm.aggregate([
          {
            $match: {
              isDeleted: { $ne: true }, isBulk: { $ne: true },
              ...dateMatch,
              "otherStatus.doctorStatus": { $in: [null, ""] },
              "otherStatus.supportStatus": { $nin: [null, ""] },
              "otherStatus.trackingIdStatus": { $in: [null, ""] },
              "otherStatus.deliveryStatus": { $nin: ["delivered", "Delivered", "DELIVERED"] },
              type: { $regex: new RegExp("^singleorder$", "i") }
            }
          }
          ,
          {
            $sort: { createdAt: -1 } // latest first
          },
          {
            $lookup: {
              from: "users",                // users collection
              localField: "referredBy",     // referral code in PatientForm
              foreignField: "userId", // referral code in User
              as: "referrer"
            }
          },
          {
            $unwind: {
              path: "$referrer",
              preserveNullAndEmptyArrays: true // keep even if no referrer
            }
          },
        {
          $graphLookup: {
            from: "users",
            startWith: "$referrer.parentUser",
            connectFromField: "parentUser",
            connectToField: "_id",
            as: "allParents",
            depthField: "level"
          }
        },
          {
            $project: {
              patientName: 1,
            handlingDoctor: 1,
              fatherOrHusbandName: 1,
              gender: 1,
              houseOrStreet: 1,
              locality: 1,
              cityOrDistrict: 1,
              state: 1,
              landmark: 1,
              pinCode: 1,
              mobileNumber: 1,
              emergencyContact: 1,
              referredBy: 1,
              diseaseName: 1,
              medicalReport: 1,
              otherStatus: 1,
              registerNo: 1,
              createdAt: 1,
              duration: 1,
              type: 1,
              // only select _id and name from the referred user
              "referrer": 1,
            "allParents": 1}
          }
        ]);
      } else {

        


      result = await PatientForm.aggregate([
          {
            $match: {
              isDeleted: { $ne: true }, isBulk: { $ne: true },
              ...dateMatch,
              "otherStatus.doctorStatus": { $in: [null, ""] },
              "otherStatus.supportStatus": { $nin: [null, ""] },
              "otherStatus.trackingIdStatus": { $in: [null, ""] },
              "otherStatus.deliveryStatus": { $nin: ["delivered", "Delivered", "DELIVERED"] },
              type: { $ne: "stockorder" }
            }
          }
          ,
          {
            $sort: { createdAt: -1 } // latest first
          },
          {
            $lookup: {
              from: "users",                // users collection
              localField: "referredBy",     // referral code in PatientForm
              foreignField: "userId", // referral code in User
              as: "referrer"
            }
          },
          {
            $unwind: {
              path: "$referrer",
              preserveNullAndEmptyArrays: true // keep even if no referrer
            }
          },
        {
          $graphLookup: {
            from: "users",
            startWith: "$referrer.parentUser",
            connectFromField: "parentUser",
            connectToField: "_id",
            as: "allParents",
            depthField: "level"
          }
        },
          {
            $project: {
              patientName: 1,
            handlingDoctor: 1,
              fatherOrHusbandName: 1,
              gender: 1,
              houseOrStreet: 1,
              locality: 1,
              cityOrDistrict: 1,
              state: 1,
              landmark: 1,
              pinCode: 1,
              mobileNumber: 1,
              emergencyContact: 1,
              referredBy: 1,
              diseaseName: 1,
              medicalReport: 1,
              otherStatus: 1,
              registerNo: 1,
              createdAt: 1,
              duration: 1,
              type: 1,
              // only select _id and name from the referred user
              "referrer": 1,
            "allParents": 1}
          }
        ]);
      }


      // console.log(result);
      await syncSpeedboxDeliveryStatuses(result);
      res.render('forms', { applications: result, page: "Pending Patient Data", user, createOrder , selectedDate: dateQuery });
    } catch (error) {
      console.log(error);
      res.redirect('/auth/login')
    }
  }
  else {
    res.redirect('/auth/login')
  }
});

// get all patient orders
router.get('/orders', async (req, res) => {
  if (req.session.userId) {
    try {
      let user = await Users.findOne({ _id: req.session.userId })

      let dateQuery = req.query.date;
      let dateMatch = {};
      if (dateQuery !== 'all') {
        if (!dateQuery) {
          const today = new Date();
          const yyyy = today.getFullYear();
          const mm = String(today.getMonth() + 1).padStart(2, '0');
          const dd = String(today.getDate()).padStart(2, '0');
          dateQuery = `${yyyy}-${mm}-${dd}`;
        }
        let startDate = new Date(dateQuery);
        startDate.setHours(0, 0, 0, 0);
        let endDate = new Date(dateQuery);
        endDate.setHours(23, 59, 59, 999);
        dateMatch = { createdAt: { $gte: startDate, $lte: endDate } };
      } else {
        dateQuery = 'all';
      }
      // const applications = await PatientForm.find().sort({ createdAt: -1 });
      let result
      let createOrder = false
      if (user.role == "Coordinator") {
        


      result = await PatientForm.aggregate([
          {
            $match: {
              isDeleted: { $ne: true }, isBulk: { $ne: true },
              ...dateMatch,
              referredBy: user.userId,
              "otherStatus.patientStatus": { $not: /^not interested$/i },
              "otherStatus.doctorStatus": { $not: /^not interested$/i },
              "otherStatus.trackingIdStatus": { $nin: [null, "", "not interested", "Not Interested", "NOT INTERESTED"] },
              "otherStatus.deliveryStatus": { $not: /^delivered$/i }
            }
          }
          ,
          {
            $sort: { createdAt: -1 } // latest first
          },
          {
            $lookup: {
              from: "users",                // users collection
              localField: "referredBy",     // referral code in PatientForm
              foreignField: "userId", // referral code in User
              as: "referrer"
            }
          },
          {
            $unwind: {
              path: "$referrer",
              preserveNullAndEmptyArrays: true // keep even if no referrer
            }
          },
        {
          $graphLookup: {
            from: "users",
            startWith: "$referrer.parentUser",
            connectFromField: "parentUser",
            connectToField: "_id",
            as: "allParents",
            depthField: "level"
          }
        },
          {
            $project: {
              patientName: 1,
            handlingDoctor: 1,
              fatherOrHusbandName: 1,
              gender: 1,
              houseOrStreet: 1,
              locality: 1,
              cityOrDistrict: 1,
              state: 1,
              landmark: 1,
              pinCode: 1,
              mobileNumber: 1,
              emergencyContact: 1,
              referredBy: 1,
              diseaseName: 1,
              medicalReport: 1,
              otherStatus: 1,
              registerNo: 1,
              createdAt: 1,
              duration: 1,
              type: 1,
              // only select _id and name from the referred user
              "referrer": 1,
            "allParents": 1}
          }
        ]);
      }
      else {

        


      let ordersMatch = {
        "otherStatus.patientStatus": { $not: /^not interested$/i },
        "otherStatus.doctorStatus": { $not: /^not interested$/i },
        "otherStatus.trackingIdStatus": { $nin: [null, "", "not interested", "Not Interested", "NOT INTERESTED"] },
        "otherStatus.deliveryStatus": { $not: /^delivered$/i }
      };

      if (user.role === 'single_order_manager') {
        ordersMatch.type = { $regex: new RegExp("^singleorder$", "i") };
      } else {
        ordersMatch.type = { $ne: "stockorder" };
      }

      result = await PatientForm.aggregate([
          {
            $match: {
              isDeleted: { $ne: true }, isBulk: { $ne: true },
              ...dateMatch,
              ...ordersMatch
            }
          }
          ,
          {
            $sort: { createdAt: -1 } // latest first
          },
          {
            $lookup: {
              from: "users",                // users collection
              localField: "referredBy",     // referral code in PatientForm
              foreignField: "userId", // referral code in User
              as: "referrer"
            }
          },
          {
            $unwind: {
              path: "$referrer",
              preserveNullAndEmptyArrays: true // keep even if no referrer
            }
          },
        {
          $graphLookup: {
            from: "users",
            startWith: "$referrer.parentUser",
            connectFromField: "parentUser",
            connectToField: "_id",
            as: "allParents",
            depthField: "level"
          }
        },
          {
            $project: {
              patientName: 1,
            handlingDoctor: 1,
              fatherOrHusbandName: 1,
              gender: 1,
              houseOrStreet: 1,
              locality: 1,
              cityOrDistrict: 1,
              state: 1,
              landmark: 1,
              pinCode: 1,
              mobileNumber: 1,
              emergencyContact: 1,
              referredBy: 1,
              diseaseName: 1,
              medicalReport: 1,
              otherStatus: 1,
              registerNo: 1,
              createdAt: 1,
              duration: 1,
              type: 1,
              // only select _id and name from the referred user
              "referrer": 1,
            "allParents": 1}
          }
        ]);
      }


      // console.log(result);
      await syncSpeedboxDeliveryStatuses(result);
      res.render('forms', { applications: result, page: "Patient Form Data", user, createOrder , selectedDate: dateQuery });
    } catch (error) {
      console.log(error);
      res.redirect('/auth/login')
    }
  }
  else {
    res.redirect('/auth/login')
  }
});

// delivered
// get all patient orders
router.get('/delivered', async (req, res) => {
  if (req.session.userId) {
    try {
      let user = await Users.findOne({ _id: req.session.userId })

      let dateQuery = req.query.date;
      let dateMatch = {};
      if (dateQuery !== 'all') {
        if (!dateQuery) {
          const today = new Date();
          const yyyy = today.getFullYear();
          const mm = String(today.getMonth() + 1).padStart(2, '0');
          const dd = String(today.getDate()).padStart(2, '0');
          dateQuery = `${yyyy}-${mm}-${dd}`;
        }
        let startDate = new Date(dateQuery);
        startDate.setHours(0, 0, 0, 0);
        let endDate = new Date(dateQuery);
        endDate.setHours(23, 59, 59, 999);
        dateMatch = { createdAt: { $gte: startDate, $lte: endDate } };
      } else {
        dateQuery = 'all';
      }
      // const applications = await PatientForm.find().sort({ createdAt: -1 });
      let result
      let createOrder = false
      if (user.role == "Coordinator") {
        


      result = await PatientForm.aggregate([
          {
            $match: {
              isDeleted: { $ne: true }, isBulk: { $ne: true },
              ...dateMatch,
              referredBy: user.userId,
              "otherStatus.deliveryStatus": { $in: ["delivered", "Delivered", "DELIVERED"] }
            }
          }
          ,
          {
            $sort: { createdAt: -1 } // latest first
          },
          {
            $lookup: {
              from: "users",                // users collection
              localField: "referredBy",     // referral code in PatientForm
              foreignField: "userId", // referral code in User
              as: "referrer"
            }
          },
          {
            $unwind: {
              path: "$referrer",
              preserveNullAndEmptyArrays: true // keep even if no referrer
            }
          },
        {
          $graphLookup: {
            from: "users",
            startWith: "$referrer.parentUser",
            connectFromField: "parentUser",
            connectToField: "_id",
            as: "allParents",
            depthField: "level"
          }
        },
          {
            $project: {
              patientName: 1,
            handlingDoctor: 1,
              fatherOrHusbandName: 1,
              gender: 1,
              houseOrStreet: 1,
              locality: 1,
              cityOrDistrict: 1,
              state: 1,
              landmark: 1,
              pinCode: 1,
              mobileNumber: 1,
              emergencyContact: 1,
              referredBy: 1,
              diseaseName: 1,
              medicalReport: 1,
              otherStatus: 1,
              registerNo: 1,
              createdAt: 1,
              duration: 1,
              type: 1,
              // only select _id and name from the referred user
              "referrer": 1,
            "allParents": 1}
          }
        ]);
      }
      else {

        


      let deliveredMatch = {
        isDeleted: { $ne: true }, isBulk: { $ne: true },
        "otherStatus.deliveryStatus": { $in: ["delivered", "Delivered", "DELIVERED"] }
      };

      if (user.role === 'single_order_manager') {
        deliveredMatch.type = { $regex: new RegExp("^singleorder$", "i") };
      } else {
        deliveredMatch.type = { $ne: "stockorder" };
      }

      result = await PatientForm.aggregate([
          {
            $match: {
              ...dateMatch,
              ...deliveredMatch
            }
          }
          ,
          {
            $sort: { createdAt: -1 } // latest first
          },
          {
            $lookup: {
              from: "users",                // users collection
              localField: "referredBy",     // referral code in PatientForm
              foreignField: "userId", // referral code in User
              as: "referrer"
            }
          },
          {
            $unwind: {
              path: "$referrer",
              preserveNullAndEmptyArrays: true // keep even if no referrer
            }
          },
        {
          $graphLookup: {
            from: "users",
            startWith: "$referrer.parentUser",
            connectFromField: "parentUser",
            connectToField: "_id",
            as: "allParents",
            depthField: "level"
          }
        },
          {
            $project: {
              patientName: 1,
            handlingDoctor: 1,
              fatherOrHusbandName: 1,
              gender: 1,
              houseOrStreet: 1,
              locality: 1,
              cityOrDistrict: 1,
              state: 1,
              landmark: 1,
              pinCode: 1,
              mobileNumber: 1,
              emergencyContact: 1,
              referredBy: 1,
              diseaseName: 1,
              medicalReport: 1,
              otherStatus: 1,
              registerNo: 1,
              createdAt: 1,
              duration: 1,
              type: 1,
              // only select _id and name from the referred user
              "referrer": 1,
            "allParents": 1}
          }
        ]);
      }


      // console.log(result);
      await syncSpeedboxDeliveryStatuses(result);
      res.render('forms', { applications: result, page: "Patient Form Data", user, createOrder , selectedDate: dateQuery });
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
router.get('/details/:id', async (req, res) => {
  try {
    const app = await PatientForm.findById(req.params.id);
    if (!app) return res.status(404).json({ success: false });

    // let refUser = await Users.findOne({ userId: app.referredBy }).select('name')
    // console.log(refUser);
    // console.log(app);



    res.json({ success: true, data: app });
  } catch (err) {
    console.log(err);

    res.status(500).json({ success: false, error: err.message });
  }
});

// GET single application (for report Modal)
router.get('/report/:id', async (req, res) => {
  try {
    const app = await PatientForm.findById(req.params.id);
    if (!app) return res.status(404).json({ success: false });
    let report = app.medicalReport
    res.json({ success: true, report });
  } catch (err) {
    console.log(err);

    res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE application
router.delete('/delete/:id', async (req, res) => {
  try {
    let user = await Users.findOne({ _id: req.session.userId })
    if (user.role == "Admin") {
      await PatientForm.findByIdAndUpdate(req.params.id, {
        $set: { isDeleted: true }
      });
      res.json({ success: true });
    } else {
      res.json({ success: false, message: "You are not authorized to delete this form" });

    }
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// RESTORE application
router.put('/restore/:id', async (req, res) => {
  try {
    let user = await Users.findOne({ _id: req.session.userId })
    if (user.role == "Admin") {
      const existingDoc = await PatientForm.findById(req.params.id).lean();
      const restoreSet = { isDeleted: false };
      if (existingDoc && existingDoc.otherStatus) {
        for (const k of ['patientStatus', 'supportStatus', 'officeStatus', 'adminStatus', 'postOfficeStatus', 'trackingIdStatus', 'deliveryStatus', 'doctorStatus']) {
          if (String(existingDoc.otherStatus[k] || '').toLowerCase() === 'not interested') {
            restoreSet[`otherStatus.${k}`] = '';
          }
        }
      }
      await PatientForm.findByIdAndUpdate(req.params.id, {
        $set: restoreSet
      });
      res.json({ success: true });
    } else {
      res.json({ success: false, message: "You are not authorized to restore this form" });
    }
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// MARK / UNMARK BULK (Admin only)
router.put('/mark-bulk/:id', async (req, res) => {
  try {
    const user = await Users.findOne({ _id: req.session.userId });
    if (!user || user.role !== 'Admin') {
      return res.status(403).json({ success: false, message: 'Only Admin can update bulk status.' });
    }
    const nextBulkValue = req.body && typeof req.body.isBulk === 'boolean' ? req.body.isBulk : true;
    await PatientForm.findByIdAndUpdate(req.params.id, {
      $set: { isBulk: nextBulkValue }
    });
    res.json({ success: true, isBulk: nextBulkValue });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// BULK PATIENTS PAGE (Admin only)
router.get('/bulk', async (req, res) => {
  if (!req.session.userId) return res.redirect('/auth/login');
  try {
    const user = await Users.findOne({ _id: req.session.userId });
    if (!user || user.role !== 'Admin') {
      return res.redirect('/auth/login');
    }

    const result = await PatientForm.aggregate([
      {
        $match: {
          isDeleted: { $ne: true },
          isBulk: true
        }
      },
      { $sort: { createdAt: -1 } },
      {
        $lookup: {
          from: 'users',
          localField: 'referredBy',
          foreignField: 'userId',
          as: 'referrer'
        }
      },
      {
        $unwind: {
          path: '$referrer',
          preserveNullAndEmptyArrays: true
        }
      }
    ]);

    await syncSpeedboxDeliveryStatuses(result);

    res.render('forms', {
      applications: result,
      page: 'Bulk Patients',
      user,
      createOrder: true,
      selectedDate: 'all',
      isBulkPage: true
    });
  } catch (error) {
    console.error('Error loading bulk patients:', error);
    res.status(500).send('Error loading Bulk Patients');
  }
});

// new forms
router.get('/:userid', async (req, res) => {
  let id = req.params.userid
  let type = 'singleorder'
  let user = await Users.findOne({ userId: id }).select('type')
  let users = await Users.find({ role: "Coordinator" }).select('name referralCode userId -_id');
  let formType = 'form1';
  if (user && user.type) {
    type = user.type
  }
  // console.log(user ? user.type : null);
  // console.log(random);

  console.log(type);

  res.render('patientform', { users, formType, id, type })
})


router.get('/:formType', async (req, res) => {
  let users = await Users.find({ role: "Coordinator" }).select('name referralCode -_id');
  let formType = req.params.formType
  // console.log(users);
  res.render('patientform', { users, formType })
})

// Approve or Cancel Application
// router.post('/approve/:id', async (req, res) => {
//   try {
//     let {
//       patientStatus,
//       doctorStatus,
//       supportStatus,
//       officeStatus,
//       adminStatus,
//       postOfficeStatus,
//       trackingIdStatus,
//     } = req.body

//     let formUser = await PatientForm.findByIdAndUpdate(
//       req.params.id,
//       {
//         otherStatus: {
//           patientStatus,
//           doctorStatus,
//           supportStatus,
//           officeStatus,
//           adminStatus,
//           postOfficeStatus,
//           trackingIdStatus,
//         },
//       }
//     )


//     res.json({ success: true });
//   } catch (err) {
//     console.log(err);

//     res.json({ success: false, message: err.message });
//   }
// });

// Update Doctor Status Only
router.put('/update-doctor-status/:id', async (req, res) => {
  try {
    const { doctorStatus } = req.body;
    await PatientForm.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          "otherStatus.doctorStatus": doctorStatus
        }
      }
    );
    res.json({ success: true, message: "Doctor status updated successfully" });
  } catch (err) {
    console.log(err);
    res.json({ success: false, message: err.message });
  }
});

// Update Handling Doctor Name (Pammo, Shalu, Anu)
router.put('/update-handling-doctor/:id', async (req, res) => {
  try {
    const { handlingDoctor } = req.body;
    await PatientForm.findByIdAndUpdate(
      req.params.id,
      { $set: { handlingDoctor: String(handlingDoctor || '').trim() } }
    );
    res.json({ success: true, message: "Doctor name updated successfully" });
  } catch (err) {
    console.log(err);
    res.json({ success: false, message: err.message });
  }
});

router.post(
  '/approve/:id',
  upload.single('medicalReport'),
  async (req, res) => {
    try {
      let {
        patientName,
        fatherOrHusbandName,
        gender,
        houseOrStreet,
        locality,
        cityOrDistrict,
        state,
        landmark,
        pinCode,
        mobileNumber,
        emergencyContact,
        diseaseName,
        // referredBy,
        // formType,
        patientStatus,
        doctorStatus,
        supportStatus,
        officeStatus,
        adminStatus,
        postOfficeStatus,
        trackingIdStatus,
        deliveryStatus,
        duration
      } = req.body;

      // let ref = referredBy || "Filled By Patient";

      // extract file paths safely
      // let medicalReport = req.file ? `/uploads/documents/${req.file.filename}` : null;

      // update application document
      let formUser = await PatientForm.findByIdAndUpdate(
        req.params.id,
        {
          patientName,
          fatherOrHusbandName,
          gender,
          houseOrStreet,
          locality,
          cityOrDistrict,
          state,
          landmark,
          pinCode,
          mobileNumber,
          emergencyContact,
          diseaseName,
          duration,
          // medicalReport,
          // referredBy: ref,
          // formType,
          otherStatus: {
            patientStatus,
            doctorStatus,
            supportStatus,
            officeStatus,
            adminStatus,
            postOfficeStatus,
            trackingIdStatus,
            deliveryStatus
          },
        }
      )

      if (deliveryStatus && /^delivered$/i.test(deliveryStatus.trim())) {
        await PatientForm.updateOne(
          {
            _id: req.params.id,
            $or: [{ deliveredDate: null }, { deliveredDate: { $exists: false } }]
          },
          { $set: { deliveredDate: new Date() } }
        );
        const { distributeSingleOrderCommission } = require('../../services/singleOrderCommissionService');
        await distributeSingleOrderCommission(req.params.id);
      }

      console.log(formUser);


      let tempId;


      if (doctorStatus && !trackingIdStatus && !["delivered", "Delivered", "DELIVERED"].includes(deliveryStatus)) {
        // varified
        tempId = '1635479647448877'
      }
      else if (supportStatus && !trackingIdStatus && !["delivered", "Delivered", "DELIVERED"].includes(deliveryStatus)) {
        // pending
        tempId = '2319899531822263'
      }

      if (tempId) {
        try {
          const payload = {
            sender: "917417271707",
            to: `+91${mobileNumber}`,
            templateId: tempId,

            // If template has header
            //   headerVariables: ["https://bol7.com/logo.png"],

            bodyVariables: patientName,

            // If template has button
            //   buttonVariables: ["Verify Now"],
          };

          const response = await fetch(
            "https://chat.bol7.com/api/whatsapp/SendTemplate",
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
              },
              body: JSON.stringify(payload),
            }
          );

          const rawText = await response.text();
          try {
            const data = JSON.parse(rawText);
            console.log("Bol7 Response:", data);
          } catch (parseErr) {
            console.warn("Bol7 non-JSON response:", response.status, rawText.slice(0, 200));
          }
        } catch (bol7Err) {
          console.error("Bol7 WhatsApp error:", bol7Err.message);
        }
      }



      res.json({ success: true });
    } catch (error) {
      console.log(error);

      res.json({ success: false, message: error.message });
    }
  }
);



module.exports = router;
