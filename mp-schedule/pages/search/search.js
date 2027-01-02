// 文件路径: /fjnu-nav/mp-schedule/pages/search/search.js
const { fetchSchedule, peekSchedule } = require('../../utils/api.js');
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
    kw: '', cats: ['全部'], catIdx: 0, results: [], searched: false,
    weekCn: S.WEEK_CN, dark: false, majorLabel: '', semLabel: '',
  },
  onShareAppMessage() { return { title: '福star课表 · 课程搜索', path: '/pages/schedule/schedule' }; },
  onShow() {
    const app = getApp();
    const dark = app.resolveDark ? app.resolveDark() : false;
    this.setData({ dark });
    if (app.applyChrome) app.applyChrome(dark);
    this._load();
  },
  async _load() {
    const peek = peekSchedule();
    if (peek.data) this._prepare(peek.data);
    const res = await fetchSchedule(false);
    if (res.data && res.data !== peek.data) this._prepare(res.data);
    if (res.data) this.setData({ dark: getApp().resolveDark ? getApp().resolveDark() : false });
  },
  _prepare(data) {
    const majors = data.majors || [];
    const idx = Math.min(Math.max(0, wx.getStorageSync('fjnu_major_idx') || 0), Math.max(0, majors.length - 1));
    const major = majors[idx] || {};
    const semesters = SEM.normalizeSemesters(data.semesters, data);
    const sel = wx.getStorageSync('fjnu_sem_sel') || 'auto';
    const ctx = SEM.resolveContext(semesters, sel, new Date());
    const view = L.buildView(data, ctx.term, L.readLocal());
    this._view = { ...view, courses: (view.courses || []).filter(c => c.major === major.key) };
    this._major = major.key || '';
    this.setData({
      majorLabel: major.short || '',
      semLabel: semShort(ctx.term) + (ctx.isBreak ? ' · 假期预览' : (ctx.isHistory ? ' · 历史' : '')),
      cats: S.categories(this._view, this._major),
      catIdx: 0,
    });
    if (this.data.searched || this.data.kw) this.doSearch();
  },
  onKw(e) { this.setData({ kw: e.detail.value }); },
  onCat(e) {
    this.setData({ catIdx: +e.detail.value });
    this.doSearch();
  },
  doSearch() {
    if (!this._view) return;
    const cats = this.data.cats || ['全部'];
    const cat = cats[Math.min(this.data.catIdx, cats.length - 1)] || '全部';
    const results = S.searchCourses(this._view, this._major, this.data.kw, cat)
      .map(c => ({
        ...c,
        weekS: `第${c.weeks}周${c.weekdayType === 'odd' ? ' 单周' : c.weekdayType === 'even' ? ' 双周' : ''}`,
        wdS: `周${S.WEEK_CN[(c.weekday || 1) - 1]} 第${c.startPeriod}-${c.endPeriod}节`,
      }));
    this.setData({ results, searched: true });
  },
  show(e) {
    const c = e.currentTarget.dataset.c;
    const lines = [
      `教师：${c.teacher || '-'}`,
      `教室：${c.location || '-'}`,
      `周次：第${c.weeks || '-'}周${c.weekdayType === 'odd' ? '（单周）' : c.weekdayType === 'even' ? '（双周）' : ''}`,
      `节次：周${S.WEEK_CN[(c.weekday || 1) - 1]} 第${c.startPeriod}-${c.endPeriod}节`,
      `类型：${c.category || '-'}`,
      `学分：${c.credits || '-'}（${c.hours || '-'}学时）`,
    ];
    if (c.shared) lines.push(`备注：${c.shared}`);
    wx.showModal({ title: c.name, content: lines.join('\n'), showCancel: false });
  },
});
