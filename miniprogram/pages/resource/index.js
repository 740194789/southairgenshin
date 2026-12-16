var app = getApp();
var store = require('../../utils/store');
var gameLib = require('../../utils/game');
var avatars = require('../../utils/avatars');
var ai = require('../../utils/ai');
var file = require('../../utils/file');

var CHAR_NAMES = Object.keys(avatars.genshin || {}).filter(function (name) {
  return name !== '旅行者';
}).sort(function (a, b) {
  return a.localeCompare(b, 'zh-Hans-CN');
});

/* 角色 1→90 每级所需经验（下标 = 当前等级，共 89 项） */
var CHARACTER_EXP = [
  1000, 1325, 1700, 2150, 2625, 3150, 3725, 4350, 5000, 5700,
  6450, 7225, 8050, 8925, 9825, 10750, 11725, 12725, 13775, 14875,
  16800, 18000, 19250, 20550, 21875, 23250, 24650, 26100, 27575, 29100,
  30650, 32250, 33875, 35550, 37250, 38975, 40750, 42575, 44425, 46300,
  50625, 52700, 54775, 56900, 59075, 61275, 63525, 65800, 68125, 70475,
  76500, 79050, 81650, 84275, 86950, 89650, 92400, 95175, 98000, 100875,
  108950, 112050, 115175, 118325, 121525, 124775, 128075, 131400, 134775, 138175,
  148700, 152375, 156075, 159825, 163600, 167425, 171300, 175225, 179175, 183175,
  216225, 243025, 273100, 306800, 344600, 386950, 434425, 487625, 547200
];

/* 五星圣遗物 +0 强化到 +20 所需经验 */
var FIVE_STAR_ARTIFACT_EXP = 270475;

/* 经验书只计算到 90 级，90 级以上突破不消耗经验书 */
var CHAR_MAX_LEVEL = 90;

/** 当前等级 → 目标等级：所需经验书经验（仅 1–90 级） */
function levelPlan(fromLevel, toLevel) {
  var start = Math.max(1, Math.min(CHAR_MAX_LEVEL, toInt(fromLevel)));
  var end = Math.max(start, Math.min(CHAR_MAX_LEVEL, toInt(toLevel)));
  var exp = 0;
  for (var lv = start; lv < end; lv += 1) {
    exp += CHARACTER_EXP[lv - 1];
  }
  return { from: start, to: end, exp: exp };
}

/** 读取等级输入并校验：1–90，且目标等级不能低于当前等级 */
function readCharLevels(fromText, toText) {
  var from = toInt(fromText);
  var to = toInt(toText);
  var hasFrom = String(fromText === null || fromText === undefined ? '' : fromText).trim() !== '';
  var hasTo = String(toText === null || toText === undefined ? '' : toText).trim() !== '';
  var error = '';
  if (!hasFrom || !hasTo || from < 1 || to < 1) {
    error = '请输入 1–90 的等级';
  } else if (from > CHAR_MAX_LEVEL || to > CHAR_MAX_LEVEL) {
    error = '不可超过90级';
  } else if (to < from) {
    error = '目标等级不能比初始等级低';
  }
  return { from: from, to: to, error: error };
}

var CHAR_ITEM_EXP = { heroWit: 20000, adventurerExp: 5000, wandererAdvice: 1000 };
var ART_ITEM_EXP = { sanctifyingUnction: 2500, sanctifyingEssence: 10000 };

/* 背包扫描结果：本机缓存键、列表渲染上限与并入资源的分组 */
var BAG_KEY = 'sg_bag_scan_';
var BAG_RENDER_LIMIT = 200;
var BAG_MERGED_CATEGORIES = ['抽卡资源&摩拉', '狗粮经验'];
var BAG_RESOURCE_FIELDS = {
  '原石': 'primogems',
  '摩拉': 'mora',
  '纠缠之缘': 'intertwinedFates',
  '相遇之缘': 'acquaintedFates',
  '创世结晶': 'genesisCrystals',
  '祝圣油膏': 'sanctifyingUnction',
  '祝圣精华': 'sanctifyingEssence'
};

/**
 * 解析「背包扫描结果」文本（与电脑端同一格式）：
 *   【分类】已识别/总数 种
 *     物品名 ×数量        （×? 表示数量未识别）
 * 其余说明、统计、未识别明细一律忽略。
 */
function parseBagScan(text, sourceName) {
  var lines = String(text || '').split(/\r?\n/);
  var data = { at: '', source: sourceName || '', categories: [] };
  var current = null;
  lines.forEach(function (raw) {
    var line = raw.replace(/\s+$/, '');
    if (!line.trim()) {
      return;
    }
    var timeMatch = /^时间：\s*(.+?)(?:\s+耗时|$)/.exec(line);
    if (timeMatch) {
      data.at = timeMatch[1].trim();
      return;
    }
    var head = /^【([^】]+)】\s*(\d+)\s*\/\s*(\d+)\s*种/.exec(line);
    if (head) {
      current = {
        name: head[1].trim(),
        found: Number(head[2]),
        total: Number(head[3]),
        items: []
      };
      data.categories.push(current);
      return;
    }
    if (!current) {
      return;
    }
    // 物品行固定「两个空格 + 名称 + 空格 + ×数量」，更深缩进的是未识别明细
    if (!/^\s{2}\S/.test(line) || /^\s{4,}/.test(line)) {
      return;
    }
    var item = /^\s{2}(.+?)\s*×\s*(\d+|\?)\s*$/.exec(line);
    if (!item) {
      return;
    }
    current.items.push({
      name: item[1].trim(),
      count: item[2] === '?' ? null : Number(item[2])
    });
  });
  return data;
}

function bagKey(game) {
  return BAG_KEY + game;
}

function loadBagScan(game) {
  var data = wx.getStorageSync(bagKey(game));
  return data && typeof data === 'object' ? data : null;
}

function saveBagScan(game, data) {
  wx.setStorageSync(bagKey(game), data);
}

/* 地脉衍出·启示之花：每次消耗 20 树脂，掉落数量随世界等级变化 */
var EXP_FLOWER_REWARDS = {
  0: { hero: [0, 0], adv: [3, 4], wanderer: [7, 8] },
  1: { hero: [0, 0], adv: [5, 6], wanderer: [10, 12] },
  2: { hero: [0, 0], adv: [10, 11], wanderer: [0, 0] },
  3: { hero: [0, 0], adv: [13, 14], wanderer: [0, 0] },
  4: { hero: [2, 3], adv: [6, 7], wanderer: [0, 0] },
  5: { hero: [3, 4], adv: [6, 7], wanderer: [0, 0] },
  6: { hero: [4, 5], adv: [6, 7], wanderer: [0, 0] },
  7: { hero: [4, 5], adv: [6, 7], wanderer: [0, 0] },
  8: { hero: [4, 5], adv: [6, 7], wanderer: [0, 0] },
  9: { hero: [4, 5], adv: [6, 7], wanderer: [0, 0] }
};
var EXP_FLOWER_RESIN = 20;
var WL_LEVELS = ['世界等级 0', '世界等级 1', '世界等级 2', '世界等级 3', '世界等级 4',
  '世界等级 5', '世界等级 6', '世界等级 7', '世界等级 8', '世界等级 9'];

function expFlowerPerRun(level) {
  var row = EXP_FLOWER_REWARDS[toInt(level)] || EXP_FLOWER_REWARDS[8];
  var min = row.hero[0] * CHAR_ITEM_EXP.heroWit
    + row.adv[0] * CHAR_ITEM_EXP.adventurerExp
    + row.wanderer[0] * CHAR_ITEM_EXP.wandererAdvice;
  var max = row.hero[1] * CHAR_ITEM_EXP.heroWit
    + row.adv[1] * CHAR_ITEM_EXP.adventurerExp
    + row.wanderer[1] * CHAR_ITEM_EXP.wandererAdvice;
  var books = [];
  if (row.hero[1] > 0) {
    books.push(row.hero[0] + '–' + row.hero[1] + ' 大英雄的经验');
  }
  if (row.adv[1] > 0) {
    books.push(row.adv[0] + '–' + row.adv[1] + ' 冒险家的经验');
  }
  if (row.wanderer[1] > 0) {
    books.push(row.wanderer[0] + '–' + row.wanderer[1] + ' 流浪者的经验');
  }
  return { min: min, max: max, books: books.join(' + ') };
}

function expFlowerPlan(deficit, level) {
  var per = expFlowerPerRun(level);
  var need = Math.max(0, toInt(deficit));
  var minRuns = need > 0 ? Math.ceil(need / Math.max(1, per.max)) : 0;
  var maxRuns = need > 0 ? Math.ceil(need / Math.max(1, per.min)) : 0;
  return {
    per: per,
    need: need,
    minRuns: minRuns,
    maxRuns: maxRuns,
    resinMin: minRuns * EXP_FLOWER_RESIN,
    resinMax: maxRuns * EXP_FLOWER_RESIN
  };
}

function expFlowerRunsText(plan) {
  if (plan.need <= 0) {
    return '经验书已足够，不需要再打经验花';
  }
  if (plan.minRuns === plan.maxRuns) {
    return '还需打 ' + plan.minRuns + ' 次经验花（约 ' + store.fmt(plan.resinMin) + ' 树脂）';
  }
  return '还需打 ' + plan.minRuns + '–' + plan.maxRuns + ' 次经验花（约 '
    + store.fmt(plan.resinMin) + '–' + store.fmt(plan.resinMax) + ' 树脂）';
}

function toInt(value) {
  var number = parseInt(value, 10);
  return isNaN(number) ? 0 : number;
}

Page({
  data: {
    statusBarHeight: 20,
    game: 'genshin',
    g: gameLib.config('genshin'),
    resourceTab: 'overview',
    resourceTabs: [
      { key: 'overview', label: '资源' },
      { key: 'growth', label: '养成规划' },
      { key: 'bag', label: '背包库存' }
    ],
    res: {},
    editing: false,
    exp: {},
    charNames: CHAR_NAMES,
    selectedChar: '',
    pickerVisible: false,
    charPlanView: [],
    showStock: false,
    showExp: false,
    stockItems: [],
    charFrom: '1',
    charTo: '2',
    levelError: '',
    wlLevels: WL_LEVELS,
    wlIndex: 8,
    bagMeta: '',
    bagCats: [],
    bagCat: '',
    bagTotalCount: 0,
    bagKeyword: '',
    bagRows: [],
    bagCountText: '',
    bagPasteVisible: false,
    bagPasteText: '',
    aiVisible: false,
    aiText: '',
    aiError: '',
    aiCount: 0,
    form: {
      primogems: '',
      mora: '',
      intertwinedFates: '',
      acquaintedFates: '',
      genesisCrystals: '',
      dailyPrimogems: '',
      heroWit: '',
      adventurerExp: '',
      wandererAdvice: '',
      sanctifyingUnction: '',
      sanctifyingEssence: ''
    }
  },

  onLoad: function () {
    var info = wx.getSystemInfoSync();
    this._charPlan = [];
    var savedWl = wx.getStorageSync('sg_exp_flower_wl');
    var wlIndex = (savedWl === '' || savedWl === null || savedWl === undefined)
      ? 8
      : Math.max(0, Math.min(9, toInt(savedWl)));
    this.setData({
      statusBarHeight: info.statusBarHeight || 20,
      wlIndex: wlIndex
    });
  },

  onShow: function () {
    this.load(app.globalData.game);
  },

  load: function (game) {
    var res = store.resourceVO(store.getResource(game));
    res.primogemsText = store.fmt(res.primogems);
    res.moraText = store.fmt(res.mora);
    res.intertwinedFatesText = store.fmt(res.intertwinedFates);
    res.acquaintedFatesText = store.fmt(res.acquaintedFates);
    res.genesisCrystalsText = store.fmt(res.genesisCrystals);
    res.pullsFromPrimogemsText = store.fmt(res.pullsFromPrimogems);
    res.primogemsRemainderText = store.fmt(res.primogemsRemainder);
    res.primogemsFromFatesText = store.fmt(res.primogemsFromFates);
    res.totalPullsText = store.fmt(res.totalPulls);
    res.totalPrimogemsText = store.fmt(res.totalPrimogems);
    res.dailyPrimogemsText = store.fmt(res.dailyPrimogems || 0);

    this.setData({
      game: game,
      g: gameLib.config(game),
      res: res,
      stockItems: [
        { label: '大英雄的经验', valueText: store.fmt(res.heroWit), note: '20,000 经验 / 本' },
        { label: '冒险家的经验', valueText: store.fmt(res.adventurerExp), note: '5,000 经验 / 本' },
        { label: '流浪者的经验', valueText: store.fmt(res.wandererAdvice), note: '1,000 经验 / 本' },
        { label: '祝圣油膏', valueText: store.fmt(res.sanctifyingUnction), note: '2,500 经验 / 个' },
        { label: '祝圣精华', valueText: store.fmt(res.sanctifyingEssence), note: '10,000 经验 / 个' }
      ]
    });
    this.applyExp();
    this.refreshBag(game);
  },

  /** 按当前资源数量与当前等级重新计算养成经验 */
  applyExp: function () {
    var res = this.data.res;
    if (this.data.game !== 'genshin') {
      this.setData({ exp: {} });
      return;
    }
    var charTotal = res.heroWit * CHAR_ITEM_EXP.heroWit
      + res.adventurerExp * CHAR_ITEM_EXP.adventurerExp
      + res.wandererAdvice * CHAR_ITEM_EXP.wandererAdvice;
    var artTotal = res.sanctifyingUnction * ART_ITEM_EXP.sanctifyingUnction
      + res.sanctifyingEssence * ART_ITEM_EXP.sanctifyingEssence;

    var plan = this._charPlan || [];
    var needed = 0;
    var planView = plan.map(function (row, index) {
      var step = levelPlan(row.from, row.to);
      needed += step.exp;
      return {
        name: row.name || ('角色 ' + (index + 1)),
        fromLevel: step.from,
        toLevel: step.to,
        expText: store.fmt(step.exp) + ' 经验'
      };
    });

    var levels = readCharLevels(this.data.charFrom, this.data.charTo);
    var preview = levelPlan(levels.from, levels.to);
    var available = Math.max(0, charTotal - needed);
    var artCount = Math.floor(artTotal / FIVE_STAR_ARTIFACT_EXP);
    var artRest = artTotal % FIVE_STAR_ARTIFACT_EXP;
    var wl = this.data.wlIndex || 0;
    var per = expFlowerPerRun(wl);
    var deficit = Math.max(0, needed - charTotal);
    var previewDeficit = Math.max(0, preview.exp - available);

    this.setData({
      charPlanView: planView,
      levelError: levels.error,
      exp: {
        charTotalText: store.fmt(charTotal),
        artTotalText: store.fmt(artTotal),
        flowerPerText: '每次 ' + per.books + ' ≈ ' + store.fmt(per.min) + '–'
          + store.fmt(per.max) + ' 经验 · 20 树脂',
        flowerPreviewText: levels.error
          ? ''
          : (preview.exp <= 0
            ? '当前等级已达到目标等级，不需要打经验花'
            : '当前选择：' + expFlowerRunsText(expFlowerPlan(previewDeficit, wl))),
        flowerSumText: planView.length
          ? '已保留 ' + planView.length + ' 个角色 · '
            + (deficit > 0
              ? '合计还差 ' + store.fmt(deficit) + ' 经验，' + expFlowerRunsText(expFlowerPlan(deficit, wl))
              : '经验书已足够（剩余 ' + store.fmt(charTotal - needed) + ' 经验）')
          : '',
        charPreviewText: levels.error
          ? ''
          : ('Lv ' + preview.from + ' → Lv ' + preview.to
            + ' · 需 ' + store.fmt(preview.exp) + ' 经验'
            + (preview.exp > available
              ? ' · 还差 ' + store.fmt(preview.exp - available)
              : ' · 可用 ' + store.fmt(available) + '，足够')),
        planNeedText: planView.length
          ? store.fmt(needed) + ' 经验 · 可用 ' + store.fmt(charTotal)
          : '',
        planDiffText: needed > charTotal
          ? '还差 ' + store.fmt(needed - charTotal)
          : '剩余 ' + store.fmt(charTotal - needed),
        artCount: store.fmt(artCount),
        artRestText: store.fmt(artRest),
        artNote: artRest > 0
          ? '距下一个还差 ' + store.fmt(FIVE_STAR_ARTIFACT_EXP - artRest) + ' 经验'
          : '刚好凑整'
      }
    });
  },

  toggleStock: function () {
    this.setData({ showStock: !this.data.showStock });
  },

  toggleExp: function () {
    this.setData({ showExp: !this.data.showExp });
  },

  /* ---------------- 资源 / 养成规划 / 背包库存 分组 ---------------- */

  onSelectResourceTab: function (event) {
    var tab = event.currentTarget.dataset.tab || 'overview';
    if (tab === this.data.resourceTab) {
      return;
    }
    this.setData({ resourceTab: tab });
    wx.pageScrollTo({ scrollTop: 0, duration: 0 });
  },

  /** 读取本机背包扫描结果，按分类 / 关键词筛出要展示的物品 */
  refreshBag: function (game) {
    var data = loadBagScan(game);
    var cat = this.data.bagCat || '';
    var keyword = (this.data.bagKeyword || '').trim().toLowerCase();
    var cats = [];
    var total = 0;
    var rows = [];
    var visibleCount = 0;
    if (data) {
      (data.categories || []).forEach(function (category) {
        if (BAG_MERGED_CATEGORIES.indexOf(category.name) >= 0) {
          return;
        }
        cats.push({ name: category.name, count: category.items.length });
        total += category.items.length;
      });
      var matched = [];
      (data.categories || []).forEach(function (category) {
        if (BAG_MERGED_CATEGORIES.indexOf(category.name) >= 0) {
          return;
        }
        if (cat && category.name !== cat) {
          return;
        }
        category.items.forEach(function (item) {
          if (keyword && item.name.toLowerCase().indexOf(keyword) < 0) {
            return;
          }
          matched.push({
            name: item.name,
            category: category.name,
            countText: item.count === null ? '×?' : '×' + store.fmt(item.count)
          });
        });
      });
      visibleCount = matched.length;
      rows = matched.slice(0, BAG_RENDER_LIMIT);
    }
    this.setData({
      bagCats: cats,
      bagTotalCount: total,
      bagRows: rows,
      bagCountText: data
        ? '显示 ' + Math.min(visibleCount, BAG_RENDER_LIMIT) + ' / ' + visibleCount + ' 项'
        : '',
      bagMeta: data
        ? '导入时间 ' + (data.at || '未记录') + ' · ' + cats.length + ' 个分类 · '
          + store.fmt(total) + ' 种物品' + (data.source ? ' · ' + data.source : '')
        : ''
    });
  },

  onBagCat: function (event) {
    this.setData({ bagCat: event.currentTarget.dataset.cat || '' });
    this.refreshBag(this.data.game);
  },

  onBagSearch: function (event) {
    this.setData({ bagKeyword: event.detail.value || '' });
    this.refreshBag(this.data.game);
  },

  toggleBagPaste: function () {
    this.setData({ bagPasteVisible: !this.data.bagPasteVisible });
  },

  onBagPasteInput: function (event) {
    this.setData({ bagPasteText: event.detail.value || '' });
  },

  importBagPaste: function () {
    this.importBagText(this.data.bagPasteText, '粘贴内容');
  },

  onImportBagFile: function () {
    var that = this;
    file.chooseFile(['txt']).then(function (picked) {
      that.importBagText(picked.content, picked.name);
    }).catch(function (err) {
      if (err && err.message === '未选择文件') {
        return;
      }
      wx.showToast({ title: (err && err.message) || '读取失败', icon: 'none' });
    });
  },

  /** 导入一段扫描文本（聊天文件或粘贴），成功后自动把货币 / 狗粮并入资源 */
  importBagText: function (text, source) {
    var parsed = parseBagScan(text, source);
    var total = 0;
    parsed.categories.forEach(function (category) {
      total += category.items.length;
    });
    if (!total) {
      wx.showToast({ title: '没有解析到物品，请确认是背包扫描结果', icon: 'none' });
      return;
    }
    saveBagScan(this.data.game, parsed);
    this.setData({ bagCat: '', bagKeyword: '', bagPasteText: '', bagPasteVisible: false });
    this.refreshBag(this.data.game);
    var hits = this.applyBagToResource();
    wx.showModal({
      title: '已导入背包扫描结果',
      content: '共 ' + parsed.categories.length + ' 个分类、' + store.fmt(total) + ' 种物品。'
        + (hits.length
          ? '已写入资源页：' + hits.join(' · ') + '。'
          : '未在扫描结果里找到可写入的货币。'),
      showCancel: false
    });
  },

  /** 把「抽卡资源&摩拉」「狗粮经验」里的数值写回资源页 */
  applyBagToResource: function () {
    var data = loadBagScan(this.data.game);
    if (!data) {
      return [];
    }
    var patch = {};
    var hits = [];
    (data.categories || []).forEach(function (category) {
      category.items.forEach(function (item) {
        var field = BAG_RESOURCE_FIELDS[item.name];
        if (field && item.count !== null) {
          patch[field] = item.count;
          hits.push(item.name + ' ' + store.fmt(item.count));
        }
      });
    });
    if (hits.length) {
      store.updateResource(this.data.game, patch);
      this.load(this.data.game);
    }
    return hits;
  },

  clearBag: function () {
    var that = this;
    wx.showModal({
      title: '清空背包导入',
      content: '只清除本机保存的扫描结果，不会修改账号资源。确定清空吗？',
      confirmColor: '#d9534f',
      success: function (modal) {
        if (!modal.confirm) {
          return;
        }
        wx.removeStorageSync(bagKey(that.data.game));
        that.setData({ bagCat: '', bagKeyword: '', bagPasteText: '', bagPasteVisible: false });
        that.refreshBag(that.data.game);
        wx.showToast({ title: '已清空', icon: 'none' });
      }
    });
  },

  onOpenPicker: function () {
    this.setData({ pickerVisible: true });
  },

  onClosePicker: function () {
    this.setData({ pickerVisible: false });
  },

  onPickChar: function (event) {
    this.setData({
      selectedChar: event.detail.name || '',
      pickerVisible: false
    });
  },

  onCharFromInput: function (event) {
    this.setData({ charFrom: event.detail.value });
    this.applyExp();
  },

  onCharToInput: function (event) {
    this.setData({ charTo: event.detail.value });
    this.applyExp();
  },

  onWlChange: function (event) {
    var index = Math.max(0, Math.min(9, Number(event.detail.value) || 0));
    wx.setStorageSync('sg_exp_flower_wl', index);
    this.setData({ wlIndex: index });
    this.applyExp();
  },

  onAddChar: function () {
    var levels = readCharLevels(this.data.charFrom, this.data.charTo);
    if (levels.error) {
      wx.showToast({ title: levels.error, icon: 'none' });
      return;
    }
    this._charPlan = this._charPlan || [];
    this._charPlan.push({
      name: this.data.selectedChar,
      from: levels.from,
      to: levels.to
    });
    this.setData({
      selectedChar: '',
      charFrom: '1',
      charTo: '2'
    });
    this.applyExp();
  },

  onRemoveChar: function (event) {
    var index = Number(event.currentTarget.dataset.index);
    if (this._charPlan && index >= 0) {
      this._charPlan.splice(index, 1);
    }
    this.applyExp();
  },

  onSwitchGame: function (event) {
    var game = event.detail.game;
    app.setGame(game);
    this.setData({ editing: false });
    this.load(game);
  },

  openEdit: function () {
    var resource = store.getResource(this.data.game);
    this.setData({
      editing: true,
      form: {
        primogems: String(resource.primogems),
        mora: String(resource.mora),
        intertwinedFates: String(resource.intertwinedFates),
        acquaintedFates: String(resource.acquaintedFates),
        genesisCrystals: String(resource.genesisCrystals || 0),
        dailyPrimogems: String(resource.dailyPrimogems || 0),
        heroWit: String(resource.heroWit || 0),
        adventurerExp: String(resource.adventurerExp || 0),
        wandererAdvice: String(resource.wandererAdvice || 0),
        sanctifyingUnction: String(resource.sanctifyingUnction || 0),
        sanctifyingEssence: String(resource.sanctifyingEssence || 0)
      }
    });
  },

  closeEdit: function () {
    this.setData({ editing: false });
  },

  noop: function () {
  },

  onInput: function (event) {
    var key = event.currentTarget.dataset.key;
    var patch = {};
    patch['form.' + key] = event.detail.value;
    this.setData(patch);
  },

  saveEdit: function () {
    var form = this.data.form;
    store.updateResource(this.data.game, {
      primogems: form.primogems,
      mora: form.mora,
      intertwinedFates: form.intertwinedFates,
      acquaintedFates: form.acquaintedFates,
      genesisCrystals: form.genesisCrystals,
      dailyPrimogems: form.dailyPrimogems,
      heroWit: form.heroWit,
      adventurerExp: form.adventurerExp,
      wandererAdvice: form.wandererAdvice,
      sanctifyingUnction: form.sanctifyingUnction,
      sanctifyingEssence: form.sanctifyingEssence
    });
    this.setData({ editing: false });
    this.load(this.data.game);
    wx.showToast({ title: '已保存', icon: 'success' });
  },

  /* ---------------- AI 自然语言录入（离线解析） ---------------- */

  openAiEntry: function () {
    this.setData({ aiVisible: true, aiText: '', aiError: '', aiCount: 0 });
  },

  closeAiEntry: function () {
    this.setData({ aiVisible: false, aiError: '', aiCount: 0 });
  },

  onAiInput: function (event) {
    this.setData({ aiText: event.detail.value, aiError: '', aiCount: 0 });
  },

  applyAiEntry: function () {
    var batch = ai.parseLines(this.data.aiText, this.data.game);
    if (!batch.lines.length) {
      this.setData({ aiError: '先输入一句话', aiCount: 0 });
      return;
    }
    if (batch.failures.length) {
      this.setData({
        aiError: '第 ' + batch.failures.join('、') + ' 行没解析出来，例如「原石9195」「摩拉22219696」',
        aiCount: 0
      });
      return;
    }
    if (batch.type !== 'resource') {
      this.setData({
        aiError: batch.type === 'wish'
          ? '抽卡记录请到「抽卡记录」页用 AI 录入'
          : '收藏补充请到「收藏图鉴」页用 AI 录入',
        aiCount: 0
      });
      return;
    }
    var resource = store.getResource(this.data.game);
    var form = {
      primogems: String(resource.primogems),
      mora: String(resource.mora),
      intertwinedFates: String(resource.intertwinedFates),
      acquaintedFates: String(resource.acquaintedFates),
      genesisCrystals: String(resource.genesisCrystals || 0),
      dailyPrimogems: String(resource.dailyPrimogems || 0),
      heroWit: String(resource.heroWit || 0),
      adventurerExp: String(resource.adventurerExp || 0),
      wandererAdvice: String(resource.wandererAdvice || 0),
      sanctifyingUnction: String(resource.sanctifyingUnction || 0),
      sanctifyingEssence: String(resource.sanctifyingEssence || 0)
    };
    Object.keys(batch.resources).forEach(function (key) {
      if (form[key] !== undefined) {
        form[key] = String(batch.resources[key]);
      }
    });
    this.setData({
      aiVisible: false,
      aiError: '',
      aiCount: 0,
      editing: true,
      form: form
    });
    wx.showToast({ title: '已解析 ' + batch.lines.length + ' 行', icon: 'none' });
  }
});
