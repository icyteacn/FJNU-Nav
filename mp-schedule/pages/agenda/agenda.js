// 文件路径: /fjnu-nav/mp-schedule/pages/agenda/agenda.js
// 日程提醒页：未来 14 天按天分组（跨学期按日期归到对应学期课表）
const { fetchSchedule, peekSchedule, cacheTime } = require('../../utils/api.js');
const S = require('../../utils/schedule.js');
const SEM = require('../../utils/semester.js');
const L = require('../../utils/local.js');

function semShort(s) {
  if (!s) return '';
  const name = String(s.name || '');
  const m = name.match(/第[一二三四五]学期/);
  if (m) return m[0];
  if (/寒假|暑假/.test(name)) return name.replace(/^\d{4}年?/, '');
  return name.slice(0, 6) || s.id || '';
}

Page({
  data: {
    days: [], loading: true, dark: false, mono: false,
    source: '', majorLabel: '', semLabel: '',
  },
  onShareAppMessage() { return { title: '福star课表 · 日程提醒', path: '/pages/agenda/agenda' }; },
  onPullDownRefresh() { this.load(true).then(() => wx.stopPullDownRefresh()); },
  onShow() {
    const app = getApp();
    const dark = app.resolveDark ? app.resolveDark() : false;
    this.setData({ dark, mono: !!wx.getStorageSync('fjnu_mono') });
    if (app.applyChrome) app.applyChrome(dark);
    if (this._onTheme && wx.offThemeChange) wx.offThemeChange(this._onTheme);
    this._onTheme = ({ theme: t }) => {
      if ((wx.getStorageSync('fjnu_theme') || 'auto') !== 'auto') return;
      const d = t === 'dark';
      this.setData({ dark: d });
      if (app.applyChrome) app.applyChrome(d);
      this.load(false);
    };
    if (wx.onThemeChange) wx.onThemeChange(this._onTheme);
    this.load(false);
  },
  onHide() {
    if (this._onTheme && wx.offThemeChange) wx.offThemeChange(this._onTheme);
  },
  async load(force) {
    const peek = peekSchedule();
    if (peek.data) this._renderData(peek.data, peek.source);
    else this.setData({ loading: true });
    const res = await fetchSchedule(!!force);
    if (res.data) {
      if (res.data !== peek.data) this._renderData(res.data, res.source);
      this.setData({ loading: false, source: res.source, cacheT: cacheTime() });
    } else {
      this.setData({ loading: false });
    }
  },
  _renderData(data, source) {
    this._data = data;
    const majors = data.majors || [];
    const majorIdx = Math.min(Math.max(0, wx.getStorageSync('fjnu_major_idx') || 0), Math.max(0, majors.length - 1));
    const key = (majors[majorIdx] || {}).key || '';
    const majorLabel = (majors[majorIdx] || {}).short || '';
    const semesters = SEM.normalizeSemesters(data.semesters, data);
    const sel = wx.getStorageSync('fjnu_sem_sel') || 'auto';
    const ctx = SEM.resolveContext(semesters, sel, new Date());
    const local = L.readLocal();
    const viewCache = {};
    const getView = term => {
      if (!viewCache[term.id]) viewCache[term.id] = L.buildView(data, term, local);
      return viewCache[term.id];
    };
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const todayStr = S.fmtDate(now);
    const p2 = n => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
    const days = [];

    for (let i = 0; i < 14 && days.length < 14; i++) {
      const d = SEM.addDays(new Date(now.getFullYear(), now.getMonth(), now.getDate()), i);
      const ds = S.fmtDate(d);
      const daySem = SEM.findAt(semesters, d);
      if (!daySem || daySem.type !== 'term') continue;
      const term = daySem;
      const view = getView(term);
      const wk = SEM.clampWeek(term, SEM.rawWeek(term, d));
      const monday = SEM.weekMonday(term, wk);
      const wd = d.getDay() === 0 ? 7 : d.getDay();
      const res = S.dayCourses(view, key, wk, wd, monday);
      const isToday = ds === todayStr;
      const items = [];
      const realCells = (res.cells || [])
        .filter(x => !L.weekDeleted(view, x.course, wk))
        .filter(x => x.kind !== 'moved')
        .sort((a, b) => a.start - b.start);
      let prevEnd = null, nextMarked = false;
      realCells.forEach(cell => {
        const c = cell.course || {};
        const s = S.startMin(view, cell.start), e = S.endMinOf(view, cell.end);
        if (prevEnd !== null && s - prevEnd >= 40) {
          const gap = s - prevEnd;
          items.push({ isGap: true, gap: `🌿 空闲 ${Math.floor(gap / 60) ? Math.floor(gap / 60) + '小时' : ''}${gap % 60 ? gap % 60 + '分' : ''}` });
        }
        prevEnd = e;
        let badge = '';
        if (isToday) {
          if (nowMin >= s && nowMin < e) badge = 'live';
          else if (nowMin >= e) badge = 'done';
          else if (!nextMarked) { badge = 'next'; nextMarked = true; }
        }
        const mono = this.data.mono;
        const color = mono ? (this.data.dark ? '#e8e8e8' : '#1a1a1a') : (c.color || '#c62828');
        items.push({
          kind: cell.kind, badge, color,
          timeStart: p2(s), timeEnd: p2(e),
          name: c.name,
          loc: cell.kind === 'incoming' ? ((cell.adj && cell.adj.destLocation) || c.location || '待定') : (c.location || '待定'),
          teacher: c.teacher || '',
          periodText: `第${cell.start}-${cell.end}节`,
          note: cell.kind === 'incoming' ? `⬅️ 自 ${(cell.adj && cell.adj.srcDate) ? cell.adj.srcDate.slice(5) : '?'} 调入` : '',
          isEvent: false,
        });
      });
      (res.cells || [])
        .filter(x => L.weekDeleted(view, x.course, wk) === false && x.kind === 'moved')
        .forEach(cell => {
          const o = cell.ov || {};
          const dp = o.destPeriods || [];
          items.push({
            kind: 'moved', badge: '', color: '#b0b7c3',
            timeStart: '', timeEnd: '',
            name: (cell.course || {}).name || '', loc: '', teacher: '',
            periodText: `第${cell.start}-${cell.end}节`,
            note: `↗️ 已调至 ${o.destDate ? String(o.destDate).slice(5) : ''} 第${dp[0] || ''}-${dp[dp.length - 1] || ''}节${o.destLocation ? ' · ' + o.destLocation : ''}`,
            isEvent: false,
          });
        });
      const sdt = res.dayType;
      if (sdt && sdt.type === 'event') {
        items.push({ isEvent: true, icon: sdt.icon || '📌', title: sdt.descShort || '日程', desc: sdt.desc || '' });
      }
      const holiday = res.holiday;
      if (!items.length && !holiday) continue;
      days.push({
        date: ds.slice(5).replace('-', '/'),
        wd: `周${S.WEEK_CN[wd - 1]}`,
        wk: `第${wk}周`,
        isToday, holiday, items,
      });
    }
    this.setData({
      days, majorLabel,
      semLabel: semShort(ctx.term) + (ctx.isBreak ? ' · 假期预览' : ''),
      source: source || this.data.source,
    });
  },
  showItem(e) {
    const it = e.currentTarget.dataset.c;
    if (!it || it.isGap || it.isEvent) return;
    const lines = [];
    if (it.timeStart || it.timeEnd) lines.push(`${it.timeStart || ''}${it.timeEnd ? ' - ' + it.timeEnd : ''}`);
    if (it.periodText) lines.push(it.periodText);
    if (it.loc) lines.push(`教室：${it.loc}`);
    if (it.teacher) lines.push(`教师：${it.teacher}`);
    if (it.note) lines.push(it.note);
    wx.showModal({ title: it.name, content: lines.join('\n'), showCancel: false });
  },
});
