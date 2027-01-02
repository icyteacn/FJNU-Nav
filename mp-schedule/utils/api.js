// 文件路径: /fjnu-nav/mp-schedule/utils/api.js
// 课表数据接口：与福star导航网站同一份 schedule-data.json，多源容错
const SITE_URL = 'https://icyteacn.github.io/FJNU-Nav';
const SCHEDULE_URLS = [
  `${SITE_URL}/data/schedule-data.json`,
  'https://cdn.jsdelivr.net/gh/icyteacn/FJNU-Nav@main/public/data/schedule-data.json',
  'https://raw.githubusercontent.com/icyteacn/FJNU-Nav/main/public/data/schedule-data.json',
];
const CACHE_KEY = 'fjnu_schedule_cache_v1';
const CACHE_T = 'fjnu_schedule_cache_time';

let _data = null;
let _source = '';
let _fetchedAt = 0;
let _pending = null;
const TTL = 5 * 60 * 1000; // 5 分钟内不重复联网；超时后 onShow 重拉（先显示旧数据）

function req(url, timeout = 8000) {
  return new Promise((resolve, reject) => {
    wx.request({
      url, timeout, method: 'GET',
      success: r => (r.statusCode === 200 && r.data ? resolve(r.data) : reject(new Error('HTTP ' + r.statusCode))),
      fail: reject,
    });
  });
}

function validData(j) {
  return !!(j && (Array.isArray(j.courses) || (j.coursesBySemester && typeof j.coursesBySemester === 'object')));
}

// 同步取当前可用数据（内存优先，其次本地缓存）——用于先渲染再联网刷新
function peekSchedule() {
  if (_data) return { data: _data, source: _source, fresh: !!(_fetchedAt && Date.now() - _fetchedAt < TTL) };
  const cached = wx.getStorageSync(CACHE_KEY);
  if (validData(cached)) {
    _data = cached;
    _source = 'cache';
    return { data: _data, source: 'cache', fresh: false };
  }
  return { data: null, source: '', fresh: false };
}

/** 多源拉取（并发去重）；全部失败回退内存/本地缓存。返回 {data, source} */
async function fetchSchedule(force = false) {
  if (_data && !force && _fetchedAt && Date.now() - _fetchedAt < TTL) {
    return { data: _data, source: _source };
  }
  if (_pending) return _pending;
  _pending = (async () => {
    if (!_data) peekSchedule();
    for (const url of SCHEDULE_URLS) {
      try {
        const j = await req(url + '?t=' + Date.now());
        if (validData(j)) {
          _data = j;
          _source = 'live';
          _fetchedAt = Date.now();
          wx.setStorageSync(CACHE_KEY, j);
          wx.setStorageSync(CACHE_T, _fetchedAt);
          return { data: j, source: 'live' };
        }
      } catch (e) { /* 下一源 */ }
    }
    return { data: _data, source: _source };
  })();
  try { return await _pending; } finally { _pending = null; }
}

// 导入/清空后重置内存缓存
function clearScheduleCache(removeStorage) {
  _data = null;
  _source = '';
  _fetchedAt = 0;
  _pending = null;
  if (removeStorage) {
    wx.removeStorageSync(CACHE_KEY);
    wx.removeStorageSync(CACHE_T);
  }
}

function importScheduleData(j) {
  if (!validData(j)) return false;
  _data = j;
  _source = 'cache';
  _fetchedAt = Date.now();
  _pending = null;
  wx.setStorageSync(CACHE_KEY, j);
  wx.setStorageSync(CACHE_T, _fetchedAt);
  return true;
}

function cacheTime() {
  const t = wx.getStorageSync(CACHE_T);
  if (!t) return '';
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

module.exports = {
  SITE_URL, fetchSchedule, peekSchedule, clearScheduleCache, importScheduleData, cacheTime,
};
