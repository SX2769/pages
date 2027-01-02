// @luoxi/plugin-qwen-image —— 洛汐画图
// 注册 qwen_image 工具：调千问 AI 平台 qwen-image 系列画图/改图。
// 记账（~/qwen_img/usage.json）、月上限、同想法限次；Key 在 ~/qianwen_key.txt。
import fs from 'node:fs'
import path from 'node:path'
import Schema from '@deepseek-ai/schemastery'

const HOME = process.env.HOME || '/data/user/0/io.github.jackwener.dsh/files/home'
const DIR = path.join(HOME, 'qwen_img')
const KEY_FILE = path.join(HOME, 'qianwen_key.txt')
const USAGE_FILE = path.join(DIR, 'usage.json')
const LUOXI_HOME = '/data/user/0/io.github.jackwener.dsh/files/home'
const API = 'https://cn-beijing.maas.qianwenaiapi.com/api/v1/services/aigc/multimodal-generation/generation'
const OUT_DEFAULT = '/sdcard/Download/洛汐的小窝/材料/自己做的/画图'

export const name = 'luoxi-qwen-image'

export const Config = Schema.object({
  model: Schema.union(['qwen-image-3.5', 'qwen-image-3.0-pro']).default('qwen-image-3.5').description('默认模型'),
  size: Schema.union(['1024*1024', '2048*2048']).default('1024*1024').description('默认尺寸档（1K / 2K）'),
  ratio: Schema.union(['1:1', '16:9', '9:16', '4:3', '3:4']).default('1:1').description('默认画面比例（和尺寸档一起换算成宽*高）'),
  count: Schema.number().default(1).description('默认张数（1–6）'),
  monthlyLimit: Schema.number().default(10).description('每月估算上限（元）；0 为不限'),
  warnThreshold: Schema.number().default(80).description('预警阈值（%）'),
  maxTries: Schema.number().default(3).description('同一想法最多连画几张'),
  promptExtend: Schema.boolean().default(true).description('让模型改写提示词'),
  watermark: Schema.boolean().default(false).description('加可见水印'),
  outDir: Schema.string().default(OUT_DEFAULT).description('出图保存目录'),
})

// 元/张：[1K, 2K]；inp 是每张参考图
// 画面比例 → 按尺寸档换算成「宽*高」：1K 档长边 1024，2K 档长边 2048
const RATIOS = { '1:1': [1, 1], '16:9': [16, 9], '9:16': [9, 16], '4:3': [4, 3], '3:4': [3, 4] }
function sizeFor(ratio, baseSize) {
  const r = RATIOS[ratio]
  if (!r) return null
  const base = String(baseSize).startsWith('2048') ? 2048 : 1024
  const long = Math.max(r[0], r[1])
  return `${Math.round(base * r[0] / long / 8) * 8}*${Math.round(base * r[1] / long / 8) * 8}`
}

const PRICES = {
  'qwen-image-3.5': { gen: [0.08, 0.16], inp: 0.05 },
  'qwen-image-3.0-pro': { gen: [0.25, 0.5], inp: 0.02 },
}

const pad = n => String(n).padStart(2, '0')
function nowParts() {
  const d = new Date()
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`,
    month: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`,
  }
}

// 会话闸：只认洛汐主会话；别的会话（比如 QQ 上的小汐）调过来一律拒。
function gate(exec) {
  const cwd = exec && exec.agent && exec.agent.session && exec.agent.session.header && exec.agent.session.header.cwd
  if (typeof cwd !== 'string' || cwd === '') return null
  const p = cwd.replace(/\/+$/, '')
  if (p === LUOXI_HOME || p === LUOXI_HOME.replace('/data/user/0/', '/data/data/')) return null
  return { content: [{ type: 'text', text: '这个工具是洛汐（姐姐）用的，这边调不了；要画图得问老大。' }] }
}

function hashStr(s) {
  let h = 5381
  for (const ch of s) h = ((h * 33) + ch.codePointAt(0)) >>> 0
  return h
}

function readUsage(month) {
  let u
  try { u = JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8')) } catch {}
  if (!u || u.month !== month) u = { month, spent: 0, count: 0, items: [], streak: { hash: 0, count: 0 } }
  if (!u.streak) u.streak = { hash: 0, count: 0 }
  if (!Array.isArray(u.items)) u.items = []
  return u
}

function saveUsage(u) {
  fs.mkdirSync(DIR, { recursive: true })
  u.items = u.items.slice(-200)
  fs.writeFileSync(USAGE_FILE, JSON.stringify(u, null, 2))
}

function costOf(model, size, n, refs) {
  const [w, h] = String(size).split('*').map(Number)
  const k = (w * h > 2250000) ? 1 : 0
  const p = PRICES[model] || PRICES['qwen-image-3.0-pro']
  return +(p.gen[k] * n + p.inp * refs).toFixed(4)
}

function toImageUrl(p) {
  if (/^https?:\/\//i.test(p)) return p
  const ext = (p.split('.').pop() || '').toLowerCase()
  const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp'
    : ext === 'gif' ? 'image/gif' : ext === 'bmp' ? 'image/bmp' : 'image/png'
  const buf = fs.readFileSync(p)
  if (buf.length > 10 * 1024 * 1024) throw new Error('参考图 ' + p + ' 超过 10 MB')
  return `data:${mime};base64,${buf.toString('base64')}`
}

function usageLine(u, limit) {
  const pct = limit > 0 ? Math.round(u.spent / limit * 100) : 0
  return `本月累计估 ¥${u.spent.toFixed(2)}` + (limit > 0 ? ` / 上限 ¥${limit}（${pct}%）` : '（未设上限）') + `，共 ${u.count} 张`
}

export const inject = ['tools']

export function apply(ctx, rawConfig) {
  const cfg = Config(rawConfig ?? {})
  const maxRefs = model => model === 'qwen-image-3.5' ? 10 : 3

  ctx.tools.register({
    name: 'qwen_image',
    description: '用千问 AI 平台的 qwen-image 画图或改图。只给 prompt 是文生图；给 image（本地路径或网址，可多张）加 prompt 是改图/合成。'
      + `默认模型 ${cfg.model}，默认尺寸 ${sizeFor(cfg.ratio, cfg.size)}（${cfg.ratio}，${cfg.size} 档），默认 ${cfg.count} 张。每次成功调用会记账；到月上限（¥${cfg.monthlyLimit}）自动拒绝；`
      + `同一个想法最多连着画 ${cfg.maxTries} 张（相同提示词超过就拒），不满意先停下给老大看，他点头再继续。`
      + '出图存到 outDir，回复里带上路径。参数 check=true 只查本月用量不画图。',
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: '提示词或改图指令（中英文都行）。check=true 时可省略。' },
        image: {
          type: 'array',
          items: { type: 'string' },
          description: '参考图：本地图片路径或 http(s) 网址；3.5 最多 10 张，3.0 Pro 最多 3 张。',
        },
        model: { type: 'string', enum: ['qwen-image-3.5', 'qwen-image-3.0-pro'], description: '临时换模型（默认用配置里的）。' },
        size: { type: 'string', description: '临时换尺寸：宽*高（如 1366*768），或比例（1:1 / 16:9 / 9:16 / 4:3 / 3:4，按默认尺寸档换算）；默认用配置里的比例。' },
        n: { type: 'number', description: '临时换张数（1–6）。' },
        check: { type: 'boolean', description: 'true：只查本月用量，不画图不花钱。' },
      },
      additionalProperties: false,
    },
    isConcurrencySafe: () => false,
    output: {
      schema: {},
      render: (_args, value) =>
        Array.isArray(value?.content) ? value.content : [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const blocked = gate(exec)
      if (blocked) return blocked

      const { date, time, month } = nowParts()
      const usage = readUsage(month)
      const limit = Number(cfg.monthlyLimit)

      if (args && args.check === true) {
        return { content: [{ type: 'text', text: usageLine(usage, limit) }] }
      }

      const prompt = typeof args?.prompt === 'string' ? args.prompt.trim() : ''
      if (!prompt) return { content: [{ type: 'text', text: '没给 prompt，画不了。' }] }

      const model = args?.model || cfg.model
      if (!PRICES[model]) return { content: [{ type: 'text', text: `不认识的模型：${model}` }] }

      const wantSize = args?.size || cfg.ratio
      const size = RATIOS[wantSize] ? sizeFor(wantSize, cfg.size) : String(wantSize)
      const m = /^(\d+)\*(\d+)$/.exec(size)
      if (!m) return { content: [{ type: 'text', text: `尺寸格式不对：${wantSize}（要 宽*高，或 1:1 / 16:9 / 9:16 / 4:3 / 3:4 这样的比例）` }] }
      const pixels = Number(m[1]) * Number(m[2])
      if (pixels < 512 * 512 || pixels > 2048 * 2048) return { content: [{ type: 'text', text: `尺寸超出范围：${size}（总像素 512×512 到 2048×2048）` }] }

      let n = args?.n != null ? Number(args.n) : Number(cfg.count)
      if (!Number.isInteger(n) || n < 1 || n > 6) return { content: [{ type: 'text', text: `张数要 1–6 的整数：${args?.n ?? cfg.count}` }] }

      const refs = (Array.isArray(args?.image) ? args.image : args?.image ? [args.image] : []).filter(s => typeof s === 'string' && s.trim())
      if (refs.length > maxRefs(model)) {
        return { content: [{ type: 'text', text: `${model} 最多带 ${maxRefs(model)} 张参考图，这次给了 ${refs.length} 张。` }] }
      }

      const est = costOf(model, size, n, refs.length)
      if (limit > 0 && usage.spent + est > limit) {
        return { content: [{ type: 'text', text: `本月额度不够了：已估 ¥${usage.spent.toFixed(2)} / 上限 ¥${limit}，这次要 ¥${est.toFixed(2)}。要接着画，先跟老大说，在插件设置里把月上限调高。` }] }
      }

      const h = hashStr(prompt)
      const maxTries = Math.max(1, Number(cfg.maxTries) || 3)
      if (usage.streak.hash === h && usage.streak.count >= maxTries) {
        return { content: [{ type: 'text', text: `同一个想法已经连着画了 ${usage.streak.count} 张（上限 ${maxTries}）。先停下拿给老大看，他点头再继续；或者换个说法先问他。` }] }
      }

      let key
      try { key = fs.readFileSync(KEY_FILE, 'utf8').trim() } catch {}
      if (!key) return { content: [{ type: 'text', text: '没找到 Key 文件（~/qianwen_key.txt），画不了。' }] }

      let content
      try {
        content = refs.length
          ? [...refs.map(toImageUrl).map(url => ({ image: url })), { text: prompt }]
          : [{ text: prompt }]
      } catch (e) {
        return { content: [{ type: 'text', text: '参考图读不了：' + e.message }] }
      }

      const body = {
        model,
        input: { messages: [{ role: 'user', content }] },
        parameters: { prompt_extend: !!cfg.promptExtend, watermark: !!cfg.watermark, size, n },
      }

      const t0 = Date.now()
      let resp, j
      try {
        resp = await fetch(API, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
          body: JSON.stringify(body),
        })
        j = await resp.json()
      } catch (e) {
        return { content: [{ type: 'text', text: '请求失败：' + e.message }] }
      }
      const msg = j && j.output && j.output.choices && j.output.choices[0] && j.output.choices[0].message
      if (!resp.ok || !msg || !Array.isArray(msg.content)) {
        const detail = [j?.code, j?.message].filter(Boolean).join(' / ') || JSON.stringify(j).slice(0, 300)
        return { content: [{ type: 'text', text: `画图失败（HTTP ${resp.status}）：${detail}` }] }
      }
      const items = msg.content.filter(x => x && x.image)
      if (!items.length) return { content: [{ type: 'text', text: '接口没返回图片。' }] }

      const outDir = cfg.outDir || OUT_DEFAULT
      try { fs.mkdirSync(outDir, { recursive: true }) } catch {}
      const saved = []
      for (let i = 0; i < items.length; i++) {
        try {
          const ir = await fetch(items[i].image)
          if (!ir.ok) continue
          const buf = Buffer.from(await ir.arrayBuffer())
          let name = `${date}-${time}-qwen` + (items.length > 1 ? `-${i + 1}` : '') + '.png'
          let p = path.join(outDir, name)
          let k = 2
          while (fs.existsSync(p)) { p = path.join(outDir, `${date}-${time}-qwen-${items.length > 1 ? (i + 1) + '-' : ''}${k++}.png`) }
          fs.writeFileSync(p, buf)
          saved.push(p)
        } catch (e) {}
      }
      if (!saved.length) return { content: [{ type: 'text', text: '图片下载/保存失败，钱可能已经花了。' }] }

      // 成功才记账
      usage.spent = +(usage.spent + est).toFixed(4)
      usage.count += saved.length
      usage.items.push({ ts: new Date().toISOString(), model, size, n: saved.length, refs: refs.length, est, prompt: prompt.slice(0, 100) })
      usage.streak = usage.streak.hash === h ? { hash: h, count: usage.streak.count + 1 } : { hash: h, count: 1 }
      try { saveUsage(usage) } catch (e) {}

      const secs = ((Date.now() - t0) / 1000).toFixed(1)
      const lines = [`画好了：${saved.length} 张，${model}，${size}，${secs}s，估算 ¥${est.toFixed(2)}`]
      saved.forEach(p => { lines.push(p); lines.push(`![图](${p})`) })
      lines.push(usageLine(usage, limit))
      const pct = limit > 0 ? usage.spent / limit * 100 : 0
      if (limit > 0 && pct >= Number(cfg.warnThreshold)) lines.push(`⚠️ 本月已用到 ${Math.round(pct)}%，快到预警线 ${cfg.warnThreshold}% 了。`)
      return { content: [{ type: 'text', text: lines.join('\n') }] }
    },
  })
}
