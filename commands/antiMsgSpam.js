/**
 * حماية سبام الرسائل
 * إذا أرسل شخص 6 رسائل في 5 ثواني أو أقل يُطرد ويحذف كل رسائل السبام
 */
const { isElite, isIgnored, getGroupSetting } = require('../lib/db');
const { safeGroupAction } = require('../lib/safeGroupAction');
const { safeSend } = require('../lib/safeSend');
const { getCachedGroupMeta } = require('../lib/groupMetaCache');

const msgTracker = {};

const MSG_LIMIT = 6;
const MSG_WINDOW = 5000;

// تنظيف الـ tracker كل 5 دقائق
setInterval(() => {
    let cleaned = 0;
    for (const groupId in msgTracker) {
        for (const userId in msgTracker[groupId]) {
            const now = Date.now();
            msgTracker[groupId][userId] = msgTracker[groupId][userId].filter(
                item => now - item.time < 60000
            );
            if (msgTracker[groupId][userId].length === 0) {
                delete msgTracker[groupId][userId];
                cleaned++;
            }
        }
        if (Object.keys(msgTracker[groupId]).length === 0) {
            delete msgTracker[groupId];
        }
    }
    if (cleaned > 0) console.log(`🧹 تم تنظيف msgTracker (حذف ${cleaned} إدخال)`);
}, 5 * 60 * 1000);

async function isAdminCached(sock, chatId, senderId) {
    try {
        const meta = await getCachedGroupMeta(sock, chatId);
        const info = meta?.participants?.find(p => p.id === senderId);
        return info?.admin === 'admin' || info?.admin === 'superadmin';
    } catch (e) { return false; }
}

async function checkMsgSpam(sock, chatId, senderId, message) {
    if (message.message?.protocolMessage) return false;
    if (message.key.fromMe) return false;
    if (!chatId.endsWith('@g.us')) return false;
    const config = getGroupSetting('antiMsgSpam', chatId);
    if (!config || !config.enabled) return false; // مطفية افتراضياً — تُفعّل بأمر .سبام شغل
    if (isElite(senderId)) return false;
    if (isIgnored(senderId)) return false;
    if (await isAdminCached(sock, chatId, senderId)) return false;

    // تجاهل الرسائل القديمة (أكثر من 10 ثواني)
    const msgTime = message.messageTimestamp
        ? (typeof message.messageTimestamp === 'object'
            ? message.messageTimestamp.low * 1000
            : message.messageTimestamp * 1000)
        : null;
    if (msgTime && Date.now() - msgTime > 10000) return false;

    const now = Date.now();

    if (!msgTracker[chatId]) msgTracker[chatId] = {};
    if (!msgTracker[chatId][senderId]) msgTracker[chatId][senderId] = [];

    // خزن الوقت + مفتاح الرسالة
    msgTracker[chatId][senderId].push({ time: now, key: message.key });

    msgTracker[chatId][senderId] = msgTracker[chatId][senderId].filter(
        item => now - item.time <= MSG_WINDOW
    );

    const count = msgTracker[chatId][senderId].length;

    if (count >= MSG_LIMIT) {
        // حذف كل رسائل السبام
        const msgsToDelete = [...msgTracker[chatId][senderId]];
        delete msgTracker[chatId][senderId];

        for (const item of msgsToDelete) {
            try { await safeSend(sock, chatId, { delete: item.key }, { skipFloodGuard: true, silent: true }); } catch (e) {}
        }

        // بعد الحذف: 3 ثواني فترة مراقبة، وبعدها طرد العضو (نفس نمط antiLink)
        setTimeout(async () => {
            try {
                await safeGroupAction(() => sock.groupParticipantsUpdate(chatId, [senderId], 'remove'), 'طرد سبام رسائل');
                console.log(`[MsgSpam] ✅ تم طرد ${senderId.split('@')[0]}`);
            } catch (e) {
                console.error('Anti msg spam kick error:', e.message);
            }
        }, 3000);
        return true;
    }
    return false;
}

module.exports = { checkMsgSpam };
