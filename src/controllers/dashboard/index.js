let express = require('express')
let router = express.Router()
let mongoose = require('mongoose')
let Patient = require('../../modals/patients')
let Users = require('../../modals/users')
let Orders = require('../../modals/orders')
const UserApplication = require('../../modals/applications');
const PatientForm = require('../../modals/patientForm'); // adjust path as needed






router.get('/', async (req, res) => {
    console.log(req.session);
    if (req.session.userId) {
        if (req.session.userId === 'store_admin_123') return res.redirect('/store/admin');
        let verified = (await Users.find({ role: "Coordinator" })).length
        let unverified = (await UserApplication.find({ approveStatus: "Pending" })).length
        let patients = (await PatientForm.find({ isDeleted: { $ne: true }, isBulk: { $ne: true }, "otherStatus.doctorStatus": { $not: /^(done|not interested)$/i }, "otherStatus.patientStatus": { $not: /^not interested$/i }, "otherStatus.supportStatus": { $in: [null, "", undefined] }, type: { $ne: "stockorder" } })).length
        let pendingpatients = (await PatientForm.find({
            isDeleted: { $ne: true }, isBulk: { $ne: true },
            "otherStatus.doctorStatus": { $in: [null, ""] },
            "otherStatus.supportStatus": { $nin: [null, ""] },
            "otherStatus.trackingIdStatus": { $in: [null, ""] },
            "otherStatus.deliveryStatus": { $nin: ["delivered", "Delivered", "DELIVERED"] },
            type: { $ne: "stockorder" }
        })).length
        let varifiedPatients = (await PatientForm.find({
            isDeleted: { $ne: true }, isBulk: { $ne: true },
            "otherStatus.doctorStatus": { $regex: /^done$/i },
            "otherStatus.patientStatus": { $nin: [null, ""] },
            "otherStatus.trackingIdStatus": { $in: [null, ""] },
            "otherStatus.deliveryStatus": { $nin: ["delivered", "Delivered", "DELIVERED"] },
            type: { $ne: "stockorder" }
        })).length
        let patientsOrders = (await PatientForm.find({
            isDeleted: { $ne: true }, isBulk: { $ne: true },
            "otherStatus.patientStatus": { $not: /^not interested$/i },
            "otherStatus.doctorStatus": { $not: /^not interested$/i },
            "otherStatus.trackingIdStatus": { $nin: [null, "", "not interested", "Not Interested", "NOT INTERESTED"] },
            "otherStatus.deliveryStatus": { $nin: ["delivered", "Delivered", "DELIVERED"] },
            type: { $ne: "stockorder" }
        })).length
        let deliveredOrders = (await PatientForm.find({
            isDeleted: { $ne: true }, isBulk: { $ne: true },
            "otherStatus.deliveryStatus": { $in: ["delivered", "Delivered", "DELIVERED"] },
            type: { $ne: "stockorder" }
        })).length

        let user = await Users.findOne({ _id: req.session.userId })
        if (!user) {
            let Doctor = require('../../modals/doctors');
            let isDoctor = await Doctor.findOne({ _id: req.session.userId });
            if (isDoctor) {
                return res.redirect('/doctors/dashboard');
            }
            return res.redirect('/auth/login');
        }

        if (user.role === 'rojgaar_admin' || user.role === 'rojgaar_worker') {
            return res.redirect('/applications/rojgaar/applied');
        }
        if (user.role === 'dropshipping_admin') {
            return res.redirect('/dropshipping/dashboard');
        }

        if (user.role == 'Coordinator') {
            verified = (await Users.find({ referredBy: user.userId })).length
            patients = (await PatientForm.find({ isDeleted: { $ne: true }, isBulk: { $ne: true }, referredBy: user.userId, "otherStatus.doctorStatus": { $not: /^(done|not interested)$/i }, "otherStatus.patientStatus": { $not: /^not interested$/i }, "otherStatus.supportStatus": { $in: [null, "", undefined] } })).length
            varifiedPatients = (await PatientForm.find({
                isDeleted: { $ne: true }, isBulk: { $ne: true },
                referredBy: user.userId,
                "otherStatus.doctorStatus": { $regex: /^done$/i },
                "otherStatus.patientStatus": { $nin: [null, ""] },
                "otherStatus.trackingIdStatus": { $in: [null, ""] },
                "otherStatus.deliveryStatus": { $nin: ["delivered", "Delivered", "DELIVERED"] }
            })).length
            pendingpatients = (await PatientForm.find({
                isDeleted: { $ne: true }, isBulk: { $ne: true },
                referredBy: user.userId,
                "otherStatus.doctorStatus": { $in: [null, ""] },
                "otherStatus.supportStatus": { $nin: [null, ""] },
                "otherStatus.trackingIdStatus": { $in: [null, ""] },
                "otherStatus.deliveryStatus": { $nin: ["delivered", "Delivered", "DELIVERED"] }
            })).length
            patientsOrders = (await PatientForm.find({
                isDeleted: { $ne: true }, isBulk: { $ne: true },
                referredBy: user.userId,
                "otherStatus.patientStatus": { $not: /^not interested$/i },
                "otherStatus.doctorStatus": { $not: /^not interested$/i },
                "otherStatus.trackingIdStatus": { $nin: [null, "", "not interested", "Not Interested", "NOT INTERESTED"] },
                "otherStatus.deliveryStatus": { $nin: ["delivered", "Delivered", "DELIVERED"] }
            })).length
            deliveredOrders = (await PatientForm.find({
                isDeleted: { $ne: true }, isBulk: { $ne: true },
                referredBy: user.userId,
                "otherStatus.deliveryStatus": { $in: ["delivered", "Delivered", "DELIVERED"] }
            })).length
            unverified = (await UserApplication.find({ approveStatus: "Pending", referredBy: user.userId })).length
        }

        if (user.role == 'stock_operator') {
            patients = (await PatientForm.find({ isDeleted: { $ne: true }, isBulk: { $ne: true }, "otherStatus.doctorStatus": { $not: /^(done|not interested)$/i }, "otherStatus.patientStatus": { $not: /^not interested$/i }, "otherStatus.supportStatus": { $in: [null, "", undefined] },  })).length
            varifiedPatients = (await PatientForm.find({
                isDeleted: { $ne: true }, isBulk: { $ne: true },
                "otherStatus.doctorStatus": { $regex: /^done$/i },
                "otherStatus.patientStatus": { $nin: [null, ""] },
                "otherStatus.trackingIdStatus": { $in: [null, ""] },
                "otherStatus.deliveryStatus": { $nin: ["delivered", "Delivered", "DELIVERED"] },
                
            })).length
            pendingpatients = (await PatientForm.find({
                isDeleted: { $ne: true }, isBulk: { $ne: true },
                "otherStatus.doctorStatus": { $in: [null, ""] },
                "otherStatus.supportStatus": { $nin: [null, ""] },
                "otherStatus.trackingIdStatus": { $in: [null, ""] },
                "otherStatus.deliveryStatus": { $nin: ["delivered", "Delivered", "DELIVERED"] }
            })).length
        }

        if (user.role == 'single_order_manager') {
            const singleOrderTypeRegex = new RegExp("^singleorder$", "i");
            patients = (await PatientForm.find({
                isDeleted: { $ne: true }, isBulk: { $ne: true },
                type: singleOrderTypeRegex,
                "otherStatus.doctorStatus": { $not: /^(done|not interested)$/i },
                "otherStatus.patientStatus": { $not: /^not interested$/i },
                "otherStatus.supportStatus": { $in: [null, "", undefined] }
            })).length;
            varifiedPatients = (await PatientForm.find({
                isDeleted: { $ne: true }, isBulk: { $ne: true },
                type: singleOrderTypeRegex,
                "otherStatus.doctorStatus": { $regex: /^done$/i },
                "otherStatus.patientStatus": { $nin: [null, ""] },
                "otherStatus.trackingIdStatus": { $in: [null, ""] },
                "otherStatus.deliveryStatus": { $nin: ["delivered", "Delivered", "DELIVERED"] }
            })).length;
            pendingpatients = (await PatientForm.find({
                isDeleted: { $ne: true }, isBulk: { $ne: true },
                type: singleOrderTypeRegex,
                "otherStatus.doctorStatus": { $in: [null, ""] },
                "otherStatus.supportStatus": { $nin: [null, ""] },
                "otherStatus.trackingIdStatus": { $in: [null, ""] },
                "otherStatus.deliveryStatus": { $nin: ["delivered", "Delivered", "DELIVERED"] }
            })).length;
            patientsOrders = (await PatientForm.find({
                isDeleted: { $ne: true }, isBulk: { $ne: true },
                type: singleOrderTypeRegex,
                "otherStatus.patientStatus": { $not: /^not interested$/i },
                "otherStatus.doctorStatus": { $not: /^not interested$/i },
                "otherStatus.trackingIdStatus": { $nin: [null, "", "not interested", "Not Interested", "NOT INTERESTED"] },
                "otherStatus.deliveryStatus": { $nin: ["delivered", "Delivered", "DELIVERED"] }
            })).length;
            deliveredOrders = (await PatientForm.find({
                isDeleted: { $ne: true }, isBulk: { $ne: true },
                type: singleOrderTypeRegex,
                "otherStatus.deliveryStatus": { $in: ["delivered", "Delivered", "DELIVERED"] }
            })).length;
        }

        let networkCounts = { total: 0, l1: 0 };
        if (user.type === 'stockorder') {
            const l1Conditions = [{ parentUser: user._id }];
            if (user.userId) l1Conditions.push({ referredBy: user.userId });
            if (user.referralCode) l1Conditions.push({ referredBy: user.referralCode });

            let l1Docs = await Users.find({
                _id: { $ne: user._id },
                $or: l1Conditions
            }).select('_id userId referralCode');

            let visitedIds = new Set([user._id.toString()]);
            let l1Ids = [];
            l1Docs.forEach(u => {
                const idStr = u._id.toString();
                if (!visitedIds.has(idStr)) {
                    visitedIds.add(idStr);
                    l1Ids.push(u);
                }
            });

            networkCounts.l1 = l1Ids.length;
            let totalNetwork = l1Ids.length;
            let prevLevelUsers = l1Ids;

            for (let lvl = 2; lvl <= 5; lvl++) {
                if (prevLevelUsers.length === 0) break;
                let prevObjIds = prevLevelUsers.map(u => u._id);
                let prevUIds = prevLevelUsers.map(u => u.userId).filter(Boolean);
                let prevRCodes = prevLevelUsers.map(u => u.referralCode).filter(Boolean);

                let conditions = [{ parentUser: { $in: prevObjIds } }];
                if (prevUIds.length > 0) conditions.push({ referredBy: { $in: prevUIds } });
                if (prevRCodes.length > 0) conditions.push({ referredBy: { $in: prevRCodes } });

                let currDocs = await Users.find({
                    _id: { $nin: Array.from(visitedIds).map(id => new mongoose.Types.ObjectId(id)) },
                    $or: conditions
                }).select('_id userId referralCode');

                let nextLevel = [];
                currDocs.forEach(u => {
                    const idStr = u._id.toString();
                    if (!visitedIds.has(idStr)) {
                        visitedIds.add(idStr);
                        nextLevel.push(u);
                    }
                });

                totalNetwork += nextLevel.length;
                prevLevelUsers = nextLevel;
            }
            networkCounts.total = totalNetwork;
        }

        let showStockOrderNotice = false;
        let userInactivity = null;
        if (user.type === 'stockorder') {
            const { getUserInactivityDetails, checkAndApplyUserSuspension } = require('../../services/inactivityService');
            await checkAndApplyUserSuspension(user);
            userInactivity = await getUserInactivityDetails(user);

            if (req.session.showStockOrderNotice) {
                showStockOrderNotice = true;
                req.session.showStockOrderNotice = false;
            }
        }

        let singleOrderCounts = { direct: 0, totalTeam: 0, totalPatients: 0, verifiedPatients: 0, pendingPatients: 0 };
        if (user.type === 'singleorder' || user.role === 'stock_operator') {
            const { getSingleOrderDescendantNetwork } = require('../../services/singleOrderNetworkService');
            const singleOrderNetwork = await getSingleOrderDescendantNetwork(user);
            singleOrderCounts = singleOrderNetwork.counts;
        }

        res.render('index', {
            user,
            page: "Dashboard",
            verified,
            unverified,
            patients,
            varifiedPatients,
            patientsOrders,
            deliveredOrders,
            pendingpatients,
            networkCounts,
            singleOrderCounts,
            showStockOrderNotice,
            userInactivity,
            platformWalletAmount: user.platformWalletAmount || 0
        });
    }
    else {
        res.redirect('/home')
    }
})

router.get('/aboutus', async (req, res) => {
    let user = null;
    if (req.session.userId) {
        if (req.session.userId === 'store_admin_123') return res.redirect('/store/admin');
        const Users = require('../../modals/users');
        user = await Users.findOne({ _id: req.session.userId });
        if (!user) {
            const Doctor = require('../../modals/doctors');
            user = await Doctor.findOne({ _id: req.session.userId });
        }
    }
    res.render('aboutus', { user, page: "About Us" });
})


router.get('/legal', async (req, res) => {
    let user = null;
    if (req.session.userId) {
        if (req.session.userId === 'store_admin_123') return res.redirect('/store/admin');
        const Users = require('../../modals/users');
        user = await Users.findOne({ _id: req.session.userId });
        if (!user) {
            const Doctor = require('../../modals/doctors');
            user = await Doctor.findOne({ _id: req.session.userId });
        }
    }
    const fs = require('fs');
    const path = require('path');
    let images = [];
    try {
        const legalPath = path.join(__dirname, '../../assets/images/legal');
        images = fs.readdirSync(legalPath).filter(file => file.match(/\.(jpg|jpeg|png|gif)$/i));
    } catch(err) {
        console.log("Error reading legal images:", err);
    }
    res.render('legal', { user, page: "Legal Documents", images });
})

module.exports = router