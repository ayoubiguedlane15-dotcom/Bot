// ── حماية من الكراش: أي خطأ غير ملتقط يُسجّل ويكمّل التشغيل بدل ما يطيح البوت ──

// ── سجل أحداث دائم: يحفظ سبب كل إيقاف بملف، عشان ما تحتاج تراقب الكونسول ──
const _fs = require('fs');
const _path = require('path');
const _EVENTS_LOG = _path.join(__dirname, 'data', 'bot_events.log');
function logEvent(kind, detail = '') {
    try {
        _fs.mkdirSync(_path.dirname(_EVENTS_LOG), { recursive: true });
        const line = `${new Date().toISOString()} | ${kind} | ${String(detail).slice(0, 2000)}\n`;
        _fs.appendFileSync(_EVENTS_LOG, line);
    } catch (e) { /* ما نكسر البوت بسبب السجل */ }
}
logEvent('START', `pid=${process.pid}`);
process.on('exit', (code) => logEvent('EXIT', `code=${code}`));
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    process.on(sig, () => { logEvent('SIGNAL', sig); process.exit(0); });
}

// ── حد الذاكرة: إذا تعدّى الحد، نطفي بشكل منظم (والاستضافة ترجعه) بدل ما تقتله فجأة ──
const MEM_LIMIT_MB = parseInt(process.env.MEM_LIMIT_MB || '900', 10);
setInterval(() => {
    const rssMb = Math.round(process.memoryUsage().rss / 1048576);
    if (rssMb > MEM_LIMIT_MB) {
        logEvent('MEMORY-RESTART', `rss=${rssMb}MB > limit=${MEM_LIMIT_MB}MB`);
        process.exit(1);
    }
}, 60 * 1000).unref();

process.on('unhandledRejection', (reason) => {
    const _d = reason && reason.stack ? reason.stack : String(reason);
    console.error('[CRASH-GUARD] unhandledRejection:', _d);
    logEvent('UNHANDLED-REJECTION', _d);
});
process.on('uncaughtException', (err) => {
    const _d = err && err.stack ? err.stack : String(err);
    console.error('[CRASH-GUARD] uncaughtException:', _d);
    logEvent('UNCAUGHT-EXCEPTION', _d);
});

// ── مراقبة الذاكرة: تسجّل الاستهلاك كل 5 دقايق عشان نعرف إذا الذاكرة تكبر ──
setInterval(() => {
    const m = process.memoryUsage();
    const mb = (n) => Math.round(n / 1048576);
    console.log(`[MEMORY] rss=${mb(m.rss)}MB heap=${mb(m.heapUsed)}/${mb(m.heapTotal)}MB ext=${mb(m.external)}MB`);
}, 5 * 60 * 1000).unref();

/**
 * King Saqr Bot - النسخة الآمنة (مع مركز العمليات)
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const settings = require('./settings');
const { getContentType } = require('baileys');
const { safeGroupAction } = require('./lib/safeGroupAction');
const { isElite, isOwner, addOwner, removeOwner, getOwnerUsers, isBotEnabled, setBotEnabled, getGroupSetting, setGroupSetting, addIgnoredUser, removeIgnoredUser, isIgnored, addPermanentBan, removePermanentBan, isPermanentBanned, getPermanentBanned, getMoabbedAllowedUsers, addMoabbedAllowed, removeMoabbedAllowed, isMoabbedAllowed, normalizeJid, jidMatches, getMutedUsers, addMutedUser, removeMutedUser, isMuted } = require('./lib/db');
const { listBackups, restoreBackup, maybeBackup } = require('./lib/backup');
const { safeSend } = require('./lib/safeSend');
const { parsePhoneFromText, phoneErrorText, removeRoleByNumber, rememberList, parseIndexFromText, looksLikeTypedUsername, usernameHintText, removeRoleByIndex } = require('./lib/numberTarget');
const { handleOwnerEvent } = require('./lib/ownerProtect');
const { sendToOps } = require('./lib/opsLogs');
const { sweepBannedAcrossSessions } = require('./lib/banSweep');
const { runFullCleanup } = require('./lib/sessionCleanup');
const { recordMessage: recordGroupMessage, recordActivity: recordGroupActivity } = require('./lib/groupStats');

const { checkStickerSpam } = require('./commands/antiStickerSpam');
const { checkMsgSpam } = require('./commands/antiMsgSpam');
const { handleAdminChange } = require('./commands/antiAdmin');
const { handleApprove } = require('./commands/antiApprove');
const { handleJoinEvent, handleLeaveEvent, handleWelcomeCommand, handleGoodbyeCommand } = require('./commands/welcomeGoodbye');
const { handleLinkDetection, handleAntiLinkCommand } = require('./commands/antiLink');
const { handleAntiContactCommand } = require('./commands/antiContact');
const { handleEliteCommand } = require('./commands/elite');
const { handleGroupManage } = require('./commands/groupManage');
// (banManage محمّل عند الحاجة)
const { handleManual } = require('./commands/manual');
require('./lib/tempCleaner').start(); // 🧹 تنظيف الملفات المؤقتة (عند التشغيل وكل 30 دقيقة)
const { handleRoleRemove } = require('./commands/roleRemove');
const { startGame, stopGame, forceStopGame, checkAnswer, isGameActive, getGameChatId } = require('./commands/typingRace');
const { startDismantleGame, stopDismantleGame, forceStopDismantleGame, checkDismantleAnswer, isDismantleGameActive } = require('./commands/dismantleGame');
const { startAssembleGame, stopAssembleGame, forceStopAssembleGame, checkAssembleAnswer, isAssembleGameActive } = require('./commands/assembleGame');
const { startImageGame, stopImageGame, forceStopImageGame, checkImageAnswer, isImageGameActive } = require('./commands/imageGame');
const { startEmojiGame, stopEmojiGame, forceStopEmojiGame, checkEmojiAnswer, isEmojiGameActive } = require('./commands/emojiGame');
const { startFlagGame, stopFlagGame, forceStopFlagGame, checkFlagAnswer, isFlagGameActive } = require('./commands/flagGame');
const { startReverseGame, stopReverseGame, forceStopReverseGame, checkReverseAnswer, isReverseGameActive } = require('./commands/reverseGame');
const { startFruitsGame, stopFruitsGame, forceStopFruitsGame, checkFruitsAnswer, isFruitsGameActive } = require('./commands/fruitsGame');
const { startMathGame, stopMathGame, forceStopMathGame, checkMathAnswer, isMathGameActive } = require('./commands/mathGame');
const { startBombGame, stopBombGame, forceStopBombGame, checkBombAnswer, isBombGameActive } = require('./commands/bombGame');
const { startChallenge, acceptChallenge, stopChallenge, forceStopChallenge, checkChallengeAnswer, isChallengeActive } = require('./commands/challengeGame');
const { startDeathNoteGame, stopDeathNoteGame, forceStopDeathNoteGame, joinDeathNoteGame, forceStartDeathNoteGame, checkDeathNoteAnswer, handleDeathNoteChoice, isDeathNoteActive } = require('./commands/deathNoteGame');
const { startXoGame, acceptXoGame, checkXoMove, stopXoGame, forceStopXoGame, isXoGameActive } = require('./commands/xoGame');

// ========== منع تشغيل أكثر من فعالية بنفس الوقت بنفس القروب ==========
function isAnyGameActive(chatId) {
    return isGameActive(chatId)
        || isDismantleGameActive(chatId)
        || isAssembleGameActive(chatId)
        || isImageGameActive(chatId)
        || isEmojiGameActive(chatId)
        || isFlagGameActive(chatId)
        || isReverseGameActive(chatId)
        || isFruitsGameActive(chatId)
        || isMathGameActive(chatId)
        || isBombGameActive(chatId)
        || isChallengeActive(chatId)
        || isDeathNoteActive(chatId)
        || isXoGameActive(chatId);
}
const { handleSona, handleSonaMemoryView, handleSonaMemoryClear, setSonaApiKey, setSonaEnabled, isSonaEnabled } = require('./commands/sona');
const {
    handleRegister, handleChangeNickname, handleAdminSetNickname, handleAdminDeleteRegistration, handleViewNickname,
    handleBalance, handlePurchaseHistory, handleMyInventory,
    handleMyCoupons, handleMyPermissions, handleExtendPermission, handleShopList, handleBuy, handleBetCommand, handleUse, handleTransfer,
    handleLeaderboard, handleMemberList,
    handleAdminAddItem, handleAdminRemoveItem, handleAdminSetPrice, handleAdminSetStock,
    handleMysteryPool,
    handleAdminAddCoins, handleAdminRemoveCoins, handleAdminSetCoins, handleAdminClearCoins,
    handleAdminClearGroupCoins,
    handleDeposit, handleWithdraw,
    handleBankBalance, handleBankDeposit, handleBankWithdraw, handleBankLoan, handleBankRepay,
    handleStatsCommand, handleDeleteMyData
} = require('./commands/shop');
const { handleAchievements } = require('./commands/achievements');
const { handleTerminalCommand } = require('./commands/terminal');
const { handleViewFiles, handleCreateFile, handleEditFile, handleDeleteFile, handleRenameFile, handleRestoreFile } = require('./commands/fileManager');
const { recordInteraction } = require('./lib/achievements');
const { handleFarm, deleteFarmData } = require('./commands/farm');
const { handleKingdom, deleteKingdomData, noteGroupSock } = require('./commands/kingdom');
const { handleFactory, deleteFactoryData } = require('./commands/factory');
const { isShopEnabled, setShopEnabled, hasPermission, wipeAndBanFromShop, removeShopBan, registerLoanLiquidator, isLoanBlocked } = require('./lib/shopDb');
const { liquidateFactory } = require('./commands/factory');
const { liquidateKingdom } = require('./commands/kingdom');
const { liquidateFarm } = require('./commands/farm');

// 💳 التصفية الإجبارية للقروض المتأخرة: المصنع أولاً، بعدين المملكة، بعدين المزرعة
registerLoanLiquidator((jid, amount) => {
    let got = liquidateFactory(jid, amount);
    if (got < amount) got += liquidateKingdom(jid, amount - got);
    if (got < amount) got += liquidateFarm(jid, amount - got);
    return got;
});
const { fetchGroups } = require('./lib/groupFetch');
const { handleTiktokEdit, handleTiktokSearch, handleLinkDownload, handleSticker, handleMusicSearch, handleSearchSelection, isPendingSearchActive, handleExtractAudio, handleStickerToImage } = require('./commands/tiktokTools');
// البوت الثاني — للحصول على رقمه لحمايته
let _getBot2Jid = null;
try { _getBot2Jid = require('./main2').getBot2Jid; } catch(e) {}

const channelInfo = { contextInfo: { forwardingScore: 1, isForwarded: true } };

// ========== نظام الردود المعلقة (سؤال تأبيد بعد الطرد بسبب جهة الاتصال) ==========
// البنية: { "chatId:senderId": { askedAt, senderNum } }
const _pendingBanConfirm = new Map();
const PENDING_BAN_TTL = 5 * 60 * 1000; // 5 دقائق للرد

// ========== مانع تكرار الاستجابة (يحل مشكلة "أكتب الأمر 3 مرات عشان يشتغل") ==========
const _processedMsgIds = new Set();
const _processedMsgTTL = 30000; // 30 ثانية
function isDuplicateMsg(msgId) {
    if (!msgId) return false;
    if (_processedMsgIds.has(msgId)) return true;
    _processedMsgIds.add(msgId);
    setTimeout(() => _processedMsgIds.delete(msgId), _processedMsgTTL);
    return false;
}

// ========== كاش groupMetadata لتسريع الأوامر (مشترك — lib/groupMetaCache.js) ==========
const { getCachedGroupMeta, invalidateGroupCache } = require('./lib/groupMetaCache');

// تحقق هل المرسل مشرف فعلي (إدمن واتساب) في القروب الحالي
async function isRealGroupAdmin(sock, chatId, senderId) {
    if (!chatId || !chatId.endsWith('@g.us')) return false;
    try {
        const meta = await getCachedGroupMeta(sock, chatId);
        const normalSender = normalizeJid(senderId);
        const info = meta?.participants?.find(p => jidMatches(p.id, normalSender));
        return info?.admin === 'admin' || info?.admin === 'superadmin';
    } catch (e) {
        return false;
    }
}

// تحقق هل البوت نفسه مشرف بالقروب الحالي — يُستخدم قبل أي أمر يحتاج
// إشراف (طرد/رفع/خفض/قفل/فتح/حذف) عشان نرد فوراً بدل ما نجرب وننتظر فشل
async function isBotGroupAdmin(sock, chatId) {
    if (!chatId || !chatId.endsWith('@g.us')) return false;
    try {
        const meta = await getCachedGroupMeta(sock, chatId);
        const botJid = normalizeJid(sock.user.id);
        const info = meta?.participants?.find(p => jidMatches(p.id, botJid));
        return info?.admin === 'admin' || info?.admin === 'superadmin';
    } catch (e) {
        return false;
    }
}

const NEEDS_ADMIN_MSG = { text: '🔒 لازم أكون مشرف بالقروب عشان أنفّذ هذا الأمر — رفّعني إشراف أول.' };

// اختصار: يرسل رسالة "محتاج إشراف" ويرجع true لو البوت فعلاً مو مشرف
// (يُستدعى بأول أي أمر إداري قبل أي محاولة تنفيذ)
async function blockIfBotNotAdmin(sock, chatId, message) {
    if (await isBotGroupAdmin(sock, chatId)) return false;
    await safeSend(sock, chatId, NEEDS_ADMIN_MSG, { quoted: message });
    return true;
}

// تحقق هل البوت نفسه مشرف بالقروب الحالي — تُستخدم قبل أي أمر يحتاج
// إشراف البوت (طرد/رفع/خفض/قفل/فتح/حذف...) عشان نرد فوراً بدل ما نحاول
// وننتظر فشل الإجراء نفسه.
async function isBotGroupAdmin(sock, chatId) {
    if (!chatId || !chatId.endsWith('@g.us')) return false;
    try {
        const meta = await getCachedGroupMeta(sock, chatId);
        const botJid = normalizeJid(sock.user.id);
        const info = meta?.participants?.find(p => jidMatches(p.id, botJid));
        return info?.admin === 'admin' || info?.admin === 'superadmin';
    } catch (e) {
        return false;
    }
}

const NEEDS_BOT_ADMIN_MSG = '🔒 ما أقدر أنفّذ هذا الأمر — لازم يكون عندي إشراف بهذا القروب أول شي.';

// نستخدمها بأول أي أمر يحتاج إشراف البوت: لو ما عنده إشراف، نرد فوراً
// ونوقف بدل ما نحاول وننتظر فشل الإجراء نفسه.
async function requireBotAdmin(sock, chatId, message) {
    if (await isBotGroupAdmin(sock, chatId)) return true;
    await safeSend(sock, chatId, { text: NEEDS_BOT_ADMIN_MSG }, { quoted: message });
    return false;
}

// ========== Helpers ذكية للاختصار والسرعة ==========
async function silentKick(sock, chatId, targetJid, opts = {}) {
    if (!targetJid) return false;
    const normal = normalizeJid(targetJid);
    try {
        await safeGroupAction(() => sock.groupParticipantsUpdate(chatId, [normal], 'remove'), 'طرد عضو', opts);
        console.log(`[SILENT KICK] تم طرد ${normal.split('@')[0]} من ${chatId}`);
        return true;
    } catch (e) {
        console.error('[SILENT KICK] فشل:', e.message);
        return false;
    }
}

// طرد قوي يجرب صيغ الـ JID المختلفة (نفس منطق المؤبد) - يُستخدم من جدار الحماية الفوري
async function robustKick(sock, chatId, senderId, opts = {}) {
    const normalSender = normalizeJid(senderId);
    const kickJids = [senderId, normalSender];
    if (normalSender.includes('@lid')) {
        const num = normalSender.split('@')[0];
        if (/^\d+$/.test(num)) kickJids.push(num + '@s.whatsapp.net');
    }
    for (const kj of kickJids) {
        if (await silentKick(sock, chatId, kj, opts)) return true;
    }
    return false;
}

// 🚫 كنس المؤبد: يطرد الشخص من كل قروب بكل الأرقام المتصلة (الأساسي + المربوطة)
// مو بس الرقم اللي سجّل التأبيد — وإلا باقي الأرقام تنتظر رسالة المؤبد أو دخوله قروب
async function sweepBanAllSessions(targets, originSock = null) {
    let socks = [];
    try { socks = require('./bot').getAllSocks(); } catch (e) {}
    if (originSock && !socks.includes(originSock)) socks = [originSock, ...socks];
    return sweepBannedAcrossSessions({ socks, targets, kick: (s, gid, jid) => robustKick(s, gid, jid) });
}

// ========== مركز العمليات ==========
let LOGS_GROUP_ID = null;
global.getOpsGroupId = () => LOGS_GROUP_ID; // يستخدمه قبول دخول المؤسس لتسجيل العملية بمركز العمليات
const LOGS_FILE = path.join(__dirname, 'data', 'logs_group.txt');

if (fs.existsSync(LOGS_FILE)) {
    LOGS_GROUP_ID = fs.readFileSync(LOGS_FILE, 'utf8').trim();
    console.log(`📋 مركز العمليات: ${LOGS_GROUP_ID}`);
}

// ========== مركز الربط ==========
// قروب مخصص (يعيّنه المؤسس بـ .مركز الربط بدون رقم) — أي عضو داخل هذا
// القروب بالذات يقدر يستخدم .ربط <رقم> و .فك_ربط <رقم> بدون ما يحتاج يكون مؤسس/نخبة.
// خارج هذا القروب، الأمرين يظلّان مقفولين على المؤسس فقط زي ما كانا.
let LINK_CENTER_GROUP_ID = null;
const LINK_CENTER_FILE = path.join(__dirname, 'data', 'link_center_group.txt');

if (fs.existsSync(LINK_CENTER_FILE)) {
    LINK_CENTER_GROUP_ID = fs.readFileSync(LINK_CENTER_FILE, 'utf8').trim();
    console.log(`🔗 مركز الربط: ${LINK_CENTER_GROUP_ID}`);
}

async function sendToLogs(sock, message, mentions = []) {
    if (!LOGS_GROUP_ID) return;
    try {
        // من أي رقم عضو بقروب المركز (الرقم اللي شاف الحدث ممكن يكون مو عضو فيه)
        await sendToOps({ logsGroupId: LOGS_GROUP_ID, content: { text: message, mentions }, preferredSock: sock });
    } catch (err) {
        console.error('فشل إرسال الإشعار:', err);
    }
}

// قائمة الكلمات التي تحذف فقط (بدون طرد)
const DELETE_ONLY_WORDS = [
    "زنجي", "الزنجي", "زنجية", "الزنجية", "زنوج", "الزنوج",
    "اسود", "السود", "سوداء", "السوداء",
    "زنديق", "الزنديق", "زندقة", "الزندقة",
    "زنا", "الزنا", "زاني", "زانية",
    "كلب", "الكلب", "كلاب", "الكلاب", "كلبة", "الكلبة",
    "حمار", "الحمار", "حمير", "الحمير", "حمارة", "الحمارة",
    "حيوان", "الحيوان", "حيوانات", "الحيوانات",
    "حيوانة", "الحيوانة",
    "زق", "الزق",
    "خرا", "الخرا", "خرية", "الخرية", "سافل", "سافلة", "السافل", "السافلة",
    "بصبعلك", "بصبعك", "بصابعك", "بصابيعك", "بصبع", "بصابيع", "تصبيع", "صبع", "صبعت", "صبعتلك",
    "قواد", "قوادين", "القواد", "القوادين",
    "فيمبوي", "الفيمبوي", "فيمبوية", "الفيمبوية", "فيمبويين", "الفيمبويين",
    "فيمبويات", "الفيمبويات", "فيمبويز", "الفيمبويز",
    "🍆", "🍑", "🏳️‍⚧️", "🏳️‍🌈", "🫦", "👙", "💋", "👄", "🍌", "🖕",
    "زب", "الزب", "زبي", "زبهم",
    "كس", "الكس", "كسمكم", "كسمك", "طيزك", "طيزكم", "نيك", "النيك",
    "انيككم", "ربكم", "خصيتين", "الخصيتين", "قلاويا", "خصية", "الخصية",
    "كسي", "حتشون", "الحتشون", "قحبة", "القحبة", "كحبة", "الكحبة",
    "قحاب", "القحاب", "قحبات", "القحبات", "كحبات", "الكحبات", "المهبل",
    "بزازل", "البزازل", "البزول", "بزولة", "بزولتك", "بزولتي", "القحبة",
    "الكحبات", "مهبلك", "مهبل", "انيكه", "بنيكه", "ثدي", "الثدي",
    "الاثداء", "اثداء", "نكاح", "النكاح", "بنكحك", "ناكك", "منيوك",
    "منيوكة", "المنيوكة", "مص", "المص", "مصي", "تمص", "تمصي", "عرص",
    "العرص", "خول", "الخول", "كسكم", "الغايات", "فوري", "فالفوري", "فوريز",
    "الفوريز", "ليزبيان", "ليزبيانز", "اغتصاب", "الاغتصاب", "بغتصبك", "اغصبتك",
    "اباحي", "اباحيات", "متناكة", "المتناكة", "شرموطة", "الشرمطة",
    "شرمطة", "شرموط", "الشرموط", "قواد", "قوادين", "القواد", "القوادين",
    "ديوث", "قحب", "شرمطه", "منيوك", "ناكوك", "ناكوني", "سكس",
    "زامل", "فاسد", "ديتوك", "كبسوك", "اريانو", "وي ريفי",
    "قنيطة", "قنيطتك", "معرص", "مخنث", "خايب", "خايبة", "شكشوكة",
    "قدك", "قدتك", "ديتوك جنيه",
    "👉👌", "مركوب", "blowjob", "مركوبة", "ممحون", "ممحونة", "المركوب", "المركوبة", "الممحون", "الممحونة",
    "عبد", "بتاعي", "بتاعك", "بتاعتك", "تبعي", "عبيد", "العبيد", "نكتك", "نكتكم", "نكت", "عبدي",
    "تلحس", "اتلحس", "نكتها", "قرد", "قرود", "قردة", "قرده", "69", "مخنث", "المخنث", "مياو" , "شراميط" , "الشراميط" , "يزنجي" , "يزنجيه" , "يزنجية" , "كلزق" , "كلخرا" , "عبدة" , "عبده"
];

function cleanTextForFilter(text) {
    let cleaned = text.normalize('NFKD').replace(/[\u064B-\u065F\u0670]/g, '');
    cleaned = cleaned.toLowerCase().replace(/[^\u0600-\u06FFa-zA-Z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
    return cleaned;
}

function cleanPunctuation(text) {
    return text.replace(/[؟?؟!¡;:.,،]/g, '');
}

// ================================================================
// 🛡️ فحص الحماية المركزي — المؤسس محصّن من كل الأوامر
// ================================================================
function isProtected(jid) {
    return isOwner(jid);
}

async function rejectIfProtected(sock, chatId, target, message) {
    if (isProtected(target)) {
        await safeSend(sock, chatId, {
            text: `❌ ما يمكن تنفيذ هذا الأمر على المؤسس`,
            mentions: [target]
        }, { quoted: message });
        return true;
    }
    return false;
}

// ================================================================
// - Instant Security Gate (Non-blocking Early Check)
// ================================================================
// يُستدعى من أول سطر فعلي داخل handleMessages، قبل دخول الرسالة لأي
// طابور ثقيل (الألعاب الأربعة، فحوصات السبام، الأوامر...).
// المبدأ: Early Return — أي رسالة خطيرة (جهة اتصال ملغومة) أو مسيئة
// تُعالج وتُقطع هنا فوراً (return true) دون أن تكمل لباقي الكود،
// فلا تتراكم في طابور الـ Event Loop خلف الألعاب الثقيلة.
// أي رسالة طبيعية تمر من هنا في أقل من 1ms (return false) لتتابع مسارها.
async function instantSecurityGate(sock, chatId, senderId, message, rawText) {
    // المؤسس محصّن تماماً — لا يُطبَّق عليه أي فحص أمني
    if (isOwner(senderId)) return false;

    // ---------- 1) فحص جهات الاتصال الملغومة (vCards) ----------
    // فحص فوري بدون أي await على الإطلاق - أسرع فحص ممكن في الكود كله
    const msgType = getContentType(message.message);
    const isContact = msgType === 'contactMessage'
        || msgType === 'contactsArrayMessage'
        || !!message.message.contactMessage
        || !!message.message.contactsArrayMessage;

    if (isContact) {
        // مفعّلة افتراضياً لأي قروب ما سوى تعطيل صريح لها (.جهة طفي)
        const contactConfig = getGroupSetting('antiContact', chatId);
        const contactEnabled = contactConfig ? contactConfig.enabled !== false : true;
        if (contactEnabled) {
            // حماية المشرفين من الطرد الخاطئ (نستخدم الكاش الموجود فقط - بلا أي طلب شبكة جديد)
            try {
                const meta = await getCachedGroupMeta(sock, chatId);
                const isAdmin = meta?.participants?.some(
                    p => p.id === senderId && (p.admin === 'admin' || p.admin === 'superadmin')
                );
                if (isAdmin) return false;
            } catch (e) { /* فشل الكاش لا يوقف الحماية */ }

            // ⚡ الحذف والقفل يصيران بنفس اللحظة (Promise.all) — أسرع رد فعل
            // ممكن، يوقف أي جهات اتصال ثانية توصل حتى لو تأخر/فشل الحذف أو
            // الطرد تحت ضغط سيل رسائل متتالي. الطرد يصير بعدها لوحده لأنه
            // يعتمد على ترتيب زمني (لو صار قبل ما الحذف يوصل لباقي الأعضاء،
            // العضو يطلع من القروب وتضل جهة الاتصال ظاهرة عندهم رغم "نجاح"
            // الحذف من طرف البوت)
            await Promise.all([
                safeSend(sock, chatId, { delete: message.key }, { skipFloodGuard: true, silent: true }).catch(() => {}),
                safeGroupAction(() => sock.groupSettingUpdate(chatId, 'announcement'), 'قفل تلقائي - جهة اتصال ملغومة')
            ]);

            await robustKick(sock, chatId, senderId);

            const senderNum = senderId.split('@')[0];
            console.log(`[SECURITY GATE] ⚡ جهة اتصال ملغومة من ${senderNum} في ${chatId} ← تم الحذف وقفل القروب والطرد والتأبيد التلقائي`);

            // 🚫 تأبيد تلقائي فوري (بدون انتظار تأكيد) — النخبة يقدرون يلغونه
            // بكتابة "لا" خلال المهلة، إذا ما ردوا يضل مؤبد
            const normalizedSender = normalizeJid(senderId);
            if (!isProtected(normalizedSender)) {
                addPermanentBan(normalizedSender);
                // يطرد من باقي القروبات بكل الأرقام (بالخلفية)
                sweepBanAllSessions([normalizedSender], sock).catch(e => console.error('[BAN SWEEP]', e.message));

                const pendingKey = `${chatId}:${normalizedSender}`;
                _pendingBanConfirm.set(pendingKey, { askedAt: Date.now(), senderJid: normalizedSender, senderNum });
                // ننظف السجل بعد انتهاء المهلة
                setTimeout(() => _pendingBanConfirm.delete(pendingKey), PENDING_BAN_TTL);

                try {
                    await safeSend(sock, chatId, {
                        text: `⚠️ *تم طرد* @${senderNum} بسبب إرسال جهة اتصال\n🔒 *تم قفل القروب تلقائياً* (فقط المشرفين يقدرون يرسلون الآن)\n🚫 *تم تأبيده تلقائياً* — سيُطرد من أي قروب يدخله\n\nاكتب *لا* خلال 5 دقائق لإلغاء التأبيد (للنخبة فقط)`,
                        mentions: [senderId]
                    });
                } catch (e) { /* تجاهل فشل إرسال الرسالة */ }
            } else {
                try {
                    await safeSend(sock, chatId, {
                        text: `⚠️ *تم طرد* @${senderNum} بسبب إرسال جهة اتصال\n🔒 *تم قفل القروب تلقائياً* (فقط المشرفين يقدرون يرسلون الآن)`,
                        mentions: [senderId]
                    });
                } catch (e) { /* تجاهل فشل إرسال الرسالة */ }
            }

            return true; // ⛔ قطع تام
        }
    }

    // ---------- 2) فحص مضاد الشتائم السريع (رسائل نصية فقط) ----------
    if (rawText) {
        const badwordConfig = getGroupSetting('antiBadword', chatId);
        if (badwordConfig && badwordConfig.enabled) {
            const textWithoutPunctuation = cleanPunctuation(rawText);
            const cleanedText = cleanTextForFilter(textWithoutPunctuation);
            const words = cleanedText.split(/\s+/).filter(w => w.length > 0);

            const foundDeleteWord = DELETE_ONLY_WORDS.find(word => {
                if (/[^\u0600-\u06FFa-zA-Z0-9\s]/.test(word)) {
                    return rawText.includes(word);
                }
                return words.includes(word.toLowerCase());
            });

            if (foundDeleteWord) {
                try {
                    const meta = await getCachedGroupMeta(sock, chatId);
                    if (meta?.announce === true) return false; // الجروب مقفول، تجاهل

                    await safeSend(sock, chatId, { delete: message.key }, { skipFloodGuard: true, silent: true });
                    const userNum = senderId.split('@')[0];
                    await safeSend(sock, chatId, {
                        text: `⚠️ *تم حذف كلمة ممنوعة*\n👤 المستخدم: @${userNum}`,
                        mentions: [senderId]
                    });
                } catch (err) { /* تجاهل أخطاء الحذف بصمت */ }
                return true; // ⛔ قطع تام قبل دخول الأوامر
            }
        }
    }

    // ---------- 3) رسالة طبيعية ----------
    return false; // تمرّ بسلاسة لباقي الألعاب/السبام/الأوامر
}

async function sendHelp(sock, chatId, message, args = '') {
    // قائمة الأوامر الجديدة (الفئات + أوامر كل فئة) — commands/menu.js
    await require('./commands/menu').sendMenu(sock, chatId, message, args, channelInfo);
}

// ========== extractTarget خارج handleMessages لتجنب إعادة البناء في كل رسالة ==========
function extractTarget(rawText, message) {
            const mentioned = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
            const quotedSenderLid = message.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0]?.includes('@lid')
                ? message.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0]
                : null;

            if (mentioned.length > 0) {
                const m = mentioned[0];
                const normal = m.includes(':') ? m.split(':')[0] + (m.includes('@') ? '@' + m.split('@')[1] : '') : m;
                // لو منشن وفيه participant بصيغة مختلفة، نرجع كليهم
                const participantLid = message.message?.extendedTextMessage?.contextInfo?.participant || null;
                const extraLid = participantLid && participantLid !== m ? participantLid : null;
                return { jid: normal, extraJid: extraLid };
            }
            const quoted = message.message?.extendedTextMessage?.contextInfo?.participant || null;
            if (quoted) {
                const normal = quoted.includes(':') ? quoted.split(':')[0] + (quoted.includes('@') ? '@' + quoted.split('@')[1] : '') : quoted;
                return { jid: normal, extraJid: null };
            }
            // نجمع النص الكامل للرسالة (واتساب يحول الأرقام لروابط)
            const msgContent = message.message?.extendedTextMessage;
            const contextText = msgContent?.text || rawText;
            // نشيل اسم الأمر ونجمع كل الأرقام اللي بعده
            const cmdMatch = contextText.match(/\.(?:kick remove|kick|مؤبد اضف|مؤبد ازل|مؤبد|مشرف اضف|مشرف ازل|مشرف)\s*(.*)/s);
            const afterCmd = cmdMatch ? cmdMatch[1] : contextText;
            // نجمع كل الأرقام من النص كله بعد الأمر (حتى لو فيها مسافات أو شرطات)
            let clean = afterCmd.replace(/[^0-9]/g, '');
            if (clean.length > 5) {
                // لو الرقم مقلوب بسبب RTL، نعكسه
                const reversed = clean.split('').reverse().join('');
                if (reversed.length >= 10 && reversed.length <= 15) {
                    const cleanScore = clean.match(/^(966|212|1|44|971)/) ? 2 : 1;
                    const revScore = reversed.match(/^(966|212|1|44|971)/) ? 2 : 1;
                    if (revScore > cleanScore) clean = reversed;
                }
            }
            // الرقم اليدوي ممنوع — لازم منشن أو رد
            return null;
}

// ========== اقتراح الأمر الصحيح عند الغلط بأوامر حساسة ==========
// نحسب أقرب أمر معروف لأي أمر مكتوب غلط، ونقترحه بدل ما نتجاهله بصمت
const SENSITIVE_COMMANDS = [
    '.طرد', '.رفع', '.خفض', '.قفل', '.فتح', '.حذف',
    '.مؤبد', '.كتم', '.تجاهل', '.نخبة', '.مشرف', '.مركز',
    '.تشغيل', '.إيقاف', '.حالة',
    '.رابط', '.جهة', '.شتيمة', '.ترحيب', '.وداع',
    '.تسجيل', '.متجر', '.تحويل', '.استخدم', '.شراء', '.رهان', '.سونا', '.فعالية',
    '.ايديت', '.بحث', '.مسح', '.ايداع', '.سحب', '.صورة', '.احصائيات'
];

function _levenshtein(a, b) {
    if (a === b) return 0;
    const al = a.length, bl = b.length;
    if (al === 0) return bl;
    if (bl === 0) return al;
    const prev = new Array(bl + 1);
    const curr = new Array(bl + 1);
    for (let j = 0; j <= bl; j++) prev[j] = j;
    for (let i = 1; i <= al; i++) {
        curr[0] = i;
        for (let j = 1; j <= bl; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
        }
        for (let j = 0; j <= bl; j++) prev[j] = curr[j];
    }
    return prev[bl];
}

// يرجع أقرب أمر حساس معروف لو الفرق بسيط (خطأ إملائي محتمل)، وإلا null
function findClosestCommand(typedCmd) {
    if (!typedCmd || !typedCmd.startsWith('.') || typedCmd.length < 3) return null;
    if (SENSITIVE_COMMANDS.includes(typedCmd)) return null; // الأمر صحيح أصلاً
    let best = null, bestDist = Infinity;
    for (const known of SENSITIVE_COMMANDS) {
        const dist = _levenshtein(typedCmd, known);
        if (dist < bestDist) { bestDist = dist; best = known; }
    }
    // حد الخطأ المسموح يتناسب مع طول الكلمة عشان ما نقترح أوامر بعيدة تماماً
    const threshold = typedCmd.length <= 4 ? 1 : 2;
    return (best && bestDist > 0 && bestDist <= threshold) ? best : null;
}

const botSweepStarted = new WeakSet();

async function handleMessages(sock, messageUpdate, isPrimary = true) {
    try {
        if (sock && typeof sock === 'object' && !botSweepStarted.has(sock)) {
            botSweepStarted.add(sock);
            require('./commands/botDetector').startBotDetector(); // 🤖 كاشف البوتات (فحص كل 5 ثواني)
        }
        
        const { messages, type } = messageUpdate;
        if (type !== 'notify') return;
        // 🤖 نتعلم ربط المعرّف الخاص بالرقم من الرسايل (لكاشف البوتات)
        for (const m of messages || []) { try { require('./commands/botDetector').learnFromMessage(m); } catch (e) {} }
        const message = messages[0];
        if (!message?.message) return;

        // ⚡ فلترة سريعة قبل أي معالجة
        const chatId = message.key.remoteJid;
        if (!chatId || chatId === 'status@broadcast') return;
        // 🔒 البوت ما يرد بالخاص أبداً (القروبات بس)
        if (!chatId.endsWith('@g.us')) return;

        // ⛔ منع تكرار معالجة نفس الرسالة (يحل مشكلة عدم الاستجابة)
        const msgId = message.key?.id;
        if (isDuplicateMsg(msgId)) return;

        const senderId = message.key.participant || message.key.remoteJid;
        const isGroup = chatId.endsWith('@g.us');
        const isFromMe = message.key.fromMe;
        const senderIsElite = isElite(senderId) || isFromMe || isOwner(senderId);

        const rawText = (message.message?.conversation || message.message?.extendedTextMessage?.text || '').trim();
        const text = rawText.toLowerCase();
        const isSticker = !!message.message?.stickerMessage;

        const botActive = !isGroup || isBotEnabled(chatId);

        global.sock = sock;

        // ================================================================
        // 🛡️ جدار الحماية الفوري — يشتغل دايماً حتى لو البوت مطفي بـ.إيقاف
        // (.إيقاف يوقف الفعاليات/الأوامر العادية بس، مو الحمايات)
        // ================================================================
        if (isGroup && !isFromMe && !senderIsElite) {
            const blocked = await instantSecurityGate(sock, chatId, senderId, message, rawText);
            if (blocked) return;
        }

        // 🏆 الإنجازات: كل رسالة صالحة = تفاعل، والرسالة أثناء فعالية = مشاركة.
        // التنفيذ خفيف ومؤجل داخلياً بالحفظ المؤجل للمتجر.
        if (!isFromMe && botActive && senderId) {
            try {
                // إشعارات الإنجازات متوقفة: التتبع والمكافآت شغالة، والمستخدم يشوفها بأمر .انجازات
                recordInteraction(senderId, chatId, isGroup && isAnyGameActive(chatId));
            } catch (e) {}
        }

        // 📊 إحصائيات القروب اليومية (لأمر .احصائيات) — عدّاد رسائل خفيف لكل قروب
        // (يشمل رسائل البوت نفسه كمان، مو بس الأعضاء)
        if (isGroup && botActive && senderId) {
            // لرسائل البوت نفسه، message.key.participant غالباً فاضي فيرجع
            // senderId = remoteJid (رقم القروب) بالغلط — نصحح لجيدي البوت الفعلي
            const statsSenderId = isFromMe ? normalizeJid(sock.user.id) : senderId;
            try { recordGroupMessage(chatId, statsSenderId); } catch (e) {}
        }

        // ================================================================
        // 👑 معالجة رد النخبة لإلغاء التأبيد التلقائي (لا فقط)
        // ================================================================
        if (isGroup && senderIsElite && rawText) {
            const normalizedText = rawText.trim();
            if (normalizedText === 'لا') {
                // نبحث عن أي pending في هذا القروب
                let foundKey = null;
                let foundData = null;
                for (const [key, val] of _pendingBanConfirm.entries()) {
                    if (key.startsWith(chatId + ':')) {
                        foundKey = key;
                        foundData = val;
                        break;
                    }
                }
                if (foundKey && foundData) {
                    _pendingBanConfirm.delete(foundKey);
                    removePermanentBan(foundData.senderJid);
                    await safeSend(sock, chatId, {
                        text: `✅ تم إلغاء التأبيد — @${foundData.senderNum} محظور من القروب فقط.`,
                        mentions: [foundData.senderJid]
                    });
                    return;
                }
            }
        }

        // لو البوت مطفي، تجاهل كل شيء ما عدا أوامر التشغيل والنخبة
        if (isGroup && !botActive && !isFromMe) {
            const isActivateCmd = text === '.تشغيل' || text === '.حالة';
            if (!isActivateCmd && !senderIsElite) return;
            if (isActivateCmd && !senderIsElite && !(await isRealGroupAdmin(sock, chatId, senderId))) return;
        }

        // ⚡ الفعاليات بالتوازي بدل التسلسل (يقلل التأخير)
        if (isGroup && !isFromMe && rawText && botActive) {
            const gameChecks = [];
            if (isGameActive(chatId))          gameChecks.push(checkAnswer(sock, message));
            if (isDismantleGameActive(chatId)) gameChecks.push(checkDismantleAnswer(sock, message));
            if (isAssembleGameActive(chatId))  gameChecks.push(checkAssembleAnswer(sock, message));
            if (isImageGameActive(chatId))     gameChecks.push(checkImageAnswer(sock, message));
            if (isEmojiGameActive(chatId))     gameChecks.push(checkEmojiAnswer(sock, message));
            if (isFlagGameActive(chatId))      gameChecks.push(checkFlagAnswer(sock, message));
            if (isReverseGameActive(chatId))   gameChecks.push(checkReverseAnswer(sock, message));
            if (isFruitsGameActive(chatId))    gameChecks.push(checkFruitsAnswer(sock, message));
            if (isMathGameActive(chatId))      gameChecks.push(checkMathAnswer(sock, message));
            if (isBombGameActive(chatId))      gameChecks.push(checkBombAnswer(sock, message));
            if (isChallengeActive(chatId))      gameChecks.push(checkChallengeAnswer(sock, message));
            if (isDeathNoteActive(chatId))     gameChecks.push(checkDeathNoteAnswer(sock, message));
            if (isXoGameActive(chatId))        gameChecks.push(checkXoMove(sock, message));
            if (isPendingSearchActive(chatId)) gameChecks.push(handleSearchSelection(sock, message));
            if (gameChecks.length > 0) await Promise.all(gameChecks);
        }

        // 🛡️ الحمايات دايماً شغالة حتى لو البوت مطفي بـ.إيقاف (مؤبد/كتم/سبام/روابط)
        if (isGroup && !isFromMe) {
            const normalSender = normalizeJid(senderId);
            if (!senderIsElite && isPermanentBanned(normalSender)) {
                // الطرد في الخلفية (non-blocking) — لا نعيق معالجة أي رسالة أخرى
                (async () => {
                    try {
                        const kicked1 = await robustKick(sock, chatId, senderId);
                        if (!kicked1) {
                            await new Promise(r => setTimeout(r, 1000));
                            await robustKick(sock, chatId, senderId);
                        } else {
                            // تحقق بعد ثانيتين باستخدام الكاش
                            await new Promise(r => setTimeout(r, 2000));
                            const meta = await getCachedGroupMeta(sock, chatId).catch(() => null);
                            if (meta?.participants?.some(p => jidMatches(p.id, normalSender))) {
                                await robustKick(sock, chatId, senderId);
                            }
                        }
                    } catch (e) {
                        console.error('[PERMABAN] فشل الطرد عند الرسالة:', e.message);
                    }
                })();
                return; // نمنع الرسالة من المتابعة فوراً
            }

            // ترتيب الأولويات: جهة الاتصال + الشتائم تمت معالجتهما فوراً
            // في جدار الحماية الفوري (instantSecurityGate) أعلى الملف.
            // الباقي هنا: كتم ← سبام الرسائل ← سبام الملصقات ← الروابط

            // فحص الكتم — احذف رسالة أي شخص مكتوم في هذا القروب
            if (!senderIsElite && !isOwner(senderId) && isMuted(chatId, senderId)) {
                try {
                    await safeSend(sock, chatId, { delete: message.key }, { skipFloodGuard: true, silent: true });
                } catch (e) { /* تجاهل أخطاء الحذف */ }
                return;
            }

            // فحص سبام الرسائل
            if (!senderIsElite) {
                const spammedMsg = await checkMsgSpam(sock, chatId, senderId, message);
                if (spammedMsg) return;
            }

            // فحص سبام الملصقات
            if (!senderIsElite && isSticker) {
                const spammedSticker = await checkStickerSpam(sock, chatId, senderId, message);
                if (spammedSticker) return;
            }

            if (rawText && !senderIsElite) {
                const kicked = await handleLinkDetection(sock, chatId, senderId, message, rawText);
                if (kicked) return;
            }
        }


        // ========== الرد على رسائل سونا مباشرة (بدون .سونا) ==========
        // تتفعّل سونا بدون كتابة الأمر .سونا في حالتين:
        // 1) كتابة "سونا" لوحدها أو ضمن جملة (نداء مباشر)، حتى لو كانت رد على شخص ثاني
        // 2) الرد (Reply) على رسالة سابقة للبوت نفسه
        if (rawText && !text.startsWith('.') && !isFromMe) {
            const ctxInfo = message.message?.extendedTextMessage?.contextInfo;
            const quotedParticipant = ctxInfo?.participant || '';

            // نتعرف على "رد على البوت" من توقيع رسائل سونا نفسها
            const quotedText = ctxInfo?.quotedMessage?.conversation ||
                ctxInfo?.quotedMessage?.extendedTextMessage?.text || '';
            const isReplyToBot = !!(quotedParticipant && /^🌸\s*\*سونا\*/.test(quotedText.trim()));
            // "سونا" لازم تكون كلمة مستقلة، مو جزء من كلمة ثانية (مثل "تسونادي")
            // نتأكد إنها مو ملاصقة لحرف عربي قبلها أو بعدها
            const isCalledByName = /(^|[^\u0600-\u06FF])سونا($|[^\u0600-\u06FF])/i.test(rawText);

            if (isReplyToBot || isCalledByName) {
                // فحص هل سونا مفعّلة في هذا القروب
                const sonaActive = isGroup
                    ? (typeof isSonaEnabled === 'function'
                        ? isSonaEnabled(chatId)
                        : (getGroupSetting('sonaEnabled', chatId)?.enabled !== false)) // افتراضي: مفعّلة
                    : true;
                if (!sonaActive) return; // سونا مطفية في هذا القروب
                const senderIsEliteMention = isElite(senderId) || isFromMe;
                if (!senderIsEliteMention && !hasPermission(senderId, 'perm_sona')) {
                    await safeSend(sock, chatId, {
                        text: '🔒 التحدث مع سونا يحتاج صلاحية مؤقتة من المتجر.\n📌 اشترِ الصلاحية بـ *.شراء سونا* ثم كلمها مباشرة لمدة 24 ساعة.'
                    }, { quoted: message });
                    return;
                }
                await handleSona(sock, chatId, senderId, rawText, message);
                return;
            }
        }

        if (!text.startsWith('.')) return;

        // ================================================================
        // 🛒 نظام المتجر
        // ================================================================

        // تشغيل / تعطيل المتجر بالكامل (المؤسس أو مشرفين القروب)
        if (text === '.متجر شغل' || text === '.متجر طفي') {
            let allowed = isOwner(senderId);
            if (!allowed && isGroup) {
                try {
                    const meta = await getCachedGroupMeta(sock, chatId);
                    allowed = meta?.participants?.some(
                        p => p.id === senderId && (p.admin === 'admin' || p.admin === 'superadmin')
                    );
                } catch (e) { /* فشل الكاش يعتبر غير مسموح */ }
            }
            if (!allowed) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس أو مشرفين القروب فقط' }, { quoted: message });
                return;
            }
            const enable = text === '.متجر شغل';
            setShopEnabled(chatId, enable);
            await safeSend(sock, chatId, {
                text: enable
                    ? '✅ تم تشغيل المتجر بهذا القروب — رجعت كل الأوامر (المتجر، المزرعة، الفعاليات) تشتغل'
                    : '🔒 تم تعطيل المتجر بهذا القروب فقط — توقفت كل أوامر المتجر والمزرعة والفعاليات هنا (حتى أوامر المؤسس) لين تشغّله برجوع بـ *.متجر شغل*'
            }, { quoted: message });
            return;
        }

        // 👹 نحدّث السوكت اللي يخدم هذا القروب (يستخدمه مؤقت الزعماء للإرسال)
        if (chatId.endsWith('@g.us')) noteGroupSock(sock, chatId);

        // حارس عام: لو المتجر معطّل، نوقف أي أمر متجر ثاني قبل ما يوصل لأي دالة
        const SHOP_PREFIXES = [
            '.تسجيل', '.تغيير لقب', '.لقب', '.نقاطي', '.مشترياتي', '.مخزني', '.قسائمي', '.صلاحياتي', '.تمديد',
            '.متجر', '.شراء', '.رهان', '.استخدم', '.تحويل', '.صدارة', '.اعضاء', '.عملة', '.ايداع', '.سحب', '.مسح',
            '.تيك', '.ايديت', '.بحث', '.ملصق', '.صوت', '.صورة', '.استخراج', '.بنك', '.فعاليات', '.احصائيات',
            // 🌾 المزرعة
            '.مزرعة',
            // 🏰 المملكة
            '.مملكة',
            // 🎮 الفعاليات/الألعاب (كل أوامرها تعتمد على نظام النقاط بالمتجر)
            '.فعالية', '.تحدي', '.قبول التحدي', '.ايقاف تحدي', '.اكسو', '.قبول اكسو',
            '.انضم', '.اختار', '.انجازات'
        ];
        // .انضم للقنبلة ما يحتاج المتجر — لا نعرض "المتجر متوقف" عليه أثناء فعالية القنبلة
        if (!isShopEnabled(chatId) && SHOP_PREFIXES.some(p => text.startsWith(p)) && !(text === '.انضم' && isBombGameActive(chatId))) {
            await safeSend(sock, chatId, { text: '🔒 المتجر متوقف حالياً في هذا القروب' }, { quoted: message });
            return;
        }

        // ── أوامر إدارة السيرفر (المؤسس فقط) ──
        if (text.startsWith('.ترمنال')) {
            await handleTerminalCommand(sock, chatId, senderId, rawText, message, isOwner);
            return;
        }
        if (text.startsWith('.عرض_ملفات')) {
            await handleViewFiles(sock, chatId, senderId, rawText, message, isOwner);
            return;
        }
        if (text.startsWith('.انشاء_ملف')) {
            await handleCreateFile(sock, chatId, senderId, rawText, message, isOwner);
            return;
        }
        if (text.startsWith('.تعديل_ملف')) {
            await handleEditFile(sock, chatId, senderId, rawText, message, isOwner);
            return;
        }
        if (text.startsWith('.حذف_ملف')) {
            await handleDeleteFile(sock, chatId, senderId, rawText, message, isOwner);
            return;
        }
        if (text.startsWith('.تسمية_ملف')) {
            await handleRenameFile(sock, chatId, senderId, rawText, message, isOwner);
            return;
        }
        if (text.startsWith('.استرجاع_ملف')) {
            await handleRestoreFile(sock, chatId, senderId, rawText, message, isOwner);
            return;
        }

        // ── إعادة تشغيل البوت (المؤسس فقط) — يفيد بعد أي تعديل بالكود عبر
        // .تعديل_ملف main.js/bot.js، لأن التعديل ما يشتغل فعلياً إلا بعد ريستارت ──
        if (text.startsWith('.اعادة_تشغيل') || text.startsWith('.ريستارت')) {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
                return;
            }
            await safeSend(sock, chatId, { text: '🔄 جاري إعادة تشغيل البوت... بيرجع يشتغل خلال ثواني.' }, { quoted: message });
            console.log(`[RESTART] طلب إعادة تشغيل يدوي من ${senderId}`);
            setTimeout(() => process.exit(0), 1500); // مهلة بسيطة عشان رسالة التأكيد توصل قبل الإغلاق
            return;
        }

        // ── أوامر الصلاحيات المشتراة من المتجر: تيك توك / ملصق / موسيقى ──
        // .ايديت (الأمر الجديد المباشر) + .تيك ايديت (للتوافق مع القديم)
        if (text.startsWith('.ايديت') || text.startsWith('.تيك ايديت')) {
            await handleTiktokEdit(sock, chatId, senderId, rawText, message);
            return;
        }
        // .بحث (الأمر الجديد المباشر) + .تيك بحث (للتوافق مع القديم)
        if (text.startsWith('.بحث') || text.startsWith('.تيك بحث')) {
            await handleTiktokSearch(sock, chatId, senderId, rawText, message);
            return;
        }
        // .رابط <رابط فيديو> = تحميل فيديو (تيك توك أو أي موقع). .رابط شغل/طفي (بدون رابط) يبقى أمر حماية الروابط بالقروب — يكمل للسويتش تحت
        if (text.startsWith('.رابط')) {
            const linkArg = rawText.replace(/^\.رابط/i, '').trim();
            if (/^https?:\/\//i.test(linkArg)) {
                await handleLinkDownload(sock, chatId, senderId, rawText, message);
                return;
            }
        }
        if (text.startsWith('.ملصق')) {
            await handleSticker(sock, chatId, senderId, message);
            return;
        }
        if (text.startsWith('.استخراج')) {
            await handleExtractAudio(sock, chatId, senderId, message);
            return;
        }
        if (text === '.صورة') {
            await handleStickerToImage(sock, chatId, senderId, message);
            return;
        }
        if (text.startsWith('.صوت')) {
            const query = rawText.slice('.صوت'.length).trim();
            await handleMusicSearch(sock, chatId, senderId, query, message);
            return;
        }

        // ── فئة 1: التسجيل ──
        // .تسجيل حذف @شخص  ← المؤسس يحذف تسجيل عضو بالكامل (لازم قبل الشرط العام تحت)
        if (text.startsWith('.تسجيل حذف')) {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
                return;
            }
            await handleAdminDeleteRegistration(sock, chatId, rawText, message);
            return;
        }
        // .تسجيل لقب @شخص <لقب>  ← المؤسس يسجل/يعدّل لقب عضو مباشرة (لازم قبل الشرط العام تحت)
        if (text.startsWith('.تسجيل لقب')) {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
                return;
            }
            await handleAdminSetNickname(sock, chatId, rawText, message);
            return;
        }
        if (text.startsWith('.تسجيل')) {
            await handleRegister(sock, chatId, senderId, rawText, message);
            return;
        }
        if (text.startsWith('.تغيير لقب')) {
            await handleChangeNickname(sock, chatId, senderId, rawText, message);
            return;
        }
        if (text === '.لقب' || text.startsWith('.لقب ') || text.startsWith('.لقب@')) {
            await handleViewNickname(sock, chatId, senderId, message);
            return;
        }
        if (text === '.نقاطي') {
            await handleBalance(sock, chatId, senderId, message);
            return;
        }
        if (text === '.مشترياتي') {
            await handlePurchaseHistory(sock, chatId, senderId, message);
            return;
        }
        if (text === '.مخزني') {
            await handleMyInventory(sock, chatId, senderId, message);
            return;
        }
        if (text === '.قسائمي') {
            await handleMyCoupons(sock, chatId, senderId, message);
            return;
        }
        if (text === '.صلاحياتي') {
            await handleMyPermissions(sock, chatId, senderId, message);
            return;
        }
        if (text.startsWith('.تمديد')) {
            await handleExtendPermission(sock, chatId, senderId, rawText, message);
            return;
        }

        // ── فئة 2: الشراء والاستخدام ──
        // ── قائمة الفعاليات ──
        if (text === '.فعاليات' || text === '.الفعاليات') {
            const { GAME_POINTS } = require('./lib/shopDb');
            await safeSend(sock, chatId, {
                text:
`🎮 *الفعاليات المتاحة*
━━━━━━━━━━━━━━━

📖 *فعالية الكتابة (تايبنج ريس)* — *+${GAME_POINTS.typing}* نقطة
   └ *.فعالية كتابة شغل / طفي*

🔤 *فعالية التفكيك* — *+${GAME_POINTS.dismantle}* نقطة
   └ *.فعالية تفكيك شغل / طفي*

🔧 *فعالية التركيب* — *+${GAME_POINTS.assemble}* نقطة
   └ *.فعالية تركيب شغل / طفي*

🖼️ *فعالية الصور* — *+${GAME_POINTS.image}* نقطة
   └ *.فعالية صور شغل / طفي*

😄 *فعالية الإيموجي* — *+${GAME_POINTS.emoji}* نقطة
   └ *.فعالية ايموجي شغل / طفي*

🌍 *فعالية الأعلام* — *+${GAME_POINTS.flag}* نقطة
   └ *.فعالية اعلام شغل / طفي*

🔄 *فعالية عكس الكلمة* — *+${GAME_POINTS.reverse}* نقطة
   └ *.فعالية عكس شغل / طفي*

🍎🐾 *فعالية فواكه وحيوانات* — *+${GAME_POINTS.fruits}* نقطة
   └ *.فعالية فواكه وحيوانات شغل / طفي*

➗ *فعالية رياضيات* — *+${GAME_POINTS.math}* نقطة
   └ *.فعالية رياضيات شغل / طفي*

💣 *فعالية القنبلة* — إقصاء تصفوي، الفائز يأخذ *+${GAME_POINTS.bomb}* نقطة
   └ *.فعالية قنبلة شغل / طفي* — اكتب *.انضم* خلال دقيقة، وتبدأ اللعبة تلقائياً
   └ مرّر القنبلة بمنشن لاعب آخر قبل ما تنفجر عندك!

📓 *فعالية ديث نوت* — إقصاء بالقلوب ❤️❤️❤️
   └ *.فعالية ديث نوت شغل / طفي / ابدا* — يحتاج 3+ لاعبين مسجلين
   └ *.انضم* للمشاركة | *.اختار @شخص* (لفائز الجولة)
   └ 🥇 50×العدد | 🥈 50×نصف العدد | 🥉 نصف الثاني | 🎖️ الباقي 50

❌⭕ *فعالية اكس أو* — فوز: 250 نقطة | خسارة: 125 نقطة | تعادل: 100 نقطة
   └ *.اكسو @شخص* لتحدي عضو مسجل | *.قبول اكسو* للقبول
   └ أثناء اللعب اكتب رقم من 1 إلى 9 لوضع علامتك

⚔️ *فعالية التحدي* — 20 جولة، المتحدي يختار أي فعالية يتحدى فيها
   └ *.تحدي @شخص <نوع>* — الأنواع: كتابة، تفكيك، تركيب، عكس، صور، ايموجي، اعلام، فواكه
   └ *.قبول التحدي* للقبول | *.ايقاف تحدي* للإلغاء (مشرف/نخبة)
   └ 🏆 الفائز ياخذ *x5* الجائزة العادية للفعالية المختارة
   └ 🥈 الخاسر ياخذ *نص* جائزة الفائز

━━━━━━━━━━━━━━━
💡 النقاط تضاف لحسابك في المتجر تلقائياً عند الفوز`
            }, { quoted: message });
            return;
        }

        if (text === '.انجازات' || text === '.انجازات يومية') {
            await handleAchievements(sock, chatId, senderId, rawText, message);
            return;
        }

        if (text.startsWith('.متجر حذف')) {
            await handleDeleteMyData(sock, chatId, senderId, rawText, message);
            return;
        }
        if (text === '.متجر' || text === '.متجر عرض') {
            await handleShopList(sock, chatId, senderId, message);
            return;
        }
        // ── مزرعة المتجر 🌾 ──
        if (text === '.مزرعة' || text === '.مزرعتي' || text === '.متجر مزرعة' || text.startsWith('.مزرعة ')) {
            if (isLoanBlocked(senderId)) {
                await safeSend(sock, chatId, { text: '🚫 عليك قرض متأخر — المزرعة مقفولة لين تسدّد.\n💳 سدّد بـ *.بنك سداد*' }, { quoted: message });
                return;
            }
            await handleFarm(sock, chatId, senderId, rawText, message);
            return;
        }
        // ── مملكة المتجر 🏰 ──
        // 🥤 المصنع
        if (text === '.مصنع' || text.startsWith('.مصنع ')) {
            if (isLoanBlocked(senderId)) {
                await safeSend(sock, chatId, { text: '🚫 عليك قرض متأخر — المصنع مقفول لين تسدّد.\n💳 سدّد بـ *.بنك سداد*' }, { quoted: message });
                return;
            }
            await handleFactory(sock, chatId, senderId, rawText, message);
            return;
        }
        if (text === '.مملكة' || text === '.مملكتي' || text.startsWith('.مملكة ')) {
            if (isLoanBlocked(senderId)) {
                await safeSend(sock, chatId, { text: '🚫 عليك قرض متأخر — المملكة مقفولة لين تسدّد.\n💳 سدّد بـ *.بنك سداد*' }, { quoted: message });
                return;
            }
            await handleKingdom(sock, chatId, senderId, rawText, message);
            return;
        }
        if (text.startsWith('.شراء')) {
            await handleBuy(sock, chatId, senderId, rawText, message);
            return;
        }
        if (text === '.احصائيات') {
            await handleStatsCommand(sock, chatId, senderId, message);
            return;
        }
        if (text.startsWith('.رهان')) {
            await handleBetCommand(sock, chatId, senderId, rawText, message);
            return;
        }
        if (text.startsWith('.استخدم')) {
            await handleUse(sock, chatId, senderId, rawText, message);
            return;
        }
        if (text.startsWith('.تحويل')) {
            await handleTransfer(sock, chatId, senderId, rawText, message);
            return;
        }

        // ── فئة 3: لوحة الصدارة وأعضاء القروب ──
        if (text === '.صدارة') {
            await handleLeaderboard(sock, chatId, message);
            return;
        }
        if (text === '.اعضاء') {
            await handleMemberList(sock, chatId, senderId, message);
            return;
        }

        // ── فئة 4: أوامر المؤسس (المخزن + العملات) ──
        if (text === '.غامض' || text.startsWith('.غامض ')) {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
                return;
            }
            await handleMysteryPool(sock, chatId, rawText, message);
            return;
        }
        if (text.startsWith('.متجر اضف')) {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
                return;
            }
            await handleAdminAddItem(sock, chatId, rawText, message);
            return;
        }
        if (text.startsWith('.متجر شيل')) {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
                return;
            }
            await handleAdminRemoveItem(sock, chatId, rawText, message);
            return;
        }
        if (text.startsWith('.متجر سعر')) {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
                return;
            }
            await handleAdminSetPrice(sock, chatId, rawText, message);
            return;
        }
        if (text.startsWith('.متجر مخزون')) {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
                return;
            }
            await handleAdminSetStock(sock, chatId, rawText, message);
            return;
        }
        if (text.startsWith('.عملة اضف')) {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
                return;
            }
            await handleAdminAddCoins(sock, chatId, rawText, message);
            return;
        }
        // ── أوامر البنك 🏦 (لكل المستخدمين) ──
        if (text === '.بنك') {
            await handleBankBalance(sock, chatId, senderId, message);
            return;
        }
        if (text.startsWith('.بنك قرض')) {
            await handleBankLoan(sock, chatId, senderId, rawText, message);
            return;
        }
        if (text.startsWith('.بنك سداد')) {
            await handleBankRepay(sock, chatId, senderId, rawText, message);
            return;
        }
        if (text.startsWith('.بنك ايداع')) {
            await handleBankDeposit(sock, chatId, senderId, rawText, message);
            return;
        }
        if (text.startsWith('.بنك سحب')) {
            await handleBankWithdraw(sock, chatId, senderId, rawText, message);
            return;
        }

        if (text.startsWith('.ايداع')) {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
                return;
            }
            await handleDeposit(sock, chatId, rawText, message);
            return;
        }
        if (text.startsWith('.سحب')) {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
                return;
            }
            await handleWithdraw(sock, chatId, rawText, message);
            return;
        }
        // .ايقاف_البوت — يوقف تشغيل البوت بالكامل (نخبة فقط)
        if (text === '.ايقاف_البوت') {
            if (!isElite(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للنخبة فقط' }, { quoted: message });
                return;
            }
            await safeSend(sock, chatId, { text: '🔴 جاري إيقاف البوت...\n\n⚠️ ملاحظة: لو الاستضافة معدّة على إعادة تشغيل تلقائي عند التوقف، البوت راح يرجع يشتغل من نفسه بعد كذا ثانية.' }, { quoted: message });
            setTimeout(() => process.exit(0), 1500);
            return;
        }
        // .مسح — يمسح نقاط كل أعضاء القروب الحالي المسجلين فقط (مؤسس فقط)
        if (text === '.مسح') {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
                return;
            }
            await handleAdminClearGroupCoins(sock, chatId, message);
            return;
        }
        // .استرجاع بيانات — عرض/استرجاع نسخة احتياطية من بيانات المتجر والإعدادات (مؤسس فقط)
        if (text === '.استرجاع بيانات' || text.startsWith('.استرجاع بيانات ')) {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
                return;
            }
            const parts = text.split(/\s+/);
            const choice = parts[2]; // .استرجاع بيانات <رقم>
            const backups = listBackups();

            if (!choice) {
                if (backups.length === 0) {
                    await safeSend(sock, chatId, { text: '📦 ما فيه نسخ احتياطية متوفرة حالياً.\nأول نسخة تلقائية تصير خلال أول 30 دقيقة من تشغيل البوت مع أول عملية حفظ بالمتجر.' }, { quoted: message });
                    return;
                }
                const list = backups.map((f, i) => {
                    const ts = f.replace('backup-', '').replace('.json', '').replace('_', ' ');
                    return `${i + 1}. ${ts}`;
                }).join('\n');
                await safeSend(sock, chatId, {
                    text: `📦 *النسخ الاحتياطية المتوفرة* (الأحدث أول):\n\n${list}\n\nللاسترجاع: *.استرجاع بيانات <رقم>*\n⚠️ الاسترجاع يستبدل بيانات المتجر والمزرعة والإعدادات الحالية بالكامل`
                }, { quoted: message });
                return;
            }

            const idx = parseInt(choice, 10) - 1;
            if (isNaN(idx) || idx < 0 || idx >= backups.length) {
                await safeSend(sock, chatId, { text: '❌ رقم غير صحيح. اكتب *.استرجاع بيانات* بدون رقم لعرض القائمة' }, { quoted: message });
                return;
            }
            const result = await restoreBackup(backups[idx]);
            if (result.ok) {
                await safeSend(sock, chatId, { text: `✅ *تم الاسترجاع بنجاح*\n\nمن نسخة بتاريخ: ${result.takenAt}\n\n⚠️ لازم تعيد تشغيل البوت الآن عشان يقرأ البيانات المسترجعة.` }, { quoted: message });
            } else {
                await safeSend(sock, chatId, { text: `❌ فشل الاسترجاع: ${result.error}` }, { quoted: message });
            }
            return;
        }
        // .نسخ_احتياطي — يأخذ نسخة احتياطية فورية يدوياً (مؤسس فقط)
        if (text === '.نسخ_احتياطي') {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
                return;
            }
            const filename = await maybeBackup(true);
            if (filename) {
                await safeSend(sock, chatId, { text: `✅ تم أخذ نسخة احتياطية: ${filename}` }, { quoted: message });
            } else {
                await safeSend(sock, chatId, { text: '❌ فشل أخذ النسخة الاحتياطية (راجع اللوق)' }, { quoted: message });
            }
            return;
        }
        // .صورة بوت — تغيير صورة البوت (مجاناً للمؤسس فقط دائماً)
        // بقية الأعضاء: يشترون عنصر "تغيير صورة البوت" من المتجر ويستخدمونه بـ *.استخدم <رمزه>* (استهلاك لمرة واحدة)
        if (text === '.صورة بوت' || text === '.صورة البوت') {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, {
                    text: '🔒 هذا الأمر المباشر للمؤسس فقط.\n📌 تقدر تغيّر صورة البوت بشراء العنصر من المتجر ثم *.استخدم <رمز العنصر>* (رد على صورة) — راجع *.متجر*'
                }, { quoted: message });
                return;
            }
            try {
                const { downloadMediaMessage } = require('baileys');
                const { getContentType } = require('baileys');
                // نبحث عن الصورة في الرسالة المقتبسة أو الرسالة المرسلة مباشرة
                let imgMsg = null;
                const quotedCtx = message.message?.extendedTextMessage?.contextInfo;
                const quotedImg = quotedCtx?.quotedMessage?.imageMessage;
                const directImg = message.message?.imageMessage;
                if (quotedImg) {
                    imgMsg = { message: { imageMessage: quotedImg }, key: { ...message.key, id: quotedCtx.stanzaId, participant: quotedCtx.participant } };
                } else if (directImg) {
                    imgMsg = message;
                }
                if (!imgMsg) {
                    await safeSend(sock, chatId, { text: '❌ رد على صورة لتغيير صورة البوت\nمثال: رد على صورة واكتب *.صورة بوت*' }, { quoted: message });
                    return;
                }
                await safeSend(sock, chatId, { text: '⏳ جاري تغيير الصورة...' }, { quoted: message });
                const imgBuffer = await downloadMediaMessage(imgMsg, 'buffer', {});
                await safeGroupAction(() => sock.updateProfilePicture(sock.user.id, imgBuffer), 'تغيير صورة البوت');
                await safeSend(sock, chatId, { text: '✅ تم تغيير صورة البوت بنجاح! 🎉' }, { quoted: message });
            } catch (e) {
                console.error('[BotPic] خطأ:', e.message);
                await safeSend(sock, chatId, { text: '❌ فشل تغيير الصورة — تأكد إن البوت مسجل ورقم الهاتف صحيح' }, { quoted: message });
            }
            return;
        }
        if (text.startsWith('.عملة شيل')) {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
                return;
            }
            await handleAdminRemoveCoins(sock, chatId, rawText, message);
            return;
        }
        if (text.startsWith('.عملة تعيين')) {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
                return;
            }
            await handleAdminSetCoins(sock, chatId, rawText, message);
            return;
        }
        if (text.startsWith('.عملة مسح')) {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
                return;
            }
            await handleAdminClearCoins(sock, chatId, rawText, message);
            return;
        }

        // ================================================================
        // 🔗 ربط أرقام إضافية كنسخ ثانية كاملة من البوت (مؤسس فقط، حد أقصى 5)
        // ================================================================
        if (text.startsWith('.ربط')) {
            // ⚠️ كل رقم مربوط يشغّل نسخة مستقلة من هذا الملف وتستقبل نفس رسائل القروب،
            // فلو نفّذنا هذا الأمر من كل الأرقام بنفس الوقت يصير سباق (نفس الرقم يحاول
            // يترابط عدة مرات بالتوازي) وتطلع رسائل نجاح/فشل متضاربة. نخليه على الأساسي فقط.
            if (!isPrimary) return;
            const isInLinkCenter = LINK_CENTER_GROUP_ID && chatId === LINK_CENTER_GROUP_ID;
            if (!isOwner(senderId) && !isInLinkCenter) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط، أو لأي عضو داخل *مركز الربط* المخصص.' }, { quoted: message });
                return;
            }
            const numArg = rawText.replace(/^\.ربط/, '').trim().replace(/[^0-9]/g, '');
            if (!numArg || numArg.length < 10) {
                await safeSend(sock, chatId, { text: '❌ اكتب رقم صحيح مع رمز الدولة بعد الأمر\nمثال: *.ربط 9665xxxxxxxx*' }, { quoted: message });
                return;
            }

            const { getLinkedCount, MAX_LINKED, findByNumber, canAttemptLinkNow, getLinkCooldownRemaining } = require('./lib/linkedSessions');
            if (findByNumber(numArg)) {
                await safeSend(sock, chatId, { text: '⚠️ هذا الرقم مربوط بالبوت بالفعل.' }, { quoted: message });
                return;
            }
            if (getLinkedCount() >= MAX_LINKED) {
                await safeSend(sock, chatId, { text: `❌ وصلت للحد الأقصى (${MAX_LINKED} أرقام مربوطة).\n📌 فك رقم أول بـ *.فك_ربط <رقم>* أو شوف القائمة بـ *.الأرقام_المرتبطة*` }, { quoted: message });
                return;
            }
            if (!canAttemptLinkNow()) {
                const remainSec = Math.ceil(getLinkCooldownRemaining() / 1000);
                await safeSend(sock, chatId, {
                    text: `⏳ لازم تستنى شوي قبل ربط رقم جديد (باقي ~${remainSec} ثانية).\n📌 ربط عدة أرقام بسرعة من نفس السيرفر يزيد احتمال كشف واتساب للنشاط — الأفضل تربط رقم كل فترة، مو كلها دفعة وحدة.`
                }, { quoted: message });
                return;
            }

            await safeSend(sock, chatId, { text: `⏳ جاري إنشاء جلسة جديدة للرقم *${numArg}*...` }, { quoted: message });
            try {
                const { linkNewNumber } = require('./bot');
                const code = await linkNewNumber(numArg, chatId, sock);
                await safeSend(sock, chatId, {
                    text: `🔑 *رمز الاقتران:*\n\n*${code}*\n\n📱 من واتساب الرقم *${numArg}*:\nالإعدادات ← الأجهزة المرتبطة ← ربط جهاز برقم الهاتف ← أدخل الرمز خلال 60 ثانية.\n\n✅ بمجرد ما يتصل، البوت يبلغك تلقائياً هنا.`
                }, { quoted: message });
            } catch (e) {
                await safeSend(sock, chatId, { text: `❌ فشل الربط: ${e.message}` }, { quoted: message });
            }
            return;
        }

        // ================================================================
        // 🔗 مركز الربط — تعيين قروب مخصص (مؤسس فقط)، بدون أي رقم.
        // بمجرد التعيين، أي عضو داخل هذا القروب بالذات يقدر يستخدم
        // .ربط <رقم> مباشرة (خارج هذا القروب تظل .ربط للمؤسس فقط).
        // نفس آلية .مركز العمليات بالضبط.
        // ================================================================
        if (text.startsWith('.مركز الربط') || text.startsWith('.مركز_الربط')) {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
                return;
            }
            if (!isGroup) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر فقط للمجموعات' }, { quoted: message });
                return;
            }
            LINK_CENTER_GROUP_ID = chatId;
            fs.writeFileSync(LINK_CENTER_FILE, chatId);
            await safeSend(sock, chatId, {
                text: '✅ *تم تعيين هذه المجموعة كمركز للربط*\n🔗 من الحين أي عضو هنا يقدر يستخدم *.ربط <رقم>* و *.فك_ربط <رقم>* مباشرة بدون ما يحتاج يكون مؤسس أو نخبة.'
            }, { quoted: message });
            return;
        }

        if (text.startsWith('.فك_ربط') || text.startsWith('.فك ربط')) {
            // نفس سبب حاجز .ربط أعلاه — منع تنفيذ الأمر بالتوازي من كل الأرقام المربوطة.
            if (!isPrimary) return;
            const isInLinkCenter = LINK_CENTER_GROUP_ID && chatId === LINK_CENTER_GROUP_ID;
            if (!isOwner(senderId) && !isInLinkCenter) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط، أو لأي عضو داخل *مركز الربط* المخصص.' }, { quoted: message });
                return;
            }
            // 🔢 فك الربط بالترتيب (نفس ترتيب قائمة .الأرقام_المرتبطة): .فك_ربط 2  أو  .فك_ربط ترتيب 2
            // وبالرقم الكامل كما قبل: .فك_ربط 9665xxxxxxxx
            const { findByNumber, removeLinkedSession, listLinkedSessions } = require('./lib/linkedSessions');
            const { activeLinkedSocks } = require('./bot');
            const _rest = rawText.replace(/^\.فك[_ ]ربط/, '').trim().replace(/\s*(ترتيب|رقم|ازل)\s*/g, ' ').trim();
            const _tok = _rest.split(/\s+/).filter(Boolean);
            const _tokNum = (_tok[0] || '').replace(/[^0-9]/g, '');
            if (!_tokNum) {
                await safeSend(sock, chatId, { text: '❌ اكتب الترتيب أو الرقم\nمثال: *.فك_ربط 2* (حسب ترتيب القائمة)\nأو: *.فك_ربط 9665xxxxxxxx*' }, { quoted: message });
                return;
            }
            // نفس فلتر القائمة: الأرقام الشغالة بس
            const _visible = listLinkedSessions().filter(se => se.status !== 'logged_out' && se.folder && fs.existsSync(path.join(se.folder, 'creds.json')));
            let numArg = _tokNum;
            if (_tokNum.length <= 2) {
                const picked = _visible[parseInt(_tokNum, 10) - 1];
                if (!picked) {
                    await safeSend(sock, chatId, { text: `❌ الترتيب ${_tokNum} مو موجود في القائمة (عندك ${_visible.length} رقم). اكتب *.الأرقام_المرتبطة* عشان تشوف الترتيب.` }, { quoted: message });
                    return;
                }
                numArg = picked.number;
            }
            const _entry = findByNumber(numArg);
            if (!_entry) {
                await safeSend(sock, chatId, { text: '⚠️ هذا الرقم مو مربوط بالبوت.' }, { quoted: message });
                return;
            }
            try {
                const linkedSock = activeLinkedSocks[numArg];
                if (linkedSock) await linkedSock.logout().catch(() => {});
            } catch (e) {}
            removeLinkedSession(numArg);
            const sessFolder = _entry.folder || path.join('.', 'sessions', numArg);
            try { fs.rmSync(sessFolder, { recursive: true, force: true }); } catch (e) {}
            await safeSend(sock, chatId, { text: `✅ تم فك ربط الرقم *${numArg}* (كان رقم ${_tokNum.length <= 2 ? _tokNum : 'بالرقم'} بالقائمة).` }, { quoted: message });
            return;
        }

        if (text === '.الأرقام_المرتبطة' || text === '.الارقام المرتبطة') {
            // نفس حاجز .ربط أعلاه — يمنع إرسال القائمة عدة مرات من كل الأرقام المربوطة بالتوازي
            if (!isPrimary) return;
            const isInLinkCenter = LINK_CENTER_GROUP_ID && chatId === LINK_CENTER_GROUP_ID;
            if (!isOwner(senderId) && !isInLinkCenter) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط، أو لأي عضو داخل *مركز الربط* المخصص.' }, { quoted: message });
                return;
            }
            const { listLinkedSessions, MAX_LINKED } = require('./lib/linkedSessions');
            // 🧹 نعرض بس الأرقام اللي جلستها موجودة فعلاً على السيرفر (creds.json). الجلسة المحذوفة ما تنعرض
            const _fsx = require('fs');
            const _pathx = require('path');
            const sessions = listLinkedSessions().filter(se => se.status !== 'logged_out' && se.folder && _fsx.existsSync(_pathx.join(se.folder, 'creds.json')));
            if (!sessions.length) {
                await safeSend(sock, chatId, { text: `📭 ماكو أي رقم مربوط حالياً. (0/${MAX_LINKED})` }, { quoted: message });
                return;
            }
            // 🔍 الحالة الحقيقية الحالية (مو المحفوظة): هل السوكت مفتوح الآن؟ وهل الجلسة موجودة على القرص؟
            const { activeLinkedSocks: _als } = require('./bot');
            const _path = require('path');
            const liveLabel = (se) => {
                if (se.status === 'logged_out') return '🔴 تسجيل خروج';
                const sk = _als[se.number];
                const open = !!sk && !!sk.user && (sk.ws?.isOpen ?? (sk.ws?.socket ? sk.ws.socket.readyState === 1 : true));
                return open ? '🟢 متصل' : '🟠 منفصل حالياً';
            };
            const listText = sessions.map((s, i) => `${i + 1}. ${s.number} — ${liveLabel(s)}`).join('\n');
            await safeSend(sock, chatId, {
                text: `🔗 *الأرقام المربوطة (${sessions.length}/${MAX_LINKED}):*\n\n${listText}`
            }, { quoted: message });
            return;
        }

        // ================================================================
        // 🔧 إصلاح/نقل الرقم الأساسي (مؤسس فقط) —
        // لأحيان يتوقف الرقم الأساسي عن الاستجابة (اتصاله يبدو مفتوح لكنه
        // فعلياً معلّق) بدون ما يسجّل خروج فعلياً، فالـ Failover التلقائي
        // ما ينفذ (يعتمد فقط على حدث تسجيل خروج حقيقي). هذي أوامر يدوية
        // للمؤسس يشغّلها من أي رقم ثانوي شغّال عادي وقت ما يلاحظ المشكلة.
        // ================================================================
        if (text === '.اصلاح' || text === '.اصلاح_اساسي' || text === '.اصلاح اساسي') {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط.' }, { quoted: message });
                return;
            }
            await safeSend(sock, chatId, { text: '🔧 جاري إعادة تشغيل اتصال الرقم الأساسي...' }, { quoted: message });
            try {
                const { repairPrimary } = require('./bot');
                const result = await repairPrimary();
                if (!result.ok) {
                    const msgs = {
                        no_primary: '⚠️ ما فيه اتصال أساسي نشط حالياً بالذاكرة لإصلاحه (يمكن البوت لسا يقلع).',
                        busy: '⏳ فيه عملية نقل/إصلاح ثانية شغالة الحين، حاول بعد شوي.'
                    };
                    await safeSend(sock, chatId, { text: msgs[result.reason] || '❌ فشلت عملية الإصلاح.' }, { quoted: message });
                    return;
                }
                await safeSend(sock, chatId, { text: '✅ تمت إعادة تشغيل اتصال الرقم الأساسي. انتظر شوي لين يرجع يتصل من جديد.' }, { quoted: message });
            } catch (e) {
                await safeSend(sock, chatId, { text: `❌ فشلت عملية الإصلاح: ${e.message}` }, { quoted: message });
            }
            return;
        }

        if (text.startsWith('.نقل_اساسي') || text.startsWith('.نقل اساسي')) {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط.' }, { quoted: message });
                return;
            }
            const numArg = rawText.replace(/^\.نقل[_ ]اساسي/, '').trim().replace(/[^0-9]/g, '');
            if (!numArg) {
                await safeSend(sock, chatId, { text: '❌ اكتب الرقم الثانوي اللي تبي تنقل له الصلاحية الأساسية\nمثال: *.نقل_اساسي 9665xxxxxxxx*' }, { quoted: message });
                return;
            }
            const { activeLinkedSocks, transferPrimary } = require('./bot');
            if (!activeLinkedSocks[numArg]) {
                await safeSend(sock, chatId, { text: '⚠️ هذا الرقم مو مربوط ومتصل حالياً — تأكد إنه ضمن *.الأرقام_المرتبطة* وحالته 🟢 متصل.' }, { quoted: message });
                return;
            }
            await safeSend(sock, chatId, { text: `⏳ جاري نقل الصلاحية الأساسية إلى الرقم *${numArg}*...` }, { quoted: message });
            try {
                const result = await transferPrimary(numArg);
                if (!result.ok) {
                    const msgs = {
                        not_connected: '⚠️ الرقم مو متصل حالياً.',
                        busy: '⏳ فيه عملية نقل/إصلاح ثانية شغالة الحين، حاول بعد شوي.'
                    };
                    await safeSend(sock, chatId, { text: msgs[result.reason] || '❌ فشلت عملية النقل.' }, { quoted: message });
                    return;
                }
                await safeSend(sock, chatId, { text: `✅ تم بدء نقل الصلاحية الأساسية للرقم *${numArg}*. راقب سجلات الكونسول للتأكد من نجاح الاتصال.` }, { quoted: message });
            } catch (e) {
                await safeSend(sock, chatId, { text: `❌ فشلت عملية النقل: ${e.message}` }, { quoted: message });
            }
            return;
        }

        // ================================================================
        // ⚙️ وضع البوت — سرعة / متوازن / حماية قصوى (مؤسس فقط)
        // .وضع البوت              ← يعرض الوضع الحالي وشرح كل وضع
        // .وضع البوت سرعة         ← ⚡ أسرع رد، خطر بند أعلى
        // .وضع البوت متوازن       ← ⚖️ الافتراضي
        // .وضع البوت حماية        ← 🛡️ أبطأ لكن أقل خطر بند
        // ================================================================
        if (text.startsWith('.اصلاح_ثانوي') || text.startsWith('.اصلاح ثانوي')) {
            // نفس حاجز .ربط أعلاه — يمنع تنفيذ الإصلاح بالتوازي من كل الأرقام المربوطة
            if (!isPrimary) return;
            const isInLinkCenter = LINK_CENTER_GROUP_ID && chatId === LINK_CENTER_GROUP_ID;
            if (!isOwner(senderId) && !isInLinkCenter) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط، أو لأي عضو داخل *مركز الربط* المخصص.' }, { quoted: message });
                return;
            }
            const numArg = rawText.replace(/^\.اصلاح[_ ]ثانوي/, '').trim().replace(/[^0-9]/g, '');
            if (!numArg) {
                await safeSend(sock, chatId, { text: '❌ اكتب الرقم الثانوي اللي تبي تصلحه\nمثال: *.اصلاح_ثانوي 9665xxxxxxxx*' }, { quoted: message });
                return;
            }
            await safeSend(sock, chatId, { text: `🔧 جاري إعادة تشغيل اتصال الرقم الثانوي *${numArg}*...` }, { quoted: message });
            try {
                const { repairLinked } = require('./bot');
                const result = await repairLinked(numArg);
                if (!result.ok) {
                    const msgs = {
                        not_linked: '⚠️ هذا الرقم مو مربوط بالبوت أصلاً.',
                        not_connected: '⚠️ الرقم مو متصل حالياً بالذاكرة (يمكن مسجل خروج) — جرّب تربطه من جديد بـ *.ربط*.',
                        busy: '⏳ فيه عملية نقل/إصلاح ثانية شغالة الحين، حاول بعد شوي.'
                    };
                    await safeSend(sock, chatId, { text: msgs[result.reason] || '❌ فشلت عملية الإصلاح.' }, { quoted: message });
                    return;
                }
                await safeSend(sock, chatId, { text: `✅ تمت إعادة تشغيل اتصال الرقم *${numArg}*. انتظر شوي لين يرجع يتصل من جديد.` }, { quoted: message });
            } catch (e) {
                await safeSend(sock, chatId, { text: `❌ فشلت عملية الإصلاح: ${e.message}` }, { quoted: message });
            }
            return;
        }

        if (text.startsWith('.وضع البوت') || text.startsWith('.وضع_البوت')) {
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط.' }, { quoted: message });
                return;
            }
            const { getMode, setMode, getModeLabel, getModeDescription, MODE_LABELS } = require('./lib/botMode');
            const arg = rawText.replace(/^\.وضع[ _]البوت/, '').trim();

            const ALIASES = {
                'سرعة': 'speed', 'سريع': 'speed', 'أولوية السرعة': 'speed',
                'متوازن': 'balanced', 'توازن': 'balanced',
                'حماية': 'protection', 'حماية قصوى': 'protection', 'أمان': 'protection',
            };

            if (!arg) {
                const current = getMode();
                const list = Object.entries(MODE_LABELS)
                    .map(([key, label]) => `${key === current ? '✅' : '▫️'} ${label}${key === current ? ' *(الحالي)*' : ''}`)
                    .join('\n');
                await safeSend(sock, chatId, {
                    text:
`⚙️ *وضع البوت الحالي:* ${getModeLabel()}
📝 ${getModeDescription()}

${list}

📌 لتغيير الوضع: *.وضع البوت <سرعة|متوازن|حماية>*`
                }, { quoted: message });
                return;
            }

            const target = ALIASES[arg];
            if (!target) {
                await safeSend(sock, chatId, { text: '❌ وضع غير معروف. الخيارات: *سرعة* / *متوازن* / *حماية*' }, { quoted: message });
                return;
            }
            setMode(target);
            await safeSend(sock, chatId, {
                text: `✅ تم تغيير وضع البوت إلى ${getModeLabel(target)}\n📝 ${getModeDescription(target)}\n\n⚡ يطبَّق فوراً بدون إعادة تشغيل.`
            }, { quoted: message });
            return;
        }

        // ================================================================
        // ⬆️ نهاية أوامر المتجر
        // ================================================================


        // ========== أوامر سونا (الذكاء الاصطناعي) ==========
        // .سونا <رسالة>         ← محادثة مع سونا
        // .سونا ذاكرتي          ← عرض ما تتذكره سونا عنك
        // .سونا امسح            ← مسح ذاكرة سونا عنك
        // .سونا مفتاح <KEY>     ← ضبط مفتاح Groq (نخبة فقط)
        if (text.startsWith('.سونا')) {
            const afterCmd = rawText.slice('.سونا'.length).trim();
            
            // ---- سونا شغل ----
            if (afterCmd === 'شغل') {
                if (!senderIsElite) {
                    await safeSend(sock, chatId, { text: '❌ هذا الأمر للنخبة فقط' }, { quoted: message });
                    return;
                }
                if (!isGroup) {
                    await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message });
                    return;
                }
                if (typeof setSonaEnabled === 'function') {
                    setSonaEnabled(chatId, true);
                } else {
                    setGroupSetting('sonaEnabled', chatId, { enabled: true });
                }
                await safeSend(sock, chatId, { text: '✅ *تم تشغيل سونا في هذا القروب* 🌸' }, { quoted: message });
                return;
            }
            
            // ---- سونا طفي (من كل القروبات إذا كان نخبة) ----
            if (afterCmd === 'طفي') {
                if (!senderIsElite) {
                    await safeSend(sock, chatId, { text: '❌ هذا الأمر للنخبة فقط' }, { quoted: message });
                    return;
                }
                if (!isGroup) {
                    await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message });
                    return;
                }
                // إيقاف سونا من كل القروبات
                let disabledCount = 0;
                try {
                    const allGroups = await fetchGroups(sock, { force: true });
                    for (const gid of Object.keys(allGroups)) {
                        if (typeof setSonaEnabled === 'function') {
                            setSonaEnabled(gid, false);
                        } else {
                            setGroupSetting('sonaEnabled', gid, { enabled: false });
                        }
                        disabledCount++;
                    }
                } catch (e) {
                    // fallback: طفي في القروب الحالي فقط
                    if (typeof setSonaEnabled === 'function') {
                        setSonaEnabled(chatId, false);
                    } else {
                        setGroupSetting('sonaEnabled', chatId, { enabled: false });
                    }
                    disabledCount = 1;
                }
                await safeSend(sock, chatId, {
                    text: `❌ *تم إيقاف سونا من ${disabledCount} قروب* 🌸`
                }, { quoted: message });
                return;
            }
            
            if (afterCmd === 'ذاكرتي') {
                await handleSonaMemoryView(sock, chatId, senderId, message);
                return;
            }
            if (afterCmd === 'امسح') {
                await handleSonaMemoryClear(sock, chatId, senderId, message);
                return;
            }
            if (afterCmd.startsWith('مفتاح ') && senderIsElite) {
                const key = afterCmd.slice('مفتاح '.length).trim();
                setSonaApiKey(key);
                await safeSend(sock, chatId, { text: '✅ تم ضبط مفتاح سونا' }, { quoted: message });
                return;
            }

            if (!senderIsElite && !hasPermission(senderId, 'perm_sona')) {
                await safeSend(sock, chatId, {
                    text: '🔒 التحدث مع سونا يحتاج صلاحية مؤقتة من المتجر.\n📌 اشترِ الصلاحية بـ *.شراء سونا* ثم استخدم *.سونا* مباشرة لمدة 24 ساعة.'
                }, { quoted: message });
                return;
            }

            await handleSona(sock, chatId, senderId, rawText, message);
            return;
        }
        if (text.startsWith('.مركز العمليات')) {
            if (!senderIsElite) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمالك فقط' });
                return;
            }
            
            if (!isGroup) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر فقط للمجموعات' });
                return;
            }
            
            LOGS_GROUP_ID = chatId;
            fs.writeFileSync(LOGS_FILE, chatId);
            await safeSend(sock, chatId, { text: '✅ *تم تعيين هذه المجموعة كمركز للعمليات*\n📋 سيتم إرسال جميع الإشعارات المهمة هنا.' });
            return;
        }

        // ================================================================
        // 🛰️ رفع/خفض إشراف عن بُعد من مركز العمليات — يشتغل على أي قروب
        // مضاف فيه أي رقم من أرقام البوت (الأساسي أو أي رقم مربوط)، بدون
        // ما تكون داخل ذاك القروب. يدور تلقائياً على كل الأرقام المتصلة
        // عشان يلقى وحد منها عضو بالقروب المطلوب، وينفذ الإجراء من خلاله.
        //
        // الاستخدام (بالمركز فقط):
        //   .رفع_قروب <آيدي القروب> <رقم العضو أو منشنه>
        //   .خفض_قروب <آيدي القروب> <رقم العضو أو منشنه>
        // آيدي القروب: تقدر تكتبه كامل (xxxxx@g.us) أو أرقامه بس.
        // ================================================================
        if (text.startsWith('.رفع_قروب') || text.startsWith('.خفض_قروب')) {
            // نفس حاجز .ربط — يمنع تنفيذ الإجراء بالتوازي من كل الأرقام
            if (!isPrimary) return;

            if (!senderIsElite) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمالك فقط' });
                return;
            }
            const isInOpsCenter = LOGS_GROUP_ID && chatId === LOGS_GROUP_ID;
            if (!isInOpsCenter) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر يشتغل بس داخل *مركز العمليات* (عيّنه بـ .مركز العمليات).' }, { quoted: message });
                return;
            }

            const isPromote = text.startsWith('.رفع_قروب');
            const cmdBody = rawText.replace(/^\.(رفع|خفض)_قروب/, '').trim();
            const parts = cmdBody.split(/\s+/).filter(Boolean);
            const mentioned = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];

            let groupArg = parts[0] || null;
            let targetArg = mentioned[0] || (parts[1] ? parts[1].replace(/[^0-9]/g, '') + '@s.whatsapp.net' : null);

            if (!groupArg || !targetArg) {
                await safeSend(sock, chatId, {
                    text: `❌ الصيغة: *.${isPromote ? 'رفع' : 'خفض'}_قروب <آيدي القروب> <رقم العضو أو منشنه>*\nمثال: *.${isPromote ? 'رفع' : 'خفض'}_قروب 12036342915429 9665xxxxxxxx*`
                }, { quoted: message });
                return;
            }
            const targetGroupId = groupArg.endsWith('@g.us') ? groupArg : `${groupArg.replace(/[^0-9]/g, '')}@g.us`;

            // نجمع كل الأرقام المتصلة حالياً (الأساسي + كل رقم ثانوي متصل) عشان
            // نلقى فيهم مين عضو فعلاً بالقروب المطلوب
            const { activeLinkedSocks } = require('./bot');
            const candidateSocks = [sock, ...Object.values(activeLinkedSocks)];

            let foundSock = null;
            for (const candidate of candidateSocks) {
                try {
                    await candidate.groupMetadata(targetGroupId);
                    foundSock = candidate;
                    break;
                } catch (e) { /* هذا الرقم مو عضو بهذا القروب — جرب اللي بعده */ }
            }

            if (!foundSock) {
                await safeSend(sock, chatId, { text: '❌ ما فيه أي رقم من أرقام البوت (الأساسي أو المربوطة) عضو بهذا القروب.' }, { quoted: message });
                return;
            }

            try {
                await safeGroupAction(
                    () => foundSock.groupParticipantsUpdate(targetGroupId, [targetArg], isPromote ? 'promote' : 'demote'),
                    `${isPromote ? 'رفع' : 'خفض'} عن بُعد`
                );
                await safeSend(sock, chatId, {
                    text: `✅ تم ${isPromote ? 'رفع' : 'خفض'} إشراف @${targetArg.split('@')[0]} بالقروب المطلوب.`,
                    mentions: [targetArg]
                }, { quoted: message });
            } catch (e) {
                const noAdminNote = e?.notAdmin ? ' — لازم الرقم اللي لقيته عضو بهذا القروب يكون مشرف فيه.' : '';
                await safeSend(sock, chatId, { text: `❌ فشل ${isPromote ? 'الرفع' : 'الخفض'}${noAdminNote}` }, { quoted: message });
            }
            return;
        }

        // ========== أمر التجاهل ==========
        if (text.startsWith('.تجاهل')) {
            if (!senderIsElite) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمالك فقط' });
                return;
            }
            const mentioned = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
            const args = text.split(/\s+/);
            const target = mentioned[0] || (args[1] ? args[1].replace('@', '') + '@s.whatsapp.net' : null);
            if (!target) {
                await safeSend(sock, chatId, { text: '❌ تاگ الشخص اللي تبي تتجاهله\nمثال: .تجاهل @شخص' });
                return;
            }
            if (await rejectIfProtected(sock, chatId, target, message)) return;
            const added = addIgnoredUser(target);
            const num = target.split('@')[0];
            await safeSend(sock, chatId, {
                text: added ? `✅ تم تجاهل @${num} — لن تطبق عليه أوامر السبام` : `⚠️ @${num} موجود مسبقاً في قائمة التجاهل`,
                mentions: [target]
            });
            return;
        }

        if (text.startsWith('.الغ تجاهل')) {
            if (!senderIsElite) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمالك فقط' });
                return;
            }
            const mentioned = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
            const args = text.split(/\s+/);
            const target = mentioned[0] || (args[1] ? args[1].replace('@', '') + '@s.whatsapp.net' : null);
            if (!target) {
                await safeSend(sock, chatId, { text: '❌ تاگ الشخص اللي تبي ترجعه\nمثال: .الغ تجاهل @شخص' });
                return;
            }
            removeIgnoredUser(target);
            const num = target.split('@')[0];
            await safeSend(sock, chatId, { text: `✅ تم إلغاء تجاهل @${num}`, mentions: [target] });
            return;
        }

        // ========== أوامر المؤبد ==========
        // 🚫 المؤبدات بالصفحات: .مؤبد عرض [صفحة] | .مؤبد ازل <1-100>
        if (text.startsWith('.مؤبد عرض') || text.startsWith('.مؤبد ازل') || text === '.مؤبد عرض' || text === '.مؤبد ازل') {
            if (await require('./commands/banManage').handleBanManage(sock, chatId, senderId, rawText, message)) return;
        }

        // ========== 🤖 كاشف البوتات (المؤسس والنخبة) ==========
        if (text.startsWith('.كشف_البوتات')) {
            if (await require('./commands/botDetector').handleBotDetectorCommand(sock, chatId, senderId, rawText, message, { isOwner, isElite })) return;
        }

        // ========== 🤖 فحص شامل للقروب: .فحص ==========
        if (text.trim() === '.فحص') {
            if (await require('./commands/botDetector').handleScanCommand(sock, chatId, senderId, rawText, message, { isOwner, isElite })) return;
        }

        if (text.startsWith('.مؤبد')) {

            // ---- مؤبد اضف (للنخبة والمشرفين فقط) ----
            if (text.startsWith('.مؤبد اضف') || text === '.مؤبد' || (text.startsWith('.مؤبد ') && !text.startsWith('.مؤبد ازل') && !text.startsWith('.مؤبد عرض'))) {
                const senderNorm = normalizeJid(senderId);
                const senderIsSupervisor = isMoabbedAllowed(senderNorm); // المشرفين اللي حددتهم
                if (!senderIsElite && !senderIsSupervisor) {
                    await safeSend(sock, chatId, { text: '❌ هذا الأمر للنخبة والمشرفين فقط' });
                    return;
                }

                const banResult = extractTarget(rawText, message);
                if (!banResult) {
                    await safeSend(sock, chatId, {
                        text: '❌ حدد الشخص بـ:\n• منشن: .مؤبد اضف @شخص\n• رد على رسالته'
                    });
                    return;
                }
                const banTarget = banResult.jid;
                const banTargetExtra = banResult.extraJid;

                // المؤسس محصّن من التأبيد دايماً. النخبة يأبدها المؤسس بس
                if (isOwner(banTarget)) {
                    await safeSend(sock, chatId, { text: '❌ ما يمكن تأبيد المؤسس' });
                    return;
                }
                if (isElite(banTarget) && !isOwner(senderId)) {
                    await safeSend(sock, chatId, { text: '❌ ما يقدر يأبد عضو نخبة إلا المؤسس' });
                    return;
                }
                // المشرف (مالك الإشراف بالقروب) ما يأبده إلا المؤسس
                if (isGroup && !isOwner(senderId)) {
                    try {
                        const meta = await sock.groupMetadata(chatId);
                        const bd = normalizeJid(banTarget);
                        const hasAdmin = (meta?.participants || []).some(p =>
                            (p.admin === 'admin' || p.admin === 'superadmin') &&
                            [p.id, p.phoneNumber, p.lid].filter(Boolean).some(x => normalizeJid(x).split('@')[0].split(':')[0] === bd.split('@')[0].split(':')[0])
                        );
                        if (hasAdmin) {
                            await safeSend(sock, chatId, { text: '❌ ما يقدر يأبد شخص عنده إشراف إلا المؤسس' });
                            return;
                        }
                    } catch (e) { /* إذا ما قدرنا نتحقق نكمل بالحذر */ }
                }

                const added = addPermanentBan(banTarget, banTargetExtra);
                const banNum = banTarget.split('@')[0];

                // ⚡ طرده من كل القروبات عبر كل الأرقام المتصلة (مو بس الرقم اللي سجّل التأبيد).
                // نكنس حتى لو كان مسجل مؤبد من قبل: يمكن باقي عليه قروبات عند أرقام ثانية ما انطرد منها.
                const sweep = await sweepBanAllSessions([banTarget, banTargetExtra].filter(Boolean), sock);
                const kickedCount = sweep.kicked;

                if (!added) {
                    await safeSend(sock, chatId, {
                        text: kickedCount > 0
                            ? `⚠️ @${banNum} موجود مسبقاً في قائمة المؤبدين\n🧹 بس كان لسا موجود بـ ${kickedCount} قروب — تم طرده منها`
                            : `⚠️ @${banNum} موجود مسبقاً في قائمة المؤبدين`,
                        mentions: [banTarget]
                    });
                    return;
                }

                console.log(`[KICK] تم تأبيد وطرد ${banNum} من ${kickedCount} مجموعات`);

                const banMsg = kickedCount > 0
                    ? `🚫 تم تسجيل @${banNum} كمؤبد وطرده من ${kickedCount} قروب`
                    : `🚫 تم تسجيل @${banNum} كمؤبد\n(لم يكن موجوداً في أي قروب حالياً)`;

                await safeSend(sock, chatId, {
                    text: banMsg,
                    mentions: [banTarget]
                });
                return;
            }

            // ---- مؤبد ازل (للنخبة فقط - المشرفين ما يقدرون يشيلون المؤبدين) ----
            if (text.startsWith('.مؤبد ازل')) {
                if (!senderIsElite) {
                    await safeSend(sock, chatId, { text: '❌ رفع التأبيد للنخبة فقط' });
                    return;
                }
                // 🔢 إزالة بالرقم (حتى لو الشخص مو بالقروب — مثل المؤبد اللي انطرد). المنشن له الأولوية.
                if (!(message.message?.extendedTextMessage?.contextInfo?.mentionedJid || []).length) {
                    const restTxt = rawText.slice(rawText.indexOf('ازل') + 3);
                    const idxP = parseIndexFromText(restTxt);
                    if (idxP !== null) {
                        await removeRoleByIndex({
                            sock, chatId, message, role: 'مؤبد', listCmd: '.مؤبد عرض', senderId, index: idxP,
                            getList: getPermanentBanned, remove: removePermanentBan,
                            labels: { ok: n => `✅ تم رفع التأبيد عن ${n}` }
                        });
                        return;
                    }
                    const numP = parsePhoneFromText(restTxt);
                    if (!numP && looksLikeTypedUsername(restTxt) && !message.message?.extendedTextMessage?.contextInfo?.participant) {
                        await safeSend(sock, chatId, { text: usernameHintText('.مؤبد عرض', '.مؤبد') }, { quoted: message });
                        return;
                    }
                    if (numP) {
                        if (numP.error) { await safeSend(sock, chatId, { text: phoneErrorText(numP) }, { quoted: message }); return; }
                        await removeRoleByNumber({
                            sock, chatId, message, parsed: numP,
                            getList: getPermanentBanned, remove: removePermanentBan,
                            labels: { ok: n => `✅ تم رفع التأبيد عن ${n}`, none: n => `⚠️ ${n} مو في قائمة المؤبدين` }
                        });
                        return;
                    }
                }
                const unbanResult = extractTarget(rawText, message);
                if (!unbanResult) {
                    await safeSend(sock, chatId, {
                        text: '❌ حدد الشخص بـ:\n• منشن: .مؤبد ازل @شخص\n• رد على رسالته\n• رقم: .مؤبد ازل 966XXXXXXXXX\n• رقمه بالقائمة: .مؤبد عرض ثم .مؤبد ازل 3'
                    });
                    return;
                }
                const unbanTarget = unbanResult.jid;
                removePermanentBan(unbanTarget);
                if (unbanResult.extraJid) removePermanentBan(unbanResult.extraJid);
                const unbanNum = unbanTarget.split('@')[0];
                await safeSend(sock, chatId, {
                    text: `✅ تم رفع التأبيد عن @${unbanNum}`,
                    mentions: [unbanTarget]
                });
                return;
            }

            // ---- مؤبد عرض ----
            if (text.startsWith('.مؤبد عرض')) {
                if (!senderIsElite) return;
                const bannedList = getPermanentBanned();
                rememberList('مؤبد', senderId, bannedList);
                if (bannedList.length === 0) {
                    await safeSend(sock, chatId, { text: '📋 قائمة المؤبدين فارغة' });
                } else {
                    const listText = bannedList.map((jid, i) => `${i + 1}. @${jid.split('@')[0]}`).join('\n');
                    await safeSend(sock, chatId, {
                        text: `🚫 *قائمة المؤبدين (${bannedList.length})*\n\n${listText}`,
                        mentions: bannedList
                    });
                }
                return;
            }
        }

        // ========== أمر حظر المتجر (للمؤسس فقط) — حظر من المتجر بس، بدون طرد من القروبات ==========
        if (text.startsWith('.باند')) {

            // ---- باند ازل ----
            if (text.startsWith('.باند ازل')) {
                if (!isOwner(senderId)) {
                    await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' });
                    return;
                }
                const unbanResult = extractTarget(rawText, message);
                if (!unbanResult) {
                    await safeSend(sock, chatId, { text: '❌ حدد الشخص بمنشن أو رد على رسالته' });
                    return;
                }
                const removed = removeShopBan(unbanResult.jid);
                await safeSend(sock, chatId, {
                    text: removed
                        ? `✅ تم رفع حظر المتجر عن @${unbanResult.jid.split('@')[0]}`
                        : `⚠️ @${unbanResult.jid.split('@')[0]} مو محظور من المتجر`,
                    mentions: [unbanResult.jid]
                });
                return;
            }

            // ---- باند <ايام> @شخص (أو رد على رسالته) ----
            if (!isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' });
                return;
            }

            const textNoMention = rawText.replace(/@\d+/g, '');
            const daysMatch = textNoMention.match(/(\d+)/);
            const days = daysMatch ? parseInt(daysMatch[1], 10) : null;
            if (!days || days <= 0) {
                await safeSend(sock, chatId, {
                    text: '❌ حدد عدد الأيام:\n.باند <عدد_الأيام> @شخص\n.باند <عدد_الأيام> (رد على رسالته)'
                });
                return;
            }

            const banResult = extractTarget(rawText, message);
            if (!banResult) {
                await safeSend(sock, chatId, {
                    text: '❌ حدد الشخص بـ:\n• منشن: .باند <عدد_الأيام> @شخص\n• رد على رسالته'
                });
                return;
            }
            const banTarget = banResult.jid;
            const banTargetExtra = banResult.extraJid;

            if (isOwner(banTarget)) {
                await safeSend(sock, chatId, { text: '❌ ما يمكن باند المؤسس' });
                return;
            }

            const durationMs = days * 24 * 60 * 60 * 1000;
            wipeAndBanFromShop(banTarget, durationMs);
            deleteFarmData(banTarget);
            deleteKingdomData(banTarget);
            deleteFactoryData(banTarget);
            if (banTargetExtra) {
                wipeAndBanFromShop(banTargetExtra, durationMs);
                deleteFarmData(banTargetExtra);
                deleteKingdomData(banTargetExtra);
                deleteFactoryData(banTargetExtra);
            }

            const banNum = banTarget.split('@')[0];
            await safeSend(sock, chatId, {
                text: `🛑 تم حظر @${banNum} من المتجر لمدة ${days} يوم\n🗑️ تم حذف بياناته نهائياً (كوينز، مشتريات، إنجازات، حتى تسجيله بالكامل)\n🚫 ما يقدر يسجل من جديد إلا بعد انتهاء مدة الحظر`,
                mentions: [banTarget]
            });
            return;
        }

        // ========== أوامر الكتم (للنخبة فقط) ==========
        // .كتم @شخص        ← يكتم الشخص في هذا القروب (يحذف رسائله تلقائياً)
        // .كتم ازل @شخص   ← يرفع الكتم
        // .كتم عرض        ← قائمة المكتومين في هذا القروب
        if (text.startsWith('.كتم')) {
            if (!senderIsElite) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للنخبة فقط' }, { quoted: message });
                return;
            }
            if (!isGroup) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message });
                return;
            }

            // كتم عرض
            if (text.startsWith('.كتم عرض')) {
                const mutedList = getMutedUsers(chatId);
                if (mutedList.length === 0) {
                    await safeSend(sock, chatId, { text: '🔕 لا يوجد أحد مكتوم في هذا القروب' }, { quoted: message });
                } else {
                    const listText = mutedList.map((jid, i) => `${i + 1}. @${jid.split('@')[0]}`).join('\n');
                    await safeSend(sock, chatId, {
                        text: `🔕 *المكتومون في هذا القروب (${mutedList.length})*\n\n${listText}`,
                        mentions: mutedList
                    }, { quoted: message });
                }
                return;
            }

            // كتم ازل
            if (text.startsWith('.كتم ازل')) {
                const mentioned = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
                const quotedSender = message.message?.extendedTextMessage?.contextInfo?.participant || null;
                const target = mentioned[0] || quotedSender;
                if (!target) {
                    await safeSend(sock, chatId, { text: '❌ تاگ الشخص أو رد على رسالته\nمثال: .كتم ازل @شخص' }, { quoted: message });
                    return;
                }
                const removed = removeMutedUser(chatId, target);
                const num = normalizeJid(target).split('@')[0];
                await safeSend(sock, chatId, {
                    text: removed
                        ? `✅ تم رفع الكتم عن @${num}`
                        : `⚠️ @${num} مو مكتوم أصلاً`,
                    mentions: [target]
                }, { quoted: message });
                return;
            }

            // كتم اضف
            const mentioned = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
            const quotedSender = message.message?.extendedTextMessage?.contextInfo?.participant || null;
            const target = mentioned[0] || quotedSender;
            if (!target) {
                await safeSend(sock, chatId, {
                    text: '❌ تاگ الشخص أو رد على رسالته\nمثال: .كتم @شخص\n\n📋 الأوامر:\n.كتم @شخص — كتم شخص\n.كتم ازل @شخص — رفع الكتم\n.كتم عرض — قائمة المكتومين'
                }, { quoted: message });
                return;
            }
            if (isOwner(target)) {
                await safeSend(sock, chatId, { text: '❌ ما يمكن كتم المؤسس' }, { quoted: message });
                return;
            }
            if (isElite(target)) {
                await safeSend(sock, chatId, { text: '❌ ما تقدر تكتم عضو من النخبة' }, { quoted: message });
                return;
            }
            const added = addMutedUser(chatId, target);
            const num = normalizeJid(target).split('@')[0];
            await safeSend(sock, chatId, {
                text: added
                    ? `🔕 تم كتم @${num} — سيتم حذف رسائله تلقائياً في هذا القروب`
                    : `⚠️ @${num} مكتوم مسبقاً`,
                mentions: [target]
            }, { quoted: message });
            return;
        }

        // ========== أوامر المسموح لهم باستخدام .مؤبد ==========
        if (text.startsWith('.مشرف اضف') || text.startsWith('.مشرف ازل') || text.startsWith('.مشرف عرض')) {
            if (!senderIsElite) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للنخبة فقط' });
                return;
            }
            // إعطاء وإزالة صلاحية المشرف (المؤبد) للمؤسس بس
            if ((text.startsWith('.مشرف اضف') || text.startsWith('.مشرف ازل')) && !isOwner(senderId)) {
                await safeSend(sock, chatId, { text: '❌ إعطاء أو إزالة صلاحية المشرف للمؤسس فقط' });
                return;
            }
            if (text.startsWith('.مشرف عرض')) {
                const allowedList = getMoabbedAllowedUsers();
                rememberList('مشرف', senderId, allowedList);
                if (allowedList.length === 0) {
                    await safeSend(sock, chatId, { text: '📋 لا يوجد أشخاص مضافين حالياً' });
                } else {
                    const listText = allowedList.map((jid, i) => `${i + 1}. @${jid.split('@')[0]}`).join('\n');
                    await safeSend(sock, chatId, {
                        text: `👤 *المسموح لهم باستخدام .مؤبد (${allowedList.length})*\n\n${listText}`,
                        mentions: allowedList
                    });
                }
                return;
            }
            // 🔢 إزالة بالرقم (بدون منشن/رد) — المنشن له الأولوية
            if (text.startsWith('.مشرف ازل') && !(message.message?.extendedTextMessage?.contextInfo?.mentionedJid || []).length) {
                const restTxt = rawText.slice(rawText.indexOf('ازل') + 3);
                const mshrfGuard = (aliases) => aliases.some(a => isProtected(a)) ? 'ما يمكن تنفيذ هذا الأمر على المؤسس' : null;
                const idxP = parseIndexFromText(restTxt);
                if (idxP !== null) {
                    await removeRoleByIndex({
                        sock, chatId, message, role: 'مشرف', listCmd: '.مشرف عرض', senderId, index: idxP,
                        getList: getMoabbedAllowedUsers, remove: removeMoabbedAllowed, guard: mshrfGuard,
                        labels: { ok: n => `✅ تم إزالة ${n} من المسموح لهم باستخدام .مؤبد` }
                    });
                    return;
                }
                const numP = parsePhoneFromText(restTxt);
                if (!numP && looksLikeTypedUsername(restTxt) && !message.message?.extendedTextMessage?.contextInfo?.participant) {
                    await safeSend(sock, chatId, { text: usernameHintText('.مشرف عرض', '.مشرف') }, { quoted: message });
                    return;
                }
                if (numP) {
                    if (numP.error) { await safeSend(sock, chatId, { text: phoneErrorText(numP) }, { quoted: message }); return; }
                    await removeRoleByNumber({
                        sock, chatId, message, parsed: numP,
                        getList: getMoabbedAllowedUsers, remove: removeMoabbedAllowed,
                        guard: (aliases) => aliases.some(a => isProtected(a)) ? 'ما يمكن تنفيذ هذا الأمر على المؤسس' : null,
                        labels: { ok: n => `✅ تم إزالة ${n} من المسموح لهم باستخدام .مؤبد`, none: n => `⚠️ ${n} مو في قائمة المسموح لهم` }
                    });
                    return;
                }
            }
            const mshrfResult = extractTarget ? extractTarget(rawText, message) : null;
            const mshrfTarget = mshrfResult ? mshrfResult.jid : null;
            const rawTarget = mshrfTarget;
            if (!mshrfTarget) {
                await safeSend(sock, chatId, {
                    text: '❌ تاگ الشخص أو رد على رسالته\nمثال: .مشرف اضف @شخص'
                });
                return;
            }
            if (await rejectIfProtected(sock, chatId, mshrfTarget, message)) return;
            const mshrfNum = mshrfTarget.split('@')[0];
            if (text.startsWith('.مشرف اضف')) {
                const added = addMoabbedAllowed(mshrfTarget);
                await safeSend(sock, chatId, {
                    text: added
                        ? `✅ تم إضافة @${mshrfNum} للمسموح لهم باستخدام .مؤبد`
                        : `⚠️ @${mshrfNum} موجود مسبقاً في القائمة`,
                    mentions: [rawTarget]
                });
            } else if (text.startsWith('.مشرف ازل')) {
                removeMoabbedAllowed(mshrfTarget);
                await safeSend(sock, chatId, {
                    text: `✅ تم إزالة @${mshrfNum} من المسموح لهم باستخدام .مؤبد`,
                    mentions: [rawTarget]
                });
            }
            return;
        }

        // ========== أمر الحذف ==========
        if (text.startsWith('.حذف')) {
            if (!senderIsElite) return;
            if (!isGroup) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' });
                return;
            }

            const quotedMsg = message.message?.extendedTextMessage?.contextInfo?.stanzaId;
            const quotedParticipant = message.message?.extendedTextMessage?.contextInfo?.participant;

            if (!quotedMsg) {
                await safeSend(sock, chatId, { text: '❌ رد على الرسالة اللي تبي تحذفها\nمثال: رد على أي رسالة واكتب .حذف' }, { quoted: message });
                return;
            }

            if (quotedParticipant && await rejectIfProtected(sock, chatId, quotedParticipant, message)) return;

            try {
                // بناء مفتاح الرسالة المراد حذفها
                const deleteKey = {
                    remoteJid: chatId,
                    id: quotedMsg,
                    participant: quotedParticipant || undefined,
                    fromMe: false
                };
                await safeSend(sock, chatId, { delete: deleteKey }, { skipFloodGuard: true });
            } catch (e) {
                await safeSend(sock, chatId, { text: '❌ فشل الحذف، تأكد إن البوت مشرف' }, { quoted: message });
            }
            return;
        }

        // ========== أمر الطرد ==========
        // 📘 دليل البوت (للجميع)
        if (text === '.دليل' || text.startsWith('.دليل ')) {
            await handleManual(sock, chatId, senderId, rawText, message);
            return;
        }

        // 🏘️ إدارة القروبات (المؤسس فقط)
        if (text.startsWith('.قروبات') || text.startsWith('.قروب ')) {
            if (await handleGroupManage(sock, chatId, senderId, rawText, message)) return;
        }

        if (text.startsWith('.طرد')) {
            if (!senderIsElite) return;
            if (!isGroup) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' });
                return;
            }

            const mentioned = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
            const quotedSender = message.message?.extendedTextMessage?.contextInfo?.participant || null;
            const target = mentioned[0] || quotedSender || null;

            if (!target) {
                await safeSend(sock, chatId, { text: '❌ تاگ الشخص أو رد على رسالته\nمثال: .طرد @شخص' });
                return;
            }

            const normalTarget = normalizeJid(target);
            const botJid = normalizeJid(sock.user.id);

            if (normalTarget === botJid) {
                await safeSend(sock, chatId, { text: '❌ ما أقدر أطرد نفسي 😅' });
                return;
            }

            if (await rejectIfProtected(sock, chatId, normalTarget, message)) return;

            const kicked = await robustKick(sock, chatId, normalTarget);
            if (!kicked) {
                await safeSend(sock, chatId, { text: '❌ فشل الطرد، لازم أكون مشرف بالقروب أولاً' }, { quoted: message });
            }
            return;
        }

        // ========== أمر القفل والفتح ==========
        if (text === '.قفل') {
            if (!senderIsElite) return;
            if (!isGroup) return;
            try {
                await safeGroupAction(() => sock.groupSettingUpdate(chatId, 'announcement'), 'قفل القروب');
                await safeSend(sock, chatId, { text: '🔒 *تم قفل الجروب* — فقط المشرفين يقدرون يرسلون' });
            } catch (e) {
                await safeSend(sock, chatId, { text: '❌ فشل القفل، تأكد إن البوت مشرف' });
            }
            return;
        }

        if (text === '.فتح') {
            if (!senderIsElite) return;
            if (!isGroup) return;
            try {
                await safeGroupAction(() => sock.groupSettingUpdate(chatId, 'not_announcement'), 'فتح القروب');
                await safeSend(sock, chatId, { text: '🔓 *تم فتح الجروب* — الكل يقدر يرسل' });
            } catch (e) {
                await safeSend(sock, chatId, { text: '❌ فشل الفتح، تأكد إن البوت مشرف' });
            }
            return;
        }

        // ========== رفع وخفض الإشراف ==========
        if (text.startsWith('.رفع')) {
            if (!senderIsElite) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر مخصص لنخبة/مالكي البوت فقط.' }, { quoted: message });
                return;
            }
            if (!isGroup) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' });
                return;
            }
            const mentioned = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
            const quotedSender = message.message?.extendedTextMessage?.contextInfo?.participant || null;
            const target = mentioned[0] || quotedSender || null;
            if (!target) {
                await safeSend(sock, chatId, { text: '❌ تاگ الشخص أو رد على رسالته\nمثال: .رفع @شخص' });
                return;
            }
            const normalTarget = target.includes(':') ? target.split(':')[0] + '@s.whatsapp.net' : target;
            try {
                await safeGroupAction(() => sock.groupParticipantsUpdate(chatId, [normalTarget], 'promote'), 'ترقية عضو');
                const num = normalTarget.split('@')[0];
                await safeSend(sock, chatId, { text: `🛡️ تم رفع @${num} إلى مشرف`, mentions: [normalTarget] });
            } catch (e) {
                await safeSend(sock, chatId, { text: '❌ فشل الرفع، تأكد إن البوت مشرف' });
            }
            return;
        }

        if (text.startsWith('.خفض')) {
            if (!senderIsElite) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر مخصص لنخبة/مالكي البوت فقط.' }, { quoted: message });
                return;
            }
            if (!isGroup) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' });
                return;
            }
            const mentioned = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
            const quotedSender = message.message?.extendedTextMessage?.contextInfo?.participant || null;
            const target = mentioned[0] || quotedSender || null;
            if (!target) {
                await safeSend(sock, chatId, { text: '❌ تاگ الشخص أو رد على رسالته\nمثال: .خفض @شخص' });
                return;
            }
            const normalTarget = target.includes(':') ? target.split(':')[0] + '@s.whatsapp.net' : target;
            if (await rejectIfProtected(sock, chatId, normalTarget, message)) return;
            try {
                await safeGroupAction(() => sock.groupParticipantsUpdate(chatId, [normalTarget], 'demote'), 'خفض عضو');
                const num = normalTarget.split('@')[0];
                await safeSend(sock, chatId, { text: `🔻 تم خفض @${num} من الإشراف`, mentions: [normalTarget] });
            } catch (e) {
                await safeSend(sock, chatId, { text: '❌ فشل الخفض، تأكد إن البوت مشرف' });
            }
            return;
        }
        if (text.startsWith('.فعالية كتابة شغل')) {
            if (!isGroup) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message });
                return;
            }
            
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(':') ? senderId.split(':')[0] + '@s.whatsapp.net' : senderId;
                const senderInfo = groupMeta?.participants?.find(p => {
                    const normalP = p.id.includes(':') ? p.id.split(':')[0] + '@s.whatsapp.net' : p.id;
                    return normalP === normalSender;
                });
                isAdmin = senderInfo?.admin === 'admin' || senderInfo?.admin === 'superadmin';
            } catch (e) {}
            
            if (!isAdmin && !senderIsElite) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message });
                return;
            }
            
            if (isAnyGameActive(chatId)) { await safeSend(sock, chatId, { text: '⚠️ فيه فعالية ثانية شغالة بالقروب حالياً — أوقفها أول قبل ما تبدأ وحدة جديدة.' }, { quoted: message }); return; }
            await startGame(sock, chatId, isAdmin, senderIsElite);
            recordGroupActivity(chatId);
            return;
        }
        
        if (text.startsWith('.فعالية كتابة طفي')) {
            if (!isGroup) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message });
                return;
            }
            
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(':') ? senderId.split(':')[0] + '@s.whatsapp.net' : senderId;
                const senderInfo = groupMeta?.participants?.find(p => {
                    const normalP = p.id.includes(':') ? p.id.split(':')[0] + '@s.whatsapp.net' : p.id;
                    return normalP === normalSender;
                });
                isAdmin = senderInfo?.admin === 'admin' || senderInfo?.admin === 'superadmin';
            } catch (e) {}
            
            if (!isAdmin && !senderIsElite) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message });
                return;
            }
            
            await stopGame(sock, chatId, isAdmin, senderIsElite);
            return;
        }

        if (text.startsWith('.فعالية تفكيك شغل')) {
            if (!isGroup) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message });
                return;
            }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(':') ? senderId.split(':')[0] + '@s.whatsapp.net' : senderId;
                const senderInfo = groupMeta?.participants?.find(p => {
                    const normalP = p.id.includes(':') ? p.id.split(':')[0] + '@s.whatsapp.net' : p.id;
                    return normalP === normalSender;
                });
                isAdmin = senderInfo?.admin === 'admin' || senderInfo?.admin === 'superadmin';
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            if (isAnyGameActive(chatId)) { await safeSend(sock, chatId, { text: '⚠️ فيه فعالية ثانية شغالة بالقروب حالياً — أوقفها أول قبل ما تبدأ وحدة جديدة.' }, { quoted: message }); return; }
            await startDismantleGame(sock, chatId, isAdmin, senderIsElite);
            recordGroupActivity(chatId);
            return;
        }

        if (text.startsWith('.فعالية تفكيك طفي')) {
            if (!isGroup) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message });
                return;
            }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(':') ? senderId.split(':')[0] + '@s.whatsapp.net' : senderId;
                const senderInfo = groupMeta?.participants?.find(p => {
                    const normalP = p.id.includes(':') ? p.id.split(':')[0] + '@s.whatsapp.net' : p.id;
                    return normalP === normalSender;
                });
                isAdmin = senderInfo?.admin === 'admin' || senderInfo?.admin === 'superadmin';
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            await stopDismantleGame(sock, chatId, isAdmin, senderIsElite);
            return;
        }

        if (text.startsWith(".فعالية تركيب شغل")) {
            if (!isGroup) {
                await safeSend(sock, chatId, { text: "❌ هذا الأمر للمجموعات فقط" }, { quoted: message });
                return;
            }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(":") ? senderId.split(":")[0] + "@s.whatsapp.net" : senderId;
                const senderInfo = groupMeta?.participants?.find(p => {
                    const normalP = p.id.includes(":") ? p.id.split(":")[0] + "@s.whatsapp.net" : p.id;
                    return normalP === normalSender;
                });
                isAdmin = senderInfo?.admin === "admin" || senderInfo?.admin === "superadmin";
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            if (isAnyGameActive(chatId)) { await safeSend(sock, chatId, { text: '⚠️ فيه فعالية ثانية شغالة بالقروب حالياً — أوقفها أول قبل ما تبدأ وحدة جديدة.' }, { quoted: message }); return; }
            await startAssembleGame(sock, chatId, isAdmin, senderIsElite);
            recordGroupActivity(chatId);
            return;
        }

        if (text.startsWith(".فعالية تركيب طفي")) {
            if (!isGroup) {
                await safeSend(sock, chatId, { text: "❌ هذا الأمر للمجموعات فقط" }, { quoted: message });
                return;
            }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(":") ? senderId.split(":")[0] + "@s.whatsapp.net" : senderId;
                const senderInfo = groupMeta?.participants?.find(p => {
                    const normalP = p.id.includes(":") ? p.id.split(":")[0] + "@s.whatsapp.net" : p.id;
                    return normalP === normalSender;
                });
                isAdmin = senderInfo?.admin === "admin" || senderInfo?.admin === "superadmin";
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            await stopAssembleGame(sock, chatId, isAdmin, senderIsElite);
            return;
        }

        if (text.startsWith(".فعالية صور شغل")) {
            if (!isGroup) { await safeSend(sock, chatId, { text: "❌ هذا الأمر للمجموعات فقط" }, { quoted: message }); return; }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(":") ? senderId.split(":")[0] + "@s.whatsapp.net" : senderId;
                const senderInfo = groupMeta?.participants?.find(p => { const normalP = p.id.includes(":") ? p.id.split(":")[0] + "@s.whatsapp.net" : p.id; return normalP === normalSender; });
                isAdmin = senderInfo?.admin === "admin" || senderInfo?.admin === "superadmin";
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            if (isAnyGameActive(chatId)) { await safeSend(sock, chatId, { text: '⚠️ فيه فعالية ثانية شغالة بالقروب حالياً — أوقفها أول قبل ما تبدأ وحدة جديدة.' }, { quoted: message }); return; }
            await startImageGame(sock, chatId, isAdmin, senderIsElite);
            recordGroupActivity(chatId);
            return;
        }

        if (text.startsWith(".فعالية صور طفي")) {
            if (!isGroup) { await safeSend(sock, chatId, { text: "❌ هذا الأمر للمجموعات فقط" }, { quoted: message }); return; }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(":") ? senderId.split(":")[0] + "@s.whatsapp.net" : senderId;
                const senderInfo = groupMeta?.participants?.find(p => { const normalP = p.id.includes(":") ? p.id.split(":")[0] + "@s.whatsapp.net" : p.id; return normalP === normalSender; });
                isAdmin = senderInfo?.admin === "admin" || senderInfo?.admin === "superadmin";
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            await stopImageGame(sock, chatId, isAdmin, senderIsElite);
            return;
        }

        if (text.startsWith(".فعالية ايموجي شغل")) {
            if (!isGroup) { await safeSend(sock, chatId, { text: "❌ هذا الأمر للمجموعات فقط" }, { quoted: message }); return; }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(":") ? senderId.split(":")[0] + "@s.whatsapp.net" : senderId;
                const senderInfo = groupMeta?.participants?.find(p => { const normalP = p.id.includes(":") ? p.id.split(":")[0] + "@s.whatsapp.net" : p.id; return normalP === normalSender; });
                isAdmin = senderInfo?.admin === "admin" || senderInfo?.admin === "superadmin";
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            if (isAnyGameActive(chatId)) { await safeSend(sock, chatId, { text: '⚠️ فيه فعالية ثانية شغالة بالقروب حالياً — أوقفها أول قبل ما تبدأ وحدة جديدة.' }, { quoted: message }); return; }
            await startEmojiGame(sock, chatId, isAdmin, senderIsElite);
            recordGroupActivity(chatId);
            return;
        }

        if (text.startsWith(".فعالية ايموجي طفي")) {
            if (!isGroup) { await safeSend(sock, chatId, { text: "❌ هذا الأمر للمجموعات فقط" }, { quoted: message }); return; }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(":") ? senderId.split(":")[0] + "@s.whatsapp.net" : senderId;
                const senderInfo = groupMeta?.participants?.find(p => { const normalP = p.id.includes(":") ? p.id.split(":")[0] + "@s.whatsapp.net" : p.id; return normalP === normalSender; });
                isAdmin = senderInfo?.admin === "admin" || senderInfo?.admin === "superadmin";
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            await stopEmojiGame(sock, chatId, isAdmin, senderIsElite);
            return;
        }

        if (text.startsWith(".فعالية اعلام شغل")) {
            if (!isGroup) { await safeSend(sock, chatId, { text: "❌ هذا الأمر للمجموعات فقط" }, { quoted: message }); return; }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(":") ? senderId.split(":")[0] + "@s.whatsapp.net" : senderId;
                const senderInfo = groupMeta?.participants?.find(p => { const normalP = p.id.includes(":") ? p.id.split(":")[0] + "@s.whatsapp.net" : p.id; return normalP === normalSender; });
                isAdmin = senderInfo?.admin === "admin" || senderInfo?.admin === "superadmin";
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            if (isAnyGameActive(chatId)) { await safeSend(sock, chatId, { text: '⚠️ فيه فعالية ثانية شغالة بالقروب حالياً — أوقفها أول قبل ما تبدأ وحدة جديدة.' }, { quoted: message }); return; }
            await startFlagGame(sock, chatId, isAdmin, senderIsElite);
            recordGroupActivity(chatId);
            return;
        }

        if (text.startsWith(".فعالية اعلام طفي")) {
            if (!isGroup) { await safeSend(sock, chatId, { text: "❌ هذا الأمر للمجموعات فقط" }, { quoted: message }); return; }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(":") ? senderId.split(":")[0] + "@s.whatsapp.net" : senderId;
                const senderInfo = groupMeta?.participants?.find(p => { const normalP = p.id.includes(":") ? p.id.split(":")[0] + "@s.whatsapp.net" : p.id; return normalP === normalSender; });
                isAdmin = senderInfo?.admin === "admin" || senderInfo?.admin === "superadmin";
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            await stopFlagGame(sock, chatId, isAdmin, senderIsElite);
            return;
        }

        if (text.startsWith(".فعالية عكس شغل")) {
            if (!isGroup) { await safeSend(sock, chatId, { text: "❌ هذا الأمر للمجموعات فقط" }, { quoted: message }); return; }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(":") ? senderId.split(":")[0] + "@s.whatsapp.net" : senderId;
                const senderInfo = groupMeta?.participants?.find(p => { const normalP = p.id.includes(":") ? p.id.split(":")[0] + "@s.whatsapp.net" : p.id; return normalP === normalSender; });
                isAdmin = senderInfo?.admin === "admin" || senderInfo?.admin === "superadmin";
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            if (isAnyGameActive(chatId)) { await safeSend(sock, chatId, { text: '⚠️ فيه فعالية ثانية شغالة بالقروب حالياً — أوقفها أول قبل ما تبدأ وحدة جديدة.' }, { quoted: message }); return; }
            await startReverseGame(sock, chatId, isAdmin, senderIsElite);
            recordGroupActivity(chatId);
            return;
        }

        if (text.startsWith(".فعالية عكس طفي")) {
            if (!isGroup) { await safeSend(sock, chatId, { text: "❌ هذا الأمر للمجموعات فقط" }, { quoted: message }); return; }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(":") ? senderId.split(":")[0] + "@s.whatsapp.net" : senderId;
                const senderInfo = groupMeta?.participants?.find(p => { const normalP = p.id.includes(":") ? p.id.split(":")[0] + "@s.whatsapp.net" : p.id; return normalP === normalSender; });
                isAdmin = senderInfo?.admin === "admin" || senderInfo?.admin === "superadmin";
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            await stopReverseGame(sock, chatId, isAdmin, senderIsElite);
            return;
        }

        if (text.startsWith(".فعالية فواكه وحيوانات شغل")) {
            if (!isGroup) { await safeSend(sock, chatId, { text: "❌ هذا الأمر للمجموعات فقط" }, { quoted: message }); return; }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(":") ? senderId.split(":")[0] + "@s.whatsapp.net" : senderId;
                const senderInfo = groupMeta?.participants?.find(p => { const normalP = p.id.includes(":") ? p.id.split(":")[0] + "@s.whatsapp.net" : p.id; return normalP === normalSender; });
                isAdmin = senderInfo?.admin === "admin" || senderInfo?.admin === "superadmin";
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            if (isAnyGameActive(chatId)) { await safeSend(sock, chatId, { text: '⚠️ فيه فعالية ثانية شغالة بالقروب حالياً — أوقفها أول قبل ما تبدأ وحدة جديدة.' }, { quoted: message }); return; }
            await startFruitsGame(sock, chatId, isAdmin, senderIsElite);
            recordGroupActivity(chatId);
            return;
        }

        if (text.startsWith(".فعالية فواكه وحيوانات طفي")) {
            if (!isGroup) { await safeSend(sock, chatId, { text: "❌ هذا الأمر للمجموعات فقط" }, { quoted: message }); return; }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(":") ? senderId.split(":")[0] + "@s.whatsapp.net" : senderId;
                const senderInfo = groupMeta?.participants?.find(p => { const normalP = p.id.includes(":") ? p.id.split(":")[0] + "@s.whatsapp.net" : p.id; return normalP === normalSender; });
                isAdmin = senderInfo?.admin === "admin" || senderInfo?.admin === "superadmin";
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            await stopFruitsGame(sock, chatId, isAdmin, senderIsElite);
            return;
        }

        // ────────── فعالية رياضيات ➗ ──────────────────────────────────────────
        if (text.startsWith(".فعالية رياضيات شغل")) {
            if (!isGroup) { await safeSend(sock, chatId, { text: "❌ هذا الأمر للمجموعات فقط" }, { quoted: message }); return; }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(":") ? senderId.split(":")[0] + "@s.whatsapp.net" : senderId;
                const senderInfo = groupMeta?.participants?.find(p => { const normalP = p.id.includes(":") ? p.id.split(":")[0] + "@s.whatsapp.net" : p.id; return normalP === normalSender; });
                isAdmin = senderInfo?.admin === "admin" || senderInfo?.admin === "superadmin";
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            if (isAnyGameActive(chatId)) { await safeSend(sock, chatId, { text: '⚠️ فيه فعالية ثانية شغالة بالقروب حالياً — أوقفها أول قبل ما تبدأ وحدة جديدة.' }, { quoted: message }); return; }
            await startMathGame(sock, chatId, isAdmin, senderIsElite);
            recordGroupActivity(chatId);
            return;
        }

        if (text.startsWith(".فعالية رياضيات طفي")) {
            if (!isGroup) { await safeSend(sock, chatId, { text: "❌ هذا الأمر للمجموعات فقط" }, { quoted: message }); return; }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(":") ? senderId.split(":")[0] + "@s.whatsapp.net" : senderId;
                const senderInfo = groupMeta?.participants?.find(p => { const normalP = p.id.includes(":") ? p.id.split(":")[0] + "@s.whatsapp.net" : p.id; return normalP === normalSender; });
                isAdmin = senderInfo?.admin === "admin" || senderInfo?.admin === "superadmin";
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            await stopMathGame(sock, chatId, isAdmin, senderIsElite);
            return;
        }

        // ────────── فعالية القنبلة 💣 ──────────────────────────────────────────
        if (text.startsWith(".فعالية قنبلة شغل")) {
            if (!isGroup) { await safeSend(sock, chatId, { text: "❌ هذا الأمر للمجموعات فقط" }, { quoted: message }); return; }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(":") ? senderId.split(":")[0] + "@s.whatsapp.net" : senderId;
                const senderInfo = groupMeta?.participants?.find(p => { const normalP = p.id.includes(":") ? p.id.split(":")[0] + "@s.whatsapp.net" : p.id; return normalP === normalSender; });
                isAdmin = senderInfo?.admin === "admin" || senderInfo?.admin === "superadmin";
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            if (isAnyGameActive(chatId)) { await safeSend(sock, chatId, { text: '⚠️ فيه فعالية ثانية شغالة بالقروب حالياً — أوقفها أول قبل ما تبدأ وحدة جديدة.' }, { quoted: message }); return; }
            await startBombGame(sock, chatId, isAdmin, senderIsElite);
            recordGroupActivity(chatId);
            return;
        }

        if (text.startsWith(".فعالية قنبلة طفي")) {
            if (!isGroup) { await safeSend(sock, chatId, { text: "❌ هذا الأمر للمجموعات فقط" }, { quoted: message }); return; }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(":") ? senderId.split(":")[0] + "@s.whatsapp.net" : senderId;
                const senderInfo = groupMeta?.participants?.find(p => { const normalP = p.id.includes(":") ? p.id.split(":")[0] + "@s.whatsapp.net" : p.id; return normalP === normalSender; });
                isAdmin = senderInfo?.admin === "admin" || senderInfo?.admin === "superadmin";
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            await stopBombGame(sock, chatId, isAdmin, senderIsElite);
            return;
        }


        // ────────── فعالية ديث نوت 📓 ──────────────────────────────────────────
        if (text.startsWith('.فعالية ديث نوت شغل')) {
            if (!isGroup) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message }); return; }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(':') ? senderId.split(':')[0] + '@s.whatsapp.net' : senderId;
                const senderInfo = groupMeta?.participants?.find(p => { const normalP = p.id.includes(':') ? p.id.split(':')[0] + '@s.whatsapp.net' : p.id; return normalP === normalSender; });
                isAdmin = senderInfo?.admin === 'admin' || senderInfo?.admin === 'superadmin';
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            if (isAnyGameActive(chatId)) { await safeSend(sock, chatId, { text: '⚠️ فيه فعالية ثانية شغالة بالقروب حالياً — أوقفها أول قبل ما تبدأ وحدة جديدة.' }, { quoted: message }); return; }
            await startDeathNoteGame(sock, chatId, isAdmin, senderIsElite);
            recordGroupActivity(chatId);
            return;
        }

        if (text.startsWith('.فعالية ديث نوت طفي')) {
            if (!isGroup) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message }); return; }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(':') ? senderId.split(':')[0] + '@s.whatsapp.net' : senderId;
                const senderInfo = groupMeta?.participants?.find(p => { const normalP = p.id.includes(':') ? p.id.split(':')[0] + '@s.whatsapp.net' : p.id; return normalP === normalSender; });
                isAdmin = senderInfo?.admin === 'admin' || senderInfo?.admin === 'superadmin';
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            await stopDeathNoteGame(sock, chatId, isAdmin, senderIsElite);
            return;
        }

        if (text.startsWith('.فعالية ديث نوت ابدا')) {
            if (!isGroup) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message }); return; }
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(':') ? senderId.split(':')[0] + '@s.whatsapp.net' : senderId;
                const senderInfo = groupMeta?.participants?.find(p => { const normalP = p.id.includes(':') ? p.id.split(':')[0] + '@s.whatsapp.net' : p.id; return normalP === normalSender; });
                isAdmin = senderInfo?.admin === 'admin' || senderInfo?.admin === 'superadmin';
            } catch (e) {}
            if (!isAdmin && !senderIsElite) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط' }, { quoted: message }); return; }
            await forceStartDeathNoteGame(sock, chatId, isAdmin, senderIsElite);
            recordGroupActivity(chatId);
            return;
        }

        // فائز جولة ديث نوت يختار من ينقص قلبه
        if (text.startsWith('.اختار') && isGroup) {
            if (!isDeathNoteActive(chatId)) return;
            const mentioned = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
            const targetJid = mentioned[0] || null;
            await handleDeathNoteChoice(sock, chatId, senderId, targetJid, message);
            return;
        }

        // انضمام للعبة ديث نوت
        if (text === '.انضم') {
            if (!isGroup) return;
            if (isDeathNoteActive(chatId)) {
                await joinDeathNoteGame(sock, chatId, senderId, message);
                return;
            }
            return;
        }

        // ────────── فعالية التحدي ⚔️ (أي عضو مسجل بالمتجر يتحدى عضو ثاني) ──────
        if (text.startsWith('.تحدي') && isGroup) {
            if (isAnyGameActive(chatId)) { await safeSend(sock, chatId, { text: '⚠️ فيه فعالية ثانية شغالة بالقروب حالياً — أوقفها أول قبل ما تبدأ وحدة جديدة.' }, { quoted: message }); return; }
            const mentioned = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
            const targetJid = mentioned[0] || null;
            const afterCmd = rawText.replace(/^\.تحدي/, '').replace(/@\S+/g, '').trim();
            await startChallenge(sock, chatId, senderId, targetJid, afterCmd);
            recordGroupActivity(chatId);
            return;
        }

        if (text === '.قبول التحدي' && isGroup) {
            await acceptChallenge(sock, chatId, senderId);
            return;
        }

        // ────────── فعالية أكس أو ❌⭕ (أي عضو مسجل بالمتجر) ───────────────────
        if (text.startsWith('.اكسو') && isGroup) {
            if (isAnyGameActive(chatId)) { await safeSend(sock, chatId, { text: '⚠️ فيه فعالية ثانية شغالة بالقروب حالياً — أوقفها أول قبل ما تبدأ وحدة جديدة.' }, { quoted: message }); return; }
            const mentioned = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
            const targetJid = mentioned[0] || null;
            await startXoGame(sock, chatId, senderId, targetJid);
            recordGroupActivity(chatId);
            return;
        }

        if (text === '.قبول اكسو' && isGroup) {
            await acceptXoGame(sock, chatId, senderId);
            return;
        }

        if (text === '.ايقاف اكسو' && isGroup) {
            let isAdmin = false;
            try {
                isAdmin = await isRealGroupAdmin(sock, chatId, senderId);
            } catch (e) {}
            await stopXoGame(sock, chatId, isAdmin, senderIsElite);
            return;
        }

        if (text === '.ايقاف تحدي' && isGroup) {
            let isAdmin = false;
            try {
                const groupMeta = await sock.groupMetadata(chatId);
                const normalSender = senderId.includes(':') ? senderId.split(':')[0] + '@s.whatsapp.net' : senderId;
                const senderInfo = groupMeta?.participants?.find(p => {
                    const normalP = p.id.includes(':') ? p.id.split(':')[0] + '@s.whatsapp.net' : p.id;
                    return normalP === normalSender;
                });
                isAdmin = senderInfo?.admin === 'admin' || senderInfo?.admin === 'superadmin';
            } catch (e) {}
            await stopChallenge(sock, chatId, isAdmin, senderIsElite);
            return;
        }

        const cmdFull = text.split(/\s+/)[0];
        const rawArgs = rawText.slice(cmdFull.length).trim();
        const args = rawArgs.toLowerCase().trim();

        // ── قفل أوامر التشغيل للنخبة فقط ──────────────────────────────────────
        if (text === '.بوت نخبة شغل' || text === '.بوت نخبة طفي') {
            if (!senderIsElite) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للنخبة فقط' }, { quoted: message });
                return;
            }
            if (!isGroup) {
                await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message });
                return;
            }
            const enableLock = text === '.بوت نخبة شغل';
            setGroupSetting('eliteOnlyStart', chatId, { enabled: enableLock });
            await safeSend(sock, chatId, {
                text: enableLock
                    ? '🔒 *تم تفعيل وضع النخبة فقط*\nأوامر .تشغيل/.إيقاف أصبحت للنخبة فقط — المشرفون العاديون لا يقدرون يتحكمون في البوت'
                    : '🔓 *تم إلغاء وضع النخبة فقط*\nالمشرفون يقدرون يشغلون/يطفون البوت كالمعتاد'
            }, { quoted: message });
            return;
        }

        if (cmdFull === '.تشغيل') {
            if (!isGroup) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message }); return; }
            // لو وضع النخبة فقط مفعّل — يُمنع المشرفون العاديون ويُبلّغون
            const eliteOnlyStart = getGroupSetting('eliteOnlyStart', chatId);
            if (!senderIsElite) {
                if (eliteOnlyStart?.enabled) {
                    await safeSend(sock, chatId, { text: '🔒 أوامر التشغيل مقيّدة للنخبة فقط في هذا القروب' }, { quoted: message });
                    return;
                }
                if (!(await isRealGroupAdmin(sock, chatId, senderId))) return;
            }
            setBotEnabled(chatId, true);
            await safeSend(sock, chatId, { text: `✅ *تم تشغيل البوت*`, ...channelInfo }, { quoted: message });
            return;
        }

        if (cmdFull === '.إيقاف') {
            if (!isGroup) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message }); return; }
            const eliteOnlyStartOff = getGroupSetting('eliteOnlyStart', chatId);
            if (!senderIsElite && (eliteOnlyStartOff?.enabled || !(await isRealGroupAdmin(sock, chatId, senderId)))) return;
            setBotEnabled(chatId, false);
            // إيقاف أي فعالية نشطة في هذه المجموعة (بدون رسائل إضافية، بشكل صامت)
            forceStopGame(chatId);
            forceStopDismantleGame(chatId);
            forceStopAssembleGame(chatId);
            forceStopImageGame(chatId);
            forceStopEmojiGame(chatId);
            forceStopFlagGame(chatId);
            forceStopReverseGame(chatId);
            forceStopFruitsGame(chatId);
            forceStopMathGame(chatId);
            forceStopBombGame(chatId);
            forceStopChallenge(chatId);
            forceStopDeathNoteGame(chatId);
            forceStopXoGame(chatId);
            await safeSend(sock, chatId, { text: `❌ *تم إيقاف البوت وجميع الفعاليات النشطة*`, ...channelInfo }, { quoted: message });
            return;
        }

        if (cmdFull === '.حالة') {
            if (!isGroup) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message }); return; }
            if (!senderIsElite && !(await isRealGroupAdmin(sock, chatId, senderId))) return;
            const status = isBotEnabled(chatId) ? '🟢 شغّال' : '🔴 مطفي';
            await safeSend(sock, chatId, { text: `📊 حالة البوت: ${status}`, ...channelInfo }, { quoted: message });
            return;
        }

        if (isGroup && !botActive) return;

        switch (cmdFull) {
            case '.جيدي':
            case '.ايديي':
            case '.معرفي': {
                // يعرض JID المرسل بالضبط — مفيد لو تبي تسجل نفسك كمؤسس يدوياً بملف data/botData.json
                const targetForId = message.message?.extendedTextMessage?.contextInfo?.participant || senderId;
                await safeSend(sock, chatId, {
                    text: `🆔 *الـ JID تبعك:*\n\`\`\`${targetForId}\`\`\`\n\n📌 هذا هو النص اللي تحطه بمصفوفة ownerUsers بملف data/botData.json لو تبي تسجل نفسك كمؤسس يدوياً.\n💡 أو استخدم *.مؤسس اضف* (رد على رسالتك) وخلي البوت يسويها لك تلقائياً.`
                }, { quoted: message });
                break;
            }
            case '.مؤسس': {
                // أوامر المؤسس — للمؤسسين الحاليين فقط (أو أول نخبة لو ما في مؤسس بعد)
                const currentOwners = getOwnerUsers();
                const callerIsOwner = isOwner(senderId);
                const callerIsEliteForBootstrap = senderIsElite && currentOwners.length === 0;
                if (!callerIsOwner && !callerIsEliteForBootstrap) {
                    await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسسين فقط' }, { quoted: message });
                    break;
                }
                const ownerAction = (args || '').trim().split(/\s+/)[0];
                const ownerMentioned = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
                const ownerQuoted = message.message?.extendedTextMessage?.contextInfo?.participant;
                const ownerTarget = ownerMentioned[0] || ownerQuoted;

                if (!ownerAction || ownerAction === 'عرض' || ownerAction === 'قائمة') {
                    rememberList('مؤسس', senderId, currentOwners);
                    const list = currentOwners.length > 0
                        ? currentOwners.map((j, i) => `${i + 1}. @${j.split('@')[0]}`).join('\n')
                        : 'لا يوجد مؤسسون مسجلون';
                    await safeSend(sock, chatId, {
                        text: `🏅 *المؤسسون*\n\n${list}\n\n*الأوامر:*\n.مؤسس اضف @شخص\n.مؤسس ازل @شخص أو رقم\n.مؤسس عرض`,
                        mentions: currentOwners
                    }, { quoted: message });
                } else if (ownerAction === 'اضف') {
                    if (!ownerTarget) {
                        await safeSend(sock, chatId, { text: '❌ منشن الشخص أو رد على رسالته' }, { quoted: message });
                        break;
                    }
                    addOwner(ownerTarget);
                    // المؤسس يكون نخبة تلقائياً
                    const { addElite } = require('./lib/db');
                    addElite(ownerTarget);
                    await safeSend(sock, chatId, {
                        text: `🏅 تم تسجيل @${ownerTarget.split('@')[0]} كمؤسس — محصّن من كل الأوامر`,
                        mentions: [ownerTarget]
                    }, { quoted: message });
                } else if (ownerAction === 'ازل') {
                    // 🔢 إزالة برقم الشخص أو رقمه بالقائمة — المنشن له الأولوية. نمنع إزالة آخر مؤسس
                    const ownerRest = (args || '').replace(/^\S+/, '');
                    const ownerGuard = (aliases) => {
                        const owners = getOwnerUsers();
                        const hit = owners.filter(o => aliases.some(a => jidMatches(o, a))).length;
                        return (owners.length > 0 && hit >= owners.length) ? 'ما تقدر تشيل آخر مؤسس' : null;
                    };
                    const ownerIdx = ownerMentioned.length ? null : parseIndexFromText(ownerRest);
                    if (ownerIdx !== null) {
                        await removeRoleByIndex({
                            sock, chatId, message, role: 'مؤسس', listCmd: '.مؤسس عرض', senderId, index: ownerIdx,
                            getList: getOwnerUsers, remove: removeOwner, guard: ownerGuard,
                            labels: { ok: n => `✅ تم إزالة ${n} من رتبة المؤسس` }
                        });
                        break;
                    }
                    const ownerNum = ownerMentioned.length ? null : parsePhoneFromText(ownerRest);
                    if (!ownerNum && !ownerMentioned.length && !ownerQuoted && looksLikeTypedUsername(ownerRest)) {
                        await safeSend(sock, chatId, { text: usernameHintText('.مؤسس عرض', '.مؤسس') }, { quoted: message });
                        break;
                    }
                    if (ownerNum) {
                        if (ownerNum.error) { await safeSend(sock, chatId, { text: phoneErrorText(ownerNum) }, { quoted: message }); break; }
                        await removeRoleByNumber({
                            sock, chatId, message, parsed: ownerNum,
                            getList: getOwnerUsers, remove: removeOwner, guard: ownerGuard,
                            labels: { ok: n => `✅ تم إزالة ${n} من رتبة المؤسس`, none: n => `⚠️ ${n} مو مؤسس أصلاً` }
                        });
                        break;
                    }
                    if (!ownerTarget) {
                        await safeSend(sock, chatId, { text: '❌ منشن الشخص أو رد على رسالته' }, { quoted: message });
                        break;
                    }
                    // المؤسس ما يقدر يشيل نفسه لو كان المؤسس الوحيد
                    const targetNorm = normalizeJid(ownerTarget);
                    const senderNorm = normalizeJid(senderId);
                    if (jidMatches(targetNorm, senderNorm) && currentOwners.length === 1) {
                        await safeSend(sock, chatId, { text: '❌ ما تقدر تشيل نفسك وأنت المؤسس الوحيد' }, { quoted: message });
                        break;
                    }
                    const removed = removeOwner(ownerTarget);
                    await safeSend(sock, chatId, {
                        text: removed
                            ? `✅ تم إزالة @${ownerTarget.split('@')[0]} من رتبة المؤسس`
                            : `⚠️ @${ownerTarget.split('@')[0]} مو مؤسس أصلاً`,
                        mentions: [ownerTarget]
                    }, { quoted: message });
                } else {
                    await safeSend(sock, chatId, { text: '❌ أمر غير صحيح. اكتب .مؤسس للمساعدة' }, { quoted: message });
                }
                break;
            }

            case '.نخبة':
                if (!senderIsElite) break;
                // 🧹 عرض النخبة / إزالة بالترتيب أو الرقم (حتى لو الشخص بقروب ثاني)
                if (await handleRoleRemove(sock, chatId, senderId, rawText, message)) break;
                await handleEliteCommand(sock, chatId, message, args, senderId);
                break;
            case '.ترحيب':
                if (!isGroup) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message }); break; }
                if (!senderIsElite) break;
                await handleWelcomeCommand(sock, chatId, message, rawArgs);
                break;
            case '.وداع':
                if (!isGroup) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message }); break; }
                if (!senderIsElite) break;
                await handleGoodbyeCommand(sock, chatId, message, rawArgs);
                break;
            case '.شتيمة':
                if (!isGroup) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message }); break; }
                if (!senderIsElite) break;
                if (args === 'شغل') {
                    setGroupSetting('antiBadword', chatId, { enabled: true });
                    await safeSend(sock, chatId, { text: '✅ *تم تفعيل حماية الشتائم*' }, { quoted: message });
                } else if (args === 'طفي') {
                    setGroupSetting('antiBadword', chatId, { enabled: false });
                    await safeSend(sock, chatId, { text: '❌ *تم إيقاف حماية الشتائم*' }, { quoted: message });
                } else {
                    const badwordConfig = getGroupSetting('antiBadword', chatId);
                    const status = badwordConfig?.enabled ? '🟢 شغّالة' : '🔴 مطفية';
                    await safeSend(sock, chatId, { text: `📊 حماية الشتائم: ${status}\n\nاستخدم:\n.شتيمة شغل\n.شتيمة طفي` }, { quoted: message });
                }
                break;
            case '.رابط':
                if (!isGroup) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message }); break; }
                if (!senderIsElite) break;
                await handleAntiLinkCommand(sock, chatId, message, args);
                break;
            case '.سبام':
                if (!isGroup) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message }); break; }
                if (!senderIsElite) break;
                if (args === 'شغل') {
                    setGroupSetting('antiMsgSpam', chatId, { enabled: true });
                    await safeSend(sock, chatId, { text: '✅ *تم تفعيل حماية سبام الرسائل*' }, { quoted: message });
                } else if (args === 'طفي') {
                    setGroupSetting('antiMsgSpam', chatId, { enabled: false });
                    await safeSend(sock, chatId, { text: '❌ *تم إيقاف حماية سبام الرسائل*' }, { quoted: message });
                } else {
                    const msgSpamConfig = getGroupSetting('antiMsgSpam', chatId);
                    const status = msgSpamConfig?.enabled ? '🟢 شغّالة' : '🔴 مطفية';
                    await safeSend(sock, chatId, { text: `📊 حماية سبام الرسائل: ${status}\n\nاستخدم:\n.سبام شغل\n.سبام طفي` }, { quoted: message });
                }
                break;
            case '.سبام_ملصقات':
                if (!isGroup) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message }); break; }
                if (!senderIsElite) break;
                if (args === 'شغل') {
                    setGroupSetting('antiStickerSpam', chatId, { enabled: true });
                    await safeSend(sock, chatId, { text: '✅ *تم تفعيل حماية سبام الملصقات*' }, { quoted: message });
                } else if (args === 'طفي') {
                    setGroupSetting('antiStickerSpam', chatId, { enabled: false });
                    await safeSend(sock, chatId, { text: '❌ *تم إيقاف حماية سبام الملصقات*' }, { quoted: message });
                } else {
                    const stickerSpamConfig = getGroupSetting('antiStickerSpam', chatId);
                    const status = stickerSpamConfig?.enabled ? '🟢 شغّالة' : '🔴 مطفية';
                    await safeSend(sock, chatId, { text: `📊 حماية سبام الملصقات: ${status}\n\nاستخدم:\n.سبام_ملصقات شغل\n.سبام_ملصقات طفي` }, { quoted: message });
                }
                break;
            case '.جهة':
                if (!isGroup) { await safeSend(sock, chatId, { text: '❌ هذا الأمر للمجموعات فقط' }, { quoted: message }); break; }
                if (!senderIsElite) break;
                await handleAntiContactCommand(sock, chatId, message, args);
                break;
            case '.اوامر':
            case '.مساعدة':
            case '.menu':
            case '.help':
                if (!senderIsElite) break;
                await sendHelp(sock, chatId, message, args);
                break;
            case '.بينق':
            case '.ping':
                if (!senderIsElite) break;
                await safeSend(sock, chatId, { text: '🏓 بونق!' }, { quoted: message });
                break;
            case '.تسريع':
                if (!senderIsElite) break;
                {
                    // الرد يطلع فوراً، والتنظيف يشتغل بالخلفية (ما نخلي الأمر ينتظر التنظيف)
                    if (global.__cleanupRunning) {
                        await safeSend(sock, chatId, { text: '⏳ التسريع شغال الحين، انتظر النتيجة' }, { quoted: message });
                        break;
                    }
                    global.__cleanupRunning = true;
                    // سرعة الرد = من لحظة معالجة الأمر لحد ما رسالة الرد تنرسل فعلاً
                    const replyStart = Date.now();
                    await safeSend(sock, chatId, { text: '⚡ جاري التسريع... النتيجة بعد لحظات' }, { quoted: message });
                    const replyMs = Date.now() - replyStart;
                    const cleanStart = Date.now();
                    runFullCleanup()
                        .then(async (result) => {
                            const totalKB = result.totalFreedKB;
                            const sizeLabel = totalKB >= 1024 ? `${(totalKB / 1024).toFixed(2)}MB` : `${totalKB}KB`;
                            await safeSend(sock, chatId, { text:
                                `⚡ *تم التسريع*\n\n` +
                                `🧹 المساحة المنظّفة: ${sizeLabel}\n` +
                                `📂 ملفات الجلسة المحذوفة: ${result.session.deleted} (الباقي ${result.session.remaining})\n` +
                                `🚀 سرعة رد البوت: ${replyMs}ms\n` +
                                `⏱️ مدة التنظيف: ${Date.now() - cleanStart}ms`
                            }, { quoted: message });
                        })
                        .catch(async (e) => {
                            await safeSend(sock, chatId, { text: `❌ فشل التسريع: ${e.message}` }, { quoted: message });
                        })
                        .finally(() => { global.__cleanupRunning = false; });
                }
                break;
            default: {
                // اقتراحات الأخطاء الإملائية للجميع، مع مهلة بسيطة حتى لا يتحول الأمر إلى سبام.
                const suggestion = findClosestCommand(cmdFull);
                if (suggestion) {
                    const key = `${chatId}:${senderId}`;
                    const now = Date.now();
                    if (!global.__commandHintCooldown) global.__commandHintCooldown = new Map();
                    const last = global.__commandHintCooldown.get(key) || 0;
                    if (now - last > 12000) {
                        global.__commandHintCooldown.set(key, now);
                        await safeSend(sock, chatId, {
                            text: `❌ الأمر *${cmdFull}* غير موجود\n💡 يمكن تقصد: *${suggestion}*\n📖 اكتب *.مساعدة* لرؤية الأوامر.`
                        }, { quoted: message });
                    }
                }
                break;
            }
        }
    } catch (error) {
        console.error('❌ handleMessages error:', error.message);
    }
}

// ========== مراقبة سحب الإشراف (مع تجنب الإشعارات المزعجة) ==========
let notifiedGroups = new Set();

// ============================================================
// حماية من "حلقة سحب إشراف المؤسس" اللانهائية:
// واتساب أحياناً يعيد إرسال نفس حدث group-participants.update بعد
// أي إعادة اتصال (خصوصاً لو الاتصال انقطع أثناء معالجة الحدث نفسه —
// كأن يفشل إرسال رسالة الحماية بخطأ 500 ويسكّر الاتصال). بدون هذا
// الحاجز، كل إعادة بث لنفس الحدث تشغّل [OWNER PROTECT] من جديد، اللي
// يحاول يرسل رسالة، يفشل بنفس الخطأ، يقفل الاتصال، ويعيد الاتصال...
// حلقة لا نهائية ما توقفها دائرة حماية إعادة الاتصال لأن كل محاولة
// "تنجح" لحظياً بفتح الاتصال قبل ما تفشل مرة ثانية (فيصفّر عدّادها).
// نبصم كل حدث سحب/طرد إشراف مؤسس ونتجاهل أي تكرار له خلال 60 ثانية.
// ============================================================
const _recentOwnerProtectEvents = new Map();
const OWNER_PROTECT_DEDUPE_MS = 60 * 1000;

function _isDuplicateOwnerProtectEvent(id, action, participants, executor) {
    const now = Date.now();
    // تنظيف الإدخالات المنتهية بذات الاستدعاء (خفيف وكافٍ، بدون setInterval إضافي)
    for (const [key, ts] of _recentOwnerProtectEvents) {
        if (now - ts > OWNER_PROTECT_DEDUPE_MS) _recentOwnerProtectEvents.delete(key);
    }
    const fingerprint = `${id}|${action}|${[...participants].sort().join(',')}|${executor || ''}`;
    if (_recentOwnerProtectEvents.has(fingerprint)) {
        return true;
    }
    _recentOwnerProtectEvents.set(fingerprint, now);
    return false;
}

async function handleGroupParticipantUpdate(sock, update, isPrimary = true) {
    try {
        const { id, action, author, participants } = update;
        if (!id.endsWith('@g.us')) return;

        // البوت مطفي بهالقروب (.بوت طفي) — نوقف كل شيء هنا كمان
        // (الترحيب، الوداع، حماية المؤسس، الطرد التلقائي...) لين يرجع يشتغل
        if (!isBotEnabled(id)) return;

        // إبطال كاش الجروب عند تغيير المشاركين
        invalidateGroupCache(id);
        
        const botJid = normalizeJid(sock.user.id);
        const target = participants[0];
        const executor = update.author || update.actor || null;
        
        // ===== حماية إشراف البوت الثاني =====
        // (برقم واحد بس — الأساسي — حتى لو نفس القروب فيه أكثر من رقم
        // مربوط من أرقام البوت، تجنباً لتكرار الكشف/الإجراء لنفس الحدث)
        const bot2Jid = _getBot2Jid ? _getBot2Jid() : null;
        // البوت نفسه أو البوت الثاني ما نعتبره منفّذ عدائي (ما نطرده/نسجله مؤبد)
        const isSelfJid = (j) => !!j && (jidMatches(normalizeJid(j), botJid) || (bot2Jid && jidMatches(normalizeJid(j), normalizeJid(bot2Jid))));
        if (isPrimary && bot2Jid && action === 'demote' && participants.some(p => {
            const c = j => j?.includes(':') ? j.split(':')[0] + '@s.whatsapp.net' : j;
            return c(p) === c(bot2Jid);
        })) {
            if (_isDuplicateOwnerProtectEvent(id, 'demote-bot2', participants, executor)) {
                console.log(`[BOT1] تم تجاهل حدث مكرر (سبق معالجته خلال آخر دقيقة) في ${id}`);
                return;
            }
            console.log(`[BOT1] 🚨 سحب إشراف البوت الثاني في ${id} — جاري الاسترجاع`);
            try {
                await safeGroupAction(() => sock.groupParticipantsUpdate(id, [bot2Jid], 'promote'), 'استرجاع إشراف البوت الثاني');
                if (executor) {
                    await safeGroupAction(() => sock.groupParticipantsUpdate(id, [executor], 'demote'), 'سحب إشراف المنفّذ');
                    await safeSend(sock, id, {
                        text: `🛡️ تم استرجاع إشراف البوت\nوسحب إشراف @${executor.split('@')[0]}`,
                        mentions: [executor]
                    }, { skipFloodGuard: true });
                }
            } catch (e) {
                // نبلّغ حتى لو ما قدرنا نسترجع الإشراف فعلياً (البوت الأساسي مو مشرف حالياً)
                // — الكشف عن المحاولة يضل يشتغل حتى بدون إشراف، بس التنفيذ يحتاج إشراف
                const noAdminNote = e?.notAdmin ? '\n⚠️ ما قدرت أنفّذ — أنا مو مشرف بهالقروب حالياً.' : '';
                try {
                    await safeSend(sock, id, {
                        text: `🚨 محاولة سحب إشراف البوت الثاني${executor ? ` من @${executor.split('@')[0]}` : ''}${noAdminNote}`,
                        mentions: executor ? [executor] : []
                    }, { skipFloodGuard: true });
                } catch (e2) {}
            }
            return;
        }

        // ===== حماية المؤسس: طرد أو سحب إشراف مؤسس من شخص مو مؤسس =====
        // سحب إشراف: يرجّع إشراف المؤسس ويسحب إشراف اللي سحبه | طرد: يطرد المنفّذ مباشرة ويسجله مؤبد
        // أي رقم متصل يحمي (الأساسي المشرف أولاً) — مو بس الأساسي، وإلا قروب ما فيه الأساسي يبقى بدون حماية.
        // التفاصيل (الهوية متعددة الصيغ LID/هاتف، حجز الحدث بين الأرقام، الأولوية، المهل) في lib/ownerProtect.js
        if (await handleOwnerEvent({
            sock, update, isPrimary, botJid, isSelf: isSelfJid,
            kick: (j) => robustKick(sock, id, j, { priority: true }),
            sweepBan: (targets) => sweepBanAllSessions(targets, sock)
        })) return;

        if (action === 'demote' && jidMatches(target, botJid)) {
            if (notifiedGroups.has(id)) {
                console.log(`[ALERT] تم تجاهل الإشعار لـ ${id} (سبق إرساله)`);
                return;
            }
            
            notifiedGroups.add(id);
            
            const time = new Date().toLocaleString('ar-SA');
            const executorName = executor ? `@${executor.split('@')[0]}` : 'غير معروف';
            
            const warningMsg = `
🚨 *اختراق أمني - سحب إشراف البوت!* 🚨

📌 *المجموعة:* ${id}
👤 *بواسطة:* ${executorName}
🕐 *الوقت:* ${time}

⚠️ البوت فقد صلاحياته في هذه المجموعة!
🔧 يرجى التحقق وإعادة الإشراف يدوياً.
            `;
            
            await safeSend(sock, id, { text: warningMsg, mentions: executor ? [executor] : [] }, { skipFloodGuard: true });
            await sendToLogs(sock, warningMsg, executor ? [executor] : []);
            
            console.log(`[ALERT] تم سحب إشراف البوت في ${id} بواسطة ${executorName}`);
        }
        
        // إذا رجع الإشراف للبوت، نزيل المجموعة من القائمة
        if (action === 'promote' && jidMatches(target, botJid)) {
            notifiedGroups.delete(id);
            console.log(`[ALERT] تم استرجاع إشراف البوت في ${id}`);
        }
        
        if (action === 'promote' || action === 'demote') {
            // مركز العمليات فيه الأساسي بس عضو غالباً — نمرر سوكت الأساسي
            // صراحة عشان الإشعار يوصله حتى لو الحدث نفسه انكشف من رقم ثانوي
            let logsSock = sock;
            if (!isPrimary) {
                try {
                    const { getPrimarySock } = require('./bot');
                    logsSock = getPrimarySock() || sock;
                } catch (e) {}
            }
            await handleAdminChange(sock, update, LOGS_GROUP_ID, logsSock);
        } 
        else if (action === 'add') {
            // ⚠️ تم حذف الترقية التلقائية للمؤسس فور دخوله القروب —
            // منح إشراف تلقائي بدون طلب مباشر من إنسان (سواء مجدوَل أو مرتبط بحدث)
            // يُعتبر من الأنماط التي تكشفها أنظمة واتساب لمكافحة الإساءة وتؤدي لحظر الرقم.
            // لو احتاج المؤسس إشراف بقروب جديد، يطلبه شخص فعلي يدوياً من إعدادات القروب.

            // فحص المؤبدين عند الدخول وطردهم فوراً مع تحقق مزدوج
            for (const participant of participants) {
                const normalP = normalizeJid(participant);
                if (isPermanentBanned(normalP)) {
                    console.log(`[PERMABAN JOIN] ${normalP} دخل القروب ${id} وهو مؤبد — جاري الطرد`);
                    try {
                        // المحاولة الأولى
                        const kicked1 = await robustKick(sock, id, participant);
                        // تحقق ثانٍ بعد ثانيتين
                        await new Promise(r => setTimeout(r, 2000));
                        const meta = await sock.groupMetadata(id).catch(() => null);
                        const stillIn = meta?.participants?.some(p => jidMatches(p.id, normalP));
                        if (stillIn) {
                            console.log(`[PERMABAN JOIN] لم يُطرد — محاولة ثانية`);
                            await robustKick(sock, id, participant);
                        } else {
                            console.log(`[PERMABAN JOIN] تأكد الطرد ✓`);
                        }
                    } catch (e) {
                        console.error('[PERMABAN JOIN] خطأ:', e.message);
                    }
                    continue; // نكمل لباقي الأعضاء (لو أحد ثاني غير مؤبد)
                }
            }
            // 🤖 كاشف البوتات: فحص الداخل فوراً؛ نتيجته تنضم لرسالة القبول لو فيه قبول
            const joinCheck = require('./commands/botDetector').handleJoinCheck(sock, id, participants, !!author);
            await handleJoinEvent(sock, id, participants, update);
            if (author) {
                const joinResults = await joinCheck;
                await handleApprove(sock, update, joinResults);
            }
        } 
        else if (action === 'remove') {
            await handleLeaveEvent(sock, id, participants, update);
        }
    } catch (error) {
        console.error('handleGroupParticipantUpdate error:', error);
    }
}

module.exports = { handleMessages, handleGroupParticipantUpdate, handleStatus: async () => {} };