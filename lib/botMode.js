/**
 * أوضاع تشغيل البوت — سرعة / متوازن / حماية قصوى.
 *
 * الوضع يتحكم بكل الإعدادات اللي تؤثر على "سرعة الرد" مقابل "احتمالية
 * البند"، بمكان مركزي وحيد، بدل ما تكون أرقام مبعثرة بعدة ملفات.
 * تغيير الوضع يُطبَّق فوراً بدون إعادة تشغيل البوت (كل ملف يقرأ القيم
 * الحية من هنا وقت الحاجة، مو نسخة مجمّدة وقت التشغيل).
 *
 * القاعدة العامة: كل ما زادت السرعة (فواصل أقل بين الرسائل، محاولات
 * اتصال أسرع)، زاد احتمال إن واتساب يلاحظ نمط "بوت" ويقيّد الرقم.
 * والعكس صحيح — كل ما زادت الفواصل والتأخيرات، قلّ احتمال البند لكن
 * يصير رد البوت أبطأ.
 */
const fs   = require('fs');
const path = require('path');
const { atomicWriteFileSync } = require('./atomicWrite');

const MODE_PATH    = path.join(__dirname, '../data/botMode.json');
const VALID_MODES  = ['speed', 'balanced', 'protection'];
const DEFAULT_MODE = 'balanced';

const MODE_LABELS = {
    speed:      '⚡ أولوية السرعة',
    balanced:   '⚖️ الوضع المتوازن',
    protection: '🛡️ الحماية القصوى',
};

const MODE_DESCRIPTIONS = {
    speed:      'أسرع رد ممكن، لكن يرفع احتمالية ملاحظة واتساب لنمط البوت وزيادة خطر التقييد/البند.',
    balanced:   'توازن معقول بين سرعة الرد وتقليل خطر البند — الوضع الافتراضي المناسب لمعظم الحالات.',
    protection: 'أبطأ رد (تأخير مقصود + محاكاة كتابة بشرية)، لكن أقل احتمال ملاحظة واتساب واكتشافه كبوت.',
};

// ============================================================
// القيم الفعلية لكل وضع
// ============================================================
const CONFIGS = {
    // ⚡ أولوية السرعة — فواصل أقل، إعادة اتصال أسرع، تقبّل خطر بند أعلى
    speed: {
        MIN_GAP_MS               : 150,   // فاصل بين أي رسالتين (قروبات)
        PM_MIN_GAP_MS             : 400,   // فاصل بين ردود الخاص
        FLOOD_WINDOW_MS           : 5000,
        FLOOD_MAX_MSGS            : 20,
        FLOOD_PAUSE_MS            : 5000,
        SIMULATE_TYPING           : false, // بدون محاكاة كتابة (رد فوري)
        RECONNECT_BASE_DELAY_MS   : 2000,
        RECONNECT_MAX_DELAY_MS    : 60 * 1000,
        CIRCUIT_BREAKER_THRESHOLD : 10,
        CIRCUIT_BREAKER_COOLDOWN_MS: 15 * 60 * 1000,
        LINK_COOLDOWN_MS          : 10 * 1000,
    },
    // ⚖️ متوازن — الإعدادات الافتراضية الأصلية للبوت
    balanced: {
        MIN_GAP_MS               : 450,
        PM_MIN_GAP_MS             : 1500,
        FLOOD_WINDOW_MS           : 5000,
        FLOOD_MAX_MSGS            : 8,
        FLOOD_PAUSE_MS            : 10000,
        SIMULATE_TYPING           : false,
        RECONNECT_BASE_DELAY_MS   : 5000,
        RECONNECT_MAX_DELAY_MS    : 5 * 60 * 1000,
        CIRCUIT_BREAKER_THRESHOLD : 8,
        CIRCUIT_BREAKER_COOLDOWN_MS: 30 * 60 * 1000,
        LINK_COOLDOWN_MS          : 30 * 1000,
    },
    // 🛡️ حماية قصوى — أبطأ بوضوح، لكن أقرب لسلوك إنسان حقيقي
    protection: {
        MIN_GAP_MS               : 1200,
        PM_MIN_GAP_MS             : 3000,
        FLOOD_WINDOW_MS           : 8000,
        FLOOD_MAX_MSGS            : 4,
        FLOOD_PAUSE_MS            : 20000,
        SIMULATE_TYPING           : true,  // composing + تأخير قبل كل رسالة
        RECONNECT_BASE_DELAY_MS   : 10000,
        RECONNECT_MAX_DELAY_MS    : 10 * 60 * 1000,
        CIRCUIT_BREAKER_THRESHOLD : 5,
        CIRCUIT_BREAKER_COOLDOWN_MS: 60 * 60 * 1000,
        LINK_COOLDOWN_MS          : 90 * 1000,
    },
};

// ============================================================
// قراءة / كتابة
// ============================================================
let _cache = null;

function load() {
    if (_cache) return _cache;
    try {
        if (!fs.existsSync(MODE_PATH)) {
            fs.mkdirSync(path.dirname(MODE_PATH), { recursive: true });
            _cache = { mode: DEFAULT_MODE };
            atomicWriteFileSync(MODE_PATH, JSON.stringify(_cache, null, 2));
            return _cache;
        }
        _cache = JSON.parse(fs.readFileSync(MODE_PATH, 'utf8'));
        if (!VALID_MODES.includes(_cache.mode)) _cache.mode = DEFAULT_MODE;
        return _cache;
    } catch (e) {
        console.error('[BOT MODE] قراءة فاشلة، استخدام الوضع الافتراضي:', e.message);
        return { mode: DEFAULT_MODE };
    }
}

function getMode() {
    return load().mode;
}

function getModeLabel(mode = getMode()) {
    return MODE_LABELS[mode] || mode;
}

function getModeDescription(mode = getMode()) {
    return MODE_DESCRIPTIONS[mode] || '';
}

// يرجع كل القيم الحية للوضع الحالي — تُقرأ وقت الحاجة (مو نسخة مجمّدة)
function getConfig() {
    return CONFIGS[getMode()] || CONFIGS[DEFAULT_MODE];
}

function setMode(mode) {
    if (!VALID_MODES.includes(mode)) return false;
    _cache = { mode };
    atomicWriteFileSync(MODE_PATH, JSON.stringify(_cache, null, 2));
    return true;
}

module.exports = {
    getMode, setMode, getConfig, getModeLabel, getModeDescription,
    VALID_MODES, MODE_LABELS, MODE_DESCRIPTIONS,
};
