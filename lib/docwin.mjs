/**
 * 学习报告的**系统级独立窗口**
 * ============================================================================
 * 为什么不在应用里开窗口（2026-11-11 本人反馈）：
 *   · 桌面版的主窗口 `setWindowOpenHandler` 把 window.open 全拒了，插件没法在应用里开真正的窗口；
 *   · 页内浮层拖起来一顿一顿的（每次 pointermove 都走一遍 React 重渲染 + 大段正文重排）。
 * ⇒ 改成：插件自己起一个**只监听 127.0.0.1** 的小服务，把这一篇笔记做成一个独立网页，
 *   再用 `msedge --app=<url>`（没有地址栏，像个文档窗口）或默认浏览器打开 —— 那就是真正的系统窗口，
 *   拖动 / 缩放 / 最大化全交给操作系统，天然不卡。
 *
 * 安全：URL 里带一次性 token（64 位十六进制，12 小时过期），路径是 `/d/<token>/…`；
 *   服务只绑 127.0.0.1，不碰公网；不认识的 token 一律 403。
 * ============================================================================
 */
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

/* ───────────────────────── 笔记的 markdown → HTML（和页面里那套同源） ───────────────────────── */

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const inline = (s) => {
  let t = esc(s)
  t = t.replace(/\$([^$\n]+?)\$/g, '<span class="m">$1</span>')
  t = t.replace(/`([^`\n]+?)`/g, '<code>$1</code>')
  t = t.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
  t = t.replace(/(^|[^*])\*([^*\n]+?)\*/g, '$1<em>$2</em>')
  t = t.replace(/\[([^\]]+?)\]\((https?:\/\/[^)\s]+?)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
  t = t.replace(/(^|[\s(（])(https?:\/\/[^\s<)）]+)/g, '$1<a href="$2" target="_blank" rel="noreferrer">$2</a>')
  return t
}

export function renderMarkdown(raw, prefix = 'bd') {
  const lines = String(raw || '').replace(/\r\n/g, '\n').split('\n')
  const toc = []
  const html = []
  let i = 0
  let hid = 0
  let listBuf = null
  let para = []
  const flushList = () => {
    if (!listBuf) return
    html.push('<' + listBuf.tag + '>' + listBuf.items.map((x) => '<li>' + x + '</li>').join('') + '</' + listBuf.tag + '>')
    listBuf = null
  }
  const flushP = () => {
    if (!para.length) return
    html.push('<p>' + para.join('<br>') + '</p>')
    para = []
  }
  const cells = (s) => s.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((x) => x.trim())
  while (i < lines.length) {
    const line = lines[i]
    const t = line.trim()
    if (/^```/.test(t)) {
      flushList(); flushP()
      const lang = t.slice(3).trim()
      const buf = []
      i++
      while (i < lines.length && !/^```/.test(lines[i].trim())) { buf.push(lines[i]); i++ }
      i++
      html.push('<pre><code' + (lang ? ' data-lang="' + esc(lang) + '"' : '') + '>' + esc(buf.join('\n')) + '</code></pre>')
      continue
    }
    const mm = /^\$\$(.+?)\$\$\s*$/.exec(t)
    if (mm) {
      flushList(); flushP()
      html.push('<div class="mb">' + esc(mm[1]) + '</div>')
      i++; continue
    }
    if (/^\$\$/.test(t)) {
      flushList(); flushP()
      const buf = [t.replace(/^\$\$/, '')]
      i++
      while (i < lines.length && !/\$\$/.test(lines[i])) { buf.push(lines[i]); i++ }
      if (i < lines.length) { const tail = lines[i].replace(/\$\$.*$/, ''); if (tail.trim()) buf.push(tail); i++ }
      html.push('<div class="mb">' + esc(buf.join('\n').trim()) + '</div>')
      continue
    }
    if (!t) { flushList(); flushP(); i++; continue }
    const hm = /^(#{1,6})\s+(.*)$/.exec(t)
    if (hm) {
      flushList(); flushP()
      const lv = hm[1].length
      const id = prefix + '-h-' + (++hid)
      if (lv === 2 || lv === 3) toc.push({ level: lv, text: hm[2].replace(/[*`$]/g, '').trim(), id })
      html.push('<h' + lv + ' id="' + id + '">' + inline(hm[2]) + '</h' + lv + '>')
      i++; continue
    }
    if (/^([-*_])\1{2,}$/.test(t.replace(/\s/g, ''))) { flushList(); flushP(); html.push('<hr>'); i++; continue }
    if (/^>\s?/.test(t)) {
      flushList(); flushP()
      const buf = []
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) { buf.push(inline(lines[i].trim().replace(/^>\s?/, ''))); i++ }
      html.push('<blockquote>' + buf.join('<br>') + '</blockquote>')
      continue
    }
    if (t.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1])) {
      flushList(); flushP()
      const head = cells(t)
      i += 2
      const rows = []
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) { rows.push(cells(lines[i])); i++ }
      html.push('<table><thead><tr>' + head.map((c) => '<th>' + inline(c) + '</th>').join('') + '</tr></thead><tbody>'
        + rows.map((r) => '<tr>' + r.map((c) => '<td>' + inline(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table>')
      continue
    }
    const lm = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(line)
    if (lm) {
      flushP()
      const tag = /\d+\./.test(lm[2]) ? 'ol' : 'ul'
      if (listBuf && listBuf.tag !== tag) flushList()
      if (!listBuf) listBuf = { tag, items: [] }
      listBuf.items.push(inline(lm[3]))
      i++; continue
    }
    flushList()
    para.push(inline(t))
    i++
  }
  flushList(); flushP()
  return { html: html.join('\n'), toc }
}

/** 去掉笔记开头那段「视频 / UP / 主题 / 分类」元信息（页头已经显示了） */
export function stripMeta(md) {
  const s = String(md || '').replace(/\r\n/g, '\n')
  const lines = s.split('\n')
  if (!/^#\s+/.test(lines[0] || '')) return s
  let end = -1
  for (let i = 1; i < Math.min(lines.length, 18); i++) {
    if (/^---\s*$/.test(lines[i])) { end = i; break }
    if (!/^\s*$/.test(lines[i]) && !/^[-*]\s+/.test(lines[i]) && !/^>/.test(lines[i])) break
  }
  return end < 0 ? s : lines.slice(end + 1).join('\n').trim()
}

export const sanitizeAnns = (list) => (Array.isArray(list) ? list.slice(0, 3000).map((a) => ({
  id: String(a?.id || '').slice(0, 48),
  start: Math.max(0, Math.floor(Number(a?.start) || 0)),
  end: Math.max(0, Math.floor(Number(a?.end) || 0)),
  color: ['yellow', 'green', 'pink', 'blue'].includes(a?.color) ? a.color : 'yellow',
  note: String(a?.note || '').slice(0, 4000),
  text: String(a?.text || '').slice(0, 400),
  at: Math.floor(Number(a?.at) || Date.now()),
})).filter((a) => a.id && a.end > a.start) : [])

/** 两份标注合并（按 id 去重；旧文件里没有的补进来）—— 迁移页内旧标注用 */
export function mergeAnns(base, extra) {
  const out = sanitizeAnns(base)
  const seen = new Set(out.map((a) => a.id))
  for (const a of sanitizeAnns(extra)) if (!seen.has(a.id)) { out.push(a); seen.add(a.id) }
  out.sort((x, y) => x.start - y.start)
  return out
}

/* ───────────────────────── 窗口页 ───────────────────────── */

const CSS = `
:root{--paper:#fff;--ink:#1f2328;--muted:#667085;--bg:#eceef1;--line:#d8dce2;--brand:#2f6fed;--hl:rgba(246,195,67,.42);--dz:1}
@media (prefers-color-scheme:dark){:root{--paper:#20242a;--ink:#e6e8eb;--muted:#98a2b3;--bg:#14171a;--line:#333a43;--brand:#6ea8ff}}
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;background:var(--bg);color:var(--ink);display:flex;flex-direction:column;
  font:16px/1.75 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",system-ui,sans-serif}
header{flex:none;display:flex;align-items:center;gap:10px;padding:8px 14px;background:var(--paper);
  border-bottom:1px solid var(--line);position:relative;z-index:20}
#ttl{flex:1;min-width:0;font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#meta{font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:34vw}
.tools{display:flex;align-items:center;gap:4px}
button{font:inherit;font-size:12.5px;line-height:1;padding:7px 10px;border-radius:8px;cursor:pointer;
  color:var(--ink);background:transparent;border:1px solid var(--line)}
button:hover{background:color-mix(in srgb,var(--ink) 8%,transparent)}
button.pri{background:var(--brand);border-color:var(--brand);color:#fff}
#zp{font-size:12px;color:var(--muted);min-width:44px;text-align:center;font-variant-numeric:tabular-nums;cursor:pointer}
.sw{width:20px;height:20px;padding:0;border-radius:50%;border:1px solid rgba(0,0,0,.18)}
#wrap{flex:1;display:flex;min-height:0}
main{flex:1;min-width:0;overflow:auto;padding:26px 22px 70px}
#doc{max-width:52em;margin:0 auto;background:var(--paper);color:var(--ink);border:1px solid var(--line);
  border-radius:8px;padding:2.2em 2.6em 3em;font-size:calc(16px*var(--dz));line-height:1.95;
  box-shadow:0 1px 2px rgba(0,0,0,.05);word-break:break-word}
#doc h1,#doc h2,#doc h3,#doc h4{line-height:1.45;margin:1.6em 0 .6em;font-weight:700;scroll-margin-top:16px}
#doc h1{font-size:1.7em;margin-top:.2em}
#doc h2{font-size:1.32em;padding-bottom:.25em;border-bottom:1px solid var(--line)}
#doc h3{font-size:1.12em}
#doc h4{font-size:1em}
#doc p{margin:.7em 0}
#doc ul,#doc ol{margin:.6em 0 .9em;padding-left:1.6em}
#doc li{margin:.3em 0}
#doc blockquote{margin:1em 0;padding:.55em 1em;border-left:3px solid var(--brand);
  background:color-mix(in srgb,var(--brand) 7%,transparent);border-radius:0 8px 8px 0;color:var(--muted);font-size:.92em}
#doc code{font-family:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-size:.88em;padding:.1em .35em;
  border-radius:5px;background:color-mix(in srgb,var(--ink) 8%,transparent)}
#doc pre{margin:.9em 0;padding:.8em 1em;border-radius:10px;overflow:auto;background:color-mix(in srgb,var(--ink) 7%,transparent)}
#doc pre code{padding:0;background:none;font-size:.82em;line-height:1.65}
#doc a{color:var(--brand);text-decoration:none}
#doc a:hover{text-decoration:underline}
#doc hr{border:0;border-top:1px solid var(--line);margin:1.4em 0}
#doc table{border-collapse:collapse;width:100%;margin:.9em 0;font-size:.85em}
#doc th,#doc td{border:1px solid var(--line);padding:.4em .6em;text-align:left;vertical-align:top}
#doc th{background:color-mix(in srgb,var(--ink) 5%,transparent)}
#doc .m{font-family:ui-monospace,Consolas,monospace;font-size:.9em;padding:.05em .3em;border-radius:4px;
  background:color-mix(in srgb,var(--brand) 10%,transparent)}
#doc .mb{display:block;font-family:ui-monospace,Consolas,monospace;font-size:.82em;padding:.7em .9em;margin:.9em 0;
  border-radius:8px;overflow:auto;white-space:pre-wrap;background:color-mix(in srgb,var(--brand) 8%,transparent)}
mark.bdhl{border-radius:3px;padding:.05em 0;color:inherit;cursor:pointer}
sup.bdnum{color:var(--brand);font-weight:700;font-size:.6em;cursor:pointer;padding:0 2px;vertical-align:super}
aside{width:320px;flex:none;border-left:1px solid var(--line);background:var(--paper);display:flex;flex-direction:column;min-height:0}
aside[hidden]{display:none}
.tabs{display:flex;gap:4px;padding:8px;border-bottom:1px solid var(--line)}
.tabs button{flex:1;border-color:transparent}
.tabs button[aria-selected=true]{background:color-mix(in srgb,var(--brand) 14%,transparent);color:var(--brand);font-weight:600}
.pane{flex:1;overflow:auto;padding:8px 10px 20px;display:none;flex-direction:column;gap:6px}
.pane[data-on]{display:flex}
.hint{font-size:11.5px;line-height:1.6;color:var(--muted);padding:2px 2px 6px}
.it{display:flex;gap:8px;padding:8px 9px;border-radius:9px;border:1px solid transparent;cursor:pointer;
  background:color-mix(in srgb,var(--ink) 4%,transparent)}
.it:hover{border-color:var(--line)}
.it i{flex:none;width:4px;border-radius:2px;align-self:stretch;min-height:18px}
.it .b{flex:1;min-width:0}
.it .s{font-size:12px;line-height:1.55;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.it .n{font-size:11.5px;line-height:1.55;color:var(--muted);white-space:pre-wrap}
.it button{padding:4px 7px;font-size:11px;align-self:flex-start}
#toc a{display:block;font-size:12.5px;line-height:1.6;color:var(--muted);text-decoration:none;padding:3px 6px;border-radius:6px}
#toc a:hover{background:color-mix(in srgb,var(--ink) 6%,transparent);color:var(--ink)}
#toc a.l3{padding-left:20px;font-size:12px}
#selbar{position:fixed;z-index:60;display:none;align-items:center;gap:6px;padding:6px 8px;border-radius:10px;
  background:var(--paper);border:1px solid var(--line);box-shadow:0 10px 28px rgba(0,0,0,.22);transform:translate(-50%,-125%)}
#selbar[data-on]{display:flex}
#pop{position:fixed;z-index:65;display:none;width:300px;max-width:88vw;padding:10px;border-radius:12px;
  background:var(--paper);border:1px solid var(--line);box-shadow:0 16px 40px rgba(0,0,0,.25);
  flex-direction:column;gap:8px}
#pop[data-on]{display:flex}
#pop textarea{width:100%;min-height:72px;resize:vertical;padding:7px 9px;border-radius:8px;font:inherit;font-size:13px;
  line-height:1.6;color:var(--ink);background:var(--bg);border:1px solid var(--line)}
#pop textarea:focus{outline:none;border-color:var(--brand)}
.row{display:flex;align-items:center;gap:6px}
.grow{flex:1}
#toast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:70;display:none;
  padding:8px 14px;border-radius:999px;background:var(--paper);border:1px solid var(--line);
  box-shadow:0 8px 24px rgba(0,0,0,.2);font-size:12.5px;color:var(--muted)}
#toast[data-on]{display:block}
/* ⭐ 2026-11-15：阅读助手（选中即问 / 翻译） */
#pet{position:fixed;right:20px;bottom:20px;z-index:55;display:flex;align-items:center;gap:6px;
  padding:9px 13px;border-radius:999px;background:var(--brand);border:1px solid var(--brand);color:#fff;
  box-shadow:0 8px 22px rgba(47,111,237,.35);cursor:pointer;font-size:13px;user-select:none}
#pet:hover{filter:brightness(1.08)}
#pet b{font-size:16px;line-height:1}
#askbox{position:fixed;right:20px;bottom:74px;z-index:56;width:min(400px,92vw);height:min(70vh,560px);max-height:min(70vh,560px);
  display:none;flex-direction:column;background:var(--paper);border:1px solid var(--line);border-radius:14px;
  box-shadow:0 18px 46px rgba(0,0,0,.28);overflow:hidden}
#askbox[data-on]{display:flex}
#askhead{flex:none;display:flex;align-items:center;gap:8px;padding:9px 11px;border-bottom:1px solid var(--line);font-size:13px;font-weight:600}
#askquote{flex:none;font-size:11.5px;line-height:1.55;color:var(--muted);padding:7px 11px;border-bottom:1px solid var(--line);
  background:color-mix(in srgb,var(--brand) 6%,transparent);max-height:88px;overflow:auto;display:none}
#askquote[data-on]{display:block}
#askmsgs{flex:1 1 auto;min-height:0;overflow:auto;padding:10px 11px;display:flex;flex-direction:column;gap:8px;
  overscroll-behavior:contain;scrollbar-gutter:stable}
.msg{max-width:92%;padding:7px 10px;border-radius:11px;font-size:12.5px;line-height:1.65;white-space:pre-wrap;word-break:break-word}
.msg.u{align-self:flex-end;background:color-mix(in srgb,var(--brand) 14%,transparent)}
.msg.a{align-self:flex-start;background:color-mix(in srgb,var(--ink) 6%,transparent)}
.msg.wait{color:var(--muted);font-size:11.5px}
.msg.streaming::after{content:'▍';display:inline-block;margin-left:1px;color:var(--brand);animation:bdblink 1s steps(1,end) infinite}
.msg code{font-family:ui-monospace,Consolas,monospace;font-size:.9em;padding:.05em .3em;border-radius:4px;
  background:color-mix(in srgb,var(--ink) 8%,transparent)}
@keyframes bdblink{50%{opacity:0}}
#askrow{flex:none;display:flex;gap:6px;padding:9px;border-top:1px solid var(--line)}
#askinput{flex:1;min-width:0;padding:7px 9px;border-radius:8px;border:1px solid var(--line);background:var(--bg);color:var(--ink);font:inherit;font-size:12.5px}
#askinput:focus{outline:none;border-color:var(--brand)}
#trbox{position:fixed;z-index:58;display:none;flex-direction:column;gap:7px;width:min(360px,90vw);padding:11px;
  background:var(--paper);border:1px solid var(--line);border-radius:12px;box-shadow:0 16px 40px rgba(0,0,0,.25)}
#trbox[data-on]{display:flex}
#trtext{font-size:13px;line-height:1.7;white-space:pre-wrap;max-height:260px;overflow:auto}
#trtext .dim{color:var(--muted);font-size:11.5px}
#trdoc{font-size:13px;line-height:1.85;white-space:pre-wrap;word-break:break-word;padding:4px 2px 20px;color:var(--ink)}
#trdoc .dim{color:var(--muted);font-size:11.5px}
#trdoc h2,#trdoc h3{font-size:1.1em;margin:.8em 0 .3em}
@media (max-width:880px){
  aside{position:fixed;right:0;top:49px;bottom:0;z-index:30;box-shadow:-12px 0 32px rgba(0,0,0,.18)}
  #meta{display:none}
  main{padding:14px 10px 60px}
  #doc{padding:1.4em 1.2em 2em;border-radius:0}
}
@media print{
  header,aside,#selbar,#pop,#toast,#askbox,#pet,#trbox{display:none!important}
  body{background:#fff}
  main{overflow:visible;padding:0}
  #doc{border:0;box-shadow:none;max-width:none;padding:0;font-size:12pt}
}
`

const PAGE_SCRIPT = function pageScript(DATA) {
  'use strict'
  var HL = { yellow: 'rgba(246,195,67,.42)', green: 'rgba(81,207,102,.34)', pink: 'rgba(240,101,149,.32)', blue: 'rgba(77,171,247,.34)' }
  var doc = document.getElementById('doc')
  var side = document.getElementById('side')
  var selbar = document.getElementById('selbar')
  var pop = document.getElementById('pop')
  var popText = document.getElementById('poptext')
  var toastEl = document.getElementById('toast')
  var countEl = document.getElementById('cnt')
  var zEl = document.getElementById('zp')
  var askbox = document.getElementById('askbox')
  var askmsgs = document.getElementById('askmsgs')
  var askinput = document.getElementById('askinput')
  var askquote = document.getElementById('askquote')
  var trbox = document.getElementById('trbox')
  var trtext = document.getElementById('trtext')
  var trdoc = document.getElementById('trdoc')
  var askSelText = ''
  var askAround = ''
  var trCache = ''
  var PRISTINE = doc.innerHTML
  var anns = Array.isArray(DATA.anns) ? DATA.anns.slice() : []
  var sel = null
  var popId = null
  var timer = null
  var scale = 1
  try { scale = Math.min(2, Math.max(0.8, Number(localStorage.getItem('bd-doc-scale')) || 1)) } catch (e) { scale = 1 }

  function fmt(t) { return String(t == null ? '' : t) }
  function toast(msg) {
    toastEl.textContent = msg
    toastEl.setAttribute('data-on', '')
    clearTimeout(toastEl._t)
    toastEl._t = setTimeout(function () { toastEl.removeAttribute('data-on') }, 1800)
  }
  function status(msg) {
    var el = document.getElementById('sv')
    if (el) el.textContent = msg
  }

  /* ⭐ 2026-11-15：阅读助手 / 翻译 */
  function postJson(kind, body) {
    var payload = body || {}
    if (!payload.key) payload.key = DATA.key
    return fetch(DATA.base + kind, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }).then(function (r) { return r.json() })
  }
  function appendMsg(cls, text) {
    var near = askmsgs.scrollHeight - askmsgs.scrollTop - askmsgs.clientHeight < 60
    var el = document.createElement('div')
    el.className = 'msg ' + cls
    el.textContent = String(text == null ? '' : text)
    askmsgs.appendChild(el)
    if (near) askmsgs.scrollTop = askmsgs.scrollHeight
    return el
  }
  function formatAnswer(el) {
    var t = String(el.textContent || '')
    var esc = t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    esc = esc.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    esc = esc.replace(/`([^`\n]+)`/g, '<code>$1</code>')
    el.innerHTML = esc
  }
  function openAsk(text, quote, around) {
    askSelText = String(text || '').trim()
    askAround = String(around || '').trim()
    if (quote) {
      askquote.textContent = '选中：' + String(quote).replace(/\s+/g, ' ').slice(0, 260)
      askquote.setAttribute('data-on', '')
    } else {
      askquote.textContent = ''
      askquote.removeAttribute('data-on')
    }
    askbox.setAttribute('data-on', '')
    setTimeout(function () { try { askinput.focus() } catch (e) { /* 忽略 */ } }, 40)
  }
  function sendAsk() {
    var q = String(askinput.value || '').trim()
    if (!q) return
    askinput.value = ''
    appendMsg('u', q)
    var ans = appendMsg('a', '')
    ans.classList.add('streaming')
    var wait = appendMsg('wait', '正在连接…')
    var payload = { key: DATA.key, text: askSelText, question: q, context: (DATA.title || '') + (askAround ? '\n\n' + askAround : '') }
    var done = false
    var finish = function () {
      if (done) return
      done = true
      ans.classList.remove('streaming')
      wait.remove()
      if (!String(ans.textContent || '').trim()) ans.textContent = '（没有回答）'
      else formatAnswer(ans)
    }
    var fallback = function (why) {
      if (done) return
      postJson('ask', payload).then(function (j) {
        if (j && j.ok) ans.textContent = j.text || '（没有回答）'
        else ans.textContent = '（没答上来：' + ((j && j.error) || why || '未知原因') + '）'
        finish()
      }).catch(function (e) {
        ans.textContent = '（连接断了：' + String(e && e.message ? e.message : e) + '）'
        finish()
      })
    }
    fetch(DATA.base + 'ask-stream', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }).then(function (res) {
      if (!res.ok || !res.body) throw new Error('HTTP ' + res.status)
      var reader = res.body.getReader()
      var dec = new TextDecoder()
      var buf = ''
      var handle = function (block) {
        var lines = block.split('\n')
        var data = lines.filter(function (l) { return l.indexOf('data:') === 0 }).map(function (l) { return l.slice(5).trim() }).join('\n')
        if (!data) return
        var j = null
        try { j = JSON.parse(data) } catch (e) { return }
        if (j.delta) { wait.remove(); ans.textContent += j.delta }
        if (j.error) { ans.textContent += '\n（出错：' + j.error + '）'; finish() }
        if (j.done) finish()
      }
      var pump = function () {
        reader.read().then(function (r) {
          if (r.done) { finish(); return }
          buf += dec.decode(r.value, { stream: true })
          var idx
          while ((idx = buf.indexOf('\n\n')) >= 0) {
            var block = buf.slice(0, idx)
            buf = buf.slice(idx + 2)
            handle(block)
          }
          if (askmsgs.scrollHeight - askmsgs.scrollTop - askmsgs.clientHeight < 60) askmsgs.scrollTop = askmsgs.scrollHeight
          pump()
        }).catch(function (e) {
          if (!done) { ans.textContent = ans.textContent || ('（连接断了：' + String(e && e.message ? e.message : e) + '）'); finish() }
        })
      }
      pump()
    }).catch(function (e) {
      wait.remove()
      ans.classList.remove('streaming')
      fallback(String(e && e.message ? e.message : e))
    })
  }
  function showTranslate(text, rect) {
    var t = String(text || '').trim()
    if (!t) { toast('先选中要翻译的段落'); return }
    trtext.innerHTML = '<span class="dim">翻译中…</span>'
    trbox.setAttribute('data-on', '')
    var x = Math.max(16, Math.min(window.innerWidth - 380, (rect ? rect.left : 120)))
    var y = Math.max(60, Math.min(window.innerHeight - 220, (rect ? rect.bottom + 8 : 140)))
    trbox.style.left = x + 'px'
    trbox.style.top = y + 'px'
    postJson('translate', { text: t, target: 'zh' }).then(function (j) {
      if (j && j.ok) trtext.textContent = j.text || '（空）'
      else trtext.textContent = '（没翻成：' + ((j && j.error) || '未知原因') + '）'
    }).catch(function (e) {
      trtext.textContent = '（连接断了：' + String(e && e.message ? e.message : e) + '）'
    })
  }
  function translateAll() {
    pickTab('tr')
    if (!side.hasAttribute('hidden')) { /* 已开 */ } else side.removeAttribute('hidden')
    if (trCache) { trdoc.textContent = trCache; return }
    trdoc.innerHTML = '<span class="dim">正在按段翻译全文…长文要等一会；可以先看原文。</span>'
    postJson('translate-doc', {}).then(function (j) {
      if (j && j.ok) { trCache = j.text || ''; trdoc.textContent = trCache || '（空）' }
      else trdoc.textContent = '（没翻成：' + ((j && j.error) || '未知原因') + '）'
    }).catch(function (e) {
      trdoc.textContent = '（连接断了：' + String(e && e.message ? e.message : e) + '）'
    })
  }

  /* —— 文本偏移：和页内那套完全一样，纯文本位置，加高亮不会让旧偏移失效 —— */
  function boundaryOffset(root, container, offset) {
    var total = 0
    var found = false
    function visit(node) {
      if (found) return
      if (node.nodeType === 3) {
        total += node === container ? Math.min(offset, node.nodeValue.length) : node.nodeValue.length
        if (node === container) found = true
        return
      }
      if (node.nodeType !== 1) return
      if (node === container) {
        var kids = node.childNodes
        for (var i = 0; i < offset && i < kids.length; i++) visit(kids[i])
        found = true
        return
      }
      for (var j = 0; j < node.childNodes.length; j++) { if (found) return; visit(node.childNodes[j]) }
    }
    visit(root)
    return total
  }

  function textNodes(root) {
    var out = []
    var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null)
    var acc = 0
    var n = w.nextNode()
    while (n) {
      var len = n.nodeValue ? n.nodeValue.length : 0
      if (len) out.push({ node: n, start: acc, end: acc + len })
      acc += len
      n = w.nextNode()
    }
    return out
  }

  function wrap(root, a) {
    if (!a || !(a.end > a.start)) return []
    var marks = []
    var recs = textNodes(root)
    for (var k = 0; k < recs.length; k++) {
      var rec = recs[k]
      var s = Math.max(a.start, rec.start)
      var e = Math.min(a.end, rec.end)
      if (s >= e) continue
      var node = rec.node
      if (s > rec.start) node = node.splitText(s - rec.start)
      var len = e - s
      if (len < node.nodeValue.length) node.splitText(len)
      var parent = node.parentNode
      if (!parent) continue
      var mark = document.createElement('mark')
      mark.className = 'bdhl'
      mark.setAttribute('data-ann', a.id)
      mark.style.background = HL[a.color] || HL.yellow
      if (a.note) mark.title = a.note
      parent.insertBefore(mark, node)
      mark.appendChild(node)
      marks.push(mark)
    }
    return marks
  }

  function repaint() {
    doc.innerHTML = PRISTINE
    for (var i = 0; i < anns.length; i++) {
      var a = anns[i]
      var marks = wrap(doc, a)
      if (!a.note || !marks.length) continue
      var sup = document.createElement('sup')
      sup.className = 'bdnum'
      sup.textContent = String(i + 1)
      sup.setAttribute('data-num', a.id)
      sup.title = a.note
      var last = marks[marks.length - 1]
      last.parentNode.insertBefore(sup, last.nextSibling)
    }
    countEl.textContent = String(anns.length)
    renderSide()
  }

  function renderSide() {
    var box = document.getElementById('annlist')
    var hint = document.getElementById('annhint')
    hint.textContent = anns.length ? anns.length + ' 条标注 —— 点一条跳过去，✕ 删掉' : '选中正文里的句子，就能高亮或写批注。'
    box.innerHTML = ''
    for (var i = 0; i < anns.length; i++) {
      (function (a) {
        var it = document.createElement('div')
        it.className = 'it'
        var dot = document.createElement('i')
        dot.style.background = HL[a.color] || HL.yellow
        var body = document.createElement('div')
        body.className = 'b'
        var snip = document.createElement('div')
        snip.className = 's'
        snip.textContent = (i + 1) + '. ' + (a.text || '（原文已改）')
        body.appendChild(snip)
        if (a.note) {
          var note = document.createElement('div')
          note.className = 'n'
          note.textContent = a.note
          body.appendChild(note)
        }
        var del = document.createElement('button')
        del.textContent = '✕'
        del.title = '删除这条标注'
        del.onclick = function (ev) {
          ev.stopPropagation()
          removeAnn(a.id)
        }
        it.appendChild(dot)
        it.appendChild(body)
        it.appendChild(del)
        it.onclick = function () { jump(a.id) }
        box.appendChild(it)
      })(anns[i])
    }
  }

  function jump(id) {
    var el = doc.querySelector('mark[data-ann="' + id + '"]')
    if (!el) return
    try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }) } catch (e) { el.scrollIntoView() }
    if (el.animate) {
      el.animate([{ boxShadow: '0 0 0 3px rgba(47,111,237,.85)' }, { boxShadow: '0 0 0 3px rgba(47,111,237,0)' }], { duration: 1100 })
    }
  }

  /* —— 保存：本地服务那把文件写进 bili-duty/annotations.json —— */
  function save() {
    clearTimeout(timer)
    status('保存中…')
    timer = setTimeout(flush, 300)
  }
  function flush() {
    clearTimeout(timer)
    timer = null
    try {
      fetch(DATA.base + 'anns', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key: DATA.key, anns: anns }),
      }).then(function (r) { return r.json() }).then(function (j) {
        status(j && j.ok ? '已保存' : '没保存上')
      }).catch(function () { status('没保存上（连接断了）') })
    } catch (e) { status('没保存上') }
  }

  function removeAnn(id) {
    anns = anns.filter(function (a) { return a.id !== id })
    if (popId === id) closePop()
    repaint()
    save()
  }

  function addAnn(color, note, edit) {
    if (!sel) return
    var at = { x: sel.x, y: sel.y }
    var start = sel.start
    var end = sel.end
    var noteText = fmt(note)
    var rest = []
    for (var i = 0; i < anns.length; i++) {
      var o = anns[i]
      if (o.end <= start || o.start >= end) { rest.push(o); continue }
      start = Math.min(start, o.start)
      end = Math.max(end, o.end)
      if (o.note && noteText.indexOf(o.note) < 0) noteText = noteText ? noteText + '\n——\n' + o.note : o.note
    }
    var text = fmt((doc.textContent || '').slice(start, end)).replace(/\s+/g, ' ').trim().slice(0, 240)
    var ann = {
      id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      start: start, end: end, color: color, note: noteText, text: text, at: Date.now(),
    }
    rest.push(ann)
    rest.sort(function (x, y) { return x.start - y.start })
    anns = rest
    hideSelbar()
    try { window.getSelection().removeAllRanges() } catch (e) { /* 忽略 */ }
    repaint()
    save()
    if (noteText || edit) openPop(ann.id, noteText, at.x, at.y)
  }

  /* —— 选区工具条 —— */
  function hideSelbar() {
    sel = null
    selbar.removeAttribute('data-on')
  }
  function showSelbar() {
    var s = window.getSelection()
    if (!s || !s.rangeCount || s.isCollapsed) return hideSelbar()
    var r = s.getRangeAt(0)
    if (!doc.contains(r.commonAncestorContainer)) return hideSelbar()
    var start = boundaryOffset(doc, r.startContainer, r.startOffset)
    var end = boundaryOffset(doc, r.endContainer, r.endOffset)
    if (end - start < 1) return hideSelbar()
    var box = r.getBoundingClientRect()
    sel = {
      start: start, end: end,
      text: String(s.toString() || '').trim(),
      rect: box,
      x: Math.max(80, Math.min(window.innerWidth - 80, box.left + box.width / 2)),
      y: Math.max(60, box.top),
    }
    selbar.style.left = sel.x + 'px'
    selbar.style.top = sel.y + 'px'
    selbar.setAttribute('data-on', '')
  }

  /* —— 批注编辑框 —— */
  function openPop(id, text, x, y) {
    popId = id
    popText.value = text || ''
    pop.style.left = Math.max(150, Math.min(window.innerWidth - 160, x || 200)) + 'px'
    pop.style.top = Math.max(70, y || 120) + 'px'
    pop.setAttribute('data-on', '')
    setTimeout(function () { try { popText.focus() } catch (e) { /* 忽略 */ } }, 30)
  }
  function closePop() {
    popId = null
    pop.removeAttribute('data-on')
  }
  function savePop() {
    if (!popId) return closePop()
    for (var i = 0; i < anns.length; i++) if (anns[i].id === popId) anns[i].note = popText.value
    closePop()
    repaint()
    save()
  }

  /* —— 缩放 —— */
  function setScale(v) {
    scale = Math.min(2, Math.max(0.8, Math.round(v * 10) / 10))
    document.documentElement.style.setProperty('--dz', String(scale))
    zEl.textContent = Math.round(scale * 100) + '%'
    try { localStorage.setItem('bd-doc-scale', String(scale)) } catch (e) { /* 忽略 */ }
  }

  /* —— 事件 —— */
  doc.addEventListener('mouseup', function () { setTimeout(showSelbar, 0) })
  doc.addEventListener('mousedown', function () { if (popId) closePop() })
  doc.addEventListener('click', function (e) {
    var t = e.target
    var hit = t && t.closest ? t.closest('mark[data-ann],sup[data-num]') : null
    if (!hit) return
    var id = hit.getAttribute('data-ann') || hit.getAttribute('data-num')
    var a = null
    for (var i = 0; i < anns.length; i++) if (anns[i].id === id) a = anns[i]
    if (!a) return
    var box = hit.getBoundingClientRect()
    openPop(id, a.note, box.left + box.width / 2, box.top)
  })

  document.getElementById('swatches').addEventListener('mousedown', function (e) { e.preventDefault() })
  document.getElementById('swatches').addEventListener('click', function (e) {
    var c = e.target && e.target.getAttribute('data-color')
    if (c) addAnn(c, '', false)
  })
  selbar.addEventListener('mousedown', function (e) { e.preventDefault() })
  selbar.addEventListener('click', function (e) {
    var c = e.target && e.target.getAttribute('data-color')
    if (c) addAnn(c, '', false)
  })
  document.getElementById('btnNote').addEventListener('mousedown', function (e) { e.preventDefault() })
  document.getElementById('btnNote').addEventListener('click', function () { addAnn('yellow', '', true) })
  document.getElementById('btnTrans').addEventListener('mousedown', function (e) { e.preventDefault() })
  document.getElementById('btnTrans').addEventListener('click', function () {
    if (!sel) return
    showTranslate(sel.text, sel.rect)
  })
  document.getElementById('btnAsk').addEventListener('mousedown', function (e) { e.preventDefault() })
  document.getElementById('btnAsk').addEventListener('click', function () {
    if (!sel) return openAsk('', '')
    var all = doc.textContent || ''
    var around = all.slice(Math.max(0, sel.start - 900), Math.min(all.length, sel.end + 900))
    openAsk(sel.text, sel.text, around)
    hideSelbar()
    try { window.getSelection().removeAllRanges() } catch (e) { /* 忽略 */ }
  })
  document.getElementById('pet').addEventListener('click', function () { openAsk('', '') })
  document.getElementById('askSend').addEventListener('click', sendAsk)
  askinput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); sendAsk() }
  })
  document.getElementById('askClose').addEventListener('click', function () { askbox.removeAttribute('data-on') })
  document.getElementById('trClose').addEventListener('click', function () { trbox.removeAttribute('data-on') })
  document.getElementById('trCopy').addEventListener('click', function () {
    var t = trtext.textContent || ''
    if (!t) return
    try { navigator.clipboard.writeText(t).then(function () { toast('已复制译文') }) } catch (e) { toast('复制失败') }
  })
  document.getElementById('btnCancelSel').addEventListener('click', function () {
    hideSelbar()
    try { window.getSelection().removeAllRanges() } catch (e) { /* 忽略 */ }
  })
  document.getElementById('btnSavePop').addEventListener('click', savePop)
  document.getElementById('btnClosePop').addEventListener('click', closePop)
  document.getElementById('btnDelPop').addEventListener('click', function () { if (popId) removeAnn(popId) })
  popText.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); savePop() }
  })

  document.getElementById('zi').addEventListener('click', function () { setScale(scale + 0.1) })
  document.getElementById('zo').addEventListener('click', function () { setScale(scale - 0.1) })
  zEl.addEventListener('click', function () { setScale(1) })
  document.getElementById('btnPrint').addEventListener('click', function () { window.print() })
  document.getElementById('btnTransAll').addEventListener('click', translateAll)
  document.getElementById('btnSide').addEventListener('click', function () {
    if (side.hasAttribute('hidden')) side.removeAttribute('hidden')
    else side.setAttribute('hidden', '')
  })
  document.getElementById('btnClose').addEventListener('click', function () {
    try { window.close() } catch (e) { /* 忽略 */ }
  })

  var tabAnn = document.getElementById('tabAnn')
  var tabToc = document.getElementById('tabToc')
  var tabTr = document.getElementById('tabTr')
  function pickTab(which) {
    var onAnn = which === 'ann'
    var onToc = which === 'toc'
    var onTr = which === 'tr'
    tabAnn.setAttribute('aria-selected', onAnn ? 'true' : 'false')
    tabToc.setAttribute('aria-selected', onToc ? 'true' : 'false')
    tabTr.setAttribute('aria-selected', onTr ? 'true' : 'false')
    document.getElementById('paneAnn').toggleAttribute('data-on', onAnn)
    document.getElementById('paneToc').toggleAttribute('data-on', onToc)
    document.getElementById('paneTr').toggleAttribute('data-on', onTr)
  }
  tabAnn.addEventListener('click', function () { pickTab('ann') })
  tabToc.addEventListener('click', function () { pickTab('toc') })
  tabTr.addEventListener('click', function () { pickTab('tr') })

  document.addEventListener('keydown', function (e) {
    var mod = e.ctrlKey || e.metaKey
    if (e.key === 'Escape') {
      if (trbox.hasAttribute('data-on')) { trbox.removeAttribute('data-on'); return }
      if (askbox.hasAttribute('data-on')) { askbox.removeAttribute('data-on'); return }
      if (popId) return closePop()
      if (sel) return hideSelbar()
      return
    }
    if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); setScale(scale + 0.1) }
    if (mod && e.key === '-') { e.preventDefault(); setScale(scale - 0.1) }
    if (mod && e.key === '0') { e.preventDefault(); setScale(1) }
  })

  window.addEventListener('pagehide', function () {
    if (timer) {
      try {
        navigator.sendBeacon(DATA.base + 'anns', new Blob([JSON.stringify({ key: DATA.key, anns: anns })], { type: 'application/json' }))
      } catch (e) { /* 忽略 */ }
    }
  })

  setScale(scale)
  repaint()
  status('')
}

const pageHtml = ({ key, title, meta, html, anns, token, toc }) => {
  const data = {
    key,
    title,
    base: '/d/' + token + '/',
    anns: sanitizeAnns(anns),
  }
  const json = JSON.stringify(data).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
  const isPaper = Boolean(meta?.paper)
  const authors = Array.isArray(meta?.authors) ? meta.authors.join('、') : meta?.authors
  const metaBits = (isPaper
    ? [authors, meta?.year, meta?.journal, meta?.citations ? meta.citations + ' 次引用' : '', meta?.kind === 'note' ? '分析笔记' : '论文原文']
    : [meta?.date, meta?.category, meta?.topic, meta?.minutes ? meta.minutes + ' 分钟' : '', meta?.up ? 'UP：' + meta.up : ''])
    .map((x) => String(x || '').trim()).filter(Boolean)
  const link = isPaper ? String(meta?.url || '') : (meta?.bvid ? 'https://www.bilibili.com/video/' + String(meta.bvid) : '')
  const linkText = isPaper ? '原文 ↗' : '原视频 ↗'
  const tocHtml = (toc || []).map((x) => '<a class="l' + x.level + '" href="#' + esc(x.id) + '">' + esc(x.text) + '</a>').join('')
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>' + esc(title) + (isPaper ? ' · 论文学习' : ' · B站学习内容') + '</title>'
    + '<style>' + CSS + '</style></head><body>'
    + '<header>'
    + '<div id="ttl" title="' + esc(key) + '">' + esc(title) + '</div>'
    + '<div id="meta">' + metaBits.map((x) => esc(x)).join(' · ') + (link ? ' · <a href="' + esc(link) + '" target="_blank" rel="noreferrer">' + linkText + '</a>' : '') + '</div>'
    + '<div class="tools">'
    + '<button id="zo" title="缩小（Ctrl -）">A−</button>'
    + '<span id="zp" title="点一下回到 100%">100%</span>'
    + '<button id="zi" title="放大（Ctrl +）">A+</button>'
    + '<span id="swatches" style="display:flex;gap:4px;margin:0 4px">'
    + ['yellow', 'green', 'pink', 'blue'].map((c) => '<button class="sw" data-color="' + c + '" title="高亮" style="background:' + { yellow: 'rgba(246,195,67,.75)', green: 'rgba(81,207,102,.6)', pink: 'rgba(240,101,149,.55)', blue: 'rgba(77,171,247,.6)' }[c] + '"></button>').join('')
    + '</span>'
    + '<button id="btnSide" title="批注 / 目录 / 译文">批注 <b id="cnt">0</b></button>'
    + '<button id="btnTransAll" title="翻译全文（在右侧显示译文）">译全文</button>'
    + '<button id="btnPrint" title="打印 / 存成 PDF">打印</button>'
    + '<span id="sv" style="font-size:11px;color:var(--muted);min-width:52px;text-align:right"></span>'
    + '<button id="btnClose" title="关闭窗口">关闭</button>'
    + '</div></header>'
    + '<div id="wrap"><main><article id="doc">' + html + '</article></main>'
    + '<aside id="side" hidden><div class="tabs">'
    + '<button id="tabAnn" aria-selected="true">批注</button>'
    + '<button id="tabToc" aria-selected="false">目录</button>'
    + '<button id="tabTr" aria-selected="false">译文</button>'
    + '</div>'
    + '<div class="pane" id="paneAnn" data-on><div class="hint" id="annhint">选中正文里的句子，就能高亮或写批注。</div><div id="annlist" style="display:flex;flex-direction:column;gap:6px"></div></div>'
    + '<div class="pane" id="paneToc"><nav id="toc">' + (tocHtml || '<div class="hint">这篇没有小标题。</div>') + '</nav></div>'
    + '<div class="pane" id="paneTr"><div class="hint">全文翻译（按段）—— 点顶部「译全文」开始；长文要等一会。</div><div id="trdoc"></div></div>'
    + '</aside></div>'
    + '<div id="selbar"><div style="display:flex;gap:4px">'
    + ['yellow', 'green', 'pink', 'blue'].map((c) => '<button class="sw" data-color="' + c + '" title="高亮" style="background:' + { yellow: 'rgba(246,195,67,.75)', green: 'rgba(81,207,102,.6)', pink: 'rgba(240,101,149,.55)', blue: 'rgba(77,171,247,.6)' }[c] + '"></button>').join('')
    + '</div><button id="btnNote" title="给这段写批注">✎ 批注</button><button id="btnTrans" title="翻译这段">译</button><button id="btnAsk" title="选中这段问助手">问</button><button id="btnCancelSel">×</button></div>'
    + '<div id="pop"><div style="font-size:11px;color:var(--muted)">批注（Esc 取消，Ctrl+Enter 保存）</div>'
    + '<textarea id="poptext" placeholder="写点什么：为什么要划这一段？"></textarea>'
    + '<div class="row"><button class="pri" id="btnSavePop">保存</button><button id="btnClosePop">取消</button>'
    + '<span class="grow"></span><button id="btnDelPop">删掉高亮</button></div></div>'
    + '<div id="pet" title="选中正文问我；也可以直接点开聊天"><b>🐟</b><span>问我</span></div>'
    + '<div id="askbox"><div id="askhead"><b>阅读助手</b><span class="grow"></span><button id="askClose">×</button></div>'
    + '<div id="askquote"></div><div id="askmsgs"></div>'
    + '<div id="askrow"><input id="askinput" placeholder="问点什么…（Enter 发送）"><button id="askSend" class="pri">发送</button></div></div>'
    + '<div id="trbox"><div class="hint" id="trhint">翻译选中段落</div><div id="trtext"></div>'
    + '<div class="row"><button id="trCopy">复制</button><button id="trClose">×</button></div></div>'
    + '<div id="toast"></div>'
    + '<script>window.__BD_DOC__=' + json + ';(' + PAGE_SCRIPT.toString() + ')(window.__BD_DOC__);</script>'
    + '</body></html>'
}

/* ───────────────────────── 本地小服务 ───────────────────────── */

const TOKEN_TTL = 12 * 3600 * 1000

export function createDocWindowServer({ getDoc, getAnns, setAnns, log, translate, ask, askStream }) {
  const tokens = new Map()
  let server = null
  let port = 0
  let starting = null

  const mint = () => {
    const t = randomBytes(16).toString('hex')
    tokens.set(t, Date.now())
    if (tokens.size > 60) {
      const old = [...tokens.entries()].sort((a, b) => a[1] - b[1]).slice(0, tokens.size - 60)
      for (const [k] of old) tokens.delete(k)
    }
    return t
  }
  const tokenOk = (t) => {
    const at = tokens.get(t)
    if (!at) return false
    if (Date.now() - at > TOKEN_TTL) { tokens.delete(t); return false }
    return true
  }

  const readBody = (req, limit = 4_000_000) => new Promise((resolve) => {
    let data = ''
    let done = false
    const finish = (v) => { if (!done) { done = true; resolve(v) } }
    req.on('data', (c) => { data += c; if (data.length > limit) { data = ''; finish(null); req.destroy() } })
    req.on('end', () => { try { finish(JSON.parse(data || '{}')) } catch { finish(null) } })
    req.on('error', () => finish(null))
  })

  const json = (res, code, obj) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(obj))
  }
  const cleanKey = (raw) => {
    const s = String(raw || '').trim()
    if (/^paper:[A-Za-z0-9_-]{1,80}:(paper|note)$/.test(s)) return s
    const name = s.split(/[\\/]/).pop() || ''
    return /^[^\\/:*?"<>|]+\.md$/.test(name) ? name : ''
  }

  const handle = async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const m = /^\/d\/([0-9a-f]{32})\/(doc|anns|translate|ask|ask-stream|translate-doc)$/.exec(url.pathname)
    if (!m) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('not found'); return }
    if (!tokenOk(m[1])) { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }); res.end('这个链接已经失效，回到「B站学习内容 / 论文学习」重新打开'); return }
    const kind = m[2]
    const file = cleanKey(url.searchParams.get('key') || url.searchParams.get('file'))

    if (kind === 'ask-stream') {
      if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'method' })
      const body = await readBody(req, 1_000_000)
      if (!body) return json(res, 400, { ok: false, error: '请求内容不合法' })
      if (typeof askStream !== 'function') return json(res, 503, { ok: false, error: '流式问答服务没接上' })
      const text = String(body.text || '').slice(0, 12000)
      const question = String(body.question || '').slice(0, 2000)
      const context = String(body.context || '').slice(0, 12000)
      if (!question && !text) return json(res, 400, { ok: false, error: '想问什么？' })
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      })
      try { res.flushHeaders?.() } catch { /* 忽略 */ }
      let closed = false
      res.on('close', () => { closed = true })
      const send = (obj) => { if (!closed) { try { res.write('data: ' + JSON.stringify(obj) + '\n\n') } catch { closed = true } } }
      try {
        await askStream({ text, question, context, key: file }, (delta) => { if (delta) send({ delta }) })
        send({ done: true })
      } catch (e) {
        log('窗口 ask-stream 失败：' + String(e?.message ?? e))
        send({ error: String(e?.message ?? e).slice(0, 500) })
      }
      try { res.end() } catch { /* 忽略 */ }
      return
    }

    if (kind === 'translate' || kind === 'ask' || kind === 'translate-doc') {
      if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'method' })
      const body = await readBody(req, 1_000_000)
      if (!body) return json(res, 400, { ok: false, error: '请求内容不合法' })
      const text = String(body.text || '').slice(0, 12000)
      if (kind === 'translate' && !text.trim()) return json(res, 400, { ok: false, error: '没有选中文字' })
      if (kind === 'ask' && !text.trim() && !String(body.question || '').trim()) return json(res, 400, { ok: false, error: '想问什么？' })
      try {
        if (kind === 'translate') {
          if (typeof translate !== 'function') return json(res, 503, { ok: false, error: '翻译服务没接上' })
          const out = await translate(text, String(body.target || 'zh'))
          return json(res, 200, { ok: true, text: String(out || '') })
        }
        if (kind === 'translate-doc') {
          if (typeof translate !== 'function') return json(res, 503, { ok: false, error: '翻译服务没接上' })
          const doc = getDoc(cleanKey(body.key) || file)
          if (!doc || !doc.text) return json(res, 404, { ok: false, error: '文档不见了' })
          const full = stripMeta(doc.text).slice(0, 60000)
          const chunks = []
          let buf = ''
          for (const para of full.split(/\n{2,}/)) {
            if ((buf + '\n\n' + para).length > 2600 && buf) { chunks.push(buf); buf = para }
            else buf = buf ? buf + '\n\n' + para : para
          }
          if (buf) chunks.push(buf)
          const out = []
          for (const ch of chunks) out.push(await translate(ch, 'zh'))
          return json(res, 200, { ok: true, text: out.join('\n\n'), chunks: chunks.length })
        }
        if (typeof ask !== 'function') return json(res, 503, { ok: false, error: '问答服务没接上' })
        const question = String(body.question || '解释这段').slice(0, 2000)
        const context = String(body.context || '').slice(0, 12000)
        const out = await ask({ text, question, context, key: file })
        return json(res, 200, { ok: true, text: String(out || '') })
      } catch (e) {
        log('窗口 ' + kind + ' 失败：' + String(e?.message ?? e))
        return json(res, 500, { ok: false, error: String(e?.message ?? e).slice(0, 500) })
      }
    }

    if (kind === 'anns') {
      if (req.method === 'GET') return json(res, 200, { ok: true, key: file, anns: sanitizeAnns(getAnns(file)) })
      if (req.method === 'POST') {
        const body = await readBody(req)
        const target = cleanKey(body && (body.key || body.file)) || file
        if (!target || !body) return json(res, 400, { ok: false, error: '文件名不合法' })
        try {
          const list = sanitizeAnns(body.anns)
          setAnns(target, list)
          return json(res, 200, { ok: true, count: list.length })
        } catch (e) {
          return json(res, 500, { ok: false, error: String(e?.message ?? e) })
        }
      }
      return json(res, 405, { ok: false, error: 'method' })
    }

    // doc
    if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'method' })
    if (!file) { res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }); res.end('文件名不合法'); return }
    let doc = null
    try { doc = getDoc(file) } catch (e) { log('读文档失败：' + String(e?.message ?? e)) }
    if (!doc || !doc.text) {
      res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' })
      res.end('<!doctype html><meta charset="utf-8"><body style="font:16px sans-serif;padding:40px">这份内容不见了（' + esc(file) + '）。</body>')
      return
    }
    const body = stripMeta(doc.text)
    const prefix = 'bd-' + randomBytes(3).toString('hex')
    const r = renderMarkdown(body, prefix)
    const title = String(doc.meta?.title || '').trim() || (String(doc.text).split('\n').find((l) => /^#\s+\S/.test(l)) || '').replace(/^#\s+/, '').trim() || file
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    res.end(pageHtml({ key: file, title, meta: doc.meta || {}, html: r.html, toc: r.toc, anns: getAnns(file), token: m[1] }))
  }

  const start = () => {
    if (server) return Promise.resolve()
    if (starting) return starting
    starting = new Promise((resolve, reject) => {
      const s = createServer((req, res) => {
        handle(req, res).catch((e) => {
          try { res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }); res.end('err') } catch { /* 忽略 */ }
          try { log('窗口页出错：' + String(e?.message ?? e)) } catch { /* 忽略 */ }
        })
      })
      s.on('error', (e) => { starting = null; reject(e) })
      s.listen(0, '127.0.0.1', () => {
        server = s
        port = s.address().port
        try { s.unref() } catch { /* 忽略 */ }
        log('文档窗口服务已起：127.0.0.1:' + port)
        resolve()
      })
    })
    return starting
  }

  return {
    /** 生成一个这一篇的窗口地址（服务按需启动） */
    async urlFor(key) {
      await start()
      return 'http://127.0.0.1:' + port + '/d/' + mint() + '/doc?key=' + encodeURIComponent(key)
    },
    close() {
      if (!server) return
      try { server.close() } catch { /* 忽略 */ }
      server = null
      port = 0
      starting = null
      tokens.clear()
    },
    get port() { return port },
  }
}

/** 用系统里能开「像文档一样的窗口」的浏览器打开；找不到就退回默认浏览器 */
export function launchDocWindow(url, log) {
  const candidates = [
    ['msedge', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'],
    ['msedge', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'],
    ['chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'],
    ['chrome', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'],
  ]
  for (const [name, exe] of candidates) {
    if (!existsSync(exe)) continue
    try {
      const child = spawn(exe, ['--app=' + url, '--window-size=1180,900'], { detached: true, stdio: 'ignore' })
      child.on('error', () => { /* 起不来就走下面的兜底 */ })
      child.unref()
      log('文档窗口：用 ' + name + ' --app 打开')
      return { ok: true, via: name }
    } catch { /* 试下一个 */ }
  }
  try {
    if (process.platform === 'win32') {
      const child = spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' })
      child.on('error', () => {})
      child.unref()
      log('文档窗口：用默认浏览器打开')
      return { ok: true, via: 'default' }
    }
    const opener = process.platform === 'darwin' ? 'open' : 'xdg-open'
    const child = spawn(opener, [url], { detached: true, stdio: 'ignore' })
    child.on('error', () => {})
    child.unref()
    return { ok: true, via: 'default' }
  } catch (e) {
    log('文档窗口打开失败：' + String(e?.message ?? e))
    return { ok: false, error: String(e?.message ?? e) }
  }
}
