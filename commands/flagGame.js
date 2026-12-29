/**
 * فعالية أعلام الدول
 * البوت يرسل علم دولة، وأول من يكتب اسم الدولة الصحيح يفوز
 */
const { safeSend } = require('../lib/safeSend');
const { awardGameWin, isRegistered, GAME_WIN_POINTS, GAME_POINTS } = require('../lib/shopDb');

const countries = [
    // الخليج والوطن العربي
    { flag: '🇸🇦', name: 'السعودية',   aliases: ['saudi', 'ksa'] },
    { flag: '🇦🇪', name: 'الامارات',   aliases: ['uae', 'الإمارات'] },
    { flag: '🇰🇼', name: 'الكويت',     aliases: ['kuwait'] },
    { flag: '🇶🇦', name: 'قطر',        aliases: ['qatar'] },
    { flag: '🇧🇭', name: 'البحرين',    aliases: ['bahrain'] },
    { flag: '🇴🇲', name: 'عمان',       aliases: ['oman'] },
    { flag: '🇾🇪', name: 'اليمن',      aliases: ['yemen'] },
    { flag: '🇯🇴', name: 'الاردن',     aliases: ['jordan', 'الأردن'] },
    { flag: '🇱🇧', name: 'لبنان',      aliases: ['lebanon'] },
    { flag: '🇸🇾', name: 'سوريا',      aliases: ['syria'] },
    { flag: '🇮🇶', name: 'العراق',     aliases: ['iraq'] },
    { flag: '🇪🇬', name: 'مصر',        aliases: ['egypt'] },
    { flag: '🇱🇾', name: 'ليبيا',      aliases: ['libya'] },
    { flag: '🇹🇳', name: 'تونس',       aliases: ['tunisia'] },
    { flag: '🇩🇿', name: 'الجزائر',    aliases: ['algeria'] },
    { flag: '🇲🇦', name: 'المغرب',     aliases: ['morocco'] },
    { flag: '🇸🇩', name: 'السودان',    aliases: ['sudan'] },
    { flag: '🇵🇸', name: 'فلسطين',     aliases: ['palestine'] },
    { flag: '🇸🇴', name: 'الصومال',    aliases: ['somalia'] },
    { flag: '🇲🇷', name: 'موريتانيا',  aliases: ['mauritania'] },
    { flag: '🇩🇯', name: 'جيبوتي',     aliases: ['djibouti'] },
    { flag: '🇰🇲', name: 'جزر القمر',  aliases: ['comoros'] },
    // آسيا
    { flag: '🇹🇷', name: 'تركيا',      aliases: ['turkey'] },
    { flag: '🇮🇷', name: 'ايران',      aliases: ['iran'] },
    { flag: '🇵🇰', name: 'باكستان',    aliases: ['pakistan'] },
    { flag: '🇮🇳', name: 'الهند',      aliases: ['india'] },
    { flag: '🇧🇩', name: 'بنغلاديش',   aliases: ['bangladesh'] },
    { flag: '🇱🇰', name: 'سريلانكا',   aliases: ['sri lanka'] },
    { flag: '🇳🇵', name: 'نيبال',      aliases: ['nepal'] },
    { flag: '🇦🇫', name: 'افغانستان',  aliases: ['afghanistan'] },
    { flag: '🇨🇳', name: 'الصين',      aliases: ['china'] },
    { flag: '🇯🇵', name: 'اليابان',    aliases: ['japan'] },
    { flag: '🇰🇷', name: 'كوريا الجنوبية', aliases: ['korea', 'south korea'] },
    { flag: '🇰🇵', name: 'كوريا الشمالية', aliases: ['north korea'] },
    { flag: '🇹🇼', name: 'تايوان',     aliases: ['taiwan'] },
    { flag: '🇭🇰', name: 'هونغ كونغ',  aliases: ['hong kong'] },
    { flag: '🇹🇭', name: 'تايلاند',    aliases: ['thailand'] },
    { flag: '🇻🇳', name: 'فيتنام',     aliases: ['vietnam'] },
    { flag: '🇮🇩', name: 'اندونيسيا',  aliases: ['indonesia'] },
    { flag: '🇲🇾', name: 'ماليزيا',    aliases: ['malaysia'] },
    { flag: '🇵🇭', name: 'الفلبين',    aliases: ['philippines'] },
    { flag: '🇸🇬', name: 'سنغافورة',   aliases: ['singapore'] },
    { flag: '🇲🇲', name: 'ميانمار',    aliases: ['myanmar', 'burma'] },
    { flag: '🇰🇭', name: 'كمبوديا',    aliases: ['cambodia'] },
    { flag: '🇱🇦', name: 'لاوس',       aliases: ['laos'] },
    { flag: '🇲🇳', name: 'منغوليا',    aliases: ['mongolia'] },
    { flag: '🇰🇿', name: 'كازاخستان',  aliases: ['kazakhstan'] },
    { flag: '🇺🇿', name: 'اوزبكستان',  aliases: ['uzbekistan'] },
    { flag: '🇮🇱', name: 'اسرائيل',    aliases: ['israel'] },
    { flag: '🇬🇪', name: 'جورجيا',     aliases: ['georgia'] },
    { flag: '🇦🇲', name: 'ارمينيا',    aliases: ['armenia'] },
    { flag: '🇦🇿', name: 'اذربيجان',   aliases: ['azerbaijan'] },
    // أوروبا
    { flag: '🇺🇸', name: 'امريكا',     aliases: ['usa', 'america', 'أمريكا'] },
    { flag: '🇨🇦', name: 'كندا',       aliases: ['canada'] },
    { flag: '🇬🇧', name: 'بريطانيا',   aliases: ['england', 'uk', 'britain'] },
    { flag: '🇫🇷', name: 'فرنسا',      aliases: ['france'] },
    { flag: '🇩🇪', name: 'المانيا',    aliases: ['germany', 'ألمانيا'] },
    { flag: '🇮🇹', name: 'ايطاليا',    aliases: ['italy'] },
    { flag: '🇪🇸', name: 'اسبانيا',    aliases: ['spain'] },
    { flag: '🇵🇹', name: 'البرتغال',   aliases: ['portugal'] },
    { flag: '🇳🇱', name: 'هولندا',     aliases: ['netherlands'] },
    { flag: '🇧🇪', name: 'بلجيكا',     aliases: ['belgium'] },
    { flag: '🇨🇭', name: 'سويسرا',     aliases: ['switzerland'] },
    { flag: '🇦🇹', name: 'النمسا',     aliases: ['austria'] },
    { flag: '🇸🇪', name: 'السويد',     aliases: ['sweden'] },
    { flag: '🇳🇴', name: 'النرويج',    aliases: ['norway'] },
    { flag: '🇩🇰', name: 'الدنمارك',   aliases: ['denmark'] },
    { flag: '🇫🇮', name: 'فنلندا',     aliases: ['finland'] },
    { flag: '🇮🇪', name: 'ايرلندا',    aliases: ['ireland'] },
    { flag: '🇮🇸', name: 'ايسلندا',    aliases: ['iceland'] },
    { flag: '🇵🇱', name: 'بولندا',     aliases: ['poland'] },
    { flag: '🇨🇿', name: 'التشيك',     aliases: ['czech', 'czechia'] },
    { flag: '🇸🇰', name: 'سلوفاكيا',   aliases: ['slovakia'] },
    { flag: '🇭🇺', name: 'المجر',      aliases: ['hungary'] },
    { flag: '🇷🇴', name: 'رومانيا',    aliases: ['romania'] },
    { flag: '🇧🇬', name: 'بلغاريا',    aliases: ['bulgaria'] },
    { flag: '🇬🇷', name: 'اليونان',    aliases: ['greece'] },
    { flag: '🇭🇷', name: 'كرواتيا',    aliases: ['croatia'] },
    { flag: '🇷🇸', name: 'صربيا',      aliases: ['serbia'] },
    { flag: '🇺🇦', name: 'اوكرانيا',   aliases: ['ukraine'] },
    { flag: '🇷🇺', name: 'روسيا',      aliases: ['russia'] },
    { flag: '🇧🇾', name: 'روسيا البيضاء', aliases: ['belarus'] },
    { flag: '🇦🇱', name: 'البانيا',    aliases: ['albania'] },
    { flag: '🇱🇺', name: 'لوكسمبورغ',  aliases: ['luxembourg'] },
    { flag: '🇲🇹', name: 'مالطا',      aliases: ['malta'] },
    { flag: '🇨🇾', name: 'قبرص',       aliases: ['cyprus'] },
    // أفريقيا
    { flag: '🇳🇬', name: 'نيجيريا',    aliases: ['nigeria'] },
    { flag: '🇰🇪', name: 'كينيا',      aliases: ['kenya'] },
    { flag: '🇪🇹', name: 'اثيوبيا',    aliases: ['ethiopia'] },
    { flag: '🇬🇭', name: 'غانا',       aliases: ['ghana'] },
    { flag: '🇿🇦', name: 'جنوب افريقيا', aliases: ['south africa'] },
    { flag: '🇸🇳', name: 'السنغال',    aliases: ['senegal'] },
    { flag: '🇹🇿', name: 'تنزانيا',    aliases: ['tanzania'] },
    { flag: '🇺🇬', name: 'اوغندا',     aliases: ['uganda'] },
    { flag: '🇨🇮', name: 'ساحل العاج', aliases: ['ivory coast', "cote d'ivoire"] },
    { flag: '🇨🇲', name: 'الكاميرون',  aliases: ['cameroon'] },
    { flag: '🇿🇼', name: 'زيمبابوي',   aliases: ['zimbabwe'] },
    { flag: '🇷🇼', name: 'رواندا',     aliases: ['rwanda'] },
    // أمريكا اللاتينية وأوقيانوسيا
    { flag: '🇧🇷', name: 'البرازيل',   aliases: ['brazil'] },
    { flag: '🇦🇷', name: 'الارجنتين',  aliases: ['argentina'] },
    { flag: '🇲🇽', name: 'المكسيك',    aliases: ['mexico'] },
    { flag: '🇨🇱', name: 'تشيلي',      aliases: ['chile'] },
    { flag: '🇨🇴', name: 'كولومبيا',   aliases: ['colombia'] },
    { flag: '🇵🇪', name: 'بيرو',       aliases: ['peru'] },
    { flag: '🇻🇪', name: 'فنزويلا',    aliases: ['venezuela'] },
    { flag: '🇪🇨', name: 'الاكوادور',  aliases: ['ecuador'] },
    { flag: '🇺🇾', name: 'اوروغواي',   aliases: ['uruguay'] },
    { flag: '🇨🇺', name: 'كوبا',       aliases: ['cuba'] },
    { flag: '🇦🇺', name: 'استراليا',   aliases: ['australia'] },
    { flag: '🇳🇿', name: 'نيوزيلندا',  aliases: ['new zealand'] },
];

const flagGames = {};

function getGame(chatId) {
    if (!flagGames[chatId]) {
        flagGames[chatId] = {
            active: false,
            current: null,
            roundActive: false,
            winner: null,
            roundTimeout: null,
            ignoreAnswersUntil: 0,
            usedIndexes: [],
        };
    }
    return flagGames[chatId];
}

function normalizeText(text) {
    return text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')       // حركات لاتينية (احتياط)
        .replace(/[\u064B-\u065F\u0670]/g, '') // حركات عربية (تشكيل)
        .replace(/[\u0640]/g, '')              // إزالة التطويل (ـ)
        .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, '') // حروف مخفية/اتجاه
        .replace(/^ال/, '')                    // إزالة "ال" التعريف من البداية
        .replace(/[إأآا]/g, 'ا')
        .replace(/[ى]/g, 'ي')
        .replace(/\s+/g, ' ')
        .toLowerCase()
        .trim();
}

function isFlagGameActive(chatId) {
    return flagGames[chatId]?.active === true;
}

async function startFlagGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (isFlagGameActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ فعالية أعلام الدول مفعلة بالفعل.' });
        return false;
    }

    const g = getGame(chatId);
    g.active = true;
    g.usedIndexes = [];
    g.ignoreAnswersUntil = 0;

    await safeSend(sock, chatId, {
        text: '🌍 *بدأت فعالية أعلام الدول!*\nسأرسل علم دولة، ومن يكتب اسمها أول يفوز!'
    });

    setTimeout(() => nextFlagRound(sock, chatId), 3000);
    return true;
}

async function stopFlagGame(sock, chatId, isAdmin, isEliteMember) {
    if (!isAdmin && !isEliteMember) {
        await safeSend(sock, chatId, { text: '❌ هذا الأمر للمشرفين والنخبة فقط.' });
        return false;
    }
    if (!isFlagGameActive(chatId)) {
        await safeSend(sock, chatId, { text: '⚠️ لا توجد فعالية أعلام نشطة.' });
        return false;
    }

    const g = getGame(chatId);
    g.active = false;
    g.roundActive = false;
    if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }
    delete flagGames[chatId];

    await safeSend(sock, chatId, { text: '🛑 *تم إيقاف فعالية أعلام الدول.*' });
    return true;
}

// إيقاف فوري بدون فحص صلاحيات ولا رسالة — يُستخدم داخلياً عند إيقاف البوت بـ .إيقاف
function forceStopFlagGame(chatId) {
    if (!isFlagGameActive(chatId)) return false;
    const g = getGame(chatId);
    g.active = false;
    g.roundActive = false;
    if (g.roundTimeout) { clearTimeout(g.roundTimeout); g.roundTimeout = null; }
    delete flagGames[chatId];
    return true;
}

function nextFlagRound(sock, chatId) {
    const g = getGame(chatId);
    if (!g.active) return;

    const remaining = countries.filter((_, i) => !g.usedIndexes.includes(i));
    let pool = remaining;
    if (pool.length === 0) {
        g.usedIndexes = [];
        pool = countries;
    }

    const idx = Math.floor(Math.random() * pool.length);
    const country = pool[idx];
    g.usedIndexes.push(countries.indexOf(country));
    g.current = country;
    g.roundActive = true;
    g.winner = null;

    safeSend(sock, chatId, {
        text: `🌍 *ما هي هذه الدولة؟*\n\n${country.flag}\n\n⏳ لديكم 25 ثانية`
    });

    if (g.roundTimeout) clearTimeout(g.roundTimeout);
    g.roundTimeout = setTimeout(async () => {
        if (g.roundActive && g.active) {
            g.roundActive = false;
            await safeSend(sock, chatId, {
                text: `⏰ *انتهى الوقت!*\n✅ الإجابة كانت: ${g.current.name}\n\n🔄 جولة جديدة قريباً...`
            });
            setTimeout(() => { if (g.active) nextFlagRound(sock, chatId); }, 4000);
        }
    }, 25000);
}

async function checkFlagAnswer(sock, message) {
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
            awardGameWin(senderId, 'flag', chatId);
            pointsNote = `\n💰 +${GAME_POINTS.flag} نقطة للمتجر`;
        }
        await safeSend(sock, chatId, {
            text: `🏆 *@${userNum} فاز!* 🎉\n✅ الإجابة: ${g.current.flag} ${g.current.name}${pointsNote}\n\n🔄 جولة جديدة قريباً...`,
            mentions: [senderId]
        });

        setTimeout(() => {
            g.ignoreAnswersUntil = 0;
            if (g.active) nextFlagRound(sock, chatId);
        }, 4000);
    }
}

module.exports = { startFlagGame, stopFlagGame, forceStopFlagGame, checkFlagAnswer, isFlagGameActive, countries };
