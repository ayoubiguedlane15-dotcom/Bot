/**
 * أمر ترمنال — ينفّذ أوامر شل مباشرة على سيرفر البوت ويرجّع المخرجات.
 * ⚠️ خطير جداً: هذا وصول كامل لنظام الملفات والعمليات بالكونتينر.
 * حصراً للمؤسس (isOwner) — يتحقق منها هذا الملف نفسه كمان (دفاع مضاعف)
 * حتى لو انسى أحد يحطها بـmain.js.
 */
const { exec } = require('child_process');
const path = require('path');
const { safeSend } = require('../lib/safeSend');

const TIMEOUT_MS = 25000;
const MAX_OUTPUT_CHARS = 3500;
const PROJECT_ROOT = path.join(__dirname, '..');

// حماية بسيطة من أوامر تدميرية بالغلط (مو حماية أمنية كاملة — بس تفادي كارثة كتابة خطأ)
const DANGEROUS_PATTERNS = [
    /rm\s+-rf\s+\/(?!home\/container)/i, // rm -rf / أو أي مسار جذر خارج مجلد البوت
    /rm\s+-rf\s+\*\s*$/i,
    /:\(\)\{.*:\|:&.*\};:/,              // fork bomb
    /mkfs\./i,
    />\s*\/dev\/sd/i,
];

function isDangerous(cmd) {
    return DANGEROUS_PATTERNS.some(re => re.test(cmd));
}

async function handleTerminalCommand(sock, chatId, senderId, rawText, message, isOwner) {
    if (!isOwner(senderId)) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمؤسس فقط' }, { quoted: message });
        return;
    }

    const cmd = rawText.replace(/^\.ترمنال\s*/, '').trim();
    if (!cmd) {
        await safeSend(sock, chatId, { text: '❌ اكتب الأمر بعد .ترمنال\nمثال: .ترمنال ls -la' }, { quoted: message });
        return;
    }

    if (isDangerous(cmd)) {
        await safeSend(sock, chatId, {
            text: '🛑 تم رفض هذا الأمر تلقائياً لأنه يشبه أمر تدميري خطير (زي حذف كامل النظام). لو متأكد فعلاً، نفذه يدوياً من السيرفر مباشرة.'
        }, { quoted: message });
        return;
    }

    await safeSend(sock, chatId, { text: `⏳ تنفيذ:\n\`\`\`${cmd}\`\`\`` }, { quoted: message });

    exec(cmd, { cwd: PROJECT_ROOT, timeout: TIMEOUT_MS, maxBuffer: 5 * 1024 * 1024 }, async (err, stdout, stderr) => {
        let output = '';
        if (stdout) output += stdout;
        if (stderr) output += (output ? '\n' : '') + stderr;
        if (err && !output) output = err.message;

        if (!output.trim()) {
            output = err ? `(انتهى بخطأ، بدون مخرجات)\nكود الخروج: ${err.code}` : '(تم التنفيذ بنجاح، بدون مخرجات)';
        }

        let truncatedNote = '';
        if (output.length > MAX_OUTPUT_CHARS) {
            output = output.slice(0, MAX_OUTPUT_CHARS);
            truncatedNote = '\n\n… (تم قص المخرجات لأنها طويلة)';
        }

        const statusIcon = err ? '❌' : '✅';
        await safeSend(sock, chatId, {
            text: `${statusIcon} *نتيجة:*\n\`\`\`${output}\`\`\`${truncatedNote}`
        }, { quoted: message });
    });
}

module.exports = { handleTerminalCommand };
