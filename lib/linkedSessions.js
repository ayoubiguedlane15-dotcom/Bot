/**
 * تتبّع الأرقام المرتبطة كنسخ ثانية من البوت عبر أمر .ربط
 * كل رقم = جلسة Baileys مستقلة كاملة (مجلد مصادقة خاص بيها) تشتغل بنفس كود البوت.
 */
const fs = require('fs');
const path = require('path');
const { atomicWriteFileSync } = require('./atomicWrite');
const { getConfig: getBotModeConfig } = require('./botMode');

const DATA_PATH = path.join(__dirname, '..', 'data', 'linkedSessions.json');
const MAX_LINKED = 20;
// فاصل التهدئة بين محاولات ربط الأرقام يُقرأ حياً من وضع البوت الحالي

function _ensureDir() {
    const dir = path.dirname(DATA_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// الرقم "حي" إذا جلسته موجودة (creds.json)، أو لسا يتربط (pending) خلال 10 دقايق
function _isLive(se) {
    if (!se || !se.folder) return false;
    // رقم سجّل خروج فعلياً ما يتحسب ولا ينعرض
    if (se.status === 'logged_out') return false;
    if (fs.existsSync(path.join(se.folder, 'creds.json'))) return true;
    return se.status === 'pending' && (Date.now() - (se.linkedAt || 0)) < 10 * 60 * 1000;
}

function _load() {
    try {
        _ensureDir();
        if (!fs.existsSync(DATA_PATH)) return { sessions: [] };
        const raw = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
        if (!Array.isArray(raw.sessions)) return { sessions: [] };
        // 🧹 نحذف الأرقام اللي جلستها انحذفت (ما تنحسب بالحد ولا تنعرض)
        const before = raw.sessions.length;
        raw.sessions = raw.sessions.filter(_isLive);
        if (raw.sessions.length !== before) {
            try { _ensureDir(); atomicWriteFileSync(DATA_PATH, JSON.stringify(raw, null, 2)); } catch (e) { /* ignore */ }
        }
        return raw;
    } catch (e) {
        return { sessions: [] };
    }
}

function _save(data) {
    try {
        _ensureDir();
        atomicWriteFileSync(DATA_PATH, JSON.stringify(data, null, 2));
    } catch (e) {
        console.error('[LinkedSessions] فشل الحفظ:', e.message);
    }
}

function listLinkedSessions() {
    return _load().sessions;
}

function getLinkedCount() {
    return _load().sessions.length;
}

function canLinkMore() {
    return getLinkedCount() < MAX_LINKED;
}

function findByNumber(number) {
    return _load().sessions.find(s => s.number === number) || null;
}

// يضيف رقم جديد لقائمة التتبع (بحالة "pending" لحين ما يتم الربط فعلياً)
function addLinkedSession(number, folder) {
    const data = _load();
    if (data.sessions.some(s => s.number === number)) return false;
    if (data.sessions.length >= MAX_LINKED) return false;
    data.sessions.push({ number, folder, status: 'pending', linkedAt: Date.now() });
    data.lastLinkAttempt = Date.now(); // يبدأ فترة التهدئة فور محاولة الربط، مو بعد نجاحه بس
    _save(data);
    return true;
}

function canAttemptLinkNow() {
    const data = _load();
    if (!data.lastLinkAttempt) return true;
    return (Date.now() - data.lastLinkAttempt) >= getBotModeConfig().LINK_COOLDOWN_MS;
}

function getLinkCooldownRemaining() {
    const data = _load();
    if (!data.lastLinkAttempt) return 0;
    const remaining = getBotModeConfig().LINK_COOLDOWN_MS - (Date.now() - data.lastLinkAttempt);
    return Math.max(0, remaining);
}

function updateSessionStatus(number, status) {
    const data = _load();
    const s = data.sessions.find(s => s.number === number);
    if (s) {
        s.status = status;
        s.updatedAt = Date.now();
        _save(data);
    }
}

function removeLinkedSession(number) {
    const data = _load();
    const before = data.sessions.length;
    data.sessions = data.sessions.filter(s => s.number !== number);
    _save(data);
    return data.sessions.length < before;
}

// ============================================================
// 🔀 تتبّع "الرقم الأساسي الحالي" عند حدوث ترقية تلقائية (Failover)
// إذا تعطل الرقم الأساسي الأصلي، يترقّى أول رقم ثانوي متصل ليصير
// الأساسي الجديد، ونحفظ هذا التغيير هنا عشان لو البوت أعاد التشغيل
// يعرف يبدأ من الرقم الصحيح مباشرة بدل الرقم الأصلي المعطل.
// ============================================================
function getPrimaryOverride() {
    const data = _load();
    return data.primaryOverride || null;
}

function setPrimaryOverride(folder, number) {
    const data = _load();
    data.primaryOverride = { folder, number, promotedAt: Date.now() };
    _save(data);
}

function clearPrimaryOverride() {
    const data = _load();
    delete data.primaryOverride;
    _save(data);
}

// الرقم الثانوي يولي أساسي، والأساسي القديم يولي ثانوي
function swapPrimary(number, folder, old) {
    const data = _load();
    data.sessions = data.sessions.filter(s => s.number !== number && s.number !== old?.number);
    if (old) data.sessions.push({ ...old, status: 'connected', linkedAt: Date.now() });
    data.primaryOverride = { folder, number, promotedAt: Date.now() };
    _save(data);
}

module.exports = {
    swapPrimary,
    MAX_LINKED,
    listLinkedSessions,
    getLinkedCount,
    canLinkMore,
    findByNumber,
    addLinkedSession,
    updateSessionStatus,
    removeLinkedSession,
    canAttemptLinkNow,
    getLinkCooldownRemaining,
    getPrimaryOverride,
    setPrimaryOverride,
    clearPrimaryOverride,
};
