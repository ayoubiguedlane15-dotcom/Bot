/**
 * نظام الإنجازات 🏆
 * - إنجازات يومية تُصفّر إحصاءاتها يومياً مع بقاء سجل الإنجازات الدائمة.
 * - إنجازات دائمة للتفاعل، الفعاليات، المشتريات، واستخدام منتجات المتجر.
 * - لكل منتج في المتجر 3 إنجازات على الأقل، وتُنشأ تلقائياً حتى للمنتجات الجديدة.
 */
const { loadShopData, saveShopData, addCoins, normalizeShopJid, isRegistered } = require('./shopDb');

const DAY_MS = 24 * 60 * 60 * 1000;
const _eventCooldown = new Map();
const EVENT_PARTICIPATION_COOLDOWN_MS = 10 * 60 * 1000;

// كل رسالة كانت تُحسب "تفاعل" فوراً بدون أي حد أدنى بين الرسائل — هالثغرة كانت
// تسمح بسبام رسائل قصيرة متتالية (سكربت أو ضغط سريع) عشان يفتح إنجازات
// daily_interact_200/500 والدائمة (حتى 7500 نقطة) بدون مشاركة فعلية حقيقية.
// هالـ cooldown يمنع احتساب أكثر من تفاعل واحد كل 3 ثواني لكل شخص (عبر كل القروبات)،
// وما يأثر على الدردشة الطبيعية لأن محد يكتب بهالسرعة المستمرة فعلياً.
const _interactionCooldown = new Map();
const INTERACTION_COOLDOWN_MS = 3 * 1000;

// تنظيف دوري لخرائط الكولداون — كانت تكبر للأبد (مفتاح جديد لكل مستخدم
// جديد عبر عمر تشغيل البوت كامل) بدون أي حذف، رغم إن قيمتها تصير عديمة
// الفايدة بعد ثواني قليلة من الكولداون نفسه
setInterval(() => {
    const now = Date.now();
    for (const [k, t] of _interactionCooldown) {
        if (now - t > INTERACTION_COOLDOWN_MS * 10) _interactionCooldown.delete(k);
    }
    for (const [k, t] of _eventCooldown) {
        if (now - t > EVENT_PARTICIPATION_COOLDOWN_MS * 3) _eventCooldown.delete(k);
    }
}, 15 * 60 * 1000);

const DAILY = [
    { id:'daily_interact_200', type:'daily_interactions', target:200, reward:500, title:'نجم التفاعل', text:'أرسل 200 رسالة اليوم' },
    { id:'daily_interact_500', type:'daily_interactions', target:500, reward:1000, title:'وحش التفاعل', text:'أرسل 500 رسالة اليوم' },
    { id:'daily_event_3', type:'daily_events', target:50, reward:300, title:'مشارك اليوم', text:'شارك في 3 فعاليات اليوم' },
    { id:'daily_event_10', type:'daily_events', target:100, reward:800, title:'نجم الفعاليات', text:'شارك في 10 فعاليات اليوم' },
    { id:'daily_buy_3', type:'daily_purchases', target:3, reward:300, title:'متسوق نشيط', text:'اشترِ 3 منتجات اليوم' },
    { id:'daily_buy_10', type:'daily_purchases', target:10, reward:800, title:'ملك المتجر', text:'اشترِ 10 منتجات اليوم' },
];

const PERMANENT = [
    { id:'perm_interact_1000', type:'interactions', target:1000, reward:500, title:'عضو دائم', text:'1000 تفاعل' },
    { id:'perm_interact_10000', type:'interactions', target:50000, reward:2000, title:'أسطورة التفاعل', text:'50000 تفاعل' },
    { id:'perm_interact_50000', type:'interactions', target:100000, reward:7500, title:'إمبراطور القروب', text:'100000 تفاعل' },
    { id:'perm_event_10', type:'events', target:30, reward:500, title:'مشارك دائم', text:'شارك في 30 فعاليات' },
    { id:'perm_event_50', type:'events', target:500, reward:2000, title:'بطل الفعاليات', text:'شارك في 500 فعالية' },
    { id:'perm_event_200', type:'events', target:1000, reward:7500, title:'سيد الفعاليات', text:'شارك في 1000 فعالية' },
    { id:'perm_purchase_10', type:'purchases', target:50, reward:2500, title:'متسوق محترف', text:'50 مشتريات' },
    { id:'perm_purchase_100', type:'purchases', target:100, reward:10000, title:'تاجر محترف', text:'100 عملية شراء' },
    { id:'perm_purchase_500', type:'purchases', target:500, reward:30000, title:'إمبراطور المتجر', text:'500 عملية شراء' },
];

const ITEM_SPECIAL = {
    steal: [
        [1,100,'لص مبتدئ'], [100,500,'لص محترف'], [1000,3000,'ملك السرقة']
    ],
    gun: [
        [1,500,'مطلق النار'], [25,2500,'قناص'], [100,7500,'سيد الرصاص']
    ],
    sabotage: [
        [1,500,'مخرب مبتدئ'], [25,2500,'مهندس الفوضى'], [100,7500,'ملك التخريب']
    ],
    shield: [
        [1,500,'حارس مبتدئ'], [25,2500,'الحارس الصلب'], [100,7500,'أسطورة الحماية']
    ],
    falcon: [
        [1,500,'عين مبتدئة'], [25,2500,'كاشف الأسرار'], [100,7500,'عين الصقر الكبرى']
    ],
    bomb: [
        [1,500,'مفجّر مبتدئ'], [25,2500,'خبير المتفجرات'], [100,5000,'سيد الانفجار']
    ],
    name_tag: [
        [1,500,'صاحب اللقب'], [25,2500,'زينة القروب'], [100,7500,'ملك الألقاب']
    ],
    visit: [
        [1,1000,'زائر'], [10,7500,'زائر دائم'], [50,50000,'سفير القصر']
    ],
    vip: [
        [1,1500,'الأسطورة الأولى'], [10,5000,'أسطورة النخبة'], [50,15000,'إمبراطور الأساطير']
    ],
};

function dayKey() {
    return new Date().toISOString().slice(0,10);
}

function ensureAchievementState(user) {
    if (!user.achievements) user.achievements = {};
    if (!user.achievementStats) user.achievementStats = {};
    if (!user.dailyAchievement) user.dailyAchievement = { date: dayKey(), stats: {}, claimed: {} };
    if (user.dailyAchievement.date !== dayKey()) {
        user.dailyAchievement = { date: dayKey(), stats: {}, claimed: {} };
    }
}

function itemAchievements(itemId, item) {
    const type = item.type || itemId;
    const special = ITEM_SPECIAL[type];
    const rows = special || [
        [1,100,`${item.name} — البداية`],
        [10,300,`${item.name} — محترف`],
        [50,1000,`${item.name} — أسطورة`],
    ];
    return rows.map(([target,reward,title], index) => ({
        id:`item_${itemId}_${index+1}`,
        kind:'item',
        itemId,
        target,
        reward,
        title,
        text:`استخدم/امتلك سجل ${item.name} عدد ${target} مرة`
    }));
}

function getDefinitions(inventory) {
    const defs = [...DAILY, ...PERMANENT];
    for (const [id,item] of Object.entries(inventory || {})) {
        // الرهان مستبعد أصلاً، وكذا صلاحيات الاستخدام المؤقتة (موسيقى/سونا/تيك توك/ملصق/رابط...)
        // بناءً على طلب المالك — ما يبون إنجازات مرتبطة بالصلاحيات هذي.
        if (item.type === 'bet') continue;
        if (item.type && item.type.startsWith('perm_')) continue;
        defs.push(...itemAchievements(id,item));
    }
    return defs;
}

function getProgress(user, def) {
    ensureAchievementState(user);
    if (def.id.startsWith('daily_')) return user.dailyAchievement.stats[def.type] || 0;
    if (def.kind === 'item') return user.achievementStats.items?.[def.itemId] || 0;
    return user.achievementStats[def.type] || 0;
}

function isClaimed(user, def) {
    ensureAchievementState(user);
    if (def.id.startsWith('daily_')) return !!user.dailyAchievement.claimed[def.id];
    return !!user.achievements[def.id];
}

function claimIfReady(jid, user, def) {
    if (isClaimed(user, def)) return false;
    if (getProgress(user, def) < def.target) return false;
    // مهم: الإنجازات اليومية والدائمة تُخزَّن بمكانين مختلفين — isClaimed تتحقق
    // من dailyAchievement.claimed للإنجازات اليومية، فلازم claimIfReady يكتب
    // بنفس المكان وإلا isClaimed تفضل ترجّع false ويعيد استلام المكافأة كل رسالة.
    if (def.id.startsWith('daily_')) {
        user.dailyAchievement.claimed[def.id] = true;
    } else {
        user.achievements[def.id] = { claimedAt: Date.now(), title:def.title };
    }
    addCoins(jid, def.reward);
    return true;
}

function increment(jid, key, amount, dailyKeyName, opts={}) {
    const norm = normalizeShopJid(jid);
    const d = loadShopData();
    const u = d.users[norm];
    if (!u) return [];
    ensureAchievementState(u);

    u.achievementStats[key] = (u.achievementStats[key] || 0) + amount;
    if (key === 'itemUses' && opts.itemId) {
        if (!u.achievementStats.items) u.achievementStats.items = {};
        u.achievementStats.items[opts.itemId] = (u.achievementStats.items[opts.itemId] || 0) + amount;
    }
    if (dailyKeyName) u.dailyAchievement.stats[dailyKeyName] = (u.dailyAchievement.stats[dailyKeyName] || 0) + amount;

    const defs = getDefinitions(d.inventory);
    const completed = [];
    for (const def of defs) {
        if (def.kind === 'item') {
            if (key !== 'itemUses' || opts.itemId !== def.itemId) continue;
        } else if (def.type !== key && def.type !== dailyKeyName) {
            continue;
        }
        if (claimIfReady(norm, u, def)) completed.push(def);
    }
    saveShopData(d);
    return completed;
}

function recordInteraction(jid, chatId, isEvent=false) {
    if (!isRegistered(jid)) return [];
    const norm = normalizeShopJid(jid);
    const now = Date.now();
    const lastInteraction = _interactionCooldown.get(norm) || 0;
    if (now - lastInteraction < INTERACTION_COOLDOWN_MS) return [];
    _interactionCooldown.set(norm, now);
    const completed = increment(jid, 'interactions', 1, 'daily_interactions');
    if (isEvent) {
        const key = `${normalizeShopJid(jid)}:${chatId}:${dayKey()}`;
        const now = Date.now();
        const last = _eventCooldown.get(key) || 0;
        // المشاركة تُحسب مرة كل 10 دقائق لكل عضو في القروب، حتى لا تتحول
        // رسائل كثيرة داخل نفس الفعالية إلى نقاط مجانية.
        if (now - last >= EVENT_PARTICIPATION_COOLDOWN_MS) {
            _eventCooldown.set(key, now);
            completed.push(...increment(jid, 'events', 1, 'daily_events'));
        }
    }
    return completed;
}

function recordPurchase(jid, itemId) {
    if (!isRegistered(jid)) return [];
    return increment(jid, 'purchases', 1, 'daily_purchases');
}

function recordItemUse(jid, itemId) {
    if (!isRegistered(jid)) return [];
    return increment(jid, 'itemUses', 1, null, { itemId });
}

function recordFishing(jid) {
    if (!isRegistered(jid)) return [];
    return increment(jid, 'fishing', 1, 'daily_fishing');
}

function getStatus(jid, inventory) {
    const d = loadShopData();
    const u = d.users[normalizeShopJid(jid)];
    if (!u) return null;
    ensureAchievementState(u);
    const defs = getDefinitions(inventory || d.inventory);
    return {
        user:u,
        daily: defs.filter(x=>x.id.startsWith('daily_')).map(x=>({...x, progress:getProgress(u,x), claimed:isClaimed(u,x)})),
        permanent: defs.filter(x=>!x.id.startsWith('daily_')).map(x=>({...x, progress:getProgress(u,x), claimed:isClaimed(u,x)})),
        earned: Object.keys(u.achievements || {}).length
    };
}

function formatList(status, onlyDaily=false) {
    const groups = onlyDaily ? [{title:'🌅 الإنجازات اليومية',items:status.daily}] : [
        {title:'🌅 اليومية',items:status.daily},
        {title:'🏆 الدائمة',items:status.permanent}
    ];
    const lines = [];
    for (const g of groups) {
        lines.push(`\n*${g.title}*`);
        for (const a of g.items) {
            const icon = a.claimed ? '🏅' : (a.progress >= a.target ? '🎁' : '▫️');
            const p = Math.min(a.progress, a.target);
            lines.push(`${icon} *${a.title}* — ${p}/${a.target} | +${a.reward} نقطة`);
        }
    }
    return lines.join('\n');
}

// يبني رسالة إشعار جاهزة للإرسال بالواتساب لما يفتح المستخدم إنجاز/إنجازات جديدة.
// يرجع null لو ما فيه إنجازات مكتملة (completed فاضية) عشان المستدعي يتجاهل الإرسال.
function formatUnlockMessage(jid, completed) {
    if (!completed || !completed.length) return null;
    const num = jid.split('@')[0];
    const lines = completed.map(a => `🏅 *${a.title}*\n${a.text}\n💰 +${a.reward} نقطة`);
    return {
        text: `🎉 *إنجاز جديد!* 🎉\n\n${lines.join('\n\n')}\n\n@${num} 👏`,
        mentions: [jid]
    };
}

module.exports = {
    recordInteraction,
    recordPurchase,
    recordItemUse,
    recordFishing,
    getStatus,
    formatList,
    getDefinitions,
    formatUnlockMessage,
};
