var miyou = require('../../utils/miyoushe');

var CATALOG_TTL = 24 * 60 * 60 * 1000;

function catalogKey(game) {
  return 'sg_ach_catalog_' + game;
}

function readCache(key) {
  try {
    var raw = wx.getStorageSync(key);
    return raw && raw.data ? raw : null;
  } catch (e) {
    return null;
  }
}

function writeCache(key, data) {
  try {
    wx.setStorageSync(key, { at: Date.now(), data: data });
  } catch (e) {
    // 缓存失败不影响使用
  }
}

/** 星铁图鉴（{id, series_id, title, desc, hide_desc, hide}）转成与原神图鉴一致的结构 */
function normalizeStarRailCatalog(raw) {
  var bySeries = {};
  Object.keys(raw || {}).forEach(function (id) {
    var item = raw[id] || {};
    if (!item.id) {
      return;
    }
    var series = String(item.series_id || '0');
    if (!bySeries[series]) {
      bySeries[series] = [];
    }
    bySeries[series].push(item);
  });
  var catalog = {};
  Object.keys(bySeries).forEach(function (series) {
    var list = bySeries[series].slice().sort(function (a, b) {
      return Number(a.id) - Number(b.id);
    });
    var name = '系列 ' + series;
    for (var i = 0; i < list.length; i++) {
      if (list[i].title) {
        name = list[i].title;
        break;
      }
    }
    catalog[series] = {
      name: name,
      order: Number(series) || 0,
      achievementList: {
        '0': {
          title: name,
          details: list.map(function (item, index) {
            return {
              id: String(item.id),
              title: item.title || '未命名成就',
              description: item.hide ? (item.hide_desc || item.desc || '') : (item.desc || ''),
              hidden: !!item.hide,
              order: index,
              rewards: {}
            };
          })
        }
      }
    };
  });
  return catalog;
}

/** 图鉴 -> 分类与展平列表（与网页 applyAchievementCatalog 一致） */
function buildCategories(catalog) {
  var categories = [];
  var all = [];
  Object.keys(catalog || {}).forEach(function (categoryId) {
    var category = catalog[categoryId] || {};
    var groups = category.achievementList || {};
    var items = [];
    Object.keys(groups).forEach(function (groupId) {
      var group = groups[groupId] || {};
      (group.details || []).forEach(function (detail) {
        if (!detail || !detail.id) {
          return;
        }
        var item = {
          id: String(detail.id),
          title: detail.title || group.title || '未命名成就',
          description: detail.description || '',
          progress: Number(detail.progress) || 0,
          order: Number(detail.order) || 0,
          version: detail.version || group.version || '',
          hidden: !!(detail.hidden || detail.isHidden || group.hidden),
          rewards: detail.rewards || {},
          categoryId: categoryId,
          categoryName: category.name || '其他'
        };
        items.push(item);
        all.push(item);
      });
    });
    if (items.length) {
      items.sort(function (a, b) {
        return a.order - b.order;
      });
      categories.push({
        id: categoryId,
        name: category.name || '其他',
        order: Number(category.order) || 0,
        items: items
      });
    }
  });
  categories.sort(function (a, b) {
    return a.order - b.order;
  });
  return { categories: categories, all: all };
}

function achievementPrimos(item) {
  var rewards = item.rewards || {};
  var total = 0;
  Object.keys(rewards).forEach(function (id) {
    if (id === '201') {
      total += Number(rewards[id].count) || 0;
    }
  });
  return total;
}

Page({
  data: {
    game: 'genshin',
    gameLabel: '原神',
    bound: false,
    loading: true,
    catalogLoading: false,
    syncing: false,
    error: '',
    categories: [],
    categoryTabs: [],
    category: '',
    filter: 'all',
    keyword: '',
    items: [],
    doneCount: 0,
    unitCount: 0,
    officialCount: -1,
    series: [],
    lastSync: '',
    synced: false
  },

  onLoad: function () {
    this.state = {
      categories: [],
      all: [],
      manual: {},
      status: {},
      series: [],
      groups: [],
      groupOf: {}
    };
    this.load(false);
  },

  onShow: function () {
    var game = getApp().globalData.game;
    if (game !== this.data.game) {
      this.load(false);
    }
  },

  load: function (forceCatalog) {
    var that = this;
    var game = getApp().globalData.game;
    var binding = miyou.currentBinding(game);
    var label = game === 'starrail' ? '星穹铁道' : '原神';
    this.setData({
      game: game,
      gameLabel: label,
      bound: !!binding,
      loading: true,
      error: ''
    });
    this.state = miyou.achievementState(game, binding ? binding.uid : '');
    this.loadCatalog(game, forceCatalog).then(function (data) {
      var built = buildCategories(data);
      that.state.categories = built.categories;
      that.state.all = built.all;
      if (game === 'starrail') {
        that.applySeriesNames();
      }
      that.setData({
        loading: false,
        categories: built.categories,
        categoryTabs: built.categories.map(function (category) {
          return { id: category.id, name: category.name, count: category.items.length };
        }),
        category: that.data.category && built.categories.some(function (item) {
          return item.id === that.data.category;
        }) ? that.data.category : (built.categories[0] ? built.categories[0].id : '')
      });
      that.refreshView();
    }, function (err) {
      that.setData({ loading: false, error: (err && err.message) || '成就图鉴加载失败' });
    });
  },

  loadCatalog: function (game, force) {
    var key = catalogKey(game);
    var cached = readCache(key);
    if (!force && cached && Date.now() - cached.at < CATALOG_TTL) {
      return Promise.resolve(cached.data);
    }
    var request = game === 'starrail'
      ? miyou.starrailCatalog().then(normalizeStarRailCatalog)
      : miyou.yatta('/api/v2/chs/achievement').then(function (root) {
        if (!root || Number(root.response) !== 200 || !root.data) {
          throw new Error('成就图鉴数据格式不正确');
        }
        return root.data;
      });
    return request.then(function (data) {
      writeCache(key, data);
      return data;
    }).catch(function (err) {
      if (cached && cached.data) {
        return cached.data;
      }
      throw err;
    });
  },

  /** 星铁图鉴按 series_id 分组，系列中文名只有米游社返回，同步后回填到分类标题 */
  applySeriesNames: function () {
    if (this.data.game !== 'starrail') {
      return;
    }
    var byId = {};
    (this.state.series || []).forEach(function (item) {
      if (item.seriesId && item.name) {
        byId[item.seriesId] = item.name;
      }
    });
    this.state.categories.forEach(function (category) {
      var name = byId[category.id];
      if (!name) {
        return;
      }
      category.name = name;
      category.items.forEach(function (item) {
        item.categoryName = name;
      });
    });
  },

  /** 互斥成就同组任一达成，其余默认视为达成 */
  doneRaw: function (id) {
    if (this.state.manual[id] !== undefined) {
      return !!this.state.manual[id];
    }
    return !!this.state.status[id];
  },

  done: function (id) {
    if (this.doneRaw(id)) {
      return true;
    }
    var group = this.state.groupOf && this.state.groupOf[id];
    if (!group) {
      return false;
    }
    for (var i = 0; i < group.length; i++) {
      if (group[i] !== id && this.doneRaw(group[i])) {
        return true;
      }
    }
    return false;
  },

  /** 同组成就只算一项 */
  unitStats: function (items) {
    var seen = {};
    var units = 0;
    var done = 0;
    var that = this;
    (items || []).forEach(function (item) {
      var group = that.state.groupOf && that.state.groupOf[item.id];
      var key = group ? 'g:' + group.join(',') : 'i:' + item.id;
      if (seen[key]) {
        return;
      }
      seen[key] = true;
      units++;
      var members = group || [item.id];
      for (var i = 0; i < members.length; i++) {
        if (that.doneRaw(members[i])) {
          done++;
          break;
        }
      }
    });
    return { units: units, done: done };
  },

  /** 米游社只给系列完成度：100% / 0% 的系列可安全推断，其余留给手动勾选 */
  applySeriesInference: function () {
    var that = this;
    var series = this.state.series || [];
    if (!series.length || !this.state.categories.length) {
      return 0;
    }
    var byName = {};
    var byId = {};
    series.forEach(function (item) {
      byName[item.name] = item;
      if (that.data.game === 'starrail' && item.seriesId) {
        byId[item.seriesId] = item;
      }
    });
    var changed = 0;
    this.state.categories.forEach(function (category) {
      var matched = byId[category.id] || byName[category.name];
      if (!matched) {
        return;
      }
      if (matched.max != null && !(matched.max > 0)) {
        return;
      }
      var allDone = matched.percentage >= 100;
      var allUndone = matched.percentage <= 0;
      if (!allDone && !allUndone) {
        return;
      }
      category.items.forEach(function (item) {
        if (that.state.status[item.id] !== undefined) {
          return;
        }
        if (that.done(item.id) === allDone) {
          return;
        }
        that.state.manual[item.id] = allDone;
        changed++;
      });
    });
    if (changed) {
      this.saveState();
    }
    return changed;
  },

  saveState: function () {
    var binding = miyou.currentBinding(this.data.game);
    miyou.saveAchievementState(this.data.game, binding ? binding.uid : '', this.state);
  },

  /** 按分类 / 筛选 / 搜索生成展示列表 */
  refreshView: function () {
    var that = this;
    var keyword = String(this.data.keyword || '').toLowerCase();
    var category = this.data.category;
    var filter = this.data.filter;
    var list = (this.state.all || []).filter(function (item) {
      if (category && item.categoryId !== category) {
        return false;
      }
      var done = that.done(item.id);
      if (filter === 'done' && !done) {
        return false;
      }
      if (filter === 'undone' && done) {
        return false;
      }
      if (filter === 'hidden' && !item.hidden) {
        return false;
      }
      if (keyword) {
        var text = (item.title + ' ' + item.description).toLowerCase();
        if (text.indexOf(keyword) < 0) {
          return false;
        }
      }
      return true;
    }).map(function (item) {
      return {
        id: item.id,
        title: item.title,
        description: item.description,
        version: item.version,
        hidden: item.hidden,
        primos: achievementPrimos(item),
        group: !!(that.state.groupOf && that.state.groupOf[item.id]),
        done: that.done(item.id)
      };
    });
    var stats = this.unitStats(this.state.all);
    var syncedAt = this.state.syncedAt || 0;
    this.setData({
      items: list,
      unitCount: stats.units,
      doneCount: stats.done,
      officialCount: this.state.officialCount != null ? this.state.officialCount : -1,
      series: (this.state.series || []).slice(0, 30).map(function (item) {
        return {
          name: item.name,
          percent: Math.round(item.percentage),
          text: item.percentage >= 100 ? '已完成' : '进度 ' + Math.round(item.percentage) + '%'
            + (item.max ? '（' + item.finishNum + ' / ' + item.max + '）' : '')
        };
      }),
      synced: !!syncedAt,
      lastSync: syncedAt ? new Date(syncedAt).toLocaleString() : ''
    });
  },

  onCategory: function (event) {
    this.setData({ category: event.currentTarget.dataset.id });
    this.refreshView();
  },

  onFilter: function (event) {
    this.setData({ filter: event.currentTarget.dataset.key });
    this.refreshView();
  },

  onKeyword: function (event) {
    this.setData({ keyword: event.detail.value });
    this.refreshView();
  },

  onToggle: function (event) {
    var id = event.currentTarget.dataset.id;
    if (!id) {
      return;
    }
    this.state.manual[id] = !this.done(id);
    this.saveState();
    this.refreshView();
  },

  onSync: function () {
    var that = this;
    if (!this.data.bound) {
      wx.showModal({
        title: '还没有绑定米游社',
        content: '先到「账号」页扫码登录并绑定 UID，再回来同步成就。',
        showCancel: false
      });
      return;
    }
    if (this.data.syncing) {
      return;
    }
    this.setData({ syncing: true });
    miyou.achievements(this.data.game).then(function (state) {
      // 分类 / 展平列表属于图鉴，不随同步结果覆盖
      that.state.manual = state.manual;
      that.state.status = state.status;
      that.state.series = state.series;
      that.state.groups = state.groups;
      that.state.groupOf = state.groupOf;
      that.state.officialCount = state.officialCount;
      that.state.syncedAt = state.syncedAt;
      if (that.data.game === 'starrail') {
        that.applySeriesNames();
        that.setData({
          categoryTabs: that.state.categories.map(function (category) {
            return { id: category.id, name: category.name, count: category.items.length };
          })
        });
      }
      var inferred = that.applySeriesInference();
      that.setData({ syncing: false });
      that.refreshView();
      var statusCount = Object.keys(state.status || {}).length;
      wx.showToast({
        title: '同步完成：逐条状态 ' + statusCount + ' 条'
          + (inferred ? '，自动勾选 ' + inferred + ' 条' : ''),
        icon: 'none'
      });
    }, function (err) {
      that.setData({ syncing: false });
      wx.showModal({
        title: '成就同步失败',
        content: (err && err.message) || '请稍后重试',
        showCancel: false
      });
    });
  },

  onRefreshCatalog: function () {
    this.load(true);
    wx.showToast({ title: '正在刷新图鉴', icon: 'none' });
  },

  onBack: function () {
    wx.navigateBack({
      fail: function () {
        wx.switchTab({ url: '/pages/account/index' });
      }
    });
  },

  noop: function () {
  }
});
