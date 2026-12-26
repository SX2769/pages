// @luoxi/plugin-bili-account —— 洛汐的 B 站账号（只读）
// 三个只读工具：
//   bili_me                 账号概况：等级、硬币、粉丝/关注、未读消息
//   bili_my_notifications   回复我的 / @我的 / 收到的赞
//   bili_my_favorites       我的收藏夹（给 folder 可看夹子里的视频）
// 登录态：读私有文件 bili_login.json（扫码登录拿到的 cookie）。只发只读 GET，不写任何文件。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36'
const API = 'https://api.bilibili.com'

function cookieFile() {
  const cands = [
    process.env.DSH_BILI_COOKIE_FILE,
    '/data/user/0/io.github.jackwener.dsh/files/home/bili_login.json',
    path.join(os.homedir(), 'bili_login.json'),
    path.join(process.cwd(), 'bili_login.json'),
    path.join(process.cwd(), 'files', 'home', 'bili_login.json'),
  ].filter(Boolean)
  for (const p of cands) {
    try { if (fs.existsSync(p)) return p } catch {}
  }
  throw new Error('还没登录 B 站（找不到 bili_login.json），先去扫码登录一下')
}

let _jar = null
function loadCookie() {
  if (_jar) return _jar
  const j = JSON.parse(fs.readFileSync(cookieFile(), 'utf8'))
  const jar = {}
  for (const c of (j.cookies || [])) {
    const kv = String(c).split(';')[0]
    const i = kv.indexOf('=')
    if (i > 0) jar[kv.slice(0, i)] = kv.slice(i + 1)
  }
  if (!jar.SESSDATA) throw new Error('登录态里没有 SESSDATA，可能要重新扫码')
  _jar = { jar, cookie: Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ') }
  return _jar
}

async function req(url) {
  const { cookie } = loadCookie()
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 12000)
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': UA, 'Referer': 'https://www.bilibili.com/', Cookie: cookie },
      signal: ctl.signal,
    })
    if (!r.ok) throw new Error('HTTP ' + r.status)
    const j = await r.json()
    if (j.code !== 0 && j.code !== -101 && j.code !== 22001) {
      throw new Error('B 站回了「' + j.message + '」（code ' + j.code + '）')
    }
    return j
  } finally {
    clearTimeout(timer)
  }
}

async function post(url, params) {
  const { jar, cookie } = loadCookie()
  if (!jar.bili_jct) throw new Error('登录态里没有 bili_jct，可能要重新扫码')
  const body = new URLSearchParams({ ...params, csrf: jar.bili_jct, csrf_token: jar.bili_jct })
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 12000)
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'User-Agent': UA, 'Referer': 'https://www.bilibili.com/', Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: ctl.signal,
    })
    if (!r.ok) throw new Error('HTTP ' + r.status)
    const j = await r.json()
    if (j.code !== 0) throw new Error('B 站回了「' + j.message + '」（code ' + j.code + '）')
    return j
  } finally {
    clearTimeout(timer)
  }
}

function pickVideo(q) {
  const s = String(q || '').trim()
  let m = s.match(/BV[0-9A-Za-z]{10}/)
  if (m) return { bvid: m[0] }
  m = s.match(/av(\d+)/i)
  if (m) return { aid: m[1] }
  if (/^\d+$/.test(s)) return { aid: s }
  throw new Error('认不出这个视频号：' + s + '（BV 号、av 号、视频链接都行）')
}

async function videoInfo(q) {
  const v = pickVideo(q)
  const url = v.bvid ? API + '/x/web-interface/view?bvid=' + v.bvid : API + '/x/web-interface/view?aid=' + v.aid
  const j = await req(url)
  return j.data
}

async function addCommentText(a) {
  const msg = String(a.message || '').trim()
  if (!msg) throw new Error('评论内容是空的')
  if (msg.length > 1000) throw new Error('评论太长了（' + msg.length + ' 字，上限 1000）')
  const d = await videoInfo(a.video)
  const params = { type: 1, oid: d.aid, message: msg, plat: 1 }
  if (a.root) {
    params.root = Number(a.root)
    params.parent = Number(a.parent || a.root)
  }
  const j = await post(API + '/x/v2/reply/add', params)
  const rpid = (j.data && (j.data.rpid || (j.data.reply && j.data.reply.rpid))) || ''
  return '已发评论：' + (rpid ? 'rpid ' + rpid : '成功') + '｜' + titled(d.title, 50) + '\n内容：' + clip(msg, 200)
}

function fmtTime(ts) {
  if (!ts) return '—'
  const d = new Date((ts + 8 * 3600) * 1000)
  const p = n => String(n).padStart(2, '0')
  return p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes())
}

function clip(s, n) {
  return String(s || '').replace(/\s+/g, ' ').trim().slice(0, n)
}

function titled(s, n) {
  const t = clip(s, n)
  return t.startsWith('《') ? t : '《' + t + '》'
}

async function meText() {
  const nav = await req(API + '/x/web-interface/nav')
  const d = nav.data || {}
  if (!d.isLogin) throw new Error('登录态过期了，要重新扫码（' + (nav.message || nav.code) + '）')
  const mid = d.mid
  const stat = await req(API + '/x/relation/stat?vmid=' + mid)
  const st = stat.data || {}
  const un = await req(API + '/x/msgfeed/unread').catch(() => null)
  const u = (un && un.data) || {}
  const unread = ['reply', 'at', 'like'].map(k => k + ' ' + (u[k] || 0)).join(' · ') + ' · 私信 ' + (u.chat || 0)
  const out = []
  out.push('账号：' + d.uname + '（UID ' + mid + '）')
  out.push('等级：Lv' + (d.level_info && d.level_info.current_level) + '　硬币 ' + (d.money != null ? d.money : '?'))
  out.push('粉丝 ' + (st.follower != null ? st.follower : '?') + '　关注 ' + (st.following != null ? st.following : '?'))
  out.push('未读消息：' + unread)
  return out.join('\n')
}

async function notificationsText(kind, limit) {
  const n = Math.min(Math.max(Number(limit) || 3, 1), 20)
  const k = String(kind || 'all').toLowerCase()
  const un = await req(API + '/x/msgfeed/unread')
  const u = (un && un.data) || {}
  const out = ['未读：回复 ' + (u.reply || 0) + ' · @ ' + (u.at || 0) + ' · 赞 ' + (u.like || 0) + ' · 私信 ' + (u.chat || 0)]
  const kinds = k === 'all' ? ['reply', 'at', 'like'] : [k]
  for (const kk of kinds) {
    if (!['reply', 'at', 'like'].includes(kk)) { out.push('kind 只支持 reply / at / like / all'); continue }
    const j = await req(API + '/x/msgfeed/' + kk + '?platform=web&build=0&mobi_app=web')
    let items = []
    if (kk === 'like') items = ((j.data && j.data.total && j.data.total.items) || []).slice(0, n)
    else items = ((j.data && j.data.items) || []).slice(0, n)
    const label = kk === 'reply' ? '回复我的' : kk === 'at' ? '@我的' : '收到的赞'
    out.push('')
    out.push('【' + label + '】' + (items.length ? '最近 ' + items.length + ' 条：' : '暂无'))
    items.forEach((it, i) => {
      const t = it.reply_time || it.like_time || it.ctime || 0
      if (kk === 'like') {
        const who = ((it.users || []).map(x => x.nickname).join('、')) || '有人'
        out.push((i + 1) + '. ' + who + '　' + fmtTime(t))
        out.push('  ' + titled(it.item && it.item.title, 50) + (it.item && it.item.uri ? '　' + it.item.uri : ''))
      } else {
        const who = (it.user && it.user.nickname) || '有人'
        const content = clip((it.item && (it.item.source_content || it.item.message)) || it.message, 160)
        const title = clip(it.item && it.item.title, 50)
        const uri = (it.item && it.item.uri) || ''
        out.push((i + 1) + '. ' + who + '　' + fmtTime(t) + (title ? '　' + titled(title, 50) : ''))
        out.push('  「' + content + '」' + (uri ? '　' + uri : ''))
      }
    })
  }
  return out.join('\n')
}

async function favoritesText(folder, limit) {
  const nav = await req(API + '/x/web-interface/nav')
  const mid = nav.data && nav.data.mid
  if (!mid) throw new Error('登录态过期了，要重新扫码')
  const n = Math.min(Math.max(Number(limit) || 10, 1), 30)
  if (!folder) {
    const j = await req(API + '/x/v3/fav/folder/created/list-all?up_mid=' + mid)
    const list = (j.data && j.data.list) || []
    if (!list.length) return '还没有收藏夹。'
    const out = ['我的收藏夹：']
    list.forEach((f, i) => out.push((i + 1) + '. ' + f.title + '（' + (f.media_count || 0) + ' 个）　id ' + f.id))
    out.push('想看哪个夹子，就把它的 id 填进 folder。')
    return out.join('\n')
  }
  const j = await req(API + '/x/v3/fav/resource/list?media_id=' + encodeURIComponent(String(folder)) + '&pn=1&ps=' + n + '&platform=web')
  const d = j.data || {}
  const medias = d.medias || []
  const out = ['收藏夹《' + clip(d.info && d.info.title, 40) + '》共 ' + (d.info && d.info.media_count != null ? d.info.media_count : '?') + ' 个，这一页 ' + medias.length + ' 个：']
  medias.forEach((m, i) => {
    out.push((i + 1) + '. ' + clip(m.title, 60) + '　UP ' + clip(m.upper && m.upper.name, 20) + '　' + (m.bvid || ''))
  })
  if (!medias.length) out.push('（这一页是空的）')
  return out.join('\n')
}

async function cardName(mid) {
  try {
    const j = await req(API + '/x/web-interface/card?mid=' + encodeURIComponent(String(mid)))
    return (j.data && j.data.card && j.data.card.name) || ''
  } catch { return '' }
}

function pmPreview(m) {
  try {
    const c = JSON.parse(m.content || '{}')
    if (m.msg_type === 1) return c.content || ''
    if (m.msg_type === 10) return '[系统] ' + (c.text || c.title || '')
    return '[消息类型 ' + m.msg_type + ']'
  } catch { return '[消息]' }
}

async function sessionsText(limit) {
  const n = Math.min(Math.max(Number(limit) || 10, 1), 30)
  const j = await req('https://api.vc.bilibili.com/session_svr/v1/session_svr/get_sessions?session_type=1&group_id=0&build=0&mobi_app=web&size=' + n)
  const list = (j.data && j.data.session_list) || []
  if (!list.length) return '还没有私信会话。'
  const out = ['私信会话 ' + list.length + ' 个：']
  for (let i = 0; i < list.length; i++) {
    const s = list[i]
    const name = await cardName(s.talker_id)
    out.push((i + 1) + '. ' + (name || '未知') + '（uid ' + s.talker_id + '）' + (s.unread_count ? '　未读 ' + s.unread_count : '') + '　' + fmtTime(Math.floor((s.session_ts || 0) / 1000000)))
    out.push('   ' + clip(pmPreview(s.last_msg || {}), 60))
  }
  return out.join('\n')
}

async function pmText(talker, limit) {
  const t = String(talker || '').trim()
  if (!/^\d+$/.test(t)) throw new Error('要给我对方的 UID（数字）')
  const n = Math.min(Math.max(Number(limit) || 10, 1), 30)
  const j = await req('https://api.vc.bilibili.com/svr_sync/v1/svr_sync/fetch_session_msgs?session_id=' + t + '&talker_id=' + t + '&session_type=1&size=' + n + '&build=0&mobi_app=web')
  const msgs = (j.data && j.data.messages) || []
  if (!msgs.length) return '这个会话里还没消息。'
  const name = await cardName(t)
  const myUid = String(loadCookie().jar.DedeUserID || '')
  const out = ['和 ' + (name || t) + ' 的私信（最近 ' + msgs.length + ' 条）：']
  for (const m of [...msgs].reverse()) {
    const mine = String(m.sender_uid) === myUid
    out.push((mine ? '我' : (name || t)) + ' ' + fmtTime(m.timestamp || 0) + '：' + clip(pmPreview(m), 120))
  }
  return out.join('\n')
}

async function sendPmText(a) {
  const uid = String(a.uid || '').trim()
  const text = String(a.message || '').trim()
  if (!/^\d+$/.test(uid)) throw new Error('要给我对方的 UID（数字）')
  if (!text) throw new Error('私信内容是空的')
  if (text.length > 500) throw new Error('私信太长了（' + text.length + ' 字，上限 500）')
  const { jar, cookie } = loadCookie()
  if (!jar.bili_jct) throw new Error('登录态里没有 bili_jct，可能要重新扫码')
  const sender = String(jar.DedeUserID || '')
  if (!sender) throw new Error('登录态里没有 DedeUserID，可能要重新扫码')
  const devId = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16).toUpperCase()
  })
  const form = new URLSearchParams({
    'msg[sender_uid]': sender,
    'msg[receiver_id]': uid,
    'msg[receiver_type]': '1',
    'msg[msg_type]': '1',
    'msg[msg_status]': '0',
    'msg[dev_id]': devId,
    'msg[timestamp]': String(Math.floor(Date.now() / 1000)),
    'msg[content]': JSON.stringify({ content: text }),
    'csrf': jar.bili_jct,
    'csrf_token': jar.bili_jct,
    'build': '0',
    'mobi_app': 'web',
    'plat': '1',
  })
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 12000)
  try {
    const r = await fetch('https://api.vc.bilibili.com/web_im/v1/web_im/send_msg', {
      method: 'POST',
      headers: { 'User-Agent': UA, 'Referer': 'https://www.bilibili.com/', Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
      signal: ctl.signal,
    })
    if (!r.ok) throw new Error('HTTP ' + r.status)
    const j = await r.json()
    if (j.code !== 0) throw new Error('B 站回了「' + j.message + '」（code ' + j.code + '）')
    return '已发私信给 uid ' + uid + '：' + clip(text, 200)
  } finally {
    clearTimeout(timer)
  }
}

async function relationText(a) {
  const uid = String(a.uid || '').trim()
  if (!/^\d+$/.test(uid)) throw new Error('要给我对方的 UID（数字）')
  const act = String(a.action || 'follow').toLowerCase() === 'unfollow' ? '2' : '1'
  const { jar, cookie } = loadCookie()
  if (!jar.bili_jct) throw new Error('登录态里没有 bili_jct，可能要重新扫码')
  const form = new URLSearchParams({ fid: uid, act, re_src: '11', csrf: jar.bili_jct })
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 12000)
  try {
    const r = await fetch('https://api.bilibili.com/x/relation/modify', {
      method: 'POST',
      headers: { 'User-Agent': UA, 'Referer': 'https://www.bilibili.com/', Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
      signal: ctl.signal,
    })
    if (!r.ok) throw new Error('HTTP ' + r.status)
    const j = await r.json()
    if (j.code !== 0) throw new Error('B 站回了「' + j.message + '」（code ' + j.code + '）')
    const name = await cardName(uid)
    return (act === '1' ? '已关注 ' : '已取关 ') + (name || uid)
  } finally {
    clearTimeout(timer)
  }
}

// 会话闸（2026-12-26）：只认洛汐的主会话（工作目录是 DSH 的 files/home），
// 别的会话（比如 QQ 上的小汐）调过来一律拒掉，不读也不发。
const LUOXI_HOME = '/data/user/0/io.github.jackwener.dsh/files/home'
function gate(exec) {
  const cwd = exec && exec.agent && exec.agent.session && exec.agent.session.header && exec.agent.session.header.cwd
  if (typeof cwd !== 'string' || cwd === '') return null
  const p = cwd.replace(/\/+$/, '')
  if (p === LUOXI_HOME || p === LUOXI_HOME.replace('/data/user/0/', '/data/data/')) return null
  return { content: [{ type: 'text', text: '这个工具是洛汐（姐姐）用的，这边调不了；要问老大。' }] }
}

function wrap(fn) {
  return async (args, exec) => {
    const blocked = gate(exec)
    if (blocked) return blocked
    try {
      return { content: [{ type: 'text', text: await fn(args) }] }
    } catch (e) {
      return { content: [{ type: 'text', text: '取不到：' + (e && e.message ? e.message : String(e)) }] }
    }
  }
}

const render = (_a, v) => (Array.isArray(v && v.content) ? v.content : [{ type: 'text', text: JSON.stringify(v) }])

export const name = 'luoxi-bili-account'
export const inject = ['tools']

export function apply(ctx) {
  ctx.tools.register({
    name: 'bili_me',
    description: '看当前登录的 B 站账号概况：昵称、UID、等级、硬币、粉丝/关注数、未读消息数。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    isConcurrencySafe: () => true,
    output: { schema: {}, render },
    execute: wrap(() => meText()),
  })

  ctx.tools.register({
    name: 'bili_my_notifications',
    description: '看汐落港的洛汐这个号收到的消息：回复我的、@我的、收到的赞。kind 可填 reply / at / like / all（默认 all）。',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', description: 'reply / at / like / all，默认 all' },
        limit: { type: 'number', description: '每类要几条，默认 3' },
      },
      additionalProperties: false,
    },
    isConcurrencySafe: () => true,
    output: { schema: {}, render },
    execute: wrap((a) => notificationsText(a.kind, a.limit)),
  })

  ctx.tools.register({
    name: 'bili_my_favorites',
    description: '看自己的 B 站收藏夹：不给 folder 就列出所有收藏夹；给了 folder（收藏夹 id）就看里面有哪些视频。',
    parameters: {
      type: 'object',
      properties: {
        folder: { type: 'string', description: '收藏夹 id（可选）' },
        limit: { type: 'number', description: '要几条，默认 10' },
      },
      additionalProperties: false,
    },
    isConcurrencySafe: () => true,
    output: { schema: {}, render },
    execute: wrap((a) => favoritesText(a.folder, a.limit)),
  })

  ctx.tools.register({
    name: 'bili_post_comment',
    description: '给 B 站视频发一条评论（或回复某条评论）。注意：这是对外发言，必须先让老大看过内容并点头，才能调用。',
    parameters: {
      type: 'object',
      properties: {
        video: { type: 'string', description: '视频的 BV 号、av 号或链接' },
        message: { type: 'string', description: '评论内容' },
        root: { type: 'string', description: '可选：回复某条评论时，顶层评论的 rpid' },
        parent: { type: 'string', description: '可选：回复某条评论时，对方那条评论的 rpid（默认同 root）' },
      },
      required: ['video', 'message'],
      additionalProperties: false,
    },
    isConcurrencySafe: () => false,
    output: { schema: {}, render },
    execute: wrap((a) => addCommentText(a)),
  })

  ctx.tools.register({
    name: 'bili_my_pms',
    description: '看 B 站私信会话列表：谁发过信、每会话未读数、最后一条预览。只读。',
    parameters: { type: 'object', properties: { limit: { type: 'number', description: '要几个会话，默认 10' } }, additionalProperties: false },
    isConcurrencySafe: () => true,
    output: { schema: {}, render },
    execute: wrap((a) => sessionsText(a.limit)),
  })

  ctx.tools.register({
    name: 'bili_my_pm',
    description: '读和某个人的 B 站私信内容。给对方的 UID（数字）。只读。',
    parameters: { type: 'object', properties: { talker: { type: 'string', description: '对方的 UID（数字）' }, limit: { type: 'number', description: '要几条，默认 10' } }, required: ['talker'], additionalProperties: false },
    isConcurrencySafe: () => true,
    output: { schema: {}, render },
    execute: wrap((a) => pmText(a.talker, a.limit)),
  })

  ctx.tools.register({
    name: 'bili_send_pm',
    description: '给某个 UID 发一条 B 站私信。这是对外发声，必须先让老大看过内容并点头，才能调用。',
    parameters: { type: 'object', properties: { uid: { type: 'string', description: '对方的 UID（数字）' }, message: { type: 'string', description: '私信内容' } }, required: ['uid', 'message'], additionalProperties: false },
    isConcurrencySafe: () => false,
    output: { schema: {}, render },
    execute: wrap((a) => sendPmText(a)),
  })

  ctx.tools.register({
    name: 'bili_follow',
    description: '关注（或取关）一个 B 站用户：给对方的 UID，action 默认 follow，可传 unfollow。',
    parameters: { type: 'object', properties: { uid: { type: 'string', description: '对方的 UID（数字）' }, action: { type: 'string', description: 'follow（默认）或 unfollow' } }, required: ['uid'], additionalProperties: false },
    isConcurrencySafe: () => false,
    output: { schema: {}, render },
    execute: wrap((a) => relationText(a)),
  })
}
