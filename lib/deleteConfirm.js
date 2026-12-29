/**
 * 🗑️ تأكيد حذف الحساب (مشترك للمزرعة والمصنع والمملكة)
 * - الطلب يصلح دقيقة واحدة. بعدها يحتاج يطلب من جديد.
 * - المفتاح يكون مثل "farm:<رقم>" عشان كل وحدة لحالها.
 */
const CONFIRM_MS = 60 * 1000;
const _pending = new Map();

function requestDelete(key) {
    _pending.set(key, Date.now() + CONFIRM_MS);
}

function confirmDelete(key) {
    const exp = _pending.get(key);
    _pending.delete(key);
    return !!exp && exp >= Date.now();
}

module.exports = { requestDelete, confirmDelete };
