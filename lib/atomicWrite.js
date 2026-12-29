/**
 * كتابة آمنة (atomic) للملفات — تمنع تلف الملف لو انقطعت العملية بالمنتصف
 * (كراش، Restart، OOM، أي سبب).
 *
 * الفكرة: نكتب المحتوى بملف مؤقت أولاً، وبعد ما تخلص الكتابة بالكامل،
 * نستخدم rename (عملية ذرية على أنظمة الملفات القياسية — إما تصير كاملة
 * أو ما تصير إطلاقاً، ما فيه حالة نص-منفذة). لو انقطعت العملية أثناء
 * الكتابة للملف المؤقت، الملف الأصلي يضل بحاله ولا يتأثر إطلاقاً.
 */
const fs = require('fs');

function atomicWriteFileSync(filePath, data) {
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, filePath);
}

function atomicWriteFile(filePath, data, callback) {
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFile(tmp, data, (err) => {
        if (err) {
            fs.unlink(tmp, () => {});
            if (callback) return callback(err);
            return;
        }
        fs.rename(tmp, filePath, (renameErr) => {
            if (renameErr) fs.unlink(tmp, () => {});
            if (callback) callback(renameErr);
        });
    });
}

module.exports = { atomicWriteFileSync, atomicWriteFile };
