/**
 * 🛡️ حماية المؤسس عند الطرد وسحب الإشراف
 *
 * - طرد مؤسس بواسطة شخص مو مؤسس:
 *     يطرد المنفّذ مباشرة (أول إجراء، بدون سحب إشراف قبله) + يسجله مؤبد،
 *     ويشيل عنه رتبة النخبة/المسموح لهم (عشان المؤبد ما يرجع يفك نفسه)،
 *     ويرجّع المؤسس للقروب، ويسحب إشراف باقي المشرفين غير المعتمدين.
 * - سحب إشراف مؤسس بواسطة شخص مو مؤسس:
 *     يرجّع إشراف المؤسس ويسحب إشراف اللي سحبه (حتى لو كان نخبة)،
 *     ويسحب إشراف باقي المشرفين غير المعتمدين.
 *
 * التصميم (بعد مشكلة "ما يحمي ويعلق"):
 *  - الهوية: Baileys 7 يرسل المشاركين ككائنات {id, phoneNumber, lid} والمنفّذ author + authorPn.
 *    نفحص كل الصيغ + تحويل LID↔هاتف، لأن المؤسس ممكن يكون مخزن برقم هاتف والحدث يجي بـ LID (أو العكس).
 *  - بصمة الحدث تُبنى من معرّفات نصية (مو الكائنات) عشان ما تتصادم الأحداث المختلفة.
 *  - أي رقم متصل يقدر يحمي (مو بس الأساسي): الأساسي المشرف أولاً، وباقي الأرقام تنتظر شوي
 *    وتتحرك فقط لو ما أحد "حجز" الحدث. القروب اللي ما فيه الأساسي كان بدون حماية نهائياً.
 *  - الإجراءات الحرجة (إرجاع المؤسس، سحب/طرد المنفّذ) تتخطى طابور safeGroupAction العالمي،
 *    والرسالة تطلع مباشرة بعدها، وسحب باقي المشرفين يجي بعد (ما يأخر الحماية).
 *  - كل جلب لبيانات القروب له مهلة (ما يعلّق المعالج لو واتساب تأخر).
 */
const { normalizeJid, jidMatches, isOwner, isElite, addPermanentBan, removeElite, removeMoabbedAllowed } = require('./db');
const { safeSend } = require('./safeSend');
const { safeGroupAction } = require('./safeGroupAction');
const { jidAliases } = require('./numberTarget');

const sameUser = (a, b) => !!a && !!b && jidMatches(normalizeJid(a), normalizeJid(b));
const isAdminP = (p) => p.admin === 'admin' || p.admin === 'superadmin';
const isStr = (x) => typeof x === 'string' && x.length > 0;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const META_TIMEOUT_MS = 6000;       // جلب بيانات القروب للإجراءات اللي بعد الحماية (سحب باقي المشرفين)
const ADMIN_CHECK_TIMEOUT_MS = 800; // فحص إشراف البوت قبل التنفيذ: قصير جداً — ما نأخر الحماية عشانه

function withTimeout(promise, ms, fallback = null) {
    let t;
    return Promise.race([
        Promise.resolve(promise).catch(() => fallback),
        new Promise(r => { t = setTimeout(() => r(fallback), ms); }),
    ]).finally(() => clearTimeout(t));
}

// ============================================================
// الهوية: كل صيغ مشارك/منفّذ
// ============================================================
function idOf(p) {
    if (isStr(p)) return p;
    return (p && (p.id || p.jid || p.lid || p.phoneNumber)) || '';
}
function directForms(p) {
    const arr = isStr(p) ? [p] : [p?.id, p?.jid, p?.lid, p?.phoneNumber];
    return [...new Set(arr.filter(isStr).map(normalizeJid))];
}
// الصيغ المباشرة + تحويل LID↔هاتف (فقط لو ما تعرفنا عليه مباشرة، عشان نوفر الاستعلامات)
async function allForms(sock, p, matcher = isOwner) {
    const forms = new Set(directForms(p));
    if (![...forms].some(matcher)) {
        for (const f of [...forms]) {
            try { for (const a of await jidAliases(sock, f)) forms.add(normalizeJid(a)); } catch (e) { /* اختياري */ }
        }
    }
    return [...forms];
}

// ============================================================
// حجز الحدث بين الأرقام (أي رقم يحمي، بدون تكرار)
// ============================================================
const _claims = new Map(); // fp → { at, ttl }
const CLAIM_RUNNING_TTL = 60 * 1000;   // أثناء المعالجة/عند الفشل (يمنع حلقة إعادة بث الحدث بعد الأعطال)
const CLAIM_DONE_TTL = 15 * 1000;      // بعد نجاح المعالجة: نافذة قصيرة تكفي نفس الحدث من رقم ثاني، وما تمنع تجربة ثانية حقيقية
function isClaimed(fp) {
    const now = Date.now();
    for (const [k, v] of _claims) if (now - v.at > v.ttl) _claims.delete(k);
    return _claims.has(fp);
}
function claim(fp) { _claims.set(fp, { at: Date.now(), ttl: CLAIM_RUNNING_TTL }); }
function release(fp, ok) { _claims.set(fp, { at: Date.now(), ttl: ok ? CLAIM_DONE_TTL : CLAIM_RUNNING_TTL }); }

async function amIAdmin(sock, id, botJid) {
    // مهلة قصيرة: لو واتساب تأخر برد بيانات القروب نفترض إننا مشرفين وننفذ فوراً (التأخير هنا = تأخير الحماية نفسها)
    const meta = await withTimeout(sock.groupMetadata(id), ADMIN_CHECK_TIMEOUT_MS, null);
    if (!meta) return true;
    const lid = sock.user?.lid ? normalizeJid(sock.user.lid) : null;
    const me = (meta.participants || []).find(p => sameUser(p.id, botJid) || (lid && sameUser(p.id, lid)));
    return !!me && isAdminP(me);
}

// يسحب إشراف كل المشرفين غير المعتمدين (غير النخبة والبوت) ما عدا المستثنين
async function demoteUnapprovedAdmins(sock, id, botJid, exceptJids = []) {
    const meta = await withTimeout(sock.groupMetadata(id), META_TIMEOUT_MS, null);
    if (!meta) return 0;
    const targets = (meta.participants || [])
        .filter(p => isAdminP(p) && !isOwner(p.id) && !jidMatches(p.id, botJid) && !exceptJids.some(x => sameUser(p.id, x)))
        .map(p => p.id);
    if (targets.length === 0) return 0;
    await safeGroupAction(() => sock.groupParticipantsUpdate(id, targets, 'demote'), 'سحب إشراف غير معتمد');
    return targets.length;
}

const PRIORITY = { priority: true };

/**
 * مؤسس انسحب إشرافه (والمنفّذ مو مؤسس): نرجّعه ونسحب إشراف اللي سحبه
 *  ownerTargets: معرّفات المؤسسين (بنفس صيغة الحدث) — لو ما انمرّرت نحسبها من participants
 */
async function onOwnerDemoted({ sock, id, participants, ownerTargets = null, executor, botJid, isSelf = () => false }) {
    ownerTargets = ownerTargets || participants.map(idOf).filter(p => isOwner(p));
    const t0 = Date.now();
    const lap = (m) => console.log(`[OWNER PROTECT] ⏱️ ${m} (+${Date.now() - t0}ms)`);
    console.log(`[OWNER PROTECT] محاولة سحب إشراف المؤسس في ${id}${executor ? ' بواسطة ' + executor : ''}`);
    try {
        // 1) نرجّع إشراف المؤسس — أول شي وبأولوية (يتخطى الطابور العالمي)
        await safeGroupAction(() => sock.groupParticipantsUpdate(id, ownerTargets, 'promote'), 'استرجاع إشراف المؤسس', PRIORITY);
        lap('رجع إشراف المؤسس');

        // 2) نسحب إشراف اللي سحبه مباشرة — حتى لو نخبة، المهم مو مؤسس ولا البوت نفسه
        const punishExecutor = !!executor && !isSelf(executor);
        let executorDemoted = false;
        if (punishExecutor) {
            try {
                await safeGroupAction(() => sock.groupParticipantsUpdate(id, [executor], 'demote'), 'سحب إشراف المنفّذ', PRIORITY);
                executorDemoted = true;
                lap('انسحب إشراف المنفّذ');
            } catch (e) {
                // مثلاً منشئ القروب ما ينسحب إشرافه — نكمل ونبلّغ
                console.error('[OWNER PROTECT demote] فشل سحب إشراف المنفّذ:', e.message);
            }
        }

        // 3) نبلّغ فوراً (قبل سحب باقي المشرفين اللي ياخذ وقت)
        const tag = executor ? `@${executor.split('@')[0]}` : '';
        let msg;
        if (!executor) msg = `🛡️ *حماية المؤسس*\n\nتم استعادة إشراف المؤسس تلقائياً`;
        else if (executorDemoted) msg = `🛡️ *حماية المؤسس*\n\n${tag} حاول سحب إشراف المؤسس\nتم استرجاع الإشراف وسحب إشراف ${tag}`;
        else if (punishExecutor) msg = `🛡️ *حماية المؤسس*\n\n${tag} حاول سحب إشراف المؤسس\nتم استرجاع الإشراف\n⚠️ ما قدرت أسحب إشراف ${tag} (ممكن يكون منشئ القروب)`;
        else msg = `🛡️ *حماية المؤسس*\n\nتم استرجاع إشراف المؤسس`;
        await safeSend(sock, id, { text: msg, mentions: executor ? [executor, ...ownerTargets] : ownerTargets }, { skipFloodGuard: true });
        lap('أُرسل الإشعار');

        // 4) باقي المشرفين غير المعتمدين (بدون المنفّذ) — بعد الإشعار عشان ما يأخر الحماية
        try {
            const others = await demoteUnapprovedAdmins(sock, id, botJid, executor ? [executor] : []);
            if (others) {
                lap(`انسحب إشراف ${others} مشرف غير معتمد`);
                await safeSend(sock, id, { text: `🔻 تم سحب إشراف ${others} مشرف غير معتمد` }, { skipFloodGuard: true });
            }
        } catch (e) {
            console.error('[OWNER PROTECT demote] فشل سحب إشراف غير المعتمدين:', e.message);
        }
        console.log(`[OWNER PROTECT] ✅ استعدنا إشراف المؤسس في ${id}`);
        return true;
    } catch (e) {
        console.error('[OWNER PROTECT demote] خطأ:', e.message);
        // نبلّغ بالمحاولة حتى لو ما قدرنا نسترجع الإشراف فعلياً (البوت مو مشرف) — الكشف يضل شغال
        const noAdminNote = e?.notAdmin ? '\n⚠️ ما قدرت أرجّع الإشراف — أنا مو مشرف بهالقروب حالياً، لازم حد يرفعني إشراف يدوياً.' : '';
        try {
            const msg = executor
                ? `🚨 *محاولة سحب إشراف المؤسس*\n\n@${executor.split('@')[0]} حاول سحب إشراف المؤسس${noAdminNote}`
                : `🚨 *محاولة سحب إشراف المؤسس*${noAdminNote}`;
            await safeSend(sock, id, { text: msg, mentions: executor ? [executor, ...ownerTargets] : ownerTargets }, { skipFloodGuard: true });
        } catch (e2) { /* ما نكسر الحدث */ }
        return false;
    }
}

/**
 * مؤسس انطرد (والمنفّذ مو مؤسس): نطرد المنفّذ مباشرة + نسجله مؤبد
 *  kick(jid): دالة طرد قوية ترجع true/false (robustKick مع priority)
 *  executorAlt: صيغة ثانية للمنفّذ لو متوفرة بالحدث (هاتف/LID)
 */
async function onOwnerRemoved({ sock, id, participants, ownerTargets = null, executor, executorAlt = null, botJid, isSelf = () => false, kick, sweepBan = null }) {
    ownerTargets = ownerTargets || participants.map(idOf).filter(p => isOwner(p));
    const t0 = Date.now();
    const lap = (m) => console.log(`[OWNER PROTECT] ⏱️ ${m} (+${Date.now() - t0}ms)`);
    console.log(`[OWNER PROTECT] ${executor} طرد المؤسس في ${id}`);

    // كل صيغ المنفّذ (الحدث + تحويل LID↔هاتف لو متوفر)
    const aliases = new Set([normalizeJid(executor)]);
    if (executorAlt) aliases.add(normalizeJid(executorAlt));
    try { for (const a of await jidAliases(sock, normalizeJid(executor))) aliases.add(normalizeJid(a)); } catch (e) { /* اختياري */ }

    // حماية أخيرة: لو أي صيغة تطلع مؤسس أو البوت نفسه، ما نسجل ولا نطرد
    if ([...aliases].some(a => isOwner(a) || isSelf(a))) {
        console.log(`[OWNER PROTECT] المنفّذ مؤسس/البوت بصيغة ثانية — تجاهل (${[...aliases].join(', ')})`);
        return true;
    }
    const execTag = `@${executor.split('@')[0]}`;

    try {
        // 1) تسجيل مؤبد + سحب رتبه (نخبة/مسموح له) — أول شي عشان يتسجل حتى لو فشل الطرد،
        //    ولأن المؤبد وهو لسه نخبة يقدر يفك نفسه بـ .مؤبد ازل من قروب ثاني
        for (const a of aliases) {
            addPermanentBan(a);
            removeElite(a);
            removeMoabbedAllowed(a);
        }

        // 2) طرد مباشر — بدون سحب إشراف قبله، وبأولوية
        let kicked = await kick(executor);
        if (!kicked) {
            for (const a of aliases) {
                if (a === normalizeJid(executor)) continue;
                if (await kick(a)) { kicked = true; break; }
            }
        }
        lap(kicked ? 'انطرد المنفّذ' : 'ما انطرد المنفّذ');

        // 3) نرجّع المؤسس للقروب (ينجح إلا لو إعدادات الخصوصية تمنع الإضافة المباشرة) — بأولوية
        let reAdded = false;
        try {
            await safeGroupAction(() => sock.groupParticipantsUpdate(id, ownerTargets, 'add'), 'إعادة إضافة المؤسس', PRIORITY);
            reAdded = true;
            lap('رجع المؤسس');
        } catch (e) {
            console.error('[OWNER PROTECT remove] فشل إعادة إضافة المؤسس تلقائياً (يحتاج دعوة يدوية):', e.message);
        }

        // 4) نبلّغ فوراً
        const kickLine = kicked
            ? 'تم طرده مباشرة وتسجيله مؤبد 🚫'
            : 'تم تسجيله مؤبد 🚫\n⚠️ ما قدرت أطرده الآن (تأكد إني مشرف) — ينطرد لو دخل أي قروب فيه البوت';
        const msg = `🛡️ *حماية المؤسس*\n\n${execTag} طرد المؤسس\n${kickLine}`
            + `\n${reAdded ? 'وتمت إعادة إضافة المؤسس للقروب' : '⚠️ ما قدرنا نرجّع المؤسس تلقائياً (إعدادات الخصوصية) — يحتاج دعوة يدوية'}`;
        await safeSend(sock, id, { text: msg, mentions: [executor, ...ownerTargets] }, { skipFloodGuard: true });
        lap('أُرسل الإشعار');

        // 5) باقي المشرفين غير المعتمدين
        try {
            const others = await demoteUnapprovedAdmins(sock, id, botJid, [...aliases]);
            if (others) await safeSend(sock, id, { text: `🔻 تم سحب إشراف ${others} مشرف غير معتمد` }, { skipFloodGuard: true });
        } catch (e) {
            console.error('[OWNER PROTECT remove] فشل سحب إشراف غير المعتمدين:', e.message);
        }

        // 6) طرده من باقي القروبات بكل الأرقام (بالخلفية)
        if (sweepBan) {
            Promise.resolve(sweepBan([...aliases]))
                .then(r => { if (r && r.kicked) console.log(`[OWNER PROTECT] 🧹 انطرد من ${r.kicked} قروب إضافي`); })
                .catch(e => console.error('[OWNER PROTECT] فشل كنس المؤبد:', e.message));
        }
        return true;
    } catch (e) {
        console.error('[OWNER PROTECT remove] خطأ:', e.message);
        try {
            await safeSend(sock, id, { text: `🚨 *محاولة طرد المؤسس*\n\n${execTag} طرد المؤسس`, mentions: [executor, ...ownerTargets] }, { skipFloodGuard: true });
        } catch (e2) { /* ما نكسر الحدث */ }
        return false;
    }
}

/**
 * نقطة الدخول من main.js لكل حدث group-participants.update.
 * يرجع true إذا الحدث كان "حماية مؤسس" (تم التعامل معه أو تكراره) → المستدعي يوقف المعالجة،
 * وfalse إذا مو حدث حماية → المعالجة العادية تكمل.
 */
const DEFAULT_DELAYS = { linkedExtraMs: 1500, notAdminExtraMs: 4000 };
async function handleOwnerEvent({ sock, update, isPrimary = true, botJid, isSelf = () => false, kick, sweepBan = null, delays = DEFAULT_DELAYS }) {
    const { id, action } = update;
    if (action !== 'demote' && action !== 'remove') return false;
    const participants = update.participants || [];

    // 1) مين من المشاركين مؤسس (بكل الصيغ)؟
    const ownerTargets = [];
    for (const p of participants) {
        const forms = await allForms(sock, p);
        if (forms.some(isOwner)) ownerTargets.push(idOf(p));
    }
    if (ownerTargets.length === 0) return false;

    // 2) المنفّذ مؤسس؟ → مسموح، ما نتدخل
    const executor = update.author || update.actor || null;
    const executorAlt = [update.authorPn, update.authorAlt].find(isStr) || null;
    const execForms = await allForms(sock, { id: executor, phoneNumber: executorAlt });
    if (execForms.some(isOwner)) return false;

    // الطرد: لازم منفّذ معروف وما يكون البوت نفسه
    if (action === 'remove' && (!executor || isSelf(executor))) return false;

    // 3) حجز الحدث: أي رقم يحمي، الأساسي المشرف أولاً، وباقي الأرقام تنتظر لو ما أحد حجز
    const fp = `${id}|${action}|${[...ownerTargets].map(normalizeJid).sort().join(',')}|${executor ? normalizeJid(executor) : ''}`;
    if (isClaimed(fp)) {
        console.log(`[OWNER PROTECT] تم تجاهل حدث مكرر (حجزه رقم ثاني) في ${id}`);
        return true;
    }
    const admin = await amIAdmin(sock, id, botJid);
    const wait = (isPrimary ? 0 : delays.linkedExtraMs) + (admin ? 0 : delays.notAdminExtraMs);
    if (wait > 0) {
        await sleep(wait);
        if (isClaimed(fp)) {
            console.log(`[OWNER PROTECT] رقم ثاني تولّى الحماية خلال انتظارنا — تجاهل (${id})`);
            return true;
        }
    }
    claim(fp);

    let ok = false;
    try {
        ok = action === 'demote'
            ? await onOwnerDemoted({ sock, id, participants, ownerTargets, executor, botJid, isSelf })
            : await onOwnerRemoved({ sock, id, participants, ownerTargets, executor, executorAlt, botJid, isSelf, kick, sweepBan });
    } catch (e) {
        console.error('[OWNER PROTECT] خطأ غير متوقع:', e.message);
    }
    release(fp, ok);
    return true;
}

module.exports = { onOwnerDemoted, onOwnerRemoved, handleOwnerEvent, _claims, _resetClaims: () => _claims.clear() };
