const { getGroupSetting, setGroupSetting } = require('../lib/db');
const { safeSend } = require('../lib/safeSend');

async function handleJoinEvent(sock, groupId, participants, update) {
    const config = getGroupSetting('welcome', groupId);
    if (!config || !config.enabled) return;

    let groupName = groupId;
    let groupMetadata = null;
    try {
        groupMetadata = await sock.groupMetadata(groupId);
        groupName = groupMetadata.subject;
    } catch (e) {}

    for (const participant of participants) {
        const pJid = typeof participant === 'string' ? participant : participant.id;
        const pNum = pJid.split('@')[0];
        let finalMsg = (config.message || `👋 *أهلاً وسهلاً!*\n\n@${pNum} انضم إلى *${groupName}* 🎉`)
            .replace(/{user}/g, `@${pNum}`).replace(/{group}/g, groupName);

        if (config.mentionAll === true && groupMetadata) {
            const allMembers = groupMetadata.participants.map(m => m.id);
            await safeSend(sock, groupId, { text: finalMsg, mentions: allMembers, contextInfo: { mentionedJid: allMembers } });
        } else {
            await safeSend(sock, groupId, { text: finalMsg, mentions: [pJid] });
        }
    }
}

async function handleLeaveEvent(sock, groupId, participants, update) {
    const config = getGroupSetting('goodbye', groupId);
    if (!config || !config.enabled) return;
    if (!!update.author || !!update.actor) return; // مطرود

    let groupName = groupId;
    try { const meta = await sock.groupMetadata(groupId); groupName = meta.subject; } catch (e) {}

    for (const participant of participants) {
        const pJid = typeof participant === 'string' ? participant : participant.id;
        const pNum = pJid.split('@')[0];
        const finalMsg = (config.message || `👋 *وداعاً!*\n\n@${pNum} غادر *${groupName}*`)
            .replace(/{user}/g, `@${pNum}`).replace(/{group}/g, groupName);
        await safeSend(sock, groupId, { text: finalMsg, mentions: [pJid] });
    }
}

async function handleWelcomeCommand(sock, chatId, message, args) {
    if (!args) {
        await safeSend(sock, chatId, { text: `*إعداد الترحيب*\n.ترحيب شغل - تفعيل\n.ترحيب طفي - إيقاف\n.ترحيب رسالة <نص>\n.ترحيب منشن شغل/طفي` }, { quoted: message });
        return;
    }

    const config = getGroupSetting('welcome', chatId) || { enabled: false, message: null, mentionAll: false };

    if (args === 'on' || args === 'شغل' || args === 'تفعيل') { config.enabled = true; setGroupSetting('welcome', chatId, config); await safeSend(sock, chatId, { text: '✅ تم تفعيل الترحيب' }, { quoted: message }); }
    else if (args === 'off' || args === 'طفي' || args === 'تعطيل') { config.enabled = false; setGroupSetting('welcome', chatId, config); await safeSend(sock, chatId, { text: '❌ تم إيقاف الترحيب' }, { quoted: message }); }
    else if (args.startsWith('setmsg ') || args.startsWith('رسالة ')) {
        const msg = args.split(/setmsg |رسالة /)[1];
        if (!msg) { await safeSend(sock, chatId, { text: '❌ حدد الرسالة' }, { quoted: message }); return; }
        config.message = msg.trim(); setGroupSetting('welcome', chatId, config); await safeSend(sock, chatId, { text: '✅ تم تعديل رسالة الترحيب' }, { quoted: message });
    }
    else if (args === 'mention on' || args === 'mention شغل' || args === 'منشن شغل') { config.mentionAll = true; setGroupSetting('welcome', chatId, config); await safeSend(sock, chatId, { text: '✅ تم تفعيل منشن الكل' }, { quoted: message }); }
    else if (args === 'mention off' || args === 'mention طفي' || args === 'منشن طفي') { config.mentionAll = false; setGroupSetting('welcome', chatId, config); await safeSend(sock, chatId, { text: '❌ تم إيقاف منشن الكل' }, { quoted: message }); }
    else { await safeSend(sock, chatId, { text: '❌ أمر غير صحيح' }, { quoted: message }); }
}

async function handleGoodbyeCommand(sock, chatId, message, args) {
    if (!args) {
        await safeSend(sock, chatId, { text: `*إعداد التوديع*\n.وداع شغل - تفعيل\n.وداع طفي - إيقاف\n.وداع رسالة <نص>` }, { quoted: message });
        return;
    }

    const config = getGroupSetting('goodbye', chatId) || { enabled: false, message: null };

    if (args === 'on' || args === 'شغل' || args === 'تفعيل') { config.enabled = true; setGroupSetting('goodbye', chatId, config); await safeSend(sock, chatId, { text: '✅ تم تفعيل التوديع' }, { quoted: message }); }
    else if (args === 'off' || args === 'طفي' || args === 'تعطيل') { config.enabled = false; setGroupSetting('goodbye', chatId, config); await safeSend(sock, chatId, { text: '❌ تم إيقاف التوديع' }, { quoted: message }); }
    else if (args.startsWith('setmsg ') || args.startsWith('رسالة ')) {
        const msg = args.split(/setmsg |رسالة /)[1];
        if (!msg) { await safeSend(sock, chatId, { text: '❌ حدد الرسالة' }, { quoted: message }); return; }
        config.message = msg.trim(); setGroupSetting('goodbye', chatId, config); await safeSend(sock, chatId, { text: '✅ تم تعديل رسالة التوديع' }, { quoted: message });
    }
    else { await safeSend(sock, chatId, { text: '❌ أمر غير صحيح' }, { quoted: message }); }
}

module.exports = { handleJoinEvent, handleLeaveEvent, handleWelcomeCommand, handleGoodbyeCommand };