var store = require('../../utils/store');
var gameLib = require('../../utils/game');
var avatars = require('../../utils/avatars');
var weaponIcons = require('../../utils/weaponIcons');
var miyou = require('../../utils/miyoushe');

var BAG_KEY = 'sg_bag_scan_genshin';

/** 从 OCR 文本里提取「名称 + 时间」的抽卡记录 */
function parseWishes(lines) {
  var rows = [];
  var previous = '';
  (lines || []).forEach(function (line) {
    var match = /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(line);
    if (!match) {
      if (line && line.length <= 20) {
        previous = line;
      }
      return;
    }
    var name = line.replace(match[0], '').replace(/[|·:：\s]+/g, ' ').trim();
    if (!name) {
      name = previous;
    }
    if (!name) {
      return;
    }
    var month = match[2].length < 2 ? '0' + match[2] : match[2];
    var day = match[3].length < 2 ? '0' + match[3] : match[3];
    var hour = match[4].length < 2 ? '0' + match[4] : match[4];
    var minute = match[5];
    var second = match[6] || '00';
    rows.push({
      itemName: name,
      wishTime: match[1] + '-' + month + '-' + day + ' ' + hour + ':' + minute + ':' + second
    });
    previous = '';
  });
  return rows;
}

/** 从 OCR 文本里提取「名称 ×数量」的物品行 */
function parseItems(lines) {
  var rows = [];
  (lines || []).forEach(function (line) {
    if (/\d{1,2}:\d{2}/.test(line)) {
      return;
    }
    var match = /^(.{1,30}?)\s*[×xX*]\s*(\d+)$/.exec(line.trim());
    if (!match) {
      return;
    }
    rows.push({ name: match[1].trim(), count: Number(match[2]) });
  });
  return rows;
}

function guess(game, name) {
  var avatarMap = avatars[game] || {};
  var weaponMap = weaponIcons[game] || {};
  var fourStars = gameLib.FOUR_STAR_CHARACTERS[game] || [];
  var g = gameLib.config(game);
  if (avatarMap[name]) {
    return {
      itemType: g.itemTypes[0],
      rarity: fourStars.indexOf(name) >= 0 ? 4 : 5
    };
  }
  if (weaponMap[name]) {
    return { itemType: g.itemTypes[1], rarity: 5 };
  }
  return { itemType: g.itemTypes[1], rarity: 4 };
}

Page({
  data: {
    game: 'genshin',
    gameLabel: '原神',
    mode: 'wishes',
    recognizing: false,
    imagePath: '',
    lines: [],
    text: '',
    wishRows: [],
    itemRows: [],
    pools: [],
    pool: '角色活动',
    importing: false,
    error: ''
  },

  onLoad: function () {
    this.syncGame();
  },

  onShow: function () {
    this.syncGame();
  },

  syncGame: function () {
    var game = getApp().globalData.game;
    var g = gameLib.config(game);
    var pools = g.pools.filter(function (pool) {
      return pool !== '集录祈愿';
    });
    this.setData({
      game: game,
      gameLabel: g.switchLabel,
      pools: pools,
      pool: pools.indexOf(this.data.pool) >= 0 ? this.data.pool : pools[0]
    });
  },

  onMode: function (event) {
    this.setData({ mode: event.currentTarget.dataset.mode });
  },

  onPool: function (event) {
    this.setData({ pool: event.currentTarget.dataset.pool });
  },

  pickImage: function () {
    var that = this;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: function (res) {
        var file = res.tempFiles && res.tempFiles[0];
        if (!file) {
          return;
        }
        that.recognize(file.tempFilePath);
      }
    });
  },

  /** 压缩后读 base64，交给云函数调腾讯云 OCR */
  recognize: function (filePath) {
    var that = this;
    that.setData({
      recognizing: true,
      error: '',
      lines: [],
      text: '',
      wishRows: [],
      itemRows: [],
      imagePath: filePath
    });
    wx.compressImage({
      src: filePath,
      quality: 55,
      success: function (res) {
        that.sendImage(res.tempFilePath || filePath);
      },
      fail: function () {
        that.sendImage(filePath);
      }
    });
  },

  sendImage: function (filePath) {
    var that = this;
    wx.getFileSystemManager().readFile({
      filePath: filePath,
      encoding: 'base64',
      success: function (res) {
        miyou.ocr(res.data).then(function (result) {
          var lines = result.lines || [];
          that.setData({
            recognizing: false,
            lines: lines,
            text: result.text || '',
            wishRows: parseWishes(lines),
            itemRows: parseItems(lines)
          });
        }, function (err) {
          that.setData({
            recognizing: false,
            error: (err && err.message) || '识别失败'
          });
        });
      },
      fail: function (err) {
        that.setData({
          recognizing: false,
          error: '读取图片失败：' + ((err && err.errMsg) || '')
        });
      }
    });
  },

  /** 把识别出的抽卡行导入当前游戏（星级 / 类型按名称推断） */
  importWishes: function () {
    var that = this;
    var game = this.data.game;
    var rows = this.data.wishRows;
    if (!rows.length) {
      wx.showToast({ title: '没有可导入的记录', icon: 'none' });
      return;
    }
    wx.showModal({
      title: '导入抽卡记录',
      content: '将 ' + rows.length + ' 条识别结果导入「' + this.data.pool + '」，星级与类型按名称推断。',
      success: function (res) {
        if (!res.confirm) {
          return;
        }
        that.setData({ importing: true });
        var records = rows.map(function (row) {
          var info = guess(game, row.itemName);
          return {
            itemName: row.itemName,
            wishTime: row.wishTime,
            rarity: info.rarity,
            itemType: info.itemType,
            pool: that.data.pool,
            isUp: false,
            pityCount: 1
          };
        });
        store.addWishes(game, records);
        that.setData({ importing: false });
        wx.showToast({ title: '已导入 ' + records.length + ' 条', icon: 'none' });
      }
    });
  },

  /** 把识别出的物品数量追加到背包库存（仅原神） */
  importItems: function () {
    var rows = this.data.itemRows;
    if (this.data.game !== 'genshin') {
      wx.showToast({ title: '背包库存仅原神', icon: 'none' });
      return;
    }
    if (!rows.length) {
      wx.showToast({ title: '没有识别到物品数量', icon: 'none' });
      return;
    }
    var data;
    try {
      data = wx.getStorageSync(BAG_KEY) || { at: '', source: '截图识图', categories: [] };
    } catch (e) {
      data = { at: '', source: '截图识图', categories: [] };
    }
    data.categories = data.categories || [];
    var category = data.categories.filter(function (item) {
      return item.name === '截图识图';
    })[0];
    if (!category) {
      category = { name: '截图识图', found: 0, total: 0, items: [] };
      data.categories.push(category);
    }
    rows.forEach(function (row) {
      var existing = category.items.filter(function (item) {
        return item.name === row.name;
      })[0];
      if (existing) {
        existing.count = (Number(existing.count) || 0) + row.count;
      } else {
        category.items.push({ name: row.name, count: row.count });
      }
    });
    category.found = category.items.length;
    category.total = category.items.length;
    data.at = new Date().toLocaleString();
    wx.setStorageSync(BAG_KEY, data);
    wx.showToast({ title: '已写入背包库存 ' + rows.length + ' 项', icon: 'none' });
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
