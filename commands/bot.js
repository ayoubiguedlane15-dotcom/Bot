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
// ============================================================
const RECONNECT_BASE_DELAY_MS = 5000;    // بداية الانتظار (5 ثواني)
const RECONNECT_MAX_DELAY_MS  = 5 * 60 * 1000; // أقصى انتظار (5 دقائق)
const CIRCUIT_BREAKER_THRESHOLD  = 8;          // بعد كم محاولة فاشلة متتالية نوقف مؤقتاً
const CIRCUIT_BREAKER_COOLDOWN_MS = 30 * 60 * 1000; // توقف كامل 30 دقيقة قبل أي محاولة جديدة
// عدّاد محاولات مستقل لكل جلسة (الأساسية + أي أرقام مربوطة عبر .ربط)
const _reconnectAttemptsMap = {};

// 🔧 يتتبع الجلسة الأساسية الحالية بالذاكرة (سوكت + مجلد + رقم) — يُستخدم من
// أوامر .اصلاح (إعادة تشغيل يدوي) و.نقل_اساسي (تحويل يدوي) بالأسفل
let _currentPrimary = null;

function getReconnectDelay(sessionKey = 'primary') {
    const attempts = _reconnectAttemptsMap[sessionKey] || 0;
    // بعد عدد كبير من المحاولات الفاشلة المتتالية، الأرجح إن فيه تقييد فعلي
    // من واتساب على الرقم، فمواصلة المحاولة كل 5 دقائق للأبد تزيد الطين بلة.
    // نوقف كلياً فترة أطول بكثير (30 دقيقة) ثم نرجع نحاول من جديد.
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
setInterval(() => store.writeToFile(), 30000)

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
const MEMORY_LIMIT_MB = 300;
const MEMORY_WARN_RATIO = 0.85; // نحذر عند 255 ميغا (85%)
const MEMORY_RESTART_RATIO = 0.95; // نعيد التشغيل عند 285 ميغا (95%) — قبل ما نلمس السقف فعلياً
let _memoryRestartScheduled = false;

setInterval(() => {
    try {
        const usedMB = process.memoryUsage().rss / 1024 / 1024;
        if (usedMB > MEMORY_LIMIT_MB * MEMORY_RESTART_RATIO && !_memoryRestartScheduled) {
            _memoryRestartScheduled = true;
            _origConsoleError(`🚨 استهلاك الرام وصل ${usedMB.toFixed(0)}MB من ${MEMORY_LIMIT_MB}MB — إعادة تشغيل وقائية نظيفة الآن (يتطلب process manager مثل PM2 يعيد تشغيل العملية تلقائياً).`);
            // نعطي مهلة بسيطة عشان أي كتابة ملفات جارية (store, creds) تكمل قبل الخروج
            setTimeout(() => process.exit(1), 2000);
        } else if (usedMB > MEMORY_LIMIT_MB * MEMORY_WARN_RATIO) {
            console.log(`⚠️ تحذير: استهلاك الرام ${usedMB.toFixed(0)}MB (اقترب من الحد ${MEMORY_LIMIT_MB}MB)`);
            if (global.gc) global.gc();
        }
    } catch (e) {}
}, 60 * 1000);

// ====== تنظيف مجلدات الجلسات تلقائيًا (الأساسية + كل الأرقام المربوطة) ======
const { runFullCleanup } = require('./lib/sessionCleanup')
setInterval(() => {
    try {
        const result = runFullCleanup()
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
    const sessionKey = isPrimary ? 'primary' : `linked:${phoneNumber || sessionFolder}`;
    // نقطة قطع افتراضية فورية (قبل ما يفتح الاتصال فعلياً) — تُستبدل بنقطة أدق
    // بمجرد ما يفتح الاتصال (connection === 'open') بالأسفل
    _sessionCutoffMap[sessionKey] = Math.floor(Date.now() / 1000);
    // أول محاولة ربط لهذي الجلسة — تُحفظ بنفس opts وتنتقل معها بكل إعادة محاولة
    // (لأنها نفس الكائن opts يُعاد تمريره عند كل reconnect)
    if (!isPrimary && !opts._linkAttemptStartedAt) opts._linkAttemptStartedAt = Date.now();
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
            defaultQueryTimeoutMs: 60000,
            connectTimeoutMs: 60000,
            keepAliveIntervalMs: 15000,
        })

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
                await handleGroupParticipantUpdate(sock, update)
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
                const reason = new Boom(lastDisconnect?.error)?.output?.statusCode
                _origConsoleError(`📡 [${label}] تم إغلاق الاتصال. السبب (StatusCode): ${reason}`);

                const shouldReconnect = reason !== DisconnectReason.loggedOut
                // جلسة أرقام مربوطة لسا ما اكتمل ربطها (creds.registered = false) وتجاوزت
                // مهلة الاستسلام؟ نوقف المحاولة نهائياً بدل التكرار للأبد بلا فايدة.
                const neverRegistered = !isPrimary && !sock.authState?.creds?.registered;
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

function startBot() {
    // لو صار Failover سابقاً (رقم ثانوي ترقّى ليكون الأساسي)، نبدأ منه مباشرة
    // بدل الرقم الأصلي المعطل، حتى لو البوت أعاد التشغيل بالكامل.
    const override = linkedSessionsDb.getPrimaryOverride();
    if (override && override.folder && fs.existsSync(path.join(override.folder, 'creds.json'))) {
        console.log(`♻️ بدء التشغيل من الرقم البديل الذي ترقّى سابقاً للأساسي: ${override.number}`);
        return createSession(override.folder, {
            isPrimary: true,
            phoneNumber: override.number,
            label: `البوت الأساسي (بديل ${override.number})`,
            onLoggedOut: () => _handlePrimaryLoggedOut(override.number),
        });
    }
    return createSession('./session', {
        isPrimary: true,
        label: 'البوت الأساسي',
        onLoggedOut: () => _handlePrimaryLoggedOut(null),
    });
}

// ============================================================
// 🔗 ربط رقم إضافي كنسخة ثانية كاملة من البوت (أمر .ربط بالمؤسس)
// ============================================================
const linkedSessionsDb = require('./lib/linkedSessions');
const activeLinkedSocks = {}; // number → sock (بالذاكرة فقط، للعرض/الإدارة)

// ============================================================
// 🔀 Failover تلقائي: لو الرقم الأساسي تعطل (تسجيل خروج فعلي)، نرقّي
// أول رقم ثانوي متصل فعلياً الآن ليصير الأساسي الجديد، بدل ما يتوقف
// البوت بالكامل. الأرقام الثانوية الباقية تستمر تشتغل بدون أي تأثير.
// ============================================================
let _failoverInProgress = false;

async function _promoteToPrimary(candidateNumber) {
    if (_failoverInProgress) return;
    _failoverInProgress = true;
    try {
        const candidateFolder = path.join('.', 'sessions', candidateNumber);
        console.log(`♻️ جاري ترقية الرقم ${candidateNumber} ليصبح الرقم الأساسي الجديد...`);

        // نوقف الجلسة الحالية للرقم المرشح (شغّالة الحين كرقم ثانوي) بشكل نظيف
        // قبل ما نعيد فتحها من جديد بصلاحيات الأساسي
        const oldSock = activeLinkedSocks[candidateNumber];
        if (oldSock) {
            try { oldSock.ev.removeAllListeners(); } catch (e) {}
            try { oldSock.end?.(new Error('ترقية إلى رقم أساسي')); } catch (e) {}
        }
        delete activeLinkedSocks[candidateNumber];

        // احذفه من قائمة "الأرقام المربوطة" لأنه صار أساسياً، مو ثانوياً بعد الحين
        linkedSessionsDb.removeLinkedSession(candidateNumber);
        // نحفظ هذا التحول بشكل دائم عشان أي إعادة تشغيل قادمة تبدأ من هذا الرقم مباشرة
        linkedSessionsDb.setPrimaryOverride(candidateFolder, candidateNumber);

        await createSession(candidateFolder, {
            isPrimary: true,
            phoneNumber: candidateNumber,
            label: `البوت الأساسي (بديل ${candidateNumber})`,
            onOpen: async (sock) => {
                console.log(`✅ الرقم ${candidateNumber} صار الآن الرقم الأساسي بنجاح.`);
                // نبلّغ المؤسس بالتحول عبر أي رقم ثانوي آخر شغّال (لو موجود)، أو عبر
                // نفس الرقم المرقّى إذا كان في محادثة خاصة معروفة
                try {
                    const { safeSend } = require('./lib/safeSend');
                    const { ownerNumber } = require('./settings');
                    if (ownerNumber) {
                        await safeSend(sock, `${ownerNumber}@s.whatsapp.net`, {
                            text: `♻️ *تنبيه Failover:*\nالرقم الأساسي الأصلي تعطل (تسجيل خروج)، وتم ترقية الرقم *${candidateNumber}* تلقائياً ليصبح الرقم الأساسي الجديد. البوت يعمل بشكل طبيعي.`
                        });
                    }
                } catch (e) {}
            },
            onLoggedOut: () => _handlePrimaryLoggedOut(candidateNumber),
        });
    } catch (e) {
        console.log('❌ فشلت عملية ترقية الرقم البديل للأساسي:', e.message);
    } finally {
        _failoverInProgress = false;
    }
}

function _handlePrimaryLoggedOut(failedNumber) {
    _origConsoleError(`🚨 الرقم الأساسي ${failedNumber ? `(${failedNumber}) ` : ''}سجّل خروج فعلياً.`);
    // نختار أول رقم ثانوي متصل فعلياً الآن (من الذاكرة، مو من الملف) ليحل محله
    const candidates = Object.keys(activeLinkedSocks);
    if (!candidates.length) {
        _origConsoleError('⛔ ما فيه أي رقم ثانوي متصل حالياً ليحل محل الأساسي — البوت متوقف بالكامل حتى ربط/تشغيل رقم جديد يدوياً.');
        return;
    }
    const candidateNumber = candidates[0];
    _promoteToPrimary(candidateNumber);
}

// ============================================================
// 🔧 إصلاح يدوي للرقم الأساسي (أمر .اصلاح) —
// أحياناً يتعلّق اتصال الرقم الأساسي (يبقى "مفتوح" ظاهرياً بدون أي حدث
// تسجيل خروج) فيتوقف عن معالجة أي رسالة جديدة، بينما الأرقام الثانوية
// تستمر تشتغل طبيعي لأن كل واحدة سوكت مستقل. الـ Failover التلقائي ما
// ينفذ بهذي الحالة لأنه يعتمد فقط على حدث logged_out حقيقي. هذي الدالة
// تسوي دورة تنظيف + إعادة فتح للسوكت الحالي بنفس الرقم (بدون تغييره).
// ============================================================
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

// ============================================================
// 🔀 نقل يدوي للصلاحية الأساسية (أمر .نقل_اساسي <رقم>) —
// نفس آلية الـ Failover التلقائي، لكن يشغّلها المؤسس يدوياً على رقم
// ثانوي هو يختاره بنفسه (مفيد لو الرقم الأساسي "معلّق" بدل ما يكون
// سجّل خروج فعلياً — حالة ما يكتشفها الـ Failover التلقائي بمفرده)
// ============================================================
async function transferPrimary(candidateNumber) {
    if (_failoverInProgress) return { ok: false, reason: 'busy' };
    if (!activeLinkedSocks[candidateNumber]) return { ok: false, reason: 'not_connected' };
    await _promoteToPrimary(candidateNumber);
    return { ok: true };
}

async function linkNewNumber(phoneNumber, notifyChatId, notifySock) {
    if (linkedSessionsDb.findByNumber(phoneNumber)) {
        throw new Error('هذا الرقم مربوط بالفعل بالبوت.');
    }
    if (!linkedSessionsDb.canLinkMore()) {
        throw new Error(`وصلت للحد الأقصى (${linkedSessionsDb.MAX_LINKED} أرقام مربوطة). فك رقم أول بـ *.فك_ربط <رقم>*`);
    }

    const sessionFolder = path.join('.', 'sessions', phoneNumber);
    linkedSessionsDb.addLinkedSession(phoneNumber, sessionFolder);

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

function resumeLinkedSessions() {
    const sessions = linkedSessionsDb.listLinkedSessions();
    let delayIndex = 0;
    for (const s of sessions) {
        if (s.status !== 'connected') continue;
        if (!fs.existsSync(path.join(s.folder, 'creds.json'))) continue;

        const waitMs = delayIndex * RESUME_STAGGER_MS;
        delayIndex++;
        setTimeout(() => {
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

// ====== تفعيل طباعة الأخطاء غير الملتقطة بدلاً من كتمها ======
process.on('uncaughtException', (err) => {
    _origConsoleError('💥 خطأ غير ملتقط كاد أن يسقط السيرفر (Uncaught Exception):', err.stack || err);
})

process.on('unhandledRejection', (reason, promise) => {
    _origConsoleError('💥 وعد مرفوض لم يتم معالجته (Unhandled Rejection):', reason);
})

module.exports = { startBot, createSession, linkNewNumber, linkedSessionsDb, activeLinkedSocks, repairPrimary, transferPrimary };
