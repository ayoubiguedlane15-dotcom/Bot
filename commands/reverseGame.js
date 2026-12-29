/**
 * فعالية عكس الكلمة 🔄
 * البوت يرسل اسم شخصية أنمي مقلوب (معكوس الحروف)، وأول من يخمن الاسم الصحيح يفوز
 */
const { safeSend } = require('../lib/safeSend');
const { awardGameWin, isRegistered, GAME_WIN_POINTS, GAME_POINTS } = require('../lib/shopDb');

const wordList = [
    "لوفي", "زورو", "سانجي", "نامي", "روبين", "تشوبر", "فرانكي", "بروك",
    "ناروتو", "ساسكي", "ساكورا", "كاكاشي", "ايتاتشي", "جيريا", "تسونادي", "مادارا",
    "ميناتو", "غارا", "شيكامارو", "هيناتا", "باين", "ايتشيغو", "روكيا", "ايزن",
    "توشيرو", "غوكو", "فيجيتا", "غوهان", "ترانكس", "بيكولو", "فريزا", "برولي",
    "غون", "كيلوا", "كورابيكا", "هيسوكا", "ميرويم", "ايرين", "ميكاسا", "ارمين",
    "ليفاي", "ايروين", "هانجي", "راينر", "تانجيرو", "نيزوكو", "زينيتسو", "اينوسكي",
    "توميوكا", "شينوبو", "رينغوكو", "موزان", "اكازا", "ميدوريا", "باكوغو", "تودوروكي",
    "سايتاما", "جينوس", "نيتيرو", "بيتو", "إيلومي", "كورولو", "دوفلامينجو", "شانكس",
    "اسونا", "كيريتو", "ليون", "ريم", "ايميليا", "سوبارو", "ماكيما", "دينجي",
    "باور", "اكي", "غوجو", "ايتادوري", "ميغومي", "نوبارا", "سوكونا", "ريوك"
];

const reverseGames = {};

function getGame(chatId) {
    if (!reverseGames[chatId]) {
        reverseGames[chatId] = {
            active: false,
            currentWord: '',
            currentAnswer: '',
            roundActive: false,
            winner: null,
            roundTimeout: null,
            ignoreAnswersUntil: 0,
        };
    }
    return reverseGames[chatId];
}

function reverseWord(word) {
    return [...word].reverse().join('');
}

function normalizeAnswer(text) {
    return text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[\u064B-\u065F\u0670]/g, '')
        .replace(/[\u0640]/g, '')
        .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '')
        .replace(/[إأآا]/g, 'ا')
        .replace(/[ى]/g, 'ي')
        .replace(/\s+/g, ' ')
        .toLowerCase()
        .trim();
}

function isReverseGameActive(chatId) {
    return reverseGames[chatId]?.active === true;
}

async function startReverseGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (isReverseGameActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ فعالية عكس الكلمة مفعلة بالفعل.' });
        return false;
    }

    const g = getGame(chatId);
    g.active = true;
    g.ignoreAnswersUntil = 0;

    await safeSend(sock, chatId, {
        text: '🔄 *بدأت فعالية عكس الكلمة!*\nسأرسل اسم شخصية أنمي مقلوب (معكوس)، ومن يخمن الاسم الصحيح أول واحد يفوز!\nمثال: يفول ← لوفي'
    });

    setTimeout(() => nextReverseRound(sock, chatId), 3000);
    return true;
}

async function stopReverseGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (!isReverseGameActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ لا توجد فعالية عكس كلمة نشطة.' });
        return false;
    }

    const g = getGame(chatId);
    g.active = false;
    g.roundActive = false;
    if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }
    delete reverseGames[chatId];

    await safeSend(sock, chatId, { text: '🛑 *تم إيقاف فعالية عكس الكلمة.*' });
    return true;
}

async function nextReverseRound(sock, chatId) {
    const g = getGame(chatId);
    if (!g.active) return;

    const word = wordList[Math.floor(Math.random() * wordList.length)];
    g.currentWord = word;
    g.currentAnswer = word;
    g.roundActive = true;
    g.winner = null;

    await safeSend(sock, chatId, {
        text: `🔄 *خمّن الاسم الأصلي:*\n\n✏️ ${reverseWord(word)}\n\n⏳ لديكم 30 ثانية`
    });

    if (g.roundTimeout) clearTimeout(g.roundTimeout);
    g.roundTimeout = setTimeout(async () => {
        if (g.roundActive && g.active) {
            g.roundActive = false;
            await safeSend(sock, chatId, {
                text: `⏰ *انتهى الوقت!*\n✅ الإجابة كانت: ${g.currentAnswer}\n\n🔄 جولة جديدة قريباً...`
            });
            setTimeout(() => { if (g.active) nextReverseRound(sock, chatId); }, 4000);
        }
    }, 30000);
}

async function checkReverseAnswer(sock, message) {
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

    if (normalizeAnswer(rawText) === normalizeAnswer(g.currentAnswer)) {
        if (g.winner) return;
        g.winner = senderId;
        g.roundActive = false;
        g.ignoreAnswersUntil = Date.now() + 2000;

        if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }

        const userNum = senderId.split('@')[0];
        const nextWord = wordList[Math.floor(Math.random() * wordList.length)];

        let pointsNote = '';
        if (isRegistered(senderId, chatId)) {
            awardGameWin(senderId, 'reverse', chatId);
            pointsNote = `\n💰 +${GAME_POINTS.reverse} نقطة للمتجر`;
        }

        await safeSend(sock, chatId, {
            text: `🏆 *@${userNum} فاز!* 🎉\n✅ الإجابة: ${g.currentAnswer}${pointsNote}\n\n🔄 *الكلمة التالية:*\n✏️ ${reverseWord(nextWord)}\n⏳ لديكم 30 ثانية`,
            mentions: [senderId]
        });

        g.currentWord = nextWord;
        g.currentAnswer = nextWord;
        g.roundActive = true;
        g.winner = null;
        setTimeout(() => { g.ignoreAnswersUntil = 0; }, 1000);

        if (g.roundTimeout) clearTimeout(g.roundTimeout);
        g.roundTimeout = setTimeout(async () => {
            if (g.roundActive && g.active) {
                g.roundActive = false;
                await safeSend(sock, chatId, {
                    text: `⏰ *انتهى الوقت!*\n✅ الإجابة كانت: ${g.currentAnswer}\n\n🔄 جولة جديدة قريباً...`
                });
                setTimeout(() => { if (g.active) nextReverseRound(sock, chatId); }, 4000);
            }
        }, 30000);
    }
}

// إيقاف فوري بدون فحص صلاحيات ولا رسالة — يُستخدم داخلياً عند إيقاف البوت بـ .إيقاف
function forceStopReverseGame(chatId) {
    if (!isReverseGameActive(chatId)) return false;
    const g = getGame(chatId);
    g.active = false;
    g.roundActive = false;
    if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }
    delete reverseGames[chatId];
    return true;
}

module.exports = { startReverseGame, stopReverseGame, forceStopReverseGame, checkReverseAnswer, isReverseGameActive };
