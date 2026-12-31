/**
 * King Saqr Bot - النسخة المستقرة مع نظام مطور لطباعة سجلات الأخطاء (Logs) 🚀
 */

// ====== فلتر سجلات libsignal المزعجة (Closing session / SessionEntry...) ======
const _origConsoleLog = console.log;
const _origConsoleError = console.error;
const NOISE_PATTERNS = ['Closing session', 'SessionEntry', 'Closing all sessions', 'PreKeyBundle'];
// رسائل فك التشفير الفاشلة — غير مميتة، تحدث بعد إعادة التشغيل وتختفي تلقائياً
const DECRYPT_NOISE = ['failed to decrypt', 'transaction failed', 'SenderMessageKey', 'GroupCipher'];

function isNoise(args) {
    if (typeof args[0] === 'string') {
        return NOISE_PATTERNS.some(p => args[0].includes(p));
    }
    // فلترة كائنات pino JSON التي تحتوي رسائل فك التشفير الفاشلة
    if (args[0] && typeof args[0] === 'object' && args[0].msg) {
        return DECRYPT_NOISE.some(p => args[0].msg.includes(p));
    }
    return false;
}

console.log = (...args) => {
    if (isNoise(args)) return;
    _origConsoleLog(...args);
};
console.error = (...args) => {
    if (isNoise(args)) return;
    _origConsoleError(...args);
};

require('./settings')
const fs = require('fs')
const path = require('path')
const { Boom } = require('@hapi/boom')
const pino = require('pino')
const PhoneNumber = require('awesome-phonenumber')
const NodeCache = require("node-cache")
const readline = require('readline')

// ============================================================
// حماية من حلقة إعادة الاتصال المتكررة (reconnect loop) —
// كل محاولة فاشلة متتالية تزيد مدة الانتظار قبل المحاولة التالية،
// وتُصفَّر العدّاد بمجرد نجاح الاتصال. هذا يقلل خطر البند الناتج
// عن محاولات اتصال متكررة وسريعة يراقبها واتساب كسلوك بوت مشبوه.
// كل القيم أدناه تُقرأ حياً من وضع البوت (lib/botMode.js) — تغيير
// الوضع بـ *.وضع البوت* يطبَّق فوراً بدون إعادة تشغيل.
// ============================================================
const { getConfig: getBotModeConfig } = require('./lib/botMode');
// عدّاد محاولات مستقل لكل جلسة (الأساسية + أي أرقام مربوطة عبر .ربط)
const _reconnectAttemptsMap = {};

// 🔧 يتتبع الجلسة الأساسية الحالية بالذاكرة (سوكت + مجلد + رقم) — يُستخدم من
// أوامر .اصلاح (إعادة تشغيل يدوي) و.نقل_اساسي (تحويل يدوي) بالأسفل
let _currentPrimary = null;

function getReconnectDelay(sessionKey = 'primary') {
    const attempts = _reconnectAttemptsMap[sessionKey] || 0;
    const {
        RECONNECT_BASE_DELAY_MS, RECONNECT_MAX_DELAY_MS,
        CIRCUIT_BREAKER_THRESHOLD, CIRCUIT_BREAKER_COOLDOWN_MS,
    } = getBotModeConfig();
    // بعد عدد كبير من المحاولات الفاشلة المتتالية، الأرجح إن فيه تقييد فعلي
    // من واتساب على الرقم، فمواصلة المحاولة كل فترة قصيرة للأبد تزيد الطين بلة.
    // نوقف كلياً فترة أطول بكثير ثم نرجع نحاول من جديد.
    if (attempts >= CIRCUIT_BREAKER_THRESHOLD) {
        console.log(`⛔ [${sessionKey}] ${CIRCUIT_BREAKER_THRESHOLD} محاولات فاشلة متتالية — الأرجح إن فيه تقييد مؤقت من واتساب. إيقاف كامل ${CIRCUIT_BREAKER_COOLDOWN_MS / 60000} دقيقة قبل أي محاولة جديدة.`);
        _reconnectAttemptsMap[sessionKey] = 0; // نصفّر عشان بعد التبريد نبدأ سلم التأخير من جديد
        return CIRCUIT_BREAKER_COOLDOWN_MS;
    }
    const delayMs = Math.min(
        RECONNECT_BASE_DELAY_MS * Math.pow(2, attempts),
        RECONNECT_MAX_DELAY_MS
    );
    // jitter بسيط عشوائي عشان ما تكون كل المحاولات بنفس التوقيت بالضبط
    return delayMs + Math.random() * 1000;
}

const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    jidDecode,
    jidNormalizedUser,
    makeCacheableSignalKeyStore,
    delay
} = require("baileys")

// Lightweight store
const store = require('./lib/lightweight_store')
store.readFromFile()
setInterval(() => store.writeToFile(), 60000) // كانت 30 ثانية — رفعتها لـ 60 لتخفيف الحمل الدوري على سيرفر 1GB

// ⏱️ نقطة قطع الرسائل القديمة — لكل جلسة (الأساسية + كل رقم مربوط) نقطة خاصة بيها،
// تتحدث كل مرة تتصل فيها الجلسة (أول اتصال + كل إعادة اتصال بعد انقطاع). قبل كذا
// كانت نقطة واحدة تُحسب مرة وحدة عند إقلاع البرنامج فقط، فأي رسائل توصل وقت انقطاع
// مؤقت للنت وتترسّل لاحقاً كـ backlog بعد إعادة الاتصال كانت تمر الفحص وتتعالج
// وكأنها جديدة (لأن توقيتها أحدث من إقلاع البرنامج الأصلي، بس أقدم من لحظة إعادة الاتصال).
const _sessionCutoffMap = {};

// إعداد القراءة من الكونسول
const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
const question = (text) => new Promise((resolve) => rl.question(text, resolve))
// نتتبع إغلاق stdin يدوياً (بعض الاستضافات تقفله تلقائياً ولا نقدر نعيد فتحه)
let _rlClosed = false;
rl.on('close', () => { _rlClosed = true; });

// ====== تنظيف دوري (كل 30 دقيقة بدل ساعة — لأن عدد الجلسات المتزامنة صار يوصل 6:
//         الأساسية + حتى 5 أرقام مربوطة عبر .ربط، فحجم الرسائل المتراكمة بالكاش
//         المشترك يكبر أسرع، فنظفه على فترات أقصر) ======
setInterval(() => {
    try {
        console.log('🧹 بدأ تنظيف الكاش...');
        if (store && store.messages) store.messages = {};
        if (global.gc) global.gc();
    } catch (err) {}
}, 30 * 60 * 1000);

// ============================================================
// 🚨 حارس الذاكرة (Memory Watchdog) — يراقب استهلاك الرام كل دقيقة.
// لو قرب يتجاوز الحد المسموح باستضافة (300 ميغا)، يسوي إعادة تشغيل
// نظيفة للعملية نفسها (Node process) بدل ما ننتظر تنهار عشوائياً
// بمنتصف استخدام أحد المستخدمين (كراش مفاجئ = طلبات ضايعة + احتمال
// تلف ملفات الجلسة لو صار الكراش أثناء الكتابة). PM2/nodemon أو أي
// process manager بالاستضافة هو اللي يعيد تشغيل العملية فوراً بعد كذا.
// ============================================================
const MEMORY_LIMIT_MB = Number(process.env.MEMORY_LIMIT_MB) || 1000;
const MEMORY_WARN_RATIO = 0.85; // نحذر عند 255 ميغا (85%)
const MEMORY_RESTART_RATIO = 0.95; // نعيد التشغيل عند 285 ميغا (95%) — قبل ما نلمس السقف فعلياً
let _memoryRestartScheduled = false;

setInterval(() => {
    try {
        const usedMB = process.memoryUsage().rss / 1024 / 1024;
        if (usedMB > MEMORY_LIMIT_MB * MEMORY_RESTART_RATIO && !_memoryRestartScheduled) {
            _memoryRestartScheduled = true;
            _origConsoleError(`🚨 استهلاك الرام وصل ${usedMB.toFixed(0)}MB من ${MEMORY_LIMIT_MB}MB — إعادة تشغيل وقائية نظيفة الآن (يتطلب process manager مثل PM2 يعيد تشغيل العملية تلقائياً).`);
            // ⚠️ كان قبل يخرج مباشرة بدون حفظ التعديلات المعلّقة (300ms debounce)
            // بقواعد البيانات (مزرعة/متجر/إعدادات/إحصائيات) — وبما إن هذا المسار
            // هو الأكثر تكراراً على سيرفر ضيق الرام، كان هذا السبب الفعلي وراء
            // فقدان بيانات المزرعة المتكرر اللي صار يشتكي منه الأعضاء
            // نحفظ الحين، وبعدين نحفظ مرة ثانية يمين قبل الخروج الفعلي —
            // لأن خلال الـ2 ثانية مهلة ممكن يصير تعديل جديد (رسالة/عملية مزرعة)
            // بعد الحفظ الأول وقبل الخروج، فنضمن التقاطه هو كمان
            setTimeout(() => { flushAllPendingSaves(); process.exit(1); }, 2000);
        } else if (usedMB > MEMORY_LIMIT_MB * MEMORY_WARN_RATIO) {
            console.log(`⚠️ تحذير: استهلاك الرام ${usedMB.toFixed(0)}MB (اقترب من الحد ${MEMORY_LIMIT_MB}MB)`);
            if (global.gc) global.gc();
        }
    } catch (e) {}
}, 60 * 1000);

// ============================================================
// 🚨 حارس المعالج (CPU Watchdog) — نفس فكرة حارس الذاكرة فوق، بس للمعالج.
// نحسب نسبة استخدام CPU لهذي العملية بالذات (من نواة واحدة، متوافق مع حد
// الاستضافات اللي تعرض "25%" كحد أقصى مثل Katabump) كل دقيقة.
// ⚠️ خلافاً للرام: تجاوز بسيط أو مؤقت طبيعي جداً (تحويل صورة، ضغط كبير
// مؤقت). فقط لو ظل مرتفع جداً لعدة دقائق متتالية نعتبره على الأغلب حلقة
// عالقة (stuck loop)/تعليق فعلي بالكود، فنعيد تشغيل العملية — تحذير فقط
// بدون إعادة تشغيل لأي ارتفاع قصير.
// ============================================================
const CPU_WARN_PERCENT = 70;
const CPU_RESTART_PERCENT = 90;
const CPU_RESTART_CONSECUTIVE = 5; // 5 قراءات متتالية (~5 دقائق) فوق الحد قبل إعادة التشغيل
let _lastCpuUsage = process.cpuUsage();
let _lastCpuCheckAt = Date.now();
let _highCpuStreak = 0;
let _cpuRestartScheduled = false;

setInterval(() => {
    try {
        const now = Date.now();
        const elapsedMs = now - _lastCpuCheckAt;
        const usage = process.cpuUsage(_lastCpuUsage); // delta منذ آخر قراءة (µs)
        _lastCpuUsage = process.cpuUsage();
        _lastCpuCheckAt = now;

        const usedMs = (usage.user + usage.system) / 1000;
        const percent = elapsedMs > 0 ? (usedMs / elapsedMs) * 100 : 0;

        if (percent > CPU_RESTART_PERCENT) {
            _highCpuStreak++;
            if (_highCpuStreak >= CPU_RESTART_CONSECUTIVE && !_cpuRestartScheduled) {
                _cpuRestartScheduled = true;
                _origConsoleError(`🚨 استخدام المعالج فوق ${CPU_RESTART_PERCENT}% لمدة ${_highCpuStreak} دقايق متتالية — الأغلب حلقة عالقة بالكود، إعادة تشغيل وقائية الآن.`);
                setTimeout(() => { flushAllPendingSaves(); process.exit(1); }, 2000);
            } else {
                console.log(`⚠️ استخدام المعالج مرتفع جداً: ${percent.toFixed(0)}% (محاولة ${_highCpuStreak}/${CPU_RESTART_CONSECUTIVE} قبل إعادة تشغيل تلقائية)`);
            }
        } else {
            _highCpuStreak = 0; // أي قراءة طبيعية توقف العدّاد — نهتم فقط بارتفاع مستمر
            if (percent > CPU_WARN_PERCENT) {
                console.log(`⚠️ تحذير: استخدام المعالج ${percent.toFixed(0)}%`);
            }
        }
    } catch (e) {}
}, 60 * 1000);

// ====== تنظيف مجلدات الجلسات تلقائيًا (الأساسية + كل الأرقام المربوطة) ======
const { runFullCleanup } = require('./lib/sessionCleanup')
setInterval(async () => {
    try {
        const result = await runFullCleanup()
        console.log(`🧹 تنظيف الجلسات: حُذف ${result.session.deleted} ملف (شمل ${result.session.linkedFoldersCleaned || 0} رقم مربوط)، الباقي ${result.session.remaining}`)
    } catch (err) {}
}, 30 * 60 * 1000)

// استيراد الحماية الجديدة
const { botAdminProtection } = require('./lib/antiAdmin')

const settings = require('./settings')
const useMobile = process.argv.includes("--mobile")

const logger = pino({ level: 'silent', enabled: false })

// ============================================================
// 🧹 تنظيف سوكت قديم قبل فتح واحد جديد بنفس الجلسة —
// بدون هذا، كل إعادة اتصال (شي عادي جداً ويصير عشرات المرات باليوم)
// كانت تخلّي السوكت القديم "زومبي": تايمر keepAlive يضل شغال للأبد،
// كاش msgRetryCounterCache وتايمراته الداخلية تضل حية، ومستمعات
// الأحداث (messages.upsert وغيرها) تضل بالذاكرة معها. مع الوقت تتكوم
// عشرات السوكتات الميتة فوق بعض وتاكل الرام تدريجياً بلا توقف.
// ============================================================
function cleanupSocket(sock, label = '') {
    if (!sock) return;
    try { sock.ev.removeAllListeners(); } catch (e) {}
    try { sock.msgRetryCounterCache?.close?.(); } catch (e) {}
    try { sock.msgRetryCounterCache?.flushAll?.(); } catch (e) {}
    try { sock.ws?.close?.(); } catch (e) {}
    try { sock.end?.(new Error('session cycling')); } catch (e) {}
}

// 🟢 الحالة الحقيقية لكل رقم مربوط: تتحدث من أحداث الاتصال نفسها (مو من الملف المحفوظ)
const _liveState = {};
const _linkedSocksAll = {}; // كل سوكت ثانوي حتى اللي مازال ما اتصلش
let _primaryOpts = null;
function isNumberLive(number) {
    return !!number && _liveState[String(number)] === true;
}

async function createSession(sessionFolder, opts = {}) {
    const {
        isPrimary = false,
        phoneNumber = null,
        label = 'البوت',
        onPairingCode = null,
        onOpen = null,
        onError = null,
        onLoggedOut = null,
        onAbandoned = null,
    } = opts;
    if (opts.dead) return;
    if (!isPrimary && phoneNumber && !linkedSessionsDb.findByNumber(phoneNumber)) return;
    if (isPrimary) _primaryOpts = opts;
    const sessionKey = isPrimary ? 'primary' : `linked:${phoneNumber || sessionFolder}`;
    // نقطة قطع افتراضية فورية (قبل ما يفتح الاتصال فعلياً) — تُستبدل بنقطة أدق
    // بمجرد ما يفتح الاتصال (connection === 'open') بالأسفل
    _sessionCutoffMap[sessionKey] = Math.floor(Date.now() / 1000);
    // أول محاولة ربط لهذي الجلسة — تُحفظ بنفس opts وتنتقل معها بكل إعادة محاولة
    // (لأنها نفس الكائن opts يُعاد تمريره عند كل reconnect)
    if ((!isPrimary || opts.web) && !opts._linkAttemptStartedAt) opts._linkAttemptStartedAt = Date.now();
    const ABANDON_MS = 5 * 60 * 1000; // لو ما اكتملت أول عملية ربط خلال 5 دقايق، وقف المحاولة ولا تكرر للأبد
    let sock; // نعلنها هنا (مو جوا try) عشان تضل متاحة بالـ catch لتنظيفها لو صار خطأ بعد إنشائها

    try {
        // تأكد من وجود مجلد الجلسة قبل محاولة فتح creds.json
        if (!fs.existsSync(sessionFolder)) {
            fs.mkdirSync(sessionFolder, { recursive: true });
            console.log(`📁 [${label}] تم إنشاء مجلد جلسة جديد`);
        }

        let { version } = await fetchLatestBaileysVersion()
        const { state, saveCreds } = await useMultiFileAuthState(sessionFolder)
        // TTL + بدون clone: بدون TTL كانت مدخلات الكاش تعيش للأبد، وتتضاعف
        // مع كل جلسة إضافية (حتى 6 جلسات الآن: الأساسية + 5 أرقام مربوطة)
        const msgRetryCounterCache = new NodeCache({ stdTTL: 300, checkperiod: 320, useClones: false })

        sock = makeWASocket({
            version,
            logger: logger,
            printQRInTerminal: false,
            browser: ["Ubuntu", "Chrome", "20.0.04"],
            auth: {
                creds: state.creds,
                keys: makeCacheableSignalKeyStore(state.keys, logger),
            },
            markOnlineOnConnect: false,
            generateHighQualityLinkPreview: isPrimary, // معاينات الروابط عالية الجودة تستهلك ذاكرة إضافية — نفعّلها للجلسة الأساسية فقط
            syncFullHistory: false,
            getMessage: async (key) => {
                let jid = jidNormalizedUser(key.remoteJid)
                let msg = await store.loadMessage(jid, key.id)
                return msg?.message || undefined
            },
            msgRetryCounterCache,
            // بدونها كل رسالة في قروب تطلب بيانات القروب من واتساب من جديد (بطء)
            cachedGroupMetadata: (jid) => require('./lib/groupMetaCache').getCachedGroupMeta(sock, jid).catch(() => undefined),
            defaultQueryTimeoutMs: 60000,
            connectTimeoutMs: 60000,
            keepAliveIntervalMs: 15000,
        })

        if (!isPrimary && phoneNumber) _linkedSocksAll[phoneNumber] = sock;
        sock.ev.on('creds.update', saveCreds)
        store.bind(sock.ev)

        // Pairing Code
        if (!sock.authState.creds.registered) {
            if (useMobile) throw new Error('Cannot use pairing code with mobile api')

            let numberToUse = phoneNumber;
            if (isPrimary && !numberToUse) {
                // أولوية للرقم المحفوظ بـ settings.js أو متغير البيئة BOT_NUMBER —
                // هذا يتجنب الاعتماد على إدخال تفاعلي بالترمنال، لأن بعض
                // الاستضافات (مثل Katabump) تقفل stdin تلقائياً ولا تضمن بقاء
                // الكونسول متصل، فأي سؤال عبر readline بعدها يفشل بشكل دائم.
                const { botNumber } = require('./settings');
                numberToUse = (process.env.BOT_NUMBER || botNumber || '').replace(/[^0-9]/g, '');

                if (!numberToUse) {
                    if (_rlClosed) {
                        console.log('❌ ما فيه رقم محفوظ بإعدادات البوت (settings.js → botNumber)، والكونسول التفاعلي مقفول (شائع بأغلب الاستضافات الجاهزة).');
                        console.log('📌 الحل: افتح ملف settings.js وحط رقم البوت بحقل botNumber (بدون + وبدون مسافات) ثم أعد التشغيل.');
                        const e = new Error('لا يمكن طلب رقم الهاتف تفاعلياً — الكونسول مقفول ولا يوجد رقم محفوظ بالإعدادات.');
                        e.code = 'NO_PAIRING_NUMBER';
                        throw e;
                    }
                    numberToUse = await question('\n📞 الرجاء إدخال رقم هاتف البوت مع رمز الدولة:\n> ')
                    numberToUse = numberToUse.replace(/[^0-9]/g, '')
                }

                if (!numberToUse || numberToUse.length < 10) {
                    console.log('❌ رقم غير صحيح.')
                    process.exit(1)
                }
            }

            if (numberToUse) {
                console.log(`⏳ [${label}] جاري طلب رمز الربط للرقم: ${numberToUse}...`)

                setTimeout(async () => {
                    try {
                        let code = await sock.requestPairingCode(numberToUse)
                        code = code?.match(/.{1,4}/g)?.join("-") || code
                        console.log(`\n🔑 [${label}] رمز الربط: ${code}\n`)
                        if (onPairingCode) onPairingCode(code)
                    } catch (error) {
                        console.log(`❌ [${label}] فشل في الحصول على الرمز.`)
                        if (onError) onError(error)
                    }
                }, 3000)
            }
        }

        // Messages
        require('./lib/ownerJoin').attach(sock); // 🔑 قبول دخول المؤسس تلقائياً
        require('./lib/joinLog').attach(sock); // 📥 تسجيل دخول الأعضاء بالقروب ومركز العمليات
        sock.ev.on('messages.upsert', async chatUpdate => {
            try {
                const mek = chatUpdate.messages[0]
                // 🛠️ التعديل: السماح بمرور الرسائل التي تحتوي على رسالة نظام/قبول (messageStubType)
                if (!mek.message && !mek.messageStubType) return

                const messageTimestamp = mek.messageTimestamp?.low || mek.messageTimestamp || 0;
                if (messageTimestamp < (_sessionCutoffMap[sessionKey] || 0)) return;

                if (mek.message) {
                    mek.message = (Object.keys(mek.message)[0] === 'ephemeralMessage') ? mek.message.ephemeralMessage.message : mek.message
                }

                if (mek.key.id.startsWith('BAE5') && mek.key.id.length === 16) return

                if (sock?.msgRetryCounterCache) sock.msgRetryCounterCache.clear()

                const { handleMessages } = require('./main')
                // كل الأرقام تعالج الأوامر بنفس الطريقة (كل رقم في قروباته)
                await handleMessages(sock, chatUpdate, true)
            } catch (err) {
                _origConsoleError(`⚠️ [${label}] خطأ أثناء معالجة الرسالة القادمة:`, err);
            }
        })

        sock.decodeJid = (jid) => {
            if (!jid) return jid
            if (/:\d+@/gi.test(jid)) {
                let decode = jidDecode(jid) || {}
                return decode.user && decode.server && decode.user + '@' + decode.server || jid
            } else return jid
        }

        // Group Participant Update
        sock.ev.on('group-participants.update', async (update) => {
            try {
                await botAdminProtection(sock, update)
                const { handleGroupParticipantUpdate } = require('./main')
                await handleGroupParticipantUpdate(sock, update, true)
            } catch (err) {
                _origConsoleError(`⚠️ [${label}] خطأ في تحديثات المجموعات:`, err);
            }
        })

        // Connection handling
        sock.ev.on('connection.update', async (s) => {
            const { connection, lastDisconnect } = s

            if (connection === 'connecting') {
                console.log(`🔄 [${label}] جاري الاتصال...`)
            }

            if (connection == "open") {
                console.log(`✅ [${label}] تم اتصال البوت بنجاح!`)
                if (!isPrimary && phoneNumber) _liveState[String(phoneNumber)] = true;
                _reconnectAttemptsMap[sessionKey] = 0; // نصفّر العدّاد بعد نجاح الاتصال
                // نحدّث نقطة قطع الرسائل القديمة للحظة الاتصال الفعلية — يمنع معالجة
                // أي رسائل تراكمت (backlog) وقت الانقطاع وتوصل دفعة وحدة بعد إعادة الاتصال
                _sessionCutoffMap[sessionKey] = Math.floor(Date.now() / 1000);

                if (isPrimary) {
                    // نتتبع السوكت/المجلد/الرقم الحالي للجلسة الأساسية بالذاكرة —
                    // يحتاجه لاحقاً أمر .اصلاح (إعادة تشغيل الاتصال يدوياً لو تعلّق
                    // بدون تسجيل خروج فعلي) وأمر .نقل_اساسي (تحويل يدوي للأساسية)
                    _currentPrimary = { sock, folder: sessionFolder, number: phoneNumber || null, label };

                    // ================================================================
                    // ⚠️ تم حذف الفحص الدوري الشامل لكل القروبات (كان يستدعي
                    // groupFetchAllParticipating + ترقيات جماعية كل 5 دقائق) —
                    // هذا النمط (رفع إشراف تلقائي جماعي ومجدوَل) من أكثر الأنماط
                    // التي تكشفها أنظمة واتساب لمكافحة الإساءة وتسبب حظر الرقم.
                    // الحماية الآن تعتمد فقط على رد الفعل الفوري عند محاولة سحب
                    // إشراف المؤسس فعلياً (موجودة في main.js عند حدث group-participants.update)
                    // وهي أخف بكثير على الأداء والذاكرة لأنها لا تُفعَّل إلا عند حدث حقيقي.
                    // ================================================================
                    // 🛒 استرجاع مؤقتات المتجر
                    // ================================================================
                    try {
                        const { rehydrateShopTimers, startShopExpirySweep, startPermissionReminderSweep } = require('./commands/shop');
                        rehydrateShopTimers(sock);
                        startShopExpirySweep(sock);
                        startPermissionReminderSweep(sock);
                    } catch (e) {
                        console.log('[Shop] تعذر استرجاع مؤقتات المتجر:', e.message);
                    }

                    // استئناف أي أرقام كانت مربوطة سابقاً (نسخ ثانية من البوت)
                    try { resumeLinkedSessions(); } catch (e) {
                        console.log('[LinkedSessions] تعذر استئناف الجلسات المربوطة:', e.message);
                    }
                }

                if (onOpen) {
                    try { await onOpen(sock); } catch (e) {}
                }
            }

            if (connection === 'close') {
                // ⬇️ الرقم صار منفصل الحين: نشيله من الحالة الحية والسوكتات النشطة
                if (phoneNumber) {
                    _liveState[String(phoneNumber)] = false;
                    if (activeLinkedSocks[phoneNumber] === sock) delete activeLinkedSocks[phoneNumber];
                }
                const reason = new Boom(lastDisconnect?.error)?.output?.statusCode
                _origConsoleError(`📡 [${label}] تم إغلاق الاتصال. السبب (StatusCode): ${reason}`);

                const shouldReconnect = reason !== DisconnectReason.loggedOut
                // جلسة أرقام مربوطة لسا ما اكتمل ربطها (creds.registered = false) وتجاوزت
                // مهلة الاستسلام؟ نوقف المحاولة نهائياً بدل التكرار للأبد بلا فايدة.
                const neverRegistered = (!isPrimary || opts.web) && !sock.authState?.creds?.registered;
                const abandoned = neverRegistered && opts._linkAttemptStartedAt && (Date.now() - opts._linkAttemptStartedAt > ABANDON_MS);

                if (abandoned) {
                    console.log(`⛔ [${label}] ما تم إدخال رمز الاقتران خلال ${ABANDON_MS / 60000} دقايق — إلغاء المحاولة.`);
                    if (onAbandoned) { try { onAbandoned(); } catch (e) {} }
                } else if (shouldReconnect) {
                    _reconnectAttemptsMap[sessionKey] = (_reconnectAttemptsMap[sessionKey] || 0) + 1;
                    const waitMs = getReconnectDelay(sessionKey);
                    console.log(`🔄 [${label}] إعادة الاتصال خلال ${Math.round(waitMs / 1000)} ثانية... (محاولة رقم ${_reconnectAttemptsMap[sessionKey]})`)
                    cleanupSocket(sock, label); // ننظف السوكت القديم قبل ما نفتح واحد جديد — يمنع تراكم السوكتات الميتة بالرام
                    await delay(waitMs)
                    createSession(sessionFolder, opts)
                } else {
                    console.log(`❌ [${label}] تم تسجيل الخروج الفعلي (Logged Out). الجلسة تالفة أو تم إنهاؤها من الهاتف.`);
                    // 🧹 رقم مربوط خرج فعلياً (401): نشيله من القائمة والحد ونحذف جلسته.
                    // ما يصير هذا إلا على تسجيل خروج حقيقي، مو على انقطاع مؤقت.
                    if (!isPrimary && phoneNumber) {
                        try {
                            linkedSessionsDb.removeLinkedSession(phoneNumber);
                            if (sessionFolder && fs.existsSync(sessionFolder)) {
                                fs.rmSync(sessionFolder, { recursive: true, force: true });
                            }
                            _liveState[String(phoneNumber)] = false;
                            console.log(`🧹 [${label}] الرقم ${phoneNumber} خرج فعلياً، تم حذف جلسته وإزالته من الأرقام المربوطة.`);
                        } catch (e) {
                            console.log(`⚠️ [${label}] تعذر تنظيف جلسة ${phoneNumber}:`, e.message);
                        }
                    }
                    if (onLoggedOut) { try { onLoggedOut(); } catch (e) {} }
                }
            }
        })

        return sock
    } catch (error) {
        _origConsoleError(`❌ [${label}] خطأ فادح في دالة createSession:`, error);
        if (error.code === 'NO_PAIRING_NUMBER') {
            _origConsoleError(`⛔ [${label}] إيقاف محاولات إعادة الاتصال — لازم تحط رقم البوت بـ settings.js (botNumber) ثم تعيد تشغيل البوت يدوياً.`);
            return; // لا فايدة من إعادة المحاولة تلقائياً، الخطأ ما يتصلح إلا بتدخل يدوي
        }
        cleanupSocket(sock, label); // ننظف أي سوكت جزئي تكوّن قبل الخطأ
        _reconnectAttemptsMap[sessionKey] = (_reconnectAttemptsMap[sessionKey] || 0) + 1;
        const waitMs = getReconnectDelay(sessionKey);
        console.log(`🔄 [${label}] إعادة المحاولة خلال ${Math.round(waitMs / 1000)} ثانية... (محاولة رقم ${_reconnectAttemptsMap[sessionKey]})`)
        await delay(waitMs)
        return createSession(sessionFolder, opts)
    }
}

function _primaryFolder() {
    const o = linkedSessionsDb.getPrimaryOverride();
    const folder = o?.folder || './session';
    // مجلد ولا تابع لرقم ثانوي ما يتحسبش أساسي (يمنع سوكتين على نفس الجلسة)
    if (linkedSessionsDb.listLinkedSessions().some(x => path.resolve(x.folder) === path.resolve(folder))) return null;
    try {
        if (JSON.parse(fs.readFileSync(path.join(folder, 'creds.json'), 'utf8')).registered) return { folder, number: o?.number || null };
    } catch (e) {}
    return null;
}

async function startBot() {
    require('./lib/linkWeb').start({ link: webLink, list: webList, unlink: webUnlink, setPrimary: webSetPrimary });
    resumeLinkedSessions();
    const p = _primaryFolder();
    if (!p) return console.log('⏳ ما فيه رقم مربوط. أول رقم يتربط من صفحة الربط يكون الأساسي.');
    return createSession(p.folder, {
        isPrimary: true, phoneNumber: p.number, label: 'البوت الأساسي',
        onLoggedOut: () => _handlePrimaryLoggedOut(p.number),
    });
}

let _primaryPending = null;

function linkPrimary(number) {
    _opsNotifiedLinks.delete(number);
    if (_primaryPending) throw new Error('فيه ربط للرقم الأساسي قيد الانتظار، استنى شوية.');
    _primaryPending = number;
    const folder = path.join('.', 'sessions', number);
    fs.rmSync(folder, { recursive: true, force: true });
    linkedSessionsDb.setPrimaryOverride(folder, number);
    return new Promise((resolve, reject) => {
        let sockPromise, done = false;
        const fail = (e) => {
            if (done) return;
            done = true; clearTimeout(timer); _primaryPending = null;
            if (_primaryOpts) _primaryOpts.dead = true;
            sockPromise.then(s => cleanupSocket(s));
            reject(e);
        };
        const timer = setTimeout(() => fail(new Error('ما خرجش الرمز، عاود.')), 25000);
        sockPromise = createSession(folder, {
            isPrimary: true, web: true, phoneNumber: number, label: 'البوت الأساسي',
            onPairingCode: (code) => { if (!done) { done = true; clearTimeout(timer); resolve(code); } },
            onError: fail,
            onOpen: async (sock) => { _primaryPending = null; await _notifyLinkedToOps(number, sock); },
            onAbandoned: () => { _primaryPending = null; linkedSessionsDb.clearPrimaryOverride(); },
            onLoggedOut: () => _handlePrimaryLoggedOut(number),
        });
    });
}

// يرسل لمركز العمليات: الرقم (مع + ورمز الدولة) واتربط بأي وقت. مرة وحدة لكل عملية ربط.
const _opsNotifiedLinks = new Set();
async function _notifyLinkedToOps(phoneNumber, sock) {
    try {
        if (_opsNotifiedLinks.has(phoneNumber)) return;
        const logsGroupId = typeof global.getOpsGroupId === 'function' ? global.getOpsGroupId() : null;
        if (!logsGroupId) return;
        _opsNotifiedLinks.add(phoneNumber);
        const time = new Date().toLocaleString('ar-SA', {
            timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit'
        });
        const text = `🔗 *رقم جديد اتربط*\n📱 الرقم: +${String(phoneNumber).replace(/\D/g, '')}\n⏰ الوقت: ${time}`;
        await require('./lib/opsLogs').sendToOps({ logsGroupId, content: { text }, preferredSock: sock });
    } catch (e) { /* ignore */ }
}

async function webLink(number) {
    const wait = linkedSessionsDb.getLinkCooldownRemaining();
    if (wait) throw new Error(`استنى ${Math.ceil(wait / 1000)} ثانية وعاود.`);
    if (!_primaryFolder()) return linkPrimary(number);
    if (webList().some(x => x.number === number)) throw new Error('هذا الرقم مربوط من قبل.');
    return linkNewNumber(number);
}

function _numberOf(folder) {
    try { return JSON.parse(fs.readFileSync(path.join(folder, 'creds.json'), 'utf8')).me.id.split(/[:@]/)[0]; } catch (e) { return null; }
}

function _primaryNumber() {
    const p = _primaryFolder();
    return _primaryPending || (p && (p.number || _numberOf(p.folder))) || null;
}

function webList() {
    const list = [];
    const main = _primaryNumber();
    if (main) list.push({ number: main, role: 'مربوط', live: !_primaryPending && !!_currentPrimary?.sock?.ws?.isOpen });
    for (const x of linkedSessionsDb.listLinkedSessions()) {
        list.push({ number: x.number, role: 'ثانوي', live: isNumberLive(x.number) && !!activeLinkedSocks[x.number] });
    }
    return list;
}

async function _logoutSock(sock) {
    if (!sock) return;
    try { await Promise.race([sock.logout(), delay(8000)]); } catch (e) {}
    cleanupSocket(sock);
}

async function webUnlink(number) {
    if (number && number === _primaryNumber()) {
        const folder = _primaryFolder()?.folder;
        if (_primaryOpts) _primaryOpts.dead = true;
        await _logoutSock(_currentPrimary?.sock);
        if (folder) fs.rmSync(folder, { recursive: true, force: true });
        linkedSessionsDb.clearPrimaryOverride();
        _currentPrimary = null;
        _primaryPending = null;
        return 'تفك الرقم الأساسي. اختار أساسي جديد من القائمة.';
    }
    const entry = linkedSessionsDb.findByNumber(number);
    if (!entry) throw new Error('هذا الرقم مو مربوط.');
    linkedSessionsDb.removeLinkedSession(number); // أولاً، باش ما يعاودش يتصل
    await _logoutSock(_linkedSocksAll[number]);
    delete _linkedSocksAll[number];
    delete activeLinkedSocks[number];
    _liveState[number] = false;
    fs.rmSync(entry.folder, { recursive: true, force: true });
    return 'تفك الرقم.';
}

// نبدلو الأدوار على القرص ومن بعد نعاودو نشعلو (index.js يرجع البوت وحدو)
async function webSetPrimary(number) {
    const entry = linkedSessionsDb.findByNumber(number);
    if (!entry || !activeLinkedSocks[number]) throw new Error('الرقم لازم يكون مربوط ومتصل.');
    if (_primaryPending) throw new Error('فيه ربط للأساسي قيد الانتظار، استنى شوية.');
    const old = _primaryFolder();
    const oldNumber = _primaryNumber();
    linkedSessionsDb.swapPrimary(number, entry.folder, old && oldNumber ? { number: oldNumber, folder: old.folder } : null);
    setTimeout(() => { flushAllPendingSaves(); process.exit(0); }, 1500);
    return 'تبدل الأساسي. البوت راه يعاود يشعل، استنى شوية وحدث الصفحة.';
}

const linkedSessionsDb = require('./lib/linkedSessions');
const activeLinkedSocks = {}; // number → sock (بالذاكرة فقط، للعرض/الإدارة)

let _failoverInProgress = false;

function _handlePrimaryLoggedOut(failedNumber) {
    const folder = linkedSessionsDb.getPrimaryOverride()?.folder || './session';
    fs.rmSync(folder, { recursive: true, force: true });
    linkedSessionsDb.clearPrimaryOverride();
    _currentPrimary = null;
    _primaryPending = null;
    _origConsoleError(`🚨 الرقم الأساسي ${failedNumber || ''} سجّل خروج. أول رقم يتربط من صفحة الربط يولي الأساسي.`);
}

async function repairPrimary() {
    if (_failoverInProgress) return { ok: false, reason: 'busy' };
    if (!_currentPrimary || !_currentPrimary.sock) return { ok: false, reason: 'no_primary' };
    _failoverInProgress = true;
    try {
        const { folder, number, label } = _currentPrimary;
        console.log(`🔧 إصلاح يدوي: إعادة تشغيل اتصال الرقم الأساسي${number ? ` (${number})` : ''}...`);
        cleanupSocket(_currentPrimary.sock, 'إصلاح يدوي للرقم الأساسي');
        await createSession(folder, {
            isPrimary: true,
            phoneNumber: number,
            label: label || 'البوت الأساسي',
            onLoggedOut: () => _handlePrimaryLoggedOut(number),
        });
        return { ok: true };
    } catch (e) {
        console.log('❌ فشلت عملية الإصلاح اليدوي للرقم الأساسي:', e.message);
        return { ok: false, reason: 'error', error: e.message };
    } finally {
        _failoverInProgress = false;
    }
}

// يرجع سوكت الرقم الأساسي الحالي (أو null لو لسا ما اتصل) — يُستخدم عشان
// أي إشعار لازم يوصل *مركز العمليات* يرسل دايماً عن طريق الأساسي تحديداً،
// حتى لو الحدث نفسه صار باكتشاف رقم ثانوي مو عضو بقروب مركز العمليات
// (إرسال من رقم مو عضو بالقروب المستهدف يفشل بصمت)
function getPrimarySock() {
    return _currentPrimary?.sock || null;
}

// كل الجلسات المتصلة حالياً (الأساسي + المربوطة) — للإجراءات اللي لازم توصل كل الأرقام
// (كنس المؤبد من كل القروبات، والإرسال لمركز العمليات من رقم عضو بالقروب)
function getAllSocks() {
    const list = [];
    if (_currentPrimary?.sock) list.push(_currentPrimary.sock);
    for (const s of Object.values(activeLinkedSocks)) if (s && !list.includes(s)) list.push(s);
    return list;
}

// ============================================================
// 🔧 إصلاح يدوي لرقم ثانوي مربوط (أمر .اصلاح_ثانوي <رقم>) —
// نفس فكرة repairPrimary بالأعلى، بس لرقم ثانوي معين: أحياناً يتعلّق
// اتصال رقم مربوط (يبقى "مفتوح" ظاهرياً بدون تسجيل خروج حقيقي) فيتوقف
// عن معالجة الرسائل، بدون ما يأثر على الرقم الأساسي أو باقي الأرقام
// المربوطة (كل واحد سوكت مستقل). هذي الدالة تسوي دورة تنظيف + إعادة
// فتح للسوكت بنفس الرقم، بدون فك الربط أو حذف جلسة المصادقة.
// ============================================================
async function repairLinked(number) {
    if (_failoverInProgress) return { ok: false, reason: 'busy' };
    const session = linkedSessionsDb.findByNumber(number);
    if (!session) return { ok: false, reason: 'not_linked' };

    const oldSock = activeLinkedSocks[number];
    if (!oldSock) return { ok: false, reason: 'not_connected' };

    _failoverInProgress = true;
    try {
        console.log(`🔧 إصلاح يدوي: إعادة تشغيل اتصال الرقم الثانوي (${number})...`);
        cleanupSocket(oldSock, `إصلاح يدوي للرقم الثانوي ${number}`);
        delete activeLinkedSocks[number];

        await createSession(session.folder, {
            isPrimary: false,
            phoneNumber: number,
            label: `رقم ${number}`,
            onOpen: async (sock) => {
                activeLinkedSocks[number] = sock;
                linkedSessionsDb.updateSessionStatus(number, 'connected');
            },
            onLoggedOut: () => {
                linkedSessionsDb.updateSessionStatus(number, 'logged_out');
                delete activeLinkedSocks[number];
            },
        });
        return { ok: true };
    } catch (e) {
        console.log(`❌ فشلت عملية الإصلاح اليدوي للرقم الثانوي ${number}:`, e.message);
        return { ok: false, reason: 'error', error: e.message };
    } finally {
        _failoverInProgress = false;
    }
}

async function linkNewNumber(phoneNumber, notifyChatId, notifySock) {
    if (linkedSessionsDb.findByNumber(phoneNumber)) {
        throw new Error('هذا الرقم مربوط بالفعل بالبوت.');
    }
    if (!linkedSessionsDb.canLinkMore()) {
        throw new Error(`وصلت للحد الأقصى (${linkedSessionsDb.MAX_LINKED} أرقام مربوطة). افصل رقم من واتساب أولاً.`);
    }

    const sessionFolder = path.join('.', 'sessions', phoneNumber);
    linkedSessionsDb.addLinkedSession(phoneNumber, sessionFolder);
    _opsNotifiedLinks.delete(phoneNumber);

    return new Promise((resolve, reject) => {
        let settled = false;

        const safetyTimer = setTimeout(() => {
            if (!settled) {
                settled = true;
                linkedSessionsDb.removeLinkedSession(phoneNumber);
                reject(new Error('انتهت المهلة قبل الحصول على رمز الاقتران — حاول مرة ثانية.'));
            }
        }, 25000);

        createSession(sessionFolder, {
            isPrimary: false,
            phoneNumber,
            label: `رقم ${phoneNumber}`,
            onPairingCode: (code) => {
                if (!settled) {
                    settled = true;
                    clearTimeout(safetyTimer);
                    resolve(code);
                }
            },
            onOpen: async (sock) => {
                activeLinkedSocks[phoneNumber] = sock;
                linkedSessionsDb.updateSessionStatus(phoneNumber, 'connected');
                await _notifyLinkedToOps(phoneNumber, sock);
                if (notifySock && notifyChatId) {
                    try {
                        const { safeSend } = require('./lib/safeSend');
                        await safeSend(notifySock, notifyChatId, {
                            text: `✅ الرقم *${phoneNumber}* اتربط بنجاح وصار يشتغل كنسخة ثانية كاملة من البوت! 🎉`
                        });
                    } catch (e) {}
                }
            },
            onError: (error) => {
                if (!settled) {
                    settled = true;
                    clearTimeout(safetyTimer);
                    linkedSessionsDb.removeLinkedSession(phoneNumber);
                    reject(error);
                }
            },
            onLoggedOut: () => {
                linkedSessionsDb.updateSessionStatus(phoneNumber, 'logged_out');
                delete activeLinkedSocks[phoneNumber];
            },
            onAbandoned: () => {
                linkedSessionsDb.removeLinkedSession(phoneNumber);
                try { fs.rmSync(sessionFolder, { recursive: true, force: true }); } catch (e) {}
                delete activeLinkedSocks[phoneNumber];
            },
        }).catch(err => {
            if (!settled) {
                settled = true;
                clearTimeout(safetyTimer);
                linkedSessionsDb.removeLinkedSession(phoneNumber);
                reject(err);
            }
        });
    });
}

// عند إقلاع البوت الأساسي: أعد الاتصال تلقائياً بأي أرقام كانت مربوطة (ومسجّلة فعلاً) من قبل،
// حتى لا تحتاج إعادة ربط يدوي بعد كل إعادة تشغيل.
// كل رقم يتصل بفارق زمني عن الثاني (بدل كلهم بنفس اللحظة) — يخفف من ذروة استهلاك
// الرام وقت الإقلاع، وأخف بصمة على أنظمة واتساب من اتصال 6 جلسات دفعة وحدة من نفس الـIP.
const RESUME_STAGGER_MS = 20000; // 20 ثانية بين كل رقم والثاني

let _linkedSessionsResumed = false;
function resumeLinkedSessions() {
    // ⚠️ هذي الدالة كانت تُستدعى من كل مرة الأساسي يفتح اتصال (حتى بعد أي
    // إعادة اتصال عادية، مو بس أول تشغيل) — فكانت تفتح سوكيت *ثاني* لكل رقم
    // ثانوي حتى لو سوكيته القديم لسا حي وبيحاول يرجع يتصل بنفسه (كل جلسة
    // عندها منطق إعادة اتصال ذاتي أصلاً). سوكيتين على نفس ملف الجلسة بنفس
    // الوقت = واتساب يقطع واحد منهم (StatusCode 440 connectionReplaced) و
    // يخرب عدّادات تشفير Signal بينهم (MessageCounterError بعدها مباشرة).
    // الحل: ما تشتغل هذي الدالة إلا مرة وحدة بعمر العملية (أول اتصال فقط).
    if (_linkedSessionsResumed) return;
    _linkedSessionsResumed = true;

    const sessions = linkedSessionsDb.listLinkedSessions();
    let delayIndex = 0;
    for (const s of sessions) {
        if (s.status !== 'connected') continue;
        if (!fs.existsSync(path.join(s.folder, 'creds.json'))) continue;

        const waitMs = delayIndex * RESUME_STAGGER_MS;
        delayIndex++;
        setTimeout(() => {
            if (!linkedSessionsDb.findByNumber(s.number)) return;
            try {
                createSession(s.folder, {
                    isPrimary: false,
                    phoneNumber: s.number,
                    label: `رقم ${s.number}`,
                    onOpen: async (sock) => { activeLinkedSocks[s.number] = sock; },
                    onLoggedOut: () => {
                        linkedSessionsDb.updateSessionStatus(s.number, 'logged_out');
                        delete activeLinkedSocks[s.number];
                    },
                });
            } catch (e) {
                console.log(`⚠️ فشل استئناف الجلسة المربوطة ${s.number}:`, e.message);
            }
        }, waitMs);
    }
}

startBot().catch((err) => {
    _origConsoleError('❌ البوت فشل في الإقلاع الأساسي:', err);
    process.exit(1);
})

// ============================================================
// 🚨 حفظ فوري لكل قواعد البيانات المعلّقة (كاش + حفظ مؤجل 300ms) —
// يُستدعى قبل أي خروج للعملية (طارئ أو يدوي) عشان ما تروح آخر تعديلات
// النقاط/المشتريات/المزرعة/الإحصائيات لو صار الخروج بمنتصف الـ300ms
// قبل ما يوصل الحفظ المؤجل العادي لكل ملف
// ============================================================
function flushAllPendingSaves() {
    try { require('./lib/shopDb').flushPendingSave(); } catch (e) {}
    try { require('./lib/db').flushPendingSave(); } catch (e) {}
    try { require('./lib/groupStats').flushPendingSave(); } catch (e) {}
    try { require('./commands/farm').flushPendingSave(); } catch (e) {}
    try { require('./commands/kingdom').flushPendingSave(); } catch (e) {}
    try { require('./commands/factory').flushPendingSave(); } catch (e) {}
}

// ====== تفعيل طباعة الأخطاء غير الملتقطة بدلاً من كتمها ======
// ⚠️ قبل: كنا نطبع الخطأ بس ونكمّل تشغيل نفس العملية. مشكلة هذا إن
// uncaughtException معناها العملية دخلت بحالة غير معروفة/تالفة (حالة
// سوكتات، مؤقتات، مستمعي أحداث ممكن تكون انكسرت بمنتصف تنفيذها) — والعملية
// تفضل "حية" بالاسم بس فعلياً معلّقة (بالضبط النمط اللي شفناه: العملية
// شغّالة بالكونسول لكن CPU 0% وما ترد على شي). ولأن index.js فيه سوبرفايزر
// جاهز يعيد تشغيل bot.js تلقائياً كل ما طاحت العملية، الحل الصح إننا
// نخليها تطيح فعلياً (exit) بدل ما تعلّق — عشان السوبرفايزر ينظّفها ويرجعها
// بحالة سليمة من الصفر تلقائياً خلال ثواني.
process.on('uncaughtException', (err) => {
    _origConsoleError('💥 خطأ غير ملتقط (Uncaught Exception) — العملية بحالة غير آمنة، جاري الخروج ليعيد السوبرفايزر تشغيلها:', err.stack || err);
    flushAllPendingSaves(); // نحفظ فوراً (sync) قبل أي شي — لا نعتمد على الـ300ms العادية
    setTimeout(() => process.exit(1), 300); // مهلة صغيرة تضمن طباعة اللوق قبل الخروج
})

process.on('unhandledRejection', (reason, promise) => {
    // هذي أخف من uncaughtException (غالباً خطأ متوقع بأمر/طلب شبكة واحد فشل)
    // فنكتفي بتسجيلها بدون إنهاء العملية، تفادياً لإعادة تشغيل/قطع اتصال
    // متكرر بلا داعي على كل خطأ بسيط.
    _origConsoleError('💥 وعد مرفوض لم يتم معالجته (Unhandled Rejection):', reason);
})

// إيقاف يدوي (من لوحة الاستضافة عبر السوبرفايزر، أو ctrl+C محلياً) —
// بدون هذا المستمع، افتراضي Node.js يقفل العملية فوراً بدون ما يحفظ أي
// تعديل معلّق بالـ300ms الأخيرة
process.on('SIGTERM', () => { flushAllPendingSaves(); process.exit(0); });
process.on('SIGINT', () => { flushAllPendingSaves(); process.exit(0); });

module.exports = { startBot, createSession, linkNewNumber, linkedSessionsDb, activeLinkedSocks, repairPrimary, repairLinked, getPrimarySock, getAllSocks, isNumberLive };
