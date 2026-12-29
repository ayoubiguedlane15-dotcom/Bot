const { fetchGroups } = require('./groupFetch');
/**
 * 🔢 إزالة الرتب بالرقم (نخبة / مؤسس / مؤبد / مشرف)
 *
 * ليش؟ بعض الأشخاص مو بنفس القروب (مثل المؤبد اللي انطرد) فما تقدر تمنشنهم.
 * هنا نقرأ الرقم من نص الأمر ونزيله من القائمة المطلوبة.
 *
 * ملاحظات مهمة:
 *  - للإزالة فقط. الإضافة تبقى بمنشن/رد (extractTarget يمنع الرقم اليدوي عن قصد).
 *  - رد النجاح يمنشن الشخص (@الرقم)، أما "مو موجود" و"ممنوع" فبدون منشن عشان ما نزعج أحد.
 *  - الرتب ممكن تكون مخزنة بصيغة @lid مو برقم الهاتف، فنجرب نحول الرقم إلى LID
 *    (signalRepository.lidMapping) وإذا ما لقينا نفحص مشاركي القروبات اللي البوت فيها.
 *  - مطابقة القوائم (jidMatches) تقارن الأرقام اللي قبل @، فلو نسخت الرقم الظاهر
 *    بالقائمة (حتى لو LID) يشتغل مباشرة.
 *  - أسماء مستخدمي واتساب (@username): الشخص اللي يخفي رقمه يظهر للبوت بصيغة LID فقط،
 *    واليوزر المكتوب كنص ما يقدر البوت يحوله لشخص (ما فيه دليل بحث). عشان كذا نوفر الإزالة
 *    برقم الشخص بالقائمة (بعد عرضها) — تشتغل لأي شخص بدون ما نعرف رقمه أو يوزره.
 *  - الحمايات (حماية المؤسس، آخر مؤسس...) تُفحص على كل صيغ الشخص (هاتف + LID)
 *    قبل أي إزالة، فما أحد يتجاوزها بكتابة رقم بدل المنشن.
 */
const { normalizeJid } = require('./db');
const { safeSend } = require('./safeSend');

// أرقام عربية/فارسية → إنجليزية (لو الكيبورد عربي)
function toAsciiDigits(s) {
    return String(s || '')
        .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
        .replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
}

// رموز الدول الشائعة — تُستخدم فقط لتصحيح الرقم المقلوب (RTL)، ومو لشي ثاني
const MULTI_CC = ['966', '971', '965', '968', '973', '974', '962', '964', '963', '961', '970', '967', '218', '213', '216', '212', '249', '234', '254', '880'];
const startsWithMultiCC = (d) => MULTI_CC.some(cc => d.startsWith(cc));

/**
 * يقرأ أول رقم من النص.
 * يرجع: null (ما فيه رقم) | { error, digits } (رقم غير صالح) | { digits, reversed }
 */
function parsePhoneFromText(text) {
    const s = toAsciiDigits(text).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
    const m = s.match(/\+?\d[\d\s\-().]{5,}\d/);
    if (!m) return null;
    let digits = m[0].replace(/\D/g, '');
    if (digits.startsWith('00')) digits = digits.slice(2);
    if (digits.startsWith('0')) return { error: 'local', digits };

    // رقم مقلوب بسبب نسخه من نص RTL: نقلبه فقط لو الأصل ما يبدأ برمز دولة والمقلوب يبدأ برمز دولة
    // (ما نقلب الأرقام الطويلة ≥14 عشان أرقام LID اللي تنسخ من القوائم ما تنقلب غلط،
    //  والرد دايماً يعرض الرقم اللي استخدمناه فعلاً عشان تتأكد منه)
    let reversed = false;
    if (digits.length >= 10 && digits.length <= 13 && !startsWithMultiCC(digits)) {
        const rev = digits.split('').reverse().join('');
        if (startsWithMultiCC(rev)) { digits = rev; reversed = true; }
    }
    if (digits.length < 8 || digits.length > 15) return { error: 'length', digits };
    return { digits, reversed };
}

function phoneErrorText(parsed) {
    if (parsed.error === 'local') return '❌ اكتب الرقم مع رمز الدولة بدون صفر أو + \nمثال: 966501234567';
    return `❌ الرقم غير صحيح (${parsed.digits.length} رقم) — اكتبه مع رمز الدولة\nمثال: 966501234567`;
}

// كل صيغ الشخص اللي نقدر نوصلها من الرقم (هاتف + LID لو متوفر)
async function numberAliases(sock, digits) {
    const pn = `${digits}@s.whatsapp.net`;
    const set = new Set([pn]);
    try {
        const lm = sock && sock.signalRepository && sock.signalRepository.lidMapping;
        if (lm && typeof lm.getLIDForPN === 'function') {
            const lid = await lm.getLIDForPN(pn);
            if (lid) set.add(normalizeJid(lid));
        }
    } catch (e) { /* التحويل اختياري */ }
    return [...set];
}

// خطة بديلة: نفحص مشاركي كل القروبات اللي البوت فيها يمكن نلقى LID لهذا الرقم
async function lidsFromGroups(sock, digits) {
    const found = new Set();
    try {
        const groups = await fetchGroups(sock);
        for (const g of Object.values(groups || {})) {
            for (const p of (g.participants || [])) {
                const pn = [p.phoneNumber, p.jid, p.id].find(x => typeof x === 'string' && x.endsWith('@s.whatsapp.net'));
                const lid = [p.lid, p.id].find(x => typeof x === 'string' && x.endsWith('@lid'));
                if (pn && lid && pn.split('@')[0].split(':')[0] === digits) found.add(normalizeJid(lid));
            }
        }
    } catch (e) { /* اختياري */ }
    return [...found];
}

/**
 * يزيل رقم من قائمة رتبة ويرد على المستخدم.
 *  getList: دالة ترجع القائمة الحالية | remove: دالة إزالة (تستقبل JID)
 *  guard(aliases): ترجع نص خطأ لو الإزالة ممنوعة (حمايات)، وإلا null
 *  labels.ok(n) / labels.none(n): رسائل النجاح وعدم الوجود
 */
async function removeRoleByNumber({ sock, chatId, message, parsed, getList, remove, guard, labels }) {
    const reply = (text, mentions) => safeSend(sock, chatId, mentions ? { text, mentions } : { text }, { quoted: message });
    const shown = `+${parsed.digits}`;
    const note = parsed.reversed ? '\n↩️ (انقلب الرقم عند النسخ فصححته تلقائياً)' : '';

    let aliases = await numberAliases(sock, parsed.digits);
    let blocked = guard ? guard(aliases) : null;
    if (blocked) { await reply(`❌ ${blocked}`); return { status: 'blocked' }; }

    const before = getList().length;
    for (const a of aliases) remove(a);
    let removed = before - getList().length;

    if (removed === 0) {
        const extra = (await lidsFromGroups(sock, parsed.digits)).filter(x => !aliases.includes(x));
        if (extra.length) {
            blocked = guard ? guard(extra) : null;
            if (blocked) { await reply(`❌ ${blocked}`); return { status: 'blocked' }; }
            const b2 = getList().length;
            for (const a of extra) remove(a);
            removed = b2 - getList().length;
            aliases = aliases.concat(extra);
        }
    }

    if (removed > 0) {
        console.log(`[ROLE] 🔢 إزالة بالرقم ${shown} (${removed}) — ${aliases.join(', ')}`);
        // رد النجاح يمنشن الشخص (مثل باقي رسائل البوت). نمرر كل صيغه (هاتف + LID) عشان يظهر اسمه بأي نوع قروب
        const mentions = [...new Set([...aliases, `${parsed.digits}@s.whatsapp.net`, `${parsed.digits}@lid`])];
        await reply(`${labels.ok(`@${parsed.digits}`)}${note}`, mentions);
        return { status: 'removed', removed };
    }
    await reply(`${labels.none(shown)}${note}\n💡 لو الرقم مسجل بصيغة ثانية (LID) شوف القائمة وجرّب الرقم الظاهر فيها.`);
    return { status: 'notfound' };
}


// ============================================================
// 📋 الإزالة برقم الشخص بالقائمة (تشتغل حتى لو رقمه مخفي بيوزر أو مو بالقروب)
// ============================================================
const SNAP_TTL = 30 * 60 * 1000;      // صلاحية القائمة المعروضة (ثابتة عشان الأرقام ما تتغير تحتك)
const _snap = new Map();              // `${role}|${sender}` -> { list, at }
const _snapKey = (role, senderId) => `${role}|${String(senderId || '').split('@')[0].split(':')[0]}`;

// يُستدعى عند عرض القائمة: نحفظ نسخة ثابتة لهذا الشخص
function rememberList(role, senderId, list) {
    // تنظيف القديم (يمنع نمو الخريطة بلا حد مع الوقت)
    const now = Date.now();
    for (const [k, v] of _snap) if (now - v.at > SNAP_TTL) _snap.delete(k);
    _snap.set(_snapKey(role, senderId), { list: [...list], at: now });
}

// "3" أو "#3" فقط (1-3 خانات) = رقم بالقائمة. الأرقام الأطول تُعامل كأرقام هواتف
function parseIndexFromText(text) {
    const m = toAsciiDigits(text).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().match(/^#?\s*(\d{1,3})$/);
    return m ? parseInt(m[1], 10) : null;
}

// يوزر مكتوب كنص (@name) بدون منشن حقيقي
function looksLikeTypedUsername(text) {
    return /@\S{2,}/.test(String(text || ''));
}
function usernameHintText(listCmd, cmd) {
    return `❌ ما أقدر أحوّل يوزر واتساب مكتوب كنص لشخص (واتساب ما يوفر بحث عن اليوزرات).\n\nاختر وحدة من هذي:\n• اختاره من قائمة المنشن لو هو بالقروب\n• اكتب رقمه مع رمز الدولة\n• أو رقمه بالقائمة: ${listCmd} ثم ${cmd} ازل <رقم>`;
}

// كل صيغ شخص معروف JID له (هاتف ↔ LID)
async function jidAliases(sock, jid) {
    const set = new Set([jid]);
    try {
        const lm = sock && sock.signalRepository && sock.signalRepository.lidMapping;
        if (lm) {
            if (jid.endsWith('@lid') && typeof lm.getPNForLID === 'function') {
                const pn = await lm.getPNForLID(jid);
                if (pn) set.add(normalizeJid(pn));
            } else if (jid.endsWith('@s.whatsapp.net') && typeof lm.getLIDForPN === 'function') {
                const lid = await lm.getLIDForPN(jid);
                if (lid) set.add(normalizeJid(lid));
            }
        }
    } catch (e) { /* اختياري */ }
    return [...set];
}

async function removeRoleByIndex({ sock, chatId, message, role, listCmd, senderId, index, getList, remove, guard, labels }) {
    const reply = (text, mentions) => safeSend(sock, chatId, mentions ? { text, mentions } : { text }, { quoted: message });
    const snap = _snap.get(_snapKey(role, senderId));
    if (!snap || Date.now() - snap.at > SNAP_TTL) {
        await reply(`📋 اعرض القائمة أول (${listCmd}) ثم اكتب رقم الشخص — الأرقام تثبت ${SNAP_TTL / 60000} دقيقة من عرض القائمة.`);
        return { status: 'nosnap' };
    }
    if (index < 1 || index > snap.list.length) {
        await reply(`❌ رقم خارج القائمة — اكتب رقم من 1 إلى ${snap.list.length}.`);
        return { status: 'range' };
    }
    const jid = snap.list[index - 1];
    const digits = jid.split('@')[0].split(':')[0];
    const aliases = await jidAliases(sock, jid);
    const blocked = guard ? guard(aliases) : null;
    if (blocked) { await reply(`❌ ${blocked}`); return { status: 'blocked' }; }

    const before = getList().length;
    for (const a of aliases) remove(a);
    const removed = before - getList().length;
    if (removed > 0) {
        console.log(`[ROLE] 📋 إزالة برقم القائمة #${index} (${role}) — ${aliases.join(', ')}`);
        await reply(`${labels.ok(`@${digits}`)}\n📋 (رقم ${index} بالقائمة — الأرقام تبقى ثابتة حسب القائمة اللي عرضتها)`, [...new Set([...aliases, jid])]);
        return { status: 'removed', removed };
    }
    await reply(`⚠️ الشخص رقم ${index} انشال من القائمة قبل (ما تغير شي).`);
    return { status: 'gone' };
}

module.exports = { parsePhoneFromText, phoneErrorText, removeRoleByNumber, numberAliases, lidsFromGroups, rememberList, parseIndexFromText, looksLikeTypedUsername, usernameHintText, jidAliases, removeRoleByIndex };
