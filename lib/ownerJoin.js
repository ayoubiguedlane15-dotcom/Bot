/**
 * 🔑 قبول طلبات دخول المؤسسين تلقائياً ورفعهم مشرف.
 * (تسجيل الأعضاء العاديين في lib/joinLog.js)
 */
const db = require('./db');

const short = (j) => String(j || '').split('@')[0].split(':')[0];

function attach(sock) {
    if (!sock || !sock.ev) return;
    sock.ev.on('group.join-request', async (ev) => {
        try {
            if (!ev || ev.action !== 'created') return;
            const who = ev.participant || ev.author;
            if (!who || !db.isOwner(who)) return;
            await sock.groupRequestParticipantsUpdate(ev.id, [who], 'approve');
            let promoted = true;
            try { await sock.groupParticipantsUpdate(ev.id, [who], 'promote'); } catch (e) { promoted = false; }
            console.log(`[OWNER-JOIN] قبلت المؤسس ${short(who)} للقروب ${ev.id}${promoted ? ' ورفعته مشرف' : ''}`);
        } catch (e) {
            console.error('[OWNER-JOIN] فشل:', e?.message || e);
        }
    });
}

module.exports = { attach };
