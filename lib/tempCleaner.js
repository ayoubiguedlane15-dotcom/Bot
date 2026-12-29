/**
 * 🧹 تنظيف الملفات المؤقتة:
 *  - مجلد temp/ داخل البوت: يحذف الملفات اللي عمرها أكثر من ساعة
 *  - مجلد النظام المؤقت: يحذف مجلدات التحميل اللي تبدأ بـ vdl- أو tt1- وعمرها أكثر من ساعة
 * يشتغل عند تشغيل البوت وكل 30 دقيقة.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const TEMP_DIR = path.join(__dirname, '..', 'temp');
const MAX_AGE_MS = 60 * 60 * 1000;
const SYS_PREFIXES = ['vdl-', 'tt1-'];
const TEMP_PREFIXES = ['knight_', 'aud_', 'tt_', 'vdl-', 'tt1-'];

function _removeOld(dir, prefixes, now) {
    let removed = 0;
    let entries = [];
    try { entries = fs.readdirSync(dir); } catch (e) { return 0; }
    for (const name of entries) {
        if (prefixes && !prefixes.some(p => name.startsWith(p))) continue;
        const full = path.join(dir, name);
        try {
            const st = fs.statSync(full);
            if (now - st.mtimeMs < MAX_AGE_MS) continue;
            fs.rmSync(full, { recursive: true, force: true });
            removed++;
        } catch (e) { /* ignore */ }
    }
    return removed;
}

function sweep() {
    const now = Date.now();
    const a = _removeOld(TEMP_DIR, TEMP_PREFIXES, now);
    const b = _removeOld(os.tmpdir(), SYS_PREFIXES, now);
    if (a + b > 0) console.log(`🧹 تنظيف الملفات المؤقتة: حذفت ${a + b} عنصر`);
    return a + b;
}

function start() {
    try { sweep(); } catch (e) { /* ignore */ }
    const t = setInterval(() => { try { sweep(); } catch (e) { /* ignore */ } }, 30 * 60 * 1000);
    if (t.unref) t.unref();
    return t;
}

module.exports = { start, sweep, TEMP_DIR };
