/**
 * فعالية ديث نوت 📓
 * ==================
 * .فعالية ديث نوت شغل  ← يبدأ التسجيل (مشرف/نخبة)
 * .فعالية ديث نوت طفي  ← يوقف الفعالية (مشرف/نخبة)
 * .فعالية ديث نوت ابدا ← يبدأ فوراً بعد اكتمال الحد الأدنى (مشرف/نخبة)
 * .انضم                ← ينضم للفعالية (يجب التسجيل بالمتجر)
 * .اختار @شخص           ← فائز الجولة يختار من ينقص قلبه
 *
 * الفكرة: كل مشارك عنده 3 قلوب. كل جولة يرسل البوت إما كلمة (كتابة)
 * أو تفكيك أو عكس أو صورة، وأول شخص يجاوب صح يفوز بالجولة ويختار
 * شخص ينقص قلبه. من تخلص قلوبه يخرج من الفعالية. تستمر لين ما يبقى
 * شخص وحيد وهو الفائز.
 */

const fs = require('fs');
const path = require('path');
const { safeSend } = require('../lib/safeSend');
const { isRegistered, addCoins } = require('../lib/shopDb');

// ============================================================
// إعدادات اللعبة
// ============================================================
const HEARTS_START      = 3;
const MIN_PLAYERS       = 3;
const MAX_PLAYERS       = 30;
const REGISTRATION_MS   = 60 * 1000;   // دقيقة تسجيل
const ROUND_TIMEOUT_MS  = 30 * 1000;   // 30 ثانية لكل جولة
const CHOICE_TIMEOUT_MS = 25 * 1000;   // 25 ثانية لاختيار الفائز
const NEXT_ROUND_DELAY  = 4 * 1000;
const PRE_START_DELAY   = 5 * 1000;

const ROUND_TYPES = ['كتابة', 'تفكيك', 'عكس', 'صورة'];

function num(jid) { return jid.split('@')[0]; }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ============================================================
// كلمات الجولات النصية (كتابة / تفكيك / عكس)
// ============================================================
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

function pickWord() { return wordList[Math.floor(Math.random() * wordList.length)]; }
function dismantleWord(word) { return [...word].join(' '); }
function reverseWord(word) { return [...word].reverse().join(''); }

// ============================================================
// شخصيات جولات الصور
// ============================================================
const IMAGES_DIR = path.join(__dirname, '../images');

const characters = [
    { file: 'naruto',      name: 'ناروتو',    aliases: ['naruto'] },
    { file: 'sasuke',      name: 'ساسكي',     aliases: ['sasuke'] },
    { file: 'kakashi',     name: 'كاكاشي',    aliases: ['kakashi'] },
    { file: 'itachi',      name: 'ايتاتشي',    aliases: ['itachi'] },
    { file: 'madara',      name: 'مادارا',    aliases: ['madara'] },
    { file: 'minato',      name: 'ميناتو',    aliases: ['minato'] },
    { file: 'gaara',       name: 'غارا',      aliases: ['gaara'] },
    { file: 'hinata',      name: 'هيناتا',    aliases: ['hinata'] },
    { file: 'pain',        name: 'باين',      aliases: ['pain', 'nagato'] },
    { file: 'shikamaru',   name: 'شيكامارو',  aliases: ['shikamaru'] },
    { file: 'sakura',      name: 'ساكورا',    aliases: ['sakura'] },
    { file: 'luffy',       name: 'لوفي',      aliases: ['luffy'] },
    { file: 'zoro',        name: 'زورو',      aliases: ['zoro'] },
    { file: 'sanji',       name: 'سانجي',     aliases: ['sanji'] },
    { file: 'nami',        name: 'نامي',      aliases: ['nami'] },
    { file: 'robin',       name: 'روبين',     aliases: ['robin'] },
    { file: 'chopper',     name: 'تشوبر',     aliases: ['chopper'] },
    { file: 'shanks',      name: 'شانكس',     aliases: ['shanks'] },
    { file: 'ace',         name: 'ايس',       aliases: ['ace'] },
    { file: 'law',         name: 'لاو',       aliases: ['law'] },
    { file: 'goku',        name: 'غوكو',      aliases: ['goku'] },
    { file: 'vegeta',      name: 'فيجيتا',    aliases: ['vegeta'] },
    { file: 'gohan',       name: 'غوهان',     aliases: ['gohan'] },
    { file: 'frieza',      name: 'فريزا',     aliases: ['frieza', 'freeza'] },
    { file: 'gon',         name: 'غون',       aliases: ['gon'] },
    { file: 'killua',      name: 'كيلوا',     aliases: ['killua'] },
    { file: 'hisoka',      name: 'هيسوكا',    aliases: ['hisoka'] },
    { file: 'kurapika',    name: 'كورابيكا',  aliases: ['kurapika'] },
    { file: 'meruem',      name: 'ميرويم',    aliases: ['meruem'] },
    { file: 'eren',        name: 'ايرين',     aliases: ['eren'] },
    { file: 'mikasa',      name: 'ميكاسا',    aliases: ['mikasa'] },
    { file: 'armin',       name: 'ارمين',     aliases: ['armin'] },
    { file: 'levi',        name: 'ليفاي',     aliases: ['levi'] },
    { file: 'erwin',       name: 'ايروين',    aliases: ['erwin'] },
    { file: 'tanjiro',     name: 'تانجيرو',   aliases: ['tanjiro'] },
    { file: 'nezuko',      name: 'نيزوكو',    aliases: ['nezuko'] },
    { file: 'zenitsu',     name: 'زينيتسو',   aliases: ['zenitsu'] },
    { file: 'inosuke',     name: 'اينوسكي',   aliases: ['inosuke'] },
    { file: 'rengoku',     name: 'رينغوكو',   aliases: ['rengoku'] },
    { file: 'tomioka',     name: 'توميوكا',   aliases: ['tomioka'] },
    { file: 'muzan',       name: 'موزان',     aliases: ['muzan'] },
    { file: 'deku',        name: 'ميدوريا',   aliases: ['midoriya', 'deku'] },
    { file: 'bakugo',      name: 'باكوغو',    aliases: ['bakugo', 'bakugou'] },
    { file: 'todoroki',    name: 'تودوروكي',  aliases: ['todoroki'] },
    { file: 'saitama',     name: 'سايتاما',   aliases: ['saitama'] },
    { file: 'genos',       name: 'جينوس',     aliases: ['genos'] },
    { file: 'ichigo',      name: 'ايتشيغو',   aliases: ['ichigo'] },
    { file: 'rukia',       name: 'روكيا',     aliases: ['rukia'] },
    { file: 'aizen',       name: 'ايزن',      aliases: ['aizen'] },
    { file: 'toshiro',     name: 'توشيرو',    aliases: ['toshiro', 'hitsugaya'] },
];

function getAvailableChars() {
    if (!fs.existsSync(IMAGES_DIR)) return [];
    const files = fs.readdirSync(IMAGES_DIR);
    return characters.filter(c => files.some(f => f.startsWith(c.file + '.')));
}

function getImagePath(file) {
    if (!fs.existsSync(IMAGES_DIR)) return null;
    const files = fs.readdirSync(IMAGES_DIR);
    const found = files.find(f => f.startsWith(file + '.'));
    return found ? path.join(IMAGES_DIR, found) : null;
}

function pickCharacter() {
    const avail = getAvailableChars();
    if (avail.length === 0) return null;
    return avail[Math.floor(Math.random() * avail.length)];
}

// ============================================================
// تطبيع النص للمقارنة
// ============================================================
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

// ============================================================
// حالة الفعاليات
// ============================================================
const activeGames = {}; // chatId → gameState

function getGame(chatId) { return activeGames[chatId]; }

function isDeathNoteActive(chatId) {
    return !!activeGames[chatId]?.active;
}

function clearGameTimers(g) {
    clearTimeout(g.registrationTimeout);
    clearTimeout(g.roundTimeout);
    clearTimeout(g.choiceTimeout);
    clearTimeout(g.preRoundTimeout);
}

function cleanupGame(chatId) {
    const g = activeGames[chatId];
    if (!g) return;
    clearGameTimers(g);
    delete activeGames[chatId];
}

// ============================================================
// بدء التسجيل
// ============================================================
async function startDeathNoteGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (isDeathNoteActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ فعالية ديث نوت مفعلة بالفعل.' });
        return false;
    }

    const g = {
        active: true,
        phase: 'registration',
        players: [],           // { jid, hearts }
        eliminationOrder: [],  // jid بترتيب الخروج
        round: null,
        pendingWinner: null,
        chatId,
        registrationTimeout: null,
        roundTimeout: null,
        choiceTimeout: null,
        preRoundTimeout: null,
    };
    activeGames[chatId] = g;

    await safeSend(sock, chatId, {
        text:
`📓 *فعالية ديث نوت انطلقت!*

📋 *القوانين:*
• كل مشارك يبدأ بـ 3 ❤️ قلوب
• كل جولة راح يرسل البوت: كلمة (كتابة) أو تفكيك أو عكس أو صورة
• 🏆 أول شخص يجاوب صح يفوز بالجولة، ويختار شخص ينقص قلبه بـ *.اختار @شخص*
• من تخلص قلوبه يخرج من الفعالية
• تستمر لين ما يبقى شخص وحيد ← وهو الفائز!

🏅 *الجوائز:*
🥇 المركز الأول: 50 × عدد المشاركين
🥈 المركز الثاني: 50 × نصف عدد المشاركين
🥉 المركز الثالث: نصف جائزة المركز الثاني
🎖️ باقي المشاركين: 50 نقطة لكل واحد

👥 *لتسجيل مشاركتك اكتب:* *.انضم*
⚠️ يجب أن تكون مسجلاً في المتجر أولاً
⏳ التسجيل مفتوح لمدة دقيقة واحدة (الحد الأدنى ${MIN_PLAYERS} لاعبين)`
    });

    g.registrationTimeout = setTimeout(async () => {
        const game = getGame(chatId);
        if (!game || game.phase !== 'registration') return;
        if (game.players.length < MIN_PLAYERS) {
            await safeSend(sock, chatId, {
                text: `⏰ انتهى وقت التسجيل — اللاعبون غير كافيين (${game.players.length}/${MIN_PLAYERS})\n🛑 تم إلغاء فعالية ديث نوت.`
            });
            cleanupGame(chatId);
        } else {
            await beginGame(sock, chatId);
        }
    }, REGISTRATION_MS);

    return true;
}

// ============================================================
// الانضمام
// ============================================================
async function joinDeathNoteGame(sock, chatId, senderJid, message) {
    const g = getGame(chatId);
    if (!g || g.phase !== 'registration') return;

    if (!isRegistered(senderJid)) {
        await safeSend(sock, chatId, {
            text: `❌ @${num(senderJid)} يجب أن تكون مسجلاً في المتجر أولاً!\n💡 سجّل نفسك بـ *.تسجيل <لقبك>*`,
            mentions: [senderJid]
        }, { quoted: message });
        return;
    }

    if (g.players.some(p => p.jid === senderJid)) {
        await safeSend(sock, chatId, {
            text: `⚠️ @${num(senderJid)} أنت مسجل بالفعل!`,
            mentions: [senderJid]
        }, { quoted: message });
        return;
    }

    if (g.players.length >= MAX_PLAYERS) {
        await safeSend(sock, chatId, { text: `❌ وصلنا للحد الأقصى من اللاعبين (${MAX_PLAYERS}).` }, { quoted: message });
        return;
    }

    g.players.push({ jid: senderJid, hearts: HEARTS_START });
    await safeSend(sock, chatId, {
        text: `✅ @${num(senderJid)} انضم للفعالية! ❤️❤️❤️\n👥 اللاعبون: ${g.players.length}`,
        mentions: [senderJid]
    });

    if (g.players.length >= MAX_PLAYERS) {
        clearTimeout(g.registrationTimeout);
        await beginGame(sock, chatId);
    }
}

// ============================================================
// بدء قسري (مشرف)
// ============================================================
async function forceStartDeathNoteGame(sock, chatId, isAdmin, isEliteMember) {
    const g = getGame(chatId);
    if (!g || g.phase !== 'registration') {
        await safeSend(sock, chatId, { text: '⚠️ لا توجد فعالية ديث نوت في مرحلة التسجيل.' });
        return;
    }
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return;
    }
    if (g.players.length < MIN_PLAYERS) {
        await safeSend(sock, chatId, { text: `❌ يحتاج على الأقل ${MIN_PLAYERS} لاعبين للبدء. الحاليون: ${g.players.length}` });
        return;
    }
    clearTimeout(g.registrationTimeout);
    await beginGame(sock, chatId);
}

// ============================================================
// بدء اللعب الفعلي
// ============================================================
async function beginGame(sock, chatId) {
    const g = getGame(chatId);
    if (!g) return;

    g.phase = 'ready';
    const mentions = g.players.map(p => p.jid);
    const list = g.players.map((p, i) => `${i + 1}. @${num(p.jid)} ❤️❤️❤️`).join('\n');

    await safeSend(sock, chatId, {
        text: `🎬 *اكتمل التسجيل! استعدوا...*\n\n${list}\n\n📓 الجولة الأولى تبدأ خلال ${PRE_START_DELAY / 1000} ثواني!`,
        mentions
    });

    g.preRoundTimeout = setTimeout(() => nextRound(sock, chatId), PRE_START_DELAY);
}

// ============================================================
// جولة جديدة
// ============================================================
function buildRoundContent() {
    const type = ROUND_TYPES[Math.floor(Math.random() * ROUND_TYPES.length)];

    if (type === 'كتابة') {
        const word = pickWord();
        return { type, answer: word, aliases: [], prompt: `📖 *اكتب هذه الكلمة:*\n✍️ ${word}` };
    }
    if (type === 'تفكيك') {
        const word = pickWord();
        return { type, answer: dismantleWord(word), aliases: [], prompt: `🔡 *فكّك الكلمة التالية بمسافات:*\n✏️ ${word}` };
    }
    if (type === 'عكس') {
        const word = pickWord();
        return { type, answer: word, aliases: [], prompt: `🔄 *خمن الاسم الصحيح (مقلوب):*\n🔁 ${reverseWord(word)}` };
    }
    // صورة
    const char = pickCharacter();
    if (!char) {
        // ما فيه صور متاحة، رجّع كتابة بدل
        const word = pickWord();
        return { type: 'كتابة', answer: word, aliases: [], prompt: `📖 *اكتب هذه الكلمة:*\n✍️ ${word}` };
    }
    return { type, answer: char.name, aliases: char.aliases, char };
}

async function nextRound(sock, chatId) {
    const g = getGame(chatId);
    if (!g || !g.active) return;

    const alive = g.players.filter(p => p.hearts > 0);
    if (alive.length <= 1) { await finishGame(sock, chatId); return; }

    const content = buildRoundContent();
    g.round = { ...content, winner: null };
    g.phase = 'round';

    if (content.type === 'صورة') {
        try {
            const imgPath = getImagePath(content.char.file);
            const imageBuffer = fs.readFileSync(imgPath);
            await safeSend(sock, chatId, {
                image: imageBuffer,
                caption: `🖼️ *من هذه الشخصية؟*\n⏳ لديكم ${ROUND_TIMEOUT_MS / 1000} ثانية`
            });
        } catch (e) {
            console.error('[DeathNote] فشل إرسال الصورة:', e.message);
            g.round = null;
            return nextRound(sock, chatId);
        }
    } else {
        await safeSend(sock, chatId, { text: `${content.prompt}\n⏳ لديكم ${ROUND_TIMEOUT_MS / 1000} ثانية` });
    }

    if (g.roundTimeout) clearTimeout(g.roundTimeout);
    g.roundTimeout = setTimeout(async () => {
        const game = getGame(chatId);
        if (!game || game.phase !== 'round') return;
        await safeSend(sock, chatId, { text: `⏰ *انتهى الوقت!*\n✅ الإجابة كانت: ${game.round.answer}\n\n🔄 جولة جديدة قريباً... (بدون خسارة قلوب)` });
        game.round = null;
        setTimeout(() => { if (game.active) nextRound(sock, chatId); }, NEXT_ROUND_DELAY);
    }, ROUND_TIMEOUT_MS);
}

// ============================================================
// فحص الإجابات
// ============================================================
async function checkDeathNoteAnswer(sock, message) {
    const chatId = message.key.remoteJid;
    const g = getGame(chatId);
    if (!g || !g.active || g.phase !== 'round' || !g.round) return;

    const rawText = (
        message.message?.conversation ||
        message.message?.extendedTextMessage?.text || ''
    ).trim();
    if (!rawText) return;

    const senderId = message.key.participant || message.key.remoteJid;
    const player = g.players.find(p => p.jid === senderId && p.hearts > 0);
    if (!player) return; // بس المشاركين الأحياء يقدرون يجاوبون

    if (g.round.winner) return;

    const normalized = normalizeAnswer(rawText);
    const isCorrect =
        normalized === normalizeAnswer(g.round.answer) ||
        (g.round.aliases || []).some(a => normalized === normalizeAnswer(a));

    if (!isCorrect) return;

    g.round.winner = senderId;
    if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }

    const targets = g.players.filter(p => p.hearts > 0 && p.jid !== senderId);
    if (targets.length === 0) {
        // ما فيه أحد ثاني حي (حالة نادرة) — أنهِ اللعبة
        await finishGame(sock, chatId);
        return;
    }

    g.phase = 'choice';
    g.pendingWinner = senderId;

    const targetList = targets.map(p => `• @${num(p.jid)} (${'❤️'.repeat(p.hearts)})`).join('\n');
    await safeSend(sock, chatId, {
        text: `🏆 *@${num(senderId)} فاز بالجولة!* 🎉\n✅ الإجابة: ${g.round.answer}\n\n💔 اختر شخص تنقص قلبه بكتابة:\n*.اختار @شخص*\n\n${targetList}\n⏳ عندك ${CHOICE_TIMEOUT_MS / 1000} ثانية`,
        mentions: [senderId, ...targets.map(p => p.jid)]
    });

    g.choiceTimeout = setTimeout(async () => {
        const game = getGame(chatId);
        if (!game || game.phase !== 'choice') return;
        const randTargets = game.players.filter(p => p.hearts > 0 && p.jid !== game.pendingWinner);
        if (randTargets.length === 0) { await finishGame(sock, chatId); return; }
        const chosen = randTargets[Math.floor(Math.random() * randTargets.length)];
        await safeSend(sock, chatId, { text: `⏰ *ما اخترت أحد!* البوت اختار عشوائياً: @${num(chosen.jid)}`, mentions: [chosen.jid] });
        await applyHeartLoss(sock, chatId, chosen.jid);
    }, CHOICE_TIMEOUT_MS);
}

// ============================================================
// اختيار الفائز لمن ينقص قلبه
// ============================================================
async function handleDeathNoteChoice(sock, chatId, senderJid, targetJid, message) {
    const g = getGame(chatId);
    if (!g || !g.active || g.phase !== 'choice') return;
    if (senderJid !== g.pendingWinner) return; // بس الفائز يقدر يختار

    if (!targetJid) {
        await safeSend(sock, chatId, { text: '❌ يجب أن تمنشن الشخص: *.اختار @شخص*' }, { quoted: message });
        return;
    }
    if (targetJid === senderJid) {
        await safeSend(sock, chatId, { text: '❌ لا يمكنك اختيار نفسك!' }, { quoted: message });
        return;
    }
    const target = g.players.find(p => p.jid === targetJid && p.hearts > 0);
    if (!target) {
        await safeSend(sock, chatId, { text: '❌ هذا الشخص غير موجود أو غير مشارك حالياً.' }, { quoted: message });
        return;
    }

    if (g.choiceTimeout) { clearTimeout(g.choiceTimeout); g.choiceTimeout = null; }
    await applyHeartLoss(sock, chatId, targetJid);
}

async function applyHeartLoss(sock, chatId, targetJid) {
    const g = getGame(chatId);
    if (!g) return;

    const target = g.players.find(p => p.jid === targetJid);
    if (!target) return;

    target.hearts = Math.max(0, target.hearts - 1);
    g.round = null;
    g.pendingWinner = null;

    if (target.hearts <= 0) {
        g.eliminationOrder.push(targetJid);
        await safeSend(sock, chatId, { text: `💔 @${num(targetJid)} خسر آخر قلب وخرج من فعالية ديث نوت!`, mentions: [targetJid] });
    } else {
        await safeSend(sock, chatId, { text: `💔 @${num(targetJid)} خسر قلب! المتبقي: ${'❤️'.repeat(target.hearts)}`, mentions: [targetJid] });
    }

    const alive = g.players.filter(p => p.hearts > 0);
    if (alive.length <= 1) {
        await finishGame(sock, chatId);
        return;
    }

    g.phase = 'round';
    await safeSend(sock, chatId, { text: '🔄 *الجولة الجديدة تبدأ خلال ثواني...*' });
    g.preRoundTimeout = setTimeout(() => { if (g.active) nextRound(sock, chatId); }, NEXT_ROUND_DELAY);
}

// ============================================================
// نهاية الفعالية وتوزيع الجوائز
// ============================================================
async function finishGame(sock, chatId) {
    const g = getGame(chatId);
    if (!g) return;
    clearGameTimers(g);
    g.active = false;

    const N = g.players.length;
    const alive = g.players.filter(p => p.hearts > 0);
    const winnerJid = alive.length >= 1 ? alive[0].jid : g.eliminationOrder[g.eliminationOrder.length - 1];

    const order = [...g.eliminationOrder]; // بترتيب الخروج (الأول للخروج أولاً)
    const secondJid = order.length >= 1 ? order[order.length - 1] : null;
    const thirdJid  = order.length >= 2 ? order[order.length - 2] : null;
    const restJids  = order.slice(0, Math.max(0, order.length - 2));

    const firstAmount  = 50 * N;
    const secondAmount = secondJid ? Math.round(50 * N / 2) : 0;
    const thirdAmount  = thirdJid ? Math.round(secondAmount / 2) : 0;
    const restAmount   = 50;

    let resultText = `📓 *انتهت فعالية ديث نوت!*\n\n🏅 *النتائج النهائية:*\n\n🥇 @${num(winnerJid)} — ${firstAmount} نقطة`;
    if (isRegistered(winnerJid)) addCoins(winnerJid, firstAmount);

    const mentions = [winnerJid];

    if (secondJid) {
        resultText += `\n🥈 @${num(secondJid)} — ${secondAmount} نقطة`;
        if (isRegistered(secondJid)) addCoins(secondJid, secondAmount);
        mentions.push(secondJid);
    }
    if (thirdJid) {
        resultText += `\n🥉 @${num(thirdJid)} — ${thirdAmount} نقطة`;
        if (isRegistered(thirdJid)) addCoins(thirdJid, thirdAmount);
        mentions.push(thirdJid);
    }
    if (restJids.length > 0) {
        resultText += `\n\n🎖️ *باقي المشاركين* (${restJids.length}):`;
        for (const jid of restJids) {
            resultText += `\n• @${num(jid)} — ${restAmount} نقطة`;
            if (isRegistered(jid)) addCoins(jid, restAmount);
            mentions.push(jid);
        }
    }

    await safeSend(sock, chatId, { text: resultText, mentions });

    delete activeGames[chatId];
}

// ============================================================
// إيقاف
// ============================================================
async function stopDeathNoteGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (!isDeathNoteActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ لا توجد فعالية ديث نوت نشطة.' });
        return false;
    }
    cleanupGame(chatId);
    await safeSend(sock, chatId, { text: '🛑 *تم إيقاف فعالية ديث نوت.*' });
    return true;
}

function forceStopDeathNoteGame(chatId) {
    if (!activeGames[chatId]) return false;
    cleanupGame(chatId);
    return true;
}

// ============================================================
// Exports
// ============================================================
module.exports = {
    startDeathNoteGame,
    stopDeathNoteGame,
    forceStopDeathNoteGame,
    joinDeathNoteGame,
    forceStartDeathNoteGame,
    checkDeathNoteAnswer,
    handleDeathNoteChoice,
    isDeathNoteActive,
    getGame,
};
