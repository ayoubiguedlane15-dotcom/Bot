/**
 * حماية الروابط
 * - يحذف الروابط + رسالة تحذير
 * - لا يرسل تحذير مكرر لنفس العضو بسرعة
 */
const { isElite, getGroupSetting, setGroupSetting } = require('../lib/db');
const { safeSend } = require('../lib/safeSend');

const LINK_REGEX = /https?:\/\/[^\s]+|www\.[^\s]+|[a-zA-Z0-9-]+\.(com|org|net|io|ly|me|app|xyz|club|online|site|tech|space|today|link|cloud|live|store|web|pro|work|guru|info|biz|co|tv|us|uk|ae|sa|eg)(\/|$|\s)/i;

const userWarningCooldown = new Map();

// كاش بيانات الجروب (إشراف + announce) لتقليل استدعاءات groupMetadata
const groupMetaCache = {}; // { chatId: { admins: Set, announce: bool, _ts: number } }
const GROUP_CACHE_TTL = 60000;

async function getGroupMeta(sock, chatId) {
    const now = Date.now();
    if (!groupMetaCache[chatId] || now - groupMetaCache[chatId]._ts > GROUP_CACHE_TTL) {
        try {
            const meta = await sock.groupMetadata(chatId);
            const admins = new Set(
                meta.participants
                    .filter(p => p.admin === 'admin' || p.admin === 'superadmin')
                    .map(p => p.id)
            );
            groupMetaCache[chatId] = { admins, announce: meta.announce === true, _ts: now };
        } catch (e) {
            return null;
        }
    }
    return groupMetaCache[chatId];
}

async function handleLinkDetection(sock, chatId, senderId, message, text) {
    if (!chatId.endsWith('@g.us')) return false;
    if (isElite(senderId)) return false;

    const config = getGroupSetting('antiLink', chatId);
    if (!config || !config.enabled) return false;
    if (!LINK_REGEX.test(text)) return false;

    const meta = await getGroupMeta(sock, chatId);
    if (!meta) return false;
    if (meta.announce) return false; // جروب مقفل
    if (meta.admins.has(senderId)) return false; // مشرف

    try {
        await safeSend(sock, chatId, { delete: message.key }, { skipFloodGuard: true, silent: true });
        console.log(`[AntiLink] ✅ حذف رابط من ${senderId.split('@')[0]}`);
    } catch (e) {}

    // لا رسالة تحذير - حذف فقط للسرعة القصوى

    return true;
}

async function handleAntiLinkCommand(sock, chatId, message, args) {
    const isOn = args === 'on' || args === 'شغل' || args === 'تفعيل';
    const isOff = args === 'off' || args === 'طفي' || args === 'تعطيل';

    if (!args || (!isOn && !isOff)) {
        const config = getGroupSetting('antiLink', chatId) || { enabled: false };
        const status = config.enabled ? '🟢 مفعل' : '🔴 معطل';
        await safeSend(sock, chatId, {
            text: `*🛡️ حماية الروابط*\n\n📊 الحالة: ${status}\n\n◈ .رابط شغل - تفعيل\n◈ .رابط طفي - إيقاف\n\n⚠️ تحذير واحد كل 5 ثواني لكل عضو.`,
            ...{ quoted: message }
        });
        return;
    }

    const config = getGroupSetting('antiLink', chatId) || { enabled: false };
    if (isOn) {
        config.enabled = true;
        setGroupSetting('antiLink', chatId, config);
        await safeSend(sock, chatId, { text: '✅ تم تفعيل حماية الروابط' }, { quoted: message });
    } else if (isOff) {
        config.enabled = false;
        setGroupSetting('antiLink', chatId, config);
        await safeSend(sock, chatId, { text: '❌ تم إيقاف حماية الروابط' }, { quoted: message });
    }
}

module.exports = { handleLinkDetection, handleAntiLinkCommand };
