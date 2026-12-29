/**
 * فعالية رياضيات ➕➖✖️
 * البوت يرسل مسألة حسابية بسيطة، وأول من يكتب الناتج الصحيح يفوز بالجولة
 */
const { safeSend } = require('../lib/safeSend');
const { awardGameWin, isRegistered, GAME_POINTS } = require('../lib/shopDb');

const ROUND_TIME_MS = 15000; // 15 ثانية لكل مسألة

// ============================================================
// توليد مسألة عشوائية (جمع / طرح / ضرب) بنتيجة صحيحة دايماً
// ============================================================
function generateProblem() {
    const ops = ['+', '-', '×'];
    const op = ops[Math.floor(Math.random() * ops.length)];
    let a, b, answer, text;

    switch (op) {
        case '+':
            a = Math.floor(Math.random() * 90) + 10;   // 10-99
            b = Math.floor(Math.random() * 90) + 10;
            answer = a + b;
            break;
        case '-':
            a = Math.floor(Math.random() * 90) + 10;
            b = Math.floor(Math.random() * a);          // يضمن ناتج غير سالب
            answer = a - b;
            break;
        case '×':
            a = Math.floor(Math.random() * 11) + 2;      // 2-12
            b = Math.floor(Math.random() * 11) + 2;
            answer = a * b;
            break;
    }
    text = `${a} ${op} ${b}`;
    return { text, answer };
}

const mathGames = {};

function getGame(chatId) {
    if (!mathGames[chatId]) {
        mathGames[chatId] = {
            active: false,
            currentProblem: null,
            roundActive: false,
            winner: null,
            roundTimeout: null,
            ignoreAnswersUntil: 0,
        };
    }
    return mathGames[chatId];
}

function isMathGameActive(chatId) {
    return mathGames[chatId]?.active === true;
}

async function startMathGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (isMathGameActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ فعالية رياضيات مفعلة بالفعل.' });
        return false;
    }

    const g = getGame(chatId);
    g.active = true;
    g.ignoreAnswersUntil = 0;

    await safeSend(sock, chatId, {
        text: '➗ *بدأت فعالية رياضيات!*\nسأرسل مسألة حسابية بسيطة، وأول من يكتب الناتج الصحيح يفوز!'
    });

    setTimeout(() => nextMathRound(sock, chatId), 3000);
    return true;
}

async function stopMathGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (!isMathGameActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ لا توجد فعالية رياضيات نشطة.' });
        return false;
    }

    const g = getGame(chatId);
    g.active = false;
    g.roundActive = false;
    if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }
    delete mathGames[chatId];

    await safeSend(sock, chatId, { text: '🛑 *تم إيقاف فعالية رياضيات.*' });
    return true;
}

async function nextMathRound(sock, chatId) {
    const g = getGame(chatId);
    if (!g.active) return;

    const problem = generateProblem();
    g.currentProblem = problem;
    g.roundActive = true;
    g.winner = null;

    await safeSend(sock, chatId, {
        text: `➗ *كم ناتج:*\n\n*${problem.text} = ?*\n\n⏳ لديكم ${ROUND_TIME_MS / 1000} ثانية`
    });

    if (g.roundTimeout) clearTimeout(g.roundTimeout);
    g.roundTimeout = setTimeout(async () => {
        if (g.roundActive && g.active) {
            g.roundActive = false;
            await safeSend(sock, chatId, {
                text: `⏰ *انتهى الوقت!*\n✅ الناتج كان: ${g.currentProblem.text} = *${g.currentProblem.answer}*\n\n🔄 جولة جديدة قريباً...`
            });
            setTimeout(() => { if (g.active) nextMathRound(sock, chatId); }, 4000);
        }
    }, ROUND_TIME_MS);
}

async function checkMathAnswer(sock, message) {
    const chatId = message.key.remoteJid;
    const g = getGame(chatId);

    if (!g.roundActive || !g.active) return;
    if (Date.now() < g.ignoreAnswersUntil) return;

    const rawText = (
        message.message?.conversation ||
        message.message?.extendedTextMessage?.text || ''
    ).trim();
    if (!rawText) return;

    // يقبل أرقام فقط (مع سماح بفواصل/مسافات بسيطة قبل التحويل)
    const cleaned = rawText.replace(/[\s,]/g, '');
    if (!/^-?\d+$/.test(cleaned)) return;

    const senderId = message.key.participant || message.key.remoteJid;
    const isCorrect = parseInt(cleaned, 10) === g.currentProblem.answer;

    if (isCorrect) {
        if (g.winner) return;
        g.winner = senderId;
        g.roundActive = false;
        g.ignoreAnswersUntil = Date.now() + 2000;

        if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }

        const userNum = senderId.split('@')[0];
        const nextProblem = generateProblem();

        let pointsNote = '';
        if (isRegistered(senderId, chatId)) {
            awardGameWin(senderId, 'math', chatId);
            pointsNote = `\n💰 +${GAME_POINTS.math} نقطة للمتجر`;
        }

        await safeSend(sock, chatId, {
            text: `🏆 *@${userNum} فاز!* 🎉\n✅ الناتج: ${g.currentProblem.text} = *${g.currentProblem.answer}*${pointsNote}\n\n➗ *التالي:*\n*${nextProblem.text} = ?*\n⏳ لديكم ${ROUND_TIME_MS / 1000} ثانية`,
            mentions: [senderId]
        });

        g.currentProblem = nextProblem;
        g.roundActive = true;
        g.winner = null;
        setTimeout(() => { g.ignoreAnswersUntil = 0; }, 1000);

        if (g.roundTimeout) clearTimeout(g.roundTimeout);
        g.roundTimeout = setTimeout(async () => {
            if (g.roundActive && g.active) {
                g.roundActive = false;
                await safeSend(sock, chatId, {
                    text: `⏰ *انتهى الوقت!*\n✅ الناتج كان: ${g.currentProblem.text} = *${g.currentProblem.answer}*\n\n🔄 جولة جديدة قريباً...`
                });
                setTimeout(() => { if (g.active) nextMathRound(sock, chatId); }, 4000);
            }
        }, ROUND_TIME_MS);
    }
}

// إيقاف فوري بدون فحص صلاحيات ولا رسالة — يُستخدم داخلياً عند إيقاف البوت بـ .إيقاف
function forceStopMathGame(chatId) {
    if (!isMathGameActive(chatId)) return false;
    const g = getGame(chatId);
    g.active = false;
    g.roundActive = false;
    if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }
    delete mathGames[chatId];
    return true;
}

module.exports = { startMathGame, stopMathGame, forceStopMathGame, checkMathAnswer, isMathGameActive };
