/**
 * dsh-bili-scroll —— 浏览器半端（**设置在「设置」里的一页**）
 * ============================================================================
 * ⭐ **client bundle 不是 ESM，是自注册脚本**（2026-10-14 从官方包里挖到的约定）：
 *
 *     window.__ModuleLoader__.load({
 *       id: '<包名>',                       // 必须等于 package.json 的 name
 *       factory: (require) => { ... return { inject: [...], apply(ctx) {...} } },
 *     })
 *
 * ⭐ **怎么进「设置」**（抄第三方插件 `dsh-meme/client.js`，2026-10-14 使用者指出位置不对后才查到）：
 *
 *     const slots = ctx.get('slots')
 *     slots.inject('settings.section', () => slots.register(
 *       { name: 'settings.section', id: 'bili-scroll', order: 30, label: '科研助手配置' },   // label = 左侧导航那一项
 *       () => h(Panel),
 *     ))
 *
 *   ⇒ **别自己糊一个标题栏按钮 + 全屏 overlay** ✗（第一版就是这么干的，使用者一眼看出"跟别的插件不一样"）。
 *
 * 这一页要满足使用者 2026-10-14 说的形状：
 *   · **总开关 → 打开之后下面才展开子开关**（峰谷自动刷 → 中午 / 晚上）
 *   · **数字项要能自己填**（定量刷：每天几条）
 *   · **账号绑定必须在设置页里**（扫码登录 + 二维码直接显示在页里）
 *   · 会发东西出去的（自动评论）、要下大模型的（本地转写）**默认关**
 * ============================================================================
 */
window.__ModuleLoader__.load({
  id: 'dsh-bili-scroll',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement

    const API = '/api/bili-duty'
    /* ⚠️ 原来 jget/jpost 直接 .json()、从不看 res.ok ⇒ HTTP 500 的 {ok:false,error}
     *    会被调用方当成「已保存 / 成功」，绿色提示把故障盖掉。（2026-10-16 审查修） */
    const asJson = async (res) => {
      if (res.ok) return res.json()
      const why = res.status === 401 ? '（未登录 / 没权限）' : res.status === 403 ? '（被宿主拦了）' : ''
      throw new Error('HTTP ' + res.status + why)
    }
    // ⭐ 2026-11-09：no-store —— 学习报告读的是 /notes 和 /note，浏览器缓存会让人看到旧目录（旧标题）
    const jget = async (p) => asJson(await fetch(API + p, { credentials: 'same-origin', cache: 'no-store' }))
    const jpost = async (p, body) => asJson(await fetch(API + p, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {}),
    }))

    /* ⭐ 2026-10-25（本人反馈：「把工作区改了，标签还在旧工作区」）：
       「刷过的视频」tab 是按「会话属于哪个工作区」动态注册的，结果缓存在这里。
       以前缓存**永不过期、也不失效** ⇒ 改了工作区设置之后，老会话的旧结论一直留着，
       tab 就还挂在旧工作区。
       现在：缓存带 TTL；设置保存、窗口重新获得焦点、每 15 秒兜底轮询都会 `bumpScope()`
       —— 清缓存 + 让所有探针重查（一次本地 GET，很便宜）。 */
    const scopeCache = new Map()          // sessionId -> { v: boolean, at: number }
    const SCOPE_TTL = 20_000
    const scopeSubs = new Set()           // 探针注册的"请重查"回调
    const bumpScope = () => {
      scopeCache.clear()
      for (const fn of [...scopeSubs]) { try { fn() } catch { /* 单个探针报错不影响别的 */ } }
    }

    const CSS = `
[data-bd-page]{display:flex;flex-direction:column;gap:18px;padding:2px 2px 8px;max-width:640px;}
    [data-bd-page][data-bd-wide]{max-width:none;width:100%;}
    [data-bd-page][data-bd-wide] [data-bd-list]{grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px;}
[data-bd-sec]{display:flex;flex-direction:column;gap:8px;}
[data-bd-h]{font-size:11px;font-weight:600;letter-spacing:.04em;color:var(--dsw-alias-label-tertiary,#9aa0a6);}
[data-bd-row]{display:flex;align-items:center;gap:10px;flex-wrap:wrap;}
[data-bd-grow]{flex:1;min-width:0;}
[data-bd-label]{font-size:13px;}
[data-bd-note]{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary,#9aa0a6);}
[data-bd-sw]{flex:none;width:38px;height:22px;border-radius:11px;border:0;cursor:pointer;position:relative;
  background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.35));transition:background .15s;padding:0;}
[data-bd-sw][data-on]{background:#3b82f6;}
[data-bd-sw] i{position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;
  transition:left .15s;display:block;}
[data-bd-sw][data-on] i{left:19px;}
[data-bd-sw][disabled]{opacity:.45;cursor:default;}
[data-bd-sub]{margin-left:14px;padding-left:12px;border-left:2px solid var(--dsw-alias-bg-layer-3,rgba(255,255,255,.1));
  display:flex;flex-direction:column;gap:10px;}
[data-bd-input]{width:100%;box-sizing:border-box;padding:7px 9px;border-radius:8px;font-size:12px;
  border:1px solid var(--dsw-alias-bg-layer-3,rgba(255,255,255,.14));
  background:var(--dsw-alias-bg-layer-4,rgba(128,128,128,.12));color:inherit;font-family:inherit;}
[data-bd-input]:focus{outline:none;border-color:#3b82f6;}
/* ⭐ 2026-10-23（本人反馈：「设置的菜单在深色模式下是白的，看不见字」）：
   原生 <select> 展开的那个**弹出菜单**不走页面的深色主题 —— 它按浏览器/系统的浅色调色板画白底，
   而选项文字继承的是页面颜色（深色主题下是白的）⇒ **白底白字，看不见** ✗。
   光给 select 设 background 不够（弹出层不看它），必须把 option / optgroup 的底色和字色都钉死；
   值成对取主题变量（拿不到就退回浅底深字，两边主题都可读）。 */
select[data-bd-input]{color-scheme:light dark;}
select[data-bd-input] option,select[data-bd-input] optgroup{
  background-color:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1a1a1a);}
[data-bd-num]{width:88px;text-align:center;}
[data-bd-btn]{padding:7px 12px;border-radius:8px;font-size:12px;cursor:pointer;font-family:inherit;white-space:nowrap;
  border:1px solid var(--dsw-alias-bg-layer-3,rgba(255,255,255,.16));
  background:var(--dsw-alias-bg-layer-4,rgba(128,128,128,.14));color:inherit;}
[data-bd-btn]:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.24));}
[data-bd-btn][data-primary]{background:#3b82f6;border-color:#3b82f6;color:#fff;}
[data-bd-btn][disabled]{opacity:.5;cursor:default;}
[data-bd-msg]{font-size:11px;line-height:16px;padding:7px 9px;border-radius:8px;word-break:break-all;
  background:var(--dsw-alias-bg-layer-4,rgba(128,128,128,.12));color:var(--dsw-alias-label-tertiary,#9aa0a6);}
[data-bd-msg][data-warn]{color:#f59e0b;}
[data-bd-msgbar]{position:sticky;top:0;z-index:6;background:var(--dsw-alias-bg-base,#151a24);box-shadow:0 1px 0 var(--dsw-alias-bg-layer-2,#2a3140);margin-bottom:4px;}
[data-bd-msg][data-good]{color:#22c55e;}
[data-bd-qr]{display:flex;gap:14px;align-items:flex-start;}
[data-bd-qr] img{width:150px;height:150px;border-radius:8px;background:#fff;padding:6px;}
[data-bd-pre]{margin:6px 0 0;padding:8px 9px;border-radius:8px;max-height:170px;overflow:auto;font-size:11px;
  line-height:15px;white-space:pre-wrap;word-break:break-all;
  background:var(--dsw-alias-bg-layer-4,rgba(0,0,0,.25));color:var(--dsw-alias-label-secondary,#c9ccd1);}
/* ⭐⭐ 2026-11-09：学习报告重做 —— 左边「好选」，右边「好读」 */
[data-bd-study]{display:grid;grid-template-columns:minmax(220px,300px) minmax(0,1fr);gap:14px;align-items:start;width:100%;}
[data-bd-study-side]{display:flex;flex-direction:column;gap:8px;min-width:0;position:sticky;top:8px;
  border:1px solid var(--dsw-alias-bg-layer-3,rgba(127,127,127,.22));border-radius:14px;
  background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.06));padding:10px;}
[data-bd-study-list]{display:flex;flex-direction:column;gap:6px;overflow:auto;max-height:min(60vh,600px);padding-right:2px;}
[data-bd-card]{display:flex;flex-direction:column;gap:3px;padding:9px 11px;border-radius:10px;cursor:pointer;text-align:left;
  font:inherit;color:inherit;border:1px solid transparent;background:var(--dsw-alias-bg-layer-4,rgba(128,128,128,.10));}
[data-bd-card]:hover{border-color:var(--dsw-alias-bg-layer-3,rgba(255,255,255,.16));}
[data-bd-card][data-on]{border-color:#3b82f6;background:color-mix(in srgb,#3b82f6 12%,transparent);}
[data-bd-card-t]{font-size:12.5px;line-height:17px;font-weight:600;color:var(--dsw-alias-label-primary,inherit);
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}
[data-bd-card-m]{font-size:10px;line-height:14px;color:var(--dsw-alias-label-tertiary,#9aa0a6);}
[data-bd-card-s]{font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary,#c9ccd1);opacity:.85;
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}
[data-bd-dot]{display:inline-block;width:6px;height:6px;border-radius:50%;background:#3b82f6;margin-right:5px;vertical-align:1px;}
[data-bd-study-main]{min-width:0;border:1px solid var(--dsw-alias-bg-layer-3,rgba(127,127,127,.22));border-radius:14px;
  background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.04));overflow:hidden;display:flex;flex-direction:column;}
[data-bd-study-head]{display:flex;flex-direction:column;gap:6px;padding:14px 20px 12px;border-bottom:1px solid var(--dsw-alias-bg-layer-3,rgba(127,127,127,.18));}
[data-bd-study-title]{font-size:19px;line-height:26px;font-weight:700;color:var(--dsw-alias-label-primary,inherit);}
[data-bd-study-meta]{display:flex;flex-wrap:wrap;gap:6px 12px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary,#9aa0a6);}
[data-bd-study-scroll]{max-height:min(70vh,780px);overflow:auto;padding:20px 30px 36px;}
[data-bd-toc]{display:flex;flex-wrap:wrap;gap:5px 8px;padding:10px 20px 0;font-size:11px;line-height:16px;}
[data-bd-toc] a{color:var(--dsw-alias-label-tertiary,#9aa0a6);text-decoration:none;padding:2px 7px;border-radius:999px;
  border:1px solid var(--dsw-alias-bg-layer-3,rgba(127,127,127,.22));white-space:nowrap;}
[data-bd-toc] a:hover{color:var(--dsw-alias-label-primary,inherit);border-color:#3b82f6;}
[data-bd-doc]{font-size:15px;line-height:2.02;color:var(--dsw-alias-label-secondary,#c9ccd1);word-break:break-word;
  max-width:820px;margin:0 auto;}
[data-bd-doc] h1,[data-bd-doc] h2,[data-bd-doc] h3,[data-bd-doc] h4{color:var(--dsw-alias-label-primary,inherit);
  line-height:1.5;margin:1.7em 0 .6em;font-weight:700;scroll-margin-top:12px;}
[data-bd-doc] h1{font-size:23px;margin-top:.2em;}
[data-bd-doc] h2{font-size:19px;padding-bottom:6px;border-bottom:1px solid var(--dsw-alias-bg-layer-3,rgba(127,127,127,.22));}
[data-bd-doc] h3{font-size:16.5px;}
[data-bd-doc] h4{font-size:15px;}
[data-bd-doc] p{margin:.75em 0;}
[data-bd-doc] ul,[data-bd-doc] ol{margin:.6em 0 .9em;padding-left:1.5em;}
[data-bd-doc] li{margin:.35em 0;}
[data-bd-doc] blockquote{margin:1em 0;padding:.6em 1em;border-left:3px solid #3b82f6;
  background:var(--dsw-alias-bg-layer-4,rgba(128,128,128,.12));border-radius:0 8px 8px 0;
  color:var(--dsw-alias-label-tertiary,#9aa0a6);font-size:13.5px;}
[data-bd-doc] code{font-family:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;font-size:.9em;
  padding:1px 5px;border-radius:5px;background:var(--dsw-alias-bg-layer-4,rgba(128,128,128,.16));}
[data-bd-doc] pre{margin:.9em 0;padding:12px 14px;border-radius:10px;overflow:auto;background:var(--dsw-alias-bg-layer-4,rgba(0,0,0,.22));}
[data-bd-doc] pre code{padding:0;background:none;font-size:12.5px;line-height:1.7;}
[data-bd-doc] a{color:#3b82f6;text-decoration:none;}
[data-bd-doc] a:hover{text-decoration:underline;}
[data-bd-doc] hr{border:0;border-top:1px solid var(--dsw-alias-bg-layer-3,rgba(127,127,127,.22));margin:1.4em 0;}
[data-bd-doc] table{border-collapse:collapse;width:100%;margin:.9em 0;font-size:12.5px;}
[data-bd-doc] th,[data-bd-doc] td{border:1px solid var(--dsw-alias-bg-layer-3,rgba(127,127,127,.25));padding:6px 9px;text-align:left;vertical-align:top;}
[data-bd-doc] th{background:var(--dsw-alias-bg-layer-4,rgba(128,128,128,.14));}
[data-bd-doc] .bd-math{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.92em;
  padding:1px 5px;border-radius:5px;background:color-mix(in srgb,#3b82f6 10%,transparent);}
[data-bd-doc] .bd-math-block{display:block;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12.5px;
  padding:10px 13px;margin:.9em 0;border-radius:8px;overflow:auto;white-space:pre-wrap;
  background:color-mix(in srgb,#3b82f6 8%,transparent);}
[data-bd-study-empty]{display:flex;flex-direction:column;gap:10px;align-items:flex-start;padding:26px 24px;}
/* ⭐ 2026-11-12：论文学习 */
[data-bd-paper-acts]{display:flex;gap:6px;flex-wrap:wrap;padding:0 4px 8px 12px;}
[data-bd-paper-acts] [data-bd-btn]{padding:5px 9px;font-size:11.5px;}
[data-bd-imp]{display:flex;flex-direction:column;gap:9px;padding:14px;border-radius:14px;
  border:1px solid var(--dsw-alias-bg-layer-3,rgba(127,127,127,.22));
  background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.05));}
[data-bd-imp-grid]{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;}
[data-bd-imp-grid] [data-bd-cell]{display:flex;flex-direction:column;gap:3px;min-width:0;}
[data-bd-imp] textarea{min-height:64px;}
[data-bd-imp] textarea[data-bd-big]{min-height:120px;}
[data-bd-paper-tabs]{display:flex;gap:4px;padding:4px;border-radius:10px;
  background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.08));align-self:flex-start;}
[data-bd-paper-tabs] [data-bd-tab]{flex:none;padding:6px 14px;}
[data-bd-paper-stat]{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary,#9aa0a6);}
@media (max-width:760px){[data-bd-imp-grid]{grid-template-columns:1fr;}}
[data-bd-study-placeholder]{display:flex;align-items:center;justify-content:center;min-height:220px;padding:24px;
  color:var(--dsw-alias-label-tertiary,#9aa0a6);font-size:12px;text-align:center;}
@media (max-width:760px){
  [data-bd-study]{grid-template-columns:1fr;}
  [data-bd-study-side]{position:static;}
  [data-bd-study-list]{max-height:240px;}
  [data-bd-study-scroll]{max-height:none;}
}
    /* ⭐ 2026-10-21 重做：卡片网格 + 颜色全部取「真实存在」的主题变量
       （之前用了 --dsw-alias-bg-layer-1 / --dsw-alias-bg-layer-3 —— 这两个在应用里根本不存在 ⇒
        fallback 落到硬编码深色，而文字用的 --dsw-alias-label-primary 是存在的 ⇒ 浅色主题下变近黑 ⇒ 黑底黑字看不见） */
    [data-bd-list]{margin:10px 0 0;max-height:none;display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px;}
    [data-bd-item]{display:flex;flex-direction:column;overflow:hidden;border-radius:12px;
      background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.06));
      border:1px solid var(--dsw-alias-bg-layer-3,rgba(127,127,127,.22));
      color:var(--dsw-alias-label-primary,inherit);}
    [data-bd-cover]{display:block;width:100%;aspect-ratio:16/9;height:auto;object-fit:cover;
      background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.1));}
    [data-bd-item-body]{display:flex;flex-direction:column;gap:4px;padding:9px 11px;min-width:0;}
    [data-bd-item-t]{font-size:13px;line-height:18px;font-weight:600;
      color:var(--dsw-alias-label-primary,inherit);
      display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word;}
    [data-bd-item-t] a{color:inherit;text-decoration:none;}
    [data-bd-item-t] a:hover{text-decoration:underline;}
    [data-bd-item-n]{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,inherit);margin:0;}
    [data-bd-item-why]{font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary,inherit);
      display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}
    [data-bd-clickable]{cursor:pointer;transition:border-color .12s,background .12s;}
    [data-bd-clickable]:hover{border-color:var(--dsw-alias-brand-primary,rgba(76,141,255,.5));
      background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));}
    [data-bd-tabs]{display:flex;gap:4px;padding:4px;border-radius:10px;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.08));}
    [data-bd-tab]{flex:1;min-width:0;cursor:pointer;font:inherit;font-size:13px;padding:7px 10px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);}
    [data-bd-tab]:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));}
    [data-bd-tab][aria-selected=true]{background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.18));color:var(--dsw-alias-label-primary,inherit);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.12);}
    [data-bd-away]{display:none !important;}
    [data-bd-chip]{cursor:pointer;white-space:nowrap;font:inherit;font-size:12px;padding:3px 10px;border-radius:999px;
      border:1px solid var(--dsw-alias-bg-layer-3,rgba(127,127,127,.22));background:transparent;
      color:var(--dsw-alias-label-secondary,inherit);}
    [data-bd-chip]:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));}
    [data-bd-chip][aria-selected=true]{color:var(--dsw-alias-label-primary,inherit);
      border-color:var(--dsw-alias-brand-primary,rgba(76,141,255,.6));
      background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4c8dff) 16%,transparent);}
    [data-bd-tier]{font-weight:600;color:var(--dsw-alias-label-secondary,inherit);}
    [data-bd-tier='值得看']{color:#3fb950;}
    [data-bd-tier='可以看']{color:#d29922;}
    [data-bd-tier='不值当']{color:var(--dsw-alias-label-tertiary,inherit);}
[data-bd-kv]{font-size:11px;line-height:18px;color:var(--dsw-alias-label-tertiary,#9aa0a6);word-break:break-all;}
[data-bd-badge]{font-size:11px;padding:2px 7px;border-radius:6px;
  background:var(--dsw-alias-bg-layer-4,rgba(128,128,128,.14));color:var(--dsw-alias-label-secondary,#c9ccd1);}
`

    // ⚠️ 与 lib/state.mjs 的 WINDOWS 保持一致（官方口径：工作日 9–12、14–18 是高峰，其余都是谷时）
    const DEFAULT_WINDOWS = {
      noon: { label: '中午谷时', start: '12:00', end: '14:00' },
      night: { label: '晚上/夜间谷时', start: '18:00', end: '09:00' },
    }

    /* ────────────── 小组件 ────────────── */

    function Switch({ on, onChange, disabled }) {
      return h('button', {
        'data-bd-sw': '',
        'data-on': on ? '' : undefined,
        disabled: Boolean(disabled),
        title: on ? '已开' : '已关',
        onClick: () => { if (!disabled) onChange(!on) },
      }, h('i'))
    }

    function ToggleRow({ label, note, on, onChange, disabled }) {
      return h('div', { 'data-bd-row': '' },
        h('div', { 'data-bd-grow': '' },
          h('div', { 'data-bd-label': '' }, label),
          note ? h('div', { 'data-bd-note': '' }, note) : null),
        h(Switch, { on, onChange, disabled }))
    }

    function useStatus(intervalMs) {
      const [st, setSt] = React.useState(null)
      // ⭐ 2026-10-19（用户报"没有开关这一项，只能让 ai 帮我开"）：读不到配置时界面只显示"读设置中…"，
      //    用户会以为是开关坏了 ✗ ⇒ 数一下连续失败次数，交给界面把话说清楚（版本太旧 / 没重启 / 读不到）
      const [fails, setFails] = React.useState(0)
      React.useEffect(() => {
        let alive = true
        const tick = async () => {
          try {
            const d = await jget('/status')
            if (!alive) return
            if (d && d.ok) { setSt(d); setFails(0) } else setFails((n) => n + 1)
          } catch { if (alive) setFails((n) => n + 1) }
        }
        tick()
        const t = setInterval(tick, intervalMs || 5000)
        return () => { alive = false; clearInterval(t) }
      }, [intervalMs])
      return [st, setSt, fails]
    }

    /* ────────────── 设置页正文 ────────────── */

/* ────────────── 会话头那个 tab：它刷过的视频（最小实验版）────────────── */
function WatchTab() {
  const PAGE = 30
  const onOpenUrl = (u) => { jpost('/open', { what: 'url', u }).catch(() => {}) }
  // ⭐ 2026-11-04：DSH 切视图 / 切浏览器标签回来会卸载重挂这个组件 ⇒ 筛选和滚动位置得存到 sessionStorage，
  //    否则点开视频再回来就跳回「全部」了（页面关掉才清，这个重置才算合理）。
  const BD_WT_KEY = 'bd-watched-tab'
  const readSaved = () => { try { return JSON.parse(sessionStorage.getItem(BD_WT_KEY) || '{}') || {} } catch { return {} } }
  const writeSaved = (patch) => { try { sessionStorage.setItem(BD_WT_KEY, JSON.stringify({ ...readSaved(), ...patch })) } catch { /* 隐私模式等禁用了就算了 */ } }
  const saved = readSaved()
  const [rows, setRows] = React.useState(null)
  const [st, setSt] = React.useState(saved.st || '')      // '' | picked | skipped | commented
  const [tier, setTier] = React.useState(saved.tier || '')  // '' | 值得看 / 可以看 / 不值当
  const [offset, setOffset] = React.useState(Number(saved.off) || 0)
  const [total, setTotal] = React.useState(0)
  const load = (s, t, off) => {
    // ⭐ 2026-11-04：别在筛选时清空列表 —— 一清空页面高度塌下来，滚动就跳回顶部（用户以为"跳回一开始的页面"）。
    //    首次加载时 rows 本来就是 null，"读取中…"照样会显示。
    const q = `/watched?limit=${PAGE}&offset=${off}` + (s ? '&state=' + s : '') + (t ? '&tier=' + encodeURIComponent(t) : '')
    jget(q).then((r) => {
      if (!r || !r.ok) { setRows([]); return }
      setRows(r.rows || [])
      setTotal(Number(r.total) || 0)
    }).catch(() => setRows([]))
  }
  React.useEffect(() => {
    load(saved.st || '', saved.tier || '', Number(saved.off) || 0)
    // 恢复滚动位置（等列表渲染出来再滚，250ms 足够）
    if (Number(saved.scrollY) > 0) setTimeout(() => { try { window.scrollTo(0, Number(saved.scrollY)) } catch { /* ignore */ } }, 250)
    return () => { writeSaved({ scrollY: (() => { try { return window.scrollY } catch { return 0 } })() }) }
  }, [])
  const pick = (kind, v) => {
    const next = (kind === 'state' ? st : tier) === v ? '' : v
    if (kind === 'state') setSt(next); else setTier(next)
    setOffset(0)
    writeSaved({ st: kind === 'state' ? next : st, tier: kind === 'tier' ? next : tier, off: 0 })
    load(kind === 'state' ? next : st, kind === 'tier' ? next : tier, 0)
  }
  const go = (d) => {
    const n = Math.max(0, Math.min(offset + d, Math.max(0, total - 1)))
    setOffset(n)
    writeSaved({ off: n })
    load(st, tier, n)
    try { window.scrollTo(0, 0) } catch { /* 翻页才滚到顶；筛选时不滚，保住用户的位置 */ }
  }
  const chip = (label, on, active) => h('button', { 'data-bd-chip': '', 'aria-selected': active ? 'true' : 'false', onClick: on }, label)
  return h('div', { 'data-bd-page': '', 'data-bd-wide': '' },
    h('div', { 'data-bd-row': '' },
      chip('全部', () => pick('state', ''), st === ''),
      chip('挑了', () => pick('state', 'picked'), st === 'picked'),
      chip('跳过', () => pick('state', 'skipped'), st === 'skipped'),
      chip('发给你了', () => pick('state', 'commented'), st === 'commented'),
      h('div', { 'data-bd-note': '' }, rows === null ? '读取中…' : `共 ${total} 条`)),
    h('div', { 'data-bd-row': '' },
      chip('值得看', () => pick('tier', '值得看'), tier === '值得看'),
      chip('可以看', () => pick('tier', '可以看'), tier === '可以看'),
      chip('不值当', () => pick('tier', '不值当'), tier === '不值当')),
    rows && rows.length ? h('div', { 'data-bd-list': '' },
      rows.map((x, i) => h('div', { key: x.day + x.bvid, 'data-bd-item': '', 'data-bd-clickable': '', title: '在浏览器打开', onClick: () => onOpenUrl(x.url) },
        i < 30 ? h('img', { 'data-bd-cover': '', src: API + '/cover?bv=' + x.bvid, loading: 'lazy', alt: '' }) : null,
        h('div', { 'data-bd-item-body': '' },
          h('div', { 'data-bd-item-t': '' }, x.title),
          h('div', { 'data-bd-item-n': '' }, `${x.day} · ${x.up} · `, x.picked ? '挑中了' : '跳过', (x.delivered || x.commented) ? ' · 已发给你' : '',
            x.tier ? h('span', { 'data-bd-tier': x.tier }, ' · ' + x.tier) : null),
          x.why ? h('div', { 'data-bd-item-why': '' }, x.why) : null))))
      : h('div', { 'data-bd-note': '' }, rows === null ? '' : '这一类还没有记录 —— 跑一轮之后就有了'),
    total > PAGE ? h('div', { 'data-bd-row': '' },
      h('button', { 'data-bd-btn': '', disabled: offset <= 0, onClick: () => go(-PAGE) }, '上一页'),
      h('div', { 'data-bd-note': '' }, `${offset + 1}–${Math.min(offset + PAGE, total)} / ${total}`),
      h('button', { 'data-bd-btn': '', disabled: offset + PAGE >= total, onClick: () => go(PAGE) }, '下一页')) : null)
}

    function Panel() {
      const [st, setSt, fails] = useStatus(5000)
      const [busy, setBusy] = React.useState('')
      const [msg, setMsg] = React.useState('')
      const [msgTone, setMsgTone] = React.useState('')
      const [kws, setKws] = React.useState(null)
      const [favFolders, setFavFolders] = React.useState(null)   // 收藏夹列表（下拉用，null = 还没读）
      const [favId, setFavId] = React.useState(null)             // 选中的收藏夹 fid（字符串）
      const [modelList, setModelList] = React.useState(null)     // 可选模型（null = 还没读；[] = 读到了但没有）
      const [wsList, setWsList] = React.useState(null)           // DSH 里已建好的工作区（下拉用，null = 还没读）
      const [persona, setPersona] = React.useState(null)   // 人设提示词草稿
      const [excl, setExcl] = React.useState(null)              // 排除词草稿（一行一个）
      const [cLen, setCLen] = React.useState(null)              // 评论长度 short/medium/long
      const [fSort, setFSort] = React.useState(null)            // 关键词搜索排序
      const [rl, setRl] = React.useState(null)
      const [newVer, setNewVer] = React.useState('')       // 发现的新版本号（空 = 没发现）          // 日报形态：full / brief / off
      const [optim, setOptim] = React.useState({})   // 乐观更新：点下去先变，成功再以服务端为准
      // ⚠️ 输入框必须绑"本地草稿"：页面每 5 秒轮询 /status，服务端那份会把 config 盖掉
      //    ⇒ 直接绑 cfg 的话，用户打字打到一半就被冲没了 ✗（2026-10-14 陌生人验收时抓到）
      const [perDay, setPerDay] = React.useState(null)
      const [perRound, setPerRound] = React.useState(null)
      const [replyPer, setReplyPer] = React.useState(null)
      const [dmUid, setDmUid] = React.useState(null)        // 私信收件人 UID（本地草稿）
      const [dmExtra, setDmExtra] = React.useState(null)    // 额外推送对象（一行一个 UID）
      const [dmChat, setDmChat] = React.useState(null)      // 允许聊天的人（一行一个 UID）
      const [dmWatch, setDmWatch] = React.useState(null)          // 私信双向开关
      const [greetAt, setGreetAt] = React.useState(null)          // 每日问候时间（HH:MM）
      const [greetBusy, setGreetBusy] = React.useState(false)
      const [learnPer, setLearnPer] = React.useState(null)          // 每天写几份学习笔记
      const [learnMin, setLearnMin] = React.useState(null)          // 教程最短时长
      const [learnTop, setLearnTop] = React.useState(null)          // 学习主题（一行一个）
      const [paperPer, setPaperPer] = React.useState(null)
      const [paperDays, setPaperDays] = React.useState(null)
      const [paperMinCit, setPaperMinCit] = React.useState(null)
      const [paperTop, setPaperTop] = React.useState(null)
      const [paperAt, setPaperAt] = React.useState(null)      // 论文独立定时的每日时间
      const [dmMode, setDmMode] = React.useState(null)      // 投递方式：off / only / both
      const [mention, setMention] = React.useState(null)
      const [mProv, setMProv] = React.useState(null)      // 手填模型的 provider（只在读不到模型列表时露出来）
      const [mName, setMName] = React.useState(null)      // 手填模型的 model id
      const [login, setLogin] = React.useState(null)
      const [runNote, setRunNote] = React.useState(null)
      const [report, setReport] = React.useState(null)        // 非 null = 报告已展开   // 顶部那行状态（跑一轮/装依赖的反馈原来在最底下，看不见）
      const [watchedRows, setWatchedRows] = React.useState(null)   // null = 还没读；[] = 读到了但没记录
      const [watchedPicked, setWatchedPicked] = React.useState(false) // 只看挑中的
    const [watchedState, setWatchedState] = React.useState('')
    const [watchedTier, setWatchedTier] = React.useState('')
    const [watchedOffset, setWatchedOffset] = React.useState(0)
    const [watchedTotal, setWatchedTotal] = React.useState(0)
    const [tab, setTab] = React.useState('content')   // content | paper | social | adv
      const [diag, setDiag] = React.useState(null)      // 诊断信息文本
      const [checks, setChecks] = React.useState(null)   // 环境自检结果 [{name, ok, detail, fix}]
      const [loginState, setLoginState] = React.useState('')
      const [loginTone, setLoginTone] = React.useState('')
      /* ⚠️ 扫码轮询的 timer 必须能停：切走设置页后还在跑的话会在已卸载的组件上 setState，
       *    重复点「扫码登录」还会叠出第二个 timer。（2026-10-16 审查修） */
      const loginTimer = React.useRef(null)
      const alive = React.useRef(true)
      React.useEffect(() => () => {
        alive.current = false
        if (loginTimer.current) { clearInterval(loginTimer.current); loginTimer.current = null }
      }, [])

      const cfg = st?.config
      React.useEffect(() => {
        if (cfg && kws === null) setKws((cfg.keywords || []).join('\n'))
        if (cfg && persona === null) setPersona(cfg.personaPrompt || '')
        if (cfg && rl === null) setRl(cfg.reportLevel || 'full')
        if (cfg && perDay === null) setPerDay(String(cfg.perDay ?? 5))
        if (cfg && perRound === null) setPerRound(String(cfg.commentPerRound ?? 1))
        if (cfg && replyPer === null) setReplyPer(String(cfg.replyPerRound ?? 1))
        if (cfg && mention === null) setMention(cfg.mentionName || '')
        if (cfg && mProv === null) setMProv(cfg.modelProvider || '')
        if (cfg && mName === null) setMName(cfg.modelName || '')
        if (cfg && dmUid === null) setDmUid(cfg.dmUid ? String(cfg.dmUid) : '')
        if (cfg && dmExtra === null) setDmExtra((Array.isArray(cfg.dmExtraUids) ? cfg.dmExtraUids : []).join('\n'))
        if (cfg && dmChat === null) setDmChat((Array.isArray(cfg.dmChatUids) ? cfg.dmChatUids : []).join('\n'))
        if (cfg && dmMode === null) setDmMode(cfg.dmMode || 'only')
        if (cfg && dmWatch === null) setDmWatch(cfg.dmWatch !== false)   // 2.0 起默认开
        if (cfg && greetAt === null) setGreetAt(String(cfg.greetAt || '09:00'))
        if (cfg && learnPer === null) setLearnPer(String(cfg.learnPerDay ?? 1))
        if (cfg && learnMin === null) setLearnMin(String(cfg.learnMinMinutes ?? 15))
        if (cfg && learnTop === null) setLearnTop((Array.isArray(cfg.learnTopics) ? cfg.learnTopics : []).join('\n'))
        if (cfg && paperPer === null) setPaperPer(String(cfg.papersPerDay ?? 1))
        if (cfg && paperDays === null) setPaperDays(String(cfg.paperDays ?? 365))
        if (cfg && paperMinCit === null) setPaperMinCit(String(cfg.paperMinCitations ?? 0))
        if (cfg && paperTop === null) setPaperTop((Array.isArray(cfg.paperTopics) ? cfg.paperTopics : []).join('\n'))
        if (cfg && paperAt === null) setPaperAt(String(cfg.paperAt || '09:00'))
        if (cfg && favId === null) setFavId(String(cfg.favFolderId ?? 0))
        if (cfg && excl === null) setExcl((cfg.excludeWords || []).join('\n'))
        if (cfg && cLen === null) setCLen(cfg.commentLength || 'medium')
        if (cfg && fSort === null) setFSort(cfg.searchSort || 'pubdate')
      }, [cfg])

      // ⭐ 收藏夹列表：只读一次，读不到就空列表（别每 5 秒重拉）
      // ⚠️ 2026-10-28：它要起一个 Python 去问 B站（1~3 秒）⇒ **延迟 1.2 秒再拉**，
      //    别在打开设置页的第一瞬间跟 /status 抢，否则页面看着像卡住（他报"退出再进会卡一段"）
      React.useEffect(() => {
        if (favFolders !== null) return
        const t = setTimeout(() => {
          jget('/fav-folders').then((r) => { if (alive.current) setFavFolders(r && r.ok ? (r.folders || []) : []) })
            .catch(() => { if (alive.current) setFavFolders([]) })
        }, 1200)
        return () => clearTimeout(t)
      }, [favFolders])

      // ⭐ 2026-10-23：可选模型列表（宿主从 llm 服务里问出来）—— 同样只读一次
      React.useEffect(() => {
        if (modelList !== null) return
        jget('/models').then((r) => { if (alive.current) setModelList(r && r.ok ? (r.providers || []) : []) })
          .catch(() => { if (alive.current) setModelList([]) })
      }, [modelList])

      // ⭐ 2026-11-04：已建好的工作区列表（宿主查 workspaceRegistry）—— 只读一次
      React.useEffect(() => {
        if (wsList !== null) return
        jget('/workspaces').then((r) => { if (alive.current) setWsList(r && r.ok ? (r.workspaces || []) : []) })
          .catch(() => { if (alive.current) setWsList([]) })
      }, [wsList])

      const win = { ...DEFAULT_WINDOWS, ...(st?.windows || {}) }

      const say = (text, tone) => {
        setMsg(text); setMsgTone(tone || '')
        setRunNote(text ? { t: text, tone: tone || '' } : null)   // ⭐ 同时镜像到顶部，免得提示掉到页面最底下看不见
      }

      const patch = async (p, what) => {
        setOptim((old) => ({ ...old, ...p }))          // 先亮起来
        // ⭐ 2026-10-28：宿主每次保存都要顺手同步进 DSH 原生设置，几百毫秒回不来 ⇒
        //    先给一句「保存中…」，不然点下去到出结果之间是一片空白（他报「以前马上就出来，现在要等一会」）
        say(`${what || '设置'}：保存中…`, '')
        try {
          const r = await jpost('/config', p)
          if (r?.config) setSt((old) => ({ ...old, config: r.config }))
          // ⭐ 2026-10-25：保存后让「刷过的视频」tab 重查工作区（改 workspace 时 tab 要跟着挪）
          try { bumpScope() } catch { /* 忽略 */ }
          // ⭐ DSH 原生设置页里显式设过的键由宿主说了算 ⇒ 我们这份也得写进去；写失败要说出来，别假装"已保存"
          if (r?.host && r.host.ok === false) say(`${what || '设置'}：插件自己那份存了，但 DSH 设置页那份没写进去（${r.host.error}）`, 'warn')
          else say(what ? `${what}：已保存` : '已保存', 'good')
        } catch (e) { say(String(e?.message ?? e), 'warn') }
        // 不管成功失败都清掉乐观值：成功时以服务端返回为准，失败时自动回到原样
        finally { setOptim({}); setBusy('') }
      }

      // 「它刷过的视频」：点开才读，读一次就留着（不会每 5 秒重拉）
    const WATCH_PAGE = 30
    const onLoadWatched = async (st, tr, off) => {
      setBusy('watched')
      try {
        const q = `/watched?limit=${WATCH_PAGE}&offset=${off}` + (st ? '&state=' + st : '') + (tr ? '&tier=' + encodeURIComponent(tr) : '')
        const r = await jget(q)
        setWatchedRows(r && r.ok ? (r.rows || []) : [])
        setWatchedTotal(r && r.ok ? (Number(r.total) || 0) : 0)
        setWatchedState(st)
        setWatchedTier(tr)
        setWatchedOffset(off)
        if (!r || r.ok === false) say('读不到记录：' + ((r && r.error) || '未知原因'), 'warn')
      } catch (e) { say('读不到记录：' + String(e?.message ?? e), 'warn') } finally { setBusy('') }
    }
    const onWatchPick = (kind, v) => {
      const cur = kind === 'state' ? watchedState : watchedTier
      const next = cur === v ? '' : v
      return onLoadWatched(kind === 'state' ? next : watchedState, kind === 'tier' ? next : watchedTier, 0)
    }
    const onWatchPage = (d) => onLoadWatched(watchedState, watchedTier, Math.max(0, watchedOffset + d))

      const onShowReport = async () => {
        if (report !== null) { setReport(null); return }       // 再点一次收起
        setBusy('report')
        try {
          const r = await jget('/report')
          setReport(r && r.exists ? (r.text || '（报告是空的）') : '今天还没有报告 —— 跑一轮之后就有了')
        } catch (e) { setReport('读不到报告：' + String(e?.message ?? e)) } finally { setBusy('') }
      }

      // ⭐ 复核评论：接口回"发送成功"≠ 公开可见（新号/风控会进审核，那时候连 @ 都不会推）
      //    所以让宿主真去拉一次评论列表 / 楼中楼，确认那条到底在不在。
      const onVerify = async () => {
        setBusy('verify')
        try {
          const r = await jpost('/verify', {})
          if (!r || !r.ok) { say('复核没跑成：' + ((r && r.error) || '未知原因'), 'warn'); return }
          const n = (r.checked || []).length
          const vis = (r.checked || []).filter((c) => c.visible === true).length
          if (!n) say(r.text || '没有需要复核的记录', 'good')
          else say(`复核完 ${n} 条：公开可见 ${vis} 条，其余「没查到」（可能还在审核 —— 看不到不等于没发出去）。结果也追加到今天的报告末尾了。`, vis ? 'good' : 'warn')
          if (r.report) setReport(null)
        } catch (e) { say(String(e?.message ?? e), 'warn') } finally { setBusy('') }
      }

      // ⭐ 把"要日志"变成"点一下"（2026-10-21）
      const onDiagnose = async () => {
        setBusy('diag')
        try {
          const r = await jget('/diagnose')
          const text = String(r?.text || '（没拿到诊断信息）')
          setDiag(text)
          copyText(text).catch(() => {})
          say('诊断信息已生成并复制到剪贴板', 'good')
        } catch (e) { say('生成诊断信息失败：' + String(e?.message ?? e), 'warn') } finally { setBusy('') }
      }
      const onSelfCheck = async () => {
        setBusy('selfcheck')
        try {
          const r = await jget('/selfcheck')
          setChecks(Array.isArray(r?.items) ? r.items : [])
        } catch (e) { say('自检失败：' + String(e?.message ?? e), 'warn') } finally { setBusy('') }
      }

      const copyText = async (text) => {
        const v = String(text || '')
        try {
          await navigator.clipboard.writeText(v)
          say('已复制：' + v, 'good')
        } catch {
          say('复制失败 —— 路径是：' + v)       // 兜底：至少把路径显示出来，手动选中也能复制
        }
      }

      const onOpenFolder = async (what) => {
        try {
          const r = await jpost('/open', { what })
          if (r && r.ok) say('已请系统打开：' + (r.opened || '') + '（要是没看到窗口，用旁边的「复制报告路径」——那个一定成）', 'good')
          else say('打不开（' + ((r && r.error) || '未知原因') + '）—— 你可以手动打开这个路径：' + ((r && r.dir) || ''))
        } catch (e) { say(String(e?.message ?? e), 'warn') }
      }

      const onUpgrade = async () => {
        setBusy('upgrade')
        try {
          const r = await jpost('/upgrade', {})
          // 原来这两句分两次 say，第二句把服务端的 hint 冲掉了 —— 合成一句。（2026-10-16 审查修）
          say(((r && r.hint) || '正在升级') + ' —— 升级过程写在下面的「主依赖的日志」里；完了记得重启一次 dsh（不重启还是旧版）', 'warn')
        } catch (e) { say(String(e?.message ?? e), 'warn') } finally { setBusy('') }
      }

      const onCheckUpdate = async () => {
        setBusy('update')
        try {
          const r = await jget('/update')
          if (r && r.ok && r.latest) {
            const from = r.source === 'github' ? '（npm 上还没发上去，这个版本来自 GitHub）' : ''
            if (r.hasNew) {
              setNewVer(r.latest)
              say('有新版 v' + r.latest + '（你的是 v' + r.current + '）' + from + ' —— 点右边的「一键升级」，完了重启一次 dsh', 'warn')
            } else say('已经是最新版 v' + r.current + from, 'good')
          } else {
            say('查不到最新版（可能网络不通）—— 你现在的版本是 v' + ((r && r.current) || '?'))
          }
        } catch (e) { say(String(e?.message ?? e), 'warn') } finally { setBusy('') }
      }

      const onCheck = async () => {
        setBusy('check')
        say('')
        try {
          const r = await jpost('/check', {})
          if (r && r.ok) say('能用！' + (r.steps || []).join('、'))
          else say('还不能用：' + (r && r.error ? r.error : '没拿到结果'))
        } catch (e) { say(String(e?.message ?? e), 'warn') } finally { setBusy('') }
      }

      const onInstallAsr = async () => {
        setBusy('asr')
        say('')
        try {
          const r = await jpost('/install-asr', {})
          say(r?.started ? '开始装转写依赖 —— 进度显示在下面（要下模型，慢一点正常）' : (r?.hint || '没起来'),
            r?.started ? 'good' : 'warn')
        } catch (e) { say(String(e?.message ?? e), 'warn') } finally { setBusy('') }
      }

      const onInstall = async () => {
        setBusy('install')
        say('')
        try {
          const r = await jpost('/install', {})
          say(r?.hint || '已经在后台开始装了', '')
        } catch (e) { say(String(e?.message ?? e), 'warn') }
        finally { setBusy('') }
      }

      const onRun = async () => {
        setBusy('run')
        try {
          const r = await jpost('/run', {})
          // ⭐ 2026-10-23：宿主现在会挡"上一轮还在跑"，把它的原话显示出来，别一概说"没起来"
          if (r?.started) say('已经在后台跑一轮了，报告会写在 out/ 里', 'good')
          else say(r?.error || '没起来，看 duty.log', 'warn')
        } catch (e) { say(String(e?.message ?? e), 'warn') }
        finally { setBusy('') }
      }

      const onRunPaper = async () => {
        setBusy('runPaper')
        try {
          const r = await jpost('/run-paper', {})
          if (r?.started) say('已经在后台搜一轮论文了，结果会进「论文学习」页', 'good')
          else say(r?.error || '没起来，看 duty.log', 'warn')
        } catch (e) { say(String(e?.message ?? e), 'warn') }
        finally { setBusy('') }
      }

      const onGreetNow = async () => {
        setGreetBusy(true)
        try {
          const r = await jpost('/greet-now', {})
          if (r?.ok) say('在后台发问候了 —— 一般一两分钟就到；今天不会再自动发第二次', 'good')
          else say('问候没发成：' + (r?.error || r?.skipped || '未知原因'), 'warn')
        } catch (e) { say(String(e?.message ?? e), 'warn') } finally { setGreetBusy(false) }
      }

      const onLoginStart = async () => {
        setBusy('login')
        setLoginTone('')
        setLoginState('正在出码…')
        try {
          const r = await jpost('/login/start', {})
          if (!r?.ok) { setLoginTone('warn'); setLoginState(r?.error || '出码失败'); return }
          setLogin({ key: r.key, qr: r.qr })
          if (!r.qr) { setLoginTone('warn'); setLoginState('没画出二维码 —— 先点上面的「重装依赖」（venv 里要有 qrcode）') }
          else setLoginState('用手机 B站 扫这张码')
          if (loginTimer.current) { clearInterval(loginTimer.current); loginTimer.current = null }   // 重复点：先把上一轮停掉
          let n = 0
          const stop = () => { clearInterval(timer); if (loginTimer.current === timer) loginTimer.current = null }
          const timer = setInterval(async () => {
            if (!alive.current) { stop(); return }        // 已经切走设置页了：别再问、别再 setState
            n += 1
            try {
              const p = await jpost('/login/poll', { key: r.key })
              if (p?.state === 'ok') {
                stop(); setLogin(null)
                setLoginTone('good'); setLoginState('登录成功')
                setSt((old) => ({ ...old, loggedIn: true }))
              } else if (p?.state === 'scanned') { setLoginTone(''); setLoginState('扫到了，请在手机上确认') }
              else if (p?.state === 'expired') { stop(); setLogin(null); setLoginTone('warn'); setLoginState('二维码过期了，再点一次「扫码登录」') }
              // ⚠️ 扫码成功但响应里没有 SESSDATA 时服务端回 state='unknown'：原来没这个分支
              //    ⇒ 界面一直显示「等扫码…」，用户白等 3 分钟才超时。（2026-10-16 审查修）
              else if (p?.state === 'unknown') {
                stop(); setLogin(null); setLoginTone('warn')
                setLoginState('没登上：' + (p?.message || '响应里没有 SESSDATA —— 再点一次「扫码登录」'))
              }
              else { setLoginTone(''); setLoginState('等扫码…') }
            } catch { /* 抖动就下次再问 */ }
            if (n > 90) { stop(); setLogin(null); setLoginTone('warn'); setLoginState('超时了，再点一次「扫码登录」') }
          }, 2000)
          loginTimer.current = timer
        } catch (e) { setLoginTone('warn'); setLoginState(String(e?.message ?? e)) }
        finally { setBusy('') }
      }

      const onFavToday = async () => {
        setBusy('fav')
        try {
          const r = await jpost('/fav-today', {})
          if (!r || r.ok === false) say('收藏没做成：' + ((r && r.error) || '未知原因'), 'warn')
          else say(`收藏好了：${r.added}/${r.total} 条` + (r.failures && r.failures.length ? `（失败 ${r.failures.length} 条）` : ''), 'good')
        } catch (e) { say(String(e?.message ?? e), 'warn') } finally { setBusy('') }
      }

      const onSaveText = async () => {
        const list = String(kws || '').split('\n').map((s) => s.trim()).filter(Boolean)
        const list2 = String(excl || '').split('\n').map((s) => s.trim()).filter(Boolean)
        // ⭐ 被清空的项要显式带 clear —— 宿主有"空值不覆盖已有值"的保护（防自动保存清空人设），
        //    不带的话用户把关键词/排除词删光了也保存不上，界面还会说"已保存" ✗（2026-10-27 他报的）
        const clear = []
        if (!list.length) clear.push('keywords')
        if (!list2.length) clear.push('excludeWords')
        if (!String(persona || '').trim().length) clear.push('personaPrompt')
        await patch({ keywords: list, excludeWords: list2, commentLength: String(cLen || 'medium'), searchSort: String(fSort || 'pubdate'), personaPrompt: String(persona || '').trim(), ...(clear.length ? { clear } : {}) }, '关键词 / 排除词 / 人设')
      }

      if (!cfg) {
        return h('div', { 'data-bd-page': '' },
        // ⭐ 2026-10-28：提示改成吸顶固定在最上面 —— 以前它挨着「保存」，往下滚到某个开关就看不见了（他报「绿字没了」）
        msg ? h('div', { 'data-bd-msg': '', 'data-bd-msgbar': '', 'data-good': msgTone === 'good' ? '' : undefined, 'data-warn': msgTone === 'warn' ? '' : undefined }, msg) : null,
          h('div', { 'data-bd-note': '' }, fails >= 3
            ? '读不到插件配置（已经试了 ' + fails + ' 次）。常见原因有三个：装的还是 0.1.11 / 0.1.12（那两版有 bug，会卡在这里）；刚装完没重启 dsh；或者插件加载失败。'
            : '读设置中…'),
          fails >= 6 ? h('div', { 'data-bd-note': '' },
            '可以先试：升级到最新版（dsh plugin --profile web add github:c1overzz/dsh-bili-scroll）→ 重启 dsh；还不行就把 ' +
            '%USERPROFILE%\\.dsh\\bili-duty\\duty.log 的最后几十行发给作者。') : null)
      }

      // 点了先变，别等网络回来（宿主写 DSH 设置那一步可能要几百毫秒）
      const sw = (k) => Boolean(k in optim ? optim[k] : cfg[k])

      /* ⭐ 2026-10-23：模型下拉 —— 值用 `provider|model` 拼成一个字符串，
       *    这样「跟随当前会话」（空值）和"钉死某一个"用同一个 select 就能表达。
       *    ⚠️ 前端也再筛一遍：万一接的是旧版宿主（/models 还是把所有 provider 都吐出来），
       *       至少下拉里不会出现必然 NO_ADAPTER 的那些。 */
      /* ⭐ 2026-11-04（#175）：不再按写死的名单筛 —— 后端已经给每个 provider 带了 usable，全都列出来；
       *    'yes' 是白名单里的（值班轮一定有），'maybe' 是宿主有、但值班那个 profile 装没装看不到。 */
      const usableList = (modelList || [])
      const modelOptions = []
      for (const p of usableList) for (const m of (p.models || [])) modelOptions.push(p.id + '|' + m.id)
      const modelValue = (cfg.modelProvider && cfg.modelName) ? String(cfg.modelProvider) + '|' + String(cfg.modelName) : ''
      /* ⭐ 2026-11-04：工作区下拉的当前值 —— 配置里存的可能是带斜杠/反斜杠的路径，和注册表里的写法不一定一样 */
      const normWs = (x) => { let v = String(x || '').split(String.fromCharCode(92)).join('/'); while (v.endsWith('/')) v = v.slice(0, -1); return v.toLowerCase() }
      const wsValue = (() => {
        const cur = String(cfg.workspace || '')
        const hit = (wsList || []).find((w) => normWs(w.path) === normWs(cur))
        return hit ? hit.path : cur
      })()
      /* ⭐ 分组标题上写清楚这条路怎么用：deepseek-official 要 API key，账号登录的机器选它跑不起来 */
      const PROVIDER_HINT = { 'deepseek-account': ' · 账号登录', 'deepseek-official': ' · 需要 API key', 'google-antigravity': ' · Antigravity 订阅' }
      const UNCERTAIN_TAG = ' · 不确定值班轮有没有'
      const providerLabel = (p) => {
        const base = (p.name || p.id) + (PROVIDER_HINT[p.id] || '')
        return p.usable === 'maybe' ? base + UNCERTAIN_TAG : base
      }
      const pickModel = (v) => {
        if (!v) { patch({ modelProvider: '', modelName: '' }, '模型'); return }
        const i = v.indexOf('|')
        if (i < 0) return
        patch({ modelProvider: v.slice(0, i), modelName: v.slice(i + 1) }, '模型')
      }
      /* ⭐ 2026-10-23：现在这一轮已经跑了多久（宿主挡并发 + 超时自动收） */
      const runMinutes = (st && st.running)
        ? Math.max(0, Math.round((Date.now() - Number(st.runningSince || Date.now())) / 60_000))
        : 0

      return h('div', { 'data-bd-page': '' },

        /* ── 今天 ── */
        h('div', { 'data-bd-row': '' },
          h('span', { 'data-bd-badge': '' }, `自动已挑 ${st.autoPicked ?? st.pickedToday ?? 0} / ${cfg.perDay} 条` + ((st.manualExtra > 0) ? ` · 手动 ${st.manualExtra} 条` : '')),
          h('span', { 'data-bd-badge': '' }, '环境' + (st.venvReady ? '已就绪' : (st.installing ? '正在装' : '未装'))),
          h('span', { 'data-bd-badge': '' }, st.loggedIn ? 'B站已登录' : 'B站未登录'),
            h('span', { 'data-bd-badge': '' }, 'v' + (st.version || '?')),
          // ⭐ 2026-10-23：正在跑的时候把"跑了多久"摆出来 —— 以前连点两次会并行两轮，现在宿主会挡
          st.running ? h('span', { 'data-bd-badge': '' }, '正在跑 ' + runMinutes + ' 分钟') : null,
          h('div', { 'data-bd-grow': '' }),
          h('button', {
            'data-bd-btn': '', disabled: busy === 'run' || Boolean(st.running),
            title: st.running ? '上一轮还没跑完；卡住了会在 ' + (st.runTimeoutMinutes || 20) + ' 分钟时自动收掉' : undefined,
            onClick: onRun,
          }, st.running ? '跑着…' : '现在跑内容')),
          runNote ? h('div', { 'data-bd-msg': '', 'data-good': runNote.tone === 'good' ? '' : undefined,
            'data-warn': runNote.tone === 'warn' ? '' : undefined }, runNote.t) : null,


        /* ── 定时 ── */
        h('div', { 'data-bd-tabs': '' },
          [['content', '内容检索'], ['paper', '论文搜集'], ['social', '互动'], ['adv', '高级']].map(([v, label]) =>
            h('button', { key: v, 'data-bd-tab': '', 'aria-selected': tab === v ? 'true' : 'false', onClick: () => setTab(v) }, label))),

        h('div', { 'data-bd-row': '' },
          h('button', { 'data-bd-btn': '', 'data-primary': '', disabled: Boolean(busy), onClick: onSaveText }, '保存')),

        h('div', { 'data-bd-sec': '', 'data-bd-group': 'daily', 'data-bd-away': tab === 'content' ? undefined : '' },
          h('div', { 'data-bd-h': '' }, '什么时候自己跑'),
          h(ToggleRow, {
            label: '峰谷时段自动刷',
            note: '只在谷时跑 —— 工作日 12:00–14:00 与 18:00 之后（整个周末也算谷时）；关了就只能手动跑',
            on: sw('peakValley'),
            onChange: (v) => patch({ peakValley: v }, '峰谷时段自动刷'),
          }),
          sw('peakValley') ? h('div', { 'data-bd-sub': '' },
            ...['noon', 'night'].map((k) => h(ToggleRow, {
              key: k,
              label: win[k].label,
              note: `${win[k].start} – ${win[k].end}`,
              on: sw(k),
              onChange: (v) => patch({ [k]: v }, win[k].label),
            })),
            sw('paperEnabled') ? h(ToggleRow, {
              label: '这一轮也顺带跑论文',
              note: '开着：内容检索那一轮同时找论文；关着：论文只在「论文搜集」里单独跑',
              on: sw('paperWithContent'),
              onChange: (v) => patch({ paperWithContent: v }, '顺带跑论文'),
            }) : null) : null),

        /* ── 一轮挑几条 ── */
        h('div', { 'data-bd-sec': '', 'data-bd-group': 'daily', 'data-bd-away': tab === 'content' ? undefined : '' },
          h('div', { 'data-bd-h': '' }, '一轮挑几条'),
          h('div', { 'data-bd-row': '' },
            h('div', { 'data-bd-grow': '' },
              h('div', { 'data-bd-label': '' }, '每天最多挑几条'),
              h('div', { 'data-bd-note': '' }, '填 0 = 不自动刷（还是能手动跑）')),
            h('input', {
              'data-bd-input': '', 'data-bd-num': '', type: 'number', min: 0, max: 50,
              value: perDay ?? '',
              onChange: (e) => setPerDay(e.target.value),
              onBlur: () => { const n = Math.max(0, Math.min(Number(perDay) || 0, 50)); setPerDay(String(n)); patch({ perDay: n }, '每天挑几条') },
            })),
          st.lastRunAt ? h('div', { 'data-bd-note': '' }, `上次跑：${new Date(st.lastRunAt).toLocaleString('zh-CN')}`) : null),

        /* ── 用哪个模型跑 ──（⭐ 2026-11-04：挪到「高级」—— 它装的时候定一次就好，不是每天会动的东西；摆在「日常」里会让人以为要天天调） */
        h('div', { 'data-bd-sec': '', 'data-bd-group': 'adv', 'data-bd-away': tab === 'adv' ? undefined : '' },
          h('div', { 'data-bd-h': '' }, '用哪个模型跑'),
          h('select', {
            'data-bd-input': '', value: modelValue,
            onChange: (e) => pickModel(e.target.value),
          },
            h('option', { value: '' }, '跟随当前会话选的模型（默认）'),
            (modelValue && modelOptions.indexOf(modelValue) < 0)
              ? h('option', { value: modelValue }, modelValue.replace('|', ' / ') + '（当前设置）') : null,
            ...usableList.map((p) => h('optgroup', { key: p.id, label: providerLabel(p) },
              (p.models || []).map((m) => h('option', { key: p.id + '|' + m.id, value: p.id + '|' + m.id },
                (m.name && m.name !== m.id) ? m.name + '（' + m.id + '）' : m.id))))),
          h('div', { 'data-bd-note': '' },
            '它每轮是另起一个 headless 会话跑的 —— 默认用你在会话里选的那个模型；'
            + '想让它固定用某个（比如更省 / 更强），就在这里选。改完下一轮生效，不用重启。'),
          h('div', { 'data-bd-note': '' },
            '⚠️ 这里列的是「你的主 profile 里装了的」provider。值班轮跑在另一个 profile（默认 `bili-duty`），'
            + '两边不一定一样 —— 标着「不确定」的那些，只有你自己往值班那个 profile 里装了对应驱动才能用；'
            + '真没有的话，那一轮会退回 DeepSeek 兜底，并写明原因。'),
          st.model && st.model.ignored ? h('div', { 'data-bd-msg': '', 'data-warn': '' },
            '你指定的 ' + st.model.ignored.provider + ' / ' + st.model.ignored.model
            + ' B站这一轮用不了（值班那个 profile 里没有这个适配器）⇒ 已自动改回'
            + (st.model.source === 'session' ? '跟随当前会话：' + st.model.provider + ' / ' + st.model.model
              : ' DeepSeek 兜底：' + st.model.provider + ' / ' + st.model.model)
            + '。换一个上面列表里的，或把「跟随当前会话」留空。') : null,
          st.model && st.model.source === 'fallback' ? h('div', { 'data-bd-msg': '', 'data-warn': '' },
            '你当前会话用的模型'
            + (st.model.sessionIgnored ? ' ' + st.model.sessionIgnored.provider + ' / ' + st.model.sessionIgnored.model : '')
            + ' B站这一轮用不了（值班那个 profile 里没有这个适配器）⇒ 这一轮会改用 '
            + st.model.provider + ' / ' + st.model.model + ' 跑，不会白跑。'
            + '想固定它的话，在上面选一个。') : null,
          modelList === null ? h('div', { 'data-bd-note': '' }, '模型列表读取中…') : null,
          (modelList && usableList.length === 0)
            ? h('div', { 'data-bd-note': '' }, '没读到可用的模型 —— 宿主里没列出 deepseek-account / deepseek-official。仍然可以「跟随当前会话」。') : null,
          (modelList && usableList.length === 0) ? h('div', { 'data-bd-sub': '' },
            h('div', { 'data-bd-note': '' }, '也可以直接手填（只认这一轮 profile 里装了的：deepseek-account / deepseek-official；两个都填才生效，留空 = 跟随当前会话）：'),
            h('div', { 'data-bd-row': '' },
              h('input', {
                'data-bd-input': '', placeholder: 'provider（如 deepseek-account）', value: mProv ?? '',
                onChange: (e) => setMProv(e.target.value),
                onBlur: () => patch({ modelProvider: String(mProv || '').trim(), modelName: String(mName || '').trim() }, '模型'),
              }),
              h('input', {
                'data-bd-input': '', placeholder: 'model（如 deepseek-flash）', value: mName ?? '',
                onChange: (e) => setMName(e.target.value),
                onBlur: () => patch({ modelProvider: String(mProv || '').trim(), modelName: String(mName || '').trim() }, '模型'),
              }))) : null,
          st.model ? h('div', { 'data-bd-note': '' },
            '下一轮会用：' + st.model.provider + ' / ' + st.model.model
            + (st.model.source === 'plugin' ? '（这里指定的）'
              : st.model.source === 'fallback' ? '（兜底，见上面的提示）'
                : '（跟随当前会话）')) : null),

        /* ── 发言与转写 ── */
        h('div', { 'data-bd-sec': '', 'data-bd-group': 'social', 'data-bd-away': tab === 'social' ? undefined : '' },
          h('div', { 'data-bd-h': '' }, '它怎么把结果给你'),
          h('div', { 'data-bd-label': '' }, '投递方式'),
          h('select', {
            'data-bd-input': '', value: dmMode ?? 'only',
            onChange: (e) => { setDmMode(e.target.value); patch({ dmMode: e.target.value }, '投递方式') },
          },
            h('option', { value: 'only' }, '只发私信 —— 一条公开评论都不发（默认，最不打扰别人）'),
            h('option', { value: 'off' }, '只发评论 —— 在视频下面 @ 你（公开，别人也看得见）'),
            h('option', { value: 'both' }, '私信 + 评论 —— 两边都发')),
          h('div', { 'data-bd-label': '' }, '发给谁 / @ 谁（B站 昵称）'),
          h('input', {
            'data-bd-input': '', value: mention ?? '',
            placeholder: '填你自己的 B站 昵称；私信按它查 UID，评论也 @ 它',
            onChange: (e) => setMention(e.target.value),
            onBlur: () => { const v = String(mention || '').trim(); setMention(v); patch({ mentionName: v }, '发给谁') },
          }),
          (dmMode && dmMode !== 'off') ? h('div', { 'data-bd-note': '' }, '私信会发给他（用昵称自动查一次 UID）；查不到就改回只发评论，不会一条都不送。') : null,
          (dmMode && dmMode !== 'off') ? h('div', { 'data-bd-note': '' }, '私信内容 = 本轮每条的「标题 + 链接 + 一句话」，一轮合并成一条发。⚠️ 建议先让这个号和收件人互关：B站 对「陌生人私信」会限流，还可能不弹提醒。') : null,
          /* ⭐ 2026-11-08：额外推送对象（朋友）。一人一条私信，不合并。 */
          (dmMode && dmMode !== 'off') ? h('div', { 'data-bd-label': '' }, '每天也推给这些人（UID，一行一个）') : null,
          (dmMode && dmMode !== 'off') ? h('textarea', {
            'data-bd-input': '', rows: 3,
            value: dmExtra ?? '',
            placeholder: '例如：593707657\n每人单独一条、内容更短；留空 = 只发上面那个号',
            onChange: (e) => setDmExtra(e.target.value),
            onBlur: () => {
              const arr = String(dmExtra || '').split(/[\s,，;；]+/).map((s) => s.trim()).filter((s) => /^\d{3,20}$/.test(s))
              setDmExtra(arr.join('\n'))
              patch({ dmExtraUids: arr }, '额外推送对象')
            },
          }) : null,

          (dmMode && dmMode !== 'off') ? h('div', { 'data-bd-label': '' }, '允许聊天的人（UID，一行一个）') : null,
          (dmMode && dmMode !== 'off') ? h('textarea', {
            'data-bd-input': '', rows: 2,
            value: dmChat ?? '',
            placeholder: '这些人发私信会回（除你自己）；语气每次不太一样',
            onChange: (e) => setDmChat(e.target.value),
            onBlur: () => {
              const arr = String(dmChat || '').split(/[\s,，;；]+/).map((s) => s.trim()).filter((s) => /^\d{3,20}$/.test(s))
              setDmChat(arr.join('\n'))
              patch({ dmChatUids: arr }, '允许聊天的人')
            },
          }) : null,
          (dmMode && dmMode !== 'off') ? h('div', { 'data-bd-note': '' }, '对他们：语气每天不太一样（有时损你两句，有时就正常说话），不会天天一个腔调；但不会骂人、不泄露你的隐私；他们发消息问，也会马上回。') : null,

          /* ⭐ 2026-11-09：每日主动问候 —— 和「推送」分开的单独一次 */
          h('div', { 'data-bd-sep': '' }),
          h(ToggleRow, {
            label: '每天主动问候（你 + 朋友）',
            note: '和「推送」分开：到点主动私信问候你，以及上面「允许聊天的人 / 每天也推给这些人」里的朋友。像熟人随口说话：每天换个开场、换种状态，不重复昨天；朋友那边也不是固定一个腔调。',
            on: sw('greetEnabled'),
            onChange: (v) => patch({ greetEnabled: v }, '每日问候'),
          }),
          h('div', { 'data-bd-sub': '' },
            h('div', { 'data-bd-row': '' },
              h('div', { 'data-bd-grow': '' },
                h('div', { 'data-bd-label': '' }, '问候时间'),
                h('div', { 'data-bd-note': '' }, '到点后 12 小时内补发；错过太晚就不打扰（免得半夜突然收到）。每天会在几分钟到半小时里随机错开，不掐着整点来。')),
              h('input', {
                'data-bd-input': '', type: 'time', style: { width: '120px' },
                value: greetAt ?? '09:00',
                onChange: (e) => setGreetAt(e.target.value),
                onBlur: () => patch({ greetAt: String(greetAt || '09:00') }, '问候时间'),
              })),
            h('div', { 'data-bd-row': '' },
              h('button', { 'data-bd-btn': '', disabled: greetBusy, onClick: onGreetNow }, greetBusy ? '发…' : '现在问候一次'),
              h('div', { 'data-bd-note': '' }, st.greeting
                ? (st.greeting.running ? '正在发…'
                  : st.greeting.doneToday ? `今天已问候（${(st.greeting.targets || []).length} 人）`
                    : '今天还没问候' + (st.greeting.enabled ? `（${st.greeting.at} 前后自动发）` : '（自动问候关着，点左边可以手动发）'))
                : ''))),

          (dmMode === 'off' || dmMode === 'both') ? h('div', { 'data-bd-sep': '' }) : null,
          (dmMode === 'off' || dmMode === 'both') ? h(ToggleRow, {
            label: '自动评论并 @ 你',
            note: '开了之后它会在挑中的视频下面留评论，并 @ 上面那个人',
            on: sw('autoComment'),
            onChange: (v) => patch({ autoComment: v }, '自动评论'),
          }) : null,
          (dmMode === 'off' || dmMode === 'both') && sw('autoComment') ? h('div', { 'data-bd-sub': '' },
            h('div', { 'data-bd-row': '' },
              h('div', { 'data-bd-grow': '' },
                h('div', { 'data-bd-label': '' }, '每轮最多发几条评论'),
                h('div', { 'data-bd-note': '' }, '每条评论里 @ 一次上面那个人；填 0 = 这一轮不发评论')),
              h('input', {
                'data-bd-input': '', 'data-bd-num': '', type: 'number', min: 0, max: 20,
                value: perRound ?? '',
                onChange: (e) => setPerRound(e.target.value),
                onBlur: () => { const n = Math.max(0, Math.min(Number(perRound) || 0, 20)); setPerRound(String(n)); patch({ commentPerRound: n }, '每轮发几条评论') },
              }))) : null,
          (dmMode === 'off' || dmMode === 'both') && sw('autoComment') ? h('div', { 'data-bd-sub': '' },
            h('div', { 'data-bd-row': '' },
              h('div', { 'data-bd-grow': '' },
                h('div', { 'data-bd-label': '' }, '评论写多长'),
                h('div', { 'data-bd-note': '' }, '短 ≤15 字 · 中 ≤40 字 · 长 ≤100 字（默认中）')),
              h('select', {
                'data-bd-input': '', value: cLen ?? 'medium',
                onChange: (e) => { setCLen(e.target.value); patch({ commentLength: e.target.value }, '评论长度') },
              },
                h('option', { value: 'short' }, '短'),
                h('option', { value: 'medium' }, '中'),
                h('option', { value: 'long' }, '长')))) : null,
          (dmMode === 'off' || dmMode === 'both') ? h(ToggleRow, {
            label: '回复评论（只回楼中楼）',
            note: '开了之后它只回「直接回复到你那条评论下面的人」，不参与讨论',
            on: sw('replyToComments'),
            onChange: (v) => patch({ replyToComments: v }, '回复评论'),
          }) : null,
          (dmMode === 'off' || dmMode === 'both') && sw('replyToComments') ? h('div', { 'data-bd-sub': '' },
            h('div', { 'data-bd-row': '' },
              h('div', { 'data-bd-grow': '' },
                h('div', { 'data-bd-label': '' }, '每轮最多回几条'),
                h('div', { 'data-bd-note': '' }, '只回直接回在你那条评论下面的人')),
              h('input', {
                'data-bd-input': '', 'data-bd-num': '', type: 'number', min: 1, max: 10,
                value: replyPer ?? '',
                onChange: (e) => setReplyPer(e.target.value),
                onBlur: () => { const n = Math.max(1, Math.min(Number(replyPer) || 1, 10)); setReplyPer(String(n)); patch({ replyPerRound: n }, '每轮回几条') },
              }))) : null,

          h('div', { 'data-bd-sep': '' }),
          h(ToggleRow, {
            label: '私信双向（有人私信它就回一句）',
            note: '默认开。你在 B站 私信里跟它说话，它会回你（陌生人的私信不回）。⭐ 查私信本身不花 token，只有真收到你的新消息时才花一点点。',
            on: Boolean(dmWatch),
            onChange: (v) => { setDmWatch(v); patch({ dmWatch: v }, '私信双向') },
          }),
          // ⭐ 2026-10-23：**不加新输入框**，只把"它认谁当主人"显示出来 —— 填错当场看得见 ✓
          (st.ownerInfo && dmWatch) ? h('div', { 'data-bd-note': '' },
            '它会认这个人当主人：',
            (st.ownerInfo.name ? st.ownerInfo.name + ' · ' : ''),
            'uid ' + st.ownerInfo.uid,
            st.ownerInfo.self ? '（就是现在登录的这个号）' : '',
            ' —— 想换人，改上面那个「要 @ 谁」就行') : null,
          h(ToggleRow, {
            label: '本地转写没字幕的视频',
            note: '默认关；开了以后，没字幕的视频会在本机转写一遍（不花 API 钱）',
            on: sw('transcribe'),
            onChange: (v) => patch({ transcribe: v }, '本地转写'),
          }),
          sw('transcribe') ? h('div', { 'data-bd-sub': '' },
            h('div', { 'data-bd-row': '' },
              h('button', { 'data-bd-btn': '', disabled: busy === 'asr', onClick: onInstallAsr },
                st.asrReady ? '重装转写依赖' : '装转写依赖'),
              h('div', { 'data-bd-note': '' },
                !st.asrReady ? '还没装 —— 现在开着也没用：没字幕的视频会被跳过（报告里会写"因无字幕跳过 N 条"）'
                  : (st.asrModelReady ? '环境和模型都好了' : '环境好了；模型会在第一次转写时自动下（几百 MB）'))),
            h('div', { 'data-bd-note': '' },
              '点一下就好：建一个独立环境、装 faster-whisper + yt-dlp，并把 Whisper 模型也下好',
              h('br'),
              '（模型默认 small，几百 MB，走国内镜像；装一次就够了）'),
            st.asrTail ? h('div', null,
              h('div', { 'data-bd-note': '' }, st.asrInstalling ? '正在装转写依赖（进度）：' : '转写依赖的日志（末尾）—— 只有「没字幕的视频」用得到它：'),
              h('pre', { 'data-bd-pre': '' }, st.asrTail)) : null) : null),

        /* ── 工作区（值班轮跑在哪儿 / 会话归到哪儿）── */
        h('div', { 'data-bd-sec': '', 'data-bd-group': 'taste', 'data-bd-away': tab === 'content' ? undefined : '' },
          h('div', { 'data-bd-h': '' }, '工作区'),
          h('select', {
            'data-bd-input': '', value: wsValue,
            onChange: (e) => patch({ workspace: e.target.value }, '工作区'),
          },
            h('option', { value: '' }, '不限定（会话留在插件家，不归任何工作区）'),
            ...(wsList || []).map((w) => h('option', { key: w.id, value: w.path },
              (w.title || w.path) + '（' + w.path + '）')),
            (wsValue && !(wsList || []).some((w) => normWs(w.path) === normWs(wsValue)))
              ? h('option', { value: wsValue }, wsValue + '（当前设置，不在列表里）') : null),
          h('div', { 'data-bd-note': '' },
            '值班轮就跑在这个目录里：会话会归到这个工作区（而不是侧栏「未分组」）、它的 AGENTS.md 会作为人设参考，'
            + '「刷过的视频」tab 也只在这个工作区的会话里出现。'),
          wsList === null ? h('div', { 'data-bd-note': '' }, '工作区列表读取中…') : null,
          (wsList && wsList.length === 0) ? h('div', { 'data-bd-note': '' }, 'DSH 里还没建过工作区 —— 先在左侧新建一个，再回来选。') : null),

        /* ── 关注什么 / 在哪儿刷 ── */
        h('div', { 'data-bd-sec': '', 'data-bd-group': 'taste', 'data-bd-away': tab === 'content' ? undefined : '' },
          h('div', { 'data-bd-h': '' }, '关注什么'),
          h('textarea', {
            'data-bd-input': '', rows: 5, placeholder: '一行一个关键词；留空 = 刷首页推荐流（像人一样随便逛）',
            value: kws ?? '', onChange: (e) => setKws(e.target.value),
          }),
          h('div', { 'data-bd-label': '' }, '排除词（一行一个）—— 标题 / UP / 简介里出现这些词的，整条跳过'),
          h('textarea', {
            'data-bd-input': '', rows: 3, placeholder: '一行一个词；留空 = 不过滤',
            value: excl ?? '', onChange: (e) => setExcl(e.target.value),
          }),
          h('div', { 'data-bd-label': '' }, '填了关键词时怎么排序'),
          h('select', { 'data-bd-input': '', value: fSort ?? 'pubdate', onChange: (e) => setFSort(e.target.value) },
            h('option', { value: 'pubdate' }, '最新（默认，适合看近几天）'),
            h('option', { value: 'click' }, '播放最多'),
            h('option', { value: 'dm' }, '弹幕最多'),
            h('option', { value: 'totalrank' }, '综合')),
          h('div', { 'data-bd-label': '' }, '它按什么说话（人设提示词）—— 留空也能用：默认口语、短句、必带一个只有看了那条视频才说得出的细节'),
          h('textarea', {
            'data-bd-input': '', rows: 6,
            placeholder: '想让它怎么说话就写在这儿 —— 比如「叫我某某，说话简短点，别用 emoji」。也可以直接填一个文件路径（如 D:\\deepseek\\AGENTS.md，或它所在的那个目录），每次运行都会重新读那个文件。留空 = 按中性说话（不扮演任何人）。',
            value: persona ?? '', onChange: (e) => setPersona(e.target.value),
          }),
          // ⭐ 2.0.5（issue #89）：把人设字数亮出来 —— 超 40000 只送前 40000、超 60000 保存就截，得让用户自己看得见
          h('div', { 'data-bd-note': '' },
            '字数：' + String(persona ?? '').length
            + (String(persona ?? '').length > 40000 ? '（⚠️ 超过 40000，超出的部分不会生效）' : '')
            + (String(persona ?? '').length > 60000 ? '（⚠️ 超过 60000，保存时会被截断）' : '')),
          h('div', { 'data-bd-note': '' },
            (st.personaFromWs && String(persona || '').trim() === '')
              ? '你现在还是用「工作区」里那份 AGENTS.md 说话的（照旧生效）。想把它搬到这儿改，就把上面的路径填成本机那个目录。'
              : '改完点下面「保存」；下一轮就按这个说话。'),
          h('div', { 'data-bd-label': '' }, '日报写多细'),
          h('select', {
            'data-bd-input': '', value: rl ?? 'full',
            onChange: (e) => { setRl(e.target.value); patch({ reportLevel: e.target.value }, '日报形态') },
          },
            h('option', { value: 'full' }, '完整 —— 每条：标题 / UP / 为什么值得（默认）'),
            h('option', { value: 'brief' }, '薄 —— 每条一两行，只留值不值得 + 链接'),
            h('option', { value: 'off' }, '不写 —— 只发评论，不生成日报文件')),
        h('div', { 'data-bd-label': '' }, '自动收藏到（这一轮挑中的视频存进你的收藏夹）'),
        h('select', {
          'data-bd-input': '', value: favId ?? '0',
          onChange: (e) => { setFavId(e.target.value); patch({ favFolderId: Math.max(0, Number(e.target.value) || 0) }, '自动收藏') },
        },
          h('option', { value: '0' }, '不收藏（默认）'),
          (favFolders || []).map((f) => h('option', { key: String(f.id), value: String(f.id) }, `${f.title}（${f.count} 条）`))),
        h('div', { 'data-bd-row': '' },
          h('button', { 'data-bd-btn': '', disabled: busy === 'fav', onClick: onFavToday }, '补收藏今天的'),
          h('div', { 'data-bd-note': '' },
            favFolders === null ? '收藏夹列表读取中…'
              : (favFolders.length ? '每轮跑完会把挑中的视频存进上面选的收藏夹'
                : '读不到收藏夹 —— 先「扫码登录」，或过会儿重开设置页'))),

          h('div', { 'data-bd-row': '' },
            msg ? h('div', { 'data-bd-msg': '', 'data-good': msgTone === 'good' ? '' : undefined, 'data-warn': msgTone === 'warn' ? '' : undefined }, msg) : null)),

        /* ── 学习笔记 / 学习报告里会长出什么 ── */
        h('div', { 'data-bd-sec': '', 'data-bd-group': 'taste', 'data-bd-away': tab === 'content' ? undefined : '' },
          h('div', { 'data-bd-h': '' }, '学习笔记（B站学习里读什么）'),
          h(ToggleRow, {
            label: '把刷到的内容写成教科书章节',
            note: '开：每轮从你上面关注的内容里挑教学向视频，读完字幕写成一篇**像教科书一样、能系统学**的章节，放进「B站学习」。关：只写日报。',
            on: sw('learnEnabled'),
            onChange: (v) => patch({ learnEnabled: v }, '学习笔记'),
          }),
          sw('learnEnabled') ? h('div', { 'data-bd-sub': '' },
            h('div', { 'data-bd-row': '' },
              h('div', { 'data-bd-grow': '' },
                h('div', { 'data-bd-label': '' }, '每天写几份'),
                h('div', { 'data-bd-note': '' }, '写多了会慢；一般 1 份够读一天')),
              h('input', {
                'data-bd-input': '', 'data-bd-num': '', type: 'number', min: 0, max: 5,
                value: learnPer ?? '',
                onChange: (e) => setLearnPer(e.target.value),
                onBlur: () => { const n = Math.max(0, Math.min(Number(learnPer) || 0, 5)); setLearnPer(String(n)); patch({ learnPerDay: n }, '每天写几份') },
              })),
            h('div', { 'data-bd-row': '' },
              h('div', { 'data-bd-grow': '' },
                h('div', { 'data-bd-label': '' }, '章节最短时长（分钟）'),
                h('div', { 'data-bd-note': '' }, '短于这个只当普通视频，不算系统课')),
              h('input', {
                'data-bd-input': '', 'data-bd-num': '', type: 'number', min: 5, max: 240,
                value: learnMin ?? '',
                onChange: (e) => setLearnMin(e.target.value),
                onBlur: () => { const n = Math.max(5, Math.min(Number(learnMin) || 15, 240)); setLearnMin(String(n)); patch({ learnMinMinutes: n }, '教程最短时长') },
              })),
            h('div', { 'data-bd-label': '' }, '学习主题（一行一个）—— 留空 = 跟上面的关键词走'),
            h('textarea', {
              'data-bd-input': '', rows: 3,
              placeholder: '例如：深度学习\nPython 数据分析\n线性代数',
              value: learnTop ?? '',
              onChange: (e) => setLearnTop(e.target.value),
              onBlur: () => {
                const arr = String(learnTop || '').split('\n').map((s) => s.trim()).filter(Boolean)
                setLearnTop(arr.join('\n'))
                patch({ learnTopics: arr }, '学习主题')
              },
            }),
            h('div', { 'data-bd-note': '' }, '写好的章节会进「B站学习」页：左边挑、右边读；内容必须来自你要看的方向，不会另搜无关的课。')) : null),

        /* ── 论文学习 ── */
        h('div', { 'data-bd-sec': '', 'data-bd-group': 'taste', 'data-bd-away': tab === 'paper' ? undefined : '' },
          h('div', { 'data-bd-h': '' }, '论文学习（每天顺手找论文）'),
          h(ToggleRow, {
            label: '每天找论文并写分析',
            note: '和B站同一轮跑：用 OpenAlex / arXiv 找近期的论文（按你下面配置的研究方向），按时间、引用、期刊筛；知网/付费论文请在「论文学习」页粘贴导入。',
            on: sw('paperEnabled'),
            onChange: (v) => patch({ paperEnabled: v }, '论文学习'),
          }),
          sw('paperEnabled') ? h('div', { 'data-bd-sub': '' },
            h('div', { 'data-bd-row': '' },
              h('div', { 'data-bd-grow': '' },
                h('div', { 'data-bd-label': '' }, '每天收几篇'),
                h('div', { 'data-bd-note': '' }, '每篇都会写一份分析笔记')),
              h('input', {
                'data-bd-input': '', 'data-bd-num': '', type: 'number', min: 0, max: 5,
                value: paperPer ?? '', onChange: (e) => setPaperPer(e.target.value),
                onBlur: () => { const n = Math.max(0, Math.min(Number(paperPer) || 0, 5)); setPaperPer(String(n)); patch({ papersPerDay: n }, '每天收几篇论文') },
              })),
            h('div', { 'data-bd-row': '' },
              h('div', { 'data-bd-grow': '' },
                h('div', { 'data-bd-label': '' }, '只看最近多少天内'),
                h('div', { 'data-bd-note': '' }, '默认 365 天；想追新可改成 180 / 90')),
              h('input', {
                'data-bd-input': '', 'data-bd-num': '', type: 'number', min: 7, max: 3650,
                value: paperDays ?? '', onChange: (e) => setPaperDays(e.target.value),
                onBlur: () => { const n = Math.max(7, Math.min(Number(paperDays) || 365, 3650)); setPaperDays(String(n)); patch({ paperDays: n }, '论文时间范围') },
              })),
            h('div', { 'data-bd-row': '' },
              h('div', { 'data-bd-grow': '' },
                h('div', { 'data-bd-label': '' }, '最低引用数'),
                h('div', { 'data-bd-note': '' }, '0 = 不限；新论文引用少，别设太高')),
              h('input', {
                'data-bd-input': '', 'data-bd-num': '', type: 'number', min: 0, max: 100000,
                value: paperMinCit ?? '', onChange: (e) => setPaperMinCit(e.target.value),
                onBlur: () => { const n = Math.max(0, Number(paperMinCit) || 0); setPaperMinCit(String(n)); patch({ paperMinCitations: n }, '论文最低引用') },
              })),
            h('div', { 'data-bd-label': '' }, '研究方向 / 主题（一行一个）—— 留空 = 神经网络 / 深度学习 / 大模型'),
            h('textarea', {
              'data-bd-input': '', rows: 3,
              placeholder: '例如：稀土MOF\n长余辉材料\n防伪材料\n（换成你自己的研究方向）',
              value: paperTop ?? '', onChange: (e) => setPaperTop(e.target.value),
              onBlur: () => {
                const arr = String(paperTop || '').split('\n').map((s) => s.trim()).filter(Boolean)
                setPaperTop(arr.join('\n'))
                patch({ paperTopics: arr }, '论文主题')
              },
            }),
            h('div', { 'data-bd-row': '' },
              h('button', { 'data-bd-btn': '', 'data-primary': '', disabled: Boolean(busy), onClick: onRunPaper }, '现在搜一轮论文')),
            h('div', { 'data-bd-note': '' }, st.paperLastRunAt ? `上次搜论文：${new Date(st.paperLastRunAt).toLocaleString('zh-CN')}` : '还没单独跑过论文'),
            h('div', { 'data-bd-label': '' }, '论文独立定时'),
            h(ToggleRow, { label: '每天定时单独跑论文', note: '开着就每天到点只跑论文搜集，不跟内容检索绑一起', on: sw('paperAuto'), onChange: (v) => patch({ paperAuto: v }, '论文自动定时') }),
            sw('paperAuto') ? h('div', { 'data-bd-row': '' },
              h('div', { 'data-bd-grow': '' }, h('div', { 'data-bd-label': '' }, '每天几点跑'), h('div', { 'data-bd-note': '' }, '例如 09:00')),
              h('input', { 'data-bd-input': '', type: 'time', value: paperAt ?? '09:00', onChange: (e) => setPaperAt(e.target.value), onBlur: () => patch({ paperAt: String(paperAt || '09:00') }, '论文定时') })) : null,
            h('div', { 'data-bd-note': '' }, '论文原文页和笔记页都能在「论文学习」里单独打开、批注；付费墙不会绕过，只存题录和摘要。')) : null),

        /* ── 环境与账号 ── */
        /* ── 它刷过的视频 ── */
        h('div', { 'data-bd-sec': '', 'data-bd-group': 'daily', 'data-bd-away': tab === 'content' ? undefined : '' },
          h('div', { 'data-bd-h': '' }, '它刷过的视频'),
          h('div', { 'data-bd-row': '' },
            h('button', { 'data-bd-btn': '', disabled: busy === 'watched', onClick: () => (watchedRows !== null ? setWatchedRows(null) : onLoadWatched(watchedState, watchedTier, watchedOffset)) },
              watchedRows !== null ? '收起' : '看它刷过什么'),
            h('div', { 'data-bd-note': '' },
              watchedRows === null ? '（点一下读出来；数据来自判重表 seen.md + 报告里的档位）'
                : (watchedTotal ? `共 ${watchedTotal} 条` : '这一类还没有记录 —— 跑一轮之后就有了'))),
          watchedRows !== null ? h('div', { 'data-bd-row': '' },
            [['', '全部'], ['picked', '挑了'], ['skipped', '跳过'], ['commented', '发给你了']].map(([v, label]) =>
              h('button', { key: v || 'all', 'data-bd-chip': '', 'aria-selected': watchedState === v ? 'true' : 'false', onClick: () => onWatchPick('state', v) }, label)),
            ['值得看', '可以看', '不值当'].map((v) =>
              h('button', { key: v, 'data-bd-chip': '', 'aria-selected': watchedTier === v ? 'true' : 'false', onClick: () => onWatchPick('tier', v) }, v))) : null,
          watchedRows !== null && watchedRows.length ? h('div', { 'data-bd-list': '' },
            watchedRows.map((x, i) => h('div', { key: x.day + x.bvid, 'data-bd-item': '' },
              // 封面走宿主代理（直连 i0.hdslb.com 会被防盗链挡，也等于把使用者 IP 交出去）
              i < 40 ? h('img', { 'data-bd-cover': '', src: API + '/cover?bv=' + x.bvid, loading: 'lazy', alt: '' }) : null,
              h('div', { 'data-bd-item-body': '' },
                h('div', { 'data-bd-item-t': '' },
                  h('a', { href: x.url, target: '_blank', rel: 'noreferrer' }, x.title)),
                h('div', { 'data-bd-item-n': '' },
                  `${x.day} · ${x.up} · `, x.picked ? '挑中了' : '跳过', (x.delivered || x.commented) ? ' · 已发给你' : '',
                  x.tier ? h('span', { 'data-bd-tier': x.tier }, ' · ' + x.tier) : null),
                x.why ? h('div', { 'data-bd-item-why': '' }, x.why) : null))))
            : null,
          watchedRows !== null && watchedTotal > WATCH_PAGE ? h('div', { 'data-bd-row': '' },
            h('button', { 'data-bd-btn': '', disabled: watchedOffset <= 0, onClick: () => onWatchPage(-WATCH_PAGE) }, '上一页'),
            h('div', { 'data-bd-note': '' }, `${watchedOffset + 1}–${Math.min(watchedOffset + WATCH_PAGE, watchedTotal)} / ${watchedTotal}`),
            h('button', { 'data-bd-btn': '', disabled: watchedOffset + WATCH_PAGE >= watchedTotal, onClick: () => onWatchPage(WATCH_PAGE) }, '下一页')) : null),

        h('div', { 'data-bd-sec': '', 'data-bd-group': 'adv', 'data-bd-away': tab === 'adv' ? undefined : '' },
          h('div', { 'data-bd-row': '' },
            h('button', { 'data-bd-btn': '', disabled: busy === 'diag', onClick: onDiagnose }, '复制诊断信息'),
            h('button', { 'data-bd-btn': '', disabled: busy === 'selfcheck', onClick: onSelfCheck }, '环境自检'),
            h('div', { 'data-bd-note': '' }, '出问题时先点这两个：第一个把环境+日志拼成一段（已自动复制），第二个逐项告诉你哪一步不通。')),
          checks && checks.length ? h('div', { 'data-bd-list': '', 'data-bd-checks': '' },
            checks.map((x) => h('div', { key: x.name, 'data-bd-item': '', 'data-bd-item-t': '' },
              h('div', { 'data-bd-item-t': '' }, (x.ok ? '正常 · ' : '有问题 · ') + x.name),
              h('div', { 'data-bd-item-n': '' }, x.detail || ''),
              x.ok ? null : h('div', { 'data-bd-item-why': '' }, '怎么办：' + (x.fix || '把诊断信息发给作者'))))) : null,
          diag ? h('pre', { 'data-bd-pre': '' }, diag) : null,
          h('div', { 'data-bd-h': '' }, '环境与账号'),
          h('div', { 'data-bd-row': '' },
            h('button', { 'data-bd-btn': '', disabled: busy === 'install', onClick: onInstall },
              st.venvReady ? '重装主依赖' : '装主依赖（建 venv）'),
            h('button', { 'data-bd-btn': '', disabled: busy === 'check', onClick: onCheck }, '测一下'),
            h('button', { 'data-bd-btn': '', disabled: busy === 'update', onClick: onCheckUpdate }, '检查更新'),
            newVer ? h('button', { 'data-bd-btn': '', 'data-primary': '', disabled: busy === 'upgrade', onClick: onUpgrade }, '一键升级到 v' + newVer) : null,
            h('button', { 'data-bd-btn': '', disabled: busy === 'login', onClick: onLoginStart }, '扫码登录'),
            h('div', { 'data-bd-note': '' },
              !st.venvReady ? (st.installFailed ? '上次没装成 → 看下面日志' : '还没装 → 先点「装主依赖」')
                : (st.loggedIn ? '装好了 → 下一步「扫码登录」' : '环境好了 → 点「扫码登录」'))),
          loginState ? h('div', { 'data-bd-msg': '', 'data-good': loginTone === 'good' ? '' : undefined, 'data-warn': loginTone === 'warn' ? '' : undefined }, loginState) : null,
          st.installTail ? h('div', null,
            h('div', { 'data-bd-note': '' }, st.installing ? '正在装主依赖（进度）：' : '主依赖的日志（B站 搜索 / 字幕 / 评论 用得到，末尾）：'),
            h('pre', { 'data-bd-pre': '' }, st.installTail)) : null,
          login?.qr ? h('div', { 'data-bd-qr': '' },
            h('img', { src: login.qr, alt: 'B站登录二维码' }),
            h('div', { 'data-bd-note': '' },
              '手机 B站 → 我的 → 扫一扫。',
              h('br'),
              '确认时选「记住我 / 长期」那张 —— 选 24 小时的话，明天就得重扫。')) : null),
          (Array.isArray(st.missingDeps) && st.missingDeps.length)
            ? h('div', { 'data-bd-note': '' }, '还缺这几项：' + st.missingDeps.join(' / ') + '（qrcode = 画登录二维码用的）—— 点一次「重装主依赖」就会补上')
            : null,

        /* ── 它是怎么干活的（给他看的） ── */
        h('div', { 'data-bd-sec': '', 'data-bd-group': 'adv', 'data-bd-away': tab === 'adv' ? undefined : '' },
          h('div', { 'data-bd-h': '' }, '它的地盘'),
          h('div', { 'data-bd-kv': '' },
            `家目录：${st.home}`,
            h('br'),
            `今天的报告：${st.report}`),
          h('div', { 'data-bd-row': '' },
            h('button', { 'data-bd-btn': '', disabled: busy === 'report', onClick: onShowReport },
              report !== null ? '收起报告' : '看今天的报告'),
            h('button', { 'data-bd-btn': '', onClick: () => onOpenFolder('out') }, '打开报告文件夹'),
            h('button', { 'data-bd-btn': '', onClick: () => onOpenFolder('home') }, '打开家目录'),
            h('button', { 'data-bd-btn': '', disabled: busy === 'verify', onClick: onVerify },
              '复核评论'),
            h('button', { 'data-bd-btn': '', onClick: () => copyText(st.report) }, '复制报告路径')),
          report !== null ? h('pre', { 'data-bd-pre': '' }, report) : null),
      )
    }

    /* ⭐⭐ 2026-11-09：学习报告重做（左选右读）
     * 需求：刷到「使用者要求的内容」时，写成能直接读的教程；这一页要**容易挑**、**读起来像文章**。
     * 数据：GET /notes（索引）、GET /note?file=（正文）。正文由 duty_note_write 落盘。 */

    const STUDY_READ_KEY = 'bd-study-read'
    const STUDY_LAST_KEY = 'bd-study-last'
    const bdReadMap = () => { try { return JSON.parse(localStorage.getItem(STUDY_READ_KEY) || '{}') || {} } catch { return {} } }
    const bdMarkRead = (f) => { try { const m = bdReadMap(); m[f] = Date.now(); localStorage.setItem(STUDY_READ_KEY, JSON.stringify(m)) } catch { /* 隐私模式就算了 */ } }
    const bdLastFile = () => { try { return localStorage.getItem(STUDY_LAST_KEY) || '' } catch { return '' } }
    const bdSetLastFile = (f) => { try { localStorage.setItem(STUDY_LAST_KEY, f) } catch { /* 忽略 */ } }

    const bdEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    const bdInline = (s) => {
      let t = bdEsc(s)
      t = t.replace(/\$([^$\n]+?)\$/g, '<span class="bd-math">$1</span>')
      t = t.replace(/`([^`\n]+?)`/g, '<code>$1</code>')
      t = t.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
      t = t.replace(/(^|[^*])\*([^*\n]+?)\*/g, '$1<em>$2</em>')
      t = t.replace(/\[([^\]]+?)\]\((https?:\/\/[^)\s]+?)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
      t = t.replace(/(^|[\s(（])(https?:\/\/[^\s<)）]+)/g, '$1<a href="$2" target="_blank" rel="noreferrer">$2</a>')
      return t
    }

    /* 够用的 markdown → HTML：标题 / 列表 / 代码块 / 引用 / 表格 / 粗斜体 / 公式。
     * 纯前端、无依赖；所有文本先转义，绝不把笔记里的原文当 HTML 执行。 */
    const bdMarkdown = (raw, prefix) => {
      const lines = String(raw || '').replace(/\r\n/g, '\n').split('\n')
      const toc = []
      const html = []
      let i = 0
      let hid = 0
      let listBuf = null
      const flushList = () => {
        if (!listBuf) return
        html.push('<' + listBuf.tag + '>' + listBuf.items.map((x) => '<li>' + x + '</li>').join('') + '</' + listBuf.tag + '>')
        listBuf = null
      }
      let para = []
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
          html.push('<pre><code' + (lang ? ' data-lang="' + bdEsc(lang) + '"' : '') + '>' + bdEsc(buf.join('\n')) + '</code></pre>')
          continue
        }
        // 行间公式：单行 $$...$$，或单独一行的 $$ 开块
        const mm = /^\$\$(.+?)\$\$\s*$/.exec(t)
        if (mm) {
          flushList(); flushP()
          html.push('<div class="bd-math-block">' + bdEsc(mm[1]) + '</div>')
          i++; continue
        }
        if (/^\$\$/.test(t)) {
          flushList(); flushP()
          const buf = [t.replace(/^\$\$/, '')]
          i++
          while (i < lines.length && !/\$\$/.test(lines[i])) { buf.push(lines[i]); i++ }
          if (i < lines.length) { const tail = lines[i].replace(/\$\$.*$/, ''); if (tail.trim()) buf.push(tail); i++ }
          html.push('<div class="bd-math-block">' + bdEsc(buf.join('\n').trim()) + '</div>')
          continue
        }
        if (!t) { flushList(); flushP(); i++; continue }
        const hm = /^(#{1,6})\s+(.*)$/.exec(t)
        if (hm) {
          flushList(); flushP()
          const lv = hm[1].length
          const id = prefix + '-h-' + (++hid)
          if (lv === 2 || lv === 3) toc.push({ level: lv, text: hm[2].replace(/[*`$]/g, '').trim(), id })
          html.push('<h' + lv + ' id="' + id + '">' + bdInline(hm[2]) + '</h' + lv + '>')
          i++; continue
        }
        if (/^([-*_])\1{2,}$/.test(t.replace(/\s/g, ''))) { flushList(); flushP(); html.push('<hr>'); i++; continue }
        if (/^>\s?/.test(t)) {
          flushList(); flushP()
          const buf = []
          while (i < lines.length && /^>\s?/.test(lines[i].trim())) { buf.push(bdInline(lines[i].trim().replace(/^>\s?/, ''))); i++ }
          html.push('<blockquote>' + buf.join('<br>') + '</blockquote>')
          continue
        }
        if (t.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1])) {
          flushList(); flushP()
          const head = cells(t)
          i += 2
          const rows = []
          while (i < lines.length && lines[i].includes('|') && lines[i].trim()) { rows.push(cells(lines[i])); i++ }
          html.push('<table><thead><tr>' + head.map((c) => '<th>' + bdInline(c) + '</th>').join('') + '</tr></thead><tbody>'
            + rows.map((r) => '<tr>' + r.map((c) => '<td>' + bdInline(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table>')
          continue
        }
        const lm = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(line)
        if (lm) {
          flushP()
          const tag = /\d+\./.test(lm[2]) ? 'ol' : 'ul'
          if (listBuf && listBuf.tag !== tag) flushList()
          if (!listBuf) listBuf = { tag, items: [] }
          listBuf.items.push(bdInline(lm[3]))
          i++; continue
        }
        flushList()
        para.push(bdInline(t))
        i++
      }
      flushList(); flushP()
      return { html: html.join('\n'), toc }
    }

    /* 去掉笔记开头那段「视频 / UP / 主题 / 分类」元信息（页面顶部已经显示了，别读两遍） */
    const bdStripMeta = (md) => {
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

    const StudyDesk = () => {
      const [items, setItems] = React.useState(null)
      const [err, setErr] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [winBusy, setWinBusy] = React.useState('')     // 正在开独立窗口的那一篇（防连点）
      const [active, setActive] = React.useState('')
      const [raw, setRaw] = React.useState('')
      const [openErr, setOpenErr] = React.useState('')
      const [q, setQ] = React.useState('')
      const [cat, setCat] = React.useState('')
      const [sort, setSort] = React.useState('new')
      const [unreadOnly, setUnreadOnly] = React.useState(false)
      const [reads, setReads] = React.useState(() => bdReadMap())
      const scrollRef = React.useRef(null)
      const prefix = React.useRef('bd-doc-' + Math.random().toString(36).slice(2, 8)).current

      const load = React.useCallback(async (auto) => {
        if (!auto) setBusy(true)
        setErr('')
        try {
          const r = await jget('/notes')
          setItems(Array.isArray(r?.items) ? r.items : [])
        } catch (e) { setErr('读不到笔记列表：' + String(e?.message ?? e)); setItems([]) }
        finally { if (!auto) setBusy(false) }
      }, [])
      React.useEffect(() => { load(true) }, [load])

      // ⭐ 2026-11-11：页内窗口那版把标注存在 localStorage；换成系统窗口后统一存进宿主的
      //    annotations.json。第一次进页面时把旧的那份搬过去，搬完就删键（只做一次）。
      React.useEffect(() => {
        let map = null
        try { map = JSON.parse(localStorage.getItem('bd-note-anns') || 'null') } catch { map = null }
        if (!map || typeof map !== 'object' || Array.isArray(map) || !Object.keys(map).length) return
        jpost('/anns-migrate', { map }).then(() => {
          try { localStorage.removeItem('bd-note-anns') } catch { /* 忽略 */ }
        }).catch(() => { /* 没搬成就下次再试 */ })
      }, [])

      const openNote = React.useCallback(async (file) => {
        setActive(file); setRaw(''); setOpenErr('')
        bdSetLastFile(file); bdMarkRead(file); setReads(bdReadMap())
        try {
          const r = await jget('/note?file=' + encodeURIComponent(file))
          setRaw(r?.exists ? String(r.text || '') : '（这份笔记的文件不见了）')
        } catch (e) { setOpenErr('读不到这份笔记：' + String(e?.message ?? e)) }
      }, [])

      // 第一次进来：优先打开上次读的那篇；没有就打开最新一篇
      React.useEffect(() => {
        if (items === null || active || !items.length) return
        const want = bdLastFile()
        const hit = items.find((x) => x.file === want) || items[0]
        if (hit) openNote(hit.file)
      }, [items, active, openNote])

      // 换一篇时把阅读区滚回顶部
      React.useEffect(() => { try { if (scrollRef.current) scrollRef.current.scrollTop = 0 } catch { /* 忽略 */ } }, [active])

      const all = items || []
      const catOf = (x) => String(x.category || '').trim()
        || String(x.topic || '').split(' · ')[0].trim() || '未分类'
      const catCount = new Map()
      for (const x of all) { const c = catOf(x); catCount.set(c, (catCount.get(c) || 0) + 1) }
      const cats = [...catCount.keys()].sort((a, b) => catCount.get(b) - catCount.get(a))
      const kw = q.trim().toLowerCase()
      const isRead = (f) => Boolean(reads[f])
      const shown = all.filter((x) => (!cat || catOf(x) === cat)
        && (!unreadOnly || !isRead(x.file))
        && (!kw || [x.title, x.topic, x.up, x.category, x.bvid, x.summary]
          .some((v) => String(v || '').toLowerCase().includes(kw))))
      shown.sort((a, b) => {
        if (sort === 'long') return (Number(b.minutes) || 0) - (Number(a.minutes) || 0)
        if (sort === 'title') return String(a.title || '').localeCompare(String(b.title || ''), 'zh')
        return String(b.date || '').localeCompare(String(a.date || '')) || String(b.updated || '').localeCompare(String(a.updated || ''))
      })
      const mins = all.reduce((s, x) => s + (Number(x.minutes) || 0), 0)
      const nowMonth = new Date().toISOString().slice(0, 7)
      const thisMonth = all.filter((x) => String(x.date || '').startsWith(nowMonth)).length
      const unreadN = all.filter((x) => !isRead(x.file)).length
      const cur = all.find((x) => x.file === active) || null
      const doc = React.useMemo(() => bdMarkdown(bdStripMeta(raw), prefix), [raw, prefix])
      const idx = shown.findIndex((x) => x.file === active)
      const chip = (label, on, onState) => h('button', {
        key: label, 'data-bd-chip': '', 'aria-selected': onState ? 'true' : 'false', onClick: on,
      }, label)
      const go = (delta) => {
        if (idx < 0) return
        const next = shown[idx + delta]
        if (next) openNote(next.file)
      }
      // ⭐ 系统级独立窗口：宿主渲染成一张独立网页，用浏览器 --app 窗口打开（拖动/缩放交给系统）
      const openWindow = async (file) => {
        setWinBusy(file)
        try {
          const r = await jpost('/window', { file })
          if (!r || r.ok !== true) setErr('打不开独立窗口：' + String(r?.error || '未知原因'))
          else setErr('')
        } catch (e) { setErr('打不开独立窗口：' + String(e?.message ?? e)) }
        finally { setWinBusy('') }
      }
      const bv = cur?.bvid ? 'https://www.bilibili.com/video/' + cur.bvid : ''

      return h('div', { 'data-bd-page': '', 'data-bd-wide': '' },
        h('div', { 'data-bd-row': '' },
          h('div', { 'data-bd-h': '' }, 'B站学习 · 教科书'),
          h('div', { 'data-bd-note': '' }, items === null ? '读取中…'
            : all.length
              ? `共 ${all.length} 章 · 本月 ${thisMonth} 章 · 累计 ${Math.floor(mins / 60)} 小时 ${mins % 60} 分` + (unreadN ? ` · 未读 ${unreadN} 章` : '') + ' · 每一章都能从头读到尾、系统学会'
              : '还没有笔记'),
          h('span', { 'data-bd-grow': '' }),
          h('button', {
            'data-bd-btn': '',
            'data-primary': cur ? '' : undefined,
            disabled: !cur || Boolean(winBusy),
            title: '把这一章放进系统里的独立窗口（浏览器 --app 窗口）：可拖动 / 最大化 / 缩放，选中正文能高亮、写批注',
            onClick: () => {
              if (!cur || winBusy) return
              bdMarkRead(cur.file); setReads(bdReadMap())
              openWindow(cur.file)
            },
          }, winBusy === cur?.file ? '正在打开…' : '在独立窗口打开 ⤢'),
          h('button', { 'data-bd-btn': '', disabled: busy, onClick: () => load(false) }, busy ? '读…' : '刷新'),
          h('button', {
            'data-bd-btn': '',
            onClick: () => { jpost('/open', { what: 'home' }).catch(() => {}) },
          }, '打开笔记目录')),
        err ? h('div', { 'data-bd-msg': '' }, err) : null,

        h('div', { 'data-bd-study': '' },
          /* ── 左：目录（好选） ── */
          h('div', { 'data-bd-study-side': '' },
            h('input', {
              'data-bd-input': '', placeholder: '搜标题 / 主题 / 分类 / UP / BV',
              value: q, onChange: (e) => setQ(e.target.value),
            }),
            cats.length ? h('div', { 'data-bd-row': '' },
              chip('全部 (' + all.length + ')', () => setCat(''), cat === ''),
              cats.map((c) => chip(c + ' (' + catCount.get(c) + ')', () => setCat(cat === c ? '' : c), cat === c))) : null,
            h('div', { 'data-bd-row': '' },
              chip('最新', () => setSort('new'), sort === 'new'),
              chip('最长', () => setSort('long'), sort === 'long'),
              chip('标题', () => setSort('title'), sort === 'title'),
              h('span', { 'data-bd-grow': '' }),
              chip('只看未读' + (unreadN ? ' (' + unreadN + ')' : ''), () => setUnreadOnly(!unreadOnly), unreadOnly)),
            (kw || cat || unreadOnly) ? h('div', { 'data-bd-note': '' }, `筛出 ${shown.length} 份`) : null,
            shown.length
              ? h('div', { 'data-bd-study-list': '' }, shown.map((it) => h('button', {
                key: it.file,
                'data-bd-card': '',
                'data-on': it.file === active ? '' : undefined,
                onClick: () => openNote(it.file),
              },
              h('span', { 'data-bd-card-t': '' }, !isRead(it.file) ? h('span', { 'data-bd-dot': '' }) : null,
                it.title || String(it.file || '').replace(/^\d{4}-\d{2}-\d{2}[-_]?/, '').replace(/\.md$/i, '')),
              h('span', { 'data-bd-card-m': '' }, [it.date, catOf(it), it.minutes ? it.minutes + ' 分钟' : '', it.up,
                Number(it.anns) > 0 ? it.anns + ' 条标注' : '']
                .map((x) => String(x || '').trim()).filter(Boolean).join(' · ')),
              it.summary ? h('span', { 'data-bd-card-s': '' }, String(it.summary).trim()) : null)))
              : h('div', { 'data-bd-note': '' }, all.length ? '没有符合筛选的笔记' : '还没有笔记 —— 开着「学习笔记」时，每轮会挑你要求的内容写成教科书式的章节。')),

          /* ── 右：正文（好读） ── */
          h('div', { 'data-bd-study-main': '' },
            !cur
              ? h('div', { 'data-bd-study-empty': '' },
                h('div', { 'data-bd-study-title': '' }, all.length ? '从左边挑一章' : '这里会放能系统学习的教科书章节'),
                h('div', { 'data-bd-note': '' }, all.length
                  ? '左边是按分类 / 时间排好的目录；点一章，这边就从头读到尾。读过的标题前会留一个蓝点消失。'
                  : '每天那一轮刷到你要求的内容时，会把值得学的写成一篇教科书式的教程放在这里；点左边的目录就能读。'),
                !all.length ? h('div', { 'data-bd-note': '' },
                  '还没有笔记：先去「B站有关配置」把「学习笔记」开着，再跑一轮。') : null)
              : h(React.Fragment, null,
                h('div', { 'data-bd-study-head': '' },
                  h('div', { 'data-bd-study-title': '' }, cur.title || cur.file),
                  h('div', { 'data-bd-study-meta': '' },
                    cur.date ? h('span', null, cur.date) : null,
                    cur.category ? h('span', null, cur.category) : null,
                    cur.topic ? h('span', null, cur.topic) : null,
                    cur.minutes ? h('span', null, cur.minutes + ' 分钟') : null,
                    cur.up ? h('span', null, 'UP：' + cur.up) : null,
                    bv ? h('a', {
                      href: bv, onClick: (e) => { e.preventDefault(); jpost('/open', { what: 'url', u: bv }).catch(() => {}) },
                    }, '在 B站 打开原视频 ↗') : null)),
                doc.toc.length > 1 ? h('div', { 'data-bd-toc': '' }, doc.toc.map((x) => h('a', {
                  key: x.id, href: '#' + x.id,
                  style: { marginLeft: x.level === 3 ? '8px' : '0' },
                  onClick: (e) => {
                    e.preventDefault()
                    try { document.getElementById(x.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) } catch { /* 忽略 */ }
                  },
                }, x.text))) : null,
                h('div', { 'data-bd-study-scroll': '', ref: scrollRef },
                  openErr ? h('div', { 'data-bd-msg': '' }, openErr) : null,
                  openErr ? null : h('article', {
                    'data-bd-doc': '',
                    dangerouslySetInnerHTML: { __html: doc.html || '<p>（这篇是空的）</p>' },
                  })),
                (shown.length > 1) ? h('div', { 'data-bd-row': '', style: { padding: '0 20px 14px' } },
                  h('button', { 'data-bd-btn': '', disabled: idx <= 0, onClick: () => go(-1) }, '← 上一篇'),
                  h('div', { 'data-bd-note': '' }, idx >= 0 ? `${idx + 1} / ${shown.length}` : ''),
                  h('button', { 'data-bd-btn': '', disabled: idx < 0 || idx >= shown.length - 1, onClick: () => go(1) }, '下一篇 →')) : null)),
        ),
      )
    }

    /* ⭐ 2026-11-12：论文学习 —— 大标题点开是「论文原文 / 分析笔记」两个选项，各自可独立成页、可批注 */
    const PAPER_READ_KEY = 'bd-paper-read'
    const PAPER_LAST_KEY = 'bd-paper-last'
    const paperReadMap = () => { try { return JSON.parse(localStorage.getItem(PAPER_READ_KEY) || '{}') || {} } catch { return {} } }
    const paperMarkRead = (id) => { try { const m = paperReadMap(); m[id] = Date.now(); localStorage.setItem(PAPER_READ_KEY, JSON.stringify(m)) } catch { /* 忽略 */ } }
    const paperLast = () => { try { return localStorage.getItem(PAPER_LAST_KEY) || '' } catch { return '' } }
    const paperSetLast = (id) => { try { localStorage.setItem(PAPER_LAST_KEY, id) } catch { /* 忽略 */ } }

    /* 把「网页/知网上复制下来的题录 + 摘要 + 正文」拆成字段。拆不准也没关系，下面还能手改。 */
    const bdParsePaper = (text) => {
      const s = String(text || '').replace(/\r\n/g, '\n').trim()
      const out = { title: '', authors: '', year: '', journal: '', doi: '', url: '', keywords: '', abstract: '', paperText: '' }
      if (!s) return out
      const lines = s.split('\n')
      const first = lines.find((l) => l.trim()) || ''
      out.title = first.replace(/^\s*(题名|标题|Title)\s*[:：]\s*/i, '').trim()
      const grab = (re) => { const l = lines.find((x) => re.test(x)); return l ? l.replace(re, '').trim() : '' }
      out.authors = grab(/^\s*(作者|Author(?:s)?)\s*[:：]\s*/i)
      out.journal = grab(/^\s*(期刊|来源|会议|Journal|Venue)\s*[:：]\s*/i)
      out.keywords = grab(/^\s*(关键词|关键字|Keywords?)\s*[:：]\s*/i)
      out.doi = (s.match(/10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+/) || [''])[0]
      out.year = (s.match(/\b(?:19|20)\d{2}\b/) || [''])[0]
      out.url = (s.match(/https?:\/\/[^\s)）]+/) || [''])[0]
      const am = /(?:^|\n)\s*(摘要|Abstract)\s*[:：]?\s*([\s\S]*?)(?=\n\s*(?:关键词|关键字|Keywords?|正文|全文|引言|Introduction)\b|$)/i.exec(s)
      if (am) out.abstract = am[2].trim()
      const bm = /(?:^|\n)\s*(正文|全文|Full\s*Text)\s*[:：]?\s*([\s\S]*)$/i.exec(s)
      if (bm) out.paperText = bm[2].trim()
      return out
    }

    const PaperDesk = () => {
      const [items, setItems] = React.useState(null)
      const [err, setErr] = React.useState('')
      const [busy, setBusy] = React.useState('')
      const [q, setQ] = React.useState('')
      const [year, setYear] = React.useState('')
      const [sort, setSort] = React.useState('new')
      const [unreadOnly, setUnreadOnly] = React.useState(false)
      const [openId, setOpenId] = React.useState('')
      const [active, setActive] = React.useState('')
      const [view, setView] = React.useState('paper')
      const [raw, setRaw] = React.useState('')
      const [meta, setMeta] = React.useState(null)
      const [openErr, setOpenErr] = React.useState('')
      const [winBusy, setWinBusy] = React.useState('')
      const [analyzeBusy, setAnalyzeBusy] = React.useState('')
      const [impOpen, setImpOpen] = React.useState(false)
      const [paste, setPaste] = React.useState('')
      const [form, setForm] = React.useState({ title: '', authors: '', year: '', journal: '', doi: '', url: '', keywords: '', abstract: '', paperText: '', note: '' })
      const [reads, setReads] = React.useState(() => paperReadMap())
      const scrollRef = React.useRef(null)
      const prefix = React.useRef('bd-paper-' + Math.random().toString(36).slice(2, 8)).current

      const load = React.useCallback(async (auto) => {
        if (!auto) setBusy('load')
        setErr('')
        try {
          const r = await jget('/papers')
          setItems(Array.isArray(r?.items) ? r.items : [])
        } catch (e) { setErr('读不到论文列表：' + String(e?.message ?? e)); setItems([]) }
        finally { if (!auto) setBusy('') }
      }, [])
      React.useEffect(() => { load(true) }, [load])

      const openPaper = React.useCallback(async (id, kind) => {
        const k = kind === 'note' ? 'note' : 'paper'
        setActive(id); setView(k); setRaw(''); setMeta(null); setOpenErr('')
        paperSetLast(id); paperMarkRead(id); setReads(paperReadMap())
        try {
          const r = await jget('/paper?id=' + encodeURIComponent(id) + '&kind=' + k)
          setRaw(r?.exists ? String(r.text || '') : '（这篇论文不在了）')
          setMeta(r?.meta || null)
        } catch (e) { setOpenErr('读不到这篇：' + String(e?.message ?? e)) }
      }, [])

      React.useEffect(() => { try { if (scrollRef.current) scrollRef.current.scrollTop = 0 } catch { /* 忽略 */ } }, [active, view])

      // 第一次进来：打开上次看的那篇；没有就打开最新收录的一篇
      React.useEffect(() => {
        if (items === null || active || !items.length) return
        const want = paperLast()
        const hit = items.find((x) => x.id === want) || items[0]
        if (hit) { setOpenId(hit.id); openPaper(hit.id, 'paper') }
      }, [items, active, openPaper])

      const all = items || []
      const authText = (x) => Array.isArray(x?.authors) ? x.authors.join('、') : String(x?.authors || '')
      const years = [...new Set(all.map((x) => String(x.year || '')).filter(Boolean))].sort((a, b) => b.localeCompare(a))
      const kw = q.trim().toLowerCase()
      const isRead = (id) => Boolean(reads[id])
      const shown = all.filter((x) => (!year || String(x.year) === year)
        && (!unreadOnly || !isRead(x.id))
        && (!kw || [x.title, x.journal, x.abstract, authText(x), x.topic]
          .some((v) => String(v || '').toLowerCase().includes(kw))))
      shown.sort((a, b) => {
        if (sort === 'cite') return (Number(b.citations) || 0) - (Number(a.citations) || 0)
        if (sort === 'year') return (Number(b.year) || 0) - (Number(a.year) || 0)
        return String(b.added || '').localeCompare(String(a.added || ''))
      })
      const totalCites = all.reduce((s, x) => s + (Number(x.citations) || 0), 0)
      const unreadN = all.filter((x) => !isRead(x.id)).length
      const cur = all.find((x) => x.id === active) || null
      const doc = React.useMemo(() => bdMarkdown(bdStripMeta(raw), prefix), [raw, prefix])
      const chip = (label, on, onState) => h('button', {
        key: label, 'data-bd-chip': '', 'aria-selected': onState ? 'true' : 'false', onClick: on,
      }, label)
      const setF = (k, v) => setForm((f) => ({ ...f, [k]: v }))

      const openWin = async () => {
        if (!active) return
        setWinBusy(active)
        try {
          const r = await jpost('/paper-window', { id: active, kind: view })
          if (!r || r.ok !== true) setErr('打不开独立窗口：' + String(r?.error || '未知原因'))
          else setErr('')
        } catch (e) { setErr('打不开独立窗口：' + String(e?.message ?? e)) }
        finally { setWinBusy('') }
      }
      const openPdf = async (id) => {
        try {
          const r = await jpost('/paper-open', { id, what: 'pdf' })
          if (!r || r.ok !== true) setErr('打不开 PDF：' + String(r?.error || '未知原因'))
        } catch (e) { setErr('打不开 PDF：' + String(e?.message ?? e)) }
      }
      const openUrl = async (id) => {
        try {
          const r = await jpost('/paper-open', { id, what: 'url' })
          if (!r || r.ok !== true) setErr('打不开原文：' + String(r?.error || '未知原因'))
        } catch (e) { setErr('打不开原文：' + String(e?.message ?? e)) }
      }
      const analyze = async () => {
        if (!active) return
        setAnalyzeBusy(active)
        setErr('')
        try {
          const r = await jpost('/paper-analyze', { id: active })
          if (!r || r.ok !== true) setErr('分析没起来：' + String(r?.error || '未知原因'))
          else {
            setErr('已经在后台读这篇了 —— 大约 1-2 分钟后回来点「刷新」就能看到分析笔记。')
            setTimeout(() => { load(false).catch(() => {}) }, 75_000)
          }
        } catch (e) { setErr('分析没起来：' + String(e?.message ?? e)) }
        finally { setAnalyzeBusy('') }
      }
      const doParse = () => {
        const p = bdParsePaper(paste)
        setForm((f) => ({ ...f, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v)), title: p.title || f.title }))
      }
      const saveImport = async () => {
        if (!String(form.title || '').trim()) { setErr('至少要填论文标题'); return }
        setBusy('import')
        try {
          const r = await jpost('/paper-import', {
            meta: {
              title: form.title, authors: form.authors, year: form.year, journal: form.journal,
              doi: form.doi, url: form.url, keywords: form.keywords, abstract: form.abstract,
              source: '手动导入', topic: '',
            },
            paperText: form.paperText, note: form.note,
          })
          if (!r || r.ok !== true) throw new Error(r?.error || '保存失败')
          setImpOpen(false); setPaste('')
          await load(false)
          if (r.id) openPaper(r.id, 'paper')
        } catch (e) { setErr('导入失败：' + String(e?.message ?? e)) }
        finally { setBusy('') }
      }

      return h('div', { 'data-bd-page': '', 'data-bd-wide': '' },
        h('div', { 'data-bd-row': '' },
          h('div', { 'data-bd-h': '' }, '论文学习'),
          h('div', { 'data-bd-note': '' }, items === null ? '读取中…'
            : all.length ? `共 ${all.length} 篇 · 累计 ${totalCites} 次引用` + (unreadN ? ` · 未读 ${unreadN} 篇` : '') + ' · 每篇都有「论文原文」和「分析笔记」两页，可批注'
              : '还没有论文'),
          h('span', { 'data-bd-grow': '' }),
          h('button', { 'data-bd-btn': '', 'data-primary': impOpen ? '' : undefined, onClick: () => setImpOpen(!impOpen) }, impOpen ? '收起导入' : '＋ 导入论文'),
          h('button', { 'data-bd-btn': '', disabled: busy === 'load', onClick: () => load(false) }, busy === 'load' ? '读…' : '刷新'),
          h('button', { 'data-bd-btn': '', onClick: () => { jpost('/open', { what: 'home' }).catch(() => {}) } }, '打开论文目录')),
        err ? h('div', { 'data-bd-msg': '' }, err) : null,

        impOpen ? h('div', { 'data-bd-imp': '' },
          h('div', { 'data-bd-label': '' }, '① 把知网 / 网页上的题录、摘要、正文粘在这里（可选，粘完点「自动拆」）'),
          h('textarea', {
            'data-bd-input': '', 'data-bd-big': '', rows: 6,
            placeholder: '支持从任何论文网站复制：标题、作者、期刊、年份、摘要、正文……\n粘完点下面「自动拆」，拆出来的字段还能手改。',
            value: paste, onChange: (e) => setPaste(e.target.value),
          }),
          h('div', { 'data-bd-row': '' },
            h('button', { 'data-bd-btn': '', onClick: doParse }, '自动拆'),
            h('div', { 'data-bd-note': '' }, '拆不准没关系，下面每个字段都能自己改。')),
          h('div', { 'data-bd-label': '' }, '② 题录与正文（能填多少填多少）'),
          h('div', { 'data-bd-imp-grid': '' },
            ...[['title', '标题 *'], ['authors', '作者（顿号/逗号分隔）'], ['year', '年份'], ['journal', '期刊 / 会议'],
              ['doi', 'DOI'], ['url', '原文链接'], ['keywords', '关键词']].map(([k, label]) =>
              h('div', { 'data-bd-cell': '', key: k },
                h('div', { 'data-bd-note': '' }, label),
                h('input', { 'data-bd-input': '', value: form[k] ?? '', onChange: (e) => setF(k, e.target.value) })))),
          h('div', { 'data-bd-cell': '' },
            h('div', { 'data-bd-note': '' }, '摘要'),
            h('textarea', { 'data-bd-input': '', rows: 4, value: form.abstract, onChange: (e) => setF('abstract', e.target.value) })),
          h('div', { 'data-bd-cell': '' },
            h('div', { 'data-bd-note': '' }, '论文正文（可选；复制的全文放这里，原文页就能批注）'),
            h('textarea', { 'data-bd-input': '', 'data-bd-big': '', rows: 8, value: form.paperText, onChange: (e) => setF('paperText', e.target.value) })),
          h('div', { 'data-bd-cell': '' },
            h('div', { 'data-bd-note': '' }, '分析笔记（可选；留空的话，等全文粘好后点「让 AI 分析这篇」。只有摘要不会写分析）'),
            h('textarea', { 'data-bd-input': '', rows: 6, value: form.note, onChange: (e) => setF('note', e.target.value) })),
          h('div', { 'data-bd-row': '' },
            h('button', { 'data-bd-btn': '', 'data-primary': '', disabled: busy === 'import', onClick: saveImport }, busy === 'import' ? '保存中…' : '保存并打开'),
            h('button', { 'data-bd-btn': '', onClick: () => setImpOpen(false) }, '取消'),
            h('div', { 'data-bd-note': '' }, '只存在本机；不会上传，也不会绕过任何付费墙。'))) : null,

        h('div', { 'data-bd-study': '' },
          h('div', { 'data-bd-study-side': '' },
            h('input', { 'data-bd-input': '', placeholder: '搜标题 / 作者 / 期刊 / 摘要', value: q, onChange: (e) => setQ(e.target.value) }),
            years.length ? h('div', { 'data-bd-row': '' },
              chip('全部年份', () => setYear(''), year === ''),
              years.map((y) => chip(y + ' (' + all.filter((x) => String(x.year) === y).length + ')', () => setYear(year === y ? '' : y), year === y))) : null,
            h('div', { 'data-bd-row': '' },
              chip('最新收录', () => setSort('new'), sort === 'new'),
              chip('引用最多', () => setSort('cite'), sort === 'cite'),
              chip('年份', () => setSort('year'), sort === 'year'),
              h('span', { 'data-bd-grow': '' }),
              chip('只看未读' + (unreadN ? ' (' + unreadN + ')' : ''), () => setUnreadOnly(!unreadOnly), unreadOnly)),
            (kw || year || unreadOnly) ? h('div', { 'data-bd-note': '' }, `筛出 ${shown.length} 篇`) : null,
            !shown.length && all.length ? h('div', { 'data-bd-note': '' }, '没有符合筛选的论文') : null,
            h('div', { 'data-bd-study-list': '' },
              shown.map((x) => h('div', { key: x.id, 'data-bd-paper-item': '' },
                h('button', {
                  'data-bd-card': '', 'data-on': x.id === openId ? '' : undefined,
                  onClick: () => setOpenId(openId === x.id ? '' : x.id),
                },
                h('span', { 'data-bd-card-t': '' }, !isRead(x.id) ? h('span', { 'data-bd-dot': '' }) : null, x.title),
                h('span', { 'data-bd-card-m': '' }, [x.year, x.journal, x.citations ? x.citations + ' 次引用' : '', x.fulltext ? '全文' : '仅摘要', (Number(x.annsPaper) + Number(x.annsNote)) ? (Number(x.annsPaper) + Number(x.annsNote)) + ' 条批注' : '']
                  .map((v) => String(v || '').trim()).filter(Boolean).join(' · ')),
                x.abstract ? h('span', { 'data-bd-card-s': '' }, String(x.abstract)) : null),
                x.id === openId ? h('div', { 'data-bd-paper-acts': '' },
                  h('button', { 'data-bd-btn': '', 'data-primary': active === x.id && view === 'paper' ? '' : undefined, onClick: () => openPaper(x.id, 'paper') }, '论文原文'),
                  h('button', { 'data-bd-btn': '', 'data-primary': active === x.id && view === 'note' ? '' : undefined, onClick: () => openPaper(x.id, 'note') }, '分析笔记'),
                  x.hasPdf ? h('button', { 'data-bd-btn': '', onClick: () => openPdf(x.id) }, 'PDF') : null) : null))),
            !all.length ? h('div', { 'data-bd-note': '' }, '还没有论文。点右上「导入论文」把知网/网页上的论文粘进来；开着「论文学习」时，每天B站那一轮也会自动找一篇。') : null),

          h('div', { 'data-bd-study-main': '' },
            !cur
              ? h('div', { 'data-bd-study-empty': '' },
                h('div', { 'data-bd-study-title': '' }, all.length ? '点开左边一篇论文，选「论文原文」或「分析笔记」' : '这里会放论文原文和 AI 写的分析笔记'),
                h('div', { 'data-bd-note': '' }, all.length
                  ? '左边的大标题点开后有两个选项；每页都能在独立窗口里选中文字、写批注。'
                  : '可以手动导入（知网、arXiv、IEEE、会议页面都行），也可以等每天B站那一轮自动找论文。'),
                !all.length ? h('div', { 'data-bd-note': '' }, '没有账号也能用：先点「导入论文」复制粘贴；自动检索用 OpenAlex / arXiv，不碰付费墙。') : null)
              : h(React.Fragment, null,
                h('div', { 'data-bd-study-head': '' },
                  h('div', { 'data-bd-study-title': '' }, meta?.title || cur.title),
                  h('div', { 'data-bd-study-meta': '' },
                    (Array.isArray(meta?.authors) ? meta.authors.join('、') : meta?.authors) ? h('span', null, Array.isArray(meta?.authors) ? meta.authors.join('、') : meta.authors) : null,
                    meta?.year ? h('span', null, String(meta.year)) : null,
                    meta?.journal ? h('span', null, meta.journal) : null,
                    Number(meta?.citations) ? h('span', null, meta.citations + ' 次引用') : null,
                    meta?.source ? h('span', null, '来源：' + meta.source) : null,
                    h('span', null, cur.fulltext ? '基于全文' : '未获取全文'),
                    (Number(cur.annsPaper) + Number(cur.annsNote)) ? h('span', null, (Number(cur.annsPaper) + Number(cur.annsNote)) + ' 条批注') : null),
                  h('div', { 'data-bd-row': '' },
                    h('div', { 'data-bd-paper-tabs': '' },
                      h('button', { 'data-bd-tab': '', 'aria-selected': view === 'paper' ? 'true' : 'false', onClick: () => openPaper(cur.id, 'paper') }, '论文原文'),
                      h('button', { 'data-bd-tab': '', 'aria-selected': view === 'note' ? 'true' : 'false', onClick: () => openPaper(cur.id, 'note') }, '分析笔记')),
                    h('span', { 'data-bd-grow': '' }),
                    h('button', { 'data-bd-btn': '', 'data-primary': '', disabled: Boolean(winBusy), onClick: openWin }, winBusy ? '正在打开…' : '在独立窗口打开 / 批注 ⤢'),
                    h('button', { 'data-bd-btn': '', disabled: Boolean(analyzeBusy) || !cur.fulltext, title: cur.fulltext ? '基于全文重新写分析' : '没有全文，不能写分析；先导入全文', onClick: analyze }, analyzeBusy ? '分析中…' : '让 AI 分析这篇'),
                    cur.hasPdf ? h('button', { 'data-bd-btn': '', onClick: () => openPdf(cur.id) }, '打开 PDF') : null,
                    meta?.url ? h('button', { 'data-bd-btn': '', onClick: () => openUrl(cur.id) }, '去原文网站 ↗') : null)),
                doc.toc.length > 1 ? h('div', { 'data-bd-toc': '' }, doc.toc.map((x) => h('a', {
                  key: x.id, href: '#' + x.id,
                  style: { marginLeft: x.level === 3 ? '8px' : '0' },
                  onClick: (e) => {
                    e.preventDefault()
                    try { document.getElementById(x.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) } catch { /* 忽略 */ }
                  },
                }, x.text))) : null,
                h('div', { 'data-bd-study-scroll': '', ref: scrollRef },
                  openErr ? h('div', { 'data-bd-msg': '' }, openErr) : null,
                  (!openErr && view === 'paper' && raw.includes('还没有导入全文'))
                    ? h('div', { 'data-bd-msg': '' }, '这篇目前只有题录和摘要。全文可以点「去原文网站」看，或把全文粘到「导入论文」里；**没有全文就不会写分析笔记**。') : null,
                  (!openErr && view === 'note' && (!cur.fulltext || raw.includes('待补全文')))
                    ? h('div', { 'data-bd-msg': '' }, '这篇还没有全文，所以没有分析笔记。先在「导入论文」粘贴全文，再点「让 AI 分析这篇」。') : null,
                  openErr ? null : h('article', {
                    'data-bd-doc': '',
                    dangerouslySetInnerHTML: { __html: doc.html || '<p>（这篇是空的）</p>' },
                  })),
                h('div', { 'data-bd-row': '', style: { padding: '0 20px 14px' } },
                  h('div', { 'data-bd-paper-stat': '' }, '批注：' + (Number(cur.annsPaper) || 0) + ' 条论文原文 · ' + (Number(cur.annsNote) || 0) + ' 条分析笔记 —— 在独立窗口里选中正文即可写'))))),
      )
    }

    const StudyPanel = () => h(StudyDesk)
    const NotesTab = () => h(StudyDesk)

    return {
      inject: ['slots'],
      apply(ctx) {
        const style = document.createElement('style')
        style.setAttribute('data-plugin-css', 'dsh-bili-scroll')
        style.textContent = CSS
        document.head.appendChild(style)
        ctx.effect(() => () => style.remove(), 'dsh-bili-scroll: 设置页样式')

        // ⭐ 2026-10-25：窗口回到前台就重查「这个会话在哪个工作区」——
        //    用户在设置里改了工作区后，不用刷新整页，切回来一会儿 tab 就跟着挪。
        const bumpOnFocus = () => { try { bumpScope() } catch { /* 忽略 */ } }
        const bumpOnVisible = () => { if (!document.hidden) bumpOnFocus() }
        window.addEventListener('focus', bumpOnFocus)
        document.addEventListener('visibilitychange', bumpOnVisible)
        ctx.effect(() => () => {
          window.removeEventListener('focus', bumpOnFocus)
          document.removeEventListener('visibilitychange', bumpOnVisible)
        }, 'dsh-bili-scroll: 工作区缓存失效')

        // ⭐ 进「设置」：label 就是左侧导航里那一项（抄 dsh-meme 的写法）
        const slots = (typeof ctx.get === 'function' ? ctx.get('slots') : undefined) || ctx.slots
        if (!slots) return
        slots.inject('settings.section', () => slots.register(
          { name: 'settings.section', id: 'bili-scroll', order: 30, label: '科研助手配置' },
          () => h(Panel),
        ))
        // ⭐ 学习报告：和「B站有关配置」并列的一页（order 31，紧挨着）
        slots.inject('settings.section', () => slots.register(
          { name: 'settings.section', id: 'bili-study', order: 31, label: 'B站学习' },
          () => h(StudyPanel),
        ))
        // ⭐ 论文学习（2026-11-12）：紧挨着 B站学习
        slots.inject('settings.section', () => slots.register(
          { name: 'settings.section', id: 'bili-paper', order: 32, label: '论文学习' },
          () => h(PaperDesk),
        ))

        // ⭐ 学习报告：和「轨迹」「刷过的视频」并列的一栏（全局，不分会话）
        try {
          slots.inject('conversation.view', () => slots.register({
            name: 'conversation.view',
            id: 'bili-notes',
            order: 21,
            label: 'B站学习',
          }, () => h(NotesTab)))
        } catch (e) { /* 没有这个槽位就算了 */ }

        // ⭐ 论文学习（全局）
        try {
          slots.inject('conversation.view', () => slots.register({
            name: 'conversation.view',
            id: 'bili-papers',
            order: 22,
            label: '论文学习',
          }, () => h(PaperDesk)))
        } catch (e) { /* 忽略 */ }

  // ⭐⭐ 2026-10-23（本人反馈：这个 tab 在**每个**会话的头上都出现，应该只在工作区出现）：
  //    `conversation.view` 是个 list 槽，壳子（ui-conversation 的 viewTabs()）对**每个注册项都画一个 tab**，
  //    唯一的过滤是"开发者工具没开就不显示内置的 trajectory" —— **没有"按会话隐藏"的开关**。
  //    ⇒ 只能**按当前会话动态注册/撤销**：
  //      · 往 composer 左边栏（`conversation.input.left`，每个会话都渲染的 list 槽）塞一个**隐藏探针**，
  //        它拿得到 `sessionId`；
  //      · 探针问宿主 `GET /api/bili-duty/session-scope?session=…` —— 宿主查 workspaceRegistry，
  //        回答这个会话是不是在「B站有关配置 设置里的 workspace」（默认 D:/hajimi）那个工作区里；
  //      · 是 ⇒ 注册「刷过的视频」；不是 ⇒ 立刻撤销（tab 跟着消失）。
  //    这样：hajimi 工作区里的会话有 tab，别的会话（比如 default-workspace）没有。
  try {
    let viewOff = null
    let viewSlotReady = false
    const dropView = () => {
      if (!viewOff) return
      try { viewOff() } catch { /* 已经撤过了 */ }
      viewOff = null
    }
    const ensureView = () => {
      if (viewOff || !viewSlotReady) return
      try {
        viewOff = slots.register({
          name: 'conversation.view',
          id: 'bili-watched',
          order: 20,
          label: '刷过的视频',
          scope: 'session',
        }, () => h(WatchTab))
      } catch (e) { viewOff = null }
    }
    // 槽位就绪之前 register 会被拒；inject 的回调就是"槽位已经在了"的信号
    let lastInScope = false
    slots.inject('conversation.view', () => {
      viewSlotReady = true
      if (lastInScope) ensureView()   // 探针比槽位先跑完的情况：补一次
      return () => { viewSlotReady = false; dropView() }
    })
    const ScopeProbe = ({ sessionId }) => {
      const [nonce, setNonce] = React.useState(0)
      // 订阅 bumpScope：设置变了 / 窗口回到前台 / 15 秒兜底轮询 ⇒ 重查一次
      React.useEffect(() => {
        const fn = () => setNonce((n) => n + 1)
        scopeSubs.add(fn)
        return () => { scopeSubs.delete(fn) }
      }, [])
      React.useEffect(() => {
        const t = setInterval(() => bumpScope(), 15_000)
        t.unref?.()
        return () => clearInterval(t)
      }, [])
      React.useEffect(() => {
        const sid = String(sessionId || '')
        // 拿不到 sessionId（槽位没给 / 老版本）：退回老行为 —— 照常显示，别把 tab 弄没了
        if (!sid) { lastInScope = true; ensureView(); return () => {} }
        const hit = scopeCache.get(sid)
        if (hit && Date.now() - hit.at < SCOPE_TTL) {
          if (hit.v) { lastInScope = true; ensureView() } else dropView()
          return () => {}
        }
        // 没缓存 / 缓存过期：先收起来（宁可晚一帧出现，也别让 tab 在别的会话上闪），再问宿主
        dropView()
        let alive = true
        jget('/session-scope?session=' + encodeURIComponent(sid))
          .then((r) => {
            if (!alive) return
            // 老宿主没有这个接口（r.ok 不是 true）⇒ 退回老行为，别静默把 tab 藏掉
            if (!r || r.ok !== true) { lastInScope = true; scopeCache.set(sid, { v: true, at: Date.now() }); ensureView(); return }
            const inScope = Boolean(r.match)
            lastInScope = inScope
            scopeCache.set(sid, { v: inScope, at: Date.now() })
            if (inScope) ensureView(); else dropView()
          })
          .catch(() => { if (alive) { lastInScope = true; scopeCache.set(sid, { v: true, at: Date.now() }); ensureView() } })
        return () => { alive = false }
      }, [sessionId, nonce])
      // 探针被卸载（切到没有会话的首页 / 别的面板）⇒ 把 tab 收起来
      React.useEffect(() => () => { dropView() }, [])
      return h('span', { 'data-bd-probe': '', style: { display: 'none' } })
    }
    slots.inject('conversation.input.left', () => slots.register({
      name: 'conversation.input.left',
      id: 'bili-scope',
      order: 5,
    }, (props) => h(ScopeProbe, props || {})))
  } catch (e) { /* 没有这些槽位就算了 */ }
      },
    }
  },
})
