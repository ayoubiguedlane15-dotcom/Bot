/**
 * 🏰 مملكة مصغرة داخل متجر النقاط — بناء، جيش، وحروب بين الأعضاء
 * نفس فلسفة المزرعة: الإنتاج يعتمد على الوقت، والتطوير والتدريب والسوق
 * كلها تُحسب من نقاط المتجر + موارد المملكة. الحروب بين الأعضاء المسجلين.
 *
 * الأوامر (كلها تبدأ بـ .مملكة):
 *   (بدون شي)  حالة المملكة        مباني   قائمة المباني والتطوير
 *   جمع        جمع الإنتاج         تطوير <مبنى>
 *   ابطال ...   الأبطال الأربعة (توظيف/تطوير/علاج) — يعززون الهجوم والدفاع ودمهم ينقص بالمعارك
 *   تحالف ...   نظام التحالفات (انشاء/دعوة/قبول/تبرع/تطوير/مهام/غارة)
 *   زعيم [هجوم]   حالة الزعيم / الضرب (يظهر بالقروبات كل بضع ساعات)
 *   جيش        الجيش وطابور التدريب  وحدات  كتالوج الوحدات
 *   تطوير جنود [وحدة]  ترقية الوحدات (+8% هجوم/دفاع لكل مستوى)
 *   تدريب <وحدة> <عدد>             هجوم @شخص (أو رد على رسالته)
 *   عرض @شخص   استطلاع مملكة       ترتيب   صدارة القروب
 *   سجل        آخر المعارك         اسم <الاسم>
 *   سوق | بيع <مورد> <عدد> | شراء <مورد> <عدد>
 *   مهام [استلام]                  قايض @شخص <مورد> <كمية> مقابل <مورد> <كمية> | قبول
 */
const fs = require('fs');
const path = require('path');
const { atomicWriteFileSync, atomicWriteFile } = require('../lib/atomicWrite');
const {
    isRegistered, getUser, getUserCoins, addCoins, removeCoins, normalizeShopJid, isShopEnabled
} = require('../lib/shopDb');
const { jidMatches, isOwner } = require('../lib/db');
const { safeSend } = require('../lib/safeSend');

const DATA_PATH = path.join(__dirname, '../data/kingdomData.json');
let _data = null;
let _saveTimer = null;
let _pending = null;

// ============================================================
// إعدادات (عدّلها بحرية لضبط توازن اللعبة)
// ============================================================
const MIN = 60_000;
const HOUR = 60 * MIN;
const MAX_LEVEL = 8;   // أقصى مستوى للمباني (القلعة 6-8 تفتح مستويات وجنود جدد)
const ATTACK_COOLDOWN   = 7.5 * MIN;   // الفاصل بين هجوم وهجوم
const PEACE_AFTER_RAID  = 60 * MIN;   // حماية الضحية بعد ما ينهزم
const NEWBIE_PEACE      = 30 * MIN;   // حماية المملكة الجديدة
const LOOT_COIN_PCT     = 0.10;       // (للغارات الجماعية) نسبة نقاط الضحية اللي تنسرق
const LOOT_COIN_CAP     = 4000;       // (للغارات الجماعية) أساس سقف الغنيمة
const LOOT_MIN          = 100;        // غنيمة الهجوم الفردي: أقل نقاط تنسرق عند الفوز
const LOOT_MAX          = 5000;       // أكثر نقاط تنسرق عند الفوز (عشوائي بينهم)
const LOOT_RES_PCT      = 0.15;       // نسبة موارد الضحية اللي تنسرق
const WIN_TROPHIES      = 25;
const LOSE_TROPHIES     = 15;
const GARRISON_PER_CASTLE = 40;       // حرس القلعة (دفاع أساسي لكل مستوى)
const MAX_QUEUE         = 5;          // أقصى دفعات تدريب بنفس الوقت
const UNIT_MAX_LEVEL    = 8;          // أقصى مستوى لتطوير الوحدة
const UNIT_LEVEL_BONUS  = 0.08;       // زيادة الهجوم والدفاع لكل مستوى (8%)
const UPGRADE_COST_MULT = 3;          // مضاعف تكلفة تطوير المباني والجنود (نقاط + موارد)
const TRAIN_COST_MULT   = 2;          // مضاعف تكلفة تدريب الجنود (نقاط + موارد)

// ============================================================
// الموارد
// ============================================================
const RES = {
    'خشب':  { emoji: '🪵', sell: 12, buy: 25 },
    'حجر':  { emoji: '🪨', sell: 18, buy: 36 },
    'حديد': { emoji: '⛓️', sell: 36, buy: 72 },
    'طعام': { emoji: '🍖', sell: 8,  buy: 16 },
};

// ============================================================
// المباني — rate = إنتاج بالساعة لكل مستوى
// ============================================================
const BUILDINGS = {
    castle:    { name: 'القلعة',   emoji: '🏰', coins: 3000, mats: { 'خشب': 30, 'حجر': 30 } },
    sawmill:   { name: 'المنشرة',  emoji: '🪓', coins: 1500, mats: { 'خشب': 20, 'حجر': 10 }, res: 'خشب',  rate: 24 },
    quarry:    { name: 'المحجر',   emoji: '⛏️', coins: 1500, mats: { 'خشب': 20, 'حجر': 10 }, res: 'حجر',  rate: 16 },
    mine:      { name: 'المنجم',   emoji: '⚒️', coins: 2500, mats: { 'خشب': 30, 'حجر': 20 }, res: 'حديد', rate: 8  },
    farm:      { name: 'المزارع',  emoji: '🌾', coins: 1200, mats: { 'خشب': 20, 'حجر': 5 },  res: 'طعام', rate: 30 },
    barracks:  { name: 'الثكنات',  emoji: '⚔️', coins: 2500, mats: { 'خشب': 30, 'حجر': 30, 'حديد': 10 } },
    walls:     { name: 'الأسوار',  emoji: '🛡️', coins: 2500, mats: { 'حجر': 50, 'حديد': 10 } },
    warehouse: { name: 'المستودع', emoji: '📦', coins: 1500, mats: { 'خشب': 30, 'حجر': 20 } },
};
const PRODUCERS = ['sawmill', 'quarry', 'mine', 'farm'];
// مضاعف النقاط يكبر بقوة، ومضاعف الخامات أهدأ — عشان خامات الترقية ما تتعدى سعة المستودع (وإلا الترقية مستحيلة)
const UPGRADE_MULT = { 2: 1, 3: 2.5, 4: 5, 5: 9, 6: 13, 7: 20, 8: 30 };
const MAT_MULT     = { 2: 1, 3: 2.5, 4: 5, 5: 9, 6: 11, 7: 13, 8: 16 };
const UPGRADE_COIN_CAP = 600000;   // سقف نقاط ترقية واحدة (أقل من سقف رصيد المتجر)
const HEAL_CAP   = 0.30;           // أقصى تقليل للخسائر من المعالجين
const PIERCE_CAP = 0.35;           // أقصى اختراق للدفاع من السحرة

const BUILDING_ALIASES = {
    castle:    ['قلعة', 'القلعة', 'قصر'],
    sawmill:   ['منشرة', 'المنشرة', 'خشب'],
    quarry:    ['محجر', 'المحجر', 'حجر'],
    mine:      ['منجم', 'المنجم', 'حديد'],
    farm:      ['مزارع', 'المزارع', 'مزرعة', 'طعام'],
    barracks:  ['ثكنات', 'الثكنات', 'ثكنة', 'معسكر'],
    walls:     ['اسوار', 'الاسوار', 'سور', 'السور', 'أسوار', 'الأسوار'],
    warehouse: ['مستودع', 'المستودع', 'مخزن', 'المخزن'],
};

// ============================================================
// الوحدات — time = ثواني تدريب لكل جندي
// ============================================================
const UNITS = {
    'مشاة':     { emoji: '🗡️', atk: 10, def: 12, castle: 1, time: 12, carry: 50,  cost: { coins: 200,  'طعام': 5, 'حديد': 1 } },
    'رماة':     { emoji: '🏹', atk: 18, def: 7,  castle: 2, time: 18, carry: 30,  cost: { coins: 350,  'خشب': 3, 'طعام': 5 } },
    'فرسان':    { emoji: '🐎', atk: 30, def: 16, castle: 3, time: 30, carry: 120, cost: { coins: 700,  'حديد': 4, 'طعام': 10 } },
    'منجنيق':   { emoji: '💣', atk: 45, def: 3,  castle: 4, time: 45, carry: 20,  cost: { coins: 1100, 'خشب': 8, 'حجر': 6, 'حديد': 4 }, siegePower: 1 },
    'حرس ملكي': { emoji: '👑', atk: 50, def: 55, castle: 5, time: 60, carry: 80,  cost: { coins: 2200, 'حديد': 10, 'طعام': 20 } },
    // ── وحدات القلعة العليا (6-8) بخصائص خاصة ──
    'المعالجون': { emoji: '🩺', atk: 5,   def: 18, castle: 6, time: 40, carry: 10,  cost: { coins: 900,  'طعام': 15, 'خشب': 10 }, heal: 0.005 },
    'السحرة':    { emoji: '🔮', atk: 85,  def: 14, castle: 7, time: 55, carry: 40,  cost: { coins: 1400, 'حديد': 8, 'خشب': 6, 'طعام': 10 }, pierce: 0.002 },
    'فارس التنين': { emoji: '🐲', atk: 140, def: 70, castle: 8, time: 90, carry: 150, cost: { coins: 3000, 'حديد': 25, 'حجر': 10, 'طعام': 30 }, siegePower: 2, bossMult: 1.5 },
};

for (const u of Object.values(UNITS)) {
    for (const key of Object.keys(u.cost)) u.cost[key] = Math.round(u.cost[key] * TRAIN_COST_MULT);
}

// ============================================================
// المهام اليومية
// ============================================================
const MISSIONS = [
    { id: 'collect', label: 'اجمع إنتاج المملكة 3 مرات', need: 3,  reward: { coins: 600 } },
    { id: 'train',   label: 'درّب 15 جندي',               need: 15, reward: { coins: 1000, 'حديد': 5 } },
    { id: 'attack',  label: 'هاجم مملكة وحدة',            need: 1,  reward: { coins: 1200 } },
    { id: 'win',     label: 'انتصر بمعركة',               need: 1,  reward: { coins: 2000, 'حديد': 10 } },
    { id: 'boss',    label: 'اضرب زعيم',                  need: 1,  reward: { coins: 1500 } },
];

// ============================================================
// مطابقة أسماء ذكية (نفس فكرة المزرعة: ة/ه وأ/إ/آ)
// ============================================================
function normalizeAr(s) {
    return String(s || '')
        .trim()
        .replace(/[\u064B-\u0652]/g, '')
        .replace(/[أإآ]/g, 'ا')
        .replace(/ى/g, 'ي')
        .replace(/ه/g, 'ة')
        .replace(/\s+/g, ' ')
        .toLowerCase();
}
function buildResolver(obj) {
    const map = new Map();
    for (const key of Object.keys(obj)) map.set(normalizeAr(key), key);
    return (input) => {
        if (!input) return null;
        if (obj[input]) return input;
        return map.get(normalizeAr(input)) || null;
    };
}
const resolveRes  = buildResolver(RES);
const resolveUnit = buildResolver(UNITS);
const _buildingMap = new Map();
for (const [key, aliases] of Object.entries(BUILDING_ALIASES)) {
    for (const a of aliases) _buildingMap.set(normalizeAr(a), key);
    _buildingMap.set(key, key);
}
function resolveBuilding(input) {
    if (!input) return null;
    return _buildingMap.get(normalizeAr(input)) || null;
}

// ============================================================
// قاعدة البيانات (نفس نمط المزرعة: حفظ atomic + حماية الملف التالف)
// ============================================================
function load() {
    if (_data) return _data;
    try {
        if (!fs.existsSync(DATA_PATH)) {
            _data = { kingdoms: {}, offers: {}, groups: {}, alliances: {}, allianceInvites: {} };
            fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
            atomicWriteFileSync(DATA_PATH, JSON.stringify(_data));
        } else {
            _data = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
            if (!_data.kingdoms) _data.kingdoms = {};
            if (!_data.offers) _data.offers = {};
            if (!_data.groups) _data.groups = {};
            if (!_data.alliances) _data.alliances = {};
            if (!_data.allianceInvites) _data.allianceInvites = {};
        }
    } catch (e) {
        console.error('[KINGDOM DB] ⚠️ ملف البيانات تالف (JSON غير صالح)، جاري الاحتفاظ بنسخة منه للفحص:', e.message);
        try {
            const corruptPath = `${DATA_PATH}.corrupt.${Date.now()}`;
            fs.copyFileSync(DATA_PATH, corruptPath);
            console.error(`[KINGDOM DB] 📁 نسخة من الملف التالف محفوظة بـ: ${corruptPath}`);
        } catch (e2) {}
        _data = { kingdoms: {}, offers: {}, groups: {}, alliances: {}, allianceInvites: {} };
    }
    return _data;
}
function save() {
    _pending = load();
    // تنظيف العروض المنتهية (ما تتراكم)
    for (const [id, o] of Object.entries(_pending.offers || {})) if (o.expiresAt <= Date.now()) delete _pending.offers[id];
    if (_saveTimer) return;
    _saveTimer = setTimeout(() => {
        const d = _pending; _pending = null; _saveTimer = null;
        atomicWriteFile(DATA_PATH, JSON.stringify(d), e => e && console.error('[KINGDOM DB]', e));
    }, 300);
}
function flushPendingSave() {
    if (_saveTimer) { clearTimeout(_saveTimer); _saveTimer = null; }
    if (_pending) {
        try {
            atomicWriteFileSync(DATA_PATH, JSON.stringify(_pending));
            console.log('[KINGDOM DB] 💾 تم حفظ التغييرات المعلّقة قبل الإغلاق');
        } catch (e) {
            console.error('[KINGDOM DB] فشل الحفظ الفوري قبل الإغلاق:', e.message);
        }
        _pending = null;
    }
}
function jid(j) { return normalizeShopJid(j); }

// حذف نهائي لمملكة مستخدم (يُستخدم مع الحظر النهائي من المتجر)
function deleteKingdomData(rawJid) {
    const d = load();
    const n = jid(rawJid);
    removeFromAlliance(n); // يطلعه من تحالفه (ويورّث القيادة أو يحل التحالف لو فاضي)
    if (!d.kingdoms[n]) return false;
    delete d.kingdoms[n];
    for (const [id, o] of Object.entries(d.offers)) {
        if (o.from === n || o.to === n) delete d.offers[id];
    }
    save();
    return true;
}

// ============================================================
// المملكة
// ============================================================
function freshKingdom() {
    const now = Date.now();
    return {
        name: '',
        levels: { castle: 1, sawmill: 1, quarry: 1, mine: 1, farm: 1, barracks: 1, walls: 1, warehouse: 1 },
        res: { 'خشب': 200, 'حجر': 200, 'حديد': 50, 'طعام': 200 },
        pending: { 'خشب': 0, 'حجر': 0, 'حديد': 0, 'طعام': 0 },
        lastTick: now,
        army: {},
        unitLevels: {},
        heroes: {},
        items: {},
        effects: {},
        training: [],
        trophies: 0, wins: 0, losses: 0, defWins: 0, defLosses: 0,
        lastAttackAt: 0,
        peaceUntil: now + NEWBIE_PEACE,
        history: [],
        daily: { day: '', prog: {}, claimed: {} },
        createdAt: now,
    };
}
// سعة التخزين (أقصى كمية تحتفظ فيها من كل مورد) — لازم تكفي خامات أغلى ترقية، وإلا الترقية مستحيلة
// م1=500 | م2=800 | م3=1100 | م4=1400 | م5=1700
function warehouseCap(k) { return 200 + 300 * (k.levels.warehouse || 1); }
// أقصى إنتاج يتراكم بدون جمع (نفس الأرقام القديمة عشان ما يتغير اقتصاد الإنتاج): م1=200 ... م5=600
function pendingCap(k) { return 100 + 100 * (k.levels.warehouse || 1); }
function armyCap(k) { return 40 + 40 * (k.levels.barracks || 1); }
function armyTotal(k) { return Object.values(k.army).reduce((a, b) => a + (Number(b) || 0), 0); }
function trainingTotal(k) { return k.training.reduce((a, t) => a + t.qty, 0); }

// يحدّث الإنتاج المتراكم ويكمّل التدريب المنتهي
function tick(k) {
    const now = Date.now();
    const dt = Math.max(0, Math.min(now - (k.lastTick || now), 24 * HOUR));
    k.lastTick = now;
    const cap = pendingCap(k);
    for (const b of PRODUCERS) {
        const def = BUILDINGS[b];
        const rate = def.rate * (k.levels[b] || 1);
        k.pending[def.res] = Math.min(cap, (k.pending[def.res] || 0) + rate * prodBoostMult(k) * dt / HOUR);
    }
    // الأبطال: إحياء بعد انتهاء الوقت + تعافي طبيعي (المعالجون يسرّعونه)
    const regenRate = HERO_REGEN_HOURLY + Math.min(HERO_HEALER_REGEN_CAP, healerCount(k) * HERO_HEALER_REGEN);
    for (const [name, h] of Object.entries(k.heroes || {})) {
        if (!HEROES[name]) continue;
        const max = heroMaxHp(name, h.level);
        if (h.hp <= 0) {
            if (h.reviveAt && h.reviveAt <= now) { h.hp = Math.round(max * HERO_REVIVE_HP); h.reviveAt = 0; }
        } else {
            h.hp = Math.min(max, h.hp + max * regenRate * dt / HOUR);
        }
    }
    const rest = [];
    for (const t of k.training) {
        if (t.readyAt <= now) k.army[t.unit] = (k.army[t.unit] || 0) + t.qty;
        else rest.push(t);
    }
    k.training = rest;
}

function getKingdom(j) {
    const d = load();
    const n = jid(j);
    let created = false;
    if (!d.kingdoms[n]) {
        d.kingdoms[n] = freshKingdom();
        created = true;
        console.log(`[KINGDOM DB] 🆕 مملكة جديدة لـ ${n}`);
    }
    const k = d.kingdoms[n];
    // ترقيع الحقول الناقصة (لو أضفنا ميزات لاحقاً)
    k.levels ||= {}; k.res ||= {}; k.pending ||= {}; k.army ||= {}; k.unitLevels ||= {}; k.heroes ||= {}; k.items ||= {}; k.effects ||= {}; k.training ||= [];
    k.history ||= []; k.daily ||= { day: '', prog: {}, claimed: {} };
    for (const key of Object.keys(BUILDINGS)) if (!k.levels[key]) k.levels[key] = 1;
    for (const r of Object.keys(RES)) { if (k.res[r] == null) k.res[r] = 0; if (k.pending[r] == null) k.pending[r] = 0; }
    tick(k);
    if (created) save();
    return k;
}

// ============================================================
// Helpers
// ============================================================
function safeQty(str, max = 100_000) {
    const n = parseInt(str ?? '1', 10);
    if (!Number.isFinite(n) || n < 1) return 1;
    return Math.min(n, max);
}
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function fmtTime(ms) {
    const sec = Math.max(0, Math.ceil(ms / 1000));
    if (sec < 60) return `${sec}ث`;
    const m = Math.ceil(sec / 60);
    if (m < 60) return `${m}د`;
    return `${Math.floor(m / 60)}س ${m % 60}د`;
}
function nick(j) { return getUser(j)?.nickname || String(j).split('@')[0]; }
function targetFromMessage(message) {
    const ci = message?.message?.extendedTextMessage?.contextInfo;
    return ci?.mentionedJid?.[0] || ci?.participant || null;
}
async function requireReg(sock, chatId, sender, message) {
    if (isRegistered(sender)) return true;
    await safeSend(sock, chatId, { text: '❌ سجّل نفسك أولاً بـ *.تسجيل <لقبك>*' }, { quoted: message });
    return false;
}
async function groupParticipants(sock, chatId) {
    if (!chatId || !chatId.endsWith('@g.us')) return null;
    try {
        const meta = await sock.groupMetadata(chatId);
        return meta?.participants?.map(p => p.id) || [];
    } catch (e) { return null; }
}
function costLine(cost) {
    const parts = [];
    if (cost.coins) parts.push(`💰 ${cost.coins}`);
    for (const [r, v] of Object.entries(cost)) if (r !== 'coins' && RES[r]) parts.push(`${RES[r].emoji} ${v}`);
    return parts.join(' | ');
}
function hasMats(k, cost) {
    return Object.entries(cost).every(([r, v]) => r === 'coins' || (k.res[r] || 0) >= v);
}
function takeMats(k, cost) {
    for (const [r, v] of Object.entries(cost)) if (r !== 'coins') k.res[r] = (k.res[r] || 0) - v;
}
function scaleCost(cost, qty) {
    const out = {};
    for (const [r, v] of Object.entries(cost)) out[r] = v * qty;
    return out;
}
function upgradeCost(type, level) {
    const b = BUILDINGS[type];
    const m = UPGRADE_MULT[level];
    const mm = MAT_MULT[level];
    if (!b || !m) return null;
    const cost = { coins: Math.min(UPGRADE_COIN_CAP, Math.round(b.coins * m * UPGRADE_COST_MULT)) };
    for (const [r, v] of Object.entries(b.mats)) cost[r] = Math.round(v * mm * UPGRADE_COST_MULT);
    return cost;
}
function buildingEffect(type, level) {
    const b = BUILDINGS[type];
    if (PRODUCERS.includes(type)) return `${RES[b.res].emoji} ${b.rate * level}/ساعة`;
    if (type === 'castle')    return `يفتح وحدات + حد المباني ${level}`;
    if (type === 'barracks')  return `سعة الجيش ${40 + 40 * level}`;
    if (type === 'walls')     return `دفاع +${10 * level}%`;
    if (type === 'warehouse') return `تخزين ${200 + 300 * level} | تراكم إنتاج ${100 + 100 * level}`;
    return '';
}

// يومي
function today() { return new Date(Date.now() + 3 * HOUR).toISOString().slice(0, 10); }
function ensureDaily(k) {
    const day = today();
    if (k.daily.day !== day) k.daily = { day, prog: {}, claimed: {} };
}
function bump(k, id, n = 1) {
    ensureDaily(k);
    k.daily.prog[id] = (k.daily.prog[id] || 0) + n;
}

// ============================================================
// القوة والمعارك
// ============================================================
function unitLevel(k, u) { return (k.unitLevels && k.unitLevels[u]) || 1; }
function unitMult(k, u) { return 1 + UNIT_LEVEL_BONUS * (unitLevel(k, u) - 1); }
function unitUpgradeCost(unitKey, level) {
    const m = UPGRADE_MULT[level];
    const mm = MAT_MULT[level];
    if (!m || !UNITS[unitKey]) return null;
    const tier = Object.keys(UNITS).indexOf(unitKey) + 1;
    return {
        coins: Math.min(UPGRADE_COIN_CAP, Math.round(UNITS[unitKey].cost.coins * 4 * m * UPGRADE_COST_MULT / TRAIN_COST_MULT)),
        'حديد': Math.round(6 * mm * tier * UPGRADE_COST_MULT),
        'حجر': Math.round(10 * mm * UPGRADE_COST_MULT),
    };
}
function attackPower(k) {
    let p = 0;
    for (const [u, n] of Object.entries(k.army)) if (UNITS[u]) p += n * UNITS[u].atk * unitMult(k, u);
    return p * (1 + 0.05 * ((k.levels.castle || 1) - 1)) * (1 + heroBonus(k, 'atk')) * atkBoostMult(k);
}
function wallBonus(k, siegeCount = 0) {
    return Math.max(0, 0.10 * (k.levels.walls || 1) - 0.004 * siegeCount);
}
function defensePower(k, siegeCount = 0) {
    let p = GARRISON_PER_CASTLE * (k.levels.castle || 1);
    for (const [u, n] of Object.entries(k.army)) if (UNITS[u]) p += n * UNITS[u].def * unitMult(k, u);
    return p * (1 + wallBonus(k, siegeCount)) * (1 + heroBonus(k, 'def')) * defenseMult(k);
}
// ── خصائص الوحدات الجديدة ──
function siegePower(army) {
    let p = 0;
    for (const [u, n] of Object.entries(army || {})) p += n * (UNITS[u]?.siegePower || 0);
    return p;
}
// اختراق السحرة: يقلل دفاع العدو (يجمع عدة جيوش لو غارة جماعية)
function pierceFrac(...armies) {
    let p = 0;
    for (const a of armies) for (const [u, n] of Object.entries(a || {})) p += n * (UNITS[u]?.pierce || 0);
    return Math.min(PIERCE_CAP, p);
}
// المعالجون: يقللون خسائر جيش صاحبهم
function healFactor(k) {
    let h = 0;
    for (const [u, n] of Object.entries(k.army || {})) h += n * (UNITS[u]?.heal || 0);
    return 1 - Math.min(HEAL_CAP, h);
}
function lossK(k, frac) { return applyLoss(k.army, frac * healFactor(k)); }
function unitTraits(v) {
    const t = [];
    if (v.siegePower) t.push(`💣 يضعف الأسوار (×${v.siegePower})`);
    if (v.heal)       t.push(`🩺 يقلل خسائر جيشك ${(v.heal * 100).toFixed(1)}% لكل واحد (حد أقصى ${Math.round(HEAL_CAP * 100)}%)`);
    if (v.pierce)     t.push(`🔮 يخترق ${(v.pierce * 100).toFixed(1)}% من دفاع العدو لكل واحد (حد أقصى ${Math.round(PIERCE_CAP * 100)}%)`);
    if (v.bossMult)   t.push(`🐲 ضرر ×${v.bossMult} ضد الزعماء`);
    return t;
}

function applyLoss(army, frac) {
    const lost = {};
    for (const u of Object.keys(army)) {
        const n = army[u];
        const l = Math.min(n, Math.floor(n * frac + Math.random()));
        if (l > 0) lost[u] = l;
        army[u] = n - l;
        if (army[u] <= 0) delete army[u];
    }
    return lost;
}
function lossText(lost) {
    const parts = Object.entries(lost).map(([u, n]) => `${UNITS[u].emoji}×${n}`);
    return parts.length ? parts.join(' ') : 'ما في خسائر';
}
function pushHistory(k, entry) {
    k.history.unshift(entry);
    if (k.history.length > 10) k.history.length = 10;
}

// ============================================================
// 🦸 الأبطال — يعززون الجيش، دمهم ينقص بالمعارك، وإذا ماتوا يرجعون بعد 6 ساعات
// ============================================================
const HERO_MAX_LEVEL          = 10;
const HERO_LEVEL_CASTLE_BONUS = 2;          // أقصى مستوى للبطل = مستوى القلعة + 2 (حتى 10)
const HERO_REVIVE_MS          = 3 * HOUR;   // مدة إعادة الإحياء
const HERO_REVIVE_HP          = 0.5;        // يرجع بنص دمه
const HERO_BONUS_CAP          = 0.40;       // أقصى مجموع زيادة هجوم/دفاع من كل الأبطال (يمنع التكديس)
const HERO_MIN_EFF            = 0.40;       // فعالية البطل وهو شبه ميت (تصل 100% مع الدم الكامل)
const HERO_HP_PER_LEVEL       = 0.12;       // زيادة أقصى دم لكل مستوى
const HERO_REGEN_HOURLY       = 0.08;       // تعافي طبيعي: 8% من أقصى الدم كل ساعة
const HERO_HEALER_REGEN       = 0.001;      // كل معالج يزيد التعافي بالساعة
const HERO_HEALER_REGEN_CAP   = 0.04;
const HERO_WIN_MULT           = 0.4;        // خسارة دم البطل = خسائر الجيش × المضاعف (فوز)
const HERO_LOSE_MULT          = 1.4;        // (خسارة) — ينقص كثير
const HERO_BOSS_MULT          = 3;          // رد الزعيم يجرح البطل أكثر من الجيش
const HERO_HEAL_COST_PER_HP   = 20;         // علاج فوري: نقاط لكل نقطة دم
const HERO_UPGRADE_MULT = { 2: 1, 3: 1.6, 4: 2.4, 5: 3.4, 6: 4.8, 7: 6.5, 8: 8.8, 9: 11, 10: 14 };

// atk/def = [أساس عند م1, زيادة لكل مستوى] | fragility = حساسية للجروح | tier يحدد الخامات
const HEROES = {
    'الجنرال':  { emoji: '🎖️', castle: 2, hp: 100, fragility: 1.0,  atk: [0.03, 0.008],  def: [0.03, 0.008],
                  recruit: { coins: 12000,  'حديد': 30,  'طعام': 50 },  upgradeCoins: 3000,  tier: 1,
                  desc: 'قائد متوازن', aliases: ['جنرال'] },
    'فاليريا':  { emoji: '🔱', castle: 4, hp: 120, fragility: 1.25, atk: [0.05, 0.014],  def: [0.015, 0.004],
                  recruit: { coins: 35000,  'حديد': 80,  'طعام': 120 }, upgradeCoins: 6000,  tier: 2,
                  desc: 'مقاتلة هجومية — قوية بس هشة', aliases: [] },
    'مارشال':   { emoji: '🦅', castle: 6, hp: 150, fragility: 0.8,  atk: [0.015, 0.004], def: [0.05, 0.014],
                  recruit: { coins: 90000,  'حديد': 200, 'طعام': 300 }, upgradeCoins: 12000, tier: 3,
                  desc: 'حارس دفاعي صلب', aliases: [] },
    'الملك':    { emoji: '🤴', castle: 8, hp: 200, fragility: 0.9,  atk: [0.06, 0.012],  def: [0.06, 0.012],
                  recruit: { coins: 220000, 'حديد': 500, 'طعام': 800 }, upgradeCoins: 24000, tier: 4,
                  desc: 'القائد الأعلى — هجوم ودفاع قويين', aliases: ['ملك'] },
};
const HERO_NAMES = Object.keys(HEROES);
const _heroMap = new Map();
for (const [name, h] of Object.entries(HEROES)) {
    _heroMap.set(normalizeAr(name), name);
    for (const a of h.aliases) _heroMap.set(normalizeAr(a), name);
}
function resolveHero(input) { return input ? (_heroMap.get(normalizeAr(input)) || null) : null; }

function healerCount(k) {
    let n = 0;
    for (const [u, c] of Object.entries(k.army || {})) if (UNITS[u]?.heal) n += c;
    return n;
}
function heroMaxHp(name, level) { return Math.round(HEROES[name].hp * (1 + HERO_HP_PER_LEVEL * (level - 1))); }
function heroStat(name, kind, level) { const [b, p] = HEROES[name][kind]; return b + p * (level - 1); }
// فعالية البطل حسب دمه: ميت = 0، شبه ميت = 40%، دم كامل = 100%
function heroEff(name, h) {
    if (h.hp <= 0) return 0;
    return HERO_MIN_EFF + (1 - HERO_MIN_EFF) * Math.min(1, h.hp / heroMaxHp(name, h.level));
}
function heroBonus(k, kind) {
    let b = 0;
    for (const [name, h] of Object.entries(k.heroes || {})) {
        if (!HEROES[name]) continue;
        b += heroStat(name, kind, h.level) * heroEff(name, h);
    }
    return Math.min(HERO_BONUS_CAP, b);
}
function heroLevelCap(k) { return Math.min(HERO_MAX_LEVEL, (k.levels.castle || 1) + HERO_LEVEL_CASTLE_BONUS); }
function heroUpgradeCost(name, level) {
    const m = HERO_UPGRADE_MULT[level];
    if (!m || !HEROES[name]) return null;
    const t = HEROES[name].tier;
    return {
        coins: Math.min(UPGRADE_COIN_CAP, Math.round(HEROES[name].upgradeCoins * m)),
        'حديد': Math.round(12 * t * m),
        'طعام': Math.round(20 * t * m),
    };
}

// جرح الأبطال بعد معركة: frac = نسبة من أقصى الدم (المعالجون يخففون الجرح)
function woundHeroes(k, frac) {
    const out = [];
    const now = Date.now();
    const f = frac * healFactor(k);
    for (const [name, h] of Object.entries(k.heroes || {})) {
        if (!HEROES[name] || h.hp <= 0) continue;
        const max = heroMaxHp(name, h.level);
        const before = h.hp;
        h.hp = Math.max(0, h.hp - max * f * HEROES[name].fragility);
        if (h.hp <= 0) { h.hp = 0; h.reviveAt = now + HERO_REVIVE_MS; out.push({ name, died: true }); }
        else out.push({ name, pct: Math.max(1, Math.round((before - h.hp) / max * 100)) });
    }
    return out;
}
// خسارة الدم = خسائر الجيش × مضاعف (الخسارة تجرح أكثر بكثير من الفوز)
function heroLossFrac(armyFrac, won) {
    return armyFrac * (won ? HERO_WIN_MULT : HERO_LOSE_MULT) * (0.85 + Math.random() * 0.3);
}
function heroReport(res) {
    return res.map(r => r.died ? `☠️ ${HEROES[r.name].emoji}${r.name} سقط!` : `${HEROES[r.name].emoji}${r.name} -${r.pct}%`).join(' | ');
}
function heroStatusLine(k) {
    const owned = Object.entries(k.heroes || {}).filter(([n]) => HEROES[n]);
    if (!owned.length) return 'الأبطال: لا أحد (.مملكة ابطال)';
    const dead = owned.filter(([, h]) => h.hp <= 0).length;
    return `الأبطال: ${owned.length}/${HERO_NAMES.length} | ⚔️+${Math.round(heroBonus(k, 'atk') * 100)}% 🛡️+${Math.round(heroBonus(k, 'def') * 100)}%${dead ? ` | ☠️${dead}` : ''}`;
}

async function handleHeroCommand(sock, chatId, senderJid, args, message, k) {
    const reply = (text) => safeSend(sock, chatId, { text }, { quoted: message });
    const act = normalizeAr(args[2] || '');
    const is = (w) => act === normalizeAr(w);
    const now = Date.now();
    const bar = (name, h) => hpBar(h.hp, heroMaxHp(name, h.level));

    const line = (name) => {
        const H = HEROES[name], h = k.heroes[name];
        if (k.levels.castle < H.castle && !h) return `🔒 *${name}* — تحتاج قلعة ${H.castle}\n   ${costLine(H.recruit)}`;
        if (!h) return `${H.emoji} *${name}* — ${H.desc}\n   💰 توظيف: ${costLine(H.recruit)}`;
        const max = heroMaxHp(name, h.level);
        if (h.hp <= 0) return `☠️ *${name}* (م${h.level}) — ميت، يرجع بعد *${fmtTime(Math.max(0, h.reviveAt - now))}*`;
        const eff = heroEff(name, h);
        return `${H.emoji} *${name}* (م${h.level}) — ❤️ ${bar(name, h)} ${Math.round(h.hp)}/${max}\n   ⚔️ +${(heroStat(name, 'atk', h.level) * eff * 100).toFixed(1)}% | 🛡️ +${(heroStat(name, 'def', h.level) * eff * 100).toFixed(1)}% (فعالية ${Math.round(eff * 100)}%)`;
    };

    // ── القائمة ──
    if (!act || is('حالة') || is('قائمة')) {
        const lines = HERO_NAMES.map(line);
        await reply(
`🦸 *أبطال المملكة*
⚔️ تعزيز الهجوم: *+${Math.round(heroBonus(k, 'atk') * 100)}%* | 🛡️ الدفاع: *+${Math.round(heroBonus(k, 'def') * 100)}%* (حد أقصى ${Math.round(HERO_BONUS_CAP * 100)}%)
🩸 دمهم ينقص بالمعارك (الخسارة تجرح أكثر بكثير) — وإذا ماتوا يرجعون بعد ${HERO_REVIVE_MS / HOUR} ساعات

${lines.join('\n\n')}

📜 *.مملكة بطل توظيف <الاسم>*
⬆️ *.مملكة بطل تطوير <الاسم>*   🩹 *.مملكة بطل علاج <الاسم>*
🔍 *.مملكة بطل <الاسم>* للتفاصيل
💡 المعالجون يخففون الجروح ويسرّعون التعافي`);
        return;
    }

    // ── التوظيف ──
    if (is('توظيف') || is('استدعاء') || is('وظف')) {
        const name = resolveHero(args.slice(3).join(' '));
        if (!name) { await reply(`❌ اكتب اسم البطل: ${HERO_NAMES.join(' / ')}`); return; }
        const H = HEROES[name];
        if (k.heroes[name]) { await reply(`✅ ${H.emoji} ${name} معك أصلاً.`); return; }
        if (k.levels.castle < H.castle) { await reply(`🔒 ${name} يحتاج القلعة مستوى ${H.castle}.`); return; }
        if (getUserCoins(senderJid) < H.recruit.coins || !hasMats(k, H.recruit)) {
            await reply(`❌ توظيف ${H.emoji} ${name} يحتاج:\n${costLine(H.recruit)}`);
            return;
        }
        if (!removeCoins(senderJid, H.recruit.coins)) { await reply('❌ نقاطك ما تكفي.'); return; }
        takeMats(k, H.recruit);
        k.heroes[name] = { level: 1, hp: heroMaxHp(name, 1), reviveAt: 0 };
        save();
        await reply(`🎉 انضم ${H.emoji} *${name}* لمملكتك!\n${H.desc}\n⚔️ +${(heroStat(name, 'atk', 1) * 100).toFixed(1)}% | 🛡️ +${(heroStat(name, 'def', 1) * 100).toFixed(1)}% | ❤️ ${heroMaxHp(name, 1)}`);
        return;
    }

    // ── التطوير ──
    if (is('تطوير')) {
        const name = resolveHero(args.slice(3).join(' '));
        if (!name) { await reply(`❌ اكتب اسم البطل: ${HERO_NAMES.join(' / ')}`); return; }
        const H = HEROES[name], h = k.heroes[name];
        if (!h) { await reply(`❌ ${name} غير موظف — *.مملكة بطل توظيف ${name}*`); return; }
        if (h.level >= HERO_MAX_LEVEL) { await reply(`✅ ${H.emoji} ${name} وصل أقصى مستوى (${HERO_MAX_LEVEL}).`); return; }
        const next = h.level + 1;
        if (next > heroLevelCap(k)) {
            await reply(`🏰 مستوى البطل ما يتعدى مستوى القلعة + ${HERO_LEVEL_CASTLE_BONUS} (حالياً ${heroLevelCap(k)}) — طوّر القلعة.`);
            return;
        }
        const cost = heroUpgradeCost(name, next);
        if (getUserCoins(senderJid) < cost.coins || !hasMats(k, cost)) {
            await reply(`❌ تطوير ${H.emoji} ${name} للمستوى ${next} يحتاج:\n${costLine(cost)}`);
            return;
        }
        if (!removeCoins(senderJid, cost.coins)) { await reply('❌ نقاطك ما تكفي.'); return; }
        takeMats(k, cost);
        const oldMax = heroMaxHp(name, h.level);
        h.level = next;
        const newMax = heroMaxHp(name, next);
        if (h.hp > 0) h.hp = Math.min(newMax, h.hp + (newMax - oldMax));
        save();
        await reply(`🚀 تم تطوير ${H.emoji} *${name}* إلى المستوى *${next}*!\n⚔️ +${(heroStat(name, 'atk', next) * 100).toFixed(1)}% | 🛡️ +${(heroStat(name, 'def', next) * 100).toFixed(1)}% | ❤️ ${newMax}`);
        return;
    }

    // ── العلاج الفوري ──
    if (is('علاج') || is('عالج')) {
        const name = resolveHero(args.slice(3).join(' '));
        if (!name) { await reply(`❌ اكتب اسم البطل: ${HERO_NAMES.join(' / ')}`); return; }
        const H = HEROES[name], h = k.heroes[name];
        if (!h) { await reply(`❌ ${name} غير موظف.`); return; }
        if (h.hp <= 0) { await reply(`☠️ ${name} ميت — يرجع بعد ${fmtTime(Math.max(0, h.reviveAt - now))} (ما ينعالج الميت).`); return; }
        const max = heroMaxHp(name, h.level);
        const missing = Math.ceil(max - h.hp);
        if (missing <= 0) { await reply(`❤️ ${H.emoji} ${name} دمه كامل.`); return; }
        const cost = missing * HERO_HEAL_COST_PER_HP;
        if (!removeCoins(senderJid, cost)) { await reply(`❌ علاج ${name} يكلف *${fmtNum(cost)}* نقطة (ينقصه ${missing} دم).`); return; }
        h.hp = max;
        save();
        await reply(`🩹 تم علاج ${H.emoji} *${name}* بالكامل!\n❤️ ${max}/${max}\n💰 -${fmtNum(cost)} نقطة`);
        return;
    }

    // ── تفاصيل بطل ──
    const name = resolveHero(args.slice(2).join(' '));
    if (name) {
        const H = HEROES[name], h = k.heroes[name];
        let detail = `${line(name)}\n\n🧬 ${H.desc}\n💔 حساسية الجروح: ×${H.fragility}`;
        if (h && h.level < HERO_MAX_LEVEL) {
            const next = h.level + 1;
            detail += `\n⬆️ م${next}: ${costLine(heroUpgradeCost(name, next))}${next > heroLevelCap(k) ? `\n   🔒 يحتاج قلعة ${next - HERO_LEVEL_CASTLE_BONUS}` : ''}`;
        }
        if (h && h.hp > 0 && h.hp < heroMaxHp(name, h.level)) detail += `\n🩹 علاج فوري: ${fmtNum(Math.ceil(heroMaxHp(name, h.level) - h.hp) * HERO_HEAL_COST_PER_HP)} نقطة`;
        await reply(detail);
        return;
    }
    await reply('❌ أمر أبطال غير معروف.\nاكتب *.مملكة ابطال* لعرض القائمة.');
}

// ============================================================
// 👹 الزعماء — يظهرون بالقروبات من وقت لوقت، دمهم كبير ولازم تحالف
// ============================================================
const BOSS_DURATION        = 90 * MIN;   // مدة بقاء الزعيم
const BOSS_HIT_COOLDOWN    = 5 * MIN;   // فاصل ضربات اللاعب الواحد
const BOSS_HIT_CAP_PCT     = 0.12;       // أقصى ضرر للضربة الوحدة (% من دم الزعيم) — يمنع الحل الفردي
const BOSS_ALLIANCE_WINDOW = 10 * MIN;   // نافذة التحالف
const BOSS_MIN_N           = 3;          // أقل عدد لاعبين يُحسب لدم الزعيم
const BOSS_MAX_N           = 15;         // أكثر عدد
const BOSS_SPAWN_MIN       = 2 * HOUR;   // أقل فاصل بين زعيم وزعيم
const BOSS_SPAWN_MAX       = 4 * HOUR;   // أكثر فاصل
const BOSS_FIRST_MIN       = 15 * MIN;   // أول ظهور بعد تفعيل القروب
const BOSS_FIRST_MAX       = 1 * HOUR;
const BOSS_SPAWN_FROM      = 11;         // ساعات الظهور (بتوقيت +3)
const BOSS_SPAWN_TO        = 23;
const BOSS_KILL_REWARD     = 100000;     // نقاط تنقسم على كل من ضرب الزعيم (حسب ضرره) عند قتله
const BOSS_FLEE_REWARD_PCT = 0.1;        // مواساة لو هرب: 10% من المكافأة
const BOSS_REGEN_EVERY     = 10 * MIN;

// hp = دم لكل لاعب نشط (الدم الكلي = hp × عدد اللاعبين 3..15)
// retaliation = نسبة خسائر جيش اللاعب بعد كل ضربة | mods = مضاعف الضرر حسب الوحدة
const BOSSES = {
    dragon: {
        name: 'التنين الناري', emoji: '🐉', hp: 8000, retaliation: 0.035,
        mods: { 'رماة': 1.5, 'فرسان': 0.7 },
        loot: { 'حديد': 30, 'حجر': 30 },
        trait: '🔥 لهب: يحرق جيشك بعد كل ضربة (خسائر عالية)\n🏹 الرماة ×1.5 | 🐎 الفرسان ×0.7',
    },
    golem: {
        name: 'العملاق الحجري', emoji: '🗿', hp: 10000, retaliation: 0.02, armor: 0.7,
        mods: { 'منجنيق': 2.0 },
        loot: { 'حجر': 60, 'خشب': 30 },
        trait: '🪨 جلد حجري: كل الضرر -30%\n💣 المنجنيق ×2 يحطمه',
    },
    spider: {
        name: 'ملكة العناكب', emoji: '🕷️', hp: 7500, retaliation: 0.025, cooldownMult: 2,
        mods: { 'مشاة': 1.4 },
        loot: { 'طعام': 80, 'خشب': 40 },
        trait: '☠️ سموم: ضربتك تشل جيشك (فاصل الضربات ضعف)\n🗡️ المشاة ×1.4',
    },
    ghost: {
        name: 'الشبح الملعون', emoji: '👻', hp: 7000, retaliation: 0.015, regen: 0.03,
        mods: { 'حرس ملكي': 1.5 },
        loot: { 'حديد': 40, 'طعام': 40 },
        trait: '💀 تجدد: يستعيد 3% من دمه كل 10 دقائق — اضربوه بالتزامن!\n👑 الحرس الملكي ×1.5',
    },
    lich: {
        name: 'ملك الموتى', emoji: '💀', hp: 8500, retaliation: 0.045, lootMult: 1.5,
        mods: { 'فرسان': 1.5 },
        loot: { 'حديد': 50, 'حجر': 40 },
        trait: '🦴 جيش الموتى: خسائر قاسية بعد كل ضربة، بس غنائمه ×1.5\n🐎 الفرسان ×1.5',
    },
};
const BOSS_KEYS = Object.keys(BOSSES);

const _socks = {};            // آخر سوكت يخدم كل قروب (بالذاكرة فقط)
function rand(a, b) { return a + Math.random() * (b - a); }
function fmtNum(n) { return Math.round(n).toLocaleString('en-US'); }
function inSpawnHours() {
    const h = new Date(Date.now() + 3 * HOUR).getUTCHours();
    return h >= BOSS_SPAWN_FROM && h < BOSS_SPAWN_TO;
}
function hpBar(hp, max) {
    const f = clamp(Math.round((hp / max) * 10), 0, 10);
    return '█'.repeat(f) + '░'.repeat(10 - f);
}

function getGroup(chatId) {
    const d = load();
    if (!d.groups[chatId]) {
        d.groups[chatId] = {
            lastSeen: Date.now(),
            nextSpawnAt: Date.now() + rand(BOSS_FIRST_MIN, BOSS_FIRST_MAX),
            boss: null, lastBoss: null, savedAt: 0,
        };
    }
    return d.groups[chatId];
}
// يُستدعى من main.js مع كل رسالة قروب: يحدّث السوكت فقط (بدون كتابة ملفات)
function noteGroupSock(sock, chatId) {
    if (_data?.groups?.[chatId]) _socks[chatId] = sock;
}
// يُستدعى عند أي أمر مملكة بالقروب: يفعّل القروب للزعماء
function touchGroup(chatId, sock) {
    const g = getGroup(chatId);
    _socks[chatId] = sock;
    const now = Date.now();
    g.lastSeen = now;
    if (!g.savedAt || now - g.savedAt > 30 * MIN) { g.savedAt = now; save(); }
}

async function countActive(sock, chatId) {
    const parts = await groupParticipants(sock, chatId);
    const d = load();
    let n = 0;
    for (const [j, kk] of Object.entries(d.kingdoms)) {
        if (!isRegistered(j)) continue;
        if (parts && !parts.some(p => jidMatches(p, j))) continue;
        if (Object.values(kk.army || {}).reduce((a, b) => a + b, 0) > 0) n++;
    }
    return clamp(n, BOSS_MIN_N, BOSS_MAX_N);
}

function bossSend(chatId, sock, text) {
    const sk = sock || _socks[chatId];
    if (!sk) return Promise.resolve();
    return safeSend(sk, chatId, { text }).catch(e => console.error('[KINGDOM BOSS] فشل الإرسال:', e?.message || e));
}

async function spawnBoss(chatId, sock, forcedKey) {
    const g = getGroup(chatId);
    if (g.boss) return null;
    let key = forcedKey;
    if (!key) {
        const pool = BOSS_KEYS.filter(k2 => k2 !== g.lastBoss?.key);
        key = pool[Math.floor(Math.random() * pool.length)];
    }
    const def = BOSSES[key];
    const n = await countActive(sock, chatId);
    const maxHp = def.hp * n;
    const now = Date.now();
    g.boss = {
        key, hp: maxHp, maxHp, n, spawnedAt: now, expiresAt: now + BOSS_DURATION,
        lastRegen: now, damage: {}, hits: [], cooldowns: {}, warned: false,
    };
    save();
    await bossSend(chatId, sock,
`⚠️ *ظهر زعيم!* ${def.emoji}
*${def.name}*
❤️ الدم: *${fmtNum(maxHp)}*
⏳ يختفي بعد *${BOSS_DURATION / MIN} دقيقة*

🧬 *الخصائص:*
${def.trait}

🤝 ما أحد يقدر عليه وحده! تحالفوا واضربوه بنفس الوقت:
• 3 لاعبين خلال ${BOSS_ALLIANCE_WINDOW / MIN} دقايق = *+15%* ضرر
• 5 لاعبين أو أكثر = *+30%* ضرر

🎁 *المكافأة عند قتله:* 💰 ${fmtNum(BOSS_KILL_REWARD)} نقطة تنقسم على كل المساهمين + موارد

⚔️ *.مملكة زعيم هجوم*
📊 *.مملكة زعيم*`);
    return g.boss;
}

function applyRegen(boss, def) {
    if (!def.regen) return;
    const ticks = Math.floor((Date.now() - boss.lastRegen) / BOSS_REGEN_EVERY);
    if (ticks > 0) {
        boss.hp = Math.min(boss.maxHp, boss.hp + ticks * def.regen * boss.maxHp);
        boss.lastRegen += ticks * BOSS_REGEN_EVERY;
    }
}

// توزيع المكافآت: killed=true مكافأة كاملة، false مواساة (10%)
function payoutBoss(chatId, boss, def, killed, lastHitJid) {
    const lootMult = def.lootMult || 1;
    const pool = Math.round(BOSS_KILL_REWARD * (killed ? 1 : BOSS_FLEE_REWARD_PCT));
    // كل من ضرب الزعيم (وما زال مسجل) ياخذ نصيبه بالتناسب مع ضرره — بدون حد أدنى
    const ranked = Object.entries(boss.damage).filter(([j, dmg]) => dmg > 0 && isRegistered(j)).sort((a, b) => b[1] - a[1]);
    const total = ranked.reduce((a, [, dmg]) => a + dmg, 0) || 1;
    const rows = ranked.map(([j, dmg]) => ({ j, dmg, share: dmg / total, coins: Math.floor(pool * dmg / total) }));
    // باقي التقريب لصاحب أعلى ضرر عشان المجموع يطلع بالضبط
    if (rows.length) rows[0].coins += pool - rows.reduce((a, r) => a + r.coins, 0);
    for (const r of rows) {
        const kk = getKingdom(r.j);
        if (killed) {
            for (const [res, v] of Object.entries(def.loot)) {
                kk.res[res] = (kk.res[res] || 0) + Math.floor(v * boss.n * r.share * lootMult);
            }
            if (r.share >= 0.05) kk.trophies += 20;
        }
        if (r.coins > 0) addCoins(r.j, r.coins, chatId);
    }
    return rows;
}

function bossTop(rows, n = 5) {
    const medals = ['🥇', '🥈', '🥉'];
    return rows.slice(0, n).map((r, i) =>
        `${medals[i] || `${i + 1}.`} *${nick(r.j)}* — ${fmtNum(r.dmg)} (${Math.round(r.share * 100)}%) → 💰 +${fmtNum(r.coins)}`
    ).join('\n') || 'ما أحد شارك';
}

async function endBoss(chatId, sock, killed, lastHitJid) {
    const g = getGroup(chatId);
    const boss = g.boss;
    if (!boss) return;
    const def = BOSSES[boss.key];
    const rows = payoutBoss(chatId, boss, def, killed, lastHitJid);
    g.lastBoss = { key: boss.key, killed, at: Date.now() };
    g.boss = null;
    g.nextSpawnAt = Date.now() + rand(BOSS_SPAWN_MIN, BOSS_SPAWN_MAX);
    save();
    if (killed) {
        await bossSend(chatId, sock,
`🏆 *سقط ${def.emoji} ${def.name}!*
🗡️ الضربة القاضية: *${lastHitJid ? nick(lastHitJid) : '—'}*
━━━━━━━━━━━━
${bossTop(rows)}
━━━━━━━━━━━━
🎁 وُزّعت *${fmtNum(BOSS_KILL_REWARD)}* نقطة + ${Object.entries(def.loot).map(([r, v]) => `${RES[r].emoji}×${Math.round(v * boss.n * (def.lootMult || 1))}`).join(' ')} على كل المساهمين حسب ضررهم
🏆 +20 كأس لكل من ساهم بـ 5% أو أكثر
🤝 التحالف انتصر!`);
    } else {
        const left = Math.round((boss.hp / boss.maxHp) * 100);
        await bossSend(chatId, sock,
`💨 *هرب ${def.emoji} ${def.name}!*
كان باقي من دمه *${left}%* — ما قدرتوا عليه.
${rows.length ? `━━━━━━━━━━━━\n🩹 مواساة للمشاركين:\n${bossTop(rows)}` : ''}
⏳ انتظروا زعيم جديد وتحالفوا أسرع!`);
    }
}

// يرجع الزعيم الحالي بعد معالجة انتهاء الوقت والتجدد
async function liveBoss(chatId, sock) {
    const g = getGroup(chatId);
    if (!g.boss) return null;
    if (Date.now() >= g.boss.expiresAt) { await endBoss(chatId, sock, false); return null; }
    applyRegen(g.boss, BOSSES[g.boss.key]);
    return g.boss;
}

function allianceCount(boss) {
    const since = Date.now() - BOSS_ALLIANCE_WINDOW;
    return new Set(boss.hits.filter(h => h.t >= since).map(h => h.j)).size;
}

async function handleBossCommand(sock, chatId, senderJid, args, message, k) {
    const reply = (text) => safeSend(sock, chatId, { text }, { quoted: message });
    const me = jid(senderJid);
    if (!chatId.endsWith('@g.us')) { await reply('👹 الزعماء يظهرون بالقروبات فقط.'); return; }
    // ملاحظة: normalizeAr تحوّل ه→ة، فنقارن بالصيغة المطبّعة لكلمة هجوم
    const ATK = normalizeAr('هجوم');
    const action = normalizeAr(args[1]) === ATK ? ATK : normalizeAr(args[2] || '');
    const g = getGroup(chatId);

    // أدوات المؤسس
    if (action === 'استدعاء' || action === 'الغاء') {
        if (!isOwner(senderJid)) { await reply('❌ هذا الأمر للمؤسس فقط.'); return; }
        if (action === 'الغاء') {
            if (!g.boss) { await reply('ما فيه زعيم الحين.'); return; }
            g.boss = null; g.nextSpawnAt = Date.now() + rand(BOSS_SPAWN_MIN, BOSS_SPAWN_MAX); save();
            await reply('🗑️ تم إلغاء الزعيم بدون مكافآت.');
            return;
        }
        if (g.boss) { await reply('⚠️ فيه زعيم شغال أصلاً.'); return; }
        const idx = parseInt(args[3], 10);
        const key = idx >= 1 && idx <= BOSS_KEYS.length ? BOSS_KEYS[idx - 1] : null;
        await spawnBoss(chatId, sock, key);
        return;
    }

    const boss = await liveBoss(chatId, sock);

    // ── الهجوم على الزعيم ──
    if (action === ATK || action === 'ضرب' || action === 'اضرب') {
        if (!boss) { await reply('👹 ما فيه زعيم الحين — يظهرون كل بضع ساعات.'); return; }
        const def = BOSSES[boss.key];
        if (armyTotal(k) <= 0) { await reply('⚔️ ما عندك جنود جاهزين — درّب جيش أولاً.'); return; }
        const now = Date.now();
        const cd = boss.cooldowns[me] || 0;
        if (now < cd) { await reply(`⏳ جيشك يلتقط أنفاسه — الضربة الجاية بعد ${fmtTime(cd - now)}`); return; }

        // حساب الضرر
        let raw = 0;
        for (const [un, n] of Object.entries(k.army)) {
            if (UNITS[un]) raw += n * UNITS[un].atk * unitMult(k, un) * (def.mods[un] || 1) * (UNITS[un].bossMult || 1);
        }
        raw *= 1 + 0.05 * ((k.levels.castle || 1) - 1);
        raw *= 1 + heroBonus(k, 'atk');
        raw *= atkBoostMult(k);
        raw *= def.armor || 1;
        raw *= 0.9 + Math.random() * 0.2;
        boss.hits = boss.hits.filter(h => h.t >= now - BOSS_ALLIANCE_WINDOW);
        boss.hits.push({ j: me, t: now });
        const allies = allianceCount(boss);
        const bonus = allies >= 5 ? 0.30 : allies >= 3 ? 0.15 : 0;
        raw *= 1 + bonus;
        const cap = boss.maxHp * BOSS_HIT_CAP_PCT;
        const capped = raw > cap;
        const dmg = Math.max(1, Math.round(Math.min(raw, cap)));
        if (boss.hits.length > 60) boss.hits.splice(0, boss.hits.length - 60);

        boss.hp = Math.max(0, boss.hp - dmg);
        boss.damage[me] = (boss.damage[me] || 0) + dmg;
        boss.cooldowns[me] = now + BOSS_HIT_COOLDOWN * (def.cooldownMult || 1);
        bump(k, 'boss');
        allianceBump(findAlliance(me), 'boss');

        if (boss.hp <= 0) {
            // ضربة قاضية — الزعيم يسقط بدون رد
            save();
            await reply(`💥 ضربة قاضية على ${def.emoji} *${def.name}*! (${fmtNum(dmg)} ضرر)`);
            await endBoss(chatId, sock, true, me);
            return;
        }

        const enraged = boss.hp / boss.maxHp < 0.3;
        const frac = def.retaliation * (enraged ? 1.5 : 1) * (0.7 + Math.random() * 0.6);
        const lost = lossK(k, frac);
        const heroRes = woundHeroes(k, frac * HERO_BOSS_MULT);
        save();

        const pct = Math.max(1, Math.ceil((boss.hp / boss.maxHp) * 100));
        const mine = boss.damage[me];
        await reply(
`⚔️ *ضربت ${def.emoji} ${def.name}!*
💥 الضرر: *${fmtNum(dmg)}*${capped ? ' (سقف الضربة)' : ''}${bonus ? `\n🤝 تحالف ${allies} لاعبين: +${Math.round(bonus * 100)}%` : ''}
❤️ ${hpBar(boss.hp, boss.maxHp)} ${pct}% (${fmtNum(boss.hp)})
☠️ رد الزعيم${enraged ? ' 😡 (غاضب ×1.5)' : ''}: ${lossText(lost)}${heroRes.length ? `\n🦸 ${heroReport(heroRes)}` : ''}
📊 مساهمتك: *${fmtNum(mine)}*
⏳ ضربتك الجاية بعد ${fmtTime(BOSS_HIT_COOLDOWN * (def.cooldownMult || 1))}`);
        return;
    }

    // ── حالة الزعيم ──
    if (!boss) {
        const last = g.lastBoss ? `\n📜 آخر زعيم: ${BOSSES[g.lastBoss.key].emoji} ${BOSSES[g.lastBoss.key].name} — ${g.lastBoss.killed ? '✅ انهزم' : '💨 هرب'}` : '';
        await reply(`👹 *ما فيه زعيم الحين*\nيظهرون من وقت لوقت (بين ${BOSS_SPAWN_MIN / HOUR} و${BOSS_SPAWN_MAX / HOUR} ساعات تقريباً) — جهّزوا جيوشكم وتحالفوا! 🤝${last}`);
        return;
    }
    const def = BOSSES[boss.key];
    const total = Object.values(boss.damage).reduce((a, b) => a + b, 0) || 1;
    const rows = Object.entries(boss.damage).sort((a, b) => b[1] - a[1])
        .map(([j, dmg]) => ({ j, dmg, share: dmg / total, coins: 0 }));
    const top = rows.slice(0, 5).map((r, i) => `${['🥇', '🥈', '🥉'][i] || `${i + 1}.`} *${nick(r.j)}* — ${fmtNum(r.dmg)} (${Math.round(r.share * 100)}%)`).join('\n') || 'ما أحد ضربه بعد';
    const allies = allianceCount(boss);
    const myCd = Math.max(0, (boss.cooldowns[me] || 0) - Date.now());
    const enraged = boss.hp / boss.maxHp < 0.3;
    await reply(
`${def.emoji} *${def.name}*
❤️ ${hpBar(boss.hp, boss.maxHp)} ${Math.max(1, Math.ceil((boss.hp / boss.maxHp) * 100))}%
   ${fmtNum(boss.hp)} / ${fmtNum(boss.maxHp)}
⏳ يختفي بعد *${fmtTime(boss.expiresAt - Date.now())}*${enraged ? '\n😡 *غاضب!* رده ×1.5' : ''}

🧬 ${def.trait}

🤝 ضاربين آخر ${BOSS_ALLIANCE_WINDOW / MIN} دقايق: *${allies}* (3 = +15% | 5 = +30%)
━━━━━━━━━━━━
🏅 *أعلى المساهمين:*
${top}
━━━━━━━━━━━━
👤 مساهمتك: *${fmtNum(boss.damage[me] || 0)}* | ${myCd > 0 ? `⏳ ${fmtTime(myCd)}` : '✅ جاهز للضرب'}
⚔️ *.مملكة زعيم هجوم*`);
}

// ── المؤقت: يظهر الزعماء ويخفيهم وينبّه قبل الاختفاء ──
async function schedulerTick() {
    const d = load();
    const now = Date.now();
    for (const [chatId, g] of Object.entries(d.groups)) {
        try {
            if (now - g.lastSeen > 30 * 24 * HOUR && !g.boss) { delete d.groups[chatId]; save(); continue; }
            const sock = _socks[chatId];
            if (g.boss) {
                if (now >= g.boss.expiresAt) { await endBoss(chatId, sock, false); continue; }
                if (!g.boss.warned && g.boss.expiresAt - now <= 15 * MIN) {
                    g.boss.warned = true; save();
                    const def = BOSSES[g.boss.key];
                    applyRegen(g.boss, def);
                    await bossSend(chatId, sock,
                        `⏰ باقي *15 دقيقة* وهرب ${def.emoji} *${def.name}*!\n❤️ ${hpBar(g.boss.hp, g.boss.maxHp)} ${Math.max(1, Math.ceil((g.boss.hp / g.boss.maxHp) * 100))}%\n⚔️ *.مملكة زعيم هجوم*`);
                }
                continue;
            }
            if (now >= g.nextSpawnAt && now - g.lastSeen < 7 * 24 * HOUR && sock
                && isShopEnabled(chatId) && inSpawnHours()) {
                await spawnBoss(chatId, sock);
            }
        } catch (e) {
            console.error('[KINGDOM BOSS] خطأ بالمؤقت:', e?.message || e);
        }
    }
}
const _bossTimer = setInterval(() => { schedulerTick().catch(() => {}); }, 60 * 1000);
if (_bossTimer.unref) _bossTimer.unref();

// ============================================================
// 🤝 التحالفات — دفاع مشترك + غارات جماعية + خزنة ومهام
// ============================================================
const ALLIANCE_CREATE_COST   = 50000;                     // تكلفة التأسيس
const ALLIANCE_CAPACITY      = [3, 5, 8, 12, 15];         // سعة كل مستوى (تشمل القائد)
const ALLIANCE_MAX_LEVEL     = 5;
const ALLIANCE_UPGRADE_COST  = { 2: 60000, 3: 150000, 4: 350000, 5: 700000 }; // تُدفع من خزنة التحالف
const ALLIANCE_BONUS_PER_LVL = 0.05;                      // +5% دفاع مشترك وغارات لكل مستوى فوق الأول
const ALLY_DEFENSE_SHARE     = 0.6;                       // نسبة قوة الحليف اللي تدخل بدفاع زميله
const ALLIANCE_INVITE_TTL    = 10 * MIN;
const RAID_WINDOW            = 10 * MIN;                  // مهلة تجميع المشاركين
const RAID_COOLDOWN          = 22.5 * MIN;                  // فاصل الغارات للتحالف
const RAID_MIN_PARTICIPANTS  = 2;
const RAID_PLAYER_COIN_CAP   = LOOT_COIN_CAP * 2;
const RAID_ALLI_MEMBER_CAP   = 2000;                      // أقصى نقاط تنسرق من كل عضو بغارة على تحالف
const RAID_ALLI_COIN_PCT     = 0.05;
const RAID_ALLI_RES_PCT      = 0.08;
const ALLIANCE_NAME_MIN = 3, ALLIANCE_NAME_MAX = 20;

const ALLIANCE_MISSIONS = [
    { id: 'boss',   label: 'اضربوا الزعيم 6 مرات',          need: 6,     reward: 1500, treasury: 3000 },
    { id: 'raid',   label: 'نفّذوا غارة جماعية ناجحة',       need: 1,     reward: 3000, treasury: 5000 },
    { id: 'defend', label: 'صدّوا هجوماً على أحد أعضائكم',   need: 1,     reward: 2000, treasury: 3000 },
    { id: 'train',  label: 'درّبوا 60 جندي',                need: 60,    reward: 1500, treasury: 2000 },
    { id: 'donate', label: 'تبرعوا 10,000 نقطة للخزنة',      need: 10000, reward: 1000, treasury: 0 },
];

function findAlliance(j) {
    const n = jid(j);
    for (const al of Object.values(load().alliances)) if (al.members.includes(n)) return al;
    return null;
}
function findAllianceByName(name) {
    const q = normalizeAr(name);
    if (!q) return null;
    for (const al of Object.values(load().alliances)) if (normalizeAr(al.name) === q) return al;
    return null;
}
function allianceCap(al) { return ALLIANCE_CAPACITY[(al.level || 1) - 1]; }
function allianceBonus(al) { return ALLIANCE_BONUS_PER_LVL * ((al?.level || 1) - 1); }
function ensureAllianceDaily(al) {
    const day = today();
    if (!al.daily || al.daily.day !== day) al.daily = { day, prog: {}, claimed: {} };
}
function allianceBump(al, id, n = 1) {
    if (!al) return;
    ensureAllianceDaily(al);
    al.daily.prog[id] = (al.daily.prog[id] || 0) + n;
}

// يطلع عضو من تحالفه: لو كان القائد تنتقل القيادة لصاحب أعلى كؤوس، ولو آخر عضو يُحل التحالف
function removeFromAlliance(j) {
    const d = load();
    const n = jid(j);
    for (const [id, inv] of Object.entries(d.allianceInvites)) if (inv.to === n || inv.from === n) delete d.allianceInvites[id];
    const al = findAlliance(n);
    if (!al) return null;
    al.members = al.members.filter(m => m !== n);
    if (al.raid) al.raid.participants = al.raid.participants.filter(m => m !== n);
    const result = { alliance: al, disbanded: false, newLeader: null };
    if (!al.members.length) {
        delete d.alliances[al.id];
        result.disbanded = true;
    } else if (al.leader === n) {
        const best = al.members.map(m => ({ m, t: d.kingdoms[m]?.trophies || 0 })).sort((a, b) => b.t - a.t)[0].m;
        al.leader = best;
        result.newLeader = best;
    }
    save();
    return result;
}

// تجهيز جبهة الدفاع: الهدف + حلفاؤه (أو كل التحالف لو الغارة على تحالف كامل)
function defenseSetup(tn, tAl, siege, wholeAlliance) {
    const units = [];
    if (wholeAlliance) {
        for (const m of tAl.members) units.push({ j: m, k: getKingdom(m), share: 1 });
    } else {
        units.push({ j: tn, k: getKingdom(tn), share: 1 });
        if (tAl) for (const m of tAl.members) if (m !== tn) units.push({ j: m, k: getKingdom(m), share: ALLY_DEFENSE_SHARE });
    }
    let def = 0;
    for (const u of units) def += defensePower(u.k, siege) * u.share;
    if (tAl) def *= 1 + allianceBonus(tAl);
    return { units, def };
}
function battleFractions(atk, def, won) {
    const ratio = def / Math.max(1, atk);
    const aFrac = won ? 0.08 + 0.17 * clamp(ratio, 0, 1) : Math.min(0.5, 0.30 + 0.10 * (ratio - 1));
    const dFrac = won ? 0.30 + 0.20 * (1 - clamp(ratio, 0, 1)) : 0.08 + 0.10 / Math.max(1, ratio);
    return { aFrac, dFrac };
}
function mergeLoss(into, lost) {
    for (const [u, n] of Object.entries(lost)) into[u] = (into[u] || 0) + n;
}

// تنفيذ الغارة الجماعية
async function runRaid(al, chatId, reply) {
    const raid = al.raid;
    const now = Date.now();
    const parts = raid.participants.map(j => ({ j, k: getKingdom(j) }))
        .filter(p => armyTotal(p.k) > 0 && now - p.k.lastAttackAt >= ATTACK_COOLDOWN);
    if (parts.length < RAID_MIN_PARTICIPANTS) {
        await reply(`❌ لازم ${RAID_MIN_PARTICIPANTS} مشاركين جاهزين على الأقل (الجاهزين الحين: ${parts.length}).`);
        return;
    }
    const wholeAlliance = raid.type === 'alliance';
    let tAl = null, tn = null, label = raid.label;
    if (wholeAlliance) {
        tAl = load().alliances[raid.target];
        if (!tAl) { al.raid = null; save(); await reply('❌ التحالف الهدف ما عاد موجود — انلغت الغارة.'); return; }
        if (tAl.peaceUntil > now) { await reply(`🕊️ تحالف ${tAl.name} تحت الحماية — ${fmtTime(tAl.peaceUntil - now)} متبقية.`); return; }
        label = tAl.name;
    } else {
        tn = raid.target;
        if (!isRegistered(tn)) { al.raid = null; save(); await reply('❌ الهدف ما عاد مسجل — انلغت الغارة.'); return; }
        tAl = findAlliance(tn);
        if (tAl && tAl.id === al.id) { al.raid = null; save(); await reply('❌ الهدف صار من تحالفكم — انلغت الغارة.'); return; }
        if (getKingdom(tn).peaceUntil > now) { await reply(`🕊️ ${nick(tn)} تحت الحماية — ${fmtTime(getKingdom(tn).peaceUntil - now)} متبقية.`); return; }
        label = nick(tn);
    }

    const siege = parts.reduce((sum, p) => sum + siegePower(p.k.army) * siegeMult(p.k), 0);
    const bonus = allianceBonus(al);
    const atk = parts.reduce((sum, p) => sum + attackPower(p.k), 0) * (1 + bonus) * (0.9 + Math.random() * 0.2);
    const { units: defUnits, def: defRaw } = defenseSetup(tn, tAl, siege, wholeAlliance);
    const pierce = pierceFrac(...parts.map(p => p.k.army));
    const def = defRaw * (1 - pierce);
    const won = atk > def;
    const { aFrac, dFrac } = battleFractions(atk, def, won);

    const aLost = {}, dLost = {};
    for (const p of parts) mergeLoss(aLost, lossK(p.k, aFrac));
    for (const u of defUnits) mergeLoss(dLost, lossK(u.k, dFrac * u.share));
    const aHeroRes = [], dHeroRes = [];
    for (const p of parts) aHeroRes.push(...woundHeroes(p.k, heroLossFrac(aFrac, won)));
    for (const u of defUnits) dHeroRes.push(...woundHeroes(u.k, heroLossFrac(dFrac * u.share, !won)));
    const heroSum = (arr) => `☠️${arr.filter(r => r.died).length} 🩸${arr.filter(r => !r.died).length}`;
    const heroRaidLine = (aHeroRes.length || dHeroRes.length) ? `\n🦸 الأبطال — المهاجمون ${heroSum(aHeroRes)} | المدافعون ${heroSum(dHeroRes)}` : '';

    // الغنائم
    let coinsPot = 0;
    const resPot = {};
    if (won) {
        let carry = 0;
        for (const p of parts) for (const [un, n] of Object.entries(p.k.army)) carry += n * UNITS[un].carry;
        if (!wholeAlliance) {
            const tk = getKingdom(tn);
            const want = Math.min(Math.floor(getUserCoins(tn) * LOOT_COIN_PCT), carry, RAID_PLAYER_COIN_CAP);
            if (want > 0 && removeCoins(tn, want)) coinsPot = want;
            for (const r of Object.keys(RES)) {
                const take = Math.floor((tk.res[r] || 0) * LOOT_RES_PCT);
                if (take > 0) { tk.res[r] -= take; resPot[r] = take; }
            }
        } else {
            for (const u of defUnits) {
                const room = carry - coinsPot;
                if (room > 0) {
                    const take = Math.min(Math.floor(getUserCoins(u.j) * RAID_ALLI_COIN_PCT), RAID_ALLI_MEMBER_CAP, room);
                    if (take > 0 && removeCoins(u.j, take)) coinsPot += take;
                }
                for (const r of Object.keys(RES)) {
                    const take = Math.floor((u.k.res[r] || 0) * RAID_ALLI_RES_PCT);
                    if (take > 0) { u.k.res[r] -= take; resPot[r] = (resPot[r] || 0) + take; }
                }
            }
        }
    }
    const eachCoins = Math.floor(coinsPot / parts.length);
    const eachRes = {};
    for (const [r, v] of Object.entries(resPot)) { const e = Math.floor(v / parts.length); if (e > 0) eachRes[r] = e; }
    if (won) {
        for (const p of parts) {
            if (eachCoins > 0) addCoins(p.j, eachCoins, chatId);
            for (const [r, e] of Object.entries(eachRes)) p.k.res[r] = (p.k.res[r] || 0) + e;
        }
    }

    // كؤوس وحماية
    const mainDefs = defUnits.filter(u => u.share === 1);
    const helpers = defUnits.filter(u => u.share < 1);
    if (won) {
        for (const p of parts) { p.k.trophies += WIN_TROPHIES; p.k.wins++; }
        al.trophies = (al.trophies || 0) + 30; al.wins = (al.wins || 0) + 1;
        for (const u of mainDefs) { u.k.trophies = Math.max(0, u.k.trophies - LOSE_TROPHIES); u.k.defLosses++; u.k.peaceUntil = now + PEACE_AFTER_RAID; }
        if (tAl) {
            tAl.trophies = Math.max(0, (tAl.trophies || 0) - 20); tAl.losses = (tAl.losses || 0) + 1;
            if (wholeAlliance) tAl.peaceUntil = now + 2 * PEACE_AFTER_RAID;
        }
        allianceBump(al, 'raid');
    } else {
        for (const p of parts) { p.k.trophies = Math.max(0, p.k.trophies - LOSE_TROPHIES); p.k.losses++; }
        al.trophies = Math.max(0, (al.trophies || 0) - 20); al.losses = (al.losses || 0) + 1;
        for (const u of mainDefs) { u.k.trophies += LOSE_TROPHIES; u.k.defWins++; }
        for (const u of helpers) u.k.trophies += 8;
        if (tAl) { tAl.trophies = (tAl.trophies || 0) + 20; tAl.wins = (tAl.wins || 0) + 1; allianceBump(tAl, 'defend'); }
    }
    for (const p of parts) {
        p.k.lastAttackAt = now; p.k.peaceUntil = 0;
        bump(p.k, 'attack'); if (won) bump(p.k, 'win');
        pushHistory(p.k, { t: now, type: 'attack', vs: label, won, coins: eachCoins });
    }
    for (const u of defUnits) pushHistory(u.k, { t: now, type: 'defense', vs: al.name, won: !won, coins: 0 });
    al.lastRaidAt = now;
    al.raid = null;
    save();

    const lootLine = won
        ? `\n💰 الغنيمة: *${coinsPot}* نقطة (لكل مشارك *${eachCoins}*)${Object.keys(eachRes).length ? '\n🎁 لكل مشارك: ' + Object.entries(eachRes).map(([r, n]) => `${RES[r].emoji}×${n}`).join(' ') : ''}`
        : '';
    const trophyLine = won
        ? `\n🏆 المشاركون: +${WIN_TROPHIES} | تحالف ${al.name}: +30${tAl ? ` | تحالف ${tAl.name}: -20` : ''}`
        : `\n🏆 المشاركون: -${LOSE_TROPHIES} | تحالف ${al.name}: -20`;
    await reply(
`🏴 *غارة جماعية!*
🤝 ${al.name} 🆚 ${wholeAlliance ? `🤝 ${label}` : label}
👥 المشاركون (${parts.length}): ${parts.slice(0, 5).map(p => nick(p.j)).join('، ')}${parts.length > 5 ? '…' : ''}
━━━━━━━━━━━━
💥 قوة الهجوم: *${Math.round(atk)}*${bonus ? ` (تحالف +${Math.round(bonus * 100)}%)` : ''}
🛡️ قوة الدفاع: *${Math.round(def)}*${defUnits.length > 1 ? ` (${defUnits.length} مدافعين)` : ''}${pierce > 0 ? ` (🔮 اختراق -${Math.round(pierce * 100)}%)` : ''}
━━━━━━━━━━━━
${won ? '🏆 *نجحت الغارة!*' : '💀 *فشلت الغارة!*'}
☠️ خسائر المهاجمين: ${lossText(aLost)}
☠️ خسائر المدافعين: ${lossText(dLost)}${heroRaidLine}${lootLine}${trophyLine}${won && !wholeAlliance ? `\n🕊️ ${label} تحت الحماية ${PEACE_AFTER_RAID / MIN} دقيقة` : ''}${won && wholeAlliance ? `\n🕊️ تحالف ${label} تحت الحماية ${2 * PEACE_AFTER_RAID / MIN} دقيقة` : ''}`);
}

async function handleAllianceCommand(sock, chatId, senderJid, args, message, k) {
    const reply = (text, extra = {}) => safeSend(sock, chatId, { text, ...extra }, { quoted: message });
    const me = jid(senderJid);
    const d = load();
    const act = normalizeAr(args[2] || '');
    const is = (w) => act === normalizeAr(w);
    const al = findAlliance(me);
    const isLeader = !!al && al.leader === me;
    const now = Date.now();
    const needAlliance = async () => { await reply('❌ لازم تكون بتحالف. اكتب *.مملكة تحالف* لمعرفة الطريقة.'); };
    const needLeader = async () => { await reply('👑 هذا الأمر للقائد فقط.'); };

    // ── الحالة / المساعدة ──
    if (!act || is('حالة')) {
        if (!al) {
            await reply(
`🤝 *التحالفات*
كوّن تحالفك وادعُ أصحابك: دفاع مشترك وغارات جماعية!

💰 تكلفة التأسيس: *${fmtNum(ALLIANCE_CREATE_COST)}* نقطة
👥 السعة الأولى: *${ALLIANCE_CAPACITY[0]}* أعضاء (تتطور لين ${ALLIANCE_CAPACITY[ALLIANCE_MAX_LEVEL - 1]})

🛠️ *.مملكة تحالف انشاء <الاسم>*
📨 لو وصلتك دعوة: *.مملكة تحالف قبول*
🏆 *.مملكة تحالف ترتيب*   🔍 *.مملكة تحالف عرض <الاسم>*`);
            return;
        }
        const bonus = Math.round(allianceBonus(al) * 100);
        const raidLine = al.raid && al.raid.expiresAt > now
            ? `\n│ 🏴 غارة قيد التجهيز: ${al.raid.label} (${al.raid.participants.length} مشارك)` : '';
        const peace = al.peaceUntil > now ? `\n│ 🕊️ حماية: ${fmtTime(al.peaceUntil - now)}` : '';
        await reply(
`╭─「 🤝 *${al.name}* 」─╮
│ 👑 القائد: ${nick(al.leader)}
│ 📈 المستوى: *${al.level}*/${ALLIANCE_MAX_LEVEL} (دفاع وغارات +${bonus}%)
│ 👥 الأعضاء: *${al.members.length}*/${allianceCap(al)}
│ 💰 الخزنة: *${fmtNum(al.treasury || 0)}*
│ 🏆 الكؤوس: *${al.trophies || 0}* (✅ ${al.wins || 0} | ❌ ${al.losses || 0})${peace}${raidLine}
╰──────────────────

👥 *.مملكة تحالف اعضاء*
📨 *.مملكة تحالف دعوة @شخص*  (للقائد)
💰 *.مملكة تحالف تبرع <مبلغ>*
📈 *.مملكة تحالف تطوير*  (للقائد)
📋 *.مملكة تحالف مهام*
🏴 *.مملكة تحالف غارة @شخص* أو *<اسم تحالف>*
🚪 *.مملكة تحالف مغادرة*`);
        return;
    }

    // ── التأسيس ──
    if (is('انشاء') || is('تأسيس')) {
        if (al) { await reply(`❌ أنت أصلاً بتحالف *${al.name}*.`); return; }
        const name = args.slice(3).join(' ').replace(/@\d+/g, '').trim();
        if (name.length < ALLIANCE_NAME_MIN || name.length > ALLIANCE_NAME_MAX) {
            await reply(`❌ اكتب اسم التحالف (من ${ALLIANCE_NAME_MIN} لين ${ALLIANCE_NAME_MAX} حرف)\nمثال: *.مملكة تحالف انشاء الصقور*`);
            return;
        }
        if (findAllianceByName(name)) { await reply('❌ هذا الاسم مستخدم — اختر اسم ثاني.'); return; }
        if (getUserCoins(senderJid) < ALLIANCE_CREATE_COST) {
            await reply(`❌ تأسيس التحالف يكلف *${fmtNum(ALLIANCE_CREATE_COST)}* نقطة وعندك *${fmtNum(getUserCoins(senderJid))}*.`);
            return;
        }
        if (!removeCoins(senderJid, ALLIANCE_CREATE_COST)) { await reply('❌ نقاطك ما تكفي.'); return; }
        const id = `al_${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
        d.alliances[id] = {
            id, name, leader: me, members: [me], level: 1, treasury: 0, donations: {},
            trophies: 0, wins: 0, losses: 0, peaceUntil: 0, lastRaidAt: 0, raid: null,
            daily: { day: '', prog: {}, claimed: {} }, createdAt: now,
        };
        save();
        await reply(`🎉 تم تأسيس تحالف *${name}*!\n💰 -${fmtNum(ALLIANCE_CREATE_COST)} نقطة\n👥 السعة: ${ALLIANCE_CAPACITY[0]} أعضاء\n\n📨 ادعُ أصحابك: *.مملكة تحالف دعوة @شخص*`);
        return;
    }

    // ── الدعوة ──
    if (is('دعوة') || is('ادعو')) {
        if (!al) { await needAlliance(); return; }
        if (!isLeader) { await needLeader(); return; }
        const target = targetFromMessage(message);
        if (!target) { await reply('❌ منشن الشخص أو رد على رسالته.\nمثال: *.مملكة تحالف دعوة @شخص*'); return; }
        const tn = jid(target);
        if (tn === me) { await reply('❌ ما تقدر تدعو نفسك 😄'); return; }
        if (!isRegistered(tn)) { await reply('❌ الشخص غير مسجل في المتجر.'); return; }
        if (findAlliance(tn)) { await reply('❌ هذا الشخص بتحالف ثاني.'); return; }
        if (al.members.length >= allianceCap(al)) {
            await reply(`❌ التحالف ممتلئ (${al.members.length}/${allianceCap(al)}) — طوّره بـ *.مملكة تحالف تطوير*`);
            return;
        }
        d.allianceInvites[`${al.id}:${tn}`] = { allianceId: al.id, to: tn, from: me, expiresAt: now + ALLIANCE_INVITE_TTL };
        save();
        await reply(`📨 *دعوة تحالف!*\n${nick(me)} يدعوك لتحالف *${al.name}* (${al.members.length}/${allianceCap(al)})\n\n@${tn.split('@')[0]} اكتب: *.مملكة تحالف قبول* خلال ${ALLIANCE_INVITE_TTL / MIN} دقايق\nأو *.مملكة تحالف رفض*`, { mentions: [tn] });
        return;
    }

    if (is('قبول')) {
        if (al) { await reply(`❌ أنت أصلاً بتحالف *${al.name}*.`); return; }
        const invites = Object.entries(d.allianceInvites).filter(([, v]) => v.to === me && v.expiresAt > now);
        if (!invites.length) { await reply('❌ ما عندك دعوة تحالف صالحة.'); return; }
        const [invId, inv] = invites.sort((a, b) => b[1].expiresAt - a[1].expiresAt)[0];
        const target = d.alliances[inv.allianceId];
        if (!target) { delete d.allianceInvites[invId]; save(); await reply('❌ هذا التحالف ما عاد موجود.'); return; }
        if (target.members.length >= allianceCap(target)) { await reply('❌ التحالف امتلأ قبل لا تنضم.'); return; }
        target.members.push(me);
        for (const [id, v] of Object.entries(d.allianceInvites)) if (v.to === me) delete d.allianceInvites[id];
        save();
        await reply(`🤝 *${nick(me)}* انضم لتحالف *${target.name}*!\n👥 ${target.members.length}/${allianceCap(target)}\n🛡️ الحين دفاعكم مشترك — أي هجوم على واحد منكم يواجهكم كلكم!`);
        return;
    }

    if (is('رفض')) {
        let n = 0;
        for (const [id, v] of Object.entries(d.allianceInvites)) if (v.to === me) { delete d.allianceInvites[id]; n++; }
        if (n) save();
        await reply(n ? '🚫 تم رفض الدعوة.' : '❌ ما عندك دعوات.');
        return;
    }

    // ── إدارة الأعضاء ──
    if (is('طرد')) {
        if (!al) { await needAlliance(); return; }
        if (!isLeader) { await needLeader(); return; }
        const target = targetFromMessage(message);
        if (!target) { await reply('❌ منشن العضو اللي تبي تطرده.'); return; }
        const tn = jid(target);
        if (tn === me) { await reply('❌ ما تقدر تطرد نفسك — استخدم *مغادرة* أو *حل*.'); return; }
        if (!al.members.includes(tn)) { await reply('❌ هذا الشخص مو من تحالفك.'); return; }
        removeFromAlliance(tn);
        await reply(`🚪 تم طرد *${nick(tn)}* من تحالف *${al.name}*.`);
        return;
    }

    if (is('مغادرة') || is('خروج')) {
        if (!al) { await needAlliance(); return; }
        const res = removeFromAlliance(me);
        let extra = '';
        if (res?.disbanded) extra = '\n💥 كنت آخر عضو — انحل التحالف.';
        else if (res?.newLeader) extra = `\n👑 القيادة انتقلت إلى *${nick(res.newLeader)}*.`;
        await reply(`🚪 غادرت تحالف *${al.name}*.${extra}`);
        return;
    }

    if (is('قيادة') || is('نقل')) {
        if (!al) { await needAlliance(); return; }
        if (!isLeader) { await needLeader(); return; }
        const target = targetFromMessage(message);
        const tn = target ? jid(target) : null;
        if (!tn || tn === me || !al.members.includes(tn)) { await reply('❌ منشن عضو من تحالفك عشان تنقل له القيادة.'); return; }
        al.leader = tn;
        save();
        await reply(`👑 انتقلت قيادة *${al.name}* إلى *${nick(tn)}*.`);
        return;
    }

    if (is('حل')) {
        if (!al) { await needAlliance(); return; }
        if (!isLeader) { await needLeader(); return; }
        if (normalizeAr(args[3] || '') !== normalizeAr('تأكيد')) {
            await reply(`⚠️ حل التحالف نهائي وتضيع الخزنة (${fmtNum(al.treasury || 0)}).\nللتأكيد اكتب: *.مملكة تحالف حل تأكيد*`);
            return;
        }
        delete d.alliances[al.id];
        for (const [id, v] of Object.entries(d.allianceInvites)) if (v.allianceId === al.id) delete d.allianceInvites[id];
        save();
        await reply(`💥 تم حل تحالف *${al.name}*.`);
        return;
    }

    // ── سحب من خزنة التحالف (القائد فقط) ──
    if (is('سحب')) {
        if (!al) { await needAlliance(); return; }
        if (!isLeader) { await needLeader(); return; }
        const amt = parseInt(String(args[3] || '').replace(/,/g, ''), 10);
        if (!Number.isFinite(amt) || amt < 1) { await reply('❌ اكتب المبلغ\nمثال: *.مملكة تحالف سحب 5000*'); return; }
        if ((al.treasury || 0) < amt) { await reply(`❌ الخزنة ما تكفي (فيها ${fmtNum(al.treasury || 0)}).`); return; }
        al.treasury -= amt;
        addCoins(senderJid, amt);
        save();
        await reply(`🏦 سحبت *${fmtNum(amt)}* نقطة من خزنة *${al.name}*\n💰 الخزنة الحين: *${fmtNum(al.treasury)}*`);
        return;
    }

    // ── الخزنة والتطوير ──
    if (is('تبرع')) {
        if (!al) { await needAlliance(); return; }
        const amt = parseInt(String(args[3] || '').replace(/,/g, ''), 10);
        if (!Number.isFinite(amt) || amt < 100) { await reply('❌ اكتب المبلغ (100 نقطة على الأقل)\nمثال: *.مملكة تحالف تبرع 5000*'); return; }
        if (!removeCoins(senderJid, amt)) { await reply(`❌ نقاطك ما تكفي (عندك ${fmtNum(getUserCoins(senderJid))}).`); return; }
        al.treasury = (al.treasury || 0) + amt;
        al.donations = al.donations || {};
        al.donations[me] = (al.donations[me] || 0) + amt;
        allianceBump(al, 'donate', amt);
        save();
        await reply(`💰 تبرعت بـ *${fmtNum(amt)}* نقطة لخزنة *${al.name}*\n🏦 الخزنة: *${fmtNum(al.treasury)}*`);
        return;
    }

    if (is('تطوير')) {
        if (!al) { await needAlliance(); return; }
        if (al.level >= ALLIANCE_MAX_LEVEL) { await reply(`✅ تحالفك وصل أقصى مستوى (${ALLIANCE_MAX_LEVEL}).`); return; }
        const next = al.level + 1;
        const cost = ALLIANCE_UPGRADE_COST[next];
        const info = `📈 المستوى ${next}: السعة *${ALLIANCE_CAPACITY[next - 1]}* | دفاع وغارات *+${Math.round(ALLIANCE_BONUS_PER_LVL * (next - 1) * 100)}%*\n💰 التكلفة من الخزنة: *${fmtNum(cost)}* (الخزنة: ${fmtNum(al.treasury || 0)})`;
        if (!isLeader) { await reply(`👑 التطوير للقائد فقط.\n\n${info}`); return; }
        if ((al.treasury || 0) < cost) { await reply(`❌ الخزنة ما تكفي.\n\n${info}\n💡 تبرعوا بـ *.مملكة تحالف تبرع <مبلغ>*`); return; }
        al.treasury -= cost;
        al.level = next;
        save();
        await reply(`🚀 تم تطوير تحالف *${al.name}* إلى المستوى *${next}*!\n👥 السعة: ${ALLIANCE_CAPACITY[next - 1]} | 🛡️ دفاع وغارات +${Math.round(allianceBonus(al) * 100)}%\n🏦 الخزنة: ${fmtNum(al.treasury)}`);
        return;
    }

    // ── المهام ──
    if (is('مهام')) {
        if (!al) { await needAlliance(); return; }
        ensureAllianceDaily(al);
        const claim = normalizeAr(args[3] || '') === normalizeAr('استلام');
        const done = [];
        const lines = ALLIANCE_MISSIONS.map(m => {
            const p = Math.min(al.daily.prog[m.id] || 0, m.need);
            const complete = p >= m.need;
            if (claim && complete && !al.daily.claimed[m.id]) {
                al.daily.claimed[m.id] = true;
                for (const mem of al.members) if (isRegistered(mem)) addCoins(mem, m.reward, chatId);
                al.treasury = (al.treasury || 0) + m.treasury;
                done.push(m);
            }
            const state = al.daily.claimed[m.id] ? '✅ مُستلمة' : (complete ? '🎁 جاهزة للاستلام' : `${fmtNum(p)}/${fmtNum(m.need)}`);
            return `• ${m.label} — ${state}\n   🎁 لكل عضو 💰 ${m.reward}${m.treasury ? ` + 🏦 ${fmtNum(m.treasury)} للخزنة` : ''}`;
        });
        if (done.length) save();
        const head = done.length ? `🎉 استلمتم ${done.length} مكافأة لكل الأعضاء!\n\n` : '';
        await reply(`${head}📋 *مهام التحالف اليومية*\n(التقدم مشترك بين كل الأعضاء)\n\n${lines.join('\n')}\n\n💡 *.مملكة تحالف مهام استلام*`);
        return;
    }

    // ── الأعضاء / الترتيب / العرض ──
    if (is('اعضاء') || is('أعضاء')) {
        if (!al) { await needAlliance(); return; }
        const rows = al.members.map(m => {
            const kk = d.kingdoms[m];
            return { m, t: kk?.trophies || 0, pw: kk ? Math.round(attackPower(kk)) : 0, don: (al.donations || {})[m] || 0 };
        }).sort((a, b) => b.t - a.t);
        const lines = rows.map(r => `${r.m === al.leader ? '👑' : '•'} *${nick(r.m)}* — 🏆 ${r.t} | 💥 ${r.pw} | 💰 تبرع ${fmtNum(r.don)}`);
        await reply(`👥 *أعضاء ${al.name}* (${al.members.length}/${allianceCap(al)})\n\n${lines.join('\n')}`);
        return;
    }

    if (is('ترتيب')) {
        const rows = Object.values(d.alliances).sort((a, b) => (b.trophies || 0) - (a.trophies || 0)).slice(0, 10);
        if (!rows.length) { await reply('🏆 ما في تحالفات بعد — كن أول من يؤسس!'); return; }
        const medals = ['🥇', '🥈', '🥉'];
        const lines = rows.map((a, i) => `${medals[i] || `${i + 1}.`} *${a.name}* — 🏆 ${a.trophies || 0} | م${a.level} | 👥 ${a.members.length}`);
        await reply(`🏆 *صدارة التحالفات*\n\n${lines.join('\n')}`);
        return;
    }

    if (is('عرض')) {
        const nameArg = args.slice(3).join(' ').trim();
        const t = nameArg ? findAllianceByName(nameArg) : al;
        if (!t) { await reply(nameArg ? '❌ ما لقيت تحالف بهذا الاسم.' : '❌ اكتب اسم التحالف: *.مملكة تحالف عرض <الاسم>*'); return; }
        const peace = t.peaceUntil > now ? `\n🕊️ حماية ${fmtTime(t.peaceUntil - now)}` : '';
        await reply(`🔍 *تحالف ${t.name}*\n👑 القائد: ${nick(t.leader)}\n📈 المستوى: *${t.level}* | 👥 *${t.members.length}*/${allianceCap(t)}\n🏆 الكؤوس: *${t.trophies || 0}* (✅ ${t.wins || 0} | ❌ ${t.losses || 0})${peace}`);
        return;
    }

    // ── الغارات الجماعية ──
    if (is('غارة')) {
        if (!al) { await needAlliance(); return; }
        if (al.raid && al.raid.expiresAt > now) {
            await reply(`🏴 فيه غارة قيد التجهيز على *${al.raid.label}* (${al.raid.participants.length} مشارك)\nانضموا بـ *.مملكة تحالف انضم* ثم المنظم أو القائد يكتب *.مملكة تحالف تنفيذ*`);
            return;
        }
        if (now - (al.lastRaidAt || 0) < RAID_COOLDOWN) {
            await reply(`⏳ تحالفكم يرتاح — الغارة الجاية بعد ${fmtTime(RAID_COOLDOWN - (now - al.lastRaidAt))}`);
            return;
        }
        if (armyTotal(k) <= 0) { await reply('⚔️ ما عندك جنود جاهزين — درّب جيش أولاً.'); return; }
        if (now - k.lastAttackAt < ATTACK_COOLDOWN) { await reply(`⏳ جيشك يرتاح — ${fmtTime(ATTACK_COOLDOWN - (now - k.lastAttackAt))}`); return; }
        const target = targetFromMessage(message);
        let raid;
        if (target) {
            const tn = jid(target);
            if (tn === me) { await reply('❌ ما تقدر تغير على نفسك 😄'); return; }
            if (!isRegistered(tn)) { await reply('❌ الشخص غير مسجل في المتجر.'); return; }
            if (al.members.includes(tn)) { await reply('🤝 هذا حليفك — ما تقدر تغير عليه!'); return; }
            const tk = getKingdom(tn);
            if (tk.peaceUntil > now) { await reply(`🕊️ ${nick(tn)} تحت الحماية — ${fmtTime(tk.peaceUntil - now)} متبقية.`); return; }
            raid = { type: 'player', target: tn, label: nick(tn) };
        } else {
            const nameArg = args.slice(3).join(' ').trim();
            if (!nameArg) { await reply('❌ حدد الهدف: منشن شخص أو اكتب اسم تحالف\nمثال: *.مملكة تحالف غارة @شخص*\nأو: *.مملكة تحالف غارة الصقور*'); return; }
            const tAl = findAllianceByName(nameArg);
            if (!tAl) { await reply('❌ ما لقيت تحالف بهذا الاسم.'); return; }
            if (tAl.id === al.id) { await reply('❌ هذا تحالفك!'); return; }
            if (tAl.peaceUntil > now) { await reply(`🕊️ تحالف ${tAl.name} تحت الحماية — ${fmtTime(tAl.peaceUntil - now)} متبقية.`); return; }
            raid = { type: 'alliance', target: tAl.id, label: tAl.name };
        }
        al.raid = { ...raid, by: me, participants: [me], createdAt: now, expiresAt: now + RAID_WINDOW, chatId };
        save();
        await reply(
`🏴 *غارة جماعية قيد التجهيز!*
🎯 الهدف: *${raid.type === 'alliance' ? '🤝 ' : ''}${raid.label}*
👤 المنظم: ${nick(me)}

⏳ عندكم *${RAID_WINDOW / MIN} دقايق* للانضمام:
⚔️ *.مملكة تحالف انضم*
🚀 ثم المنظم أو القائد يكتب: *.مملكة تحالف تنفيذ*
(لازم ${RAID_MIN_PARTICIPANTS} مشاركين على الأقل)`);
        return;
    }

    if (is('انضم')) {
        if (!al) { await needAlliance(); return; }
        if (!al.raid || al.raid.expiresAt <= now) { await reply('❌ ما فيه غارة قيد التجهيز.'); return; }
        if (al.raid.participants.includes(me)) { await reply('✅ أنت مشارك أصلاً.'); return; }
        if (armyTotal(k) <= 0) { await reply('⚔️ ما عندك جنود جاهزين — درّب جيش أولاً.'); return; }
        if (now - k.lastAttackAt < ATTACK_COOLDOWN) { await reply(`⏳ جيشك يرتاح — ${fmtTime(ATTACK_COOLDOWN - (now - k.lastAttackAt))}`); return; }
        al.raid.participants.push(me);
        save();
        await reply(`⚔️ *${nick(me)}* انضم للغارة على *${al.raid.label}*!\n👥 المشاركون: ${al.raid.participants.length}`);
        return;
    }

    if (is('تنفيذ') || is('انطلق')) {
        if (!al) { await needAlliance(); return; }
        if (!al.raid || al.raid.expiresAt <= now) { await reply('❌ ما فيه غارة قيد التجهيز.'); return; }
        if (al.raid.by !== me && !isLeader) { await reply('❌ التنفيذ للمنظم أو القائد فقط.'); return; }
        await runRaid(al, chatId, (text) => reply(text));
        return;
    }

    if (is('الغاء')) {
        if (!al) { await needAlliance(); return; }
        if (!al.raid) { await reply('❌ ما فيه غارة لإلغائها.'); return; }
        if (al.raid.by !== me && !isLeader) { await reply('❌ الإلغاء للمنظم أو القائد فقط.'); return; }
        al.raid = null; save();
        await reply('🏳️ تم إلغاء الغارة.');
        return;
    }

    await reply('❌ أمر تحالف غير معروف.\nاكتب *.مملكة تحالف* لعرض الأوامر.');
}

// ============================================================
// 🧰 العناصر — دروع تحمي المملكة من الهجوم، سيف هجوم، جرعة شفاء، خريطة كنوز
// الشراء يضيفها للحقيبة، والاستخدام يفعّلها. الهجوم منك يلغي درعك (نفس قاعدة الحماية الموجودة)
// ============================================================
const ITEMS = {
    'درع مبتدئ':   { emoji: '🛡️', coins: 6400,  kind: 'shield', hours: 2, desc: 'يحمي مملكتك من الهجمات ساعتين' },
    'درع متوسط':   { emoji: '🛡️', coins: 12000, kind: 'shield', hours: 4, desc: 'يحمي مملكتك من الهجمات 4 ساعات' },
    'درع قوي':     { emoji: '🛡️', coins: 17000, kind: 'shield', hours: 6, desc: 'يحمي مملكتك من الهجمات 6 ساعات' },
    'سيف الهجوم':  { emoji: '🗡️', coins: 25000, kind: 'atk',  mult: 0.15, durMs: 2 * HOUR, desc: '+15% هجوم لمدة ساعتين (معارك وزعماء)' },
    'جرعة الشفاء': { emoji: '🧪', coins: 11000,  kind: 'heal', desc: 'يعالج كل أبطالك الأحياء لدمهم الكامل فوراً' },
    'خريطة الكنوز':{ emoji: '🗺️', coins: 15000, kind: 'loot', mult: 0.5, durMs: 1 * HOUR, desc: '+50% غنيمة الهجوم الفردي لمدة ساعة' },
    'مطرقة الحصار': { emoji: '🔨', coins: 12000,  kind: 'siege',   mult: 0.5, durMs: 1 * HOUR, desc: '+50% قوة الحصار ضد الأسوار لمدة ساعة' },
    'راية التدريب': { emoji: '🚩', coins: 22000,  kind: 'train',   mult: 0.5, durMs: 2 * HOUR, desc: 'التدريب أسرع 50% لمدة ساعتين' },
    'المعول':       { emoji: '⛏️', coins: 26000,  kind: 'prod',    mult: 0.5, durMs: 2 * HOUR, desc: 'إنتاج المباني +50% لمدة ساعتين' },
    'درع الأسوار':  { emoji: '🧱', coins: 26000, kind: 'defense', mult: 0.2, durMs: 2 * HOUR, desc: 'قوة دفاعك +20% لمدة ساعتين (يقوّي دفاعك، ما يمنع الهجوم)' },
    'صندوق الموارد':{ emoji: '📦', coins: 22000, kind: 'res',     amount: 200,              desc: 'يضيف 200 من كل مورد فوراً (حسب سعة المستودع)' },
};
// ── المستويات: كل غرض له نسخة مبتدئ / متوسط / أسطوري (الأساسي يبقى زي ما هو) ──
const TIER_LEVELS = ['مبتدئ', 'متوسط', 'أسطوري'];
const TIERED = {
    'سيف الهجوم':   { emoji: '🗡️', kind: 'atk',     label: 'هجوم', t: {
        'مبتدئ':  { coins: 6000,  mult: 0.08, durMs: 1 * HOUR },
        'متوسط':  { coins: 25000, mult: 0.25, durMs: 2 * HOUR },
        'أسطوري': { coins: 50000, mult: 0.40, durMs: 3 * HOUR } } },
    'خريطة الكنوز': { emoji: '🗺️', kind: 'loot',    label: 'غنيمة الهجوم الفردي', t: {
        'مبتدئ':  { coins: 4000,  mult: 0.2,  durMs: 1 * HOUR },
        'متوسط':  { coins: 16000, mult: 0.6,  durMs: 2 * HOUR },
        'أسطوري': { coins: 45000, mult: 1.2,  durMs: 3 * HOUR } } },
    'مطرقة الحصار': { emoji: '🔨', kind: 'siege',   label: 'قوة الحصار', t: {
        'مبتدئ':  { coins: 5000,  mult: 0.25, durMs: 1 * HOUR },
        'متوسط':  { coins: 16000, mult: 0.8,  durMs: 2 * HOUR },
        'أسطوري': { coins: 28000, mult: 1.5,  durMs: 2 * HOUR } } },
    'راية التدريب': { emoji: '🚩', kind: 'train',   label: 'سرعة التدريب', t: {
        'مبتدئ':  { coins: 5000,  mult: 0.25, durMs: 1 * HOUR },
        'متوسط':  { coins: 14000, mult: 0.5,  durMs: 2 * HOUR },
        'أسطوري': { coins: 30000, mult: 0.75, durMs: 3 * HOUR } } },
    'المعول':       { emoji: '⛏️', kind: 'prod',    label: 'إنتاج المباني', t: {
        'مبتدئ':  { coins: 6000,  mult: 0.25, durMs: 1 * HOUR },
        'متوسط':  { coins: 18000, mult: 0.75, durMs: 2 * HOUR },
        'أسطوري': { coins: 45000, mult: 1.5,  durMs: 3 * HOUR } } },
    'درع الأسوار':  { emoji: '🧱', kind: 'defense', label: 'قوة الدفاع', t: {
        'مبتدئ':  { coins: 6000,  mult: 0.1,  durMs: 1 * HOUR },
        'متوسط':  { coins: 20000, mult: 0.4,  durMs: 2 * HOUR },
        'أسطوري': { coins: 50000, mult: 0.8,  durMs: 3 * HOUR } } },
    'صندوق الموارد': { emoji: '📦', kind: 'res', t: {
        'مبتدئ':  { coins: 10000, amount: 90 },
        'متوسط':  { coins: 30000, amount: 280 },
        'أسطوري': { coins: 70000, amount: 660 } } },
    'جرعة الشفاء':  { emoji: '🧪', kind: 'heal', t: {
        'مبتدئ':  { coins: 3000,  heal: 0.3, revive: 0 },
        'متوسط':  { coins: 9000,  heal: 1,   revive: 0.5 },
        'أسطوري': { coins: 12000, heal: 1,   revive: 1 } } },
};
function hrsText(h) { return h === 1 ? 'ساعة' : h === 2 ? 'ساعتين' : `${h} ساعات`; }
for (const [base, spec] of Object.entries(TIERED)) {
    for (const lvl of TIER_LEVELS) {
        const t = spec.t[lvl];
        const it = { emoji: spec.emoji, coins: t.coins, kind: spec.kind, tier: lvl };
        if (spec.kind === 'res') {
            it.amount = t.amount;
            it.desc = `يضيف ${t.amount} من كل مورد فوراً (حسب سعة المستودع)`;
        } else if (spec.kind === 'heal') {
            it.heal = t.heal; it.revive = t.revive;
            const healTxt = t.heal >= 1 ? 'لدمهم الكامل' : `+${Math.round(t.heal * 100)}% من دمهم`;
            const reviveTxt = t.revive >= 1 ? 'ويرجّع الميتين لدمهم الكامل' : t.revive > 0 ? 'ويرجّع الميتين بنص دمهم' : '';
            it.desc = `يعالج أبطالك الأحياء ${healTxt}${reviveTxt ? ' ' + reviveTxt : ''}`;
        } else {
            it.mult = t.mult; it.durMs = t.durMs;
            const pct = Math.round(t.mult * 100);
            it.desc = spec.kind === 'train'
                ? `التدريب أسرع ${pct}% لمدة ${hrsText(t.durMs / HOUR)}`
                : `${spec.label} +${pct}% لمدة ${hrsText(t.durMs / HOUR)}`;
        }
        ITEMS[`${base} ${lvl}`] = it;
    }
}
ITEMS['درع أسطوري'] = { emoji: '🛡️', coins: 22000, kind: 'shield', hours: 8, desc: 'يحمي مملكتك من الهجمات 8 ساعات' };

const ITEM_NAMES = Object.keys(ITEMS);
const EFFECT_LABELS = {
    atk: '🗡️ سيف الهجوم', loot: '🗺️ خريطة الكنوز', siege: '🔨 مطرقة الحصار',
    train: '🚩 راية التدريب', prod: '⛏️ المعول', defense: '🧱 درع الأسوار',
};
const TIMED_KINDS = Object.keys(EFFECT_LABELS);
const resolveItem = buildResolver(ITEMS);
const SHIELD_MAX_MS = 8 * HOUR;   // أقصى حماية متراكمة (ما تنفع تكدّس دروع لين ما تنتهي)

// كل تأثير مؤقت = { until, mult }. البيانات القديمة (رقم فقط) تُقرأ كالأساسي
function getEff(k, kind) {
    const e = k.effects?.[kind];
    if (!e) return null;
    if (typeof e === 'number') {
        const base = Object.values(ITEMS).find(i => i.kind === kind && !i.tier);
        return { until: e, mult: base ? base.mult : 0 };
    }
    return e;
}
function effActive(k, kind) { const e = getEff(k, kind); return !!e && e.until > Date.now(); }
function effMult(k, kind) { const e = getEff(k, kind); return e && e.until > Date.now() ? 1 + e.mult : 1; }
function atkBoostMult(k) { return effMult(k, 'atk'); }
function lootBoostMult(k) { return effMult(k, 'loot'); }
function siegeMult(k) { return effMult(k, 'siege'); }
function prodBoostMult(k) { return effMult(k, 'prod'); }
function defenseMult(k) { return effMult(k, 'defense'); }
function trainTimeMult(k) { const e = getEff(k, 'train'); return e && e.until > Date.now() ? 1 - e.mult : 1; }
function applyShield(k, hours) {
    const now = Date.now();
    const base = Math.max(now, k.peaceUntil || 0);
    k.peaceUntil = Math.min(now + SHIELD_MAX_MS, base + hours * HOUR);
    return k.peaceUntil;
}
function itemLine(name) {
    const it = ITEMS[name];
    return `${it.emoji} *${name}* — 💰 ${fmtNum(it.coins)}\n   ${it.desc}`;
}

async function handleItemCommand(sock, chatId, senderJid, args, message, k) {
    const reply = (text) => safeSend(sock, chatId, { text }, { quoted: message });
    const act = normalizeAr(args[2] || '');
    const is = (w) => act === normalizeAr(w);
    const now = Date.now();
    const inv = k.items;
    const owned = ITEM_NAMES.filter(n => (inv[n] || 0) > 0).map(n => `${ITEMS[n].emoji} ${n} ×${inv[n]}`);
    const active = [];
    if (k.peaceUntil > now) active.push(`🛡️ درع فعّال: ${fmtTime(k.peaceUntil - now)}`);
    for (const key of TIMED_KINDS) { const e = getEff(k, key); if (e && e.until > now) active.push(`${EFFECT_LABELS[key]} (+${Math.round(e.mult * 100)}%): ${fmtTime(e.until - now)}`); }

    // ── القائمة ──
    if (!act || is('قائمة') || is('متجر')) {
        await reply(
`🧰 *عناصر المملكة*

${ITEM_NAMES.map(itemLine).join('\n\n')}

🎒 *حقيبتك:* ${owned.length ? owned.join(' | ') : 'فاضية'}
⚡ *فعّال الحين:* ${active.length ? active.join(' | ') : 'ولا شي'}

🛒 *.مملكة عنصر شراء <الاسم>*
▶️ *.مملكة عنصر استخدم <الاسم>*
💡 مثال: *.مملكة عنصر شراء درع مبتدئ*`);
        return;
    }

    const name = resolveItem(args.slice(3).join(' '));

    // ── الشراء (يدخل الحقيبة) ──
    if (is('شراء') || is('اشتري')) {
        if (!name) { await reply(`❌ اكتب اسم العنصر:\n${ITEM_NAMES.join(' / ')}`); return; }
        const it = ITEMS[name];
        if (getUserCoins(senderJid) < it.coins) {
            await reply(`❌ ${it.emoji} ${name} يكلف *${fmtNum(it.coins)}* نقطة وعندك *${fmtNum(getUserCoins(senderJid))}*.`);
            return;
        }
        if (!removeCoins(senderJid, it.coins)) { await reply('❌ نقاطك ما تكفي.'); return; }
        inv[name] = (inv[name] || 0) + 1;
        save();
        await reply(`🛒 اشتريت ${it.emoji} *${name}* (-${fmtNum(it.coins)} نقطة)\n🎒 بحقيبتك الحين: ${inv[name]}\n▶️ استخدمه: *.مملكة عنصر استخدم ${name}*`);
        return;
    }

    // ── الاستخدام (يفعّل من الحقيبة) ──
    if (is('استخدم') || is('استعمل') || is('فعل')) {
        if (!name) { await reply(`❌ اكتب اسم العنصر اللي تبي تستخدمه:\n${ITEM_NAMES.join(' / ')}`); return; }
        const it = ITEMS[name];
        if (!(inv[name] > 0)) { await reply(`❌ ما عندك ${it.emoji} ${name} بالحقيبة — اشتره: *.مملكة عنصر شراء ${name}*`); return; }

        if (it.kind === 'shield') {
            if ((k.peaceUntil || 0) >= now + SHIELD_MAX_MS) {
                await reply(`🛡️ درعك وصل أقصى حماية (${SHIELD_MAX_MS / HOUR} ساعات) — استنى يخف شوي قبل ما تفعّل غيره.`);
                return;
            }
            const until = applyShield(k, it.hours);
            inv[name]--;
            save();
            await reply(`🛡️ تم تفعيل *${name}*!\nمملكتك محمية لمدة *${fmtTime(until - now)}* من الهجمات.\n⚠️ إذا هاجمت أحد بنفسك، الدرع ينلغي.`);
            return;
        }
        if (TIMED_KINDS.includes(it.kind)) {
            const key = it.kind;
            const cur = getEff(k, key);
            const live = cur && cur.until > now;
            // المدة تتمدد فوق الباقي، والقوة تاخذ الأعلى (ما تتضاعف)
            const until = (live ? cur.until : now) + it.durMs;
            const mult = Math.max(it.mult, live ? cur.mult : 0);
            k.effects[key] = { until, mult };
            inv[name]--;
            save();
            await reply(`${it.emoji} تم تفعيل *${name}*!\n💪 +${Math.round(mult * 100)}% ⏳ يخلص بعد *${fmtTime(until - now)}*`);
            return;
        }
        if (it.kind === 'res') {
            const cap = warehouseCap(k);
            const gained = {};
            for (const r of Object.keys(RES)) {
                const before = k.res[r] || 0;
                // ما ينقص مورد أصلاً فوق السقف: الصندوق يضيف بس، ولا يسحب منه
                const after = Math.max(before, Math.min(cap, before + it.amount));
                k.res[r] = after;
                gained[r] = after - before;
            }
            inv[name]--;
            save();
            const line = Object.entries(gained).map(([r, v]) => `${RES[r].emoji} +${v}`).join(' | ');
            await reply(`📦 فتحت *${name}*!\n${line}${Object.values(gained).some(v => v < it.amount) ? '\n⚠️ بعض الموارد وصلت سقف المستودع' : ''}`);
            return;
        }
        if (it.kind === 'heal') {
            const healFrac = it.heal ?? 1;     // الأساسي = شفاء كامل للأحياء
            const reviveFrac = it.revive ?? 0; // الأساسي = ما يرجّع الميتين
            const living = Object.entries(k.heroes || {}).filter(([n, h]) => HEROES[n] && h.hp > 0);
            const dead = Object.entries(k.heroes || {}).filter(([n, h]) => HEROES[n] && h.hp <= 0);
            let healed = 0, revived = 0;
            for (const [n, h] of living) {
                const max = heroMaxHp(n, h.level);
                const target = healFrac >= 1 ? max : Math.min(max, h.hp + max * healFrac);
                if (target > h.hp) { h.hp = target; healed++; }
            }
            if (reviveFrac > 0) {
                for (const [n, h] of dead) {
                    h.hp = Math.round(heroMaxHp(n, h.level) * reviveFrac);
                    h.reviveAt = 0;
                    revived++;
                }
            }
            if (!healed && !revived) {
                await reply(living.length || dead.length
                    ? `🧪 ما فيه شي يحتاج الجرعة الحين — الجرعة ما انستهلكت.`
                    : '🧪 ما عندك أبطال يحتاجون علاج — الجرعة ما انستهلكت.');
                return;
            }
            inv[name]--;
            save();
            const parts = [];
            if (healed) parts.push(`❤️ عالجت *${healed}* بطل`);
            if (revived) parts.push(`🔄 رجّعت *${revived}* بطل من الموت`);
            await reply(`🧪 تم استخدام *${name}*!\n${parts.join('\n')}`);
            return;
        }
        return;
    }

    await reply('❌ أمر عناصر غير معروف.\nاكتب *.مملكة عناصر* لعرض القائمة.');
}

// ============================================================
// الأوامر
// ============================================================

/* ───────── 🗺️ المراحل (100 مرحلة): من السهل للصعب، وكل 10 مراحل زعيم ───────── */
const STAGE_MAX = 100;
const STAGE_COOLDOWN_MS = 5 * MIN;
const STAGE_MONSTERS = [
    'ذئب', 'هيكل عظمي', 'غول', 'عنكبوت عملاق', 'ذئب الظل', 'تنين صغير', 'عملاق حجري', 'ساحر مظلم', 'وحش المستنقع', 'حارس الكهف',
];
const STAGE_BOSSES = [
    'زعيم الغابة', 'الملك الهيكلي', 'ملكة العناكب', 'سيد العواصف', 'تنين الجحيم',
    'عملاق الجليد', 'الساحر الأسود', 'وحش الظلام', 'فارس الموت', 'إمبراطور الفوضى',
];
function stageMonsterName(n) {
    const tier = Math.floor((n - 1) / 10);
    return n % 10 === 0 ? STAGE_BOSSES[tier] : STAGE_MONSTERS[(n - 1) % STAGE_MONSTERS.length];
}
// قوة الوحش: تزيد بشكل متدرج، والزعيم أقوى 60%
function stagePower(n) {
    const base = Math.round(100 * Math.pow(n, 1.4));
    return n % 10 === 0 ? Math.round(base * 1.6) : base;
}
function stageRewardPoints(n) {
    return (n % 10 === 0 ? 4 : 1) * 600 * n;
}
function stageEnemyLine(n) {
    return `${n % 10 === 0 ? '👑' : '👹'} *${stageMonsterName(n)}* — المرحلة ${n}${n % 10 === 0 ? ' (زعيم)' : ''}\n⚔️ قوته: ${fmtNum(stagePower(n))}`;
}

async function handleStages(sock, chatId, senderJid, args, message, k) {
    const reply = (text) => safeSend(sock, chatId, { text }, { quoted: message });
    const action = normalizeAr(args[2] || '');
    const cleared = k.stage || 0;
    const next = Math.min(cleared + 1, STAGE_MAX);
    const power = attackPower(k);

    if (cleared >= STAGE_MAX) {
        await reply('🏆 خلّصت كل المراحل (100/100)! أنت أسطورة المملكة.');
        return;
    }

    // ── الحالة: بدون أمر فرعي ──
    if (!action) {
        const ready = Date.now() - (k.stageLastAt || 0) >= STAGE_COOLDOWN_MS;
        const wait = ready ? '✅ جاهز' : `⏳ باقي ${fmtTime(STAGE_COOLDOWN_MS - (Date.now() - (k.stageLastAt || 0)))}`;
        const ratio = power / stagePower(next);
        const hint = ratio >= 1.1 ? '💪 قوتك كافية' : ratio >= 0.8 ? '⚠️ قريبة، ممكن تنجح' : '🛑 قوتك أقل، طوّر جيشك';
        await reply(
`🗺️ *المراحل*
✅ خلّصت: *${cleared}/${STAGE_MAX}*
🎯 المرحلة الجاية:
${stageEnemyLine(next)}

⚔️ قوة جيشك: *${fmtNum(power)}*
${hint}
🎁 المكافأة: *${fmtNum(stageRewardPoints(next))}* نقطة + موارد
⏳ الحالة: ${wait}

اكتب *.مملكة مراحل قاتل* للهجوم`);
        return;
    }

    // ── الهجوم على المرحلة الجاية ──
    if (action === normalizeAr('قاتل') || action === normalizeAr('هاجم')) {
        const left = STAGE_COOLDOWN_MS - (Date.now() - (k.stageLastAt || 0));
        if (left > 0) { await reply(`⏳ جيشك يرتاح — ترجع بعد *${fmtTime(left)}*`); return; }
        if (armyTotal(k) <= 0) { await reply('❌ ما عندك جيش. درّب جنود أول: *.مملكة تدريب*'); return; }

        const enemy = stagePower(next);
        const roll = enemy * rand(0.9, 1.1);
        const won = power >= roll;
        const isBoss = next % 10 === 0;
        const lossFrac = won ? (isBoss ? 0.25 : 0.1) : (isBoss ? 0.7 : 0.4);
        const lost = applyLoss(k.army, lossFrac);
        k.stageLastAt = Date.now();

        let text = `⚔️ هجمت على ${stageEnemyLine(next)}\n\n`;
        if (won) {
            k.stage = next;
            const pts = stageRewardPoints(next);
            addCoins(jid(senderJid), pts, chatId);
            for (const r of Object.keys(RES)) {
                const q = Math.floor(next * rand(5, 12) * (isBoss ? 3 : 1));
                k.res[r] = Math.min(warehouseCap(k), (k.res[r] || 0) + q);
            }
            text += `🏆 *انتصرت!* خلّصت المرحلة ${next}\n💰 +${fmtNum(pts)} نقطة + موارد`;
            if (next === STAGE_MAX) text += '\n🎉 خلّصت كل المراحل! أسطورة 🏆';
            else text += `\n🔓 المرحلة الجاية: ${stageMonsterName(next + 1)}`;
        } else {
            text += `💀 *خسرت!* الوحش كان أقوى\nجيشك ما قدر يكمّل`;
        }
        if (lossText(lost) && Object.keys(lost).length) text += `\n🪦 خسارة: ${lossText(lost)}`;
        text += `\n\n⚔️ قوتك: ${fmtNum(power)} | قوة الوحش: ${fmtNum(roll)}`;
        save();
        await reply(text);
        return;
    }

    await reply('❌ الصيغة:\n*.مملكة مراحل* (عرض المرحلة الجاية)\n*.مملكة مراحل قاتل* (الهجوم)');
}


/* ───────── 🏹 الصيد: وحوش بتصنيفات F/E/C/B/A/S ───────── */
const HUNT_WAIT_WIN_MS  = 30 * MIN;   // بعد فوز: تقدر تصطاد بعد نصف ساعة
const HUNT_WAIT_LOSE_MS = 4 * HOUR;   // بعد هزيمة: وحش جديد بعد 4 ساعات
// من الأسهل للأصعب. نسبة الظهور: الأسهل 50%، وكل رتبة أعلى = نصف اللي قبلها
const HUNT_RANKS = [
    { rank: 'F', chance: 50,     power: 300,    points: 500,    names: ['أرنب شوكي', 'ضبع جائع', 'ثعبان صحراء'] },
    { rank: 'E', chance: 25,     power: 1000,   points: 1500,   names: ['دب جبلي', 'ذئب رمادي', 'نسر الصخور'] },
    { rank: 'C', chance: 12.5,   power: 4000,   points: 5000,   names: ['نمر الغابة', 'تمساح النهر', 'غوريلا'] },
    { rank: 'B', chance: 6.25,   power: 12000,  points: 15000,  names: ['فيل الحرب', 'وحيد القرن', 'تنين الجليد'] },
    { rank: 'A', chance: 3.125,  power: 35000,  points: 50000,  names: ['عنقاء النار', 'كراكن البحر', 'ذئب الرعد'] },
    { rank: 'S', chance: 1.5625, power: 90000,  points: 150000, names: ['تنين الأبدية', 'هيدرا الظلام', 'الوحش الأسطوري'] },
];
function rollHuntRank() {
    const total = HUNT_RANKS.reduce((a, r) => a + r.chance, 0);
    let x = Math.random() * total;
    for (const r of HUNT_RANKS) { if ((x -= r.chance) < 0) return r; }
    return HUNT_RANKS[0];
}
function spawnHunt() {
    const r = rollHuntRank();
    const name = r.names[Math.floor(Math.random() * r.names.length)];
    return { rank: r.rank, name, power: Math.round(r.power * rand(0.9, 1.1)), points: r.points };
}

async function handleHunt(sock, chatId, senderJid, args, message, k) {
    const reply = (text) => safeSend(sock, chatId, { text }, { quoted: message });
    const now = Date.now();
    k.hunt ||= { monster: null, nextAt: 0 };
    const action = normalizeAr(args[2] || '');
    const power = attackPower(k);

    // ── عرض / ظهور وحش ──
    if (!action) {
        if (k.hunt.monster) {
            const m = k.hunt.monster;
            await reply(`🏹 *وحش ظهر لك!*\n\n${m.name} — رتبة *${m.rank}*\n⚔️ قوته: ${fmtNum(m.power)}\n⚔️ قوة جيشك: ${fmtNum(power)}\n\n👉 اكتب *.مملكة صيد قاتل* للهجوم`);
            return;
        }
        if (now < k.hunt.nextAt) {
            await reply(`⏳ ما فيه وحش الحين — يظهر بعد *${fmtTime(k.hunt.nextAt - now)}*`);
            return;
        }
        if (armyTotal(k) <= 0) { await reply('❌ ما عندك جيش. درّب جنود أول: *.مملكة تدريب*'); return; }
        k.hunt.monster = spawnHunt();
        save();
        const m = k.hunt.monster;
        await reply(`🏹 *ظهر وحش!*\n\n${m.name} — رتبة *${m.rank}*\n⚔️ قوته: ${fmtNum(m.power)}\n⚔️ قوة جيشك: ${fmtNum(power)}\n🎁 المكافأة: ${fmtNum(m.points)} نقطة\n\n👉 اكتب *.مملكة صيد قاتل* للهجوم`);
        return;
    }

    // ── الهجوم ──
    if (action === normalizeAr('قاتل') || action === normalizeAr('هاجم')) {
        const m = k.hunt.monster;
        if (!m) { await reply('❌ ما فيه وحش ظاهر. اكتب *.مملكة صيد* أول'); return; }
        if (armyTotal(k) <= 0) { await reply('❌ ما عندك جيش. درّب جنود أول'); return; }

        const roll = m.power * rand(0.9, 1.1);
        const won = power >= roll;
        const lossFrac = won ? 0.08 : 0.4;
        const lost = applyLoss(k.army, lossFrac);
        k.hunt.monster = null;

        let text = `🏹 هجمت على *${m.name}* (${m.rank})\n\n`;
        if (won) {
            addCoins(jid(senderJid), m.points, chatId);
            for (const r of Object.keys(RES)) {
                const q = Math.floor(m.points / 200 * rand(0.5, 1.5));
                k.res[r] = Math.min(warehouseCap(k), (k.res[r] || 0) + q);
            }
            k.hunt.nextAt = now + HUNT_WAIT_WIN_MS;
            text += `🏆 *صدت الوحش!* +${fmtNum(m.points)} نقطة + موارد\n⏳ تقدر تصطاد بعد *30 دقيقة*`;
        } else {
            k.hunt.nextAt = now + HUNT_WAIT_LOSE_MS;
            text += `💀 *هربت!* الوحش كان أقوى\n⏳ وحش جديد بعد *4 ساعات*`;
        }
        if (Object.keys(lost).length) text += `\n🪦 خسارة: ${lossText(lost)}`;
        text += `\n\n⚔️ قوتك: ${fmtNum(power)} | قوة الوحش: ${fmtNum(roll)}`;
        save();
        await reply(text);
        return;
    }

    await reply('❌ الصيغة:\n*.مملكة صيد* (يظهر وحش)\n*.مملكة صيد قاتل* (الهجوم)');
}

// هل الشخص موجود بالقروب الحالي؟ (يطابق الرقم حتى لو الاسم بصيغة LID)
async function isInChat(sock, chatId, targetJid) {
    if (!String(chatId).endsWith('@g.us')) return false;
    try {
        const meta = await sock.groupMetadata(chatId);
        const digits = String(targetJid).split('@')[0].split(':')[0];
        return (meta?.participants || []).some(p =>
            [p.id, p.phoneNumber, p.lid].filter(Boolean)
                .some(x => String(x).split('@')[0].split(':')[0] === digits)
        );
    } catch (e) {
        return false; // ما نقدر نتحقق = ما نسمح بالهجوم
    }
}
function sameAllianceJids(a, b) {
    const x = findAlliance(a), y = findAlliance(b);
    return !!x && !!y && x.name === y.name;
}

const KINGDOM_GUIDE = `👑 *تعليمات المملكة*

*الأساسيات*
• .مملكة — حالة المملكة والقائمة
• .مملكة جمع — جمع الموارد من المباني
• .مملكة تطوير — ترقية المباني (8 مستويات)
• .مملكة تدريب — تدريب الجنود
• .مملكة جيش | .مملكة وحدات | .مملكة تطوير جنود
• .مملكة عرض @شخص — عرض مملكة شخص

*الموارد*
• خشب، حجر، حديد، طعام. المباني تنتجها، والمخزن يحدد السعة

*القتال ⚔️*
• .مملكة هجوم @شخص — الهدف لازم يكون بنفس القروب
• الحلفاء ما يهاجمون بعض
• الخسارة تشمل جزء من الجيش، وبعد الهجوم ينتظر جيشك فترة
• .مملكة زعيم — الزعماء (مكافآت كبيرة)

*التحالف 🤝*
• .مملكة تحالف — إدارة التحالف
• .مملكة تحالف غارة @شخص — غارة على خصم خارج التحالف

*الأبطال والعناصر*
• .مملكة ابطال — أبطال يزيدون الهجوم والدفاع (حد أقصى 40%)
• .مملكة عناصر — أغراض مؤقتة وصناديق موارد

*المراحل (100) 🗺️*
• .مملكة مراحل — المرحلة الجاية وقوة الوحش
• .مملكة مراحل قاتل — الهجوم
• كل 10 مراحل زعيم بمكافأة 4 أضعاف

*الصيد 🏹*
• .مملكة صيد — يظهر وحش
• .مملكة صيد قاتل — الهجوم
• الرتب من F (الأسهل) إلى S (الأصعب)
• بعد الفوز تنتظر 30 دقيقة، بعد الهزيمة 4 ساعات`;

async function handleKingdom(sock, chatId, senderJid, rawText, message) {
    if (!await requireReg(sock, chatId, senderJid, message)) return;
    const args = rawText.trim().split(/\s+/);
    const sub = (args[1] || '').trim();
    const reply = (text, extra = {}) => safeSend(sock, chatId, { text, ...extra }, { quoted: message });
    if (normalizeAr(sub) === normalizeAr('تعليمات')) { await reply(KINGDOM_GUIDE); return; }
    const k = getKingdom(senderJid);

    // 🛡️ قواعد الهجوم: الهدف لازم يكون بنفس القروب، والحلفاء ما يهاجمون بعض
    {
        const isAttack = sub === 'هجوم' || (sub === 'تحالف' && normalizeAr(args[2]) === normalizeAr('غارة'));
        if (isAttack) {
            const t = targetFromMessage(message);
            if (t) {
                const tn = jid(t);
                if (!(await isInChat(sock, chatId, tn))) {
                    await reply('🚫 ما تقدر تهاجم شخص مو موجود بهالقروب.');
                    return;
                }
                if (sameAllianceJids(senderJid, tn)) {
                    await reply('🤝 هذا حليفك من نفس التحالف — ما تقدر تهاجمه!');
                    return;
                }
            }
        }
    }
    const u = getUser(senderJid);
    const me = jid(senderJid);
    if (chatId.endsWith('@g.us')) touchGroup(chatId, sock);

    // ── الأبطال ──
    if (normalizeAr(sub) === normalizeAr('عناصر') || normalizeAr(sub) === normalizeAr('عنصر')) {
        await handleItemCommand(sock, chatId, senderJid, args, message, k);
        return;
    }

    if (normalizeAr(sub) === 'ابطال' || sub === 'بطل') {
        await handleHeroCommand(sock, chatId, senderJid, args, message, k);
        return;
    }

    // ── التحالفات ──
    if (sub === 'تحالف') {
        await handleAllianceCommand(sock, chatId, senderJid, args, message, k);
        return;
    }

    // ── الصيد: .مملكة صيد [قاتل] ──
    if (normalizeAr(sub) === normalizeAr('صيد')) {
        await handleHunt(sock, chatId, senderJid, args, message, k);
        return;
    }

    // ── المراحل: .مملكة مراحل [قاتل] ──
    if (normalizeAr(sub) === normalizeAr('مراحل') || normalizeAr(sub) === normalizeAr('مرحلة')) {
        await handleStages(sock, chatId, senderJid, args, message, k);
        return;
    }

    // ── الزعماء: .مملكة زعيم [هجوم] أو .مملكة هجوم زعيم ──
    if (sub === 'زعيم' || (sub === 'هجوم' && normalizeAr(args[2]) === 'زعيم')) {
        await handleBossCommand(sock, chatId, senderJid, args, message, k);
        return;
    }

    // ── الحالة ──
    if (!sub || ['حالة', 'مملكتي', 'مملكة'].includes(sub)) {
        const cap = warehouseCap(k);
        const resLine = Object.entries(RES).map(([r, v]) => `${v.emoji} ${k.res[r] || 0}/${cap}`).join('  ');
        const ready = Object.keys(RES).some(r => (k.pending[r] || 0) >= 1);
        const peace = k.peaceUntil > Date.now() ? `🕊️ حماية: ${fmtTime(k.peaceUntil - Date.now())}` : '⚔️ حماية: لا';
        await reply(
`╭─「 🏰 *${k.name || `مملكة ${u.nickname}`}* 」─╮
│ 👤 ${u.nickname}
│ 💰 نقاط المتجر: *${u.coins}*
│ 🏆 الكؤوس: *${k.trophies}* (✅ ${k.wins} | ❌ ${k.losses})
│ ${resLine}
│ 🏰 القلعة: مستوى *${k.levels.castle}*
│ ⚔️ الجيش: *${armyTotal(k)}*/${armyCap(k)} (+${trainingTotal(k)} تحت التدريب)
│ 💥 هجوم: *${Math.round(attackPower(k))}* | 🛡️ دفاع: *${Math.round(defensePower(k))}*
│ 🤝 ${(() => { const a = findAlliance(me); return a ? `${a.name} (م${a.level})` : 'بدون تحالف'; })()}
│ 🦸 ${heroStatusLine(k)}
│ ${peace}${ready ? '\n│ 📥 فيه إنتاج جاهز للجمع!' : ''}
╰──────────────────

🏗️ *.مملكة مباني*
📥 *.مملكة جمع*
⚔️ *.مملكة جيش*   🎖️ *.مملكة وحدات*
🔥 *.مملكة تطوير جنود*
👹 *.مملكة زعيم*   🤝 *.مملكة تحالف*
🦸 *.مملكة ابطال*
📘 *.مملكة تعليمات* — شرح كامل
🗺️ *.مملكة مراحل*   🏹 *.مملكة صيد*
🧰 *.مملكة عناصر*
🗡️ *.مملكة هجوم @شخص*
🔍 *.مملكة عرض @شخص*
🏆 *.مملكة ترتيب*   📜 *.مملكة سجل*
🛒 *.مملكة سوق*   📋 *.مملكة مهام*
🤝 *.مملكة قايض*   ✏️ *.مملكة اسم <الاسم>*`);
        return;
    }

    // ── المباني ──
    if (sub === 'مباني' || sub === 'مخزن') {
        const cap = warehouseCap(k);
        const lines = Object.entries(BUILDINGS).map(([type, b]) => {
            const lvl = k.levels[type];
            let line = `${b.emoji} *${b.name}* — مستوى *${lvl}* (${buildingEffect(type, lvl)})`;
            if (lvl < MAX_LEVEL) {
                const c = upgradeCost(type, lvl + 1);
                line += `\n   ⬆️ ${costLine(c)}`;
            } else line += '\n   ✅ أقصى مستوى';
            return line;
        });
        const stock = Object.entries(RES).map(([r, v]) => `${v.emoji} ${r}: *${k.res[r] || 0}*/${cap}`).join('\n');
        await reply(`🏗️ *مباني المملكة*\n\n${lines.join('\n\n')}\n\n📦 *المخزون:*\n${stock}\n\n💡 *.مملكة تطوير <المبنى>*\n(المباني ما تتعدى مستوى القلعة)`);
        return;
    }

    // ── الجمع ──
    if (sub === 'جمع') {
        const cap = warehouseCap(k);
        const lines = [];
        for (const r of Object.keys(RES)) {
            const have = k.res[r] || 0;
            const room = Math.max(0, cap - have);
            const take = Math.min(Math.floor(k.pending[r] || 0), room);
            if (take > 0) {
                k.res[r] = have + take;
                k.pending[r] -= take;
                lines.push(`${RES[r].emoji} ${r} ×${take}`);
            }
        }
        if (!lines.length) {
            await reply('📥 ما فيه إنتاج جاهز الآن أو المستودع ممتلئ — طوّره أو صرف موارد.');
            return;
        }
        bump(k, 'collect');
        save();
        await reply(`📥 *تم جمع الإنتاج!*\n\n${lines.join('\n')}`);
        return;
    }

    // ── التطوير ──
    if (sub === 'تطوير') {
        // ── تطوير الجنود: .مملكة تطوير جنود [وحدة] ──
        const unitWords = ['جنود', 'الجنود', 'جندي', 'وحدات', 'الوحدات', 'جيش', 'الجيش'].map(normalizeAr);
        if (unitWords.includes(normalizeAr(args[2]))) {
            const ukey = resolveUnit(args.slice(3).join(' '));
            if (!ukey) {
                const lines = Object.entries(UNITS).map(([un, v]) => {
                    const lvl = unitLevel(k, un);
                    if (k.levels.castle < v.castle) return `🔒 *${un}* — تحتاج قلعة ${v.castle}`;
                    const head = `${v.emoji} *${un}* — مستوى *${lvl}* (+${Math.round(UNIT_LEVEL_BONUS * 100 * (lvl - 1))}%)`;
                    return lvl >= UNIT_MAX_LEVEL
                        ? `${head}\n   ✅ أقصى مستوى`
                        : `${head}\n   ⬆️ ${costLine(unitUpgradeCost(un, lvl + 1))}`;
                });
                await reply(`🔥 *تطوير الجنود*\nكل مستوى = +${Math.round(UNIT_LEVEL_BONUS * 100)}% هجوم ودفاع للوحدة\n\n${lines.join('\n\n')}\n\n💡 *.مملكة تطوير جنود <الوحدة>*\n(مستوى الوحدة ما يتعدى مستوى القلعة)`);
                return;
            }
            const unit = UNITS[ukey];
            const lvl = unitLevel(k, ukey);
            if (k.levels.castle < unit.castle) { await reply(`🔒 ${ukey} تحتاج القلعة مستوى ${unit.castle}.`); return; }
            if (lvl >= UNIT_MAX_LEVEL) { await reply(`✅ ${unit.emoji} ${ukey} وصل أقصى مستوى (${UNIT_MAX_LEVEL}).`); return; }
            const next = lvl + 1;
            if (next > k.levels.castle) {
                await reply(`🏰 لازم تطوّر *القلعة* أولاً — مستوى الوحدة ما يتعدى مستوى القلعة (${k.levels.castle}).`);
                return;
            }
            const cost = unitUpgradeCost(ukey, next);
            if (getUserCoins(senderJid) < cost.coins || !hasMats(k, cost)) {
                await reply(`❌ متطلبات تطوير ${unit.emoji} ${ukey} للمستوى ${next}:\n${costLine(cost)}`);
                return;
            }
            if (!removeCoins(senderJid, cost.coins)) { await reply('❌ نقاطك ما تكفي.'); return; }
            takeMats(k, cost);
            k.unitLevels[ukey] = next;
            save();
            const pct = Math.round(UNIT_LEVEL_BONUS * 100 * (next - 1));
            await reply(`🔥 تم تطوير ${unit.emoji} *${ukey}* إلى المستوى *${next}*!\n⚔️ هجوم: ${(unit.atk * unitMult(k, ukey)).toFixed(1)} | 🛡️ دفاع: ${(unit.def * unitMult(k, ukey)).toFixed(1)} (+${pct}%)`);
            return;
        }
        const type = resolveBuilding(args.slice(2).join(' '));
        if (!type) {
            const list = Object.entries(BUILDINGS).map(([t, b]) => `• ${b.emoji} ${b.name}`).join('\n');
            await reply(`❌ اكتب اسم المبنى:\n${list}\n\nمثال: *.مملكة تطوير ثكنات*`);
            return;
        }
        const b = BUILDINGS[type];
        const lvl = k.levels[type];
        if (lvl >= MAX_LEVEL) { await reply(`✅ ${b.emoji} ${b.name} وصل أقصى مستوى (${MAX_LEVEL}).`); return; }
        const next = lvl + 1;
        if (type !== 'castle' && next > k.levels.castle) {
            await reply(`🏰 لازم تطوّر *القلعة* أولاً — المباني ما تتعدى مستوى القلعة (${k.levels.castle}).`);
            return;
        }
        const cost = upgradeCost(type, next);
        if (getUserCoins(senderJid) < cost.coins || !hasMats(k, cost)) {
            await reply(`❌ متطلبات المستوى ${next}:\n${costLine(cost)}`);
            return;
        }
        if (!removeCoins(senderJid, cost.coins)) { await reply('❌ نقاطك ما تكفي.'); return; }
        takeMats(k, cost);
        k.levels[type] = next;
        save();
        await reply(`🚀 تم تطوير ${b.emoji} *${b.name}* إلى المستوى *${next}*!\n${buildingEffect(type, next)}`);
        return;
    }

    // ── الجيش ──
    if (sub === 'جيش') {
        const owned = Object.entries(k.army).filter(([, n]) => n > 0)
            .map(([un, n]) => `${UNITS[un].emoji} ${un} (م${unitLevel(k, un)}): *${n}*`).join('\n') || 'ما عندك جنود — درّب بـ *.مملكة تدريب*';
        const queue = k.training.length
            ? '\n\n⏳ *تحت التدريب:*\n' + k.training.map(t => `${UNITS[t.unit].emoji} ${t.unit} ×${t.qty} — ${fmtTime(t.readyAt - Date.now())}`).join('\n')
            : '';
        await reply(`⚔️ *جيشك* — ${armyTotal(k)}/${armyCap(k)}\n\n${owned}${queue}\n\n💥 هجوم: *${Math.round(attackPower(k))}* | 🛡️ دفاع: *${Math.round(defensePower(k))}*\n💡 *.مملكة تدريب <وحدة> <عدد>*`);
        return;
    }

    if (sub === 'وحدات') {
        const lines = Object.entries(UNITS).map(([un, v]) => {
            const locked = k.levels.castle < v.castle;
            return `${locked ? '🔒' : v.emoji} *${un}* (م${unitLevel(k, un)}) — ⚔️${(v.atk * unitMult(k, un)).toFixed(0)} 🛡️${(v.def * unitMult(k, un)).toFixed(0)} | ⏱️${v.time}ث\n   ${costLine(v.cost)}${locked ? ` | يحتاج قلعة ${v.castle}` : ''}${unitTraits(v).map(x => `\n   ${x}`).join('')}`;
        });
        await reply(`🎖️ *وحدات الجيش*\n\n${lines.join('\n\n')}\n\n💡 *.مملكة تدريب <وحدة> <عدد>*`);
        return;
    }

    // ── التدريب ──
    if (sub === 'تدريب') {
        const rest = args.slice(2);
        const qtyStr = (rest.length > 1 && /^\d+$/.test(rest[rest.length - 1])) ? rest.pop() : '1';
        const key = resolveUnit(rest.join(' '));
        const qty = safeQty(qtyStr, 1000);
        const unit = key ? UNITS[key] : null;
        if (!unit) { await reply('❌ وحدة غير موجودة. استخدم *.مملكة وحدات*'); return; }
        if (k.levels.castle < unit.castle) { await reply(`🔒 ${key} تحتاج القلعة مستوى ${unit.castle}.`); return; }
        if (k.training.length >= MAX_QUEUE) { await reply('⏳ طابور التدريب ممتلئ — انتظر لين تخلص دفعة.'); return; }
        if (armyTotal(k) + trainingTotal(k) + qty > armyCap(k)) {
            await reply(`⚔️ سعة الجيش ما تكفي (${armyTotal(k) + trainingTotal(k)}/${armyCap(k)}) — طوّر الثكنات.`);
            return;
        }
        const cost = scaleCost(unit.cost, qty);
        if (getUserCoins(senderJid) < cost.coins || !hasMats(k, cost)) {
            await reply(`❌ تدريب ${qty} ${key} يحتاج:\n${costLine(cost)}`);
            return;
        }
        if (!removeCoins(senderJid, cost.coins)) { await reply('❌ نقاطك ما تكفي.'); return; }
        takeMats(k, cost);
        const lastReady = k.training.reduce((m, t) => Math.max(m, t.readyAt), Date.now());
        const readyAt = lastReady + qty * unit.time * 1000 * trainTimeMult(k);
        k.training.push({ unit: key, qty, readyAt });
        bump(k, 'train', qty);
        allianceBump(findAlliance(me), 'train', qty);
        save();
        await reply(`🪖 بدأ تدريب ${unit.emoji} *${key} ×${qty}*\n⏱️ جاهزين بعد ${fmtTime(readyAt - Date.now())}\n💰 -${cost.coins} نقطة`);
        return;
    }

    // ── الهجوم ──
    if (sub === 'هجوم') {
        const target = targetFromMessage(message);
        if (!target) { await reply('❌ منشن الشخص أو رد على رسالته.\nمثال: *.مملكة هجوم @شخص*'); return; }
        const tn = jid(target);
        if (tn === me) { await reply('❌ ما تقدر تهاجم نفسك 😄'); return; }
        if (!isRegistered(tn)) { await reply('❌ الشخص غير مسجل في المتجر.'); return; }
        if (armyTotal(k) <= 0) { await reply('⚔️ ما عندك جنود جاهزين — درّب جيش أولاً.'); return; }
        const myAl = findAlliance(me), tAl = findAlliance(tn);
        if (myAl && tAl && myAl.id === tAl.id) { await reply('🤝 هذا حليفك من نفس التحالف — ما تقدر تهاجمه!'); return; }
        const now = Date.now();
        if (now - k.lastAttackAt < ATTACK_COOLDOWN) {
            await reply(`⏳ جيشك يرتاح — تقدر تهاجم بعد ${fmtTime(ATTACK_COOLDOWN - (now - k.lastAttackAt))}`);
            return;
        }
        const tk = getKingdom(tn);
        if (tk.peaceUntil > now) {
            await reply(`🕊️ مملكة ${nick(tn)} تحت الحماية — ${fmtTime(tk.peaceUntil - now)} متبقية.`);
            return;
        }

        const siege = siegePower(k.army) * siegeMult(k);
        const atk = attackPower(k) * (0.9 + Math.random() * 0.2);
        // الدفاع المشترك: حلفاء الضحية يدخلون المعركة معه
        const { units: defUnits, def: defRaw } = defenseSetup(tn, tAl, siege, false);
        const pierce = pierceFrac(k.army);
        const def = defRaw * (1 - pierce);
        const won = atk > def;
        const { aFrac, dFrac } = battleFractions(atk, def, won);

        const aLost = lossK(k, aFrac);
        const dLost = lossK(tk, dFrac);
        const allyHelpers = defUnits.filter(u => u.j !== tn);
        let allyLostTotal = 0;
        for (const u of allyHelpers) {
            const l = lossK(u.k, dFrac * u.share);
            allyLostTotal += Object.values(l).reduce((a, b) => a + b, 0);
            woundHeroes(u.k, heroLossFrac(dFrac * u.share, !won));
        }
        const aHero = woundHeroes(k, heroLossFrac(aFrac, won));
        const dHero = woundHeroes(tk, heroLossFrac(dFrac, !won));

        let lootCoins = 0;
        const lootRes = {};
        if (won) {
            // الغنيمة: رقم عشوائي بين LOOT_MIN و LOOT_MAX (نفس القاعدة لو الضحية عنده حلفاء أو لا)،
            // تنسرق من نقاط الضحية — وإذا رصيده أقل تاخذ اللي عنده
            const roll = Math.round((LOOT_MIN + Math.floor(Math.random() * (LOOT_MAX - LOOT_MIN + 1))) * lootBoostMult(k));
            const want = Math.min(roll, getUserCoins(tn));
            if (want > 0 && removeCoins(tn, want)) {
                addCoins(senderJid, want, chatId);
                lootCoins = want;
            }
            for (const r of Object.keys(RES)) {
                const take = Math.floor((tk.res[r] || 0) * LOOT_RES_PCT);
                if (take > 0) { tk.res[r] -= take; k.res[r] = (k.res[r] || 0) + take; lootRes[r] = take; }
            }
        }

        // كؤوس وإحصائيات
        if (won) {
            k.trophies += WIN_TROPHIES; k.wins++;
            tk.trophies = Math.max(0, tk.trophies - LOSE_TROPHIES); tk.defLosses++;
            tk.peaceUntil = now + PEACE_AFTER_RAID;
        } else {
            k.trophies = Math.max(0, k.trophies - LOSE_TROPHIES); k.losses++;
            tk.trophies += LOSE_TROPHIES; tk.defWins++;
            for (const u of allyHelpers) u.k.trophies += 8; // مكافأة الحلفاء على الصد
            if (tAl) allianceBump(tAl, 'defend');
        }
        k.lastAttackAt = now;
        k.peaceUntil = 0; // الهجوم يلغي حماية المهاجم
        bump(k, 'attack');
        if (won) bump(k, 'win');

        const an = nick(me), dn = nick(tn);
        pushHistory(k,  { t: now, type: 'attack',  vs: dn, won,  coins: lootCoins });
        pushHistory(tk, { t: now, type: 'defense', vs: an, won: !won, coins: -lootCoins });
        save();

        const allyLine = allyHelpers.length
            ? `\n🤝 *حلفاء ${dn} تدخلوا:* ${allyHelpers.slice(0, 4).map(u => nick(u.j)).join('، ')}${allyHelpers.length > 4 ? '…' : ''}\n☠️ خسائر الحلفاء: ${allyLostTotal} جندي`
            : '';
        const lootLine = won
            ? `\n💰 الغنيمة: *${lootCoins}* نقطة${Object.keys(lootRes).length ? ' + ' + Object.entries(lootRes).map(([r, n]) => `${RES[r].emoji}×${n}`).join(' ') : ''}`
            : '';
        const trophyLine = won
            ? `\n🏆 ${an}: +${WIN_TROPHIES} | ${dn}: -${LOSE_TROPHIES}\n🕊️ ${dn} تحت الحماية ${PEACE_AFTER_RAID / MIN} دقيقة`
            : `\n🏆 ${an}: -${LOSE_TROPHIES} | ${dn}: +${LOSE_TROPHIES}`;
        await reply(
`⚔️ *معركة!*
${an} 🆚 ${dn}
━━━━━━━━━━━━
💥 قوة الهجوم: *${Math.round(atk)}*
🛡️ قوة الدفاع: *${Math.round(def)}*${pierce > 0 ? ` (🔮 اختراق -${Math.round(pierce * 100)}%)` : ''}
━━━━━━━━━━━━
${won ? `🏆 *انتصر ${an}!*` : `💀 *فشل هجوم ${an}!* صمد ${dn}`}
☠️ خسائر ${an}: ${lossText(aLost)}
☠️ خسائر ${dn}: ${lossText(dLost)}${aHero.length ? `\n🦸 ${an}: ${heroReport(aHero)}` : ''}${dHero.length ? `\n🦸 ${dn}: ${heroReport(dHero)}` : ''}${allyLine}${lootLine}${trophyLine}`);
        return;
    }

    // ── استطلاع مملكة ──
    if (sub === 'عرض') {
        const target = targetFromMessage(message);
        const tn = target ? jid(target) : me;
        if (!isRegistered(tn)) { await reply('❌ الشخص غير مسجل في المتجر.'); return; }
        const tk = getKingdom(tn);
        const approx = Math.round(armyTotal(tk) / 10) * 10;
        const peace = tk.peaceUntil > Date.now() ? `🕊️ حماية ${fmtTime(tk.peaceUntil - Date.now())}` : '⚔️ بدون حماية';
        await reply(
`🔍 *${tk.name || `مملكة ${nick(tn)}`}*
👤 ${nick(tn)}
🏰 القلعة: *${tk.levels.castle}* | 🛡️ الأسوار: *${tk.levels.walls}*
⚔️ الجيش: ~*${approx}* جندي
🏆 الكؤوس: *${tk.trophies}* (✅ ${tk.wins} | ❌ ${tk.losses})
${peace}`);
        return;
    }

    // ── الترتيب ──
    if (sub === 'ترتيب') {
        const parts = await groupParticipants(sock, chatId);
        const d = load();
        const rows = Object.entries(d.kingdoms)
            .filter(([j]) => isRegistered(j) && (!parts || parts.some(p => jidMatches(p, j))))
            .map(([j, kk]) => ({ j, trophies: kk.trophies || 0, power: Math.round(attackPower(kk)) }))
            .sort((a, b) => b.trophies - a.trophies || b.power - a.power)
            .slice(0, 10);
        if (!rows.length) { await reply('🏆 ما في ممالك بهذا القروب بعد!'); return; }
        const medals = ['🥇', '🥈', '🥉'];
        const lines = rows.map((r, i) => `${medals[i] || `${i + 1}.`} *${nick(r.j)}* — 🏆 ${r.trophies} | 💥 ${r.power}`);
        await reply(`🏆 *صدارة الممالك*\n\n${lines.join('\n')}`);
        return;
    }

    // ── سجل المعارك ──
    if (sub === 'سجل') {
        if (!k.history.length) { await reply('📜 ما عندك معارك بعد.'); return; }
        const lines = k.history.slice(0, 8).map(h => {
            const ago = fmtTime(Date.now() - h.t);
            const icon = h.won ? '✅' : '❌';
            const what = h.type === 'attack' ? `هاجمت ${h.vs}` : `${h.vs} هاجمك`;
            const coins = h.coins ? ` (${h.coins > 0 ? '+' : ''}${h.coins}💰)` : '';
            return `${icon} ${what}${coins} — قبل ${ago}`;
        });
        await reply(`📜 *آخر معاركك*\n\n${lines.join('\n')}`);
        return;
    }

    // ── تسمية المملكة ──
    if (sub === 'اسم') {
        const name = args.slice(2).join(' ').replace(/@\d+/g, '').trim().slice(0, 24);
        if (!name) { await reply('❌ اكتب الاسم\nمثال: *.مملكة اسم مملكة الأسود*'); return; }
        k.name = name;
        save();
        await reply(`👑 تم تسمية مملكتك: *${name}*`);
        return;
    }

    // ── السوق ──
    if (sub === 'سوق') {
        const lines = Object.entries(RES).map(([r, v]) => `${v.emoji} *${r}* — بيع *${v.sell}* | شراء *${v.buy}*`);
        await reply(`🛒 *سوق المملكة*\n\n${lines.join('\n')}\n\n*.مملكة بيع <مورد> <عدد>*\n*.مملكة شراء <مورد> <عدد>*`);
        return;
    }

    if (sub === 'بيع' || sub === 'شراء') {
        const rest = args.slice(2);
        const qtyStr = (rest.length > 1 && /^\d+$/.test(rest[rest.length - 1])) ? rest.pop() : '1';
        const key = resolveRes(rest.join(' '));
        const qty = safeQty(qtyStr);
        if (!key) { await reply('❌ المورد غير موجود. استخدم *.مملكة سوق*'); return; }
        const r = RES[key];
        if (sub === 'بيع') {
            const have = k.res[key] || 0;
            if (have < qty) { await reply(`❌ عندك فقط ${have}.`); return; }
            k.res[key] = have - qty;
            addCoins(senderJid, r.sell * qty);
            save();
            await reply(`💰 بعت ${r.emoji} *${key} ×${qty}*\n+${r.sell * qty} نقطة`);
        } else {
            const cost = r.buy * qty;
            if ((k.res[key] || 0) + qty > warehouseCap(k)) { await reply('📦 المستودع ما يتسع — طوّره أو قلل الكمية.'); return; }
            if (!removeCoins(senderJid, cost)) { await reply(`❌ تحتاج ${cost} نقطة.`); return; }
            k.res[key] = (k.res[key] || 0) + qty;
            save();
            await reply(`🛒 اشتريت ${r.emoji} *${key} ×${qty}*\n💰 -${cost} نقطة`);
        }
        return;
    }

    // ── المهام اليومية ──
    if (sub === 'مهام') {
        ensureDaily(k);
        const claim = args[2] === 'استلام';
        const done = [];
        const lines = MISSIONS.map(m => {
            const p = Math.min(k.daily.prog[m.id] || 0, m.need);
            const complete = p >= m.need;
            const claimed = !!k.daily.claimed[m.id];
            if (claim && complete && !claimed) {
                k.daily.claimed[m.id] = true;
                if (m.reward.coins) addCoins(senderJid, m.reward.coins, chatId);
                for (const [r, v] of Object.entries(m.reward)) if (RES[r]) k.res[r] = (k.res[r] || 0) + v;
                done.push(m);
            }
            const state = k.daily.claimed[m.id] ? '✅ مُستلمة' : (complete ? '🎁 جاهزة للاستلام' : `${p}/${m.need}`);
            return `• ${m.label} — ${state}\n   🎁 ${costLine(m.reward)}`;
        });
        if (done.length) save();
        const head = done.length ? `🎉 استلمت ${done.length} مكافأة!\n\n` : '';
        await reply(`${head}📋 *مهام المملكة اليومية*\n\n${lines.join('\n')}\n\n💡 *.مملكة مهام استلام*`);
        return;
    }

    // ── المقايضة ──
    if (sub === 'قايض') {
        const target = targetFromMessage(message);
        if (!target) { await reply('❌ منشن الشخص الذي تريد مقايضته.'); return; }
        const tn = jid(target);
        if (!isRegistered(tn)) { await reply('❌ الشخص غير مسجل في المتجر.'); return; }
        if (tn === me) { await reply('❌ ما تقدر تقايض نفسك.'); return; }
        const m = args.slice(2).join(' ').replace(/@\d+/g, '').trim().match(/^(\S+)\s+(\d+)\s+مقابل\s+(\S+)\s+(\d+)$/i);
        if (!m) { await reply('❌ الصيغة:\n*.مملكة قايض @شخص مورد كمية مقابل مورد كمية*\nمثال: *.مملكة قايض @شخص خشب 50 مقابل حديد 10*'); return; }
        const give = resolveRes(m[1]), want = resolveRes(m[3]);
        const q1 = safeQty(m[2]), q2 = safeQty(m[4]);
        if (!give || !want) { await reply('❌ أحد الموارد غير موجود.'); return; }
        if ((k.res[give] || 0) < q1) { await reply('❌ ما عندك الكمية المطلوبة.'); return; }
        const tk = getKingdom(tn);
        if ((tk.res[want] || 0) < q2) { await reply('❌ الطرف الثاني لا يملك المورد المطلوب حالياً.'); return; }
        const d = load();
        for (const [id, o] of Object.entries(d.offers)) if (o.expiresAt <= Date.now()) delete d.offers[id];
        d.offers[`${me}:${Date.now()}`] = { from: me, to: tn, give, want, giveQty: q1, wantQty: q2, chatId, expiresAt: Date.now() + 5 * MIN };
        save();
        await reply(
            `🤝 *عرض مقايضة!*\n\n${nick(me)} يعطي ${RES[give].emoji} ${q1} ${give}\nمقابل ${RES[want].emoji} ${q2} ${want} من @${tn.split('@')[0]}\n\n@${tn.split('@')[0]} اكتب: *.مملكة قبول* خلال 5 دقائق.`,
            { mentions: [tn] }
        );
        return;
    }

    if (sub === 'قبول') {
        const d = load();
        const offers = Object.entries(d.offers).filter(([, o]) => o.to === me && o.chatId === chatId && o.expiresAt > Date.now());
        if (!offers.length) { await reply('❌ ما عندك عرض مقايضة صالح.'); return; }
        const [offerId, offer] = offers.sort((a, b) => b[1].expiresAt - a[1].expiresAt)[0];
        const from = getKingdom(offer.from), to = k;
        if ((from.res[offer.give] || 0) < offer.giveQty || (to.res[offer.want] || 0) < offer.wantQty) {
            delete d.offers[offerId]; save();
            await reply('❌ العرض لم يعد صالحاً لأن أحد الطرفين نقصت موارده.');
            return;
        }
        from.res[offer.give] -= offer.giveQty; to.res[offer.give] = (to.res[offer.give] || 0) + offer.giveQty;
        to.res[offer.want] -= offer.wantQty;   from.res[offer.want] = (from.res[offer.want] || 0) + offer.wantQty;
        delete d.offers[offerId];
        save();
        await reply(`🤝 تمت المقايضة بنجاح!\n\n${RES[offer.give].emoji} ${offer.giveQty} ${offer.give} ↔️ ${RES[offer.want].emoji} ${offer.wantQty} ${offer.want}`);
        return;
    }

    await reply('❌ أمر مملكة غير معروف.\nاكتب *.مملكة* لعرض القائمة.');
}

// ── التصفية الإجبارية (قرض متأخر): تبيع موارد المملكة بـ 60% من سعر البيع ──
function liquidateKingdom(rawJid, amount) {
    const d = load();
    const k = d.kingdoms[jid(rawJid)];
    if (!k || amount <= 0) return 0;
    let got = 0;
    for (const r of Object.keys(RES)) {
        const need = amount - got;
        if (need <= 0) break;
        const per = Math.max(1, Math.floor(RES[r].sell * 0.6));
        const have = Math.floor(k.res[r] || 0);
        const q = Math.min(have, Math.ceil(need / per));
        if (q > 0) { k.res[r] -= q; got += q * per; }
    }
    if (got > 0) save();
    return got;
}

module.exports = { liquidateKingdom, handleKingdom, deleteKingdomData, flushPendingSave, noteGroupSock, _schedulerTick: schedulerTick };
