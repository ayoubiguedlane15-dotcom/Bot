/**
 * 📊 سجل الفعاليات التراكمي (كل الألعاب):
 *  - كل مشارك (رسائله أثناء الفعالية) ينحسب "شارك" لكل جولة
 *  - كل فوز ينحسب "فاز"
 *  - بعد كل جولة ينرسل جدول الفائزين لين ما توقف
 */
const tallies = {}; // chatId -> { rounds, current:Set, players:{jid:{played,wins}} }
let _sender = null;

function setSender(fn) { _sender = fn; }
function _get(chatId) {
    return tallies[chatId] || (tallies[chatId] = { rounds: 0, current: new Set(), players: {} });
}
function _p(t, jid) { return t.players[jid] || (t.players[jid] = { played: 0, wins: 0 }); }

// يُستدعى لكل رسالة من مشارك أثناء فعالية نشطة
function noteParticipant(chatId, jid) {
    if (!chatId || !jid) return;
    _get(chatId).current.add(jid);
}

// يُستدعى عند نهاية كل جولة (فوز لاعب)
// الفعاليات اللي عندها سجل خاص (القنبلة، ديث نوت، تحدي، اكس او): ما تدخل هالسجل
const EXCLUDED_TYPES = new Set(['bomb']);

function onRoundEnd(chatId, winner, type) {
    if (!chatId) return;
    const t = _get(chatId);
    if (type && EXCLUDED_TYPES.has(type)) { t.current.clear(); return; }
    if (winner) t.current.add(winner);
    for (const jid of t.current) _p(t, jid).played++;
    if (winner) _p(t, winner).wins++;
    t.current.clear();
    t.rounds++;
}

function _name(jid) {
    try {
        const u = require('./shopDb').getUser(jid);
        if (u && u.nickname) return u.nickname;
    } catch (e) { /* ignore */ }
    return jid.split('@')[0];
}

function text(chatId) {
    const t = _get(chatId);
    const rows = Object.entries(t.players).sort((a, b) => b[1].wins - a[1].wins || b[1].played - a[1].played);
    const lines = rows.map(([jid, r]) => `• ${_name(jid)} — شارك *${r.played}* | فاز *${r.wins}*`);
    return {
        text: `📊 *قائمة الفائزين — بعد الجولة ${t.rounds}*\n\n${lines.length ? lines.join('\n') : 'ما فيه مشاركين بعد'}`,
    };
}

function hasTally(chatId) { return !!(tallies[chatId] && tallies[chatId].rounds > 0); }

// إنهاء الفعالية: يرسل القائمة النهائية ويصفّر السجل
function finish(chatId) {
    if (!hasTally(chatId)) { delete tallies[chatId]; return; }
    const txt = text(chatId);
    const final = { text: '🏁 *انتهت الفعالية — القائمة النهائية*\n' + txt.text.split('\n').slice(2).join('\n') };
    delete tallies[chatId];
    if (_sender) setImmediate(() => { try { _sender(chatId, final); } catch (e) { /* ignore */ } });
}

function reset(chatId) { delete tallies[chatId]; }

module.exports = { setSender, noteParticipant, onRoundEnd, text, reset, hasTally, finish };
