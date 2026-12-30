/**
 * نظام المتجر 🛒 — النسخة الكاملة
 * ===================================
 * .تسجيل <لقب>      ← تسجيل
 * .نقاطي             ← بطاقتك
 * .مشترياتي          ← سجل مشترياتك
 * .قسائمي            ← قسائم الخصم عندك
 * .متجر              ← عرض المنتجات
 * .شراء <id>         ← شراء
 * .استخدم <id> @هدف ← تفعيل منتج على هدف (أو نفسك)
 * .تحويل @شخص <كمية>← تحويل نقاط
 * .صدارة             ← لوحة الأسبوع
 * --- مؤسس ---
 * .متجر اضف / شيل / سعر / مخزون
 * .عملة اضف / شيل / تعيين
 */

const {
    isRegistered, registerUser, unregisterUser, getUser, getUserCoins, setNickname,
    addCoins, removeCoins, setCoins, getAllUsers,
    hasShield, setShield, consumeShield, getShieldCount,
    hasSteelShield, setSteelShield, setCursedShield,
    removeAllShields, checkDefense,
    setMonopoly, getMonopolyMultiplier, getMonopolyInfo,
    getMysteryPool, isMysteryPoolItem,
    isShopBanned, setShopBan,
    isShopMuted, setShopMute,
    setSabotage,
    setNameTag, getNameTag,
    addCoupon, getCoupons, consumeCoupon,
    getInventory, addItem, removeItem, getItem,
    updateItemStock, updateItemBasePrice,
    purchaseItem, grantFreeItem,
    grantPermission,
    hasPermission,
    getActiveVipJids,
    getPermissionExpiry,
    markPermissionReminded,
    extendPermission,
    getWeeklyLeaderboard,
    getNextWeekReset,
    getFeaturedDiscount,
    normalizeShopJid,
    addPendingAction, removePendingAction, getPendingActions
} = require('../lib/shopDb');
const { getBankBalance, depositBank, withdrawBank, BANK_FEE_RATE, takeLoan, repayLoan, getLoanStatus, LOAN_MIN, LOAN_MAX, LOAN_INTEREST, loanTier } = require('../lib/shopDb');
const { normalizeShopJid: normShopJid, getUser: getUserForDelete, unregisterUser: unregisterShopUser, isRegistered: isShopRegistered } = require('../lib/shopDb');
const { requestDelete, confirmDelete } = require('../lib/deleteConfirm');
const farmMod = require('./farm');
const factoryMod = require('./factory');
const kingdomMod = require('./kingdom');

const { isOwner, isElite, getOwnerUsers, normalizeJid, jidMatches } = require('../lib/db');
const { safeSend }  = require('../lib/safeSend');
const { safeGroupAction } = require('../lib/safeGroupAction');
const { addMutedUser, removeMutedUser } = require('../lib/db');
const { recordPurchase, recordItemUse } = require('../lib/achievements');
const { getStats: getGroupStats } = require('../lib/groupStats');
const STATS_COMMAND_COST = 100;
const STATS_THRESHOLD    = 200;

// ============================================================
// صلاحيات المتجر المؤقتة — تُفعّل تلقائياً عند الشراء (بدون .استخدم)
// ============================================================
const PERM_ITEMS = {
    perm_tiktok_edit  : { key: 'perm_tiktok_edit',   usage: '.ايديت <كلمة البحث>' },
    perm_sticker      : { key: 'perm_sticker',       usage: '.ملصق (بالرد على صورة/فيديو)' },
    perm_tiktok_search: { key: 'perm_tiktok_search', usage: '.بحث <كلمة البحث>' },
    perm_music        : { key: 'perm_music',         usage: '.صوت <اسم الأغنية>' },
    perm_sona         : { key: 'perm_sona',          usage: '.سونا <رسالتك> أو منشن/رد على البوت' },
    perm_link_dl      : { key: 'perm_link_dl',       usage: '.رابط <رابط الفيديو>' },
    perm_extract      : { key: 'perm_extract',       usage: '.استخراج (بالرد على فيديو)' },
    perm_sticker_img  : { key: 'perm_sticker_img',   usage: '.صورة (بالرد على ملصق)' }
};

// VIP — يفعّل كل الصلاحيات المؤقتة أعلاه دفعة واحدة لمدة أسبوع (7 أيام) بدل 24 ساعة
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

// يشيل الحروف المخفية اللي يضيفها واتساب حوالين المنشنات، وأهم من هذا: يشيل توكن المنشن
// نفسه (@رقم) قبل ما يدور على المبلغ. بدون هذا، لو المؤسس كتب المبلغ ملاصق بالمنشن بدون
// فراغ (شي عادي بواتساب لما ما تنقر مسافة بعد اختيار المنشن)، رقم الشخص (LID/جوال) كان
// يندمج مع المبلغ ويتفسر كأنه المبلغ المطلوب — وهذا سبب الأرقام الفلكية اللي صارت بالصدارة.
const MAX_GRANT_AMOUNT = 1_000_000_000; // سقف أمان دفاعي (مليار) — يسمح بالملايين
function _extractAmount(rawText) {
    const cleaned = rawText
        .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
        .replace(/@\d+/g, ' '); // شيل توكن المنشن كامل قبل الفحص
    // يقبل: 1000000 | 1م | 1.5م | 1مليون | 5ك | 5ألف | 2مليار | 1m | 1k | 1b
    const m = cleaned.match(/(\d+(?:\.\d+)?)\s*(مليار|مليون|ألف|م|ك|b|m|k)?\s*$/i);
    if (!m) return 0;
    const base = parseFloat(m[1]);
    const unit = (m[2] || '').toLowerCase();
    const mult = { 'مليار': 1e9, 'b': 1e9, 'مليون': 1e6, 'م': 1e6, 'm': 1e6, 'ألف': 1e3, 'ك': 1e3, 'k': 1e3 }[unit] || 1;
    const n = Math.round(base * mult);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(n, MAX_GRANT_AMOUNT);
}

const DAY_MS  = 24 * 60 * 60 * 1000;
const MIN_MS  = 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

// ============================================================
// Helpers
// ============================================================
async function requireRegistered(sock, chatId, jid, message) {
    if (isRegistered(jid, chatId)) return true;
    await safeSend(sock, chatId,
        { text: '❌ أنت غير مسجل!\nسجّل نفسك بـ *.تسجيل <لقبك>*' },
        { quoted: message });
    return false;
}

function getTarget(message) {
    const mentioned = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
    const quoted    = message.message?.extendedTextMessage?.contextInfo?.participant   || null;
    return mentioned[0] || quoted || null;
}

// ============================================================
// أعضاء القروب — تستخدم لفصل الصدارة/قائمة الأعضاء ومنع تكرار الألقاب بين قروب وآخر
// ============================================================
async function _getGroupParticipants(sock, chatId) {
    if (!chatId || !chatId.endsWith('@g.us')) return null;
    try {
        const meta = await sock.groupMetadata(chatId);
        return meta?.participants?.map(p => p.id) || [];
    } catch (e) {
        return null;
    }
}

// يدور عن عضو ثاني بنفس القروب مسجل بنفس اللقب (بدون حساسية لحالة الأحرف/المسافات)
function _findNicknameOwnerInGroup(participants, nickname, users, excludeJid) {
    if (!participants) return null;
    const target      = nickname.trim().toLowerCase();
    const excludeNorm = excludeJid ? normalizeShopJid(excludeJid) : null;
    for (const [jid, u] of Object.entries(users)) {
        if (excludeNorm && jid === excludeNorm) continue;
        if (!u.nickname || u.nickname.trim().toLowerCase() !== target) continue;
        if (participants.some(p => jidMatches(p, jid))) return jid;
    }
    return null;
}

// ============================================================
// التسجيل
// ============================================================
async function handleRegister(sock, chatId, senderJid, rawText, message) {
    if (isRegistered(senderJid, chatId)) {
        const u = getUser(senderJid, chatId);
        await safeSend(sock, chatId,
            { text: `⚠️ أنت مسجل مسبقاً باللقب *${u.nickname}*` },
            { quoted: message });
        return;
    }
    if (isShopBanned(senderJid, chatId)) {
        await safeSend(sock, chatId,
            { text: '🚫 أنت محظور من المتجر حالياً، ما تقدر تسجل من جديد إلا بعد انتهاء مدة الحظر' },
            { quoted: message });
        return;
    }
    const nickname = rawText.slice('.تسجيل'.length).trim();
    if (!nickname) {
        await safeSend(sock, chatId,
            { text: '❌ اكتب لقبك\nمثال: *.تسجيل أبو سالم*' },
            { quoted: message });
        return;
    }
    const participants = await _getGroupParticipants(sock, chatId);
    if (participants) {
        const clashJid = _findNicknameOwnerInGroup(participants, nickname, getAllUsers(chatId), null);
        if (clashJid) {
            await safeSend(sock, chatId,
                { text: `❌ اللقب *${nickname}* مستخدم من عضو ثاني بنفس القروب، اختر لقب ثاني` },
                { quoted: message });
            return;
        }
    }
    registerUser(senderJid, nickname, chatId);
    const num = senderJid.split('@')[0];
    await safeSend(sock, chatId, {
        text: `✅ *تم التسجيل!*\n\n👤 اللقب: *${nickname}*\n📱 @${num}\n💰 نقاطك: *0*\n\nاستخدم *.متجر* لتصفح المنتجات 🛒`,
        mentions: [senderJid]
    }, { quoted: message });
}

// ============================================================
// اللقب المسجل للعضو (يُستخدم بدل المنشن بالقنبلة والنووية)
function _nick(jid) {
    return getUser(jid)?.nickname || String(jid).split('@')[0];
}

// تغيير اللقب
// ============================================================
async function handleChangeNickname(sock, chatId, senderJid, rawText, message) {
    if (!await requireRegistered(sock, chatId, senderJid, message)) return;
    const u = getUser(senderJid, chatId);
    if (u.effects?.sabotaged && Date.now() < u.effects.sabotaged.expiresAt) {
        await safeSend(sock, chatId,
            { text: '💀 لقبك مخرّب حالياً، لازم تنتظر لين ينتهي التأثير عشان تغيّر لقبك' },
            { quoted: message });
        return;
    }
    if (!(u.purchases || []).some(p => p.itemId === 'تغيير_اللقب')) {
        await safeSend(sock, chatId,
            { text: '❌ تغيير اللقب يحتاج بطاقة. اشتريها من المتجر بـ 500 نقطة: *.شراء تغيير_اللقب*' },
            { quoted: message });
        return;
    }
    const newNickname = rawText.slice('.تغيير لقب'.length).trim();
    if (!newNickname) {
        await safeSend(sock, chatId,
            { text: '❌ اكتب لقبك الجديد\nمثال: *.تغيير لقب أبو سالم*' },
            { quoted: message });
        return;
    }
    const participants = await _getGroupParticipants(sock, chatId);
    if (participants) {
        const clashJid = _findNicknameOwnerInGroup(participants, newNickname, getAllUsers(chatId), senderJid);
        if (clashJid) {
            await safeSend(sock, chatId,
                { text: `❌ اللقب *${newNickname}* مستخدم من عضو ثاني بنفس القروب، اختر لقب ثاني` },
                { quoted: message });
            return;
        }
    }
    const oldNickname = u.nickname;
    _consumePurchase(senderJid, 'تغيير_اللقب');
    setNickname(senderJid, newNickname, chatId);
    await safeSend(sock, chatId,
        { text: `✅ *تم تغيير لقبك!*\n\n${oldNickname} ← *${newNickname}*` },
        { quoted: message });
}

// ============================================================
// تسجيل/تعديل لقب عضو من قبل المؤسس مباشرة
// .تسجيل لقب @شخص <اللقب>  (أو رد على رسالته)
// ============================================================
async function handleAdminSetNickname(sock, chatId, rawText, message) {
    const target = _getTargetFromMsg(message, rawText);
    if (!target) {
        await safeSend(sock, chatId,
            { text: '❌ حدد الشخص (منشن أو رد على رسالته)\nمثال: *.تسجيل لقب @شخص أبو سالم*' },
            { quoted: message });
        return;
    }
    const nickname = rawText
        .replace(/^\.تسجيل\s+لقب/, '')
        .replace(/@\d+/g, '')
        .trim();
    if (!nickname) {
        await safeSend(sock, chatId,
            { text: '❌ اكتب اللقب\nمثال: *.تسجيل لقب @شخص أبو سالم*' },
            { quoted: message });
        return;
    }
    const normTarget = normalizeShopJid(target);
    const targetNum  = normTarget.split('@')[0];
    const participants = await _getGroupParticipants(sock, chatId);
    if (participants) {
        const clashJid = _findNicknameOwnerInGroup(participants, nickname, getAllUsers(chatId), normTarget);
        if (clashJid) {
            await safeSend(sock, chatId,
                { text: `❌ اللقب *${nickname}* مستخدم من عضو ثاني بنفس القروب، اختر لقب ثاني` },
                { quoted: message });
            return;
        }
    }
    if (!isRegistered(normTarget, chatId)) {
        registerUser(normTarget, nickname, chatId);
        await safeSend(sock, chatId, {
            text: `✅ *تم تسجيل @${targetNum}!*\n👤 اللقب: *${nickname}*\n💰 نقاطه: *0*`,
            mentions: [target]
        }, { quoted: message });
        return;
    }
    const u2 = getUser(normTarget, chatId);
    const oldNickname2 = u2.nickname;
    setNickname(normTarget, nickname);
    await safeSend(sock, chatId, {
        text: `✅ *تم تغيير لقب @${targetNum}!*\n${oldNickname2} ← *${nickname}*`,
        mentions: [target]
    }, { quoted: message });
}

// ============================================================
// حذف تسجيل عضو من قبل المؤسس
// .تسجيل حذف @شخص  (أو رد على رسالته)
// ============================================================
async function handleAdminDeleteRegistration(sock, chatId, rawText, message) {
    const target = _getTargetFromMsg(message, rawText);
    if (!target) {
        await safeSend(sock, chatId,
            { text: '❌ حدد الشخص (منشن أو رد على رسالته)\nمثال: *.تسجيل حذف @شخص*' },
            { quoted: message });
        return;
    }
    const normTarget = normalizeShopJid(target);
    const targetNum   = normTarget.split('@')[0];
    if (!isRegistered(normTarget, chatId)) {
        await safeSend(sock, chatId,
            { text: `⚠️ @${targetNum} غير مسجل أصلاً`, mentions: [target] },
            { quoted: message });
        return;
    }
    const oldNickname = getUser(normTarget, chatId)?.nickname;
    unregisterUser(normTarget, chatId);
    await safeSend(sock, chatId, {
        text: `🗑️ *تم حذف تسجيل @${targetNum}*\n👤 كان لقبه: *${oldNickname}*\n\nيقدر يسجل من جديد بـ *.تسجيل <لقب>*`,
        mentions: [target]
    }, { quoted: message });
}

// ============================================================
// عرض اللقب — لنفسك افتراضياً، أو لشخص ثاني بمنشن/رد
// .لقب
// ============================================================
async function handleViewNickname(sock, chatId, senderJid, message) {
    const target = getTarget(message) || senderJid;
    const normTarget = normalizeShopJid(target);
    const isSelf = normalizeShopJid(senderJid) === normTarget;
    if (!isRegistered(normTarget, chatId)) {
        await safeSend(sock, chatId,
            {
                text: isSelf
                    ? '❌ أنت غير مسجل!\nسجّل نفسك بـ *.تسجيل <لقبك>*'
                    : `❌ @${normTarget.split('@')[0]} غير مسجل بعد`,
                ...(isSelf ? {} : { mentions: [target] })
            },
            { quoted: message });
        return;
    }
    const u = getUser(normTarget, chatId);
    const num = normTarget.split('@')[0];
    await safeSend(sock, chatId, {
        text: isSelf
            ? `🏷️ لقبك الحالي: *${u.nickname}*`
            : `🏷️ لقب @${num}: *${u.nickname}*`,
        mentions: isSelf ? [] : [target]
    }, { quoted: message });
}


async function handleBalance(sock, chatId, senderJid, message) {
    if (!await requireRegistered(sock, chatId, senderJid, message)) return;
    const u    = getUser(senderJid, chatId);
    const num  = senderJid.split('@')[0];
    const date = new Date(u.registeredAt).toLocaleDateString('ar-SA');
    const now  = Date.now();

    // التأثيرات النشطة
    const effects = [];
    if (u.effects?.shield?.count > 0)
        effects.push(`🛡️ ${u.effects.shield.count} درع/دروع نشطة (كل وحدة تصد هجوم واحد وتنكسر)`);
    if (u.effects?.shopMuted && now < u.effects.shopMuted.expiresAt)
        effects.push(`🔇 مكتوم (${_timeLeft(u.effects.shopMuted.expiresAt)})`);
    if (u.effects?.shopBanned && now < u.effects.shopBanned.expiresAt)
        effects.push(`🚫 محظور من المتجر (${_timeLeft(u.effects.shopBanned.expiresAt)})`);
    if (u.effects?.sabotaged && now < u.effects.sabotaged.expiresAt)
        effects.push(`💀 لقب مخرّب (${_timeLeft(u.effects.sabotaged.expiresAt)})`);
    if (u.effects?.nameTag   && now < u.effects.nameTag.expiresAt)
        effects.push(`🏷️ لقب بالقروب (${_timeLeft(u.effects.nameTag.expiresAt)})`);

    const effectsLine = effects.length ? `│  ⚡ تأثيرات: ${effects.join(' | ')}\n` : '';
    const couponsLine = (u.coupons?.length)
        ? `│  🎟️ قسائم: ${u.coupons.length} قسيمة\n` : '';
    const renewalLine = `│  ⏳ تجديد المتجر خلال: *${_timeLeft(getNextWeekReset())}*\n`;

    await safeSend(sock, chatId, {
        text: `╭─「 👤 *بطاقتك* 」\n│\n│  اللقب: *${u.nickname}*\n│  📱 @${num}\n│  💰 النقاط الكلية: *${u.coins}*\n│  📅 هذا الأسبوع: *${u.weeklyCoins || 0}*\n│  🛒 مشتريات: ${u.purchases.length}\n${effectsLine}${couponsLine}${renewalLine}│  📆 انضم: ${date}\n╰──────────────────`,
        mentions: [senderJid]
    }, { quoted: message });
}

function _timeLeft(expiresAt) {
    const ms   = expiresAt - Date.now();
    if (ms <= 0) return 'منتهي';
    const h    = Math.floor(ms / 3600000);
    const m    = Math.floor((ms % 3600000) / 60000);
    return h > 0 ? `${h}س ${m}د` : `${m}د`;
}

// ============================================================
// مشترياتي
// ============================================================
async function handlePurchaseHistory(sock, chatId, senderJid, message) {
    if (!await requireRegistered(sock, chatId, senderJid, message)) return;
    const u = getUser(senderJid, chatId);
    if (!u.purchases.length) {
        await safeSend(sock, chatId,
            { text: '📋 ما اشتريت شيء بعد!\n*.متجر* لتصفح المنتجات' },
            { quoted: message });
        return;
    }
    const last = u.purchases.slice(-10).reverse();
    const lines = last.map((p, i) => {
        const d = new Date(p.at).toLocaleDateString('ar-SA');
        return `${i+1}. *${p.itemName}* ← ${p.price} نقطة (${d})`;
    }).join('\n');
    await safeSend(sock, chatId,
        { text: `🛒 *آخر ${last.length} مشتريات لـ ${u.nickname}*\n\n${lines}` },
        { quoted: message });
}

// ============================================================
// مخزني — العناصر اللي عندك حالياً وجاهزة للاستخدام
// (تختلف عن "مشترياتي" اللي هو سجل تاريخي فقط)
// ============================================================
// الأنواع اللي تتفعّل تلقائياً وقت الشراء وما تحتاج .استخدم — ما نعرضها كعناصر "بانتظار التفعيل"
function _isAutoActivateType(type) {
    return type === 'bet' || type === 'shield' || type === 'vip' || !!PERM_ITEMS[type];
}

async function handleMyInventory(sock, chatId, senderJid, message) {
    if (!await requireRegistered(sock, chatId, senderJid, message)) return;
    const u = getUser(senderJid, chatId);
    const inv = getInventory(chatId);
    const pending = u.purchases.filter(p => !_isAutoActivateType(inv[p.itemId]?.type));
    if (!pending.length) {
        await safeSend(sock, chatId,
            { text: '🎒 مخزنك فارغ حالياً!\n*.متجر* لتصفح المنتجات و*.شراء <ID>* للشراء' },
            { quoted: message });
        return;
    }
    // تجميع العناصر الغير مستهلكة حسب itemId مع العدد
    const grouped = {};
    for (const p of pending) {
        if (!grouped[p.itemId]) grouped[p.itemId] = { name: p.itemName, count: 0 };
        grouped[p.itemId].count++;
    }
    const lines = Object.entries(grouped).map(([id, g]) => {
        const emoji = inv[id]?.emoji || '📦';
        return `${emoji} *${g.name}*\n   🆔 \`${id}\`  📦 الكمية: *${g.count}*`;
    }).join('\n\n');
    await safeSend(sock, chatId, {
        text: `╭─「 🎒 *مخزن ${u.nickname}* 」\n\n${lines}\n\n╰──────────────────\n💡 *.استخدم <ID> @هدف* لتفعيل العنصر`,
    }, { quoted: message });
}


async function handleMyCoupons(sock, chatId, senderJid, message) {
    if (!await requireRegistered(sock, chatId, senderJid, message)) return;
    const coupons = getCoupons(senderJid, chatId);
    if (!coupons.length) {
        await safeSend(sock, chatId,
            { text: '🎟️ ما عندك قسائم خصم\nاشتر *صندوق منخفض المستوى* للحصول على قسيمة!' },
            { quoted: message });
        return;
    }
    const lines = coupons.map((c, i) => `${i+1}. خصم *${c.discount}%*`).join('\n');
    await safeSend(sock, chatId,
        { text: `🎟️ *قسائمك (${coupons.length})*\n\n${lines}\n\n💡 القسيمة تُطبّق تلقائياً على أول شراء` },
        { quoted: message });
}

// ============================================================
// صلاحياتي — عرض الصلاحيات المؤقتة المفعّلة والمتبقية
// ============================================================
async function handleMyPermissions(sock, chatId, senderJid, message) {
    if (!await requireRegistered(sock, chatId, senderJid, message)) return;

    const inv = getInventory(chatId);
    const nameByType = {};
    for (const item of Object.values(inv)) {
        if (item.type) nameByType[item.type] = { name: item.name, emoji: item.emoji };
    }

    const lines = [];
    for (const key of Object.keys(PERM_ITEMS)) {
        const perm = PERM_ITEMS[key];
        const expiresAt = getPermissionExpiry(senderJid, key, chatId);
        const meta = nameByType[key] || { name: key, emoji: '⏳' };
        if (expiresAt) {
            lines.push(`${meta.emoji} *${meta.name}* — متبقي: ${_timeLeft(expiresAt)}\n   ┗ ${perm.usage}`);
        } else {
            lines.push(`⬜ *${meta.name}* — غير مفعّلة`);
        }
    }

    await safeSend(sock, chatId, {
        text: `╭─「 ⏳ *صلاحياتك المؤقتة* 」\n│\n${lines.map(l => '│  ' + l.replace(/\n/g, '\n│  ')).join('\n│\n')}\n╰──────────────────\n📌 اشترِ صلاحية جديدة بـ *.متجر*`
    }, { quoted: message });
}

// ============================================================
// تمديد — يضيف ساعات على صلاحية مؤقتة نشطة مقابل نقاط إضافية
// ============================================================
async function handleExtendPermission(sock, chatId, senderJid, rawText, message) {
    if (!await requireRegistered(sock, chatId, senderJid, message)) return;
    if (isShopBanned(senderJid, chatId)) {
        await safeSend(sock, chatId, { text: '🚫 أنت محظور من استخدام المتجر!' }, { quoted: message });
        return;
    }

    const parts   = rawText.replace(/^\.تمديد\s*/i, '').trim().split(/\s+/).filter(Boolean);
    const itemId  = parts[0];
    const hours   = parseInt(parts[1], 10);

    if (!itemId || !hours || hours <= 0) {
        await safeSend(sock, chatId, {
            text: '❌ الصيغة: *.تمديد <رمز الصلاحية> <عدد الساعات>*\nمثال: *.تمديد سونا 3*\n\nاعرض رموز صلاحياتك بـ *.صلاحياتي* أو *.متجر*'
        }, { quoted: message });
        return;
    }

    const inv  = getInventory(chatId);
    const item = inv[itemId];
    if (!item || !PERM_ITEMS[item.type]) {
        await safeSend(sock, chatId, { text: '❌ هذا الرمز مو صلاحية مؤقتة قابلة للتمديد' }, { quoted: message });
        return;
    }

    const key = item.type;
    if (!hasPermission(senderJid, key, chatId)) {
        await safeSend(sock, chatId, {
            text: `❌ ما عندك صلاحية ${item.emoji} *${item.name}* مفعّلة حالياً.\n📌 اشترِها أولاً بـ *.شراء ${itemId}*`
        }, { quoted: message });
        return;
    }

    const pricePerHour = Math.max(1, Math.ceil(item.currentPrice / 24));
    const cost = pricePerHour * hours;
    const coins = getUserCoins(senderJid, chatId);

    if (coins < cost) {
        await safeSend(sock, chatId, {
            text: `❌ نقاطك غير كافية!\n💰 التكلفة: *${cost}* نقطة (${pricePerHour} نقطة/ساعة)\n💳 رصيدك: *${coins}*`
        }, { quoted: message });
        return;
    }

    removeCoins(senderJid, cost, chatId);
    extendPermission(senderJid, key, hours * 60 * 60 * 1000);
    const newExpiry = getPermissionExpiry(senderJid, key, chatId);

    await safeSend(sock, chatId, {
        text: `✅ تم تمديد صلاحية ${item.emoji} *${item.name}* بمقدار *${hours} ساعة*!\n💰 خُصم: ${cost} نقطة\n⏳ الوقت المتبقي الآن: *${_timeLeft(newExpiry)}*`
    }, { quoted: message });
}

// ============================================================
// المتجر
// ============================================================
const CATEGORY_MAP = {
    gun: '⚔️ الهجوم', sabotage: '⚔️ الهجوم', steal: '⚔️ الهجوم', shop_ban: '⚔️ الهجوم', bomb: '⚔️ الهجوم',
    shield: '🛡️ الحماية',
    falcon: '🔍 المعلومات',
    visit: '🗺️ خاص',
    transfer: '💳 الأدوات',
    name_tag: '🎨 التجميل', group_pic: '🎨 التجميل', group_photo: '🎨 التجميل', bot_pic: '🎨 التجميل', nick_card: '🎨 التجميل',
    loot_box: '🎁 الصناديق', mid_box: '🎁 الصناديق', high_box: '🎁 الصناديق',
    perm_tiktok_edit: '⏳ صلاحيات مؤقتة', perm_sticker: '⏳ صلاحيات مؤقتة',
    perm_tiktok_search: '⏳ صلاحيات مؤقتة', perm_music: '⏳ صلاحيات مؤقتة',
    perm_sona: '⏳ صلاحيات مؤقتة',
    perm_link_dl: '⏳ صلاحيات مؤقتة',
    perm_extract: '⏳ صلاحيات مؤقتة', perm_sticker_img: '⏳ صلاحيات مؤقتة',
    bet: '🎰 الرهانات',
    vip: '👑 صلاحية النخبة',
};
const CATEGORY_ORDER = ['⚔️ الهجوم', '🛡️ الحماية', '🔍 المعلومات', '🎨 التجميل', '🎁 الصناديق', '💳 الأدوات', '🗺️ خاص', '⏳ صلاحيات مؤقتة', '🎰 الرهانات', '👑 صلاحية النخبة', '📦 أخرى'];

async function handleShopList(sock, chatId, senderJid, message) {
    const inv   = getInventory(chatId);
    const items = Object.entries(inv);


    if (!items.length) {
        await safeSend(sock, chatId, { text: '🏪 المتجر فارغ حالياً!' }, { quoted: message });
        return;
    }
    // حساب الخصم من أول قسيمة متاحة (إن وجدت)، أو خصم النخبة الدائم 50% إن كان العضو نخبة (وليس مؤسساً — المؤسس مجاني أصلاً)
    const coupons = getCoupons(senderJid, chatId);
    const couponDiscount = (coupons.length > 0) ? coupons[0].discount : 0;
    const eliteDiscount = (!isOwner(senderJid) && isElite(senderJid)) ? 50 : 0;
    const discount = Math.max(couponDiscount, eliteDiscount);

    // تجميع حسب التصنيف (حسب النوع الداخلي type، مو id، عشان id ممكن يكون عربي مخصص)
    const byCategory = {};
    for (const [id, item] of items) {
        if (item.type === 'bet') continue; // الرهان اتشال من المتجر — صار أمر مباشر *.رهان <مبلغ>*
        if (isMysteryPoolItem(id)) continue; // عناصر المتجر الغامض ما تظهر بالقوائم العادية أبداً — تظهر بسطرها الخاص بالأسفل بس
        const cat = CATEGORY_MAP[item.type || id] || '📦 أخرى';
        if (!byCategory[cat]) byCategory[cat] = [];
        let priceStr = `${item.currentPrice}`;
        if (discount > 0) {
            const afterMember = Math.max(1, Math.ceil(item.currentPrice * (1 - discount / 100)));
            priceStr = `${afterMember} ~~${item.currentPrice}~~`;
        }
        const stockStr = item.stock === -1 ? '' : `  📦 ${item.stock} متبقي`;
        byCategory[cat].push(
            `┌ ${item.emoji} *${item.name}*\n└ 🏷️ \`${id}\`   💰 *${priceStr}*${stockStr}`
        );
    }

    const sections = CATEGORY_ORDER
        .filter(cat => byCategory[cat])
        .map(cat => `『 ${cat} 』\n${byCategory[cat].join('\n\n')}`)
        .join('\n\n');

    const discountLine = discount > 0
        ? (eliteDiscount >= couponDiscount
            ? `\n💎 عندك خصم النخبة *${discount}%* — يتطبق تلقائياً على كل عملية شراء\n`
            : `\n🎟️ عندك خصم *${discount}%* — يتطبق تلقائي على أول عملية شراء\n`)
        : '';

    // 👑 أعضاء VIP النشطين حالياً — يظهرون بأعلى المتجر
    const vipJids = getActiveVipJids(chatId);
    // نعرض الألقاب المسجلة بدل المنشن (بدون ما نزعج الأعضاء بإشعارات)
    const vipNames = vipJids
        .map(j => getUser(j)?.nickname)
        .filter(Boolean);
    const vipLine = vipNames.length
        ? `👑 *أعضاء VIP:* ${vipNames.join(' ، ')}\n`
        : '';

    // 📈 احتكار السوق — تنبيه لو فعّال حالياً
    const monoInfo = getMonopolyInfo();
    const monopolyLine = monoInfo
        ? `\n📈 *احتكار السوق فعّال!* كل الأسعار مرفوعة *${monoInfo.pct}%* حتى ${new Date(monoInfo.expiresAt).toLocaleString('ar-SA', { hour: '2-digit', minute: '2-digit' })}\n`
        : '';

    // 🎁 المتجر الغامض — منتج واحد عشوائي من فئة "أخرى" يتغير تلقائياً كل يوم، بسعره العادي (بدون خصم إضافي)
    const mystery = getFeaturedDiscount();
    const mysteryItem = mystery?.itemId ? inv[mystery.itemId] : null;
    let mysteryLine = '';
    if (mysteryItem) {
        let mysteryPriceStr = `${mysteryItem.currentPrice}`;
        if (discount > 0) {
            const afterMember = Math.max(1, Math.ceil(mysteryItem.currentPrice * (1 - discount / 100)));
            mysteryPriceStr = `${afterMember} ~~${mysteryItem.currentPrice}~~`;
        }
        mysteryLine = `🎁 『 *المتجر الغامض* 』 (عرض اليوم بس!)\n┌ ${mysteryItem.emoji} *${mysteryItem.name}*\n└ 🏷️ \`${mystery.itemId}\`   💰 *${mysteryPriceStr}*\n`;
    }

    await safeSend(sock, chatId, {
        text:
`┏━━━━━━━━━━━━━┓
       🏪  *المتجر*
┗━━━━━━━━━━━━━┛
${vipLine}${discountLine}${monopolyLine}
${mysteryLine}
🌾 *المزرعة* — ازرع واحصد وربّي حيوانات واجمع محاصيل تقدر تبيعها لاحقاً
└ 🏷️ *.مزرعة* لعرض كل أوامرها

💰 *بيع الأغراض* — بيع محاصيل/منتجات مزرعتك مقابل نقاط
└ 🏷️ *.مزرعة بيع <ID> <عدد>*

🥤 *المصنع* — اصنع مشروبات وشحنها للزبائن واكسب نقاط
└ 🏷️ *.مصنع* لعرض كل أوامره

🏰 *المملكة* — ابنِ مملكتك ودرّب جيش وهاجم الأعضاء واغنم نقاطهم
└ 🏷️ *.مملكة* لعرض كل أوامرها

📊 *الإحصائيات* — تفاعل القروب اليومي (رسائل، فعاليات، نقاط، الأعضاء الأكثر تفاعلاً)
└ 🏷️ *.احصائيات*   💰 *${STATS_COMMAND_COST} نقطة*

━━━━━━━━━━━━━━━
${sections}

━━━━━━━━━━━━━━━
🛒 شراء: *.شراء <الرمز>*
🎯 استخدام: *.استخدم <الرمز> @هدف*
🏦 بنك: *.بنك* | *.بنك ايداع <مبلغ>* | *.بنك سحب*`
    }, { quoted: message });
}

// ============================================================
// الشراء
// ============================================================
// أنواع ما يفيد تشتري منها أكثر من وحدة بنفس اللحظة (صلاحية مؤقتة/عضوية تُفعَّل وتُجدَّد بالوقت مو بالعدد)
const NO_MULTI_BUY_TYPES = new Set([
    'vip',
    'perm_tiktok_edit', 'perm_sticker', 'perm_tiktok_search', 'perm_music', 'perm_sona', 'perm_link_dl',
    'perm_extract', 'perm_sticker_img'
]);
const MAX_BUY_QUANTITY = 50;

async function handleBuy(sock, chatId, senderJid, rawText, message) {
    const args    = rawText.slice('.شراء'.length).trim().split(/\s+/).filter(Boolean);
    const itemId  = args[0];
    let quantity  = 1;
    if (args[1]) {
        const q = parseInt(args[1], 10);
        if (!isNaN(q) && q > 0) quantity = Math.min(q, MAX_BUY_QUANTITY);
    }
    if (!itemId) {
        await safeSend(sock, chatId,
            { text: '❌ اكتب ID المنتج\nمثال: *.شراء مسدس*\nولشراء أكثر من وحدة بنفس الأمر: *.شراء مسدس 3*' },
            { quoted: message });
        return;
    }

    // 🎰 الرهان اتشال كلياً من المتجر — صار أمر مباشر بدل الشراء
    const invPre = getInventory(chatId);
    if (invPre[itemId]?.type === 'bet') {
        await safeSend(sock, chatId,
            { text: '🎰 نظام الرهان تغيّر!\nما عاد يُشترى من المتجر — استخدم الأمر المباشر:\n*.رهان <مبلغ>*\n\nمثال: *.رهان 100*' },
            { quoted: message });
        return;
    }

    // 🎁 عناصر المتجر الغامض — يُسمح بشرائها بس يوم ما تكون هي المعروضة اليوم
    if (isMysteryPoolItem(itemId)) {
        const today = getFeaturedDiscount();
        if (!today || today.itemId !== itemId) {
            await safeSend(sock, chatId,
                { text: `🎁 هذا المنتج من المتجر الغامض — يتوفر للشراء بس باليوم اللي يظهر فيه بقائمة *.متجر*` },
                { quoted: message });
            return;
        }
    }

    // صلاحيات مؤقتة/VIP ما يفيد شراء أكثر من وحدة منها بنفس اللحظة
    if (invPre[itemId] && NO_MULTI_BUY_TYPES.has(invPre[itemId].type)) {
        quantity = 1;
    }

    // ─── مؤسس فقط → الشراء مجاناً بدون خصم نقاط ────────────────────────────
    // (النخبة صار عندهم خصم 50% بدل المجاني الكامل — يُطبَّق أدناه بالمسار العادي)
    const isFreeUser = isOwner(senderJid);
    // النخبة (وليسوا مؤسسين) يحصلون على خصم 50% دائم على كل شيء
    const isEliteDiscountUser = !isFreeUser && isElite(senderJid);
    if (isFreeUser) {
        const inv = getInventory(chatId);
        const item = inv[itemId];
        if (!item) {
            await safeSend(sock, chatId, { text: `❌ المنتج \`${itemId}\` غير موجود` }, { quoted: message });
            return;
        }
        if (item.stock === 0) {
            await safeSend(sock, chatId, { text: '😔 نفذ المخزون!' }, { quoted: message });
            return;
        }
        // صلاحيات مؤقتة → فعّل مباشرة بدون حاجة تسجيل أو نقاط
        const perm = PERM_ITEMS[item.type];
        if (perm) {
            recordPurchase(senderJid, itemId);
            grantPermission(senderJid, perm.key, DAY_MS, chatId);
            await safeSend(sock, chatId, {
                text: `👑 *شراء مجاني!*\n\n${item.emoji} *${item.name}*\n💰 المدفوع: *0 نقطة* (مؤسس)\n\n⏳ الصلاحية فعّالة لمدة *24 ساعة*\n📌 استخدم الأمر مباشرة:\n*${perm.usage}*`,
                mentions: [senderJid]
            }, { quoted: message });
            return;
        }
        // 🛡️ درع → يتفعّل مباشرة عند الشراء ويتكدّس فوق أي دروع عندك (بدون .استخدم)
        if (item.type === 'shield') {
            for (let i = 0; i < quantity; i++) recordPurchase(senderJid, itemId);
            if (!await requireRegistered(sock, chatId, senderJid, message)) return;
            setShield(senderJid, quantity, chatId);
            // نمسح أي أثر لعمليات الشراء المسجّلة لهذا العنصر فوراً — الدرع تفعّل مباشرة هنا،
            // فلو ضلت سجلات شراء موجودة، أمر .استخدم القديم يقدر يفعّلها مرة ثانية ويصير عندك دروع مضاعفة
            for (let i = 0; i < quantity; i++) _consumePurchase(senderJid, itemId);
            const total = getShieldCount(senderJid, chatId);
            const qtyNote = quantity > 1 ? ` (${quantity} وحدات)` : '';
            await safeSend(sock, chatId, {
                text: `👑 *شراء مجاني!*${qtyNote}\n\n${item.emoji} *${item.name}*\n💰 المدفوع: *0 نقطة* (مؤسس)\n\n🛡️ الدرع مفعّل مباشرة! عندك الحين *${total}* درع/دروع نشطة — كل وحدة تصد هجوم واحد.`,
                mentions: [senderJid]
            }, { quoted: message });
            return;
        }
        // 👑 VIP → يفعّل كل الصلاحيات المؤقتة دفعة واحدة لمدة أسبوع (بدون .استخدم)
        if (item.type === 'vip') {
            recordPurchase(senderJid, itemId);
            if (!await requireRegistered(sock, chatId, senderJid, message)) return;
            for (const key of Object.keys(PERM_ITEMS)) grantPermission(senderJid, key, WEEK_MS, chatId);
            grantPermission(senderJid, 'vip_status', WEEK_MS, chatId);
            await safeSend(sock, chatId, {
                text: `👑 *شراء مجاني!*\n\n${item.emoji} *${item.name}*\n💰 المدفوع: *0 نقطة* (مؤسس)\n\n⭐ كل الصلاحيات المؤقتة فعّالة الحين لمدة *أسبوع كامل*!\n🎟️ + خصم *10%* على كل مشترياتك طول الأسبوع!`,
                mentions: [senderJid]
            }, { quoted: message });
            return;
        }
        // منتجات أخرى (مسدس، تخريب...) → يحتاج تسجيل ولكن بدون خصم نقاط
        if (!await requireRegistered(sock, chatId, senderJid, message)) return;
        // نحفظ الرصيد الحالي ثم نضبطه ليكفي للشراء (بدون أي تأثير على weeklyCoins)
        const coinsBefore = getUserCoins(senderJid, chatId);
        const buffer = item.currentPrice * quantity + 1000;
        if (coinsBefore < buffer) {
            setCoins(senderJid, buffer, chatId);
        }
        const result = purchaseItem(senderJid, itemId, { quantity });
        // نُعيد الرصيد الأصلي دائماً بعد العملية (صافي الخصم = 0)
        setCoins(senderJid, coinsBefore, chatId);
        if (result.ok) {
            for (let i = 0; i < result.quantity; i++) recordPurchase(senderJid, itemId);
            const qtyNote = result.quantity > 1 ? ` (${result.quantity} وحدات)` : '';
            await safeSend(sock, chatId, {
                text: `👑 *شراء مجاني!*${qtyNote}\n\n${result.item.emoji} *${result.item.name}*\n💰 المدفوع: *0 نقطة* (مؤسس)\n\n استخدم *.استخدم ${itemId} @هدف* لتفعيله 🎯`,
                mentions: [senderJid]
            }, { quoted: message });
        } else {
            const msgs = { notFound: `❌ المنتج \`${itemId}\` غير موجود`, outOfStock: '😔 نفذ المخزون!' };
            await safeSend(sock, chatId, { text: msgs[result.reason] || '❌ فشل الشراء' }, { quoted: message });
        }
        return;
    }

    // ─── النخبة → الاسطورة مجاناً، وباقي المنتجات بخصم النخبة ─────────────
    if (isEliteDiscountUser) {
        const eliteItem = getInventory(chatId)[itemId];
        if (!eliteItem) {
            await safeSend(sock, chatId, { text: `❌ المنتج \`${itemId}\` غير موجود` }, { quoted: message });
            return;
        }
        if (eliteItem.stock === 0) {
            await safeSend(sock, chatId, { text: '😔 نفذ المخزون!' }, { quoted: message });
            return;
        }
        if (eliteItem.type === 'vip' || itemId === 'الاسطورة') {
            if (!await requireRegistered(sock, chatId, senderJid, message)) return;
            for (const key of Object.keys(PERM_ITEMS)) grantPermission(senderJid, key, WEEK_MS, chatId);
            grantPermission(senderJid, 'vip_status', WEEK_MS, chatId);
            recordPurchase(senderJid, itemId);
            await safeSend(sock, chatId, {
                text: `💎 *هدية النخبة!*\n\n${eliteItem.emoji} *${eliteItem.name}*\n💰 المدفوع: *0 نقطة*\n\n⭐ كل الصلاحيات فعّالة لمدة *أسبوع كامل*!\n🎟️ خصم VIP 10% على المشتريات الأخرى.`,
                mentions: [senderJid]
            }, { quoted: message });
            return;
        }
    }

    // ─── مستخدم عادي → الشراء بالنقاط ──────────────────────────────────────
    if (!await requireRegistered(sock, chatId, senderJid, message)) return;
    if (isShopBanned(senderJid, chatId)) {
        await safeSend(sock, chatId,
            { text: '🚫 أنت محظور من استخدام المتجر مؤقتاً!' },
            { quoted: message });
        return;
    }

    const eliteDiscountPct = isEliteDiscountUser ? 50 : 0;
    const result = purchaseItem(senderJid, itemId, { eliteDiscount: eliteDiscountPct, quantity });
    if (!result.ok) {
        const msgs = {
            notRegistered: '❌ غير مسجل',
            notFound     : `❌ المنتج \`${itemId}\` غير موجود`,
            outOfStock   : result.available > 0 ? `😔 المخزون المتوفر بس *${result.available}*` : '😔 نفذ المخزون!',
            noCoins      : `💸 ما يكفي نقاط! تحتاج ${result.need} نقطة إضافية`
        };
        await safeSend(sock, chatId, { text: msgs[result.reason] || '❌ فشل' }, { quoted: message });
        return;
    }
    if (result.ok) for (let i = 0; i < result.quantity; i++) recordPurchase(senderJid, itemId);
    const couponNote = result.couponUsed
        ? `\n🎟️ خصم ${result.couponUsed.discount}% طُبِّق!`
        : (result.vipDiscountApplied ? `\n👑 خصم VIP ${result.vipDiscountApplied}% طُبِّق!`
        : (result.eliteDiscountApplied ? `\n💎 خصم النخبة ${result.eliteDiscountApplied}% طُبِّق!` : ''));
    const mysteryNote = result.featuredDiscountApplied ? `\n🎁 هذا كان منتج المتجر الغامض المعروض اليوم!` : '';
    const num = senderJid.split('@')[0];
    const qtyNote = result.quantity > 1 ? ` (${result.quantity} وحدات)` : '';

    const perm = PERM_ITEMS[result.item.type];
    if (perm) {
        grantPermission(senderJid, perm.key, DAY_MS, chatId);
        await safeSend(sock, chatId, {
            text: `✅ *تم الشراء وتفعيل الصلاحية مباشرة!*\n\n${result.item.emoji} *${result.item.name}*\n💰 المدفوع: ${result.finalPrice} نقطة${couponNote}${mysteryNote}\n💼 المتبقي: *${result.remaining}*\n\n⏳ الصلاحية فعّالة لمدة *24 ساعة* من الآن.\n📌 استخدم الأمر مباشرة:\n*${perm.usage}*\n\n@${num}`,
            mentions: [senderJid]
        }, { quoted: message });
        return;
    }

    // 🛡️ درع — يتفعّل مباشرة عند الشراء ويتكدّس فوق أي دروع عندك (بدون .استخدم)
    // كل وحدة تصد هجوم واحد بس — لو اشتريت 10، تصير محمي 10 مرات
    if (result.item.type === 'shield') {
        setShield(senderJid, result.quantity, chatId);
        // نمسح سجلات هذه العملية فوراً — الدرع تفعّل هنا مباشرة عند الشراء، فلو ضلت
        // سجلات شراء موجودة بقائمة مشترياته، أمر .استخدم القديم يقدر يفعّلها مرة
        // ثانية على نفس الشراء ويصير عندك دروع مضاعفة (تكرار التفعيل)
        for (let i = 0; i < result.quantity; i++) _consumePurchase(senderJid, itemId);
        const total = getShieldCount(senderJid, chatId);
        await safeSend(sock, chatId, {
            text: `✅ *تم الشراء وتفعيل الدرع مباشرة!*${qtyNote}\n\n${result.item.emoji} *${result.item.name}*\n💰 المدفوع: ${result.finalPrice} نقطة${couponNote}${mysteryNote}\n💼 المتبقي: *${result.remaining}*\n\n🛡️ عندك الحين *${total}* درع/دروع نشطة — كل وحدة تصد هجوم واحد.\n\n@${num}`,
            mentions: [senderJid]
        }, { quoted: message });
        return;
    }

    // 👑 VIP — يفعّل كل الصلاحيات المؤقتة دفعة واحدة لمدة أسبوع (بدون .استخدم)
    if (result.item.type === 'vip') {
        for (const key of Object.keys(PERM_ITEMS)) grantPermission(senderJid, key, WEEK_MS, chatId);
        grantPermission(senderJid, 'vip_status', WEEK_MS, chatId);
        await safeSend(sock, chatId, {
            text: `✅ *تم الشراء وتفعيل VIP مباشرة!*\n\n${result.item.emoji} *${result.item.name}*\n💰 المدفوع: ${result.finalPrice} نقطة${couponNote}\n💼 المتبقي: *${result.remaining}*\n\n⭐ كل الصلاحيات المؤقتة فعّالة الحين لمدة *أسبوع كامل*!\n🎟️ + خصم *10%* على كل مشترياتك طول الأسبوع!\n\n@${num}`,
            mentions: [senderJid]
        }, { quoted: message });
        return;
    }

    await safeSend(sock, chatId, {
        text: `✅ *تم الشراء!*${qtyNote}\n\n${result.item.emoji} *${result.item.name}*\n💰 المدفوع: ${result.finalPrice} نقطة${couponNote}${mysteryNote}\n💼 المتبقي: *${result.remaining}*\n\n@${num} استخدم *.استخدم ${itemId} @هدف* لتفعيله 🎯`,
        mentions: [senderJid]
    }, { quoted: message });
}

// ============================================================
// 🎰 الرهان — أمر مباشر  .رهان <مبلغ>
// (اتشال كلياً من المتجر بناءً على طلب المالك — صار أمر مباشر بدل شراء عنصر)
// احتمال 50/50: تربح ← تسترجع مبلغك + تربح مثله (يعني تتضاعف نقاطك المراهَن بها)
//               تخسر ← تخسر مبلغ الرهان فقط، ما يتأثر باقي رصيدك
// ملاحظة: لا يُعفى منه المؤسس ولا النخبة ولا يُطبَّق عليه أي خصم — الميكانيكية
// تتطلب مخاطرة نقاط فعلية من رصيد المستخدم نفسه.
// ============================================================
// قفل لكل مستخدم (لكل قروب) يمنع تنفيذ أكثر من رهان بالتوازي لنفس الشخص —
// يسد ثغرة الـ race condition اللي كانت تسمح بإرسال أكثر من .رهان بسرعة
// وتخصم مبلغ أقل من المفروض (لأن فحص الرصيد والخصم ما كانا ذرّيين/atomic)
const _betLocks = new Set();

async function handleBetCommand(sock, chatId, senderJid, rawText, message) {
    if (!await requireRegistered(sock, chatId, senderJid, message)) return;
    if (isShopBanned(senderJid, chatId)) {
        await safeSend(sock, chatId,
            { text: '🚫 أنت محظور من استخدام المتجر!' },
            { quoted: message });
        return;
    }

    const amtStr = rawText.slice('.رهان'.length).trim();
    const amount = parseInt(amtStr, 10);
    if (!amtStr || isNaN(amount) || amount <= 0) {
        await safeSend(sock, chatId,
            { text: '❌ الصيغة: *.رهان <مبلغ>*\nمثال: *.رهان 100*' },
            { quoted: message });
        return;
    }
    const MAX_BET_AMOUNT = 49999;
    if (amount > MAX_BET_AMOUNT) {
        await safeSend(sock, chatId,
            { text: `❌ أقصى مبلغ رهان مسموح به هو *${MAX_BET_AMOUNT}* نقطة` },
            { quoted: message });
        return;
    }

    const lockKey = `${senderJid}|${chatId}`;
    if (_betLocks.has(lockKey)) {
        await safeSend(sock, chatId,
            { text: '⏳ رهانك السابق لسا يتنفذ، خله يخلص أول' },
            { quoted: message });
        return;
    }
    _betLocks.add(lockKey);

    try {
        const balance = getUserCoins(senderJid, chatId);
        if (balance < amount) {
            await safeSend(sock, chatId,
                { text: `💸 رصيدك (${balance}) أقل من مبلغ الرهان (${amount})` },
                { quoted: message });
            return;
        }

        const num = senderJid.split('@')[0];
        const win = Math.random() < 0.5;

        if (win) {
            addCoins(senderJid, amount, chatId);
            const newBalance = getUserCoins(senderJid, chatId);
            await safeSend(sock, chatId, {
                text: `🎰 *ربحت الرهان!* 🎉\n\n💰 مبلغ الرهان: ${amount} نقطة\n\n✨ *الحظ حالفك — ربحت مثل مبلغ رهانك!*\n📈 +${amount} نقطة\n💼 رصيدك الحالي: *${newBalance}*\n\n@${num} استمر تراهن! 🍀`,
                mentions: [senderJid]
            }, { quoted: message });
        } else {
            removeCoins(senderJid, amount, chatId);
            const newBalance = getUserCoins(senderJid, chatId);
            await safeSend(sock, chatId, {
                text: `💀 *خسرت الرهان!*\n\n💰 مبلغ الرهان: ${amount} نقطة\n\n☠️ *ما حالفك الحظ هذي المرة*\n💼 رصيدك الحالي: *${newBalance}*\n\n@${num} حظ أفضل في المرة القادمة 😅`,
                mentions: [senderJid]
            }, { quoted: message });
        }
    } finally {
        _betLocks.delete(lockKey);
    }
}

// ============================================================
// 📊 الإحصائيات — أمر مباشر  .احصائيات  (100 نقطة)
// يعرض تفاعل القروب من آخر 22:00 بتوقيت الجزائر إلى الآن (الفترة الحالية،
// وتتصفر تلقائياً كل يوم الساعة 22:00 جزائر).
// ============================================================
async function handleStatsCommand(sock, chatId, senderJid, message) {
    if (!await requireRegistered(sock, chatId, senderJid, message)) return;
    if (isShopBanned(senderJid, chatId)) {
        await safeSend(sock, chatId,
            { text: '🚫 أنت محظور من استخدام المتجر مؤقتاً!' },
            { quoted: message });
        return;
    }

    const balance = getUserCoins(senderJid, chatId);
    if (balance < STATS_COMMAND_COST) {
        await safeSend(sock, chatId,
            { text: `💸 تحتاج *${STATS_COMMAND_COST}* نقطة لعرض الإحصائيات (رصيدك: ${balance})` },
            { quoted: message });
        return;
    }
    removeCoins(senderJid, STATS_COMMAND_COST, chatId);

    const stats = getGroupStats(chatId, STATS_THRESHOLD);
    const fmtTime = ts => new Date(ts).toLocaleString('ar-DZ', {
        timeZone: 'Africa/Algiers', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit'
    });

    const topLines = stats.activeUsers.length
        ? stats.activeUsers.map(([jid, count], i) => {
            const u = getUser(jid);
            const name = u?.nickname || jid.split('@')[0];
            return `${i + 1}. ${name} — ${count} رسالة`;
        }).join('\n')
        : `— محدش تجاوز ${stats.threshold} رسالة لسا —`;

    await safeSend(sock, chatId, {
        text:
`📊 *إحصائيات القروب*
🕙 من ${fmtTime(stats.periodStart)} إلى ${fmtTime(stats.periodEnd)} (بتوقيت الجزائر)

💬 عدد الرسائل: *${stats.messages}*
🎯 عدد الفعاليات: *${stats.activities}*
💰 إجمالي النقاط المكتسبة: *${stats.points}*
🔥 أعضاء فوق ${stats.threshold} رسالة: *${stats.activeUsers.length}*

${topLines}

💸 المدفوع: *${STATS_COMMAND_COST}* نقطة | 💼 المتبقي: *${getUserCoins(senderJid, chatId)}*`,
        mentions: stats.activeUsers.map(([jid]) => jid)
    }, { quoted: message });
}

// ============================================================
// تنفيذ انتهاء المؤقتات (لقب/كتم) — تُستدعى من setTimeout العادي
// وأيضاً من الفحص الدوري (لو ضاع setTimeout بسبب إعادة تشغيل البوت)
// ============================================================
async function _executeNameTagExpiry(sock, chatId, tag) {
    try {
        const meta = await sock.groupMetadata(chatId).catch(() => null);
        if (meta && meta.subject.includes(` | ${tag}`)) {
            await safeGroupAction(() => sock.groupUpdateSubject(chatId, meta.subject.replace(` | ${tag}`, '')), 'إزالة تاگ القروب');
        }
    } catch (e) {}
    removePendingAction(a => a.type === 'nameTag' && a.chatId === chatId && a.tag === tag);
}

async function _executeMuteExpiry(chatId, jid) {
    try { removeMutedUser(chatId, jid); } catch (e) {}
    removePendingAction(a => a.type === 'mute' && a.chatId === chatId && a.jid === jid);
}

function _scheduleAction(sock, action) {
    const remaining = action.expiresAt - Date.now();
    const run = () => {
        if (action.type === 'nameTag') _executeNameTagExpiry(sock, action.chatId, action.tag);
        else if (action.type === 'mute') _executeMuteExpiry(action.chatId, action.jid);
    };
    if (remaining <= 0) run(); else setTimeout(run, remaining);
}

// تُستدعى عند كل اتصال (أول مرة + كل reconnect) — تعيد جدولة أي مؤقت ضاع بسبب إعادة التشغيل
// ملاحظة: نحدّها بمرة واحدة فقط طوال عمر العملية، لأنها كانت تُستدعى في كل reconnect
// وتنشئ setTimeout جديد لكل مؤقت معلّق في كل مرة (تراكم مؤقتات بلا حدود = تسريب ذاكرة).
// الفحص الدوري startShopExpirySweep (كل دقيقة) يكفي لالتقاط أي مؤقت يفوت لاحقاً.
let _shopTimersRehydrated = false;
function rehydrateShopTimers(sock) {
    if (_shopTimersRehydrated) return;
    _shopTimersRehydrated = true;
    const actions = getPendingActions();
    for (const action of actions) _scheduleAction(sock, action);
    if (actions.length) console.log(`🔄 [Shop] استرجعت ${actions.length} مؤقت معلّق بعد إعادة التشغيل`);
}

// فحص دوري احتياطي (كل دقيقة) — يمسك أي مؤقت فاته الاسترجاع لأي سبب
// ملاحظة: يُستدعى عند كل reconnect، لذا لازم يكون singleton — نحدّث مرجع sock
// بدل ما ننشئ setInterval جديد كل مرة (كان يسبب تراكم مؤقتات + تسريب ذاكرة)
let _shopExpirySock = null;
let _shopExpiryIntervalStarted = false;
function startShopExpirySweep(sock) {
    _shopExpirySock = sock; // حدّث المرجع للسوكيت الحالي دائماً
    if (_shopExpiryIntervalStarted) return;
    _shopExpiryIntervalStarted = true;
    setInterval(() => {
        const now = Date.now();
        for (const action of getPendingActions()) {
            if (action.expiresAt <= now) _scheduleAction(_shopExpirySock, action);
        }
    }, 60 * 1000);
}

// تنبيه المستخدم قبل انتهاء صلاحيته المؤقتة (المتجر) بـ 10 دقائق
const PERMISSION_REMINDER_MS = 10 * 60 * 1000;
let _permReminderSock = null;
let _permReminderIntervalStarted = false;
function startPermissionReminderSweep(sock) {
    return; // ⛔ تم تعطيل تنبيهات انتهاء الصلاحية بطلب المستخدم
    _permReminderSock = sock; // حدّث المرجع للسوكيت الحالي دائماً
    if (_permReminderIntervalStarted) return;
    _permReminderIntervalStarted = true;
    setInterval(async () => {
        const sock = _permReminderSock;
        const now   = Date.now();
        const users = getAllUsers();
        const inv   = getInventory();

        for (const [jid, u] of Object.entries(users)) {
            const perms = u.effects?.permissions;
            if (!perms) continue;

            for (const key of Object.keys(perms)) {
                const p = perms[key];
                if (!p || p.reminded) continue;
                const remaining = p.expiresAt - now;
                if (remaining <= 0 || remaining > PERMISSION_REMINDER_MS) continue;

                const item  = Object.values(inv).find(i => i.type === key);
                const name  = item?.name  || key;
                const emoji = item?.emoji || '⏳';

                markPermissionReminded(jid, key);
                try {
                    await safeSend(sock, jid, {
                        text: `⏰ *تنبيه انتهاء صلاحية*\n${emoji} صلاحية *${name}* راح تنتهي خلال ${_timeLeft(p.expiresAt)}!\n📌 جدّدها بشراء نفس الصلاحية مرة ثانية من *.متجر*`
                    });
                } catch (e) {
                    console.log('[Shop] فشل إرسال تنبيه انتهاء الصلاحية:', e.message);
                }
            }
        }
    }, 60 * 1000);
}


// هل الهدف موجود بنفس القروب؟ (يطابق الرقم حتى لو الاسم بصيغة LID). إذا ما قدرنا نتحقق = نرفض
async function isTargetInChat(sock, chatId, targetJid) {
    if (!String(chatId).endsWith('@g.us')) return false;
    try {
        const meta = await sock.groupMetadata(chatId);
        const digits = String(targetJid).split('@')[0].split(':')[0];
        return (meta?.participants || []).some(p =>
            [p.id, p.phoneNumber, p.lid].filter(Boolean)
                .some(x => String(x).split('@')[0].split(':')[0] === digits)
        );
    } catch (e) {
        return false;
    }
}

async function handleUse(sock, chatId, senderJid, rawText, message) {
    if (!await requireRegistered(sock, chatId, senderJid, message)) return;
    if (isShopBanned(senderJid, chatId)) {
        await safeSend(sock, chatId,
            { text: '🚫 أنت محظور من استخدام المتجر!' },
            { quoted: message });
        return;
    }

    // .استخدم <itemId> @هدف
    const parts  = rawText.slice('.استخدم'.length).trim().split(/\s+/);
    const itemId = parts[0];
    if (!itemId) {
        await safeSend(sock, chatId,
            { text: '❌ اكتب ID المنتج\nمثال: *.استخدم مسدس @شخص*' },
            { quoted: message });
        return;
    }

    const item = getItem(itemId);
    if (!item) {
        await safeSend(sock, chatId,
            { text: `❌ المنتج \`${itemId}\` غير موجود` },
            { quoted: message });
        return;
    }

    // الصلاحيات المؤقتة تُفعّل تلقائياً عند الشراء مباشرة — لا تحتاج .استخدم
    if (PERM_ITEMS[item.type]) {
        const perm = PERM_ITEMS[item.type];
        const senderUser = getUser(senderJid, chatId);
        const hadPurchase = senderUser.purchases.some(p => p.itemId === itemId);
        if (!hadPurchase) {
            await safeSend(sock, chatId, { text: '❌ لازم تشتري المنتج أولاً بـ *.شراء*' }, { quoted: message });
            return;
        }
        grantPermission(senderJid, perm.key, DAY_MS, chatId);
        await safeSend(sock, chatId, {
            text: `✅ تم تفعيل الصلاحية لمدة 24 ساعة!\n📌 استخدم الأمر مباشرة:\n*${perm.usage}*`
        }, { quoted: message });
        return;
    }

    const target    = getTarget(message) || senderJid;
    const normTarget = normalizeShopJid(target);
    const targetNum  = normTarget.split('@')[0];
    const type = item.type || itemId; // النوع الداخلي (ثابت) — itemId ممكن يكون عربي

    // 🚫 الأغراض اللي تستهدف شخص (مسدس، تخريب، سرقة، منع متجر) — الهدف لازم يكون بنفس القروب
    const TARGETED = ['gun', 'sabotage', 'steal', 'shop_ban'];
    if (TARGETED.includes(type) && getTarget(message) && normTarget !== normalizeShopJid(senderJid)) {
        if (!await isTargetInChat(sock, chatId, normTarget)) {
            await safeSend(sock, chatId,
                { text: '🚫 ما تقدر تستهدف شخص مو موجود بهالقروب.' },
                { quoted: message });
            return;
        }
    }

    // ============================================================
    // تأثيرات كل منتج حسب النوع الداخلي (type)
    // ============================================================

    // 🏷️ وضع لقب بجانب اسم القروب  (name_tag)
    if (type === 'name_tag') {
        const senderUser = getUser(senderJid, chatId);
        const hadPurchase = senderUser.purchases.some(p => p.itemId === itemId);
        if (!hadPurchase) {
            await safeSend(sock, chatId, { text: '❌ لازم تشتري المنتج أولاً' }, { quoted: message });
            return;
        }
        const tag = parts.slice(1).join(' ').replace(/@\d+/, '').trim() || senderUser.nickname;
        const currentName = (await sock.groupMetadata(chatId).catch(() => null))?.subject || '';
        const newName = `${currentName} | ${tag}`;
        try {
            await safeGroupAction(() => sock.groupUpdateSubject(chatId, newName), 'تغيير اسم القروب');
            setNameTag(senderJid, tag, DAY_MS, chatId);
            const expiresAt = Date.now() + DAY_MS;
            addPendingAction({ type: 'nameTag', chatId, tag, expiresAt });
            _scheduleAction(sock, { type: 'nameTag', chatId, tag, expiresAt });
            await safeSend(sock, chatId,
                { text: `🏷️ تم إضافة *| ${tag}* لاسم القروب\n⏳ يُزال بعد 24 ساعة` },
                { quoted: message });
        } catch(e) {
            await safeSend(sock, chatId, { text: '❌ فشل — تأكد إن البوت مشرف' }, { quoted: message });
        }
        return;
    }

    // 🔫 مسدس — كتم الهدف دقيقتين  (gun)
    if (type === 'gun') {
        const senderUser = getUser(senderJid, chatId);
        const hadPurchase = senderUser.purchases.some(p => p.itemId === itemId);
        if (!hadPurchase) {
            await safeSend(sock, chatId, { text: '❌ لازم تشتري المنتج أولاً' }, { quoted: message });
            return;
        }
        if (target === senderJid) {
            await safeSend(sock, chatId, { text: '❌ ما تقدر تكتم نفسك 😄' }, { quoted: message });
            return;
        }
        if (!isRegistered(normTarget, chatId)) {
            await safeSend(sock, chatId,
                { text: `❌ @${targetNum} غير مسجل في المتجر`, mentions: [target] },
                { quoted: message });
            return;
        }
        const defense = checkDefense(normTarget);
        if (defense.blocked && !defense.reflected) {
            const kindNote = defense.kind === 'steel' ? '🔩 محمي بدرع فولاذي (لا يُكسر)' : '🛡️ محمي بالدرع — انكسر الحين';
            await safeSend(sock, chatId,
                { text: `${kindNote}\n@${targetNum} فشل الهجوم!`, mentions: [target] },
                { quoted: message });
            return;
        }
        if (defense.reflected) {
            // 🌀 انعكس الهجوم — المهاجم نفسه يُكتم بدل الهدف
            _consumePurchase(senderJid, itemId);
            addMutedUser(chatId, normalizeShopJid(senderJid));
            setShopMute(normalizeShopJid(senderJid), 2 * MIN_MS, chatId);
            const expiresAt2 = Date.now() + 2 * MIN_MS;
            addPendingAction({ type: 'mute', chatId, jid: normalizeShopJid(senderJid), expiresAt: expiresAt2 });
            _scheduleAction(sock, { type: 'mute', chatId, jid: normalizeShopJid(senderJid), expiresAt: expiresAt2 });
            await safeSend(sock, chatId, {
                text: `🌀 *@${targetNum} كان يلبس درع ملعون!*\nالهجوم انعكس — @${senderJid.split('@')[0]} هو اللي انكتم دقيقتين 😂`,
                mentions: [senderJid, target]
            }, { quoted: message });
            return;
        }
        // كتم واتساب دقيقتين
        addMutedUser(chatId, normTarget);
        setShopMute(normTarget, 2 * MIN_MS, chatId);
        const expiresAt = Date.now() + 2 * MIN_MS;
        addPendingAction({ type: 'mute', chatId, jid: normTarget, expiresAt });
        _scheduleAction(sock, { type: 'mute', chatId, jid: normTarget, expiresAt });
        // حذف مشتريات المسدس من سجل المستخدم (لمرة واحدة)
        _consumePurchase(senderJid, itemId);
        const sNum = senderJid.split('@')[0];
        await safeSend(sock, chatId, {
            text: `🔫 *@${sNum} أطلق النار على @${targetNum}!*\n🔇 تم كتمه لمدة دقيقتين`,
            mentions: [senderJid, target]
        }, { quoted: message });
        return;
    }

    // 💀 تخريب اللقب  (sabotage)
    if (type === 'sabotage') {
        const senderUser = getUser(senderJid, chatId);
        const hadPurchase = senderUser.purchases.some(p => p.itemId === itemId);
        if (!hadPurchase) {
            await safeSend(sock, chatId, { text: '❌ لازم تشتري المنتج أولاً' }, { quoted: message });
            return;
        }
        if (!isRegistered(normTarget, chatId)) {
            await safeSend(sock, chatId,
                { text: `❌ @${targetNum} غير مسجل في المتجر`, mentions: [target] },
                { quoted: message });
            return;
        }
        const sabDefense = checkDefense(normTarget);
        if (sabDefense.blocked && !sabDefense.reflected) {
            const kindNote = sabDefense.kind === 'steel' ? '🔩 محمي بدرع فولاذي (لا يُكسر)' : '🛡️ محمي بالدرع!';
            await safeSend(sock, chatId,
                { text: `${kindNote} (${sabDefense.kind === 'normal' ? 'الدرع انكسر الحين' : ''})`, mentions: [target] },
                { quoted: message });
            return;
        }
        const funnyNames = ['🤡 مهرج', '🐔 دجاجة', '🐸 ضفدع', '🦆 بطة', '🐒 قرد', '💩 كعكة', '🦷 ضرس'];
        if (sabDefense.reflected) {
            // 🌀 الهدف كان يلبس درع ملعون — المهاجم نفسه يتخرب لقبه بدلاً من الهدف
            _consumePurchase(senderJid, itemId);
            const senderNorm = normalizeShopJid(senderJid);
            const reflectName = funnyNames[Math.floor(Math.random() * funnyNames.length)];
            setSabotage(senderNorm, reflectName, DAY_MS, chatId);
            await safeSend(sock, chatId, {
                text: `🌀 *@${targetNum} كان يلبس درع ملعون!*\nالتخريب انعكس — لقب @${senderJid.split('@')[0]} صار: *${reflectName}* لمدة 24 ساعة 😂`,
                mentions: [senderJid, target]
            }, { quoted: message });
            return;
        }
        // اللقب المخرّب اختياري — لو المشتري كتب لقب مخصص بعد المنشن نستخدمه، وإلا نختار عشوائي
        const customName = parts.slice(1).join(' ').replace(/@\d+/g, '').trim();
        const newName = customName || funnyNames[Math.floor(Math.random() * funnyNames.length)];
        setSabotage(normTarget, newName, DAY_MS, chatId);
        _consumePurchase(senderJid, itemId);
        await safeSend(sock, chatId, {
            text: `💀 *تم تخريب لقب @${targetNum}!*\nأصبح اسمه: *${newName}* لمدة 24 ساعة`,
            mentions: [target]
        }, { quoted: message });
        return;
    }

    // 🛡️ درع  (shield) — احتياطي لأي درع قديم موجود بالمخزون من قبل هذا التحديث
    // (الآن الدرع يتفعّل تلقائياً وقت الشراء مباشرة، بدون حاجة لـ .استخدم)
    if (type === 'shield') {
        const senderUser = getUser(senderJid, chatId);
        const hadPurchase = senderUser.purchases.some(p => p.itemId === itemId);
        if (!hadPurchase) {
            await safeSend(sock, chatId, { text: '❌ لازم تشتري المنتج أولاً' }, { quoted: message });
            return;
        }
        setShield(senderJid, undefined, chatId);
        _consumePurchase(senderJid, itemId);
        const total = getShieldCount(senderJid, chatId);
        await safeSend(sock, chatId,
            { text: `🛡️ *الدرع مفعّل!*\nعندك الحين *${total}* درع/دروع نشطة — كل وحدة تصد هجوم واحد (مسدس، تخريب، سرقة، قنبلة، منع متجر) وبعدها تنكسر.` },
            { quoted: message });
        return;
    }

    // 👁️ عين الصقر — كشف بيانات الهدف  (falcon)
    if (type === 'falcon') {
        const senderUser = getUser(senderJid, chatId);
        const hadPurchase = senderUser.purchases.some(p => p.itemId === itemId);
        if (!hadPurchase) {
            await safeSend(sock, chatId, { text: '❌ لازم تشتري المنتج أولاً' }, { quoted: message });
            return;
        }
        if (!isRegistered(normTarget, chatId)) {
            await safeSend(sock, chatId,
                { text: `❌ @${targetNum} غير مسجل في المتجر`, mentions: [target] },
                { quoted: message });
            return;
        }
        const tu   = getUser(normTarget, chatId);
        const now  = Date.now();
        const tEffects = [];
        if (tu.effects?.shield?.count > 0) tEffects.push(`🛡️ ${tu.effects.shield.count} درع`);
        if (tu.effects?.shopMuted && now < tu.effects.shopMuted.expiresAt) tEffects.push('🔇 مكتوم');
        if (tu.effects?.shopBanned && now < tu.effects.shopBanned.expiresAt) tEffects.push('🚫 محظور');
        if (tu.effects?.sabotaged && now < tu.effects.sabotaged.expiresAt) tEffects.push('💀 لقب مخرّب');
        const effectsStr = tEffects.length ? tEffects.join(' | ') : 'لا شيء';
        const last3 = (tu.purchases || []).slice(-3).reverse().map(p => `• ${p.itemName}`).join('\n') || 'لا مشتريات';
        _consumePurchase(senderJid, itemId);
        await safeSend(sock, chatId, {
            text: `👁️ *عين الصقر — تقرير @${targetNum}*\n\n👤 اللقب: *${tu.nickname}*\n💰 النقاط: *${tu.coins}*\n📅 هذا الأسبوع: *${tu.weeklyCoins || 0}*\n🛒 مجموع المشتريات: ${tu.purchases.length}\n🎟️ قسائم: ${(tu.coupons||[]).length}\n⚡ التأثيرات: ${effectsStr}\n\n📦 آخر مشتريات:\n${last3}`,
            mentions: [target]
        }, { quoted: message });
        return;
    }

    // 🗺️ زيارة  (visit)
    if (type === 'visit') {
        const senderUser = getUser(senderJid, chatId);
        const hadPurchase = senderUser.purchases.some(p => p.itemId === itemId);
        if (!hadPurchase) {
            await safeSend(sock, chatId, { text: '❌ لازم تشتري المنتج أولاً' }, { quoted: message });
            return;
        }
        const owners = getOwnerUsers();
        const sNum   = senderJid.split('@')[0];
        const ownerMentions = [...owners, senderJid];
        const ownerTags = owners.map(o => `@${o.split('@')[0]}`).join(' ');
        _consumePurchase(senderJid, itemId);
        await safeSend(sock, chatId, {
            text: `🗺️ *بطاقة زيارة*\n\n👤 *${senderUser.nickname}* (@${sNum}) يزورنا!\n💰 نقاطه: *${senderUser.coins}*\n\n${ownerTags} المؤسس عندك زيارة! 👋`,
            mentions: ownerMentions
        }, { quoted: message });
        return;
    }

    // 🎲 سرقة — 50% نجاح، يسرق 25% من نقاط الهدف  (steal)
    if (type === 'steal') {
        const senderUser = getUser(senderJid, chatId);
        const hadPurchase = senderUser.purchases.some(p => p.itemId === itemId);
        if (!hadPurchase) {
            await safeSend(sock, chatId, { text: '❌ لازم تشتري المنتج أولاً' }, { quoted: message });
            return;
        }
        if (target === senderJid) {
            await safeSend(sock, chatId, { text: '❌ ما تقدر تسرق نفسك 😄' }, { quoted: message });
            return;
        }
        if (!isRegistered(normTarget, chatId)) {
            await safeSend(sock, chatId,
                { text: `❌ @${targetNum} غير مسجل في المتجر`, mentions: [target] },
                { quoted: message });
            return;
        }
        const stealDefense = checkDefense(normTarget);
        if (stealDefense.blocked && !stealDefense.reflected) {
            const kindNote = stealDefense.kind === 'steel' ? '🔩 محمي بدرع فولاذي (لا يُكسر)' : '🛡️ محمي بالدرع — انكسر الحين';
            await safeSend(sock, chatId,
                { text: `${kindNote}\n@${targetNum} فشلت السرقة!`, mentions: [target] },
                { quoted: message });
            _consumePurchase(senderJid, itemId);
            return;
        }
        if (stealDefense.reflected) {
            // 🌀 الهدف كان يلبس درع ملعون — يسرق هو من المهاجم بدل العكس
            _consumePurchase(senderJid, itemId);
            const attackerCoins = getUserCoins(senderJid, chatId);
            const stolenBack = Math.floor(attackerCoins * 0.25);
            if (stolenBack > 0) {
                removeCoins(senderJid, stolenBack, chatId);
                addCoins(normTarget, stolenBack, chatId);
            }
            await safeSend(sock, chatId, {
                text: `🌀 *@${targetNum} كان يلبس درع ملعون!*\nالسرقة انعكست — @${senderJid.split('@')[0]} فقد *${stolenBack}* نقطة لصالح @${targetNum} 😂`,
                mentions: [senderJid, target]
            }, { quoted: message });
            return;
        }
        const success = Math.random() < 0.50;
        _consumePurchase(senderJid, itemId);
        if (!success) {
            await safeSend(sock, chatId, {
                text: `🎲 *فشلت السرقة!*\n@${senderJid.split('@')[0]} حاول يسرق @${targetNum} بس فشل 😅\nنسبة النجاح 50% فقط!`,
                mentions: [senderJid, target]
            }, { quoted: message });
            return;
        }
        const targetCoins = getUserCoins(normTarget, chatId);
        const stolen      = Math.floor(targetCoins * 0.25);
        if (stolen <= 0) {
            await safeSend(sock, chatId,
                { text: `😒 نجحت السرقة بس @${targetNum} ما عنده نقاط تستاهل!`, mentions: [target] },
                { quoted: message });
            return;
        }
        removeCoins(normTarget, stolen, chatId);
        addCoins(senderJid, stolen, chatId);
        await safeSend(sock, chatId, {
            text: `🎰 *نجحت السرقة!* 💸\n@${senderJid.split('@')[0]} سرق *${stolen} نقطة* (25%) من @${targetNum}!`,
            mentions: [senderJid, target]
        }, { quoted: message });
        return;
    }

    // 💣 قنبلة — تخصم 25% من نقاط 3 أعضاء عشوائيين وتاخذها لصاحب القنبلة (bomb)
    if (type === 'bomb') {
        const senderUser = getUser(senderJid, chatId);
        const hadPurchase = senderUser.purchases.some(p => p.itemId === itemId);
        if (!hadPurchase) {
            await safeSend(sock, chatId, { text: '❌ لازم تشتري المنتج أولاً' }, { quoted: message });
            return;
        }
        _consumePurchase(senderJid, itemId);

        const senderNorm    = normalizeShopJid(senderJid);
        const participants   = await _getGroupParticipants(sock, chatId);
        const users          = getAllUsers(chatId);
        let candidates = Object.keys(users).filter(jid => jid !== senderNorm);
        if (participants) {
            candidates = candidates.filter(jid => participants.some(p => jidMatches(p, jid)));
        }
        // خلط عشوائي
        for (let i = candidates.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
        }

        const hitList      = [];
        const shieldedList = [];
        const reflectedList = [];
        for (const jid of candidates) {
            if (hitList.length >= 3) break;
            const d = checkDefense(jid);
            if (d.reflected) { reflectedList.push(jid); continue; }
            if (d.blocked)   { shieldedList.push(jid); continue; }
            hitList.push(jid);
        }

        // 🌀 كل من كان يلبس درع ملعون — يسرق من المهاجم بدل ما يُسرق منه
        let reflectedTotal = 0;
        for (const jid of reflectedList) {
            const attackerCoins = getUserCoins(senderJid, chatId);
            const cut = Math.floor(attackerCoins * 0.25);
            if (cut > 0) {
                removeCoins(senderJid, cut, chatId);
                addCoins(jid, cut, chatId);
                reflectedTotal += cut;
            }
        }

        if (!hitList.length && !reflectedList.length) {
            await safeSend(sock, chatId, {
                text: `💣 *${_nick(senderJid)} فجّر القنبلة بس ما لقى أهداف!*\nكل الأعضاء محميين بالدرع حالياً 🛡️`
            }, { quoted: message });
            return;
        }

        let totalCollected = 0;
        const lines = [];
        for (const jid of hitList) {
            const coins = getUserCoins(jid, chatId);
            const cut   = Math.floor(coins * 0.25);
            if (cut > 0) {
                const _bankBefore = getBankBalance(jid, chatId);
                removeCoins(jid, cut, chatId);
                console.log(`[BOMB] ضحية=${jid.split('@')[0]} محفظة ${coins}→${coins - cut} | بنك ${_bankBefore}→${getBankBalance(jid, chatId)}`);
                totalCollected += cut;
            }
            lines.push(`• ${_nick(jid)} — فقد *${cut}* نقطة`);
        }
        if (totalCollected > 0) addCoins(senderJid, totalCollected, chatId);

        const sNum = _nick(senderJid);
        const shieldNote = shieldedList.length
            ? `\n🛡️ ${shieldedList.length} عضو كان محمي بالدرع ونجا من الانفجار`
            : '';
        const reflectNote = reflectedList.length
            ? `\n🌀 ${reflectedList.length} عضو كان يلبس درع ملعون — انعكس عليك وخسرت *${reflectedTotal}* نقطة لصالحهم`
            : '';
        await safeSend(sock, chatId, {
            text: `💣 *${sNum} فجّر القنبلة!*\n\n${lines.join('\n')}\n\n💰 جمع ${sNum} إجمالي *${totalCollected}* نقطة${shieldNote}${reflectNote}`
        }, { quoted: message });
        return;
    }

    // 🧹 إزالة الحماية — يمسح كل الدروع (عادي + ملعون) عن الهدف — الفولاذي مستثنى دايمًا
    if (type === 'shield_remove') {
        const senderUser = getUser(senderJid, chatId);
        const hadPurchase = senderUser.purchases.some(p => p.itemId === itemId);
        if (!hadPurchase) {
            await safeSend(sock, chatId, { text: '❌ لازم تشتري المنتج أولاً' }, { quoted: message });
            return;
        }
        if (!isRegistered(normTarget, chatId)) {
            await safeSend(sock, chatId,
                { text: `❌ @${targetNum} غير مسجل في المتجر`, mentions: [target] },
                { quoted: message });
            return;
        }
        _consumePurchase(senderJid, itemId);
        const { removed, hadSteel } = removeAllShields(normTarget);
        const steelNote = hadSteel ? '\n🔩 ملاحظة: الدرع الفولاذي عنده ما يتأثر — لا يُزال بأي طريقة.' : '';
        await safeSend(sock, chatId, {
            text: removed > 0
                ? `🧹 *تم إزالة حماية @${targetNum}!*\nانمسح *${removed}* درع (عادي/ملعون).${steelNote}`
                : `😐 @${targetNum} ما عنده دروع تُزال أصلاً.${steelNote}`,
            mentions: [target]
        }, { quoted: message });
        return;
    }

    // ☢️ قنبلة نووية — نفس القنبلة العادية بس تستهدف كل الأعضاء المسجلين بالقروب دفعة وحدة
    if (type === 'nuke') {
        const senderUser = getUser(senderJid, chatId);
        const hadPurchase = senderUser.purchases.some(p => p.itemId === itemId);
        if (!hadPurchase) {
            await safeSend(sock, chatId, { text: '❌ لازم تشتري المنتج أولاً' }, { quoted: message });
            return;
        }
        _consumePurchase(senderJid, itemId);

        const senderNorm    = normalizeShopJid(senderJid);
        const participants   = await _getGroupParticipants(sock, chatId);
        const users          = getAllUsers(chatId);
        let candidates = Object.keys(users).filter(jid => jid !== senderNorm);
        if (participants) {
            candidates = candidates.filter(jid => participants.some(p => jidMatches(p, jid)));
        }

        const hitList = [], shieldedList = [], reflectedList = [];
        for (const jid of candidates) {
            const d = checkDefense(jid);
            if (d.reflected) { reflectedList.push(jid); continue; }
            if (d.blocked)   { shieldedList.push(jid); continue; }
            hitList.push(jid);
        }

        let reflectedTotal = 0;
        for (const jid of reflectedList) {
            const attackerCoins = getUserCoins(senderJid, chatId);
            const cut = Math.floor(attackerCoins * 0.25);
            if (cut > 0) { removeCoins(senderJid, cut, chatId); addCoins(jid, cut, chatId); reflectedTotal += cut; }
        }

        if (!hitList.length && !reflectedList.length) {
            await safeSend(sock, chatId, {
                text: `☢️ *${_nick(senderJid)} فجّر القنبلة النووية بس ما لقى أهداف!*\nكل الأعضاء محميين حالياً 🛡️`
            }, { quoted: message });
            return;
        }

        let totalCollected = 0;
        const lines = [];
        for (const jid of hitList) {
            const coins = getUserCoins(jid, chatId);
            const cut   = Math.floor(coins * 0.25);
            if (cut > 0) { removeCoins(jid, cut, chatId); totalCollected += cut; }
            lines.push(`• ${_nick(jid)} — فقد *${cut}* نقطة`);
        }
        if (totalCollected > 0) addCoins(senderJid, totalCollected, chatId);

        const sNum2 = _nick(senderJid);
        const shieldNote2 = shieldedList.length ? `\n🛡️ ${shieldedList.length} عضو كان محمي ونجا` : '';
        const reflectNote2 = reflectedList.length ? `\n🌀 ${reflectedList.length} عضو انعكس عليك (خسرت *${reflectedTotal}*)` : '';
        await safeSend(sock, chatId, {
            text: `☢️ *${sNum2} فجّر القنبلة النووية على القروب كامل!*\n\n${lines.join('\n') || '—'}\n\n💰 جمع ${sNum2} إجمالي *${totalCollected}* نقطة${shieldNote2}${reflectNote2}`
        }, { quoted: message });
        return;
    }

    // 🔩 درع فولاذي — حماية 24 ساعة لا تُكسر ولا تُزال بأي طريقة
    if (type === 'steel_shield') {
        const senderUser = getUser(senderJid, chatId);
        const hadPurchase = senderUser.purchases.some(p => p.itemId === itemId);
        if (!hadPurchase) {
            await safeSend(sock, chatId, { text: '❌ لازم تشتري المنتج أولاً' }, { quoted: message });
            return;
        }
        _consumePurchase(senderJid, itemId);
        setSteelShield(senderJid, DAY_MS);
        await safeSend(sock, chatId,
            { text: '🔩 *الدرع الفولاذي مفعّل!*\nمحمي بالكامل لمدة 24 ساعة — ما ينكسر ولا يُزال بأي طريقة طول المدة.' },
            { quoted: message });
        return;
    }

    // 🌀 درع ملعون — تفعيله بس (اليد الفعلية تصير تلقائي بأول هجوم عليك عبر checkDefense)
    if (type === 'cursed_shield') {
        const senderUser = getUser(senderJid, chatId);
        const hadPurchase = senderUser.purchases.some(p => p.itemId === itemId);
        if (!hadPurchase) {
            await safeSend(sock, chatId, { text: '❌ لازم تشتري المنتج أولاً' }, { quoted: message });
            return;
        }
        _consumePurchase(senderJid, itemId);
        setCursedShield(senderJid, 1);
        await safeSend(sock, chatId,
            { text: '🌀 *الدرع الملعون مفعّل!*\nأول هجوم عليك (مسدس/تخريب/سرقة/قنبلة) بينعكس على المهاجم نفسه، وبعدها ينكسر.' },
            { quoted: message });
        return;
    }

    // 📈 احتكار السوق — يرفع كل أسعار المتجر 25% على الجميع لمدة يوم
    if (type === 'monopoly') {
        const senderUser = getUser(senderJid, chatId);
        const hadPurchase = senderUser.purchases.some(p => p.itemId === itemId);
        if (!hadPurchase) {
            await safeSend(sock, chatId, { text: '❌ لازم تشتري المنتج أولاً' }, { quoted: message });
            return;
        }
        _consumePurchase(senderJid, itemId);
        const monopolyPct = 25;
        setMonopoly(DAY_MS, monopolyPct);

        // عرض السعر الأصلي والسعر بعد الاحتكار مباشرة في رسالة التفعيل.
        // نستخدم السعر الحالي قبل معامل الاحتكار حتى يكون الفرق واضحاً للاعب.
        const monoInv = getInventory(chatId);
        const monoLines = Object.entries(monoInv)
            .filter(([, item]) => item && typeof item.currentPrice === 'number')
            .map(([, item]) => {
                const original = Math.max(1, Math.round(item.currentPrice));
                const after = Math.max(1, Math.round(original * (1 + monopolyPct / 100)));
                return `• ${item.emoji || '📦'} *${item.name}*: ${original} ➜ *${after}* نقطة`;
            });

        await safeSend(sock, chatId, {
            text: `📈 *@${senderJid.split('@')[0]} احتكر السوق!*\n\nكل أسعار المتجر ارتفعت *${monopolyPct}%* لمدة *24 ساعة*.\n\n💰 *الأسعار قبل ➜ بعد الاحتكار:*\n${monoLines.length ? monoLines.join('\n') : 'لا توجد منتجات حالياً.'}\n\n⏱️ ينتهي الاحتكار بعد 24 ساعة.`,
            mentions: [senderJid]
        }, { quoted: message });
        return;
    }

    // 🚫 منع استخدام متجر  (shop_ban)
    if (type === 'shop_ban') {
        const senderUser = getUser(senderJid, chatId);
        const hadPurchase = senderUser.purchases.some(p => p.itemId === itemId);
        if (!hadPurchase) {
            await safeSend(sock, chatId, { text: '❌ لازم تشتري المنتج أولاً' }, { quoted: message });
            return;
        }
        if (!isRegistered(normTarget, chatId)) {
            await safeSend(sock, chatId,
                { text: `❌ @${targetNum} غير مسجل في المتجر`, mentions: [target] },
                { quoted: message });
            return;
        }
        const banDefense = checkDefense(normTarget);
        if (banDefense.blocked) {
            _consumePurchase(senderJid, itemId);
            const defenseMsg = banDefense.kind === 'steel'
                ? `🔩 @${targetNum} محمي بالدرع الفولاذي! (ما ينكسر — حظر المتجر ما أثر عليه)`
                : banDefense.kind === 'cursed'
                    ? `🌀 @${targetNum} كان يلبس درع ملعون! الحظر انعكس — الدرع انكسر`
                    : `🛡️ @${targetNum} محمي بالدرع! (الدرع انكسر الحين)`;
            await safeSend(sock, chatId,
                { text: defenseMsg, mentions: [target] },
                { quoted: message });
            return;
        }
        setShopBan(normTarget, HOUR_MS, chatId);
        _consumePurchase(senderJid, itemId);
        await safeSend(sock, chatId, {
            text: `🚫 *@${targetNum} ممنوع من المتجر لمدة ساعة!*`,
            mentions: [target]
        }, { quoted: message });
        return;
    }

    // 🎁📦💎 الصناديق (loot_box / mid_box / high_box)
    // كل صندوق يعطي إما قسيمة خصم (زي قبل) أو غرض حقيقي من المتجر يتفعّل تلقائياً فوراً.
    // "زيارة" مثلاً: احتمالها 0% بالصندوق الرخيص، وترتفع تدريجياً لين توصل 2% بالصندوق الذهبي.
    if (type === 'loot_box' || type === 'mid_box' || type === 'high_box') {
        const senderUser = getUser(senderJid, chatId);
        const hadPurchase = senderUser.purchases.some(p => p.itemId === itemId);
        if (!hadPurchase) {
            await safeSend(sock, chatId, { text: '❌ لازم تشتري المنتج أولاً' }, { quoted: message });
            return;
        }
        _consumePurchase(senderJid, itemId);

        const pool = _buildBoxPool(type, chatId);
        if (!pool.length) {
            await safeSend(sock, chatId, { text: '📭 الصندوق فارغ حالياً — لا توجد جوائز متاحة!' }, { quoted: message });
            return;
        }
        const won = _pickWeighted(pool);
        const boxLabel = { loot_box: '🎁 الصندوق', mid_box: '📦 الصندوق المتوسط', high_box: '💎 الصندوق الذهبي' }[type];

        // 🎟️ قسيمة خصم
        if (won.id === '__coupon__') {
            const [lo, hi] = BOX_COUPON_RANGE[type];
            const discount = Math.floor(Math.random() * (hi - lo + 1)) + lo;
            addCoupon(senderJid, discount, chatId);
            await safeSend(sock, chatId, {
                text: `${boxLabel} *فتحته ولقيت قسيمة خصم!*\n\n🎟️ خصم *${discount}%* ستُطبَّق تلقائياً على أول عملية شراء قادمة`
            }, { quoted: message });
            return;
        }

        const wonType = won.item.type || won.id;

        // الجوائز اللي من نوع "صلاحية مؤقتة" تُفعّل مباشرة بدون حاجة لـ .استخدم
        const perm = PERM_ITEMS[wonType];
        if (perm) {
            grantPermission(senderJid, perm.key, DAY_MS, chatId);
            await safeSend(sock, chatId, {
                text: `${boxLabel} *فتحته ولقيت:*\n\n${won.item.emoji} *${won.item.name}*\n\n✅ الصلاحية فعّالة مباشرة لمدة 24 ساعة!\n📌 استخدم الأمر مباشرة:\n*${perm.usage}*`
            }, { quoted: message });
            return;
        }

        // 🛡️ الدرع يتفعّل مباشرة ويتكدّس فوق أي دروع عندك (نفس سلوك الشراء العادي)
        if (wonType === 'shield') {
            setShield(senderJid, undefined, chatId);
            const total = getShieldCount(senderJid, chatId);
            await safeSend(sock, chatId, {
                text: `${boxLabel} *فتحته ولقيت: ${won.item.emoji} ${won.item.name}!*\n\n🛡️ تفعّل مباشرة! عندك الحين *${total}* درع/دروع نشطة.`
            }, { quoted: message });
            return;
        }

        // باقي الأغراض ما تتفعّل تلقائياً — تنضاف لمخزونك وتفعّلها بنفسك بـ .استخدم
        grantFreeItem(senderJid, won.id, chatId);
        await safeSend(sock, chatId, {
            text: `${boxLabel} *فتحته ولقيت: ${won.item.emoji} ${won.item.name}!*\n\n📦 انضاف لمخزونك — فعّله بنفسك بـ *.استخدم ${won.id} @هدف*`
        }, { quoted: message });
        return;
    }

    // 🔄 بطاقة تحويل النقاط — يتعامل معها handleTransfer
    if (type === 'transfer') {
        await safeSend(sock, chatId,
            { text: '💳 لتحويل النقاط استخدم:\n*.تحويل @شخص <كمية>*' },
            { quoted: message });
        return;
    }

    // 🖼️ تغيير صورة القروب  (group_pic أو group_photo — كلاهما مدعوم)
    if (type === 'group_pic' || type === 'group_photo') {
        const senderUser = getUser(senderJid, chatId);
        const hadPurchase = senderUser.purchases.some(p => p.itemId === itemId);
        if (!hadPurchase) {
            await safeSend(sock, chatId, { text: '❌ لازم تشتري المنتج أولاً' }, { quoted: message });
            return;
        }
        if (!chatId.endsWith('@g.us')) {
            await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message });
            return;
        }
        // نجيب الصورة من الرسالة المقتبسة أو من رسالة الصورة المرسلة مباشرة
        const { downloadMediaMessage } = require('baileys');
        const ctxInfo  = message.message?.extendedTextMessage?.contextInfo;
        const quotedImg = ctxInfo?.quotedMessage?.imageMessage;
        const directImg = message.message?.imageMessage;
        let imgMsg = null;
        if (quotedImg) {
            imgMsg = {
                message: { imageMessage: quotedImg },
                key: { ...message.key, id: ctxInfo.stanzaId, participant: ctxInfo.participant }
            };
        } else if (directImg) {
            imgMsg = message;
        }
        if (!imgMsg) {
            await safeSend(sock, chatId, {
                text: '❌ رد على صورة لتغيير صورة القروب\nمثال: رد على صورة واكتب *.استخدم group_pic*'
            }, { quoted: message });
            return;
        }
        try {
            await safeSend(sock, chatId, { text: '⏳ جاري تغيير صورة القروب...' }, { quoted: message });
            // reuploadRequest مطلوب في بعض إصدارات Baileys لفك تشفير الوسائط المشفرة
            const imgBuffer = await downloadMediaMessage(imgMsg, 'buffer', {}, {
                reuploadRequest: sock.updateMediaMessage
            });
            await safeGroupAction(() => sock.updateProfilePicture(chatId, imgBuffer), 'تغيير صورة القروب');
            _consumePurchase(senderJid, itemId);
            await safeSend(sock, chatId, { text: '✅ تم تغيير صورة القروب بنجاح! 🎉' }, { quoted: message });
        } catch (e) {
            console.error('[GroupPic] خطأ:', e.message);
            await safeSend(sock, chatId, {
                text: '❌ فشل تغيير الصورة — تأكد إن:\n• البوت مشرف في القروب\n• الصورة حجمها مناسب\n• ارسل الصورة مباشرة ورد عليها'
            }, { quoted: message });
        }
        return;
    }

    // 🖼️ تغيير صورة البوت  (bot_pic) — عنصر يُستهلك مرة واحدة عند الاستخدام
    if (type === 'bot_pic') {
        const senderUser = getUser(senderJid, chatId);
        const hadPurchase = senderUser.purchases.some(p => p.itemId === itemId);
        if (!hadPurchase) {
            await safeSend(sock, chatId, { text: '❌ لازم تشتري المنتج أولاً' }, { quoted: message });
            return;
        }
        const { downloadMediaMessage } = require('baileys');
        const ctxInfo   = message.message?.extendedTextMessage?.contextInfo;
        const quotedImg = ctxInfo?.quotedMessage?.imageMessage;
        const directImg = message.message?.imageMessage;
        let imgMsg = null;
        if (quotedImg) {
            imgMsg = {
                message: { imageMessage: quotedImg },
                key: { ...message.key, id: ctxInfo.stanzaId, participant: ctxInfo.participant }
            };
        } else if (directImg) {
            imgMsg = message;
        }
        if (!imgMsg) {
            await safeSend(sock, chatId, {
                text: '❌ رد على صورة لتغيير صورة البوت\nمثال: رد على صورة واكتب *.استخدم bot_pic*'
            }, { quoted: message });
            return;
        }
        try {
            await safeSend(sock, chatId, { text: '⏳ جاري تغيير صورة البوت...' }, { quoted: message });
            const imgBuffer = await downloadMediaMessage(imgMsg, 'buffer', {}, {
                reuploadRequest: sock.updateMediaMessage
            });
            await safeGroupAction(() => sock.updateProfilePicture(sock.user.id, imgBuffer), 'تغيير صورة البوت');
            _consumePurchase(senderJid, itemId);
            await safeSend(sock, chatId, { text: '✅ تم تغيير صورة البوت بنجاح! 🎉' }, { quoted: message });
        } catch (e) {
            console.error('[BotPic] خطأ:', e.message);
            await safeSend(sock, chatId, {
                text: '❌ فشل تغيير الصورة — تأكد إن البوت مسجل ورقم الهاتف صحيح'
            }, { quoted: message });
        }
        return;
    }

    await safeSend(sock, chatId,
        { text: `❓ المنتج \`${itemId}\` ليس له تأثير قابل للتفعيل أو غير معروف` },
        { quoted: message });
}

// ============================================================
// نظام جوائز الصناديق — كل غرض بالمتجر يدخل الصندوق باحتمال يعتمد على سعره الأساسي
// (الأغراض الأرخص احتمال ظهورها أعلى). غرض "زيارة" مضبوط يدوياً لكل مستوى صندوق:
// مستحيل بالصندوق الرخيص، وبنسبة صغيرة بالمتوسط، وبالضبط 2% بالصندوق الذهبي.
// ============================================================
const BOX_EXCLUDED_TYPES = ['loot_box', 'mid_box', 'high_box', 'bet', 'vip']; // ما ندخلها داخل الصناديق
const BOX_VISIT_CHANCE   = { loot_box: 0, mid_box: 0.01, high_box: 0.02 }; // نسبة "زيارة" حسب الصندوق
const BOX_COUPON_RANGE   = { loot_box: [5, 25], mid_box: [10, 50], high_box: [15, 75] }; // نطاق قسيمة الخصم القديم — رجعناه

function _buildBoxPool(boxType, chatId) {
    const inv  = getInventory(chatId);
    const pool = [];
    let otherWeightSum = 0;
    let visitId = null;

    for (const [id, item] of Object.entries(inv)) {
        const t = item.type || id;
        if (BOX_EXCLUDED_TYPES.includes(t)) continue;
        if (isMysteryPoolItem(id)) continue; // عناصر المتجر الغامض حصرية على السحب اليومي، ما تطلع من الصناديق
        if (t === 'visit') { visitId = id; continue; }
        // وزن عكسي مع السعر الأساسي — الأغراض الأرخص تطلع أكثر
        const w = 1 / Math.max(1, item.basePrice);
        pool.push({ id, item, weight: w });
        otherWeightSum += w;
    }

    // رجّعنا قسيمة الخصم كخيار إضافي بالصندوق (زي قبل) — وزنها يساوي مجموع أوزان كل الأغراض،
    // يعني فرصة تقريبية 50% تربح غرض حقيقي و50% تربح قسيمة خصم (من غير احتساب "زيارة")
    if (otherWeightSum > 0) {
        pool.push({ id: '__coupon__', item: { type: 'coupon', name: 'قسيمة خصم', emoji: '🎟️' }, weight: otherWeightSum });
    }

    const visitChance = BOX_VISIT_CHANCE[boxType] || 0;
    if (visitChance > 0 && visitId) {
        // نحسب وزن "زيارة" رياضياً بحيث تكون نسبتها من المجموع الكلي (كل الأغراض + القسيمة) مساوية بالضبط لـ visitChance
        const nonVisitTotal = pool.reduce((s, p) => s + p.weight, 0);
        const visitWeight = (visitChance * nonVisitTotal) / (1 - visitChance);
        pool.push({ id: visitId, item: inv[visitId], weight: visitWeight });
    }

    return pool;
}

function _pickWeighted(pool) {
    const total = pool.reduce((s, p) => s + p.weight, 0);
    let r = Math.random() * total;
    for (const p of pool) {
        if (r < p.weight) return p;
        r -= p.weight;
    }
    return pool[pool.length - 1];
}


// يستهلك نسخة واحدة من المشتريات (لمنتجات الاستخدام الواحد)
function _consumePurchase(jid, itemId) {
    const { loadShopData, saveShopData, normalizeShopJid: ns } = require('../lib/shopDb');
    const d    = loadShopData();
    const norm = ns(jid);
    const u    = d.users[norm];
    if (!u) return;
    const idx = u.purchases.findIndex(p => p.itemId === itemId);
    if (idx !== -1) {
        u.purchases.splice(idx, 1);
        saveShopData(d);
        // كل استهلاك فعلي للمنتج يرفع عداد إنجازاته الدائمة.
        recordItemUse(norm, itemId);
    }
}

// ============================================================
// تحويل النقاط  .تحويل @شخص <كمية>
// ============================================================
async function handleTransfer(sock, chatId, senderJid, rawText, message) {
    if (!await requireRegistered(sock, chatId, senderJid, message)) return;
    if (isShopBanned(senderJid, chatId)) {
        await safeSend(sock, chatId, { text: '🚫 أنت محظور من المتجر!' }, { quoted: message });
        return;
    }

    // تحقق أن عنده بطاقة تحويل (نتحقق بالـ type مو بالـ itemId، لأن id البطاقة يحدده المؤسس بنفسه)
    const senderUser = getUser(senderJid, chatId);
    const inv = getInventory(chatId);
    const transferItemIds = Object.keys(inv).filter(id => inv[id].type === 'transfer');
    const transferPurchase = senderUser.purchases.find(p => transferItemIds.includes(p.itemId));
    if (!transferPurchase) {
        await safeSend(sock, chatId,
            { text: '❌ لازم تشتري *بطاقة تحويل* من المتجر أولاً!' },
            { quoted: message });
        return;
    }

    const target = getTarget(message);
    if (!target) {
        await safeSend(sock, chatId,
            { text: '❌ الصيغة: *.تحويل @شخص <كمية>*' },
            { quoted: message });
        return;
    }
    const normTarget = normalizeShopJid(target);
    const amount     = _extractAmount(rawText);
    if (!amount || amount <= 0) {
        await safeSend(sock, chatId,
            { text: '❌ اكتب الكمية\nمثال: *.تحويل @شخص 100*' },
            { quoted: message });
        return;
    }
    if (!isRegistered(normTarget, chatId)) {
        await safeSend(sock, chatId,
            { text: `❌ @${normTarget.split('@')[0]} غير مسجل`, mentions: [target] },
            { quoted: message });
        return;
    }
    const ok = removeCoins(senderJid, amount, chatId);
    if (!ok) {
        await safeSend(sock, chatId,
            { text: `💸 ما عندك نقاط كافية! (عندك ${getUserCoins(senderJid, chatId)})` },
            { quoted: message });
        return;
    }
    addCoins(normTarget, amount, chatId);
    _consumePurchase(senderJid, transferPurchase.itemId);
    const sNum = senderJid.split('@')[0];
    const tNum = normTarget.split('@')[0];
    await safeSend(sock, chatId, {
        text: `💳 *تم التحويل!*\n@${sNum} حوّل *${amount} نقطة* إلى @${tNum}`,
        mentions: [senderJid, target]
    }, { quoted: message });
}

// ============================================================
// لوحة الصدارة (خاصة بكل قروب على حدة)
// ============================================================
async function handleLeaderboard(sock, chatId, message) {
    const renewalNote = `⏳ تجديد المتجر خلال: *${_timeLeft(getNextWeekReset())}*`;

    let top;
    if (chatId && chatId.endsWith('@g.us')) {
        const participants = await _getGroupParticipants(sock, chatId);
        const users = getAllUsers(chatId);
        top = Object.entries(users)
            .filter(([jid, u]) => (u.weeklyCoins || 0) > 0 && participants && participants.some(p => jidMatches(p, jid)))
            .map(([jid, u]) => ({ jid, nickname: u.nickname, weeklyCoins: u.weeklyCoins || 0 }))
            .sort((a, b) => b.weeklyCoins - a.weeklyCoins)
            .slice(0, 5);
    } else {
        top = getWeeklyLeaderboard(5, chatId);
    }

    if (!top.length) {
        await safeSend(sock, chatId,
            { text: `📊 صدارة هذا القروب فارغة — ما في أحد فاز بفعالية هذا الأسبوع بعد!\n\n${renewalNote}` },
            { quoted: message });
        return;
    }
    const medals = ['🥇','🥈','🥉','4️⃣','5️⃣'];
    const lines  = top.map((u, i) =>
        `${medals[i]} *${u.nickname}* — ${u.weeklyCoins} نقطة`
    ).join('\n');
    await safeSend(sock, chatId,
        { text: `╭─「 🏆 *صدارة الأسبوع بهذا القروب* 」\n\n${lines}\n\n╰──────────────────\n💡 النقاط تتجدد كل أسبوع\n${renewalNote}` },
        { quoted: message });
}

// ============================================================
// قائمة الأعضاء المسجلين بالقروب الحالي
// .اعضاء
// ============================================================
async function handleMemberList(sock, chatId, senderJid, message) {
    if (!isOwner(senderJid) && !isElite(senderJid)) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للنخبة فقط' }, { quoted: message });
        return;
    }
    if (!chatId || !chatId.endsWith('@g.us')) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message });
        return;
    }
    const participants = await _getGroupParticipants(sock, chatId);
    if (!participants) {
        await safeSend(sock, chatId, { text: '❌ تعذر جلب أعضاء القروب، حاول مرة ثانية' }, { quoted: message });
        return;
    }
    const users   = getAllUsers(chatId);
    const members = Object.entries(users)
        .filter(([jid]) => participants.some(p => jidMatches(p, jid)))
        .map(([jid, u]) => ({ jid, nickname: u.nickname, coins: u.coins }))
        .sort((a, b) => b.coins - a.coins);

    if (!members.length) {
        await safeSend(sock, chatId,
            { text: '📋 ما في أعضاء مسجلين بهذا القروب بعد!\nسجّل نفسك بـ *.تسجيل <لقبك>*' },
            { quoted: message });
        return;
    }
    const lines = members.map((m, i) => `${i + 1}. *${m.nickname}* — @${m.jid.split('@')[0]}  💰 ${m.coins}`).join('\n');
    await safeSend(sock, chatId, {
        text: `╭─「 👥 *أعضاء المتجر بهذا القروب (${members.length})* 」\n\n${lines}\n╰──────────────────`,
        mentions: members.map(m => m.jid)
    }, { quoted: message });
}

// ============================================================
// أوامر المؤسس
// ============================================================
async function handleAdminAddItem(sock, chatId, rawText, message) {
    const args = rawText.slice('.متجر اضف'.length).trim();
    const [mainPart, descPart] = args.split('|').map(s => s?.trim());
    if (!mainPart || !descPart) {
        await safeSend(sock, chatId, {
            text: '❌ الصيغة:\n*.متجر اضف <id> <سعر> <مخزون> <emoji> <اسم> | <وصف>*\n\nمثال:\n.متجر اضف gun 3000 -1 🔫 مسدس | يكتم الهدف دقيقتين'
        }, { quoted: message });
        return;
    }
    const parts = mainPart.split(/\s+/);
    if (parts.length < 5) {
        await safeSend(sock, chatId, { text: '❌ ناقص بيانات!' }, { quoted: message });
        return;
    }
    const [itemId, priceStr, stockStr, emoji, ...nameParts] = parts;
    const price = parseInt(priceStr);
    const stock = parseInt(stockStr);
    const name  = nameParts.join(' ');
    if (isNaN(price) || price < 0 || isNaN(stock)) {
        await safeSend(sock, chatId, { text: '❌ السعر والمخزون لازم أرقام' }, { quoted: message });
        return;
    }
    addItem(itemId, name, price, descPart, stock, emoji);
    await safeSend(sock, chatId, {
        text: `✅ تمت الإضافة!\n${emoji} *${name}*\n🆔 \`${itemId}\`  💰 ${price}  📦 ${stock === -1 ? '♾️' : stock}`
    }, { quoted: message });
}

async function handleAdminRemoveItem(sock, chatId, rawText, message) {
    const itemId  = rawText.slice('.متجر شيل'.length).trim();
    const removed = removeItem(itemId, chatId);
    await safeSend(sock, chatId,
        { text: removed ? `🗑️ تم حذف \`${itemId}\`` : `⚠️ \`${itemId}\` غير موجود` },
        { quoted: message });
}

// .غامض → عرض حالة المتجر الغامض
// ملاحظة: الحوض تلقائي بالكامل الحين — أي منتج بالمتجر تحت تصنيف "📦 أخرى" (نوعه مو من الأنواع
// المعروفة بالمتجر العادي) يدخل الحوض تلقائياً بدون أي أمر إضافة يدوي. الأمر هذا للعرض/المتابعة بس.
async function handleMysteryPool(sock, chatId, rawText, message) {
    const pool = getMysteryPool();
    const inv = getInventory(chatId);
    if (!pool.length) {
        await safeSend(sock, chatId, {
            text: '🎁 حوض المتجر الغامض فارغ حالياً — ما فيه أي منتج مصنّف "📦 أخرى" بالمتجر.'
        }, { quoted: message });
        return;
    }
    const lines = pool.map(id => inv[id] ? `• ${inv[id].emoji} ${inv[id].name} — \`${id}\`` : `• ⚠️ \`${id}\` (محذوف من المتجر)`).join('\n');
    const today = getFeaturedDiscount();
    const todayLine = (today?.itemId && inv[today.itemId])
        ? `\n\n🔥 المعروض اليوم: ${inv[today.itemId].emoji} ${inv[today.itemId].name}`
        : '';
    await safeSend(sock, chatId, {
        text: `🎁 *حوض المتجر الغامض* (${pool.length}) — تلقائي:\n\n${lines}${todayLine}`
    }, { quoted: message });
}

async function handleAdminSetPrice(sock, chatId, rawText, message) {
    const [itemId, priceStr] = rawText.slice('.متجر سعر'.length).trim().split(/\s+/);
    const price = parseInt(priceStr);
    if (!itemId || isNaN(price)) {
        await safeSend(sock, chatId, { text: '❌ الصيغة: *.متجر سعر <id> <سعر>*' }, { quoted: message });
        return;
    }
    const ok = updateItemBasePrice(itemId, price, chatId);
    await safeSend(sock, chatId,
        { text: ok ? `✅ سعر \`${itemId}\` → *${price}*` : `⚠️ \`${itemId}\` غير موجود` },
        { quoted: message });
}

async function handleAdminSetStock(sock, chatId, rawText, message) {
    const [itemId, stockStr] = rawText.slice('.متجر مخزون'.length).trim().split(/\s+/);
    const stock = parseInt(stockStr);
    if (!itemId || isNaN(stock)) {
        await safeSend(sock, chatId, { text: '❌ الصيغة: *.متجر مخزون <id> <كمية>*' }, { quoted: message });
        return;
    }
    const ok = updateItemStock(itemId, stock, chatId);
    await safeSend(sock, chatId,
        { text: ok ? `✅ مخزون \`${itemId}\` → *${stock === -1 ? '♾️' : stock}*` : `⚠️ \`${itemId}\` غير موجود` },
        { quoted: message });
}

function _getTargetFromMsg(message, rawText) {
    const mentioned = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
    const quoted    = message.message?.extendedTextMessage?.contextInfo?.participant   || null;
    return mentioned[0] || quoted || null;
}

async function handleAdminAddCoins(sock, chatId, rawText, message) {
    const target = _getTargetFromMsg(message, rawText);
    const amount = _extractAmount(rawText);
    if (!target || !amount || amount <= 0) {
        await safeSend(sock, chatId, { text: '❌ الصيغة: *.عملة اضف <كمية>* (مع منشن أو رد على رسالة الشخص)' }, { quoted: message });
        return;
    }
    const norm = normalizeShopJid(target);
    if (!isRegistered(norm, chatId)) {
        await safeSend(sock, chatId,
            { text: `⚠️ @${norm.split('@')[0]} غير مسجل`, mentions: [target] },
            { quoted: message });
        return;
    }
    addCoins(norm, amount, chatId);
    await safeSend(sock, chatId, {
        text: `✅ +${amount} نقطة لـ @${norm.split('@')[0]} (الآن: ${getUserCoins(norm, chatId)})`,
        mentions: [target]
    }, { quoted: message });
}

async function handleAdminRemoveCoins(sock, chatId, rawText, message) {
    const target = _getTargetFromMsg(message, rawText);
    const amount = _extractAmount(rawText);
    if (!target || !amount || amount <= 0) {
        await safeSend(sock, chatId, { text: '❌ الصيغة: *.عملة شيل <كمية>* (مع منشن أو رد على رسالة الشخص)' }, { quoted: message });
        return;
    }
    const norm = normalizeShopJid(target);
    if (!isRegistered(norm, chatId)) {
        await safeSend(sock, chatId,
            { text: `⚠️ @${norm.split('@')[0]} غير مسجل`, mentions: [target] },
            { quoted: message });
        return;
    }
    const ok = removeCoins(norm, amount, chatId);
    if (!ok) {
        await safeSend(sock, chatId,
            { text: `⚠️ رصيد @${norm.split('@')[0]} (${getUserCoins(norm, chatId)}) أقل من ${amount}`, mentions: [target] },
            { quoted: message });
        return;
    }
    await safeSend(sock, chatId, {
        text: `✅ -${amount} من @${norm.split('@')[0]} (الآن: ${getUserCoins(norm, chatId)})`,
        mentions: [target]
    }, { quoted: message });
}

async function handleAdminSetCoins(sock, chatId, rawText, message) {
    const target = _getTargetFromMsg(message, rawText);
    const amount = _extractAmount(rawText);
    if (!target || isNaN(amount) || amount < 0) {
        await safeSend(sock, chatId, { text: '❌ الصيغة: *.عملة تعيين <كمية>* (مع منشن أو رد على رسالة الشخص)' }, { quoted: message });
        return;
    }
    const norm = normalizeShopJid(target);
    if (!isRegistered(norm, chatId)) {
        await safeSend(sock, chatId,
            { text: `⚠️ @${norm.split('@')[0]} غير مسجل`, mentions: [target] },
            { quoted: message });
        return;
    }
    setCoins(norm, amount, chatId);
    await safeSend(sock, chatId, {
        text: `✅ نقاط @${norm.split('@')[0]} → *${amount}*`,
        mentions: [target]
    }, { quoted: message });
}

async function handleDeposit(sock, chatId, rawText, message) {
    const target = _getTargetFromMsg(message, rawText);
    const amount = _extractAmount(rawText);
    if (!target || !amount || amount <= 0) {
        await safeSend(sock, chatId, { text: '❌ الصيغة: *.ايداع <كمية>* (رد على رسالة الشخص أو منشنه)' }, { quoted: message });
        return;
    }
    const norm = normalizeShopJid(target);
    if (!isRegistered(norm, chatId)) {
        await safeSend(sock, chatId,
            { text: `⚠️ @${norm.split('@')[0]} غير مسجل`, mentions: [target] },
            { quoted: message });
        return;
    }
    addCoins(norm, amount, chatId);
    await safeSend(sock, chatId, {
        text: `✅ *تم الإيداع!*\n💰 +${amount} نقطة لـ @${norm.split('@')[0]} (الآن: ${getUserCoins(norm, chatId)})`,
        mentions: [target]
    }, { quoted: message });
}

async function handleWithdraw(sock, chatId, rawText, message) {
    const target = _getTargetFromMsg(message, rawText);
    const amount = _extractAmount(rawText);
    if (!target || !amount || amount <= 0) {
        await safeSend(sock, chatId, { text: '❌ الصيغة: *.سحب <كمية>* (رد على رسالة الشخص أو منشنه)' }, { quoted: message });
        return;
    }
    const norm = normalizeShopJid(target);
    if (!isRegistered(norm, chatId)) {
        await safeSend(sock, chatId,
            { text: `⚠️ @${norm.split('@')[0]} غير مسجل`, mentions: [target] },
            { quoted: message });
        return;
    }
    const ok = removeCoins(norm, amount, chatId);
    if (!ok) {
        await safeSend(sock, chatId,
            { text: `⚠️ رصيد @${norm.split('@')[0]} (${getUserCoins(norm, chatId)}) أقل من ${amount}`, mentions: [target] },
            { quoted: message });
        return;
    }
    await safeSend(sock, chatId, {
        text: `✅ *تم السحب!*\n💸 -${amount} من @${norm.split('@')[0]} (الآن: ${getUserCoins(norm, chatId)})`,
        mentions: [target]
    }, { quoted: message });
}

// ============================================================
// exports
// ============================================================

// ============================================================
// أوامر مؤسس إضافية
// ============================================================

/** .عملة مسح @شخص  أو  .عملة مسح كل */
async function handleAdminClearCoins(sock, chatId, rawText, message) {
    const isAll = /مسح\s+كل/.test(rawText);
    if (isAll) {
        const users = getAllUsers(chatId);
        for (const jid of Object.keys(users)) {
            setCoins(jid, 0);
        }
        await safeSend(sock, chatId,
            { text: `🗑️ تم مسح نقاط *${Object.keys(users).length}* مستخدم` },
            { quoted: message });
        return;
    }
    const target = _getTargetFromMsg(message, rawText);
    if (!target) {
        await safeSend(sock, chatId,
            { text: '❌ الصيغة:\n*.عملة مسح @شخص*\n*.عملة مسح كل*' },
            { quoted: message });
        return;
    }
    const norm = normalizeShopJid(target);
    if (!isRegistered(norm, chatId)) {
        await safeSend(sock, chatId,
            { text: `⚠️ @${norm.split('@')[0]} غير مسجل`, mentions: [target] },
            { quoted: message });
        return;
    }
    setCoins(norm, 0, chatId);
    await safeSend(sock, chatId,
        { text: `🗑️ تم مسح نقاط @${norm.split('@')[0]}`, mentions: [target] },
        { quoted: message });
}

/**
 * .مسح — يمسح نقاط جميع أعضاء القروب الحالي المسجلين فقط
 * يستخدم jidMatches للمقارنة المرنة (يتعامل مع @s.whatsapp.net و@lid و:n@)
 */
async function handleAdminClearGroupCoins(sock, chatId, message) {
    if (!chatId.endsWith('@g.us')) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message });
        return;
    }
    let participants = [];
    try {
        const meta = await sock.groupMetadata(chatId);
        participants = (meta?.participants || []).map(p => p.id);
    } catch (e) {
        await safeSend(sock, chatId, { text: '❌ تعذر جلب بيانات المجموعة' }, { quoted: message });
        return;
    }
    const users = getAllUsers(chatId);
    let cleared = 0;
    // jidMatches لمقارنة مرنة تتعامل مع كل صيغ الـ JID
    for (const [jid] of Object.entries(users)) {
        if (participants.some(p => jidMatches(p, jid))) {
            setCoins(jid, 0);
            cleared++;
        }
    }
    await safeSend(sock, chatId, {
        text: `🗑️ *تم مسح النقاط!*\n\nتم مسح نقاط *${cleared}* عضو مسجل في هذا القروب`
    }, { quoted: message });
}

// ============================================================
// البنك 🏦
// ============================================================

/**
 * .بنك  — عرض رصيد البنك
 */
async function handleBankBalance(sock, chatId, senderJid, message) {
    if (!await requireRegistered(sock, chatId, senderJid, message)) return;
    const bal  = getBankBalance(senderJid, chatId);
    const u    = getUser(senderJid, chatId);
    const ls   = getLoanStatus(senderJid);
    let loanLine = '│  ✅ ما عليك قرض';
    if (ls?.active) {
        const left = Math.max(0, ls.dueAt - Date.now());
        const days = Math.ceil(left / 86400000);
        loanLine = ls.overdue
            ? `│  🚨 *قرض متأخر!* المتبقي عليك: *${ls.owed}* (فائدة ${Math.round(ls.dailyRate*100)}%/يوم) — الشريحة ${ls.tier}\n│  ⚠️ السحب التلقائي من نقاطك وبنكك مستمر، والمتجر محظور عنك`
            : `│  💳 قرض ${ls.tier}: المتبقي عليك *${ls.owed}* — السداد خلال *${days}* يوم\n│  📌 السداد: *.بنك سداد [مبلغ]*`;
    }
    if (ls?.lastReport?.days) {
        const r = ls.lastReport;
        const assets = r.collectedAssets || 0;
        loanLine += `\n│  📜 تحديث: تأخرت ${r.days} يوم — سُحب ${r.collectedCoins + r.collectedBank} من نقاطك وبنكك${assets ? ` و${assets} من أصولك (مصنع/مملكة/مزرعة)` : ''}`;
    }
    const fee  = Math.round(BANK_FEE_RATE * 100);
    await safeSend(sock, chatId, {
        text:
`╭─「 🏦 *بنكك* 」
│
│  💰 نقاطك الحالية: *${u?.coins ?? 0}*
│  🏦 رصيد البنك:    *${bal}*
│
│  📌 الإيداع: *.بنك ايداع <مبلغ>*
│  📌 السحب:   *.بنك سحب* (أو *.بنك سحب <مبلغ>*)
│
│  ⚠️ رسوم الإيداع: *${fee}%* من كل إيداع
│  ✅ البنك لا يُصفَّر عند التجديد الأسبوعي
│
│  💳 القرض: *.بنك قرض <مبلغ>* (حتى ${LOAN_MAX})
${loanLine}
╰──────────────────`
    }, { quoted: message });
}

/**
 * .بنك ايداع <مبلغ>  — إيداع نقاط في البنك (خصم 10%)
 */
async function handleBankDeposit(sock, chatId, senderJid, rawText, message) {
    if (!await requireRegistered(sock, chatId, senderJid, message)) return;
    const amtStr = rawText.replace(/^\.بنك\s+ايداع\s*/i, '').trim();
    const amount = parseInt(amtStr, 10);
    if (!amount || amount <= 0) {
        await safeSend(sock, chatId, {
            text: '❌ الصيغة: *.بنك ايداع <مبلغ>*\nمثال: *.بنك ايداع 100*'
        }, { quoted: message });
        return;
    }
    const result = depositBank(senderJid, amount, chatId);
    if (!result.ok) {
        const msgs = {
            notRegistered: '❌ أنت غير مسجل في المتجر',
            noCoins      : `💸 نقاطك (${result.have}) أقل من المبلغ المطلوب (${amount})`,
            invalidAmount: '❌ المبلغ غير صحيح'
        };
        await safeSend(sock, chatId, { text: msgs[result.reason] || '❌ فشل الإيداع' }, { quoted: message });
        return;
    }
    await safeSend(sock, chatId, {
        text:
`✅ *تم الإيداع في البنك!*

💸 المبلغ المطلوب: *${amount}* نقطة
💳 رسوم الإيداع (${Math.round(BANK_FEE_RATE * 100)}%): *${result.fee}* نقطة
🏦 تم إيداع:  *${result.deposited}* نقطة

💰 نقاطك الآن:  *${result.newCoins}*
🏦 رصيد البنك: *${result.newBank}*`
    }, { quoted: message });
}

/**
 * .بنك سحب [مبلغ]  — سحب من البنك (بدون مبلغ = سحب الكل)
 */
async function handleBankWithdraw(sock, chatId, senderJid, rawText, message) {
    if (!await requireRegistered(sock, chatId, senderJid, message)) return;
    const amtStr = rawText.replace(/^\.بنك\s+سحب\s*/i, '').trim();
    const amount = amtStr ? parseInt(amtStr, 10) : 0;
    const result = withdrawBank(senderJid, amount || 0, chatId);
    if (!result.ok) {
        const msgs = {
            notRegistered: '❌ أنت غير مسجل في المتجر',
            emptyBank    : '🏦 رصيد البنك صفر — ما في شيء لسحبه'
        };
        await safeSend(sock, chatId, { text: msgs[result.reason] || '❌ فشل السحب' }, { quoted: message });
        return;
    }
    await safeSend(sock, chatId, {
        text:
`✅ *تم السحب من البنك!*

🏦 المسحوب:    *${result.withdrawn}* نقطة
💰 نقاطك الآن: *${result.newCoins}*
🏦 رصيد البنك: *${result.newBank}*`
    }, { quoted: message });
}

// طلبات القرض اللي تنتظر التأكيد (تنتهي بعد دقيقتين)
const LOAN_TERM_MS_DAYS = 7;
const _pendingLoans = new Map(); // senderJid -> { amount, expiresAt }
const LOAN_CONFIRM_MS = 2 * 60_000;

/**
 * .بنك قرض <مبلغ>  — يعرض تحذير المخاطر، والقرض ما ينصرف إلا بعد .بنك قرض تاكيد
 * .بنك قرض تاكيد  — يثبّت القرض الأخير اللي عرضت تحذيره
 */
async function handleBankLoan(sock, chatId, senderJid, rawText, message) {
    if (!await requireRegistered(sock, chatId, senderJid, message)) return;
    const reply = (text) => safeSend(sock, chatId, { text }, { quoted: message });
    const body = rawText.replace(/^\.بنك\s+قرض\s*/i, '').trim();
    const key = normalizeShopJid(senderJid);

    // ── التأكيد ──
    if (/^تاكيد$|^تأكيد$/.test(body)) {
        const pend = _pendingLoans.get(key);
        _pendingLoans.delete(key);
        if (!pend || pend.expiresAt < Date.now()) {
            await reply('⌛ ما عندك طلب قرض بانتظار التأكيد (أو انتهت المهلة).\nاطلب من جديد: *.بنك قرض <مبلغ>*');
            return;
        }
        const r = takeLoan(senderJid, pend.amount, chatId);
        if (!r.ok) {
            const msgs = {
                notRegistered: '❌ أنت غير مسجل في المتجر',
                range        : `❌ المبلغ لازم يكون بين ${LOAN_MIN} و ${LOAN_MAX}`,
                hasLoan      : `💳 عندك قرض قائم — المتبقي عليك *${r.owed}*. سدّده أول: *.بنك سداد*`,
                capped       : '❌ رصيدك مع القرض بيتجاوز الحد الأقصى للنقاط',
            };
            await reply(msgs[r.reason] || '❌ ما قدرت أعطيك القرض');
            return;
        }
        const days = Math.round((r.dueAt - Date.now()) / 86400000);
        await reply(
`✅ *تم تأكيد القرض ومنحه*

💰 المبلغ: *${r.principal}* نقطة
📈 المطلوب سداده: *${r.owed}* (فائدة ${Math.round(LOAN_INTEREST * 100)}%)
⏳ المهلة: *${days}* يوم
🧾 الشريحة: *${r.tier}*
💰 نقاطك الآن: *${r.newCoins}*

📌 السداد: *.بنك سداد [مبلغ]*`);
        return;
    }

    // ── طلب القرض: تحذير ثم انتظار التأكيد ──
    const amount = parseInt(body, 10);
    if (!amount || amount < LOAN_MIN || amount > LOAN_MAX) {
        await reply(`❌ الصيغة: *.بنك قرض <مبلغ>*\nبين ${LOAN_MIN} و ${LOAN_MAX} نقطة\nمثال: *.بنك قرض 50000*`);
        return;
    }
    const cur = getLoanStatus(senderJid);
    if (cur?.active) {
        await reply(`💳 عندك قرض قائم — المتبقي عليك *${cur.owed}*. سدّده أول: *.بنك سداد*`);
        return;
    }
    const tier = loanTier(amount);
    const owed = Math.round(amount * (1 + LOAN_INTEREST));
    const days = Math.round(LOAN_TERM_MS_DAYS);
    _pendingLoans.set(key, { amount, expiresAt: Date.now() + LOAN_CONFIRM_MS });
    await reply(
`⚠️ *تحذير قبل أخذ القرض*

💰 تستلم: *${amount}* نقطة
📈 لازم تسدّد: *${owed}* خلال *${days}* يوم
🧾 الشريحة: *${tier.name}*

🚨 *إذا ما سددت في المهلة:*
• فائدة يومية *${Math.round(tier.dailyRate * 100)}%* على المتبقي وتتراكم
• سحب تلقائي من نقاطك ثم من بنكك
• بيع إجباري لأصولك: نقاط المصنع والمنتجات والمواد، موارد المملكة، ومخزون المزرعة (بـ 60% من سعر البيع)
• قفل المملكة والمزرعة والمصنع لين تسدّد
• حظر من المتجر *${tier.banMs / 3600000} ساعة* (يتجدد كل يوم تأخير)

✅ إذا تبي تكمل وأنت متأكد: اكتب *.بنك قرض تاكيد*
⏳ التأكيد يخلص خلال دقيقتين.`);
}

/**
 * .بنك سداد [مبلغ] — يسدّد القرض (بدون مبلغ = يسدّد اللي يقدر عليه كله)
 */
async function handleBankRepay(sock, chatId, senderJid, rawText, message) {
    if (!await requireRegistered(sock, chatId, senderJid, message)) return;
    const amtStr = rawText.replace(/^\.بنك\s+سداد\s*/i, '').trim();
    const amount = amtStr ? parseInt(amtStr, 10) : 0;
    const r = repayLoan(senderJid, amount || 0, chatId);
    if (!r.ok) {
        const msgs = {
            notRegistered: '❌ أنت غير مسجل في المتجر',
            noLoan       : '✅ ما عليك قرض',
            noCoins      : `💸 نقاطك (${r.have}) ما تكفي للسداد — المتبقي عليك *${r.owed}*`,
        };
        await safeSend(sock, chatId, { text: msgs[r.reason] || '❌ فشل السداد' }, { quoted: message });
        return;
    }
    const head = r.cleared ? '🎉 *انسدد القرض بالكامل!*' : '💳 *تم السداد جزئياً*';
    await safeSend(sock, chatId, {
        text: `${head}\n\n💸 سددت: *${r.paid}*\n📌 المتبقي: *${r.remaining}*\n💰 نقاطك الآن: *${r.newCoins}*`
    }, { quoted: message });
}

// 🗑️ حذف كل البيانات نهائياً: المتجر + المزرعة + المصنع + المملكة (يحتاج تأكيد)
async function handleDeleteMyData(sock, chatId, senderJid, rawText, message) {
    const reply = (text) => safeSend(sock, chatId, { text }, { quoted: message });
    const n = normShopJid(senderJid);
    if (!isShopRegistered(n)) { await reply('❌ ما عندك بيانات في المتجر أصلاً.'); return; }
    const u = getUserForDelete(n);
    if (u && u.loan && u.loan.owed > 0) {
        await reply('🚫 عليك قرض لسا ما سدّدته، ما تقدر تحذف بياناتك قبل ما تسدّده.\n💳 سدّد بـ *.بنك سداد*');
        return;
    }
    const now = Date.now();
    if ((u?.effects?.shopBanned && now < u.effects.shopBanned.expiresAt) ||
        (u?.effects?.shopMuted && now < u.effects.shopMuted.expiresAt)) {
        await reply('🚫 ما تقدر تحذف بياناتك وأنت عليك عقوبة بالمتجر (حظر أو كتم)، انتظر تنتهي أول.');
        return;
    }
    const key = 'alldata:' + n;
    const parts = rawText.trim().split(/\s+/); // .متجر حذف بياناتي تأكيد
    if (parts[3] === 'تأكيد') {
        if (!confirmDelete(key)) {
            await reply('⌛ انتهت مهلة التأكيد أو ما فيه طلب حذف. اكتب *.متجر حذف بياناتي* من جديد.');
            return;
        }
        farmMod.deleteFarmData(n);
        factoryMod.deleteFactoryData(n);
        kingdomMod.deleteKingdomData(n);
        unregisterShopUser(n);
        await reply('🗑️ تم حذف بياناتك نهائياً من المتجر والمزرعة والمصنع والمملكة.\nتقدر تسجل من جديد بـ *.تسجيل <لقبك>* إذا تبي.');
        return;
    }
    requestDelete(key);
    await reply('⚠️ *تحذير:* بيحذف بياناتك نهائياً من *المتجر* (النقاط والأغراض والمشتريات والقسائم) و*المزرعة* و*المصنع* و*المملكة* والتحالف.\n\nما تقدر ترجعها بعد الحذف.\nللتأكيد اكتب *.متجر حذف بياناتي تأكيد* خلال دقيقة.');
}

module.exports = {
    handleDeleteMyData,
    handleBankLoan,
    handleBankRepay,
    handleRegister,
    handleChangeNickname,
    handleAdminSetNickname,
    handleAdminDeleteRegistration,
    handleViewNickname,
    handleBalance,
    rehydrateShopTimers,
    startShopExpirySweep,
    startPermissionReminderSweep,
    handlePurchaseHistory,
    handleMyInventory,
    handleMyCoupons,
    handleMyPermissions,
    handleExtendPermission,
    handleShopList,
    handleBuy,
    handleBetCommand,
    handleStatsCommand,
    handleUse,
    handleTransfer,
    handleLeaderboard,
    handleMemberList,
    handleAdminAddItem,
    handleAdminRemoveItem,
    handleMysteryPool,
    handleAdminSetPrice,
    handleAdminSetStock,
    handleAdminAddCoins,
    handleAdminRemoveCoins,
    handleAdminSetCoins,
    handleAdminClearCoins,
    handleAdminClearGroupCoins,
    handleDeposit,
    handleWithdraw,
    handleBankBalance,
    handleBankDeposit,
    handleBankWithdraw
};
