const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');

const KEY_FILE = path.join(__dirname, '..', 'data', 'webkey.txt');
const ADMIN_PASS = process.env.ADMIN_PASSWORD || 'Gun202020';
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
function getLink() { return _base ? `${_base}/?key=${getKey()}` : null; }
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

const PAGE = `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>ربط البوت</title>
<style>:root{color-scheme:light dark}body{font-family:system-ui;max-width:420px;margin:auto;padding:16px}
input,button{box-sizing:border-box;width:100%;padding:12px;margin:6px 0;font-size:18px}
#code{font-size:32px;text-align:center;letter-spacing:3px;direction:ltr}
.card{border:1px solid #8886;border-radius:10px;padding:10px;margin:10px 0}.num{direction:ltr;text-align:right;font-size:18px}</style>
<h2>اربط رقمك</h2>
<ol><li>اكتب رقمك مع رمز الدولة، مثال 213555123456</li>
<li>في واتساب: الأجهزة المرتبطة ← ربط جهاز ← الربط برقم الهاتف</li>
<li>دخل الرمز اللي يطلعلك</li></ol>
<input id="n" inputmode="numeric" placeholder="اكتب رقمك"><button id="b">طلع الرمز</button>
<p id="code"></p>
<hr><button id="adm">⚙️ إدارة</button>
<div id="login" hidden><input id="pw" type="password" placeholder="الباسورد"><button id="go">دخول</button></div>
<p id="msg"></p><div id="panel"></div>
<script>
const q=location.search;let pass='';
b.onclick=async()=>{b.disabled=true;code.textContent='...';
try{const r=await(await fetch('api/link'+q,{method:'POST',body:n.value})).json();code.textContent=r.code||r.error}
catch(e){code.textContent='فشل الاتصال'}b.disabled=false};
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
if(panel.querySelector('[data-sure]'))return;
panel.replaceChildren(el('h3','الأرقام ('+r.numbers.length+')'),...r.numbers.map(x=>{const c=el('div','','card');
c.append(el('div',x.number,'num'),el('div',(x.role)+' — '+(x.live?'🟢 متصل':'🟠 غير متصل')),btn('فك الربط','متأكد؟ اضغط مرة ثانية','unlink',x.number));
if(x.role!=='أساسي'&&x.live)c.append(btn('خليه الأساسي','متأكد؟ البوت يعاود يشعل','primary',x.number));return c}))}
catch(e){}}
setInterval(load,5000);
</script></html>`;

function start({ link, list, unlink, setPrimary }) {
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
          if (u.pathname === '/api/admin/unlink') return send(200, { ok: await unlink(number) });
          if (u.pathname === '/api/admin/primary') return send(200, { ok: await setPrimary(number) });
        }
        send(404, { error: 'not found' });
      } catch (e) { send(200, { error: e.message }); }
    });
  });
  server.on('error', e => process.stdout.write('❌ صفحة الربط ما خدمتش: ' + e.message + '\n'));
  server.listen(port, '0.0.0.0', async () => {
    let base = process.env.WEB_URL || require('../settings').webUrl;
    if (!base) {
      let ip = process.env.SERVER_IP;
      // عنوان داخلي (10.x / 172.16-31.x / 192.168.x / 127.x) ما ينفتح من برا
      if (!ip || /^(0\.|10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) {
        try { ip = (await (await fetch('https://api.ipify.org')).text()).trim(); } catch (e) { ip = 'IP-السيرفر'; }
      }
      base = `http://${ip}:${port}`;
      process.stdout.write('⚠️ إذا الرابط ما تفتحش، حط العنوان العام في settings.js → webUrl\n');
    }
    if (!/^https?:\/\//.test(base)) base = 'http://' + base;
    _base = base.replace(/\/$/, '');
    process.stdout.write(`\n🔗 رابط الربط: ${getLink()}\n\n`);
  });
  return server;
}
module.exports = { start, getLink, resetLink };
