/**
 * نظام نسخ احتياطي بسيط لبيانات المتجر والإعدادات العامة.
 * - يأخذ نسخة كل ما تصير عملية حفظ، بس بحد أقصى مرة كل 30 دقيقة (عشان ما يثقل).
 * - يحتفظ بآخر MAX_BACKUPS نسخة بس (يحذف الأقدم تلقائياً).
 * - أوامر الاسترجاع بالبوت (.استرجاع بيانات) تقرأ من هالمجلد.
 *
 * ⚠️ كل عمليات القراءة/الكتابة هنا async (fs.promises) وليست Sync — لأن
 * shopData.json وحده صار يتجاوز 700KB+ ويكبر مع الوقت، وكانت نسخة الـ Sync
 * القديمة تجمّد event loop العملية بالكامل (المشترك بين الأساسي وكل الأرقام
 * الثانوية) كل ما تشتغل، وهذا التجميد يكبر مع نمو حجم البيانات — بالضبط نمط
 * "بطء تدريجي بعد مدة تشغيل + تعطل أوامر + تقطّع اتصال حتى بالرقم الأساسي".
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const BACKUP_DIR = path.join(__dirname, '..', 'data', 'backups');
const MIN_INTERVAL_MS = 30 * 60 * 1000; // نسخة كل 30 دقيقة كحد أقصى
const MAX_BACKUPS = 1; // آخر 12 نسخة (~6 ساعات لو كل 30 دقيقة)

let lastBackupAt = 0;
let _backupInProgress = false;

function ensureDir() {
    if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

function pad(n) { return String(n).padStart(2, '0'); }

function timestampName() {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

/**
 * ياخذ نسخة احتياطية من ملف بيانات المتجر والإعدادات العامة سوا بملف واحد.
 * throttled: ما يسوي نسخة إلا لو مر MIN_INTERVAL_MS من آخر نسخة، إلا لو force=true.
 * async بالكامل — يرجع Promise<string|null> (اسم الملف أو null لو فشل/متجاوز).
 */
async function maybeBackup(force = false) {
    const now = Date.now();
    if (!force && now - lastBackupAt < MIN_INTERVAL_MS) return null;
    if (_backupInProgress) return null; // يمنع تداخل نسختين بنفس اللحظة
    lastBackupAt = now;
    _backupInProgress = true;

    try {
        ensureDir();
        const shopPath = path.join(__dirname, '..', 'data', 'shopData.json');
        const botPath = path.join(__dirname, '..', 'data', 'botData.json');
        const farmPath = path.join(__dirname, '..', 'data', 'farmData.json');
        const kingdomPath = path.join(__dirname, '..', 'data', 'kingdomData.json');
        const factoryPath = path.join(__dirname, '..', 'data', 'factoryData.json');

        const [shopRaw, botRaw, farmRaw, kingdomRaw, factoryRaw] = await Promise.all([
            fsp.readFile(shopPath, 'utf8').catch(() => null),
            fsp.readFile(botPath, 'utf8').catch(() => null),
            fsp.readFile(farmPath, 'utf8').catch(() => null),
            fsp.readFile(kingdomPath, 'utf8').catch(() => null),
            fsp.readFile(factoryPath, 'utf8').catch(() => null),
        ]);

        const snapshot = {
            takenAt: new Date().toISOString(),
            shopData: shopRaw ? JSON.parse(shopRaw) : null,
            botData: botRaw ? JSON.parse(botRaw) : null,
            farmData: farmRaw ? JSON.parse(farmRaw) : null,
            kingdomData: kingdomRaw ? JSON.parse(kingdomRaw) : null,
            factoryData: factoryRaw ? JSON.parse(factoryRaw) : null,
        };

        // لو الملف الحالي نفسه تالف (JSON ناقص)، ما نسوي نسخة فاضية تكتب فوق نسخة سليمة قديمة
        if (snapshot.shopData === null && snapshot.botData === null && snapshot.farmData === null) return null;

        const filename = `backup-${timestampName()}.json`;
        const filepath = path.join(BACKUP_DIR, filename);
        const tmp = `${filepath}.${process.pid}.tmp`;
        await fsp.writeFile(tmp, JSON.stringify(snapshot));
        await fsp.rename(tmp, filepath);

        await rotateOldBackups();
        return filename;
    } catch (e) {
        console.error('[BACKUP] فشل أخذ نسخة احتياطية:', e.message);
        return null;
    } finally {
        _backupInProgress = false;
    }
}

async function rotateOldBackups() {
    try {
        const files = (await fsp.readdir(BACKUP_DIR))
            .filter(f => f.startsWith('backup-') && f.endsWith('.json'))
            .sort(); // أسماء الملفات مرتبة زمنياً (timestamp بالاسم)
        while (files.length > MAX_BACKUPS) {
            const oldest = files.shift();
            await fsp.unlink(path.join(BACKUP_DIR, oldest)).catch(() => {});
        }
    } catch (e) { /* تجاهل */ }
}

function listBackups() {
    try {
        ensureDir();
        return fs.readdirSync(BACKUP_DIR)
            .filter(f => f.startsWith('backup-') && f.endsWith('.json'))
            .sort()
            .reverse(); // الأحدث أول
    } catch (e) {
        return [];
    }
}

/**
 * يرجع بيانات المتجر والإعدادات العامة من نسخة احتياطية معينة (بدون ما يكتبها للملف).
 */
async function readBackup(filename) {
    const filepath = path.join(BACKUP_DIR, filename);
    try {
        const raw = await fsp.readFile(filepath, 'utf8');
        return JSON.parse(raw);
    } catch (e) {
        return null;
    }
}

/**
 * يستعيد نسخة احتياطية معينة ويكتبها فوق الملفات الحالية (بشكل آمن atomic).
 * قبل الاستعادة ياخذ نسخة "طوارئ" من الوضع الحالي أول، عشان لو الاسترجاع غلط نقدر نرجع.
 */
async function restoreBackup(filename) {
    const snap = await readBackup(filename);
    if (!snap) return { ok: false, error: 'الملف غير موجود أو تالف' };

    // نسخة طوارئ من الوضع الحالي قبل الاستبدال
    await maybeBackup(true);

    const shopPath = path.join(__dirname, '..', 'data', 'shopData.json');
    const botPath = path.join(__dirname, '..', 'data', 'botData.json');
    const farmPath = path.join(__dirname, '..', 'data', 'farmData.json');
    const kingdomPath = path.join(__dirname, '..', 'data', 'kingdomData.json');
    const factoryPath = path.join(__dirname, '..', 'data', 'factoryData.json');

    try {
        if (snap.shopData) {
            const tmp = `${shopPath}.${process.pid}.tmp`;
            await fsp.writeFile(tmp, JSON.stringify(snap.shopData));
            await fsp.rename(tmp, shopPath);
        }
        if (snap.botData) {
            const tmp = `${botPath}.${process.pid}.tmp`;
            await fsp.writeFile(tmp, JSON.stringify(snap.botData));
            await fsp.rename(tmp, botPath);
        }
        if (snap.farmData) {
            const tmp = `${farmPath}.${process.pid}.tmp`;
            await fsp.writeFile(tmp, JSON.stringify(snap.farmData));
            await fsp.rename(tmp, farmPath);
        }
        if (snap.kingdomData) {
            const tmp = `${kingdomPath}.${process.pid}.tmp`;
            await fsp.writeFile(tmp, JSON.stringify(snap.kingdomData));
            await fsp.rename(tmp, kingdomPath);
        }
        if (snap.factoryData) {
            const tmp = `${factoryPath}.${process.pid}.tmp`;
            await fsp.writeFile(tmp, JSON.stringify(snap.factoryData));
            await fsp.rename(tmp, factoryPath);
        }
        return { ok: true, takenAt: snap.takenAt };
    } catch (e) {
        return { ok: false, error: e.message };
    }
}

module.exports = { maybeBackup, listBackups, restoreBackup, readBackup };
