const { safeSend } = require('../lib/safeSend');
const { sendToOps } = require('../lib/opsLogs');

// أكثر من رقم (جلسة) بنفس القروب يستقبلون نفس الحدث — نعالجه مرة وحدة بس (نافذة قصيرة لأنهم يوصلون شبه متزامنين)
const _recentAdminEvents = new Map();
const ADMIN_EVENT_DEDUPE_MS = 8000;
function _isDuplicateAdminEvent(id, action, participants, author) {
    const now = Date.now();
    for (const [k, t] of _recentAdminEvents) if (now - t > ADMIN_EVENT_DEDUPE_MS) _recentAdminEvents.delete(k);
    const ids = participants.map(p => (typeof p === 'string' ? p : p.id)).sort().join(',');
    const fp = `${id}|${action}|${ids}|${author ? (typeof author === 'string' ? author : author.id) : ''}`;
    if (_recentAdminEvents.has(fp)) return true;
    _recentAdminEvents.set(fp, now);
    return false;
}

// logsSock: السوكت اللي يُفضَّل الإرسال منه لمركز العمليات (الأساسي)، وإذا ما نفع نجرب باقي الأرقام تلقائياً
async function handleAdminChange(sock, update, logsGroupId = null, logsSock = null) {
    try {
        const { id, participants, action, author } = update;
        if (!id.endsWith('@g.us') || (action !== 'promote' && action !== 'demote')) return;
        if (_isDuplicateAdminEvent(id, action, participants, author)) return;

        const time = new Date().toLocaleString('ar-SA', { timeZone: 'Asia/Riyadh' });

        // جيب اسم المجموعة (للإشعار في مركز العمليات)
        let groupName = id;
        try {
            const meta = await sock.groupMetadata(id);
            groupName = meta.subject || id;
        } catch (_) {}

        for (const participant of participants) {
            const pJid = typeof participant === 'string' ? participant : participant.id;
            const pNum = pJid.split('@')[0];
            const aJid = author ? (typeof author === 'string' ? author : author.id) : null;
            const aNum = aJid ? aJid.split('@')[0] : 'غير معروف';
            const mentions = [pJid, aJid].filter(Boolean);

            const emoji = action === 'promote' ? '🛡️' : '🔻';
            const actionText = action === 'promote' ? 'رفع إشراف' : 'سحب إشراف';
            const msg = `${emoji} *${actionText}*\n\n👤 العضو: @${pNum}\n🔧 بواسطة: @${aNum}\n⏰ الوقت: ${time}`;

            // يرسل دايماً في الجروب الأساسي
            await safeSend(sock, id, { text: msg, mentions });

            // يرسل لمركز العمليات عند رفع أو سحب الإشراف
            if (logsGroupId && logsGroupId !== id) {
                const logsEmoji = action === 'promote' ? '🛡️' : '🔻';
                const logsText = action === 'promote' ? 'رفع إشراف' : 'سحب إشراف';
                const logsMsg = `${logsEmoji} *${logsText}*\n\n📌 المجموعة: ${groupName}\n👤 العضو: @${pNum}\n🔧 بواسطة: @${aNum}\n⏰ الوقت: ${time}`;
                // من أي رقم عضو بقروب المركز (مو بالضرورة الرقم اللي شاف الحدث)
                await sendToOps({ logsGroupId, content: { text: logsMsg, mentions }, preferredSock: logsSock || sock });
            }
        }
    } catch (e) { console.error(e); }
}

module.exports = { handleAdminChange };
