/**
 * 🌾 مزرعة مصغرة داخل متجر النقاط
 * اللعبة تعتمد على الوقت: الزراعة تنمو، الحيوانات تنتج، والمخزن
 * والطلبات والتطوير والتجارة كلها تُحسب من نقاط المتجر.
 */
const fs = require('fs');
const path = require('path');
const { atomicWriteFileSync, atomicWriteFile } = require('../lib/atomicWrite');
const {
    isRegistered, getUser, getUserCoins, addCoins, removeCoins, normalizeShopJid
} = require('../lib/shopDb');
const { safeSend } = require('../lib/safeSend');
const { requestDelete, confirmDelete } = require('../lib/deleteConfirm');

const DATA_PATH = path.join(__dirname, '../data/farmData.json');
let _data = null;
let _saveTimer = null;
let _pending = null;

const CROPS = {
    'قمح':    { name:'قمح', emoji:'🌾', seed:80,  sell:100, grow:60_000, drop:{'خشب نادر':0.10} },
    'جزر':   { name:'جزر', emoji:'🥕', seed:120, sell:150, grow:120_000, drop:{'مسامير':0.10} },
    'ذرة':   { name:'ذرة', emoji:'🌽', seed:180, sell:225, grow:180_000, drop:{'ألواح':0.08} },
    'قطن':   { name:'قطن', emoji:'🌿', seed:220, sell:275, grow:240_000, drop:{'صوف':0.12} },
    'فراولة': { name:'فراولة', emoji:'🍓', seed:320, sell:411, grow:300_000, drop:{'جوهرة':0.05} },
    'عنب':   { name:'عنب', emoji:'🍇', seed:500, sell:643,grow:520_000, drop:{'حجر نادر':0.08, 'جوهرة':0.02} },
    'طماطم': { name:'طماطم', emoji:'🍅', seed:150, sell:188, grow:150_000, drop:{'مسامير':0.08, 'خشب نادر':0.06} },
    'يقطين': { name:'يقطين', emoji:'🎃', seed:650, sell:859,grow:561_000, drop:{'حجر نادر':0.10, 'جوهرة':0.03} },
    // ── محاصيل البيت (تنفتح مع مستويات البيت) ──
    'بطاطس':     { name:'بطاطس', emoji:'🥔', seed:60,   sell:75,   grow:72_000,  drop:{'خشب نادر':0.05} },
    'فلفل':      { name:'فلفل', emoji:'🫑', seed:260,  sell:334,  grow:240_000, drop:{'مسامير':0.08} },
    'بروكلي':    { name:'بروكلي', emoji:'🥦', seed:420,  sell:555,  grow:343_000, drop:{'ألواح':0.08} },
    'توت':       { name:'توت', emoji:'🫐', seed:700,  sell:950, grow:504_000, drop:{'حجر نادر':0.08, 'جوهرة':0.02} },
    'مانجو':     { name:'مانجو', emoji:'🥭', seed:1000, sell:1393, grow:706_000, drop:{'جوهرة':0.05} },
    'زعفران':    { name:'زعفران', emoji:'🌸', seed:1600, sell:2286, grow:1_045_000, drop:{'جوهرة':0.08} },
    'ورد ذهبي':  { name:'ورد ذهبي', emoji:'🏵️', seed:2400, sell:3514, grow:1_482_000, drop:{'جوهرة':0.10} },
    'جوز الهند': { name:'جوز الهند', emoji:'🥥', seed:4000, sell:6000, grow:2_430_000, drop:{'جوهرة':0.15} },
};

const ANIMALS = {
    'دجاجة': { name:'دجاجة', emoji:'🐔', price:900, product:'بيض', every:600_000, qty:1 },
    'بقرة':   { name:'بقرة',   emoji:'🐄', price:2500, product:'حليب', every:1_200_000, qty:1 },
    'خروف':   { name:'خروف',   emoji:'🐑', price:3200, product:'صوف', every:1_800_000, qty:1 },
    // ── حيوانات البيت (تنفتح مع مستويات البيت) ──
    'أرنب':   { name:'أرنب',   emoji:'🐰', price:1400,  product:'فرو',   every:2_520_000, qty:1 },
    'عنزة':   { name:'عنزة',   emoji:'🐐', price:4000,  product:'حليب ماعز', every:1_400_000, qty:1 },
    'خلية نحل': { name:'خلية نحل', emoji:'🐝', price:5500, product:'عسل',  every:1_661_000, qty:1 },
    'فرس':    { name:'فرس',    emoji:'🐴', price:9000,  product:'حليب الخيل', every:1_680_000, qty:1 },
    'بطة':    { name:'بطة',    emoji:'🦆', price:12000, product:'ريش',   every:800_000, qty:1 },
    // ── حيوانات المستوى 8 ──
    'جاموسة': { name:'جاموسة', emoji:'🐃', price:15000, product:'حليب الجاموس', every:648_000, qty:1 },
    'ناقة':   { name:'ناقة',   emoji:'🐪', price:20000, product:'وبر',   every:771_000, qty:1 },
};

// مستوى البيت المطلوب لفتح كل محصول وحيوان
const CROP_UNLOCK = {
    'قمح':1,'جزر':1,'ذرة':1,'قطن':1,'طماطم':1,'بطاطس':1,
    'فراولة':2,'عنب':2,'فلفل':2,'يقطين':3,'بروكلي':3,'توت':4,
    'مانجو':5,'زعفران':6,'ورد ذهبي':7,'جوز الهند':8,
};
const ANIMAL_UNLOCK = { 'دجاجة':1,'بقرة':1,'خروف':1,'أرنب':2,'عنزة':3,'خلية نحل':4,'فرس':5,'بطة':6,'جاموسة':8,'ناقة':8 };
// أسماء الحيوانات القديمة (قبل التعديل) — تنتقل تلقائياً للاسم الجديد
const ANIMAL_RENAMES = { 'ماعز':'عنزة', 'نحلة':'خلية نحل', 'حصان':'فرس', 'بط':'بطة', 'جاموس':'جاموسة', 'جمل':'ناقة' };
// البيت يزيد سعر البيع 4% لكل مستوى فوق الأول (المستوى 8 = +28%)
function houseSellMult(f){ return 1 + 0.04*((f.houseLevel||1)-1); }

const PRODUCTS = {
    'بيض':      { name:'بيض', emoji:'🥚', sell:165, buy:264 },
    'حليب':     { name:'حليب', emoji:'🥛', sell:565, buy:904 },
    'صوف':     { name:'صوف', emoji:'🧶', sell:986, buy:1578 },
    'خشب نادر': { name:'خشب نادر', emoji:'🪵', sell:500, buy:800 },
    'مسامير':   { name:'مسامير', emoji:'🔩', sell:750, buy:1200 },
    'ألواح':     { name:'ألواح', emoji:'🪚', sell:1100, buy:1760 },
    'حجر نادر': { name:'حجر نادر', emoji:'🪨', sell:1350, buy:2160 },
    'جوهرة':    { name:'جوهرة', emoji:'💎', sell:3750, buy:6000 },
    // ── منتجات حيوانات البيت ──
    'فرو':   { name:'فرو', emoji:'🧣', sell:700,  buy:1120 },
    'حليب ماعز':   { name:'حليب ماعز', emoji:'🥛', sell:700, buy:1120 },
    'عسل':   { name:'عسل', emoji:'🍯', sell:1200, buy:1920 },
    'حليب الخيل': { name:'حليب الخيل', emoji:'🥛', sell:1400, buy:2240 },
    'ريش':   { name:'ريش', emoji:'🪶', sell:800, buy:1280 },
    'حليب الجاموس': { name:'حليب الجاموس', emoji:'🥛', sell:900, buy:1440 },
    'وبر':   { name:'وبر', emoji:'🧵', sell:1500, buy:2400 },
};

// ============================================================
// مطابقة أسماء ذكية (تتجاهل فروقات الكتابة الشائعة بالعربي)
// ============================================================
// المشكلة الحقيقية غالباً مو إن الاسم إنجليزي، بل إن المستخدم يكتب
// "دجاجه" بدل "دجاجة" أو "بقره" بدل "بقرة" (خلط شائع بين ة/ه على لوحة
// المفاتيح)، أو يضيف مسافة زيادة، فتفشل المطابقة الحرفية exact-match.
// هذي الدالة توحّد الحروف المتشابهة بالنطق قبل المقارنة فقط (ما تغيّر
// الاسم المعروض للمستخدم أبداً).
function normalizeAr(s) {
    return String(s || '')
        .trim()
        .replace(/[\u064B-\u0652]/g, '')      // إزالة التشكيل
        .replace(/[أإآ]/g, 'ا')
        .replace(/ى/g, 'ي')
        .replace(/ه/g, 'ة')                    // ه <-> ة تعتبر نفس الحرف بالمطابقة
        .replace(/\s+/g, ' ')
        .toLowerCase();
}
function buildResolver(obj) {
    const map = new Map();
    for (const key of Object.keys(obj)) map.set(normalizeAr(key), key);
    return (input) => {
        if (!input) return null;
        if (obj[input]) return input; // مطابقة حرفية مباشرة أسرع
        return map.get(normalizeAr(input)) || null;
    };
}
const resolveCropKey = buildResolver(CROPS);
const resolveAnimalKey = buildResolver(ANIMALS);
const resolveProductKey = buildResolver(PRODUCTS);
function resolveItemKey(input) {
    return resolveCropKey(input) || resolveProductKey(input) || null;
}

const UPGRADE_COSTS = {
    field: {
        2:{coins:2500, 'خشب نادر':5, 'مسامير':3}, 3:{coins:7000, 'خشب نادر':10, 'مسامير':8, 'ألواح':5},
        4:{coins:16000, 'خشب نادر':18, 'مسامير':14, 'ألواح':10, 'حجر نادر':5},
        5:{coins:35000, 'خشب نادر':30, 'مسامير':25, 'ألواح':18, 'حجر نادر':12, 'جوهرة':1},
        6:{coins:70000, 'خشب نادر':40, 'مسامير':35, 'ألواح':25, 'حجر نادر':18, 'جوهرة':4},
        7:{coins:120000, 'خشب نادر':50, 'مسامير':45, 'ألواح':35, 'حجر نادر':25, 'جوهرة':6},
        8:{coins:200000, 'خشب نادر':60, 'مسامير':55, 'ألواح':45, 'حجر نادر':35, 'جوهرة':8},
    },
    storage: {
        2:{coins:2500, 'ألواح':5, 'حجر نادر':2}, 3:{coins:7000, 'ألواح':10, 'حجر نادر':7, 'مسامير':8},
        4:{coins:16000, 'ألواح':20, 'حجر نادر':15, 'جوهرة':1},
        5:{coins:35000, 'ألواح':35, 'حجر نادر':25, 'جوهرة':3},
        6:{coins:70000, 'ألواح':40, 'حجر نادر':28, 'جوهرة':4},
        7:{coins:120000, 'ألواح':50, 'حجر نادر':35, 'جوهرة':6},
        8:{coins:200000, 'ألواح':60, 'حجر نادر':45, 'جوهرة':8},
    },
    barn: {
        2:{coins:3000, 'ألواح':6, 'خشب نادر':5}, 3:{coins:8000, 'ألواح':12, 'خشب نادر':12, 'حجر نادر':5},
        4:{coins:18000, 'ألواح':24, 'حجر نادر':15, 'جوهرة':1}, 5:{coins:40000, 'ألواح':40, 'حجر نادر':30, 'جوهرة':4},
        6:{coins:75000, 'ألواح':45, 'خشب نادر':35, 'حجر نادر':25, 'جوهرة':4},
        7:{coins:125000, 'ألواح':50, 'خشب نادر':40, 'حجر نادر':30, 'جوهرة':6},
        8:{coins:200000, 'ألواح':60, 'خشب نادر':50, 'حجر نادر':40, 'جوهرة':8},
    },
    house: {
        2:{coins:4000, 'خشب نادر':10, 'ألواح':5}, 3:{coins:10000, 'خشب نادر':20, 'ألواح':12, 'مسامير':10},
        4:{coins:25000, 'ألواح':25, 'حجر نادر':15, 'جوهرة':2}, 5:{coins:60000, 'ألواح':50, 'حجر نادر':35, 'جوهرة':6},
        6:{coins:90000, 'ألواح':60, 'حجر نادر':40, 'جوهرة':6},
        7:{coins:140000, 'ألواح':70, 'حجر نادر':50, 'جوهرة':8},
        8:{coins:220000, 'ألواح':80, 'حجر نادر':60, 'جوهرة':10},
    },
};

const UPGRADE_TYPE_LABELS = { field:'🌱 الحقل', storage:'📦 المخزن', barn:'🐄 الحظيرة', house:'🏠 البيت' };
const UPGRADE_TYPE_ALIASES = {
    'حقل':'field', 'حقول':'field',
    'مخزن':'storage', 'مستودع':'storage',
    'حظيرة':'barn', 'حظيره':'barn',
    'بيت':'house', 'منزل':'house',
};
function resolveUpgradeType(input){
    if(!input) return null;
    if(UPGRADE_COSTS[input]) return input; // يدعم لسا الكتابة بالإنجليزي لمن اعتاد عليها
    return UPGRADE_TYPE_ALIASES[input] || null;
}

function load() {
    if (_data) return _data;
    try {
        if (!fs.existsSync(DATA_PATH)) {
            _data = { farms:{}, offers:{} };
            fs.mkdirSync(path.dirname(DATA_PATH), {recursive:true});
            atomicWriteFileSync(DATA_PATH, JSON.stringify(_data));
        } else {
            _data = JSON.parse(fs.readFileSync(DATA_PATH,'utf8'));
            if (!_data.farms) _data.farms = {};
            if (!_data.offers) _data.offers = {};
        }
    } catch (e) {
        // ⚠️ الملف موجود بس تالف (JSON ناقص) — غالباً كتابة قديمة غير-atomic
        // انقطعت بالمنتصف بسبب كراش. قبل: كنا نرجّع بيانات فاضية بالذاكرة
        // بصمت، وأول عملية حفظ بعدها تكتب الفراغ هذا فوق الملف وتمحي بيانات
        // كل الأعضاء نهائياً. الحين: نحتفظ بالملف التالف باسم مختلف للفحص
        // اليدوي بدل ما نخاطر نكتب فوقه، ونطلع تحذير واضح بالكونسول.
        console.error('[FARM DB] ⚠️ ملف البيانات تالف (JSON غير صالح)، جاري الاحتفاظ بنسخة منه للفحص:', e.message);
        try {
            const corruptPath = `${DATA_PATH}.corrupt.${Date.now()}`;
            fs.copyFileSync(DATA_PATH, corruptPath);
            console.error(`[FARM DB] 📁 نسخة من الملف التالف محفوظة بـ: ${corruptPath}`);
            console.error('[FARM DB] 💡 استخدم .استرجاع بيانات لاسترجاع آخر نسخة احتياطية سليمة إذا موجودة');
        } catch (e2) {}
        _data = { farms:{}, offers:{} };
    }
    return _data;
}
function save() {
    _pending = load();
    // تنظيف العروض المنتهية (ما تتراكم)
    for (const [id, o] of Object.entries(_pending.offers || {})) if (o.expiresAt <= Date.now()) delete _pending.offers[id];
    if (_saveTimer) return;
    _saveTimer = setTimeout(() => {
        const d = _pending; _pending=null; _saveTimer=null;
        // ✅ كتابة atomic (ملف مؤقت + rename) بدل fs.writeFile المباشر —
        // تمنع تلف الملف لو انقطعت العملية بمنتصف الكتابة (كراش/ريستارت)
        atomicWriteFile(DATA_PATH, JSON.stringify(d), e => e && console.error('[FARM DB]',e));
    }, 300);
}

// 🚨 حفظ فوري (Sync) قبل أي خروج طارئ — نفس سبب flushPendingSave بباقي القواعد
function flushPendingSave() {
    if (_saveTimer) {
        clearTimeout(_saveTimer);
        _saveTimer = null;
    }
    if (_pending) {
        try {
            atomicWriteFileSync(DATA_PATH, JSON.stringify(_pending));
            console.log('[FARM DB] 💾 تم حفظ التغييرات المعلّقة قبل الإغلاق');
        } catch (e) {
            console.error('[FARM DB] فشل الحفظ الفوري قبل الإغلاق:', e.message);
        }
        _pending = null;
    }
}
function jid(jid){ return normalizeShopJid(jid); }

// حذف نهائي لبيانات المزرعة الخاصة بمستخدم (يُستخدم مع الحظر النهائي من المتجر)
function deleteFarmData(rawJid) {
    const d = load();
    const n = jid(rawJid);
    if (!d.farms[n]) return false;
    delete d.farms[n];
    for (const [id, o] of Object.entries(d.offers || {})) if (o.from === n || o.to === n) delete d.offers[id];
    save();
    return true;
}

function freshFarm() {
    return {
        fieldLevel:1, houseLevel:1, storageLevel:1, barnLevel:1,
        plots:[null,null,null,null],
        animals:{ 'دجاجة':0, 'بقرة':0, 'خروف':0 },
        animalLast:{ 'دجاجة':Date.now(), 'بقرة':Date.now(), 'خروف':Date.now() },
        inv:{},
        orders:[],
        orderDay:'',
        createdAt:Date.now(),
    };
}
const LEGACY_SEED_NAMES = {
    'seed_wheat':'قمح',
    'seed_carrot':'جزر',
    'seed_corn':'ذرة',
    'seed_cotton':'قطن',
    'seed_strawberry':'فراولة',
    'seed_grape':'عنب',
    'seed_tomato':'طماطم',
    'seed_pumpkin':'يقطين',
};
const LEGACY_ANIMAL_NAMES = {
    chicken:'دجاجة',
    cow:'بقرة',
    sheep:'خروف',
    hen:'دجاجة',
};
const LEGACY_PRODUCT_NAMES = {
    egg:'بيض', eggs:'بيض', milk:'حليب', wool:'صوف',
    rare_wood:'خشب نادر', nails:'مسامير', planks:'ألواح',
    rare_stone:'حجر نادر', gem:'جوهرة',
};
function migrateFarmLabels(f){
    for (const [oldName, newName] of Object.entries(ANIMAL_RENAMES)) {
        if (f.animals && oldName in f.animals) {
            f.animals[newName] = (Number(f.animals[newName]) || 0) + (Number(f.animals[oldName]) || 0);
            delete f.animals[oldName];
        }
        if (f.animalLast && oldName in f.animalLast) {
            if (f.animalLast[newName] == null) f.animalLast[newName] = f.animalLast[oldName];
            delete f.animalLast[oldName];
        }
    }
    let changed=false;
    f.inv ||= {};
    for(const [legacy,arabic] of Object.entries(LEGACY_SEED_NAMES)){
        const amount=Number(f.inv[legacy]||0);
        if(amount>0){
            f.inv[`seed_${arabic}`]=(Number(f.inv[`seed_${arabic}`])||0)+amount;
            delete f.inv[legacy];
            changed=true;
        } else if(legacy in f.inv){
            delete f.inv[legacy];
            changed=true;
        }
    }
    // تحويل مفاتيح المنتجات الإنجليزية القديمة حتى لا تبقى في المخزن
    for(const [legacy,arabic] of Object.entries(LEGACY_PRODUCT_NAMES)){
        const amount=Number(f.inv[legacy]||0);
        if(amount>0){
            f.inv[arabic]=(Number(f.inv[arabic])||0)+amount;
            delete f.inv[legacy]; changed=true;
        } else if(legacy in f.inv){ delete f.inv[legacy]; changed=true; }
    }
    // دعم البذور المحفوظة بأسماء إنجليزية أو بدون بادئة seed_
    for(const [legacy,arabic] of Object.entries(LEGACY_SEED_NAMES)){
        const bare=legacy.replace(/^seed_/,'');
        const amount=Number(f.inv[bare]||0);
        if(amount>0){
            f.inv[`seed_${arabic}`]=(Number(f.inv[`seed_${arabic}`])||0)+amount;
            delete f.inv[bare]; changed=true;
        } else if(bare in f.inv){ delete f.inv[bare]; changed=true; }
    }
    f.animals ||= {};
    f.animalLast ||= {};
    for(const [legacy,arabic] of Object.entries(LEGACY_ANIMAL_NAMES)){
        const amount=Number(f.animals[legacy]||0);
        if(amount>0){
            f.animals[arabic]=(Number(f.animals[arabic])||0)+amount;
            delete f.animals[legacy];
            changed=true;
        } else if(legacy in f.animals){
            delete f.animals[legacy];
            changed=true;
        }
        if(f.animalLast[legacy] != null){
            if(f.animalLast[arabic] == null) f.animalLast[arabic]=f.animalLast[legacy];
            delete f.animalLast[legacy];
            changed=true;
        }
    }
    for(const key of Object.keys(ANIMALS)){
        if(f.animals[key] == null) f.animals[key]=0;
        if(f.animalLast[key] == null) f.animalLast[key]=Date.now();
    }
    return changed;
}
// هل عند الشخص حساب مزرعة فعلي (مفتوح مسبقاً)؟ ما ينشئ شي
function hasFarm(j){ return !!load().farms[jid(j)]; }
function getFarm(j) {
    const d=load(); const n=jid(j);
    if (!d.farms[n]) {
        // تشخيص مؤقت: نسجل كل مرة ينفتح فيها ملف مزرعة "جديد" — لو تكرر
        // لنفس الشخص أكثر من مرة، أو لشخص يقول إنه كان عنده تقدم، نعرف
        // فوراً هل المشكلة "مفتاح مختلف" (JID) أو "الملف انصفر فعلاً"
        console.log(`[FARM DB] 🆕 فتح مزرعة جديدة لـ ${n} (الأصل قبل التطبيع: ${j}) — إجمالي المزارع المسجلة حالياً: ${Object.keys(d.farms).length}`);
        d.farms[n]=freshFarm(); save();
    }
    const f=d.farms[n];
    f.plots ||= []; f.animals ||= {}; f.animalLast ||= {}; f.inv ||= {};
    const migrated=migrateFarmLabels(f);

    // تنظيف خانات الحقل القديمة/الفاسدة. الخانة تعتبر مشغولة فقط إذا كان
    // فيها محصول معروف فعلاً؛ أي قيمة قديمة مثل {} أو crop غير موجودة تُعاد فارغة.
    const cap=plotCapacity(Number(f.fieldLevel)||1);
    f.plots=f.plots.map(p => (p && CROPS[p.crop] && Number.isFinite(Number(p.plantedAt))) ? p : null);
    while (f.plots.length < cap) f.plots.push(null);
    if (f.plots.length > cap) f.plots=f.plots.slice(0, cap);

    if(migrated) save();
    return f;
}
function plotCapacity(level){ return Math.min(18, 2 + level*2); }
function storageCapacity(f){ return 25 + (f.storageLevel||1)*25; }
function animalCapacity(f){ return 2 + (f.barnLevel||1)*2; }
function invCount(f){ return Object.values(f.inv||{}).reduce((a,b)=>a+(Number(b)||0),0); }
function addInv(f,key,n){
    n = Number(n);
    if(!Number.isFinite(n)) return; // يحمي من NaN/Infinity القادمة من مدخلات فاسدة
    f.inv[key]=(f.inv[key]||0)+n; if(f.inv[key]<=0) delete f.inv[key];
}
// يحوّل مدخل الكمية لرقم صحيح صالح دائماً — لو المدخل مو رقم (مثلاً "NaN" أو نص عشوائي)
// يرجع 1 بدل ما يرجع NaN ويكسر كل فحوصات المقارنة اللي بعده
function safeQty(str, max = 1_000_000){
    const n = parseInt(str ?? '1', 10);
    if(!Number.isFinite(n) || n < 1) return 1;
    return Math.min(n, max);
}
function hasMats(f,cost){
    return Object.entries(cost).every(([k,v]) => k==='coins' || (f.inv[k]||0)>=v);
}
function takeMats(f,cost){
    for(const [k,v] of Object.entries(cost)) if(k!=='coins') addInv(f,k,-v);
}
function cropReady(plot) {
    if(!plot) return false;
    const crop=CROPS[plot.crop]; if(!crop) return false;
    const speed=Math.max(0.4,1-(plot.waterings||0)*0.15);
    return Date.now()-plot.plantedAt >= crop.grow*speed;
}
function timeLeft(plot){
    if(!plot) return '-';
    const crop=CROPS[plot.crop];
    const speed=Math.max(0.4,1-(plot.waterings||0)*0.15);
    const ms=Math.max(0,crop.grow*speed-(Date.now()-plot.plantedAt));
    if(ms<=0) return 'جاهز 🌟';
    const sec=Math.ceil(ms/1000);
    if(sec<60) return `${sec}ث`;
    return `${Math.ceil(sec/60)}د`;
}
function dailyOrders(f) {
    const day=new Date().toISOString().slice(0,10);
    if(f.orderDay===day && f.orders?.length) return f.orders;
    const hl=f.houseLevel||1;
    const pool=[
        ...Object.keys(CROPS).filter(c=>(CROP_UNLOCK[c]||1)<=hl),
        ...Object.entries(ANIMALS).filter(([k])=>(ANIMAL_UNLOCK[k]||1)<=hl).map(([,a])=>a.product),
    ];
    const orders=[];
    const orderCount = Math.min(5, 2 + (f.houseLevel || 1));
    for(let i=0;i<orderCount;i++){
        const item=pool[Math.floor(Math.random()*pool.length)];
        const bv=(CROPS[item]?.sell||PRODUCTS[item]?.sell||100);
        const qty= bv>=700 ? 1+Math.floor(Math.random()*2) : 2+Math.floor(Math.random()*4);
        const base=(CROPS[item]?.sell||PRODUCTS[item]?.sell||100);
        orders.push({item,qty,reward:Math.round(base*qty*1.25)});
    }
    f.orders=orders; f.orderDay=day; save();
    return orders;
}
function itemInfo(key){
    return CROPS[key] || PRODUCTS[key] || null;
}
// 🧪 الأسمدة المؤقتة: تزيد كمية المحصول وسعر البيع لمدة محدودة
const FERTILIZERS = {
    'عضوي':   { emoji:'🍂', cost:3000,  yield:0.25, price:0,   ms:2*60*60*1000, desc:'+25% محصول لمدة ساعتين' },
    'كيميائي':{ emoji:'🧪', cost:8000,  yield:0.5,  price:0,   ms:1*60*60*1000, desc:'+50% محصول لمدة ساعة' },
    'ذهبي':   { emoji:'✨', cost:20000, yield:0.25, price:0.2, ms:3*60*60*1000, desc:'+25% محصول و+20% سعر البيع لمدة 3 ساعات' },
};
function fertActive(f){ return !!(f.fert && f.fert.until > Date.now()); }
function fertBoost(f){
    if(!fertActive(f)) return {yield:0, price:0};
    const d=FERTILIZERS[f.fert.type]; return d?{yield:d.yield, price:d.price}:{yield:0, price:0};
}
function resolveFertType(input){
    const q=normalizeAr(input||'');
    return Object.keys(FERTILIZERS).find(k=>normalizeAr(k)===q) || null;
}
function resolveAnimalName(input){
    return resolveAnimalKey(input) || null;
}
// يفصل الاسم (ممكن كلمتين) عن الكمية (آخر كلمة رقم)
function splitNameQty(tokens){
    const t=[...tokens];
    let qty=1;
    if(t.length>1 && /^\d+$/.test(t[t.length-1])) qty=parseInt(t.pop(),10);
    return {name:t.join(' '), qty: qty>0?qty:1};
}
async function requireReg(sock,chatId,sender,message){
    if(isRegistered(sender)) return true;
    await safeSend(sock,chatId,{text:'❌ سجّل نفسك أولاً بـ *.تسجيل <لقبك>*'},{quoted:message});
    return false;
}
function targetFromMessage(message){
    return message?.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0]
        || message?.message?.extendedTextMessage?.contextInfo?.participant || null;
}
function displayItem(key){
    if(String(key).startsWith('seed_')){
        const cropKey=String(key).slice(5);
        const crop=CROPS[cropKey];
        if(crop) return {emoji:'🌱',name:`بذور ${crop.name}`};
        const legacy=LEGACY_SEED_NAMES[key];
        if(legacy && CROPS[legacy]) return {emoji:'🌱',name:`بذور ${CROPS[legacy].name}`};
    }
    return itemInfo(key) || {emoji:'📦',name:'غرض'};
}
function displayInv(f){
    const entries=Object.entries(f.inv||{}).filter(([,n])=>Number(n)>0);
    return entries.length ? entries.map(([k,n])=>{
        const item=displayItem(k);
        return `${item.emoji} ${item.name}: *${n}*`;
    }).join('\n') : 'فارغ';
}
const FARM_GUIDE = `🌾 *تعليمات المزرعة*

*الأساسيات*
• .مزرعة — حالتك والقائمة
• .مزرعة الحقل — خاناتك والمحاصيل
• .مزرعة بذور <اسم> [عدد] — شراء بذور
• .مزرعة ازرع <اسم> [عدد] — زراعة
• .مزرعة سقي — يسرّع النمو
• .مزرعة حصاد — حصاد الناضج
• .مزرعة بيع <اسم> [عدد] — بيع المحاصيل
• .مزرعة بيع بذرة <اسم> [عدد] — بيع بذور (50%)
• .مزرعة تطوير — ترقية الحقل والمخزن والحظيرة والبيت
• .مزرعة مخزن | .مزرعة سوق | .مزرعة طلب

*المحاصيل*
• كل محصول له سعر بذرة وسعر بيع ووقت نمو
• المحاصيل تنفتح حسب مستوى البيت، كل ما ترفعه تنفتح محاصيل أغلى وأربح

*الحيوانات*
• .مزرعة حيوانات — القائمة
• .مزرعة حيوان <اسم> [عدد] — شراء
• .مزرعة بيع حيوان <اسم> [عدد] — بيع بنصف السعر

*الأسمدة المؤقتة 🧪*
• .مزرعة سماد — القائمة وحالتك
• .مزرعة سماد شراء <نوع> [عدد]
• .مزرعة سماد استخدم <نوع>
  - عضوي: +25% محصول لساعتين
  - كيميائي: +50% محصول لساعة
  - ذهبي: +25% محصول و+20% سعر البيع لـ3 ساعات
• إذا استخدمت سماد وأنت فعّال عندك سماد ثاني، المدة تتراكم

*المقايضة 🤝*
• .مزرعة قايض @شخص <غرضك> [كمية] مقابل <غرضه> [كمية]
• الطرف الثاني يكتب .مزرعة قبول خلال 5 دقايق

*نصايح*
• حصّد بانتظام، والمحصول الناضج ما ينتظر للأبد
• السقي يسرّع النمو`;

async function handleFarm(sock, chatId, senderJid, rawText, message){
    if(!await requireReg(sock,chatId,senderJid,message)) return;
    const args=rawText.trim().split(/\s+/);
    const subRaw=(args[1]||'').trim();
    const subMap={'زرع':'ازرع','ازرع':'ازرع','جمع':'جمع','حصاد':'حصاد','حصد':'حصاد'};
    const sub=subMap[subRaw.toLowerCase()] || subRaw.toLowerCase();
    if(sub==='تعليمات'){ await safeSend(sock,chatId,{text:FARM_GUIDE},{quoted:message}); return; }
    if(sub==='فتح'){
        if(hasFarm(senderJid)){ await safeSend(sock,chatId,{text:'🌾 عندك حساب مزرعة من قبل ✅'},{quoted:message}); return; }
        getFarm(senderJid);
        await safeSend(sock,chatId,{text:'🌾 تم فتح حساب مزرعتك ✅\n📘 *.مزرعة تعليمات* — شرح كامل'},{quoted:message}); return;
    }
    if(!hasFarm(senderJid)){ await safeSend(sock,chatId,{text:'🌾 ما عندك حساب مزرعة بعد.\nافتحه بـ *.مزرعة فتح*'},{quoted:message}); return; }
    if(sub==='حذف'){
        const key='farm:'+jid(senderJid);
        if(args[2]==='تأكيد'){
            const ok=confirmDelete(key);
            if(ok) deleteFarmData(senderJid);
            await safeSend(sock,chatId,{text: ok ? '🗑️ تم حذف حساب المزرعة نهائياً.' : '⌛ انتهت مهلة التأكيد أو ما فيه طلب حذف. اكتب *.مزرعة حذف* من جديد.'},{quoted:message}); return;
        }
        requestDelete(key);
        await safeSend(sock,chatId,{text:'⚠️ *تحذير:* بيحذف حساب *المزرعة* نهائياً (كل البيانات والأغراض وعروض المقايضة).\n\nللتأكيد اكتب *.مزرعة حذف تأكيد* خلال دقيقة.'},{quoted:message}); return;
    }
    const f=getFarm(senderJid);
    const u=getUser(senderJid);

    if(!sub || ['مزرعة','مزرعتي','حالة'].includes(sub)){
        const ready=f.plots.filter(cropReady).length;
        const totalAnimals=Object.values(f.animals).reduce((a,b)=>a+b,0);
        await safeSend(sock,chatId,{text:
`╭─「 🌾 *مزرعتي* 」─╮
│ 👤 ${u.nickname}
│ 💰 نقاط المتجر: *${u.coins}*
│ 🌱 الحقول: مستوى *${f.fieldLevel}* — ${ready}/${f.plots.length} جاهزة
│ 🏠 البيت: مستوى *${f.houseLevel}* (بيع +${Math.round((houseSellMult(f)-1)*100)}%)
│ 📦 المخزن: مستوى *${f.storageLevel}* (${invCount(f)}/${storageCapacity(f)})
│ 🐄 الحظيرة: مستوى *${f.barnLevel}* — ${totalAnimals}/${animalCapacity(f)} حيوان
╰──────────────────

📘 *.مزرعة تعليمات* — شرح كامل
🌾 *.مزرعة الحقل*
🌱 *.مزرعة بذور*  🧪 *.مزرعة سماد*
💧 *.مزرعة سقي*
🌟 *.مزرعة حصاد*
🐄 *.مزرعة حيوانات*  🌱 *.مزرعة بيع بذور <اسم> [عدد]*
🐄 *.مزرعة بيع حيوانات <اسم> [عدد]*
📦 *.مزرعة مخزن*
📈 *.مزرعة تطوير*
🛒 *.مزرعة سوق*
📜 *.مزرعة طلب*
🤝 *.مزرعة قايض*`},{quoted:message});
        return;
    }

    if(sub==='الحقل'){
        const lines=f.plots.map((p,i)=>{
            if(!p) return `${i+1}. 🟫 فارغ`;
            const c=CROPS[p.crop];
            return `${i+1}. ${c.emoji} *${c.name}* — ${timeLeft(p)} ${p.waterings?`💧×${p.waterings}`:''}`;
        });
        await safeSend(sock,chatId,{text:`🌾 *حقلك — مستوى ${f.fieldLevel}*\n\n${lines.join('\n')}\n\n💡 *.مزرعة ازرع <اسم_البذرة> <عدد>*`},{quoted:message});
        return;
    }

    if(sub==='بذور'){
        if(!args[2]){
            const unlock=CROP_UNLOCK;
            const lines=Object.entries(CROPS).map(([k,c])=>{const req=unlock[k];return req&&f.houseLevel<req?`🔒 *${c.name}* — تحتاج البيت مستوى ${req}`:`${c.emoji} *${c.name}* — البذرة: *${c.seed}* | البيع: *${c.sell}* | النمو: *${Math.ceil(c.grow/60000)}د*`;});
            await safeSend(sock,chatId,{text:`🌱 *سوق البذور*\n\n${lines.join('\n')}\n\n💡 الشراء: *.مزرعة بذور <الاسم> <عدد>*`},{quoted:message});
            return;
        }
        // الاسم ممكن يكون كلمتين (جوز الهند، ورد ذهبي) — الكمية هي آخر كلمة إذا كانت رقم
        const seedRest=args.slice(2);
        const seedQty=(seedRest.length>1 && /^\d+$/.test(seedRest[seedRest.length-1])) ? seedRest.pop() : '1';
        const key=resolveCropKey(seedRest.join(' ')), qty=safeQty(seedQty);
        const c=key?CROPS[key]:null;
        const unlock=CROP_UNLOCK;
        if(!c){ await safeSend(sock,chatId,{text:'❌ بذرة غير موجودة. استخدم *.مزرعة بذور*'},{quoted:message}); return; }
        if(unlock[key] && f.houseLevel<unlock[key]){ await safeSend(sock,chatId,{text:`🔒 هذا المحصول يحتاج البيت مستوى ${unlock[key]}.`},{quoted:message}); return; }
        const cost=c.seed*qty;
        if(getUserCoins(senderJid)<cost){ await safeSend(sock,chatId,{text:`❌ تحتاج *${cost}* نقطة.`},{quoted:message});return;}
        if(invCount(f)+qty>storageCapacity(f)){await safeSend(sock,chatId,{text:'📦 المخزن ممتلئ — طوّره أولاً.'},{quoted:message});return;}
        removeCoins(senderJid,cost); addInv(f,`seed_${key}`,qty); save();
        await safeSend(sock,chatId,{text:`🌱 اشتريت ${c.emoji} *${c.name}* ×${qty}\n💰 -${cost} نقطة`},{quoted:message}); return;
    }

    if(sub==='ازرع'){
        // دعم الصيغ: .مزرعة ازرع قمح 4 / .مزرعة ازرع بذور قمح 4
        // بعض الراوترات تمرر الأمر مع بادئة مختلفة، لذلك نعثر على اسم المحصول
        // من كامل الجزء بعد (ازرع) بدل الاعتماد على موضع ثابت فقط.
        // الاسم ممكن يكون كلمتين (جوز الهند، ورد ذهبي): الكمية = آخر كلمة إذا كانت رقم، و"بذور" اختيارية
        const tokens = args.slice(2);
        let qtyTok = null;
        if (tokens.length > 1 && /^\d+$/.test(tokens[tokens.length - 1])) qtyTok = tokens.pop();
        if (tokens.length > 1 && normalizeAr(tokens[0]) === 'بذور') tokens.shift();
        const key = resolveCropKey(tokens.join(' '));
        const qty = safeQty(qtyTok ?? '1');
        const c=key?CROPS[key]:null;
        const unlock=CROP_UNLOCK;
        if(!c){await safeSend(sock,chatId,{text:'❌ اكتب اسم البذرة الصحيح.'},{quoted:message});return;}
        if(unlock[key] && f.houseLevel<unlock[key]){await safeSend(sock,chatId,{text:`🔒 هذا المحصول يحتاج البيت مستوى ${unlock[key]}.`},{quoted:message});return;}
        // احسب الخانات الفارغة اعتماداً على المحاصيل الصحيحة فقط، حتى لا تمنع
        // بيانات قديمة/فاسدة الزرع وتظهر للمستخدم أن الحقل ممتلئ وهو فارغ.
        const empty=f.plots.filter(p => !p || !CROPS[p.crop]).length;
        const seedKey=`seed_${key}`;
        const availableSeeds=Number(f.inv[seedKey]||0);
        const can=Math.min(qty,empty,availableSeeds);
        if(can<=0){
            const reason=empty<=0
                ? '🌾 الحقل ممتلئ فعلاً. استخدم *.مزرعة الحقل* للتأكد من الخانات.'
                : `🌱 ما عندك بذور ${c.name} كافية. الموجود: *${availableSeeds}*`;
            await safeSend(sock,chatId,{text:`❌ ${reason}`},{quoted:message});
            return;
        }
        let planted=0;
        for(let i=0;i<f.plots.length && planted<can;i++){
            if(f.plots[i] && CROPS[f.plots[i].crop]) continue;
            f.plots[i]={crop:key,plantedAt:Date.now(),waterings:0};
            planted++;
        }
        f.inv[seedKey]=availableSeeds-planted;
        if(f.inv[seedKey]<=0) delete f.inv[seedKey];
        save();
        await safeSend(sock,chatId,{text:`🌱 تم زرع *${planted}* ${c.emoji} ${c.name}\n💧 اسقها بـ *.مزرعة سقي* لتسرع نموها.`},{quoted:message}); return;
    }

    if(sub==='سقي'){
        let watered=0;
        for(const p of f.plots){
            if(p && !cropReady(p) && (p.waterings||0)<3){p.waterings=(p.waterings||0)+1;watered++;}
        }
        save();
        await safeSend(sock,chatId,{text:watered?`💧 سقيت *${watered}* نبتة! كل سقية تسرّع النمو.`:'💧 ما فيه نبات يحتاج سقي الآن.'},{quoted:message}); return;
    }

    if(sub==='حصاد'){
        let harvested=0, details=[], rare=[], skippedFull=0;
        for(let i=0;i<f.plots.length;i++){
            const p=f.plots[i]; if(!cropReady(p)) continue;
            const c=CROPS[p.crop];
            const fb=fertBoost(f);
            const qty=1+(Math.random()<0.12?1:0)+(Math.random()<fb.yield?1:0);
            const possibleDrops=[];
            if(c.drop) for(const [drop,chance] of Object.entries(c.drop)) if(Math.random()<chance) possibleDrops.push(drop);
            if(invCount(f)+qty+possibleDrops.length>storageCapacity(f)){ skippedFull++; continue; }
            addInv(f,p.crop,qty); harvested+=qty;
            for(const drop of possibleDrops){
                addInv(f,drop,1);
                const info=itemInfo(drop);
                rare.push((info?.emoji||'📦')+' '+(info?.name||'غرض'));
            }
            details.push(`${c.emoji} ${c.name} ×${qty}`);
            f.plots[i]=null;
        }
        save();
        let text;
        if(harvested){
            text=`🌟 *تم الحصاد!*\n\n${details.join('\n')}\n${rare.length?`\n✨ غنائم نادرة: ${rare.join('، ')}`:''}`;
            if(skippedFull) text+=`\n\n📦 المخزون ممتلئ! في محصول ثاني جاهز بس ما نزل. فرّغ المخزون (*.مزرعة بيع*) وحاصد ثاني.`;
        } else if(skippedFull){
            text='📦 المخزون ممتلئ! المحصول جاهز بس ما فيه مكان بالمخزون.\nفرّغ المخزون (*.مزرعة بيع*) وجرب الحصاد ثاني.';
        } else {
            text='🌾 لا يوجد محصول جاهز للحصاد.';
        }
        await safeSend(sock,chatId,{text},{quoted:message}); return;
    }

    // 🧪 الأسمدة: .مزرعة سماد | .مزرعة سماد شراء <نوع> [عدد] | .مزرعة سماد استخدم <نوع>
    if(sub==='سماد'){
        const act=normalizeAr(args[2]||'');
        if(!act){
            const lines=Object.entries(FERTILIZERS).map(([k,d])=>`${d.emoji} *${k}* — ${d.cost} نقطة — ${d.desc}`);
            const status=fertActive(f)?`✅ فعّال: ${FERTILIZERS[f.fert.type].emoji} ${f.fert.type} (باقي ${Math.ceil((f.fert.until-Date.now())/60000)} دقيقة)`:'❌ ما فيه سماد فعّال';
            await safeSend(sock,chatId,{text:`🧪 *الأسمدة المؤقتة*\n\n${lines.join('\n')}\n\n${status}\n\n💡 *.مزرعة سماد شراء <نوع> [عدد]*\n💡 *.مزرعة سماد استخدم <نوع>*`},{quoted:message}); return;
        }
        if(act===normalizeAr('شراء')){
            const parsed=splitNameQty(args.slice(3));
            const type=resolveFertType(parsed.name);
            if(!type){await safeSend(sock,chatId,{text:'❌ نوع السماد غير موجود: عضوي / كيميائي / ذهبي'},{quoted:message});return;}
            const d=FERTILIZERS[type], cost=d.cost*parsed.qty;
            if(getUserCoins(senderJid)<cost){await safeSend(sock,chatId,{text:`❌ تحتاج ${cost} نقطة.`},{quoted:message});return;}
            removeCoins(senderJid,cost); addInv(f,`fert_${type}`,parsed.qty); save();
            await safeSend(sock,chatId,{text:`${d.emoji} اشتريت سماد *${type}* ×${parsed.qty}\n💰 -${cost} نقطة`},{quoted:message}); return;
        }
        if(act===normalizeAr('استخدم')){
            const type=resolveFertType(args.slice(3).join(' '));
            if(!type){await safeSend(sock,chatId,{text:'❌ نوع السماد غير موجود.'},{quoted:message});return;}
            if((f.inv[`fert_${type}`]||0)<1){await safeSend(sock,chatId,{text:`❌ ما عندك سماد ${type}. اشتريه: *.مزرعة سماد شراء ${type}*`},{quoted:message});return;}
            const d=FERTILIZERS[type];
            addInv(f,`fert_${type}`,-1);
            const base=fertActive(f)?Math.max(f.fert.until,Date.now()):Date.now();
            f.fert={type, until: base+d.ms};
            save();
            await safeSend(sock,chatId,{text:`${d.emoji} استخدمت سماد *${type}*\n✨ ${d.desc}\n⏳ يخلص بعد ${Math.round((f.fert.until-Date.now())/60000)} دقيقة`},{quoted:message}); return;
        }
        await safeSend(sock,chatId,{text:'❌ الصيغة: *.مزرعة سماد* | *.مزرعة سماد شراء <نوع>* | *.مزرعة سماد استخدم <نوع>*'},{quoted:message}); return;
    }

    if(sub==='حيوانات'){
        const lines=Object.entries(ANIMALS).map(([k,a])=>ANIMAL_UNLOCK[k]>f.houseLevel?`🔒 *${a.name}* — تحتاج البيت مستوى ${ANIMAL_UNLOCK[k]}`:`${a.emoji} *${a.name}* — ${f.animals[k]||0} | السعر *${a.price}* | تنتج ${itemInfo(a.product).emoji} ${itemInfo(a.product).name} كل ${a.every/60000}د`);
        await safeSend(sock,chatId,{text:`🐄 *الحظيرة*\n\n${lines.join('\n')}\n\n💡 شراء: *.مزرعة حيوان <الاسم> <عدد>*\n📥 جمع الإنتاج: *.مزرعة جمع*`},{quoted:message}); return;
    }

    if(sub==='حيوان'){
        const parsed=splitNameQty(args.slice(2));
        const key=resolveAnimalKey(parsed.name), qty=safeQty(String(parsed.qty)), a=key?ANIMALS[key]:null;
        if(!a){
            const list=Object.values(ANIMALS).map(x=>`${x.emoji} ${x.name}`).join('، ');
            await safeSend(sock,chatId,{text:`❌ حيوان غير موجود.\nالمتاح: ${list}\nمثال: *.مزرعة حيوان دجاجة 1*`},{quoted:message});return;
        }
        if((ANIMAL_UNLOCK[key]||1)>f.houseLevel){await safeSend(sock,chatId,{text:`🔒 ${a.name} يحتاج البيت مستوى ${ANIMAL_UNLOCK[key]}.`},{quoted:message});return;}
        const total=Object.values(f.animals).reduce((x,y)=>x+y,0);
        if(total+qty>animalCapacity(f)){await safeSend(sock,chatId,{text:'🐄 الحظيرة ممتلئة — طوّرها أولاً.'},{quoted:message});return;}
        const cost=a.price*qty;
        if(getUserCoins(senderJid)<cost){await safeSend(sock,chatId,{text:`❌ تحتاج *${cost}* نقطة.`},{quoted:message});return;}
        removeCoins(senderJid,cost); f.animals[key]=(f.animals[key]||0)+qty; f.animalLast[key] ||= Date.now(); save();
        await safeSend(sock,chatId,{text:`${a.emoji} اشتريت *${a.name}* ×${qty}\n💰 -${cost} نقطة`},{quoted:message}); return;
    }

    if(sub==='جمع'){
        let total=0, lines=[];
        const now=Date.now();
        f.animalLast ||= {};

        for(const [key,a] of Object.entries(ANIMALS)){
            const count=Number(f.animals[key]||0);
            if(count<=0) continue;

            const last=Number(f.animalLast[key]||now);
            const elapsed=Math.max(0, now-last);
            const cycles=Math.floor(elapsed/a.every);
            if(cycles < 1) continue;

            // كل ضغطة تجمع دورة إنتاج واحدة فقط.
            // حتى لو مر وقت طويل، لا نعطي عدة دورات دفعة واحدة،
            // والأهم: بعد الجمع يبدأ العداد من جديد لمنع الجمع المتكرر.
            const output=count*a.qty;
            const room=Math.max(0, storageCapacity(f)-invCount(f));
            const qty=Math.min(output, room);

            // لا نستهلك دورة الإنتاج إلا إذا تم جمع شيء فعليًا.
            // إذا كان المخزن ممتلئًا، يبقى الإنتاج جاهزًا حتى تتوفر مساحة.
            if(qty>0){
                addInv(f,a.product,qty);
                total+=qty;
                lines.push(`${a.emoji} ${itemInfo(a.product).name} ×${qty}`);
                // بعد الجمع الناجح يبدأ الفاصل من جديد.
                f.animalLast[key]=now;
            }
        }

        save();
        await safeSend(sock,chatId,{text:total?`📥 *تم جمع الإنتاج!\n\n*${lines.join('\n')}`:'🐄 ما فيه إنتاج جاهز الآن أو المخزن ممتلئ.'},{quoted:message}); return;
    }

    if(sub==='مخزن'){
        await safeSend(sock,chatId,{text:`📦 *مخزني الزراعي* — ${invCount(f)}/${storageCapacity(f)}\n\n${displayInv(f)}`},{quoted:message}); return;
    }

    if(sub==='تطوير'){
        const type=resolveUpgradeType(args[2]), level=type?(f[`${type}Level`]||0)+1:0, cost=type?UPGRADE_COSTS[type]?.[level]:null;
        if(!type||!cost){
            const list=Object.entries(UPGRADE_TYPE_LABELS).map(([k,label])=>`• ${label} — اكتب: *${Object.keys(UPGRADE_TYPE_ALIASES).find(a=>UPGRADE_TYPE_ALIASES[a]===k)||k}*`).join('\n');
            await safeSend(sock,chatId,{text:`❌ التطوير المتاح:\n${list}\n\nمثال: *.مزرعة تطوير حقل*`},{quoted:message});return;
        }
        if(!hasMats(f,cost)||getUserCoins(senderJid)<cost.coins){await safeSend(sock,chatId,{text:`❌ متطلبات المستوى ${level}:\n${Object.entries(cost).map(([k,v])=>`${k==='coins'?'💰 نقاط':itemInfo(k)?.emoji||'📦'} ${v}`).join('\n')}`},{quoted:message});return;}
        removeCoins(senderJid,cost.coins);takeMats(f,cost);f[`${type}Level`]=level;
        if(type==='field'){while(f.plots.length<plotCapacity(level))f.plots.push(null);}
        save();
        await safeSend(sock,chatId,{text:`🚀 تم تطوير ${UPGRADE_TYPE_LABELS[type]} إلى المستوى *${level}*!`},{quoted:message});return;
    }

    if(sub==='سوق'){
        const lines=Object.entries(PRODUCTS).map(([k,p])=>`${p.emoji} *${p.name}* — بيع *${p.sell}* | شراء *${p.buy}*`);
        await safeSend(sock,chatId,{text:`🛒 *سوق المزرعة*\n\n${lines.join('\n')}\n\n*.مزرعة بيع <اسم_المنتج> <عدد>*\n*.مزرعة شراء منتج <اسم_المنتج> <عدد>*`},{quoted:message});return;
    }

    // 🐄 بيع حيوان: .مزرعة بيع حيوان <الاسم> [عدد]  (يرجّع 50% من السعر)
    if(sub==='بيع' && ['حيوان','حيوانات'].map(normalizeAr).includes(normalizeAr(args[2]||''))){
        const parsed=splitNameQty(args.slice(3));
        const key=resolveAnimalKey(parsed.name), a=key?ANIMALS[key]:null;
        if(!a){await safeSend(sock,chatId,{text:'❌ حيوان غير موجود. اكتب *.مزرعة حيوانات* لعرض الأسماء.'},{quoted:message});return;}
        const have=f.animals[key]||0;
        if(have<parsed.qty){await safeSend(sock,chatId,{text:`❌ عندك فقط ${have} من ${a.name}.`},{quoted:message});return;}
        const pay=Math.round(a.price*0.5)*parsed.qty;
        f.animals[key]=have-parsed.qty; if(f.animals[key]===0){ delete f.animals[key]; delete f.animalLast[key]; }
        addCoins(senderJid,pay); save();
        await safeSend(sock,chatId,{text:`🐄 بعت ${a.emoji} *${a.name} ×${parsed.qty}*\n+${pay} نقطة (50% من السعر)`},{quoted:message}); return;
    }

    // 🌱 بيع بذرة: .مزرعة بيع بذرة <الاسم> [عدد]  (يرجّع 50% من سعر البذرة)
    if(sub==='بيع' && ['بذرة','بذور'].map(normalizeAr).includes(normalizeAr(args[2]||''))){
        const parsed=splitNameQty(args.slice(3));
        const key=resolveCropKey(parsed.name), c=key?CROPS[key]:null;
        if(!c){await safeSend(sock,chatId,{text:'❌ بذرة غير موجودة.'},{quoted:message});return;}
        const have=f.inv[`seed_${key}`]||0;
        if(have<parsed.qty){await safeSend(sock,chatId,{text:`❌ عندك فقط ${have} بذرة ${c.name}.`},{quoted:message});return;}
        const pay=Math.round(c.seed*0.5)*parsed.qty;
        addInv(f,`seed_${key}`,-parsed.qty); addCoins(senderJid,pay); save();
        await safeSend(sock,chatId,{text:`🌱 بعت بذرة ${c.emoji} *${c.name} ×${parsed.qty}*\n+${pay} نقطة (50% من السعر)`},{quoted:message}); return;
    }

    if(sub==='بيع'){
        const rest=args.slice(2);
        const qtyStr=(rest.length>1 && /^\d+$/.test(rest[rest.length-1])) ? rest.pop() : '1';
        const nameRaw=rest.join(' ');
        const key=resolveItemKey(nameRaw),qty=safeQty(qtyStr),p=key?itemInfo(key):null;
        if(!p){await safeSend(sock,chatId,{text:'❌ المنتج غير موجود.'},{quoted:message});return;}
        const have=f.inv[key]||0;
        if(have<qty){await safeSend(sock,chatId,{text:`❌ عندك فقط ${have}.`},{quoted:message});return;}
        const price=Math.round((p.sell||0)*houseSellMult(f)*(1+fertBoost(f).price)); addInv(f,key,-qty); addCoins(senderJid,price*qty);save();
        await safeSend(sock,chatId,{text:`💰 بعت ${p.emoji} *${p.name} ×${qty}*\n+${price*qty} نقطة${houseSellMult(f)>1?` (بونص البيت +${Math.round((houseSellMult(f)-1)*100)}%)`:''}`},{quoted:message});return;
    }

    if(sub==='شراء' && args[2]==='منتج'){
        const rest=args.slice(3);
        const qtyStr=(rest.length>1 && /^\d+$/.test(rest[rest.length-1])) ? rest.pop() : '1';
        const nameRaw=rest.join(' ');
        const key=resolveProductKey(nameRaw),qty=safeQty(qtyStr),p=key?PRODUCTS[key]:null;
        if(!p){await safeSend(sock,chatId,{text:'❌ المنتج غير موجود.'},{quoted:message});return;}
        const cost=p.buy*qty;
        if(getUserCoins(senderJid)<cost){await safeSend(sock,chatId,{text:`❌ تحتاج ${cost} نقطة.`},{quoted:message});return;}
        if(invCount(f)+qty>storageCapacity(f)){await safeSend(sock,chatId,{text:'📦 المخزن ممتلئ.'},{quoted:message});return;}
        removeCoins(senderJid,cost);addInv(f,key,qty);save();
        await safeSend(sock,chatId,{text:`🛒 اشتريت ${p.emoji} ${p.name} ×${qty}\n💰 -${cost} نقطة`},{quoted:message});return;
    }

    if(sub==='طلب'){
        const orders=dailyOrders(f);
        const lines=orders.map((o,i)=>`${i+1}. ${itemInfo(o.item).emoji} *${itemInfo(o.item).name} ×${o.qty}* → 💰 *${o.reward}* نقطة`).join('\n');
        await safeSend(sock,chatId,{text:`📜 *طلبات القرية اليومية*\n\n${lines}\n\n💡 التسليم: *.مزرعة تسليم <رقم>*`},{quoted:message});return;
    }

    if(sub==='تسليم'){
        const idx=parseInt(args[2],10)-1;const orders=dailyOrders(f);const o=orders[idx];
        if(!o){await safeSend(sock,chatId,{text:'❌ رقم الطلب غير صحيح.'},{quoted:message});return;}
        if(o.done){await safeSend(sock,chatId,{text:'✅ هذا الطلب مكتمل.'},{quoted:message});return;}
        if((f.inv[o.item]||0)<o.qty){await safeSend(sock,chatId,{text:`❌ تحتاج ${o.qty} من ${itemInfo(o.item).name}.`},{quoted:message});return;}
        addInv(f,o.item,-o.qty);addCoins(senderJid,o.reward);o.done=true;save();
        await safeSend(sock,chatId,{text:`📦 تم تسليم الطلب!\n💰 +${o.reward} نقطة`},{quoted:message});return;
    }

    if(sub==='قايض'){
        const target=targetFromMessage(message);
        if(!target){await safeSend(sock,chatId,{text:'❌ منشن الشخص الذي تريد مقايضته.'},{quoted:message});return;}
        const nTarget=jid(target);if(!isRegistered(nTarget)){await safeSend(sock,chatId,{text:'❌ الشخص غير مسجل في المتجر.'},{quoted:message});return;}if(!hasFarm(nTarget)){await safeSend(sock,chatId,{text:'❌ الشخص ما عنده حساب مزرعة بعد.'},{quoted:message});return;}if(nTarget===jid(senderJid)){await safeSend(sock,chatId,{text:'❌ ما تقدر تقايض نفسك.'},{quoted:message});return;}
        // الصيغة: .مزرعة قايض @شخص <غرضك> [كمية] مقابل <غرضه> [كمية]
        // الكمية اختيارية (افتراضي 1)، والأغراض ممكن تكون كلمتين (جوز الهند)
        const usage='❌ الصيغة:\n*.مزرعة قايض @شخص <غرضك> <كمية> مقابل <غرضه> <كمية>*\nمثال: *.مزرعة قايض @شخص قمح 5 مقابل جزر 3*\n(الكمية اختيارية، افتراضي 1)';
        const tail=args.slice(2).join(' ').replace(/@\S+/g,'').trim();
        const sides=tail.split(/\s+مقابل\s+/);
        if(sides.length!==2||!sides[0].trim()||!sides[1].trim()){await safeSend(sock,chatId,{text:usage},{quoted:message});return;}
        const parseSide=(txt)=>{const t=txt.trim().split(/\s+/);let q=1;if(t.length>1&&/^\d+$/.test(t[t.length-1]))q=parseInt(t.pop(),10);return {name:t.join(' '),qty:q};};
        const L=parseSide(sides[0]), R=parseSide(sides[1]);
        const give=resolveItemKey(L.name), want=resolveItemKey(R.name);
        const q1=L.qty, q2=R.qty;
        if(!give||!want){await safeSend(sock,chatId,{text:`❌ ما لقيت ${!give?'"'+L.name+'"':'"'+R.name+'"'} — اكتب *.مزرعة* عشان تشوف أسماء الأغراض.`},{quoted:message});return;}
        if(!(q1>0)||!(q2>0)){await safeSend(sock,chatId,{text:usage},{quoted:message});return;}
        if((f.inv[give]||0)<q1){await safeSend(sock,chatId,{text:'❌ ما عندك الكمية المطلوبة.'},{quoted:message});return;}
        const tf=getFarm(nTarget);
        if((tf.inv[want]||0)<q2){await safeSend(sock,chatId,{text:'❌ الطرف الثاني لا يملك العنصر المطلوب حالياً.'},{quoted:message});return;}
        const offerId=`${jid(senderJid)}:${Date.now()}`;
        load().offers[offerId]={from:jid(senderJid),to:nTarget,give,want,giveQty:q1,wantQty:q2,chatId,expiresAt:Date.now()+5*60*1000};
        save();
        await safeSend(sock,chatId,{text:`🤝 *عرض مقايضة!*\n\n@${senderJid.split('@')[0]} يعطي ${itemInfo(give).emoji} ${q1} ${itemInfo(give).name}\nمقابل ${itemInfo(want).emoji} ${q2} ${itemInfo(want).name} من @${nTarget.split('@')[0]}\n\n@${nTarget.split('@')[0]} اكتب: *.مزرعة قبول* خلال 5 دقائق.`,mentions:[senderJid,nTarget]},{quoted:message});return;
    }

    if(sub==='قبول'){
        const d=load();const offers=Object.values(d.offers).filter(o=>o.to===jid(senderJid)&&o.chatId===chatId&&o.expiresAt>Date.now());
        const offer=offers.sort((a,b)=>b.expiresAt-a.expiresAt)[0];
        if(!offer){await safeSend(sock,chatId,{text:'❌ ما عندك عرض مقايضة صالح.'},{quoted:message});return;}
        const from=getFarm(offer.from),to=getFarm(offer.to);
        if((from.inv[offer.give]||0)<offer.giveQty||(to.inv[offer.want]||0)<offer.wantQty){await safeSend(sock,chatId,{text:'❌ العرض لم يعد صالحاً لأن أحد الطرفين نقصت أغراضه.'},{quoted:message});for(const [id,o] of Object.entries(d.offers)) if(o===offer) delete d.offers[id];save();return;}
        addInv(from,offer.give,-offer.giveQty);addInv(to,offer.give,offer.giveQty);
        addInv(to,offer.want,-offer.wantQty);addInv(from,offer.want,offer.wantQty);
        for(const [id,o] of Object.entries(d.offers)) if(o===offer) delete d.offers[id];
        save();
        await safeSend(sock,chatId,{text:`🤝 تمت المقايضة بنجاح!\n\n${itemInfo(offer.give).emoji} ${offer.giveQty} ${itemInfo(offer.give).name} ↔️ ${itemInfo(offer.want).emoji} ${offer.wantQty} ${itemInfo(offer.want).name}`},{quoted:message});return;
    }

    await safeSend(sock,chatId,{text:'❌ أمر مزرعة غير معروف.\nاكتب *.مزرعة* لعرض القائمة.'},{quoted:message});
}

// ── التصفية الإجبارية (قرض متأخر): تبيع مخزون المزرعة بـ 60% من سعر البيع ──
function liquidateFarm(rawJid, amount) {
    const d = load();
    const f = d.farms[jid(rawJid)];
    if (!f || !f.inv || amount <= 0) return 0;
    let got = 0;
    for (const k of Object.keys(f.inv)) {
        const need = amount - got;
        if (need <= 0) break;
        const info = CROPS[k] || PRODUCTS[k];
        if (!info || !info.sell) continue;
        const per = Math.max(1, Math.floor(info.sell * 0.6));
        const have = Math.floor(f.inv[k] || 0);
        const q = Math.min(have, Math.ceil(need / per));
        if (q > 0) { f.inv[k] -= q; got += q * per; }
    }
    if (got > 0) save();
    return got;
}

module.exports = { liquidateFarm, handleFarm, deleteFarmData, flushPendingSave, getFarm, hasFarm };
