const GeneratedLecture = require('../models/generated_lecture.model');
const BookJob = require('../models/book_job.model');
const Voice = require('../models/voice.model');
const { standardVoices } = require('../config/book');
// Historical recordings may predate voice snapshots. Never offer retired IDs for synthesis.
const historicalNames = new Map([['standard-female', 'Hoài My'], ['standard-male', 'Nam Minh']]);
const access = require('../services/voice_access');
const storage = require('../services/storage.service');
const {isValidId}=require('../db/postgres');

function historyDownloadTitle(item) {
    return item?.book_metadata?.title
        || item?.title
        || String(item?.text || '').split(/\r?\n/)[0]?.trim().slice(0, 60)
        || 'text2speech';
}

exports.getAudio = async (req, res) => {
    try {
        const item = isValidId(req.params.id)
            ? await GeneratedLecture.findOne({ _id: req.params.id, user_id: req.user._id })
            : null;
        if (!item) return res.status(404).json({ error: 'Không tìm thấy bản âm thanh.' });
        await require('../services/audio_download.service')(res, item.audio_url, historyDownloadTitle(item));
    } catch (error) {
        if (!res.headersSent) {
            res.status(error.status || 503).json({
                error: error.status ? error.message : 'Chưa tải được tệp âm thanh. Hãy thử lại.',
            });
        }
    }
};

exports.getSubtitles=async(req,res)=>{
    try{
        const item=isValidId(req.params.id)?await GeneratedLecture.findOne({_id:req.params.id,user_id:req.user._id}):null;
        if(!item)return res.status(404).json({error:'Không tìm thấy bản âm thanh.'});
        await require('../services/subtitle_download.service')(res,item.subtitle_url,historyDownloadTitle(item));
    }catch(error){res.status(error.status||503).json({error:error.status?error.message:'Chưa tải được phụ đề. Hãy thử lại.'});}
};

exports.deleteHistory = async (req, res) => {
    try {
        const item = isValidId(req.params.id)
            ? await GeneratedLecture.findOne({ _id: req.params.id, user_id: req.user._id })
            : null;
        if (!item) return res.status(404).json({ error: 'Không tìm thấy bản âm thanh.' });

        const sharedWithBookJob = Boolean(
            item.book_job_id && await BookJob.exists({
                _id: item.book_job_id,
                user_id: req.user._id,
                delete_requested: false,
            })
        );

        const result = await GeneratedLecture.deleteMany({ _id: item._id, user_id: req.user._id });
        if (!result.deletedCount) {
            return res.status(404).json({ error: 'Không tìm thấy bản âm thanh.' });
        }

        if (!sharedWithBookJob) {
            if (item.audio_url) {
                await storage.deleteGeneratedArtifact(item.audio_url)
                    .catch((error) => console.warn('[HISTORY DELETE] audio cleanup:', error.message));
            }
            if (item.subtitle_url) {
                await storage.deleteGeneratedArtifact(item.subtitle_url)
                    .catch((error) => console.warn('[HISTORY DELETE] subtitle cleanup:', error.message));
            }
        }

        res.json({ deleted: true, id: item._id });
    } catch (error) {
        console.error('[ERROR] Lỗi khi xóa lịch sử:', error.message);
        res.status(500).json({ error: 'Chưa xóa được bản âm thanh. Hãy thử lại.' });
    }
};

// Lấy lịch sử sinh audio của người dùng hiện tại (mới nhất lên đầu)
exports.getHistory = async (req, res) => {
    try {
        const items = await GeneratedLecture.find({ user_id: req.user._id })
            .sort({ createdAt: -1 })
            .limit(100)
            .select('text voice_id style_id audio_url subtitle_url subtitle_timing speech_config createdAt title book_job_id target_minutes duration_seconds voice_mode book_metadata ai_assisted');

        const modeOf = item => item.voice_mode || item.speech_config?.voice_mode;
        const ids = [...new Set(items
            .filter(item => item.voice_id && !item.speech_config?.voice_name && modeOf(item) !== 'standard')
            .map(item => item.voice_id))];
        const voices = ids.length
            ? await Voice.find({ voice_id: { $in: ids }, ...access.filter(req.user) })
                .select('voice_id name class is_global').lean()
            : [];
        const userVoicesById = new Map(voices.map(voice => [voice.voice_id, voice]));

        // DB lưu key R2 (generated/xxx.wav) → sinh URL presigned mới mỗi lần đọc,
        // tránh link hết hạn. Giá trị URL http cũ (dữ liệu chưa migrate) giữ nguyên.
        const resolved = await Promise.all(items.map(async (item) => {
            const entry = item.toObject();
            const config = entry.speech_config;
            const mode = modeOf(entry);
            const savedVoice = config?.voice_name ? { name: config.voice_name, class: config.voice_class } : null;
            const userVoice = mode !== 'standard' ? userVoicesById.get(entry.voice_id) : null;
            const preset = mode !== 'clone' ? standardVoices.find(voice => voice.voice_id === entry.voice_id) : null;
            const userVoiceOrigin = userVoice?.is_global ? 'system' : 'user';
            const voice = savedVoice || (config?.voice_origin && config.voice_origin !== userVoiceOrigin ? null : userVoice) || preset
                || (mode === 'standard' && { name: historicalNames.get(entry.voice_id) });
            if (voice?.name) {
                entry.voice_name = voice.name;
                entry.voice_class = voice.class || 'free';
            }
            if (storage.isStorageKey(entry.audio_url)) {
                entry.audio_url = await storage.resolveUrl(entry.audio_url);
            }
            if (entry.subtitle_url) entry.subtitle_url = await storage.resolveUrl(entry.subtitle_url);
            return entry;
        }));

        res.json(resolved);
    } catch (error) {
        console.error('[ERROR] Lỗi khi tải lịch sử:', error.message);
        res.status(500).json({ error: "Lỗi khi tải lịch sử bài giảng" });
    }
};
