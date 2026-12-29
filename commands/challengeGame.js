/**
 * فعالية التحدي ⚔️
 * ===================================
 * .تحدي @شخص <نوع>   ← تحدي عضو مسجل بالمتجر، تختار نوع الفعالية اللي تتحداه فيها
 * .قبول التحدي        ← قبول التحدي (خلال دقيقة)
 * .ايقاف تحدي         ← إلغاء (مشرف/نخبة)
 *
 * الأنواع المتاحة: كتابة، تفكيك، تركيب، عكس، صور، ايموجي، اعلام، فواكه
 * (نفس فعاليات البوت العادية، بس بشكل مواجهة 1 ضد 1)
 *
 * 20 جولة — أول من يجاوب صح بكل جولة ياخذ نقطة.
 * 🏆 الفائز (الأعلى نقاط): ياخذ *5 أضعاف* الجائزة العادية للفعالية المختارة
 * 🥈 الخاسر: ياخذ *نص جائزة الفائز*
 * 🤝 تعادل: كل طرف ياخذ الجائزة العادية مرة وحدة
 */
const fs = require('fs');
const { safeSend } = require('../lib/safeSend');
const { isRegistered, addCoins, GAME_POINTS } = require('../lib/shopDb');
const { getAvailableChars, getImagePath } = require('./imageGame');
const { countries } = require('./flagGame');
const { items: fruitsItems } = require('./fruitsGame');
const { emojiList } = require('./emojiGame');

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

// الاسم العربي اللي يكتبه المستخدم ← مفتاح GAME_POINTS الداخلي
const TYPE_KEYS = {
    'كتابة' : 'typing',
    'تفكيك' : 'dismantle',
    'تركيب' : 'assemble',
    'عكس'   : 'reverse',
    'صور'   : 'image',
    'ايموجي': 'emoji',
    'اعلام' : 'flag',
    'فواكه' : 'fruits',
};
const TYPE_LIST = Object.keys(TYPE_KEYS);
const TYPE_LIST_TEXT = TYPE_LIST.map(t => `• *${t}*`).join('\n');

const CHALLENGE_TIMEOUT_MS = 60 * 1000;
const ROUND_TIMEOUT_MS     = 20 * 1000;
const TOTAL_ROUNDS         = 20;

const challenges = {}; // chatId → gameState

function num(jid) { return jid.split('@')[0]; }

function getGame(chatId) { return challenges[chatId] || null; }
function isChallengeActive(chatId) { return !!challenges[chatId]; }

function clearAllTimeouts(g) {
    clearTimeout(g.challengeTimeout);
    clearTimeout(g.roundTimeout);
}

function cleanup(chatId) {
    const g = challenges[chatId];
    if (g) clearAllTimeouts(g);
    delete challenges[chatId];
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

function normalizeEmoji(text) {
    return text
        .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF\uFE0F]/g, '')
        .trim();
}

function dismantleWord(word) { return [...word].join(' '); }
function reverseWord(word) { return [...word].reverse().join(''); }

function shuffleWord(word) {
    const letters = [...word];
    for (let i = letters.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [letters[i], letters[j]] = [letters[j], letters[i]];
    }
    if (letters.join('') === word && word.length > 1) {
        [letters[0], letters[1]] = [letters[1], letters[0]];
    }
    return letters.join(' ');
}

function randItem(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

// ============================================================
// بدء التحدي — عضو مسجل يتحدى عضو ثاني مسجل بنوع فعالية يختاره
// ============================================================
async function startChallenge(sock, chatId, senderId, targetJid, typeText) {
    if (isChallengeActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ فيه تحدي شغال بالفعل بهذا القروب.' });
        return false;
    }
    if (!isRegistered(senderId)) {
        await safeSend(sock, chatId, { text: '❌ لازم تكون مسجل بالمتجر أول عشان تسوي تحدي.\n💡 سجّل نفسك بـ *.تسجيل <لقبك>*' });
        return false;
    }
    if (!targetJid) {
        await safeSend(sock, chatId, {
            text: `❌ منشن الشخص اللي تبي تتحداه واكتب نوع الفعالية\nمثال: *.تحدي @شخص كتابة*\n\n🎮 الأنواع المتاحة:\n${TYPE_LIST_TEXT}`
        });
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

    const type = (typeText || '').trim();
    if (!TYPE_KEYS[type]) {
        await safeSend(sock, chatId, {
            text: `❌ اختر نوع فعالية صحيح بعد المنشن:\n${TYPE_LIST_TEXT}\n\nمثال: *.تحدي @شخص تفكيك*`
        });
        return false;
    }
    if (type === 'صور' && getAvailableChars().length === 0) {
        await safeSend(sock, chatId, { text: '❌ ما في صور متاحة بمجلد images/ حالياً — اختر نوع ثاني.' });
        return false;
    }

    const g = {
        starterJid: senderId,
        opponentJid: targetJid,
        phase: 'waiting_accept',
        type,
        key: TYPE_KEYS[type],
        scores: {},
        round: 0,
        current: null,
        roundActive: false,
        challengeTimeout: null,
        roundTimeout: null,
    };
    challenges[chatId] = g;

    g.challengeTimeout = setTimeout(async () => {
        if (getGame(chatId) === g && g.phase === 'waiting_accept') {
            await safeSend(sock, chatId, { text: '⏰ ماحد قبل التحدي خلال دقيقة — تم الإلغاء.' });
            cleanup(chatId);
        }
    }, CHALLENGE_TIMEOUT_MS);

    await safeSend(sock, chatId, {
        text: `⚔️ *تحدي جديد!*\n\n@${num(senderId)} يتحدى @${num(targetJid)}!\n🎮 نوع التحدي: *${type}*\n🏁 ${TOTAL_ROUNDS} جولة\n\n⏳ عندك دقيقة تقبل بـ *.قبول التحدي*`,
        mentions: [senderId, targetJid]
    });
    return true;
}

// ============================================================
// قبول التحدي
// ============================================================
async function acceptChallenge(sock, chatId, senderId) {
    const g = getGame(chatId);
    if (!g || g.phase !== 'waiting_accept') {
        await safeSend(sock, chatId, { text: '⚠️ لا يوجد تحدي بانتظار قبول حالياً.' });
        return false;
    }
    if (senderId !== g.opponentJid) {
        await safeSend(sock, chatId, { text: '❌ هذا التحدي مو موجه لك!' });
        return false;
    }

    clearTimeout(g.challengeTimeout);
    g.phase = 'playing';
    g.scores[g.starterJid] = 0;
    g.scores[g.opponentJid] = 0;

    await safeSend(sock, chatId, {
        text: `✅ @${num(senderId)} قبل التحدي!\n\n⚔️ *المواجهة:* @${num(g.starterJid)} 🆚 @${num(senderId)}\n🎮 النوع: ${g.type}\n\n🏁 تبدأ الفعالية الآن — ${TOTAL_ROUNDS} جولة!`,
        mentions: [g.starterJid, senderId]
    });

    setTimeout(() => nextChallengeRound(sock, chatId), 2500);
    return true;
}

// ============================================================
// بناء محتوى الجولة حسب نوع الفعالية
// ============================================================
function buildRoundContent(g) {
    switch (g.key) {
        case 'typing': {
            const word = randItem(wordList);
            return { kind: 'text', display: word, hint: '(اكتبها زي ما هي)', accepted: [word] };
        }
        case 'dismantle': {
            const word = randItem(wordList);
            return { kind: 'text', display: word, hint: '(فككها بمسافات بين كل حرف)', accepted: [dismantleWord(word)] };
        }
        case 'assemble': {
            const word = randItem(wordList);
            return { kind: 'text', display: shuffleWord(word), hint: '(ركب الحروف وكوّن الاسم)', accepted: [word] };
        }
        case 'reverse': {
            const word = randItem(wordList);
            return { kind: 'text', display: reverseWord(word), hint: '(اكتب الاسم الأصلي)', accepted: [word] };
        }
        case 'image': {
            const available = getAvailableChars();
            const char = randItem(available);
            const imgPath = getImagePath(char.file);
            return { kind: 'image', path: imgPath, accepted: [char.name, ...(char.aliases || [])], reveal: char.name };
        }
        case 'emoji': {
            const em = randItem(emojiList);
            return { kind: 'text', display: em, hint: '(ارسل نفس الإيموجي بالضبط)', accepted: [em], exact: true };
        }
        case 'flag': {
            const country = randItem(countries);
            return { kind: 'text', display: country.flag, hint: '(اكتب اسم الدولة)', accepted: [country.name, ...(country.aliases || [])] };
        }
        case 'fruits': {
            const it = randItem(fruitsItems);
            return { kind: 'text', display: it.emoji, hint: '(اكتب اسمها)', accepted: it.names, reveal: it.names[0] };
        }
    }
    return null;
}

// ============================================================
// جولة جديدة
// ============================================================
async function nextChallengeRound(sock, chatId) {
    const g = getGame(chatId);
    if (!g || g.phase !== 'playing') return;

    g.round++;
    if (g.round > TOTAL_ROUNDS) {
        await finishChallenge(sock, chatId);
        return;
    }

    const content = buildRoundContent(g);
    if (!content) { // احتياط لو ما قدر يبني الجولة (مثلاً ما في صور)
        await finishChallenge(sock, chatId);
        return;
    }
    g.current = content;
    g.roundActive = true;

    if (content.kind === 'image' && content.path) {
        try {
            const imageBuffer = fs.readFileSync(content.path);
            await safeSend(sock, chatId, {
                image: imageBuffer,
                caption: `🖼️ *الجولة ${g.round}/${TOTAL_ROUNDS} — من هذه الشخصية؟*\n⏳ 20 ثانية`
            });
        } catch (e) {
            console.error('[Challenge] فشل إرسال الصورة:', e.message);
            g.round--; // نعيد المحاولة بجولة ثانية بدون احتساب هذي
            return nextChallengeRound(sock, chatId);
        }
    } else {
        await safeSend(sock, chatId, {
            text: `📝 *الجولة ${g.round}/${TOTAL_ROUNDS}* ${content.hint || ''}\n\n✏️ ${content.display}\n⏳ 20 ثانية`
        });
    }

    g.roundTimeout = setTimeout(async () => {
        if (getGame(chatId) === g && g.roundActive) {
            g.roundActive = false;
            const reveal = g.current.reveal || g.current.accepted[0];
            await safeSend(sock, chatId, { text: `⏰ ما جاوب حد — الإجابة: ${reveal}` });
            setTimeout(() => nextChallengeRound(sock, chatId), 2000);
        }
    }, ROUND_TIMEOUT_MS);
}

// ============================================================
// فحص إجابات الجولة — تُفحص لأي رسالة بالقروب أثناء اللعب
// ============================================================
async function checkChallengeAnswer(sock, message) {
    const chatId = message.key.remoteJid;
    const g = getGame(chatId);
    if (!g || g.phase !== 'playing' || !g.roundActive || !g.current) return;

    const senderId = message.key.participant || message.key.remoteJid;
    if (senderId !== g.starterJid && senderId !== g.opponentJid) return;

    const rawText = (
        message.message?.conversation ||
        message.message?.extendedTextMessage?.text || ''
    ).trim();
    if (!rawText) return;

    let correct;
    if (g.current.exact) {
        correct = g.current.accepted.some(a => normalizeEmoji(rawText) === normalizeEmoji(a));
    } else {
        correct = g.current.accepted.some(a => normalizeAnswer(rawText) === normalizeAnswer(a));
    }
    if (!correct) return;

    g.roundActive = false;
    clearTimeout(g.roundTimeout);
    g.scores[senderId] = (g.scores[senderId] || 0) + 1;

    const reveal = g.current.reveal || g.current.accepted[0];
    await safeSend(sock, chatId, {
        text: `✅ @${num(senderId)} جاوب صح! *${reveal}*\n📊 النتيجة: @${num(g.starterJid)} (${g.scores[g.starterJid] || 0}) - @${num(g.opponentJid)} (${g.scores[g.opponentJid] || 0})`,
        mentions: [senderId, g.starterJid, g.opponentJid]
    });

    setTimeout(() => nextChallengeRound(sock, chatId), 2500);
}

// ============================================================
// نهاية التحدي — توزيع الجوائز
// ============================================================
async function finishChallenge(sock, chatId) {
    const g = getGame(chatId);
    if (!g) return;

    const s1 = g.scores[g.starterJid] || 0;
    const s2 = g.scores[g.opponentJid] || 0;
    const normalPts   = GAME_POINTS[g.key] || 50;
    const winnerPrize  = normalPts * 5;
    const loserPrize   = Math.floor(winnerPrize / 2);

    let resultText = `🏁 *انتهى التحدي!*\n\n📊 النتيجة النهائية:\n@${num(g.starterJid)}: ${s1}\n@${num(g.opponentJid)}: ${s2}\n\n`;

    if (s1 === s2) {
        addCoins(g.starterJid, normalPts);
        addCoins(g.opponentJid, normalPts);
        resultText += `🤝 *تعادل!*\n💰 كل طرف ياخذ *${normalPts}* نقطة`;
    } else {
        const winner = s1 > s2 ? g.starterJid : g.opponentJid;
        const loser  = s1 > s2 ? g.opponentJid : g.starterJid;
        addCoins(winner, winnerPrize);
        addCoins(loser, loserPrize);
        resultText += `🏆 *@${num(winner)} فاز!*\n💰 الفائز: *${winnerPrize}* نقطة | الخاسر: *${loserPrize}* نقطة`;
    }

    await safeSend(sock, chatId, { text: resultText, mentions: [g.starterJid, g.opponentJid] });
    cleanup(chatId);
}

// ============================================================
// إيقاف يدوي / قسري
// ============================================================
async function stopChallenge(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (!isChallengeActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ لا يوجد تحدي نشط.' });
        return false;
    }
    cleanup(chatId);
    await safeSend(sock, chatId, { text: '🛑 *تم إلغاء التحدي.*' });
    return true;
}

function forceStopChallenge(chatId) {
    if (!isChallengeActive(chatId)) return false;
    cleanup(chatId);
    return true;
}

module.exports = {
    startChallenge,
    acceptChallenge,
    stopChallenge,
    forceStopChallenge,
    checkChallengeAnswer,
    isChallengeActive,
};
