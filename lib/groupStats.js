/**
 * إحصائيات تفاعل القروب اليومية — لأمر *.احصائيات* بالمتجر.
 *
 * الفترة اليومية تبدأ الساعة 22:00 بتوقيت الجزائر (UTC+1 طول السنة —
 * الجزائر ما تطبّق توقيت صيفي) وتنتهي 22:00 اليوم اللي بعده.
 * كل قروب عنده فترته الخاصة، وتنصفر تلقائياً أول ما توصل رسالة/فعالية/نقطة
 * جديدة بعد ما تخلص الفترة الحالية.
 *
 * هيكل الملف:
 * {
 *   groups: {
 *     [chatId]: {
 *       periodStart,        // timestamp بداية الفترة الحالية (22:00 جزائر)
 *       messages,           // إجمالي عدد الرسائل بالفترة
 *       activities,         // عدد الفعاليات (الألعاب) اللي بدأت بالفترة
 *       points,             // إجمالي النقاط المكتسبة بالفترة (كل الأعضاء)
 *       users: { [jid]: messageCount }  // عدد رسائل كل عضو بالفترة
 *     }
 *   }
 * }
 */
const fs   = require('fs');
const path = require('path');
const { atomicWriteFileSync, atomicWriteFile } = require('./atomicWrite');

const STATS_PATH = path.join(__dirname, '../data/groupStats.json');
const DAY_MS = 24 * 60 * 60 * 1000;
const ALGERIA_OFFSET_MS = 60 * 60 * 1000; // الجزائر UTC+1 ثابت (بدون توقيت صيفي)

// ============================================================
// قراءة / كتابة (نفس نمط shopDb.js — كاش + حفظ مؤجل)
// ============================================================
let _cache     = null;
let _saveTimer = null;
let _pending   = null;

function load() {
    if (_cache) return _cache;
    try {
        if (!fs.existsSync(STATS_PATH)) {
            fs.mkdirSync(path.dirname(STATS_PATH), { recursive: true });
            _cache = { groups: {} };
            atomicWriteFileSync(STATS_PATH, JSON.stringify(_cache));
            return _cache;
        }
        _cache = JSON.parse(fs.readFileSync(STATS_PATH, 'utf8'));
        if (!_cache.groups) _cache.groups = {};
        return _cache;
    } catch (e) {
        console.error('[GROUP STATS] قراءة فاشلة:', e);
        return { groups: {} };
    }
}

function save(data) {
    _cache   = data;
    _pending = data;
    if (_saveTimer) return;
    _saveTimer = setTimeout(() => {
        const toWrite = _pending;
        _saveTimer = null;
        _pending   = null;
        // مضغوط (compact) بدون تنسيق — نفس سبب shopDb.js، ملف يُحفظ كثير
        atomicWriteFile(STATS_PATH, JSON.stringify(toWrite), e => {
            if (e) console.error('[GROUP STATS] حفظ فاشل:', e);
        });
    }, 300);
}

// 🚨 حفظ فوري (Sync) قبل أي خروج طارئ — نفس سبب flushPendingSave بباقي القواعد
function flushPendingSave() {
    if (_saveTimer) {
        clearTimeout(_saveTimer);
        _saveTimer = null;
    }
    if (_pending) {
        try {
            atomicWriteFileSync(STATS_PATH, JSON.stringify(_pending));
        } catch (e) {
            console.error('[GROUP STATS] فشل الحفظ الفوري قبل الإغلاق:', e.message);
        }
        _pending = null;
    }
}

// ============================================================
// حساب الفترة (22:00 جزائر → 22:00 اليوم اللي بعده)
// ============================================================
// يرجع timestamp لأقرب بداية فترة (22:00 بتوقيت الجزائر) قبل أو تساوي "now"
function periodStart(now = Date.now()) {
    const localNow = now + ALGERIA_OFFSET_MS; // نفس اللحظة لكن كأنها UTC عشان نقرأ الساعة المحلية بسهولة
    const ld = new Date(localNow);
    let start = Date.UTC(ld.getUTCFullYear(), ld.getUTCMonth(), ld.getUTCDate(), 22, 0, 0, 0);
    if (localNow < start) start -= DAY_MS; // لسا ما وصلنا 22:00 اليوم → الفترة بدأت أمس 22:00
    return start - ALGERIA_OFFSET_MS;
}

function _ensureGroup(d, chatId) {
    const ps = periodStart();
    let g = d.groups[chatId];
    if (!g || g.periodStart !== ps) {
        g = { periodStart: ps, messages: 0, activities: 0, points: 0, users: {} };
        d.groups[chatId] = g;
    }
    return g;
}

// ============================================================
// التسجيل
// ============================================================
// نتذكر آخر الرسائل اللي انحسبت (عشان ما تنحسب مرتين: مرة عند الإرسال ومرة عند الصدى)
const _countedIds = new Set();
function _alreadyCounted(msgId) {
    if (!msgId) return false;
    if (_countedIds.has(msgId)) return true;
    _countedIds.add(msgId);
    if (_countedIds.size > 2000) _countedIds.delete(_countedIds.values().next().value);
    return false;
}
function recordMessage(chatId, senderId, msgId) {
    if (!chatId || !senderId) return;
    if (_alreadyCounted(msgId)) return;
    const d = load();
    const g = _ensureGroup(d, chatId);
    g.messages++;
    g.users[senderId] = (g.users[senderId] || 0) + 1;
    save(d);
}

function recordActivity(chatId) {
    if (!chatId) return;
    const d = load();
    const g = _ensureGroup(d, chatId);
    g.activities++;
    save(d);
}

function recordPoints(chatId, amount) {
    if (!chatId || !Number.isFinite(amount) || amount <= 0) return;
    const d = load();
    const g = _ensureGroup(d, chatId);
    g.points += amount;
    save(d);
}

// ============================================================
// القراءة
// ============================================================
function getStats(chatId, threshold = 200) {
    const d = load();
    const g = _ensureGroup(d, chatId); // يصفّر تلقائياً لو الفترة السابقة خلصت
    const activeUsers = Object.entries(g.users)
        .filter(([, count]) => count > threshold)
        .sort((a, b) => b[1] - a[1]);
    return {
        periodStart : g.periodStart,
        periodEnd   : g.periodStart + DAY_MS,
        messages    : g.messages,
        activities  : g.activities,
        points      : g.points,
        threshold,
        activeUsers, // [[jid, messageCount], ...] مرتبة تنازلياً
    };
}

module.exports = { recordMessage, recordActivity, recordPoints, getStats, periodStart, flushPendingSave };
