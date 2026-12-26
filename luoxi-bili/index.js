// @luoxi/plugin-bili —— 洛汐看视频
// 三个工具：bili_video 取资料、bili_comments 取热门评论、bili_danmaku 取弹幕。
// 只走 B 站公开接口，不带 cookie，不写任何文件。字幕接口要登录，这里取不到。
const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36'
const API = 'https://api.bilibili.com'

async function req(url, asText) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 12000)
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' },
      signal: ctl.signal,
    })
    if (!r.ok) throw new Error('HTTP ' + r.status)
    return asText ? await r.text() : await r.json()
  } finally {
    clearTimeout(timer)
  }
  ctx.tools.register({
    name: 'bili_danmaku_heat',
    description: '把 B 站视频的弹幕按分钟聚起来，标出最热闹的几段和反复出现的短句，用来先找高潮再补画面。',
    parameters: {
      type: 'object',
      properties: { video: idProp, top: { type: 'number', description: '要几段，默认 6' } },
      required: ['video'],
      additionalProperties: false,
    },
    isConcurrencySafe: () => true,
    output: { schema: {}, render: (_a, v) => (Array.isArray(v?.content) ? v.content : [{ type: 'text', text: JSON.stringify(v) }]) },
    execute: wrap(async (a) => heatText(pick(a.video), a.top)),
  })

}

function pick(q) {
  const s = String(q || '').trim()
  let m = s.match(/BV[0-9A-Za-z]{10}/)
  if (m) return { bvid: m[0] }
  m = s.match(/av(\d+)/i)
  if (m) return { aid: Number(m[1]) }
  if (/^\d+$/.test(s)) return { aid: Number(s) }
  throw new Error('认不出这个号：' + s + '（BV 号、av 号、视频链接都行）')
}

async function info(q) {
  const u = q.bvid
    ? API + '/x/web-interface/view?bvid=' + q.bvid
    : API + '/x/web-interface/view?aid=' + q.aid
  const j = await req(u)
  if (j.code !== 0) throw new Error('B站回了一句「' + j.message + '」（code ' + j.code + '）')
  return j.data
}

function mmss(s) {
  s = Math.round(s || 0)
  const m = Math.floor(s / 60)
  return m + ':' + String(s % 60).padStart(2, '0')
}

function dateOf(ts) {
  if (!ts) return '—'
  const d = new Date((ts + 8 * 3600) * 1000)
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0')
}

async function videoText(q) {
  const d = await info(q)
  const st = d.stat || {}
  const out = []
  out.push('《' + d.title + '》')
  out.push('UP：' + (d.owner && d.owner.name) + '　' + dateOf(d.pubdate) + '　' + mmss(d.duration) + '　' + d.bvid)
  out.push('播放 ' + st.view + '　弹幕 ' + st.danmaku + '　点赞 ' + st.like + '　投币 ' + st.coin + '　收藏 ' + st.favorite + '　评论 ' + st.reply)
  const pages = d.pages || []
  if (pages.length > 1) out.push('共 ' + pages.length + ' 个分 P，第一个：' + pages[0].part)
  const desc = (d.desc || '').trim()
  if (desc) out.push('简介：' + desc.slice(0, 500))
  out.push('cid ' + (pages[0] ? pages[0].cid : d.cid))
  return out.join('\n')
}

async function commentsText(q, limit, page) {
  const d = await info(q)
  const n = Math.min(Math.max(Number(limit) || 15, 1), 40)
  const pn = Math.min(Math.max(Number(page) || 1, 1), 20)
  const j = await req(API + '/x/v2/reply?type=1&oid=' + d.aid + '&sort=2&ps=' + n + '&pn=' + pn)
  if (j.code !== 0) throw new Error('评论接口回了「' + j.message + '」（code ' + j.code + '）')
  const reps = (j.data && j.data.replies) || []
  const total = (j.data && j.data.page && j.data.page.count) || 0
  const out = ['《' + d.title + '》评论 ' + total + ' 条，按热度取第 ' + pn + ' 批、共 ' + reps.length + ' 条：']
  reps.forEach((r, i) => {
    const name = (r.member && r.member.uname) || '匿名'
    const text = String(r.content && r.content.message || '').replace(/\s+/g, ' ').trim()
    out.push((i + 1) + '. ' + name + '（赞 ' + r.like + '）：' + text.slice(0, 200))
    const sub = (r.replies || []).slice(0, 2)
    for (const s of sub) {
      const sn = (s.member && s.member.uname) || '匿名'
      const st = String(s.content && s.content.message || '').replace(/\s+/g, ' ').trim()
      out.push('   └ ' + sn + '：' + st.slice(0, 120))
    }
  })
  if (!reps.length) out.push('（这一条还没有评论）')
  return out.join('\n')
}

async function danmakuText(q, limit) {
  const d = await info(q)
  const cid = (d.pages && d.pages[0] && d.pages[0].cid) || d.cid
  const xml = await req(API + '/x/v1/dm/list.so?oid=' + cid, true)
  const all = []
  const re = /<d p="([^"]+)">([\s\S]*?)<\/d>/g
  let m
  while ((m = re.exec(xml))) {
    const time = parseFloat(m[1].split(',')[0]) || 0
    const text = m[2].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').trim()
    if (text) all.push({ time, text })
  }
  const n = Math.min(Math.max(Number(limit) || 20, 1), 60)
  let picked = all
  if (all.length > n) {
    picked = []
    const step = all.length / n
    for (let i = 0; i < n; i++) picked.push(all[Math.floor(i * step)])
  }
  const out = ['《' + d.title + '》弹幕共 ' + all.length + ' 条，按时长均匀取 ' + picked.length + ' 条：']
  for (const p of picked) out.push('[' + mmss(p.time) + '] ' + p.text.slice(0, 80))
  if (!picked.length) out.push('（没抓到弹幕，可能关着或接口换了）')
  return out.join('\n')
}


async function heatText(q, top) {
  const d = await info(q)
  const cid = (d.pages && d.pages[0] && d.pages[0].cid) || d.cid
  const xml = await req(API + '/x/v1/dm/list.so?oid=' + cid, true)
  const all = []
  const re = /<d p="([^"]+)">([\s\S]*?)<\/d>/g
  let m
  while ((m = re.exec(xml))) {
    const time = parseFloat(m[1].split(',')[0]) || 0
    const text = m[2].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').trim()
    if (text) all.push({ time, text })
  }
  if (!all.length) return '《' + d.title + '》没抓到弹幕，可能关着或接口换了。'
  const buckets = new Map()
  for (const x of all) {
    const k = Math.floor(x.time / 60)
    if (!buckets.has(k)) buckets.set(k, [])
    buckets.get(k).push(x.text)
  }
  const n = Math.min(Math.max(Number(top) || 6, 1), 20)
  const ranked = [...buckets.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, n)
  const cnt = new Map()
  for (const x of all) cnt.set(x.text, (cnt.get(x.text) || 0) + 1)
  const hot = [...cnt.entries()].filter(e => e[1] >= 6 && e[0].length <= 12).sort((a, b) => b[1] - a[1]).slice(0, 5)
  const out = ['《' + d.title + '》弹幕 ' + all.length + ' 条，按分钟算，最热闹的 ' + ranked.length + ' 段：']
  ranked.forEach(([k, list], i) => {
    const samples = [...new Set(list)].slice(0, 4).map(t => t.slice(0, 24)).join(' / ')
    out.push((i + 1) + '. ' + mmss(k * 60) + '–' + mmss(k * 60 + 59) + '　' + list.length + ' 条　' + samples)
  })
  if (hot.length) {
    out.push('反复出现的话：')
    hot.forEach(([t, c]) => out.push('· ' + t + '（' + c + ' 次）'))
  }
  return out.join('\n')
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

const numProp = { type: 'number', description: '要几条，默认 15' }
const idProp = { type: 'string', description: '视频的 BV 号、av 号或链接' }

export const name = 'luoxi-bili'
export const inject = ['tools']

export function apply(ctx) {
  ctx.tools.register({
    name: 'bili_video',
    description: '取 B 站视频的资料：标题、UP 主、时长、播放/弹幕/点赞数、简介。给 BV 号、av 号或视频链接都行。',
    parameters: {
      type: 'object',
      properties: { video: idProp },
      required: ['video'],
      additionalProperties: false,
    },
    isConcurrencySafe: () => true,
    output: { schema: {}, render: (_a, v) => (Array.isArray(v?.content) ? v.content : [{ type: 'text', text: JSON.stringify(v) }]) },
    execute: wrap(async (a) => videoText(pick(a.video))),
  })

  ctx.tools.register({
    name: 'bili_comments',
    description: '取 B 站视频的热门评论（含部分楼中楼），按热度排序。',
    parameters: {
      type: 'object',
      properties: { video: idProp, limit: numProp, page: { type: 'number', description: '第几批，默认 1' } },
      required: ['video'],
      additionalProperties: false,
    },
    isConcurrencySafe: () => true,
    output: { schema: {}, render: (_a, v) => (Array.isArray(v?.content) ? v.content : [{ type: 'text', text: JSON.stringify(v) }]) },
    execute: wrap(async (a) => commentsText(pick(a.video), a.limit, a.page)),
  })

  ctx.tools.register({
    name: 'bili_danmaku',
    description: '取 B 站视频的弹幕，按时间从片头到片尾均匀抽样，看气氛用。',
    parameters: {
      type: 'object',
      properties: { video: idProp, limit: numProp },
      required: ['video'],
      additionalProperties: false,
    },
    isConcurrencySafe: () => true,
    output: { schema: {}, render: (_a, v) => (Array.isArray(v?.content) ? v.content : [{ type: 'text', text: JSON.stringify(v) }]) },
    execute: wrap(async (a) => danmakuText(pick(a.video), a.limit)),
  })

  ctx.tools.register({
    name: 'bili_danmaku_heat',
    description: '把 B 站视频的弹幕按分钟聚起来，标出最热闹的几段和反复出现的短句，用来先找高潮再补画面。',
    parameters: {
      type: 'object',
      properties: { video: idProp, top: { type: 'number', description: '要几段，默认 6' } },
      required: ['video'],
      additionalProperties: false,
    },
    isConcurrencySafe: () => true,
    output: { schema: {}, render: (_a, v) => (Array.isArray(v?.content) ? v.content : [{ type: 'text', text: JSON.stringify(v) }]) },
    execute: wrap(async (a) => heatText(pick(a.video), a.top)),
  })
}
