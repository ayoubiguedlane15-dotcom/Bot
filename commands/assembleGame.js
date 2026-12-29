/**
 * فعالية التركيب
 * البوت يكتب حروف الكلمة مفصولة والأول يركبها يفوز
 */
const { safeSend } = require('../lib/safeSend');
const { isElite } = require('../lib/db');
const { awardGameWin, isRegistered, GAME_WIN_POINTS, GAME_POINTS } = require('../lib/shopDb');

const wordList = [
    "لوفي", "زورو", "سانجي", "نامي", "روبين", "تشوبر", "فرانكي", "بروك",
    "ناروتو", "ساسكي", "ساكورا", "كاكاشي", "يتاتشي", "جيرايا", "تسونادي", "مادارا",
    "ميناتو", "غارا", "شيكامارو", "هيناتا", "باين", "إيتشيغو", "روكيا", "ايزن",
    "توشيرو", "غوكو", "فيجيتا", "غوهان", "ترانكس", "بيكولو", "فريزا", "برولي",
    "غون", "كيلوا", "كورابيكا", "هيسوكا", "ميرويم", "ايرين", "ميكاسا", "ارمين",
    "ليفاي", "ايروين", "هانجي", "راينر", "تانجيرو", "نيزوكو", "زينيتسو", "اينوسكي",
    "توميوكا", "شينوبو", "رينغوكو", "موزان", "اكازا", "ميدوريا", "باكوغو", "تودوروكي",
    "سايتاما", "جينوس", "لاك", "كيلوا", "نيتيرو", "بيتو", "ايلومي", "كورولو"
];

const assembleGames = {};

function getGame(chatId) {
    if (!assembleGames[chatId]) {
        assembleGames[chatId] = {
            active: false,
            currentWord: '',
            roundActive: false,
            winner: null,
            roundTimeout: null,
            ignoreAnswersUntil: 0,
        };
    }
    return assembleGames[chatId];
}

function normalizeText(text) {
    return text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')       // حركات لاتينية (احتياط)
        .replace(/[\u064B-\u065F\u0670]/g, '') // حركات عربية (تشكيل) - كانت مفقودة
        .replace(/[\u0640]/g, '')              // إزالة التطويل (ـ)
        .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '') // حروف مخفية/اتجاه من لوحات مفاتيح بعض الجوالات
        .replace(/[إأآا]/g, 'ا')
        .replace(/[ى]/g, 'ي')
        .replace(/\s+/g, ' ')                  // دمج المسافات المتعددة - كانت مفقودة (سبب رئيسي للمشكلة)
        .toLowerCase()
        .trim();
}

function shuffleWord(word) {
    // افصل الحروف وخلطها
    const letters = [...word];
    for (let i = letters.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [letters[i], letters[j]] = [letters[j], letters[i]];
    }
    // تأكد إنها مختلفة عن الأصل
    if (letters.join('') === word && word.length > 1) {
        [letters[0], letters[1]] = [letters[1], letters[0]];
    }
    return letters.join(' ');
}

function isAssembleGameActive(chatId) {
    return assembleGames[chatId]?.active === true;
}

async function startAssembleGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (isAssembleGameActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ فعالية التركيب مفعلة بالفعل.' });
        return false;
    }

    const g = getGame(chatId);
    g.active = true;
    g.ignoreAnswersUntil = 0;

    await safeSend(sock, chatId, {
        text: '🧩 *بدأت فعالية التركيب!*\nسأعطيكم حروف شخصية أنمي مفصولة، ومن يركبها أول يفوز!'
    });

    setTimeout(() => nextAssembleRound(sock, chatId), 3000);
    return true;
}

async function stopAssembleGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (!isAssembleGameActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ لا توجد فعالية تركيب نشطة.' });
        return false;
    }

    const g = getGame(chatId);
    g.active = false;
    g.roundActive = false;
    if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }
    delete assembleGames[chatId];

    await safeSend(sock, chatId, { text: '🛑 *تم إيقاف فعالية التركيب.*' });
    return true;
}

async function nextAssembleRound(sock, chatId) {
    const g = getGame(chatId);
    if (!g.active) return;

    const word = wordList[Math.floor(Math.random() * wordList.length)];
    g.currentWord = word;
    g.roundActive = true;
    g.winner = null;

    const shuffled = shuffleWord(word);

    await safeSend(sock, chatId, {
        text: `🧩 *ركّب الكلمة:*\n\n✏️ ${shuffled}\n\n⏳ لديكم 30 ثانية`
    });

    if (g.roundTimeout) clearTimeout(g.roundTimeout);
    g.roundTimeout = setTimeout(async () => {
        if (g.roundActive && g.active) {
            g.roundActive = false;
            await safeSend(sock, chatId, {
                text: `⏰ *انتهى الوقت!*\n✅ الإجابة كانت: ${word}\n\n🔄 جولة جديدة قريباً...`
            });
            setTimeout(() => { if (g.active) nextAssembleRound(sock, chatId); }, 4000);
        }
    }, 30000);
}

async function checkAssembleAnswer(sock, message) {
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

    if (normalizeText(rawText) === normalizeText(g.currentWord)) {
        if (g.winner) return;
        g.winner = senderId;
        g.roundActive = false;
        g.ignoreAnswersUntil = Date.now() + 2000;

        if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }

        const userNum = senderId.split('@')[0];
        const nextWord = wordList[Math.floor(Math.random() * wordList.length)];
        const shuffled = shuffleWord(nextWord);

        let pointsNote = '';
        if (isRegistered(senderId, chatId)) {
            awardGameWin(senderId, 'assemble', chatId);
            pointsNote = `\n💰 +${GAME_POINTS.assemble} نقطة للمتجر`;
        }

        await safeSend(sock, chatId, {
            text: `🏆 *@${userNum} فاز!* 🎉\n✅ الإجابة: ${g.currentWord}${pointsNote}\n\n🧩 *الكلمة التالية:*\n✏️ ${shuffled}\n⏳ لديكم 30 ثانية`,
            mentions: [senderId]
        });

        g.currentWord = nextWord;
        g.roundActive = true;
        g.winner = null;
        setTimeout(() => { g.ignoreAnswersUntil = 0; }, 1000);

        if (g.roundTimeout) clearTimeout(g.roundTimeout);
        g.roundTimeout = setTimeout(async () => {
            if (g.roundActive && g.active) {
                g.roundActive = false;
                await safeSend(sock, chatId, {
                    text: `⏰ *انتهى الوقت!*\n✅ الإجابة كانت: ${g.currentWord}\n\n🔄 جولة جديدة قريباً...`
                });
                setTimeout(() => { if (g.active) nextAssembleRound(sock, chatId); }, 4000);
            }
        }, 30000);
    }
}

// إيقاف فوري بدون فحص صلاحيات ولا رسالة — يُستخدم داخلياً عند إيقاف البوت بـ .إيقاف
function forceStopAssembleGame(chatId) {
    if (!isAssembleGameActive(chatId)) return false;
    const g = getGame(chatId);
    g.active = false;
    g.roundActive = false;
    if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }
    delete assembleGames[chatId];
    return true;
}

module.exports = { startAssembleGame, stopAssembleGame, forceStopAssembleGame, checkAssembleAnswer, isAssembleGameActive };
