/**
 * نظام النخبة
 * النخبة هم الوحيدين الي يرد عليهم البوت
 * ومسموح لهم يعدلوا الإعدادات
 * وما ينطردوا أو تُحذف رسائلهم
 * ملاحظة: إضافة/إزالة أعضاء النخبة صلاحية المؤسس فقط — النخبة أنفسهم ما يقدرون
 */
const { addElite, removeElite, getEliteUsers, isOwner } = require('../lib/db');
const { safeSend } = require('../lib/safeSend');

async function handleEliteCommand(sock, chatId, message, args, senderId) {
    if (!args) {
        const elites = getEliteUsers();
        const list = elites.length > 0
            ? elites.map(j => `• @${j.split('@')[0]}`).join('\n')
            : 'لا يوجد أعضاء في النخبة';

        await safeSend(sock, chatId, {
            text: `👑 *نظام النخبة*\n\n` +
                `*الأعضاء الحاليون:*\n${list}\n\n` +
                `*الأوامر:*\n` +
                `.نخبة اضف @شخص - إضافة للنخبة (المؤسس فقط)\n` +
                `.نخبة ازل @شخص - إزالة من النخبة (المؤسس فقط)\n` +
                `.نخبة قائمة - قائمة النخبة`,
            mentions: getEliteUsers()
        }, { quoted: message });
        return;
    }

    const parts = args.trim().split(/\s+/);
    const action = parts[0];

    // الحصول على الشخص المذكور أو الرد عليه
    const mentioned = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
    const quotedParticipant = message.message?.extendedTextMessage?.contextInfo?.participant;
    const targetJid = mentioned[0] || quotedParticipant;

    if (action === 'add' || action === 'اضف') {
        if (!isOwner(senderId)) {
            await safeSend(sock, chatId, { text: '❌ إضافة النخبة للمؤسس فقط' }, { quoted: message });
            return;
        }
        if (!targetJid) {
            await safeSend(sock, chatId, { text: '❌ منشن الشخص أو رد على رسالته' }, { quoted: message });
            return;
        }
        // المؤسس فوق النخبة، ما يحتاج يُضاف
        if (isOwner(targetJid)) {
            await safeSend(sock, chatId, { text: '⚠️ المؤسس فوق النخبة بالأصل' }, { quoted: message });
            return;
        }
        addElite(targetJid);
        await safeSend(sock, chatId, {
            text: `✅ تمت إضافة @${targetJid.split('@')[0]} إلى النخبة 👑`,
            mentions: [targetJid]
        }, { quoted: message });
    }
    else if (action === 'remove' || action === 'ازل') {
        if (!isOwner(senderId)) {
            await safeSend(sock, chatId, { text: '❌ إزالة النخبة للمؤسس فقط' }, { quoted: message });
            return;
        }
        if (!targetJid) {
            await safeSend(sock, chatId, { text: '❌ منشن الشخص أو رد على رسالته' }, { quoted: message });
            return;
        }
        // المؤسس لا يُزال من النخبة أبداً
        if (isOwner(targetJid)) {
            await safeSend(sock, chatId, { text: '❌ ما يمكن إزالة المؤسس من النخبة' }, { quoted: message });
            return;
        }
        removeElite(targetJid);
        await safeSend(sock, chatId, {
            text: `✅ تمت إزالة @${targetJid.split('@')[0]} من النخبة`,
            mentions: [targetJid]
        }, { quoted: message });
    }
    else if (action === 'list' || action === 'قائمة') {
        const elites = getEliteUsers();
        const list = elites.length > 0
            ? elites.map(j => `• @${j.split('@')[0]}`).join('\n')
            : 'لا يوجد أعضاء في النخبة';
        await safeSend(sock, chatId, {
            text: `👑 *قائمة النخبة:*\n\n${list}`,
            mentions: elites
        }, { quoted: message });
    }
    else {
        await safeSend(sock, chatId, { text: '❌ أمر غير صحيح. استخدم .نخبة للمساعدة' }, { quoted: message });
    }
}

module.exports = { handleEliteCommand };
