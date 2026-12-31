/**
 * 📋 تسجيل العمليات: كان يرسل لمركز العمليات (قروب)، الحين يحفظ في سجل الإدارة
 * (آخر 7 أيام). الواجهة نفسها عشان ما نغيّر كل مكان يستدعيها.
 */
const activityLog = require('./activityLog');

async function sendToOps({ content } = {}) {
    try {
        activityLog.record(content?.text || '');
        return true;
    } catch (e) {
        return false;
    }
}

module.exports = { sendToOps, _resetOpsCache: () => {} };
