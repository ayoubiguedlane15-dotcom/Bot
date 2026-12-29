/**
 * فعالية الإيموجيات
 * البوت يرسل إيموجي عشوائي، وأول واحد يرسل نفس الإيموجي (بالضبط) يفوز
 */
const { safeSend } = require('../lib/safeSend');
const { awardGameWin, isRegistered, GAME_WIN_POINTS, GAME_POINTS } = require('../lib/shopDb');

const emojiList = [
    '😀', '😂', '😍', '😎', '🤔', '😱', '😴', '🥳', '😭', '😡',
    '👻', '🤖', '👽', '🎃', '💀', '🔥', '⭐', '🌈', '⚡', '💥',
    '🍕', '🍔', '🍟', '🍩', '🍦', '🍉', '🍇', '🍓', '🥑', '🍎',
    '⚽', '🏀', '🏈', '🎾', '🎮', '🎲', '🎯', '🎸', '🎉', '🎁',
    '🐶', '🐱', '🦁', '🐼', '🐵', '🦄', '🐸', '🦅', '🐢', '🐙',
    '🚀', '✈️', '🚗', '🚲', '⏰', '💡', '🔑', '💎', '🏆', '⚔️',
    '😇', '🥶', '🤯', '🥴', '🤠', '🥸', '😈', '👑', '💪', '🙏',
    '🍒', '🍋', '🍌', '🥭', '🍍', '🥥', '🌽', '🥕', '🍞', '🧀',
    '🐯', '🐺', '🦊', '🐨', '🐷', '🐮', '🐔', '🦋', '🐝', '🐬',
    '🌙', '☀️', '☁️', '❄️', '🌊', '🌵', '🌴', '🌸', '🍀', '🎵',
];

const emojiGames = {};

function getGame(chatId) {
    if (!emojiGames[chatId]) {
        emojiGames[chatId] = {
            active: false,
            currentEmoji: '',
            roundActive: false,
            winner: null,
            roundTimeout: null,
            ignoreAnswersUntil: 0,
        };
    }
    return emojiGames[chatId];
}

function normalizeEmoji(text) {
    return text
        .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF\uFE0F]/g, '') // حروف مخفية/اتجاه + variation selector
        .trim();
}

function isEmojiGameActive(chatId) {
    return emojiGames[chatId]?.active === true;
}

async function startEmojiGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (isEmojiGameActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ فعالية الإيموجيات مفعلة بالفعل.' });
        return false;
    }

    const g = getGame(chatId);
    g.active = true;
    g.ignoreAnswersUntil = 0;

    await safeSend(sock, chatId, {
        text: '😀 *بدأت فعالية الإيموجيات!*\nسأرسل إيموجي، وأول من يرسل نفس الإيموجي يفوز!'
    });

    setTimeout(() => nextEmojiRound(sock, chatId), 3000);
    return true;
}

async function stopEmojiGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (!isEmojiGameActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ لا توجد فعالية إيموجيات نشطة.' });
        return false;
    }

    const g = getGame(chatId);
    g.active = false;
    g.roundActive = false;
    if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }
    delete emojiGames[chatId];

    await safeSend(sock, chatId, { text: '🛑 *تم إيقاف فعالية الإيموجيات.*' });
    return true;
}

// إيقاف فوري بدون فحص صلاحيات ولا رسالة — يُستخدم داخلياً عند إيقاف البوت بـ .إيقاف
function forceStopEmojiGame(chatId) {
    if (!isEmojiGameActive(chatId)) return false;
    const g = getGame(chatId);
    g.active = false;
    g.roundActive = false;
    if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }
    delete emojiGames[chatId];
    return true;
}

async function nextEmojiRound(sock, chatId) {
    const g = getGame(chatId);
    if (!g.active) return;

    const emoji = emojiList[Math.floor(Math.random() * emojiList.length)];
    g.currentEmoji = emoji;
    g.roundActive = true;
    g.winner = null;

    await safeSend(sock, chatId, {
        text: `😀 *أرسل هذا الإيموجي بالضبط:*\n\n${emoji}\n\n⏳ لديكم 20 ثانية`
    });

    if (g.roundTimeout) clearTimeout(g.roundTimeout);
    g.roundTimeout = setTimeout(async () => {
        if (g.roundActive && g.active) {
            g.roundActive = false;
            await safeSend(sock, chatId, {
                text: `⏰ *انتهى الوقت!*\n✅ الإيموجي كان: ${g.currentEmoji}\n\n🔄 جولة جديدة قريباً...`
            });
            setTimeout(() => { if (g.active) nextEmojiRound(sock, chatId); }, 4000);
        }
    }, 20000);
}

async function checkEmojiAnswer(sock, message) {
    const chatId = message.key.remoteJid;
    const g = getGame(chatId);

    if (!g.roundActive || !g.active) return;
    if (Date.now() < g.ignoreAnswersUntil) return;

    const rawText = (
        message.message?.conversation ||
        message.message?.extendedTextMessage?.text || ''
    ).trim();
    if (!rawText) return;

    const senderId = message.key.participant || message.key.remoteJid;

    if (normalizeEmoji(rawText) === normalizeEmoji(g.currentEmoji)) {
        if (g.winner) return;
        g.winner = senderId;
        g.roundActive = false;
        g.ignoreAnswersUntil = Date.now() + 2000;

        if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }

        const userNum = senderId.split('@')[0];
        const nextEmoji = emojiList[Math.floor(Math.random() * emojiList.length)];

        let pointsNote = '';
        if (isRegistered(senderId, chatId)) {
            awardGameWin(senderId, 'emoji', chatId);
            pointsNote = `\n💰 +${GAME_POINTS.emoji} نقطة للمتجر`;
        }

        await safeSend(sock, chatId, {
            text: `🏆 *@${userNum} فاز!* 🎉\n✅ الإيموجي: ${g.currentEmoji}${pointsNote}\n\n😀 *الإيموجي التالي:*\n${nextEmoji}\n⏳ لديكم 20 ثانية`,
            mentions: [senderId]
        });

        g.currentEmoji = nextEmoji;
        g.roundActive = true;
        g.winner = null;
        setTimeout(() => { g.ignoreAnswersUntil = 0; }, 1000);

        if (g.roundTimeout) clearTimeout(g.roundTimeout);
        g.roundTimeout = setTimeout(async () => {
            if (g.roundActive && g.active) {
                g.roundActive = false;
                await safeSend(sock, chatId, {
                    text: `⏰ *انتهى الوقت!*\n✅ الإيموجي كان: ${g.currentEmoji}\n\n🔄 جولة جديدة قريباً...`
                });
                setTimeout(() => { if (g.active) nextEmojiRound(sock, chatId); }, 4000);
            }
        }, 20000);
    }
}

module.exports = { startEmojiGame, stopEmojiGame, forceStopEmojiGame, checkEmojiAnswer, isEmojiGameActive, emojiList };
