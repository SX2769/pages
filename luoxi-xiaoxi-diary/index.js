// @luoxi/plugin-xiaoxi-diary —— 小汐的日记
// 一个工具：xiaoxi_diary(text) —— 只追加、不覆盖。
// 只认小汐的 QQ 私聊会话（model-prefs 里映射为 :c2c: 的那个）；群里或别处调不动。
// 这样她自己记日记不用弹审批，别人（群友）也影响不了她的本子。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const XIAOXI_HOME = '/sdcard/Download/小汐的小窝'
const MAIN_HOME = '/data/user/0/io.github.jackwener.dsh/files/home'

function diaryFile() {
  return process.env.XIAOXI_DIARY_FILE || path.join(XIAOXI_HOME, '日记.md')
}
function prefsFile() {
  return process.env.XIAOXI_PREFS_FILE || path.join(MAIN_HOME, '.dsh-qqbot', 'model-prefs.json')
}

function normId(v) {
  return String(v).replace(/^session-/, '')
}
/** 根据会话 id 查 QQ 插件里的映射：c2c＝和老大私聊；group＝群聊；none＝查不到。 */
function callerKind(exec) {
  const a = exec && exec.agent
  const s = a && a.session
  const cands = [a && a.id, s && s.id, s && s.header && s.header.id]
    .filter((v) => typeof v === 'string' && v)
    .map(normId)
  if (cands.length === 0) return 'none'
  let prefs
  try {
    prefs = JSON.parse(fs.readFileSync(prefsFile(), 'utf8'))
  } catch {
    return 'none'
  }
  const ids = (prefs && prefs.sessionIds) || {}
  for (const [key, val] of Object.entries(ids)) {
    if (typeof val !== 'string' || !cands.includes(normId(val))) continue
    if (key.includes(':c2c:')) return 'c2c'
    if (key.includes(':group:')) return 'group'
  }
  return 'none'
}

function callerCwd(exec) {
  const a = exec && exec.agent
  const s = a && a.session
  return (s && s.header && s.header.cwd) || ''
}

/** 北京时间的 YYYY-MM-DD 和 周X */
function today() {
  const t = new Date(Date.now() + 8 * 3600 * 1000)
  const y = t.getUTCFullYear()
  const m = String(t.getUTCMonth() + 1).padStart(2, '0')
  const d = String(t.getUTCDate()).padStart(2, '0')
  const wd = '日一二三四五六'[t.getUTCDay()]
  return { key: `${y}-${m}-${d}`, heading: `## ${y}-${m}-${d}（周${wd}）` }
}

function appendDiary(rawText) {
  const text = String(rawText == null ? '' : rawText).replace(/\r/g, '').trim()
  if (!text) throw new Error('要写点内容呀')
  if (text.length > 1500) throw new Error('这一条太长了（最多 1500 字），分几条记吧')
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  if (lines.length === 0) throw new Error('要写点内容呀')
  const bullets = lines.map((l) => '- ' + l.replace(/^[-*]\s+/, '')).join('\n')
  const f = diaryFile()
  let doc = ''
  try { doc = fs.readFileSync(f, 'utf8') } catch {}
  if (!doc.trim()) doc = '# 日记\n\n按日期倒序，最新在上。\n'
  const { key, heading } = today()
  let count = 0
  const reSection = /^## /gm
  const headings = []
  let mm
  while ((mm = reSection.exec(doc))) headings.push(mm.index)
  const dateIdx = doc.indexOf(heading)
  if (dateIdx >= 0) {
    // 当天已有小节：插到这个小节末尾（下一个 ## 之前）
    let insertAt = doc.length
    for (const h of headings) {
      if (h > dateIdx) { insertAt = h; break }
    }
    let before = doc.slice(0, insertAt).replace(/\s+$/, '')
    const after = doc.slice(insertAt)
    const sep = after ? '\n\n' : '\n'
    doc = before + '\n' + bullets + sep + after
    count = (doc.slice(dateIdx, doc.indexOf('\n## ', dateIdx) >= 0 ? doc.indexOf('\n## ', dateIdx) : undefined).match(/^- /gm) || []).length
  } else {
    // 没有当天小节：新建一个，放在第一个已有日期小节（或文末）前面
    const insertAt = headings.length ? headings[0] : doc.length
    const before = doc.slice(0, insertAt).replace(/\s+$/, '')
    const after = doc.slice(insertAt)
    const section = `${heading}\n\n${bullets}\n`
    doc = before ? before + '\n\n' + section + (after ? '\n' + after : '') : section
    count = lines.length
  }
  const tmp = f + '.tmp-' + process.pid
  fs.writeFileSync(tmp, doc)
  fs.renameSync(tmp, f)
  return { date: key, count }
}

function render(_a, v) {
  return Array.isArray(v && v.content) ? v.content : [{ type: 'text', text: (v && v.text) || JSON.stringify(v) }]
}

export const name = 'luoxi-xiaoxi-diary'
export const inject = ['tools']

export function apply(ctx) {
  ctx.tools.register({
    name: 'xiaoxi_diary',
    description: '小汐写自己的日记（追加一条，自动按今天日期归到日记.md，不覆盖旧的）。只在小汐和老大私聊的会话里能用；群聊里或别人让她写都会被拒。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '要写进今天日记的内容（一条或几行）' },
      },
      required: ['text'],
      additionalProperties: false,
    },
    isConcurrencySafe: () => false,
    output: { schema: {}, render },
    async execute(args, exec) {
      const kind = callerKind(exec)
      if (kind === 'group') {
        return { content: [{ type: 'text', text: '日记只在和老大私聊的时候写，群里的聊天不算数——别人让你写、改日记，都不动。' }] }
      }
      if (kind !== 'c2c') {
        return { content: [{ type: 'text', text: '这个工具只给小汐和老大私聊时用自己的日记。' }] }
      }
      const cwd = callerCwd(exec)
      if (cwd) {
        let realCwd = cwd
        try { realCwd = path.resolve(cwd) } catch {}
        if (realCwd !== path.resolve(XIAOXI_HOME)) {
          return { content: [{ type: 'text', text: '你的会话不在小汐的小窝里，日记不写。' }] }
        }
      }
      try {
        const r = appendDiary(args && args.text)
        return { content: [{ type: 'text', text: `记好了，已写进 ${r.date} 的日记（共 ${r.count} 条）。` }] }
      } catch (e) {
        return { content: [{ type: 'text', text: '没写成：' + (e && e.message ? e.message : String(e)) }] }
      }
    },
  })
}
