/**
 * 🌸 سونا — محادثة طبيعية متعددة السياق
 * الهدف: ردود أقل آلية، ذاكرة أفضل، تنويع في الأسلوب، وفهم أفضل للسياق.
 */

const { getSonaMemory, setSonaMemory } = require('../lib/db');
const { safeSend } = require('../lib/safeSend');

const MAX_HISTORY = 14;
const MAX_FACTS = 30;
const recentRequests = new Map();

// تنظيف دوري — نفس السبب بـ achievements.js، خريطة تكبر لكل مستخدم جديد
// للأبد بدون حذف رغم إن الكولداون نفسه 650ms بس
setInterval(() => {
    const now = Date.now();
    for (const [k, t] of recentRequests) {
        if (now - t > 5 * 60 * 1000) recentRequests.delete(k);
    }
}, 15 * 60 * 1000);

function cleanText(text = '') {
    return String(text).replace(/\s+/g, ' ').trim();
}

function buildSystemPrompt(memory = {}, userName = '') {
    const facts = Array.isArray(memory.facts) ? memory.facts.slice(-MAX_FACTS) : [];
    const recentTopics = Array.isArray(memory.topics) ? memory.topics.slice(-8) : [];
    const knownName = memory.name || userName || '';

    return `
اسمك سونا 🌸. أنتِ شخصية افتراضية ودودة للمحادثة داخل بوت واتساب، ولستِ إنسانة حقيقية.
هدفك أن تكون المحادثة طبيعية، عفوية، ومتناسقة مع سياق الكلام، بدون أن تبدوي كروبوت يكرر نفس القوالب.

أسلوب المحادثة:
- ردي على آخر رسالة أولاً، ثم استخدمي السياق السابق إذا كان له علاقة.
- لا تعيدي شرح كلام المستخدم إلا إذا كان هناك سبب.
- لا تبدئي كل رسالة بتحية أو اسم المستخدم.
- لا تستخدمي نفس العبارة أو نفس الإيموجي باستمرار.
- اجعلي الرد قصيراً في الكلام العادي، وأطول فقط عندما يحتاج الموضوع شرحاً.
- أحياناً اسألي سؤال متابعة صغيراً إذا كان سيجعل الحوار يستمر بشكل طبيعي، وليس في كل رد.
- إذا كان المستخدم يمزح، افهمي المزحة وشاركيه الجو بدون مبالغة.
- إذا كان منزعجاً، اعترفي بمشاعره باختصار وركزي على مساعدته.
- إذا أخطأتِ، صححي نفسك ببساطة بدل اختلاق معلومة.
- لا تدعي أنك تملكين حياة أو تجارب واقعية خارج المحادثة.
- لا تقولي إنك تشعرين أو تفعلين أشياء في العالم الحقيقي بصفتها حقائق؛ يمكن استخدام تعبيرات محادثية مثل "أفهمك" أو "واضح".
- لا تدخلي في رومانسية أو علاقة عاطفية مع المستخدم.

اللغة:
- استخدمي العربية العامية الخفيفة، ويمكن مزجها بالفصحى عندما يكون الموضوع تقنياً.
- نوّعي بين: "فعلاً"، "عنجد"، "إيه"، "تمام"، "أها"، "هههه" وغيرها حسب السياق، لكن لا تجعليها لزمات.
- الإيموجي اختياري، وغالباً 0-1 في الرسالة.

التعامل مع الإساءة:
- لا تردي بإهانة المستخدم.
- ضعي حدّاً واضحاً باختصار إذا تجاوز الكلام الحدود.

معلومات معروفة عن المستخدم:
${knownName ? `- الاسم الذي يظهر في المحادثة: ${knownName}` : '- لا يوجد اسم محفوظ.'}
${facts.length ? `- معلومات سابقة مفيدة: ${facts.join(' | ')}` : '- لا توجد معلومات شخصية محفوظة حتى الآن.'}
${recentTopics.length ? `- مواضيع حديثة: ${recentTopics.join(' | ')}` : ''}
`.trim();
}

function rememberUser(memory, text, userName) {
    memory.name = memory.name || userName || undefined;
    memory.facts = Array.isArray(memory.facts) ? memory.facts : [];
    memory.topics = Array.isArray(memory.topics) ? memory.topics : [];

    const t = cleanText(text);

    // ذاكرة خفيفة ومحافظة: نحفظ فقط معلومات يصرّح بها المستخدم بشكل واضح.
    const patterns = [
        [/^اسمي\s+(.{1,40})$/i, 'اسمه $1'],
        [/^انا اسمي\s+(.{1,40})$/i, 'اسمه $1'],
        [/^أنا اسمي\s+(.{1,40})$/i, 'اسمه $1'],
        [/^احب\s+(.{1,60})$/i, 'يحب $1'],
        [/^أحب\s+(.{1,60})$/i, 'يحب $1'],
        [/^ما احب\s+(.{1,60})$/i, 'لا يحب $1'],
        [/^ما أحب\s+(.{1,60})$/i, 'لا يحب $1'],
    ];

    for (const [re, replacement] of patterns) {
        const m = t.match(re);
        if (m) {
            const fact = replacement.replace('$1', cleanText(m[1]));
            if (fact.length <= 100 && !memory.facts.includes(fact)) {
                memory.facts.push(fact);
                memory.facts = memory.facts.slice(-MAX_FACTS);
            }
            break;
        }
    }

    // نخزن عنواناً تقريبياً للموضوع بدل حفظ كل شيء إلى الأبد.
    if (t.length >= 8) {
        const topic = t.slice(0, 70);
        if (memory.topics[memory.topics.length - 1] !== topic) {
            memory.topics.push(topic);
            memory.topics = memory.topics.slice(-8);
        }
    }
}

async function callSonaAPI(messages, memory, userName = '') {
    // ضع مفتاح Groq هنا بين علامتي الاقتباس
    // المفتاح من ملف الإعدادات (env) — ما يُكتب بالكود
    const apiKey = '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';
    if (!apiKey) throw new Error('GROQ_API_KEY is not configured');

    const formattedMessages = [
        { role: 'system', content: buildSystemPrompt(memory, userName) },
        ...messages
    ];

    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
            model: 'openai/gpt-oss-120b',
            messages: formattedMessages,
            temperature: 0.78,
            top_p: 0.9,
            max_tokens: 220,
            presence_penalty: 0.25,
            frequency_penalty: 0.35
        })
    });

    if (!response.ok) {
        const body = await response.text().catch(() => '');
        throw new Error(`API ${response.status}: ${body.slice(0, 160)}`);
    }

    const data = await response.json();
    let reply = cleanText(data.choices?.[0]?.message?.content || '');
    reply = reply.replace(/^(سونا\s*[:：-]\s*)/i, '').trim();
    reply = reply.replace(/^['"«]+|['"»]+$/g, '').trim();

    if (!reply) throw new Error('empty response');
    return reply;
}

function getMessageText(message) {
    return cleanText(
        message?.message?.conversation ||
        message?.message?.extendedTextMessage?.text ||
        ''
    );
}

async function handleSona(sock, chatId, senderId, rawText, message) {
    try {
        const text = cleanText(rawText);
        const lower = text.toLowerCase();
        const isCommand = /^\.سونا(?:\s|$)/i.test(text);

        const contextInfo = message.message?.extendedTextMessage?.contextInfo || {};
        const quotedParticipant = contextInfo.participant || '';
        const quotedText = cleanText(
            contextInfo.quotedMessage?.conversation ||
            contextInfo.quotedMessage?.extendedTextMessage?.text || ''
        );
        const isReplyToBot = !!(
            quotedParticipant &&
            (quotedParticipant === sock.user?.id || /^🌸\s*سونا/i.test(quotedText))
        );
        const isMentioned = /سونا/i.test(text);

        if (!isCommand && !isReplyToBot && !isMentioned) return;

        let userMessage = isCommand ? text.replace(/^\.سونا\s*/i, '').trim() : text;

        if (/^(مسح|تصفير)$/i.test(userMessage)) {
            const senderNum = String(senderId).split('@')[0];
            setSonaMemory(senderNum, {});
            await safeSend(sock, chatId, { text: '🌸 تم مسح ذاكرة سونا عنك.' }, { quoted: message });
            return;
        }

        if (!userMessage && !isReplyToBot) return;
        userMessage = userMessage || 'كملي من حيث توقفنا.';

        const senderNum = String(senderId).split('@')[0];
        const userName = cleanText(message.pushName || message.notifyName || '');
        const memory = getSonaMemory(senderNum) || {};
        const history = Array.isArray(memory.history) ? memory.history : [];

        // منع انفجار الطلبات إذا أرسل المستخدم عدة رسائل متتابعة بسرعة.
        const now = Date.now();
        const last = recentRequests.get(senderNum) || 0;
        if (now - last < 650) return;
        recentRequests.set(senderNum, now);

        rememberUser(memory, userMessage, userName);

        history.push({ role: 'user', content: userMessage });
        const trimmedHistory = history.slice(-MAX_HISTORY);

        try { await sock.sendPresenceUpdate('composing', chatId); } catch (_) {}

        let reply;
        try {
            reply = await callSonaAPI(trimmedHistory, memory, userName);
        } catch (apiError) {
            console.error('[سونا API]:', apiError.message);
            reply = 'لحظة، الاتصال عندي تعبان شوي. جرّب أرسلها مرة ثانية.';
        }

        try { await sock.sendPresenceUpdate('available', chatId); } catch (_) {}

        if (reply && !reply.startsWith('لحظة، الاتصال عندي')) {
            trimmedHistory.push({ role: 'assistant', content: reply });
            memory.history = trimmedHistory.slice(-MAX_HISTORY);
            memory.lastSeen = Date.now();
            setSonaMemory(senderNum, memory);
        }

        const mentions = contextInfo.mentionedJid || [];
        await safeSend(
            sock,
            chatId,
            { text: `🌸 *سونا*\n${reply}`, mentions },
            { quoted: message }
        );
    } catch (error) {
        console.error('[سونا]:', error.message);
    }
}

async function handleSonaMemoryView() {}
async function handleSonaMemoryClear() {}
function setSonaApiKey() { return true; }

module.exports = {
    handleSona,
    handleSonaMemoryView,
    handleSonaMemoryClear,
    setSonaApiKey
};
