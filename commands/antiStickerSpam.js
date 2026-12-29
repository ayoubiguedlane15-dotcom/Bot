/**
 * حماية سبام الملصقات
 * إذا أرسل شخص 6 ملصقات في أقل من 8 ثواني يُطرد
 * ويحذف جميع ملصقات السبام
 */
const { isElite, isIgnored, getGroupSetting } = require('../lib/db');
const { safeGroupAction } = require('../lib/safeGroupAction');
const { safeSend } = require('../lib/safeSend');

// تتبع الملصقات: { groupId: { userId: [{ key, time }] } }
const stickerTracker = {};

const STICKER_LIMIT = 6;
const STICKER_WINDOW = 8000; // 8 ثواني بالمليثانية

// تنظيف الـ tracker كل 5 دقائق — بدون هذا كانت إدخالات المستخدمين اللي
// أرسلوا ملصقات قليلة (بدون تجاوز الحد) تبقى بالذاكرة للأبد وتتراكم مع الوقت
setInterval(() => {
    let cleaned = 0;
    const now = Date.now();
    for (const groupId in stickerTracker) {
        for (const userId in stickerTracker[groupId]) {
            stickerTracker[groupId][userId] = stickerTracker[groupId][userId].filter(
                item => now - item.time < 60000
            );
            if (stickerTracker[groupId][userId].length === 0) {
                delete stickerTracker[groupId][userId];
                cleaned++;
            }
        }
        if (Object.keys(stickerTracker[groupId]).length === 0) {
            delete stickerTracker[groupId];
        }
    }
    if (cleaned > 0) console.log(`🧹 تم تنظيف stickerTracker (حذف ${cleaned} إدخال)`);
}, 5 * 60 * 1000);

async function checkStickerSpam(sock, chatId, senderId, message) {
    // ✅ تجاهل رسائل الحذف ورسائل البوت نفسه
    if (message.message?.protocolMessage) return false;
    if (message.key.fromMe) return false;
    if (!chatId.endsWith('@g.us')) return false;
    const config = getGroupSetting('antiStickerSpam', chatId);
    if (!config || !config.enabled) return false; // مطفية افتراضياً — تُفعّل بأمر .سبام_ملصقات شغل
    if (isElite(senderId)) return false;
    if (isIgnored(senderId)) return false;

    // تجاهل الرسائل القديمة (أكثر من 10 ثواني)
    const msgTime = message.messageTimestamp
        ? (typeof message.messageTimestamp === 'object'
            ? message.messageTimestamp.low * 1000
            : message.messageTimestamp * 1000)
        : null;
    if (msgTime && Date.now() - msgTime > 10000) return false;

    // التأكد أن الرسالة ملصق
    const isSticker = !!message.message?.stickerMessage;
    if (!isSticker) return false;

    const now = Date.now();

    if (!stickerTracker[chatId]) stickerTracker[chatId] = {};
    if (!stickerTracker[chatId][senderId]) stickerTracker[chatId][senderId] = [];

    // خزن مفتاح الملصق مع الوقت
    stickerTracker[chatId][senderId].push({
        key: message.key,
        time: now
    });

    // احذف الملصقات القديمة خارج النافذة الزمنية
    stickerTracker[chatId][senderId] = stickerTracker[chatId][senderId].filter(
        item => now - item.time <= STICKER_WINDOW
    );

    if (stickerTracker[chatId][senderId].length >= STICKER_LIMIT) {
        // حذف جميع ملصقات السبام المخزنة
        const stickersToDelete = stickerTracker[chatId][senderId];
        for (const item of stickersToDelete) {
            try {
                await safeSend(sock, chatId, { delete: item.key }, { skipFloodGuard: true, silent: true });
            } catch (e) {}
        }

        // احذف التتبع
        delete stickerTracker[chatId][senderId];

        try {
            // طرد المستخدم (بدون رسالة تبليغ للسرعة)
            await safeGroupAction(() => sock.groupParticipantsUpdate(chatId, [senderId], 'remove'), 'طرد سبام ملصقات');
            console.log(`[AntiStickerSpam] ✅ تم طرد ${senderId.split('@')[0]}`);
        } catch (e) {
            console.error('Anti sticker spam kick error:', e);
        }
        return true;
    }
    return false;
}

module.exports = { checkStickerSpam };