/**
 * 🔥 نظام التفاعل: سلسلة دخول يومي، تحديات أسبوعية، صدارة أسبوعية، وأحداث أسبوعية.
 * ما يعتمد على shopDb (عشان ما يصير تكرار require). الدفع يتم عبر setPayer() من main.js.
 * كل المكافآت محدودة وواضحة، ولا فيه صناديق عشوائية ولا عدادات ضغط.
 */
const fs = require('fs');
const path = require('path');

const DATA_PATH = path.join(__dirname, '../data/engagementData.json');
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

// ============================================================
// الإعدادات
// ============================================================
const STREAK_STEP = 50;          // مكافأة اليوم = عدد الأيام × 50
const STREAK_CAP = 500;          // أقصى مكافأة يومية
const STREAK_WEEK_BONUS = 1000;  // كل 7 أيام
const LEADER_REWARDS = [100000, 50000, 25000];

const CHALLENGES = [
    { id: 'ship', name: 'اشحن منتجات من المصنع', metric: 'shipped', target: 60, reward: 1500 },
    { id: 'make', name: 'عبّي منتجات في المصنع', metric: 'made', target: 40, reward: 1200 },
    { id: 'wins', name: 'اكسب ألعاب', metric: 'wins', target: 5, reward: 1000 },
    { id: 'days', name: 'ادخل البوت أيام هالأسبوع', metric: 'active', target: 5, reward: 800 },
];
const EVENTS = [
    { kind: 'ship', name: '🚚 أسبوع الشحن', mult: 1.1, desc: 'بيع المصنع +10%' },
    { kind: 'games', name: '🎮 أسبوع الألعاب', mult: 1.5, desc: 'نقاط الألعاب +50%' },
    { kind: 'none', name: '📅 أسبوع عادي', mult: 1, desc: 'بدون حدث' },
];

// ============================================================
// التخزين
// ============================================================
let _data = null, _timer = null;
function load() {
    if (_data) return _data;
    try {
        _data = fs.existsSync(DATA_PATH) ? JSON.parse(fs.readFileSync(DATA_PATH, 'utf8')) : {};
    } catch (e) {
        console.error('[ENGAGE] ⚠️ الملف تالف، نبدأ من جديد:', e.message);
        _data = {};
    }
    _data.users ||= {};
    _data.scores ||= {};      // week -> { jid: score }
    _data.paidWeek = _data.paidWeek ?? -1;
    return _data;
}
function save() {
    if (_timer) return;
    _timer = setTimeout(() => { _timer = null; flushPendingSave(); }, 300);
}
function flushPendingSave() {
    if (_timer) { clearTimeout(_timer); _timer = null; }
    if (!_data) return;
    try {
        fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
        const tmp = `${DATA_PATH}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(_data));
        fs.renameSync(tmp, DATA_PATH);
    } catch (e) { console.error('[ENGAGE] فشل الحفظ:', e.message); }
}

let _payer = null;
function setPayer(fn) { _payer = fn; }
function pay(jid, amount) {
    if (!_payer || amount <= 0) return;
    try { _payer(jid, amount); } catch (e) { console.error('[ENGAGE] فشل الدفع:', e.message); }
}

// ============================================================
// الوقت
// ============================================================
function dayIndex(now) { return Math.floor((now + 3 * HOUR) / DAY); }
function weekIndex(now) { return Math.floor(dayIndex(now) / 7); }
function currentChallenge(now) { return CHALLENGES[weekIndex(now) % CHALLENGES.length]; }
function currentEvent(now) { return EVENTS[weekIndex(now) % EVENTS.length]; }
function eventMult(kind, now = Date.now()) {
    const e = currentEvent(now);
    return e.kind === kind ? e.mult : 1;
}

function userOf(jid) {
    const d = load();
    d.users[jid] ||= { streak: { last: -9, count: 0, freezeWeek: -1 }, week: -1, progress: {}, claimed: false };
    return d.users[jid];
}
function rollWeek(u, now) {
    const w = weekIndex(now);
    if (u.week !== w) { u.week = w; u.progress = {}; u.claimed = false; }
}

// ============================================================
// الدخول اليومي: يُستدعى من main.js مع كل رسالة من مسجّل
// ============================================================
function onDailyActivity(jid, registered, now = Date.now()) {
    if (!registered) return null;
    const u = userOf(jid);
    rollWeek(u, now);
    const day = dayIndex(now);
    if (u.streak.last === day) return null;      // دخل اليوم أصلاً

    const s = u.streak;
    const w = weekIndex(now);
    let freezeUsed = false;
    if (s.last === day - 1) s.count += 1;
    else if (s.last === day - 2 && s.freezeWeek !== w) { s.count += 1; s.freezeWeek = w; freezeUsed = true; }
    else s.count = 1;
    s.last = day;

    let reward = Math.min(STREAK_CAP, STREAK_STEP * s.count);
    const weekBonus = s.count % 7 === 0;
    if (weekBonus) reward += STREAK_WEEK_BONUS;
    pay(jid, reward);
    bump(jid, 'active', 1, now);
    save();

    const lines = [`🔥 سلسلة الدخول: *${s.count}* يوم — +${reward} نقطة`];
    if (freezeUsed) lines.push('🧊 فاتك يوم، واستخدمنا تجميد السلسلة الأسبوعي');
    if (weekBonus) lines.push(`🎉 مكافأة ${s.count} يوم: +${STREAK_WEEK_BONUS}`);
    return lines.join('\n');
}

// ============================================================
// التحديات والنقاط الأسبوعية
// ============================================================
function bump(jid, metric, n, now = Date.now()) {
    if (!n) return;
    const u = userOf(jid);
    rollWeek(u, now);
    u.progress[metric] = (u.progress[metric] || 0) + n;
    save();
}
function addScore(jid, pts, now = Date.now()) {
    if (!(pts > 0)) return;
    const d = load();
    const w = String(weekIndex(now));
    d.scores[w] ||= {};
    d.scores[w][jid] = (d.scores[w][jid] || 0) + Math.round(pts);
    save();
}

function bar(p, t) {
    const f = Math.max(0, Math.min(10, Math.round(Math.min(1, p / t) * 10)));
    return '█'.repeat(f) + '░'.repeat(10 - f);
}

// ── مكافأة الصدارة للأسبوع اللي خلص (مرة وحدة) ──
function settleLeaderboard(now) {
    const d = load();
    const prev = weekIndex(now) - 1;
    if (d.paidWeek >= prev) return [];
    const board = Object.entries(d.scores[String(prev)] || {}).sort((a, b) => b[1] - a[1]).slice(0, LEADER_REWARDS.length);
    const paid = [];
    board.forEach(([jid, score], i) => { pay(jid, LEADER_REWARDS[i]); paid.push({ jid, score, reward: LEADER_REWARDS[i], rank: i + 1 }); });
    d.paidWeek = prev;
    save();
    return paid;
}

// ============================================================
// الأوامر: .تقدم | .استلم | .صدارة | .حدث
// ============================================================
function statusText(jid, now) {
    const u = userOf(jid);
    rollWeek(u, now);
    const ch = currentChallenge(now);
    const p = u.progress[ch.metric] || 0;
    const done = p >= ch.target;
    const ev = currentEvent(now);
    const s = u.streak;
    const streakLive = s.last === dayIndex(now) || s.last === dayIndex(now) - 1;
    return `📊 *تقدمك*

🔥 السلسلة: *${streakLive ? s.count : 0}* يوم ${streakLive ? '' : '(ادخل اليوم عشان تبدأ)'}
   مكافأة اليوم الجاي: +${Math.min(STREAK_CAP, STREAK_STEP * (streakLive ? s.count + 1 : 1))}

🎯 *التحدي الأسبوعي:* ${ch.name}
   ${bar(p, ch.target)} ${Math.min(p, ch.target)}/${ch.target}
   ${done ? (u.claimed ? '✅ استلمت المكافأة' : `🎁 جاهز للاستلام: *.استلم* (+${ch.reward})`) : `💪 باقي ${ch.target - p}`}

${ev.name}: ${ev.desc}
🏆 *.صدارة* لترتيب الأسبوع`;
}

function claimText(jid, now) {
    const u = userOf(jid);
    rollWeek(u, now);
    const ch = currentChallenge(now);
    const p = u.progress[ch.metric] || 0;
    if (p < ch.target) return `⏳ ما خلصت التحدي بعد (${Math.min(p, ch.target)}/${ch.target})`;
    if (u.claimed) return '✅ استلمت مكافأة هالأسبوع أصلاً';
    u.claimed = true;
    pay(jid, ch.reward);
    save();
    return `🎁 استلمت مكافأة التحدي: *+${ch.reward}* نقطة`;
}

function leaderText(now) {
    const paid = settleLeaderboard(now);
    const d = load();
    const board = Object.entries(d.scores[String(weekIndex(now))] || {}).sort((a, b) => b[1] - a[1]).slice(0, 10);
    const medals = ['🥇', '🥈', '🥉'];
    const lines = board.length
        ? board.map(([jid, sc], i) => `${medals[i] || `${i + 1}.`} @${jid.split('@')[0]} — ${sc}`)
        : ['ما فيه نقاط هالأسبوع بعد'];
    let out = `🏆 *صدارة الأسبوع*\n\n${lines.join('\n')}\n\n🎁 الثلاثة الأوائل يأخذون ${LEADER_REWARDS.join(' / ')} نقطة نهاية الأسبوع`;
    if (paid.length) {
        out += `\n\n🎉 *مكافآت الأسبوع الماضي:*\n${paid.map(p => `${medals[p.rank - 1]} @${p.jid.split('@')[0]} +${p.reward}`).join('\n')}`;
    }
    return { text: out, mentions: board.map(([j]) => j).concat(paid.map(p => p.jid)) };
}

function eventText(now) {
    const e = currentEvent(now);
    const c = currentChallenge(now);
    return `${e.name}\n✨ ${e.desc}\n\n🎯 تحدي الأسبوع: ${c.name} — مكافأته ${c.reward}\n⏳ يتغير الأسبوع الجاي`;
}

async function handleEngagementCommand(sock, chatId, senderJid, rawText, message, now = Date.now()) {
    const { safeSend } = require('./safeSend');
    const reply = (text, extra = {}) => safeSend(sock, chatId, { text, ...extra }, { quoted: message });
    const t = rawText.trim();
    if (t === '.تقدم') return reply(statusText(senderJid, now));
    if (t === '.استلم') return reply(claimText(senderJid, now));
    if (t === '.صدارة') { const r = leaderText(now); return reply(r.text, { mentions: r.mentions }); }
    if (t === '.حدث') return reply(eventText(now));
}

module.exports = {
    onDailyActivity, bump, addScore, eventMult, setPayer, flushPendingSave,
    handleEngagementCommand, _internals: { statusText, claimText, leaderText, currentChallenge, currentEvent, CHALLENGES, EVENTS, settleLeaderboard },
};
