/**
 * lib/greet.mjs —— 每日问候的「人味」
 * ============================================================================
 * 为什么要有它（2026-11-26，使用者原话：「打招呼太过呆板，要有自己的个性」）：
 *   原来那份问候提示词只有 5 条安全规矩（80 字以内 / 只打招呼 / 不提视频 / 不提问 / 发完回一行），
 *   没有任何人设、没有上下文、也没有变换 ⇒ 模型每天都挑那句最不容易出错的话：
 *   「早上好呀，今天也要元气满满哦」—— 像贺卡，像客服，唯独不像一个人在打字 ✗
 *
 * 这份文件的做法不是"再叮嘱它一遍要自然"，而是**替它把今天怎么开口先定下来**：
 *   ① 一天一副面孔：用（日期 + uid）当种子，从「开场路子」里挑一条、再挑一句底色，
 *      同一天稳定（重试也是同一个方案），换一天就换一副 —— 不必靠模型自己"发挥"；
 *   ② 给真上下文：星期几、季节/节气、距上次问候几天、上次的原话（开头和句式别撞）；
 *   ③ 用「像谁在打字」压住贺卡腔，并且**点名列出**那些套话 —— 出现一个就算不合格。
 *
 * 纯函数 + 两份小文件（`greet-history.json`），不联网、只碰插件自己的家目录。
 * ============================================================================
 */
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'

/* ── 种子随机：同一天同一个人恒定，换一天换一套 ───────────────────────────── */
export function seedOf(...parts) {
  let h = 2166136261
  const s = parts.map((x) => String(x)).join('|')
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}
function rngOf(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0
    let t = seed
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * 问候时间随机错开（分钟）：同一天恒定，换一天换一个偏移。
 * 为什么：每天 09:00:00 整准时来一条，是最明显的"机器痕迹"之一；
 * 真朋友不会掐着秒表说话。范围 0..maxMin，默认由配置给 35 分钟。
 */
export function jitterFor(day, maxMin) {
  const cap = Math.max(0, Math.min(Math.floor(Number(maxMin) || 0), 180))
  if (!cap) return 0
  return Math.floor(rngOf(seedOf('greet-jitter', String(day)))() * (cap + 1))
}

/* ── 时间 / 日期 / 节气 ───────────────────────────────────────────────────── */
const pad = (n) => String(n).padStart(2, '0')
const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

export function timeLabel(hour) {
  if (hour < 3) return '凌晨'
  if (hour < 5) return '后半夜'
  if (hour < 8) return '清早'
  if (hour < 11) return '上午'
  if (hour < 13) return '中午'
  if (hour < 17) return '下午'
  if (hour < 19) return '傍晚'
  if (hour < 23) return '晚上'
  return '深夜'
}

/** 24 节气（公历近似日）：只用来给"快到 X 了"这种模糊说法，**从不声称"今天就是"** */
const JIEQI = [
  ['小寒', 1, 6], ['大寒', 1, 20], ['立春', 2, 4], ['雨水', 2, 19],
  ['惊蛰', 3, 5], ['春分', 3, 20], ['清明', 4, 5], ['谷雨', 4, 20],
  ['立夏', 5, 5], ['小满', 5, 21], ['芒种', 6, 5], ['夏至', 6, 21],
  ['小暑', 7, 7], ['大暑', 7, 23], ['立秋', 8, 7], ['处暑', 8, 23],
  ['白露', 9, 7], ['秋分', 9, 23], ['寒露', 10, 8], ['霜降', 10, 23],
  ['立冬', 11, 7], ['小雪', 11, 22], ['大雪', 12, 7], ['冬至', 12, 22],
]

/** 「十一月下旬，快到小雪了」——给模型一个有时间感、又不至于说错话的锚点 */
export function seasonHint(now) {
  const m = now.getMonth() + 1
  const d = now.getDate()
  const ten = ['上旬', '中旬', '下旬'][d <= 10 ? 0 : d <= 20 ? 1 : 2]
  let hint = `${m} 月${ten}`
  const year = now.getFullYear()
  let best = null
  for (const [name, mo, day] of JIEQI) {
    const t = new Date(year, mo - 1, day)
    const diff = Math.round((t - new Date(year, now.getMonth(), now.getDate())) / 86400000)
    if (Math.abs(diff) <= 4 && (!best || Math.abs(diff) < Math.abs(best.diff))) best = { name, diff }
  }
  if (best) hint += best.diff > 0 ? `，快到${best.name}了` : `，${best.name}刚过`
  return hint
}

/* ── 今天的「开场路子」 ───────────────────────────────────────────────────── */
/* 对账号主人：熟人之间，话可以省；不嘘寒问暖，不汇报工作。
 * ⚠️ 全都只允许提「自己的小状态 / 时间 / 对方大概在干嘛」，
 *    **不许编**具体新闻、天气实况、对方身边发生的事 —— 那些一查就露馅。 */
const OWNER_MODES = [
  { id: 'terse', hint: '一句话就完，短到只有几个字（"早。""醒了？""还没睡？"），不解释、不铺垫、不加第二句。' },
  { id: 'self', hint: '说说你这会儿的状态：刚缓过来、眼睛有点酸、在发呆、饭还没吃……一件很小很平常的事，一句话带过。' },
  { id: 'guess', hint: '猜一句对方这会儿在干嘛（"这个点你大概还在睡""十点多了，该饿了吧"）。猜错也没关系，重点是像熟人随口一说。' },
  { id: 'thought', hint: '一个没结论的小念头，或者一点自嘲（跟作息、拖延、天变冷有关，别卖惨、别说教）。' },
  { id: 'recall', hint: '接着你们上次真说过的话问一句后续；实在没有可接的，就改成一句话就完。' },
  { id: 'mood', hint: '只报一句心情，不解释原因（"今天有点闷""还行，就是想说话"）。' },
  { id: 'gripe', hint: '吐槽一件特别普通的小事（冷、饿、雾、排队、开会），不带脏话，也别迁怒谁。' },
  { id: 'care', hint: '一句很轻的关心，要落到具体细节（"风大，别穿那件薄的"），不要"注意身体"那种空话。' },
  { id: 'wonder', hint: '抛一个没有答案的小问题（"你说人一到冬天怎么就想吃热的"），不用对方回答。' },
]

/* 对朋友：开口的理由要像"顺便"，不能像"任务"。 */
const FRIEND_MODES = [
  { id: 'terse', hint: '一句就完（"喂。""醒了没。"），不解释为什么来。' },
  { id: 'not-special', hint: '嘴上先说不是特意来找的（"不是特意找你，刚好想起"），后面跟半句实话。' },
  { id: 'care-hard', hint: '嘴硬式的关心（"冷就多穿点，感冒了别找我"），关心是真的，话说得别扭。' },
  { id: 'tease', hint: '轻轻损一句但留余地（"又打算熬到几点"），别刻薄，别骂人。' },
  { id: 'recall', hint: '接上次真说过的话问一句后续；没得接就换成一句就完。' },
]

/* ── 今天说话的「松紧」（是状态，不是人设标签）──────────────────────────────
 * 为什么不用「温柔 / 傲娇 / 高冷」这种标签（2026-11-26 使用者原话：
 * 「人格不再固定，比如我的不要固定为温柔；每种性格也别过度扁平化 ——
 *   真人是不会每一句都表现性格特点的」）：
 *   一旦给了标签，模型就会**每条都把它演满**；而真人发微信十句里有九句是平的。
 *   所以这里给的是「状态 + 权重」：一半以上的日子干脆是「没什么特别」，
 *   有性格的那些也只是渗一点出来。两个号（主人 / 朋友）各一套，互不套用。
 */
const VOICE_OWNER = [
  { id: 'plain', w: 30, line: '平常，没什么特别的情绪 —— 大多数日子就这样平平地说。' },
  { id: 'low', w: 10, line: '有点没劲，懒得解释。' },
  { id: 'chatty', w: 8, line: '话比平时多一点，愿意多说两句。' },
  { id: 'cool', w: 8, line: '有点冷，不想多聊；短到像在忙也行。' },
  { id: 'playful', w: 10, line: '想贫一句、损他一下，但别用力。' },
  { id: 'tired', w: 9, line: '累，脑子转得慢，句子更短。' },
  { id: 'soft', w: 6, line: '比平时软一点 —— 很少这样，所以别铺开。' },
  { id: 'serious', w: 6, line: '正经，像在说一件真事。' },
  { id: 'absent', w: 13, line: '心不在焉，话说一半、中途断了都正常。' },
]

const VOICE_FRIEND = [
  { id: 'plain', w: 26, line: '正常说话，不冷不热。' },
  { id: 'cool', w: 10, line: '有点敷衍、字少。' },
  { id: 'tsundere', w: 12, line: '嘴硬一点：嘴上嫌弃，其实在听。' },
  { id: 'playful', w: 12, line: '想开个玩笑、损一句。' },
  { id: 'tired', w: 8, line: '累，不想多打字。' },
  { id: 'serious', w: 6, line: '正经说事，收起玩笑。' },
  { id: 'chatty', w: 8, line: '今天话多一点，愿意扯两句。' },
  { id: 'absent', w: 10, line: '心不在焉，随嘴就回。' },
  { id: 'warm', w: 8, line: '难得有点软，但别腻。' },
]

/**
 * 今天对这个人说话的松紧。kind: 'owner' | 'friend'
 * 权重抽样（所以「平常」最常见），并且**避开昨天同一个状态**，免得连着两天一个腔调。
 */
export function voiceForDay(kind, day, uid) {
  const list = kind === 'friend' ? VOICE_FRIEND : VOICE_OWNER
  const idxAt = (d) => {
    const v = rngOf(seedOf('voice', d, uid))() * 100
    let acc = 0
    for (let i = 0; i < list.length; i++) { acc += list[i].w; if (v < acc) return i }
    return list.length - 1
  }
  const y = prevDay(day)
  let i = idxAt(day)
  if (y && list[i].id === list[idxAt(y)].id) i = (i + 1) % list.length
  return list[i]
}

/** 前一天的 YYYY-MM-DD（用来保证"不连着两天同一个路子"） */
function prevDay(day) {
  const d = new Date(String(day) + 'T12:00:00')
  if (Number.isNaN(d.getTime())) return ''
  d.setDate(d.getDate() - 1)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * 按「日期 + uid」挑一条开场路子，并且**避开昨天那条** ——
 * 真人不会连着两天用同一套说法；这一步比让模型"自己发挥"可靠得多。
 */
function modeForDay(list, day, uid) {
  const idxOf = (d) => Math.floor(rngOf(seedOf('mode', d, uid))() * list.length)
  const yesterday = prevDay(day)
  let i = idxOf(day)
  if (yesterday && i === idxOf(yesterday)) i = (i + 1) % list.length
  return list[i]
}

/* ── 问候历史（谁在哪天说过什么）───────────────────────────────────────────── */
export function greetHistoryPath(stateDir) { return join(stateDir, 'greet-history.json') }

export function readGreetHistory(stateDir) {
  try {
    const j = JSON.parse(readFileSync(greetHistoryPath(stateDir), 'utf8'))
    if (!j || typeof j !== 'object' || Array.isArray(j)) return {}
    const out = {}
    for (const [uid, rows] of Object.entries(j)) {
      if (!Array.isArray(rows)) continue
      out[uid] = rows
        .filter((r) => r && typeof r.text === 'string' && r.text.trim())
        .map((r) => ({ day: String(r.day || ''), text: String(r.text).trim().slice(0, 300) }))
        .slice(0, 12)
    }
    return out
  } catch { return {} }
}

/** 记下今天实际发出去的话（一人一条），每人的历史只留最近 12 条 */
export function rememberGreetings(stateDir, sent, day) {
  const d = String(day || '')
  const items = Object.entries(sent || {}).filter(([uid, text]) => Number(uid) > 0 && String(text || '').trim())
  if (!d || !items.length) return 0
  const all = readGreetHistory(stateDir)
  for (const [uid, text] of items) {
    const rows = (all[uid] || []).filter((r) => r.day !== d)
    all[uid] = [{ day: d, text: String(text).trim().slice(0, 300) }, ...rows].slice(0, 12)
  }
  const file = greetHistoryPath(stateDir)
  try {
    const tmp = file + '.tmp'
    writeFileSync(tmp, JSON.stringify(all, null, 2), 'utf8')
    renameSync(tmp, file)          // 先写临时再换名：半路断电也不会留下半截 JSON
    return items.length
  } catch { return 0 }
}

/**
 * 从那一轮的 stdout 里抠出「实际发出去的话」。
 * 约定是模型在最后写：`已发 <uid>：<原话>`（也容忍 `发送给 uid=…`、`1394727386：…`、
 * 前后带 ** 或引号）。抠不到就不记 —— 宁可没有历史，也不记脏数据。
 */
export function parseGreetEcho(text) {
  const out = {}
  const clean = (s) => String(s)
    .replace(/\*\*/g, '').replace(/^["“'「『]+|["”'」』]+$/g, '').trim()
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim().replace(/^[-*•·\s]+/, '')
    if (!line) continue
    let m = /^(?:已发(?:送)?|发送给|发给)[\s:：=]*(?:uid[\s:：=]*)?(\d{5,20})\s*[:：]\s*(.+)$/.exec(line)
    if (!m) m = /^(\d{5,20})\s*[:：]\s*(.+)$/.exec(line)
    if (!m) continue
    const uid = Number(m[1])
    const msg = clean(m[2])
    if (!(uid > 0) || !msg) continue
    if (/^<.*>$/.test(msg)) continue                  // 模型把占位符原样抄回来了
    if (/^(?:uid\s*)?\d{5,20}$/.test(msg)) continue   // 只有数字，不是话
    out[uid] = msg.slice(0, 300)
  }
  return out
}

/* ── 提示词 ──────────────────────────────────────────────────────────────── */
function personaBlock(persona) {
  const p = String(persona || '').trim().slice(0, 6000)
  if (p) return '（说话风格按这份人设来：\n' + p + '\n）\n'
  return '（默认：这个号背后是个普通人 —— 不是助手，也不是客服；有自己的事、自己的脾气，说话不端着。'
    + '"今天是什么状态"下面每个人那儿单独说，别拿一个固定腔调套所有天。）\n'
}

function historyLines(rows, uid) {
  const list = (rows || []).slice(0, 3)
  if (!list.length) return ''
  return list.map((r) => `  · ${String(r.day).slice(5)} 发给 uid ${uid}：「${String(r.text).slice(0, 60)}」`).join('\n')
}

function gapLine(rows, now = new Date()) {
  if (!Array.isArray(rows) || !rows.length) return ''
  const last = rows.find((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.day))
  if (!last) return ''
  const then = new Date(last.day + 'T12:00:00')
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - then) / 86400000)
  if (days >= 3) return `（距上次跟这个人说话已经 ${days} 天，可以顺带提一句"好久没动静"，但别用"好久不见"这种客套话。）\n`
  if (days === 1) return '（昨天刚说过话。）\n'
  return ''
}

/**
 * 拼一份「今天这个点、对这个人、用这个路子」的问候提示词。
 * @param {object} o
 * @param {Date} o.now
 * @param {number} o.owner        账号主人 uid（0 = 不知道）
 * @param {number[]} o.friends    要问候的朋友 uid
 * @param {string} [o.persona]    用户自己填的人设（设置页「关键词 / 人设」）
 * @param {object} [o.history]    readGreetHistory() 的结果
 */
export function buildGreetPrompt({ now = new Date(), owner = 0, friends = [], persona = '', history = {} } = {}) {
  const hour = now.getHours()
  const when = timeLabel(hour)
  const day = `${now.getFullYear()} 年 ${now.getMonth() + 1} 月 ${now.getDate()} 日，${WEEK[now.getDay()]}，`
    + `${pad(hour)}:${pad(now.getMinutes())}（${when}）`
  const dayKeyStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`

  const deepNight = hour >= 23 || hour < 6

  const people = []
  if (Number(owner) > 0) {
    const mode = modeForDay(OWNER_MODES, dayKeyStr, owner)
    people.push({
      uid: Number(owner),
      mode,
      voice: voiceForDay('owner', dayKeyStr, owner),
      head: `- uid ${owner} —— **账号主人本人**。你俩是熟人：可以省字、可以损、可以只回一句；不用铺垫，不用客气。`,
      extra: gapLine(history[String(owner)], now) + (historyLines(history[String(owner)], owner)
        ? `  这个人最近收到过的话（**开头和句式都别撞**）：\n${historyLines(history[String(owner)], owner)}\n` : ''),
    })
  }
  for (const u of friends) {
    const uid = Number(u)
    if (!(uid > 0) || uid === Number(owner)) continue
    const mode = modeForDay(FRIEND_MODES, dayKeyStr, uid)
    people.push({
      uid,
      mode,
      voice: voiceForDay('friend', dayKeyStr, uid),
      head: `- uid ${uid} —— **他的朋友**，你俩认识挺久，不用客气，也不用刻意热络。`,
      extra: gapLine(history[String(uid)], now) + (historyLines(history[String(uid)], uid)
        ? `  这个人最近收到过的话（**开头和句式都别撞**）：\n${historyLines(history[String(uid)], uid)}\n` : ''),
    })
  }

  const lines = []
  lines.push(personaBlock(persona))
  lines.push(`你就是这个 B 站账号背后的人，不是一个在完成任务的助手。现在是 ${day}，${seasonHint(now)}。`)
  if (deepNight) lines.push('都这个点了，别热闹、别长篇，一句就够；也别劝人早睡（他要是睡了就看不到这条了）。')
  lines.push('')
  lines.push('要发给谁（一人一条，不要合并成一条，也不要漏人）：')
  for (const p of people) {
    lines.push(p.head)
    lines.push(`  今天这条的路子（括号里的例句是示范，别照抄）：${p.mode.hint}`)
    lines.push(`  今天说话的松紧：${p.voice.line}`)
    if (p.extra) lines.push(p.extra.replace(/\n$/, ''))
  }
  lines.push('')
  lines.push('两个人今天收到的不该是同一个腔调，但**谁都别把"那个状态"演满** ——')
  lines.push('真人发微信，十句里九句是平的；性格只在选词的松紧、多打或少打半句里漏一点。')
  lines.push('一条消息最多露一处，露多了就不是人，是在扮演角色。')
  lines.push('')
  lines.push('写成什么样才算个活人（这几条是硬的，破一条就不合格）：')
  lines.push('1. 像微信里随手发的一句。短：一般 15～60 字；允许短到「早。」这种；同一个人别每天都一样长、一样句式。')
  lines.push('2. 只说一件事，别把「打招呼 + 关心 + 提问 + 感慨」全塞进一条。')
  lines.push('3. 不用 emoji 也行，最多一个；不用 markdown、不加粗、不分点、不写括号旁白。')
  lines.push('4. 下面这些一律不许出现：元气满满、新的一天、美好的一天、记得吃早饭、注意身体、注意保暖、')
  lines.push('   小心感冒、愿你、希望今天的你、加油哦、要开心、照顾好自己、今天也要、有什么需要随时找我、')
  lines.push('   我一直在、替你、为你。—— 也没有"哈哈"开头的假热情。')
  lines.push('5. 别报自己是谁，别说"我在"，别解释你为什么来消息。')
  lines.push('6. 可以问一句，但别问必须回答的问题；也可以整条都不问。')
  lines.push('7. 不许编具体的新闻、天气实况、对方身边发生的事。能用的只有：时间、星期、季节、你们真说过的话。')
  lines.push('8. 别把"今天的松紧"原样写进消息（"有点累""心不在焉"这种词都不行）—— 让语气带出来就够了。')
  lines.push('9. 只说这个钟点成立的话：九点别催人吃午饭，半夜别问"起了没"；写不准就用模糊的说法。')
  lines.push('10. 两个人之间别撞词、别撞句式：他们收到的是同一个人的两条消息，能看出是复制粘贴就失败了。')
  lines.push('11. 别为了显得有性格，就每句都带「哼 / 嘛 / 啦 / 诶」或者把话说得别扭；平时怎么说话就怎么写，剩下的交给选词。')
  lines.push('')
  lines.push('发的时候：用 bili_send_message，一人一条。')
  lines.push('发完单独输出下面这几行（原样抄你实际发出去的文字，一人一行，别的什么都别写）：')
  for (const p of people) lines.push(`已发 ${p.uid}：<发给 ${p.uid} 的那句话>`)
  return lines.join('\n')
}
