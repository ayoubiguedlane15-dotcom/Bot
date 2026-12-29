/**
 * 🛡️ Supervisor — يشغّل bot.js (المنطق الفعلي للبوت) كعملية فرعية منفصلة،
 * ويراقبها باستمرار. لو طاحت العملية لأي سبب (كراش، خطأ غير متوقع،
 * انقطاع من نظام الاستضافة، إلخ)، يعيد تشغيلها تلقائياً من جديد.
 *
 * البوت ما يطفى إلا إذا وقفت أنت العملية الأساسية يدوياً من لوحة الاستضافة
 * (زر Stop) — عندها السوبرفايزر نفسه يستقبل إشارة الإيقاف (SIGTERM/SIGINT)
 * ويوقف عملية البوت الفرعية معه بدل ما يعيد تشغيلها.
 */

const { fork } = require('child_process');
const path = require('path');

const RESTART_DELAY_MS = 3000;       // فاصل بسيط قبل كل إعادة تشغيل عادية
const FAST_CRASH_WINDOW_MS = 10 * 60 * 1000; // نافذة 10 دقائق لحساب الكراشات المتكررة
const FAST_CRASH_THRESHOLD = 20;     // بعد كم كراش سريع نبطّئ إعادة التشغيل
const SLOW_RESTART_DELAY_MS = 60 * 1000; // انتظار أطول لو صار كراش متكرر وسريع جداً

let restartCount = 0;
let lastRestartTime = Date.now();
let currentChild = null;
let manualStop = false; // يمنع أي محاولة إعادة تشغيل بعد إشارة إيقاف يدوية

function startChild() {
    console.log('🚀 تشغيل عملية البوت (bot.js)...');
    currentChild = fork(path.join(__dirname, 'bot.js'), [], { stdio: 'inherit' });

    currentChild.on('exit', (code, signal) => {
        currentChild = null;
        if (manualStop) return; // إيقاف يدوي — ما نعيد التشغيل

        console.log(`⚠️ عملية البوت توقفت (code: ${code}, signal: ${signal}).`);

        if (Date.now() - lastRestartTime > FAST_CRASH_WINDOW_MS) restartCount = 0;
        lastRestartTime = Date.now();
        restartCount++;

        // حماية بسيطة: لو صار كراش متكرر وسريع جداً، ننتظر فترة أطول قبل
        // المحاولة عشان ما تستهلك رام/سي بي يو بلا فايدة على حلقة كراش لا نهائية
        const delay = restartCount > FAST_CRASH_THRESHOLD ? SLOW_RESTART_DELAY_MS : RESTART_DELAY_MS;
        console.log(`🔄 إعادة تشغيل البوت تلقائياً خلال ${Math.round(delay / 1000)} ثانية... (إعادة تشغيل رقم ${restartCount})`);
        setTimeout(startChild, delay);
    });

    currentChild.on('error', (err) => {
        console.error('❌ خطأ بتشغيل عملية البوت الفرعية:', err);
    });
}

function stopEverything() {
    manualStop = true;
    if (currentChild) {
        try { currentChild.kill(); } catch (e) {}
    }
    process.exit(0);
}

// لوحات الاستضافة توقف العملية عادة بإرسال SIGTERM أو SIGINT — هذا هو
// "الإيقاف اليدوي" الوحيد اللي يوقف البوت فعلياً وما يعيد تشغيله
process.on('SIGTERM', stopEverything);
process.on('SIGINT', stopEverything);

startChild();
