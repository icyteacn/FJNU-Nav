/**
 * APK 网页层冒烟：node scripts/e2e-standalone.mjs
 *
 * @职责  对 public/standalone-schedule.html（APK 里真正跑的那个单文件课表）做真机验证：
 *        ① 页面能正常初始化并渲染周课表；② 深链 ?view=today|next|week 生效；
 *        ③ 表格/单日列表可切换；④ localStorage 被写脏时不崩；⑤ 全程零 JS 运行时错误。
 *        这个文件此前**没有任何自动化验证**（全靠人工按 references/apk.md 走查）。
 * @用法  node scripts/e2e-standalone.mjs（缺 playwright-core / 浏览器时 SKIP，不拦本地）
 * @说明  自带零依赖静态服务器托管 public/（不需要 python / 不需要网关）。
 */
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const PUB = path.join(ROOT, 'public')
const PORT = Number(process.env.PORT || 8797)
const SHOTS = path.join(os.tmpdir(), 'nav-e2e-shots')

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp' }
const CHROME = [
  process.env.CHROME_PATH,
  path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1234', 'chrome-win64', 'chrome.exe'),
  path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1208', 'chrome-win64', 'chrome.exe'),
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome'
].filter(Boolean)

let pass = 0
let fail = 0
const log = (s) => process.stdout.write(s + '\n')

async function main() {
  if (!fs.existsSync(path.join(PUB, 'standalone-schedule.html'))) {
    log('e2e-standalone: SKIP（找不到 public/standalone-schedule.html）')
    process.exit(0)
  }
  let pw = null
  try { pw = await import('playwright-core') } catch {
    log('e2e-standalone: SKIP（无 playwright-core）')
    process.exit(0)
  }
  const exe = CHROME.find((p) => { try { return fs.existsSync(p) } catch { return false } })
  if (!exe) {
    log('e2e-standalone: SKIP（找不到浏览器；CHROME_PATH 可指定）')
    process.exit(0)
  }

  const server = http.createServer((req, res) => {
    const url = decodeURIComponent((req.url || '/').split('?')[0])
    let f = path.join(PUB, url)
    if (!f.startsWith(PUB)) { res.writeHead(403); res.end(); return }
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html')
    if (!fs.existsSync(f)) { res.writeHead(404); res.end('nf'); return }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' })
    fs.createReadStream(f).pipe(res)
  })
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r))
  const BASE = `http://127.0.0.1:${PORT}`

  const browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox'] })
  const errs = []
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.on('pageerror', (e) => errs.push(String(e && e.message)))

  const assert = (c, m) => { if (!c) throw new Error(m || '断言失败') }
  async function ok(name, fn) {
    try { await fn(); pass++; log('  PASS  ' + name) } catch (e) {
      fail++
      log('  FAIL  ' + name + ' → ' + String(e && e.message).slice(0, 240))
      try { await page.screenshot({ path: path.join(SHOTS, 'standalone-' + name.replace(/\W+/g, '_') + '.png') }) } catch { /* noop */ }
    }
  }
  const body = async () => (await page.locator('body').innerText()).replace(/\s+/g, ' ')

  try {
    await ok('独立课表页正常初始化并渲染', async () => {
      await page.goto(`${BASE}/standalone-schedule.html`, { waitUntil: 'load', timeout: 30000 })
      await page.waitForTimeout(1200)
      const t = await body()
      assert(t.length > 20, '页面几乎是空的：' + t.slice(0, 80))
      assert(await page.locator('#tableContainer').count() === 1, '缺少周课表容器')
    })

    await ok('周课表渲染出课程格或空态说明', async () => {
      const cells = await page.locator('#tableContainer td').count()
      assert(cells > 20, '课表单元格过少：' + cells)
    })

    await ok('深链 ?view=today 切到单日列表', async () => {
      await page.goto(`${BASE}/standalone-schedule.html?view=today`, { waitUntil: 'load', timeout: 30000 })
      await page.waitForTimeout(1200)
      const listDisplay = await page.locator('#dayList').evaluate((el) => getComputedStyle(el).display)
      const tblDisplay = await page.locator('#tableContainer').evaluate((el) => getComputedStyle(el).display)
      assert(listDisplay !== 'none', '单日列表未显示（display=' + listDisplay + '）')
      assert(tblDisplay === 'none', '周课表未隐藏（display=' + tblDisplay + '）')
    })

    await ok('深链 ?view=week 回到周课表', async () => {
      await page.goto(`${BASE}/standalone-schedule.html?view=week`, { waitUntil: 'load', timeout: 30000 })
      await page.waitForTimeout(1000)
      const tblDisplay = await page.locator('#tableContainer').evaluate((el) => getComputedStyle(el).display)
      assert(tblDisplay !== 'none', '周课表未显示')
    })

    await ok('深链 ?view=next 不报错且定位到卡片', async () => {
      await page.goto(`${BASE}/standalone-schedule.html?view=next`, { waitUntil: 'load', timeout: 30000 })
      await page.waitForTimeout(1200)
      assert(await page.locator('#nextCard').count() === 1, '缺少下一节课卡片')
    })

    await ok('非法/缺参深链静默忽略（回落到默认视图）', async () => {
      await page.goto(`${BASE}/standalone-schedule.html?view=__bad__`, { waitUntil: 'load', timeout: 30000 })
      await page.waitForTimeout(900)
      assert((await body()).length > 20, '页面应正常渲染')
    })

    await ok('localStorage 被写脏时仍能启动', async () => {
      await page.goto(`${BASE}/standalone-schedule.html`, { waitUntil: 'load', timeout: 30000 })
      await page.evaluate(() => {
        localStorage.setItem('sche_pet', '{不是合法 JSON')
        localStorage.setItem('sche_state', '###')
        localStorage.setItem('sche_adjustments', 'none')
      })
      const errsBefore = errs.length
      await page.goto(`${BASE}/standalone-schedule.html`, { waitUntil: 'load', timeout: 30000 })
      await page.waitForTimeout(1200)
      assert((await body()).length > 20, '脏存储下页面未渲染')
      const added = errs.slice(errsBefore).filter((m) => !/favicon|net::ERR/.test(m))
      assert(added.length === 0, '脏存储触发了未捕获异常：' + added.slice(0, 2).join(' | '))
    })

    // ───────── APK 配套能力（返回键 / 电池优化引导）─────────
    await ok('返回键钩子：默认视图交还原生', async () => {
      await page.goto(BASE + '/standalone-schedule.html', { waitUntil: 'domcontentloaded' })
      await page.waitForTimeout(500)
      const r = await page.evaluate(() => {
        try {
          return { has: typeof window.__feikeBack === 'function', ret: window.__feikeBack() }
        } catch (e) {
          return { err: String(e) }
        }
      })
      assert(r.has, '页面未暴露 __feikeBack（原生返回键会盲目退出应用）')
      assert(r.ret === false, '周课表视图应返回 false（交还原生退出），实际：' + JSON.stringify(r))
    })

    await ok('返回键钩子：先关弹层，再把单日视图退回周课表', async () => {
      const closed = await page.evaluate(() => {
        const el = document.getElementById('moreMenu')
        if (!el) return 'no-moreMenu'
        el.classList.add('show')
        const consumed = window.__feikeBack()
        return { consumed, stillOpen: el.classList.contains('show') }
      })
      assert(closed !== 'no-moreMenu', '找不到 moreMenu，弹层 id 可能改名了')
      assert(closed.consumed === true && closed.stillOpen === false, '弹层应被关闭并消费返回键：' + JSON.stringify(closed))

      const grid = await page.evaluate(() => {
        try {
          state.viewMode = 'list'
          saveState()
          render()
          const consumed = window.__feikeBack()
          return { consumed, mode: state.viewMode }
        } catch (e) {
          return { err: String(e) }
        }
      })
      assert(grid.consumed === true && grid.mode === 'grid', '单日视图按返回应回到周课表：' + JSON.stringify(grid))
    })

    await ok('电池优化引导：未加白名单时提示、点「去设置」调原生后不再打扰', async () => {
      await page.goto(BASE + '/standalone-schedule.html', { waitUntil: 'domcontentloaded' })
      await page.evaluate(() => {
        localStorage.removeItem('sche_battery_tip')
        window.__openedBattery = false
        window.FeikeNative = { isIgnoringBattery: () => false, openBatterySettings: () => { window.__openedBattery = true } }
        maybeBatteryTip()
      })
      // 页面故意延迟 1.5s 才弹（避免刚打开就打扰用户），所以这里要等够
      await page.waitForTimeout(2200)
      const shown = await page.evaluate(() => document.getElementById('batteryTip').classList.contains('show'))
      assert(shown === true, '未加白名单时应弹出引导条')

      await page.evaluate(() => openBatterySettings())
      const after = await page.evaluate(() => ({
        opened: !!window.__openedBattery,
        hidden: !document.getElementById('batteryTip').classList.contains('show'),
        remembered: !!localStorage.getItem('sche_battery_tip')
      }))
      assert(after.opened, '点「去设置」应调用原生 openBatterySettings')
      assert(after.hidden, '点击后引导条应收起')
      assert(after.remembered, '应记住已提示过，不再重复打扰')

      const again = await page.evaluate(() => {
        localStorage.removeItem('sche_battery_tip')
        window.FeikeNative = { isIgnoringBattery: () => true }
        maybeBatteryTip()
        return document.getElementById('batteryTip').classList.contains('show')
      })
      assert(again === false, '已在白名单里就不该再提示')
    })

    // ───────── 列表模式：星期标签与今日定位（曾出现整格错位/偏一天）─────────
    await ok('列表模式：星期标签不串位，且今日高亮落在真实的星期上', async () => {
      await page.goto(BASE + '/standalone-schedule.html', { waitUntil: 'domcontentloaded' })
      await page.waitForTimeout(600)
      await page.evaluate(() => { state.viewMode = 'list'; saveState(); render() })
      await page.waitForTimeout(400)
      const info = await page.evaluate(() => {
        const chips = Array.from(document.querySelectorAll('.day-chip'))
        const g = new Date().getDay()
        return {
          count: chips.length,
          labels: chips.map((c) => (c.querySelector('b') || {}).textContent || ''),
          todayIdx: chips.findIndex((c) => c.classList.contains('today')),
          onIdx: chips.findIndex((c) => c.classList.contains('on')),
          jsWeekday: g === 0 ? 7 : g
        }
      })
      assert(info.count === 7, '应有 7 个星期按钮，实际 ' + info.count)
      // 修前：数组多了前导空串，导致周一显示空白、周二显示「一」…周日显示「六」
      assert(['一', '今'].includes(info.labels[0]), '第 1 个(周一)标签应为「一」(或今天的「今」)，实际：' + JSON.stringify(info.labels[0]))
      assert(['日', '今'].includes(info.labels[6]), '第 7 个(周日)标签应为「日」(或今天的「今」)，实际：' + JSON.stringify(info.labels[6]))
      // 今日高亮必须落在真实星期（修前会偏一天或整个落空）
      assert(info.todayIdx === info.jsWeekday - 1,
        `今日高亮应在索引 ${info.jsWeekday - 1}（今天第 ${info.jsWeekday} 天），实际 ${info.todayIdx}`)
      // 刚切进列表模式时，默认选中日就是今天
      assert(info.onIdx === info.todayIdx, `默认选中应为今天(索引 ${info.todayIdx})，实际选中 ${info.onIdx}`)
    })

    await ok('深链 ?view=today 定位到真正的今天（不偏一天）', async () => {
      await page.goto(BASE + '/standalone-schedule.html?view=today', { waitUntil: 'domcontentloaded' })
      await page.waitForTimeout(900)
      const r = await page.evaluate(() => {
        const chips = Array.from(document.querySelectorAll('.day-chip'))
        const g = new Date().getDay()
        return { listDay: state.listDay, onIdx: chips.findIndex((c) => c.classList.contains('on')), expect: (g === 0 ? 7 : g) - 1 }
      })
      assert(r.listDay >= 1 && r.listDay <= 7, 'listDay 必须是 1-7 的约定，实际 ' + r.listDay)
      assert(r.onIdx === r.expect, `深链应选中今天（索引 ${r.expect}），实际 ${r.onIdx}`)
    })

    // ───────── 多学期（coursesBySemester）：学期切换 / 未发布空态 / 本地覆盖隔离 / 时间轴居中 ─────────
    await ok('多学期课程：切到未发布学期显示空课表与提示，切回第一学期课程恢复', async () => {
      await page.goto(BASE + '/standalone-schedule.html', { waitUntil: 'domcontentloaded' })
      await page.waitForFunction(() => typeof COURSES_BY_SEMESTER !== 'undefined' && !!COURSES_BY_SEMESTER, null, { timeout: 15000 })
      const first = await page.evaluate(() => {
        const keep = COURSES_BY_SEMESTER
        let legacy = 0
        try {
          // 旧数据没有 coursesBySemester：回退顶层 ALL_COURSES 归属第一学期
          COURSES_BY_SEMESTER = null
          legacy = baseCourses('cs-master', '2026-2027-1').length
        } finally { COURSES_BY_SEMESTER = keep }
        return {
          legacy,
          firstCourses: baseCourses('cs-master', '2026-2027-1').length,
          secondCourses: baseCourses('cs-master', '2026-2027-2').length,
          pub1: semesterPublished('2026-2027-1'),
          pub2: semesterPublished('2026-2027-2')
        }
      })
      assert(first.legacy > 0, '旧数据（无 coursesBySemester）应回退顶层 courses 正常显示，实际 ' + first.legacy)
      assert(first.firstCourses > 0, '第一学期应有课程，实际 ' + first.firstCourses)
      assert(first.secondCourses === 0, '第二学期未发布应为 0 门，实际 ' + first.secondCourses)
      assert(first.pub1 === true && first.pub2 === false, '发布状态判断不对：' + JSON.stringify(first))
      const second = await page.evaluate(() => {
        onSemesterChange('2026-2027-2')
        return {
          termId: state.semesterTermId,
          week: state.selectedWeek,
          n: getCoursesForWeek('cs-master', state.selectedWeek).length,
          tip: document.getElementById('syncTip').textContent,
          meta: document.getElementById('weekMeta').textContent,
          weekCap: state.weeksCap
        }
      })
      assert(second.termId === '2026-2027-2', '应切到第二学期，实际 ' + second.termId)
      assert(second.n === 0, '第二学期未发布不应渲染第一学期课程，实际 ' + second.n + ' 门')
      assert(second.week >= 1 && second.week <= 18 && second.weekCap === 18, '第二学期周次应在 1-18：' + JSON.stringify(second))
      assert(/未发布/.test(second.tip), '状态条应提示课表未发布，实际：' + second.tip)
      assert(/未发布/.test(second.meta), '周信息行应提示课表未发布，实际：' + second.meta)
      const back = await page.evaluate(() => {
        const origView = state.viewMode
        state.viewMode = 'grid'
        onSemesterChange('2026-2027-1')
        const anyWeek = [3, 10, 18].some(w => getCoursesForWeek('cs-master', w).length > 0)
        const tip1 = document.getElementById('syncTip').textContent
        onSemesterChange('auto')
        const autoCells = document.querySelectorAll('#tableContainer td').length
        const autoOk = document.getElementById('tableContainer').style.display !== 'none' && autoCells > 20
        state.viewMode = origView
        saveState(); render()
        return { anyWeek, tip1, autoOk }
      })
      assert(back.anyWeek, '切回第一学期后课程应恢复')
      assert(!/未发布/.test(back.tip1), '第一学期已发布，状态条不应出现未发布：' + back.tip1)
      assert(back.autoOk, '切回自动后周课表应正常渲染')
    })

    await ok('本地修改按学期隔离：自建课/删除键不跨学期串用', async () => {
      const r = await page.evaluate(() => {
        const backup = {
          custom: JSON.parse(JSON.stringify(state.customCourses)),
          deleted: JSON.parse(JSON.stringify(state.deletedCourses)),
          map: COURSES_BY_SEMESTER,
          sem: state.semesterId
        }
        try {
          state.customCourses = []
          state.deletedCourses = []
          const base1 = baseCourses('cs-master', '2026-2027-1')
          const src = base1.find(c => c.id === 'TECH-001') || base1[0]
          const srcId = src.id
          const w = Math.min(18, Math.max(1, parseInt(String(src.weeks || '1').split(/[-,]/)[0], 10) || 1))
          // 第二学期临时注入同 id 课程，验证第一学期的删除/自建不会串过去
          const same = Object.assign({}, src, { name: '隔离同id课', weeks: w + '-' + w, weekday: 1, startPeriod: 1, endPeriod: 2 })
          COURSES_BY_SEMESTER = Object.assign({}, backup.map, { '2026-2027-2': { 'cs-master': [same] } })
          onSemesterChange('2026-2027-1')
          const keyFirst = delKey(srcId)
          state.deletedCourses.push(keyFirst)
          const hiddenInFirst = !getCoursesForWeek('cs-master', w).some(c => c.id === srcId)
          showAddModalForCell(1, 11)
          document.getElementById('courseName').value = '本地隔离A'
          document.getElementById('courseWeeks').value = '1-19'
          document.getElementById('courseEnd').value = '12'
          saveCourse()
          const addedA = state.customCourses.find(c => c.name === '本地隔离A')
          const aShownInFirst = getCoursesForWeek('cs-master', 1).some(c => c.name === '本地隔离A')
          onSemesterChange('2026-2027-2')
          const sameShownInSecond = getCoursesForWeek('cs-master', w).some(c => c.id === srcId)
          const aLeakInSecond = getCoursesForWeek('cs-master', 1).some(c => c.name === '本地隔离A')
          showAddModalForCell(2, 1)
          document.getElementById('courseName').value = '本地隔离B'
          document.getElementById('courseWeeks').value = '1-18'
          document.getElementById('courseEnd').value = '2'
          saveCourse()
          const addedB = state.customCourses.find(c => c.name === '本地隔离B')
          const bShownInSecond = getCoursesForWeek('cs-master', 1).some(c => c.name === '本地隔离B')
          state.deletedCourses.push(delKey(srcId))
          const hiddenInSecond = !getCoursesForWeek('cs-master', w).some(c => c.id === srcId)
          onSemesterChange('2026-2027-1')
          state.deletedCourses = state.deletedCourses.filter(k => k !== keyFirst)
          const aBack = getCoursesForWeek('cs-master', 1).some(c => c.name === '本地隔离A')
          const bLeakInFirst = [1, 2, w, 18, 19].some(ww => getCoursesForWeek('cs-master', ww).some(c => c.name === '本地隔离B'))
          const sameBackInFirst = getCoursesForWeek('cs-master', w).some(c => c.id === srcId)
          return {
            keyFirst, srcId, hiddenInFirst, aShownInFirst, sameShownInSecond, aLeakInSecond, bShownInSecond,
            hiddenInSecond, aBack, bLeakInFirst, sameBackInFirst,
            semA: addedA && addedA.semesterId, semB: addedB && addedB.semesterId, delKeys: state.deletedCourses.slice()
          }
        } finally {
          state.customCourses = backup.custom
          state.deletedCourses = backup.deleted
          COURSES_BY_SEMESTER = backup.map
          state.semesterId = backup.sem
          try { localStorage.setItem('sche_semester', backup.sem || 'auto') } catch (e) {}
          applySemester()
          saveState()
          render()
        }
      })
      assert(r.keyFirst === r.srcId, '第一学期删除键应沿用旧裸键（兼容旧数据）：' + r.keyFirst + ' / ' + r.srcId)
      assert(r.hiddenInFirst, '第一学期删除应生效')
      assert(r.aShownInFirst, '第一学期自建课应显示')
      assert(r.semA === '2026-2027-1', '第一学期自建课应带 semesterId=2026-2027-1，实际 ' + r.semA)
      assert(r.semB === '2026-2027-2', '第二学期自建课应带 semesterId=2026-2027-2，实际 ' + r.semB)
      assert(r.sameShownInSecond, '第一学期的删除键不应误伤第二学期同 id 课程')
      assert(!r.aLeakInSecond, '第一学期自建课不应串到第二学期')
      assert(r.bShownInSecond, '第二学期自建课应正常显示')
      assert(r.hiddenInSecond, '第二学期删除同 id 课程应只在第二学期生效')
      assert(r.aBack, '切回第一学期后自建课 A 应仍在')
      assert(!r.bLeakInFirst, '第二学期自建课不应串到第一学期')
      assert(r.sameBackInFirst, '第二学期删除键不应误伤第一学期同 id 课程')
      assert(r.delKeys.some(k => k === '2026-2027-2|' + r.srcId), '第二学期应使用带学期前缀的删除键，实际：' + JSON.stringify(r.delKeys))
    })

    await ok('时间轴胶囊水平居中于今日列（left:50% + translate(-50%,-50%)）', async () => {
      const info = await page.evaluate(() => {
        let found = null
        for (const sheet of Array.from(document.styleSheets)) {
          let rules
          try { rules = sheet.cssRules } catch (e) { continue }
          for (const r of Array.from(rules || [])) {
            if (r.selectorText === '.time-label' && r.style && r.style.left === '50%') {
              found = { transform: r.style.transform || '', left: r.style.left }
            }
          }
        }
        const el = document.getElementById('timeLineLabel')
        const tl = document.getElementById('timeLine')
        return { found, hasLabel: !!el, inLine: !!(el && tl && el.parentElement === tl) }
      })
      assert(info.hasLabel && info.inLine, '时间标签应是 #timeLine 内的胶囊')
      assert(info.found, '缺少 .time-label{left:50%} 规则（时间胶囊未居中）')
      assert(/translate\(-50%,\s*-50%\)/.test(info.found.transform), '时间胶囊应按自身宽高回退 50% 居中：' + info.found.transform)
    })

    // ───────── 远程课表下发：改课表不需要发新版 APK ─────────
    // 拦截线上数据地址，下发一份「删掉当代科技 + 加一门标记课」的课表，
    // 页面必须采用它（而不是包内内置数据）—— 这直接证明线上改数据即生效。
    await ok('线上课表优先：远程下发即生效（不更新 App 也能换课表）', async () => {
      const payload = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/schedule-data.json'), 'utf8'))
      const target = payload.courses.find((c) => c.id === 'TECH-001') || payload.courses[0]
      const mark = '远程下发验证课'
      const markCourse = { ...target, id: 'REMOTE-TEST-1', name: mark }
      const semId = payload.coursesSemesterId || '2026-2027-1'
      const startWeek = parseInt((String(target.weeks || '1').match(/\d+/) || ['1'])[0], 10) || 1
      payload.courses = payload.courses
        .filter((c) => c.id !== 'TECH-001')
        .concat([markCourse])
      // 新数据同时带 coursesBySemester：远程下发必须同步更新 map，页面以 map 为各学期数据源
      if (payload.coursesBySemester && Array.isArray(payload.coursesBySemester[semId])) {
        payload.coursesBySemester[semId] = payload.coursesBySemester[semId]
          .filter((c) => c.id !== 'TECH-001')
          .concat([markCourse])
      }
      payload.coursesSemesterId = semId

      const pattern = '**/FJNU-Nav/data/schedule-data.json*'
      await page.route(pattern, (route) => route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify(payload)
      }))
      try {
        await page.goto(BASE + '/standalone-schedule.html', { waitUntil: 'domcontentloaded' })
        await page.waitForTimeout(2500)
        const got = await page.evaluate(({ m, sid, tid, w }) => {
          const dump = typeof ALL_COURSES !== 'undefined' ? JSON.stringify(ALL_COURSES) : ''
          let mapDump = ''
          try { mapDump = JSON.stringify(semesterCourseMap(sid)) } catch (e) {}
          onSemesterChange(sid)
          const list = getCoursesForWeek('cs-master', w)
          const hasMarkInList = list.some(c => c.name === m)
          const hasTechInList = list.some(c => c.id === tid)
          onSemesterChange('auto')
          return {
            hasMark: dump.includes(m), hasTech: dump.includes(tid),
            mapHasMark: mapDump.includes(m), mapHasTech: mapDump.includes(tid),
            hasMarkInList, hasTechInList
          }
        }, { m: mark, sid: semId, tid: 'TECH-001', w: startWeek })
        assert(got.hasMark, '页面没有采用线上下发的课表（仍在用包内内置数据）')
        assert(!got.hasTech, '页面仍在显示已被线上数据删除的 TECH-001（当代科技）')
        assert(got.mapHasMark && !got.mapHasTech, '远程 coursesBySemester 未按新数据更新')
        assert(got.hasMarkInList, '远程标记课未进入第一学期周课表（第 ' + startWeek + ' 周）')
        assert(!got.hasTechInList, '远程已删除的 TECH-001 仍出现在第一学期周课表（第 ' + startWeek + ' 周）')
      } finally {
        await page.unroute(pattern)
      }
    })

    await ok('全程无未捕获 JS 错误', async () => {
      const real = errs.filter((m) => !/favicon|net::ERR/.test(m))
      assert(real.length === 0, real.slice(0, 3).join(' | '))
    })
  } finally {
    await browser.close()
    server.close()
  }

  log('')
  log(`e2e-standalone: pass=${pass} fail=${fail}`)
  if (fail) log(`失败截图目录：${SHOTS}`)
  process.exit(fail ? 1 : 0)
}

main().catch((e) => {
  log('e2e-standalone: FATAL ' + (e && e.stack ? e.stack : e))
  process.exit(1)
})
