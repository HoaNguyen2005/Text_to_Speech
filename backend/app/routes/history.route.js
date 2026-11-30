const express = require('express');
const router = express.Router();
const historyController = require('../controllers/history.controller');
const { verifyToken } = require('../middlewares/auth.middleware');

router.get('/', verifyToken, historyController.getHistory);
router.get('/:id/audio', verifyToken, historyController.getAudio);
router.get('/:id/subtitles',verifyToken,historyController.getSubtitles);
router.delete('/:id', verifyToken, historyController.deleteHistory);

module.exports = router;
