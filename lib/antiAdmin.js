const { safeSend } = require('../lib/safeSend');
const { safeGroupAction } = require('../lib/safeGroupAction');
const db = require('./db');

async function botAdminProtection(sock, update) {
    try {
        const { id, participants, action, author } = update;
        if (!id?.endsWith('@g.us') || action !== 'demote') return;

        const botJid = sock.user.id.split(':')[0] + '@s.whatsapp.net';
        const demotedJid = Array.isArray(participants) ? participants[0] : participants;

        if (demotedJid !== botJid) return;

        const actorJid = author || demotedJid;
        const isEliteActor = db.isElite(actorJid);

        console.log(`[PROTECTION] سحب إشراف البوت في ${id} | Actor: ${actorJid} | Elite: ${isEliteActor}`);

        // رفع البوت فوراً
        try {
            await safeGroupAction(() => sock.groupParticipantsUpdate(id, [botJid], "promote"), 'استرجاع إشراف البوت');
            console.log(`✅ رفع إشراف البوت ناجح`);
        } catch (e) {
            console.error(`❌ فشل رفع البوت:`, e.message);
        }

        // سحب إشراف الجاني إذا مو نخبة
        if (!isEliteActor && actorJid !== botJid) {
            let demoted = false;
            try {
                await safeGroupAction(() => sock.groupParticipantsUpdate(id, [actorJid], "demote"), 'سحب إشراف الجاني');
                demoted = true;
                console.log(`🚫 تم سحب إشراف الجاني`);
            } catch (e) {
                console.error(`❌ فشل سحب الجاني:`, e.message);
            }

            // نبلّغ عن المحاولة دايماً — حتى لو ما قدرنا نسحب إشراف الجاني فعلياً
            // (البوت مو مشرف حالياً)، الكشف يضل شغال بدون ما يتوقف على نجاح السحب
            try {
                const noAdminNote = !demoted ? '\n⚠️ ما قدرت أسحب إشرافه — أنا مو مشرف بهالقروب حالياً.' : '';
                const msg = `🚨 *حماية تلقائية*\n\n@${actorJid.split('@')[0]} حاول يسحب إشراف البوت${demoted ? '\nتم سحب إشرافه' : ''}${noAdminNote}`;
                await safeSend(sock, id, { text: msg, mentions: [actorJid] });
            } catch (e) {}
        }
    } catch (err) {
        console.error('[PROTECTION] Error:', err);
    }
}

module.exports = { botAdminProtection };
