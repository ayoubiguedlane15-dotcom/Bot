/**
 * 📥 تسجيل كل عضو ينضاف للقروب بطلب دخول مقبول.
 * يرسل الإشعار للقروب نفسه ولمركز العمليات.
 */
const { sendToOps } = require('./opsLogs');

const short = (j) => String(j || '').split('@')[0].split(':')[0];
const seen = new Set(); // كل سوكت يسمع نفس الحدث، نمنع التكرار
function once(key) {
    if (seen.has(key)) return false;
    seen.add(key);
    if (seen.size > 1000) seen.delete(seen.values().next().value);
    return true;
}

// اسم القروب الحقيقي بدل الـ ID (نحاول من الكاش/واتساب، وإذا فشل نرجع للـ ID)
async function groupName(sock, gid) {
    try {
        const meta = await sock.groupMetadata(gid);
        if (meta && meta.subject) return meta.subject;
    } catch (e) { /* ignore */ }
    return gid;
}

async function logJoin(sock, gid, text, mentions) {
    try { await sock.sendMessage(gid, { text, mentions }); } catch (e) { /* ignore */ }
    const logsGroupId = typeof global.getOpsGroupId === 'function' ? global.getOpsGroupId() : null;
    if (logsGroupId && logsGroupId !== gid) {
        try { await sendToOps({ logsGroupId, content: { text, mentions }, preferredSock: sock }); } catch (e) { /* ignore */ }
    }
}

function attach(sock) {
    if (!sock || !sock.ev) return;
    sock.ev.on('group-participants.update', async (ev) => {
        try {
            if (!ev || ev.action !== 'add' || !ev.author) return;
            for (const p of ev.participants || []) {
                const pj = typeof p === 'string' ? p : (p.id || p.phoneNumber || p.lid);
                if (!pj) continue;
                if (!once(`${ev.id}|${pj}|${ev.author}`)) continue;
                const gname = await groupName(sock, ev.id);
                const text =
`📥 *دخل عضو جديد*
👤 العضو: @${short(pj)}
🏘️ القروب: ${gname}
🛡️ قبله: @${short(ev.author)}`;
                await logJoin(sock, ev.id, text, [pj, ev.author]);
            }
        } catch (e) {
            console.error('[JOIN-LOG] فشل:', e?.message || e);
        }
    });
}

module.exports = { attach };
