/**
 * نظام الإرسال الآمن مع إعادة المحاولة + حماية rate-limit (429)
 * كل الفواصل الزمنية تُقرأ حياً من وضع البوت الحالي (lib/botMode.js) —
 * تغيير الوضع بـ *.وضع البوت* يطبَّق فوراً بدون إعادة تشغيل.
 */
const { getConfig } = require('./botMode');

const MAX_RETRIES = 3;
const BASE_DELAY = 1500;

// ============================================================
// فاصل زمني إجباري بين أي رسالتين (بكل القروبات) — يمنع إرسال
// أكثر من رسالة بنفس الثانية مهما كان عدد القروبات
// ============================================================
let _lastSendAt = 0;
let _sendQueue = Promise.resolve();

function _throttleGap() {
    // نسلسل كل الطلبات على طابور واحد عشان الترتيب يكون صحيح
    // وما تصير حالة يمرّان الاثنين مع بعض قبل ما يحسبوا الوقت
    _sendQueue = _sendQueue.then(async () => {
        const now = Date.now();
        const wait = _lastSendAt + getConfig().MIN_GAP_MS - now;
        if (wait > 0) await new Promise(r => setTimeout(r, wait));
        _lastSendAt = Date.now();
    });
    return _sendQueue;
}

// ============================================================
// طابور خاص لردود الخاص (DM) — منفصل عن طابور القروبات
// لو شخصين راسلوا البوت بنفس اللحظة بالخاص، ما يردّ عليهم
// بنفس الثانية؛ كل رد ينتظر دوره + تأخير عشوائي يحاكي كتابة إنسان
// ============================================================
let _lastPmSendAt = 0;
let _pmQueue = Promise.resolve();

function isPrivateChat(chatId) {
    return typeof chatId === 'string' && !chatId.endsWith('@g.us');
}

function _throttlePm() {
    _pmQueue = _pmQueue.then(async () => {
        const now = Date.now();
        const gapWait = _lastPmSendAt + getConfig().PM_MIN_GAP_MS - now;
        if (gapWait > 0) await new Promise(r => setTimeout(r, gapWait));
        _lastPmSendAt = Date.now();
    });
    return _pmQueue;
}

// ============================================================
// محاكاة كتابة بشرية (composing) — تُفعَّل فقط بوضع "الحماية القصوى"
// بوت يرد فوري 100% من المحادثات كلها نمط سهل ملاحظته آلياً؛ تأخير
// قصير + مؤشر "يكتب..." قبل كل رسالة يقرّب سلوك البوت من إنسان حقيقي
// ============================================================
async function _simulateTyping(sock, chatId, content) {
    try {
        const textLen = (content?.text || content?.caption || '').length || 20;
        const typingMs = Math.min(4500, Math.max(600, textLen * 25)) + Math.random() * 400;
        await sock.sendPresenceUpdate('composing', chatId);
        await new Promise(r => setTimeout(r, typingMs));
        await sock.sendPresenceUpdate('paused', chatId);
    } catch (_) {
        // فشل مؤشر الكتابة مو مبرر لإيقاف إرسال الرسالة نفسها
    }
}

// ============================================================
// جدار حماية ضغط الرسائل (Flood Guard) — عالمي على كل القروبات
// لو البوت صار يرسل رسائل كثيرة بفترة قصيرة (بأي قروب)، نحذّر
// ونوقف الإرسال بكل القروبات مع بعض لمدة معينة لتقليل خطر البند
// ============================================================
const _floodState = { timestamps: [], cooldownUntil: 0, cooldownPromise: null };

async function _checkFlood(sock, chatId) {
    // ⚠️ تم تعطيل جدار حماية ضغط الرسائل بالكامل بناءً على طلب المستخدم —
    // لا تنبيه ولا توقف مؤقت، البوت يرسل بدون أي حد أقصى لعدد الرسائل.
    return;

    // eslint-disable-next-line no-unreachable
    const now = Date.now();
    const { FLOOD_WINDOW_MS, FLOOD_MAX_MSGS, FLOOD_PAUSE_MS } = getConfig();

    // لو بفترة تهدئة حالية، الكل ينتظر نفس الوعد لحد ما تخلص المدة
    if (_floodState.cooldownUntil > now) {
        if (_floodState.cooldownPromise) {
            await _floodState.cooldownPromise;
        } else {
            await new Promise(r => setTimeout(r, _floodState.cooldownUntil - now));
        }
        return;
    }

    _floodState.timestamps = _floodState.timestamps.filter(t => now - t < FLOOD_WINDOW_MS);
    _floodState.timestamps.push(now);

    if (_floodState.timestamps.length > FLOOD_MAX_MSGS) {
        _floodState.cooldownUntil = Date.now() + FLOOD_PAUSE_MS;
        _floodState.timestamps = [];

        _floodState.cooldownPromise = (async () => {
            try {
                await sock.sendMessage(chatId, {
                    text: `⚠️ *تنبيه ضغط رسائل!*\n⏸️ راح أتوقف عن الإرسال *${Math.round(FLOOD_PAUSE_MS / 1000)} ثانية* بكل القروبات عشان الأمور تهدى شوي، وبعدها أكمل عادي 🙏`
                });
            } catch (e) {
                console.error('[FloodGuard] فشل إرسال رسالة التحذير:', e.message);
            }
            await new Promise(r => setTimeout(r, FLOOD_PAUSE_MS));
            _floodState.cooldownPromise = null;
        })();

        await _floodState.cooldownPromise;
    }
}

async function safeSend(sock, chatId, content, options = {}) {
    // نفصل خيارات التحكم الخاصة بـ safeSend نفسها (retries/delay/silent/skipFloodGuard)
    // عن أي خيارات ثانية تخص Baileys فعلياً (زي quoted) ونمررها لـ sendMessage —
    // قبل كذا كانت تُهمل بصمت وأي رد فيه { quoted: message } يفقد الاقتباس فعلياً.
    const { retries = MAX_RETRIES, delay = BASE_DELAY, silent = false, skipFloodGuard = false, ...waOptions } = options;

    if (!skipFloodGuard) {
        await _checkFlood(sock, chatId);
    }

    for (let attempt = 1; attempt <= retries; attempt++) {
        try {
            await _throttleGap();
            if (isPrivateChat(chatId)) {
                await _throttlePm();
            }
            if (getConfig().SIMULATE_TYPING) {
                await _simulateTyping(sock, chatId, content);
            }
            const _sent = await sock.sendMessage(chatId, content, waOptions);
            // 📊 نحسب رسائل البوت (كل أرقامه) في إحصائيات القروب
            if (String(chatId).endsWith('@g.us')) {
                try {
                    const raw = String(sock.user?.id || '');
                    const me = raw.split(':')[0] + (raw.includes('@') ? '@' + raw.split('@')[1] : '');
                    require('./groupStats').recordMessage(chatId, me, _sent?.key?.id);
                } catch (e) { /* ignore */ }
            }
            return true;
        } catch (error) {
            const is429 = error.message?.includes('rate-overlimit')
                || error.data === 429
                || error.output?.statusCode === 429;

            if (is429) {
                const backoff = delay * attempt * 2;
                console.warn(`[SafeSend] ⚠️ Rate-limit (محاولة ${attempt}/${retries})، انتظار ${backoff}ms`);
                await new Promise(r => setTimeout(r, backoff));
            } else {
                if (!silent) console.error(`[SafeSend] ❌ فشل (محاولة ${attempt}/${retries}): ${error.message}`);
                if (attempt < retries) await new Promise(r => setTimeout(r, delay));
            }
        }
    }
    console.error(`[SafeSend] ❌ فشل نهائياً بعد ${retries} محاولات`);
    return false;
}

module.exports = { safeSend };

