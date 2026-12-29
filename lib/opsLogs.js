/**
 * 📋 إرسال لمركز العمليات من أي رقم (جلسة) يقدر يوصله
 *
 * المشكلة قبل: كل جلسة (رقم) كانت ترسل لمركز العمليات من سوكتها هي. الرقم اللي مو عضو
 * بقروب المركز يفشل إرساله بصمت، فما يوصل إلا سحب/رفع الإشراف اللي يكشفه الرقم العضو.
 * الحل: نجرب الأرقام بالترتيب لين ينجح واحد، ونتذكر الرقم الناجح عشان المرات الجاية.
 *
 * الترتيب: الرقم الناجح سابقاً → الأساسي → الرقم اللي شاف الحدث → باقي الأرقام المتصلة
 */
const { safeSend } = require('./safeSend');

let _lastWorking = null; // آخر سوكت نجح بالإرسال لمركز العمليات

function defaultGetSocks() {
    try { return require('../bot').getAllSocks(); } catch (e) { return []; }
}
function defaultGetPrimary() {
    try { return require('../bot').getPrimarySock(); } catch (e) { return null; }
}

async function sendToOps({ logsGroupId, content, preferredSock = null, getSocks = defaultGetSocks, getPrimary = defaultGetPrimary, send = safeSend }) {
    if (!logsGroupId) return false;
    const ordered = [];
    const add = (s) => { if (s && !ordered.includes(s)) ordered.push(s); };
    add(_lastWorking);
    try { add(getPrimary()); } catch (e) {}
    add(preferredSock);
    try { for (const s of getSocks()) add(s); } catch (e) {}

    for (const sock of ordered) {
        // محاولة واحدة صامتة: الرقم اللي مو عضو يفشل بسرعة وننتقل للي بعده
        const ok = await send(sock, logsGroupId, content, { retries: 1, silent: true });
        if (ok) { _lastWorking = sock; return true; }
        if (sock === _lastWorking) _lastWorking = null;
    }
    console.error(`[OPS LOGS] ❌ ما قدرت أرسل لمركز العمليات من أي رقم (جربت ${ordered.length})`);
    return false;
}

module.exports = { sendToOps, _resetOpsCache: () => { _lastWorking = null; } };
