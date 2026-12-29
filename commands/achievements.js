const { safeSend } = require('../lib/safeSend');
const { getStatus, formatList } = require('../lib/achievements');
const { getInventory, getUser, isRegistered } = require('../lib/shopDb');

async function handleAchievements(sock, chatId, senderJid, rawText, message) {
    if (!isRegistered(senderJid)) {
        await safeSend(sock, chatId, { text:'❌ سجّل نفسك أولاً بـ *.تسجيل <لقبك>*' }, { quoted:message });
        return;
    }
    const status = getStatus(senderJid, getInventory(chatId));
    if (!status) return;
    const onlyDaily = /يومي/.test(rawText || '');
    const earned = status.earned;
    const total = status.permanent.filter(a=>a.claimed).length + status.daily.filter(a=>a.claimed).length;
    const user = getUser(senderJid, chatId);

    await safeSend(sock, chatId, {
        text:
`┏━━━━━━━━━━━━━━┓
       🏆 *إنجازاتي*
┗━━━━━━━━━━━━━━┛
👤 *${user.nickname}*
🏅 الإنجازات المكتملة: *${total}*
💰 النقاط: *${user.coins}*

${formatList(status, onlyDaily)}

━━━━━━━━━━━━━━━
💡 الإنجازات الدائمة لا تختفي، والإنجازات اليومية تتجدد كل يوم.
📌 أمر مختصر: *.انجازات يومية*`,
    }, { quoted: message });
}

module.exports = { handleAchievements };
