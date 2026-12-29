/**
 * 🧹 إزالة من النخبة بالرقم أو بالترتيب (حتى لو الشخص مو بنفس القروب)
 *
 *   .نخبة عرض                 ← يعرض القائمة مرقمة
 *   .نخبة 3 ازل               ← يشيل الرقم 3 من آخر قائمة عرضتها
 *   .نخبة رقم 3 ازل           ← نفس الشي
 *   .نخبة ازل 966501234567    ← يشيل بالرقم مباشرة
 *
 * ما يشيل المؤسسين، ولا يسمح تشيل نفسك.
 * يرجّع false لو الأمر مو من هالنوع، عشان الأوامر الثانية تكمل عادي.
 */
const db = require('../lib/db');
const { safeSend } = require('../lib/safeSend');

const SNAP_TTL_MS = 30 * 60 * 1000;
const snapshots = new Map(); // senderJid -> { list: [jid...], at }

function toAscii(s) {
    return String(s || '').replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0));
}
function digitsOf(jid) {
    return String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
}
function getSnapshot(senderJid) {
    const s = snapshots.get(senderJid);
    if (!s || Date.now() - s.at > SNAP_TTL_MS) return null;
    return s.list;
}

async function removeFromElite(target, senderJid, reply) {
    if (!db.isElite(target)) { await reply('⚠️ هذا الشخص مو من النخبة.'); return true; }
    // الحماية
    if (db.isOwner(target)) { await reply('🚫 ما تقدر تشيل مؤسس من النخبة.'); return true; }
    // النخبة ما يشيلون بعض، المؤسس بس يقدر يشيل نخبة
    if (!db.isOwner(senderJid)) { await reply('🚫 النخبة ما يقدر يشيل عضو نخبة. هذا للمؤسس بس.'); return true; }
    if (digitsOf(target) === digitsOf(senderJid)) { await reply('🚫 ما تقدر تشيل نفسك من النخبة.'); return true; }
    const d = digitsOf(target);
    const all = (db.getEliteUsers() || []).map(String).filter(j => digitsOf(j) === d);
    for (const j of all) db.removeElite(j);
    snapshots.delete(senderJid);
    await reply(`✅ تم إزالة @${d} من النخبة.`, { mentions: [target] });
    return true;
}

async function handleRoleRemove(sock, chatId, senderJid, rawText, message) {
    const text = toAscii(String(rawText || '').trim());
    const tokens = text.split(/\s+/).slice(1); // بدون ".نخبة"
    // ✅ ".نخبة" لحاله = نفس ".نخبة عرض" (القائمة المرقمة)
    if (!tokens.length) tokens.push('عرض');

    const reply = (t, extra = {}) => safeSend(sock, chatId, { text: t, ...extra }, { quoted: message });

    // ── عرض القائمة ──
    if (tokens[0] === 'عرض' || tokens[0] === 'قائمة') {
        const list = (db.getEliteUsers() || []).map(String);
        snapshots.set(senderJid, { list, at: Date.now() });
        if (!list.length) { await reply('📋 النخبة فاضية.'); return true; }
        const lines = list.map((j, i) => `${i + 1}. @${digitsOf(j)}`);
        await reply(`👑 *النخبة (${list.length})*\n\n${lines.join('\n')}\n\n🧹 لإزالة شخص: *.نخبة 3 ازل*`, { mentions: list });
        return true;
    }

    // لازم يكون فيه "ازل" عشان نعتبره إزالة
    if (!tokens.includes('ازل')) return false;

    // 🔁 قبل أي إزالة لازم تعرض القائمة (.نخبة). بعد كل إزالة تنمسح القائمة ولازم تعرضها من جديد
    if (!getSnapshot(senderJid)) {
        await reply('⚠️ اكتب *.نخبة* أول عشان تعرض القائمة، وبعدين سوّ الإزالة.\n(بعد كل إزالة لازم تعرض القائمة من جديد)');
        return true;
    }

    // 🎯 الهدف بالمنشن أو الرد على رسالته (له الأولوية على الأرقام)
    const ctx = message?.message?.extendedTextMessage?.contextInfo || {};
    const direct = (ctx.mentionedJid || [])[0] || ctx.participant || null;
    if (direct) return removeFromElite(direct, senderJid, reply);

    // استخراج الهدف: رقم ترتيب (1-999) أو رقم هاتف (8+ أرقام)
    const rest = tokens.filter(t => t !== 'ازل' && t !== 'رقم');
    const numTok = rest.find(t => /^\d+$/.test(t));
    if (!numTok) { await reply('❌ اكتب رقم الترتيب أو الرقم.\nمثال: *.نخبة 3 ازل*'); return true; }

    let target = null;
    if (numTok.length >= 8) {
        // ❌ الإزالة بالرقم الكامل ملغاة: استخدم الترتيب أو المنشن/الرد
        await reply('❌ الإزالة بالرقم ملغاة. استخدم *.نخبة* ثم *.نخبة <الترتيب> ازل*، أو منشن الشخص.');
        return true;
    } else {
        const list = getSnapshot(senderJid);
        if (!list) { await reply('⚠️ اكتب *.نخبة عرض* أول عشان تعرف الترتيب، وبعدين أعد الأمر.'); return true; }
        const idx = parseInt(numTok, 10) - 1;
        if (idx < 0 || idx >= list.length) { await reply(`❌ الرقم ${numTok} خارج القائمة (1 إلى ${list.length}).`); return true; }
        target = list[idx];
    }

    return removeFromElite(target, senderJid, reply);
    return true;
}

module.exports = { handleRoleRemove };
