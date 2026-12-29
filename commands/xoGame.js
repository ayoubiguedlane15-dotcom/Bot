/**
 * فعالية أكس أو ❌⭕ (تيك تاك تو)
 * ===================================
 * .اكسو @شخص       ← تحدي عضو مسجل بالمتجر
 * .قبول اكسو        ← قبول التحدي
 * أثناء اللعب: اكتب رقم من 1 إلى 9 لوضع علامتك في المربع المطابق
 *
 * 🏆 الفوز:  250 نقطة للفائز + 125 نقطة مواساة للخاسر
 * 🤝 التعادل: 100 نقطة لكل طرف
 */
const { safeSend } = require('../lib/safeSend');
const { isRegistered, addCoins } = require('../lib/shopDb');

const CHALLENGE_TIMEOUT_MS = 60 * 1000; // مهلة قبول التحدي
const TURN_TIMEOUT_MS      = 60 * 1000; // مهلة كل دور

const WIN_POINTS  = 250;
const LOSE_POINTS = 125;
const DRAW_POINTS = 100;

const WIN_LINES = [
    [0, 1, 2], [3, 4, 5], [6, 7, 8], // صفوف
    [0, 3, 6], [1, 4, 7], [2, 5, 8], // أعمدة
    [0, 4, 8], [2, 4, 6],            // أقطار
];

const games = {}; // chatId → gameState

function num(jid) { return jid.split('@')[0]; }

function getGame(chatId) { return games[chatId] || null; }
function isXoGameActive(chatId) { return !!games[chatId]; }

function clearAllTimeouts(g) {
    clearTimeout(g.challengeTimeout);
    clearTimeout(g.turnTimeout);
}

function cleanup(chatId) {
    const g = games[chatId];
    if (g) clearAllTimeouts(g);
    delete games[chatId];
}

function renderBoard(board) {
    const cell = (i) => board[i] === 'x' ? '❌' : board[i] === 'o' ? '⭕' : `${i + 1}️⃣`;
    return [0, 3, 6].map(r => `${cell(r)} ${cell(r + 1)} ${cell(r + 2)}`).join('\n');
}

function checkWinner(board) {
    for (const [a, b, c] of WIN_LINES) {
        if (board[a] && board[a] === board[b] && board[a] === board[c]) return board[a];
    }
    return null;
}

function isFull(board) { return board.every(c => c !== null); }

// ============================================================
// بدء التحدي — أي عضو مسجل يقدر يتحدى عضو ثاني مسجل
// ============================================================
async function startXoGame(sock, chatId, senderId, targetJid) {
    if (isXoGameActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ فيه لعبة اكس أو شغالة بالفعل بهذا القروب.' });
        return false;
    }
    if (!isRegistered(senderId)) {
        await safeSend(sock, chatId, { text: '❌ لازم تكون مسجل بالمتجر أول عشان تلعب.\n💡 سجّل نفسك بـ *.تسجيل <لقبك>*' });
        return false;
    }
    if (!targetJid) {
        await safeSend(sock, chatId, { text: '❌ منشن الشخص اللي تبي تتحداه\nمثال: *.اكسو @شخص*' });
        return false;
    }
    if (targetJid === senderId) {
        await safeSend(sock, chatId, { text: '❌ ما تقدر تتحدى نفسك 😄' });
        return false;
    }
    if (!isRegistered(targetJid)) {
        await safeSend(sock, chatId, { text: `❌ @${num(targetJid)} غير مسجل بالمتجر`, mentions: [targetJid] });
        return false;
    }

    const g = {
        starterJid: senderId,
        opponentJid: targetJid,
        phase: 'waiting_accept',
        board: Array(9).fill(null),
        turn: null,
        challengeTimeout: null,
        turnTimeout: null,
    };
    games[chatId] = g;

    g.challengeTimeout = setTimeout(async () => {
        if (getGame(chatId) === g && g.phase === 'waiting_accept') {
            await safeSend(sock, chatId, { text: '⏰ ماحد قبل تحدي الاكس أو خلال دقيقة — تم الإلغاء.' });
            cleanup(chatId);
        }
    }, CHALLENGE_TIMEOUT_MS);

    await safeSend(sock, chatId, {
        text: `❌⭕ *تحدي اكس أو جديد!*\n\n@${num(senderId)} يتحدى @${num(targetJid)}!\n⏳ عندك دقيقة تقبل بـ *.قبول اكسو*`,
        mentions: [senderId, targetJid]
    });
    return true;
}

// ============================================================
// قبول التحدي
// ============================================================
async function acceptXoGame(sock, chatId, senderId) {
    const g = getGame(chatId);
    if (!g || g.phase !== 'waiting_accept') {
        await safeSend(sock, chatId, { text: '⚠️ لا يوجد تحدي اكس أو بانتظار قبول حالياً.' });
        return false;
    }
    if (senderId !== g.opponentJid) {
        await safeSend(sock, chatId, { text: '❌ هذا التحدي مو موجه لك!' });
        return false;
    }

    clearTimeout(g.challengeTimeout);
    g.phase = 'playing';
    g.turn = g.starterJid; // صاحب التحدي يبدأ بعلامة ❌

    await safeSend(sock, chatId, {
        text: `✅ @${num(senderId)} قبل التحدي!\n\n⚔️ @${num(g.starterJid)} ❌ 🆚 ⭕ @${num(g.opponentJid)}\n\n${renderBoard(g.board)}\n\n🎯 دور @${num(g.turn)} — اكتب رقم من 1 إلى 9`,
        mentions: [g.starterJid, g.opponentJid]
    });

    startTurnTimeout(sock, chatId);
    return true;
}

function startTurnTimeout(sock, chatId) {
    const g = getGame(chatId);
    if (!g) return;
    clearTimeout(g.turnTimeout);
    g.turnTimeout = setTimeout(async () => {
        if (getGame(chatId) === g && g.phase === 'playing') {
            await safeSend(sock, chatId, { text: `⏰ ماكو رد من @${num(g.turn)} — تم إلغاء اللعبة.`, mentions: [g.turn] });
            cleanup(chatId);
        }
    }, TURN_TIMEOUT_MS);
}

// ============================================================
// فحص وتنفيذ الحركات — تُفحص لأي رسالة بالقروب أثناء اللعب
// ============================================================
async function checkXoMove(sock, message) {
    const chatId = message.key.remoteJid;
    const g = getGame(chatId);
    if (!g || g.phase !== 'playing') return;

    const senderId = message.key.participant || message.key.remoteJid;
    if (senderId !== g.turn) return;

    const rawText = (
        message.message?.conversation ||
        message.message?.extendedTextMessage?.text || ''
    ).trim();
    if (!/^[1-9]$/.test(rawText)) return;

    const idx = parseInt(rawText, 10) - 1;
    if (g.board[idx] !== null) {
        await safeSend(sock, chatId, { text: '❌ هذا المربع محجوز! اختر رقم ثاني.' });
        return;
    }

    clearTimeout(g.turnTimeout);
    const mark = senderId === g.starterJid ? 'x' : 'o';
    g.board[idx] = mark;

    const winnerMark = checkWinner(g.board);
    if (winnerMark) {
        const winnerJid = winnerMark === 'x' ? g.starterJid : g.opponentJid;
        const loserJid  = winnerMark === 'x' ? g.opponentJid : g.starterJid;
        await finishXoGame(sock, chatId, winnerJid, loserJid);
        return;
    }

    if (isFull(g.board)) {
        await finishXoGame(sock, chatId, null, null); // تعادل
        return;
    }

    g.turn = senderId === g.starterJid ? g.opponentJid : g.starterJid;
    await safeSend(sock, chatId, {
        text: `${renderBoard(g.board)}\n\n🎯 دور @${num(g.turn)} — اكتب رقم من 1 إلى 9`,
        mentions: [g.turn]
    });
    startTurnTimeout(sock, chatId);
}

// ============================================================
// نهاية اللعبة — توزيع النقاط
// ============================================================
async function finishXoGame(sock, chatId, winnerJid, loserJid) {
    const g = getGame(chatId);
    if (!g) return;

    let resultText = `🏁 *انتهت لعبة اكس أو!*\n\n${renderBoard(g.board)}\n\n`;

    if (!winnerJid) {
        addCoins(g.starterJid, DRAW_POINTS);
        addCoins(g.opponentJid, DRAW_POINTS);
        resultText += `🤝 *تعادل!*\n💰 كل طرف ياخذ *${DRAW_POINTS}* نقطة`;
        await safeSend(sock, chatId, { text: resultText, mentions: [g.starterJid, g.opponentJid] });
    } else {
        addCoins(winnerJid, WIN_POINTS);
        addCoins(loserJid, LOSE_POINTS);
        resultText += `🏆 *@${num(winnerJid)} فاز!*\n💰 الفائز: *${WIN_POINTS}* نقطة | الخاسر: *${LOSE_POINTS}* نقطة مواساة`;
        await safeSend(sock, chatId, { text: resultText, mentions: [winnerJid, loserJid] });
    }

    cleanup(chatId);
}

// ============================================================
// إيقاف يدوي / قسري
// ============================================================
async function stopXoGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (!isXoGameActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ لا توجد لعبة اكس أو نشطة.' });
        return false;
    }
    cleanup(chatId);
    await safeSend(sock, chatId, { text: '🛑 *تم إلغاء لعبة اكس أو.*' });
    return true;
}

function forceStopXoGame(chatId) {
    if (!isXoGameActive(chatId)) return false;
    cleanup(chatId);
    return true;
}

module.exports = {
    startXoGame,
    acceptXoGame,
    checkXoMove,
    stopXoGame,
    forceStopXoGame,
    isXoGameActive,
};
