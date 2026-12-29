/**
 * جدار حماية للإجراءات الحساسة على القروبات (طرد/ترقية/تنزيل/تغيير اسم/صورة)
 * هذه الإجراءات أخطر بكثير من مجرد إرسال رسالة على صحة الرقم عند واتساب،
 * فنعطيها فاصل زمني أكبر + طابور تسلسلي عالمي (كل القروبات مع بعض).
 */

const MIN_GROUP_ACTION_GAP_MS = 1500; // أقل فاصل بين أي إجراء حساس والثاني
const MAX_RETRIES = 3;
const BASE_DELAY = 2000;

let _lastActionAt = 0;
let _actionQueue = Promise.resolve();

function _throttleGap() {
    _actionQueue = _actionQueue.then(async () => {
        const now = Date.now();
        const wait = _lastActionAt + MIN_GROUP_ACTION_GAP_MS - now;
        if (wait > 0) await new Promise(r => setTimeout(r, wait));
        _lastActionAt = Date.now();
    });
    return _actionQueue;
}

// ============================================================
// واتساب أحياناً "ينجح" بالـ Promise (بدون رمي أي استثناء) لكن يرجّع
// مصفوفة نتائج فيها status غير 200 لكل مشارك — هذا يصير غالباً لما
// البوت مو مشرف بالقروب. بدون هذا الفحص، الكود القديم كان يعتبرها
// نجاح فعلي ويرسل رسالة "تم ✅" رغم إن شي ما تغيّر فعلياً بالقروب.
// ============================================================
function _extractFailure(result) {
    if (!Array.isArray(result) || result.length === 0) return null;
    const failed = result.filter(r => {
        const st = String(r?.status ?? '200');
        return st !== '200';
    });
    if (failed.length === 0) return null;
    const notAdmin = failed.some(r => ['401', '403', '404'].includes(String(r?.status)));
    const err = new Error(`فشل الإجراء لبعض/كل المشاركين (status: ${failed.map(r => r.status).join(',')})`);
    err.groupActionFailed = true;
    err.notAdmin = notAdmin;
    err.allFailed = failed.length === result.length;
    return err;
}

function _isNotAdminError(error) {
    if (error?.notAdmin) return true;
    const code = error?.output?.statusCode ?? error?.data;
    if ([401, 403].includes(code)) return true;
    const msg = (error?.message || '').toLowerCase();
    return msg.includes('not-authorized') || msg.includes('forbidden');
}

/**
 * ينفذ أي إجراء حساس على قروب (دالة async تُمرَّر) بأمان:
 * - يمر بطابور عالمي بفاصل MIN_GROUP_ACTION_GAP_MS بينه وبين أي إجراء ثاني (بكل القروبات)
 * - يعيد المحاولة تلقائياً لو صار rate-limit (429)
 * - يرمي الخطأ فعلياً لو فشل نهائياً (بعد استنفاد المحاولات) بدل ما يبتلعه
 *   ويرجع null بصمت — عشان أي try/catch حوله بالكود يشتغل صح ويقدر يفرّق
 *   بين "نجح" و"فشل لأن البوت مو مشرف" (error.notAdmin === true).
 *
 * opts.priority = true: يتخطى الطابور العالمي (للحماية الفورية فقط).
 *
 * الاستخدام:
 *   try {
 *     await safeGroupAction(() => sock.groupParticipantsUpdate(chatId, [jid], 'remove'), 'طرد عضو');
 *   } catch (e) {
 *     if (e.notAdmin) // البوت يحتاج إشراف أولاً
 *   }
 */
async function safeGroupAction(actionFn, label = 'إجراء قروب', opts = {}) {
    let lastError = null;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        // priority: إجراءات الحماية الحرجة (إرجاع إشراف المؤسس، طرد المعتدي...) ما تنتظر الطابور العالمي —
        // وإلا لو فيه طرد جماعي جاري (كنس مؤبد مثلاً) ينتظر المؤسس خلفه دقائق
        if (opts.priority) _lastActionAt = Date.now();
        else await _throttleGap();
        try {
            const result = await actionFn();
            const failure = _extractFailure(result);
            if (!failure) return result;
            throw failure;
        } catch (error) {
            lastError = error;
            const is429 = error.message?.includes('rate-overlimit')
                || error.data === 429
                || error.output?.statusCode === 429;

            if (is429 && attempt < MAX_RETRIES) {
                const backoff = BASE_DELAY * attempt * 2;
                console.warn(`[GroupGuard] ⚠️ Rate-limit أثناء "${label}" (محاولة ${attempt}/${MAX_RETRIES})، انتظار ${backoff}ms`);
                await new Promise(r => setTimeout(r, backoff));
            } else {
                const notAdmin = _isNotAdminError(error);
                console.error(`[GroupGuard] ❌ فشل "${label}"${notAdmin ? ' (البوت مو مشرف؟)' : ''}: ${error.message}`);
                if (notAdmin) error.notAdmin = true;
                throw error;
            }
        }
    }
    throw lastError || new Error(`فشل "${label}" بدون تفاصيل`);
}

module.exports = { safeGroupAction };

