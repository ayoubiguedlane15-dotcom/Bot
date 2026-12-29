/**
 * 🥤 مصنعي 2.0
 *
 * 8 أنواع مشروبات (نوع لكل مستوى خط)، وكل نوع له سلسلته الخاصة:
 *   سوق (مواد) ← انتاج <نوع> (خام) ← عبوات <نوع> ← تعبئة <نوع> (⏳ بمؤقت) ← شحن <نوع> (تبيع وتدخل النقاط)
 * - حجم الدفعة (انتاج / عبوات / تعبئة) = 2 + 2 × مستوى الإدارة
 * - التعبئة دفعة وحدة بنفس الوقت، تخلص بالوقت الحقيقي (تنزل المستودع أول ما تفتح المصنع)
 * - نفس ملف البيانات factoryData.json (المخزون القديم يتحول لنظام الأنواع الجديد)
 */
const fs = require('fs');
const path = require('path');
const { atomicWriteFileSync, atomicWriteFile } = require('../lib/atomicWrite');
const { isRegistered, getUser, getUserCoins, addCoins, removeCoins, normalizeShopJid } = require('../lib/shopDb');
const { safeSend } = require('../lib/safeSend');
const engagement = require('../lib/engagement');
const { requestDelete, confirmDelete } = require('../lib/deleteConfirm');

const DATA_PATH = path.join(__dirname, '../data/factoryData.json');

// ============================================================
// الإعدادات
// ============================================================
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const MAX_LEVEL = 8;
const MATERIAL_CAP = 300;
const ECON_SCALE = 10;                       // مضاعف الترقيات والشاحنات (عدّله من هنا)
const TRUCK_PRICE = 200 * ECON_SCALE;
const DAILY_PROFIT_CAP = 1_600_000;          // أقصى ربح باليوم من المصنع (الربح = البيع − تكلفة الخام والعبوة)
const SALE_ADMIN_STEP = 0.05;
const UPGRADE_DISCOUNT_STEP = 0.05;
const UPGRADE_DISCOUNT_MAX = 0.35;
const TRUCK_SALE_BONUS = 0.10;
const FORCED_SALE = 0.6;
const WORKER_PRICE = 20_000;                 // سعر العامل لمدة 24 ساعة
const WORKER_MAX = 6;                        // أقصى عمال بنفس الوقت
const WORKER_REDUCE = 0.05;                  // كل عامل يقصّر وقت التعبئة 5%
const WORKER_TTL = 24 * HOUR;                // مدة عقد العامل
const ORDER_TTL_MS = DAY;
const OFFER_TTL_MS = 5 * MIN;

// المواد (أسعار السوق ×80)
const MATERIALS = {
    'ماء':         { emoji: '💧', buy: 400,  needLine: 1 },
    'سكر':         { emoji: '🧂', buy: 800,  needLine: 1 },
    'نكهة':        { emoji: '🍓', buy: 1200, needLine: 1 },
    'كربون':       { emoji: '🫧', buy: 800,  needLine: 1 },
    'ألومنيوم':    { emoji: '🥫', buy: 960,  needLine: 1 },
    'فواكه':       { emoji: '🍊', buy: 1600, needLine: 3 },
    'مكونات سرية': { emoji: '✨', buy: 6400, needLine: 6 },
};

// الأنواع الثمانية: [الاسم، الإيموجي، مستوى الخط، سعر البيع، مدة التعبئة بالدقايق، وصفة الخام]
// وصفة العبوة = ألومنيوم × رقم النوع (1..8)
const TYPE_DEFS = [
    ['جاهز', '🥤', 1, 6737,  3.75, { 'ماء': 2, 'سكر': 1, 'نكهة': 1, 'كربون': 1 }],
    ['غازي', '🫧', 2, 9337,  7.5,  { 'ماء': 2, 'سكر': 1, 'نكهة': 1, 'كربون': 2 }],
    ['فاكهي', '🍹', 3, 13120, 15,   { 'ماء': 2, 'سكر': 1, 'نكهة': 1, 'كربون': 2, 'فواكه': 1 }],
    ['طاقة', '🔋', 4, 17493, 30,   { 'ماء': 2, 'سكر': 2, 'نكهة': 2, 'كربون': 2, 'فواكه': 1 }],
    ['دايت', '🥛', 5, 21866, 45,   { 'ماء': 3, 'سكر': 2, 'نكهة': 2, 'كربون': 2, 'فواكه': 2 }],
    ['فاخر', '🥂', 6, 33922, 75,   { 'ماء': 3, 'سكر': 2, 'نكهة': 2, 'كربون': 3, 'فواكه': 2, 'مكونات سرية': 1 }],
    ['ملكي', '💎', 7, 50705, 120,  { 'ماء': 4, 'سكر': 3, 'نكهة': 3, 'كربون': 3, 'فواكه': 3, 'مكونات سرية': 2 }],
    ['ذهبي', '👑', 8, 68080, 180,  { 'ماء': 4, 'سكر': 4, 'نكهة': 4, 'كربون': 4, 'فواكه': 4, 'مكونات سرية': 3 }],
];
const TYPES = TYPE_DEFS.map(([name, emoji, line, price, mins, raw], i) => ({
    name, emoji, line, price, ms: Math.round(mins * MIN), raw, can: { 'ألومنيوم': i + 1 },
}));
const TYPE_BY_NAME = Object.fromEntries(TYPES.map(t => [t.name, t]));
const rawKey = t => `خام ${t.name}`;
const canKey = t => `عبوة ${t.name}`;
const prodKey = t => `منتج ${t.name}`;

const PRODUCTS = {};
for (const t of TYPES) PRODUCTS[prodKey(t)] = { emoji: t.emoji, value: t.price, needLine: t.line, type: t.name, cost: recipeCost(t.raw) + recipeCost(t.can) };
const PRODUCT_KEYS = Object.keys(PRODUCTS);
const MAT_KEYS = Object.keys(MATERIALS);
const RAW_KEYS = TYPES.map(rawKey);
const CAN_KEYS = TYPES.map(canKey);
const STOCK_KEYS = [...RAW_KEYS, ...CAN_KEYS, ...PRODUCT_KEYS];
const LEGACY_STOCK = { 'مشروب خام': 'خام جاهز', 'عبوة فارغة': 'عبوة جاهز' };

const UP_COST = Object.fromEntries(Object.entries({ 2: 3000, 3: 6000, 4: 12000, 5: 24000, 6: 48000, 7: 96000, 8: 192000 }).map(([k, v]) => [k, v * ECON_SCALE]));
const UPGRADES = { 'خط': 'line', 'ادارة': 'admin', 'مستودع': 'warehouse', 'شاحنات': 'trucks' };
const UPGRADE_LABEL = { line: 'خط الإنتاج', admin: 'الإدارة', warehouse: 'المستودع', trucks: 'الشاحنات' };

// ============================================================
// أدوات
// ============================================================
function norm(s) {
    return String(s || '').trim()
        .replace(/[\u064B-\u0652]/g, '')
        .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
        .replace(/\s+/g, ' ').toLowerCase();
}
function findKey(keys, input) {
    const q = norm(input);
    return keys.find(k => norm(k) === q || norm(k.replace(/^(منتج|خام|عبوة) /, '')) === q) || null;
}
// يلقى النوع من اسمه (ذهبي / منتج ذهبي / خام ذهبي / عبوة ذهبي)
function findType(input) {
    const q = norm(input).replace(/^(منتج|خام|عبوه) /, '');
    return TYPES.find(t => norm(t.name) === q) || null;
}
function parseQty(str, max) {
    const n = parseInt(String(str ?? ''), 10);
    if (!Number.isFinite(n) || n < 1) return null;
    return Math.min(n, max);
}
// [النوع] <عدد> — لو ما كتب نوع يعتبرها "جاهز" (توافق مع الأوامر القديمة)
function parseTypeQty(rest) {
    if (rest[0] !== undefined && !/^\d+$/.test(rest[0])) {
        const t = findType(rest[0]);
        return t ? { t, numStr: rest[1] } : { t: null, numStr: null, bad: rest[0] };
    }
    return { t: TYPES[0], numStr: rest[0] };
}
function fmt(n) { return Math.round(n).toLocaleString('en-US'); }
function plural(n, one, two, few, many) {
    if (n === 1) return one;
    if (n === 2) return two;
    return `${n} ${n >= 3 && n <= 10 ? few : many}`;
}
function fmtDur(ms) {
    let s = Math.max(1, Math.ceil(ms / 1000));
    const h = Math.floor(s / 3600); s %= 3600;
    const m = Math.floor(s / 60); s %= 60;
    const p = [];
    if (h) p.push(plural(h, 'ساعة', 'ساعتين', 'ساعات', 'ساعة'));
    if (m) p.push(plural(m, 'دقيقة', 'دقيقتين', 'دقايق', 'دقيقة'));
    if (s && !h) p.push(plural(s, 'ثانية', 'ثانيتين', 'ثواني', 'ثانية'));
    return p.join(' و ') || 'لحظات';
}
function dayIndex(now) { return Math.floor((now + 3 * HOUR) / DAY); }
function marketMult(now) {
    const h = (dayIndex(now) * 2654435761) % 1000;
    return 0.9 + (h / 1000) * 0.2;
}
function recipeStr(rec) { return Object.entries(rec).map(([m, v]) => `${MATERIALS[m].emoji}${v}`).join(' '); }
function recipeCost(rec) { return Object.entries(rec).reduce((a, [m, v]) => a + MATERIALS[m].buy * v, 0); }

// ============================================================
// القدرات
// ============================================================
function batchCap(f)     { return 2 + 2 * f.levels.admin; }                // حجم الدفعة حسب الإدارة
function warehouseCap(f) { return 40 + 20 * f.levels.warehouse; }
function truckSlots(f)   { return 4 * f.levels.trucks; }
function truckLoad(f)    { return 10 * f.levels.trucks; }
function jobDuration(f, t) { return Math.round(t.ms * (1 - WORKER_REDUCE * f.workers.length)); }   // وقت التعبئة بعد تقصير العمال
function profitLeft(f)   { return Math.max(0, DAILY_PROFIT_CAP - (f.day.profit || 0)); }
function orderProfit(o)  { return Math.max(0, o.reward - o.qty * (PRODUCTS[o.item]?.cost || 0)); }
function saleMult(f)     { return (1 + SALE_ADMIN_STEP * (f.levels.admin - 1)) * (f.levels.trucks >= 4 ? 1 + TRUCK_SALE_BONUS : 1); }
function upgradeDiscount(f) { return Math.min(UPGRADE_DISCOUNT_MAX, UPGRADE_DISCOUNT_STEP * (f.levels.admin - 1)); }
function typesOpen(f)    { return TYPES.filter(t => t.line <= f.levels.line); }
function productsOpen(f) { return typesOpen(f).map(prodKey); }
function materialsOpen(f){ return MAT_KEYS.filter(k => MATERIALS[k].needLine <= f.levels.line); }
function stored(f)       { return STOCK_KEYS.reduce((a, k) => a + (f.stock[k] || 0), 0); }
function freeWarehouse(f){ return Math.max(0, warehouseCap(f) - stored(f)); }
function unitPrice(f, p, now) { return Math.round(PRODUCTS[p].value * marketMult(now) * saleMult(f) * engagement.eventMult('ship', now)); }

const BENEFIT = {
    line:      l => [...TYPES.filter(t => t.line === l).map(t => `🔓 ${t.emoji} ${t.name}`), ...Object.entries(MATERIALS).filter(([, m]) => m.needLine === l && l > 1).map(([k]) => `🔓 مادة ${k}`)],
    admin:     l => [`دفعة ${2 + 2 * l}`, `بيع +${Math.round((l - 1) * SALE_ADMIN_STEP * 100)}%`, `ترقيات -${Math.round(Math.min(UPGRADE_DISCOUNT_MAX, (l - 1) * UPGRADE_DISCOUNT_STEP) * 100)}%`],
    warehouse: l => [`تخزين ${40 + 20 * l}`],
    trucks:    l => [`حمولة ${10 * l}`, `${4 * l} شاحنة`, ...(l === 4 ? ['🔓 بيع +10%'] : [])],
};

// ============================================================
// قاعدة البيانات
// ============================================================
let _data = null, _saveTimer = null, _pending = null;
function load() {
    if (_data) return _data;
    try {
        if (!fs.existsSync(DATA_PATH)) {
            _data = { factories: {}, offers: {} };
            fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
            atomicWriteFileSync(DATA_PATH, JSON.stringify(_data));
        } else {
            _data = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
            _data.factories ||= {}; _data.offers ||= {};
        }
    } catch (e) {
        console.error('[FACTORY DB] ⚠️ الملف تالف، نحتفظ بنسخة منه:', e.message);
        try { fs.copyFileSync(DATA_PATH, `${DATA_PATH}.corrupt.${Date.now()}`); } catch (e2) { /* ignore */ }
        _data = { factories: {}, offers: {} };
    }
    return _data;
}
function save() {
    _pending = load();
    if (_saveTimer) return;
    _saveTimer = setTimeout(() => {
        const d = _pending; _pending = null; _saveTimer = null;
        atomicWriteFile(DATA_PATH, JSON.stringify(d), e => e && console.error('[FACTORY DB]', e));
    }, 300);
}
function flushPendingSave() {
    if (_saveTimer) { clearTimeout(_saveTimer); _saveTimer = null; }
    if (_pending) {
        try { atomicWriteFileSync(DATA_PATH, JSON.stringify(_pending)); }
        catch (e) { console.error('[FACTORY DB] فشل الحفظ قبل الإغلاق:', e.message); }
        _pending = null;
    }
}
function deleteFactoryData(rawJid) {
    const d = load();
    const n = normalizeShopJid(rawJid);
    if (!d.factories[n]) return false;
    delete d.factories[n];
    for (const [id, o] of Object.entries(d.offers)) if (o.from === n || o.to === n) delete d.offers[id];
    save();
    return true;
}

function ensureShape(f, now) {
    f.levels ||= {};
    for (const k of ['line', 'admin', 'warehouse', 'trucks']) f.levels[k] = f.levels[k] || 1;
    f.mats ||= {}; for (const k of MAT_KEYS) f.mats[k] = f.mats[k] || 0;
    f.stock ||= {};
    // ترحيل المخزون القديم (مشروب خام / عبوة فارغة) للنظام الجديد
    for (const [oldKey, newKey] of Object.entries(LEGACY_STOCK)) {
        if (f.stock[oldKey] !== undefined) {
            f.stock[newKey] = (f.stock[newKey] || 0) + (f.stock[oldKey] || 0);
            delete f.stock[oldKey];
        }
    }
    for (const k of STOCK_KEYS) f.stock[k] = f.stock[k] || 0;
    f.trucks ||= {}; f.trucks.owned = f.trucks.owned || 0;
    f.day ||= { key: '', shipped: 0, batches: 0, profit: 0 };
    f.day.profit = f.day.profit || 0;
    f.totals ||= { made: 0, shipped: 0, revenue: 0, orders: 0 };
    f.workers = (f.workers || []).filter(w => w.expiresAt > now);   // العمال المؤقتين (تنتهي عقودهم لوحدها)
    f.job = f.job || null;                 // دفعة التعبئة الجارية { type, qty, startAt, endAt }
    f.collected ||= [];                    // دفعات خلصت وننتظر نخبر اللاعب
    f.orderDay ||= ''; f.orders ||= [];
    if (f.orderDay !== String(dayIndex(now))) newDay(f, now);
    if (f.day.key !== String(dayIndex(now))) f.day = { key: String(dayIndex(now)), shipped: 0, batches: 0, profit: 0 };
    return f;
}
// طلبات الزبائن اليومية (3 + مكافآت الخط والمستودع)
function newDay(f, now) {
    f.orderDay = String(dayIndex(now));
    f.orders = [];
    const items = productsOpen(f);
    const count = 3 + Math.floor(f.levels.line / 2) + (f.levels.warehouse >= 5 ? 1 : 0);
    for (let i = 0; i < count; i++) {
        const h = (dayIndex(now) * 31 + i * 17) % 1000;
        const item = items[h % items.length];
        const bulk = i >= 3;
        let qty = (5 + (h % (6 + 3 * f.levels.line))) * (bulk ? 2 : 1);
        qty = Math.min(qty, Math.max(6, 2 * batchCap(f)));
        f.orders.push({ id: i + 1, item, qty, reward: Math.round(qty * PRODUCTS[item].value * (bulk ? 1.8 : 1.5)), bulk, done: false, expiresAt: now + ORDER_TTL_MS });
    }
}
// هل عند الشخص حساب مصنع فعلي (مفتوح مسبقاً)؟ ما ينشئ شي
function hasFactory(rawJid) { return !!load().factories[normalizeShopJid(rawJid)]; }
function getFactory(rawJid, now = Date.now()) {
    const d = load();
    const n = normalizeShopJid(rawJid);
    if (!d.factories[n]) d.factories[n] = { createdAt: now };
    const f = ensureShape(d.factories[n], now);
    chargeMaintenance(f, now, n);
    settleJob(f, now, n);
    save();
    return f;
}

// 💸 رسوم صيانة يومية: تسحب نقاط من المحفظة عشان الاقتصاد ما يتضخم مع الدخل الكبير
// تزيد مع المستويات وعدد الشاحنات. تنحسب مرة باليوم عند أول فتح.
function dailyMaintenance(f) {
    return (f.levels.line * 5000 + f.levels.admin * 2000 + f.levels.warehouse * 2000 + f.trucks.owned * 1000) * 2;
}
function chargeMaintenance(f, now, owner) {
    const day = dayIndex(now);
    if (f.feeDay === day) return;
    // الرسوم تنحسب عن كل الأيام اللي ما فتح فيها (حد أقصى 7) — عشان ما يهرب منها بالتوقف
    const missed = Math.min(7, Math.max(1, day - (f.feeDay ?? day)));
    f.feeDay = day;
    const fee = dailyMaintenance(f) * missed;
    const have = getUserCoins(owner);
    const pay = Math.min(fee, Math.max(0, have));
    if (pay > 0) removeCoins(owner, pay);
    f.lastFee = { due: fee, paid: pay, at: now };
}

// ============================================================
// التعبئة بالمؤقت
// ============================================================
function pushCollected(f, type, qty) {
    const ex = f.collected.find(c => c.type === type);
    if (ex) ex.qty += qty; else f.collected.push({ type, qty });
}
// يخلّص دفعة التعبئة لو انتهى وقتها وينزّل المنتج للمستودع
function settleJob(f, now, owner) {
    let guard = 0;
    while (f.job && f.job.endAt <= now && guard++ < 500) {
        const j = f.job;
        const t = TYPE_BY_NAME[j.type];
        f.job = null;
        if (!t) continue;
        f.stock[prodKey(t)] += j.qty; f.totals.made += j.qty;
        engagement.bump(owner, 'made', j.qty);
        pushCollected(f, t.name, j.qty);
    }
}
// ============================================================
// التصفية الإجبارية للقروض (منتجات ومواد بسعر مخفّض)
// ============================================================
function liquidateFactory(rawJid, amount) {
    const d = load();
    const f = d.factories[normalizeShopJid(rawJid)];
    if (!f || amount <= 0) return 0;
    let got = 0;
    const sellable = [
        ...PRODUCT_KEYS.map(k => ({ bucket: f.stock, key: k, unit: Math.floor(PRODUCTS[k].value * FORCED_SALE) })),
        ...MAT_KEYS.map(k => ({ bucket: f.mats, key: k, unit: Math.floor(MATERIALS[k].buy * 0.5) })),
    ];
    for (const it of sellable) {
        const need = amount - got;
        if (need <= 0) break;
        const have = Math.floor(it.bucket[it.key] || 0);
        const q = Math.min(have, Math.ceil(need / Math.max(1, it.unit)));
        if (q > 0) { it.bucket[it.key] -= q; got += q * Math.max(1, it.unit); }
    }
    if (got > 0) save();
    return got;
}

// ============================================================
// نصوص
// ============================================================
function typesText(f) {
    return TYPES.map(t => {
        const lock = t.line > f.levels.line ? `🔒 خط ${t.line}` : '✅';
        const rawC = recipeCost(t.raw), canC = recipeCost(t.can);
        return `${t.emoji} *${t.name}* ${lock} — ⏳ ${fmtDur(t.ms)}\n   خام: ${recipeStr(t.raw)} (${fmt(rawC)})\n   عبوة: ${recipeStr(t.can)} (${fmt(canC)})\n   💰 بيع: ${fmt(t.price)} | تكلفة: ${fmt(rawC + canC)}`;
    }).join('\n\n');
}
function stockLine(f, keys, label, emoji) {
    const parts = keys.filter(k => f.stock[k] > 0).map(k => `${k.replace(/^(خام|عبوة) /, '')} ${f.stock[k]}`);
    return `${emoji} ${label}: ${parts.length ? parts.join(' | ') : '—'}`;
}
function jobLine(f, now) {
    if (!f.job) return '💤 التعبئة: ما فيه دفعة جارية';
    const t = TYPE_BY_NAME[f.job.type];
    return `⏳ التعبئة: ${t.emoji} ${t.name} ×${f.job.qty} — باقي ${fmtDur(f.job.endAt - now)}`;
}
const FACTORY_GUIDE = `🏭 *تعليمات المصنع*

*الخطوات (لكل نوع على حدة)*
1. .مصنع سوق شراء <مادة> <عدد> — شراء مواد
2. .مصنع انتاج <نوع> <عدد> — الخام الخاص بالنوع
3. .مصنع عبوات <نوع> <عدد> — العبوة الخاصة بالنوع
4. .مصنع تعبئة <نوع> <عدد> — ⏳ بمؤقت، وتنزل المستودع لما تخلص
5. .مصنع شحن <نوع> <عدد> — بيع للزبائن، والنقاط تدخل مباشرة

مثال:
.مصنع انتاج ذهبي 6
.مصنع عبوات ذهبي 6
.مصنع تعبئة ذهبي 6
.مصنع شحن ذهبي 6

*الأنواع الـ8* (نوع لكل مستوى خط)
جاهز ← غازي ← فاكهي ← طاقة ← دايت ← فاخر ← ملكي ← ذهبي
• .مصنع انواع — الوصفات والأسعار والمدد

*الدفعة*
• حجم الدفعة = 2 + 2 × مستوى الإدارة (انتاج / عبوات / تعبئة)
• دفعة تعبئة وحدة بنفس الوقت، لازم تخلص قبل ما تبدأ ثانية
• .مصنع تعبئة (بدون شي) — تشوف الدفعة الجارية والوقت الباقي

*العمال 👷*
• .مصنع عمال — عمالك والوقت الباقي لكل واحد
• .مصنع عمال توظيف <عدد> — 20,000 للعامل لمدة 24 ساعة
• كل عامل يقصّر وقت التعبئة 5% (حد أقصى 6 عمال = 30%)
• التقصير يتحسب لحظة بدء الدفعة

*الأوامر الأخرى*
• .مصنع — الحالة
• .مصنع سوق — المواد وأسعارها
• .مصنع شاحنات <عدد> — شراء شاحنات (تزيد الشحن)
• .مصنع مستودع — المخزن
• .مصنع تطوير <خط|ادارة|مستودع|شاحنات>
• .مصنع مستويات — فوايد كل مستوى
• .مصنع طلبات | .مصنع طلبات تسليم <رقم>
• .مصنع مقايضة @شخص <مادة> <عدد> مقابل <مادة> <عدد>
• .مصنع مقايضة قبول — خلال 5 دقايق

*المواد*
• ماء، سكر، نكهة، كربون، ألومنيوم: من البداية
• فواكه: مستوى خط 3
• مكونات سرية: مستوى خط 6

*حد الربح 💰*
• أقصى ربح باليوم من المصنع: 1,600,000
• الربح = سعر البيع − تكلفة الخام والعبوة (من الشحن والطلبات)
• يتصفّر مع بداية اليوم

*الرسوم اليومية 💸*
• تنسحب من محفظتك عند أول فتح باليوم
• لو ما فتحت أيام، تنحسب عن الأيام الفايتة (لحد 7)`;

// ============================================================
// الأوامر
// ============================================================
async function handleFactory(sock, chatId, senderJid, rawText, message) {
    let notice = '';
    const reply = (text, extra = {}) => {
        const body = notice ? `${notice}\n\n${text}` : text;
        notice = '';
        return safeSend(sock, chatId, { text: body, ...extra }, { quoted: message });
    };
    const n = normalizeShopJid(senderJid);
    if (!isRegistered(n)) { await reply('❌ سجّل نفسك في المتجر أول: *.تسجيل <لقبك>*'); return; }

    const now = Date.now();
    const args = rawText.trim().split(/\s+/);
    const sub = norm(args[1] || '');
    const rest = args.slice(2);
    if (sub === norm('فتح')) {
        if (hasFactory(n)) { await reply('🏭 عندك حساب مصنع من قبل ✅'); return; }
        getFactory(n, now);
        await reply('🏭 تم فتح حساب مصنعك ✅\n📘 *.مصنع تعليمات* — شرح كامل'); return;
    }
    if (!hasFactory(n) && sub !== norm('تعليمات')) { await reply('🏭 ما عندك حساب مصنع بعد.\nافتحه بـ *.مصنع فتح*'); return; }
    if (sub === norm('حذف')) {
        const key = 'factory:' + n;
        if (norm(args[2] || '') === norm('تأكيد')) {
            const ok = confirmDelete(key);
            if (ok) deleteFactoryData(n);
            await reply(ok ? '🗑️ تم حذف حساب المصنع نهائياً.' : '⌛ انتهت مهلة التأكيد أو ما فيه طلب حذف. اكتب *.مصنع حذف* من جديد.'); return;
        }
        requestDelete(key);
        await reply('⚠️ *تحذير:* بيحذف حساب *المصنع* نهائياً (كل البيانات والأغراض وعروض المقايضة).\n\nللتأكيد اكتب *.مصنع حذف تأكيد* خلال دقيقة.'); return;
    }
    const f = getFactory(n, now);
    // مستحقات قديمة من النظام المحذوف: تتحول لمحفظتك مرة وحدة
    const legacy = Math.floor(f.pending || 0);
    if (legacy > 0) { addCoins(n, legacy, chatId); notice = `💼 حوّلت مستحقاتك القديمة *${fmt(legacy)}* لمحفظتك`; }
    if (f.pending !== undefined || f.auto !== undefined) { delete f.pending; delete f.auto; delete f.autoAt; delete f.lastAuto; save(); }
    if (f.collected.length) {
        notice += `${notice ? '\n' : ''}📦 *خلصت التعبئة:* ${f.collected.map(c => `${TYPE_BY_NAME[c.type]?.emoji || ''} ${c.type} ×${c.qty}`).join(' | ')}`;
        f.collected = [];
        save();
    }
    const coins = getUserCoins(n);
    const nick = getUser(n)?.nickname || n.split('@')[0];
    const is = (w) => sub === norm(w);
    if (is('تعليمات')) { await reply(FACTORY_GUIDE); return; }
    const done = () => save();

    // ── الحالة ──
    if (!sub || is('حالة') || is('مصنعي')) {
        const prods = productsOpen(f).map(p => `${PRODUCTS[p].emoji} ${PRODUCTS[p].type}: ${f.stock[p]}`).join(' | ');
        await reply(
`╭─「 🥤 *مصنعي* 」─╮
│ 👤 ${nick} — 💰 نقاطك: *${fmt(coins)}*
│ 🏭 الخط: مستوى *${f.levels.line}* (${typesOpen(f).length}/8 أنواع)
│ 🏠 الإدارة: مستوى *${f.levels.admin}* (دفعة ${batchCap(f)} | بيع +${Math.round((saleMult(f) - 1) * 100)}%)
│ 📦 المستودع: مستوى *${f.levels.warehouse}* (${stored(f)}/${warehouseCap(f)})
│ 🚚 الشاحنات: مستوى *${f.levels.trucks}* — ${f.trucks.owned}/${truckSlots(f)} (شحن اليوم ${f.day.shipped})
│ 💰 ربح اليوم: *${fmt(f.day.profit)}/${fmt(DAILY_PROFIT_CAP)}*
│ ${jobLine(f, now)}
│ 👷 العمال: *${f.workers.length}/${WORKER_MAX}* (وقت التعبئة -${Math.round(WORKER_REDUCE * f.workers.length * 100)}%)
│ ${stockLine(f, RAW_KEYS, 'خام', '🧪')}
│ ${stockLine(f, CAN_KEYS, 'عبوات', '🥫')}
│ ${prods}
╰──────────────────

📘 *.مصنع تعليمات* — شرح كامل   📋 *.مصنع انواع*
🛒 *.مصنع سوق* (شراء: *.مصنع سوق شراء <مادة> <عدد>*)
🧪 *.مصنع انتاج <نوع> <عدد>*
🥫 *.مصنع عبوات <نوع> <عدد>*
💧 *.مصنع تعبئة <نوع> <عدد>* ⏳
🌟 *.مصنع شحن <نوع> <عدد>*
🚚 *.مصنع شاحنات <عدد>*   📦 *.مصنع مستودع*
📈 *.مصنع تطوير <خط|ادارة|مستودع|شاحنات>*
📜 *.مصنع طلبات*   👷 *.مصنع عمال*
🤝 *.مصنع مقايضة* | 📚 *.مصنع مستويات*`);
    }

    // ── الأنواع ──
    else if (is('انواع') || is('نوع') || is('وصفات')) {
        await reply(`📋 *أنواع المصنع*\n\n${typesText(f)}\n\n💡 الدفعة: ${batchCap(f)} (حسب الإدارة)`);
    }

    // ── السوق ──
    else if (is('سوق') || is('شراء')) {
        const buying = is('شراء') || norm(rest[0] || '') === norm('شراء');
        const parts = buying && is('سوق') ? rest.slice(1) : buying ? rest : [];
        if (!buying) {
            const lines = MAT_KEYS.map(k => MATERIALS[k].needLine > f.levels.line
                ? `🔒 ${MATERIALS[k].emoji} ${k} — خط ${MATERIALS[k].needLine}`
                : `${MATERIALS[k].emoji} ${k}: ${fmt(MATERIALS[k].buy)} (عندك ${f.mats[k]})`);
            await reply(`🛒 *سوق المواد*\n\n${lines.join('\n')}\n\n💡 *.مصنع سوق شراء <مادة> <عدد>*`);
            done(); return;
        }
        const qty = parseQty(parts[parts.length - 1], MATERIAL_CAP);
        const mat = findKey(MAT_KEYS, parts.slice(0, -1).join(' '));
        if (!mat || !qty) { await reply(`❌ الصيغة: *.مصنع سوق شراء <مادة> <عدد>*\nالمواد: ${materialsOpen(f).join(' / ')}`); done(); return; }
        if (MATERIALS[mat].needLine > f.levels.line) { await reply(`🔒 *${mat}* يحتاج خط ${MATERIALS[mat].needLine}`); done(); return; }
        if (f.mats[mat] + qty > MATERIAL_CAP) { await reply(`📦 الحد ${MATERIAL_CAP} (عندك ${f.mats[mat]})`); done(); return; }
        const cost = qty * MATERIALS[mat].buy;
        if (coins < cost) { await reply(`❌ تحتاج *${fmt(cost)}* وعندك *${fmt(coins)}*`); done(); return; }
        removeCoins(n, cost); f.mats[mat] += qty;
        await reply(`🛒 اشتريت ${MATERIALS[mat].emoji} *${mat} ×${qty}* (-${fmt(cost)})`);
        done();
    }

    // ── 1) الإنتاج: خام النوع ──
    else if (is('انتاج')) {
        const { t, numStr, bad } = parseTypeQty(rest);
        if (!t) { await reply(`❌ نوع غير معروف: ${bad}\nالأنواع: ${TYPES.map(x => x.name).join(' / ')}`); done(); return; }
        if (t.line > f.levels.line) { await reply(`🔒 *${t.name}* يحتاج خط ${t.line}`); done(); return; }
        const qty = parseQty(numStr, batchCap(f));
        if (!qty) { await reply(`❌ الصيغة: *.مصنع انتاج <نوع> <عدد>* (الحد ${batchCap(f)})\nالأنواع المفتوحة: ${typesOpen(f).map(x => x.name).join(' / ')}`); done(); return; }
        if (freeWarehouse(f) < qty) { await reply(`📦 المستودع ما يتسع (فاضي ${freeWarehouse(f)}).`); done(); return; }
        const lacks = Object.entries(t.raw).filter(([m, v]) => f.mats[m] < v * qty).map(([m, v]) => `${MATERIALS[m].emoji} ${m} (${f.mats[m]}/${v * qty})`);
        if (lacks.length) { await reply(`❌ ما يكفي:\n${lacks.join('\n')}`); done(); return; }
        for (const [m, v] of Object.entries(t.raw)) f.mats[m] -= v * qty;
        f.stock[rawKey(t)] += qty;
        await reply(`🧪 انتجت *${qty}* خام ${t.name}\n👉 الخطوة الجاية: *.مصنع عبوات ${t.name} ${qty}*`);
        done();
    }

    // ── 2) العبوات: عبوة خاصة بالنوع ──
    else if (is('عبوات') || is('عبوة')) {
        const { t, numStr, bad } = parseTypeQty(rest);
        if (!t) { await reply(`❌ نوع غير معروف: ${bad}\nالأنواع: ${TYPES.map(x => x.name).join(' / ')}`); done(); return; }
        if (t.line > f.levels.line) { await reply(`🔒 *${t.name}* يحتاج خط ${t.line}`); done(); return; }
        const qty = parseQty(numStr, batchCap(f));
        if (!qty) { await reply(`❌ الصيغة: *.مصنع عبوات <نوع> <عدد>* (الحد ${batchCap(f)})\nالأنواع المفتوحة: ${typesOpen(f).map(x => x.name).join(' / ')}`); done(); return; }
        if (freeWarehouse(f) < qty) { await reply(`📦 المستودع ما يتسع (فاضي ${freeWarehouse(f)}).`); done(); return; }
        const lacks = Object.entries(t.can).filter(([m, v]) => f.mats[m] < v * qty).map(([m, v]) => `${MATERIALS[m].emoji} ${m} (${f.mats[m]}/${v * qty})`);
        if (lacks.length) { await reply(`❌ ما يكفي:\n${lacks.join('\n')}`); done(); return; }
        for (const [m, v] of Object.entries(t.can)) f.mats[m] -= v * qty;
        f.stock[canKey(t)] += qty;
        await reply(`🥫 صنعت *${qty}* ${canKey(t)}\n👉 الخطوة الجاية: *.مصنع تعبئة ${t.name} ${qty}*`);
        done();
    }

    // ── 3) التعبئة ⏳ (دفعة وحدة بنفس الوقت) ──
    else if (is('تعبئة') || is('تعبئه') || is('استلام')) {
        if (is('استلام') || !rest.length) {
            if (f.job) await reply(`${jobLine(f, now)}\n⏰ تخلص بعد ${fmtDur(f.job.endAt - now)}`);
            else await reply(`💤 ما فيه دفعة جارية.\n❌ الصيغة: *.مصنع تعبئة <نوع> <عدد>* (الحد ${batchCap(f)})\nالأنواع المفتوحة: ${typesOpen(f).map(x => x.name).join(' / ')}`);
            done(); return;
        }
        const { t, numStr, bad } = parseTypeQty(rest);
        if (!t) { await reply(`❌ نوع غير معروف: ${bad}\nالأنواع: ${TYPES.map(x => x.name).join(' / ')}`); done(); return; }
        if (t.line > f.levels.line) { await reply(`🔒 *${t.name}* يحتاج خط ${t.line}`); done(); return; }
        if (f.job) { await reply(`⏳ عندك تعبئة جارية (${TYPE_BY_NAME[f.job.type].emoji} ${f.job.type} ×${f.job.qty}) — باقي ${fmtDur(f.job.endAt - now)}`); done(); return; }
        const qty = parseQty(numStr, batchCap(f));
        if (!qty) { await reply(`❌ الصيغة: *.مصنع تعبئة <نوع> <عدد>* (الحد ${batchCap(f)})`); done(); return; }
        if (f.stock[rawKey(t)] < qty || f.stock[canKey(t)] < qty) {
            await reply(`❌ تحتاج *${qty}* خام ${t.name} و *${qty}* عبوة ${t.name}\n🧪 ${f.stock[rawKey(t)]} | 🥫 ${f.stock[canKey(t)]}`);
            done(); return;
        }
        f.stock[rawKey(t)] -= qty; f.stock[canKey(t)] -= qty;
        const dur = jobDuration(f, t);
        f.job = { type: t.name, qty, startAt: now, endAt: now + dur };
        f.day.batches++;
        const wLine = f.workers.length ? `\n👷 ${f.workers.length} عمال قصّروا الوقت ${Math.round(WORKER_REDUCE * f.workers.length * 100)}% (بدل ${fmtDur(t.ms)})` : '';
        await reply(`${t.emoji} بدأت تعبئة *${qty}* ${t.name}\n⏳ تخلص بعد ${fmtDur(dur)}${wLine}\n📦 تنزل المستودع أول ما تفتح المصنع بعد ما تخلص`);
        done();
    }

    // ── 4) الشحن: يبيع للزبائن ويدخل النقاط مباشرة (بحد يومي حسب الشاحنات) ──
    else if (is('شحن')) {
        if (f.trucks.owned === 0) { await reply(`🚚 ما عندك شاحنات — *.مصنع شاحنات <عدد>*`); done(); return; }
        const typed = findKey(PRODUCT_KEYS, rest[0]);
        const pick = typed || productsOpen(f).slice().reverse().find(k => f.stock[k] > 0) || null;
        if (!pick || f.stock[pick] === 0) { await reply(`🥤 ما عندك منتجات للشحن — *.مصنع تعبئة*`); done(); return; }
        const price = unitPrice(f, pick, now);
        const prof = Math.max(0, price - PRODUCTS[pick].cost);
        // وصل الحد الربحي: ما يقدر يشحن أي منتج عنده → يحذف المشروبات الباقية ويرجّع فلوس مكوناتها
        const capReached = () => {
            const have = PRODUCT_KEYS.filter(k => f.stock[k] > 0);
            return have.length > 0 && have.every(k => {
                const pr = Math.max(0, unitPrice(f, k, now) - PRODUCTS[k].cost);
                return pr > 0 && profitLeft(f) < pr;
            });
        };
        const refundLeftovers = () => {
            let refund = 0; const lines = [];
            for (const k of PRODUCT_KEYS) {
                const q = f.stock[k] || 0;
                if (q <= 0) continue;
                const r = q * PRODUCTS[k].cost;
                refund += r; lines.push(`${PRODUCTS[k].emoji} ${PRODUCTS[k].type} ×${q}`);
                f.stock[k] = 0;
            }
            if (refund > 0) addCoins(n, refund, chatId);
            return { refund, lines };
        };
        if (prof > 0 && profitLeft(f) < prof) {
            if (capReached()) {
                const { refund, lines } = refundLeftovers();
                await reply(`💰 وصلت الحد اليومي للربح من المصنع (${fmt(DAILY_PROFIT_CAP)})\n🗑️ انحذفت المشروبات الباقية: ${lines.join(' | ')}\n♻️ رجعت لك فلوس المكونات: *${fmt(refund)}* نقطة`);
            } else {
                await reply(`💰 وصلت الحد اليومي للربح من ${PRODUCTS[pick].type} (${fmt(DAILY_PROFIT_CAP)}) — جرّب نوع ثاني أو ارجع بكرة.`);
            }
            done(); return;
        }
        const maxShip = Math.min(f.stock[pick], prof > 0 ? Math.floor(profitLeft(f) / prof) : Infinity);
        const asked = parseInt(String(typed ? rest[1] : rest[0] ?? ''), 10);
        if (!Number.isFinite(asked) || asked < 1) { await reply(`❌ الصيغة: *.مصنع شحن <نوع> <عدد>*\n🥤 ${pick}: ${f.stock[pick]} | 💰 الربح الباقي: ${fmt(profitLeft(f))}`); done(); return; }
        if (asked > maxShip) { await reply(`❌ تقدر تشحن *${maxShip}* بس الحين (عندك ${f.stock[pick]} ${pick}، وحد الربح الباقي ${fmt(profitLeft(f))})`); done(); return; }
        const qty = asked;
        const total = qty * price;
        f.stock[pick] -= qty; f.day.shipped += qty; f.day.profit += qty * prof;
        f.totals.shipped += qty; f.totals.revenue += total;
        engagement.bump(n, 'shipped', qty); engagement.addScore(n, total);
        addCoins(n, total, chatId);
        let msg = `🌟 شحنت *${qty}* ${pick} بـ ${fmt(price)} للوحدة\n💰 دخلت *${fmt(total)}* نقطة`;
        if (capReached()) {
            const { refund, lines } = refundLeftovers();
            msg += `\n\n🚫 وصلت الحد اليومي للربح (${fmt(DAILY_PROFIT_CAP)})\n🗑️ انحذفت المشروبات الباقية: ${lines.join(' | ')}\n♻️ رجعت لك فلوس المكونات: *${fmt(refund)}* نقطة`;
        }
        await reply(msg);
        done();
    }

    // ── العمال (مؤقتين 24 ساعة، كل عامل يقصّر وقت التعبئة) ──
    else if (is('عمال') || is('عامل')) {
        if (norm(rest[0] || '') === norm('توظيف')) {
            const room = WORKER_MAX - f.workers.length;
            if (room <= 0) { await reply(`👷 وصلت الحد (${WORKER_MAX} عمال) — انتظر ينتهي عقد أحدهم`); done(); return; }
            const qty = parseQty(rest[1], room);
            if (!qty) { await reply(`❌ الصيغة: *.مصنع عمال توظيف <عدد>* (تقدر توظّف ${room}) — ${fmt(WORKER_PRICE)} للعامل لمدة 24 ساعة`); done(); return; }
            const cost = qty * WORKER_PRICE;
            if (coins < cost) { await reply(`❌ تحتاج *${fmt(cost)}* وعندك *${fmt(coins)}*`); done(); return; }
            removeCoins(n, cost);
            for (let i = 0; i < qty; i++) f.workers.push({ hiredAt: now, expiresAt: now + WORKER_TTL });
            await reply(`👷 وظّفت *${qty}* ${qty === 1 ? 'عامل' : 'عمال'} لمدة 24 ساعة (-${fmt(cost)})\n⏱️ عندك الحين ${f.workers.length}/${WORKER_MAX} — وقت التعبئة -${Math.round(WORKER_REDUCE * f.workers.length * 100)}% للدفعات الجاية`);
            done(); return;
        }
        const lines = f.workers.map((w, i) => `${i + 1}. 👷 باقي ${fmtDur(w.expiresAt - now)}`);
        await reply(`👷 *العمال* (${f.workers.length}/${WORKER_MAX})\n${lines.length ? lines.join('\n') : '(ما عندك عمال)'}\n━━━━━━━━━━━━\n⏱️ كل عامل يقصّر وقت التعبئة ${Math.round(WORKER_REDUCE * 100)}% — الحين -${Math.round(WORKER_REDUCE * f.workers.length * 100)}%\n💰 السعر: ${fmt(WORKER_PRICE)} للعامل لمدة 24 ساعة\n💡 *.مصنع عمال توظيف <عدد>*`);
        done();
    }

    // ── الشاحنات ──
    else if (is('شاحنات') || is('شاحنة')) {
        const room = truckSlots(f) - f.trucks.owned;
        if (room <= 0) { await reply(`🚚 وصلت الحد (${truckSlots(f)}) — طوّر الشاحنات`); done(); return; }
        const qty = parseQty(rest[0], room);
        if (!qty) { await reply(`❌ الصيغة: *.مصنع شاحنات <عدد>* (تقدر تشتري ${room}) — السعر ${fmt(TRUCK_PRICE)} للشاحنة`); done(); return; }
        const cost = qty * TRUCK_PRICE;
        if (coins < cost) { await reply(`❌ تحتاج *${fmt(cost)}* وعندك *${fmt(coins)}*`); done(); return; }
        removeCoins(n, cost); f.trucks.owned += qty;
        await reply(`🚚 اشتريت *${qty}* شاحنة (-${fmt(cost)})\n📦 عندك ${f.trucks.owned}/${truckSlots(f)}`);
        done();
    }

    // ── المستودع ──
    else if (is('مستودع')) {
        const prods = PRODUCT_KEYS.filter(k => f.stock[k] > 0).map(k => `${PRODUCTS[k].emoji} ${PRODUCTS[k].type}: *${f.stock[k]}*`);
        const raws = RAW_KEYS.filter(k => f.stock[k] > 0).map(k => `🧪 ${k}: *${f.stock[k]}*`);
        const cans = CAN_KEYS.filter(k => f.stock[k] > 0).map(k => `🥫 ${k}: *${f.stock[k]}*`);
        const body = [...prods, ...raws, ...cans];
        await reply(`📦 *المستودع* — مستوى ${f.levels.warehouse}\n${body.length ? body.join('\n') : '(فاضي)'}\n━━━━━━━━━━━━\nالمجموع: *${stored(f)}/${warehouseCap(f)}*\n📈 التطوير: *.مصنع تطوير مستودع*`);
    }

    // ── الترقيات ──
    else if (is('تطوير')) {
        const key = Object.keys(UPGRADES).find(x => norm(x) === norm(rest.join(' ')));
        if (!key) { await reply(`❌ اختر: *خط* / *ادارة* / *مستودع* / *شاحنات*`); done(); return; }
        const lk = UPGRADES[key];
        const cur = f.levels[lk];
        if (cur >= MAX_LEVEL) { await reply(`✅ ${UPGRADE_LABEL[lk]} وصل أقصى مستوى.`); done(); return; }
        const next = cur + 1;
        const cost = Math.round(UP_COST[next] * (1 - upgradeDiscount(f)));
        if (coins < cost) { await reply(`❌ ${UPGRADE_LABEL[lk]} للمستوى ${next} يكلف *${fmt(cost)}* وعندك *${fmt(coins)}*`); done(); return; }
        removeCoins(n, cost); f.levels[lk] = next;
        await reply(`🚀 ${UPGRADE_LABEL[lk]} صار مستوى *${next}* (-${fmt(cost)})\n✨ ${BENEFIT[lk](next).join(' | ')}`);
        done();
    }

    // ── مستويات (فوايد) ──
    else if (is('مستويات') || is('مستوى')) {
        const blocks = Object.entries(UPGRADES).map(([, lk]) => {
            const cur = f.levels[lk];
            const nx = cur < MAX_LEVEL ? `\n   ⬆️ ${cur + 1}: ${fmt(UP_COST[cur + 1] * (1 - upgradeDiscount(f)))} → ${BENEFIT[lk](cur + 1).join(' | ')}` : '\n   ✅ أقصى';
            return `*${UPGRADE_LABEL[lk]}* (${cur}): ${BENEFIT[lk](cur).join(' | ')}${nx}`;
        });
        await reply(`📚 *فوايد المستويات*\n\n${blocks.join('\n\n')}`);
    }

    // ── الطلبات اليومية ──
    else if (is('طلبات') || is('طلب')) {
        if (norm(rest[0] || '') === norm('تسليم')) {
            const o = f.orders.find(x => x.id === parseInt(rest[1], 10));
            if (!o) { await reply(`❌ الصيغة: *.مصنع طلبات تسليم <رقم>*`); done(); return; }
            if (o.done) { await reply(`✅ الطلب ${o.id} مسلّم أصلاً`); done(); return; }
            if (o.expiresAt <= now) { await reply(`⌛ الطلب ${o.id} انتهى`); done(); return; }
            if (f.stock[o.item] < o.qty) { await reply(`❌ تحتاج *${o.qty}* ${o.item} وعندك *${f.stock[o.item]}*`); done(); return; }
            if (orderProfit(o) > profitLeft(f)) { await reply(`💰 ربح هذا الطلب (${fmt(orderProfit(o))}) يتخطى حد الربح اليومي (${fmt(DAILY_PROFIT_CAP)}) — الباقي لك اليوم *${fmt(profitLeft(f))}*`); done(); return; }
            f.stock[o.item] -= o.qty; o.done = true; f.totals.orders += 1; f.day.profit += orderProfit(o);
            addCoins(n, o.reward, chatId);
            await reply(`🎉 سلّمت طلب ${o.id}${o.bulk ? ' (جملة)' : ''}: ${o.qty} ${o.item}\n💰 مكافأة *${fmt(o.reward)}* نقطة`);
            done(); return;
        }
        const lines = f.orders.map(o => {
            const st = o.done ? '✅ مسلّم' : o.expiresAt <= now ? '⌛ انتهى' : `${f.stock[o.item] >= o.qty ? '🟢' : '🔴'} ${PRODUCTS[o.item].emoji} ${o.qty} ${o.item}`;
            return `${o.id}. ${o.bulk ? '📦 جملة ' : ''}${st} — *${fmt(o.reward)}*`;
        });
        await reply(`📜 *طلبات اليوم*\n\n${lines.join('\n')}\n\n💡 *.مصنع طلبات تسليم <رقم>*`);
        done();
    }

    // ── مقايضة مع لاعب ──
    else if (is('مقايضة')) {
        const d = load();
        const bucketOf = (x, item) => MAT_KEYS.includes(item) ? x.mats : x.stock;
        if (norm(rest[0] || '') === norm('قبول')) {
            const offers = Object.entries(d.offers).filter(([, o]) => o.to === n && o.chatId === chatId && o.expiresAt > now);
            if (!offers.length) { await reply('❌ ما عندك عرض مقايضة صالح'); done(); return; }
            const [id, o] = offers.sort((a, b) => b[1].expiresAt - a[1].expiresAt)[0];
            const from = getFactory(o.from, now);
            if ((bucketOf(from, o.give)[o.give] || 0) < o.giveQty || (bucketOf(f, o.want)[o.want] || 0) < o.wantQty) {
                delete d.offers[id]; save();
                await reply('❌ العرض ما عاد صالح — أحد الطرفين نقص عنده'); return;
            }
            // سعة المستودع / المواد عند الطرفين
            const intoStock = (fac, item, q) => (MAT_KEYS.includes(item) ? 0 : q);
            const intoMat = (fac, item, q) => (MAT_KEYS.includes(item) ? q : 0);
            const myFree = freeWarehouse(f) + intoStock(f, o.want, o.wantQty);
            const hisFree = freeWarehouse(from) + intoStock(from, o.give, o.giveQty);
            if (intoStock(f, o.give, o.giveQty) > myFree || intoStock(from, o.want, o.wantQty) > hisFree
                || (f.mats[o.give] || 0) + intoMat(f, o.give, o.giveQty) - intoMat(f, o.want, o.wantQty) > MATERIAL_CAP
                || (from.mats[o.want] || 0) + intoMat(from, o.want, o.wantQty) - intoMat(from, o.give, o.giveQty) > MATERIAL_CAP) {
                await reply('❌ المستودع (أو حد المواد) عند أحد الطرفين ما يتسع للمقايضة'); done(); return;
            }
            bucketOf(from, o.give)[o.give] -= o.giveQty; bucketOf(f, o.give)[o.give] = (bucketOf(f, o.give)[o.give] || 0) + o.giveQty;
            bucketOf(f, o.want)[o.want] -= o.wantQty; bucketOf(from, o.want)[o.want] = (bucketOf(from, o.want)[o.want] || 0) + o.wantQty;
            delete d.offers[id];
            await reply(`🤝 تمت المقايضة: ${o.giveQty} ${o.give} ↔️ ${o.wantQty} ${o.want}`);
            done(); return;
        }
        const tradeKeys = [...MAT_KEYS, ...PRODUCT_KEYS, ...RAW_KEYS, ...CAN_KEYS];
        const target = (message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [])[0];
        const m = rest.join(' ').replace(/@\S+/g, '').trim().match(/^(.+?)\s+(\d+)\s+مقابل\s+(.+?)\s+(\d+)$/);
        const giveK = m && findKey(tradeKeys, m[1]);
        const wantK = m && findKey(tradeKeys, m[3]);
        if (!target || !m || !giveK || !wantK) { await reply(`❌ الصيغة: *.مصنع مقايضة @شخص <مادة> <عدد> مقابل <مادة> <عدد>*\n(للخام والعبوات اكتب الاسم الكامل: خام ذهبي / عبوة ذهبي)`); done(); return; }
        const tn = normalizeShopJid(target);
        const giveQty = parseInt(m[2], 10), wantQty = parseInt(m[4], 10);
        if (tn === n) { await reply('❌ ما تقدر تقايض نفسك'); done(); return; }
        if (!isRegistered(tn)) { await reply('❌ الشخص غير مسجل في المتجر'); done(); return; }
        if (!hasFactory(tn)) { await reply('❌ الشخص ما عنده حساب مصنع بعد'); done(); return; }
        const mine = bucketOf(f, giveK)[giveK] || 0;
        if (mine < giveQty) { await reply(`❌ ما عندك ${giveQty} ${giveK}`); done(); return; }
        for (const [id, o] of Object.entries(d.offers)) if (o.expiresAt <= now) delete d.offers[id];
        d.offers[`${n}:${now}`] = { from: n, to: tn, give: giveK, giveQty, want: wantK, wantQty, chatId, expiresAt: now + OFFER_TTL_MS };
        save();
        await reply(`🤝 *عرض مقايضة*\n${nick} يعطي ${giveQty} ${giveK} مقابل ${wantQty} ${wantK}\n\n@${tn.split('@')[0]} اكتب *.مصنع مقايضة قبول* خلال 5 دقايق`, { mentions: [tn] });
    }

    else {
        await reply('❌ أمر مصنع غير معروف.\nاكتب *.مصنع* لعرض القائمة.');
    }
}

module.exports = { handleFactory, deleteFactoryData, flushPendingSave, liquidateFactory, getFactory, hasFactory };
