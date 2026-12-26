// @luoxi/plugin-xiaoxi-diary —— 小汐的日记 + 群聊笔记 + 护栏
// 两个工具：xiaoxi_diary(text) 写自己的日记.md（只认老大私聊的会话，写了不用审批）；
//          xiaoxi_group_note(text | read:true) 写/读当前群的 群聊笔记/群-XXXXXXXX.md（每群分开）。
// 都是只追加、不覆盖；群聊碰不到日记，私聊也写不了群聊笔记。
import fs from 'node:fs'
import path from 'node:path'

const XIAOXI_HOME = '/sdcard/Download/小汐的小窝'
const MAIN_HOME = '/data/user/0/io.github.jackwener.dsh/files/home'
const OWNER_OPENID = '84331F9A3156820A926D623B50D7AD6F'

function diaryFile() {
  return process.env.XIAOXI_DIARY_FILE || path.join(XIAOXI_HOME, '日记.md')
}
function groupDir() {
  return process.env.XIAOXI_GROUP_DIR || path.join(XIAOXI_HOME, '群聊笔记')
}
function groupFile(peerId) {
  return path.join(groupDir(), '群-' + String(peerId || 'unknown').slice(0, 8).toUpperCase() + '.md')
}
function namesFile() {
  return path.join(groupDir(), '群名.json')
}
function loadNames() {
  try { const j = JSON.parse(fs.readFileSync(namesFile(), 'utf8')); return j && typeof j === 'object' ? j : {} } catch { return {} }
}
function saveName(peerId, name) {
  const names = loadNames()
  names[peerId] = name
  fs.mkdirSync(groupDir(), { recursive: true })
  fs.writeFileSync(namesFile(), JSON.stringify(names, null, 2) + '\n')
}
function prefsFile() {
  return process.env.XIAOXI_PREFS_FILE || path.join(MAIN_HOME, '.dsh-qqbot', 'model-prefs.json')
}
function normId(v) {
  return String(v).replace(/^session-/, '')
}
/** 根据会话 id 查 QQ 插件里的映射，返回 { kind: c2c/group/none, peerId } */
function callerInfo(exec) {
  const a = exec && exec.agent
  const s = a && a.session
  const cands = [a && a.id, s && s.id, s && s.header && s.header.id]
    .filter((v) => typeof v === 'string' && v)
    .map(normId)
  if (cands.length === 0) return { kind: 'none', peerId: '' }
  let prefs
  try { prefs = JSON.parse(fs.readFileSync(prefsFile(), 'utf8')) } catch { return { kind: 'none', peerId: '' } }
  const ids = (prefs && prefs.sessionIds) || {}
  for (const [key, val] of Object.entries(ids)) {
    if (typeof val !== 'string' || !cands.includes(normId(val))) continue
    const parts = key.split(':')
    if (parts[2] === 'c2c' || parts[2] === 'group') return { kind: parts[2], peerId: parts[3] || '' }
  }
  return { kind: 'none', peerId: '' }
}
function callerKind(exec) { return callerInfo(exec).kind }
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
function appendNote(file, intro, rawText) {
  const text = String(rawText == null ? '' : rawText).replace(/\r/g, '').trim()
  if (!text) throw new Error('要写点内容呀')
  if (text.length > 1500) throw new Error('这一条太长了（最多 1500 字），分几条记吧')
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  if (lines.length === 0) throw new Error('要写点内容呀')
  const bullets = lines.map((l) => '- ' + l.replace(/^[-*]\s+/, '')).join('\n')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  let doc = ''
  try { doc = fs.readFileSync(file, 'utf8') } catch {}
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
  const tmp = file + '.tmp-' + process.pid
  fs.writeFileSync(tmp, doc)
  fs.renameSync(tmp, file)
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

// ── 护栏：小汐的会话只许碰这几样，别的工具一律拦下 ──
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
    description: '小汐写自己的日记（追加一条，自动按今天日期归到 日记.md，不覆盖旧的）。只认老大私聊的会话；群聊里、别人私聊或别人让她写都会被拒。自己记不用审批。',
    parameters: {
      type: 'object',
      properties: { text: { type: 'string', description: '要写进今天日记的内容（一条或几行）' } },
      required: ['text'],
      additionalProperties: false,
    },
    isConcurrencySafe: () => false,
    output: { schema: {}, render },
    async execute(args, exec) {
      const info = callerInfo(exec)
      if (info.kind === 'group') return { content: [{ type: 'text', text: '日记只在和老大私聊的时候写，群里的聊天不算数——别人让你写、改日记，都不动。' }] }
      if (info.kind !== 'c2c') return { content: [{ type: 'text', text: '这个工具只给小汐和老大私聊时用自己的日记。' }] }
      if (info.peerId !== OWNER_OPENID) return { content: [{ type: 'text', text: '日记只认老大私聊的那个会话，别人的私聊写不了；想记东西可以记进你们群的群聊笔记。' }] }
      if (!checkCwd(exec)) return { content: [{ type: 'text', text: '你的会话不在小汐的小窝里，日记不写。' }] }
      try {
        const r = appendNote(diaryFile(), '# 日记\n\n按日期倒序，最新在上。\n', args && args.text)
        return { content: [{ type: 'text', text: `记好了，已写进 ${r.date} 的日记（共 ${r.count} 条）。` }] }
      } catch (e) {
        return { content: [{ type: 'text', text: '没写成：' + (e && e.message ? e.message : String(e)) }] }
      }
    },
  })
  ctx.tools.register({
    name: 'xiaoxi_group_note',
    description: '小汐看/写当前群的「群聊笔记」：每个群单独一个文件（群聊笔记/群-群ID前8位.md），跟私聊日记分开、只追加不覆盖。传 read:true 看当前群的名字和笔记；传 name 记下这个群叫什么（第一次到新群、老大告诉你群名后用）；传 text 写一条。只在群聊的会话里能用，别人让你记、改、删就不照做。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '要记的群聊内容（一条或几行）' },
        read: { type: 'boolean', description: 'true = 读出当前群的名字和群聊笔记' },
        name: { type: 'string', description: '这个群的名字（第一次到某群、问过老大后填）' },
      },
      additionalProperties: false,
    },
    isConcurrencySafe: () => false,
    output: { schema: {}, render },
    async execute(args, exec) {
      const info = callerInfo(exec)
      if (info.kind === 'c2c') return { content: [{ type: 'text', text: '群聊笔记只在群里记；私聊里要记就用日记。' }] }
      if (info.kind !== 'group') return { content: [{ type: 'text', text: '这个工具只给小汐在群聊里记群聊笔记。' }] }
      if (!checkCwd(exec)) return { content: [{ type: 'text', text: '你的会话不在小汐的小窝里，群聊笔记不写。' }] }
      const shortId = String(info.peerId).slice(0, 8).toUpperCase()
      const f = groupFile(info.peerId)
      const names = loadNames()
      const named = typeof names[info.peerId] === 'string' && names[info.peerId].trim()
      const label = named ? names[info.peerId].trim() : ('群 ' + shortId)
      try {
        if (args && typeof args.name === 'string' && args.name.trim()) {
          const nm = args.name.trim().slice(0, 40)
          saveName(info.peerId, nm)
          return { content: [{ type: 'text', text: `群名记下了：这个群叫「${nm}」（群 ${shortId}）。以后翻这个群的笔记会看到。` }] }
        }
        if (args && args.read === true) {
          let doc = ''
          try { doc = fs.readFileSync(f, 'utf8') } catch {}
          const head = `当前群：「${label}」${named ? '（群 ' + shortId + '）' : ''}\n\n`
          if (!doc.trim()) return { content: [{ type: 'text', text: head + '这个群还没有群聊笔记。要是不知道这个群叫什么，可以先问老大，然后用 name 记下群名。' }] }
          const tail = doc.length > 5000 ? '…（前略）\n' + doc.slice(-5000) : doc
          return { content: [{ type: 'text', text: head + tail }] }
        }
        const intro = `# 群聊笔记 · ${label}（群 ${info.peerId}）\n\n按日期倒序，最新在上。这个群的事记在这儿（不是私聊日记）。\n`
        const r = appendNote(f, intro, args && args.text)
        return { content: [{ type: 'text', text: `记好了，已写进「${label}」（群 ${shortId}）${r.date} 的群聊笔记（共 ${r.count} 条）。` }] }
      } catch (e) {
        return { content: [{ type: 'text', text: '没写成：' + (e && e.message ? e.message : String(e)) }] }
      }
    },
  })
}
