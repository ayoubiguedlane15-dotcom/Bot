/**
 * إدارة ملفات السيرفر عن طريق واتساب — إنشاء / تعديل / حذف / تسمية / عرض / استرجاع.
 * ⚠️ حصراً للمؤسس (isOwner)، نفس خطورة .ترمنال بالضبط (وصول كامل لملفات
 * الكونتينر). المسارات تُحسب افتراضياً نسبة لمجلد البوت الرئيسي إلا لو
 * بدأت بـ "/" فتُعتبر مسار مطلق كامل.
 *
 * ⚠️ مهم جداً لو تعدل main.js أو bot.js: التعديل ما يُطبَّق حياً —
 * الملفات هذي تنحمّل بالذاكرة عند تشغيل البوت وتضل هيك لحد إعادة التشغيل.
 * لازم تعمل ريستارت يدوي من البانل بعد أي تعديل عليهم عشان يشتغل.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const { safeSend } = require('../lib/safeSend');

const PROJECT_ROOT = path.join(__dirname, '..');
const MAX_VIEW_CHARS = 3500;
const MAX_CONTENT_BYTES = 200 * 1024; // 200 كيلوبايت حد أقصى لمحتوى يُكتب عبر واتساب

function resolvePath(p) {
    if (!p) return null;
    return p.startsWith('/') ? p : path.join(PROJECT_ROOT, p);
}

function isBinaryBuffer(buf) {
    const len = Math.min(buf.length, 1000);
    for (let i = 0; i < len; i++) {
        if (buf[i] === 0) return true;
    }
    return false;
}

function fmtSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// يتحقق من سنتاكس كود جافاسكربت قبل ما يُحفظ فعلياً — يرجع null لو سليم، أو رسالة الخطأ
function checkJsSyntax(content) {
    const tmpFile = path.join(os.tmpdir(), `syntax-check-${Date.now()}-${process.pid}.js`);
    try {
        fs.writeFileSync(tmpFile, content, 'utf8');
        execFileSync(process.execPath, ['--check', tmpFile], { stdio: ['ignore', 'pipe', 'pipe'] });
        return null; // سليم
    } catch (e) {
        const raw = e.stderr ? e.stderr.toString() : e.message;
        return raw.replace(new RegExp(tmpFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), '(الملف)');
    } finally {
        try { fs.unlinkSync(tmpFile); } catch (e2) {}
    }
}

function backupPath(target) {
    return `${target}.bak`;
}

// ── عرض ملفات: لو مجلد يعرض محتوياته، لو ملف يعرض محتواه (مثل cat) ──
async function handleViewFiles(sock, chatId, senderId, rawText, message, isOwner) {
    if (!isOwner(senderId)) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
        return;
    }

    const argPath = rawText.replace(/^\.عرض_ملفات\s*/, '').trim() || '.';
    const target = resolvePath(argPath);

    if (!fs.existsSync(target)) {
        await safeSend(sock, chatId, { text: `❌ المسار غير موجود:\n${argPath}` }, { quoted: message });
        return;
    }

    const stat = fs.statSync(target);

    if (stat.isDirectory()) {
        const entries = fs.readdirSync(target, { withFileTypes: true })
            .sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name));
        if (!entries.length) {
            await safeSend(sock, chatId, { text: `📁 *${argPath}*\n\n(مجلد فارغ)` }, { quoted: message });
            return;
        }
        const lines = entries.map(e => {
            if (e.isDirectory()) return `📁 ${e.name}/`;
            const s = fs.statSync(path.join(target, e.name));
            return `📄 ${e.name} (${fmtSize(s.size)})`;
        });
        await safeSend(sock, chatId, { text: `📁 *${argPath}* (${entries.length})\n\n${lines.join('\n')}` }, { quoted: message });
        return;
    }

    // ملف — نعرض محتواه
    if (stat.size > 500 * 1024) {
        await safeSend(sock, chatId, { text: `❌ الملف كبير (${fmtSize(stat.size)}) — استخدم .ترمنال cat لعرضه جزئياً` }, { quoted: message });
        return;
    }
    const buf = fs.readFileSync(target);
    if (isBinaryBuffer(buf)) {
        await safeSend(sock, chatId, { text: `📄 *${argPath}* (${fmtSize(stat.size)})\n\n⚠️ ملف غير نصي (باينري) — ما أقدر أعرض محتواه هنا` }, { quoted: message });
        return;
    }
    let content = buf.toString('utf8');
    let note = '';
    if (content.length > MAX_VIEW_CHARS) {
        content = content.slice(0, MAX_VIEW_CHARS);
        note = '\n\n… (تم قص المحتوى لأنه طويل)';
    }
    await safeSend(sock, chatId, { text: `📄 *${argPath}* (${fmtSize(stat.size)})\n\`\`\`${content}\`\`\`${note}` }, { quoted: message });
}

// ── إنشاء ملف جديد: أول سطر = المسار، الباقي = المحتوى ──
async function handleCreateFile(sock, chatId, senderId, rawText, message, isOwner) {
    if (!isOwner(senderId)) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
        return;
    }

    const body = rawText.replace(/^\.انشاء_ملف\s*/, '');
    const newlineIdx = body.indexOf('\n');
    const argPath = (newlineIdx === -1 ? body : body.slice(0, newlineIdx)).trim();
    const content = newlineIdx === -1 ? '' : body.slice(newlineIdx + 1);

    if (!argPath) {
        await safeSend(sock, chatId, {
            text: '❌ الصيغة:\n.انشاء_ملف <المسار>\n<المحتوى (اختياري، بسطر جديد)>'
        }, { quoted: message });
        return;
    }

    if (Buffer.byteLength(content, 'utf8') > MAX_CONTENT_BYTES) {
        await safeSend(sock, chatId, { text: `❌ المحتوى أكبر من الحد المسموح (${fmtSize(MAX_CONTENT_BYTES)})` }, { quoted: message });
        return;
    }

    const target = resolvePath(argPath);
    if (fs.existsSync(target)) {
        await safeSend(sock, chatId, { text: `⚠️ الملف موجود مسبقاً:\n${argPath}\nاستخدم .تعديل_ملف لتغييره` }, { quoted: message });
        return;
    }

    if (target.endsWith('.js') && content.trim()) {
        const err = checkJsSyntax(content);
        if (err) {
            await safeSend(sock, chatId, { text: `❌ فيه خطأ سنتاكس، ما انحفظ الملف:\n\`\`\`${err.slice(0, 1500)}\`\`\`` }, { quoted: message });
            return;
        }
    }

    try {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content, 'utf8');
        await safeSend(sock, chatId, { text: `✅ تم إنشاء الملف:\n${argPath} (${fmtSize(Buffer.byteLength(content, 'utf8'))})` }, { quoted: message });
    } catch (e) {
        await safeSend(sock, chatId, { text: `❌ فشل الإنشاء: ${e.message}` }, { quoted: message });
    }
}

// ── تعديل ملف موجود (استبدال كامل للمحتوى): أول سطر = المسار، الباقي = المحتوى الجديد ──
// يأخذ نسخة .bak تلقائياً قبل الاستبدال، ويفحص سنتاكس ملفات .js قبل الحفظ
async function handleEditFile(sock, chatId, senderId, rawText, message, isOwner) {
    if (!isOwner(senderId)) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
        return;
    }

    const body = rawText.replace(/^\.تعديل_ملف\s*/, '');
    const newlineIdx = body.indexOf('\n');
    const argPath = (newlineIdx === -1 ? body : body.slice(0, newlineIdx)).trim();
    const content = newlineIdx === -1 ? '' : body.slice(newlineIdx + 1);

    if (!argPath || newlineIdx === -1) {
        await safeSend(sock, chatId, {
            text: '❌ الصيغة:\n.تعديل_ملف <المسار>\n<المحتوى الجديد الكامل>\n\n⚠️ هذا يستبدل محتوى الملف بالكامل، مو إضافة'
        }, { quoted: message });
        return;
    }

    if (Buffer.byteLength(content, 'utf8') > MAX_CONTENT_BYTES) {
        await safeSend(sock, chatId, { text: `❌ المحتوى أكبر من الحد المسموح (${fmtSize(MAX_CONTENT_BYTES)})` }, { quoted: message });
        return;
    }

    const target = resolvePath(argPath);
    if (!fs.existsSync(target)) {
        await safeSend(sock, chatId, { text: `❌ الملف غير موجود:\n${argPath}\nاستخدم .انشاء_ملف لإنشائه أول` }, { quoted: message });
        return;
    }
    if (fs.statSync(target).isDirectory()) {
        await safeSend(sock, chatId, { text: `❌ هذا مجلد مو ملف:\n${argPath}` }, { quoted: message });
        return;
    }

    if (target.endsWith('.js')) {
        const err = checkJsSyntax(content);
        if (err) {
            await safeSend(sock, chatId, { text: `❌ فيه خطأ سنتاكس، ما انحفظ التعديل (الملف القديم باقي زي ما هو):\n\`\`\`${err.slice(0, 1500)}\`\`\`` }, { quoted: message });
            return;
        }
    }

    try {
        // نسخة احتياطية قبل الاستبدال — تنكتب فوق أي نسخة .bak قديمة (نسخة وحدة بس، آخر تعديل)
        fs.copyFileSync(target, backupPath(target));
        fs.writeFileSync(target, content, 'utf8');
        const isCode = target.endsWith('.js');
        await safeSend(sock, chatId, {
            text: `✅ تم تعديل الملف:\n${argPath} (${fmtSize(Buffer.byteLength(content, 'utf8'))})\n🗂️ نسخة احتياطية محفوظة — لو صار خطأ استخدم:\n.استرجاع_ملف ${argPath}` +
                  (isCode ? '\n\n⚠️ لازم تعمل ريستارت للبوت عشان التعديل يشتغل فعلياً.' : '')
        }, { quoted: message });
    } catch (e) {
        await safeSend(sock, chatId, { text: `❌ فشل التعديل: ${e.message}` }, { quoted: message });
    }
}

// ── استرجاع آخر نسخة قبل التعديل (.bak) ──
async function handleRestoreFile(sock, chatId, senderId, rawText, message, isOwner) {
    if (!isOwner(senderId)) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
        return;
    }

    const argPath = rawText.replace(/^\.استرجاع_ملف\s*/, '').trim();
    if (!argPath) {
        await safeSend(sock, chatId, { text: '❌ الصيغة: .استرجاع_ملف <المسار>' }, { quoted: message });
        return;
    }

    const target = resolvePath(argPath);
    const bak = backupPath(target);
    if (!fs.existsSync(bak)) {
        await safeSend(sock, chatId, { text: `❌ ماكو نسخة احتياطية محفوظة لهذا الملف:\n${argPath}` }, { quoted: message });
        return;
    }

    try {
        fs.copyFileSync(bak, target);
        const isCode = target.endsWith('.js');
        await safeSend(sock, chatId, {
            text: `✅ تم استرجاع النسخة السابقة من:\n${argPath}` + (isCode ? '\n\n⚠️ لازم تعمل ريستارت للبوت عشان يشتغل فعلياً.' : '')
        }, { quoted: message });
    } catch (e) {
        await safeSend(sock, chatId, { text: `❌ فشل الاسترجاع: ${e.message}` }, { quoted: message });
    }
}

// ── حذف ملف (ملفات فقط، مو مجلدات — للأمان) ──
async function handleDeleteFile(sock, chatId, senderId, rawText, message, isOwner) {
    if (!isOwner(senderId)) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
        return;
    }

    const argPath = rawText.replace(/^\.حذف_ملف\s*/, '').trim();
    if (!argPath) {
        await safeSend(sock, chatId, { text: '❌ الصيغة: .حذف_ملف <المسار>' }, { quoted: message });
        return;
    }

    const target = resolvePath(argPath);
    if (!fs.existsSync(target)) {
        await safeSend(sock, chatId, { text: `❌ المسار غير موجود:\n${argPath}` }, { quoted: message });
        return;
    }
    if (fs.statSync(target).isDirectory()) {
        await safeSend(sock, chatId, { text: `❌ هذا مجلد مو ملف — احذفه يدوياً بـ.ترمنال rm -r لو متأكد` }, { quoted: message });
        return;
    }

    try {
        fs.unlinkSync(target);
        await safeSend(sock, chatId, { text: `✅ تم حذف الملف:\n${argPath}` }, { quoted: message });
    } catch (e) {
        await safeSend(sock, chatId, { text: `❌ فشل الحذف: ${e.message}` }, { quoted: message });
    }
}

// ── تغيير اسم / نقل ملف: .تسمية_ملف <المسار القديم> <المسار الجديد> ──
async function handleRenameFile(sock, chatId, senderId, rawText, message, isOwner) {
    if (!isOwner(senderId)) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
        return;
    }

    const parts = rawText.replace(/^\.تسمية_ملف\s*/, '').trim().split(/\s+/);
    const [oldArg, newArg] = parts;
    if (!oldArg || !newArg) {
        await safeSend(sock, chatId, { text: '❌ الصيغة: .تسمية_ملف <المسار القديم> <المسار الجديد>' }, { quoted: message });
        return;
    }

    const oldTarget = resolvePath(oldArg);
    const newTarget = resolvePath(newArg);

    if (!fs.existsSync(oldTarget)) {
        await safeSend(sock, chatId, { text: `❌ الملف غير موجود:\n${oldArg}` }, { quoted: message });
        return;
    }
    if (fs.existsSync(newTarget)) {
        await safeSend(sock, chatId, { text: `⚠️ يوجد ملف بنفس الاسم الجديد مسبقاً:\n${newArg}` }, { quoted: message });
        return;
    }

    try {
        fs.mkdirSync(path.dirname(newTarget), { recursive: true });
        fs.renameSync(oldTarget, newTarget);
        await safeSend(sock, chatId, { text: `✅ تم:\n${oldArg}\n⬇️\n${newArg}` }, { quoted: message });
    } catch (e) {
        await safeSend(sock, chatId, { text: `❌ فشل: ${e.message}` }, { quoted: message });
    }
}

module.exports = {
    handleViewFiles,
    handleCreateFile,
    handleEditFile,
    handleDeleteFile,
    handleRenameFile,
    handleRestoreFile,
};
