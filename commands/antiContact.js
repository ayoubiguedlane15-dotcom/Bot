/**
 * حماية جهات الاتصال (نسخة سريعة جداً ⚡)
 * - يحذف الرسائل فقط بدون طرد أو إرسال رسائل (للسرعة القصوى)
 */
const { isElite, getGroupSetting, setGroupSetting } = require('../lib/db');
const { getContentType } = require('baileys');
const { safeGroupAction } = require('../lib/safeGroupAction');
const { safeSend } = require('../lib/safeSend');

const groupMetaCache = {};
const GROUP_CACHE_TTL = 60000;
const processingUsers = new Set();

const sleep = ms => new Promise(r => setTimeout(r, ms));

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
            groupMetaCache[chatId] = { admins, _ts: now };
        } catch (e) { return null; }
    }
    return groupMetaCache[chatId];
}

function isContactMessage(message) {
    const msg = message.message;
    if (!msg) return false;
    const msgType = getContentType(msg);
    if (msgType === 'contactMessage' || msgType === 'contactsArrayMessage') return true;
    if (msg.contactMessage || msg.contactsArrayMessage) return true;
    return false;
}

// دالة مساعدة سريعة لحذف الرسائل
async function deleteUserMessages(sock, chatId, normalSender) {
    const store = require('../lib/lightweight_store');
    const allMsgs = store.messages[chatId] || [];
    const toDelete = allMsgs.filter(m => {
        const mSender = m.key?.participant || m.key?.remoteJid;
        const mNormal = mSender?.includes(':') ? mSender.split(':')[0] + '@s.whatsapp.net' : mSender;
        // نحذف فقط رسائل جهات الاتصال من هذا المستخدم، ونسيب رسائله العادية
        return mNormal === normalSender && !m.key?.fromMe && isContactMessage(m);
    });

    if (toDelete.length > 0) {
        await Promise.all(toDelete.map(m =>
            sock.sendMessage(chatId, { delete: m.key }).catch(() => {})
        ));
        console.log(`[AntiContact] 🗑️ تم حذف ${toDelete.length} رسالة جهة اتصال`);
        return true;
    }
    return false;
}

async function handleContactDetection(sock, chatId, senderId, message) {
    if (!chatId.endsWith('@g.us')) return false;
    if (isElite(senderId)) return false;

    const config = getGroupSetting('antiContact', chatId);
    if (!config || !config.enabled) return false;

    if (!isContactMessage(message)) return false;

    const meta = await getGroupMeta(sock, chatId);
    if (!meta) return false;
    if (meta.admins.has(senderId)) return false;

    const key = `${chatId}:${senderId}`;
    if (processingUsers.has(key)) return true; 
    processingUsers.add(key);

    try {
        const normalSender = senderId.includes(':') ? senderId.split(':')[0] + '@s.whatsapp.net' : senderId;

        // ⏱️ نسخة قوية جداً (تحذف حتى 20 جهة بسرعة عالية)
        // حذف فوري + 10 متابعات خاطفة (إجمالي ~700ms)

        // 1. حذف فوري للرسالة الحالية
        await deleteUserMessages(sock, chatId, normalSender);

        // 2. إغلاق الجروب + حذف باقي الدفعة بنفس الوقت (تقريباً)
        await Promise.all([
            safeGroupAction(() => sock.groupSettingUpdate(chatId, 'announcement'), 'قفل تلقائي - سبام جهات اتصال'),
            (async () => {
                for (let i = 0; i < 10; i++) {
                    await sleep(70);
                    await deleteUserMessages(sock, chatId, normalSender);
                }
            })()
        ]);

        console.log(`[AntiContact] ✅ تم الحذف + إغلاق الجروب بنفس الوقت`);

    } catch (error) {
        console.error('[AntiContact] Error:', error);
    } finally {
        setTimeout(() => processingUsers.delete(key), 3000);
    }

    return true;
}

async function handleAntiContactCommand(sock, chatId, message, args) {
    const isOn = args === 'on' || args === 'شغل' || args === 'تفعيل';
    const isOff = args === 'off' || args === 'طفي' || args === 'تعطيل';

    // مفعّلة افتراضياً لأي قروب ما سوى تعطيل صريح لها
    if (!args || (!isOn && !isOff)) {
        const config = getGroupSetting('antiContact', chatId);
        const enabled = config ? config.enabled !== false : true;
        const status = enabled ? '🟢 مفعل (افتراضي)' : '🔴 معطل';
        await safeSend(sock, chatId, {
            text: `*🛡️ حماية جهات الاتصال*\n\n📊 الحالة: ${status}\n\n◈ .جهة شغل - تفعيل\n◈ .جهة طفي - إيقاف\n\n⚠️ مفعّلة تلقائياً بكل قروب. يتم حذف رسالة أي عضو يرسل جهة اتصال فوراً وطرده (بدون رسائل تبليغ للسرعة).`,
        }, { quoted: message });
        return;
    }

    const config = getGroupSetting('antiContact', chatId) || { enabled: true };
    if (isOn) {
        config.enabled = true;
        setGroupSetting('antiContact', chatId, config);
        await safeSend(sock, chatId, { text: '✅ تم تفعيل حماية جهات الاتصال' }, { quoted: message });
    } else if (isOff) {
        config.enabled = false;
        setGroupSetting('antiContact', chatId, config);
        await safeSend(sock, chatId, { text: '❌ تم إيقاف حماية جهات الاتصال' }, { quoted: message });
    }
}

module.exports = { handleContactDetection, handleAntiContactCommand };
