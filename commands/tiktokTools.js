const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const axios = require('axios');
const YouTubeSr = require('youtube-sr').default;
const sharp = require('sharp');

// 🖥️ سيرفر برام محدودة (1GB) ومعالج واحد تقريباً — نحدد sharp
// بخيط واحد بدل ما يفتح خيوط بعدد الأنوية ويزاحم باقي البوت.
sharp.concurrency(1);
const ffmpeg = require('fluent-ffmpeg');
const ytdl = require('youtube-dl-exec');

const {
    getContentType,
    downloadMediaMessage,
    downloadContentFromMessage,
    prepareWAMessageMedia,
    proto
} = require('baileys');

const {
    hasPermission
} = require('../lib/shopDb');

const {
    isOwner,
    isElite,
    jidMatches,
    normalizeJid
} = require('../lib/db');

const {
    safeSend
} = require('../lib/safeSend');

const {
    runHeavyJob
} = require('../lib/heavyJobLimit');

/* =========================
   المجلد المؤقت
========================= */

const TEMP_DIR = path.join(
    __dirname,
    '..',
    'temp'
);

if (!fs.existsSync(TEMP_DIR)) {
    fs.mkdirSync(
        TEMP_DIR,
        {
            recursive: true
        }
    );
}

/* =========================
   أسماء الصلاحيات
========================= */

const FEATURE_NAMES = {
    perm_tiktok_edit:
        'إيديت (فيديوهات قصيرة)',

    perm_tiktok_search:
        'البحث عن فيديو',

    perm_link_dl:
        'تحميل الروابط',

    perm_sticker:
        'تحويل الملصقات',

    perm_music:
        'البحث عن الموسيقى',

    perm_extract:
        'استخراج الصوت',

    perm_sticker_img:
        'تحويل الملصق لصورة'
};

/* =========================
   عمليات البحث المعلقة
========================= */

const pendingSearches =
    new Map();

const SEARCH_TIMEOUT =
    120000;

/*
 * 📏 حد مدة "شورت" — بحث/إيديت يوتيوب يقتصر
 * على فيديوهات بهذا الطول أو أقل (بالثواني).
 */
const MAX_SHORT_SECONDS = 60;

/*
 * 🔁 تذكّر الفيديوهات اللي طلعت مؤخراً لكل قروب
 * بأمر الإيديت — عشان لو بحثت بنفس الاسم مرة ثانية
 * قريب، يعطيك فيديوهات غير اللي شفتها قبل بدل ما
 * يكرر نفس القائمة بنفس الترتيب كل مرة.
 */
const recentEditResults =
    new Map();

const RECENT_EDIT_TTL =
    3 * 60 * 60 * 1000;

const RECENT_EDIT_MAX =
    40;

function getRecentEditUrls(
    chatId
) {
    const now = Date.now();

    const list =
        (
            recentEditResults.get(
                chatId
            ) || []
        )
            .filter(
                entry =>
                    now - entry.ts <
                    RECENT_EDIT_TTL
            );

    recentEditResults.set(
        chatId,
        list
    );

    return new Set(
        list.map(
            entry => entry.url
        )
    );
}

function recordEditUrls(
    chatId,
    urls
) {
    const now = Date.now();

    const existing =
        recentEditResults.get(
            chatId
        ) || [];

    const updated =
        [
            ...existing,
            ...urls
                .filter(Boolean)
                .map(url => ({
                    url,
                    ts: now
                }))
        ].slice(
            -RECENT_EDIT_MAX
        );

    recentEditResults.set(
        chatId,
        updated
    );
}

/* =========================
   بحث يوتيوب عبر yt-dlp
   (بديل عن yt-search اللي
   توقفت عن العمل بسبب تغييرات
   يوتيوب على صفحة النتائج)
========================= */

/* =========================
   بحث يوتيوب — youtube-sr أولاً
   (يقرأ صفحة نتائج يوتيوب الحقيقية
   فيعطي نفس ترتيب النتائج اللي تشوفها
   بالتطبيق)، ولو فشل نرجع لـ yt-dlp
   كخط رجعة.
========================= */

/*
 * youtube-sr يعتمد على fetch العالمية. النود
 * الأقدم من v18 ما فيها fetch افتراضياً، فلو
 * ماكو fetch نحاول نجيب polyfill من undici أو
 * node-fetch (لو موجودة كـ dependency). لو ماكو
 * ولا وحدة، youtube-sr بترمي خطأ صامت ونرجع
 * تلقائياً لـ yt-dlp بدون ما نلاحظ.
 */
if (typeof fetch === 'undefined') {
    let polyfilled = false;

    try {
        global.fetch =
            require('undici').fetch;

        polyfilled = true;

    } catch (e1) {
        try {
            global.fetch =
                require('node-fetch');

            polyfilled = true;

        } catch (e2) {
            // لا يوجد polyfill متوفر
        }
    }

    console.log(
        polyfilled
            ? '[youtube-sr] تم تفعيل fetch polyfill.'
            : '⚠️ [youtube-sr] لا يوجد fetch عالمي ولا polyfill (undici/node-fetch) — youtube-sr غالباً بيفشل وبيرجع دايماً لـ yt-dlp. ثبّت Node 18+ أو npm install undici.'
    );
}

/*
 * تحويل عدد المشاهدات — بعض نسخ youtube-sr ترجعها
 * كنص ("673022078") مو رقم.
 */
function parseYoutubeSrViews(
    views
) {
    if (
        typeof views === 'number' &&
        views >= 0
    ) {
        return views;
    }

    if (typeof views === 'string') {
        const digits =
            views.replace(
                /[^0-9]/g,
                ''
            );

        if (digits) {
            return parseInt(
                digits,
                10
            );
        }
    }

    return null;
}

/*
 * تحويل المدة — بعض نسخ youtube-sr ترجع duration
 * بالميلي ثانية (رقم)، وبعضها بس durationFormatted
 * كنص ("3:35" أو "1:02:15").
 */
function parseYoutubeSrSeconds(
    video
) {
    /*
     * ⚠️ youtube-sr يرجّع duration بالثواني
     * جاهزة (Util.parseDuration بالمكتبة نفسها)،
     * مو بالميلي ثانية. القسمة على 1000 كانت
     * تحوّل كل مدة لصفر وتلغي كل النتائج بالفلتر
     * (seconds <= 0) — وهذا كان يفشّل youtube-sr
     * بصمت ويرجعنا لـ yt-dlp القديمة كل مرة.
     */
    if (
        typeof video?.duration ===
            'number' &&
        video.duration > 0
    ) {
        return Math.round(
            video.duration
        );
    }

    const formatted =
        video?.durationFormatted;

    if (typeof formatted === 'string') {
        const parts =
            formatted
                .split(':')
                .map(Number);

        if (
            parts.length &&
            parts.every(
                n => !isNaN(n)
            )
        ) {
            return parts.reduce(
                (acc, n) =>
                    acc * 60 + n,
                0
            );
        }
    }

    return null;
}

async function searchViaYoutubeSr(
    query,
    limit
) {
    const results =
        await YouTubeSr.search(
            query,
            {
                limit,
                safeSearch: false
            }
        );

    return (results || [])
        .map(v => {
            const url =
                v?.url ||
                (
                    v?.id
                        ? `https://www.youtube.com/watch?v=${v.id}`
                        : null
                );

            return {
                title: v?.title || '',
                url,
                seconds:
                    parseYoutubeSrSeconds(v),
                views:
                    parseYoutubeSrViews(
                        v?.views
                    )
            };
        })
        .filter(v => v.url);
}

async function ytdlpSearchViaYtdlp(
    query,
    limit = 10
) {
    try {
        const result =
            await ytdl(
                `ytsearch${limit}:${query}`,
                {
                    dumpSingleJson: true,
                    flatPlaylist: true,
                    noWarnings: true,
                    noCheckCertificates: true,
                    skipDownload: true
                }
            );

        const entries =
            result?.entries || [];

        const videos =
            entries
                .map(e => {
                    const id =
                        e.id || '';

                    const url =
                        (
                            e.url &&
                            /^https?:\/\//i.test(e.url)
                        )
                            ? e.url
                            : (
                                id
                                    ? `https://www.youtube.com/watch?v=${id}`
                                    : null
                              );

                    return {
                        title: e.title || '',
                        url,
                        seconds:
                            (
                                typeof e.duration ===
                                    'number' &&
                                e.duration > 0
                            )
                                ? e.duration
                                : null,
                        views:
                            (
                                typeof e.view_count ===
                                    'number' &&
                                e.view_count >= 0
                            )
                                ? e.view_count
                                : null
                    };
                })
                .filter(v => v.url);

        return { videos };

    } catch (error) {
        console.log(
            '[ytdlpSearchViaYtdlp] فشل البحث عن:',
            query,
            '-',
            error?.message || error
        );

        return { videos: [] };
    }
}

async function ytdlpSearch(
    query,
    limit = 10
) {
    try {
        const videos =
            await withTimeout(
                searchViaYoutubeSr(
                    query,
                    limit
                ),
                12000,
                'youtube-sr-search'
            );

        if (videos.length) {
            console.log(
                '[ytdlpSearch] ✅ youtube-sr رجع',
                videos.length,
                'نتيجة لـ:',
                query
            );

            return { videos };
        }

        console.log(
            '[ytdlpSearch] youtube-sr ما رجع نتائج، رجوع لـ yt-dlp:',
            query
        );

    } catch (error) {
        console.log(
            '[ytdlpSearch] فشل youtube-sr، رجوع لـ yt-dlp:',
            query,
            '-',
            error?.message || error
        );

        console.log(
            '[ytdlpSearch] تفاصيل الخطأ (للتشخيص):',
            error?.stack ||
            String(error)
        );
    }

    return ytdlpSearchViaYtdlp(
        query,
        limit
    );
}

/* =========================
   مساعد المهلة
========================= */

function withTimeout(
    promise,
    ms,
    name = 'operation'
) {
    return Promise.race([
        promise,

        new Promise(
            (_, reject) => {
                setTimeout(() => {
                    reject(
                        new Error(
                            `${name} timed out`
                        )
                    );
                }, ms);
            }
        )
    ]);
}

/* =========================
   اختصار النص
========================= */

function truncate(
    value,
    max = 500
) {
    const text =
        String(value || '');

    if (text.length <= max) {
        return text;
    }

    return (
        text.slice(0, max) +
        '...'
    );
}

/* =========================
   تنسيق عدد المشاهدات
========================= */

function formatViews(
    views
) {
    if (
        typeof views !== 'number' ||
        views < 0
    ) {
        return '';
    }

    if (views >= 1000000) {
        return (
            (views / 1000000)
                .toFixed(1)
                .replace(/\.0$/, '') +
            'M views'
        );
    }

    if (views >= 1000) {
        return (
            (views / 1000)
                .toFixed(1)
                .replace(/\.0$/, '') +
            'K views'
        );
    }

    return `${views} views`;
}

/* =========================
   الصلاحيات
========================= */

async function requirePermission(
    sock,
    chatId,
    senderJid,
    message,
    key,
    buyHint
) {
    try {
        /*
         * المالك والنخبة مسموح لهم
         * بشكل دائم.
         */
        if (
            isOwner(senderJid) ||
            isElite(senderJid)
        ) {
            return true;
        }

        /*
         * المستخدم العادي يقدر يستخدم
         * الأمر إذا كان مشتري الصلاحية.
         */
        if (
            hasPermission(
                senderJid,
                key
            )
        ) {
            return true;
        }

    } catch (error) {
        console.error(
            '[Permission]',
            error
        );
    }

    await safeSend(
        sock,
        chatId,
        {
            text:
                `🔒 ما عندك صلاحية *${FEATURE_NAMES[key] || 'هذه الميزة'}*.\n` +
                `🛒 اشترِها من المتجر ثم جرّب الأمر مرة ثانية.`
        },
        {
            quoted: message
        }
    );

    return false;
}

/* =========================
   تحميل Buffer من رابط
========================= */

async function downloadBuffer(
    url
) {
    if (!url) {
        throw new Error(
            'رابط التحميل غير موجود'
        );
    }

    const response =
        await axios.get(
            url,
            {
                responseType:
                    'arraybuffer',

                timeout:
                    60000,

                maxContentLength:
                    50 * 1024 * 1024,

                maxBodyLength:
                    50 * 1024 * 1024,

                headers: {
                    'User-Agent':
                        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125 Safari/537.36'
                }
            }
        );

    const buffer =
        Buffer.from(
            response.data
        );

    if (!buffer.length) {
        throw new Error(
            'الملف فارغ'
        );
    }

    return buffer;
}

/* =========================
   Cobalt
========================= */

async function fetchMediaViaCobalt(
    targetUrl,
    audioOnly = false
) {
    if (!targetUrl) {
        throw new Error(
            'الرابط غير موجود'
        );
    }

    const payload = {
        url: targetUrl,
        downloadMode:
            audioOnly
                ? 'audio'
                : 'auto',
        videoQuality: '720',
        audioFormat: 'mp3',
        filenameStyle: 'basic',
        disableMetadata: true
    };

    const response =
        await axios.post(
            'https://api.cobalt.tools/',
            payload,
            {
                headers: {
                    Accept:
                        'application/json',

                    'Content-Type':
                        'application/json',

                    'User-Agent':
                        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125 Safari/537.36'
                },

                timeout:
                    60000,

                validateStatus:
                    () => true
            }
        );

    const data =
        response.data;

    if (
        response.status >= 400
    ) {
        throw new Error(
            `Cobalt HTTP ${response.status}: ` +
            truncate(
                JSON.stringify(data),
                300
            )
        );
    }

    if (!data) {
        throw new Error(
            'استجابة Cobalt فارغة'
        );
    }

    if (
        (
            data.status ===
                'tunnel' ||
            data.status ===
                'redirect' ||
            data.status ===
                'stream' ||
            data.status ===
                'success'
        ) &&
        (
            data.url ||
            data.audio
        )
    ) {
        return await downloadBuffer(
            data.audio ||
            data.url
        );
    }

    if (
        data.status ===
            'picker' &&
        Array.isArray(
            data.picker
        )
    ) {
        const item =
            data.picker.find(
                item =>
                    item &&
                    item.url
            );

        if (item?.url) {
            return await downloadBuffer(
                item.url
            );
        }
    }

    if (
        data.url ||
        data.audio
    ) {
        return await downloadBuffer(
            data.audio ||
            data.url
        );
    }

    throw new Error(
        data.text ||
        data.error?.code ||
        data.error ||
        'لم يتم العثور على رابط تحميل'
    );
}

/* =========================
   تحميل فيديو عام بواسطة
   youtube-dl-exec
========================= */

async function fetchGenericVideoBuffer(
    url
) {
    if (!url) {
        throw new Error(
            'الرابط غير موجود'
        );
    }

    const base =
        path.join(
            TEMP_DIR,
            `video_${Date.now()}_${Math.random()
                .toString(36)
                .slice(2)}`
        );

    try {
        /*
         * youtube-dl-exec يشغل yt-dlp
         * الموجود داخل الحزمة مباشرة.
         *
         * لذلك لا نستخدم:
         *
         * yt-dlp
         *
         * من PATH.
         *
         * ⚠️ نمرر التحميل عبر runHeavyJob عشان
         * ما يشتغل كذا yt-dlp بنفس اللحظة على
         * سيرفر برام محدودة.
         */

        await runHeavyJob(() => ytdl(
            url,
            {
                format:
                    'bestvideo[ext=mp4][vcodec^=avc1]+bestaudio[ext=m4a]/best[ext=mp4]/best',

                output:
                    `${base}.%(ext)s`,

                mergeOutputFormat:
                    'mp4',

                noPlaylist:
                    true,

                noWarnings:
                    true,

                noCheckCertificates:
                    true,

                maxFilesize:
                    '50M'
            }
        ));

        const files =
            fs.readdirSync(
                TEMP_DIR
            )
            .filter(file =>
                file.startsWith(
                    path.basename(base)
                )
            );

        if (!files.length) {
            throw new Error(
                'لم يتم إنشاء ملف الفيديو'
            );
        }

        /*
         * نفضل MP4.
         */
        const preferred =
            files.find(
                file =>
                    file.endsWith(
                        '.mp4'
                    )
            );

        const fileName =
            preferred ||
            files[0];

        const filePath =
            path.join(
                TEMP_DIR,
                fileName
            );

        const buffer =
            fs.readFileSync(
                filePath
            );

        if (!buffer.length) {
            throw new Error(
                'الفيديو المحمل فارغ'
            );
        }

        /*
         * حذف الملفات الناتجة
         * بعد قراءة الـBuffer.
         */
        for (const file of files) {
            fs.promises
                .unlink(
                    path.join(
                        TEMP_DIR,
                        file
                    )
                )
                .catch(
                    () => {}
                );
        }

        return buffer;

    } catch (error) {

        /*
         * تنظيف أي ملفات
         * بقيت بعد الفشل.
         */
        try {
            const files =
                fs.readdirSync(
                    TEMP_DIR
                )
                .filter(file =>
                    file.startsWith(
                        path.basename(base)
                    )
                );

            for (
                const file of files
            ) {
                fs.promises
                    .unlink(
                        path.join(
                            TEMP_DIR,
                            file
                        )
                    )
                    .catch(
                        () => {}
                    );
            }
        } catch (_) {}

        throw error;
    }
}

/* =========================
   استخراج الوسائط المقتبسة
========================= */

function getQuotedMedia(
    message
) {
    const context =
        message
            ?.message
            ?.extendedTextMessage
            ?.contextInfo;

    if (
        !context
            ?.quotedMessage
    ) {
        return null;
    }

    return {
        message:
            context.quotedMessage,

        key: {
            remoteJid:
                message.key.remoteJid,

            fromMe: false,

            id:
                context.stanzaId,

            participant:
                context.participant
        }
    };
}

/* =========================
   التحقق من وجود بحث معلق
========================= */

function isPendingSearchActive(
    chatId
) {
    const pending =
        pendingSearches.get(
            chatId
        );

    if (!pending) {
        return false;
    }

    if (
        Date.now() -
            pending.createdAt >
        SEARCH_TIMEOUT
    ) {
        pendingSearches.delete(
            chatId
        );

        return false;
    }

    return true;
}

/* =========================
   حفظ بحث
========================= */

function setPendingSearch(
    chatId,
    data
) {
    pendingSearches.set(
        chatId,
        {
            ...data,
            createdAt:
                Date.now()
        }
    );

    setTimeout(() => {
        const current =
            pendingSearches.get(
                chatId
            );

        if (
            current &&
            current.createdAt ===
                data.createdAt
        ) {
            pendingSearches.delete(
                chatId
            );
        }
    }, SEARCH_TIMEOUT);
}

/* =========================
   ايديت
========================= */

/* =========================
   ايديت — يجلب فيديو تيك توك مباشرة
   (نفس منطق أمر .ايديت في index.js)
   RapidAPI أولاً لو RAPIDAPI_KEY موجود (يتجاوز حجب Cloudflare)
   وإلا tikwm مباشرة.
========================= */

const EDIT_RAPIDAPI_KEY = process.env.RAPIDAPI_KEY || '';
const EDIT_RAPIDAPI_HOST = process.env.RAPIDAPI_HOST || 'tiktok-scraper7.p.rapidapi.com';
const EDIT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const EDIT_TIKWM_HOST = 'https://www.tikwm.com';
const EDIT_MAX_VIDEO_BYTES = 15 * 1024 * 1024;  // واتساب يرفض/يبطّئ الفيديوهات الكبيرة
const EDIT_MAX_FILE_BYTES = 90 * 1024 * 1024;   // حد الإرسال كملف (وضع 4k)
const EDIT_SEARCH_TIMEOUT_MS = 15000;

function editAbsUrl(url) {
    if (typeof url !== 'string' || !url) return null;
    if (/^https?:\/\//.test(url)) return url;
    if (url.startsWith('/')) return EDIT_TIKWM_HOST + url; // tikwm أحياناً يرجع مسار نسبي
    return null;
}

function editParseBody(data) {
    if (data && typeof data === 'object') return data;
    try {
        return JSON.parse(String(data || ''));
    } catch (_) {
        return null;
    }
}

// بحث عبر RapidAPI
async function editRapidApiRequest(query) {
    return axios.get(
        `https://${EDIT_RAPIDAPI_HOST}/feed/search`,
        {
            params: {
                keywords: query,
                region: 'us',
                count: 12,
                cursor: 0,
                publish_time: 0,
                sort_type: 0
            },
            headers: {
                'x-rapidapi-key': EDIT_RAPIDAPI_KEY,
                'x-rapidapi-host': EDIT_RAPIDAPI_HOST,
                accept: 'application/json'
            },
            timeout: EDIT_SEARCH_TIMEOUT_MS,
            validateStatus: () => true
        }
    );
}

// بحث عبر tikwm: نجرب POST ثم GET على الدومينين، ونرجع أول رد ناجح
async function editTikwmRequest(query) {
    const endpoints = [
        'https://www.tikwm.com/api/feed/search',
        'https://tikwm.com/api/feed/search'
    ];

    let last = null;

    for (const endpoint of endpoints) {
        for (const method of ['POST', 'GET']) {
            try {
                const params = new URLSearchParams({
                    keywords: query,
                    count: '12',
                    cursor: '0',
                    web: '1',
                    hd: '1'
                });

                const isPost = method === 'POST';

                const res = await axios.request({
                    url: isPost ? endpoint : `${endpoint}?${params.toString()}`,
                    method,
                    data: isPost ? params.toString() : undefined,
                    headers: {
                        accept: 'application/json, text/javascript, */*; q=0.01',
                        'accept-language': 'en-US,en;q=0.9',
                        'user-agent': EDIT_UA,
                        origin: EDIT_TIKWM_HOST,
                        referer: `${EDIT_TIKWM_HOST}/`,
                        'x-requested-with': 'XMLHttpRequest',
                        ...(isPost ? { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8' } : {})
                    },
                    timeout: EDIT_SEARCH_TIMEOUT_MS,
                    validateStatus: () => true
                });

                last = res;

                if (res.status >= 200 && res.status < 300) {
                    return res;
                }

                console.error(`[Edit] tikwm ${method} ${endpoint} -> HTTP ${res.status}`);

            } catch (e) {
                console.error(`[Edit] tikwm ${method} ${endpoint} فشل:`, e?.code || e?.message || e);
            }
        }
    }

    if (!last) {
        throw new Error('تعذر الاتصال بخدمة تيك توك');
    }

    return last;
}

// يرجع قائمة فيديوهات (مو واحد فقط) عشان لو الأول فشل تحميله نجرب اللي بعده
async function searchEditVideos(query, attempt = 1) {
    const res = EDIT_RAPIDAPI_KEY
        ? await editRapidApiRequest(query)
        : await editTikwmRequest(query);

    const rawBody = typeof res.data === 'string' ? res.data : JSON.stringify(res.data || '');

    if (res.status < 200 || res.status >= 300) {
        console.error(`[Edit] HTTP ${res.status} — ${rawBody.slice(0, 300)}`);

        // 403 = الخدمة حاجبة السيرفر، إعادة المحاولة ما تفيد. نعيد فقط عند 429/5xx
        if ((res.status === 429 || res.status >= 500) && attempt < 3) {
            await new Promise(r => setTimeout(r, 1500 * attempt));
            return searchEditVideos(query, attempt + 1);
        }

        throw new Error(`TikTok search HTTP ${res.status}`);
    }

    const payload = editParseBody(res.data);

    if (!payload) {
        console.error('[Edit] رد غير صالح (مو JSON):', rawBody.slice(0, 300));
        throw new Error('رد غير صالح من خدمة تيك توك');
    }

    if (payload.code !== undefined && payload.code !== 0) {
        console.error('[Edit] رفض الطلب:', JSON.stringify(payload).slice(0, 300));

        if (attempt < 3) {
            await new Promise(r => setTimeout(r, 1500 * attempt));
            return searchEditVideos(query, attempt + 1);
        }

        throw new Error(payload.msg || 'رفضت خدمة تيك توك الطلب');
    }

    const candidates = Array.isArray(payload?.data?.videos)
        ? payload.data.videos
        : Array.isArray(payload?.data)
            ? payload.data
            : [];

    const results = [];

    for (const item of candidates) {
        const url = [item?.hdplay, item?.play, item?.wmplay, item?.video?.play]
            .map(editAbsUrl)
            .find(Boolean);

        if (!url) continue;

        const uniqueId = item.author?.unique_id || item.author?.uniqueId;
        const videoId = item.video_id || item.aweme_id;

        results.push({
            url,
            title: item.title || item.desc || `فيديو عن ${query}`,
            author: item.author?.nickname || uniqueId || null,
            shareUrl: item.share_url || item.shareUrl || null,
            size: Number(item.hd_size || item.size || 0) || 0,
            duration: Number(item.duration || item.video?.duration || 0) || 0,
            pageUrl: item.share_url || item.shareUrl
                || (videoId && uniqueId
                    ? `https://www.tiktok.com/@${uniqueId}/video/${videoId}`
                    : null)
        });
    }

    if (!results.length) {
        console.error('[Edit] ما فيه فيديوهات بالنتيجة —', rawBody.slice(0, 300));
    }

    return results;
}

// يجيب رابط الجودة العالية (وضع 4k). يرجع null لو فشل أو ما فيه RapidAPI.
async function editFetchHdUrl(pageUrl) {
    if (!EDIT_RAPIDAPI_KEY || !pageUrl) return null;

    try {
        const res = await axios.get(
            `https://${EDIT_RAPIDAPI_HOST}/`,
            {
                params: { url: pageUrl, hd: 1 },
                headers: {
                    'x-rapidapi-key': EDIT_RAPIDAPI_KEY,
                    'x-rapidapi-host': EDIT_RAPIDAPI_HOST,
                    accept: 'application/json'
                },
                timeout: 15000,
                validateStatus: () => true
            }
        );

        if (res.status < 200 || res.status >= 300) {
            console.error(`[Edit] HD info HTTP ${res.status}`);
            return null;
        }

        const data = editParseBody(res.data)?.data;

        return editAbsUrl(data?.hdplay) || editAbsUrl(data?.play) || null;

    } catch (e) {
        console.error('[Edit] HD info فشل:', e?.message || e);
        return null;
    }
}

async function editDownloadBuffer(url, maxBytes = EDIT_MAX_VIDEO_BYTES) {
    const res = await axios.get(
        url,
        {
            responseType: 'arraybuffer',
            timeout: maxBytes > EDIT_MAX_VIDEO_BYTES ? 120000 : 45000,
            maxContentLength: maxBytes,
            maxBodyLength: maxBytes,
            headers: {
                'User-Agent': EDIT_UA,
                Referer: `${EDIT_TIKWM_HOST}/`
            }
        }
    );

    const buffer = Buffer.from(res.data);

    if (buffer.length < 10 * 1024) {
        throw new Error('الملف المحمّل صغير/تالف');
    }

    // أي mp4 سليم فيه كلمة ftyp في بايتات 4-8، وإلا فهو تالف أو صفحة خطأ
    if (buffer.subarray(4, 8).toString('latin1') !== 'ftyp') {
        throw new Error('الملف المحمّل مو فيديو سليم');
    }

    return buffer;
}

function editSearchUrl(query) {
    return `https://www.tiktok.com/search?q=${encodeURIComponent(query)}`;
}

/* =========================
   ايديت
========================= */

const EDIT_RESULTS_COUNT = 10;

function editCleanText(value, max) {
    const t = String(value || '').replace(/\s+/g, ' ').trim();
    return t.length > max ? `${t.slice(0, max)}…` : t;
}

function editFmtDur(seconds) {
    const s = Number(seconds);

    if (!Number.isFinite(s) || s <= 0) return '';

    return ` ⏱️ ${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

/*
 * يحمّل النتيجة المختارة ويرسلها كملف (جودة أصلية بدون ضغط).
 * يرجع true لو انرسلت، و false لو فشلت (يبقى الاختيار مفتوح لرقم ثاني).
 */
async function sendEditAsFile(sock, chatId, pending, chosen, idx, message) {
    const quoted = { quoted: message };

    await safeSend(
        sock,
        chatId,
        { text: `⏳ جاري تحميل النتيجة رقم *${idx + 1}* كملف...` },
        quoted
    );

    // نحاول أعلى جودة (لو RapidAPI شغال)، ولو ما نفع نرجع للرابط العادي
    const urls = [];
    const hdUrl = await editFetchHdUrl(chosen.pageUrl);

    if (hdUrl) urls.push(hdUrl);
    if (!urls.includes(chosen.url)) urls.push(chosen.url);

    let buffer = null;
    let lastError = '';

    for (const url of urls) {
        try {
            buffer = await editDownloadBuffer(url, EDIT_MAX_FILE_BYTES);
            break;
        } catch (e) {
            lastError = e?.code || e?.message || String(e);
            console.error('[Edit] فشل تحميل النتيجة:', e?.message || e);
        }
    }

    if (!buffer) {
        await safeSend(
            sock,
            chatId,
            {
                text:
                    `❌ تعذر تحميل النتيجة رقم ${idx + 1}.\n` +
                    `🔧 السبب: ${lastError || 'غير معروف'}\n` +
                    `جرب رقم ثاني.${chosen.shareUrl ? `\n🔗 ${chosen.shareUrl}` : ''}`
            },
            quoted
        );

        return false;
    }

    const safeName =
        String(chosen.title || '')
            .replace(/[\\/:*?"<>|\r\n]/g, '')
            .trim()
            .slice(0, 40) || 'edit';

    console.log(`[Edit] إرسال ملف حجمه ${(buffer.length / 1048576).toFixed(1)}MB`);

    await safeSend(
        sock,
        chatId,
        {
            document: buffer,
            mimetype: 'video/mp4',
            fileName: `${safeName}.mp4`,
            caption:
                `🎬 ايديت *${pending.query}*` +
                (chosen.author ? `\n👤 ${chosen.author}` : '')
        },
        quoted
    );

    return true;
}

/* =========================
   ايديت — 10 نتائج + اختيار برقم خلال دقيقتين + إرسال كملف
========================= */

async function handleTiktokEdit(
    sock,
    chatId,
    senderJid,
    rawText,
    message
) {
    if (
        !await requirePermission(
            sock,
            chatId,
            senderJid,
            message,
            'perm_tiktok_edit',
            'ايديت'
        )
    ) {
        return;
    }

    const query =
        String(rawText || '')
            .replace(/^[.\s]*(?:تيك\s*)?(?:ايديت|إيديت)\s*/i, '')
            .replace(/\b4k\b/gi, '')
            .trim();

    const quoted = { quoted: message };

    if (!query) {
        await safeSend(
            sock,
            chatId,
            {
                text:
                    '❌ اكتب اسم الشخصية بعد الأمر.\n' +
                    'مثال: *.ايديت اوبيتو*'
            },
            quoted
        );

        return;
    }

    // لو فيه بحث معلق لشخص ثاني ننتظر، ولو هو نفس الشخص نستبدله ببحثه الجديد
    const existing = pendingSearches.get(chatId);

    if (
        isPendingSearchActive(chatId) &&
        existing &&
        !(
            jidMatches
                ? jidMatches(senderJid, existing.senderJid)
                : normalizeJid(senderJid) === normalizeJid(existing.senderJid)
        )
    ) {
        await safeSend(
            sock,
            chatId,
            { text: '⚠️ فيه نتائج بحث لشخص ثاني بانتظار اختياره بهذا القروب — انتظر تنتهي المهلة.' },
            quoted
        );

        return;
    }

    clearPendingSearch(chatId);

    await safeSend(
        sock,
        chatId,
        { text: `🔎 جاري البحث عن ايديت *${query}* من تيك توك...` },
        quoted
    );

    try {
        // نضيف كلمة "edit" عشان النتائج تكون ايديتات مو فيديوهات عادية
        let videos = await searchEditVideos(`${query} edit`);

        // لو أقل من 10 نكمّل من بحث بالاسم فقط (بدون تكرار)
        if (videos.length < EDIT_RESULTS_COUNT) {
            await new Promise(r => setTimeout(r, 1200));

            try {
                const more = await searchEditVideos(query);
                const seen = new Set(videos.map(v => v.pageUrl || v.url));

                for (const v of more) {
                    const key = v.pageUrl || v.url;

                    if (!seen.has(key)) {
                        seen.add(key);
                        videos.push(v);
                    }
                }
            } catch (e) {
                console.error('[Edit] البحث التكميلي فشل:', e?.message || e);
            }
        }

        videos = videos.slice(0, EDIT_RESULTS_COUNT);

        if (!videos.length) {
            await safeSend(
                sock,
                chatId,
                {
                    text:
                        '⚠️ ما قدرت ألقى فيديو حالياً.\n' +
                        '🔧 السبب: الخدمة رجّعت نتائج فاضية\n' +
                        `افتح نتائج البحث مباشرة:\n${editSearchUrl(`${query} edit`)}`
                },
                quoted
            );

            return;
        }

        createPendingSearch(
            sock,
            chatId,
            senderJid,
            'edit_file',
            videos,
            query
        );

        const lines = videos.map((v, i) => {
            const author = v.author ? ` — 👤 ${editCleanText(v.author, 20)}` : '';

            return (
                `*${i + 1})* ${editCleanText(v.title, 55) || `ايديت ${query}`}` +
                `${author}${editFmtDur(v.duration)}`
            );
        });

        await safeSend(
            sock,
            chatId,
            {
                text:
                    `🎬 *نتائج ايديت "${query}"*\n\n${lines.join('\n\n')}\n\n` +
                    `✍️ رد برقم النتيجة (1-${videos.length}) خلال *دقيقتين* وأرسلها لك كملف 📁`
            },
            quoted
        );

    } catch (error) {
        console.error('[Edit] خطأ:', error?.message || error);

        await safeSend(
            sock,
            chatId,
            {
                text:
                    '⚠️ خدمة بحث تيك توك غير متاحة حالياً.\n' +
                    `🔧 السبب: ${error?.code || error?.message || error}\n` +
                    `افتح نتائج البحث مباشرة:\n${editSearchUrl(`${query} edit`)}`
            },
            quoted
        );
    }
}

/* =========================
   نهاية الجزء الأول
========================= */// ============================================================
// البحث في تيك توك
// ============================================================

async function handleTiktokSearch(
    sock,
    chatId,
    senderJid,
    rawText,
    message
) {
    if (
        !await requirePermission(
            sock,
            chatId,
            senderJid,
            message,
            'perm_tiktok_search',
            'البحث عن فيديو'
        )
    ) {
        return;
    }

    const query = String(rawText || '')
        .replace(
            /^[.\s]*(?:بحث|تيك\s*بحث)\s*/i,
            ''
        )
        .trim();

    if (!query) {
        await safeSend(
            sock,
            chatId,
            {
                text:
                    '❌ اكتب كلمة البحث\n' +
                    'مثال: *.بحث غان بارك*'
            },
            {
                quoted: message
            }
        );

        return;
    }

    if (
        isPendingSearchActive(chatId)
    ) {
        await safeSend(
            sock,
            chatId,
            {
                text:
                    '⚠️ يوجد بحث سابق بانتظار اختيارك.\n' +
                    'أرسل رقم النتيجة أو انتظر انتهاء المهلة.'
            },
            {
                quoted: message
            }
        );

        return;
    }

    await safeSend(
        sock,
        chatId,
        {
            text:
                `🔎 جاري البحث عن: ${query}`
        },
        {
            quoted: message
        }
    );

    try {
        const search =
            await withTimeout(
                ytdlpSearch(query, 15),
                20000,
                'youtube-search'
            );

        /*
         * بحث/إيديت يوتيوب يقتصر على "شورتس"
         * (فيديوهات قصيرة) فقط — نستثني اللي
         * نعرف مدتها أطول من الحد المسموح.
         */
        const shorts =
            (search?.videos || [])
                .filter(
                    video =>
                        video?.url &&
                        !(
                            typeof video.seconds === 'number' &&
                            (
                                video.seconds > MAX_SHORT_SECONDS ||
                                video.seconds <= 0
                            )
                        )
                )
                .sort(
                    (a, b) =>
                        (a.seconds || 999) -
                        (b.seconds || 999)
                )
                .map(
                    video => ({
                        ...video,
                        source: 'youtube'
                    })
                );

        const selected =
            shorts.slice(
                0,
                10
            );

        if (!selected.length) {
            await safeSend(
                sock,
                chatId,
                {
                    text:
                        `❌ ما لقيت نتائج (شورت) لـ ${query}`
                },
                {
                    quoted: message
                }
            );

            return;
        }

        let text =
            `🔎 *نتائج البحث عن "${query}"* — رد برقم النتيجة (1-${selected.length}) خلال دقيقتين:\n\n`;

        selected.forEach(
            (item, index) => {
                text +=
                    `*${index + 1}.* ` +
                    `${truncate(
                        item.title ||
                        'فيديو',
                        100
                    )}` +
                    `${
                        item.timestamp
                            ? ` (${item.timestamp})`
                            : ''
                    }\n\n`;
            }
        );

        setPendingSearch(
            chatId,
            {
                type:
                    'youtube_search',

                senderJid,

                query,

                results:
                    selected
            }
        );

        await safeSend(
            sock,
            chatId,
            {
                text
            },
            {
                quoted: message
            }
        );

    } catch (error) {
        console.error(
            '[TiktokSearch]',
            error
        );

        await safeSend(
            sock,
            chatId,
            {
                text:
                    '❌ تعذر تنفيذ البحث حالياً.\n' +
                    'حاول مرة ثانية.'
            },
            {
                quoted: message
            }
        );
    }
}


// ============================================================
// البحث العام عن فيديو من يوتيوب
// ============================================================

async function searchYoutubeVideos(
    query,
    limit = 10
) {
    const result =
        await withTimeout(
            ytdlpSearch(query, limit),
            20000,
            'youtube-search'
        );

    return (
        result?.videos || []
    )
        .filter(
            video =>
                video?.url
        )
        .slice(
            0,
            limit
        );
}


// ============================================================
// تحميل الصوت من يوتيوب
// ============================================================

async function downloadYoutubeAudio(
    url
) {
    const base =
        path.join(
            TEMP_DIR,
            `audio_${Date.now()}_${Math.random()
                .toString(36)
                .slice(2)}`
        );

    try {
        await ytdl(
            url,
            {
                extractAudio:
                    true,

                audioFormat:
                    'mp3',

                audioQuality:
                    '0',

                output:
                    `${base}.%(ext)s`,

                noPlaylist:
                    true,

                noWarnings:
                    true,

                noCheckCertificates:
                    true
            }
        );

        const files =
            fs.readdirSync(
                TEMP_DIR
            )
            .filter(
                file =>
                    file.startsWith(
                        path.basename(base)
                    )
            );

        if (!files.length) {
            throw new Error(
                'لم يتم إنشاء ملف الصوت'
            );
        }

        const fileName =
            files.find(
                file =>
                    file.endsWith(
                        '.mp3'
                    )
            ) ||
            files[0];

        const filePath =
            path.join(
                TEMP_DIR,
                fileName
            );

        const buffer =
            fs.readFileSync(
                filePath
            );

        if (!buffer.length) {
            throw new Error(
                'ملف الصوت فارغ'
            );
        }

        for (
            const file of files
        ) {
            fs.promises
                .unlink(
                    path.join(
                        TEMP_DIR,
                        file
                    )
                )
                .catch(
                    () => {}
                );
        }

        return buffer;

    } catch (error) {

        try {
            const files =
                fs.readdirSync(
                    TEMP_DIR
                )
                .filter(
                    file =>
                        file.startsWith(
                            path.basename(base)
                        )
                );

            for (
                const file of files
            ) {
                fs.promises
                    .unlink(
                        path.join(
                            TEMP_DIR,
                            file
                        )
                    )
                    .catch(
                        () => {}
                    );
            }
        } catch (_) {}

        throw error;
    }
}


// ============================================================
// دوال البحث والتحميل الخاصة بتيك توك
// ============================================================

const TIKWM_BASE =
    'https://www.tikwm.com/api';

const BROWSER_HEADERS = {
    'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125 Safari/537.36',

    'Accept':
        'application/json,text/plain,*/*',

    /*
     * ⚠️ tikwm ترجع 403 لو ما لقت Referer/Origin
     * يشبه متصفح حقيقي جاي من صفحتها — كثير
     * VPS/سيرفرات تتحجب بدونها.
     */
    'Referer':
        'https://www.tikwm.com/',

    'Origin':
        'https://www.tikwm.com',

    'Accept-Language':
        'en-US,en;q=0.9'
};

const MAX_VIDEO_BYTES =
    500 * 1024 * 1024; // السماح بفيديوهات كبيرة حتى 500 ميغابايت


// ============================================================
// ملف مؤقت
// ============================================================

function tmpFile(
    extension = 'tmp'
) {
    return path.join(
        TEMP_DIR,
        `knight_${Date.now()}_${Math.random()
            .toString(36)
            .slice(2)}.${extension}`
    );
}


// ============================================================
// Proxy
// ============================================================

function withProxy(
    config = {}
) {
    return {
        ...config
    };
}


// ============================================================
// وقت الفيديو
// ============================================================

function fmtDuration(
    seconds
) {
    if (
        !seconds ||
        !Number.isFinite(
            Number(seconds)
        )
    ) {
        return '';
    }

    seconds =
        Number(seconds);

    const minutes =
        Math.floor(
            seconds / 60
        );

    const secs =
        Math.floor(
            seconds % 60
        );

    return ` ⏱️ ${minutes}:${String(
        secs
    ).padStart(2, '0')}`;
}


// ============================================================
// شرح أخطاء البحث
// ============================================================

function explainSearchError(
    message
) {
    const text =
        String(message || '');

    if (
        /timeout|timed out/i.test(
            text
        )
    ) {
        return (
            '⏱️ البحث استغرق وقتاً طويلاً، حاول مرة ثانية.'
        );
    }

    if (
        /403|forbidden/i.test(
            text
        )
    ) {
        return (
            '🚫 المصدر رفض الطلب حالياً، حاول مرة ثانية.'
        );
    }

    if (
        /429|too many/i.test(
            text
        )
    ) {
        return (
            '⚠️ تم الوصول لحد الطلبات، انتظر قليلاً ثم حاول.'
        );
    }

    return null;
}


// ============================================================
// أول نتيجة ناجحة
// ============================================================

async function raceFirstSuccess(
    tasks
) {
    if (
        !Array.isArray(tasks) ||
        !tasks.length
    ) {
        throw new Error(
            'لا توجد مصادر'
        );
    }

    return Promise.any(
        tasks.map(
            async task => {
                const result =
                    await task();

                if (
                    !result
                ) {
                    throw new Error(
                        'مصدر فارغ'
                    );
                }

                return result;
            }
        )
    );
}


// ============================================================
// البحث بواسطة TikWM
// ============================================================

async function tikwmSearch(
    query
) {
    const response =
        await axios.get(
            `${TIKWM_BASE}/feed/search`,
            withProxy({
                params: {
                    keywords:
                        query,

                    count:
                        10,

                    cursor:
                        0
                },

                headers:
                    BROWSER_HEADERS,

                timeout:
                    20000
            })
        );

    const data =
        response.data;

    if (
        !data ||
        data.code !== 0
    ) {
        throw new Error(
            data?.msg ||
            'TikWM search failed'
        );
    }

    const videos =
        data?.data?.videos ||
        data?.data?.list ||
        [];

    return videos
        .map(
            item => ({
                source:
                    'tikwm',

                url:
                    item.play ||
                    item.web_video_url ||
                    item.share_url ||
                    item.url,

                play:
                    item.play,

                hdplay:
                    item.hdplay,

                title:
                    item.title ||
                    item.desc ||
                    'فيديو تيك توك',

                author:
                    item.author?.nickname ||
                    item.author?.unique_id ||
                    '',

                duration:
                    item.duration
            })
        )
        .filter(
            item =>
                item.url
        );
}


// ============================================================
// البحث بواسطة TikTok API
// ============================================================

async function publicTikDataSearch(
    query
) {
    try {
        const response =
            await axios.get(
                'https://www.tikwm.com/api/feed/search',
                {
                    params: {
                        keywords:
                            query,

                        count:
                            10,

                        cursor:
                            0
                    },

                    headers:
                        BROWSER_HEADERS,

                    timeout:
                        20000
                }
            );

        const data =
            response.data;

        if (
            data?.code !== 0
        ) {
            return [];
        }

        const list =
            data?.data?.videos ||
            data?.data?.list ||
            [];

        return list
            .map(
                item => ({
                    source:
                        'tikwm',

                    url:
                        item.share_url ||
                        item.web_video_url ||
                        item.play,

                    play:
                        item.play,

                    hdplay:
                        item.hdplay,

                    title:
                        item.title ||
                        item.desc ||
                        'فيديو تيك توك',

                    author:
                        item.author?.nickname ||
                        '',

                    duration:
                        item.duration
                })
            )
            .filter(
                item =>
                    item.url
            );
    } catch (
        error
    ) {
        console.log(
            '[TikData]',
            error?.message ||
            error
        );

        return [];
    }
}


// ============================================================
// بحث TikTok عبر محركات البحث
// ============================================================

async function searchTiktokWeb(
    query
) {
    const search =
        await ytdlpSearch(
            `site:tiktok.com ${query}`,
            10
        );

    return (
        search?.videos ||
        []
    )
        .filter(
            video =>
                video?.url &&
                /tiktok\.com/i.test(
                    video.url
                )
        )
        .slice(
            0,
            10
        )
        .map(
            video => ({
                source:
                    'youtube-search',

                url:
                    video.url,

                title:
                    video.title ||
                    'فيديو تيك توك',

                author:
                    video.author?.name ||
                    '',

                duration:
                    video.seconds
            })
        );
}


// ============================================================
// التخزين المؤقت للبحث
// ============================================================

const searchCache =
    new Map();

const SEARCH_CACHE_TIME =
    60000;

function setCachedSearch(
    query,
    results
) {
    searchCache.set(
        query.toLowerCase(),
        {
            createdAt:
                Date.now(),

            results
        }
    );
}

function getCachedSearch(
    query
) {
    const key =
        query.toLowerCase();

    const cached =
        searchCache.get(
            key
        );

    if (!cached) {
        return null;
    }

    if (
        Date.now() -
            cached.createdAt >
        SEARCH_CACHE_TIME
    ) {
        searchCache.delete(
            key
        );

        return null;
    }

    return cached.results;
}


// ============================================================
// البحث الذكي في TikTok
// ============================================================

async function smartTiktokSearch(
    query
) {
    const q =
        String(query || '')
            .trim();

    if (!q) {
        return [];
    }

    const cached =
        getCachedSearch(q);

    if (cached) {
        return cached;
    }

    /*
     * المصدر الأول.
     */
    try {
        const result =
            await withTimeout(
                tikwmSearch(q),
                12000,
                'tikwm-search'
            );

        if (
            result.length
        ) {
            setCachedSearch(
                q,
                result
            );

            return result;
        }
    } catch (
        error
    ) {
        console.log(
            '[TiktokSearch] TikWM فشل:',
            error.message
        );
    }

    /*
     * المصدر الثاني.
     */
    try {
        const publicResults =
            await withTimeout(
                publicTikDataSearch(q),
                14000,
                'tiktok-public-search'
            );

        if (
            publicResults.length
        ) {
            setCachedSearch(
                q,
                publicResults
            );

            return publicResults;
        }
    } catch (
        error
    ) {
        console.log(
            '[TiktokSearch] Tik-Data فشل:',
            error.message
        );
    }

    /*
     * المصدر الأخير.
     */
    try {
        const webResults =
            await withTimeout(
                searchTiktokWeb(q),
                18000,
                'tiktok-web-search'
            );

        if (
            webResults.length
        ) {
            setCachedSearch(
                q,
                webResults
            );

            return webResults;
        }
    } catch (
        error
    ) {
        console.log(
            '[TiktokSearch] بحث الويب الاحتياطي فشل:',
            error.message
        );
    }

    return [];
}


// ============================================================
// جلب فيديو TikTok من الرابط
// ============================================================

async function tikwmFetchByUrl(
    tiktokUrl
) {
    const response =
        await axios.get(
            `${TIKWM_BASE}/`,
            withProxy({
                params: {
                    url:
                        tiktokUrl,

                    hd:
                        1
                },

                headers:
                    BROWSER_HEADERS,

                timeout:
                    20000
            })
        );

    if (
        response.data?.code !==
        0
    ) {
        throw new Error(
            response.data?.msg ||
            'tikwm fetch failed'
        );
    }

    return response.data?.data;
}


// ============================================================
// روابط الفيديو المحتملة
// ============================================================

function _videoUrlCandidates(
    video
) {
    if (!video) {
        return [];
    }

    if (
        video.play &&
        video.play.startsWith(
            'http'
        ) &&
        !video.play.includes(
            'tikwm.com'
        )
    ) {
        return [
            video.play
        ];
    }

    const raws = [
        video.hdplay,
        video.play
    ].filter(
        Boolean
    );

    return [
        ...new Set(
            raws.map(
                raw =>
                    raw.startsWith(
                        'http'
                    )
                        ? raw
                        : `https://www.tikwm.com${raw}`
            )
        )
    ];
}


// ============================================================
// تحميل فيديو TikTok
// ============================================================

async function fetchTiktokVideoBuffer(
    video
) {
    const candidates =
        _videoUrlCandidates(
            video
        );

    if (
        !candidates.length
    ) {
        return null;
    }

    for (
        const url of candidates
    ) {
        try {
            const response =
                await axios.get(
                    url,
                    {
                        responseType:
                            'arraybuffer',

                        timeout:
                            180000,

                        maxContentLength:
                            MAX_VIDEO_BYTES,

                        maxBodyLength:
                            MAX_VIDEO_BYTES
                    }
                );

            if (
                response.data &&
                response.data.byteLength >
                    0
            ) {
                return Buffer.from(
                    response.data
                );
            }

        } catch (
            error
        ) {
            console.log(
                '[TiktokVideo] فشل تحميل الجودة:',
                error.message
            );
        }
    }

    return null;
}


// ============================================================
// TikWM
// ============================================================

async function fetchFromTikWM(
    tiktokUrl
) {
    const data =
        await tikwmFetchByUrl(
            tiktokUrl
        );

    if (!data) {
        return null;
    }

    if (
        Array.isArray(
            data.images
        ) &&
        data.images.length
    ) {
        return {
            title:
                data.title,

            images:
                data.images
        };
    }

    const videoBuffer =
        await fetchTiktokVideoBuffer(
            data
        );

    if (!videoBuffer) {
        return null;
    }

    return {
        title:
            data.title ||
            'فيديو تيك توك',

        buffer:
            videoBuffer,

        images:
            []
    };
}


// ============================================================
// Cobalt لـ TikTok
// ============================================================

async function fetchFromCobalt(
    tiktokUrl
) {
    const response =
        await axios.post(
            'https://api.cobalt.tools/',
            {
                url:
                    tiktokUrl,

                videoQuality:
                    'max'
            },
            {
                headers: {
                    Accept:
                        'application/json',

                    'Content-Type':
                        'application/json'
                },

                timeout:
                    20000
            }
        );

    if (
        response.data?.url
    ) {
        const video =
            await axios.get(
                response.data.url,
                {
                    responseType:
                        'arraybuffer',

                    timeout:
                        180000,

                    maxContentLength:
                        MAX_VIDEO_BYTES,

                    maxBodyLength:
                        MAX_VIDEO_BYTES
                }
            );

        return {
            title:
                'فيديو تيك توك',

            buffer:
                Buffer.from(
                    video.data
                ),

            images:
                []
        };
    }

    throw new Error(
        'Cobalt لم يرجع رابطاً'
    );
}


// ============================================================
// مكتبة TikTok
// ============================================================

async function fetchFromTiktokDlLib(
    tiktokUrl
) {
    let Tiktok;

    try {
        Tiktok = require('@tobyg74/tiktok-api-dl');
    } catch (_) {
        throw new Error('tiktok-api-dl غير منصبة');
    }

    const result =
        await Tiktok.Downloader(
            tiktokUrl,
            {
                version:
                    'v1'
            }
        );

    if (
        result &&
        result.status ===
            'success' &&
        result.result
    ) {
        const data =
            result.result;

        if (
            data.images &&
            data.images.length
        ) {
            return {
                title:
                    data.desc,

                images:
                    data.images
            };
        }

        const hdUrl =
            data.video?.noWatermarkHd ||
            data.video1 ||
            data.video?.noWatermark;

        if (!hdUrl) {
            throw new Error(
                'لا يوجد رابط بدون علامة مائية'
            );
        }

        const video =
            await axios.get(
                hdUrl,
                {
                    responseType:
                        'arraybuffer',

                    timeout:
                        180000,

                    maxContentLength:
                        MAX_VIDEO_BYTES,

                    maxBodyLength:
                        MAX_VIDEO_BYTES
                }
            );

        return {
            title:
                data.desc ||
                'فيديو تيك توك',

            buffer:
                Buffer.from(
                    video.data
                ),

            images:
                []
        };
    }

    throw new Error(
        'tiktok-api-dl فشل'
    );
}


// ============================================================
// المصادر المتعددة
// ============================================================

async function fetchTiktokWithMultiSources(
    tiktokUrl
) {
    return await raceFirstSuccess([
        () =>
            fetchFromTikWM(
                tiktokUrl
            ),

        () =>
            fetchFromCobalt(
                tiktokUrl
            ),

        () =>
            fetchFromTiktokDlLib(
                tiktokUrl
            )
    ]);
}


// ============================================================
// أنماط روابط TikTok
// ============================================================

const TIKTOK_URL_PATTERNS = [
    /https?:\/\/(?:www\.|vm\.|vt\.|m\.)?tiktok\.com\/\S+/i
];

const MAX_IMAGE_COUNT =
    10;


// ============================================================
// تحميل صور TikTok
// ============================================================

async function fetchTiktokImageBuffers(
    imageUrls
) {
    const buffers = [];

    for (
        const raw of
        (imageUrls || [])
            .slice(
                0,
                MAX_IMAGE_COUNT
            )
    ) {
        try {
            const url =
                raw.startsWith(
                    'http'
                )
                    ? raw
                    : `https://www.tikwm.com${raw}`;

            const response =
                await axios.get(
                    url,
                    {
                        responseType:
                            'arraybuffer',

                        timeout:
                            30000,

                        maxContentLength:
                            MAX_VIDEO_BYTES,

                        maxBodyLength:
                            MAX_VIDEO_BYTES
                    }
                );

            buffers.push(
                Buffer.from(
                    response.data
                )
            );

        } catch (
            error
        ) {
            console.log(
               '[TiktokImages] فشل تحميل صورة:',
                error.message
            );
        }
    }

    return buffers;
}


// ============================================================
// إنشاء بحث معلق
// ============================================================

function createPendingSearch(
    sock,
    chatId,
    senderJid,
    type,
    results,
    query
) {
    const createdAt =
        Date.now();

    pendingSearches.set(
        chatId,
        {
            type,

            senderJid,

            results,

            query,

            createdAt
        }
    );

    setTimeout(
        () => {
            const current =
                pendingSearches.get(
                    chatId
                );

            if (
                current &&
                current.createdAt ===
                    createdAt
            ) {
                pendingSearches.delete(
                    chatId
                );
            }
        },
        SEARCH_TIMEOUT
    );
}


// ============================================================
// حذف البحث المعلق
// ============================================================

function clearPendingSearch(
    chatId
) {
    pendingSearches.delete(
        chatId
    );
}
// ترميزات ما يشتغلها واتساب غالباً (HEVC / AV1 / VP9): نحولها لـ H.264
function hasUnplayableCodecMarker(buffer) {
    if (!Buffer.isBuffer(buffer)) return false;
    const head = buffer.subarray(0, Math.min(buffer.length, 2 * 1024 * 1024));
    return ['hvc1', 'hev1', 'av01', 'vp09'].some((m) => head.includes(Buffer.from(m)));
}

// يجهز فيديو انستقرام عشان يشتغل بعد الإرسال:
// - إذا فيه ترميز ما يشتغل: تحويل لـ H.264 (جودة عالية)
// - غير كذا: تعديل الحاوية بس (faststart) بدون ما تنزل الجودة
async function makeInstagramPlayable(buffer) {
    fs.mkdirSync(TEMP_DIR, { recursive: true });
    const dir = fs.mkdtempSync(path.join(TEMP_DIR, 'insta_fix_'));
    const inPath = path.join(dir, 'in.mp4');
    const outPath = path.join(dir, 'out.mp4');
    try {
        fs.writeFileSync(inPath, buffer);
        const transcode = hasUnplayableCodecMarker(buffer);
        const args = transcode
            ? ['-i', inPath, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
               '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k',
               '-movflags', '+faststart', outPath]
            : ['-i', inPath, '-c', 'copy', '-movflags', '+faststart', outPath];
        await runHeavyJob(() => runFfmpegCmd(args));
        const out = fs.readFileSync(outPath);
        if (!out || out.length < 12) throw new Error('الملف المجهز فارغ');
        return out;
    } finally {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
    }
}

// أرسل الفيديوهات الثقيلة كمستند حتى لا يعتمد المستلم على مشغّل فيديو واتساب.
// الإرسال كمستند يحافظ على الملف الأصلي؛ لا يوجد ضغط أو إعادة ترميز هنا.
function shouldSendLinkVideoAsDocument(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false;

    // أي فيديو حجمه 16 MiB أو أكثر يُرسل كمستند تلقائيًا.
    // هذا يعتمد على الحجم بدل فحص الترميز وحده، لأن معلومات الترميز قد لا تظهر في بداية الملف.
    const DOCUMENT_THRESHOLD = 16 * 1024 * 1024;
    if (buffer.length >= DOCUMENT_THRESHOLD) return true;

    // فحص سريع لعلامات ترميزات قد لا تعمل على بعض أجهزة واتساب.
    const head = buffer.subarray(0, Math.min(buffer.length, 2 * 1024 * 1024));
    const markers = ['hvc1', 'hev1', 'av01', 'vp09'];
    return markers.some((marker) => head.includes(Buffer.from(marker)));
}

// ============================================================
// تحميل انستقرام (ريلز / فيديو بوست)
// ============================================================

// المتغير جاهز: مكان yt-dlp (ينزل تلقائياً أول مرة، بدون أي أوامر)
const YTDLP_PATH = process.env.YTDLP_PATH
    ? path.resolve(process.env.YTDLP_PATH)
    : path.join(__dirname, '..', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');

let ytdlpDownload = null;

function ytdlpAssetName() {
    if (process.platform === 'win32') return 'yt-dlp.exe';
    if (process.platform === 'darwin') return 'yt-dlp_macos';

    const arm = process.arch === 'arm64';
    // Alpine وأمثاله يحتاجون نسخة musl
    if (fs.existsSync('/etc/alpine-release')) {
        return arm ? 'yt-dlp_musllinux_aarch64' : 'yt-dlp_musllinux';
    }
    return arm ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
}

async function ensureYtdlp() {
    // Termux (أندرويد): النسخ الجاهزة ما تشتغل عليه، نستخدم المثبت بالجهاز
    if (process.platform === 'android' && !process.env.YTDLP_PATH) return 'yt-dlp';
    if (fs.existsSync(YTDLP_PATH)) return YTDLP_PATH;

    if (!ytdlpDownload) {
        ytdlpDownload = (async () => {
            const partPath = `${YTDLP_PATH}.part`;
            console.log('[Instagram] جاري تنزيل yt-dlp لأول مرة...');

            const response = await axios.get(
                `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${ytdlpAssetName()}`,
                { responseType: 'stream', timeout: 120000 }
            );

            await require('stream/promises').pipeline(
                response.data,
                fs.createWriteStream(partPath)
            );

            fs.chmodSync(partPath, 0o755);
            fs.renameSync(partPath, YTDLP_PATH);
            console.log('[Instagram] تم تنزيل yt-dlp');
        })().finally(() => {
            ytdlpDownload = null;
        });
    }

    await ytdlpDownload;
    return YTDLP_PATH;
}

const INSTAGRAM_URL_PATTERN =
    /^https?:\/\/(?:[\w-]+\.)?(?:instagram\.com|instagr\.am)\//i;

function runInstagramYtdlp(binary, url, dir) {
    let ffmpegPath = process.env.FFMPEG_PATH || null;
    try {
        ffmpegPath = require('ffmpeg-static') || ffmpegPath;
    } catch (_) {}

    const args = [
        '--no-playlist', '--playlist-items', '1',
        '--no-warnings', '--no-progress', '--no-cache-dir',
        '--socket-timeout', '30', '--max-filesize', '50M',
        '-o', path.join(dir, 'video.%(ext)s'),
        // الدمج يحتاج ffmpeg، ومن دونه ناخذ ملف جاهز فيه الصوت والصورة
        ...(ffmpegPath
            ? ['-f', 'bestvideo[vcodec^=avc1]+bestaudio/best[ext=mp4]/best',
                '--merge-output-format', 'mp4', '--ffmpeg-location', ffmpegPath]
            : ['-f', 'best[ext=mp4]/best']),
        '--', url
    ];

    return new Promise((resolve, reject) => {
        const child = spawn(binary, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let errorText = '';
        const timer = setTimeout(() => child.kill('SIGKILL'), 180000);

        child.stderr.on('data', data => {
            errorText = (errorText + data).slice(-2000);
        });

        child.on('error', error => {
            clearTimeout(timer);
            reject(error);
        });

        child.on('close', code => {
            clearTimeout(timer);
            if (code === 0) return resolve();
            reject(new Error(errorText.trim().split('\n').pop() || 'انتهت مهلة التحميل'));
        });
    });
}

async function fetchInstagramVideo(url) {
    const dir = fs.mkdtempSync(path.join(TEMP_DIR, 'insta_'));

    try {
        const binary = await ensureYtdlp();
        await runHeavyJob(() => runInstagramYtdlp(binary, url, dir));

        const file = path.join(dir, 'video.mp4');
        if (!fs.existsSync(file)) {
            throw new Error('ما طلع فيديو من رابط انستقرام');
        }

        return {
            buffer: fs.readFileSync(file),
            title: 'فيديو انستقرام'
        };

    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}


async function handleLinkDownload(
    sock,
    chatId,
    senderJid,
    rawText,
    message
) {
    if (
        !await requirePermission(
            sock,
            chatId,
            senderJid,
            message,
            'perm_link_dl',
            'تحميل الروابط'
        )
    ) return;

    const text =
        String(rawText || '').trim();

    const match =
        text.match(
            /https?:\/\/\S+/i
        );

    if (!match) {
        await safeSend(
            sock,
            chatId,
            {
                text:
                    '❌ أرسل رابط فيديو صحيح.'
            },
            {
                quoted: message
            }
        );
        return;
    }

    const url =
        match[0];

    await safeSend(
        sock,
        chatId,
        {
            text:
                '⏳ جاري تحميل الفيديو...'
        },
        {
            quoted: message
        }
    );

    try {
        const media =
            await withTimeout(
                INSTAGRAM_URL_PATTERN.test(url)
                    ? fetchInstagramVideo(url)
                    : fetchTiktokWithMultiSources(
                        url
                    ),
                240000,
                'link-download'
            );

        if (
            !media?.buffer
        ) {
            throw new Error(
                'لم يتم الحصول على الفيديو'
            );
        }

        const title =
            String(media.title || 'فيديو تيك توك')
                .replace(/[\\/:*?"<>|]/g, '')
                .trim()
                .slice(0, 80) || 'فيديو تيك توك';

        const documentPayload = {
            document: media.buffer,
            mimetype: 'video/mp4',
            fileName: `${title}.mp4`,
            caption: `📎 أرسلت الفيديو كملف للحفاظ على جودته الأصلية وتفادي مشاكل التشغيل.\n🎬 ${title}`
        };

        // انستقرام: نجهزه عشان يشتغل في واتساب ونرسله كفيديو عادي؛ إذا التجهيز فشل نرسله كملف.
        const isInstagram = INSTAGRAM_URL_PATTERN.test(url);
        let videoBuffer = media.buffer;
        let sendAsDocument = false;

        if (isInstagram) {
            try {
                videoBuffer = await makeInstagramPlayable(media.buffer);
            } catch (prepError) {
                console.warn('[Instagram] تعذر تجهيز الفيديو، نرسله كملف:', prepError.message);
                sendAsDocument = true;
            }
        } else {
            // لا نعيد ترميز الفيديو مطلقًا حتى لا تنخفض الجودة.
            // نرسل الترميزات/الدقات الأكثر عرضة لمشاكل التشغيل كملف، والباقي كفيديو عادي.
            sendAsDocument = shouldSendLinkVideoAsDocument(media.buffer);
        }

        if (sendAsDocument) {
            await safeSend(
                sock,
                chatId,
                documentPayload,
                { quoted: message }
            );
        } else {
            try {
                await safeSend(
                    sock,
                    chatId,
                    {
                        video: videoBuffer,
                        mimetype: 'video/mp4',
                        caption: media.title || '🎬 تم التحميل',
                        ptv: false
                    },
                    {
                        quoted: message,
                        options: { quality: 'hd' }
                    }
                );
            } catch (sendError) {
                // إذا فشل إرسال الفيديو، جرّب إرسال نفس الملف دون تحويله.
                console.warn(
                    '[LinkDownload] فشل إرسال الفيديو؛ إعادة المحاولة كملف:',
                    sendError.message
                );
                await safeSend(
                    sock,
                    chatId,
                    documentPayload,
                    { quoted: message }
                );
            }
        }

    } catch (e) {
        console.error(
            '[LinkDownload] خطأ:',
            e.message
        );

        await safeSend(
            sock,
            chatId,
            {
                text:
                    '❌ تعذّر تحميل الفيديو. إذا كان طويلًا أو حجمه كبيرًا، جرّب مرة ثانية؛ قد يكون مصدر التحميل أو الاتصال لا يدعم الملف بهذا الحجم.'
            },
            {
                quoted:
                    message
            }
        );
    }
}


// ============================================================
// استخراج الوسائط المقتبسة
// ============================================================

function _getQuotedMediaMessage(
    message
) {
    const ctx =
        message.message
            ?.extendedTextMessage
            ?.contextInfo
        ||
        message.message
            ?.imageMessage
            ?.contextInfo
        ||
        message.message
            ?.videoMessage
            ?.contextInfo;

    const quoted =
        ctx?.quotedMessage;

    if (!quoted) {
        return null;
    }

    return {
        message:
            quoted,

        key: {
            ...message.key,

            id:
                ctx.stanzaId,

            participant:
                ctx.participant
        }
    };
}


// ============================================================
// الملصقات
// ============================================================

/* =========================
   الملصقات — صورة أو فيديو (مع الصوت)
   منقولة من index.js:
   • الصورة → ملصق ثابت 512×512 (sharp) — يقص الصورة لتملأ الملصق
   • الفيديو → أول 25 ثانية ملصق صوتي أصلي، وإذا فشل: ملصق متحرك + الصوت رسالة منفصلة
   يحتاج ffmpeg (npm install ffmpeg-static) أو ffmpeg منصّب بالسيرفر / FFMPEG_PATH
========================= */

const STICKER_COOLDOWN_MS = 3000;
const STICKER_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const STICKER_MAX_VIDEO_BYTES = 15 * 1024 * 1024;
const STICKER_VIDEO_SECONDS = 25;                // أقصى مدة (الأطول ينقص لأول 25 ثانية)
const STICKER_VIDEO_MAX_OUT_BYTES = 900 * 1024;  // أقصى حجم ملصق متحرك يقبله واتساب (تقريباً)
const STICKER_FFMPEG_TIMEOUT_MS = 90 * 1000;
const STICKER_AUDIO_SECONDS = 24.9;              // الصوت أقصر من الفيديو بشوي (يمتص حشو Opus)
const STICKER_PACK_NAME = 'Sound Sticker';
const STICKER_PACK_AUTHOR = 'Bot';

// ⚠️ أرقام حقول الملصق الصوتي مأخوذة من عمل مجتمع المطورين (مو توثيق رسمي من واتساب).
// لو ما ظهر الملصق عند أحد: اكتب *.ملصق وضع منفصل* ويرجع البوت للطريقة الاحتياطية.
const SOUND_STICKER_FIELD_WRAPPER = 134;  // Message.audioStickerMessage
const SOUND_STICKER_FIELD_STICKER = 26;   // Message.stickerMessage
const SOUND_STICKER_FIELD_AUDIO = 26;     // StickerMessage.audioMessage

const stickerLastUse = new Map();
let stickerVideoBusy = false;
let stickerSoundMode =
    process.env.STICKER_SOUND_MODE === 'separate'
        ? 'separate'
        : 'native';

// ---------- ffmpeg ----------
let ffmpegBinCache;

function getFfmpegBin() {
    if (ffmpegBinCache === undefined) {
        let bin = null;

        try {
            bin = require('ffmpeg-static') || null;
        } catch (_) {
            bin = null;
        }

        if (!bin && process.env.FFMPEG_PATH) {
            bin = process.env.FFMPEG_PATH;
        }

        // آخر خيار: ffmpeg المنصّب بالنظام (PATH)
        ffmpegBinCache = bin || 'ffmpeg';
    }

    return ffmpegBinCache;
}

function runFfmpegCmd(args) {
    return new Promise((resolve, reject) => {
        const p = spawn(
            getFfmpegBin(),
            ['-hide_banner', '-loglevel', 'error', '-y', ...args],
            { stdio: ['ignore', 'ignore', 'pipe'] }
        );

        let err = '';

        p.stderr.on('data', d => {
            if (err.length < 2000) err += d.toString();
        });

        const timer = setTimeout(() => {
            p.kill('SIGKILL');
            reject(new Error('انتهت مهلة ffmpeg'));
        }, STICKER_FFMPEG_TIMEOUT_MS);

        p.on('error', e => {
            clearTimeout(timer);

            reject(
                e && e.code === 'ENOENT'
                    ? new Error('ffmpeg غير متوفر (ثبّت ffmpeg-static)')
                    : e
            );
        });

        p.on('close', code => {
            clearTimeout(timer);

            if (code === 0) resolve();
            else reject(new Error(`ffmpeg خرج بكود ${code}: ${err.trim().slice(-300)}`));
        });
    });
}

// ---------- ترميز البروتوبف للملصق الصوتي ----------
function pbVarint(n) {
    const out = [];

    while (n > 127) {
        out.push((n & 127) | 128);
        n = Math.floor(n / 128);
    }

    out.push(n);

    return Buffer.from(out);
}

function pbField(fieldNo, buf) {
    return Buffer.concat([
        pbVarint(fieldNo * 8 + 2),
        pbVarint(buf.length),
        buf
    ]);
}

let soundStickerPatch; // undefined = ما جربناه، true/false = النتيجة

function ensureSoundStickerPatch() {
    if (soundStickerPatch !== undefined) return soundStickerPatch;

    soundStickerPatch = false;

    try {
        if (!proto || !proto.Message || typeof proto.Message.encode !== 'function') {
            return false;
        }

        if (!proto.Message.__soundStickerPatched) {
            const orig = proto.Message.encode;

            // يضيف الحقل 134 للرسالة اللي فيها __audioStickerRaw
            proto.Message.encode = function patchedEncode(m, w) {
                const out = orig.call(this, m, w);

                if (m && m.__audioStickerRaw) {
                    out.uint32(SOUND_STICKER_FIELD_WRAPPER * 8 + 2).bytes(m.__audioStickerRaw);
                }

                return out;
            };

            proto.Message.__soundStickerPatched = true;
        }

        // فحص ذاتي: لازم يطلع نفس البايتات اللي نتوقعها بالضبط
        const probe = Buffer.from([1, 2, 3]);

        const enc = Buffer.from(
            proto.Message.encode(
                proto.Message.create({ __audioStickerRaw: probe })
            ).finish()
        );

        soundStickerPatch = enc.equals(pbField(SOUND_STICKER_FIELD_WRAPPER, probe));

        if (!soundStickerPatch) {
            console.error('[Sticker] فشل الفحص الذاتي لترميز الملصق الصوتي، بنستخدم الطريقة المنفصلة');
        }

    } catch (e) {
        console.error('[Sticker] تعذر تجهيز ترميز الملصق الصوتي:', e?.message || e);
        soundStickerPatch = false;
    }

    return soundStickerPatch;
}

// يضيف بيانات الباك (EXIF) بصيغة ملصقات واتساب. لو الملف مو بصيغة مناسبة يرجعه كما هو
function stickerAddExif(webp, pack, author) {
    try {
        if (
            !webp ||
            webp.length < 30 ||
            webp.toString('ascii', 0, 4) !== 'RIFF' ||
            webp.toString('ascii', 8, 12) !== 'WEBP' ||
            webp.toString('ascii', 12, 16) !== 'VP8X'
        ) {
            return webp;
        }

        const json = Buffer.from(
            JSON.stringify({
                'sticker-pack-id': crypto.randomBytes(16).toString('hex'),
                'sticker-pack-name': pack,
                'sticker-pack-publisher': author,
                emojis: ['🎵']
            }),
            'utf8'
        );

        const header = Buffer.from([
            0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00,
            0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x16, 0x00, 0x00, 0x00
        ]);

        header.writeUInt32LE(json.length, 14);

        const exif = Buffer.concat([header, json]);

        const chunkHdr = Buffer.alloc(8);
        chunkHdr.write('EXIF', 0, 'ascii');
        chunkHdr.writeUInt32LE(exif.length, 4);

        const out = Buffer.concat([
            webp,
            chunkHdr,
            exif,
            exif.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)
        ]);

        out.writeUInt32LE(out.length - 8, 4); // حجم RIFF
        out[20] |= 0x08;                      // علَم EXIF بـ VP8X

        return out;

    } catch (_) {
        return webp;
    }
}

// يرسل ملصق صوتي أصلي (ملصق + صوته بنفس الرسالة). يرمي خطأ لو فشل عشان نرجع للطريقة المنفصلة
async function sendNativeSoundSticker({ sock, chatId, webp, audio, seconds }) {
    if (!ensureSoundStickerPatch()) {
        throw new Error('ترميز الملصق الصوتي غير جاهز');
    }

    const upload = { upload: sock.waUploadToServer };

    const stickerPrep = await prepareWAMessageMedia(
        { sticker: webp, isAnimated: true, width: 512, height: 512 },
        upload
    );

    const audioPrep = await prepareWAMessageMedia(
        { audio, mimetype: 'audio/ogg; codecs=opus', ptt: false, seconds },
        upload
    );

    const stickerMsg = stickerPrep && stickerPrep.stickerMessage;
    const audioMsg = audioPrep && audioPrep.audioMessage;

    if (!stickerMsg || !audioMsg) {
        throw new Error('فشل رفع ملفات الملصق الصوتي');
    }

    const audioBytes = Buffer.from(proto.Message.AudioMessage.encode(audioMsg).finish());

    const stickerBytes = Buffer.concat([
        Buffer.from(proto.Message.StickerMessage.encode(stickerMsg).finish()),
        pbField(SOUND_STICKER_FIELD_AUDIO, audioBytes)
    ]);

    const inner = pbField(SOUND_STICKER_FIELD_STICKER, stickerBytes); // Message { stickerMessage }
    const future = pbField(1, inner);                                  // FutureProofMessage { message }
    const msg = proto.Message.create({ __audioStickerRaw: future });
    const messageId = `3EB0${crypto.randomBytes(18).toString('hex').toUpperCase()}`;

    await sock.relayMessage(chatId, msg, { messageId });
}

// ---------- استخراج الوسائط من الرسالة / المقتبسة ----------
function stickerUnwrap(m) {
    let cur = m || {};

    for (let i = 0; i < 5; i++) {
        const inner =
            cur.ephemeralMessage?.message ||
            cur.viewOnceMessage?.message ||
            cur.viewOnceMessageV2?.message ||
            cur.viewOnceMessageV2Extension?.message ||
            cur.documentWithCaptionMessage?.message ||
            cur.editedMessage?.message;

        if (!inner) break;

        cur = inner;
    }

    return cur;
}

function stickerMessageText(message) {
    const m = stickerUnwrap(message?.message);

    return String(
        m.conversation ||
        m.extendedTextMessage?.text ||
        m.imageMessage?.caption ||
        m.videoMessage?.caption ||
        ''
    );
}

// يرجع { type: 'video' | 'image', media } من الرسالة نفسها أو من الرسالة اللي انرد عليها
function stickerFindMedia(message) {
    const m = stickerUnwrap(message?.message);

    const ctx =
        m.extendedTextMessage?.contextInfo ||
        m.imageMessage?.contextInfo ||
        m.videoMessage?.contextInfo ||
        m.documentMessage?.contextInfo ||
        null;

    const q = ctx?.quotedMessage ? stickerUnwrap(ctx.quotedMessage) : null;

    const video = m.videoMessage || q?.videoMessage || null;

    if (video) return { type: 'video', media: video };

    const image = m.imageMessage || q?.imageMessage || null;

    if (image) return { type: 'image', media: image };

    return null;
}

async function stickerDownload(mediaMessage, type, maxBytes) {
    const stream = await downloadContentFromMessage(mediaMessage, type);

    const chunks = [];
    let size = 0;

    for await (const chunk of stream) {
        size += chunk.length;

        if (size > maxBytes) return null;

        chunks.push(chunk);
    }

    return Buffer.concat(chunks);
}

// محاولات من الأعلى جودة للأقل لين يدخل الملصق تحت حد الحجم
// نظام تكيّف: أعلى فريمات ممكنة، وكل خطوة تنزل الشي اللي يضمن الحجم
const STICKER_FPS_MAX = 30;
const STICKER_FPS_MIN = 15;
const STICKER_QUALITY_LADDER = [
    { size: 512, q: 50 },
    { size: 512, q: 35 },
    { size: 512, q: 25 },
    { size: 384, q: 20 },
    { size: 384, q: 10 },
    { size: 256, q: 5 },
];

async function stickerEncodeOnce(inPath, outPath, crop, seconds, fps, size, q) {
    const fit = crop
        ? `scale=${size}:${size}:force_original_aspect_ratio=increase:flags=lanczos,crop=${size}:${size}`
        : `scale=${size}:${size}:force_original_aspect_ratio=decrease:flags=lanczos,format=yuva420p,pad=${size}:${size}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`;

    await runFfmpegCmd([
        '-i', inPath,
        '-t', String(seconds),
        '-an',
        '-vf', `setpts=PTS-STARTPTS,fps=${fps},${fit}`,
        '-c:v', 'libwebp',
        '-loop', '0',
        '-lossless', '0',
        '-q:v', String(q),
        '-compression_level', '6',
        '-preset', 'default',
        outPath
    ]);

    return fs.readFileSync(outPath);
}

async function stickerVideoToWebp(inPath, outPath, crop, seconds = STICKER_VIDEO_SECONDS) {
    const fits = (b) => b.length <= STICKER_VIDEO_MAX_OUT_BYTES;

    // 1) أعلى فريمات وأعلى جودة
    let buf = await stickerEncodeOnce(inPath, outPath, crop, seconds, STICKER_FPS_MAX, 512, 50);
    if (fits(buf)) return buf;

    // 2) ننزل الفريمات بس بالقدر اللي يدخل الحجم (مع هامش 15%)، والجودة تبقى عالية
    const fpsFit = Math.min(
        STICKER_FPS_MAX - 1,
        Math.floor(STICKER_FPS_MAX * (STICKER_VIDEO_MAX_OUT_BYTES * 0.85) / buf.length)
    );
    if (fpsFit >= STICKER_FPS_MIN) {
        buf = await stickerEncodeOnce(inPath, outPath, crop, seconds, fpsFit, 512, 50);
        if (fits(buf)) return buf;
    }

    // 3) آخر حل: الفريمات على الحد الأدنى، ونصغر الجودة والدقة لين يدخل الحجم
    for (const L of STICKER_QUALITY_LADDER) {
        buf = await stickerEncodeOnce(inPath, outPath, crop, seconds, STICKER_FPS_MIN, L.size, L.q);
        if (fits(buf)) return buf;
    }

    // ما نرفض لو كبير: نرجع آخر نتيجة، وواتساب يقرر (ولو رفضها يطلع رسالة الفشل)
    return buf;
}

// يطلع صوت أول ثواني الفيديو. ترميز على مرحلتين (ستيريو 64k ثم مونو 32k) لأن مرحلة وحدة
// أحياناً تطلّع "تعذر تشغيل صوت الملصق" بالجوال. يرجع null لو الفيديو بدون صوت
async function stickerExtractAudio(inPath, outPath) {
    const pass1 = `${outPath}.pass1.ogg`;

    try {
        await runFfmpegCmd([
            '-i', inPath,
            '-t', String(STICKER_AUDIO_SECONDS),
            '-vn',
            '-af', 'asetpts=PTS-STARTPTS',
            '-c:a', 'libopus', '-b:a', '64k', '-ac', '2', '-ar', '48000',
            '-f', 'ogg', pass1
        ]);

        await runFfmpegCmd([
            '-i', pass1,
            '-c:a', 'libopus', '-b:a', '32k', '-ac', '1', '-ar', '48000',
            '-f', 'ogg', outPath
        ]);

        const audio = fs.readFileSync(outPath);

        return audio.length > 500 ? audio : null;

    } catch (e) {
        console.log(
            '[Sticker] ما طلع صوت (غالباً الفيديو بدون صوت):',
            String(e?.message || e).slice(0, 160)
        );

        return null;

    } finally {
        fs.unlink(pass1, () => {});
    }
}

async function handleVideoSticker({ sock, chatId, message, media, crop, reply }) {
    if (Number(media.fileLength || 0) > STICKER_MAX_VIDEO_BYTES) {
        return reply('🎞️ الفيديو كبير، جرب فيديو أصغر (أقل من 15MB).');
    }

    if (stickerVideoBusy) {
        return reply('⏳ فيه فيديو ثاني قيد التحويل، جرب بعد ثواني.');
    }

    stickerVideoBusy = true;

    const base = tmpFile('tmp').replace(/\.tmp$/, '');
    const inPath = `${base}_in.mp4`;
    const webpPath = `${base}.webp`;
    const audioPath = `${base}.ogg`;

    try {
        const buf = await stickerDownload(media, 'video', STICKER_MAX_VIDEO_BYTES);

        if (!buf) {
            return reply('🎞️ الفيديو كبير، جرب فيديو أصغر (أقل من 15MB).');
        }

        fs.writeFileSync(inPath, buf);

        let rawWebp = null;
        let audio = null;

        await runHeavyJob(async () => {
            const clipSeconds = Math.max(1, Math.min(Math.ceil(Number(media.seconds) || STICKER_VIDEO_SECONDS), STICKER_VIDEO_SECONDS));
            rawWebp = await stickerVideoToWebp(inPath, webpPath, crop, clipSeconds);

            if (rawWebp) {
                audio = await stickerExtractAudio(inPath, audioPath);
            }
        });

        if (!rawWebp) {
            return reply('😅 الملصق طلع كبير الحجم حتى بعد الضغط، جرب فيديو أبسط أو أقصر.');
        }

        const webp = stickerAddExif(rawWebp, STICKER_PACK_NAME, STICKER_PACK_AUTHOR);

        const seconds = Math.max(
            1,
            Math.min(
                Math.ceil(Number(media.seconds) || STICKER_VIDEO_SECONDS),
                STICKER_VIDEO_SECONDS
            )
        );

        // الطريقة الأولى: ملصق صوتي أصلي (الصوت داخل نفس الرسالة)
        if (audio && stickerSoundMode !== 'separate') {
            try {
                await sendNativeSoundSticker({ sock, chatId, webp, audio, seconds });
                return;
            } catch (e) {
                console.error('[Sticker] الملصق الصوتي الأصلي فشل، نرجع للطريقة المنفصلة:', e?.message || e);
            }
        }

        // الطريقة الاحتياطية: ملصق متحرك + الصوت رسالة صوتية بعده
        const stickerSent = await safeSend(sock, chatId, { sticker: webp }, { quoted: message });
        if (!stickerSent) {
            return reply('😅 واتساب رفض الملصق (غالباً حجمه كبير)، جرب فيديو أقصر.');
        }

        if (audio) {
            await safeSend(
                sock,
                chatId,
                { audio, mimetype: 'audio/ogg; codecs=opus', ptt: true },
                { quoted: message }
            );
        }

    } catch (e) {
        console.error('[Sticker] فشل تحويل الفيديو:', e?.message || e);

        await reply(
            /ffmpeg غير متوفر/.test(String(e?.message))
                ? '❌ ffmpeg غير مثبّت بالسيرفر، بلغ المؤسس.'
                : '😅 ما قدرت أحول هالفيديو لملصق، جرب فيديو ثاني.'
        );

    } finally {
        stickerVideoBusy = false;

        for (const f of [inPath, webpPath, audioPath]) {
            fs.unlink(f, () => {});
        }
    }
}

async function handleSticker(
    sock,
    chatId,
    senderJid,
    message
) {
    if (
        !await requirePermission(
            sock,
            chatId,
            senderJid,
            message,
            'perm_sticker',
            'ملصق_تحويل'
        )
    ) return;

    const reply = text =>
        safeSend(sock, chatId, { text }, { quoted: message });

    const words =
        stickerMessageText(message)
            .replace(/^[.\s]*/, '')
            .split(/\s+/)
            .filter(Boolean);

    // .ملصق وضع اصلي | .ملصق وضع منفصل  (للمالك): طريقة إرسال صوت ملصق الفيديو
    if (words[1] === 'وضع') {
        if (!isOwner(senderJid)) {
            return reply('❌ هذا الأمر خاص بالمؤسس فقط');
        }

        if (words[2] === 'اصلي' || words[2] === 'أصلي') {
            stickerSoundMode = 'native';

            return reply('🔊 تم: ملصق الفيديو يرسل بصيغة *الملصق الصوتي الأصلي*. لو ما ظهر عند أحد اكتب *.ملصق وضع منفصل*.');
        }

        if (words[2] === 'منفصل') {
            stickerSoundMode = 'separate';

            return reply('🔈 تم: ملصق الفيديو يرسل ملصق متحرك + الصوت كرسالة صوتية منفصلة.');
        }

        return reply(
            `🎛️ الوضع الحالي: *${stickerSoundMode === 'separate' ? 'منفصل' : 'أصلي'}*\n` +
            '*.ملصق وضع اصلي* | *.ملصق وضع منفصل*'
        );
    }

    const found = stickerFindMedia(message);

    if (!found) {
        return reply(
            '🖼️ رد على *صورة* أو *فيديو* واكتب *.ملصق* وأحوله لك ملصق.\n' +
            '🎞️ الفيديو: أول 25 ثانية ملصق صوتي.\n' +
            '✂️ الملصق يتقص ليملأ الشاشة كاملة.'
        );
    }

    const wait =
        STICKER_COOLDOWN_MS -
        (Date.now() - (stickerLastUse.get(senderJid) || 0));

    if (wait > 0) {
        return reply(`⏳ انتظر ${Math.ceil(wait / 1000)} ثواني`);
    }

    stickerLastUse.set(senderJid, Date.now());

    const crop = true; // .ملصق و .ملصق قص صاروا نفس الشي: دايماً يقص ليملأ الملصق

    if (found.type === 'video') {
        return handleVideoSticker({
            sock,
            chatId,
            message,
            media: found.media,
            crop,
            reply
        });
    }

    try {
        const buffer = await stickerDownload(found.media, 'image', STICKER_MAX_IMAGE_BYTES);

        if (!buffer) {
            return reply('🖼️ الصورة كبيرة، جرب صورة أصغر.');
        }

        const webp =
            await sharp(buffer)
                .rotate()
                .resize(
                    512,
                    512,
                    {
                        fit: crop ? 'cover' : 'contain',
                        background: { r: 0, g: 0, b: 0, alpha: 0 }
                    }
                )
                .webp({ quality: 85 })
                .toBuffer();

        await safeSend(sock, chatId, { sticker: webp }, { quoted: message });

    } catch (e) {
        console.error('[Sticker] فشل تحويل الصورة:', e?.message || e);

        await reply('😅 ما قدرت أحول هالصورة لملصق، جرب صورة ثانية.');
    }
}


/* =========================
   الموسيقى
   الترتيب: yt-dlp (ينزّل الملف فعلياً) ← ثم Cobalt/Invidious ← ثم Loader.to
   وكل المصادر ننزّل منها الملف بأنفسنا ونرسله كبيانات (أضمن من إرسال الرابط).
========================= */

const MUSIC_MAX_SECONDS = 15 * 60;

// كوكيز يوتيوب (اختياري) — يساعد لو يوتيوب يحجب السيرفر ("Sign in to confirm you're not a bot")
function getYoutubeCookiesPath() {
    const candidates = [
        process.env.YOUTUBE_COOKIES_PATH,
        path.join(__dirname, '..', 'data', 'youtube_cookies.netscape.txt'),
        path.join(__dirname, '..', 'cookies.txt'),
        path.join(__dirname, '..', 'youtube_cookies.txt')
    ].filter(Boolean);

    return candidates.find(p => fs.existsSync(p)) || null;
}

function safeAudioName(title) {
    return (
        String(title || 'audio')
            .replace(/[\\/:*?"<>|\n\r]/g, '')
            .trim()
            .slice(0, 80) || 'audio'
    );
}

// ---------- Loader.to ----------
async function tryLoaderTo(videoUrl) {
    const startRes = await axios.get(
        'https://loader.to/ajax/download.php',
        {
            params: { format: 'mp3', url: videoUrl },
            timeout: 20000
        }
    );

    const start = startRes.data;

    if (!start?.success || !start?.progress_url) {
        throw new Error('loader.to لم يبدأ المهمة');
    }

    const title = start.title || start.info?.title || null;
    const deadline = Date.now() + 60000;

    while (Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 3000));

        const prog = (
            await axios.get(start.progress_url, { timeout: 15000 })
        ).data;

        if (prog?.success === 1 && prog?.download_url) {
            return {
                title: prog.title || title,
                download: prog.download_url,
                mime: 'audio/mpeg'
            };
        }

        if (prog?.success === 'error' || prog?.error) {
            throw new Error('loader.to فشل بمعالجة الملف');
        }
    }

    throw new Error('loader.to استغرق وقت طويل');
}

// ---------- Invidious ----------
const INVIDIOUS_INSTANCES =
    (process.env.INVIDIOUS_INSTANCES
        ? process.env.INVIDIOUS_INSTANCES.split(',').map(s => s.trim()).filter(Boolean)
        : [
            'https://inv.nadeko.net',
            'https://invidious.privacydev.net',
            'https://yt.cdaut.de'
        ]);

async function tryInvidiousApi(videoUrl) {
    const videoId = videoUrl.match(
        /(?:[?&]v=|youtu\.be\/|shorts\/)([a-zA-Z0-9_-]{11})/
    )?.[1];

    if (!videoId) {
        throw new Error('تعذر استخراج معرف الفيديو');
    }

    return await raceFirstSuccess(
        INVIDIOUS_INSTANCES.map(
            base => async () => {
                const res = await axios.get(
                    `${base}/api/v1/videos/${videoId}`,
                    {
                        timeout: 10000,
                        headers: { 'User-Agent': 'Mozilla/5.0' }
                    }
                );

                const formats = res.data?.adaptiveFormats || [];

                const audioFmt =
                    formats.find(
                        f => f.type?.startsWith('audio/mp4') && f.bitrate > 0
                    ) ||
                    formats.find(f => f.type?.startsWith('audio/'));

                if (!audioFmt?.url) {
                    throw new Error('لا يوجد رابط صوت');
                }

                return {
                    title: res.data.title || null,
                    download: audioFmt.url,
                    mime: String(audioFmt.type || 'audio/mp4').split(';')[0]
                };
            }
        )
    );
}

// ---------- Cobalt ----------
// api.cobalt.tools العام صار يحتاج مفتاح. لو عندك سيرفر Cobalt خاص:
// COBALT_API_URL=https://... و COBALT_API_KEY=... (اختياري)
async function tryCobaltTools(videoUrl) {
    const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0'
    };

    if (process.env.COBALT_API_KEY) {
        headers.Authorization = `Api-Key ${process.env.COBALT_API_KEY}`;
    }

    const res = await axios.post(
        process.env.COBALT_API_URL || 'https://api.cobalt.tools/',
        {
            url: videoUrl,
            downloadMode: 'audio',
            audioFormat: 'mp3',
            audioBitrate: '128'
        },
        {
            headers,
            timeout: 25000,
            validateStatus: () => true
        }
    );

    const d = res.data;

    if (
        (d?.status === 'stream' || d?.status === 'redirect' || d?.status === 'tunnel') &&
        d?.url
    ) {
        return {
            title: d.filename || null,
            download: d.url,
            mime: 'audio/mpeg'
        };
    }

    throw new Error(
        `cobalt: HTTP ${res.status} ${d?.error?.code || 'لا يوجد رابط'}`
    );
}

// ---------- المصادر الاحتياطية ----------
async function tryFreeDownloadApis(videoUrl) {
    try {
        console.log('[Music] تجربة Cobalt + Invidious معاً...');

        return await Promise.any([
            withTimeout(tryCobaltTools(videoUrl), 10000, 'cobalt'),
            withTimeout(tryInvidiousApi(videoUrl), 10000, 'invidious')
        ]);

    } catch (e1) {
        console.log('[Music] الدفعة الأولى فشلت، تجربة Loader.to...');

        try {
            return await withTimeout(tryLoaderTo(videoUrl), 70000, 'loaderto');
        } catch (e2) {
            console.log('[Music] كل المصادر الاحتياطية فشلت:', e2?.message || e2);
            return null;
        }
    }
}

// ---------- yt-dlp (المصدر الأساسي) ----------
async function downloadMusicViaYtdlp(url) {
    const base = tmpFile('tmp').replace(/\.tmp$/, '');
    const baseName = path.basename(base);

    const cookies = getYoutubeCookiesPath();
    const ffmpegBin = getFfmpegBin();

    try {
        await runHeavyJob(() => ytdl(
            url,
            {
                format: 'bestaudio[ext=m4a]/bestaudio/best',
                extractAudio: true,
                audioFormat: 'mp3',
                audioQuality: '5',
                output: `${base}.%(ext)s`,
                noPlaylist: true,
                noWarnings: true,
                noCheckCertificates: true,
                maxFilesize: '40M',

                // لو ffmpeg-static موجود نعطي yt-dlp مساره
                ...(path.isAbsolute(ffmpegBin) ? { ffmpegLocation: ffmpegBin } : {}),

                // عميل android يتجاوز حجب يوتيوب غالباً، لكنه ما يدعم الكوكيز
                ...(cookies
                    ? { cookies }
                    : { extractorArgs: 'youtube:player_client=android,web' })
            }
        ));

        const files = fs.readdirSync(TEMP_DIR).filter(f => f.startsWith(baseName));

        const fileName =
            files.find(f => f.endsWith('.mp3')) ||
            files.find(f => /\.(m4a|opus|webm|ogg)$/.test(f)) ||
            files[0];

        if (!fileName) {
            throw new Error('لم يتم إنشاء ملف الصوت');
        }

        const buffer = fs.readFileSync(path.join(TEMP_DIR, fileName));

        if (buffer.length < 1000) {
            throw new Error('ملف الصوت فارغ');
        }

        return {
            buffer,
            mime: fileName.endsWith('.mp3') ? 'audio/mpeg' : 'audio/mp4'
        };

    } finally {
        try {
            for (const f of fs.readdirSync(TEMP_DIR).filter(f => f.startsWith(baseName))) {
                fs.unlink(path.join(TEMP_DIR, f), () => {});
            }
        } catch (_) {}
    }
}

// ---------- البحث عن الموسيقى ----------
async function handleMusicSearch(
    sock,
    chatId,
    senderJid,
    rawText,
    message
) {
    if (
        !await requirePermission(
            sock,
            chatId,
            senderJid,
            message,
            'perm_music',
            'صوت'
        )
    ) return;

    const query =
        String(rawText || '')
            .replace(/^[.\s]*(?:صوت)\s*/i, '')
            .trim();

    const quoted = { quoted: message };

    if (!query) {
        await safeSend(
            sock,
            chatId,
            { text: '❌ اكتب اسم الأغنية\nمثال: *.صوت اسم الاغنية*' },
            quoted
        );

        return;
    }

    // لو فيه بحث معلق لشخص ثاني ننتظر، لكن لو هو نفس الشخص نستبدله ببحثه الجديد
    const pending = pendingSearches.get(chatId);

    if (
        isPendingSearchActive(chatId) &&
        pending &&
        !(
            jidMatches
                ? jidMatches(senderJid, pending.senderJid)
                : normalizeJid(senderJid) === normalizeJid(pending.senderJid)
        )
    ) {
        await safeSend(
            sock,
            chatId,
            { text: '⚠️ فيه نتائج بحث لشخص ثاني بانتظار اختياره بهذا القروب — انتظر تنتهي المهلة.' },
            quoted
        );

        return;
    }

    clearPendingSearch(chatId);

    await safeSend(
        sock,
        chatId,
        { text: `🎵 يبحث عن "${query}"...` },
        quoted
    );

    try {
        const search = await withTimeout(
            ytdlpSearch(query, 15),
            20000,
            'music-search'
        );

        const all = search?.videos || [];

        const filtered = all.filter(
            v => v.seconds > 0 && v.seconds <= MUSIC_MAX_SECONDS
        );

        const results = (filtered.length ? filtered : all).slice(0, 10);

        if (!results.length) {
            await safeSend(
                sock,
                chatId,
                { text: '😔 ما لقيت نتائج، جرب اسم ثاني' },
                quoted
            );

            return;
        }

        createPendingSearch(
            sock,
            chatId,
            senderJid,
            'music',
            results,
            query
        );

        const lines = results
            .map((v, i) => {
                const views = formatViews(v.views);

                return (
                    `${i + 1}) ${truncate(v.title || 'بدون عنوان', 55)}` +
                    `${fmtDuration(v.seconds)}` +
                    `${views ? ` — 👁️ ${views}` : ''}`
                );
            })
            .join('\n');

        await safeSend(
            sock,
            chatId,
            {
                text:
                    `🎵 *نتائج البحث عن "${query}"* — رد برقم النتيجة (1-${results.length}) خلال دقيقتين:\n\n${lines}`
            },
            quoted
        );

    } catch (e) {
        console.error('[Music] خطأ بحث:', e?.message || e);

        await safeSend(
            sock,
            chatId,
            { text: '❌ صار خطأ أثناء البحث، حاول لاحقاً' },
            quoted
        );
    }
}

// ---------- تحميل وإرسال الموسيقى ----------
async function downloadAndSendMusic(
    sock,
    chatId,
    video,
    message
) {
    const quoted = { quoted: message };

    let audioBuffer = null;
    let mime = 'audio/mpeg';
    let title = video.title;

    try {
        // 1) yt-dlp — ينزّل الملف فعلياً
        try {
            const result = await withTimeout(
                downloadMusicViaYtdlp(video.url),
                150000,
                'ytdlp-audio'
            );

            audioBuffer = result.buffer;
            mime = result.mime;

        } catch (e) {
            console.log('[Music] yt-dlp فشل:', String(e?.message || e).slice(0, 300));
        }

        // 2) المصادر الاحتياطية — ننزّل الملف بأنفسنا
        if (!audioBuffer) {
            const song = await tryFreeDownloadApis(video.url).catch(() => null);

            if (song?.download) {
                try {
                    audioBuffer = await downloadBuffer(song.download);
                    mime = song.mime || mime;
                    title = song.title || title;

                } catch (e) {
                    console.log('[Music] تحميل ملف المصدر الاحتياطي فشل:', e?.message || e);
                }
            }
        }

        if (!audioBuffer) {
            await safeSend(
                sock,
                chatId,
                { text: '❌ تعذر تحميل الأغنية حالياً، جرب أغنية ثانية أو انتظر شوي وحاول مجدداً 🎵' },
                quoted
            );

            return;
        }

        await safeSend(
            sock,
            chatId,
            {
                audio: audioBuffer,
                mimetype: mime,
                fileName: `${safeAudioName(title)}.${mime === 'audio/mpeg' ? 'mp3' : 'm4a'}`
            },
            quoted
        );

    } catch (e) {
        console.error('[Music] خطأ تحميل:', e?.message || e);

        await safeSend(
            sock,
            chatId,
            { text: '❌ تعذر تحميل الأغنية حالياً، جرب أغنية ثانية أو انتظر شوي وحاول مجدداً 🎵' },
            quoted
        );
    }
}


// ============================================================
// اختيار نتيجة البحث
// ============================================================

async function _handleSearchSelectionInner(
    sock,
    message
) {
    const chatId =
        message.key.remoteJid;

    const pending =
        pendingSearches.get(
            chatId
        );

    if (!pending) {
        return false;
    }

    const senderId =
        message.key.participant ||
        message.key.remoteJid;

    if (
        !(
            jidMatches
                ? jidMatches(
                    senderId,
                    pending.senderJid
                )
                : normalizeJid(
                    senderId
                ) ===
                  normalizeJid(
                    pending.senderJid
                  )
        )
    ) {
        return false;
    }

    const rawText =
        (
            message.message
                ?.conversation ||
            message.message
                ?.extendedTextMessage
                ?.text ||
            ''
        ).trim();

    if (
        !/^\d{1,2}$/.test(
            rawText
        )
    ) {
        return false;
    }

    const idx =
        parseInt(
            rawText,
            10
        ) - 1;

    if (
        idx < 0 ||
        idx >=
            pending.results.length
    ) {
        await safeSend(
            sock,
            chatId,
            {
                text:
                    `❌ اختر رقم بين 1 و ${pending.results.length}`
            },
            {
                quoted:
                    message
            }
        );

        return true;
    }

    const chosen =
        pending.results[idx];

    // ايديت: نرسله كملف، ولو فشل نخلي الاختيار مفتوح لرقم ثاني ضمن المهلة
    if (pending.type === 'edit_file') {
        if (pending.busy) {
            await safeSend(
                sock,
                chatId,
                { text: '⏳ جاري تحميل اختيارك، انتظر شوي...' },
                { quoted: message }
            );

            return true;
        }

        pending.busy = true;

        let sent = false;

        try {
            sent = await sendEditAsFile(sock, chatId, pending, chosen, idx, message);
        } catch (e) {
            console.error('[Edit] خطأ أثناء الإرسال:', e?.message || e);

            await safeSend(
                sock,
                chatId,
                { text: `❌ صار خطأ أثناء الإرسال: ${e?.message || e}\nجرب رقم ثاني.` },
                { quoted: message }
            ).catch(() => {});

        } finally {
            pending.busy = false;
        }

        if (sent) clearPendingSearch(chatId);

        return true;
    }

    clearPendingSearch(
        chatId
    );

    if (
        pending.type ===
        'music'
    ) {
        await safeSend(
            sock,
            chatId,
            {
                text:
                    `⏳ جاري تحميل "${chosen.title}"...`
            },
            {
                quoted:
                    message
            }
        );

        await downloadAndSendMusic(
            sock,
            chatId,
            chosen,
            message
        );

        return true;
    }

    await safeSend(
        sock,
        chatId,
        {
            text:
                '⏳ جاري التحميل بأعلى جودة متوفرة...'
        },
        {
            quoted:
                message
        }
    );

    let videoBuffer =
        null;

    if (
        chosen.source ===
            'youtube' &&
        chosen.url
    ) {
        videoBuffer =
            await withTimeout(
                fetchGenericVideoBuffer(
                    chosen.url
                ),
                60000,
                'youtube-edit-fallback-download'
            );

    } else if (
        chosen.url
    ) {
        if (
            chosen.play ||
            chosen.hdplay
        ) {
            videoBuffer =
                await withTimeout(
                    fetchTiktokVideoBuffer(
                        chosen
                    ),
                    30000,
                    'tiktok-direct-video'
                );
        }

        if (!videoBuffer) {
            const data =
                await withTimeout(
                    fetchTiktokWithMultiSources(
                        chosen.url
                    ),
                    45000,
                    'tiktok-multi-download'
                );

            videoBuffer =
                data?.buffer ||
                null;
        }

    } else {
        videoBuffer =
            await withTimeout(
                fetchTiktokVideoBuffer(
                    chosen
                ),
                30000,
                'tiktok-video-download'
            );
    }

    if (!videoBuffer) {
        await safeSend(
            sock,
            chatId,
            {
                text:
                    '❌ تعذر تحميل هذا الفيديو، جرب رقم ثاني أو بحث جديد'
            },
            {
                quoted:
                    message
            }
        );

        return true;
    }

    const emoji =
        pending.type ===
            'edit'
            ? '🎬'
            : '🔎';

    await safeSend(
        sock,
        chatId,
        {
            video:
                videoBuffer,

            caption:
                `${emoji} ${
                    chosen.title ||
                    pending.query
                }`,

            gifPlayback:
                false,

            ptv:
                false
        },
        {
            quoted:
                message,

            options: {
                quality:
                    'hd'
            }
        }
    );

    return true;
}


// ============================================================
// تصدير الدوال
// ============================================================

/*
 * غلاف يمنع أي خطأ بالتحميل من إسقاط البوت،
 * ويرد على المستخدم برسالة بدل ما يسكت.
 */
async function handleSearchSelection(
    sock,
    message
) {
    try {
        return await _handleSearchSelectionInner(
            sock,
            message
        );

    } catch (error) {
        console.error(
            '[SearchSelection] خطأ:',
            error?.message || error
        );

        try {
            await safeSend(
                sock,
                message.key.remoteJid,
                {
                    text:
                        '❌ تعذر تحميل هذا الاختيار حالياً، جرب رقم ثاني أو بحث جديد'
                },
                {
                    quoted: message
                }
            );
        } catch (_) {}

        return true;
    }
}

/* =========================
   صلاحيات: استخراج الصوت + تحويل الملصق لصورة/فيديو
   ========================= */

// .استخراج (بالرد على فيديو): يرسل الصوت كملف صوتي
async function handleExtractAudio(sock, chatId, senderJid, message) {
    if (
        !await requirePermission(
            sock, chatId, senderJid, message,
            'perm_extract', 'استخراج'
        )
    ) return;

    const reply = text => safeSend(sock, chatId, { text }, { quoted: message });

    const m = stickerUnwrap(message?.message);
    const ctx = m.extendedTextMessage?.contextInfo || m.videoMessage?.contextInfo || null;
    const q = ctx?.quotedMessage ? stickerUnwrap(ctx.quotedMessage) : null;
    const video = m.videoMessage || q?.videoMessage || null;

    if (!video) {
        return reply('🎧 رد على *فيديو* واكتب *.استخراج* وأرسل لك الصوت.');
    }

    fs.mkdirSync(TEMP_DIR, { recursive: true });
    const dir = fs.mkdtempSync(path.join(TEMP_DIR, 'extract_'));
    const inPath = path.join(dir, 'in.mp4');
    const outPath = path.join(dir, 'out.mp3');

    try {
        const buf = await stickerDownload(video, 'video', 25 * 1024 * 1024);
        fs.writeFileSync(inPath, buf);

        await runHeavyJob(() => runFfmpegCmd([
            '-i', inPath,
            '-vn',
            '-c:a', 'libmp3lame',
            '-b:a', '128k',
            outPath
        ]));

        const audio = fs.readFileSync(outPath);
        if (!audio || audio.length < 100) throw new Error('الملف الصوتي فارغ');

        await safeSend(sock, chatId, {
            audio,
            mimetype: 'audio/mpeg',
            fileName: 'audio.mp3'
        }, { quoted: message });
    } catch (err) {
        console.error('[EXTRACT] فشل استخراج الصوت:', err?.message || err);
        await reply('❌ ما قدرت أستخرج الصوت، يمكن الفيديو ما فيه صوت أو حجمه كبير.');
    } finally {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
    }
}

// .صورة (بالرد على ملصق): العادي يطلع صورة، والمتحرك يطلع فيديو
async function handleStickerToImage(sock, chatId, senderJid, message) {
    if (
        !await requirePermission(
            sock, chatId, senderJid, message,
            'perm_sticker_img', 'صورة'
        )
    ) return;

    const reply = text => safeSend(sock, chatId, { text }, { quoted: message });

    const m = stickerUnwrap(message?.message);
    const ctx = m.extendedTextMessage?.contextInfo || null;
    const q = ctx?.quotedMessage ? stickerUnwrap(ctx.quotedMessage) : null;
    const st = q?.stickerMessage || null;

    if (!st) {
        return reply('🖼️ رد على *ملصق* واكتب *.صورة* وأحوّله لك صورة (أو فيديو إذا كان متحرك).');
    }

    // تشخيص: نعرف الحقول اللي يحملها الملصق (عشان نلقى إذا فيه صوت)
    console.log('[STICKER→IMG] حقول الملصق:', Object.keys(st).join(', '), '| متحرك:', !!st.isAnimated);

    fs.mkdirSync(TEMP_DIR, { recursive: true });
    const dir = fs.mkdtempSync(path.join(TEMP_DIR, 'st2img_'));

    try {
        const buf = await stickerDownload(st, 'sticker', 5 * 1024 * 1024);

        if (st.isAnimated) {
            // ffmpeg ما يقرأ الـ WebP المتحرك (يقرأ أول فريم بس)، فنفكّ الفريمات بـ sharp
            // ونمرّرها لـ ffmpeg كبيانات خام، وبعدين نحولها لفيديو
            const rawPath = path.join(dir, 'frames.raw');
            const outPath = path.join(dir, 'out.mp4');

            const meta = await sharp(buf, { animated: true }).metadata();
            // نحط خلفية سوداء بدل الشفافية (فيديو واتساب ما يدعم الشفافية، والبكسلات الشفافة كانت تطلع مشوهة)
            const { data, info } = await sharp(buf, { animated: true })
                .flatten({ background: { r: 0, g: 0, b: 0 } })
                .raw()
                .toBuffer({ resolveWithObject: true });

            const frameW = info.width || meta.width || 512;
            const frameH = info.pageHeight || meta.pageHeight || meta.height || 512;
            const channels = info.channels || 3;
            const frameBytes = frameW * frameH * channels;
            const pages = Math.max(1, Math.floor(data.length / frameBytes));

            // نوزّع كل فريم حسب مدته الأصلية على 30 فريم بالثانية، عشان الحركة توقيتها يكون صح
            const TARGET_FPS = 30;
            const frameMs = 1000 / TARGET_FPS;
            const delays = Array.isArray(meta.delay) ? meta.delay : [];
            // نبني الجدول الزمني للفريمات الأصلية، وبعدين نطلع فريم لكل 1/30 ثانية من الفريم اللي يغطي ذلك الوقت
            const starts = [];
            let acc = 0;
            for (let i = 0; i < pages; i++) {
                starts.push(acc);
                acc += delays[i] || frameMs;
            }
            const totalMs = acc;
            const outCount = Math.max(1, Math.round(totalMs / frameMs));
            const chunks = [];
            let idx = 0;
            for (let k = 0; k < outCount; k++) {
                const t = k * frameMs;
                while (idx + 1 < pages && starts[idx + 1] <= t) idx++;
                chunks.push(data.subarray(idx * frameBytes, (idx + 1) * frameBytes));
            }
            fs.writeFileSync(rawPath, Buffer.concat(chunks));
            const fps = TARGET_FPS;
            const pixFmt = channels === 4 ? 'rgba' : 'rgb24';

            // نجرب libx264 أولاً، وإذا النسخة المركبة من ffmpeg ما فيها، نرجع لـ mpeg4 (موجود دايماً)
            const encoders = ['libx264', 'mpeg4'];
            let video = null;
            let lastErr = null;

            for (const enc of encoders) {
                try {
                    try { fs.rmSync(outPath, { force: true }); } catch (_) {}
                    const codecArgs = enc === 'libx264'
                        ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p']
                        : ['-c:v', 'mpeg4', '-q:v', '2', '-pix_fmt', 'yuv420p'];

                    await runHeavyJob(() => runFfmpegCmd([
                        '-f', 'rawvideo',
                        '-pix_fmt', pixFmt,
                        '-s', `${frameW}x${frameH}`,
                        '-framerate', String(fps),
                        '-i', rawPath,
                        '-an',
                        ...codecArgs,
                        '-movflags', '+faststart',
                        outPath
                    ]));

                    const out = fs.readFileSync(outPath);
                    if (out && out.length > 100) {
                        video = out;
                        break;
                    }
                } catch (encErr) {
                    lastErr = encErr;
                    console.warn(`[STICKER→IMG] فشل ${enc}:`, encErr?.message || encErr);
                }
            }

            if (!video) throw lastErr || new Error('ما طلع فيديو من الملصق المتحرك');

            await safeSend(sock, chatId, {
                video,
                mimetype: 'video/mp4'
            }, { quoted: message });
        } else {
            const png = await sharp(buf).png().toBuffer();
            await safeSend(sock, chatId, {
                image: png,
                mimetype: 'image/png'
            }, { quoted: message });
        }
    } catch (err) {
        console.error('[STICKER→IMG] فشل التحويل:', err?.message || err);
        await reply('❌ ما قدرت أحول الملصق، جرب ملصق ثاني.');
    } finally {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
    }
}

module.exports = {
    handleExtractAudio,
    handleStickerToImage,
    handleTiktokEdit,
    handleTiktokSearch,
    handleLinkDownload,
    handleSticker,
    handleMusicSearch,
    handleSearchSelection,
    isPendingSearchActive
};
