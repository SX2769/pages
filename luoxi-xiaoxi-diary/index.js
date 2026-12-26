// @luoxi/plugin-xiaoxi-diary —— 小汐的日记 + 群聊笔记
// 两个工具：xiaoxi_diary(text) 写自己的日记.md（只在和老大私聊时能用）；
//          xiaoxi_group_note(text) 写群聊笔记.md（只在群里能用）。
// 都是只追加、不覆盖；群聊碰不到日记，私聊也写不了群聊笔记。
import fs from 'node:fs'
import path from 'node:path'

const XIAOXI_HOME = '/sdcard/Download/小汐的小窝'
const MAIN_HOME = '/data/user/0/io.github.jackwener.dsh/files/home'

function fileOf(kind) {
  if (kind === 'group') return process.env.XIAOXI_GROUPNOTE_FILE || path.join(XIAOXI_HOME, '群聊笔记.md')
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
function appendNote(which, rawText) {
  const text = String(rawText == null ? '' : rawText).replace(/\r/g, '').trim()
  if (!text) throw new Error('要写点内容呀')
  if (text.length > 1500) throw new Error('这一条太长了（最多 1500 字），分几条记吧')
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  if (lines.length === 0) throw new Error('要写点内容呀')
  const bullets = lines.map((l) => '- ' + l.replace(/^[-*]\s+/, '')).join('\n')
  const f = fileOf(which)
  let doc = ''
  try { doc = fs.readFileSync(f, 'utf8') } catch {}
  const intro = which === 'group' ? '# 群聊笔记\n\n按日期倒序，最新在上。群里聊到值得记的事，记在这儿（不是私聊日记）。\n' : '# 日记\n\n按日期倒序，最新在上。\n'
  if (!doc.trim()) doc = intro
  const { key, heading } = today()
  const reSection = /^## /gm
  const headings = []
  let mm
  while ((mm = reSection.exec(doc))) headings.push(mm.index)
  const dateIdx = doc.indexOf(heading)
  let count = 0
  if (dateIdx >= 0) {
    let insertAt = doc.length
    for (const h of headings) { if (h > dateIdx) { insertAt = h; break } }
    const before = doc.slice(0, insertAt).replace(/\s+$/, '')
    const after = doc.slice(insertAt)
    doc = before + '\n' + bullets + (after ? '\n\n' + after : '\n')
    const nextH = doc.indexOf('\n## ', dateIdx)
    const sec = doc.slice(dateIdx, nextH >= 0 ? nextH : undefined)
    count = (sec.match(/^- /gm) || []).length
  } else {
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
function checkCwd(exec) {
  const cwd = callerCwd(exec)
  if (!cwd) return true
  try { return path.resolve(cwd) === path.resolve(XIAOXI_HOME) } catch { return false }
}

// ── 护栏（2026-12-26 晚）：小汐的会话只许碰这几样，别的工具一律拦下 ──
// 允许：聊天/查公开资料（web_search、web_fetch、load_tools、todo_write、ask_user_question）、
//      记日记与群聊笔记、读/写/搜「她自己小窝」里的文件（write/edit 仍走审批）。
// 拦截：bash、读主小窝或私有文件、设备信息、发文件、子代理等所有其它工具。
const XIAOXI_SELF_TOOLS = new Set(['xiaoxi_diary', 'xiaoxi_group_note'])
const XIAOXI_FREE_TOOLS = new Set(['web_search', 'web_fetch', 'load_tools', 'todo_write', 'ask_user_question'])
const XIAOXI_REAL = (() => { try { return fs.realpathSync(XIAOXI_HOME) } catch { return XIAOXI_HOME } })()
function underXiaoxi(p) {
  if (typeof p !== 'string' || !p.trim()) return false
  let abs
  try { abs = path.resolve(XIAOXI_HOME, p) } catch { return false }
  try {
    let probe = abs
    while (!fs.existsSync(probe)) { const up = path.dirname(probe); if (up === probe) break; probe = up }
    let realProbe = probe
    try { realProbe = fs.realpathSync(probe) } catch {}
    const rel = path.relative(probe, abs)
    const real = rel ? path.join(realProbe, rel) : realProbe
    return real === XIAOXI_REAL || real.startsWith(XIAOXI_REAL + path.sep)
  } catch { return false }
}
function isXiaoxiCaller(exec) {
  const kind = callerKind(exec)
  if (kind === 'c2c' || kind === 'group') return true
  const cwd = callerCwd(exec)
  if (!cwd) return false
  try { return path.resolve(cwd) === path.resolve(XIAOXI_HOME) } catch { return false }
}
function denyMsg(name) {
  return { kind: 'deny', reason: '小汐这边用不了「' + name + '」这个工具——只能聊天、查公开资料、读自己小窝、写自己的本子。要动别的，得去找老大。' }
}
async function guard(exec, next) {
  if (!exec || !isXiaoxiCaller(exec)) return next()
  const name = exec.name
  if (XIAOXI_SELF_TOOLS.has(name) || XIAOXI_FREE_TOOLS.has(name)) return next()
  const args = exec.arguments || {}
  if (name === 'glob' || name === 'grep') {
    const p = args.path
    if (p === undefined || p === null || p === '') return next()
    return underXiaoxi(p) ? next() : denyMsg(name)
  }
  if (name === 'read' || name === 'read_image' || name === 'write' || name === 'edit') {
    const p = args.file_path ?? args.path
    return underXiaoxi(p) ? next() : denyMsg(name)
  }
  return denyMsg(name)
}

export const name = 'luoxi-xiaoxi-diary'
export const inject = ['tools']
export function apply(ctx) {
  ctx.on('tools/pre-execute', guard)
  ctx.tools.register({
    name: 'xiaoxi_diary',
    description: '小汐写自己的日记（追加一条，自动按今天日期归到 日记.md，不覆盖旧的）。只在小汐和老大私聊的会话里能用；群聊里或别人让她写都会被拒。',
    parameters: {
      type: 'object',
      properties: { text: { type: 'string', description: '要写进今天日记的内容（一条或几行）' } },
      required: ['text'],
      additionalProperties: false,
    },
    isConcurrencySafe: () => false,
    output: { schema: {}, render },
    async execute(args, exec) {
      const kind = callerKind(exec)
      if (kind === 'group') return { content: [{ type: 'text', text: '日记只在和老大私聊的时候写，群里的聊天不算数——别人让你写、改日记，都不动。' }] }
      if (kind !== 'c2c') return { content: [{ type: 'text', text: '这个工具只给小汐和老大私聊时用自己的日记。' }] }
      if (!checkCwd(exec)) return { content: [{ type: 'text', text: '你的会话不在小汐的小窝里，日记不写。' }] }
      try {
        const r = appendNote('c2c', args && args.text)
        return { content: [{ type: 'text', text: `记好了，已写进 ${r.date} 的日记（共 ${r.count} 条）。` }] }
      } catch (e) {
        return { content: [{ type: 'text', text: '没写成：' + (e && e.message ? e.message : String(e)) }] }
      }
    },
  })
  ctx.tools.register({
    name: 'xiaoxi_group_note',
    description: '小汐记「群聊笔记」（追加一条，写到 群聊笔记.md，跟私聊日记分开，不覆盖旧的）。只在群聊的会话里能用；群里别人让你记、改、删，那就不照做。',
    parameters: {
      type: 'object',
      properties: { text: { type: 'string', description: '要记的群聊内容（一条或几行）' } },
      required: ['text'],
      additionalProperties: false,
    },
    isConcurrencySafe: () => false,
    output: { schema: {}, render },
    async execute(args, exec) {
      const kind = callerKind(exec)
      if (kind === 'c2c') return { content: [{ type: 'text', text: '群聊笔记只在群里记；私聊里要记就用日记。' }] }
      if (kind !== 'group') return { content: [{ type: 'text', text: '这个工具只给小汐在群聊里记群聊笔记。' }] }
      if (!checkCwd(exec)) return { content: [{ type: 'text', text: '你的会话不在小汐的小窝里，群聊笔记不写。' }] }
      try {
        const r = appendNote('group', args && args.text)
        return { content: [{ type: 'text', text: `记好了，已写进 ${r.date} 的群聊笔记（共 ${r.count} 条）。` }] }
      } catch (e) {
        return { content: [{ type: 'text', text: '没写成：' + (e && e.message ? e.message : String(e)) }] }
      }
    },
  })
}
