/**
 * فعالية التفكيك
 * البوت يكتب الكلمة كاملة والأول يفككها بمسافات يفوز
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
    "سايتاما", "جينوس", "نيتيرو", "بيتو", "إيلومي", "كورولو", "دوفلامينجو", "شانكس"
];

const dismantleGames = {};

function getGame(chatId) {
    if (!dismantleGames[chatId]) {
        dismantleGames[chatId] = {
            active: false,
            currentWord: '',
            currentAnswer: '',
            roundActive: false,
            winner: null,
            roundTimeout: null,
            ignoreAnswersUntil: 0,
        };
    }
    return dismantleGames[chatId];
}

function dismantleWord(word) {
    return [...word].join(' ');
}

function normalizeAnswer(text) {
    return text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')       // حركات لاتينية (احتياط)
        .replace(/[\u064B-\u065F\u0670]/g, '') // حركات عربية (تشكيل) - كانت مفقودة
        .replace(/[\u0640]/g, '')              // إزالة التطويل (ـ)
        .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '') // حروف مخفية/اتجاه من لوحات مفاتيح بعض الجوالات
        .replace(/[إأآا]/g, 'ا')
        .replace(/[ى]/g, 'ي')
        .replace(/\s+/g, ' ')
        .toLowerCase()
        .trim();
}

function isDismantleGameActive(chatId) {
    return dismantleGames[chatId]?.active === true;
}

async function startDismantleGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (isDismantleGameActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ فعالية التفكيك مفعلة بالفعل.' });
        return false;
    }

    const g = getGame(chatId);
    g.active = true;
    g.ignoreAnswersUntil = 0;

    await safeSend(sock, chatId, {
        text: '🔡 *بدأت فعالية التفكيك!*\nسأعطيكم اسم شخصية أنمي، ومن يفككها بمسافات بين كل حرف أول يفوز!\nمثال: كاكاشي ← ك ا ك ا ش ي'
    });

    setTimeout(() => nextDismantleRound(sock, chatId), 3000);
    return true;
}

async function stopDismantleGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (!isDismantleGameActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ لا توجد فعالية تفكيك نشطة.' });
        return false;
    }

    const g = getGame(chatId);
    g.active = false;
    g.roundActive = false;
    if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }
    delete dismantleGames[chatId];

    await safeSend(sock, chatId, { text: '🛑 *تم إيقاف فعالية التفكيك.*' });
    return true;
}

async function nextDismantleRound(sock, chatId) {
    const g = getGame(chatId);
    if (!g.active) return;

    const word = wordList[Math.floor(Math.random() * wordList.length)];
    g.currentWord = word;
    g.currentAnswer = dismantleWord(word);
    g.roundActive = true;
    g.winner = null;

    await safeSend(sock, chatId, {
        text: `🔡 *فكّك الكلمة:*\n\n✏️ ${word}\n\n⏳ لديكم 30 ثانية`
    });

    if (g.roundTimeout) clearTimeout(g.roundTimeout);
    g.roundTimeout = setTimeout(async () => {
        if (g.roundActive && g.active) {
            g.roundActive = false;
            await safeSend(sock, chatId, {
                text: `⏰ *انتهى الوقت!*\n✅ الإجابة كانت: ${g.currentAnswer}\n\n🔄 جولة جديدة قريباً...`
            });
            setTimeout(() => { if (g.active) nextDismantleRound(sock, chatId); }, 4000);
        }
    }, 30000);
}

async function checkDismantleAnswer(sock, message) {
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
        const nextAnswer = dismantleWord(nextWord);

        let pointsNote = '';
        if (isRegistered(senderId, chatId)) {
            awardGameWin(senderId, 'dismantle', chatId);
            pointsNote = `\n💰 +${GAME_POINTS.dismantle} نقطة للمتجر`;
        }

        await safeSend(sock, chatId, {
            text: `🏆 *@${userNum} فاز!* 🎉\n✅ الإجابة: ${g.currentAnswer}${pointsNote}\n\n🔡 *الكلمة التالية:*\n✏️ ${nextWord}\n⏳ لديكم 30 ثانية`,
            mentions: [senderId]
        });

        g.currentWord = nextWord;
        g.currentAnswer = nextAnswer;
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
                setTimeout(() => { if (g.active) nextDismantleRound(sock, chatId); }, 4000);
            }
        }, 30000);
    }
}

// إيقاف فوري بدون فحص صلاحيات ولا رسالة — يُستخدم داخلياً عند إيقاف البوت بـ .إيقاف
function forceStopDismantleGame(chatId) {
    if (!isDismantleGameActive(chatId)) return false;
    const g = getGame(chatId);
    g.active = false;
    g.roundActive = false;
    if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }
    delete dismantleGames[chatId];
    return true;
}

module.exports = { startDismantleGame, stopDismantleGame, forceStopDismantleGame, checkDismantleAnswer, isDismantleGameActive };
