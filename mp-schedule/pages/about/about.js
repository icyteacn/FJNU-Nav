// 文件路径: /fjnu-nav/mp-schedule/pages/about/about.js
const { fetchSchedule, peekSchedule, clearScheduleCache, importScheduleData, SITE_URL, cacheTime } = require('../../utils/api.js');
const SEM = require('../../utils/semester.js');

const REMINDS = [15, 30, 45, 60];
const LOCAL_KEYS = ['fjnu_custom', 'fjnu_edits', 'fjnu_delweek', 'fjnu_ovr'];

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
    refreshText: '点击同步最新数据',
    mono: false, remindIdx: 1, showNext: true,
    majors: [], majorIdx: 0, majorLabel: '未选择',
    themeIdx: 0, dark: false, semText: '',
  },
  onShareAppMessage() { return { title: '福star课表 · 本周课表', path: '/pages/schedule/schedule' }; },
  async onShow() {
    const app = getApp();
    const dark = app.resolveDark ? app.resolveDark() : false;
    if (app.applyChrome) app.applyChrome(dark);
    const mono = !!wx.getStorageSync('fjnu_mono');
    const rm = wx.getStorageSync('fjnu_remind') || 30;
    const midx = wx.getStorageSync('fjnu_major_idx') || 0;
    const peek = peekSchedule();
    if (peek.data) this._applyData(peek.data, midx, { mono, rm, dark });
    const res = await fetchSchedule(false);
    if (res.data) this._applyData(res.data, midx, { mono, rm, dark });
    const t = cacheTime();
    this.setData({
      refreshText: t ? `上次 ${t}` : '点击同步最新数据',
      mono, remindIdx: Math.max(0, REMINDS.indexOf(rm)),
      showNext: wx.getStorageSync('fjnu_show_next') !== false,
      themeIdx: ['auto', 'light', 'dark'].indexOf(wx.getStorageSync('fjnu_theme') || 'auto'),
      dark,
    });
  },
  _applyData(data, midx, opt) {
    this._data = data;
    const majors = data.majors || [];
    const idx = Math.min(Math.max(0, midx), Math.max(0, majors.length - 1));
    const semesters = SEM.normalizeSemesters(data.semesters, data);
    const sel = wx.getStorageSync('fjnu_sem_sel') || 'auto';
    const ctx = SEM.resolveContext(semesters, sel, new Date());
    const weekTxt = ctx.isCurrentTerm ? ` · 第${ctx.currentWeek}周` : (ctx.isBreak ? ' · 假期中' : '');
    this.setData({
      majors,
      majorIdx: idx,
      majorLabel: (majors[idx] || {}).short || '未选择',
      semText: semShort(ctx.term) + weekTxt + (ctx.mode === 'manual' ? '（手动）' : ''),
      dark: opt.dark,
    });
  },
  onMajor(e) {
    const majorIdx = +e.detail.value;
    wx.setStorageSync('fjnu_major_idx', majorIdx);
    this.setData({ majorIdx, majorLabel: (this.data.majors[majorIdx] || {}).short });
  },
  onTheme(e) {
    const i = +e.detail.value;
    const pref = ['auto', 'light', 'dark'][i];
    wx.setStorageSync('fjnu_theme', pref);
    const dark = getApp().resolveDark();
    this.setData({ themeIdx: i, dark });
    getApp().applyChrome(dark);
  },
  onMono(e) {
    const v = e.detail.value;
    wx.setStorageSync('fjnu_mono', v);
    this.setData({ mono: v });
  },
  onShowNext(e) {
    const v = e.detail.value;
    wx.setStorageSync('fjnu_show_next', v);
    this.setData({ showNext: v });
  },
  onRemind(e) {
    const i = +e.detail.value;
    wx.setStorageSync('fjnu_remind', REMINDS[i]);
    this.setData({ remindIdx: i });
  },
  async refresh() {
    this.setData({ refreshText: '同步中…' });
    const { data } = await fetchSchedule(true);
    this.setData({ refreshText: data ? `已更新（${cacheTime()}）` : '同步失败，请检查网络' });
    if (data) this._applyData(data, this.data.majorIdx, { mono: this.data.mono, rm: 30, dark: this.data.dark });
  },
  exportData() {
    const payload = {
      kind: 'fjnu-mp-local-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      custom: wx.getStorageSync('fjnu_custom') || [],
      edits: wx.getStorageSync('fjnu_edits') || {},
      delweek: wx.getStorageSync('fjnu_delweek') || {},
      ovr: wx.getStorageSync('fjnu_ovr') || {},
      semSel: wx.getStorageSync('fjnu_sem_sel') || 'auto',
    };
    wx.setClipboardData({ data: JSON.stringify(payload) });
    wx.showToast({ title: '本地修改已复制', icon: 'none' });
  },
  importData() {
    wx.showModal({
      title: '导入备份',
      editable: true,
      placeholderText: '粘贴导出的 JSON（本地备份或旧版课表数据）',
      success: r => {
        if (!r.confirm || !r.content) return;
        try {
          const j = JSON.parse(r.content);
          if (j && Array.isArray(j.courses)) {
            if (!importScheduleData(j)) throw new Error('bad');
            wx.showToast({ title: '课表数据已导入', icon: 'none' });
            return;
          }
          if (!j || typeof j !== 'object') throw new Error('bad');
          if (Array.isArray(j.custom)) wx.setStorageSync('fjnu_custom', j.custom);
          if (j.edits && typeof j.edits === 'object') wx.setStorageSync('fjnu_edits', j.edits);
          if (j.delweek && typeof j.delweek === 'object') wx.setStorageSync('fjnu_delweek', j.delweek);
          if (j.ovr && typeof j.ovr === 'object') wx.setStorageSync('fjnu_ovr', j.ovr);
          if (j.semSel) wx.setStorageSync('fjnu_sem_sel', j.semSel);
          wx.showToast({ title: '本地修改已恢复', icon: 'none' });
        } catch (e) {
          wx.showToast({ title: 'JSON 格式不正确', icon: 'none' });
        }
      },
    });
  },
  clearLocalEdits() {
    wx.showModal({
      title: '清空本地课表修改',
      content: '自建/编辑/停课/隐藏都会还原，确定？',
      success: r => {
        if (!r.confirm) return;
        LOCAL_KEYS.forEach(k => wx.removeStorageSync(k));
        wx.showToast({ title: '已清空本地修改', icon: 'none' });
      },
    });
  },
  resetAll() {
    wx.showModal({
      title: '恢复默认设置',
      content: '清空专业/配色/提醒设置与课表缓存（本地课表修改保留），确定？',
      success: r => {
        if (!r.confirm) return;
        ['fjnu_major_idx', 'fjnu_mono', 'fjnu_remind', 'fjnu_show_next', 'fjnu_theme', 'fjnu_view', 'fjnu_sem_sel', 'fjnu_sem_idx', 'fjnu_filter_type'].forEach(k => wx.removeStorageSync(k));
        clearScheduleCache(true);
        this._data = null;
        this.onShow();
        wx.showToast({ title: '已恢复默认', icon: 'none' });
      },
    });
  },
  copySite() { wx.setClipboardData({ data: SITE_URL }); },
  _go(url, name) {
    wx.showModal({
      title: name, content: `${url}\n（复制链接到浏览器打开）`,
      confirmText: '复制链接', showCancel: false,
      success: () => wx.setClipboardData({ data: url }),
    });
  },
  openNav() { this._go(SITE_URL, 'FJNU-Nav 导航网站'); },
  openLeague() { this._go('https://icyteacn.github.io/CYSL-26CS', '智团慧建·团工作平台'); },
});
