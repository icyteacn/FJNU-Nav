// 文件路径: /fjnu-nav/mp-schedule/utils/semester.js
// 学期/周次解析：自动跟随日期，支持历史学期与假期预览（纯函数，可单测）

function parseDate(s) {
  const parts = String(s || '').split('-').map(Number)
  return new Date(parts[0] || 1970, (parts[1] || 1) - 1, parts[2] || 1)
}

function fmtDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function startOfDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

function addDays(d, n) {
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  t.setDate(t.getDate() + n)
  return t
}

// 学期结束时刻（不含）：term = start + weeks*7 天；break = end 次日零点
function semEnd(sem) {
  if (!sem) return null
  if (sem.type === 'term') {
    const d = parseDate(sem.start)
    d.setDate(d.getDate() + (sem.weeks || 18) * 7)
    return d
  }
  const d = parseDate(sem.end || sem.start)
  d.setDate(d.getDate() + 1)
  return d
}

// 老数据没有 semesters 时降级为一个默认学期
function normalizeSemesters(semesters, data) {
  if (Array.isArray(semesters) && semesters.length && semesters.every(s => s && s.id && s.type && s.start)) {
    return semesters
  }
  const start = (data && data.semesterStart) || fmtDate(new Date())
  return [{
    id: '__default__',
    name: (data && data.semester) || '当前学期',
    type: 'term',
    start,
    weeks: (data && data.weeks) || 25,
  }]
}

function termsOf(semesters) {
  return (semesters || []).filter(s => s && s.type === 'term')
}

function findAt(semesters, date) {
  const t = startOfDay(date).getTime()
  for (const s of semesters || []) {
    const a = parseDate(s.start).getTime()
    const b = semEnd(s).getTime()
    if (t >= a && t < b) return s
  }
  return null
}

function termAfter(sem, semesters) {
  const list = semesters || []
  let i = list.indexOf(sem)
  if (i < 0) i = -1
  for (let k = i + 1; k < list.length; k++) if (list[k].type === 'term') return list[k]
  return null
}

function termBefore(sem, semesters) {
  const list = semesters || []
  let i = list.indexOf(sem)
  if (i < 0) i = list.length
  for (let k = i - 1; k >= 0; k--) if (list[k].type === 'term') return list[k]
  return null
}

// 某日期在某学期里的周次（不夹取，供内部计算）
function rawWeek(term, date) {
  const diff = Math.floor((startOfDay(date) - parseDate(term.start)) / 86400000)
  return Math.floor(diff / 7) + 1
}

function clampWeek(term, week) {
  const cap = Math.max(1, (term && term.weeks) || 18)
  return Math.max(1, Math.min(cap, Math.floor(week || 1)))
}

/**
 * 解析当前应展示的学期/周次。
 * selectedId: 'auto' 或 semester.id；手动选历史学期时保留该学期课表。
 */
function resolveContext(semesters, selectedId, now = new Date()) {
  const list = normalizeSemesters(semesters)
  const day = startOfDay(now)
  const allTerms = termsOf(list)
  const active = findAt(list, day)
  const mode = (!selectedId || selectedId === 'auto') ? 'auto' : 'manual'

  let fallbackTerm = allTerms[0] || null
  if (allTerms.length) {
    if (day < parseDate(allTerms[0].start)) fallbackTerm = allTerms[0]
    else if (day >= semEnd(allTerms[allTerms.length - 1])) fallbackTerm = allTerms[allTerms.length - 1]
    else fallbackTerm = allTerms.find(t => day < parseDate(t.start)) || allTerms[allTerms.length - 1]
  }

  let selected = null
  if (mode === 'manual') {
    selected = list.find(s => s.id === selectedId) || active || fallbackTerm
  } else {
    selected = active || fallbackTerm
  }

  let term = null
  let isBreak = false
  let breakInfo = null
  if (selected && selected.type === 'term') {
    term = selected
  } else if (selected) {
    isBreak = true
    const nextTerm = termAfter(selected, list)
    term = nextTerm || termBefore(selected, list) || fallbackTerm
    if (term) {
      const daysToStart = nextTerm
        ? Math.max(0, Math.ceil((parseDate(nextTerm.start).getTime() - day.getTime()) / 86400000))
        : 0
      breakInfo = { sem: selected, nextTerm: nextTerm || null, daysToStart }
    }
  }
  if (!term) term = fallbackTerm

  const activeTerm = active && active.type === 'term' ? active : null
  const isCurrentTerm = !!(term && activeTerm && term.id === activeTerm.id)
  let isHistory = false
  let isFuture = false
  if (term) {
    if (day < parseDate(term.start)) isFuture = true
    else if (day >= semEnd(term)) isHistory = true
  }

  const weekCap = Math.max(1, (term && term.weeks) || 18)
  let currentWeek = 1
  let week = 1
  if (term) {
    if (isCurrentTerm) {
      currentWeek = clampWeek(term, rawWeek(term, day))
      week = currentWeek
    } else if (isHistory) {
      currentWeek = weekCap
      week = weekCap
    } else {
      currentWeek = 1
      week = 1
    }
  }

  return {
    mode,
    selected,
    term,
    active,
    activeTermId: activeTerm ? activeTerm.id : '',
    activeId: active ? active.id : '',
    isBreak,
    breakInfo,
    isCurrentTerm,
    isHistory,
    isFuture,
    week,
    currentWeek,
    weekCap,
    termStart: term ? parseDate(term.start) : null,
    termEnd: term ? semEnd(term) : null,
    allTerms,
    semesters: list,
  }
}

// 取某学期课程：优先 coursesBySemester；老接口回退顶层 courses（归属第一个教学学期）
function coursesForSemester(data, semId) {
  if (!data) return { courses: [], published: false, legacy: true }
  if (data.coursesBySemester && typeof data.coursesBySemester === 'object') {
    const arr = Array.isArray(data.coursesBySemester[semId]) ? data.coursesBySemester[semId] : []
    return { courses: arr, published: arr.length > 0, legacy: false }
  }
  const legacyTermId = data.coursesSemesterId ||
    ((data.semesters || []).find(s => s && s.type === 'term') || {}).id || '__default__'
  if (semId === legacyTermId) {
    const arr = Array.isArray(data.courses) ? data.courses : []
    return { courses: arr, published: arr.length > 0, legacy: true }
  }
  return { courses: [], published: false, legacy: true }
}

function legacyTermIdOf(data) {
  if (!data) return '__default__'
  if (data.coursesSemesterId) return data.coursesSemesterId
  const first = (data.semesters || []).find(s => s && s.type === 'term')
  return (first && first.id) || '__default__'
}

function weekOptions(term) {
  const cap = Math.max(1, (term && term.weeks) || 18)
  const start = parseDate(term && term.start)
  const out = []
  for (let w = 1; w <= cap; w++) {
    const a = addDays(start, (w - 1) * 7)
    const b = addDays(a, 6)
    out.push({
      week: w,
      label: `第 ${w} 周`,
      range: `${a.getMonth() + 1}/${a.getDate()} - ${b.getMonth() + 1}/${b.getDate()}`,
    })
  }
  return out
}

// 取某学期某周的周一日期（学期起始日按周一算）
function weekMonday(term, week) {
  const start = parseDate(term && term.start)
  return addDays(start, (Math.max(1, week) - 1) * 7)
}

module.exports = {
  parseDate, fmtDate, startOfDay, addDays, semEnd,
  normalizeSemesters, termsOf, findAt, termAfter, termBefore,
  rawWeek, clampWeek, resolveContext, coursesForSemester, legacyTermIdOf,
  weekOptions, weekMonday,
}
