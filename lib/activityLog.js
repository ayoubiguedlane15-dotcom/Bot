/**
 * 📜 سجل العمليات (بدل مركز العمليات في القروب)
 * يحفظ كل حدث (وقت + نص) ويعرض آخر 7 أيام في لوحة الإدارة.
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'activityLog.json');
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ITEMS = 5000;
let _cache = null;

function _load() {
    if (_cache) return _cache;
    try {
        const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
        _cache = Array.isArray(d) ? d : [];
    } catch (e) { _cache = []; }
    return _cache;
}

function _save() {
    try {
        fs.mkdirSync(path.dirname(FILE), { recursive: true });
        fs.writeFileSync(FILE, JSON.stringify(_cache));
    } catch (e) { /* ignore */ }
}

function record(text) {
    const arr = _load();
    const clean = String(text || '').replace(/\*/g, '');
    arr.push({ t: Date.now(), text: clean });
    const cutoff = Date.now() - KEEP_MS;
    _cache = arr.filter(x => x.t >= cutoff).slice(-MAX_ITEMS);
    _save();
}

function list(days = 7) {
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    return _load().filter(x => x.t >= cutoff).sort((a, b) => b.t - a.t);
}

module.exports = { record, list };
