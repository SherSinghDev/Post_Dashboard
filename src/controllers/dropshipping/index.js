const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const Users = require('../../modals/users');
const DropshippingApplication = require('../../modals/dropshippingApplication');
const DropshippingCounter = require('../../modals/dropshippingCounter');
const AdminNote = require('../../modals/adminNote');

const DROPSHIPPING_USERS_SEED = [
    { index: 1, userId: 'DS-1', name: 'Dropshipping Admin 1', email: 'dropshipping1@bsrf.com' },
    { index: 2, userId: 'DS-2', name: 'Dropshipping Admin 2', email: 'dropshipping2@bsrf.com' },
    { index: 3, userId: 'DS-3', name: 'Dropshipping Admin 3', email: 'dropshipping3@bsrf.com' },
    { index: 4, userId: 'DS-4', name: 'Dropshipping Admin 4', email: 'dropshipping4@bsrf.com' }
];

let seedPromise = null;
async function ensureDropshippingUsers() {
    if (seedPromise) return seedPromise;
    seedPromise = (async () => {
        try {
            const defaultPassword = process.env.DROPSHIPPING_DEFAULT_PASSWORD || 'Dropship@123';
            const hashedPassword = await bcrypt.hash(defaultPassword, 10);

            for (const cfg of DROPSHIPPING_USERS_SEED) {
                const existing = await Users.findOne({ email: cfg.email });
                if (!existing) {
                    await Users.create({
                        name: cfg.name,
                        email: cfg.email,
                        password: hashedPassword,
                        role: 'dropshipping_admin',
                        userId: cfg.userId,
                        assignedForm: String(cfg.index),
                        mobile: '9999999999'
                    });
                }
            }
        } catch (err) {
            console.error('Error seeding dropshipping admin users:', err);
            seedPromise = null;
        }
    })();
    return seedPromise;
}

function getDropshippingUserIndex(user) {
    if (!user) return null;
    const fromForm = Number(user.assignedForm);
    if (fromForm >= 1 && fromForm <= 4) return fromForm;
    const idMatch = String(user.userId || '').match(/DS-(\d+)/i);
    if (idMatch) {
        const n = Number(idMatch[1]);
        if (n >= 1 && n <= 4) return n;
    }
    const emailMatch = String(user.email || '').match(/dropshipping(\d+)@/i);
    if (emailMatch) {
        const n = Number(emailMatch[1]);
        if (n >= 1 && n <= 4) return n;
    }
    return null;
}

// Public Dropshipping Business Form
router.get('/', (req, res) => {
    res.render('dropshipping/form');
});

router.get('/form', (req, res) => {
    res.render('dropshipping/form');
});

// Submit Dropshipping Business Form (Round-Robin across 4 users)
router.post('/submit', async (req, res) => {
    try {
        await ensureDropshippingUsers();

        const {
            fullName,
            whatsappNumber,
            emergencyContact,
            gmailId,
            state,
            district,
            cityOrVillage,
            pinCode
        } = req.body;

        if (!fullName || !whatsappNumber || !emergencyContact || !gmailId || !state || !district || !cityOrVillage || !pinCode) {
            return res.status(400).json({
                success: false,
                message: 'All fields are required.'
            });
        }

        const cleanWhatsapp = String(whatsappNumber).replace(/\D/g, '');
        const cleanEmergency = String(emergencyContact).replace(/\D/g, '');
        const cleanPin = String(pinCode).replace(/\D/g, '');

        if (cleanWhatsapp.length !== 10) {
            return res.status(400).json({
                success: false,
                message: 'Please enter a valid 10-digit WhatsApp mobile number.'
            });
        }
        if (cleanEmergency.length !== 10) {
            return res.status(400).json({
                success: false,
                message: 'Please enter a valid 10-digit emergency contact number.'
            });
        }
        if (cleanPin.length !== 6) {
            return res.status(400).json({
                success: false,
                message: 'Please enter a valid 6-digit Pin Code.'
            });
        }

        // Atomic Round-Robin counter across 4 dropshipping admin users
        const counter = await DropshippingCounter.findOneAndUpdate(
            { _id: 'dropshipping_round_robin' },
            { $inc: { seq: 1 } },
            { new: true, upsert: true }
        );
        const assignedUserIndex = ((counter.seq - 1) % 4) + 1;

        const assignedUser = await Users.findOne({
            role: 'dropshipping_admin',
            $or: [
                { userId: `DS-${assignedUserIndex}` },
                { email: `dropshipping${assignedUserIndex}@bsrf.com` }
            ]
        });

        const doc = await DropshippingApplication.create({
            fullName: String(fullName).trim(),
            whatsappNumber: cleanWhatsapp,
            emergencyContact: cleanEmergency,
            gmailId: String(gmailId).trim().toLowerCase(),
            state: String(state).trim(),
            district: String(district).trim(),
            cityOrVillage: String(cityOrVillage).trim(),
            pinCode: cleanPin,
            assignedUserIndex,
            assignedTo: assignedUser ? assignedUser._id : null,
            assignedEmail: assignedUser ? assignedUser.email : `dropshipping${assignedUserIndex}@bsrf.com`
        });

        return res.json({
            success: true,
            message: 'Your Dropshipping Business Form has been submitted successfully!',
            data: {
                id: doc._id,
                assignedUserIndex
            }
        });
    } catch (error) {
        console.error('Dropshipping submit error:', error);
        return res.status(500).json({
            success: false,
            message: 'Server error while submitting the form.'
        });
    }
});

// Dedicated Login Page for Dropshipping Admins
router.get('/login', async (req, res) => {
    await ensureDropshippingUsers();
    if (req.session.userId) {
        const user = await Users.findOne({ _id: req.session.userId });
        if (user && (user.role === 'dropshipping_admin' || user.role === 'Admin')) {
            return res.redirect('/dropshipping/dashboard');
        }
    }
    res.render('dropshipping/login');
});

router.post('/login', async (req, res) => {
    try {
        await ensureDropshippingUsers();
        const email = String(req.body.email || '').trim().toLowerCase();
        const password = String(req.body.password || '');

        const user = await Users.findOne({ email });
        if (!user) {
            return res.json({ login: false, message: 'Invalid email or password.' });
        }

        if (user.role !== 'dropshipping_admin' && user.role !== 'Admin') {
            return res.json({ login: false, message: 'Access denied. Dropshipping login only.' });
        }

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return res.json({ login: false, message: 'Invalid email or password.' });
        }

        req.session.userId = user._id;
        user.lastLogin = Date.now();
        await user.save();

        return res.json({
            login: true,
            message: 'Login successful!',
            redirect: '/dropshipping/dashboard'
        });
    } catch (error) {
        console.error('Dropshipping login error:', error);
        return res.status(500).json({ login: false, message: 'Server error during login.' });
    }
});

// Dropshipping Dashboard (Each of the 4 users sees their own Round-Robin assigned data; Admin sees all)
router.get('/dashboard', async (req, res) => {
    if (!req.session.userId) {
        return res.redirect('/dropshipping/login');
    }

    try {
        await ensureDropshippingUsers();
        const user = await Users.findOne({ _id: req.session.userId });
        if (!user || (user.role !== 'dropshipping_admin' && user.role !== 'Admin')) {
            return res.redirect('/dropshipping/login');
        }

        const query = {};
        const selectedUserFilter = req.query.user || 'all';
        const selectedStatusFilter = req.query.status || 'all';

        if (user.role === 'dropshipping_admin') {
            const userIdx = getDropshippingUserIndex(user);
            query.$or = [
                { assignedTo: user._id },
                ...(userIdx >= 1 && userIdx <= 4 ? [{ assignedUserIndex: userIdx }] : [])
            ];
        } else if (selectedUserFilter !== 'all') {
            const idx = Number(selectedUserFilter);
            if (idx >= 1 && idx <= 4) {
                query.assignedUserIndex = idx;
            }
        }

        if (selectedStatusFilter !== 'all') {
            query.status = selectedStatusFilter;
        }

        const applications = await DropshippingApplication.find(query).sort({ createdAt: -1 });

        // Summary counts (scoped to the logged-in dropshipping user, or all for Admin)
        const scopedUserIdx = getDropshippingUserIndex(user);
        const baseScope = user.role === 'dropshipping_admin'
            ? {
                $or: [
                    { assignedTo: user._id },
                    ...(scopedUserIdx >= 1 && scopedUserIdx <= 4
                        ? [{ assignedUserIndex: scopedUserIdx }]
                        : [])
                ]
            }
            : {};

        const allScoped = await DropshippingApplication.find(baseScope).select('status assignedUserIndex');
        const stats = {
            total: allScoped.length,
            pending: allScoped.filter(a => a.status === 'Pending').length,
            contacted: allScoped.filter(a => a.status === 'Contacted').length,
            approved: allScoped.filter(a => a.status === 'Approved').length,
            rejected: allScoped.filter(a => a.status === 'Rejected').length,
            perUser: [1, 2, 3, 4].map(i => ({
                index: i,
                count: allScoped.filter(a => a.assignedUserIndex === i).length
            }))
        };

        res.render('dropshipping/dashboard', {
            user,
            applications,
            stats,
            selectedUserFilter,
            selectedStatusFilter,
            page: 'Dropshipping Business'
        });
    } catch (error) {
        console.error('Dropshipping dashboard error:', error);
        return res.redirect('/dropshipping/login');
    }
});

// Update Application Status & Notes
router.put('/status/:id', async (req, res) => {
    if (!req.session.userId) {
        return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    try {
        const user = await Users.findOne({ _id: req.session.userId });
        if (!user || (user.role !== 'dropshipping_admin' && user.role !== 'Admin')) {
            return res.status(403).json({ success: false, message: 'Forbidden' });
        }

        const { status, notes } = req.body;
        const allowedStatuses = ['Pending', 'Contacted', 'Approved', 'Rejected'];
        if (status && !allowedStatuses.includes(status)) {
            return res.status(400).json({ success: false, message: 'Invalid status' });
        }

        const filter = { _id: req.params.id };
        if (user.role === 'dropshipping_admin') {
            const userIdx = getDropshippingUserIndex(user);
            filter.$or = [
                { assignedTo: user._id },
                ...(userIdx >= 1 && userIdx <= 4 ? [{ assignedUserIndex: userIdx }] : [])
            ];
        }

        const updateFields = {};
        if (status) updateFields.status = status;
        if (typeof notes === 'string') updateFields.notes = notes.trim();

        const updated = await DropshippingApplication.findOneAndUpdate(
            filter,
            { $set: updateFields },
            { new: true }
        );

        if (!updated) {
            return res.status(404).json({ success: false, message: 'Application not found' });
        }

        return res.json({ success: true, data: updated });
    } catch (error) {
        console.error('Dropshipping status update error:', error);
        return res.status(500).json({ success: false, message: 'Failed to update status' });
    }
});

// Delete Application (Admin only)
router.delete('/:id', async (req, res) => {
    if (!req.session.userId) {
        return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    try {
        const user = await Users.findOne({ _id: req.session.userId });
        if (!user || user.role !== 'Admin') {
            return res.status(403).json({ success: false, message: 'Only Admin can delete entries.' });
        }

        await DropshippingApplication.findByIdAndDelete(req.params.id);
        return res.json({ success: true });
    } catch (error) {
        console.error('Dropshipping delete error:', error);
        return res.status(500).json({ success: false, message: 'Failed to delete entry' });
    }
});

router.get('/notes', async (req, res) => {
    if (!req.session.userId) return res.redirect('/dropshipping/login');
    try {
        const user = await Users.findOne({ _id: req.session.userId });
        if (!user || (user.role !== 'dropshipping_admin' && user.role !== 'Admin')) {
            return res.redirect('/dropshipping/login');
        }
        const query = { panel: 'dropshipping' };
        if (user.role === 'dropshipping_admin') {
            query.createdBy = user._id;
        }
        const notesList = await AdminNote.find(query).sort({ createdAt: -1 }).lean();
        res.render('notes', {
            user,
            panel: 'dropshipping',
            baseUrl: '/dropshipping/notes',
            notesList,
            page: 'Dropshipping Notes'
        });
    } catch (err) {
        console.error('Error loading dropshipping notes:', err);
        res.status(500).send('Error loading notes');
    }
});

router.post('/notes', async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ success: false, message: 'Unauthorized' });
    try {
        const user = await Users.findOne({ _id: req.session.userId });
        if (!user || (user.role !== 'dropshipping_admin' && user.role !== 'Admin')) {
            return res.status(403).json({ success: false, message: 'Forbidden' });
        }
        const { name, mobile, notes } = req.body;
        if (!mobile || !notes) {
            return res.status(400).json({ success: false, message: 'Mobile and Notes are required.' });
        }
        const doc = await AdminNote.create({
            panel: 'dropshipping',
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

router.put('/notes/:id/status', async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ success: false, message: 'Unauthorized' });
    try {
        const user = await Users.findOne({ _id: req.session.userId });
        if (!user || (user.role !== 'dropshipping_admin' && user.role !== 'Admin')) {
            return res.status(403).json({ success: false, message: 'Forbidden' });
        }
        const { status } = req.body;
        if (!['Pending', 'Interested', 'Not Interested', 'Done'].includes(status)) {
            return res.status(400).json({ success: false, message: 'Invalid status' });
        }
        const filter = { _id: req.params.id, panel: 'dropshipping' };
        if (user.role === 'dropshipping_admin') {
            filter.createdBy = user._id;
        }
        await AdminNote.findOneAndUpdate(filter, { $set: { status } });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

router.delete('/notes/:id', async (req, res) => {
    if (!req.session.userId) return res.status(401).json({ success: false, message: 'Unauthorized' });
    try {
        const user = await Users.findOne({ _id: req.session.userId });
        if (!user || (user.role !== 'dropshipping_admin' && user.role !== 'Admin')) {
            return res.status(403).json({ success: false, message: 'Forbidden' });
        }
        const filter = { _id: req.params.id, panel: 'dropshipping' };
        if (user.role === 'dropshipping_admin') {
            filter.createdBy = user._id;
        }
        await AdminNote.findOneAndDelete(filter);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

module.exports = router;
module.exports.ensureDropshippingUsers = ensureDropshippingUsers;
