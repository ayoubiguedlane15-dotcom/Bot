/**
 * 🐢 محدد تزامن للعمليات الثقيلة (yt-dlp / ffmpeg / تحميل فيديوهات)
 *
 * الإصلاح: كل عملية لها حد زمني (JOB_TIMEOUT_MS). إذا تعلّقت عملية
 * (مثلاً يوتيوب ما يرد)، تنرفض بعد المهلة وتفرّغ مكانها بالطابور،
 * فما تعطل باقي الأوامر أو باقي الأرقام.
 */

const MAX_CONCURRENT = Number(process.env.HEAVY_JOB_CONCURRENCY || 2);
const JOB_TIMEOUT_MS = Number(process.env.HEAVY_JOB_TIMEOUT_MS || 180000); // 3 دقايق

let active = 0;
const queue = [];

function _next() {
    if (active >= MAX_CONCURRENT) return;
    const job = queue.shift();
    if (!job) return;

    active++;
    let finished = false;
    const done = () => {
        if (finished) return;
        finished = true;
        active--;
        clearTimeout(timer);
        _next();
    };

    const timer = setTimeout(() => {
        if (finished) return;
        done();
        job.reject(new Error(`تجاوزت العملية الوقت المسموح (${Math.round(JOB_TIMEOUT_MS / 1000)} ثانية)`));
    }, JOB_TIMEOUT_MS);

    Promise.resolve()
        .then(() => job.fn())
        .then(result => { if (!finished) { done(); job.resolve(result); } })
        .catch(error => { if (!finished) { done(); job.reject(error); } });
}

/**
 * ينفذ fn() بعد ما يصير فيه مكان فاضي بالطابور، وبحد زمني.
 */
function runHeavyJob(fn) {
    return new Promise((resolve, reject) => {
        queue.push({ fn, resolve, reject });
        _next();
    });
}

function getQueueStatus() {
    return { active, waiting: queue.length, maxConcurrent: MAX_CONCURRENT, timeoutMs: JOB_TIMEOUT_MS };
}

module.exports = { runHeavyJob, getQueueStatus };
