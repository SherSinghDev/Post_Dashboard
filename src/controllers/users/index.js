let express = require('express')
let router = express.Router()
let Users = require('../../modals/users')
let mongoose = require('mongoose')
const multer = require('multer');
let bcrypt = require("bcrypt")
let crypto = require("crypto");
let Payment = require('../../modals/payment')
let Doctor = require('../../modals/doctors')
const PatientForm = require('../../modals/patientForm');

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
let User = require('../../modals/users')
let dotenv = require('dotenv')
dotenv.config()






async function buildParentChainMap(usersList) {
    const allUsers = await Users.find()
        .select('_id name userId position parentUser referredBy referralCode')
        .lean();

    const byId = new Map();
    const byUserId = new Map();
    const byRefCode = new Map();

    for (const doc of allUsers) {
        byId.set(String(doc._id), doc);
        if (doc.userId) byUserId.set(String(doc.userId).trim(), doc);
        if (doc.referralCode) byRefCode.set(String(doc.referralCode).trim(), doc);
    }

    const parentChainMap = {};
    for (const u of usersList) {
        const chain = [];
        const visited = new Set([String(u._id)]);
        let current = u;

        while (current) {
            let nextParent = null;
            if (current.parentUser) {
                const pid = current.parentUser._id
                    ? String(current.parentUser._id)
                    : String(current.parentUser);
                nextParent = byId.get(pid) || null;
            }
            if (!nextParent && current.referredBy) {
                const ref = String(current.referredBy).trim();
                if (ref) {
                    nextParent = byUserId.get(ref) || byRefCode.get(ref) || null;
                }
            }
            if (!nextParent || visited.has(String(nextParent._id))) {
                break;
            }
            visited.add(String(nextParent._id));
            chain.push({
                name: nextParent.name,
                userId: nextParent.userId,
                position: nextParent.position
            });
            current = nextParent;
        }

        parentChainMap[String(u._id)] = chain;
    }

    return parentChainMap;
}

router.get('/', async (req, res) => {
    if (req.session.userId) {
        try {
            let user = await Users.findOne({ _id: req.session.userId })

            if (user.type === 'stockorder') {
                return res.redirect('/users/network');
            }

            const { getUserInactivityDetails, checkAndApplyUserSuspension } = require('../../services/inactivityService');

            let usersList = [];
            if (user.role !== 'Admin') {
                usersList = await Users.find({ parentUser: user._id }).sort({ createdAt: -1 }).populate('parentUser');
            } else {
                usersList = await Users.find().sort({ createdAt: -1 }).populate('parentUser');
            }

            // Populate inactivityMap for stockorder users
            let inactivityMap = {};
            for (let u of usersList) {
                if (u.type === 'stockorder') {
                    await checkAndApplyUserSuspension(u);
                    inactivityMap[u._id.toString()] = await getUserInactivityDetails(u);
                }
            }

            const parentChainMap = await buildParentChainMap(usersList);

            res.render('users', { users: usersList, user, page: "Users", inactivityMap, parentChainMap });

        } catch (error) {
            console.log(error);
        }
    }
    else {
        res.redirect('/auth/login')
    }
})

// suspended users
router.get('/suspended', async (req, res) => {
    if (req.session.userId) {
        try {
            let user = await Users.findOne({ _id: req.session.userId })
            if (user.role === 'Admin') {
                let users = await Users.find({ isSuspended: true }).sort({ createdAt: -1 }).populate('parentUser');
                const { getUserInactivityDetails } = require('../../services/inactivityService');
                let inactivityMap = {};
                for (let u of users) {
                    if (u.type === 'stockorder') {
                        inactivityMap[u._id.toString()] = await getUserInactivityDetails(u);
                    }
                }
                const parentChainMap = await buildParentChainMap(users);
                res.render('users', { users, user, page: "Suspended Users", inactivityMap, parentChainMap })
            } else {
                res.redirect('/')
            }
        } catch (error) {
            console.log(error);
        }
    } else {
        res.redirect('/auth/login')
    }
})

// toggle suspension
router.post('/suspend/:id', async (req, res) => {
    if (req.session.userId) {
        try {
            let adminUser = await Users.findOne({ _id: req.session.userId })
            if (adminUser.role === 'Admin') {
                let targetUser = await Users.findOne({ _id: req.params.id })
                if (targetUser) {
                    const shouldSuspend = req.body.suspend === true || req.body.suspend === 'true';
                    const updateFields = { isSuspended: shouldSuspend };
                    if (!shouldSuspend) {
                        updateFields.inactivityResetAt = new Date();
                    }
                    await Users.updateOne({ _id: req.params.id }, { $set: updateFields });
                    res.json({ success: true })
                } else {
                    res.json({ success: false, message: "User not found" })
                }
            } else {
                res.json({ success: false, message: "Unauthorized" })
            }
        } catch (error) {
            console.log(error);
            res.json({ success: false, message: error.message })
        }
    } else {
        res.json({ success: false, message: "Unauthenticated" })
    }
})


// admins
router.get('/admins', async (req, res) => {
    if (req.session.userId) {
        try {
            let user = await Users.findOne({ _id: req.session.userId })

            if (user.role !== 'Admin') {
                res.redirect('/')
            }
            else {
                let users = await Users.find({ role: { $in: ['Admin', 'stock_operator', 'single_order_manager', 'rojgaar_admin'] } }).sort({ createdAt: -1 })
                let refusers = await Users.find({ role: "Coordinator" }).select('name referralCode userId -_id');
                // console.log(users);
                res.render('admins', { users, user, refusers, page: "Users", })
            }

        } catch (error) {
            console.log(error);
        }
    }
    else {
        res.redirect('/auth/login')
    }
})

router.get('/idcard/:id', async (req, res) => {
    if (req.session.userId) {
        try {
            let user = await Users.findOne({ _id: req.params.id })
            res.render('idcard', { user })

        } catch (error) {
            console.log(error);
        }
    }
    else {
        res.redirect('/auth/login')
    }
})

router.get('/letter/:id', async (req, res) => {
    if (req.session.userId) {
        try {
            let user = await Users.findOne({ _id: req.params.id })
            res.render('letter', { user })

        } catch (error) {
            console.log(error);
        }
    }
    else {
        res.redirect('/auth/login')
    }
})

router.get('/authorityletter/:id', async (req, res) => {
    if (req.session.userId) {
        try {
            let user = await Users.findOne({ _id: req.params.id });
            if (!user) {
                return res.status(404).send('User not found');
            }
            res.render('authorityletter', { user });
        } catch (error) {
            console.log(error);
            res.status(500).send('Internal Server Error');
        }
    } else {
        res.redirect('/auth/login');
    }
});

router.get('/certificate/:id', async (req, res) => {
    if (req.session.userId) {
        try {
            let user = await Users.findOne({ _id: req.params.id })
            res.render('certificate', { user })

        } catch (error) {
            console.log(error);
        }
    }
    else {
        res.redirect('/auth/login')
    }
})

router.get('/donation/:id', async (req, res) => {
    if (req.session.userId) {
        try {
            let user = await Users.findOne({ _id: req.params.id })
            res.render('donation', { user })

        } catch (error) {
            console.log(error);
        }
    }
    else {
        res.redirect('/auth/login')
    }
})

// delete
router.delete('/delete/:id', async (req, res) => {
    let { id } = req.params
    // console.log(id);
    let deleted = false
    try {
        let del = await Users.deleteOne({ _id: id })
        // console.log(del);
        if (del.deletedCount) {
            deleted = true
            let card = `#card-${id}`
            res.json({ deleted, card })
        }

    } catch (error) {
        console.log(error);
        deleted = false
        res.json({ deleted })
    }
})



// update
// router.post('/update/:id', async (req, res) => {
//     let { id } = req.params
//     await Users.updateOne({ _id: id }, req.body)
//     let patient1 = await Users.findOne({ _id: id })
//     console.log(patient1);
//     let tdHtml = `<span>${patient1.trackingId}</span>`
//     let td = `#td-${id}`
//     res.json({ message: "Updated Successfully", td, tdHtml, updated: true })
// })


// update

// GET single application (for View Modal)
router.get('/one/:id', async (req, res) => {
    try {
        const result = await Users.aggregate([
            {
                $match: { _id: new mongoose.Types.ObjectId(req.params.id) }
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
                    authority: 1,
                    head: 1,
                    validstart: 1,
                    validend: 1,
                    panNumber: 1,
                    amount: 1,
                    type: 1,
                    parentUser: 1,
                    position: 1,
                    payment: 1,
                    createdAt: 1,

                    // only name and id for referral user
                    'referralUser._id': 1,
                    'referralUser.name': 1,
                }
            }
        ]);

        if (!result || !result.length) {
            return res.status(404).json({ success: false, message: "Application not found" });
        }

        const appData = result[0];
        let parents = await Users.find({ _id: { $ne: appData._id } }).sort({ name: 1 });
        let options = '<option value="">Select Parent User</option>';
        parents.forEach((p) => {
            let isSelected = (appData.parentUser && appData.parentUser.toString() === p._id.toString()) ? 'selected' : '';
            options += `<option value="${p._id}" ${isSelected}>${p.name} - ${p.city || p.district || 'N/A'} - (${p.position || 'N/A'}) [ID: ${p.userId || 'N/A'}]</option>`;
        });

        res.json({ success: true, data: appData, options });

    } catch (err) {
        console.error(err);
        res.status(500).json({ success: false, error: err.message });
    }
});


router.post(
    '/update/:id',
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
                paymentMode,
                paymentTransactionId,
                transactionId,
                head,
                authority,
                type,
                position,
                parentUser,
                validstart,
                validend,
                panNumber,
                amount,
                assignedDistrict
            } = req.body;

            let appUser = await Users.findOne({ _id: req.params.id }).select('-_id -__v -createdAt')


            // extract file paths safely
            const profilePicture = (req.body.remove_profilePicture === 'true') ? null : (req.files && req.files['profilePicture'] ? `/uploads/documents/${req.files['profilePicture'][0].filename}` : appUser.profilePicture);
            const idDocument = (req.body.remove_idDocument === 'true') ? null : (req.files && req.files['idDocument'] ? `/uploads/documents/${req.files['idDocument'][0].filename}` : appUser.idDocument);
            const otherDocument = (req.body.remove_otherDocument === 'true') ? null : (req.files && req.files['otherDocument'] ? `/uploads/documents/${req.files['otherDocument'][0].filename}` : appUser.otherDocument);
            const existingReceipt = appUser && appUser.payment ? appUser.payment.receiptUrl : null;
            const receiptUrl = (req.body.remove_receiptUrl === 'true') ? null : (req.files && req.files['receiptUrl'] ? `/uploads/documents/${req.files['receiptUrl'][0].filename}` : existingReceipt);
            const finalPaymentMode = paymentMode || (appUser && appUser.payment ? appUser.payment.mode : undefined);
            const incomingTxnId = (paymentTransactionId !== undefined ? paymentTransactionId : transactionId);
            const finalTxnId = (incomingTxnId !== undefined ? String(incomingTxnId) : (appUser && appUser.payment ? (appUser.payment.transactionId || '') : '')).trim();

            if (finalTxnId) {
                const escapedTxn = finalTxnId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const dupTxn = await Users.findOne({
                    _id: { $ne: req.params.id },
                    'payment.transactionId': new RegExp(`^${escapedTxn}$`, 'i')
                });
                if (dupTxn) {
                    return res.status(400).json({
                        success: false,
                        message: 'This Transaction ID is already used by another user.'
                    });
                }
            }

            const paymentObj = { receiptUrl, transactionId: finalTxnId };
            if (finalPaymentMode) paymentObj.mode = finalPaymentMode;

            // create a new application document
            let newApplication = await Users.updateOne({ _id: req.params.id }, {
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
                referredBy,
                // referralCode,
                head,
                authority,
                validstart,
                validend,
                panNumber,
                amount,
                type,
                position,
                assignedDistrict,
                parentUser,
                role: "Coordinator",
                payment: paymentObj
            })

            // console.log(newApplication);


            res.status(201).json({
                success: true,
                message: 'Application submitted successfully!',
                // data: newApplication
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

// ===== UPDATE PAYMENT RECEIPT DIRECTLY FROM VERIFIED USERS TABLE =====
router.post('/receipt/update/:id', upload.single('receiptUrl'), async (req, res) => {
    try {
        const { id } = req.params;
        if (!req.file) {
            return res.status(400).json({ success: false, message: 'No receipt file uploaded.' });
        }
        const receiptUrl = `/uploads/documents/${req.file.filename}`;
        const updatedUser = await Users.findByIdAndUpdate(
            id,
            { 'payment.receiptUrl': receiptUrl },
            { new: true }
        );
        if (!updatedUser) {
            return res.status(404).json({ success: false, message: 'User not found.' });
        }
        res.json({
            success: true,
            message: 'Payment receipt updated successfully!',
            receiptUrl
        });
    } catch (error) {
        console.error('Error updating user receipt:', error);
        res.status(500).json({ success: false, message: 'Server error updating receipt.', error: error.message });
    }
});

// ===== DELETE PAYMENT RECEIPT DIRECTLY FROM VERIFIED USERS TABLE =====
router.post('/receipt/delete/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const updatedUser = await Users.findByIdAndUpdate(
            id,
            { 'payment.receiptUrl': '' },
            { new: true }
        );
        if (!updatedUser) {
            return res.status(404).json({ success: false, message: 'User not found.' });
        }
        res.json({
            success: true,
            message: 'Payment receipt deleted successfully!'
        });
    } catch (error) {
        console.error('Error deleting user receipt:', error);
        res.status(500).json({ success: false, message: 'Server error deleting receipt.', error: error.message });
    }
});






router.get('/profile', async (req, res) => {
    if (req.session.userId) {
        let id = req.session.userId
        try {
            let user = await Users.findOne({ _id: id })


            res.render('profile', { page: "User Profile", user })
        } catch (error) {
            console.log(error);
            res.redirect('/auth/login')
        }
    }
    else {
        res.redirect('/auth/login')
    }

})



router.post('/update-password', async (req, res) => {
    const { currentPassword, newPassword } = req.body;
    const user = await Users.findOne({ _id: req.session.userId });

    const match = await bcrypt.compare(currentPassword, user.password);
    if (!match) return res.json({ updated: false, message: "Current password is incorrect" });

    user.password = await bcrypt.hash(newPassword, 10);
    await user.save();
    res.json({ updated: true });
});


router.get('/coordinators', async (req, res) => {
    if (req.session.userId) {
        try {
            let user = await Users.findOne({ _id: req.session.userId })

            if (user.role !== 'Team Leader') {
                res.redirect('/')
            }
            else {
                let users = await Users.find({ role: "Coordinator", referredBy: user.referralCode })
                // console.log(users);
                res.render('coordinator', { users, user, page: "My Coordinators" })
            }

        } catch (error) {
            console.log(error);
        }
    }
    else {
        res.redirect('/auth/login')
    }
})

// ==========================================
// 5-LEVEL USER NETWORK (STOCK ORDER MEMBERS)
// ==========================================

// Helper: Traverse 5 Levels of Descendant/Child Users
async function getFiveLevelNetwork(currentUser) {
    let networkByLevel = {
        1: [],
        2: [],
        3: [],
        4: [],
        5: []
    };
    let allLevelUsers = [];
    let visitedUserIds = new Set();
    visitedUserIds.add(currentUser._id.toString());

    // --- LEVEL 1 (Direct Children) ---
    // Can be linked by parentUser OR referredBy
    const l1Conditions = [{ parentUser: currentUser._id }];
    if (currentUser.userId) {
        l1Conditions.push({ referredBy: currentUser.userId });
    }
    if (currentUser.referralCode) {
        l1Conditions.push({ referredBy: currentUser.referralCode });
    }

    let l1Docs = await Users.find({
        _id: { $ne: currentUser._id },
        $or: l1Conditions
    }).lean();

    // Deduplicate & populate parent info
    let l1ParentMap = new Map();
    for (let u of l1Docs) {
        const uIdStr = u._id.toString();
        if (!visitedUserIds.has(uIdStr)) {
            visitedUserIds.add(uIdStr);
            u.level = 1;
            u.parentName = currentUser.name || 'Direct';
            u.parentDisplayId = currentUser.userId || '';
            networkByLevel[1].push(u);
            allLevelUsers.push(u);
            l1ParentMap.set(uIdStr, u);
        }
    }

    // --- LEVELS 2 to 5 ---
    let prevLevelUsers = networkByLevel[1];

    for (let level = 2; level <= 5; level++) {
        if (prevLevelUsers.length === 0) break;

        let prevIds = prevLevelUsers.map(u => u._id);
        let prevUserIds = prevLevelUsers.map(u => u.userId).filter(Boolean);
        let prevRefCodes = prevLevelUsers.map(u => u.referralCode).filter(Boolean);

        let levelConditions = [{ parentUser: { $in: prevIds } }];
        if (prevUserIds.length > 0) {
            levelConditions.push({ referredBy: { $in: prevUserIds } });
        }
        if (prevRefCodes.length > 0) {
            levelConditions.push({ referredBy: { $in: prevRefCodes } });
        }

        let currDocs = await Users.find({
            _id: { $nin: Array.from(visitedUserIds).map(id => new mongoose.Types.ObjectId(id)) },
            $or: levelConditions
        }).lean();

        let currentLevelList = [];
        for (let u of currDocs) {
            const uIdStr = u._id.toString();
            if (!visitedUserIds.has(uIdStr)) {
                visitedUserIds.add(uIdStr);
                u.level = level;

                // Identify parent name & ID from previous level
                let parentUserRef = prevLevelUsers.find(p =>
                    (u.parentUser && p._id.toString() === u.parentUser.toString()) ||
                    (u.referredBy && (p.userId === u.referredBy || p.referralCode === u.referredBy))
                );

                u.parentName = parentUserRef ? parentUserRef.name : 'N/A';
                u.parentDisplayId = parentUserRef ? (parentUserRef.userId || '') : '';

                // For privacy protection on Level 2-5:
                // Only User Name, Address (Village, Block, District/City, State, FullAddress), and Joining Date are allowed.
                // Sensitive fields (mobile, email, documents, password, etc.) are stripped or masked.
                u.isMasked = true;
                u.maskedMobile = u.mobile ? u.mobile.slice(0, 2) + '******' + u.mobile.slice(-2) : 'Protected';
                u.maskedEmail = u.email ? u.email.replace(/(.{2})(.*)(@.*)/, '$1***$3') : 'Protected';

                currentLevelList.push(u);
                networkByLevel[level].push(u);
                allLevelUsers.push(u);
            }
        }
        prevLevelUsers = currentLevelList;
    }

    return {
        networkByLevel,
        allLevelUsers,
        counts: {
            total: allLevelUsers.length,
            l1: networkByLevel[1].length,
            l2: networkByLevel[2].length,
            l3: networkByLevel[3].length,
            l4: networkByLevel[4].length,
            l5: networkByLevel[5].length,
        }
    };
}

// Route: View 5-Level Network Dashboard
router.get('/network', async (req, res) => {
    if (!req.session.userId) {
        return res.redirect('/auth/login');
    }

    try {
        let user = await Users.findOne({ _id: req.session.userId });
        if (!user) {
            return res.redirect('/auth/login');
        }

        if (user.type === 'singleorder') {
            return res.redirect('/users/team');
        }

        const networkData = await getFiveLevelNetwork(user);
        const { getUserInactivityDetails, checkAndApplyUserSuspension } = require('../../services/inactivityService');
        await checkAndApplyUserSuspension(user);
        const userInactivity = await getUserInactivityDetails(user);

        res.render('stockOrder/network', {
            user,
            page: "5 Steps Economic Help",
            allLevelUsers: networkData.allLevelUsers,
            networkByLevel: networkData.networkByLevel,
            counts: networkData.counts,
            userInactivity
        });
    } catch (error) {
        console.error("Error loading network dashboard:", error);
        res.status(500).send("Error loading member network.");
    }
});

// ==========================================
// SINGLE ORDER ORGANIZATION TEAM & PATIENTS
// ==========================================
router.get('/team', async (req, res) => {
    if (!req.session.userId) {
        return res.redirect('/auth/login');
    }

    try {
        let user = await Users.findOne({ _id: req.session.userId });
        if (!user) {
            return res.redirect('/auth/login');
        }

        const { getSingleOrderDescendantNetwork } = require('../../services/singleOrderNetworkService');
        const { syncSpeedboxDeliveryStatuses } = require('../../services/speedboxSyncService');
        const networkData = await getSingleOrderDescendantNetwork(user);
        await syncSpeedboxDeliveryStatuses(networkData.patients);

        res.render('singleOrder/team', {
            user,
            page: "My Organization Team & Patients",
            descendants: networkData.descendants,
            patients: networkData.patients,
            distinctPositions: networkData.distinctPositions,
            counts: networkData.counts,
            activeTab: req.query.tab || 'members',
            initialPosition: req.query.position || 'all'
        });
    } catch (error) {
        console.error("Error loading single order team dashboard:", error);
        res.status(500).send("Error loading organization team.");
    }
});

router.get('/team/details/:id', async (req, res) => {
    if (!req.session.userId) {
        return res.status(401).json({ success: false, message: "Unauthorized" });
    }
    try {
        let targetUser = await Users.findById(req.params.id).populate('parentUser', 'name position userId');
        if (!targetUser) return res.status(404).json({ success: false, message: "User not found" });
        res.json({ success: true, user: targetUser });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

router.get('/team/children/:id', async (req, res) => {
    if (!req.session.userId) {
        return res.status(401).json({ success: false, message: "Unauthorized" });
    }
    try {
        const targetUser = await Users.findById(req.params.id).select('_id name userId position role');
        if (!targetUser) {
            return res.status(404).json({ success: false, message: "User not found" });
        }

        const directChildren = await Users.find({ parentUser: targetUser._id, isSuspended: { $ne: true } })
            .select('_id name userId position state district block mobile createdAt')
            .sort({ createdAt: -1 })
            .lean();

        if (directChildren.length > 0) {
            const childUserIds = directChildren.map(c => c.userId).filter(Boolean);
            const patientCounts = childUserIds.length > 0
                ? await PatientForm.aggregate([
                    { $match: { referredBy: { $in: childUserIds } } },
                    { $group: { _id: '$referredBy', count: { $sum: 1 } } }
                ])
                : [];
            const countMap = {};
            patientCounts.forEach(p => { countMap[p._id] = p.count; });

            const items = directChildren.map(c => ({
                ...c,
                referredPatientsCount: countMap[c.userId] || 0
            }));

            return res.json({
                success: true,
                type: 'users',
                parentUser: targetUser,
                items
            });
        }

        // Leaf / Field Officer: return referred patients
        const patients = targetUser.userId
            ? await PatientForm.find({ referredBy: targetUser.userId })
                .sort({ createdAt: -1 })
                .lean()
            : [];

        return res.json({
            success: true,
            type: 'patients',
            parentUser: targetUser,
            items: patients
        });
    } catch (err) {
        console.error("Error fetching team children:", err);
        res.status(500).json({ success: false, message: err.message });
    }
});

// Route: Get Single Member Details (Enforces Level 1 full details vs Level 2-5 privacy masking)
router.get('/network/details/:id', async (req, res) => {
    if (!req.session.userId) {
        return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    try {
        let currentUser = await Users.findOne({ _id: req.session.userId });
        if (!currentUser) {
            return res.status(401).json({ success: false, message: "User not found" });
        }

        // Check if Admin
        if (currentUser.role === 'Admin') {
            let targetUser = await Users.findOne({ _id: req.params.id }).populate('parentUser');
            return res.json({ success: true, user: targetUser, level: 1, fullAccess: true });
        }

        const networkData = await getFiveLevelNetwork(currentUser);
        const member = networkData.allLevelUsers.find(u => u._id.toString() === req.params.id);

        if (!member) {
            return res.status(403).json({
                success: false,
                message: "You are not authorized to view this user. They are not in your 5 steps economic help network."
            });
        }

        if (member.level === 1) {
            // Full details for Level 1
            return res.json({
                success: true,
                user: member,
                level: 1,
                fullAccess: true
            });
        } else {
            // Limited details for Level 2-5: Name, Address, Joining Date
            return res.json({
                success: true,
                user: {
                    _id: member._id,
                    name: member.name,
                    fullAddress: member.fullAddress,
                    village: member.village,
                    block: member.block,
                    district: member.district,
                    state: member.state,
                    pinCode: member.pinCode,
                    createdAt: member.createdAt,
                    position: member.position,
                    parentName: member.parentName,
                    parentDisplayId: member.parentDisplayId,
                    level: member.level
                },
                level: member.level,
                fullAccess: false
            });
        }
    } catch (error) {
        console.error("Error fetching network user details:", error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// ================= DOCTOR MANAGEMENT ROUTES =================
const { SystemSetting, getDoctorDistributionConfig } = require('../../modals/systemSetting');

router.get('/doctors', async (req, res) => {
    if (req.session.userId) {
        try {
            let user = await Users.findOne({ _id: req.session.userId })
            if (user.role !== 'Admin') {
                return res.redirect('/')
            }
            let doctors = await Doctor.find().sort({ createdAt: -1 })
            const distConfig = await getDoctorDistributionConfig();
            res.render('doctors_admin', {
                users: doctors,
                user,
                page: "Doctors",
                doctorCount: distConfig.doctorCount || 5
            })
        } catch (error) {
            console.log(error);
            res.redirect('/')
        }
    } else {
        res.redirect('/auth/login')
    }
})

router.post('/doctor_count', async (req, res) => {
    if (!req.session.userId) {
        return res.status(401).json({ success: false, message: 'Unauthenticated' });
    }
    try {
        const adminUser = await Users.findOne({ _id: req.session.userId });
        if (!adminUser || adminUser.role !== 'Admin') {
            return res.status(403).json({ success: false, message: 'Unauthorized' });
        }

        const count = parseInt(req.body.doctorCount, 10);
        if (isNaN(count) || count < 1 || count > 50) {
            return res.status(400).json({ success: false, message: 'Doctor count must be between 1 and 50.' });
        }

        await SystemSetting.findOneAndUpdate(
            { key: 'doctor_distribution' },
            { $set: { doctorCount: count } },
            { upsert: true, new: true }
        );

        res.json({
            success: true,
            doctorCount: count,
            message: `Doctors count updated to ${count}. Patient forms will distribute across form1 to form${count}.`
        });
    } catch (error) {
        console.error('Error updating doctor count:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

router.get('/doctor_one/:id', async (req, res) => {
    try {
        let doctor = await Doctor.findOne({ _id: req.params.id })
        res.json({ success: true, data: doctor })
    } catch (error) {
        console.log(error);
        res.json({ success: false })
    }
})

router.post('/doctor_create', async (req, res) => {
    try {
        let { name, email, password, assignedForm, assignedState } = req.body;
        let existingUser = await Doctor.findOne({ email });
        if (existingUser) return res.json({ created: false, message: "Email already exists" });

        const hashedPassword = await bcrypt.hash(password, 10);
        await Doctor.create({
            name,
            email,
            password: hashedPassword,
            assignedForm,
            assignedState: assignedState || 'all'
        });
        res.json({ created: true, message: "Doctor created successfully" });
    } catch (error) {
        console.log(error);
        res.json({ created: false, message: error.message });
    }
})

router.post('/doctor_update/:id', async (req, res) => {
    try {
        let { name, email, password, assignedForm, assignedState } = req.body;
        let updateData = { name, email, assignedForm, assignedState: assignedState || 'all' };

        if (password && password.trim() !== '') {
            updateData.password = await bcrypt.hash(password, 10);
        }

        await Doctor.findByIdAndUpdate(req.params.id, updateData);
        res.json({ created: true, message: "Doctor updated successfully" });
    } catch (error) {
        console.log(error);
        res.json({ created: false, message: error.message });
    }
})

router.delete('/doctor_delete/:id', async (req, res) => {
    try {
        await Doctor.findByIdAndDelete(req.params.id);
        res.json({ deleted: true });
    } catch (error) {
        console.log(error);
        res.json({ deleted: false });
    }
});

// ===== KYC ROUTES =====
router.get('/payment-kyc', async (req, res) => {
    if (req.session.userId) {
        let user = await Users.findOne({ _id: req.session.userId });
        res.render('userKyc', { user, page: "Payment KYC" });
    } else {
        res.redirect('/auth/login');
    }
});

router.post('/payment-kyc/submit', upload.single('qrCodeImage'), async (req, res) => {
    if (req.session.userId) {
        const { accountHolderName, bankName, bankAccountNumber, ifscCode, upiId } = req.body;
        let updateData = {
            'kycDetails.accountHolderName': accountHolderName,
            'kycDetails.bankName': bankName,
            'kycDetails.bankAccountNumber': bankAccountNumber,
            'kycDetails.ifscCode': ifscCode,
            'kycDetails.upiId': upiId,
            'kycStatus': 'Pending'
        };

        if (req.file) {
            updateData['kycDetails.qrCodeImage'] = '/uploads/documents/' + req.file.filename;
        }

        await Users.findByIdAndUpdate(req.session.userId, { $set: updateData });
        res.redirect('/users/payment-kyc');
    } else {
        res.redirect('/auth/login');
    }
});

router.get('/admin/kyc-approvals', async (req, res) => {
    if (req.session.userId) {
        let user = await Users.findOne({ _id: req.session.userId });
        if (user.role === 'Admin') {
            let kycUsers = await Users.find({ 'kycStatus': { $in: ['Pending', 'Approved', 'Rejected'] } }).sort({ 'kycStatus': -1 });
            res.render('adminKycApprovals', { user, kycUsers, page: "KYC Approvals" });
        } else {
            res.redirect('/');
        }
    } else {
        res.redirect('/auth/login');
    }
});

router.post('/admin/kyc-approvals/:id', async (req, res) => {
    if (req.session.userId) {
        let user = await Users.findOne({ _id: req.session.userId });
        if (user.role === 'Admin') {
            const { status } = req.body;
            await Users.findByIdAndUpdate(req.params.id, { kycStatus: status });
            res.redirect('/users/admin/kyc-approvals');
        } else {
            res.redirect('/');
        }
    } else {
        res.redirect('/auth/login');
    }
});

// Resend Salary Guide Email
router.post('/resend-salary-email/:id', async (req, res) => {
    if (!req.session.userId) {
        return res.status(401).json({ success: false, message: 'Unauthorized. Please log in.' });
    }
    try {
        const currentUser = await Users.findById(req.session.userId);
        if (!currentUser || (currentUser.role !== 'Admin' && currentUser.role !== 'single_order_manager' && currentUser.role !== 'stock_operator')) {
            return res.status(403).json({ success: false, message: 'Permission denied. Only admins or managers can send salary guide emails.' });
        }

        const targetUser = await Users.findById(req.params.id);
        if (!targetUser) {
            return res.status(404).json({ success: false, message: 'User not found.' });
        }

        const recipientEmail = (targetUser.email || '').trim();
        if (!recipientEmail) {
            return res.status(400).json({ success: false, message: `User "${targetUser.name}" has no email address configured.` });
        }

        const { sendSalaryGuideEmail } = require('../../services/resendService');
        const emailResult = await sendSalaryGuideEmail({
            to: recipientEmail,
            name: targetUser.name || 'Candidate',
            position: targetUser.position || 'Field Officer'
        });

        if (emailResult && emailResult.success) {
            targetUser.salaryEmailStatus = 'sent';
            targetUser.salaryEmailSentAt = new Date();
            targetUser.salaryEmailError = null;
            await targetUser.save();
            return res.json({
                success: true,
                message: `Salary Guide email sent successfully to ${recipientEmail}!`,
                sentAt: targetUser.salaryEmailSentAt
            });
        } else {
            const errDetail = emailResult && emailResult.error ? (typeof emailResult.error === 'object' ? (emailResult.error.message || JSON.stringify(emailResult.error)) : String(emailResult.error)) : 'Unknown error';
            targetUser.salaryEmailStatus = 'failed';
            targetUser.salaryEmailError = errDetail;
            await targetUser.save();
            return res.status(500).json({
                success: false,
                message: `Failed to send email to ${recipientEmail}: ${errDetail}`
            });
        }
    } catch (error) {
        console.error('Error in resend-salary-email:', error);
        return res.status(500).json({ success: false, message: error.message || 'Server error while sending email.' });
    }
});

// Admin: Salary Data (Single Order Users Total Commission, Current Month Delivered Orders & Commission History Subtable)
router.get('/admin/salary-data', async (req, res) => {
    if (!req.session.userId) return res.redirect('/auth/login');
    try {
        const user = await Users.findOne({ _id: req.session.userId });
        if (!user || user.role !== 'Admin') {
            return res.redirect('/auth/login');
        }

        const CommissionHistory = require('../../modals/commissionHistory');
        const PatientForm = require('../../modals/patientForm');

        const singleOrderUsers = await Users.find({
            type: { $regex: /^singleorder$/i },
            role: { $ne: 'Admin' }
        })
            .select('_id userId name email mobile position role state district city parentUser referredBy referralCode isSuspended createdAt')
            .sort({ createdAt: -1 })
            .lean();

        const userIds = singleOrderUsers.map(u => u._id);

        // 1. Fetch all CommissionHistory entries for these singleorder users
        const allCommissions = userIds.length > 0
            ? await CommissionHistory.find({ recipientId: { $in: userIds } }).sort({ createdAt: -1 }).lean()
            : [];

        // 2. Determine selected month (?month=YYYY-MM or 'all'; defaults to current month)
        const now = new Date();
        const defaultMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        const rawMonthQuery = String(req.query.month || '').trim();
        const isAllTime = rawMonthQuery.toLowerCase() === 'all';
        const isValidYm = /^\d{4}-\d{2}$/.test(rawMonthQuery);
        const selectedMonthKey = isAllTime ? 'all' : (isValidYm ? rawMonthQuery : defaultMonthKey);

        const formatMonthLabel = (ym) => {
            if (ym === 'all') return 'All Time';
            const [y, m] = ym.split('-').map(Number);
            const d = new Date(y, m - 1, 1);
            return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
        };
        const currentMonthLabel = formatMonthLabel(selectedMonthKey);

        // Build selectable month list (last 12 months + any active months in commission history)
        const monthSet = new Set();
        for (let i = 0; i < 12; i++) {
            const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
            monthSet.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
        }
        for (const c of allCommissions) {
            if (c.createdAt) {
                const d = new Date(c.createdAt);
                monthSet.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
            }
        }
        if (isValidYm) monthSet.add(rawMonthQuery);
        const monthOptions = Array.from(monthSet)
            .sort((a, b) => b.localeCompare(a))
            .map(key => ({
                key,
                label: key === defaultMonthKey ? `${formatMonthLabel(key)} (Current)` : formatMonthLabel(key)
            }));

        const commByUserId = new Map();
        for (const c of allCommissions) {
            if (!isAllTime) {
                const d = c.createdAt ? new Date(c.createdAt) : null;
                if (!d) continue;
                const cYm = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
                if (cYm !== selectedMonthKey) continue;
            }
            const key = String(c.recipientId);
            if (!commByUserId.has(key)) commByUserId.set(key, []);
            commByUserId.get(key).push(c);
        }

        const currentMonthKey = selectedMonthKey;

        // Include suspended singleorder users too so delivered counts match Single Orders Status & Commission History
        const activeSingleOrderUsers = singleOrderUsers;
        const childrenByParentId = new Map();
        const childrenByRefStr = new Map();

        const addToMap = (map, key, val) => {
            if (!key) return;
            const k = String(key);
            if (!map.has(k)) map.set(k, []);
            map.get(k).push(val);
        };

        for (const u of activeSingleOrderUsers) {
            if (u.parentUser) addToMap(childrenByParentId, String(u.parentUser), u);
            if (u.referredBy) addToMap(childrenByRefStr, String(u.referredBy).trim(), u);
        }

        const { getSingleOrderPositionTier } = require('../../services/singleOrderCommissionService');
        const isFieldOfficer = (u) => {
            const tierInfo = getSingleOrderPositionTier(u && u.position);
            return Boolean(tierInfo && tierInfo.tier === 'field');
        };

        // Fetch all non-deleted, non-bulk single-order delivered PatientForms (matching commission eligibility)
        const deliveredPatients = await PatientForm.find({
            isDeleted: { $ne: true },
            isBulk: { $ne: true },
            type: { $ne: 'stockorder' },
            'otherStatus.deliveryStatus': { $in: ['delivered', 'Delivered', 'DELIVERED'] }
        }).select('referredBy deliveredDate createdAt').lean();

        const activeFieldOfficerRefKeys = new Set();
        for (const u of activeSingleOrderUsers) {
            if (isFieldOfficer(u)) {
                if (u.userId) activeFieldOfficerRefKeys.add(String(u.userId).trim());
                if (u.referralCode) activeFieldOfficerRefKeys.add(String(u.referralCode).trim());
            }
        }

        const deliveredCountByRefKey = new Map();
        const deliveredAllTimeByRefKey = new Map();
        let totalCurrentMonthDeliveredAll = 0;

        for (const p of deliveredPatients) {
            const pDate = p.deliveredDate ? new Date(p.deliveredDate) : (p.createdAt ? new Date(p.createdAt) : new Date());
            const ym = `${pDate.getFullYear()}-${String(pDate.getMonth() + 1).padStart(2, '0')}`;
            const refKey = p.referredBy ? String(p.referredBy).trim() : '';
            if (refKey) {
                deliveredAllTimeByRefKey.set(refKey, (deliveredAllTimeByRefKey.get(refKey) || 0) + 1);
            }
            if (isAllTime || ym === currentMonthKey) {
                if (refKey && activeFieldOfficerRefKeys.has(refKey)) {
                    totalCurrentMonthDeliveredAll++;
                }
                if (refKey) {
                    deliveredCountByRefKey.set(refKey, (deliveredCountByRefKey.get(refKey) || 0) + 1);
                }
            }
        }

        const getDeliveredCounts = (rootUser) => {
            const visited = new Set([String(rootUser._id)]);
            const fieldOfficerRefKeys = new Set();

            // Include user's own referral keys ONLY if they are a Field Officer (matches commission rule)
            if (isFieldOfficer(rootUser)) {
                if (rootUser.userId) fieldOfficerRefKeys.add(String(rootUser.userId).trim());
                if (rootUser.referralCode) fieldOfficerRefKeys.add(String(rootUser.referralCode).trim());
            }

            let currentLevel = [];
            const seedCandidates = [
                ...(childrenByParentId.get(String(rootUser._id)) || []),
                ...(rootUser.userId ? (childrenByRefStr.get(String(rootUser.userId).trim()) || []) : []),
                ...(rootUser.referralCode ? (childrenByRefStr.get(String(rootUser.referralCode).trim()) || []) : [])
            ];

            for (const c of seedCandidates) {
                const cid = String(c._id);
                if (!visited.has(cid)) {
                    visited.add(cid);
                    currentLevel.push(c);
                }
            }

            let level = 1;
            while (currentLevel.length > 0 && level <= 10) {
                const nextLevel = [];
                for (const u of currentLevel) {
                    if (isFieldOfficer(u)) {
                        if (u.userId) fieldOfficerRefKeys.add(String(u.userId).trim());
                        if (u.referralCode) fieldOfficerRefKeys.add(String(u.referralCode).trim());
                    }

                    const nextCandidates = [
                        ...(childrenByParentId.get(String(u._id)) || []),
                        ...(u.userId ? (childrenByRefStr.get(String(u.userId).trim()) || []) : []),
                        ...(u.referralCode ? (childrenByRefStr.get(String(u.referralCode).trim()) || []) : [])
                    ];
                    for (const nc of nextCandidates) {
                        const ncid = String(nc._id);
                        if (!visited.has(ncid)) {
                            visited.add(ncid);
                            nextLevel.push(nc);
                        }
                    }
                }
                currentLevel = nextLevel;
                level++;
            }

            let currentMonth = 0;
            let allTime = 0;
            for (const rk of fieldOfficerRefKeys) {
                currentMonth += deliveredCountByRefKey.get(rk) || 0;
                allTime += deliveredAllTimeByRefKey.get(rk) || 0;
            }
            return { currentMonth, allTime };
        };

        let grandTotalCommission = 0;
        const salaryUsers = singleOrderUsers.map(u => {
            const history = commByUserId.get(String(u._id)) || [];
            const totalCommission = history.reduce((sum, item) => sum + (Number(item.commissionAmount) || 0), 0);
            grandTotalCommission += totalCommission;
            const { currentMonth: deliveredCurrentMonth, allTime: deliveredAllTime } = getDeliveredCounts(u);

            return {
                ...u,
                totalCommission,
                commissionHistory: history,
                deliveredCurrentMonth,
                deliveredAllTime
            };
        });

        const positionsList = Array.from(
            new Set(salaryUsers.map(u => (u.position || u.role || '').trim()).filter(Boolean))
        ).sort();

        res.render('adminSalaryData', {
            user,
            page: 'Salary Data',
            salaryUsers,
            positionsList,
            currentMonthLabel,
            selectedMonthKey,
            monthOptions,
            grandTotalCommission,
            totalCurrentMonthDeliveredAll
        });
    } catch (error) {
        console.error('Error loading admin salary data:', error);
        res.status(500).send('Error loading Salary Data');
    }
});

// Admin: Single Orders Status (Hierarchy drill-down: State Head -> District Officer -> Block Officer -> Field Officer -> Referred Patients)
router.get('/admin/single-orders-status', async (req, res) => {
    if (!req.session.userId) return res.redirect('/auth/login');
    try {
        const user = await Users.findOne({ _id: req.session.userId });
        if (!user || user.role !== 'Admin') {
            return res.redirect('/auth/login');
        }

        const PatientForm = require('../../modals/patientForm');
        const CommissionHistory = require('../../modals/commissionHistory');
        const { getSingleOrderPositionTier } = require('../../services/singleOrderCommissionService');

        const singleOrderUsers = await Users.find({
            type: { $regex: /^singleorder$/i },
            role: { $ne: 'Admin' }
        })
            .select('_id userId name position state district assignedDistrict block city parentUser referredBy referralCode isSuspended')
            .lean();

        const byId = new Map();
        const byRefKey = new Map();

        for (const u of singleOrderUsers) {
            const tierInfo = getSingleOrderPositionTier(u.position);
            u._tier = tierInfo ? tierInfo.tier : null;
            byId.set(String(u._id), u);
            if (u.userId) byRefKey.set(String(u.userId).trim(), u);
            if (u.referralCode) byRefKey.set(String(u.referralCode).trim(), u);
        }

        const getParentNode = (node) => {
            if (!node) return null;
            if (node.parentUser) {
                const p = byId.get(String(node.parentUser));
                if (p) return p;
            }
            if (node.referredBy) {
                const p = byRefKey.get(String(node.referredBy).trim());
                if (p) return p;
            }
            return null;
        };

        const resolveHierarchyAncestors = (u) => {
            let stateHead = null;
            let districtOfficer = null;
            let blockOfficer = null;

            const visited = new Set();
            let curr = u;
            let depth = 0;
            while (curr && !visited.has(String(curr._id)) && depth <= 15) {
                visited.add(String(curr._id));
                if (curr._tier === 'block' && !blockOfficer) blockOfficer = curr;
                else if (curr._tier === 'district' && !districtOfficer) districtOfficer = curr;
                else if (curr._tier === 'state' && !stateHead) stateHead = curr;
                curr = getParentNode(curr);
                depth++;
            }

            return { stateHead, districtOfficer, blockOfficer };
        };

        const stateHeads = [];
        const districtOfficers = [];
        const blockOfficers = [];
        const fieldOfficers = [];
        const fieldOfficerByRefKey = new Map();

        for (const u of singleOrderUsers) {
            const { stateHead, districtOfficer, blockOfficer } = resolveHierarchyAncestors(u);
            const uid = String(u.userId || '').trim();
            const stateLabel = String(u.state || '').trim() || 'Unknown State';
            const districtLabel = String(u.assignedDistrict || u.district || u.city || '').trim() || 'Unknown District';
            const blockLabel = String(u.block || u.district || u.city || '').trim() || 'Unknown Block';

            if (u._tier === 'state') {
                stateHeads.push({
                    id: String(u._id),
                    userId: uid,
                    name: u.name || 'Unnamed',
                    state: stateLabel
                });
            } else if (u._tier === 'district') {
                districtOfficers.push({
                    id: String(u._id),
                    userId: uid,
                    name: u.name || 'Unnamed',
                    district: districtLabel,
                    state: stateLabel,
                    stateHeadId: stateHead ? String(stateHead._id) : ''
                });
            } else if (u._tier === 'block') {
                blockOfficers.push({
                    id: String(u._id),
                    userId: uid,
                    name: u.name || 'Unnamed',
                    block: blockLabel,
                    district: districtLabel,
                    state: stateLabel,
                    stateHeadId: stateHead ? String(stateHead._id) : '',
                    districtOfficerId: districtOfficer ? String(districtOfficer._id) : ''
                });
            } else if (u._tier === 'field') {
                const foObj = {
                    id: String(u._id),
                    userId: uid,
                    name: u.name || 'Unnamed',
                    isSuspended: Boolean(u.isSuspended),
                    state: stateLabel,
                    district: districtLabel,
                    block: blockLabel,
                    stateHeadId: stateHead ? String(stateHead._id) : '',
                    stateHeadName: stateHead ? stateHead.name : '',
                    stateHeadUserId: stateHead ? String(stateHead.userId || '') : '',
                    districtOfficerId: districtOfficer ? String(districtOfficer._id) : '',
                    districtOfficerName: districtOfficer ? districtOfficer.name : '',
                    districtOfficerUserId: districtOfficer ? String(districtOfficer.userId || '') : '',
                    blockOfficerId: blockOfficer ? String(blockOfficer._id) : '',
                    blockOfficerName: blockOfficer ? blockOfficer.name : '',
                    blockOfficerUserId: blockOfficer ? String(blockOfficer.userId || '') : ''
                };
                fieldOfficers.push(foObj);
                if (uid) fieldOfficerByRefKey.set(uid, foObj);
                if (u.referralCode) fieldOfficerByRefKey.set(String(u.referralCode).trim(), foObj);
            }
        }

        stateHeads.sort((a, b) => a.state.localeCompare(b.state) || a.name.localeCompare(b.name));
        districtOfficers.sort((a, b) => a.district.localeCompare(b.district) || a.name.localeCompare(b.name));
        blockOfficers.sort((a, b) => a.block.localeCompare(b.block) || a.name.localeCompare(b.name));
        fieldOfficers.sort((a, b) => a.name.localeCompare(b.name));

        const classifyDeliveryStatus = (raw) => {
            const s = String(raw || '').trim().toLowerCase();
            if (!s) return 'pending';
            if (/^delivered$/i.test(s)) return 'delivered';
            if (/rto|return/.test(s)) return 'rto';
            if (/cancel/.test(s)) return 'cancelled';
            if (/out\s*for\s*delivery|\bofd\b/.test(s)) return 'out_for_delivery';
            if (/transit|ship|dispatch|pickup|picked|manifest|reach|inscan|bag/.test(s)) return 'in_transit';
            return 'pending';
        };

        const allFieldRefKeys = Array.from(fieldOfficerByRefKey.keys());
        const rawPatients = allFieldRefKeys.length > 0
            ? await PatientForm.find({
                isDeleted: { $ne: true },
                isBulk: { $ne: true },
                type: { $ne: 'stockorder' },
                referredBy: { $in: allFieldRefKeys }
            })
                .select('registerNo patientName mobileNumber state cityOrDistrict diseaseName referredBy otherStatus deliveredDate createdAt')
                .sort({ createdAt: -1 })
                .lean()
            : [];

        // Map commission distribution date per patientFormId (used as primary Delivered On date)
        const commDateByPatientId = new Map();
        if (rawPatients.length > 0) {
            const patientIds = rawPatients.map(p => p._id);
            const commDates = await CommissionHistory.aggregate([
                {
                    $match: {
                        patientFormId: { $in: patientIds },
                        commissionType: 'singleorder'
                    }
                },
                {
                    $group: {
                        _id: '$patientFormId',
                        distributedAt: { $min: '$createdAt' }
                    }
                }
            ]);
            for (const row of commDates) {
                if (row._id && row.distributedAt) {
                    commDateByPatientId.set(String(row._id), row.distributedAt);
                }
            }
        }

        const patientsData = rawPatients.map(p => {
            const refKey = String(p.referredBy || '').trim();
            const fo = fieldOfficerByRefKey.get(refKey);
            const rawStatus = (p.otherStatus && p.otherStatus.deliveryStatus)
                ? String(p.otherStatus.deliveryStatus).trim()
                : '';
            const trackingId = (p.otherStatus && p.otherStatus.trackingIdStatus)
                ? String(p.otherStatus.trackingIdStatus).trim()
                : '';
            const doctorStatus = (p.otherStatus && p.otherStatus.doctorStatus)
                ? String(p.otherStatus.doctorStatus).trim()
                : '';
            const patientStatus = (p.otherStatus && p.otherStatus.patientStatus)
                ? String(p.otherStatus.patientStatus).trim()
                : '';

            const hasTrackingId = Boolean(trackingId && !/^not interested$/i.test(trackingId));
            const isNotInterested = Boolean(
                /^not interested$/i.test(doctorStatus) ||
                /^not interested$/i.test(patientStatus)
            );
            const isVerifiedPatient = Boolean(
                /^done$/i.test(doctorStatus) &&
                patientStatus !== '' &&
                trackingId === '' &&
                !/^delivered$/i.test(rawStatus)
            );

            const effectiveDeliveredDate = commDateByPatientId.get(String(p._id)) || p.deliveredDate || null;

            return {
                id: String(p._id),
                registerNo: p.registerNo || '-',
                patientName: p.patientName || '-',
                mobileNumber: p.mobileNumber || '-',
                state: p.state || '-',
                district: p.cityOrDistrict || '-',
                diseaseName: p.diseaseName || '-',
                trackingId: trackingId || '-',
                hasTrackingId,
                isNotInterested,
                isVerifiedPatient,
                rawStatus: rawStatus || 'Pending',
                statusBucket: classifyDeliveryStatus(rawStatus),
                deliveredDate: effectiveDeliveredDate ? new Date(effectiveDeliveredDate).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : '-',
                createdAt: p.createdAt ? new Date(p.createdAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : '-',
                foId: fo ? fo.id : '',
                foName: fo ? fo.name : 'Unknown',
                foUserId: fo ? fo.userId : refKey,
                foSuspended: fo ? Boolean(fo.isSuspended) : false,
                blockOfficerId: fo ? fo.blockOfficerId : '',
                blockOfficerName: fo ? fo.blockOfficerName : '',
                blockOfficerUserId: fo ? fo.blockOfficerUserId : '',
                districtOfficerId: fo ? fo.districtOfficerId : '',
                districtOfficerName: fo ? fo.districtOfficerName : '',
                districtOfficerUserId: fo ? fo.districtOfficerUserId : '',
                stateHeadId: fo ? fo.stateHeadId : '',
                stateHeadName: fo ? fo.stateHeadName : '',
                stateHeadUserId: fo ? fo.stateHeadUserId : ''
            };
        });

        const nonFieldOfficerByRefKey = new Map();
        for (const u of singleOrderUsers) {
            if (u._tier === 'field') continue;
            const uid = String(u.userId || '').trim();
            if (uid) nonFieldOfficerByRefKey.set(uid, u);
            if (u.referralCode) nonFieldOfficerByRefKey.set(String(u.referralCode).trim(), u);
        }

        const allNonFieldRefKeys = Array.from(nonFieldOfficerByRefKey.keys());
        const rawNonFieldPatients = allNonFieldRefKeys.length > 0
            ? await PatientForm.find({
                isDeleted: { $ne: true },
                isBulk: { $ne: true },
                type: { $ne: 'stockorder' },
                referredBy: { $in: allNonFieldRefKeys }
            })
                .select('registerNo patientName mobileNumber state cityOrDistrict diseaseName referredBy otherStatus deliveredDate createdAt')
                .sort({ createdAt: -1 })
                .lean()
            : [];

        const nonFieldPatientsData = rawNonFieldPatients.map(p => {
            const refKey = String(p.referredBy || '').trim();
            const refUser = nonFieldOfficerByRefKey.get(refKey);
            const { stateHead, districtOfficer, blockOfficer } = refUser
                ? resolveHierarchyAncestors(refUser)
                : { stateHead: null, districtOfficer: null, blockOfficer: null };
            const rawStatus = (p.otherStatus && p.otherStatus.deliveryStatus)
                ? String(p.otherStatus.deliveryStatus).trim()
                : '';
            const trackingId = (p.otherStatus && p.otherStatus.trackingIdStatus)
                ? String(p.otherStatus.trackingIdStatus).trim()
                : '';
            const doctorStatus = (p.otherStatus && p.otherStatus.doctorStatus)
                ? String(p.otherStatus.doctorStatus).trim()
                : '';
            const patientStatus = (p.otherStatus && p.otherStatus.patientStatus)
                ? String(p.otherStatus.patientStatus).trim()
                : '';
            const hasTrackingId = Boolean(trackingId && !/^not interested$/i.test(trackingId));
            const isNotInterested = Boolean(
                /^not interested$/i.test(doctorStatus) ||
                /^not interested$/i.test(patientStatus)
            );

            return {
                id: String(p._id),
                registerNo: p.registerNo || '-',
                patientName: p.patientName || '-',
                mobileNumber: p.mobileNumber || '-',
                state: p.state || '-',
                district: p.cityOrDistrict || '-',
                diseaseName: p.diseaseName || '-',
                trackingId: trackingId || '-',
                hasTrackingId,
                isNotInterested,
                isNonFieldOfficer: true,
                referrerPosition: refUser ? (refUser.position || refUser.role || 'Other') : 'Other',
                rawStatus: rawStatus || 'Pending',
                statusBucket: classifyDeliveryStatus(rawStatus),
                deliveredDate: p.deliveredDate ? new Date(p.deliveredDate).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : '-',
                createdAt: p.createdAt ? new Date(p.createdAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : '-',
                foId: '',
                foName: refUser ? refUser.name : 'Unknown',
                foUserId: refUser ? (refUser.userId || refKey) : refKey,
                foSuspended: refUser ? Boolean(refUser.isSuspended) : false,
                blockOfficerId: blockOfficer ? String(blockOfficer._id) : '',
                blockOfficerName: blockOfficer ? blockOfficer.name : '',
                blockOfficerUserId: blockOfficer ? String(blockOfficer.userId || '') : '',
                districtOfficerId: districtOfficer ? String(districtOfficer._id) : '',
                districtOfficerName: districtOfficer ? districtOfficer.name : '',
                districtOfficerUserId: districtOfficer ? String(districtOfficer.userId || '') : '',
                stateHeadId: stateHead ? String(stateHead._id) : '',
                stateHeadName: stateHead ? stateHead.name : '',
                stateHeadUserId: stateHead ? String(stateHead.userId || '') : ''
            };
        });

        res.render('adminSingleOrdersStatus', {
            user,
            page: 'Single Orders Status',
            stateHeads,
            districtOfficers,
            blockOfficers,
            fieldOfficers,
            patientsData,
            nonFieldPatientsData
        });
    } catch (error) {
        console.error('Error loading single orders status:', error);
        res.status(500).send('Error loading Single Orders Status');
    }
});

module.exports = router;