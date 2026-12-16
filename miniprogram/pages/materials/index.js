var miyou = require('../../utils/miyoushe');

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

var WEAPON_EXP = { 5: 9064450, 4: 6291600, 3: 3996450, 2: 1998725, 1: 999625 };

function toInt(value, fallback) {
  var num = Math.round(Number(value));
  return isFinite(num) ? num : fallback;
}

function fmt(value) {
  return String(Math.round(Number(value) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function mergeCostItems(target, source) {
  Object.keys(source || {}).forEach(function (id) {
    target[id] = (target[id] || 0) + (Number(source[id]) || 0);
  });
}

function sumPromoteCost(promote, from, to) {
  var result = { items: {}, coin: 0 };
  (promote || []).forEach(function (item) {
    var max = Number(item.unlockMaxLevel) || 0;
    if (max <= from || max > to) {
      return;
    }
    result.coin += Number(item.coinCost) || 0;
    mergeCostItems(result.items, item.costItems);
  });
  return result;
}

function sumTalentCost(talents, target) {
  var result = { items: {}, coin: 0 };
  Object.keys(talents || {}).forEach(function (key) {
    var promote = talents[key] && talents[key].promote;
    Object.keys(promote || {}).forEach(function (level) {
      var value = Number(level);
      var data = promote[level];
      if (value < 2 || value > target || !data || !data.costItems) {
        return;
      }
      result.coin += Number(data.coinCost) || 0;
      mergeCostItems(result.items, data.costItems);
    });
  });
  return result;
}

function levelExp(from, to) {
  var start = Math.max(1, Math.min(90, toInt(from, 1)));
  var end = Math.max(start, Math.min(90, toInt(to, 90)));
  var exp = 0;
  for (var lv = start; lv < end; lv += 1) {
    exp += CHARACTER_EXP[lv - 1];
  }
  return exp;
}

function weaponExp(rank, from, to) {
  var total = WEAPON_EXP[Number(rank)] || WEAPON_EXP[3];
  if (to <= from) {
    return 0;
  }
  return Math.round(total * (to - from) / 89);
}

function readCache(key) {
  try {
    var raw = wx.getStorageSync(key);
    return raw && raw.items ? raw : null;
  } catch (e) {
    return null;
  }
}

function writeCache(key, items) {
  try {
    wx.setStorageSync(key, { at: Date.now(), items: items });
  } catch (e) {
    // 忽略
  }
}

/** 背包扫描结果按物品名汇总，用于扣除已有材料 */
function bagOwned() {
  var owned = {};
  try {
    var bag = wx.getStorageSync('sg_bag_scan_genshin');
    (bag && bag.categories ? bag.categories : []).forEach(function (category) {
      (category.items || []).forEach(function (item) {
        if (!item.name || item.count == null) {
          return;
        }
        owned[item.name] = (owned[item.name] || 0) + Number(item.count);
      });
    });
  } catch (e) {
    return {};
  }
  return owned;
}

Page({
  data: {
    loadingList: true,
    listError: '',
    avatarName: '',
    weaponName: '',
    avatarNames: [],
    weaponNames: [],
    pickerVisible: false,
    pickerKind: 'avatar',
    pickerNames: [],
    from: '1',
    to: '90',
    talentTo: '10',
    wFrom: '1',
    wTo: '90',
    computing: false,
    result: null,
    bagHint: false
  },

  onLoad: function () {
    this.setData({ bagHint: !!Object.keys(bagOwned()).length });
    this.loadList('avatar');
  },

  loadList: function (kind) {
    var that = this;
    var key = 'sg_yatta_' + kind;
    var cached = readCache(key);
    if (cached && Date.now() - cached.at < 24 * 60 * 60 * 1000) {
      this.applyList(kind, cached.items);
      return;
    }
    miyou.yatta('/api/v2/chs/' + kind).then(function (root) {
      var items = [];
      Object.keys((root && root.data && root.data.items) || {}).forEach(function (id) {
        var item = root.data.items[id] || {};
        if (item.name) {
          items.push({ id: Number(id), name: item.name, rank: Number(item.rank) || 0 });
        }
      });
      items.sort(function (a, b) {
        return a.name.localeCompare(b.name, 'zh-Hans-CN');
      });
      writeCache(key, items);
      that.applyList(kind, items);
    }, function (err) {
      that.setData({ loadingList: false, listError: (err && err.message) || '图鉴加载失败' });
    });
  },

  applyList: function (kind, items) {
    if (kind === 'avatar') {
      this._avatars = items;
      this.setData({
        loadingList: false,
        listError: '',
        avatarNames: items.map(function (item) {
          return item.name;
        })
      });
      return;
    }
    this._weapons = items;
    this.setData({
      weaponNames: items.filter(function (item) {
        return item.rank >= 4;
      }).map(function (item) {
        return item.name;
      })
    });
  },

  openAvatarPicker: function () {
    this.setData({
      pickerVisible: true,
      pickerKind: 'avatar',
      pickerNames: this.data.avatarNames
    });
  },

  openWeaponPicker: function () {
    var that = this;
    if (!this.data.weaponNames.length) {
      this.loadList('weapon');
      this.setData({ pickerVisible: true, pickerKind: 'weapon', pickerNames: [] });
      miyou.yatta('/api/v2/chs/weapon').then(function (root) {
        var items = [];
        Object.keys((root && root.data && root.data.items) || {}).forEach(function (id) {
          var item = root.data.items[id] || {};
          if (item.name) {
            items.push({ id: Number(id), name: item.name, rank: Number(item.rank) || 0 });
          }
        });
        writeCache('sg_yatta_weapon', items);
        that.applyList('weapon', items);
        that.setData({ pickerNames: that.data.weaponNames });
      }, function (err) {
        wx.showToast({ title: (err && err.message) || '武器图鉴加载失败', icon: 'none' });
      });
      return;
    }
    this.setData({
      pickerVisible: true,
      pickerKind: 'weapon',
      pickerNames: this.data.weaponNames
    });
  },

  onPick: function (event) {
    var detail = event.detail || {};
    var name = detail.name || '';
    var list = this.data.pickerKind === 'avatar' ? this._avatars : this._weapons;
    var found = (list || []).filter(function (item) {
      return item.name === name;
    })[0];
    if (!found) {
      return;
    }
    if (this.data.pickerKind === 'avatar') {
      this.avatar = found;
      this.setData({ avatarName: found.name, pickerVisible: false });
    } else {
      this.weapon = found;
      this.setData({ weaponName: found.name, pickerVisible: false });
    }
  },

  closePicker: function () {
    this.setData({ pickerVisible: false });
  },

  clearWeapon: function () {
    this.weapon = null;
    this.setData({ weaponName: '' });
  },

  onInput: function (event) {
    var key = event.currentTarget.dataset.key;
    var patch = {};
    patch[key] = event.detail.value;
    this.setData(patch);
  },

  compute: function () {
    var that = this;
    if (!this.avatar) {
      wx.showToast({ title: '请先选择角色', icon: 'none' });
      return;
    }
    var from = Math.max(1, Math.min(90, toInt(this.data.from, 1)));
    var to = Math.max(from, Math.min(90, toInt(this.data.to, 90)));
    var talentTo = Math.max(1, Math.min(10, toInt(this.data.talentTo, 10)));
    var wFrom = Math.max(1, Math.min(90, toInt(this.data.wFrom, 1)));
    var wTo = Math.max(wFrom, Math.min(90, toInt(this.data.wTo, 90)));

    this.setData({ computing: true });
    var avatarReq = miyou.yatta('/api/v2/chs/avatar/' + this.avatar.id);
    var weaponReq = this.weapon
      ? miyou.yatta('/api/v2/chs/weapon/' + this.weapon.id)
      : Promise.resolve(null);
    Promise.all([avatarReq, weaponReq]).then(function (results) {
      var avatar = (results[0] && results[0].data) || {};
      var weapon = results[1] && results[1].data;
      var charExp = levelExp(from, to);
      var charPromote = sumPromoteCost(avatar.upgrade && avatar.upgrade.promote, from, to);
      var charMora = charPromote.coin + Math.round(charExp * 0.2);
      var talent = sumTalentCost(avatar.talent, talentTo);
      var wExp = 0;
      var weaponPromote = { items: {}, coin: 0 };
      if (weapon) {
        wExp = weaponExp(weapon.rank, wFrom, wTo);
        weaponPromote = sumPromoteCost(weapon.upgrade && weapon.upgrade.promote, wFrom, wTo);
      }
      var weaponMora = weaponPromote.coin + Math.round(wExp * 0.125);
      var names = {};
      Object.keys(avatar.items || {}).forEach(function (id) {
        names[id] = avatar.items[id];
      });
      Object.keys((weapon && weapon.items) || {}).forEach(function (id) {
        names[id] = weapon.items[id];
      });
      var owned = bagOwned();
      var ownedById = {};
      Object.keys(names).forEach(function (id) {
        var name = (names[id] && names[id].name) || '';
        if (name && owned[name] !== undefined) {
          ownedById[id] = owned[name];
        }
      });

      var totals = {};
      mergeCostItems(totals, charPromote.items);
      mergeCostItems(totals, talent.items);
      mergeCostItems(totals, weaponPromote.items);

      var resin = 0;
      var boss = remainingOf(charPromote.items, ownedById, /^113/);
      var books = remainingOf(talent.items, ownedById, /^1043/);
      var weekly = remainingOf(talent.items, ownedById, /^113/);
      var weaponMats = remainingOf(weaponPromote.items, ownedById, /^114/);
      var expLeft = charExp + wExp;
      if (boss > 0) {
        resin += Math.ceil(boss / 1.5) * 40;
      }
      if (books > 0) {
        resin += Math.ceil(books / 2.2) * 20;
      }
      if (weekly > 0) {
        resin += Math.ceil(weekly / 1.5) * 30;
      }
      if (weaponMats > 0) {
        resin += Math.ceil(weaponMats / 2.2) * 20;
      }
      if (expLeft > 0) {
        resin += Math.ceil(expLeft / 110000) * 20;
      }

      that.setData({
        computing: false,
        result: {
          from: from,
          to: to,
          talentTo: talentTo,
          wFrom: wFrom,
          wTo: wTo,
          mora: fmt(charMora + talent.coin + weaponMora),
          charExp: fmt(charExp),
          weaponExp: fmt(wExp),
          resin: fmt(resin),
          days: resin > 0 ? String(Math.ceil(resin / 180)) : '—',
          sections: [
            {
              title: '角色突破 · Lv ' + from + ' → ' + to,
              extra: '突破摩拉 ' + fmt(charPromote.coin),
              rows: materialRows(charPromote.items, names, ownedById)
            },
            {
              title: '天赋 · ' + (talentTo > 1 ? '1 → ' + talentTo : '不计算'),
              extra: talentTo > 1 ? '天赋摩拉 ' + fmt(talent.coin) : '',
              rows: talentTo > 1 ? materialRows(talent.items, names, ownedById) : []
            },
            {
              title: weapon ? '武器突破 · Lv ' + wFrom + ' → ' + wTo : '武器（未选择）',
              extra: weapon ? '武器摩拉 ' + fmt(weaponMora) : '',
              rows: weapon ? materialRows(weaponPromote.items, names, ownedById) : []
            },
            {
              title: '材料合计',
              extra: '累计消耗（已扣除背包持有）',
              rows: materialRows(totals, names, ownedById)
            }
          ]
        }
      });
    }, function (err) {
      that.setData({ computing: false });
      wx.showToast({ title: (err && err.message) || '材料计算失败', icon: 'none' });
    });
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

function remainingOf(items, ownedById, pattern) {
  var total = 0;
  Object.keys(items || {}).forEach(function (id) {
    if (id === '104319' || !pattern.test(id)) {
      return;
    }
    total += Math.max(0, (Number(items[id]) || 0) - (Number(ownedById[id]) || 0));
  });
  return total;
}

function materialRows(items, names, ownedById) {
  return Object.keys(items || {}).map(function (id) {
    var info = names[id] || {};
    return {
      id: id,
      name: info.name || ('材料 ' + id),
      rank: Number(info.rank) || 0,
      count: Number(items[id]) || 0,
      owned: Number(ownedById[id]) || 0,
      left: Math.max(0, (Number(items[id]) || 0) - (Number(ownedById[id]) || 0))
    };
  }).filter(function (row) {
    return row.count > 0;
  }).sort(function (a, b) {
    if (a.rank !== b.rank) {
      return b.rank - a.rank;
    }
    return a.name.localeCompare(b.name, 'zh-Hans-CN');
  });
}
