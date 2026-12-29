/**
 * 🎲 بحث تيك توك: يرجّع فيديو واحد عشوائي من النتائج
 * نفس طريقة البحث اللي في ملف تيك توك المرفوع (تيك توك المباشر + محركات البحث)،
 * مع سجل يمنع تكرار نفس الفيديو لنفس الكلمة.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const MAX_MB = 50;
const YTDLP_PATH = process.env.YTDLP_PATH || 'yt-dlp';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const HIST_FILE = path.join(__dirname, '..', 'data', 'tiktok-random-history.json');
const VIDEO_RE = /tiktok\.com\/(@[\w.\-]+)\/video\/(\d{8,25})/g;

// ── السجل (عشان ما يتكرر نفس الفيديو) ──
let hist = null;
function loadHist() {
    if (hist) return hist;
    try { hist = JSON.parse(fs.readFileSync(HIST_FILE, 'utf8')); } catch { hist = {}; }
    return hist;
}
function saveHist() {
    try {
        fs.mkdirSync(path.dirname(HIST_FILE), { recursive: true });
        fs.writeFileSync(HIST_FILE, JSON.stringify(hist));
    } catch { /* ignore */ }
}

// ── استخلاص روابط الفيديوهات من أي نص/HTML ──
function extract(html, out) {
    const text = html.replace(/\\u002F/gi, '/').replace(/\\\//g, '/').replace(/%2F/gi, '/').replace(/%40/g, '@');
    for (const m of text.matchAll(VIDEO_RE)) {
        if (!out.has(m[2])) out.set(m[2], { id: m[2], user: m[1], url: `https://www.tiktok.com/${m[1]}/video/${m[2]}` });
    }
}

async function getHtml(url, diag, label) {
    try {
        const res = await fetch(url, {
            headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1; SOCS=CAI' },
            signal: AbortSignal.timeout(15000),
        });
        const html = await res.text();
        if (!res.ok) diag.notes.push(`${label}: HTTP ${res.status}`);
        return html;
    } catch (e) {
        diag.notes.push(`${label}: ${e.message}`);
        return '';
    }
}

// تيك توك المباشر (ممكن يرجّع فاضي إذا حجب البحث بدون تسجيل دخول)
async function tiktokDirect(q, diag, found) {
    try {
        const page = await fetch('https://www.tiktok.com/search/video?' + new URLSearchParams({ q }), {
            headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
            signal: AbortSignal.timeout(15000),
        });
        const cookies = (page.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]);
        extract(await page.text(), found);
        const msToken = cookies.find((c) => c.startsWith('msToken='))?.slice(8) || '';
        const params = new URLSearchParams({
            aid: '1988', app_language: 'en', app_name: 'tiktok_web', browser_language: 'en-US', browser_name: 'Mozilla',
            browser_online: 'true', browser_platform: 'Win32', channel: 'tiktok_web', cookie_enabled: 'true',
            device_platform: 'web_pc', from_page: 'search', keyword: q, offset: '0', count: '30',
            search_source: 'normal_search',
            ...(msToken ? { msToken } : {}),
        });
        const res = await fetch('https://www.tiktok.com/api/search/item/full/?' + params, {
            headers: { 'User-Agent': UA, Referer: 'https://www.tiktok.com/', Cookie: cookies.join('; ') },
            signal: AbortSignal.timeout(15000),
        });
        let json = {};
        try { json = JSON.parse(await res.text()); } catch { /* ignore */ }
        for (const it of json.item_list || json.data || []) {
            const item = it.item || it;
            const id = item.id, user = item.author?.uniqueId || item.author?.unique_id;
            if (id && user && !found.has(id)) found.set(id, { id, user: '@' + user, url: `https://www.tiktok.com/@${user}/video/${id}` });
        }
    } catch (e) {
        diag.notes.push('tiktok-direct: ' + e.message);
    }
}

// كل النتائج الممكنة لكلمة البحث (تيك توك + محركات البحث)
async function searchCandidates(q, diag, want = 30) {
    const found = new Map();
    await tiktokDirect(q, diag, found);
    if (found.size >= want) return [...found.values()];
    const queries = [`site:tiktok.com ${q}`, `${q} tiktok video`];
    for (const sq of queries) {
        const enc = encodeURIComponent(sq);
        for (const [label, url] of [
            ['bing', `https://www.bing.com/search?q=${enc}&count=50`],
            ['google', `https://www.google.com/search?q=${enc}&num=50&hl=en`],
            ['ddg', `https://html.duckduckgo.com/html/?q=${enc}`],
        ]) {
            extract(await getHtml(url, diag, label), found);
            if (found.size >= want) return [...found.values()];
        }
    }
    return [...found.values()];
}

// ── تحميل فيديو واحد بـ yt-dlp ──
const CANDIDATES = [[YTDLP_PATH], ['yt-dlp'], ['python3', '-m', 'yt_dlp'], ['python', '-m', 'yt_dlp']];
function run(cmd, args, timeout) {
    return new Promise((resolve) =>
        execFile(cmd, args, { timeout, maxBuffer: 20 * 1024 * 1024 }, (err, stdout, stderr) =>
            resolve({ err, stdout: String(stdout || ''), stderr: String(stderr || '') })
        )
    );
}
async function ytdlp(args, timeout) {
    let last = { missing: true, stderr: '' };
    for (const [cmd, ...pre] of CANDIDATES) {
        const r = await run(cmd, [...pre, ...args], timeout);
        if (r.err?.code === 'ENOENT' || /No module named/.test(r.stderr)) { last = { missing: true, ...r }; continue; }
        return r;
    }
    return last;
}
async function downloadVideo(v, dir) {
    const base = path.join(dir, v.id);
    const info = base + '.txt';
    const r = await ytdlp([
        '--no-playlist', '--no-warnings', '-f', 'b[ext=mp4]/b',
        '--max-filesize', `${MAX_MB}M`, '--print-to-file', '%(title)s', info,
        '-o', base + '.%(ext)s', v.url,
    ], 90000);
    if (r.missing) return { missing: true };
    const f = fs.readdirSync(dir).find((x) => x.startsWith(v.id + '.') && !x.endsWith('.txt') && !x.endsWith('.part'));
    if (!f) return { error: (r.stderr.trim().split('\n').pop() || '').slice(0, 160) };
    const title = fs.existsSync(info) ? fs.readFileSync(info, 'utf8').trim() : '';
    return { file: path.join(dir, f), title, url: v.url, user: v.user };
}

/**
 * يبحث ويختار فيديو واحد عشوائي (ما تكرر من السجل)، وينزّله.
 * يرجّع: { file, title, url, user } أو { error } أو { missing: true } (yt-dlp مو مثبت)
 * ملاحظة: الملف مؤقت، والمستدعي لازم يحذفه بعد الإرسال (fs.rmSync(file)).
 */
async function findRandomTiktok(q, { attempts = 3 } = {}) {
    const diag = { notes: [] };
    const H = loadHist();
    const key = q.toLowerCase().replace(/\s+/g, ' ').trim();
    const used = new Set(H[key] || []);

    let pool = (await searchCandidates(q, diag, 30)).filter((v) => !used.has(v.id));
    if (!pool.length) {
        // كل النتائج استعملت قبل: نبدأ السجل من جديد
        H[key] = [];
        pool = await searchCandidates(q, diag, 30);
    }
    if (!pool.length) return { error: 'ما لقيت فيديوهات', notes: diag.notes };

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt1-'));
    try {
        // نجرب عشوائي، وإذا فشل التحميل نجرب غيره (لحد عدد المحاولات)
        const tried = new Set();
        for (let i = 0; i < attempts && tried.size < pool.length; i++) {
            const remaining = pool.filter((v) => !tried.has(v.id));
            const v = remaining[Math.floor(Math.random() * remaining.length)];
            tried.add(v.id);
            const r = await downloadVideo(v, dir);
            if (r.missing) return { missing: true };
            (H[key] ||= []).push(v.id);
            if (r.file) {
                H[key] = H[key].slice(-300);
                saveHist();
                return { file: r.file, title: r.title, url: r.url, user: r.user };
            }
        }
        saveHist();
        return { error: 'تعذر تحميل الفيديوهات، جرّب كلمة ثانية' };
    } finally {
        // الملف المختار ينحذف بعد الإرسال من المستدعي، والباقي ينحذف هنا
        // (مجلد dir يبقى لو فيه ملف مختار)
    }
}

module.exports = { findRandomTiktok, searchCandidates };
