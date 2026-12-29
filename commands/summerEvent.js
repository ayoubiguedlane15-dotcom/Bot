/**
 * حدث الصيف ☀️🎣
 * - يبدأ بعد 24 ساعة من تهيئة الحدث لأول مرة.
 * - يستمر 15 يوماً.
 * - 5 محاولات صيد كل 30 دقيقة.
 */
const { getSummerEventData, saveSummerEventData, getUser, isRegistered, addCoins, normalizeShopJid } = require('../lib/shopDb');
const { recordFishing, formatUnlockMessage } = require('../lib/achievements');
const { safeSend } = require('../lib/safeSend');

const HALF_HOUR = 30 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const FISH_LIMIT = 5;
const EVENT_DURATION = 15 * DAY;
const ROD_ID = 'سنارة_الصيف';

const COMMON = [
 ['سردين',1],['أنشوفة',2],['بوري',3],['ماكريل',1],['سمك أبو سيف الصغير',2],['سمك صخري',3],['دنيس',1],['قاروص',2],['مرمار',3],['سلطعون',1],['حبار',2],['سمكة الشمس',3],['سمك طائر',1],['تونة صغيرة',2],['بلطي',3]
];
const RARE = [
 ['تونة زرقاء',20],['سلمون ملكي',21],['هامور عملاق',22],['أخطبوط نادر',23],['سمكة السيف',24],['باراكودا فضية',25],['قرش صغير',30]
];
const LEGENDARY = [['تنين البحر',105],['حوت ذهبي',100],['ملك المحيط',110]];
const ALL_FISH = [...COMMON,...RARE,...LEGENDARY];

const DEFAULT_PARTICIPANT = () => ({
 points:0, attempts:0, fishCaught:0, uniqueFish:[],
 unlocked:{net:false,bait:false,boat:false,proRod:false},
 cycleStartedAt:0, cycleUses:0, lastDay:'', streak:0,
 missions:{catch:0,rare:0,legendary:0,done:[]}, badges:[], title:null,
 firstCatchAt:null, lastCatchAt:null, lastChatId:null
});

function ensureEvent() {
 const ev = getSummerEventData();
 if (!ev.startAt) ev.startAt = Date.now() + DAY;
 // إذا كانت بيانات نسخة قديمة بمدة 30 يوماً، نقلها مرة واحدة إلى 15 يوماً.
 if (!ev.durationMigrated15) {
   ev.endAt = ev.startAt + EVENT_DURATION;
   ev.durationMigrated15 = true;
 }
 ev.name = 'حدث الصيف';
 ev.id = ev.id || 'summer-2026';
 ev.finalized = !!ev.finalized;
 ev.participants ||= {};
 ev.winners ||= [];
 ev.createdAt ||= Date.now();
 saveSummerEventData(ev);
 return ev;
}

function newParticipant() { return DEFAULT_PARTICIPANT(); }
function ensureParticipant(ev,jid) {
 const id = normalizeShopJid(jid);
 ev.participants ||= {};
 ev.participants[id] ||= newParticipant();
 const p = ev.participants[id];
 p.uniqueFish ||= [];
 p.badges ||= [];
 p.missions ||= {catch:0,rare:0,legendary:0,done:[]};
 p.missions.done ||= [];
 p.unlocked ||= {net:false,bait:false,boat:false,proRod:false};
 return p;
}
function getParticipant(ev,jid) {
 return ev.participants?.[normalizeShopJid(jid)] || null;
}
function fmt(ms){
 if(ms<=0)return'الآن';
 let d=Math.floor(ms/DAY);ms%=DAY;
 let h=Math.floor(ms/3600000);ms%=3600000;
 let m=Math.floor(ms/60000);ms%=60000;
 let s=Math.floor(ms/1000);
 return `${d?d+'ي ':''}${h?h+'س ':''}${m?m+'د ':''}${s? s+'ث':''}`.trim() || 'أقل من ثانية';
}
function dayKey(){
 // UTC ثابت حتى لا تتغير بداية اليوم حسب منطقة تشغيل الاستضافة.
 return new Date().toISOString().slice(0,10);
}
function yesterdayKey(){
 return new Date(Date.now()-DAY).toISOString().slice(0,10);
}
function leaderboard(ev,limit=10){
 return Object.entries(ev.participants||{})
   .filter(([,p]) => (p.fishCaught||0) > 0)
   .sort((a,b)=>(b[1].points||0)-(a[1].points||0)||(b[1].fishCaught||0)-(a[1].fishCaught||0)||(a[1].firstCatchAt||Infinity)-(b[1].firstCatchAt||Infinity))
   .slice(0,limit);
}
function getRates(p){
 let c=80,r=19,l=1;
 if(p.unlocked?.net){c=77;r=20;l=3;}
 if(p.unlocked?.bait){c=70;r=26;l=4;}
 if(p.unlocked?.boat){c=64;r=30;l=6;}
 if(p.unlocked?.proRod){c=58;r=34;l=8;}
 return {common:c,rare:r,legendary:l};
}
function tier(p){
 const {common,rare}=getRates(p);
 const x=Math.random()*100;
 return x<common?COMMON:x<common+rare?RARE:LEGENDARY;
}
function pickFish(p){const pool=tier(p);return pool[Math.floor(Math.random()*pool.length)];}
// يحدد فئة السمكة حسب القائمة الفعلية اللي هي فيها، مو حسب قيمة نقاطها (نطاقات النقاط بين الفئات
// تتقاطع أحياناً، فالاعتماد على pts===5/pts===20 كان يفوّت أغلب الصيد النادر/الأسطوري).
function fishTier(name){
 if(LEGENDARY.some(([n])=>n===name))return'legendary';
 if(RARE.some(([n])=>n===name))return'rare';
 return'common';
}
function fishPerAttempt(p){return p.unlocked?.boat?3:p.unlocked?.net?2:1;}
function progress(current,target,size=10){
 const n=Math.max(0,Math.min(size,Math.floor((current/target)*size)));
 return '█'.repeat(n)+'░'.repeat(size-n);
}
function unlocks(p){
 const n=[];
 if(!p.unlocked.net&&p.fishCaught>=10){p.unlocked.net=true;n.push('🕸️ الشبكة');}
 if(!p.unlocked.bait&&p.fishCaught>=25){p.unlocked.bait=true;n.push('🪱 الطعم');}
 if(!p.unlocked.boat&&p.fishCaught>=50){p.unlocked.boat=true;n.push('🚤 القارب');}
 if(!p.unlocked.proRod&&p.fishCaught>=100){p.unlocked.proRod=true;n.push('🎣 السنارة الاحترافية');}
 return n;
}
function upgradeLines(p){
 return [
 `${p.unlocked.net?'✅':'🔒'} 🕸️ الشبكة — 10 سمكات: ${p.unlocked.net?'سمكتان/محاولة':'متبقي '+Math.max(0,10-p.fishCaught)}`,
 `${p.unlocked.bait?'✅':'🔒'} 🪱 الطعم — 25 سمكة: ${p.unlocked.bait?'نادر/أسطوري أكثر':'متبقي '+Math.max(0,25-p.fishCaught)}`,
 `${p.unlocked.boat?'✅':'🔒'} 🚤 القارب — 50 سمكة: ${p.unlocked.boat?'3 أسماك/محاولة':'متبقي '+Math.max(0,50-p.fishCaught)}`,
 `${p.unlocked.proRod?'✅':'🔒'} 🎣 السنارة الاحترافية — 100 سمكة: ${p.unlocked.proRod?'الأسطوري حتى 8%':'متبقي '+Math.max(0,100-p.fishCaught)}`
 ].join('\n');
}
function processDaily(p){
 const k=dayKey();
 if(p.lastDay===k)return 0;
 p.streak = p.lastDay===yesterdayKey() ? (p.streak||0)+1 : 1;
 p.lastDay=k;
 let bonus=10;
 if(p.streak%3===0) bonus+=25;
 p.points+=bonus;
 p.badges.push(`daily:${k}`);
 return bonus;
}
function processMissions(p){
 let bonus=0;const m=p.missions;
 const claim=(id,ok,reward)=>{if(ok&&!m.done.includes(id)){m.done.push(id);bonus+=reward;return true;}return false;};
 const completed=[];
 if(claim('10',m.catch>=10,500))completed.push('🐟 صيد 10 أسماك +500');
 if(claim('25',m.catch>=25,1500))completed.push('🐟 صيد 25 سمكة +1500');
 if(claim('rare3',m.rare>=3,1500))completed.push('💎 صيد 3 نادرة +1500');
 if(claim('legendary1',m.legendary>=1,2500))completed.push('👑 صيد أسطورية +2500');
 if(claim('unique5',p.uniqueFish.length>=5,500))completed.push('📖 اكتشاف 5 أنواع +500');
 if(claim('unique15',p.uniqueFish.length>=15,1500))completed.push('📖 اكتشاف 15 نوع +1500');
 if(claim('unique25',p.uniqueFish.length>=25,15000))completed.push('📖 إكمال المجموعة +15000');
 p.points+=bonus;
 return {bonus,completed};
}
function addCatchStats(p,catches){
 for(const [name,pts] of catches){
   p.fishCaught++;
   if(!p.uniqueFish.includes(name))p.uniqueFish.push(name);
   const t=fishTier(name);
   if(t==='rare')p.missions.rare++;
   if(t==='legendary')p.missions.legendary++;
   p.missions.catch++;
 }
}
function rarityCounts(p){
 const found=new Set(p.uniqueFish||[]);
 return {
   common:COMMON.filter(([n])=>found.has(n)).length,
   rare:RARE.filter(([n])=>found.has(n)).length,
   legendary:LEGENDARY.filter(([n])=>found.has(n)).length
 };
}

async function handleSummerStatus(sock,chatId,senderJid,rawText,message){
 if(!isRegistered(senderJid)){await safeSend(sock,chatId,{text:'❌ سجّل نفسك أولاً بـ *.تسجيل <لقبك>*'},{quoted:message});return;}
 const ev=ensureEvent(),p=getParticipant(ev,senderJid)||newParticipant(),now=Date.now();
 const status=now<ev.startAt?`⏳ يبدأ بعد *${fmt(ev.startAt-now)}*`:now<ev.endAt?`🟢 شغال — ينتهي بعد *${fmt(ev.endAt-now)}*`:'🏁 انتهى الحدث';
 const rank=leaderboard(ev,Object.keys(ev.participants||{}).length).findIndex(([j])=>normalizeShopJid(j)===normalizeShopJid(senderJid));
 const top=leaderboard(ev,5).map(([j,x],i)=>`${['🥇','🥈','🥉','4️⃣','5️⃣'][i]} ${getUser(j)?.nickname||j.split('@')[0]} — *${x.points||0}*`).join('\n')||'لا يوجد صيادون بعد.';
 const cooldown=p.cycleStartedAt&&p.cycleUses>=FISH_LIMIT?fmt(Math.max(0,HALF_HOUR-(now-p.cycleStartedAt))):'متاح';
 const rates=getRates(p), daily=p.lastDay===dayKey()? '✅ استلمت مكافأة اليوم':'🎁 +10 لأول صيد اليوم';
 await safeSend(sock,chatId,{text:`☀️🎣 *${ev.name}*\n━━━━━━━━━━━━━━━\n${status}\n📅 *15 يوم*\n\n👤 *إحصائياتك*\n⭐ نقاط الحدث: *${p.points}*\n🐟 الأسماك: *${p.fishCaught}*\n📖 المجموعة: *${p.uniqueFish.length}/25*  ${progress(p.uniqueFish.length,25)}\n🔥 السلسلة: *${p.streak} يوم*\n🏆 ترتيبك: *${rank>=0?rank+1:'—'}*\n🎣 المحاولات: *${p.cycleUses}/${FISH_LIMIT}* — ${cooldown}\n${daily}\n\n🎲 *نسبك الحالية*\n🐟 عادي ${rates.common}%  💎 نادر ${rates.rare}%  👑 أسطوري ${rates.legendary}%\n\n🔧 *التطويرات*\n${upgradeLines(p)}\n\n🏆 *الصدارة*\n${top}\n\n🎯 *.صيد* — صِد الآن\n📖 *.صيد مجموعة* — مجموعتك\n📋 *.صيد مهام* — مهامك\n🏆 *.صيد صدارة* — الترتيب`},{quoted:message});}

async function handleSummerLeaderboard(sock,chatId,senderJid,message){
 const ev=ensureEvent(),rows=leaderboard(ev,20);
 const text=rows.length?rows.map(([j,p],i)=>`${['🥇','🥈','🥉'][i]||`${i+1}.`} ${getUser(j)?.nickname||j.split('@')[0]} — *${p.points||0}* نقطة • ${p.fishCaught||0} سمكة`).join('\n'):'لا يوجد صيادون حتى الآن.';
 await safeSend(sock,chatId,{text:`☀️🎣 *صدارة حدث الصيف*\n━━━━━━━━━━━━━━━\n${text}\n\n👑 المراكز 1–3: *ملك الصيد* + *200,000 نقطة*\n🎁 كل مشارك فعلي آخر: *10,000 نقطة* عند النهاية\n⚖️ التعادل يُحسم بعدد الأسماك ثم أسبقية أول صيد.`},{quoted:message});
}

async function handleCollection(sock,chatId,senderJid,message){
 const ev=ensureEvent(),p=getParticipant(ev,senderJid)||newParticipant(),found=new Set(p.uniqueFish),c=rarityCounts(p);
 const lines=ALL_FISH.map(([n])=>`${found.has(n)?'✅':'⬜'} ${fishTier(n)==='legendary'?'👑':fishTier(n)==='rare'?'💎':'🐟'} ${n}`).join('\n');
 await safeSend(sock,chatId,{text:`📖 *موسوعة أسماك الصيف*\n━━━━━━━━━━━━━━━\nالمكتشف: *${p.uniqueFish.length}/25*\n🐟 عادي: ${c.common}/15  💎 نادر: ${c.rare}/7  👑 أسطوري: ${c.legendary}/3\n\n${lines}\n\n🎁 المكافآت: 5 أنواع +500 | 15 نوع +1,500 | 25 نوع +15,000`},{quoted:message});
}

async function handleMissions(sock,chatId,senderJid,message){
 const ev=ensureEvent(),p=getParticipant(ev,senderJid)||newParticipant(),m=p.missions;
 await safeSend(sock,chatId,{text:`📋 *مهام الصياد*\n━━━━━━━━━━━━━━━\n🐟 اصطد 10: ${m.catch>=10?'✅':'▫️'} ${Math.min(m.catch,10)}/10 • +500\n🐟 اصطد 25: ${m.catch>=25?'✅':'▫️'} ${Math.min(m.catch,25)}/25 • +1,500\n💎 3 نادرة: ${m.rare>=3?'✅':'▫️'} ${Math.min(m.rare,3)}/3 • +1,500\n👑 أسطورية: ${m.legendary>=1?'✅':'▫️'} ${Math.min(m.legendary,1)}/1 • +2,500\n📖 5 أنواع: ${p.uniqueFish.length>=5?'✅':'▫️'} ${Math.min(p.uniqueFish.length,5)}/5 • +500\n📖 15 نوع: ${p.uniqueFish.length>=15?'✅':'▫️'} ${Math.min(p.uniqueFish.length,15)}/15 • +1,500\n📖 25 نوع: ${p.uniqueFish.length>=25?'✅':'▫️'} ${Math.min(p.uniqueFish.length,25)}/25 • +15,000\n\n🔥 أول صيد يومياً: +10\n🔥 كل 3 أيام متتالية: +25 إضافية\n\n💡 المكافآت تُصرف تلقائياً عند تحقيق المهمة.`},{quoted:message});
}

async function handleFish(sock,chatId,senderJid,message){
 if(!isRegistered(senderJid)){await safeSend(sock,chatId,{text:'❌ سجّل نفسك أولاً بـ *.تسجيل <لقبك>*'},{quoted:message});return;}
 const ev=ensureEvent(),now=Date.now();
 if(now<ev.startAt){await safeSend(sock,chatId,{text:`⏳ *حدث الصيف* لم يبدأ بعد.\n🕐 باقي *${fmt(ev.startAt-now)}*\n\n💡 جهّز سنارة الصيف من *.متجر* قبل البداية.`},{quoted:message});return;}
 if(now>=ev.endAt){finalizeEvent();await safeSend(sock,chatId,{text:'🏁 انتهى حدث الصيف وتم تثبيت الجوائز.'},{quoted:message});return;}
 const user=getUser(senderJid);
 if(!(user?.purchases||[]).some(x=>x.itemId===ROD_ID)){await safeSend(sock,chatId,{text:`🎣 *ما عندك سنارة الصيف.*\n\n🛒 السعر: *1000 نقطة*\n💡 اشترها من *.متجر* ثم استخدم *.صيد*`},{quoted:message});return;}
 const p=ensureParticipant(ev,senderJid);p.lastChatId=chatId;
 p.cycleStartedAt ||= now;
 if(now-p.cycleStartedAt>=HALF_HOUR){p.cycleStartedAt=now;p.cycleUses=0;}
 p.cycleUses ||= 0;
 if(p.cycleUses>=FISH_LIMIT){await safeSend(sock,chatId,{text:`⏳ *خلصت محاولاتك الخمس.*\n🔄 تتجدد بعد *${fmt(HALF_HOUR-(now-p.cycleStartedAt))}*\n\n💡 ارجع بعد التجديد وحاول مرة ثانية.`},{quoted:message});return;}
 const before=fishPerAttempt(p);
 p.cycleUses++;p.attempts++;
 let count=before;
 const critical=Math.random()<0.03;
 if(critical)count++;
 const catches=[];for(let i=0;i<count;i++)catches.push(pickFish(p));
 const gained=catches.reduce((s,x)=>s+x[1],0);
 // نقاط السمك نفسها يجب أن تدخل رصيد الحدث.
 p.points+=gained;
 addCatchStats(p,catches);
 const daily=processDaily(p);
 const mission=processMissions(p);
 const unlocked=unlocks(p);
 p.firstCatchAt ||= now;p.lastCatchAt=now;
 saveSummerEventData(ev);
 const completed=recordFishing(senderJid),unlockMsg=formatUnlockMessage(senderJid,completed);
 let text=`🎣 *تم الصيد بنجاح!*\n\n${catches.map(([n,v])=>`${fishTier(n)==='legendary'?'👑':fishTier(n)==='rare'?'💎':'🐟'} *${n}*  +${v}`).join('\n')}\n\n⭐ نقاط الأسماك: *+${gained}*\n🎁 مكافآت إضافية: *+${daily+mission.bonus}*\n☀️ مجموع نقاط الحدث: *${p.points}*\n🎣 المحاولات: *${p.cycleUses}/${FISH_LIMIT}*`;
 if(critical)text+='\n🍀 *صيد حرج!* حصلت على سمكة إضافية.';
 if(mission.completed.length)text+=`\n\n🎯 *مهمة مكتملة!*\n${mission.completed.join('\n')}`;
 if(unlocked.length)text+=`\n\n🔓 *تطوير جديد:* ${unlocked.join(' + ')}`;
 if(unlockMsg)text+=`\n\n${unlockMsg.text}`;
 await safeSend(sock,chatId,{text,mentions:unlockMsg?[senderJid]:[]},{quoted:message});
}

function finalizeEvent(){
 const ev=ensureEvent();
 if(ev.finalized||Date.now()<ev.endAt)return false;
 const rows=leaderboard(ev,Object.keys(ev.participants||{}).length);
 ev.winners=rows.slice(0,3).map(([jid,p],i)=>({jid,points:p.points||0,rank:i+1}));
 ev.finalized=true;
 for(const [i,[jid,p]] of rows.entries()){
   addCoins(jid,i<3?200000:10000,p.lastChatId||null);
   if(i<3)p.title='ملك الصيد';
 }
 saveSummerEventData(ev);
 return true;
}
function startSummerEventSweep(sock){
 setInterval(()=>{try{const ev=ensureEvent();if(Date.now()>=ev.endAt&&!ev.finalized){finalizeEvent();console.log('[SummerEvent] finalized');}}catch(e){console.error('[SummerEvent]',e.message);}},60000);
}
function getSummerUserInfo(jid){const ev=ensureEvent();return getParticipant(ev,jid)||null;}
function seedSummerRod(addItemFn,inventory){if(inventory[ROD_ID])return false;addItemFn(ROD_ID,'سنارة الصيف',1000,'سنارة خاصة بحدث الصيف — تتيح لك الصيد طوال الحدث',-1,'🎣','summer_rod');return true;}
module.exports={ROD_ID,handleSummerStatus,handleSummerLeaderboard,handleCollection,handleMissions,handleFish,startSummerEventSweep,getSummerUserInfo,seedSummerRod,finalizeEvent};
