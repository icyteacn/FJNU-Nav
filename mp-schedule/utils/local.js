// 文件路径: /fjnu-nav/mp-schedule/utils/local.js
// 本地覆盖层：网站课表只读，本机修改存 storage 并与学期隔离
const S = require('./semester.js')

const STORE_KEYS = {
  custom: 'fjnu_custom',
  edits: 'fjnu_edits',
  delweek: 'fjnu_delweek',
  ovr: 'fjnu_ovr',
}

const EDITABLE = ['name', 'teacher', 'location', 'weekday', 'startPeriod', 'endPeriod', 'weeks', 'weekdayType']

function readLocal() {
  return {
    custom: wx.getStorageSync(STORE_KEYS.custom) || [],
    edits: wx.getStorageSync(STORE_KEYS.edits) || {},
    delweek: wx.getStorageSync(STORE_KEYS.delweek) || {},
    ovr: wx.getStorageSync(STORE_KEYS.ovr) || {},
  }
}

function pickEditable(obj) {
  if (!obj || typeof obj !== 'object') return null
  const out = {}
  let any = false
  for (const k of EDITABLE) {
    if (obj[k] !== undefined) { out[k] = obj[k]; any = true }
  }
  return any ? out : null
}

function editKey(semId, id) {
  return `${semId}|${id}`
}

/**
 * 构建某学期的视图数据：
 * - 按学期取课程，应用可编辑字段覆盖、整门删除、本地自建课程
 * - 节日/停课覆盖层 ovr 合并进 holidayMap
 * - 旧版无学期前缀的本地数据只在第一个教学学期生效（兼容）
 */
function buildView(data, term, local) {
  const semId = (term && term.id) || '__default__'
  const legacyId = S.legacyTermIdOf(data)
  const legacy = semId === legacyId
  const baseCourses = S.coursesForSemester(data, semId).courses || []
  const courses = []
  const delMap = {}
  const collectDel = (key, oldId, isCustom) => {
    let arr = Array.isArray(local.delweek[key]) ? [...local.delweek[key]] : []
    if (local.delweek[oldId] && (legacy || isCustom)) arr = arr.concat(local.delweek[oldId])
    if (!arr.length) return null
    return [...new Set(arr)]
  }

  for (const c of baseCourses) {
    const key = editKey(semId, c.id)
    const delArr = collectDel(key, c.id, false)
    if (delArr && delArr.includes('all')) continue
    if (delArr) delMap[key] = delArr
    const eOld = legacy ? pickEditable(local.edits[c.id]) : null
    const eNew = pickEditable(local.edits[key])
    const merged = { ...c, ...(eOld || {}), ...(eNew || {}) }
    merged._key = key
    merged._semId = semId
    merged._custom = false
    courses.push(merged)
  }

  for (const c of local.custom || []) {
    const cSem = c.semesterId || legacyId
    if (cSem !== semId) continue
    const key = 'custom|' + c.id
    const delArr = collectDel(key, c.id, true)
    if (delArr && delArr.includes('all')) continue
    if (delArr) delMap[key] = delArr
    courses.push({ ...c, _key: key, _semId: semId, _custom: true })
  }

  return {
    ...data,
    courses,
    holidayMap: { ...(data.holidayMap || {}), ...(local.ovr || {}) },
    semesterStart: term ? term.start : data.semesterStart,
    _delWeek: delMap,
    _legacyTermId: legacyId,
  }
}

function weekDeleted(view, course, week) {
  const map = (view && view._delWeek) || {}
  const arr = map[course && course._key]
  return !!arr && (arr.includes(week) || arr.includes('all'))
}

function hasLocalChanges(local) {
  const l = local || {}
  return !!(
    (l.custom || []).length ||
    Object.keys(l.edits || {}).length ||
    Object.keys(l.delweek || {}).length ||
    Object.keys(l.ovr || {}).length
  )
}

module.exports = {
  STORE_KEYS, EDITABLE, readLocal, pickEditable, editKey,
  buildView, weekDeleted, hasLocalChanges,
}
