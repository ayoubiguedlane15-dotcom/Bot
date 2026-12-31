const fs = require('fs')
const { atomicWriteFile } = require('./atomicWrite')
const STORE_FILE = './baileys_store.json'

// Config: keep last 50 messages per chat (للتعامل مع دفعات كبيرة مثل 20 جهة)
let MAX_MESSAGES = 50

// Try to read config from settings
try {
    const settings = require('../settings.js')
    if (settings.maxStoreMessages && typeof settings.maxStoreMessages === 'number') {
        MAX_MESSAGES = settings.maxStoreMessages
    }
} catch (e) {
    // Use default if settings not available
}

const store = {
    messages: {},
    contacts: {},
    chats: {},

    readFromFile(filePath = STORE_FILE) {
        try {
            if (fs.existsSync(filePath)) {
                const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'))
                // ملاحظة: تعمّدنا عدم تحميل contacts/chats من الملف القديم —
                // كانت تتراكم بلا حدود (وصلت لآلاف الإدخالات) وغير مستخدمة
                // بأي منطق بالبوت، فسبّبت بطء تدريجي بسبب كتابة ملف متضخم كل 30 ثانية.
                this.contacts = {}
                this.chats = {}
                this.messages = data.messages || {}
                
                // Clean up any existing data to match new format
                this.cleanupData()
            }
        } catch (e) {
            console.warn('Failed to read store file:', e.message)
        }
    },

    writeToFile(filePath = STORE_FILE) {
        try {
            // نخزن الرسائل فقط — contacts/chats غير مستخدمة بمنطق البوت
            const data = JSON.stringify({
                messages: this.messages
            })
            // كتابة غير متزامنة وآمنة (atomic) - ما توقف البوت أثناء الحفظ
            // ولا تتلف الملف لو انقطعت العملية بالمنتصف
            atomicWriteFile(filePath, data, (e) => {
                if (e) console.warn('Failed to write store file:', e.message)
            })
        } catch (e) {
            console.warn('Failed to write store file:', e.message)
        }
    },

    cleanupData() {
        // Convert old format messages to new format if needed
        if (this.messages) {
            Object.keys(this.messages).forEach(jid => {
                if (typeof this.messages[jid] === 'object' && !Array.isArray(this.messages[jid])) {
                    // Old format - convert to new format
                    const messages = Object.values(this.messages[jid])
                    this.messages[jid] = messages.slice(-MAX_MESSAGES)
                }
            })
        }
    },

    bind(ev) {
        ev.on('messages.upsert', ({ messages }) => {
            messages.forEach(msg => {
                if (!msg.key?.remoteJid) return
                const jid = msg.key.remoteJid
                this.messages[jid] = this.messages[jid] || []

                // نفس الرسالة توصل من كل رقم مربوط: نخزنها مرة وحدة
                if (msg.key.id && this.messages[jid].some(m => m.key.id === msg.key.id && m.message)) return

                // push new message
                this.messages[jid].push(msg)

                // trim old ones
                if (this.messages[jid].length > MAX_MESSAGES) {
                    this.messages[jid] = this.messages[jid].slice(-MAX_MESSAGES)
                }
            })
        })

        ev.on('contacts.update', (contacts) => {
            // ملاحظة: ما نخزن جهات الاتصال — ما تُستخدم بأي مكان بالبوت،
            // وكانت تتراكم للأبد (وصلت 6000+ إدخال) وتسبب بطء تدريجي
            // بسبب إعادة كتابة الملف كامل كل 30 ثانية بحجم متزايد بلا نهاية.
        })

        ev.on('chats.set', (chats) => {
            // نفس السبب — غير مستخدمة بمنطق البوت، ما نخزنها
        })
    },

    async loadMessage(jid, id) {
        return this.messages[jid]?.find(m => m.key.id === id) || null
    },

    // Get store statistics
    getStats() {
        let totalMessages = 0
        let totalContacts = Object.keys(this.contacts).length
        let totalChats = Object.keys(this.chats).length
        
        Object.values(this.messages).forEach(chatMessages => {
            if (Array.isArray(chatMessages)) {
                totalMessages += chatMessages.length
            }
        })
        
        return {
            messages: totalMessages,
            contacts: totalContacts,
            chats: totalChats,
            maxMessagesPerChat: MAX_MESSAGES
        }
    }
}

module.exports = store
