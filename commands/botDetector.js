const { fetchGroups } = require('../lib/groupFetch');
/**
 * 🤖 كاشف البوتات — يفحص أعضاء القروبات كل 3 ساعات، ويفحص أي عضو جديد فور دخوله.
 * يكشف الأرقام اللي عندها أجهزة مرتبطة (companion devices).
 *
 * ⚠️ واتساب ويب وديسكتوب أيضاً "أجهزة مرتبطة"، فأي شخص يستخدمهم ينكشف.
 * لذلك الوضع الافتراضي "تقرير فقط"، والطرد والتأبيد يتفعلون يدوياً.
 * المؤسس والنخبة والمتجاهلين والمشرفين وأرقام البوت محصّنين.
 *
 * الأوامر (للمؤسس والنخبة):
 *   .كشف_البوتات                    → الحالة
 *   .كشف_البوتات تشغيل              → فحص + تقرير فقط
 *   .كشف_البوتات طرد                → فحص + طرد وتأبيد (للعضو الداخل ولكل المشبوهين)
 *   .كشف_البوتات ايقاف              → إيقاف
 *   .كشف_البوتات قائمة              → الأرقام المشبوهة الحالية
 *   .فحص                            → (داخل القروب) فحص شامل لكل الأعضاء: نظيف / مشبوه
 *   .كشف_البوتات تجاهل <رقم|@منشن> → استثناء شخص من الفحص (ويفك تأبيده لو الكاشف أبّده)
 *   (المشرفين مستثنيين تلقائياً ما يتفحصون)
 *   .كشف_البوتات الغاء_تجاهل <رقم> → إرجاعه للفحص
 *   .كشف_البوتات المستثنين          → قائمة المستثنين
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.BOT_DETECTOR_DATA_DIR || path.join(__dirname, '..', 'data');
const CONFIG_FILE = path.join(DATA_DIR, 'botDetector.json');
const LOG_FILE = path.join(DATA_DIR, 'botDetector.log');
const LID_FILE = path.join(DATA_DIR, 'botDetector_lids.json');   // ربط المعرّف الخاص (LID) بالرقم
const CMD = '.كشف_البوتات';

const TICK_MS = 3 * 60 * 60 * 1000;        // الفحص الشامل كل 3 ساعات (الداخلين الجدد يتفحصو فوراً)
const FIRST_TICK_MS = 5 * 60 * 1000;       // أول فحص بعد 5 دقايق من التشغيل
const LOOKUPS_PER_TICK = 20;               // أقصى عدد أرقام نفحص أجهزتها بكل دورة (طلب شبكة واحد)
const DEVICE_TTL_MS = 2 * 60 * 60 * 1000;  // نعيد فحص الرقم بعد ساعتين
const GROUPS_TTL_MS = 10 * 60 * 1000;      // نحدّث قائمة القروبات كل 10 دقايق
const MAX_KICKS_PER_TICK = 3;              // حماية من الطرد الجماعي المفاجئ
const KICK_MEMORY_MS = 10 * 60 * 1000;     // ما نطرد نفس الشخص من نفس القروب مرتين خلال 10 دقايق
const JOIN_DEDUPE_MS = 15 * 1000;          // نفس حدث الدخول يوصل من كل رقم مربوط، نعالجه مرة
const SCAN_BATCH_GAP_MS = 1500;            // فاصل بين دفعات الفحص الشامل حتى ما نضغط على واتساب
const BACKOFF_MS = 30 * 1000;              // لو واتساب رفض طلب الفحص، نوقف مؤقتاً
const DEFAULT_MIN_LINKED = 1;              // عدد الأجهزة المرتبطة (غير الأساسي) اللي تعتبر مشبوهة

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const digitsOf = (jid) => String(jid || '').split('@')[0].split(':')[0];
const isPhoneJid = (jid) => /@s\.whatsapp\.net$/.test(String(jid || ''));

// ربط LID ← الرقم: يتعلّم من الرسايل ومن جدول Baileys، ويتحفظ بالملف
const lidMap = new Map();          // lid digits -> phone digits
const lidTried = new Map();        // lid digits -> ts (ما نعيد المحاولة قبل ساعة)
const LID_RETRY_MS = 60 * 60 * 1000;
const LID_SAVE_MS = 30 * 1000;
let lidLoaded = false;
let lidDirty = false;
let lidSaveTimer = null;

function ensureLids() {
    if (lidLoaded) return;
    lidLoaded = true;
    try {
        const obj = JSON.parse(fs.readFileSync(LID_FILE, 'utf8'));
        for (const [k, v] of Object.entries(obj)) lidMap.set(k, v);
    } catch (e) { /* أول مرة */ }
}

function scheduleLidSave() {
    lidDirty = true;
    if (lidSaveTimer) return;
    lidSaveTimer = setTimeout(() => {
        lidSaveTimer = null;
        if (!lidDirty) return;
        lidDirty = false;
        try {
            fs.mkdirSync(DATA_DIR, { recursive: true });
            fs.writeFileSync(LID_FILE, JSON.stringify(Object.fromEntries(lidMap)));
        } catch (e) { /* تجاهل */ }
    }, LID_SAVE_MS);
}

function rememberLid(lid, phone) {
    ensureLids();
    const l = digitsOf(lid);
    const ph = digitsOf(phone);
    if (!l || !ph || lidMap.get(l) === ph) return;
    lidMap.set(l, ph);
    scheduleLidSave();
}

// الرقم الحقيقي للعضو — إذا كان معرّف خاص نحاول نحوله من الربط المحفوظ
function phoneDigitsOf(p) {
    if (!p) return null;
    const src = typeof p === 'string' ? p : (p.phoneNumber || p.id);
    if (isPhoneJid(src)) return digitsOf(src);
    if (String(src || '').endsWith('@lid')) {
        ensureLids();
        return lidMap.get(digitsOf(src)) || null;
    }
    return null;
}

// نتعلم الربط من أي رسالة فيها الاثنين (المعرّف الخاص + الرقم)
function learnFromMessage(msg) {
    const key = msg?.key || {};
    const lid = [key.remoteJid, key.participant].find(x => typeof x === 'string' && x.endsWith('@lid'));
    const pn = [key.remoteJidAlt, key.participantAlt, key.participantPn, key.senderPn]
        .find(x => typeof x === 'string' && isPhoneJid(x));
    if (lid && pn) rememberLid(lid, pn);
}

// نسأل Baileys عن الرقم لكل معرّف خاص ما نعرفه (محدود بعدد، وما يعيد السؤال قبل ساعة)
async function fillLidMappings(sock, participants, max = 20) {
    ensureLids();
    const lm = sock?.signalRepository?.lidMapping;
    const fn = lm?.getPNForLID;
    if (typeof fn !== 'function') return 0;
    let done = 0;
    const now = Date.now();
    for (const p of participants || []) {
        if (done >= max) break;
        const lid = typeof p === 'string' ? p : p?.id;
        if (!lid || !String(lid).endsWith('@lid')) continue;
        if (typeof p === 'object' && p.phoneNumber) continue;
        const l = digitsOf(lid);
        if (lidMap.has(l)) continue;
        const t = lidTried.get(l);
        if (t && now - t < LID_RETRY_MS) continue;
        lidTried.set(l, now);
        done++;
        try {
            const pn = await fn.call(lm, lid);
            if (typeof pn === 'string' && isPhoneJid(pn)) rememberLid(lid, pn);
        } catch (e) { /* ما نكسر الفحص */ }
    }
    return done;
}

function isAdminP(p) {
    return !!p && (p.admin === 'admin' || p.admin === 'superadmin');
}

function ownDigitsOfSock(sock) {
    return [sock?.user?.id, sock?.user?.lid].filter(Boolean).map(digitsOf);
}

class BotDetector {
    constructor(opts = {}) {
        this.getSocks = opts.getSocks || (() => []);
        // (ids[]) => true لو أي رقم منها محصّن (مؤسس / نخبة)
        this.isExemptIds = opts.isExemptIds || (() => true);
        // تأبيد وفك تأبيد (رقم الهاتف، و LID اختياري)
        this.onBan = opts.onBan || (async () => {});
        this.onUnban = opts.onUnban || (async () => {});
        this.announce = opts.announce || null; // (gid, sock, participant, {linked, outcome}) => رسالة الدخول بالقروب
        this.config = Object.assign({ enabled: false, kick: false, announce: false, whitelist: [], bans: {} }, opts.config || {});
        this.saveConfig = opts.saveConfig || (() => {});
        this.log = opts.log || (() => {});
        this.now = opts.now || (() => Date.now());
        this.minLinked = opts.minLinked || DEFAULT_MIN_LINKED;

        this.deviceCache = new Map();   // رقم -> { linked, at }
        this.priority = new Set();      // أرقام نفحصها أول
        this.groupCache = new Map();    // sock -> { at, groups }
        this.sharedMeta = new Map();    // gid -> { participants } نسخة وحدة لكل الأرقام
        this.recentKicks = new Map();   // gid|jid -> ts
        this.joinSeen = new Map();      // gid|digits -> { at, result }
        this.flagged = new Map();       // رقم -> { linked, admin, gids: Set }
        this.ownDigits = new Set();
        this.backoffUntil = 0;
        this.running = false;
    }

    setMode({ enabled, kick }) {
        this.config = { ...this.config, enabled: !!enabled, kick: !!enabled && !!kick };
        this.saveConfig(this.config);
        this.joinSeen.clear(); // تغيير الوضع يعيد فحص الداخلين الأخيرين بالوضع الجديد
        if (!this.config.enabled) this.flagged.clear();
    }

    isWhitelisted(digits) {
        return !!digits && this.config.whitelist.includes(digits);
    }

    isExempt(p) {
        if (isAdminP(p)) return true; // المشرفين ما يتفحصون ولا يتطردون
        const ids = [p.id, p.phoneNumber].filter(Boolean);
        if (ids.some(x => this.ownDigits.has(digitsOf(x)))) return true;
        if (this.isWhitelisted(phoneDigitsOf(p))) return true;
        return !!this.isExemptIds(ids);
    }

    // استثناء شخص من الفحص. لو الكاشف أبّده قبل، يفك التأبيد
    async addWhitelist(digits) {
        if (!this.config.whitelist.includes(digits)) this.config.whitelist.push(digits);
        this.flagged.delete(digits);
        let unbanned = false;
        const ban = this.config.bans[digits];
        if (ban) {
            try { await this.onUnban(ban.phone, ban.lid || undefined); } catch (e) { this.log(`تعذر فك تأبيد ${digits}: ${e.message}`); }
            delete this.config.bans[digits];
            unbanned = true;
        }
        this.saveConfig(this.config);
        return { unbanned };
    }

    removeWhitelist(digits) {
        const i = this.config.whitelist.indexOf(digits);
        if (i < 0) return false;
        this.config.whitelist.splice(i, 1);
        this.saveConfig(this.config);
        return true;
    }

    enqueue(participants) {
        for (const p of participants || []) {
            const d = phoneDigitsOf(p);
            if (d) this.priority.add(d);
        }
    }

    // يجيب القروبات من كل الأرقام (الأساسي + المربوطة) ويعرف أي رقم مشرف بأي قروب
    async loadGroups(socks) {
        const byGid = new Map();
        this.ownDigits = new Set();

        for (const sock of socks) {
            const own = ownDigitsOfSock(sock);
            own.forEach(d => this.ownDigits.add(d));

            let entry = this.groupCache.get(sock);
            if (!entry || this.now() - entry.at > GROUPS_TTL_MS) {
                try {
                    const full = await fetchGroups(sock, { force: true, noCache: true });
                    // فشل الجلب يرجّع فاضي: نخلي النسخة القديمة
                    if (entry && !Object.keys(full || {}).length) throw new Error('نتيجة فارغة');
                    const groups = {};
                    for (const [gid, m] of Object.entries(full || {})) {
                        const shared = this.sharedMeta.get(gid) || {};
                        shared.participants = (m.participants || []).map(({ id, phoneNumber, jid, lid, admin }) => ({ id, phoneNumber, jid, lid, admin }));
                        this.sharedMeta.set(gid, shared);
                        groups[gid] = shared;
                    }
                    entry = { at: this.now(), groups };
                    this.groupCache.set(sock, entry);
                } catch (e) {
                    this.log(`تعذر جلب القروبات: ${e.message}`);
                    if (!entry) continue;
                }
            }

            for (const [gid, meta] of Object.entries(entry.groups)) {
                if (!byGid.has(gid)) byGid.set(gid, { gid, meta, actors: [] });
                const rec = byGid.get(gid);
                const me = (meta.participants || []).find(p => [p.id, p.phoneNumber].some(x => own.includes(digitsOf(x))));
                if (isAdminP(me) && !rec.actors.includes(sock)) rec.actors.push(sock);
            }
        }

        for (const s of [...this.groupCache.keys()]) if (!socks.includes(s)) this.groupCache.delete(s);
        for (const gid of [...this.sharedMeta.keys()]) if (!byGid.has(gid)) this.sharedMeta.delete(gid);
        return byGid;
    }

    // الأرقام اللي ما لها فحص حديث — الداخلين الجدد أولاً (والمستثنين ما يتفحصون)
    collectPending(byGid) {
        const out = [];
        const seen = new Set();
        const consider = (d) => {
            if (!d || seen.has(d) || this.ownDigits.has(d) || this.isWhitelisted(d)) return;
            seen.add(d);
            const c = this.deviceCache.get(d);
            if (!c || this.now() - c.at > DEVICE_TTL_MS) out.push(d);
        };
        for (const d of this.priority) consider(d);
        for (const rec of byGid.values()) {
            for (const p of rec.meta.participants || []) {
                if (isAdminP(p)) continue; // لا نضيع طلبات على المشرفين
                consider(phoneDigitsOf(p));
            }
        }
        return out;
    }

    // طلب واحد لواتساب يرجع أجهزة كل الأرقام: الجهاز رقم 0 هو الأساسي، أي رقم أكبر = جهاز مرتبط
    async lookupDevices(sock, digits) {
        const jids = digits.map(d => `${d}@s.whatsapp.net`);
        const res = await sock.getUSyncDevices(jids, true, false);

        const linked = new Map();
        for (const r of res || []) {
            const jid = String(r.jid || '');
            const user = String(r.user || digitsOf(jid));
            const device = Number(r.device ?? (jid.split('@')[0].split(':')[1] ?? 0));
            if (!linked.has(user)) linked.set(user, 0);
            if (device > 0) linked.set(user, linked.get(user) + 1);
        }

        const at = this.now();
        for (const d of digits) this.deviceCache.set(d, { linked: linked.get(d) || 0, at });
    }

    // محاولة طرد من القروب بأول مشرف متاح. ترجع true لو نجحت
    async kickOne(actors, gid, p) {
        if (!actors.length) return false;
        this.recentKicks.set(`${gid}|${p.id}`, this.now());
        const actor = actors[0];
        let lastErr = null;
        for (const target of [p.id, p.phoneNumber].filter(Boolean)) {
            try {
                await actor.groupParticipantsUpdate(gid, [target], 'remove');
                return true;
            } catch (e) { lastErr = e; }
        }
        this.log(`فشل طرد ${digitsOf(p.id)} من ${gid}: ${lastErr?.message}`);
        return false;
    }

    // الداخل الجديد: فحص فوري، وإذا فيه جهاز مرتبط وإحنا بوضع الطرد → تأبيد + طرد.
    // يرجع نتايج الفحص، ويرسل رسالة مستقلة فقط إذا الدخول ما فيه قبول (لأن القبول يدمج النتيجة برسالته)
    async checkJoiners(sock, gid, participants, opts = {}) {
        if (!this.config.enabled) return [];
        const now = this.now();
        for (const [k, v] of this.joinSeen) if (now - v.at > JOIN_DEDUPE_MS) this.joinSeen.delete(k);

        const socks = (this.getSocks() || []).filter(s => s && s.user);
        const byGid = await this.loadGroups(socks);
        const meta = await sock.groupMetadata(gid).catch(() => null);
        const results = [];

        for (const raw of participants || []) {
            const id = typeof raw === 'string' ? raw : raw?.id;
            if (!id) continue;
            const listed = (meta?.participants || []).find(p => p.id === id);
            const pm = listed || { id, phoneNumber: typeof raw === 'object' ? raw.phoneNumber : undefined };

            if (!phoneDigitsOf(pm)) await fillLidMappings(sock, [pm], 1);
            const d = phoneDigitsOf(pm);
            if (!d || this.ownDigits.has(d)) continue;

            // نفس الحدث يوصل من كل رقم مربوط: نرجع نفس النتيجة بدل ما نعيد الفحص
            const seenKey = `${gid}|${d}`;
            const seen = this.joinSeen.get(seenKey);
            if (seen) { if (seen.result) results.push(seen.result); continue; }
            const entry = { at: now, result: null };
            this.joinSeen.set(seenKey, entry);

            if (this.isExempt(pm)) continue;

            try {
                await this.lookupDevices(sock, [d]);
            } catch (e) {
                this.log(`تعذر فحص الداخل ${d}: ${e.message}`);
                this.joinSeen.delete(seenKey);
                continue;
            }

            const c = this.deviceCache.get(d);
            if (!c) continue;
            const linked = c.linked;

            let outcome;
            if (linked < this.minLinked) {
                outcome = 'clean';
            } else {
                const flag = this.flagged.get(d) || { linked, admin: false, gids: new Set() };
                flag.linked = linked;
                flag.gids.add(gid);
                this.flagged.set(d, flag);
                this.log(`دخل ${d} القروب ${gid} وفيه ${linked} جهاز مرتبط`);

                if (!this.config.kick) {
                    outcome = 'report';
                } else {
                    const phone = `${d}@s.whatsapp.net`;
                    const lid = id.endsWith('@lid') ? id : null;
                    this.config.bans[d] = { phone, lid, at: now };
                    this.saveConfig(this.config);
                    try { await this.onBan(phone, lid || undefined); this.log(`تم تأبيد ${d} (جهاز مرتبط عند الدخول)`); }
                    catch (e) { this.log(`تعذر تأبيد ${d}: ${e.message}`); }

                    const ok = this.recentKicks.has(`${gid}|${pm.id}`)
                        ? true
                        : await this.kickOne(byGid.get(gid)?.actors || [], gid, pm);
                    if (ok) this.log(`طرد ${d} من ${gid} فور دخوله`);
                    outcome = ok ? 'kicked' : 'kick_failed';
                }
            }

            const result = { jid: id, digits: d, linked, outcome };
            entry.result = result;
            results.push(result);

            if (!opts.approved && this.config.announce && this.announce) {
                try { await this.announce(gid, sock, result); }
                catch (e) { this.log(`تعذر إرسال رسالة الدخول: ${e.message}`); }
            }
        }
        return this.config.announce ? results : [];
    }

    async enforce(byGid) {
        const now = this.now();
        const flagged = new Map();
        let kicks = 0;

        for (const [key, ts] of this.recentKicks) if (now - ts > KICK_MEMORY_MS) this.recentKicks.delete(key);

        for (const rec of byGid.values()) {
            for (const p of rec.meta.participants || []) {
                const d = phoneDigitsOf(p);
                if (!d || this.ownDigits.has(d)) continue;

                const c = this.deviceCache.get(d);
                if (!c || now - c.at > DEVICE_TTL_MS || c.linked < this.minLinked) continue;
                if (this.isExempt(p)) continue;

                const entry = flagged.get(d) || { linked: c.linked, admin: false, gids: new Set() };
                entry.gids.add(rec.gid);
                entry.admin = entry.admin || isAdminP(p);
                flagged.set(d, entry);

                // الطرد فقط: وضع الطرد مفعّل + مو مشرف + فيه بوت مشرف بالقروب + ما انطرد قبل
                if (!this.config.kick || isAdminP(p) || !rec.actors.length) continue;
                if (this.recentKicks.has(`${rec.gid}|${p.id}`) || kicks >= MAX_KICKS_PER_TICK) continue;

                kicks++;
                if (await this.kickOne(rec.actors, rec.gid, p)) {
                    this.log(`طرد ${d} من ${rec.gid} (أجهزة مرتبطة: ${c.linked})`);
                }
            }
        }

        this.flagged = flagged;
        return kicks;
    }

    async tick() {
        if (!this.config.enabled || this.running) return;
        if (this.now() < this.backoffUntil) return;

        this.running = true;
        try {
            const socks = (this.getSocks() || []).filter(s => s && s.user);
            if (!socks.length) return;

            const byGid = await this.loadGroups(socks);

            const unknownLids = [];
            for (const rec of byGid.values()) {
                for (const p of rec.meta.participants || []) {
                    if (!phoneDigitsOf(p) && String(p.id || '').endsWith('@lid')) unknownLids.push(p);
                }
            }
            if (unknownLids.length) await fillLidMappings(socks[0], unknownLids, 10);

            // نحذف نتايج الأرقام اللي ما عادت موجودة بأي قروب (طلعت أو انطردت)، عشان العداد يعكس الأعضاء الحاليين
            const current = new Set();
            for (const rec of byGid.values()) {
                for (const p of rec.meta.participants || []) {
                    const d = phoneDigitsOf(p);
                    if (d) current.add(d);
                }
            }
            if (current.size) {
                for (const d of [...this.deviceCache.keys()]) if (!current.has(d)) this.deviceCache.delete(d);
                for (const d of [...this.flagged.keys()]) if (!current.has(d)) this.flagged.delete(d);
            }

            // كل دورة تفحص كل الأرقام، دفعة بعد دفعة
            const pending = this.collectPending(byGid);
            for (let i = 0; i < pending.length; i += LOOKUPS_PER_TICK) {
                const batch = pending.slice(i, i + LOOKUPS_PER_TICK);
                try {
                    await this.lookupDevices(socks[0], batch);
                    batch.forEach(d => this.priority.delete(d));
                } catch (e) {
                    this.backoffUntil = this.now() + BACKOFF_MS;
                    this.log(`تعذر فحص ${batch.length} رقم: ${e.message} — الباقي في الدورة الجاية`);
                    break;
                }
                if (i + LOOKUPS_PER_TICK < pending.length) await sleep(SCAN_BATCH_GAP_MS);
            }

            await this.enforce(byGid);
        } catch (e) {
            this.log(`خطأ بالفحص: ${e.message}`);
        } finally {
            // ما نخليوش القروبات في الرام 3 ساعات
            this.groupCache.clear();
            this.sharedMeta.clear();
            this.running = false;
        }
    }

    // فحص شامل لكل أعضاء قروب: يرجع نظيف / مشبوه / مستثنى / بدون رقم ظاهر
    async scanGroup(sock, gid) {
        // أرقام البوت لازم تكون معروفة قبل الفحص، وإلا يظهر البوت نفسه كعضو نظيف
        ownDigitsOfSock(sock).forEach(d => this.ownDigits.add(d));
        const meta = await sock.groupMetadata(gid);
        const parts = meta?.participants || [];
        await fillLidMappings(sock, parts, 200);
        const out = { total: parts.length, clean: [], suspicious: [], exempt: 0, unknown: 0 };

        const byDigit = new Map();
        for (const p of parts) {
            const d = phoneDigitsOf(p);
            if (!d) { out.unknown++; continue; }
            if (this.ownDigits.has(d) || this.isExempt(p)) { out.exempt++; continue; }
            if (!byDigit.has(d)) byDigit.set(d, p);
        }

        const need = [...byDigit.keys()].filter(d => {
            const c = this.deviceCache.get(d);
            return !c || this.now() - c.at > DEVICE_TTL_MS;
        });
        for (let i = 0; i < need.length; i += LOOKUPS_PER_TICK) {
            await this.lookupDevices(sock, need.slice(i, i + LOOKUPS_PER_TICK));
            if (i + LOOKUPS_PER_TICK < need.length) await sleep(SCAN_BATCH_GAP_MS);
        }

        for (const [d, p] of byDigit) {
            const linked = this.deviceCache.get(d)?.linked || 0;
            const row = { digits: d, linked, admin: isAdminP(p) };
            (linked >= this.minLinked ? out.suspicious : out.clean).push(row);
        }
        out.suspicious.sort((a, b) => b.linked - a.linked);
        return out;
    }

    summary() {
        return {
            enabled: this.config.enabled,
            kick: this.config.kick,
            announce: !!this.config.announce,
            checked: this.deviceCache.size,
            whitelist: [...this.config.whitelist],
            flagged: [...this.flagged.entries()].map(([d, e]) => ({
                digits: d, linked: e.linked, admin: e.admin, groups: e.gids.size,
            })),
        };
    }
}

// ================= ربط مع البوت =================

let _detector = null;
let _started = false;

function loadConfig() {
    try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch (e) { return {}; }
}

function saveConfig(cfg) {
    try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
    } catch (e) { /* ما نكسر البوت بسبب ملف الإعدادات */ }
}

function writeLog(msg) {
    console.log(`[BOT-DETECTOR] ${msg}`);
    try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${msg}\n`);
    } catch (e) { /* تجاهل */ }
}

function getDetector() {
    if (_detector) return _detector;
    _detector = new BotDetector({
        // افتراضياً شغّال دايماً بوضع التقرير فقط (ما يطرد). إذا أطفيته بـ "ايقاف" يتذكر الإطفاء بعد الريستart
        config: Object.assign({ enabled: true, kick: false }, loadConfig()),
        saveConfig,
        log: writeLog,
        getSocks: () => {
            try { return require('../bot').getAllSocks() || []; } catch (e) { return []; }
        },
        isExemptIds: (ids) => {
            try {
                const db = require('../lib/db');
                return ids.some(id => db.isOwner(id) || db.isElite(id));
            } catch (e) {
                return true; // لو تعذر التحقق من الحماية، ما نطرد أحد
            }
        },
        announce: async (gid, sock, result) => {
            const { safeSend } = require('../lib/safeSend');
            const settings = require('../settings');
            await safeSend(sock, gid, { text: formatJoinBlock(result) + `\n\n— ${settings.botName}` });
        },
        onBan: async (phone, lid) => {
            const db = require('../lib/db');
            db.addPermanentBan(phone, lid);
        },
        onUnban: async (phone, lid) => {
            const db = require('../lib/db');
            db.removePermanentBan(phone);
            if (lid) db.removePermanentBan(lid);
        },
    });
    return _detector;
}

function startBotDetector() {
    if (_started) return;
    _started = true;
    const run = () => getDetector().tick().catch(e => writeLog(`خطأ بالمؤقت: ${e.message}`));
    setTimeout(run, FIRST_TICK_MS);
    setInterval(run, TICK_MS);
}

// يحوّل أي JID (منه LID) لرقم هاتف عبر بيانات القروب
async function resolveDigits(sock, chatId, jid) {
    if (!jid) return null;
    if (isPhoneJid(jid)) return digitsOf(jid);
    const meta = await sock.groupMetadata(chatId).catch(() => null);
    const hit = (meta?.participants || []).find(p => p.id === jid);
    return phoneDigitsOf(hit || { id: jid });
}

// نص نتيجة فحص الدخول — يُستخدم برسالة مستقلة، أو يُدمج برسالة قبول الدخول
function formatJoinBlock({ linked, outcome }) {
    const status = {
        clean: '🟢 نظيف — ما فيه أجهزة مرتبطة',
        report: '🟡 فيه أجهزة مرتبطة — وضع التقرير (ما انطرد)',
        kicked: '🔴 تم الطرد والتأبيد',
        kick_failed: '⚠️ تعذّر الطرد، راجعه يدوياً',
    }[outcome] || outcome;
    return [
        '🔍 *فحص الدخول*',
        `🧩 أجهزة مرتبطة: ${linked}`,
        `📌 النتيجة: ${status}`,
    ].join('\n');
}

// يقسم قائمة طويلة لرسايل صغيرة عشان واتساب ما يرفضها
function chunkLines(title, lines, size = 60) {
    if (!lines.length) return [`${title}\n—`];
    const out = [];
    for (let i = 0; i < lines.length; i += size) {
        const head = i === 0 ? `${title}\n` : `${title} (تابع)\n`;
        out.push(head + lines.slice(i, i + size).join('\n'));
    }
    return out;
}

function scanReportMessages(r) {
    const head = [
        '🔍 *فحص شامل للقروب*',
        `👥 الأعضاء: ${r.total}`,
        `🟢 نظيف: ${r.clean.length}`,
        `🟡 مشبوه: ${r.suspicious.length}`,
        `🛡️ مستثنى: ${r.exempt}`,
        `❔ بدون رقم ظاهر: ${r.unknown}`,
    ].join('\n');
    const susLines = r.suspicious.map(x => `• +${x.digits} — أجهزة: ${x.linked}${x.admin ? ' (مشرف)' : ''}`);
    const cleanLines = r.clean.map(x => `• +${x.digits}${x.admin ? ' (مشرف)' : ''}`);
    return [
        head,
        ...chunkLines('🟡 *المشبوهين*', susLines),
        ...chunkLines('🟢 *النظاف*', cleanLines),
    ];
}

function statusText(det) {
    const s = det.summary();
    const mode = !s.enabled ? '🔴 مطفي' : (s.kick ? '🚫 طرد وتأبيد تلقائي' : '👁️ تقرير فقط');
    return [
        '🤖 *كاشف البوتات*',
        `الحالة: ${s.enabled ? '🟢 شغّال' : '🔴 مطفي'}`,
        `الوضع: ${mode}`,
        `أرقام تم فحصها: ${s.checked}`,
        `أرقام مشبوهة الآن: ${s.flagged.length}`,
        `المستثنين: ${s.whitelist.length}`,
        `رسالة الدخول: ${s.announce ? '🟢 مفعّلة' : '⚪ مطفية'}`,
        '',
        '⚠️ واتساب ويب وديسكتوب كمان "أجهزة مرتبطة" — راجع القائمة قبل تفعيل الطرد.',
    ].join('\n');
}

function listText(det) {
    const s = det.summary();
    if (!s.enabled) return '🔴 كاشف البوتات مطفي.';
    if (!s.flagged.length) return '✅ ما فيه أرقام مشبوهة حالياً.';
    const rows = s.flagged.slice(0, 30).map(f =>
        `• +${f.digits} — أجهزة مرتبطة: ${f.linked} — قروبات: ${f.groups}${f.admin ? ' (مشرف)' : ''}`
    );
    const more = s.flagged.length > 30 ? `\n… و${s.flagged.length - 30} غيرهم` : '';
    return `🔎 *الأرقام المشبوهة (${s.flagged.length}):*\n\n${rows.join('\n')}${more}`;
}

// الفحص الشامل للقروب (يرسل النتيجة بعد ما ينتهي، والأمر ما يعلّق البوت)
async function runGroupScan(det, sock, chatId, message) {
    const { safeSend } = require('../lib/safeSend');
    if (!chatId.endsWith('@g.us')) {
        await safeSend(sock, chatId, { text: '⚠️ اكتب الأمر داخل القروب اللي تبي تفحصه.' }, { quoted: message });
        return;
    }
    await safeSend(sock, chatId, { text: '🔎 جاري فحص كل الأعضاء... هذا ياخذ شوي حسب عدد الأعضاء.' }, { quoted: message });
    det.scanGroup(sock, chatId)
        .then(async (r) => {
            for (const t of scanReportMessages(r)) await safeSend(sock, chatId, { text: t });
        })
        .catch(async (e) => {
            writeLog(`خطأ الفحص الشامل: ${e.message}`);
            await safeSend(sock, chatId, { text: `⚠️ تعذّر الفحص: ${e.message}` });
        });
}

// أمر مختصر: .فحص (للمؤسس والنخبة، داخل القروب)
async function handleScanCommand(sock, chatId, senderId, rawText, message, perms = {}) {
    if (String(rawText || '').trim() !== '.فحص') return false;
    const { safeSend } = require('../lib/safeSend');
    const allowed = (perms.isOwner && perms.isOwner(senderId)) || (perms.isElite && perms.isElite(senderId));
    if (!allowed) {
        await safeSend(sock, chatId, { text: '🔒 هذا الأمر للمؤسس والنخبة فقط.' }, { quoted: message });
        return true;
    }
    startBotDetector();
    await runGroupScan(getDetector(), sock, chatId, message);
    return true;
}

async function handleBotDetectorCommand(sock, chatId, senderId, rawText, message, perms = {}) {
    const text = String(rawText || '').trim();
    if (!text.startsWith(CMD)) return false;

    const { safeSend } = require('../lib/safeSend');
    const allowed = (perms.isOwner && perms.isOwner(senderId)) || (perms.isElite && perms.isElite(senderId));
    if (!allowed) {
        await safeSend(sock, chatId, { text: '🔒 هذا الأمر للمؤسس والنخبة فقط.' }, { quoted: message });
        return true;
    }

    startBotDetector();
    const det = getDetector();
    const [sub = '', ...restParts] = text.slice(CMD.length).trim().split(/\s+/);
    const rest = restParts.join(' ');
    let reply;

    if (sub === 'تشغيل') {
        det.setMode({ enabled: true, kick: false });
        reply = '✅ كاشف البوتات شغّال — وضع التقرير فقط، ما راح يطرد أحد.\nتشوف القائمة بـ *.كشف_البوتات قائمة*، وإذا تمام فعّل *.كشف_البوتات طرد*.';
    } else if (sub === 'طرد') {
        det.setMode({ enabled: true, kick: true });
        reply = '🚫 تم تفعيل الطرد والتأبيد التلقائي. المشرفين والمؤسس والنخبة والمستثنين محصّنين.';
    } else if (sub === 'ايقاف') {
        det.setMode({ enabled: false, kick: false });
        reply = '🔴 تم إيقاف كاشف البوتات.';
    } else if (sub === 'فحص') {
        await runGroupScan(det, sock, chatId, message);
        return true;
    } else if (sub === 'اعلان') {
        const on = rest.trim() === 'تشغيل';
        const off = rest.trim() === 'ايقاف';
        if (!on && !off) {
            reply = `⚠️ استخدم: *${CMD} اعلان تشغيل* أو *${CMD} اعلان ايقاف*`;
        } else {
            det.config = { ...det.config, announce: on };
            det.saveConfig(det.config);
            reply = on ? '📣 رسالة فحص الدخول مفعّلة — تنرسل بالقروب عند كل دخول.' : '🔕 رسالة فحص الدخول مطفية.';
        }
    } else if (sub === 'قائمة') {
        reply = listText(det);
    } else if (sub === 'تجاهل' || sub === 'الغاء_تجاهل') {
        const mentioned = message?.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0];
        const digits = mentioned
            ? await resolveDigits(sock, chatId, mentioned)
            : (rest.replace(/\D/g, '') || null);
        if (!digits) {
            reply = `⚠️ اكتب الرقم أو منشن الشخص.\nمثال: *${CMD} ${sub} 9665xxxxxxx*`;
        } else if (sub === 'تجاهل') {
            const { unbanned } = await det.addWhitelist(digits);
            reply = `✅ +${digits} صار مستثنى من الفحص.` + (unbanned ? '\n🔓 وفكيت التأبيد اللي سجله الكاشف.' : '');
        } else {
            reply = det.removeWhitelist(digits)
                ? `✅ +${digits} رجع للفحص.`
                : `⚠️ +${digits} مو موجود بقائمة المستثنين.`;
        }
    } else if (sub === 'المستثنين') {
        const list = det.summary().whitelist;
        reply = list.length ? `🛡️ *المستثنين (${list.length}):*\n\n${list.map(d => `• +${d}`).join('\n')}` : '📭 ما فيه مستثنين.';
    } else {
        reply = statusText(det);
    }

    await safeSend(sock, chatId, { text: reply }, { quoted: message });
    return true;
}

// يُستدعى عند دخول عضو. يرجع Promise بنتايج الفحص (تُدمج برسالة القبول إذا فيه قبول)
function handleJoinCheck(sock, chatId, participants, approved = false) {
    try {
        const det = getDetector();
        return det.checkJoiners(sock, chatId, participants, { approved })
            .catch(e => { writeLog(`خطأ فحص الداخل: ${e.message}`); return []; });
    } catch (e) {
        return Promise.resolve([]);
    }
}

function enqueueJoiners(participants) {
    try { getDetector().enqueue(participants); } catch (e) { /* تجاهل */ }
}

module.exports = {
    BotDetector,
    phoneDigitsOf,
    handleBotDetectorCommand,
    handleScanCommand,
    handleJoinCheck,
    formatJoinBlock,
    startBotDetector,
    enqueueJoiners,
    learnFromMessage,
    fillLidMappings,
    TICK_MS,
};
