/**
 * 🚫 إدارة المؤبدات بالصفحات (كل صفحة 100):
 *   .مؤبد عرض              ← قائمة الصفحات
 *   .مؤبد عرض <رقم الصفحة> ← يعرض 100 مؤبد (مرقمين من 1 إلى 100)
 *   .مؤبد ازل <1-100>      ← يشيل المؤبد من الصفحة المعروضة آخر مرة
 * بعد كل إزالة لازم تعرض الصفحة من جديد.
 * النخبة والمؤسس فقط.
 */
const db = require('../lib/db');
const { safeSend } = require('../lib/safeSend');

const PAGE = 100;
const SNAP_TTL_MS = 30 * 60 * 1000;
const snaps = new Map(); // senderJid -> { page, list, at }

const jidOf = (x) => (typeof x === 'string' ? x : (x && (x.jid || x.id || x.number)) || '');
const digitsOf = (j) => String(j || '').split('@')[0].split(':')[0].replace(/\D/g, '');
const toAscii = (s) => String(s || '').replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0));

function allBans() {
    return (db.getPermanentBanned() || []).map(jidOf).filter(Boolean);
}
function getSnap(sender) {
    const s = snaps.get(sender);
    return s && Date.now() - s.at <= SNAP_TTL_MS ? s : null;
}

async function handleBanManage(sock, chatId, senderJid, rawText, message) {
    const text = toAscii(String(rawText || '').trim());
    const t = text.split(/\s+/);
    if (t[0] !== '.مؤبد') return false;
    const sub = t[1] || '';
    if (sub !== 'عرض' && sub !== 'ازل') return false; // غير هالأوامر يكمل المعالج القديم

    const reply = (txt, extra = {}) => safeSend(sock, chatId, { text: txt, ...extra }, { quoted: message });
    if (!(db.isOwner(senderJid) || db.isElite(senderJid))) {
        await reply('❌ هذا الأمر للنخبة والمؤسس فقط.');
        return true;
    }

    const bans = allBans();
    const pages = Math.max(1, Math.ceil(bans.length / PAGE));

    // ── عرض ──
    if (sub === 'عرض') {
        const p = t[2];
        if (!p) {
            if (!bans.length) { await reply('📭 ما فيه أي مؤبد حالياً.'); return true; }
            const lines = [];
            for (let i = 0; i < pages; i++) {
                const from = i * PAGE + 1, to = Math.min((i + 1) * PAGE, bans.length);
                lines.push(`📄 الصفحة ${i + 1} (من ${from} إلى ${to})`);
            }
            await reply(`🚫 *المؤبدات (${bans.length})*\n\n${lines.join('\n')}\n\n💡 اختر صفحة: *.مؤبد عرض 1*`);
            return true;
        }
        const pn = parseInt(p, 10);
        if (!Number.isFinite(pn) || pn < 1 || pn > pages) {
            await reply(`❌ الصفحة غير موجودة. عندك ${pages} صفحة (1 إلى ${pages}).`);
            return true;
        }
        const list = bans.slice((pn - 1) * PAGE, pn * PAGE);
        snaps.set(senderJid, { page: pn, list, at: Date.now() });
        const rows = list.map((j, i) => `${i + 1}. @${digitsOf(j)}`);
        await reply(`🚫 *الصفحة ${pn}/${pages}*\n\n${rows.join('\n')}\n\n🧹 لإزالة أحدهم: *.مؤبد ازل <1-100>*`, { mentions: list });
        return true;
    }

    // ── ازل (بالترتيب فقط من الصفحة المعروضة) ──
    const numTok = t[2] || '';
    if (!numTok) {
        await reply('❌ اكتب الترتيب من 1 إلى 100\nمثال: *.مؤبد ازل 5*\n(اعرض الصفحة أول بـ *.مؤبد عرض 1*)');
        return true;
    }
    if (!/^\d+$/.test(numTok) || numTok.length > 3) {
        await reply('❌ الإزالة بالترتيب فقط (1 إلى 100). الإزالة بالرقم ملغاة.');
        return true;
    }
    const idx = parseInt(numTok, 10);
    if (idx < 1 || idx > PAGE) {
        await reply('❌ الترتيب لازم يكون من 1 إلى 100.');
        return true;
    }
    const snap = getSnap(senderJid);
    if (!snap) {
        await reply('⚠️ اعرض الصفحة أول بـ *.مؤبد عرض <رقم الصفحة>*، وبعدين سوّ الإزالة.\n(بعد كل إزالة لازم تعرض الصفحة من جديد)');
        return true;
    }
    const target = snap.list[idx - 1];
    if (!target) {
        await reply(`❌ الترتيب ${idx} مو موجود في الصفحة ${snap.page}.`);
        return true;
    }
    const ok = db.removePermanentBan(target);
    snaps.delete(senderJid); // بعد كل إزالة لازم عرض جديد
    await reply(ok === false
        ? `⚠️ ما قدرت أشيل @${digitsOf(target)} من المؤبدات.`
        : `✅ تم إزالة @${digitsOf(target)} من المؤبدات (الصفحة ${snap.page}، ترتيب ${idx}).`,
        { mentions: [target] });
    return true;
}

module.exports = { handleBanManage };
