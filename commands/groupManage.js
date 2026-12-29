const { fetchGroups } = require('../lib/groupFetch');
/**
 * 🏘️ إدارة القروبات للمؤسس فقط (تشوف قروبات كل الأرقام المربوطة):
 *   .قروبات                       ← كل القروبات (من كل الأرقام) مرقمة
 *   .قروبات <رقم>                 ← أعضاء وإداريين القروب (مرقمين، مع منشن)
 *   .قروبات <رقم> ارفع <رقم>      ← رفع إشراف
 *   .قروبات <رقم> اسحب <رقم>      ← سحب إشراف
 *   .قروبات <رقم> اطرد <رقم>      ← طرد
 *   .قروبات <رقم> مؤبد <رقم>      ← تأبيد + طرد
 *   .قروبات <رقم> سحب الكل        ← سحب إشراف كل الإداريين (ما عدا المؤسس والبوت)
 *   .قروبات <رقم> خروج            ← يخرج كل أرقام البوت من القروب
 *   .قروبات <رقم> رابط            ← رابط القروب (لو أحد أرقام البوت مشرف فيه)
 */
const db = require('../lib/db');
const { safeSend } = require('../lib/safeSend');

const SNAP_TTL_MS = 30 * 60 * 1000;
const snaps = new Map(); // ownerJid -> { groups: [{id,name,socks:[]}], members: {gid:[jid]}, at }

function digitsOf(j) { return String(j || '').split('@')[0].split(':')[0].replace(/\D/g, ''); }
function fresh(owner) {
    const s = snaps.get(owner);
    return s && Date.now() - s.at <= SNAP_TTL_MS ? s : null;
}
function allSocks(fallbackSock) {
    const out = [];
    const add = (x) => { if (x && !out.includes(x)) out.push(x); };
    try {
        const b = require('../bot');
        if (typeof b.getAllSocks === 'function') (b.getAllSocks() || []).forEach(add);
        Object.values(b.activeLinkedSocks || {}).forEach(add);
    } catch (e) {
        console.error('[GROUPS] تعذر جلب الأرقام المربوطة:', e.message);
    }
    add(fallbackSock);
    console.log(`[GROUPS] عدد الأرقام المستخدمة لجلب القروبات: ${out.length}`);
    return out;
}

function isAdminP(p) { return p.admin === 'admin' || p.admin === 'superadmin'; }

// قروبات كل الأرقام (بدون تكرار)، ومع كل قروب قائمة الأرقام اللي فيه
async function listGroups(sock, owner) {
    const byId = new Map();
    for (const s of allSocks(sock)) {
        let all = {};
        all = await fetchGroups(s, { force: true });
        for (const g of Object.values(all || {})) {
            if (!byId.has(g.id)) byId.set(g.id, { id: g.id, name: g.subject || g.id.split('@')[0], socks: [] });
            byId.get(g.id).socks.push(s);
        }
    }
    const groups = [...byId.values()];
    const s = fresh(owner) || { members: {} };
    s.groups = groups; s.at = Date.now(); snaps.set(owner, s);
    return groups;
}

async function handleGroupManage(sock, chatId, senderJid, rawText, message) {
    if (!db.isOwner(senderJid)) return false;
    const reply = (t, extra = {}) => safeSend(sock, chatId, { text: t, ...extra }, { quoted: message });
    const text = String(rawText || '').trim();
    const toks = text.split(/\s+/);
    if (toks[0] !== '.قروبات' && toks[0] !== '.قروب') return false;

    // ── قائمة كل القروبات ──
    if (toks.length === 1) {
        const groups = await listGroups(sock, senderJid);
        if (!groups.length) { await reply('📭 ما فيه أي قروب لأي رقم مربوط.'); return true; }
        await reply(`🏘️ *القروبات (${groups.length})*\n\n${groups.map((g, i) => `${i + 1}. ${g.name} (${g.socks.length} رقم)`).join('\n')}\n\n💡 اختر قروب: *.قروبات 3*`);
        return true;
    }

    const s = fresh(senderJid);
    if (!s || !s.groups) { await reply('⚠️ اكتب *.قروبات* أول عشان تعرض القائمة.'); return true; }

    const group = s.groups[parseInt(toks[1], 10) - 1];
    if (!group) { await reply(`❌ القروب ${toks[1]} غير موجود. اكتب *.قروبات* لمعرفة الأرقام.`); return true; }

    // أول رقم بالقروب يشتغل عليه (ويفضل الرقم اللي يقدر ينفذ)
    const gsock = group.socks[0];
    const gid = group.id;

    // ── أعضاء القروب ──
    if (toks.length === 2) {
        const meta = await gsock.groupMetadata(gid);
        const parts = meta?.participants || [];
        const admins = parts.filter(isAdminP);
        const members = parts.filter(p => !isAdminP(p));
        const ordered = [...admins, ...members].map(p => p.id);
        s.members[gid] = ordered; s.at = Date.now();
        const lines = ordered.map((j, i) => `${i + 1}. ${admins.some(a => a.id === j) ? '👑' : '👤'} @${digitsOf(j)}`);
        await reply(`🏘️ *${group.name}*\n👑 إداريين: ${admins.length} | 👤 أعضاء: ${members.length}\n\n${lines.join('\n')}\n\n💡 *.قروبات ${toks[1]} ارفع|اسحب|اطرد|مؤبد <رقم>*\n💡 *.قروبات ${toks[1]} سحب الكل* | *.قروبات ${toks[1]} خروج*`, { mentions: ordered });
        return true;
    }

    const action = toks[2];

    // ── خروج البوت من القروب (كل الأرقام اللي فيه) ──
    if (action === 'خروج') {
        let left = 0;
        for (const s2 of group.socks) { try { await s2.groupLeave(gid); left++; } catch (e) { /* ignore */ } }
        snaps.delete(senderJid);
        await reply(`🚪 خرجت ${left} رقم من *${group.name}*`);
        return true;
    }

    // ── رابط القروب (يشتغل إذا أحد أرقام البوت مشرف فيه) ──
    if (action === 'رابط') {
        const meta = await gsock.groupMetadata(gid).catch(() => null);
        const parts = meta?.participants || [];
        // المطابقة بكل صيغ الرقم (هاتف + LID)، لأن واتساب يعرض الأعضاء أحياناً بصيغة LID
        const sameSock = (p, x) => {
            const mine = [x.user?.id, x.user?.lid].filter(Boolean).map(digitsOf);
            return [p.id, p.phoneNumber, p.lid].filter(Boolean).map(digitsOf).some(d => mine.includes(d));
        };
        const adminSock = group.socks.find(x => parts.some(p => isAdminP(p) && sameSock(p, x)));
        if (!adminSock) { await reply(`🔒 ما فيه أي رقم من أرقام البوت مشرف في *${group.name}*، ما أقدر أجيب الرابط.`); return true; }
        try {
            const code = await adminSock.groupInviteCode(gid);
            await reply(`🔗 *رابط ${group.name}*\nhttps://chat.whatsapp.com/${code}`);
        } catch (e) {
            await reply(`❌ ما قدرت أجيب الرابط: ${String(e?.message || e).slice(0, 120)}`);
        }
        return true;
    }

    // ── سحب إشراف الكل ──
    if (action === 'سحب' && toks[3] === 'الكل') {
        const meta = await gsock.groupMetadata(gid);
        // أرقام البوت بكل صيغها (هاتف + LID)، عشان ما ينسحب إشراف أي رقم من البوت
        const botSet = new Set();
        for (const x of group.socks) [x.user?.id, x.user?.lid].filter(Boolean).forEach(v => botSet.add(digitsOf(v)));
        const isBotP = (p) => [p.id, p.phoneNumber, p.lid].filter(Boolean).some(v => botSet.has(digitsOf(v)));
        const isOwnerP = (p) => [p.id, p.phoneNumber, p.lid].filter(Boolean).some(v => db.isOwner(v));
        const targets = (meta?.participants || [])
            .filter(p => p.admin === 'admin' && !isOwnerP(p) && !isBotP(p))
            .map(p => p.id);
        if (!targets.length) { await reply('ℹ️ ما فيه إداريين أسحب منهم.'); return true; }
        try {
            await gsock.groupParticipantsUpdate(gid, targets, 'demote');
            await reply(`🔻 سحبت إشراف ${targets.length} إداري في *${group.name}*`, { mentions: targets });
        } catch (e) {
            await reply(`❌ فشل سحب الكل: ${String(e?.message || e).slice(0, 120)}`);
        }
        return true;
    }

    // ── إجراء على عضو واحد ──
    const list = s.members[gid];
    if (!list) { await reply(`⚠️ اكتب *.قروبات ${toks[1]}* أول عشان تعرض الأعضاء.`); return true; }
    const target = list[parseInt(toks[3], 10) - 1];
    if (!target) { await reply('❌ الرقم غير موجود في القائمة.'); return true; }
    if (db.isOwner(target)) { await reply('🚫 ما تقدر تنفذ على المؤسس.'); return true; }
    if (group.socks.some(x => digitsOf(x.user?.id) === digitsOf(target))) { await reply('🚫 ما أقدر أنفذ على رقم من أرقام البوت.'); return true; }

    try {
        if (action === 'ارفع') {
            await gsock.groupParticipantsUpdate(gid, [target], 'promote');
            await reply(`👑 رفعت @${digitsOf(target)} مشرف في *${group.name}*`, { mentions: [target] });
        } else if (action === 'اسحب') {
            await gsock.groupParticipantsUpdate(gid, [target], 'demote');
            await reply(`🔻 سحبت إشراف @${digitsOf(target)} في *${group.name}*`, { mentions: [target] });
        } else if (action === 'اطرد') {
            await gsock.groupParticipantsUpdate(gid, [target], 'remove');
            await reply(`🚪 طردت @${digitsOf(target)} من *${group.name}*`, { mentions: [target] });
        } else if (action === 'مؤبد') {
            db.addPermanentBan(target);
            await gsock.groupParticipantsUpdate(gid, [target], 'remove');
            await reply(`🚫 أبّدت @${digitsOf(target)} (طرد من *${group.name}* والتأبيد مفعّل)`, { mentions: [target] });
        } else {
            await reply('❌ الإجراء: ارفع | اسحب | اطرد | مؤبد | سحب الكل | خروج');
        }
    } catch (e) {
        await reply(`❌ فشل التنفيذ: ${String(e?.message || e).slice(0, 120)}\n(تأكد إن الرقم مشرف بالقروب)`);
    }
    return true;
}

module.exports = { handleGroupManage };
