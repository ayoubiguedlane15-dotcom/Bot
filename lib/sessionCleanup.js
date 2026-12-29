/**
 * lib/sessionCleanup.js
 * منطق تنظيف مجلد session وملف baileys_store.json
 * يُستخدم من main.js (كأمر واتساب .تنظيف) ومن index.js (تنظيف تلقائي دوري)
 *
 * يشمل التنظيف الجلسة الأساسية (./session) وكل جلسات الأرقام المربوطة
 * عبر .ربط (./sessions/<الرقم>) — لأن ملفات pre-key/sender-key القديمة
 * فيها تتراكم بلا حدود لو ما انظفت، وتضخّم كاش مفاتيح التوقيع بالذاكرة
 * مع الوقت (أكثر حدة كل ما زاد عدد الأرقام المربوطة).
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.join(__dirname, '..');
const SESSION_DIR = path.join(ROOT_DIR, 'session');
const LINKED_SESSIONS_ROOT = path.join(ROOT_DIR, 'sessions');
const STORE_PATH = path.join(ROOT_DIR, 'baileys_store.json');
const MAX_AGE_HOURS = 8;
const MAX_AGE_MS = MAX_AGE_HOURS *  60 * 60 * 1000;

async function _cleanupDir(dir) {
    const fsp = fs.promises;
    if (!fs.existsSync(dir)) {
        return { ok: false, deleted: 0, remaining: 0, freedKB: 0, reason: 'no_session_dir' };
    }

    const files = await fsp.readdir(dir);
    const now = Date.now();
    let deleted = 0;
    let freedBytes = 0;

    // فحص/حذف كل الملفات بالتوازي (I/O غير متزامن — ما يجمّد أي سوكيت أثناء
    // التنظيف، حتى لو تراكمت مئات ملفات pre-key/sender-key بمجلدات الجلسات)
    await Promise.all(files.map(async (file) => {
        if (file === 'creds.json') return; // لا تلمس بيانات الدخول أبداً

        const isPreKey = file.startsWith('pre-key-');
        const isSenderKey = file.startsWith('sender-key-');
        if (!isPreKey && !isSenderKey) return;

        const filePath = path.join(dir, file);
        try {
            const stat = await fsp.stat(filePath);
            if (now - stat.mtimeMs > MAX_AGE_MS) {
                freedBytes += stat.size;
                await fsp.unlink(filePath);
                deleted++;
            }
        } catch (e) { /* تجاهل أي ملف فيه مشكلة وصول */ }
    }));

    const remaining = fs.existsSync(dir) ? (await fsp.readdir(dir)).length : 0;
    return { ok: true, deleted, remaining, freedKB: Math.round(freedBytes / 1024) };
}

async function cleanupSession() {
    const fsp = fs.promises;
    // الجلسة الأساسية
    const primary = await _cleanupDir(SESSION_DIR);

    // كل جلسات الأرقام المربوطة (sessions/<رقم>) — بالتوازي مو بالتسلسل
    let linkedDeleted = 0, linkedFreedKB = 0, linkedFoldersCount = 0;
    try {
        if (fs.existsSync(LINKED_SESSIONS_ROOT)) {
            const numbers = await fsp.readdir(LINKED_SESSIONS_ROOT);
            const results = await Promise.all(numbers.map(async (num) => {
                const dir = path.join(LINKED_SESSIONS_ROOT, num);
                try {
                    const stat = await fsp.stat(dir);
                    if (!stat.isDirectory()) return null;
                } catch (e) { return null; }
                return _cleanupDir(dir);
            }));
            for (const result of results) {
                if (!result) continue;
                linkedDeleted += result.deleted || 0;
                linkedFreedKB += result.freedKB || 0;
                linkedFoldersCount++;
            }
        }
    } catch (e) { /* تجاهل */ }

    return {
        ok: primary.ok,
        deleted: (primary.deleted || 0) + linkedDeleted,
        remaining: primary.remaining,
        freedKB: (primary.freedKB || 0) + linkedFreedKB,
        linkedFoldersCleaned: linkedFoldersCount,
    };
}

async function cleanupStore() {
    const fsp = fs.promises;
    if (!fs.existsSync(STORE_PATH)) {
        return { ok: false, sizeBeforeKB: 0, sizeAfterKB: 0 };
    }
    try {
        const sizeBefore = (await fsp.stat(STORE_PATH)).size;
        // ⚠️ ما نحتاج نقرأ/نفسّر الملف القديم إطلاقاً — الهدف تفريغ الرسائل
        // فقط، فنكتب مباشرة {"messages":{}} بدل قراءة كامل الملف وتفسيره
        // (JSON.parse) بس عشان نصفّره؛ هذا يوفر القراءة الثقيلة بالكامل وكل
        // العملية صارت async ما تجمّد أي سوكيت أثناء تنفيذها.
        const empty = JSON.stringify({ messages: {} });
        const tmp = `${STORE_PATH}.${process.pid}.tmp`;
        await fsp.writeFile(tmp, empty);
        await fsp.rename(tmp, STORE_PATH);
        const sizeAfter = (await fsp.stat(STORE_PATH)).size;
        return {
            ok: true,
            sizeBeforeKB: Math.round(sizeBefore / 1024),
            sizeAfterKB: Math.round(sizeAfter / 1024)
        };
    } catch (e) {
        return { ok: false, error: e.message };
    }
}

async function runFullCleanup() {
    const [session, store] = await Promise.all([cleanupSession(), cleanupStore()]);
    const storeFreedKB = Math.max(0, (store.sizeBeforeKB || 0) - (store.sizeAfterKB || 0));
    const totalFreedKB = (session.freedKB || 0) + storeFreedKB;
    return { session, store, totalFreedKB };
}

module.exports = { cleanupSession, cleanupStore, runFullCleanup };
