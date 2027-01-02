/**
 * 小程序课表逻辑门禁（纯函数，不需要微信环境）：
 * 学期自动切换 / 历史学期保留 / 多学期课程映射 / 本地覆盖层隔离 / 时间轴定位 / 下一节课。
 * 用法：node scripts/check-mp-schedule.mjs（CI deploy 前置）
 */
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const S = require(path.join(ROOT, 'mp-schedule/utils/schedule.js'))
const SEM = require(path.join(ROOT, 'mp-schedule/utils/semester.js'))
const L = require(path.join(ROOT, 'mp-schedule/utils/local.js'))
const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/schedule-data.json'), 'utf8'))
const semesters = data.semesters

let passed = 0
function ok(cond, msg) {
  assert.ok(cond, msg)
  passed++
}
function eq(a, b, msg) {
  assert.deepEqual(a, b, msg)
  passed++
}

// ---------- 1. 学期自动切换 / 历史学期 ----------
{
  const c = SEM.resolveContext(semesters, 'auto', new Date(2027, 0, 2, 12))
  eq(c.mode, 'auto', '默认自动模式')
  eq(c.term.id, '2026-2027-1', '1/2 属于第一学期')
  eq(c.week, 18, '1/2 是第 18 周')
  eq(c.isCurrentTerm, true, '1/2 当前学期')
  ok(!SEM.coursesForSemester(data, '2026-2027-2').published, '第二学期课表未发布')

  const c19 = SEM.resolveContext(semesters, 'auto', new Date(2027, 0, 4, 12))
  eq(c19.week, 19, '1/4 进入第 19 周')

  const br = SEM.resolveContext(semesters, 'auto', new Date(2027, 0, 11, 12))
  eq(br.isBreak, true, '1/11 起寒假')
  eq(br.selected.id, '2027-winter', '寒假选中学期')
  eq(br.breakInfo.nextTerm.id, '2026-2027-2', '寒假后是第二学期')
  eq(br.breakInfo.daysToStart, 49, '1/11 距 3/1 开学 49 天')
  eq(br.term.id, '2026-2027-2', '寒假预览下一学期课表')
  eq(br.week, 1, '预览第 1 周')

  const c2 = SEM.resolveContext(semesters, 'auto', new Date(2027, 2, 1, 8))
  eq(c2.term.id, '2026-2027-2', '3/1 自动切到第二学期')
  eq(c2.week, 1, '3/1 是第 1 周')
  eq(c2.isCurrentTerm, true, '3/1 是当前学期')

  const c7 = SEM.resolveContext(semesters, 'auto', new Date(2027, 3, 12, 8))
  eq(c7.week, 7, '4/12 是第二学期第 7 周')

  const hist = SEM.resolveContext(semesters, '2026-2027-1', new Date(2027, 3, 12, 8))
  eq(hist.mode, 'manual', '手动选学期')
  eq(hist.term.id, '2026-2027-1', '保留历史学期课表')
  eq(hist.isHistory, true, '历史学期标记')
  eq(hist.week, 19, '历史学期默认最后一周')
  eq(hist.weekCap, 19, '历史学期 19 周')

  const fut = SEM.resolveContext(semesters, '2026-2027-2', new Date(2027, 0, 2, 12))
  eq(fut.isFuture, true, '未开学标记')
  eq(fut.week, 1, '未开学预览第 1 周')

  const summer = SEM.resolveContext(semesters, 'auto', new Date(2027, 6, 10, 12))
  eq(summer.isBreak, true, '7/10 暑假')
  eq(summer.breakInfo.nextTerm, null, '暑假后暂无下一学期（校历待更新）')
  eq(summer.term.id, '2026-2027-2', '暑假保留上一学期课表预览')

  const fallback = SEM.normalizeSemesters(null, { semesterStart: '2026-08-31', weeks: 19, semester: 'X' })
  eq(fallback.length, 1, '无 semesters 时降级默认学期')
  eq(fallback[0].weeks, 19, '默认学期周数')
  const fc = SEM.resolveContext(fallback, 'auto', new Date(2026, 8, 1, 12))
  eq(fc.week, 1, '9/1 默认学期第 1 周')
}

// ---------- 2. 多学期课程映射（含老数据兼容） ----------
{
  eq(data.coursesBySemester['2026-2027-1'].length, 47, '第一学期 47 门课保留')
  eq(data.coursesBySemester['2026-2027-2'].length, 0, '第二学期待发布')
  eq(data.coursesSemesterId, '2026-2027-1', '顶层 courses 所属学期')
  eq(SEM.coursesForSemester(data, '2026-2027-1').published, true, '第一学期已发布')
  eq(SEM.coursesForSemester(data, '2026-2027-2').published, false, '第二学期未发布')

  const legacy = { courses: data.courses, semesters }
  eq(SEM.coursesForSemester(legacy, '2026-2027-1').courses.length, 47, '老数据第一学期回退顶层 courses')
  eq(SEM.coursesForSemester(legacy, '2026-2027-2').courses.length, 0, '老数据第二学期不误用第一学期课程')
  eq(SEM.legacyTermIdOf(legacy), '2026-2027-1', '老数据归属第一学期')
  eq(SEM.weekOptions({ start: '2026-08-31', weeks: 19 }).length, 19, '周选择 19 项')
  eq(SEM.fmtDate(SEM.weekMonday({ start: '2026-08-31', weeks: 19 }, 19)), '2027-01-04', '第 19 周周一是 1/4')
  eq(SEM.fmtDate(SEM.weekMonday({ start: '2027-03-01', weeks: 18 }, 1)), '2027-03-01', '第二学期第 1 周周一是 3/1')
}

// ---------- 3. 本地覆盖层：学期隔离 / 编辑不破坏原字段 / 旧数据兼容 ----------
{
  const store = {}
  globalThis.wx = {
    getStorageSync: k => store[k],
    setStorageSync: (k, v) => { store[k] = v },
    removeStorageSync: k => { delete store[k] },
  }
  const data2 = JSON.parse(JSON.stringify(data))
  data2.coursesBySemester['2026-2027-2'] = [{
    ...data2.coursesBySemester['2026-2027-1'][0], id: 'ENG-B-001', name: '研究生英语B(下)',
    location: '笃行1-301', weeks: '1-16',
  }]
  const eng = data2.coursesBySemester['2026-2027-1'][0]
  const local = {
    custom: [
      { id: 'u-1', name: '自建(上)', major: 'cs-master', weekday: 1, startPeriod: 11, endPeriod: 12, weeks: '1-19', semesterId: '2026-2027-1', color: '#1565c0' },
      { id: 'u-2', name: '自建(下)', major: 'cs-master', weekday: 2, startPeriod: 1, endPeriod: 2, weeks: '1-18', semesterId: '2026-2027-2', color: '#1565c0' },
      { id: 'u-old', name: '旧自建', major: 'cs-master', weekday: 3, startPeriod: 1, endPeriod: 2, weeks: '1-19', color: '#1565c0' },
    ],
    edits: {
      // 新键：只存可编辑字段
      [`2026-2027-1|${eng.id}`]: { location: '新教室A' },
      // 旧键：整对象覆盖时代残留（含 color/credits 等），只应消费可编辑字段
      [`2026-2027-2|${eng.id}`]: { location: '新教室B' },
    },
    delweek: {
      '2026-2027-2|ENG-B-001': ['all'],
    },
    ovr: { '2026-10-20': { type: 'holiday', name: '停课', icon: '⛔' } },
  }
  const sem1 = SEM.resolveContext(semesters, '2026-2027-1', new Date(2027, 0, 2, 12))
  const sem2 = SEM.resolveContext(semesters, '2026-2027-2', new Date(2027, 3, 12, 12))
  const v1 = L.buildView(data2, sem1.term, local)
  const v2 = L.buildView(data2, sem2.term, local)
  const m1 = v1.courses.find(c => c.id === 'ENG-B-001')
  eq(m1.location, '新教室A', '第一学期应用新键编辑')
  eq(m1.color, eng.color, '编辑不丢原课程颜色')
  eq(m1.credits, eng.credits, '编辑不丢学分')
  ok(v1.courses.some(c => c.name === '自建(上)'), '学期 1 包含本学期自建')
  ok(v1.courses.some(c => c.name === '旧自建'), '旧自建（无 semesterId）归第一学期')
  ok(!v1.courses.some(c => c.name === '自建(下)'), '学期 1 不含第二学期自建')
  ok(!v2.courses.some(c => c.id === 'ENG-B-001'), '第二学期删除键只影响第二学期')
  ok(v2.courses.some(c => c.name === '自建(下)'), '学期 2 包含本学期自建')
  ok(!v2.courses.some(c => c.name === '自建(上)'), '学期 2 不含第一学期自建')
  ok(v1.courses.some(c => c.id === 'ENG-B-001'), '第二学期删除不误伤第一学期同 id 课程')
  eq(v1.holidayMap['2026-10-20'].type, 'holiday', '本地停课覆盖生效')
  // 旧版整对象覆盖残留：只取可编辑字段
  const legacyLocal = { custom: [], edits: { [eng.id]: { name: '旧改名', color: '#c62828', credits: 0, hours: 0 } }, delweek: {}, ovr: {} }
  const lv = L.buildView(data, sem1.term, legacyLocal)
  const lm = lv.courses.find(c => c.id === eng.id)
  eq(lm.name, '旧改名', '旧键编辑可迁移显示')
  eq(lm.credits, eng.credits, '旧键整对象不覆盖学分')
  eq(lm.color, eng.color, '旧键整对象不覆盖颜色')
  eq(L.weekDeleted(v1, v1.courses.find(c => c.id === 'TECH-001'), 3), false, '未删除周不隐藏')
  eq(L.hasLocalChanges(local), true, '本地修改标记')
}

// ---------- 4. 时间轴定位（中线/课间/午休/隐藏） ----------
{
  const cellH = 32
  eq(S.endMinOf(data, 1), 545, '第 1 节 09:05 下课')
  eq(S.endMinOf(data, 12), 1320, '第 12 节 22:00 下课')
  eq(S.endMinOf({}, 1), 8 * 60 + 45, '无 periodTimes 按默认 08:00 +45min 兜底')
  eq(S.timelineY(data, 8 * 60 - 25, cellH), null, '开课前 20 分钟以上隐藏')
  ok(Math.abs(S.timelineY(data, 8 * 60 + 20, cellH) - 10) < 0.01, '开课贴顶并留安全边距')
  const mid1 = (22 / 45) * cellH
  ok(Math.abs(S.timelineY(data, 8 * 60 + 42, cellH) - mid1) < 0.01, '第 1 节 8:42 线性定位')
  eq(S.timelineY(data, 10 * 60 + 5, cellH), 2 * cellH, '课间停在上一节底部不漂移')
  eq(S.timelineY(data, 12 * 60 + 30, cellH), 4 * cellH, '午休停在上午第 4 节底部')
  const mid5 = 4 * cellH + 0.5 * cellH
  ok(Math.abs(S.timelineY(data, 14 * 60 + 22.5, cellH) - mid5) < 0.01, '第 5 节中点定位')
  eq(S.timelineY(data, 22 * 60 + 1, cellH), null, '22:00 后隐藏')
}

// ---------- 5. 下一节课（含调课/停课） ----------
{
  const v = L.buildView(data, { id: '2026-2027-1', start: '2026-08-31', weeks: 19 }, { custom: [], edits: {}, delweek: {}, ovr: {} })
  const n = S.nextCourse(v, 'cs-master', new Date(2026, 9, 15, 18, 0))
  ok(n, '10/15 18:00 应有下一节课')
  eq(n.inDays, 0, '当天调入课')
  eq(n.course.name, '人工智能通识课', '识别调课补入课程')
  eq(n.course.location, '笃行1-114', '补入课程使用目标教室')
  eq(n.startMin, 18 * 60 + 30, '补入课程 18:30 上课')
  const movedDay = S.nextCourse(v, 'cs-master', new Date(2026, 9, 13, 18, 0))
  ok(movedDay && movedDay.course.name !== '人工智能通识课', '调走当天不再误报原课')
  const holiday = S.nextCourse(v, 'cs-master', new Date(2026, 10, 12, 8, 0))
  ok(holiday && S.fmtDate(holiday.date) === '2026-11-16', '11/12-14 校运会停课连续跳过到 11/16')
}

console.log(`check-mp-schedule: OK（${passed} 项断言）`)
