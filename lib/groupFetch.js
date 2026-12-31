/**
 * 📋 جلب قروبات الرقم بشكل مضمون
 * - يعيد المحاولة إذا واتساب رفض الطلب أو تأخر (غالباً من كثرة الطلبات).
 * - إذا فشل كل شي، يرجّع آخر نسخة ناجحة بدل ما يرجّع فاضي (عشان ما تختفي القروبات).
 * - لو force=true يتجاهل الكاش ويجيب نسخة جديدة (يبدأ من الكاش إذا فشل).
 */
const TTL_MS = 60 * 1000;
const TIMEOUT_MS = 15 * 1000;
const RETRIES = 3;
const cache = new WeakMap(); // sock -> { at, groups }

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const withTimeout = (p, ms) => Promise.race([
    p,
    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms)),
]);

async function fetchGroups(sock, { force = false, noCache = false } = {}) {
    if (!sock || typeof sock.groupFetchAllParticipating !== 'function') return {};
    const c = cache.get(sock);
    if (!force && c && Date.now() - c.at < TTL_MS) return c.groups;

    let lastErr = null;
    for (let attempt = 1; attempt <= RETRIES; attempt++) {
        try {
            const groups = await withTimeout(sock.groupFetchAllParticipating(), TIMEOUT_MS);
            if (groups && typeof groups === 'object') {
                if (!noCache) cache.set(sock, { at: Date.now(), groups });
                return groups;
            }
            lastErr = new Error('نتيجة فارغة');
        } catch (e) {
            lastErr = e;
        }
        console.warn(`[GROUPS] جلب القروبات فشل (محاولة ${attempt}/${RETRIES}):`, lastErr?.message || lastErr);
        if (attempt < RETRIES) await sleep(attempt * 1500);
    }

    if (c) {
        console.warn('[GROUPS] نستخدم آخر نسخة ناجحة من القروبات');
        return c.groups;
    }
    console.error('[GROUPS] تعذر جلب القروبات نهائياً:', lastErr?.message || lastErr);
    return {};
}

module.exports = { fetchGroups };
