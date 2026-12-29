/**
 * فعالية القنبلة 💣
 * انضمام بـ *.انضم* خلال دقيقة ← تبدأ اللعبة تلقائياً بعد انتهاء الدقيقة (بدون أي أمر/زر بدء)
 * ← القنبلة تنتقل بمنشن بين اللاعبين ← عند انفجارها يُقصى صاحبها ← آخر ناجٍ يفوز.
 *
 * - الانضمام بالأمر *.انضم* فقط (مو "شارك").
 * - ما فيه بدء يدوي: القروب ينتظر دقيقة كاملة وبعدها تبدأ اللعبة لو انضم لاعبين اثنين على الأقل،
 *   وإلا تنلغي الفعالية.
 * - القروب ما يُقفل عند الانفجار نهائياً (ولا أي إعداد قروب يتغير).
 *
 * ملاحظة تصميم: هذا الملف لا يسجّل مستمع أحداث (`sock.ev.on`) خاص به —
 * البوت مركزي ويستدعي checkBombAnswer() من main.js مع كل رسالة جديدة
 * وقت ما تكون فعالية القنبلة نشطة بنفس القروب (نفس أسلوب باقي الفعاليات).
 */
const { safeSend } = require('../lib/safeSend');
const { awardGameWin, isRegistered, GAME_POINTS } = require('../lib/shopDb');

// الأزمنة (قابلة للتعديل — تُصدَّر كـ _cfg للاختبار)
const cfg = {
    lobbyMs: 60 * 1000,          // مدة الانضمام قبل البدء التلقائي
    reminderBeforeMs: 30 * 1000, // تذكير قبل البدء بهالمدة (0 = بدون تذكير)
    roundMs: 30 * 1000,          // مهلة تمرير القنبلة كل جولة
};
const MIN_PLAYERS = 2;
const JOIN_COMMAND = '.انضم';

const bombGames = {}; // chatId -> game state

function isBombGameActive(chatId) {
    return !!bombGames[chatId];
}

function _clearTimers(g) {
    if (g.roundTimeout) clearTimeout(g.roundTimeout);
    if (g.lobbyTimer) clearTimeout(g.lobbyTimer);
    if (g.reminderTimer) clearTimeout(g.reminderTimer);
    g.roundTimeout = g.lobbyTimer = g.reminderTimer = null;
}

async function startBombGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (isBombGameActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ فعالية قنبلة مفعلة بالفعل بهذا القروب.' });
        return false;
    }

    const g = {
        phase: 'lobby', // lobby (انضمام لدقيقة) ← running (تمرير القنبلة)
        players: [],
        activePlayers: [],
        currentHolder: null,
        roundTimeout: null,
        lobbyTimer: null,
        reminderTimer: null,
    };
    bombGames[chatId] = g;

    // البدء التلقائي بعد انتهاء مدة الانضمام (ما فيه أمر بدء يدوي)
    g.lobbyTimer = setTimeout(() => _startFromLobby(sock, chatId, g), cfg.lobbyMs);
    if (cfg.reminderBeforeMs > 0 && cfg.lobbyMs > cfg.reminderBeforeMs) {
        g.reminderTimer = setTimeout(async () => {
            if (bombGames[chatId] !== g || g.phase !== 'lobby') return;
            await safeSend(sock, chatId, {
                text: `⏳ *باقي ${Math.round(cfg.reminderBeforeMs / 1000)} ثانية* وتبدأ القنبلة!\n👥 المنضمون حتى الآن: *${g.players.length}*\n✍️ اكتب *${JOIN_COMMAND}* للانضمام`
            }).catch(() => {});
        }, cfg.lobbyMs - cfg.reminderBeforeMs);
    }

    await safeSend(sock, chatId, {
        text:
`╭━━━❰💣 *لعبة القنبلة* 💣❱━━━╮
│
│ 🔥 *الهدف:* لا تقع القنبلة عندك!
│
│ 📜 *التعليمات:*
│ 1️⃣ اكتب *${JOIN_COMMAND}* للانضمام (عندك *${Math.round(cfg.lobbyMs / 1000)} ثانية*)
│ 2️⃣ بعد انتهاء المدة تبدأ اللعبة تلقائياً
│ 3️⃣ القنبلة تنتقل بمنشن اللاعب (@اسمه)
│ 4️⃣ عند انفجارها يُقصى صاحبها
│ 5️⃣ آخر لاعب يبقى هو الفائز!
│
│ ⚡ *اكتب ${JOIN_COMMAND} الآن!*
╰━━━━━━━━━━━━━━━━━╯`
    });
    return true;
}

async function stopBombGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (!isBombGameActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ لا توجد فعالية قنبلة نشطة.' });
        return false;
    }
    _clearTimers(bombGames[chatId]);
    delete bombGames[chatId];
    await safeSend(sock, chatId, { text: '🛑 *تم إيقاف فعالية القنبلة.*' });
    return true;
}

// إيقاف فوري بدون فحص صلاحيات ولا رسالة — يُستخدم داخلياً عند إيقاف البوت بـ .إيقاف
function forceStopBombGame(chatId) {
    if (!isBombGameActive(chatId)) return false;
    _clearTimers(bombGames[chatId]);
    delete bombGames[chatId];
    return true;
}

// انتهت دقيقة الانضمام: نبدأ تلقائياً لو العدد كافي، وإلا نلغي
async function _startFromLobby(sock, chatId, g) {
    // نفس كائن اللعبة لسا هو النشط وبمرحلة الانضمام (يحمي لو انوقفت/انعاد تشغيلها)
    if (bombGames[chatId] !== g || g.phase !== 'lobby') return;
    g.lobbyTimer = null;
    if (g.reminderTimer) { clearTimeout(g.reminderTimer); g.reminderTimer = null; }

    if (g.players.length < MIN_PLAYERS) {
        delete bombGames[chatId];
        await safeSend(sock, chatId, {
            text: `❌ *انلغت فعالية القنبلة* — لازم ${MIN_PLAYERS} لاعبين على الأقل ينضمون (انضم: ${g.players.length}).`
        }).catch(() => {});
        return;
    }

    g.phase = 'running';
    g.activePlayers = [...g.players];

    const mentionsText = g.activePlayers.map(p => `❖ @${p.split('@')[0]}`).join('\n');
    await safeSend(sock, chatId, {
        text: `🎮 *بدأت اللعبة!*\n\n👥 *المشاركون (${g.activePlayers.length}):*\n${mentionsText}`,
        mentions: g.activePlayers
    });

    _nextBombRound(sock, chatId, g);
}

async function checkBombAnswer(sock, message) {
    const chatId = message.key.remoteJid;
    const g = bombGames[chatId];
    if (!g) return;

    const rawText = (
        message.message?.conversation ||
        message.message?.extendedTextMessage?.text || ''
    ).trim();
    if (!rawText) return;

    const senderId = message.key.participant || message.key.remoteJid;

    // ── مرحلة الانضمام (بالأمر .انضم فقط — والبدء تلقائي بعد المدة) ──
    if (g.phase === 'lobby') {
        if (rawText === JOIN_COMMAND) {
            if (g.players.includes(senderId)) {
                await safeSend(sock, chatId, { text: '❌ أنت مسجل بالفعل!' });
                return;
            }
            g.players.push(senderId);
            await safeSend(sock, chatId, {
                text: `✅ *انضم:* @${senderId.split('@')[0]}\n👥 المنضمون: ${g.players.length}`,
                mentions: [senderId]
            });
        }
        return;
    }

    // ── مرحلة تمرير القنبلة ──
    if (g.phase === 'running' && g.currentHolder && senderId === g.currentHolder) {
        const mentioned = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
        const target = mentioned.find(m => g.activePlayers.includes(m) && m !== g.currentHolder);
        if (target) {
            g.currentHolder = target;
            await safeSend(sock, chatId, {
                text: `🔄 *القنبلة انتقلت إلى:* @${target.split('@')[0]}!`,
                mentions: [target]
            });
        }
    }
}

async function _nextBombRound(sock, chatId, g) {
    // آخر لاعب باقي = الفائز
    if (g.activePlayers.length <= 1) {
        const winner = g.activePlayers[0];
        if (winner) {
            let pointsNote = '';
            if (isRegistered(winner, chatId)) {
                awardGameWin(winner, 'bomb', chatId);
                pointsNote = `\n💰 +${GAME_POINTS.bomb} نقطة للمتجر`;
            }
            await safeSend(sock, chatId, {
                text: `🏆 *فائز القنبلة:* @${winner.split('@')[0]}! 🎉${pointsNote}`,
                mentions: [winner]
            });
        } else {
            await safeSend(sock, chatId, { text: '🏁 *انتهت اللعبة بدون فائز.*' });
        }
        _clearTimers(g);
        delete bombGames[chatId];
        return;
    }

    const holder = g.activePlayers[Math.floor(Math.random() * g.activePlayers.length)];
    g.currentHolder = holder;

    await safeSend(sock, chatId, {
        text: `💣 *القنبلة الآن عند:* @${holder.split('@')[0]}!\n⏳ *لديك ${Math.round(cfg.roundMs / 1000)} ثانية لتمريرها* (منشن لاعب: *@اسمه*)`,
        mentions: [holder]
    });

    if (g.roundTimeout) clearTimeout(g.roundTimeout);
    g.roundTimeout = setTimeout(async () => {
        // تأكد إن نفس كائن اللعبة لسا هو النشط (يحمي من تصادم لو تم إيقاف/إعادة تشغيل اللعبة بنفس اللحظة)
        if (bombGames[chatId] !== g || !g.currentHolder) return;

        const exploded = g.currentHolder;

        // ما نقفل القروب أبداً — الإقصاء يكفي، وتغيير إعدادات القروب كان مرفوض
        await safeSend(sock, chatId, {
            text: `💥 *بـــــوووم!* 💥\nالقنبلة انفجرت عند: @${exploded.split('@')[0]}`,
            mentions: [exploded]
        }, { skipFloodGuard: true });

        g.activePlayers = g.activePlayers.filter(p => p !== exploded);
        g.currentHolder = null;

        if (g.activePlayers.length > 0) {
            const remainingText = g.activePlayers.map(p => `┃ ✦ @${p.split('@')[0]}`).join('\n');
            await safeSend(sock, chatId, {
                text: `👥 *الناجون حتى الآن:*\n${remainingText}`,
                mentions: g.activePlayers
            });
        }

        _nextBombRound(sock, chatId, g);
    }, cfg.roundMs);
}

module.exports = { startBombGame, stopBombGame, forceStopBombGame, checkBombAnswer, isBombGameActive, _cfg: cfg };
