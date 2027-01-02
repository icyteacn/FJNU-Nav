// 文件路径: /fjnu-nav/mp-schedule/pages/schedule/schedule.js
const { fetchSchedule, peekSchedule, cacheTime } = require('../../utils/api.js');
const S = require('../../utils/schedule.js');
const SEM = require('../../utils/semester.js');
const L = require('../../utils/local.js');

const FILTERS = [
  { key: 'all', label: '全部' },
  { key: '专业必修课', label: '专业必修' },
  { key: '专业选修课', label: '专业选修' },
  { key: '公共必修课', label: '公共必修' },
  { key: '公共选修课', label: '公共选修' },
];
const COLORS = ['#c62828', '#1565c0', '#00695c', '#e65100', '#6a1b9a', '#ad1457', '#00838f', '#4527a0'];
const WEEKDAY_TYPES = [
  { key: 'all', label: '每周' },
  { key: 'odd', label: '单周' },
  { key: 'even', label: '双周' },
];
const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const CATEGORIES = ['专业必修课', '专业选修课', '公共必修课', '公共选修课', '自定义'];

function semShort(s) {
  if (!s) return '';
  const name = String(s.name || '');
  const m = name.match(/第[一二三四五]学期/);
  if (m) return m[0];
  if (/寒假|暑假/.test(name)) return name.replace(/^\d{4}年?/, '');
  return name.slice(0, 6) || s.id || '';
}

function hexToRgba(hex, alpha) {
  const h = String(hex || '').replace('#', '');
  const full = h.length === 3 ? h.split('').map(x => x + x).join('') : h.padEnd(6, '0').slice(0, 6);
  const n = parseInt(full, 16);
  if (isNaN(n)) return `rgba(198,40,40,${alpha})`;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

Page({
  data: {
    majors: [], majorIdx: 0, majorLabel: '选择专业',
    semesterOptions: [], semOptionIdx: 0, semLabel: '自动',
    termNotice: '', termNoticeIcon: '', termNoticeKind: '', termNoticeAction: '',
    week: 1, currentWeek: 1, weekCap: 18, canJumpToday: false, weekOptions: [], weekIdx: 0,
    loading: true, source: '', cacheT: '', weekCn: S.WEEK_CN, courseCount: 0,
    periods: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    periodShort: {}, headW: 40, colW: 46, cellH: 34,
    next: null, showNext: true, evs: [], mono: false, dark: false,
    viewMode: 'grid', listDay: 1, listItems: [], listEmpty: null, days: [],
    summary: null, filterKey: 'all', filterLabel: '',
    nowLine: null, localDirty: false, emptyInfo: { icon: '☕️', name: '本周没有课程', sub: '可切换周次或专业查看' },
    showEdit: false, editForm: null, wdIdx: 0, spIdx: 0, epIdx: 0, wtIdx: 0, catIdx: 0,
    weekdays: WEEKDAYS, weekdayTypes: WEEKDAY_TYPES, categories: CATEGORIES, colorPresets: COLORS,
    showOffDay: false, offDays: [],
  },

  onShow() {
    const app = getApp();
    const dark = app.resolveDark ? app.resolveDark() : false;
    this.setData({
      mono: !!wx.getStorageSync('fjnu_mono'),
      showNext: wx.getStorageSync('fjnu_show_next') !== false,
      viewMode: wx.getStorageSync('fjnu_view') || 'grid',
      listDay: new Date().getDay() === 0 ? 7 : new Date().getDay(),
      dark,
      filterKey: wx.getStorageSync('fjnu_filter_type') || 'all',
    });
    if (!this._filterInit) {
      this._filterInit = true;
      const f = FILTERS.find(x => x.key === (wx.getStorageSync('fjnu_filter_type') || 'all'));
      this.setData({ filterLabel: f && f.key !== 'all' ? f.label : '' });
    }
    if (this._onTheme && wx.offThemeChange) wx.offThemeChange(this._onTheme);
    this._onTheme = ({ theme: t }) => {
      if ((wx.getStorageSync('fjnu_theme') || 'auto') !== 'auto') return;
      this.setData({ dark: t === 'dark' });
      app.applyChrome && app.applyChrome(t === 'dark');
      this._view = null;
      this.apply();
    };
    if (wx.onThemeChange) wx.onThemeChange(this._onTheme);
    if (app.applyChrome) app.applyChrome(dark);
    if (!this._metric) this._measure();
    this.load(false);
    if (!this._timer) this._timer = setInterval(() => this._tick(), 1000);
  },
  onHide() {
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
    if (this._onTheme && wx.offThemeChange) wx.offThemeChange(this._onTheme);
  },
  onUnload() {
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
    if (this._onTheme && wx.offThemeChange) wx.offThemeChange(this._onTheme);
  },
  _measure() {
    const w = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const headW = 42;
    const colW = Math.floor((w.windowWidth - headW - 8) / 7);
    // 顶栏/周条/汇总/tabBar 固定高度约 236px，剩余 12 节均分；下限 32px 保可读，小屏允许轻微滚动
    const reserved = 236;
    const cellH = Math.min(48, Math.max(32, Math.floor((w.windowHeight - reserved) / 12)));
    this._metric = { cellH, colW, headW };
    this.setData({ cellH, colW, headW });
  },

  _tick() {
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    // 每分钟（且整点状态变化时）重算时间轴/状态徽标
    if (this._lastTickMin !== undefined && nowMin !== this._lastTickMin) {
      this._lastTickMin = nowMin;
      this.apply();
      return;
    }
    this._lastTickMin = nowMin;
    if (!this._cdTarget) return;
    const diff = this._cdTarget - Date.now();
    if (diff <= 0) { this.apply(); return; }
    const d = Math.floor(diff / 864e5), h = Math.floor(diff % 864e5 / 36e5),
      m = Math.floor(diff % 36e5 / 6e4), s = Math.floor(diff % 6e4 / 1e3);
    const hm = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    const label = this._cdMode === 'live' ? '距下课 ' : this._cdMode === 'break' ? '距上课 ' : '';
    this.setData({ 'next.countdown': label + (d ? `${d}天${hm}` : hm) });
  },

  async load(force) {
    const peek = peekSchedule();
    if (peek.data) {
      this._applyData(peek.data, peek.source);
      this.setData({ loading: false, cacheT: cacheTime() });
    } else {
      this.setData({ loading: true });
    }
    const res = await fetchSchedule(!!force);
    if (res.data) {
      if (res.data !== peek.data) this._applyData(res.data, res.source);
      this.setData({ loading: false, source: res.source || this.data.source, cacheT: cacheTime() });
    } else {
      this.setData({
        loading: false,
        emptyInfo: { icon: '📡', name: '暂无课表数据', sub: '请检查网络后下拉刷新' },
      });
    }
  },

  _semOptions(data, ctx, semesters) {
    const now = new Date();
    const activeName = ctx.active ? ctx.active.name : '';
    const list = [{ id: 'auto', label: activeName ? `自动跟随（${activeName}）` : '自动跟随当前学期' }];
    for (const s of semesters) {
      let tag = '';
      if (s.id === (ctx.active && ctx.active.id)) tag = ' · 当前';
      else if (s.type !== 'term') tag = ' · 假期';
      else if (SEM.semEnd(s) <= now) tag = ' · 历史';
      else if (SEM.parseDate(s.start) > now) tag = ' · 未开学';
      const pub = s.type === 'term' && !SEM.coursesForSemester(data, s.id).published ? ' · 未发布' : '';
      list.push({ id: s.id, label: `${s.name}${tag}${pub}` });
    }
    return list;
  },

  _applyData(data, source) {
    if (!data) return;
    this._data = data;
    const majors = data.majors || [];
    const majorIdx = Math.min(Math.max(0, wx.getStorageSync('fjnu_major_idx') || 0), Math.max(0, majors.length - 1));
    const semesters = SEM.normalizeSemesters(data.semesters, data);
    let sel = wx.getStorageSync('fjnu_sem_sel') || 'auto';
    if (sel !== 'auto' && !semesters.some(s => s.id === sel)) sel = 'auto';
    const ctx = SEM.resolveContext(semesters, sel, new Date());
    const term = ctx.term;
    const autoKey = [term ? term.id : '', term ? term.start : '', ctx.currentWeek,
      ctx.isCurrentTerm ? 1 : 0, ctx.isHistory ? 1 : 0, ctx.isFuture ? 1 : 0].join('|');
    let week = ctx.week;
    if (this._manualWeek && this._weekCtxKey === autoKey && term) {
      week = SEM.clampWeek(term, this.data.week || ctx.week);
    } else {
      this._manualWeek = false;
    }
    this._weekCtxKey = autoKey;
    this._ctx = ctx;
    this._termId = term ? term.id : '';
    this._view = null;
    const info = SEM.coursesForSemester(data, this._termId);
    const before = ctx.allTerms.filter(t => t.id !== this._termId && SEM.semEnd(t) <= (ctx.termStart || new Date()));
    this._prevPublishedTerm = before.filter(t => SEM.coursesForSemester(data, t.id).published).pop() || null;

    let notice = '', icon = '', kind = '', action = '', noticeAction = 'prev';
    if (ctx.isBreak && ctx.breakInfo) {
      kind = 'break'; icon = '🏖';
      const bi = ctx.breakInfo;
      notice = bi.nextTerm
        ? `${bi.sem.name}中 · 距 ${semShort(bi.nextTerm)} 开学 ${bi.daysToStart} 天`
        : `${bi.sem.name}中 · 下一学期校历待更新`;
    } else if (ctx.isHistory && ctx.mode === 'manual') {
      kind = 'history'; icon = '📖'; notice = `历史学期 · ${term.name}`;
    } else if (ctx.isFuture && ctx.mode === 'manual') {
      kind = 'future'; icon = '⏳'; notice = `新学期预览 · ${term.name} 尚未开学`;
    }
    if (!info.published) {
      if (this._prevPublishedTerm) {
        action = '查看上一学期'; noticeAction = 'prev';
        if (!notice) { kind = 'unpublished'; icon = '📭'; notice = `${semShort(term)}课表尚未发布`; }
      } else if (!notice) {
        kind = 'unpublished'; icon = '📭'; notice = `${semShort(term)}课表尚未发布`;
      }
    }
    if (!action && ctx.mode === 'manual' && (ctx.isHistory || ctx.isFuture || (ctx.selected && ctx.selected.type !== 'term'))) {
      action = '回到当前'; noticeAction = 'current';
    }
    this._noticeAction = noticeAction;

    const semOptions = this._semOptions(data, ctx, semesters);
    const selId = ctx.mode === 'auto' ? 'auto' : (ctx.selected && ctx.selected.id) || 'auto';
    const semOptionIdx = Math.max(0, semOptions.findIndex(o => o.id === selId));
    const shown = ctx.mode === 'auto' ? (ctx.active || term) : (ctx.selected || term);
    const semLabel = (ctx.mode === 'auto' ? '自动·' : '') + semShort(shown);
    const periodTimes = data.periodTimes || {};
    const periodShort = {};
    for (let p = 1; p <= 12; p++) {
      const t = periodTimes[p] || S.PERIOD_START[p] || '';
      periodShort[p] = String(t).split(/[-—~]/)[0];
    }
    const filterKey = wx.getStorageSync('fjnu_filter_type') || 'all';
    const filterLabel = (FILTERS.find(f => f.key === filterKey && f.key !== 'all') || {}).label || '';
    const local = L.readLocal();
    this.setData({
      majors, majorIdx, majorLabel: (majors[majorIdx] || {}).short || '选择专业',
      semesterOptions: semOptions, semOptionIdx, semLabel,
      termNotice: notice, termNoticeIcon: icon, termNoticeKind: kind, termNoticeAction: action,
      week, currentWeek: ctx.currentWeek, weekCap: ctx.weekCap, weekIdx: week - 1,
      weekOptions: SEM.weekOptions(term), canJumpToday: !!ctx.isCurrentTerm,
      source: source || this.data.source,
      filterKey, filterLabel, localDirty: L.hasLocalChanges(local),
      periodTimes, periodShort,
    }, () => this.apply());
  },

  _buildView() {
    return L.buildView(this._data || {}, this._ctx.term, L.readLocal());
  },

  apply() {
    const ctx = this._ctx;
    if (!ctx || !ctx.term || !this._metric) return;
    const { majors, majorIdx, week, filterKey } = this.data;
    const key = (majors[majorIdx] || {}).key || '';
    const view = this._view || (this._view = this._buildView());
    const term = ctx.term;
    const monday = SEM.weekMonday(term, week);
    const todayStr = S.fmtDate(new Date());
    const cellH = this._metric.cellH;
    const dark = this.data.dark, mono = this.data.mono;
    const days = [];
    let shownCells = 0;
    let rawWeekCourses = 0;

    for (let d = 1; d <= 7; d++) {
      const res = S.dayCourses(view, key, week, d, monday);
      rawWeekCourses += (res.cells || []).length;
      let cells = (res.cells || []).filter(x => !L.weekDeleted(view, x.course, week));
      if (filterKey !== 'all') cells = cells.filter(x => (x.course.category || '') === filterKey);
      const dt = SEM.addDays(monday, d - 1);
      const isToday = S.fmtDate(dt) === todayStr;
      const mapped = cells.map((cell, idx) => {
        const c = cell.course;
        let color, bg;
        if (mono) {
          color = dark ? '#e8e8e8' : '#1a1a1a';
          bg = dark ? '#1d1e22' : '#ffffff';
        } else {
          color = c.color || '#c62828';
          bg = hexToRgba(color, dark ? 0.24 : 0.12);
        }
        if (cell.kind === 'incoming') {
          bg = mono ? bg : (dark ? '#0f2634' : '#e0f2fe');
        } else if (cell.kind === 'moved') {
          bg = mono ? bg : (dark ? '#232429' : '#f5f5f5');
        }
        const span = cell.end - cell.start + 1;
        const base = {
          kind: cell.kind, id: c._key + '-' + cell.kind + '-' + idx,
          lv: span >= 5 ? 3 : span >= 3 ? 2 : span >= 2 ? 1 : 0,
          start: cell.start, end: cell.end,
          _top: (cell.start - 1) * cellH,
          _h: Math.max(1, span) * cellH - 2,
          color, bg,
          status: isToday ? S.periodStatus(view, cell.start, cell.end, true) : '',
          ov: cell.ov, adj: cell.adj, course: c,
        };
        if (cell.kind === 'moved') {
          const o = cell.ov || {};
          base.movedNote = `已调至 ${String(o.destDate || '').slice(5).replace('-', '/')}`;
          base.name = c.name;
        } else if (cell.kind === 'incoming') {
          const a = cell.adj || {};
          base.name = c.name;
          base.loc = a.destLocation || c.location;
          base.teacher = c.teacher || '';
          base.weeks = `自 ${String(a.srcDate || '').slice(5).replace('-', '/')} 调入`;
        } else {
          base.name = c.name; base.loc = c.location; base.teacher = c.teacher;
          base.weeks = `第${c.weeks}周`;
        }
        return base;
      });
      shownCells += mapped.length;
      const dtp = res.dayType;
      days.push({
        weekday: d,
        label: `${dt.getMonth() + 1}/${dt.getDate()}`,
        today: isToday,
        weekend: d >= 6,
        holiday: res.holiday,
        dayType: res.dayType,
        dayBadge: dtp && dtp.type !== 'holiday'
          ? { icon: dtp.icon || '📅', text: dtp.descShort || dtp.name || '', type: dtp.type }
          : null,
        cells: mapped,
        gridH: 12 * cellH,
      });
    }

    const courseCount = shownCells;

    // 当前时间轴：仅当今天落在当前显示的周里（用日期判断，跨学期不会误显）
    let nowLine = null;
    const todayIdx = days.findIndex(d => d.today);
    if (todayIdx >= 0 && !days[todayIdx].holiday) {
      const now = new Date();
      const nowMin = now.getHours() * 60 + now.getMinutes();
      const y = S.timelineY(view, nowMin, cellH);
      if (y !== null) {
        nowLine = {
          col: todayIdx, top: y,
          t: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
        };
      }
    }

    // 周汇总（门=课程名去重，次=场次，节=课时，空档=84-去重占用节数）
    let sessions = 0, periods = 0, busyDays = 0;
    const nameSet = new Set();
    const slotSet = new Set();
    days.forEach(d => {
      const real = d.cells.filter(c => c.kind !== 'moved');
      if (real.length) busyDays++;
      real.forEach(c => {
        sessions++;
        periods += c.end - c.start + 1;
        nameSet.add(c.course.name);
        for (let p = c.start; p <= c.end && p <= 12; p++) slotSet.add(d.weekday + ':' + p);
      });
    });
    const summary = {
      range: `${days[0].label} - ${days[6].label}`,
      text: sessions
        ? `${nameSet.size}门课${sessions}次${periods}节 · ${busyDays}天有课 · 空档${Math.max(0, 84 - slotSet.size)}节`
        : '本周无课',
    };

    // 下一节课卡：只在当前学期的今天计算
    const remindMin = wx.getStorageSync('fjnu_remind') || 30;
    let next = null;
    this._cdMode = '';
    this._cdTarget = 0;
    if (ctx.isCurrentTerm) {
      const nowD = new Date();
      const nowMin = nowD.getHours() * 60 + nowD.getMinutes();
      const todayWd = nowD.getDay() === 0 ? 7 : nowD.getDay();
      const curWeek = ctx.currentWeek;
      const tRes = S.dayCourses(view, key, curWeek, todayWd, SEM.weekMonday(term, curWeek));
      const pmap = {};
      (tRes.holiday ? [] : (tRes.cells || [])).forEach(x => {
        if (x.kind === 'moved') return;
        if (filterKey !== 'all' && (x.course.category || '') !== filterKey) return;
        for (let p = x.start; p <= x.end; p++) pmap[p] = x;
      });
      const todayPeriods = Object.keys(pmap).map(Number).sort((a, b) => a - b);
      const liveP = todayPeriods.find(p => nowMin >= S.startMin(view, p) && nowMin < S.endMinOf(view, p));
      const mkTarget = min => { const t = new Date(nowD); t.setHours(Math.floor(min / 60), min % 60, 0, 0); return +t; };
      const mkSub = (teacher, remind) => {
        const parts = [];
        if (teacher) parts.push(teacher);
        if (remind) parts.push(remind);
        return parts.join(' · ');
      };
      if (liveP) {
        const cell = pmap[liveP], c = cell.course || {};
        this._cdMode = 'live';
        this._cdTarget = mkTarget(S.endMinOf(view, liveP));
        next = {
          mode: 'live', tag: '📖 上课中',
          name: c.name || cell.name,
          time: `第${liveP}节（本课 ${cell.start}-${cell.end}节）· ${cell.loc || c.location || '待定'}`,
          teacher: c.teacher || '',
          sub: mkSub(c.teacher || '', `已上 ${Math.max(0, nowMin - S.startMin(view, liveP))} 分钟`),
          countdown: '',
        };
      } else {
        const q = todayPeriods.find(p => S.startMin(view, p) > nowMin);
        if (q) {
          const cell = pmap[q], c = cell.course || {};
          const onBreak = todayPeriods.some(p => S.endMinOf(view, p) <= nowMin);
          this._cdMode = onBreak ? 'break' : 'next';
          this._cdTarget = mkTarget(S.startMin(view, q));
          next = {
            mode: onBreak ? 'break' : 'next',
            tag: onBreak ? '🌿 课间休息中' : '⏰ 下一节课',
            name: c.name || cell.name,
            time: `第${q}节上课（${cell.start}-${cell.end}节）· ${cell.loc || c.location || '待定'}`,
            teacher: c.teacher || '',
            sub: mkSub(c.teacher || '', onBreak ? '下节马上开始，准备一下' : `已设课前 ${remindMin} 分钟提醒`),
            countdown: '',
          };
        } else {
          const nxt = S.nextCourse(view, key);
          if (nxt) {
            const c = nxt.course;
            const target = new Date(nxt.date);
            target.setHours(Math.floor(nxt.startMin / 60), nxt.startMin % 60, 0, 0);
            this._cdTarget = +target;
            this._cdMode = 'next';
            next = {
              mode: 'next', tag: '⏰ 下一节课',
              name: c.name,
              time: `周${S.WEEK_CN[nxt.weekday - 1]} ${S.fmtDate(nxt.date).slice(5).replace('-', '/')} · 第${c.startPeriod}-${c.endPeriod}节 · ${c.location || '待定'}`,
              teacher: c.teacher || '',
              sub: mkSub(c.teacher || '', `已设课前 ${remindMin} 分钟提醒`),
              countdown: '',
            };
          }
        }
      }
    }

    // 近 14 天日程提醒条
    const evs = S.upcomingEvents(this._data || {}).map(e => ({
      ...e,
      when: e.inDays === 0 ? '今天' : e.inDays === 1 ? '明天' : e.inDays < 0 ? '昨天' : `${e.inDays} 天后`,
    }));

    // 列表模式
    const sel = this.data.listDay;
    const selRes = days[sel - 1] || { cells: [] };
    const listItems = [];
    if (selRes.holiday) {
      this._listEmpty = { icon: selRes.holiday.icon || '🎉', name: selRes.holiday.name || '假期', sub: '假期停课' };
    } else if (!selRes.cells.length) {
      this._listEmpty = !SEM.coursesForSemester(this._data, this._termId).published && !(this._view && (this._view.courses || []).some(c => c._custom))
        ? { icon: '📭', name: '课表尚未发布', sub: '可切换学期查看历史课表' }
        : filterKey !== 'all' && rawWeekCourses > 0
          ? { icon: '🔎', name: '当前筛选下没有课程', sub: '点周汇总右侧筛选可恢复全部' }
          : { icon: '☕️', name: '这一天没有课', sub: '好好休息，或去图书馆坐坐' };
    } else {
      this._listEmpty = null;
      const p2 = n => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
      const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
      let prevEnd = null, nextMarked = false;
      selRes.cells.forEach(cell => {
        const s = S.startMin(view, cell.start), e = S.endMinOf(view, cell.end);
        if (cell.kind !== 'moved' && prevEnd !== null && s - prevEnd >= 40) {
          const gap = s - prevEnd;
          listItems.push({
            isGap: true,
            gap: `🌿 空闲 ${Math.floor(gap / 60) ? Math.floor(gap / 60) + '小时' : ''}${gap % 60 ? gap % 60 + '分' : ''}（${p2(prevEnd)} - ${p2(s)}）`,
          });
        }
        if (cell.kind !== 'moved') prevEnd = e;
        let badge = '';
        if (selRes.today) {
          if (nowMin >= s && nowMin < e) badge = 'live';
          else if (nowMin >= e) badge = 'done';
          else if (!nextMarked) { badge = 'next'; nextMarked = true; }
        }
        const c = cell.course || {};
        listItems.push({
          isGap: false, kind: cell.kind, id: cell.id, badge,
          timeStart: p2(s), timeEnd: p2(e),
          name: cell.name || c.name,
          loc: cell.loc || c.location || '待定',
          teacher: c.teacher || '',
          periodText: `第${cell.start}-${cell.end}节`,
          note: cell.kind === 'moved' ? `↗️ 已调至 ${cell.movedNote}` : cell.kind === 'incoming' ? `⬅️ ${cell.weeks}` : '',
          color: cell.color, course: c, ov: cell.ov, adj: cell.adj,
        });
      });
    }
    const sdt = selRes.dayType;
    if (sdt && sdt.type === 'event') {
      listItems.push({ isEvent: true, icon: sdt.icon || '📌', title: sdt.descShort || '日程', desc: sdt.desc || '' });
    }

    // 空态
    let emptyInfo = { icon: '☕️', name: '本周没有课程', sub: '可切换周次或专业查看' };
    if (courseCount === 0) {
      if (filterKey !== 'all' && rawWeekCourses > 0) {
        emptyInfo = { icon: '🔎', name: '当前筛选下没有课程', sub: '点周汇总右侧筛选可恢复全部' };
      } else if (!SEM.coursesForSemester(this._data, this._termId).published) {
        emptyInfo = { icon: '📭', name: '本学期课表尚未发布', sub: '可切换学期查看历史课表' };
      }
    }

    this._lastTickMin = new Date().getHours() * 60 + new Date().getMinutes();
    this.setData({
      courseCount, days, next, evs, summary, listItems,
      listEmpty: this._listEmpty, nowLine, emptyInfo,
    });
    if (!next) this._cdTarget = 0;
    this._tick();
  },

  _store(key, val) {
    wx.setStorageSync(key, val);
    this._view = null;
    this.setData({ localDirty: L.hasLocalChanges(L.readLocal()) });
    this.apply();
  },
  _afterLocalChange() {
    this._view = null;
    this.setData({ localDirty: L.hasLocalChanges(L.readLocal()) });
    this.apply();
  },

  // ===== 顶栏/周/学期 =====
  onMajor(e) {
    const majorIdx = +e.detail.value;
    wx.setStorageSync('fjnu_major_idx', majorIdx);
    this.setData({ majorIdx, majorLabel: (this.data.majors[majorIdx] || {}).short || '选择专业' });
    this.apply();
  },
  onSem(e) {
    const opt = this.data.semesterOptions[+e.detail.value];
    if (!opt) return;
    wx.setStorageSync('fjnu_sem_sel', opt.id);
    this._manualWeek = false;
    if (this._data) this._applyData(this._data, this.data.source);
  },
  termNoticeTap() {
    if (!this._ctx) return;
    if (this._noticeAction === 'prev' && this._prevPublishedTerm) {
      wx.setStorageSync('fjnu_sem_sel', this._prevPublishedTerm.id);
    } else {
      wx.setStorageSync('fjnu_sem_sel', 'auto');
    }
    this._manualWeek = false;
    if (this._data) this._applyData(this._data, this.data.source);
  },
  onPickWeek(e) {
    const opt = this.data.weekOptions[+e.detail.value];
    if (!opt || !this._ctx) return;
    const week = SEM.clampWeek(this._ctx.term, opt.week);
    this._manualWeek = week !== this._ctx.currentWeek;
    this.setData({ week, weekIdx: week - 1 });
    this.apply();
  },
  shiftWeek(n) {
    if (!this._ctx) return;
    const week = SEM.clampWeek(this._ctx.term, this.data.week + n);
    this._manualWeek = week !== this._ctx.currentWeek;
    this.setData({ week, weekIdx: week - 1 });
    this.apply();
  },
  prevWeek() { this.shiftWeek(-1); },
  nextWeek() { this.shiftWeek(1); },
  jumpToday() {
    if (!this._ctx) return;
    if (!this._ctx.isCurrentTerm) {
      wx.setStorageSync('fjnu_sem_sel', 'auto');
      this._manualWeek = false;
      if (this._data) this._applyData(this._data, this.data.source);
      return;
    }
    this._manualWeek = false;
    const week = this._ctx.currentWeek;
    this.setData({ week, weekIdx: week - 1 });
    this.apply();
  },
  goSearch() { wx.navigateTo({ url: '/pages/search/search' }); },

  // ===== 左右滑动切周 =====
  onTouchStart(e) {
    if (!e.touches || !e.touches[0]) return;
    const t = e.touches[0];
    this._ts = { x: t.clientX, y: t.clientY, t: Date.now() };
  },
  onTouchEnd(e) {
    if (!this._ts || !e.changedTouches || !e.changedTouches[0]) return;
    const dx = e.changedTouches[0].clientX - this._ts.x;
    const dy = e.changedTouches[0].clientY - this._ts.y;
    const dt = Date.now() - this._ts.t;
    this._ts = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && dt < 600) {
      this.shiftWeek(dx < 0 ? 1 : -1);
    }
  },

  // ===== 点击格子/课程 =====
  tapSlot(e) {
    const d = +(e.currentTarget.dataset.d || 1);
    const p = +(e.currentTarget.dataset.p || 1);
    this._openForm(null, { weekday: d, period: p });
  },
  openAdd() { this._openForm(null, { weekday: 1, period: 1 }); },
  _openForm(course, opts) {
    const o = opts || {};
    const major = this.data.majors[this.data.majorIdx] || {};
    let form, wdIdx, spIdx, epIdx, wtIdx, catIdx;
    if (course) {
      const isCustom = !!course._custom || String(course.id || '').startsWith('u-');
      const cat = course.category || '专业必修课';
      form = {
        id: course.id, isCustom,
        name: course.name, teacher: course.teacher || '', location: course.location || '',
        weekday: course.weekday, startPeriod: course.startPeriod, endPeriod: course.endPeriod,
        weeks: course.weeks || '', weekdayType: course.weekdayType || 'all',
        category: cat, color: course.color || major.color || COLORS[0],
        hint: isCustom ? '' : '修改只保存在本机，不影响网站原表',
      };
      wdIdx = Math.max(0, (course.weekday || 1) - 1);
      spIdx = Math.max(0, (course.startPeriod || 1) - 1);
      epIdx = Math.max(0, (course.endPeriod || course.startPeriod || 1) - 1);
      wtIdx = Math.max(0, WEEKDAY_TYPES.findIndex(w => w.key === form.weekdayType));
      catIdx = Math.max(0, CATEGORIES.indexOf(cat));
    } else {
      const weekday = Math.max(1, Math.min(7, o.weekday || 1));
      const period = Math.max(1, Math.min(12, o.period || 1));
      const endP = Math.min(12, period + 1);
      form = {
        id: '', isCustom: true, name: '', teacher: '', location: '',
        weekday, startPeriod: period, endPeriod: endP,
        weeks: String(this.data.week || 1),
        weekdayType: 'all', category: '专业必修课', color: major.color || COLORS[0],
        hint: `周${S.WEEK_CN[weekday - 1]} 第${period}节 · 默认仅第${this.data.week || 1}周，可在周次里改成 1-${this.data.weekCap}`,
      };
      wdIdx = weekday - 1; spIdx = period - 1; epIdx = endP - 1; wtIdx = 0; catIdx = 0;
    }
    this.setData({ showEdit: true, editForm: form, wdIdx, spIdx, epIdx, wtIdx, catIdx });
  },
  closeForm() { this.setData({ showEdit: false }); },
  noop() {},
  onFormField(e) {
    const f = e.currentTarget.dataset.f;
    const v = e.detail.value;
    if (f === 'weekday') this.setData({ wdIdx: +v, 'editForm.weekday': +v + 1 });
    else if (f === 'startPeriod') this.setData({ spIdx: +v, 'editForm.startPeriod': +v + 1 });
    else if (f === 'endPeriod') this.setData({ epIdx: +v, 'editForm.endPeriod': +v + 1 });
    else if (f === 'weekdayType') this.setData({ wtIdx: +v, 'editForm.weekdayType': WEEKDAY_TYPES[+v].key });
    else if (f === 'category') this.setData({ catIdx: +v, 'editForm.category': CATEGORIES[+v] });
    else this.setData({ [`editForm.${f}`]: v });
  },
  pickColor(e) {
    this.setData({ 'editForm.color': e.currentTarget.dataset.color });
  },
  saveForm() {
    const f = this.data.editForm;
    if (!f) return;
    const name = String(f.name || '').trim();
    if (!name) return wx.showToast({ title: '课名必填', icon: 'none' });
    const weeks = String(f.weeks || '').trim();
    if (!weeks || !S.parseWeeks(weeks).length) return wx.showToast({ title: '周次格式如 3-18', icon: 'none' });
    const sp = Math.min(f.startPeriod, f.endPeriod);
    const ep = Math.max(f.startPeriod, f.endPeriod);
    const wd = Math.max(1, Math.min(7, f.weekday || 1));
    const fields = {
      name, teacher: String(f.teacher || '').trim(), location: String(f.location || '').trim(),
      weekday: wd, startPeriod: sp, endPeriod: ep, weeks,
      weekdayType: f.weekdayType || 'all',
    };
    const termId = this._termId || '__default__';
    const majorKey = (this.data.majors[this.data.majorIdx] || {}).key || '';
    if (f.isCustom) {
      const list = wx.getStorageSync('fjnu_custom') || [];
      const existing = f.id ? list.find(x => x.id === f.id) : null;
      const id = existing ? existing.id : 'u-' + Date.now();
      const rec = {
        ...(existing || {}),
        ...fields,
        id,
        semesterId: (existing && existing.semesterId) || termId,
        major: (existing && existing.major) || majorKey,
        category: f.category || '专业必修课',
        color: f.color || (this.data.majors[this.data.majorIdx] || {}).color || COLORS[0],
        credits: (existing && existing.credits) || 0,
        hours: (existing && existing.hours) || 0,
      };
      const i = list.findIndex(x => x.id === id);
      if (i >= 0) list[i] = rec; else list.push(rec);
      wx.setStorageSync('fjnu_custom', list);
    } else {
      const edt = wx.getStorageSync('fjnu_edits') || {};
      edt[L.editKey(termId, f.id)] = fields;
      wx.setStorageSync('fjnu_edits', edt);
    }
    this.setData({ showEdit: false });
    this._afterLocalChange();
    wx.showToast({ title: '已保存' });
  },
  delCustom(e) {
    const id = e.currentTarget.dataset.id;
    const list = (wx.getStorageSync('fjnu_custom') || []).filter(x => x.id !== id);
    wx.setStorageSync('fjnu_custom', list);
    this.setData({ showEdit: false });
    this._afterLocalChange();
  },
  showCourse(e) {
    const it = e.currentTarget.dataset.c;
    if (!it) return;
    const c = it.course || it;
    if (it.kind && it.kind !== 'course') { this._detail(it); return; }
    wx.showActionSheet({
      itemList: ['查看详情', '编辑本课', '本周停课（仅此周隐藏）', '删除本课（全部周）'],
      success: r => {
        if (r.tapIndex === 0) this._detail(it);
        else if (r.tapIndex === 1) this._openForm(c);
        else if (r.tapIndex === 2) {
          const del = wx.getStorageSync('fjnu_delweek') || {};
          del[c._key] = [...new Set([...(del[c._key] || []), this.data.week])];
          this._store('fjnu_delweek', del);
          wx.showToast({ title: '本周已隐藏', icon: 'none' });
        } else {
          wx.showModal({
            title: '删除本课', content: `「${c.name}」全部周次都隐藏？（清空本地修改可还原）`,
            success: r2 => {
              if (!r2.confirm) return;
              const del = wx.getStorageSync('fjnu_delweek') || {};
              del[c._key] = ['all'];
              this._store('fjnu_delweek', del);
              wx.showToast({ title: '已隐藏', icon: 'none' });
            },
          });
        }
      },
    });
  },
  _detail(it) {
    const c = it.course || it;
    if (it.kind === 'moved') {
      const o = it.ov || {};
      wx.showModal({
        title: `${c.name} · 已调课`,
        content: `已调至 ${o.destDate || '-'} 第${(o.destPeriods || [])[0] || ''}-${(o.destPeriods || []).slice(-1)[0] || ''}节\n新教室：${o.destLocation || '-'}\n（原时段不再上课）`,
        showCancel: false,
      });
      return;
    }
    if (it.kind === 'incoming') {
      const a = it.adj || {};
      wx.showModal({
        title: `${c.name} · 调课补入`,
        content: `自 ${a.srcDate || '-'} 调来\n教室：${a.destLocation || c.location || '-'}\n教师：${c.teacher || '-'}`,
        showCancel: false,
      });
      return;
    }
    const lines = [
      `教师：${c.teacher || '-'}`,
      `教室：${c.location || '-'}`,
      `周次：第${c.weeks || '-'}周${c.weekdayType === 'odd' ? '（单周）' : c.weekdayType === 'even' ? '（双周）' : ''}`,
      `节次：周${S.WEEK_CN[(c.weekday || 1) - 1]} 第${c.startPeriod}-${c.endPeriod}节`,
      `类型：${c.category || '-'}`,
      `学分：${c.credits || '-'}（${c.hours || '-'}学时）`,
    ];
    if (c.shared) lines.push(`备注：${c.shared}`);
    if (/^EXAM-/.test(String(c.id || ''))) lines.splice(2, 0, '类型：考试安排');
    wx.showModal({ title: c.name, content: lines.join('\n'), showCancel: false });
  },

  // ===== 菜单 / 筛选 / 停课 / 清空 =====
  menuActions() {
    const items = ['添加课程', '本周某天停课', '类型筛选', '回到当前周', '清空本地修改'];
    wx.showActionSheet({
      itemList: items,
      success: r => {
        if (r.tapIndex === 0) this.openAdd();
        else if (r.tapIndex === 1) this.openOffDay();
        else if (r.tapIndex === 2) this.pickFilter();
        else if (r.tapIndex === 3) this.jumpToday();
        else this.clearLocal();
      },
    });
  },
  pickFilter() {
    wx.showActionSheet({
      itemList: FILTERS.map(f => f.label),
      success: r => {
        const f = FILTERS[r.tapIndex] || FILTERS[0];
        if (f.key === 'all') wx.removeStorageSync('fjnu_filter_type');
        else wx.setStorageSync('fjnu_filter_type', f.key);
        this.setData({ filterKey: f.key, filterLabel: f.key === 'all' ? '' : f.label });
        this.apply();
      },
    });
  },
  clearFilter() {
    wx.removeStorageSync('fjnu_filter_type');
    this.setData({ filterKey: 'all', filterLabel: '' });
    this.apply();
  },
  openOffDay() {
    if (!this._ctx || !this._ctx.term) return;
    this._renderOffDays();
    this.setData({ showOffDay: true });
  },
  _renderOffDays() {
    if (!this._ctx || !this._ctx.term) return;
    const monday = SEM.weekMonday(this._ctx.term, this.data.week);
    const ovr = wx.getStorageSync('fjnu_ovr') || {};
    const baseMap = (this._data || {}).holidayMap || {};
    const offDays = [];
    for (let i = 0; i < 7; i++) {
      const d = SEM.addDays(monday, i);
      const ds = S.fmtDate(d);
      const base = baseMap[ds];
      const siteHoliday = !!(base && base.type === 'holiday');
      const state = siteHoliday ? 'site' : (ovr[ds] && ovr[ds].type === 'holiday') ? 'off' : 'normal';
      offDays.push({
        date: ds, wd: `周${S.WEEK_CN[i]}`,
        state,
        stateText: state === 'site' ? '网站假期' : state === 'off' ? '本地停课' : '正常',
      });
    }
    this.setData({ offDays });
  },
  toggleOffDay(e) {
    const ds = e.currentTarget.dataset.date;
    const item = (this.data.offDays || []).find(x => x.date === ds);
    if (!item) return;
    if (item.state === 'site') return wx.showToast({ title: '网站已标假期', icon: 'none' });
    const ovr = wx.getStorageSync('fjnu_ovr') || {};
    if (item.state === 'off') {
      delete ovr[ds];
      wx.showToast({ title: '已恢复', icon: 'none' });
    } else {
      ovr[ds] = { type: 'holiday', name: '停课', icon: '⛔', descShort: '手动停课', user: true };
      wx.showToast({ title: '已设停课', icon: 'none' });
    }
    wx.setStorageSync('fjnu_ovr', ovr);
    this._renderOffDays();
    this._afterLocalChange();
  },
  closeOffDay() { this.setData({ showOffDay: false }); },
  clearLocal() {
    wx.showModal({
      title: '清空本地修改', content: '将还原为网站原始课表数据，确定？',
      success: r => {
        if (!r.confirm) return;
        ['fjnu_custom', 'fjnu_edits', 'fjnu_delweek', 'fjnu_ovr'].forEach(k => wx.removeStorageSync(k));
        this._view = null;
        this.setData({ localDirty: false });
        if (this.data.showOffDay) this._renderOffDays();
        this.apply();
        wx.showToast({ title: '已还原', icon: 'none' });
      },
    });
  },
  toggleView() {
    const v = this.data.viewMode === 'grid' ? 'list' : 'grid';
    wx.setStorageSync('fjnu_view', v);
    this.setData({ viewMode: v });
    this.apply();
  },
  setListDay(e) {
    this.setData({ listDay: +e.currentTarget.dataset.d });
    this.apply();
  },
  toggleNext() {
    const v = !this.data.showNext;
    wx.setStorageSync('fjnu_show_next', v);
    this.setData({ showNext: v });
  },
  onPullDownRefresh() { this.load(true).then(() => wx.stopPullDownRefresh()); },
  onShareAppMessage() { return { title: '福star课表 · 本周课表', path: '/pages/schedule/schedule' }; },
  onShareTimeline() { return { title: '福star课表 · 本周课表' }; },
});
