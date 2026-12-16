var miyou = require('../../utils/miyoushe');
var avatars = require('../../utils/avatars');

var PROP_LABELS = {
  FIGHT_PROP_BASE_ATTACK: '基础攻击力',
  FIGHT_PROP_HP: '生命值',
  FIGHT_PROP_ATTACK: '攻击力',
  FIGHT_PROP_DEFENSE: '防御力',
  FIGHT_PROP_HP_PERCENT: '生命值%',
  FIGHT_PROP_ATTACK_PERCENT: '攻击力%',
  FIGHT_PROP_DEFENSE_PERCENT: '防御力%',
  FIGHT_PROP_CRITICAL: '暴击率',
  FIGHT_PROP_CRITICAL_HURT: '暴击伤害',
  FIGHT_PROP_CHARGE_EFFICIENCY: '元素充能效率',
  FIGHT_PROP_ELEMENT_MASTERY: '元素精通',
  FIGHT_PROP_FIRE_ADD_HURT: '火元素伤害加成',
  FIGHT_PROP_WATER_ADD_HURT: '水元素伤害加成',
  FIGHT_PROP_WIND_ADD_HURT: '风元素伤害加成',
  FIGHT_PROP_ICE_ADD_HURT: '冰元素伤害加成',
  FIGHT_PROP_ROCK_ADD_HURT: '岩元素伤害加成',
  FIGHT_PROP_GRASS_ADD_HURT: '草元素伤害加成',
  FIGHT_PROP_ELEC_ADD_HURT: '雷元素伤害加成',
  FIGHT_PROP_PHYSICAL_ADD_HURT: '物理伤害加成'
};

var PERCENT_PROPS = {
  FIGHT_PROP_HP_PERCENT: 1,
  FIGHT_PROP_ATTACK_PERCENT: 1,
  FIGHT_PROP_DEFENSE_PERCENT: 1,
  FIGHT_PROP_CRITICAL: 1,
  FIGHT_PROP_CRITICAL_HURT: 1,
  FIGHT_PROP_CHARGE_EFFICIENCY: 1,
  FIGHT_PROP_FIRE_ADD_HURT: 1,
  FIGHT_PROP_WATER_ADD_HURT: 1,
  FIGHT_PROP_WIND_ADD_HURT: 1,
  FIGHT_PROP_ICE_ADD_HURT: 1,
  FIGHT_PROP_ROCK_ADD_HURT: 1,
  FIGHT_PROP_GRASS_ADD_HURT: 1,
  FIGHT_PROP_ELEC_ADD_HURT: 1,
  FIGHT_PROP_PHYSICAL_ADD_HURT: 1
};

var PROP_KEYS_BY_ID = {
  '4': 'FIGHT_PROP_BASE_ATTACK',
  '2': 'FIGHT_PROP_HP',
  '2000': 'FIGHT_PROP_HP',
  '3': 'FIGHT_PROP_HP_PERCENT',
  '5': 'FIGHT_PROP_ATTACK',
  '2001': 'FIGHT_PROP_ATTACK',
  '6': 'FIGHT_PROP_ATTACK_PERCENT',
  '8': 'FIGHT_PROP_DEFENSE',
  '2002': 'FIGHT_PROP_DEFENSE',
  '9': 'FIGHT_PROP_DEFENSE_PERCENT',
  '20': 'FIGHT_PROP_CRITICAL',
  '22': 'FIGHT_PROP_CRITICAL_HURT',
  '23': 'FIGHT_PROP_CHARGE_EFFICIENCY',
  '26': 'FIGHT_PROP_HEAL_ADD',
  '28': 'FIGHT_PROP_ELEMENT_MASTERY',
  '30': 'FIGHT_PROP_PHYSICAL_ADD_HURT',
  '40': 'FIGHT_PROP_FIRE_ADD_HURT',
  '41': 'FIGHT_PROP_ELEC_ADD_HURT',
  '42': 'FIGHT_PROP_WATER_ADD_HURT',
  '43': 'FIGHT_PROP_GRASS_ADD_HURT',
  '44': 'FIGHT_PROP_WIND_ADD_HURT',
  '45': 'FIGHT_PROP_ROCK_ADD_HURT',
  '46': 'FIGHT_PROP_ICE_ADD_HURT'
};

var SLOTS = { 1: '生之花', 2: '死之羽', 3: '时之沙', 4: '空之杯', 5: '理之冠' };

function propKey(type) {
  if (type === undefined || type === null || type === '') {
    return '';
  }
  return PROP_KEYS_BY_ID[String(type)] || String(type);
}

function propRaw(item) {
  if (!item) {
    return '';
  }
  if (item.final !== undefined && item.final !== null) {
    return item.final;
  }
  if (item.final_value !== undefined && item.final_value !== null) {
    return item.final_value;
  }
  return item.value === undefined || item.value === null ? '' : item.value;
}

function valueOf(type, value) {
  var key = propKey(type);
  var text = String(value === undefined || value === null ? '' : value).trim();
  var num = parseFloat(text);
  if (isNaN(num)) {
    return 0;
  }
  if (PERCENT_PROPS[key]) {
    return text.indexOf('%') >= 0 ? num / 100 : num;
  }
  return num;
}

function propText(type, value) {
  var key = propKey(type);
  if (PERCENT_PROPS[key]) {
    return (valueOf(key, value) * 100).toFixed(1) + '%';
  }
  return String(Math.round(valueOf(key, value)));
}

function propLabel(type) {
  var key = propKey(type);
  return PROP_LABELS[key] || key || '属性';
}

function fmt(value) {
  return String(Math.round(Number(value) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function propMap(detail) {
  var map = {};
  ['element_properties', 'extra_properties', 'base_properties', 'selected_properties']
    .forEach(function (name) {
      var list = detail[name];
      if (!Array.isArray(list)) {
        return;
      }
      list.forEach(function (item) {
        if (!item) {
          return;
        }
        var key = propKey(item.property_type);
        if (key) {
          map[key] = valueOf(key, propRaw(item));
        }
      });
    });
  return map;
}

function elementalBonus(props) {
  var best = 0;
  Object.keys(props).forEach(function (key) {
    if (key.indexOf('_ADD_HURT') >= 0 && key !== 'FIGHT_PROP_PHYSICAL_ADD_HURT') {
      best = Math.max(best, props[key] * 100);
    }
  });
  return best > 0 ? best.toFixed(1) + '%' : '—';
}

/** 圣遗物评分：双爆为主，按词条组加权（与电脑端口径接近，仅供参考） */
function artifactScore(art, mode) {
  var subs = art.sub_property_list || [];
  var weights = {
    FIGHT_PROP_CRITICAL: 2,
    FIGHT_PROP_CRITICAL_HURT: 1,
    FIGHT_PROP_ATTACK_PERCENT: mode === 'atk' ? 1.33 : 0.5,
    FIGHT_PROP_HP_PERCENT: mode === 'hp' ? 1.33 : 0.5,
    FIGHT_PROP_DEFENSE_PERCENT: mode === 'def' ? 1.33 : 0.5,
    FIGHT_PROP_ELEMENT_MASTERY: mode === 'em' ? 1 : 0.33,
    FIGHT_PROP_CHARGE_EFFICIENCY: 0.5
  };
  var total = 0;
  subs.forEach(function (sub) {
    var key = propKey(sub.property_type);
    var weight = weights[key];
    if (!weight) {
      return;
    }
    var value = valueOf(key, propRaw(sub));
    if (PERCENT_PROPS[key]) {
      // 双爆 / 充能按百分比数值（如 7.8）计分，百分比主属性同理
      total += value * 100 * weight;
    } else if (key === 'FIGHT_PROP_ELEMENT_MASTERY') {
      total += value * weight;
    }
  });
  return Math.round(total * 10) / 10;
}

Page({
  data: {
    loading: true,
    error: '',
    bound: false,
    list: [],
    picked: null,
    detailLoading: false,
    detail: null,
    scoreMode: 'atk',
    scoreModeLabel: '攻击'
  },

  onLoad: function () {
    this.load();
  },

  load: function (force) {
    var that = this;
    var binding = miyou.currentBinding('genshin');
    if (!binding) {
      this.setData({ loading: false, bound: false });
      return;
    }
    this.setData({ loading: true, bound: true, error: '' });
    miyou.characters('genshin', !!force).then(function (result) {
      var iconMap = avatars.genshin || {};
      var list = (result.list || []).slice().sort(function (a, b) {
        if (a.rarity !== b.rarity) {
          return b.rarity - a.rarity;
        }
        return b.level - a.level;
      }).map(function (item) {
        return {
          id: item.id,
          name: item.name,
          initial: item.name.charAt(0),
          rarity: item.rarity,
          level: item.level,
          constellation: item.constellation,
          icon: iconMap[item.name] || '',
          weapon: item.weapon ? item.weapon.name + ' R' + item.weapon.affix : '未装备武器'
        };
      });
      that.setData({ loading: false, list: list });
    }, function (err) {
      that.setData({ loading: false, error: (err && err.message) || '角色列表读取失败' });
    });
  },

  onPick: function (event) {
    var id = Number(event.currentTarget.dataset.id) || 0;
    var picked = this.data.list.filter(function (item) {
      return item.id === id;
    })[0] || null;
    if (!picked) {
      return;
    }
    this.setData({ picked: picked, detailLoading: true, detail: null });
    this.loadDetail(id);
  },

  loadDetail: function (avatarId, force) {
    var that = this;
    miyou.characterDetail('genshin', avatarId, !!force).then(function (data) {
      var info = (data.list && data.list[0]) || data;
      var props = propMap(info);
      var weapon = info.weapon || {};
      var artifacts = info.relics || info.reliquary_list || [];
      var state = { detail: that.buildDetail(info, props, weapon, artifacts) };
      state.detailLoading = false;
      that.setData(state);
    }, function (err) {
      that.setData({ detailLoading: false });
      wx.showToast({ title: (err && err.message) || '角色详情读取失败', icon: 'none' });
    });
  },

  buildDetail: function (info, props, weapon, artifacts) {
    var mode = this.data.scoreMode;
    var stats = [
      { label: '生命值', value: fmt(props.FIGHT_PROP_HP) },
      { label: '攻击力', value: fmt(props.FIGHT_PROP_ATTACK) },
      { label: '防御力', value: fmt(props.FIGHT_PROP_DEFENSE) },
      { label: '暴击率', value: ((props.FIGHT_PROP_CRITICAL || 0) * 100).toFixed(1) + '%' },
      { label: '暴击伤害', value: ((props.FIGHT_PROP_CRITICAL_HURT || 0) * 100).toFixed(1) + '%' },
      { label: '元素充能', value: ((props.FIGHT_PROP_CHARGE_EFFICIENCY || 0) * 100).toFixed(1) + '%' },
      { label: '元素精通', value: fmt(props.FIGHT_PROP_ELEMENT_MASTERY) },
      { label: '元素伤害', value: elementalBonus(props) }
    ];
    var weaponView = null;
    if (weapon && weapon.name) {
      var main = weapon.main_property || {};
      var sub = weapon.sub_property || {};
      weaponView = {
        name: weapon.name,
        rarity: weapon.rarity || 0,
        level: weapon.level || 0,
        affix: weapon.affix_level || 1,
        stats: [
          propLabel(main.property_type) + ' ' + propText(main.property_type, propRaw(main)),
          sub.property_type
            ? propLabel(sub.property_type) + ' ' + propText(sub.property_type, propRaw(sub))
            : ''
        ].filter(function (text) {
          return !!text;
        })
      };
    }
    var total = 0;
    var artifactViews = artifacts.map(function (art) {
      var main = art.main_property || {};
      var score = artifactScore(art, mode);
      total += score;
      return {
        name: art.name || '圣遗物',
        set: (art.set && art.set.name) || '',
        slot: SLOTS[art.pos] || '',
        level: art.level || 0,
        main: propLabel(main.property_type) + ' ' + propText(main.property_type, propRaw(main)),
        subs: (art.sub_property_list || []).map(function (sub) {
          return propLabel(sub.property_type) + ' ' + propText(sub.property_type, propRaw(sub));
        }),
        score: score.toFixed(1)
      };
    });
    var skills = (info.skills || []).map(function (skill) {
      return {
        name: skill.name || '技能',
        level: skill.level || 0
      };
    });
    return {
      name: (info.base && info.base.name) || '',
      level: (info.base && info.base.level) || 0,
      constellation: (info.base && info.base.actived_constellation_num) || 0,
      fetter: (info.base && info.base.fetter) || 0,
      stats: stats,
      weapon: weaponView,
      artifacts: artifactViews,
      artifactTotal: total.toFixed(1),
      skills: skills
    };
  },

  onScoreMode: function (event) {
    var mode = event.currentTarget.dataset.mode;
    var labels = { atk: '攻击', hp: '生命', def: '防御', em: '精通' };
    this.setData({ scoreMode: mode, scoreModeLabel: labels[mode] || '攻击' });
    if (this.data.picked) {
      this.setData({ detailLoading: true });
      this.loadDetail(this.data.picked.id);
    }
  },

  onRefresh: function () {
    this.load(true);
    if (this.data.picked) {
      this.setData({ detailLoading: true });
      this.loadDetail(this.data.picked.id, true);
    }
  },

  closeDetail: function () {
    this.setData({ picked: null, detail: null });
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
