/**
 * حماية القبول — إشعار عند قبول طلب دخول عضو
 * مُصلَح: أُزيل الفحص الصارم على حالة الـ WebSocket
 */

const { safeSend } = require('../lib/safeSend');
const { formatJoinBlock } = require('./botDetector');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// joinResults: نتايج فحص الدخول من كاشف البوتات — تنضاف لرسالة القبول إذا الإعلان مفعّل
async function handleApprove(sock, update, joinResults = []) {
    try {
        const { id, participants, action, author } = update;
        if (!id || !id.endsWith('@g.us')) return;
        if (action !== 'add' || !author) return;

        const time = new Date().toLocaleString('ar-SA', {
            timeZone: 'Asia/Riyadh',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });

        const authorJid = typeof author === 'string' ? author : (author.id || author.toString());
        const authorNum = authorJid.split('@')[0];

        for (const participant of participants) {
            const participantJid = typeof participant === 'string' ? participant : (participant.id || participant.toString());
            const participantNum = participantJid.split('@')[0];

            const check = (joinResults || []).find(r => r.jid === participantJid || r.digits === participantNum);
            const checkBlock = check ? `\n\n${formatJoinBlock(check)}` : '';

            const msg =
                `✅ *إشعار قبول طلب دخول*\n\n` +
                `👤 *العضو الجديد:* @${participantNum}\n` +
                `🔑 *قبله:* @${authorNum}\n` +
                `⏰ *الوقت:* ${time}` +
                checkBlock;

            try {
                await safeSend(sock, id, {
                    text: msg,
                    mentions: [participantJid, authorJid]
                });
                // تأخير بسيط بين كل رسالة لو قُبل أكثر من شخص معاً
                if (participants.length > 1) await delay(1000);
            } catch (sendError) {
                console.error('❌ فشل إرسال رسالة القبول:', sendError.message);
            }
        }
    } catch (e) {
        console.error('[antiApprove] خطأ:', e);
    }
}

module.exports = { handleApprove };
