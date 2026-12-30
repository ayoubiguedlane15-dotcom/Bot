const engagement = require('./engagement');
/**
 * قاعدة بيانات المتجر — النسخة الكاملة
 *
 * هيكل المستخدم:
 * {
 *   nickname, coins, weeklyCoins, purchases: [],
 *   registeredAt,
 *   // تأثيرات نشطة
 *   effects: {
 *     shield:       { count, activatedAt }   ← دروع مكدّسة (كل وحدة تصد هجوم واحد وتنكسر)
 *     muted:        { expiresAt }   ← مسدس (مكتوم بالمتجر)
 *     nameTag:      { tag, expiresAt }   ← لقب بجانب اسم القروب
 *     sabotaged:    { newName, originalName, expiresAt }  ← تخريب اسم
 *     shopBanned:   { expiresAt }   ← منع من المتجر
 *   },
 *   coupons: [ { discount, usedAt? } ]   ← قسائم الخصم
 * }
 *
 * هيكل المخزن (item):
 * { name, basePrice, currentPrice, priceWeekStart, description, stock, emoji }
 */

const fs   = require('fs');
const path = require('path');
const { atomicWriteFileSync, atomicWriteFile } = require('./atomicWrite');
const { maybeBackup } = require('./backup');
const { recordPoints } = require('./groupStats');

const SHOP_DATA_PATH = path.join(__dirname, '../data/shopData.json');

// ============================================================
// الأسبوع
// ============================================================
function getWeekStart(date) {
    const d = date ? new Date(date) : new Date();
    const day = d.getUTCDay();
    d.setUTCDate(d.getUTCDate() - day);
    d.setUTCHours(0, 0, 0, 0);
    return d.getTime();
}

// ============================================================
// قراءة / كتابة
// ============================================================
let _cache      = null;
let _saveTimer  = null;
let _pending    = null;

function loadShopData() {
    if (_cache) return _cache;
    try {
        if (!fs.existsSync(SHOP_DATA_PATH)) {
            fs.mkdirSync(path.dirname(SHOP_DATA_PATH), { recursive: true });
            const init = { inventory: {}, users: {}, hardBans: {}, currentWeekStart: getWeekStart() };
            _seedNewItems(init);
            atomicWriteFileSync(SHOP_DATA_PATH, JSON.stringify(init, null, 2));
            _cache = init;
            return _cache;
        }
        _cache = JSON.parse(fs.readFileSync(SHOP_DATA_PATH, 'utf8'));
        if (!_cache.inventory)        _cache.inventory        = {};
        if (!_cache.users)            _cache.users            = {};
        if (!_cache.hardBans)         _cache.hardBans         = {};
        if (!_cache.currentWeekStart) _cache.currentWeekStart = getWeekStart();
        let needsSave = _seedNewItems(_cache);
        if (_applyItemUpdates(_cache)) needsSave = true;
        if (_renameMusicDesc(_cache)) needsSave = true;
        if (_renameMusicName(_cache)) needsSave = true;
        if (_updateVipDesc(_cache)) needsSave = true;
        if (_setNewPermPrices(_cache)) needsSave = true;
        if (_removeDiscontinuedItems(_cache)) needsSave = true;
        if (needsSave) saveShopData(_cache);
        return _cache;
    } catch (e) {
        console.error('[SHOP DB] قراءة فاشلة:', e);
        return { inventory: {}, users: {}, hardBans: {}, currentWeekStart: getWeekStart() };
    }
}

// 🗑️ يشيل عناصر ألغيت نهائياً من المتجر (زيارة + سنارة الصيف) لو لسا موجودة
// بمخزون قديم — تنضيف تلقائي بدون تدخل يدوي بملف البيانات.
// يرجع true لو شال أي شي (عشان نعرف نحفظ).
const DISCONTINUED_ITEM_IDS = ['زيارة', 'سنارة_الصيف'];
function _removeDiscontinuedItems(d) {
    let removed = false;
    for (const id of DISCONTINUED_ITEM_IDS) {
        if (d.inventory && d.inventory[id]) {
            delete d.inventory[id];
            removed = true;
        }
    }
    return removed;
}

// يضيف العناصر الجديدة للمخزن تلقائياً أول مرة تشتغل فيها هذه النسخة، بدون ما يكرر أو يلمس عناصر موجودة.
// يرجع true لو أضاف أي شي (عشان نعرف نحفظ)
// تحديثات أسعار وأوصاف لمنتجات موجودة (تنطبق مرة وحدة بس)
function _applyItemUpdates(d) {
    if (d.itemUpdatesV1) return false;
    const updates = {
        'مسدس':     { price: 1500, desc: 'يكتم العضو المستهدف لمدة دقيقتين' },
        'منع_متجر': { price: 1500, desc: 'يمنع العضو المستهدف من استخدام المتجر لمدة ساعة' },
    };
    for (const [id, u] of Object.entries(updates)) {
        const it = d.inventory[id];
        if (!it) continue;
        const ratio = it.basePrice ? it.currentPrice / it.basePrice : 1;
        it.basePrice = u.price;
        it.currentPrice = Math.max(MIN_ITEM_PRICE, Math.round(u.price * ratio));
        it.description = u.desc;
    }
    d.itemUpdatesV1 = true;
    return true;
}

// تحديث وصف منتج الموسيقى بعد تغيير الأمر لـ .صوت (مرة وحدة)
function _renameMusicDesc(d) {
    if (d.musicDescV2) return false;
    const it = d.inventory['موسيقى'];
    if (it) it.description = 'يفعّل أمر .صوت <اسم الأغنية> مباشرة لمدة 24 ساعة — يبحث ويرسل المقطع الصوتي';
    d.musicDescV2 = true;
    return true;
}

// اسم صلاحية الموسيقى صار "صلاحية صوت" (لأن الأمر صار .صوت) — مرة وحدة
function _renameMusicName(d) {
    if (d.musicNameV3) return false;
    const it = d.inventory['موسيقى'];
    if (it) it.name = 'صلاحية صوت';
    d.musicNameV3 = true;
    return true;
}

// وصف الأسطورة يذكر كل الصلاحيات الحالية (مرة وحدة)
function _updateVipDesc(d) {
    if (d.vipDescV2) return false;
    const it = d.inventory['الاسطورة'];
    if (it) it.description = 'الاسطورة — كل الصلاحيات أسبوع كامل يفعّل كل الصلاحيات المؤقتة بالمتجر دفعة واحدة (ايديت، بحث، رابط، صوت، سونا، استخراج، صورة ملصق، صورة بوت) + خصم 10% دائم على كل المشتريات';
    d.vipDescV2 = true;
    return true;
}

// سعر صلاحيتي الاستخراج والصورة صار 1500 (مرة وحدة)
function _setNewPermPrices(d) {
    if (d.permPriceV4) return false;
    for (const id of ['استخراج_صوت', 'صورة_ملصق']) {
        const it = d.inventory[id];
        if (!it) continue;
        it.basePrice = 1500;
        it.currentPrice = 1500;
    }
    d.permPriceV4 = true;
    return true;
}

function _seedNewItems(d) {
    const NEW_ITEMS = [
        { id: 'ازالة_الحماية', type: 'shield_remove', name: 'إزالة الحماية', emoji: '🧹', price: 7000,
          desc: 'يمسح كل دروع الهدف (العادية + الملعونة) مهما كان عددها — ما يأثر على الدرع الفولاذي' },
        { id: 'قنبلة_نووية', type: 'nuke', name: 'قنبلة نووية', emoji: '☢️', price: 12000,
          desc: 'نفس تأثير القنبلة العادية بس تستهدف كل أعضاء القروب المسجلين دفعة وحدة' },
        { id: 'درع_فولاذي', type: 'steel_shield', name: 'درع فولاذي', emoji: '🔩', price: 10000,
          desc: 'حماية كاملة لمدة 24 ساعة — ما تُكسر ولا تُزال بأي طريقة طول مدتها (فعّله بـ.استخدم بعد الشراء)' },
        { id: 'درع_ملعون', type: 'cursed_shield', name: 'درع ملعون', emoji: '🌀', price: 4500,
          desc: 'يصد أي هجوم عليك ويعكسه على المهاجم نفسه (فعّله بـ.استخدم بعد الشراء)' },
        { id: 'احتكار_السوق', type: 'monopoly', name: 'احتكار السوق', emoji: '📈', price: 10000,
          desc: 'يرفع أسعار كل منتجات المتجر 25% على الجميع لمدة يوم كامل' },
        { id: 'تغيير_اللقب', type: 'nick_card', name: 'بطاقة تغيير اللقب', emoji: '✏️', price: 500, fixed: true,
          desc: 'تغيّر لقبك مرة وحدة. كل بطاقة = تغيير وحدة، واستخدمها بـ .تغيير لقب <اللقب الجديد>' },
        { id: 'استخراج_صوت', type: 'perm_extract', name: 'صلاحية استخراج', emoji: '🎧', price: 1500,
          desc: 'تفعّل أمر .استخراج (بالرد على فيديو) مباشرة لمدة 24 ساعة — يستخرج الصوت ويرسله' },
        { id: 'صورة_ملصق', type: 'perm_sticker_img', name: 'صلاحية صورة', emoji: '🖼️', price: 1500,
          desc: 'تفعّل أمر .صورة (بالرد على ملصق) مباشرة لمدة 24 ساعة — الملصق العادي يطلع صورة، والمتحرك يطلع فيديو' },
    ];
    let added = false;
    for (const it of NEW_ITEMS) {
        if (d.inventory[it.id]) continue;
        d.inventory[it.id] = {
            name: it.name, emoji: it.emoji, description: it.desc, stock: -1,
            type: it.type, basePrice: it.price, currentPrice: it.price,
            priceWeekStart: getWeekStart(), addedAt: Date.now(), lastPriceUpdate: Date.now(),
        };
        if (it.fixed) d.inventory[it.id].fixedPrice = true;
        added = true;
    }
    return added;
}

function saveShopData(data) {
    _cache   = data;
    _pending = data;
    if (_saveTimer) return;
    _saveTimer = setTimeout(() => {
        const toWrite = _pending;
        _saveTimer = null;
        _pending   = null;
        // ⚠️ بدون مسافات/تنسيق (compact) هنا لأنها تُستدعى كثير (كل عملية متجر/لعبة)
        // والملف كبير أصلاً (700KB+) — التنسيق الجميل (null, 2) يزيد الحجم والوقت
        // بدون أي فايدة، لأنه ملف بيانات داخلي محد يقرأه يدوياً أصلاً
        atomicWriteFile(SHOP_DATA_PATH, JSON.stringify(toWrite), e => {
            if (e) console.error('[SHOP DB] حفظ فاشل:', e);
        });
        maybeBackup().catch(e => console.error('[SHOP DB] فشل النسخ الاحتياطي:', e.message)); // نسخة احتياطية مقيّدة (مرة كل 30 دقيقة كحد أقصى) — async، ما توقف الحفظ
    }, 300);
}

// ============================================================
// 🚨 حفظ فوري (Sync) لأي تعديل معلّق — يُستدعى قبل أي خروج طارئ للعملية
// (uncaughtException / SIGTERM) عشان ما تروح نقاط/مشتريات الأعضاء لو
// طاحت العملية بالـ 300ms قبل ما يوصل الحفظ المؤجل العادي فوق
// ============================================================
function flushPendingSave() {
    if (_saveTimer) {
        clearTimeout(_saveTimer);
        _saveTimer = null;
    }
    if (_pending) {
        try {
            atomicWriteFileSync(SHOP_DATA_PATH, JSON.stringify(_pending));
            console.log('[SHOP DB] 💾 تم حفظ التغييرات المعلّقة قبل الإغلاق');
        } catch (e) {
            console.error('[SHOP DB] فشل الحفظ الفوري قبل الإغلاق:', e.message);
        }
        _pending = null;
    }
}

// ============================================================
// تصفير أسبوعي — نقاط + أسعار
// ============================================================
function checkWeekReset() {
    const d   = loadShopData();
    const now = getWeekStart();
    if (now <= d.currentWeekStart) return;

    // تصفير نقاط أسبوعية
    for (const u of Object.values(d.users)) {
        u.weeklyCoins = 0;
    }

    // إرجاع أسعار المخزن للأصلية
    for (const item of Object.values(d.inventory)) {
        item.currentPrice    = item.basePrice;
        item.priceWeekStart  = now;
        item.lastPriceUpdate = Date.now();
    }

    d.currentWeekStart = now;
    saveShopData(d);
    console.log('[SHOP] أسبوع جديد — تصفير النقاط والأسعار');
}

// ============================================================
// موعد التجديد القادم (نهاية الأسبوع الحالي)
// ============================================================
function getNextWeekReset() {
    checkWeekReset();
    const d = loadShopData();
    return d.currentWeekStart + 7 * 24 * 60 * 60 * 1000;
}

// ============================================================
// السوق المتقلب — كل ساعة تتغير أسعار كل سلعة عشوائياً ±25%
// ============================================================
const PRICE_UPDATE_INTERVAL_MS = 60 * 60 * 1000; // ساعة
const PRICE_FLUCTUATION_RANGE  = 0.25;            // ±25%
const MIN_ITEM_PRICE           = 1;

// أنواع المنتجات "المعروفة" (لها تصنيف ثابت بقائمة المتجر العادية — CATEGORY_MAP في commands/shop.js).
// أي منتج نوعه مو بهذي القائمة يُعتبر تلقائياً من فئة "📦 أخرى" ويدخل حوض المتجر الغامض تلقائياً.
const KNOWN_ITEM_TYPES = new Set([
    'gun', 'sabotage', 'steal', 'shop_ban', 'bomb',
    'shield',
    'falcon',
    'visit',
    'transfer',
    'name_tag', 'group_pic', 'group_photo', 'bot_pic',
    'loot_box', 'mid_box', 'high_box',
    'perm_tiktok_edit', 'perm_sticker', 'perm_tiktok_search', 'perm_music', 'perm_sona', 'perm_link_dl',
    'perm_extract', 'perm_sticker_img',
    'bet',
    'vip',
    'nick_card',
]);

// 🎁 المتجر الغامض: كل يوم منتج واحد بس من فئة "📦 أخرى" (KNOWN_ITEM_TYPES ما تشمل نوعه) يتوفر للشراء
// بسعره العادي (بدون أي خصم) — الميزة إنه يظهر يوم وحد بس وبعدها يختفي ويطلع غيره بكرة.
function checkFeaturedDiscount() {
    const d = loadShopData();
    const today = new Date().toISOString().slice(0, 10);
    if (d.featuredDiscount?.date === today && d.featuredDiscount?.itemId && d.inventory[d.featuredDiscount.itemId]) {
        return d.featuredDiscount;
    }
    const ids = _computeMysteryPoolIds(d);
    if (!ids.length) return null;
    const itemId = ids[Math.floor(Math.random() * ids.length)];
    d.featuredDiscount = { date: today, itemId };
    saveShopData(d);
    return d.featuredDiscount;
}

function getFeaturedDiscount(itemId = null) {
    const sale = checkFeaturedDiscount();
    if (!sale) return null;
    return !itemId || sale.itemId === itemId ? sale : null;
}

function checkPriceFluctuation() {
    const d   = loadShopData();
    const now = Date.now();
    let changed = false;

    for (const item of Object.values(d.inventory)) {
        if (item.fixedPrice) continue; // سعر ثابت (مثل بطاقة تغيير اللقب)
        if (!item.lastPriceUpdate) {
            item.lastPriceUpdate = now;
            changed = true;
            continue;
        }
        const elapsed = now - item.lastPriceUpdate;
        if (elapsed < PRICE_UPDATE_INTERVAL_MS) continue;

        const hoursPassed = Math.floor(elapsed / PRICE_UPDATE_INTERVAL_MS);
        // نسبة عشوائية جديدة بين -25% و +25% — تُطبَّق دائماً على السعر الأساسي (basePrice)
        // وليس على السعر الحالي، عشان ما يصير تراكم عشوائي يخلي السعر يطلع بشكل جنوني بعيد عن السعر الأصلي.
        // بهذا الشكل السعر الحالي يضل دائماً محصور بين -25% و +25% من السعر الأساسي.
        const pct = (Math.random() * 2 - 1) * PRICE_FLUCTUATION_RANGE;
        item.currentPrice = Math.max(MIN_ITEM_PRICE, Math.round(item.basePrice * (1 + pct)));
        item.lastPriceUpdate += hoursPassed * PRICE_UPDATE_INTERVAL_MS;
        changed = true;
    }

    if (changed) saveShopData(d);
}

// وقت أقرب تحديث سعر قادم لسلعة معينة (لعرضه لو احتجنا)
function getNextPriceUpdate(itemId) {
    const d    = loadShopData();
    const item = d.inventory[itemId];
    if (!item || !item.lastPriceUpdate) return null;
    return item.lastPriceUpdate + PRICE_UPDATE_INTERVAL_MS;
}

// ============================================================
// JID
// ============================================================
function normalizeShopJid(jid) {
    if (!jid) return jid;
    if (typeof jid === 'object') {
        jid = jid.jid || jid.id || jid.lid || '';
    }
    if (typeof jid !== 'string' || !jid) return jid || '';
    return jid.includes(':')
        ? jid.split(':')[0] + (jid.includes('@') ? '@' + jid.split('@')[1] : '')
        : jid;
}

// ============================================================
// تأثيرات — درع / كتم / حظر متجر
// ============================================================
function _ensureEffects(user) {
    if (!user.effects)  user.effects  = {};
    if (!user.coupons)  user.coupons  = [];
}

// يطبّع أي صيغة درع قديمة (active/expiresAt بدون count) إلى الصيغة الجديدة المكدّسة — درع واحد فعّال
function _normalizeShield(u) {
    const sh = u.effects?.shield;
    if (sh && typeof sh.count !== 'number') {
        u.effects.shield = { count: 1, activatedAt: sh.activatedAt || Date.now() };
    }
}

function hasShield(jid) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u) return false;
    _normalizeShield(u);
    return !!(u.effects?.shield && u.effects.shield.count > 0);
}

function getShieldCount(jid) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u) return 0;
    _normalizeShield(u);
    return u.effects?.shield?.count || 0;
}

// الدرع يبقى فعّال للأبد بدون مؤقت — كل وحدة تصد هجوم واحد بس، وتُضاف فوق اللي عندك لو اشتريت أكثر من وحدة
function setShield(jid, amount = 1) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u) return false;
    _ensureEffects(u);
    _normalizeShield(u);
    const current = u.effects.shield?.count || 0;
    u.effects.shield = { count: current + amount, activatedAt: Date.now() };
    saveShopData(d);
    return true;
}

// يكسر وحدة درع واحدة بعد ما تصد هجوم — لو ضلت وحدات، تبقى فعّالة؛ لو خلصت كلها، ينمسح التأثير
function consumeShield(jid) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u) return false;
    _normalizeShield(u);
    if (!u.effects?.shield || u.effects.shield.count <= 0) return false;
    u.effects.shield.count -= 1;
    if (u.effects.shield.count <= 0) delete u.effects.shield;
    saveShopData(d);
    return true;
}

// ============================================================
// 🛡️ درع فولاذي — حماية مؤقتة (24 ساعة) لا تُكسر ولا تُزال بأي طريقة
// ============================================================
function hasSteelShield(jid) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u || !u.effects?.steelShield) return false;
    if (Date.now() >= u.effects.steelShield.expiresAt) {
        delete u.effects.steelShield;
        saveShopData(d);
        return false;
    }
    return true;
}

function setSteelShield(jid, durationMs) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u) return false;
    _ensureEffects(u);
    u.effects.steelShield = { expiresAt: Date.now() + durationMs };
    saveShopData(d);
    return true;
}

// ============================================================
// 🌀 درع ملعون — يصد الهجوم ويعكسه على المهاجم نفسه (مكدّس زي الدرع العادي)
// ============================================================
function hasCursedShield(jid) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    return !!(u?.effects?.cursedShield?.count > 0);
}

function getCursedShieldCount(jid) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    return u?.effects?.cursedShield?.count || 0;
}

function setCursedShield(jid, amount = 1) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u) return false;
    _ensureEffects(u);
    const current = u.effects.cursedShield?.count || 0;
    u.effects.cursedShield = { count: current + amount };
    saveShopData(d);
    return true;
}

function consumeCursedShield(jid) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u?.effects?.cursedShield || u.effects.cursedShield.count <= 0) return false;
    u.effects.cursedShield.count -= 1;
    if (u.effects.cursedShield.count <= 0) delete u.effects.cursedShield;
    saveShopData(d);
    return true;
}

// ============================================================
// 🧹 إزالة الحماية — يمسح الدرع العادي + الدرع الملعون عن الهدف
// (الدرع الفولاذي مستثنى دائماً — ما يُزال بأي طريقة، هذا وعده الأساسي)
// ============================================================
function removeAllShields(jid) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u) return { removed: 0, hadSteel: false };
    let removed = 0;
    if (u.effects?.shield?.count > 0)       { removed += u.effects.shield.count; delete u.effects.shield; }
    if (u.effects?.cursedShield?.count > 0) { removed += u.effects.cursedShield.count; delete u.effects.cursedShield; }
    const hadSteel = !!(u.effects?.steelShield && Date.now() < u.effects.steelShield.expiresAt);
    saveShopData(d);
    return { removed, hadSteel };
}

// ============================================================
// 🧠 فحص دفاع موحّد — يستخدمه كل هجوم (مسدس/تخريب/سرقة/قنبلة) بدل الفحص اليدوي المكرر
// الأولوية: فولاذي (يصد بلا حدود لمدة 24 ساعة) > ملعون (يصد ويعكس) > عادي (يصد ويُستهلك)
// يرجع: { blocked: bool, reflected: bool, kind: 'steel'|'cursed'|'normal'|null }
// ============================================================
function checkDefense(jid) {
    if (hasSteelShield(jid)) {
        return { blocked: true, reflected: false, kind: 'steel' };
    }
    if (hasCursedShield(jid)) {
        consumeCursedShield(jid);
        return { blocked: true, reflected: true, kind: 'cursed' };
    }
    if (hasShield(jid)) {
        consumeShield(jid);
        return { blocked: true, reflected: false, kind: 'normal' };
    }
    return { blocked: false, reflected: false, kind: null };
}

// ============================================================
// 📈 احتكار السوق — يرفع كل أسعار المتجر 25% لمدة يوم (تأثير عام، مو شخصي)
// ============================================================
function setMonopoly(durationMs, pct = 25) {
    const d = loadShopData();
    d.monopoly = { expiresAt: Date.now() + durationMs, pct };
    saveShopData(d);
    return true;
}

function getMonopolyMultiplier() {
    const d = loadShopData();
    if (!d.monopoly) return 1;
    if (Date.now() >= d.monopoly.expiresAt) {
        delete d.monopoly;
        saveShopData(d);
        return 1;
    }
    return 1 + (d.monopoly.pct / 100);
}

function getMonopolyInfo() {
    const mult = getMonopolyMultiplier();
    if (mult === 1) return null;
    const d = loadShopData();
    return d.monopoly;
}

// ============================================================
// 🎁 المتجر الغامض — تلقائي بالكامل: أي منتج بالمخزن نوعه مو من الأنواع
// المعروفة (KNOWN_ITEM_TYPES) يدخل الحوض تلقائياً (يعني فئة "📦 أخرى" بالضبط).
// كل يوم يظهر منتج واحد عشوائي من الحوض بخصم عشوائي 10%–30%، ولا يظهر
// بقائمة المتجر العادية إلا في يوم عرضه.
// ============================================================
function _computeMysteryPoolIds(d) {
    return Object.keys(d.inventory).filter(id => {
        const item = d.inventory[id];
        return item && !KNOWN_ITEM_TYPES.has(item.type || id);
    });
}

// قائمة كل المنتجات المؤهلة تلقائياً لتظهر بالمتجر الغامض (للعرض/المعلومات فقط)
function getMysteryPool() {
    return _computeMysteryPoolIds(loadShopData());
}

// هل هذا المنتج من فئة "أخرى" (يعني تلقائياً من عناصر المتجر الغامض)؟
// يُستخدم لإخفائه من قائمة المتجر العادية ومنع شراءه إلا يوم عرضه بالمتجر الغامض
function isMysteryPoolItem(itemId) {
    const d = loadShopData();
    const item = d.inventory[itemId];
    if (!item) return false;
    return !KNOWN_ITEM_TYPES.has(item.type || itemId);
}

function isShopBanned(jid) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);

    // حظر دائم (بعد المسح الكامل) — يبقى فعّال حتى لو المستخدم مو مسجل أصلاً
    const hb = d.hardBans[norm];
    if (hb) {
        if (Date.now() >= hb.expiresAt) {
            delete d.hardBans[norm];
            saveShopData(d);
        } else {
            return true;
        }
    }

    const u = d.users[norm];
    if (!u || !u.effects?.shopBanned) return false;
    if (Date.now() >= u.effects.shopBanned.expiresAt) {
        delete u.effects.shopBanned;
        saveShopData(d);
        return false;
    }
    return true;
}

function setShopBan(jid, durationMs) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u) return false;
    _ensureEffects(u);
    u.effects.shopBanned = { expiresAt: Date.now() + durationMs };
    saveShopData(d);
    return true;
}

function removeShopBan(jid) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    let changed = false;

    if (d.hardBans[norm]) {
        delete d.hardBans[norm];
        changed = true;
    }

    const u = d.users[norm];
    if (u?.effects?.shopBanned) {
        delete u.effects.shopBanned;
        changed = true;
    }

    if (changed) saveShopData(d);
    return changed;
}

// حظر من المتجر + حذف كل بياناته نهائياً (كوينز، مشتريات، عناصر، صلاحيات، إنجازات، حتى التسجيل نفسه)
// المستخدم يُمسح بالكامل من قاعدة البيانات — كأنه ما سجّل أبداً — والحظر يبقى فعّال بشكل مستقل
// عن سجل المستخدم، فما يقدر يسجّل من جديد طول مدة الحظر.
function wipeAndBanFromShop(jid, durationMs) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);

    // مسح كامل ونهائي لسجل المستخدم
    delete d.users[norm];

    // الحظر يُسجّل بشكل مستقل حتى يستمر رغم حذف السجل
    d.hardBans[norm] = { expiresAt: Date.now() + durationMs, bannedAt: Date.now() };

    saveShopData(d);
    return true;
}

function isShopMuted(jid) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u || !u.effects?.shopMuted) return false;
    if (Date.now() >= u.effects.shopMuted.expiresAt) {
        delete u.effects.shopMuted;
        saveShopData(d);
        return false;
    }
    return true;
}

function setShopMute(jid, durationMs) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u) return false;
    _ensureEffects(u);
    u.effects.shopMuted = { expiresAt: Date.now() + durationMs };
    saveShopData(d);
    return true;
}

// تخريب اللقب
function setSabotage(jid, newName, durationMs) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u) return false;
    _ensureEffects(u);
    u.effects.sabotaged = {
        originalName : u.nickname,
        newName,
        expiresAt    : Date.now() + durationMs
    };
    u.nickname = newName;
    saveShopData(d);
    return true;
}

function checkSabotageExpiry(jid) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u || !u.effects?.sabotaged) return;
    if (Date.now() >= u.effects.sabotaged.expiresAt) {
        u.nickname = u.effects.sabotaged.originalName;
        delete u.effects.sabotaged;
        saveShopData(d);
    }
}

// لقب بجانب اسم القروب
function setNameTag(jid, tag, durationMs) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u) return false;
    _ensureEffects(u);
    u.effects.nameTag = { tag, expiresAt: Date.now() + durationMs };
    saveShopData(d);
    return true;
}

function getNameTag(jid) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u || !u.effects?.nameTag) return null;
    if (Date.now() >= u.effects.nameTag.expiresAt) {
        delete u.effects.nameTag;
        saveShopData(d);
        return null;
    }
    return u.effects.nameTag.tag;
}

// ============================================================
// صلاحيات مؤقتة (تُشترى من المتجر وتفعّل أوامر مباشرة لمدة معينة)
// البنية: user.effects.permissions = { "perm_key": { expiresAt } }
// ============================================================
function grantPermission(jid, key, durationMs) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u) return false;
    _ensureEffects(u);
    if (!u.effects.permissions) u.effects.permissions = {};
    u.effects.permissions[key] = { expiresAt: Date.now() + durationMs };
    saveShopData(d);
    return true;
}

function hasPermission(jid, key) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u || !u.effects?.permissions?.[key]) return false;
    if (Date.now() >= u.effects.permissions[key].expiresAt) {
        delete u.effects.permissions[key];
        saveShopData(d);
        return false;
    }
    return true;
}

// يرجع قائمة جميع الأعضاء اللي عندهم VIP فعّال حالياً (لعرض منشنهم بأعلى المتجر)
function getActiveVipJids() {
    const d   = loadShopData();
    const now = Date.now();
    const jids = [];
    for (const [jid, u] of Object.entries(d.users)) {
        const exp = u.effects?.permissions?.vip_status?.expiresAt;
        if (exp && exp > now) jids.push(jid);
    }
    return jids;
}

function getPermissionExpiry(jid, key) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u || !u.effects?.permissions?.[key]) return null;
    if (Date.now() >= u.effects.permissions[key].expiresAt) return null;
    return u.effects.permissions[key].expiresAt;
}

function markPermissionReminded(jid, key) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u || !u.effects?.permissions?.[key]) return false;
    u.effects.permissions[key].reminded = true;
    saveShopData(d);
    return true;
}

function extendPermission(jid, key, durationMs) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u || !u.effects?.permissions?.[key]) return false;
    const perm = u.effects.permissions[key];
    if (Date.now() >= perm.expiresAt) return false;
    perm.expiresAt += durationMs;
    delete perm.reminded;
    saveShopData(d);
    return true;
}

// ============================================================
// قسائم الخصم
// ============================================================
function addCoupon(jid, discount) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u) return false;
    _ensureEffects(u);
    u.coupons.push({ discount, addedAt: Date.now() });
    saveShopData(d);
    return true;
}

function getCoupons(jid) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u) return [];
    return (u.coupons || []);
}

// تُستخدم قسيمة وتُحذف بعد الشراء
function consumeCoupon(jid) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (!u || !u.coupons || u.coupons.length === 0) return null;
    const coupon = u.coupons.shift();   // أول قسيمة
    saveShopData(d);
    return coupon;
}

// ============================================================
// المستخدمون
// ============================================================
function isRegistered(jid) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    return !!(d.users[norm]);
}

function registerUser(jid, nickname) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    if (d.users[norm]) return false;
    if (isShopBanned(jid)) return false; // ممنوع يسجل من جديد طول مدة الحظر النهائي
    d.users[norm] = {
        nickname,
        coins       : 0,
        weeklyCoins : 0,
        purchases   : [],
        effects     : {},
        coupons     : [],
        registeredAt: Date.now()
    };
    saveShopData(d);
    return true;
}

function getUser(jid) {
    checkWeekReset();
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    if (u) { checkSabotageExpiry(jid); _ensureEffects(u); }
    return u || null;
}

function getUserCoins(jid) {
    const u = getUser(jid);
    return u ? u.coins : 0;
}

// أقصى رصيد نقاط ممكن يوصله أي مستخدم — أي زيادة (لعب، شراء مرتجع، تحويل، منح إداري) تُقصّ عند هذا السقف
const MAX_COINS = Infinity; // بدون سقف للنقاط

function addCoins(jid, amount, chatId) {
    checkWeekReset();
    if (!Number.isFinite(amount)) return false; // يمنع NaN/Infinity من إفساد الرصيد
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    if (!d.users[norm]) return false;
    d.users[norm].coins       = Math.min(d.users[norm].coins + amount, MAX_COINS);
    d.users[norm].weeklyCoins  = (d.users[norm].weeklyCoins || 0) + amount;
    if (chatId) d.users[norm].lastGroupJid = chatId; // آخر قروب اكتسب فيه نقاط — يُستخدم لتنبيه حارس الغش
    saveShopData(d);
    if (chatId && amount > 0) recordPoints(chatId, amount); // إحصائيات القروب اليومية
    return true;
}

function removeCoins(jid, amount) {
    checkWeekReset();
    if (!Number.isFinite(amount)) return false; // يمنع NaN/Infinity من إفساد الرصيد
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    if (!d.users[norm]) return false;
    if (d.users[norm].coins < amount) return false;
    d.users[norm].coins -= amount;
    saveShopData(d);
    return true;
}

function setCoins(jid, amount) {
    if (!Number.isFinite(amount)) return false; // يمنع NaN/Infinity من إفساد الرصيد
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    if (!d.users[norm]) return false;
    d.users[norm].coins = Math.min(amount, MAX_COINS);
    saveShopData(d);
    return true;
}

function setNickname(jid, nickname) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    if (!d.users[norm]) return false;
    d.users[norm].nickname = nickname;
    saveShopData(d);
    return true;
}

// حذف تسجيل عضو بالكامل (يقدر يسجل من جديد بعدها)
function unregisterUser(jid) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    if (!d.users[norm]) return false;
    delete d.users[norm];
    saveShopData(d);
    return true;
}

// تفعيل/تعطيل المتجر — على مستوى كل قروب لحاله (مو كل البوت مرة وحدة)
function isShopEnabled(chatId) {
    const d = loadShopData();
    if (!d.shopDisabledGroups) return true; // مفعّل افتراضياً
    return !d.shopDisabledGroups[chatId];
}

function setShopEnabled(chatId, enabled) {
    const d = loadShopData();
    if (!d.shopDisabledGroups) d.shopDisabledGroups = {};
    if (enabled) {
        delete d.shopDisabledGroups[chatId];
    } else {
        d.shopDisabledGroups[chatId] = true;
    }
    saveShopData(d);
}

// ============================================================
// مهام مؤقتة محفوظة (اللقب / كتم المسدس)
// السبب: setTimeout بالذاكرة يضيع لو البوت انعاد تشغيله — هذا يخليها تنجو
// ============================================================
function addPendingAction(action) {
    const d = loadShopData();
    if (!d.pendingActions) d.pendingActions = [];
    d.pendingActions.push(action);
    saveShopData(d);
}

function removePendingAction(matchFn) {
    const d = loadShopData();
    if (!d.pendingActions) return;
    d.pendingActions = d.pendingActions.filter(a => !matchFn(a));
    saveShopData(d);
}

function getPendingActions() {
    const d = loadShopData();
    return d.pendingActions || [];
}

function getAllUsers() {
    checkWeekReset();
    return loadShopData().users;
}

// ============================================================
// منح نقاط الفعالية
// ============================================================
const GAME_WIN_POINTS = 50;

// نقاط كل فعالية — يُستخدم في .فعاليات وفي كل ملفات الألعاب
const GAME_POINTS = {
    typing   : 50,
    dismantle: 75,
    assemble : 150,
    image    : 75,
    emoji    : 90,
    flag     : 100,
    reverse  : 100,
    fruits   : 65,
    math     : 70,
    bomb     : 120,
};

function awardGameWin(jid, type, chatId) {
    const norm = normalizeShopJid(jid);
    try { require('./gameTally').onRoundEnd(chatId, norm, type); } catch (e) { /* ignore */ }
    if (!isRegistered(norm)) return false;
    const base = (type && GAME_POINTS[type]) ? GAME_POINTS[type] : GAME_WIN_POINTS;
    const pts = Math.round(base * engagement.eventMult('games'));
    engagement.bump(norm, 'wins', 1);
    engagement.addScore(norm, pts);
    return addCoins(norm, pts, chatId);
}

// ============================================================
// المخزن
// ============================================================
function getInventory() {
    checkWeekReset();
    checkPriceFluctuation();
    checkFeaturedDiscount();
    return loadShopData().inventory;
}

function addItem(itemId, name, price, description, stock, emoji = '🎁', type = null) {
    const d = loadShopData();
    d.inventory[itemId] = {
        name, emoji, description, stock,
        type         : type || itemId, // النوع الداخلي المستخدم بمنطق .استخدم (ثابت بالإنقليزي دايماً)
        basePrice    : price,
        currentPrice : price,
        priceWeekStart: getWeekStart(),
        lastPriceUpdate: Date.now(),
        addedAt      : Date.now()
    };
    saveShopData(d);
    return true;
}

function removeItem(itemId) {
    const d = loadShopData();
    if (!d.inventory[itemId]) return false;
    delete d.inventory[itemId];
    saveShopData(d);
    return true;
}

function getItem(itemId) {
    checkWeekReset();
    checkPriceFluctuation();
    checkFeaturedDiscount();
    return loadShopData().inventory[itemId] || null;
}

function updateItemStock(itemId, newStock) {
    const d = loadShopData();
    if (!d.inventory[itemId]) return false;
    d.inventory[itemId].stock = newStock;
    saveShopData(d);
    return true;
}

function updateItemBasePrice(itemId, newPrice) {
    const d = loadShopData();
    if (!d.inventory[itemId]) return false;
    d.inventory[itemId].basePrice    = newPrice;
    d.inventory[itemId].currentPrice = newPrice;
    saveShopData(d);
    return true;
}

// زيادة 2.5% بعد كل عملية شراء — لكن محصورة بحد أقصى +25% من السعر الأساسي
function inflateItemPrice(itemId) {
    const d = loadShopData();
    if (!d.inventory[itemId]) return;
    const item = d.inventory[itemId];
    const maxPrice = Math.round(item.basePrice * (1 + PRICE_FLUCTUATION_RANGE));
    item.currentPrice = Math.min(Math.ceil(item.currentPrice * 1.025), maxPrice);
    saveShopData(d);
}

// يمنح المستخدم منتج مجاناً (بدون خصم نقاط) — تُستخدم لجوائز الصناديق
function grantFreeItem(jid, itemId) {
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const u    = d.users[norm];
    const item = d.inventory[itemId];
    if (!u || !item) return false;
    u.purchases.push({ itemId, itemName: item.name, price: 0, at: Date.now(), won: true });
    saveShopData(d);
    return true;
}

// ============================================================
// الشراء (مع دعم القسيمة)
// ============================================================
// opts.quantity: عدد الوحدات المطلوب شراؤها بنفس العملية (افتراضي 1). القسيمة تُطبَّق على أول وحدة بس
// (نفس منطق "أول عملية شراء قادمة")، وسعر كل وحدة تالية يرتفع 2.5% زي شراء منفصل بالضبط.
function purchaseItem(jid, itemId, opts = {}) {
    const eliteDiscount = opts.eliteDiscount || 0; // خصم النخبة 50% — يُمرَّر من شوب.js لغير المؤسسين من أعضاء النخبة
    const quantity = Math.max(1, Math.floor(opts.quantity || 1));
    checkWeekReset();
    const d    = loadShopData();
    const norm = normalizeShopJid(jid);
    const user = d.users[norm];
    const item = d.inventory[itemId];

    if (!user)                                  return { ok: false, reason: 'notRegistered' };
    if (!item)                                  return { ok: false, reason: 'notFound' };
    if (item.stock !== -1 && item.stock < quantity) return { ok: false, reason: 'outOfStock', available: Math.max(0, item.stock) };

    // خصم المتجر الغامض (الخصم اليومي الوحيد بالمتجر — منتج واحد من فئة "أخرى" كل يوم)
    const sale = getFeaturedDiscount(itemId);
    const bestSale = sale?.discount || 0;

    const vipExp = user.effects?.permissions?.vip_status?.expiresAt;
    const vipDiscount = (vipExp && vipExp > Date.now()) ? 10 : 0;
    const baseDiscount = Math.max(vipDiscount, eliteDiscount);
    const baseDiscountSource = eliteDiscount >= vipDiscount ? 'elite' : 'vip';

    const useCoupon = !!(user.coupons && user.coupons.length > 0 && user.coupons[0].discount > baseDiscount);

    const maxPrice = Math.round(item.basePrice * (1 + PRICE_FLUCTUATION_RANGE));
    let simPrice   = item.currentPrice;
    let totalPrice = 0;
    const unitPrices = [];
    for (let i = 0; i < quantity; i++) {
        let unitPrice = Math.round(simPrice * getMonopolyMultiplier());
        if (bestSale > 0) {
            unitPrice = Math.max(MIN_ITEM_PRICE, Math.ceil(unitPrice * (1 - bestSale / 100)));
        }
        const unitDiscount = (i === 0 && useCoupon) ? user.coupons[0].discount : baseDiscount;
        if (unitDiscount > 0) {
            unitPrice = Math.max(MIN_ITEM_PRICE, Math.ceil(unitPrice * (1 - unitDiscount / 100)));
        }
        unitPrices.push(unitPrice);
        totalPrice += unitPrice;
        simPrice = Math.min(Math.ceil(simPrice * 1.025), maxPrice); // نفس ارتفاع السعر لكل وحدة تُشترى
    }

    if (user.coins < totalPrice) return { ok: false, reason: 'noCoins', need: totalPrice - user.coins };

    user.coins -= totalPrice;
    if (item.stock !== -1) item.stock -= quantity;
    for (let i = 0; i < quantity; i++) {
        user.purchases.push({ itemId, itemName: item.name, price: unitPrices[i], at: Date.now() });
    }
    const couponUsed = useCoupon ? user.coupons.shift() : null;
    item.currentPrice = simPrice; // نفس أثر استدعاء inflateItemPrice لكل وحدة

    saveShopData(d);

    return {
        ok: true, item, finalPrice: totalPrice, quantity, remaining: user.coins, couponUsed,
        vipDiscountApplied: (!couponUsed && baseDiscount > 0 && baseDiscountSource === 'vip') ? baseDiscount : 0,
        eliteDiscountApplied: (!couponUsed && baseDiscount > 0 && baseDiscountSource === 'elite') ? baseDiscount : 0,
        featuredDiscountApplied: bestSale
    };
}

// ============================================================
// لوحة الصدارة الأسبوعية
// ============================================================
function getWeeklyLeaderboard(limit = 5) {
    checkWeekReset();
    const users = loadShopData().users;
    return Object.entries(users)
        .map(([jid, u]) => ({ jid, nickname: u.nickname, weeklyCoins: u.weeklyCoins || 0 }))
        .filter(u => u.weeklyCoins > 0)
        .sort((a, b) => b.weeklyCoins - a.weeklyCoins)
        .slice(0, limit);
}


// ============================================================
// البنك 🏦
// ============================================================
const BANK_FEE_RATE = 0.10; // 10% رسوم إيداع

function getBankBalance(jid, chatId) {
    const norm = normalizeShopJid(jid);
    const d    = loadShopData();
    return d.users[norm]?.bankBalance ?? 0;
}

function depositBank(jid, amount, chatId) {
    const norm = normalizeShopJid(jid);
    if (!isRegistered(norm)) return { ok: false, reason: 'notRegistered' };
    if (!amount || amount <= 0) return { ok: false, reason: 'invalidAmount' };

    const d    = loadShopData();
    const user = d.users[norm];
    if (!user) return { ok: false, reason: 'notRegistered' };
    if (user.coins < amount) return { ok: false, reason: 'noCoins', have: user.coins };

    const fee       = Math.round(amount * BANK_FEE_RATE);
    const deposited = amount - fee;

    user.coins -= amount;
    if (!user.bankBalance) user.bankBalance = 0;
    user.bankBalance += deposited;
    saveShopData(d);

    return { ok: true, fee, deposited, newCoins: user.coins, newBank: user.bankBalance };
}

function withdrawBank(jid, amount, chatId) {
    const norm = normalizeShopJid(jid);
    if (!isRegistered(norm)) return { ok: false, reason: 'notRegistered' };

    const d    = loadShopData();
    const user = d.users[norm];
    if (!user) return { ok: false, reason: 'notRegistered' };
    if (!user.bankBalance || user.bankBalance <= 0) return { ok: false, reason: 'emptyBank' };

    const withdrawn = amount > 0 ? Math.min(amount, user.bankBalance) : user.bankBalance;
    user.bankBalance -= withdrawn;
    user.coins       = Math.min(user.coins + withdrawn, MAX_COINS);
    saveShopData(d);

    return { ok: true, withdrawn, newCoins: user.coins, newBank: user.bankBalance };
}

// ============================================================
// القروض 💳 — تاخذ لين مليون نقطة، تسدّدها خلال 7 أيام بفائدة 10%
// التأخير = عقوبات تكبر مع قيمة القرض: فائدة يومية + سحب تلقائي من النقاط ثم البنك + حظر من المتجر
// ============================================================
const LOAN_MIN          = 1_000;
const LOAN_MAX          = 1_000_000;
const LOAN_INTEREST     = 0.10;              // فائدة الأصل كامل
const LOAN_TERM_MS      = 7 * 24 * 3600_000; // مهلة السداد
const LOAN_DAY_MS       = 24 * 3600_000;
const LOAN_SWEEP_MS     = 10 * 60_000;       // كل كم دقيقة نفحص المتأخرين

// الشريحة حسب قيمة القرض الأصلي
function loanTier(principal) {
    if (principal <= 50_000)  return { name: 'صغير',  dailyRate: 0.02, banMs: 6 * 3600_000 };
    if (principal <= 300_000) return { name: 'متوسط', dailyRate: 0.03, banMs: 24 * 3600_000 };
    return                           { name: 'كبير',  dailyRate: 0.05, banMs: 72 * 3600_000 };
}

// يطبّق عقوبات الأيام المتأخرة (مرة لكل يوم) — يرجّع تقرير لو صار شي
// ── التصفية الإجبارية: لو الدين باقي بعد النقاط والبنك، تُباع أصول اللاعب (مصنع/مملكة/مزرعة) ──
const _liquidators = [];
function registerLoanLiquidator(fn) { _liquidators.push(fn); }
function runLiquidators(jid, amount) {
    let got = 0;
    for (const fn of _liquidators) {
        if (got >= amount) break;
        try { got += Number(fn(jid, amount - got)) || 0; }
        catch (e) { console.error('[LOAN] فشلت التصفية:', e.message); }
    }
    return Math.min(got, amount);
}
// لو القرض متأخر، المستخدم ممنوع من المملكة/المزرعة/المصنع لين يسدّد
function isLoanBlocked(jid, now = Date.now()) {
    const d = loadShopData();
    const u = d.users[normalizeShopJid(jid)];
    return !!(u && u.loan && u.loan.owed > 0 && now > u.loan.dueAt);
}

function applyLoanPenalties(u, now = Date.now(), jid = null) {
    const L = u.loan;
    if (!L || L.owed <= 0 || now <= L.dueAt) return null;
    const tier = loanTier(L.principal);
    const since = L.lastPenaltyAt || L.dueAt;
    const days = Math.floor((now - since) / LOAN_DAY_MS);
    if (days < 1) return null;

    const rep = { days, interest: 0, collectedCoins: 0, collectedBank: 0, banned: false, cleared: false, tier: tier.name };
    for (let i = 0; i < days; i++) {
        const add = Math.ceil(L.owed * tier.dailyRate);
        L.owed += add;
        rep.interest += add;
    }
    // سحب تلقائي: أول من النقاط، وبعدين من رصيد البنك
    const fromCoins = Math.min(u.coins || 0, L.owed);
    u.coins = (u.coins || 0) - fromCoins;
    L.owed -= fromCoins; rep.collectedCoins = fromCoins;
    const fromBank = Math.min(u.bankBalance || 0, L.owed);
    u.bankBalance = (u.bankBalance || 0) - fromBank;
    L.owed -= fromBank; rep.collectedBank = fromBank;

    // التصفية الإجبارية للأصول إذا الدين باقي
    if (L.owed > 0 && jid) {
        const sold = runLiquidators(jid, L.owed);
        L.owed -= sold; rep.collectedAssets = sold;
    }

    // حظر من المتجر حسب الشريحة (يتجدد كل يوم متأخر)
    _ensureEffects(u);
    u.effects.shopBanned = { expiresAt: now + tier.banMs };
    rep.banned = true;

    L.lastPenaltyAt = since + days * LOAN_DAY_MS;
    if (L.owed <= 0) { delete u.loan; rep.cleared = true; }
    return rep;
}

function getLoanStatus(jid, now = Date.now()) {
    const norm = normalizeShopJid(jid);
    const d    = loadShopData();
    const u    = d.users[norm];
    if (!u) return null;
    const rep = applyLoanPenalties(u, now, norm);
    if (rep) saveShopData(d);
    if (!u.loan) return { active: false, lastReport: rep };
    const L = u.loan;
    return {
        active: true, principal: L.principal, owed: L.owed, dueAt: L.dueAt,
        overdue: now > L.dueAt, tier: loanTier(L.principal).name,
        dailyRate: loanTier(L.principal).dailyRate, lastReport: rep,
    };
}

function takeLoan(jid, amount, chatId) {
    const norm = normalizeShopJid(jid);
    if (!isRegistered(norm)) return { ok: false, reason: 'notRegistered' };
    if (!Number.isInteger(amount) || amount < LOAN_MIN || amount > LOAN_MAX) return { ok: false, reason: 'range' };
    const d    = loadShopData();
    const u    = d.users[norm];
    if (!u) return { ok: false, reason: 'notRegistered' };
    applyLoanPenalties(u, Date.now(), norm);
    if (u.loan) return { ok: false, reason: 'hasLoan', owed: u.loan.owed };
    if ((u.coins || 0) + amount > MAX_COINS) return { ok: false, reason: 'capped' };

    const now = Date.now();
    const owed = Math.round(amount * (1 + LOAN_INTEREST));
    u.loan = { principal: amount, owed, issuedAt: now, dueAt: now + LOAN_TERM_MS, lastPenaltyAt: null };
    u.coins = (u.coins || 0) + amount;
    saveShopData(d);
    return { ok: true, principal: amount, owed, dueAt: u.loan.dueAt, newCoins: u.coins, tier: loanTier(amount).name };
}

function repayLoan(jid, amount, chatId) {
    const norm = normalizeShopJid(jid);
    if (!isRegistered(norm)) return { ok: false, reason: 'notRegistered' };
    const d    = loadShopData();
    const u    = d.users[norm];
    if (!u) return { ok: false, reason: 'notRegistered' };
    applyLoanPenalties(u, Date.now(), norm);
    if (!u.loan) return { ok: false, reason: 'noLoan' };
    const want = amount > 0 ? Math.min(amount, u.loan.owed) : u.loan.owed;
    const pay  = Math.min(want, u.coins || 0);
    if (pay <= 0) return { ok: false, reason: 'noCoins', have: u.coins || 0, owed: u.loan.owed };
    u.coins -= pay;
    u.loan.owed -= pay;
    const cleared = u.loan.owed <= 0;
    if (cleared) delete u.loan;
    saveShopData(d);
    return { ok: true, paid: pay, remaining: cleared ? 0 : u.loan.owed, cleared, newCoins: u.coins };
}

// فحص دوري للمتأخرين (حتى لو ما أحد فتح .بنك)
function sweepLoans() {
    try {
        const d = loadShopData();
        let changed = false;
        for (const [key, u] of Object.entries(d.users || {})) {
            if (u.loan && applyLoanPenalties(u, Date.now(), key)) changed = true;
        }
        if (changed) saveShopData(d);
    } catch (e) { console.error('[LOAN] فشل فحص القروض:', e.message); }
}
const _loanSweepTimer = setInterval(sweepLoans, LOAN_SWEEP_MS);
if (_loanSweepTimer.unref) _loanSweepTimer.unref();

// ============================================================
// exports
// ============================================================
module.exports = {
    loadShopData, saveShopData, flushPendingSave,
    getWeekStart, checkWeekReset, getNextWeekReset, checkFeaturedDiscount, getFeaturedDiscount,
    checkPriceFluctuation, getNextPriceUpdate,
    isShopEnabled, setShopEnabled,
    addPendingAction, removePendingAction, getPendingActions,
    normalizeShopJid,
    // مستخدمون
    isRegistered, registerUser, unregisterUser, getUser, getUserCoins, setNickname,
    addCoins, removeCoins, setCoins, MAX_COINS, getAllUsers,
    // فعاليات
    awardGameWin, GAME_WIN_POINTS, GAME_POINTS,
    getBankBalance, depositBank, withdrawBank, BANK_FEE_RATE,
    takeLoan, repayLoan, getLoanStatus, LOAN_MIN, LOAN_MAX, LOAN_INTEREST, loanTier, sweepLoans,
    registerLoanLiquidator, isLoanBlocked,
    // تأثيرات
    hasShield, setShield, consumeShield, getShieldCount,
    hasSteelShield, setSteelShield,
    hasCursedShield, setCursedShield, consumeCursedShield, getCursedShieldCount,
    removeAllShields, checkDefense,
    setMonopoly, getMonopolyMultiplier, getMonopolyInfo,
    getMysteryPool, isMysteryPoolItem,
    isShopBanned, setShopBan, removeShopBan, wipeAndBanFromShop,
    isShopMuted, setShopMute,
    setSabotage, checkSabotageExpiry,
    setNameTag, getNameTag,
    // صلاحيات مؤقتة (المتجر)
    grantPermission, hasPermission, getActiveVipJids, getPermissionExpiry, markPermissionReminded, extendPermission,
    // قسائم
    addCoupon, getCoupons, consumeCoupon,
    // مخزن
    getInventory, addItem, removeItem, getItem,
    updateItemStock, updateItemBasePrice, inflateItemPrice,
    // شراء
    purchaseItem,
    grantFreeItem,
    // صدارة
    getWeeklyLeaderboard
};
