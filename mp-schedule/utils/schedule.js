// 文件路径: /fjnu-nav/mp-schedule/utils/schedule.js
// 课表计算逻辑（与网页版口径一致）

function parseWeeks(weeks) {
  if (weeks == null) return [];
  return String(weeks).split(',')
    .map(s => s.trim()).filter(Boolean)
    .map(s => {
      const m = s.split(/[-–—~]/).map(x => parseInt(x, 10)).filter(n => !isNaN(n));
      if (!m.length) return null;
      const a = m[0], b = m.length > 1 ? m[1] : m[0];
      return [Math.min(a, b), Math.max(a, b)];
    }).filter(Boolean);
}

function inWeek(course, week) {
  return parseWeeks(course.weeks).some(([a, b]) => week >= a && week <= b);
}

function currentWeek(semesterStart, now = new Date()) {
  const s = new Date(semesterStart + 'T00:00:00');
  const diff = Math.floor((now - s) / 86400000);
  return Math.max(1, Math.floor(diff / 7) + 1);
}

function courseOnDay(course, week, weekday) {
  if (!inWeek(course, week)) return false;
  const wt = course.weekdayType || 'all';
  if (wt === 'odd' && week % 2 === 0) return false;
  if (wt === 'even' && week % 2 === 1) return false;
  return course.weekday === weekday;
}

function weekCourses(data, major, week) {
  return (data.courses || [])
    .filter(c => c.major === major && inWeek(c, week))
    .sort((a, b) => a.weekday - b.weekday || a.startPeriod - b.startPeriod);
}

function fmtDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function mondayOf(d = new Date()) {
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const wd = t.getDay() === 0 ? 7 : t.getDay();
  t.setDate(t.getDate() - wd + 1);
  return t;
}
function addDays(d, n) { const t = new Date(d); t.setDate(t.getDate() + n); return t; }
const WEEK_CN = ['一', '二', '三', '四', '五', '六', '日'];

// 节次开始时间兜底（数据自带 periodTimes 时优先用数据）
const PERIOD_START = { 1: '08:00', 2: '08:55', 3: '10:10', 4: '11:05', 5: '14:00', 6: '14:55', 7: '16:05', 8: '17:00', 9: '19:00', 10: '19:55', 11: '20:50', 12: '21:45' };

function startMin(data, p) {
  const t = (data.periodTimes || {})[p] || PERIOD_START[p] || '08:00';
  const [h, m] = String(t).split(/[-—~]/)[0].split(':').map(Number);
  return h * 60 + (m || 0);
}

// 第 p 节下课时间（periodTimes 为 "08:20-09:05"，兜底开课 +45 分钟）
function endMinOf(data, p) {
  const t = (data && data.periodTimes || {})[p];
  const parts = t ? String(t).split(/[-—~]/) : [];
  if (parts.length > 1) {
    const [h, m] = parts[1].trim().split(':').map(Number);
    if (!isNaN(h)) return h * 60 + (m || 0);
  }
  return startMin(data, p) + 45;
}

// 下节课：从今日起向后最多找 maxDays 天，走 dayCourses 口径（含停课/调走/调入）
function nextCourse(data, major, now = new Date(), maxDays = 8) {
  const curMin = now.getHours() * 60 + now.getMinutes();
  const today0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (let off = 0; off < maxDays; off++) {
    const date = addDays(today0, off);
    const wd = date.getDay() === 0 ? 7 : date.getDay();
    const wk = currentWeek(data.semesterStart, date);
    const res = dayCourses(data, major, wk, wd, mondayOf(date));
    if (res.holiday) continue;
    const list = (res.cells || []).filter(x => x.kind !== 'moved').sort((a, b) => a.start - b.start);
    for (const cell of list) {
      if (off === 0 && startMin(data, cell.start) <= curMin) continue;
      const c = cell.kind === 'incoming'
        ? { ...cell.course, location: (cell.adj && cell.adj.destLocation) || cell.course.location }
        : cell.course;
      return { course: c, week: wk, weekday: wd, date, inDays: off, startMin: startMin(data, cell.start) };
    }
  }
  return null;
}

/**
 * 当前时间轴在今日列里的纵坐标（px）。
 * 规则：课中按上一节结束到下一节开始的区间内线性插值；
 * 课间/午休停在上一节底部（不会在空档里漂移）；08:00 前 20 分钟显示在顶部；
 * 22:00 后隐藏。返回 y（已留出胶囊半径避免被网格裁切），或 null 表示不显示。
 */
function timelineY(data, nowMin, cellH) {
  const PERIODS = 12;
  const starts = [], ends = [];
  for (let p = 1; p <= PERIODS; p++) {
    starts.push(startMin(data, p));
    ends.push(endMinOf(data, p));
  }
  if (nowMin < starts[0] - 20 || nowMin > ends[PERIODS - 1]) return null;
  let y = 0;
  if (nowMin <= starts[0]) {
    y = 0;
  } else if (nowMin >= ends[PERIODS - 1]) {
    y = PERIODS * cellH;
  } else {
    for (let i = 0; i < PERIODS; i++) {
      const s = starts[i], e = ends[i];
      if (nowMin >= s && nowMin < e) {
        y = i * cellH + ((nowMin - s) / Math.max(1, e - s)) * cellH;
        break;
      }
      const nextS = i < PERIODS - 1 ? starts[i + 1] : e + 1;
      if (nowMin >= e && nowMin < nextS) {
        y = (i + 1) * cellH;
        break;
      }
    }
  }
  y = Math.max(0, Math.min(PERIODS * cellH, y));
  const pad = Math.min(10, cellH / 2);
  return Math.max(pad, Math.min(PERIODS * cellH - pad, y));
}

// 近 14 天的日程事件（校运会/补课等），防御字段差异
function upcomingEvents(data, days = 14, now = new Date()) {
  const list = [];
  for (const e of data.events || []) {
    const dstr = e.date || e.day || e.start;
    if (!dstr) continue;
    const d = new Date(dstr + 'T00:00:00');
    if (isNaN(d)) continue;
    const diff = Math.ceil((d - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
    if (diff < -1 || diff > days) continue;
    list.push({ title: e.title || e.name || '日程', tip: e.tip || e.desc || '', date: dstr, inDays: diff });
  }
  return list.sort((a, b) => a.inDays - b.inDays).slice(0, 4);
}

// 搜索课程：名称/教师/教室模糊匹配，可选类型筛选
// ===== 节假日/调休/调课（对齐 App holidayMap 逻辑） =====
function dayType(data, dateStr) { return (data.holidayMap || {})[dateStr] || null; }

// 收集全部调课调整项：{srcDate, srcWeekday, srcPeriods, destDate, destPeriods, destLocation}
function allAdjustments(data) {
  const out = [];
  const hm = data.holidayMap || {};
  Object.keys(hm).forEach(ds => {
    const e = hm[ds];
    (e.overrides || []).forEach(o => out.push({
      srcDate: ds, srcWeekday: e.scheduleWeekday,
      srcPeriods: o.srcPeriods || [], destDate: o.destDate,
      destPeriods: o.destPeriods || [], destLocation: o.destLocation,
      courseHint: o.courseHint || '',
    }));
  });
  return out;
}

/**
 * 某一天的课程列表（含停课/调休/调入/调走），对齐 App getDayCourses。
 * 返回 { holiday, dayType, cells:[{kind:'course'|'incoming'|'moved', course, start, end, ov/adj}] }
 */
function dayCourses(data, major, week, weekday, monday) {
  const d = addDays(monday, weekday - 1);
  const ds = fmtDate(d);
  const dt = dayType(data, ds);
  if (dt && dt.type === 'holiday') return { ds, holiday: dt, dayType: dt, cells: [] };
  const eff = (dt && (dt.type === 'makeup' || dt.type === 'adjust') && dt.scheduleWeekday) ? dt.scheduleWeekday : weekday;
  const pool = (data.courses || []).filter(c => c.major === major);
  const weekList = weekCourses(data, major, week);
  const adjs = allAdjustments(data);
  const cells = [];
  weekList.filter(c => c.weekday === eff).forEach(c => {
    const ov = adjs.find(a => a.srcDate === ds && a.srcPeriods[0] === c.startPeriod);
    cells.push(ov
      ? { kind: 'moved', course: c, start: c.startPeriod, end: c.endPeriod, ov }
      : { kind: 'course', course: c, start: c.startPeriod, end: c.endPeriod });
  });
  adjs.filter(a => a.destDate === ds && a.destPeriods.length).forEach(a => {
    const c = pool.find(x => x.weekday === a.srcWeekday && a.srcPeriods[0] >= x.startPeriod && a.srcPeriods[0] <= x.endPeriod);
    if (c) cells.push({ kind: 'incoming', course: c, start: a.destPeriods[0], end: a.destPeriods[a.destPeriods.length - 1], adj: a });
  });
  cells.sort((x, y) => x.start - y.start);
  return { ds, holiday: null, dayType: dt, cells };
}

// 状态徽标：今天这一天某节课是 上课中/下一节/已结束/待上
function periodStatus(data, start, end, isToday) {
  if (!isToday) return '';
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const s = startMin(data, start), e = endMinOf(data, end);
  if (nowMin >= s && nowMin < e) return 'live';
  if (nowMin >= e) return 'done';
  return 'later';
}

function searchCourses(data, major, kw, cat) {
  kw = (kw || '').trim().toLowerCase();
  const out = [];
  for (const c of data.courses || []) {
    if (major && c.major !== major) continue;
    if (cat && cat !== '全部' && (c.category || '') !== cat) continue;
    if (kw) {
      const hay = `${c.name} ${c.teacher || ''} ${c.location || ''}`.toLowerCase();
      if (!hay.includes(kw)) continue;
    }
    out.push(c);
  }
  return out.slice(0, 60);
}

function categories(data, major) {
  const s = new Set();
  for (const c of data.courses || []) {
    if (c.major === major && c.category) s.add(c.category);
  }
  return ['全部', ...s];
}

module.exports = { parseWeeks, inWeek, currentWeek, courseOnDay, weekCourses, fmtDate, mondayOf, addDays, WEEK_CN, PERIOD_START, startMin, endMinOf, nextCourse, timelineY, upcomingEvents, searchCourses, categories, dayType, allAdjustments, dayCourses, periodStatus };
