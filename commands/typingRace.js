const { isElite } = require('../lib/db');
const { safeSend } = require('../lib/safeSend');
const { awardGameWin, isRegistered, GAME_WIN_POINTS, GAME_POINTS } = require('../lib/shopDb');

const wordList = [
    "لوفي", "زورو", "سانجي", "نامي", "روبين", "اسوب", "تشوبر", "فرانكي", "بروك", "جيمبي",
    "إيس", "سابو", "شانكس", "لاو", "كيد", "دوفلامينجو", "كروكودايل", "تيتش", "ميهوك", "إيس",
    "ناروتو", "ساسكي", "ساكورا", "كاكاشي", "إيتاشي", "جيريا", "تسونادي", "أوروتشيمارو", "مادارا", "أوبيتو",
    "ميناتو", "كوشينا", "غارا", "شيكامارو", "هيناتا", "نيجي", "باين", "إيتشيجو", "روكيا", "أوريهيمي",
    "إيشيدا", "رينجي", "بياكويا", "أيزن", "كينباتشي", "توشيرو", "أولكيورا", "غريمجو", "غوكو", "فيجيتا",
    "غوهان", "ترانكس", "بيكولو", "كوريرين", "فريزا", "سيل", "ماجين بو", "بيروس", "ويس", "برولي",
    "غون", "كيلوا", "كورابيكا", "ليوريو", "هيسوكا", "كورولو", "إيلومي", "ميرويم", "نيتيرو", "بيتو",
    "إيرين", "ميكاسا", "آرمين", "ليفاي", "إرفين", "هانجي", "راينر", "بيرتولدت", "أني", "زيغ",
    "تانجيرو", "نيزوكو", "زينيتسو", "إينوسكي", "توميوكا", "شينوبو", "رينغوكو", "أوزوي", "موزان", "أكازا",
    "ميدوريا", "باكوغو", "تودوروكي", "أول مايت", "آيزاوا", "شيغاراكي", "دابي", "توجا", "سايتاما", "جينوس"
];

// كل جروب عنده state مستقل
const games = {};

function getGame(chatId) {
    if (!games[chatId]) {
        games[chatId] = {
            active: false,
            currentWord: '',
            roundActive: false,
            winner: null,
            roundTimeout: null,
            activePlayers: new Set(),
            ignoreAnswersUntil: 0,
            messageQueue: [],
            isProcessing: false,
            lastMessageTime: 0,
            roundCounter: 0,
        };
    }
    return games[chatId];
}

const MIN_DELAY_BETWEEN_MSGS = 1;

async function processQueue(sock, chatId) {
    const g = getGame(chatId);
    if (g.isProcessing) return;
    if (g.messageQueue.length === 0) return;

    g.isProcessing = true;

    const now = Date.now();
    const timeSinceLastMsg = now - g.lastMessageTime;
    if (timeSinceLastMsg < MIN_DELAY_BETWEEN_MSGS) {
        await new Promise(r => setTimeout(r, MIN_DELAY_BETWEEN_MSGS - timeSinceLastMsg));
    }

    const { content, resolve } = g.messageQueue.shift();
    try {
        await safeSend(sock, chatId, content);
        g.lastMessageTime = Date.now();
        if (resolve) resolve();
    } catch (error) {
        console.error(`[Queue] ❌ فشل:`, error.message);
        if (resolve) resolve();
    }

    g.isProcessing = false;
    if (g.messageQueue.length > 0) setTimeout(() => processQueue(sock, chatId), 100);
}

function sendWithQueue(sock, chatId, content) {
    return new Promise((resolve) => {
        const g = getGame(chatId);
        g.messageQueue.push({ content, resolve });
        if (!g.isProcessing) processQueue(sock, chatId);
    });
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

function cleanMemory(chatId) {
    const g = getGame(chatId);
    if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }
    g.winner = null;
    if (global.gc) global.gc();
}

function isGameActive(chatId) {
    return games[chatId]?.active === true;
}

function getGameChatId() {
    return null; // لم يعد مستخدماً، كل جروب مستقل
}

async function checkAnswer(sock, message) {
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
    g.activePlayers.add(senderId);

    if (normalizeText(rawText) === normalizeText(g.currentWord)) {
        if (g.winner) return;

        g.winner = senderId;
        g.roundActive = false;
        g.ignoreAnswersUntil = Date.now() + 2000;

        if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }

        const nextWord = wordList[Math.floor(Math.random() * wordList.length)];
        const userNum = senderId.split('@')[0];

        // منح نقاط المتجر للفائز (لو مسجل بالمتجر)
        let pointsNote = '';
        if (isRegistered(senderId, chatId)) {
            awardGameWin(senderId, 'typing', chatId);
            pointsNote = `\n💰 +${GAME_POINTS.typing} نقطة للمتجر`;
        }

        await sendWithQueue(sock, chatId, {
            text: `🏆 *@${userNum} فاز!* 🎉\n📖 الإجابة الصحيحة: ${g.currentWord}${pointsNote}\n\n⚡ *الكلمة التالية:*\n✍️ ${nextWord}`,
            mentions: [senderId]
        });

        g.currentWord = nextWord;
        g.roundActive = true;
        g.winner = null;
        setTimeout(() => { g.ignoreAnswersUntil = 0; }, 1000);

        const roundTime = Math.min(35000, 20000 + (g.activePlayers.size * 1000));
        g.roundTimeout = setTimeout(async () => {
            if (g.roundActive && g.active) {
                g.roundActive = false;
                await sendWithQueue(sock, chatId, {
                    text: `⏰ *انتهى الوقت!*\n✅ الإجابة كانت: ${g.currentWord}\n\n🔄 جولة جديدة قريباً...`
                });
                setTimeout(() => { if (g.active) nextRound(sock, chatId); }, 4000);
            }
        }, roundTime);
    }
}

async function stopGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: "❌ هذا الأمر للمشرفين والنخبة فقط." });
        return false;
    }
    if (!isGameActive(chatId)) {
        await safeSend(sock, chatId, { text: "⚠️ لا توجد لعبة نشطة في هذه المجموعة." });
        return false;
    }

    const g = getGame(chatId);
    g.active = false;
    g.roundActive = false;
    cleanMemory(chatId);
    g.activePlayers.clear();
    g.ignoreAnswersUntil = 0;
    delete games[chatId];

    await sendWithQueue(sock, chatId, { text: "🛑 *تم إيقاف لعبة السرعة.*" });
    return true;
}

async function startGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: "❌ هذا الأمر للمشرفين والنخبة فقط." });
        return false;
    }
    if (isGameActive(chatId)) {
        await safeSend(sock, chatId, { text: "⚠️ اللعبة مفعلة بالفعل في هذه المجموعة." });
        return false;
    }

    const g = getGame(chatId);
    cleanMemory(chatId);
    g.roundCounter = 0;
    g.activePlayers.clear();
    g.ignoreAnswersUntil = 0;
    g.active = true;

    await sendWithQueue(sock, chatId, {
        text: "🎮 *بدأت لعبة السرعة!*\n📖 سيتم عرض شخصية أنمي، ومن يكتب اسمها أسرع هو الفائز."
    });

    setTimeout(() => nextRound(sock, chatId), 4000);
    return true;
}

function nextRound(sock, chatId) {
    const g = getGame(chatId);
    if (!g.active) return;

    g.roundCounter++;
    if (g.roundCounter >= 5) {
        g.roundCounter = 0;
        cleanMemory(chatId);
        g.activePlayers.clear();
    }

    g.currentWord = wordList[Math.floor(Math.random() * wordList.length)];
    g.roundActive = true;
    g.winner = null;

    const roundTime = Math.min(35000, 20000 + (g.activePlayers.size * 1000));

    sendWithQueue(sock, chatId, {
        text: `⚡ *اكتب اسم هذه الشخصية أسرع:*\n✍️ ${g.currentWord}\n⏳ لديكم ${Math.round(roundTime / 1000)} ثانية`
    });

    if (g.roundTimeout) clearTimeout(g.roundTimeout);
    g.roundTimeout = setTimeout(async () => {
        if (g.roundActive && g.active) {
            g.roundActive = false;
            await sendWithQueue(sock, chatId, {
                text: `⏰ *انتهى الوقت!*\n✅ الإجابة كانت: ${g.currentWord}\n\n🔄 جولة جديدة قريباً...`
            });
            setTimeout(() => { if (g.active) nextRound(sock, chatId); }, 4000);
        }
    }, roundTime);
}

// إيقاف فوري بدون فحص صلاحيات ولا رسالة — يُستخدم داخلياً عند إيقاف البوت بـ .إيقاف
function forceStopGame(chatId) {
    if (!isGameActive(chatId)) return false;
    const g = getGame(chatId);
    g.active = false;
    g.roundActive = false;
    cleanMemory(chatId);
    g.activePlayers.clear();
    g.ignoreAnswersUntil = 0;
    delete games[chatId];
    return true;
}

module.exports = { startGame, stopGame, forceStopGame, checkAnswer, isGameActive, getGameChatId };
