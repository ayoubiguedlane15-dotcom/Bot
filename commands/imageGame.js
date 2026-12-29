/**
 * فعالية الصور
 * البوت يرسل صورة شخصية أنمي من مجلد images/ والأول يكتب اسمها يفوز
 */
const { safeSend } = require('../lib/safeSend');
const { awardGameWin, isRegistered, GAME_WIN_POINTS, GAME_POINTS } = require('../lib/shopDb');
const fs = require('fs');
const path = require('path');

const IMAGES_DIR = path.join(__dirname, '../images');

// اسم الملف (بدون امتداد) ← الاسم العربي + أسماء بديلة مقبولة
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

// فلتر الشخصيات اللي عندها صورة فعلاً في المجلد
function getAvailableChars() {
    if (!fs.existsSync(IMAGES_DIR)) return [];
    const files = fs.readdirSync(IMAGES_DIR);
    return characters.filter(c =>
        files.some(f => f.startsWith(c.file + '.'))
    );
}

function getImagePath(file) {
    if (!fs.existsSync(IMAGES_DIR)) return null;
    const files = fs.readdirSync(IMAGES_DIR);
    const found = files.find(f => f.startsWith(file + '.'));
    return found ? path.join(IMAGES_DIR, found) : null;
}

const imageGames = {};

function getGame(chatId) {
    if (!imageGames[chatId]) {
        imageGames[chatId] = {
            active: false,
            current: null,
            roundActive: false,
            winner: null,
            roundTimeout: null,
            ignoreAnswersUntil: 0,
            usedIndexes: [],
        };
    }
    return imageGames[chatId];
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

function isImageGameActive(chatId) {
    return imageGames[chatId]?.active === true;
}

async function startImageGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (isImageGameActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ فعالية الصور مفعلة بالفعل.' });
        return false;
    }

    const available = getAvailableChars();
    if (available.length === 0) {
        await safeSend(sock, chatId, { text: '❌ ما في صور في مجلد images/ — أضف صور الشخصيات أولاً.' });
        return false;
    }

    const g = getGame(chatId);
    g.active = true;
    g.usedIndexes = [];
    g.ignoreAnswersUntil = 0;

    await safeSend(sock, chatId, {
        text: '🖼️ *بدأت فعالية الصور!*\nسأرسل لكم صورة شخصية أنمي، ومن يكتب اسمها أول يفوز!'
    });

    setTimeout(() => nextImageRound(sock, chatId), 3000);
    return true;
}

async function stopImageGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (!isImageGameActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ لا توجد فعالية صور نشطة.' });
        return false;
    }

    const g = getGame(chatId);
    g.active = false;
    g.roundActive = false;
    if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }
    delete imageGames[chatId];

    await safeSend(sock, chatId, { text: '🛑 *تم إيقاف فعالية الصور.*' });
    return true;
}

async function nextImageRound(sock, chatId) {
    const g = getGame(chatId);
    if (!g.active) return;

    const available = getAvailableChars();
    const remaining = available.filter((_, i) => !g.usedIndexes.includes(i));

    if (remaining.length === 0) {
        g.usedIndexes = [];
        return nextImageRound(sock, chatId);
    }

    const idx = Math.floor(Math.random() * remaining.length);
    const char = remaining[idx];
    g.usedIndexes.push(available.indexOf(char));
    g.current = char;
    g.roundActive = true;
    g.winner = null;

    const imgPath = getImagePath(char.file);
    if (!imgPath) return nextImageRound(sock, chatId);

    try {
        const imageBuffer = fs.readFileSync(imgPath);
        await safeSend(sock, chatId, {
            image: imageBuffer,
            caption: '🖼️ *من هذه الشخصية؟*\n⏳ لديكم 30 ثانية'
        });
    } catch (e) {
        console.error('[ImageGame] فشل إرسال الصورة:', e.message);
        return nextImageRound(sock, chatId);
    }

    if (g.roundTimeout) clearTimeout(g.roundTimeout);
    g.roundTimeout = setTimeout(async () => {
        if (g.roundActive && g.active) {
            g.roundActive = false;
            await safeSend(sock, chatId, {
                text: `⏰ *انتهى الوقت!*\n✅ الإجابة كانت: ${g.current.name}\n\n🔄 جولة جديدة قريباً...`
            });
            setTimeout(() => { if (g.active) nextImageRound(sock, chatId); }, 4000);
        }
    }, 30000);
}

async function checkImageAnswer(sock, message) {
    const chatId = message.key.remoteJid;
    const g = getGame(chatId);

    if (!g.roundActive || !g.active || !g.current) return;
    if (Date.now() < g.ignoreAnswersUntil) return;

    const rawText = (
        message.message?.conversation ||
        message.message?.extendedTextMessage?.text || ''
    ).trim();
    if (!rawText) return;

    const senderId = message.key.participant || message.key.remoteJid;
    const normalized = normalizeText(rawText);

    const isCorrect =
        normalized === normalizeText(g.current.name) ||
        g.current.aliases.some(a => normalized === normalizeText(a));

    if (isCorrect) {
        if (g.winner) return;
        g.winner = senderId;
        g.roundActive = false;
        g.ignoreAnswersUntil = Date.now() + 2000;

        if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }

        const userNum = senderId.split('@')[0];
        let pointsNote = '';
        if (isRegistered(senderId, chatId)) {
            awardGameWin(senderId, 'image', chatId);
            pointsNote = `\n💰 +${GAME_POINTS.image} نقطة للمتجر`;
        }
        await safeSend(sock, chatId, {
            text: `🏆 *@${userNum} فاز!* 🎉\n✅ الإجابة: ${g.current.name}${pointsNote}\n\n🔄 جولة جديدة قريباً...`,
            mentions: [senderId]
        });

        setTimeout(() => {
            g.ignoreAnswersUntil = 0;
            if (g.active) nextImageRound(sock, chatId);
        }, 4000);
    }
}

// إيقاف فوري بدون فحص صلاحيات ولا رسالة — يُستخدم داخلياً عند إيقاف البوت بـ .إيقاف
function forceStopImageGame(chatId) {
    if (!isImageGameActive(chatId)) return false;
    const g = getGame(chatId);
    g.active = false;
    g.roundActive = false;
    if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }
    delete imageGames[chatId];
    return true;
}

module.exports = { startImageGame, stopImageGame, forceStopImageGame, checkImageAnswer, isImageGameActive, characters, getAvailableChars, getImagePath };
