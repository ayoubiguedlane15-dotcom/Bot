/**
 * فعالية فواكه وحيوانات 🍎🐾
 * البوت يرسل إيموجي فاكهة أو حيوان، وأول من يكتب اسمه الصحيح يفوز
 */
const { safeSend } = require('../lib/safeSend');
const { awardGameWin, isRegistered, GAME_WIN_POINTS, GAME_POINTS } = require('../lib/shopDb');

// إيموجي ← الأسماء المقبولة (أول اسم هو الاسم المعروض عند انتهاء الوقت)
const fruitsList = [
    { emoji: '🍎', names: ['تفاح', 'تفاحة'] },
    { emoji: '🍏', names: ['تفاح اخضر', 'تفاحة خضراء', 'تفاح أخضر'] },
    { emoji: '🍐', names: ['كمثرى', 'اجاص', 'إجاص'] },
    { emoji: '🍊', names: ['برتقال', 'برتقالة'] },
    { emoji: '🍋', names: ['ليمون', 'ليمونة'] },
    { emoji: '🍋‍🟩', names: ['ليمون اخضر', 'ليمون أخضر', 'لومي'] },
    { emoji: '🍌', names: ['موز', 'موزة'] },
    { emoji: '🍉', names: ['بطيخ', 'بطيخة'] },
    { emoji: '🍇', names: ['عنب', 'عنبة'] },
    { emoji: '🍓', names: ['فراولة', 'فريز', 'شليك'] },
    { emoji: '🫐', names: ['توت ازرق', 'توت أزرق', 'بلوبيري'] },
    { emoji: '🍈', names: ['شمام'] },
    { emoji: '🍒', names: ['كرز', 'كرزة'] },
    { emoji: '🥭', names: ['مانجو', 'مانجا'] },
    { emoji: '🍍', names: ['اناناس', 'أناناس'] },
    { emoji: '🥥', names: ['جوز هند', 'جوزهند', 'جوز الهند'] },
    { emoji: '🥝', names: ['كيوي'] },
    { emoji: '🍅', names: ['طماطم', 'طماطة', 'بندورة'] },
    { emoji: '🫒', names: ['زيتون', 'زيتونة'] },
];

const animalsList = [
    { emoji: '🐶', names: ['كلب', 'كلبة'] },
    { emoji: '🐱', names: ['قطة', 'قط', 'بسة'] },
    { emoji: '🦁', names: ['اسد', 'أسد'] },
    { emoji: '🐯', names: ['نمر'] },
    { emoji: '🐴', names: ['حصان'] },
    { emoji: '🦄', names: ['يونيكورن', 'حصان خرافي'] },
    { emoji: '🐮', names: ['بقرة', 'بقره'] },
    { emoji: '🐷', names: ['خنزير'] },
    { emoji: '🐸', names: ['ضفدع'] },
    { emoji: '🐵', names: ['قرد'] },
    { emoji: '🐔', names: ['دجاجة', 'دجاج'] },
    { emoji: '🐧', names: ['بطريق'] },
    { emoji: '🐦', names: ['طائر', 'عصفور'] },
    { emoji: '🦅', names: ['نسر'] },
    { emoji: '🦉', names: ['بومة'] },
    { emoji: '🐺', names: ['ذئب'] },
    { emoji: '🐗', names: ['خنزير بري'] },
    { emoji: '🐝', names: ['نحلة', 'نحله'] },
    { emoji: '🦋', names: ['فراشة', 'فراشه'] },
    { emoji: '🐌', names: ['حلزون'] },
    { emoji: '🐞', names: ['خنفساء', 'ابو دقيق'] },
    { emoji: '🐜', names: ['نملة', 'نمله'] },
    { emoji: '🕷️', names: ['عنكبوت'] },
    { emoji: '🦂', names: ['عقرب'] },
    { emoji: '🐢', names: ['سلحفاة', 'سلحفاه'] },
    { emoji: '🐍', names: ['ثعبان', 'حية', 'حيه'] },
    { emoji: '🦎', names: ['سحلية', 'سحليه'] },
    { emoji: '🐙', names: ['اخطبوط', 'أخطبوط'] },
    { emoji: '🦑', names: ['حبار'] },
    { emoji: '🦀', names: ['سرطان'] },
    { emoji: '🐠', names: ['سمكة', 'سمك'] },
    { emoji: '🐬', names: ['دولفين'] },
    { emoji: '🐳', names: ['حوت'] },
    { emoji: '🦈', names: ['قرش'] },
    { emoji: '🐊', names: ['تمساح'] },
    { emoji: '🐘', names: ['فيل'] },
    { emoji: '🦒', names: ['زرافة'] },
    { emoji: '🦓', names: ['حمار وحشي', 'زيبرا'] },
    { emoji: '🦏', names: ['وحيد القرن', 'خرتيت'] },
    { emoji: '🦛', names: ['فرس النهر'] },
    { emoji: '🐫', names: ['جمل'] },
    { emoji: '🦘', names: ['كنغر'] },
    { emoji: '🐼', names: ['باندا'] },
    { emoji: '🦥', names: ['كسلان'] },
    { emoji: '🦦', names: ['قندس'] },
    { emoji: '🦨', names: ['ظربان'] },
    { emoji: '🐿️', names: ['سنجاب'] },
    { emoji: '🦔', names: ['قنفذ'] },
    { emoji: '🐰', names: ['ارنب', 'أرنب'] },
    { emoji: '🐭', names: ['فأر', 'فار'] },
    { emoji: '🐹', names: ['هامستر'] },
];

const items = [...fruitsList, ...animalsList];

const fruitsGames = {};

function getGame(chatId) {
    if (!fruitsGames[chatId]) {
        fruitsGames[chatId] = {
            active: false,
            currentItem: null,
            roundActive: false,
            winner: null,
            roundTimeout: null,
            ignoreAnswersUntil: 0,
        };
    }
    return fruitsGames[chatId];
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
        .replace(/ة/g, 'ه')
        .replace(/\s+/g, ' ')
        .toLowerCase()
        .trim();
}

function isFruitsGameActive(chatId) {
    return fruitsGames[chatId]?.active === true;
}

async function startFruitsGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (isFruitsGameActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ فعالية فواكه وحيوانات مفعلة بالفعل.' });
        return false;
    }

    const g = getGame(chatId);
    g.active = true;
    g.ignoreAnswersUntil = 0;

    await safeSend(sock, chatId, {
        text: '🍎🐾 *بدأت فعالية فواكه وحيوانات!*\nسأرسل إيموجي فاكهة أو حيوان، وأول من يكتب اسمه الصحيح يفوز!'
    });

    setTimeout(() => nextFruitsRound(sock, chatId), 3000);
    return true;
}

async function stopFruitsGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (!isFruitsGameActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ لا توجد فعالية فواكه وحيوانات نشطة.' });
        return false;
    }

    const g = getGame(chatId);
    g.active = false;
    g.roundActive = false;
    if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }
    delete fruitsGames[chatId];

    await safeSend(sock, chatId, { text: '🛑 *تم إيقاف فعالية فواكه وحيوانات.*' });
    return true;
}

async function nextFruitsRound(sock, chatId) {
    const g = getGame(chatId);
    if (!g.active) return;

    const item = items[Math.floor(Math.random() * items.length)];
    g.currentItem = item;
    g.roundActive = true;
    g.winner = null;

    await safeSend(sock, chatId, {
        text: `🍎🐾 *اكتب اسم هذا:*\n\n${item.emoji}\n\n⏳ لديكم 20 ثانية`
    });

    if (g.roundTimeout) clearTimeout(g.roundTimeout);
    g.roundTimeout = setTimeout(async () => {
        if (g.roundActive && g.active) {
            g.roundActive = false;
            await safeSend(sock, chatId, {
                text: `⏰ *انتهى الوقت!*\n✅ كان: ${g.currentItem.emoji} ${g.currentItem.names[0]}\n\n🔄 جولة جديدة قريباً...`
            });
            setTimeout(() => { if (g.active) nextFruitsRound(sock, chatId); }, 4000);
        }
    }, 20000);
}

async function checkFruitsAnswer(sock, message) {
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

    const answerNorm = normalizeAnswer(rawText);
    const isCorrect = g.currentItem.names.some(n => normalizeAnswer(n) === answerNorm);

    if (isCorrect) {
        if (g.winner) return;
        g.winner = senderId;
        g.roundActive = false;
        g.ignoreAnswersUntil = Date.now() + 2000;

        if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }

        const userNum = senderId.split('@')[0];
        const nextItem = items[Math.floor(Math.random() * items.length)];

        let pointsNote = '';
        if (isRegistered(senderId, chatId)) {
            awardGameWin(senderId, 'fruits', chatId);
            pointsNote = `\n💰 +${GAME_POINTS.fruits} نقطة للمتجر`;
        }

        await safeSend(sock, chatId, {
            text: `🏆 *@${userNum} فاز!* 🎉\n✅ الإجابة: ${g.currentItem.emoji} ${g.currentItem.names[0]}${pointsNote}\n\n🍎🐾 *التالي:*\n${nextItem.emoji}\n⏳ لديكم 20 ثانية`,
            mentions: [senderId]
        });

        g.currentItem = nextItem;
        g.roundActive = true;
        g.winner = null;
        setTimeout(() => { g.ignoreAnswersUntil = 0; }, 1000);

        if (g.roundTimeout) clearTimeout(g.roundTimeout);
        g.roundTimeout = setTimeout(async () => {
            if (g.roundActive && g.active) {
                g.roundActive = false;
                await safeSend(sock, chatId, {
                    text: `⏰ *انتهى الوقت!*\n✅ كان: ${g.currentItem.emoji} ${g.currentItem.names[0]}\n\n🔄 جولة جديدة قريباً...`
                });
                setTimeout(() => { if (g.active) nextFruitsRound(sock, chatId); }, 4000);
            }
        }, 20000);
    }
}

// إيقاف فوري بدون فحص صلاحيات ولا رسالة — يُستخدم داخلياً عند إيقاف البوت بـ .إيقاف
function forceStopFruitsGame(chatId) {
    if (!isFruitsGameActive(chatId)) return false;
    const g = getGame(chatId);
    g.active = false;
    g.roundActive = false;
    if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }
    delete fruitsGames[chatId];
    return true;
}

module.exports = { startFruitsGame, stopFruitsGame, forceStopFruitsGame, checkFruitsAnswer, isFruitsGameActive, items };
