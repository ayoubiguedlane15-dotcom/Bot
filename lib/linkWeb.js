const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { spawn } = require('child_process');

const KEY_FILE = path.join(__dirname, '..', 'data', 'webkey.txt');
const PASS_FILE = path.join(__dirname, '..', 'data', 'adminpass.txt');
// كلمة المرور: 1) متغير البيئة ADMIN_PASSWORD 2) ملف محفوظ (ينولد عشوائي أول مرة ويتطبع في الكونسول)
function _loadAdminPass() {
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
  try { const p = fs.readFileSync(PASS_FILE, 'utf8').trim(); if (p) return p; } catch (e) {}
  const p = crypto.randomBytes(12).toString('base64url');
  try { fs.mkdirSync(path.dirname(PASS_FILE), { recursive: true }); fs.writeFileSync(PASS_FILE, p); } catch (e) {}
  process.stdout.write(`🔐 تم إنشاء كلمة مرور الإدارة وحفظها في data/adminpass.txt (أو حطها في ADMIN_PASSWORD)\n`);
  return p;
}
const ADMIN_PASS = _loadAdminPass();
let _key = null, _base = null;

function _newKey() {
  const k = crypto.randomBytes(16).toString('hex'); // 128 بت عشوائية: ما يتكررش
  fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
  fs.writeFileSync(KEY_FILE, k);
  return (_key = k);
}
function getKey() {
  if (_key) return _key;
  try { const k = fs.readFileSync(KEY_FILE, 'utf8').trim(); if (k) return (_key = k); } catch (e) {}
  return _newKey();
}

// نفق Cloudflare المجاني: يعطي رابط HTTPS فعلي يتفتح بالضغط في واتساب.
// يحتاج برنامج cloudflared على السيرفر. إذا ما هو موجود، يرجع البوت للعنوان العادي.
let _tunnelWanted = false;
let _pendingTunnel = false;   // ما نعرض الرابط إلا بعد ما نتأكد إنه يشتغل
let _lastTunnelUrl = null;
const CF_DIR = path.join(__dirname, '..', 'data', 'bin');
const CF_PATH = path.join(CF_DIR, 'cloudflared');

// يجيب cloudflared: 1) متغير البيئة 2) موجود على النظام 3) محفوظ عندنا 4) يحمّله من موقع Cloudflare الرسمي
async function _ensureCloudflared() {
  if (process.env.CLOUDFLARED_BIN) return process.env.CLOUDFLARED_BIN;
  const onPath = await new Promise(res => require('child_process').execFile('cloudflared', ['--version'], { timeout: 5000 }, (err) => res(!err)));
  if (onPath) return 'cloudflared';
  if (fs.existsSync(CF_PATH)) return CF_PATH;
  const arch = process.arch === 'arm64' ? 'arm64' : process.arch === 'x64' ? 'amd64' : null;
  if (process.platform !== 'linux' || !arch) return null;
  const url = process.env.CLOUDFLARED_URL || `https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${arch}`;
  process.stdout.write('⬇️ نحمّل cloudflared (مرة وحدة)...\n');
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error('تعذر التحميل: ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1000000) throw new Error('الملف المحمّل صغير مو متوقع');
  fs.mkdirSync(CF_DIR, { recursive: true });
  fs.writeFileSync(CF_PATH, buf, { mode: 0o755 });
  try { fs.chmodSync(CF_PATH, 0o755); } catch (e) {}
  return CF_PATH;
}

// يتأكد إن الرابط فعلاً يرد (الأسماء الجديدة تحتاج ثواني لتنتشر). أي رد من السيرفر = شغال.
async function _waitUntilReachable(url, timeoutMs = 90000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      await fetch(url + '/', { redirect: 'manual', signal: AbortSignal.timeout(8000) });
      return true;
    } catch (e) {
      await new Promise(r => setTimeout(r, 3000));
    }
  }
  return false;
}

async function _onTunnelUrl(url) {
  if (url === _lastTunnelUrl) return;
  _lastTunnelUrl = url;
  process.stdout.write(`⏳ النفق جاهز، نتأكد إن الرابط يرد: ${url}\n`);
  const ok = await _waitUntilReachable(url);
  if (url !== _lastTunnelUrl) return; // تغيّر الرابط أثناء الانتظار
  if (ok) {
    _base = url;
    _pendingTunnel = false;
    process.stdout.write(`\n🔗 رابط الربط (HTTPS): ${getLink()}\n\n`);
  } else {
    process.stdout.write('⚠️ الرابط ما رد خلال 90 ثانية، نستخدم العنوان العادي.\n');
    _pendingTunnel = false;
  }
}

function _startTunnel(port) {
  if (process.env.NO_TUNNEL) return;
  _pendingTunnel = true;
  _ensureCloudflared().then((bin) => {
    if (!bin) {
      _pendingTunnel = false;
      process.stdout.write('ℹ️ cloudflared غير متوفر لهذا النظام، يستخدم العنوان العادي.\n');
      return;
    }
    _tunnelWanted = true;
    const launch = () => {
      if (!_tunnelWanted) return;
      let proc;
      try {
        proc = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (e) { _tunnelWanted = false; _pendingTunnel = false; return; }
      const scan = (d) => {
        const m = String(d).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
        if (m) _onTunnelUrl(m[0]);
      };
      proc.stdout.on('data', scan);
      proc.stderr.on('data', scan);
      proc.on('error', (e) => {
        _tunnelWanted = false;
        _pendingTunnel = false;
        process.stdout.write(`ℹ️ cloudflared ما اشتغل (${e.code || e.message})، يستخدم العنوان العادي.\n`);
      });
      proc.on('exit', () => {
        // الرابط القديم وقف، ما نعرض أي رابط لين يجي الجديد
        _pendingTunnel = _tunnelWanted;
        _lastTunnelUrl = null;
        if (_tunnelWanted) { process.stdout.write('⚠️ النفق وقف، نعيد تشغيله...\n'); setTimeout(launch, 5000); }
      });
    };
    launch();
  }).catch((e) => {
    _pendingTunnel = false;
    process.stdout.write(`ℹ️ ما قدرنا نجيب cloudflared (${e.message})، يستخدم العنوان العادي.\n`);
  });
}

// إذا النفق لسا ما جهز، يرجع null (الزر يقول "صفحة الربط تشعل، عاود بعد شوية")
function getLink() { return (_base && !_pendingTunnel) ? `${_base}/?key=${getKey()}` : null; }
function resetLink() { _newKey(); return getLink(); }

const _sha = s => crypto.createHash('sha256').update(String(s)).digest();
const _fails = new Map(); // ip → [أوقات المحاولات الخاطئة]
function _checkPass(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').pop().trim();
  const recent = (_fails.get(ip) || []).filter(t => Date.now() - t < 10 * 60 * 1000);
  if (recent.length >= 5) return 'محاولات بزاف، استنى 10 دقايق.';
  let pass = '';
  try { pass = decodeURIComponent(req.headers['x-admin-pass'] || ''); } catch (e) {}
  if (crypto.timingSafeEqual(_sha(pass), _sha(ADMIN_PASS))) return null;
  _fails.set(ip, [...recent, Date.now()]);
  return 'الباسورد غلط.';
}

const _esc = t => String(t || '').replace(/[&<>"`$\\]/g, c => `&#${c.charCodeAt(0)};`);
const { botName, botOwner } = require('../settings');

const PAGE = `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>تنصيب ${_esc(botName)}</title>
<style>
:root{color-scheme:dark}*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;font-family:system-ui;color:#c9bc97;background:radial-gradient(circle at top,#2b2110,#08070a 65%) fixed}
main{width:100%;max-width:420px;background:#141318;border:1px solid #5c4c26;border-radius:28px;padding:32px 24px;text-align:center}
.crown{font-size:64px;line-height:1}h1{color:#e6c673;margin:12px 0 6px;font-size:28px}
input:not([type=checkbox]),button{width:100%;border-radius:16px;padding:16px;margin:8px 0;font:inherit;font-size:18px}
input:not([type=checkbox]){background:#0e0d11;border:1px solid #4d4022;color:#eee;text-align:center}
label{display:flex;gap:8px;text-align:right;line-height:1.8;font-size:14px;margin:8px 0}
input[type=checkbox]{width:20px;height:20px;flex:none;accent-color:#d4b056}
button{border:0;cursor:pointer;font-weight:bold;color:#17130a;background:linear-gradient(135deg,#f2d88c,#b89033)}
button:disabled{opacity:.45}
.ghost,.card button{background:none;border:1px solid #5c4c26;color:#e6c673}
#code{font-size:34px;letter-spacing:3px;direction:ltr;color:#f2d88c;margin:8px 0}
.card{border:1px solid #4d4022;border-radius:16px;padding:12px;margin:10px 0}.num{direction:ltr;font-size:18px;color:#eee}
</style>
<main><div class="crown">👑</div>
<h1>تنصيب <bdi>${_esc(botName)}</bdi></h1>
<div>صاحب البوت: <bdi>${_esc(botOwner)}</bdi></div>
<p></p>
<input id="n" inputmode="numeric" dir="ltr" placeholder="2135XXXXXXXX">
<label><input type="checkbox" id="ok"><span>هذا رقمي، وأعرف إن الربط يعطي البوت وصول لواتسابي (رسائلي وقروباتي) ويشتغل بقروباتي. أقدر ألغيه من «الأجهزة المرتبطة»، وصاحب البوت يقدر يفكه.</span></label>
<button id="b" disabled>اطلب كود الربط</button>
<p id="code"></p>
<p>اكتب رقمك مع رمز الدولة بدون +<br>ثم في واتساب: الأجهزة المرتبطة ← ربط جهاز ← الربط برقم الهاتف</p>
<button id="adm" class="ghost">⚙️ إدارة</button>
<div id="login" hidden><input id="pw" type="password" placeholder="الباسورد"><button id="go">دخول</button></div>
<p id="msg"></p><div id="panel"></div><div id="logs"></div></main>
<script>
const q=location.search;let pass='';
ok.onchange=()=>{b.disabled=!ok.checked};
b.onclick=async()=>{b.disabled=true;code.textContent='...';
try{const r=await(await fetch('api/link'+q,{method:'POST',body:n.value})).json();code.textContent=r.code||r.error}
catch(e){code.textContent='فشل الاتصال'}b.disabled=!ok.checked};
adm.onclick=()=>{login.hidden=!login.hidden;if(login.hidden){pass='';panel.replaceChildren();msg.textContent=''}};
go.onclick=()=>{pass=pw.value;pw.value='';msg.textContent='';load()};
async function api(action,number){
const r=await fetch('api/admin/'+action+q,{method:'POST',headers:{'x-admin-pass':encodeURIComponent(pass)},body:number||''});return r.json()}
function el(tag,text,cls){const x=document.createElement(tag);x.textContent=text;if(cls)x.className=cls;return x}
function btn(text,ask,action,number){const x=el('button',text);x.onclick=async()=>{
if(!x.dataset.sure){x.dataset.sure=1;x.textContent=ask;return}
x.disabled=true;try{const r=await api(action,number);msg.textContent=r.error||r.ok}catch(e){msg.textContent='فشل الاتصال'}load()};return x}
async function load(){if(!pass)return;
try{const r=await api('list');if(r.error){msg.textContent=r.error;pass='';panel.replaceChildren();return}
login.hidden=true;
if(!logs.dataset.init){logs.dataset.init=1;const lb=el('button','📜 سجل العمليات (آخر 7 أيام)','ghost');lb.onclick=loadLog;logs.append(lb)}
if(panel.querySelector('[data-sure]'))return;
panel.replaceChildren(el('h3','الأرقام ('+r.numbers.length+')'),...r.numbers.map(x=>{const c=el('div','','card');
c.append(el('div',x.number,'num'),el('div',(x.role)+' — '+(x.live?'🟢 متصل':'🟠 غير متصل')),btn('فك الربط','متأكد؟ اضغط مرة ثانية','unlink',x.number));
return c}))}
catch(e){}}
const logs=document.getElementById('logs');
function renderLog(r){let box=document.getElementById('logbox');if(!box){box=el('div','');box.id='logbox';logs.append(box)}
box.replaceChildren();if(r.error){box.textContent=r.error;return}
if(!r.entries||!r.entries.length){box.textContent='ما فيه أحداث آخر 7 أيام';return}
r.entries.forEach(e=>{const d=new Date(e.t).toLocaleString('ar-SA',{timeZone:'Asia/Riyadh'});box.append(el('div',d+' — '+e.text,'card'))})}
async function loadLog(){if(!pass){msg.textContent='سجّل دخول الإدارة أول';return}
try{renderLog(await api('log'))}catch(e){msg.textContent='فشل الاتصال'}}
setInterval(load,5000);
</script></html>`;

function start({ link, list, unlink, setPrimary, getLog }) {
  const port = Number(process.env.SERVER_PORT || process.env.PORT || 3000);
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const send = (status, body, type = 'application/json') => {
      res.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    if (u.searchParams.get('key') !== getKey()) return send(403, { error: 'الرابط غير صحيح' });
    if (req.method === 'GET' && u.pathname === '/') return send(200, PAGE, 'text/html');
    if (req.method !== 'POST') return send(404, { error: 'not found' });
    let body = '';
    req.on('data', d => { body += d; if (body.length > 100) req.destroy(); });
    req.on('end', async () => {
      const number = body.replace(/\D/g, '');
      try {
        if (u.pathname === '/api/link') {
          if (number.length < 10 || number.length > 15) return send(200, { error: 'رقم غير صحيح' });
          return send(200, { code: await link(number) });
        }
        if (u.pathname.startsWith('/api/admin/')) {
          const bad = _checkPass(req);
          if (bad) return send(200, { error: bad });
          if (u.pathname === '/api/admin/list') return send(200, { numbers: list() });
          if (u.pathname === '/api/admin/log') return send(200, { entries: getLog ? getLog() : [] });
          if (u.pathname === '/api/admin/unlink') return send(200, { ok: await unlink(number) });
        }
        send(404, { error: 'not found' });
      } catch (e) { send(200, { error: e.message }); }
    });
  });
  server.on('error', e => process.stdout.write('❌ صفحة الربط ما خدمتش: ' + e.message + '\n'));
  server.listen(port, '0.0.0.0', async () => {
    // ترتيب الأولوية: 1) WEB_URL (متغير بيئة) 2) settings.webUrl 3) اكتشاف تلقائي باسم مضيف يتبنى من الـ IP
    let base = process.env.WEB_URL || require('../settings').webUrl;
    let source = base ? 'ثابت' : '';
    if (!base) {
      let ip = process.env.SERVER_IP;
      // عنوان داخلي (10.x / 172.16-31.x / 192.168.x / 127.x) ما ينفتح من برا
      if (!ip || /^(0\.|10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) {
        try { ip = (await (await fetch('https://api.ipify.org')).text()).trim(); } catch (e) { ip = 'IP-السيرفر'; }
      }
      // واتساب ما يحوّل الـ IP لرابط يُضغط، بس يحوّل اسم مضيف فيه نقطة (مثل x.sslip.io)
      // sslip.io مجاني وبدون تسجيل: يحوّل الاسم تلقائياً للـ IP، فالاسم يتغير مع الـ IP بدون ما تسوي شي
      const host = /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) ? `${ip.replace(/\./g, '-')}.sslip.io` : ip;
      base = `http://${host}:${port}`;
      source = 'مكتشف تلقائياً';
    }
    if (!/^https?:\/\//.test(base)) base = 'http://' + base;
    _base = base.replace(/\/$/, '');
    process.stdout.write(`\n🔗 رابط الربط (${source}): ${_base}/?key=${getKey()}\n`);
    if (source !== 'ثابت') {
      // نحاول نفتح نفق HTTPS مجاني، لو نجح الرابط يصير HTTPS ويتفتح بالضغط في واتساب
      _startTunnel(port);
      process.stdout.write('ℹ️ العنوان مكتشف تلقائياً، وإذا تغيّر الـ IP يتغير الرابط. للعنوان الثابت حط دومين في settings.js → webUrl.\n');
    }
    if (_base.startsWith('http://')) {
      process.stdout.write('⚠️ الرابط بدون HTTPS، ويمكن واتساب ما يفتحه بالضغط. الأفضل دومين مع HTTPS.\n');
    }
    process.stdout.write('\n');
  });
  return server;
}
module.exports = { start, getLink, resetLink };
