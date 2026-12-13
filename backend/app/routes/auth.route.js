const express = require('express');
const router = express.Router();
const authController = require('../controllers/auth.controller');
const { verifyToken, adminOnly } = require('../middlewares/auth.middleware');
const { timingSafeEqual } = require('node:crypto');

router.post('/profile-sync', async (req, res) => {
    const secret = process.env.TTS_PROFILE_SYNC_SECRET;
    if (!secret || secret.length < 32) return res.sendStatus(404);
    const supplied = Buffer.from(req.get('Authorization') || '');
    const expected = Buffer.from('Bearer ' + secret);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return res.sendStatus(401);
    const id = req.body?.id;
    if (typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) return res.sendStatus(400);
    try {
        await require('../services/identity.service').syncById(id);
        return res.sendStatus(204);
    } catch (error) {
        return res.sendStatus(error.status === 409 || error.code === 11000 ? 409 : 503);
    }
});

router.get('/me', verifyToken, authController.me);
router.patch('/me',verifyToken,authController.updateProfile);

router.get('/users', verifyToken, adminOnly, authController.getAllUsers);
router.put('/users/:id/status', verifyToken, adminOnly, authController.updateUserStatus);
router.put('/users/:id/role', verifyToken, adminOnly, authController.updateUserRole);
router.put('/users/:id/account-class', verifyToken, adminOnly, authController.updateAccountClass);

module.exports = router;
