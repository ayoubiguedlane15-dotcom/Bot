/**
 * 🚫 طرد المؤبد من كل القروبات عبر كل الأرقام (الجلسات) المتصلة
 *
 * المشكلة قبل: التأبيد كان يطرد فقط من القروبات اللي يشوفها الرقم اللي سجّل التأبيد،
 * وباقي الأرقام ما تتحرك لين المؤبد يرسل رسالة أو يدخل قروب جديد.
 * الحل: كل رقم متصل يفحص قروباته، وكل قروب نحاول نطرد فيه بالرقم المشرف أولاً،
 * وإذا رقم فشل (مو مشرف) ننتقل لرقم ثاني بنفس القروب. قروب فيه أكثر من رقم ما يتكرر فيه الطرد.
 */
const { normalizeJid, jidMatches } = require('./db');

const isAdminP = (p) => !!p && (p.admin === 'admin' || p.admin === 'superadmin');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/**
 *  socks:   كل السوكتات المتصلة
 *  targets: كل صيغ الشخص (هاتف + LID)
 *  kick(sock, groupId, jid): ترجع true/false (robustKick)
 */
async function sweepBannedAcrossSessions({ socks, targets, kick, verifyDelayMs = 1000 }) {
    const wanted = (targets || []).filter(Boolean).map(normalizeJid);
    if (!wanted.length || !socks || !socks.length) return { kicked: 0, groups: [] };
    const isTarget = (id) => wanted.some(t => jidMatches(id, t));

    // 1) كل رقم يعدّد قروباته ويحدد وين المؤبد موجود (وهل الرقم مشرف هناك)
    const perGroup = new Map(); // gid → [{ sock, pid, isAdmin }]
    await Promise.all(socks.map(async (sock) => {
        let groups;
        try { groups = await sock.groupFetchAllParticipating(); }
        catch (e) { console.error('[BAN SWEEP] تعذر جلب قروبات رقم:', e.message); return; }
        const me = normalizeJid(sock.user?.id || '');
        const myLid = sock.user?.lid ? normalizeJid(sock.user.lid) : null;
        for (const [gid, meta] of Object.entries(groups || {})) {
            const parts = meta.participants || [];
            const hit = parts.find(p => isTarget(p.id));
            if (!hit) continue;
            const mine = parts.find(p => jidMatches(p.id, me) || (myLid && jidMatches(p.id, myLid)));
            if (!perGroup.has(gid)) perGroup.set(gid, []);
            perGroup.get(gid).push({ sock, pid: hit.id, isAdmin: isAdminP(mine) });
        }
    }));

    // 2) لكل قروب: الرقم المشرف أولاً، ونوقف عند أول نجاح
    const results = await Promise.allSettled([...perGroup.entries()].map(async ([gid, entries]) => {
        entries.sort((a, b) => Number(b.isAdmin) - Number(a.isAdmin));
        for (const e of entries) {
            let ok = await kick(e.sock, gid, e.pid);
            if (!ok) continue;
            await sleep(verifyDelayMs);
            const meta = await e.sock.groupMetadata(gid).catch(() => null);
            if (meta?.participants?.some(p => isTarget(p.id))) {
                console.log(`[BAN SWEEP] لم يُطرد من ${gid} — محاولة ثانية`);
                ok = await kick(e.sock, gid, e.pid);
                if (!ok) continue;
            }
            return gid;
        }
        return null;
    }));
    const groups = results.filter(r => r.status === 'fulfilled' && r.value).map(r => r.value);
    console.log(`[BAN SWEEP] ${wanted.join(', ')} — مطلوب ${perGroup.size} قروب، انطرد من ${groups.length} عبر ${socks.length} رقم`);
    return { kicked: groups.length, groups, found: perGroup.size };
}

module.exports = { sweepBannedAcrossSessions };
