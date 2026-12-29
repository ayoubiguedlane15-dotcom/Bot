/**
 * كاش groupMetadata مشترك — كان قبل مكرر: main.js عنده كاش (_groupMetaCache)
 * وcommands/antiMsgSpam.js عنده كاش ثاني منفصل (adminCache) لنفس البيانات
 * بالضبط (حالة إشراف الأعضاء بكل قروب). كل واحد يسوي طلب groupMetadata()
 * مستقل لنفس القروب بنفس الوقت تقريباً — ضعف طلبات الشبكة/الذاكرة بلا داعي.
 * هذا الملف نسخة وحدة يستخدمها الكل.
 */

const _groupMetaCache = {};
const GROUP_META_TTL = 60000; // دقيقة

async function getCachedGroupMeta(sock, chatId) {
    const now = Date.now();
    if (_groupMetaCache[chatId] && now - _groupMetaCache[chatId]._ts < GROUP_META_TTL) {
        return _groupMetaCache[chatId].data;
    }
    const meta = await sock.groupMetadata(chatId);
    _groupMetaCache[chatId] = { data: meta, _ts: now };
    return meta;
}

// إبطال الكاش عند تغيير المشاركين
function invalidateGroupCache(chatId) {
    delete _groupMetaCache[chatId];
}

// تنظيف دوري — يشيل أي قروب ما تحدّث كاشه من مدة طويلة (يمنع تراكم قروبات
// قديم البوت ما عاد فيها) بدل ما يضل بالذاكرة للأبد
const STALE_TTL = 30 * 60 * 1000; // نصف ساعة
setInterval(() => {
    const now = Date.now();
    for (const chatId in _groupMetaCache) {
        if (now - _groupMetaCache[chatId]._ts > STALE_TTL) delete _groupMetaCache[chatId];
    }
}, 10 * 60 * 1000);

module.exports = { getCachedGroupMeta, invalidateGroupCache };
