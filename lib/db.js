/**
 * قاعدة البيانات - تخزين إعدادات البوت
 * مع كاش في الذاكرة لتقليل قراءات الديسك
 */
const fs = require('fs');
const path = require('path');
const { atomicWriteFileSync, atomicWriteFile } = require('./atomicWrite');

const DATA_PATH = path.join(__dirname, '../data/botData.json');

// كاش في الذاكرة
let _cache = null;

const DEFAULT_DATA = {
    ownerUsers: [],
    eliteUsers: [],
    ignoredUsers: [],
    badwords: [],
    permanentBanned: [],
    moabbedAllowedUsers: [],
    antiStickerSpam: {},
    antiMsgSpam: {},
    antiAdmin: {},
    antiApprove: {},
    welcome: {},
    goodbye: {},
    antiLink: {},
    antiContact: {},
    antiBadword: {},
    disabledGroups: {},
    sonaMemory: {}  // ذاكرة سونا: { "رقمالمستخدم": { name, age, interests, ... } }
};

function loadData() {
    if (_cache) return _cache;
    try {
        if (!fs.existsSync(DATA_PATH)) {
            fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
            atomicWriteFileSync(DATA_PATH, JSON.stringify(DEFAULT_DATA, null, 2));
            _cache = { ...DEFAULT_DATA };
            return _cache;
        }
        _cache = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
        // ضمان وجود الحقول الجديدة
        if (!_cache.moabbedAllowedUsers) _cache.moabbedAllowedUsers = [];
        if (!_cache.antiContact) _cache.antiContact = {};
        return _cache;
    } catch (e) {
        console.error('DB load error:', e);
        return { ...DEFAULT_DATA };
    }
}

let _saveTimer = null;
let _pendingData = null;

function saveData(data) {
    _cache = data;
    _pendingData = data;

    // نجمع الكتابات المتقاربة (لو انحفظت عدة إعدادات بثواني قليلة) بكتابة وحدة
    // بدل ما نكتب الملف Sync ونوقف البوت كامل مع كل تغيير
    if (_saveTimer) return;
    _saveTimer = setTimeout(() => {
        const toWrite = _pendingData;
        _saveTimer = null;
        _pendingData = null;
        // نفس سبب التصغير بـ shopDb.js — ملف يُحفظ كثير، ما فيه داعي لتنسيق جميل
        atomicWriteFile(DATA_PATH, JSON.stringify(toWrite), (e) => {
            if (e) console.error('DB save error:', e);
        });
    }, 300);
}

// 🚨 حفظ فوري (Sync) قبل أي خروج طارئ — نفس سبب flushPendingSave بـ shopDb.js
function flushPendingSave() {
    if (_saveTimer) {
        clearTimeout(_saveTimer);
        _saveTimer = null;
    }
    if (_pendingData) {
        try {
            atomicWriteFileSync(DATA_PATH, JSON.stringify(_pendingData));
            console.log('[DB] 💾 تم حفظ التغييرات المعلّقة قبل الإغلاق');
        } catch (e) {
            console.error('[DB] فشل الحفظ الفوري قبل الإغلاق:', e.message);
        }
        _pendingData = null;
    }
}

// ===== تطبيع الـ JID =====
// يرجع صيغة نظيفة بدون device suffix مثل :5
// يدعم كمان الحالة اللي يجي فيها participant ككائن {id/jid/lid} بدل نص مباشر (بعض إصدارات Baileys)
function normalizeJid(jid) {
    if (!jid) return jid;
    if (typeof jid === 'object') {
        jid = jid.jid || jid.id || jid.lid || '';
    }
    if (typeof jid !== 'string' || !jid) return jid || '';
    return jid.includes(':') ? jid.split(':')[0] + (jid.includes('@') ? '@' + jid.split('@')[1] : '') : jid;
}

// مقارنة JID مع دعم @lid و @s.whatsapp.net معاً
function jidMatches(storedJid, checkJid) {
    if (!storedJid || !checkJid) return false;
    const a = normalizeJid(storedJid);
    const b = normalizeJid(checkJid);
    if (!a || !b) return false;
    if (a === b) return true;
    // استخرج الرقم فقط
    const numA = a.split('@')[0];
    const numB = b.split('@')[0];
    if (!numA || !numB) return false;
    return numA === numB;
}

// ✅ تعيين أول مستخدم كنخبة
function setFirstUserAsElite(userJid) {
    const d = loadData();
    if (!d.eliteUsers || d.eliteUsers.length === 0) {
        d.eliteUsers = [userJid];
        saveData(d);
        console.log(`✅ تم تعيين ${userJid} كنخبة (أول مستخدم)`);
        return true;
    }
    return false;
}

// ===== المؤسس (أعلى رتبة - محصّن من كل شيء) =====
function getOwnerUsers() {
    return loadData().ownerUsers || [];
}

function addOwner(jid) {
    const d = loadData();
    if (!d.ownerUsers) d.ownerUsers = [];
    const normal = normalizeJid(jid);
    if (!d.ownerUsers.some(u => jidMatches(u, normal))) {
        d.ownerUsers.push(normal);
        saveData(d);
        return true;
    }
    return false;
}

function removeOwner(jid) {
    const d = loadData();
    if (!d.ownerUsers) d.ownerUsers = [];
    const normal = normalizeJid(jid);
    const before = d.ownerUsers.length;
    d.ownerUsers = d.ownerUsers.filter(u => !jidMatches(u, normal));
    saveData(d);
    return d.ownerUsers.length < before;
}

function isOwner(jid) {
    if (!jid) return false;
    const normal = normalizeJid(jid);
    return (loadData().ownerUsers || []).some(u => jidMatches(u, normal));
}

// ===== النخبة =====
function getEliteUsers() {
    return loadData().eliteUsers || [];
}

function addElite(jid) {
    const d = loadData();
    const normal = normalizeJid(jid);
    if (!d.eliteUsers.some(u => jidMatches(u, normal))) {
        d.eliteUsers.push(normal);
        saveData(d);
        return true;
    }
    return false;
}

function removeElite(jid) {
    const d = loadData();
    const normal = normalizeJid(jid);
    d.eliteUsers = d.eliteUsers.filter(u => !jidMatches(u, normal));
    saveData(d);
}

function isElite(jid) {
    if (!jid) return false;
    const normal = normalizeJid(jid);
    return (loadData().eliteUsers || []).some(u => jidMatches(u, normal));
}

// ===== الشتائم =====
function getBadwords() {
    return loadData().badwords || [];
}

function addBadword(word) {
    const d = loadData();
    if (!d.badwords.includes(word.toLowerCase())) {
        d.badwords.push(word.toLowerCase());
        saveData(d);
    }
}

function removeBadword(word) {
    const d = loadData();
    d.badwords = d.badwords.filter(w => w !== word.toLowerCase());
    saveData(d);
}

// ===== إعدادات مجموعة =====
function getGroupSetting(type, groupId) {
    const d = loadData();
    return d[type]?.[groupId] || null;
}

function setGroupSetting(type, groupId, value) {
    const d = loadData();
    if (!d[type]) d[type] = {};
    d[type][groupId] = value;
    saveData(d);
}

// ===== تشغيل/إيقاف البوت في مجموعة =====
function isBotEnabled(groupId) {
    const d = loadData();
    if (!d.disabledGroups) return true;
    return !d.disabledGroups[groupId];
}

function setBotEnabled(groupId, enabled) {
    const d = loadData();
    if (!d.disabledGroups) d.disabledGroups = {};
    if (enabled) {
        delete d.disabledGroups[groupId];
    } else {
        d.disabledGroups[groupId] = true;
    }
    saveData(d);
}

// ===== المتجاهلون =====
function getIgnoredUsers() {
    return loadData().ignoredUsers || [];
}

function addIgnoredUser(jid) {
    const d = loadData();
    if (!d.ignoredUsers) d.ignoredUsers = [];
    const normal = normalizeJid(jid);
    if (!d.ignoredUsers.some(u => jidMatches(u, normal))) {
        d.ignoredUsers.push(normal);
        saveData(d);
        return true;
    }
    return false;
}

function removeIgnoredUser(jid) {
    const d = loadData();
    if (!d.ignoredUsers) d.ignoredUsers = [];
    const normal = normalizeJid(jid);
    d.ignoredUsers = d.ignoredUsers.filter(u => !jidMatches(u, normal));
    saveData(d);
}

function isIgnored(jid) {
    if (!jid) return false;
    const normal = normalizeJid(jid);
    return (loadData().ignoredUsers || []).some(u => jidMatches(u, normal));
}

// ===== المؤبد (الحظر الدائم من كل المجموعات) =====
function getPermanentBanned() {
    return loadData().permanentBanned || [];
}

function addPermanentBan(jid, extraJid = null) {
    const d = loadData();
    if (!d.permanentBanned) d.permanentBanned = [];
    const normal = normalizeJid(jid);
    let added = false;

    // سجل الـ JID الأساسي
    if (!d.permanentBanned.some(u => jidMatches(u, normal))) {
        d.permanentBanned.push(normal);
        added = true;
    }

    // لو فيه JID ثاني (مثلاً @lid مع @s.whatsapp.net) سجله كمان
    if (extraJid) {
        const normalExtra = normalizeJid(extraJid);
        if (!d.permanentBanned.some(u => jidMatches(u, normalExtra))) {
            d.permanentBanned.push(normalExtra);
        }
    }

    if (added) saveData(d);
    return added;
}

function removePermanentBan(jid) {
    const d = loadData();
    if (!d.permanentBanned) d.permanentBanned = [];
    const normal = normalizeJid(jid);
    d.permanentBanned = d.permanentBanned.filter(u => !jidMatches(u, normal));
    saveData(d);
}

// الدالة الأهم - تدعم @lid و @s.whatsapp.net كليهم
function isPermanentBanned(jid) {
    if (!jid) return false;
    const normal = normalizeJid(jid);
    return (loadData().permanentBanned || []).some(u => jidMatches(u, normal));
}

// ===== المسموح لهم باستخدام .مؤبد (دون أن يكونوا نخبة) =====
function getMoabbedAllowedUsers() {
    return loadData().moabbedAllowedUsers || [];
}

function addMoabbedAllowed(jid) {
    const d = loadData();
    if (!d.moabbedAllowedUsers) d.moabbedAllowedUsers = [];
    const normal = normalizeJid(jid);
    if (!d.moabbedAllowedUsers.some(u => jidMatches(u, normal))) {
        d.moabbedAllowedUsers.push(normal);
        saveData(d);
        return true;
    }
    return false;
}

function removeMoabbedAllowed(jid) {
    const d = loadData();
    if (!d.moabbedAllowedUsers) d.moabbedAllowedUsers = [];
    const normal = normalizeJid(jid);
    d.moabbedAllowedUsers = d.moabbedAllowedUsers.filter(u => !jidMatches(u, normal));
    saveData(d);
    return true;
}

function isMoabbedAllowed(jid) {
    if (!jid) return false;
    const normal = normalizeJid(jid);
    return (loadData().moabbedAllowedUsers || []).some(u => jidMatches(u, normal));
}

// ===== ذاكرة سونا =====
function getSonaMemory(userNum) {
    const d = loadData();
    if (!d.sonaMemory) d.sonaMemory = {};
    return d.sonaMemory[userNum] || null;
}

function setSonaMemory(userNum, memoryObj) {
    const d = loadData();
    if (!d.sonaMemory) d.sonaMemory = {};
    d.sonaMemory[userNum] = memoryObj;
    saveData(d);
}

// جلب كامل الذاكرة للبحث
function getAllSonaMemories() {
    const d = loadData();
    return d.sonaMemory || {};
}

// ===== الكتم (حذف رسائل شخص تلقائياً في قروب معين) =====
// البنية: mutedUsers = { "chatId": ["jid1", "jid2", ...] }
function getMutedUsers(chatId) {
    const d = loadData();
    if (!d.mutedUsers) d.mutedUsers = {};
    return d.mutedUsers[chatId] || [];
}

function addMutedUser(chatId, jid) {
    const d = loadData();
    if (!d.mutedUsers) d.mutedUsers = {};
    if (!d.mutedUsers[chatId]) d.mutedUsers[chatId] = [];
    const normal = normalizeJid(jid);
    if (!d.mutedUsers[chatId].some(u => jidMatches(u, normal))) {
        d.mutedUsers[chatId].push(normal);
        saveData(d);
        return true;
    }
    return false;
}

function removeMutedUser(chatId, jid) {
    const d = loadData();
    if (!d.mutedUsers) d.mutedUsers = {};
    if (!d.mutedUsers[chatId]) return false;
    const normal = normalizeJid(jid);
    const before = d.mutedUsers[chatId].length;
    d.mutedUsers[chatId] = d.mutedUsers[chatId].filter(u => !jidMatches(u, normal));
    const removed = d.mutedUsers[chatId].length < before;
    saveData(d);
    return removed;
}

function isMuted(chatId, jid) {
    if (!chatId || !jid) return false;
    const d = loadData();
    if (!d.mutedUsers || !d.mutedUsers[chatId]) return false;
    const normal = normalizeJid(jid);
    return d.mutedUsers[chatId].some(u => jidMatches(u, normal));
}

module.exports = {
    loadData, saveData, flushPendingSave,
    normalizeJid, jidMatches,
    getOwnerUsers, addOwner, removeOwner, isOwner,
    getEliteUsers, addElite, removeElite, isElite, setFirstUserAsElite,
    getIgnoredUsers, addIgnoredUser, removeIgnoredUser, isIgnored,
    getBadwords, addBadword, removeBadword,
    getGroupSetting, setGroupSetting,
    isBotEnabled, setBotEnabled,
    getPermanentBanned, addPermanentBan, removePermanentBan, isPermanentBanned,
    getMoabbedAllowedUsers, addMoabbedAllowed, removeMoabbedAllowed, isMoabbedAllowed,
    getSonaMemory, setSonaMemory,
    getAllSonaMemories,
    getMutedUsers, addMutedUser, removeMutedUser, isMuted
};
