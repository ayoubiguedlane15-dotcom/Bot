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
const FETCH_TIMEOUT_MS = 15 * 1000;
const FETCH_GAP_MS = 250;
const MAX_MSG_CHARS = 3500;
const snaps = new Map(); // ownerJid -> { groups: [{id,name,socks:[]}], members: {gid:[jid]}, at }
const lastKnownByNumber = new Map(); // phoneDigits -> { groups: [{ id, name }], at }

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function digitsOf(j) { return String(j || '').split('@')[0].split(':')[0].replace(/\D/g, ''); }
function sockNumber(s) { return digitsOf(s?.user?.id || ''); }
function fresh(owner) {
    const s = snaps.get(owner);
    return s && Date.now() - s.at <= SNAP_TTL_MS ? s : null;
}
function isRateLimitError(e) {
    const msg = String(e?.message || e || '').toLowerCase();
    return msg.includes('rate-overlimit')
        || msg.includes('429')
        || e?.data === 429
        || e?.output?.statusCode === 429;
}
function shortError(e) {
    if (isRateLimitError(e)) return 'rate-overlimit';
    const msg = String(e?.message || e || 'خطأ غير معروف');
    return msg.length > 60 ? msg.slice(0, 60) + '…' : msg;
}
function formatAge(at) {
    const mins = Math.max(0, Math.round((Date.now() - at) / 60000));
    if (mins < 1) return 'الآن';
    if (mins < 60) return `قبل ${mins} د`;
    return `قبل ${Math.round(mins / 60)} س`;
}
function allSocks(fallbackSock) {
    const out = [];
    const add = (x) => {
        if (x && typeof x.groupFetchAllParticipating === 'function' && !out.includes(x)) out.push(x);
    };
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

async function withTimeout(promise, ms, label) {
    let timer;
    try {
        return await Promise.race([
            promise,
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error(`timeout بعد ${Math.round(ms / 1000)}ث (${label})`)), ms);
            }),
        ]);
    } finally {
        clearTimeout(timer);
    }
}

async function fetchParticipatingSafe(s, label) {
    for (let attempt = 1; attempt <= 2; attempt++) {
        try {
            const all = await withTimeout(s.groupFetchAllParticipating(), FETCH_TIMEOUT_MS, label);
            if (!all || typeof all !== 'object') return {};
            return all;
        } catch (e) {
            // لا نعيد المحاولة فوراً على rate-overlimit حتى لا نزيد الحظر المؤقت
            if (isRateLimitError(e) || attempt === 2) throw e;
            await sleep(1200);
        }
    }
    return {};
}

function getFallbackGroups(s, num) {
    let best = null;
    if (num && lastKnownByNumber.has(num)) {
        const lk = lastKnownByNumber.get(num);
        if (lk?.groups?.length) best = lk;
    }
    try {
        const bd = require('./botDetector');
        if (typeof bd.getCachedGroupsForSock === 'function') {
            const c = bd.getCachedGroupsForSock(s);
            if (c?.groups && Object.keys(c.groups).length) {
                const groups = Object.values(c.groups).map(g => ({
                    id: g.id,
                    name: g.subject || g.id.split('@')[0],
                }));
                if (!best || (c.at || 0) >= (best.at || 0)) {
                    best = { groups, at: c.at || Date.now() };
                }
            }
        }
    } catch (e) { /* تجاهل */ }
    return best;
}

function addGroupEntry(byId, g, s, num, isLive) {
    const id = g.id;
    if (!id) return;
    const name = g.subject || g.name || id.split('@')[0];
    if (!byId.has(id)) {
        byId.set(id, { id, name, socks: [], liveSocks: [], numKeys: new Set() });
    }
    const rec = byId.get(id);
    if ((!rec.name || rec.name === id.split('@')[0]) && name && name !== id.split('@')[0]) {
        rec.name = name;
    }
    const numKey = num || s;
    rec.numKeys.add(numKey);
    if (isLive) {
        if (!rec.liveSocks.includes(s)) rec.liveSocks.push(s);
    } else if (!rec.socks.includes(s)) {
        rec.socks.push(s);
    }
}

// قروبات كل الأرقام (بدون تكرار)، مع إعادة محاولة وكاش احتياطي وتنبيه عند فشل أي رقم
async function listGroups(sock, owner) {
    const byId = new Map();
    const warnings = [];
    const fetchedLiveNumbers = new Set();
    const socks = allSocks(sock);
    let okCount = 0;

    for (let i = 0; i < socks.length; i++) {
        const s = socks[i];
        const num = sockNumber(s);
        const label = num || `جلسة#${i + 1}`;

        // إذا نفس الرقم نجح جلبه للتو من سوكت آخر، ما نكرر الطلب
        if (num && fetchedLiveNumbers.has(num)) continue;

        if (i > 0) await sleep(FETCH_GAP_MS);

        try {
            const all = await fetchParticipatingSafe(s, label);
            const entries = Object.values(all || {}).filter(g => g && g.id);
            if (num) {
                fetchedLiveNumbers.add(num);
                lastKnownByNumber.set(num, {
                    groups: entries.map(g => ({ id: g.id, name: g.subject || g.id.split('@')[0] })),
                    at: Date.now(),
                });
            }
            for (const g of entries) addGroupEntry(byId, g, s, num, true);
            okCount++;
        } catch (e) {
            const reason = shortError(e);
            console.error(`[GROUPS] تعذر جلب قروبات ${label}: ${e?.message || e}`);
            const fb = getFallbackGroups(s, num);
            if (fb) {
                for (const g of fb.groups) addGroupEntry(byId, g, s, num, false);
                warnings.push({ kind: 'cached', label, reason, age: formatAge(fb.at), count: fb.groups.length });
            } else {
                warnings.push({ kind: 'failed', label, reason });
            }
        }
    }

    const groups = [...byId.values()]
        .map(g => ({
            id: g.id,
            name: g.name,
            // الأرقام اللي ردت مباشرةً أولاً، ثم الأرقام الاحتياطية (من الكاش)
            socks: [...g.liveSocks, ...g.socks.filter(x => !g.liveSocks.includes(x))],
            numCount: g.numKeys.size,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ar') || a.id.localeCompare(b.id));

    // لا نمسح آخر قائمة سليمة إذا كل الأرقام فشلت مؤقتاً وما فيه كاش
    if (groups.length > 0 || warnings.every(w => w.kind !== 'failed')) {
        const s = fresh(owner) || { members: {} };
        s.groups = groups; s.at = Date.now(); snaps.set(owner, s);
    }

    return { groups, warnings, totalSocks: socks.length, okCount };
}

async function sendChunked(reply, header, lines, footer) {
    const chunks = [];
    let current = header;
    for (const line of lines) {
        const next = current ? `${current}\n${line}` : line;
        if (next.length > MAX_MSG_CHARS && current) {
            chunks.push(current);
            current = line;
        } else {
            current = next;
        }
    }
    if (footer) {
        if ((current + '\n\n' + footer).length > MAX_MSG_CHARS && current) {
            chunks.push(current);
            current = footer;
        } else {
            current = current ? `${current}\n\n${footer}` : footer;
        }
    }
    if (current) chunks.push(current);
    for (const part of chunks) await reply(part);
}

async function fetchGroupMetaAny(group) {
    let lastErr = null;
    for (const s of group.socks) {
        try {
            const meta = await withTimeout(s.groupMetadata(group.id), FETCH_TIMEOUT_MS, sockNumber(s) || 'group');
            if (meta) return { meta, sock: s };
        } catch (e) {
            lastErr = e;
        }
    }
    throw lastErr || new Error('تعذر جلب بيانات القروب');
}

async function handleGroupManage(sock, chatId, senderJid, rawText, message) {
    if (!db.isOwner(senderJid)) return false;
    const reply = (t, extra = {}) => safeSend(sock, chatId, { text: t, ...extra }, { quoted: message });
    const text = String(rawText || '').trim();
    const toks = text.split(/\s+/);
    if (toks[0] !== '.قروبات' && toks[0] !== '.قروب') return false;

    // ── قائمة كل القروبات ──
    if (toks.length === 1) {
        const { groups, warnings, totalSocks, okCount } = await listGroups(sock, senderJid);
        if (!groups.length) {
            if (warnings.length) {
                const detail = warnings.map(w => `• ${w.label}: ${w.reason}`).join('\n');
                await reply(`⚠️ تعذر جلب القروبات من الأرقام المتصلة (حاول بعد دقيقة):\n${detail}`);
            } else {
                await reply('📭 ما فيه أي قروب لأي رقم مربوط.');
            }
            return true;
        }
        const header = `🏘️ *القروبات (${groups.length})* — أرقام: ${okCount}/${totalSocks}\n`;
        const lines = groups.map((g, i) => `${i + 1}. ${g.name} (${g.numCount || g.socks.length} رقم)`);
        const footerParts = ['💡 اختر قروب: *.قروبات 3*'];
        if (warnings.length) {
            const wLines = warnings.map(w => w.kind === 'cached'
                ? `• ${w.label}: من الكاش (${w.age}، السبب: ${w.reason})`
                : `• ${w.label}: فشل الجلب (${w.reason})`);
            footerParts.push(`⚠️ *تنبيه — أرقام لم تُحدّث مباشرة:*\n${wLines.join('\n')}`);
        }
        await sendChunked(reply, header, lines, footerParts.join('\n\n'));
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
        let meta;
        try {
            ({ meta } = await fetchGroupMetaAny(group));
        } catch (e) {
            await reply(`❌ تعذر جلب أعضاء *${group.name}*: ${shortError(e)}`);
            return true;
        }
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
    if (group.socks.some(x => [x.user?.id, x.user?.lid].filter(Boolean).some(v => digitsOf(v) === digitsOf(target)))) { await reply('🚫 ما أقدر أنفذ على رقم من أرقام البوت.'); return true; }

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

module.exports = { handleGroupManage, listGroups };
