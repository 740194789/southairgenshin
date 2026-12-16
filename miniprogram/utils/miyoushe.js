/* 米游社：云函数调用封装 + 本机绑定 / 缓存 / 成就分组 */

var avatars = require('./avatars');
var weaponIcons = require('./weaponIcons');
var gameLib = require('./game');

var CLOUD_NAME = 'miyoushe';
var NOTE_TTL = 60 * 1000;
var ACH_TTL = 5 * 60 * 1000;
var CHAR_TTL = 5 * 60 * 1000;

/* ---------------- 云函数调用 ---------------- */

function available() {
  return !!(wx.cloud && wx.cloud.callFunction);
}

function call(action, payload) {
  return new Promise(function (resolve, reject) {
    if (!available()) {
      reject(new Error('未开通微信云开发，请先在开发者工具开通并部署 miyoushe 云函数'));
      return;
    }
    var data = { action: action };
    Object.keys(payload || {}).forEach(function (key) {
      data[key] = payload[key];
    });
    wx.cloud.callFunction({
      name: CLOUD_NAME,
      data: data,
      success: function (res) {
        var result = res && res.result;
        if (!result) {
          reject(new Error('云函数没有返回内容'));
          return;
        }
        if (result.ok === false) {
          reject(new Error(result.error || '米游社操作失败'));
          return;
        }
        resolve(result);
      },
      fail: function (err) {
        reject(new Error('云函数调用失败：' + ((err && err.errMsg) || '请检查是否已部署 miyoushe')));
      }
    });
  });
}

/* ---------------- 本机绑定（多 UID） ---------------- */

function bindingKey(game) {
  return 'sg_miyoushe_' + game;
}

function emptyStore() {
  return { currentUid: '', uids: [] };
}

function getStore(game) {
  try {
    var raw = wx.getStorageSync(bindingKey(game));
    if (!raw || typeof raw !== 'object') {
      return emptyStore();
    }
    return {
      currentUid: raw.currentUid || '',
      uids: Array.isArray(raw.uids) ? raw.uids : []
    };
  } catch (e) {
    return emptyStore();
  }
}

function saveStore(game, data) {
  try {
    wx.setStorageSync(bindingKey(game), data);
  } catch (e) {
    // 存储失败时保持当前会话可用
  }
}

function listBindings(game) {
  return getStore(game).uids;
}

function findBinding(game, uid) {
  var target = uid || getStore(game).currentUid;
  return getStore(game).uids.filter(function (item) {
    return item.uid === target;
  })[0] || null;
}

/** 当前 UID 的绑定；没有 currentUid 时取第一个 */
function currentBinding(game) {
  var data = getStore(game);
  if (!data.uids.length) {
    return null;
  }
  return data.uids.filter(function (item) {
    return item.uid === data.currentUid;
  })[0] || data.uids[0];
}

function saveBinding(game, binding) {
  var data = getStore(game);
  var saved = {
    uid: binding.uid,
    server: binding.server || '',
    account: binding.account || '',
    cookie: binding.cookie || '',
    autoSign: binding.autoSign !== false,
    lastCheckInDate: binding.lastCheckInDate || '',
    lastCheckInMessage: binding.lastCheckInMessage || '',
    lastCheckInAt: binding.lastCheckInAt || 0
  };
  data.uids = data.uids.filter(function (item) {
    return item.uid !== saved.uid;
  });
  data.uids.push(saved);
  data.currentUid = saved.uid;
  saveStore(game, data);
  return saved;
}

function removeBinding(game, uid) {
  var data = getStore(game);
  data.uids = data.uids.filter(function (item) {
    return item.uid !== uid;
  });
  if (data.currentUid === uid) {
    data.currentUid = data.uids.length ? data.uids[0].uid : '';
  }
  saveStore(game, data);
}

function setCurrentUid(game, uid) {
  var data = getStore(game);
  if (!data.uids.some(function (item) {
    return item.uid === uid;
  })) {
    return;
  }
  data.currentUid = uid;
  saveStore(game, data);
}

function patchBinding(game, uid, patch) {
  var data = getStore(game);
  data.uids = data.uids.map(function (item) {
    if (item.uid !== uid) {
      return item;
    }
    var next = {};
    Object.keys(item).forEach(function (key) {
      next[key] = item[key];
    });
    Object.keys(patch || {}).forEach(function (key) {
      next[key] = patch[key];
    });
    return next;
  });
  saveStore(game, data);
}

function serverOf(game, uid) {
  var first = String(uid || '').charAt(0);
  if (game === 'starrail') {
    if (first === '1' || first === '2') {
      return 'prod_gf_cn';
    }
    if (first === '5') {
      return 'prod_qd_cn';
    }
    return '';
  }
  if (first >= '1' && first <= '4') {
    return 'cn_gf01';
  }
  if (first === '5') {
    return 'cn_qd01';
  }
  return '';
}

function today() {
  var now = new Date();
  var month = now.getMonth() + 1;
  var day = now.getDate();
  return now.getFullYear() + '-' + (month < 10 ? '0' + month : month)
    + '-' + (day < 10 ? '0' + day : day);
}

function maskAccount(account) {
  var text = String(account || '');
  if (!text) {
    return '';
  }
  if (text.length <= 4) {
    return '****';
  }
  return text.substring(0, 2) + '****' + text.substring(text.length - 2);
}

/* ---------------- 扫码登录 ---------------- */

function qrCreate() {
  return call('qrCreate');
}

function qrStatus(ticket) {
  return call('qrStatus', { ticket: ticket });
}

/* ---------------- 绑定 / 便笺 / 签到 ---------------- */

function bind(game, uid, cookie) {
  var clean = String(cookie || '').trim();
  if (!/^\d{9,10}$/.test(String(uid || ''))) {
    return Promise.reject(new Error('请填写 9–10 位游戏 UID'));
  }
  return call('bind', { game: game, uid: uid, cookie: clean }).then(function (result) {
    return saveBinding(game, {
      uid: result.uid || uid,
      server: result.server || serverOf(game, uid),
      account: result.account || '',
      cookie: clean,
      autoSign: true
    });
  });
}

function note(game, force) {
  var binding = currentBinding(game);
  if (!binding) {
    return Promise.reject(new Error('还没有绑定米游社账号'));
  }
  var cache = getCache('note', game, binding.uid, NOTE_TTL, force);
  if (cache) {
    return Promise.resolve(cache);
  }
  return call('note', { game: game, uid: binding.uid, cookie: binding.cookie }).then(function (result) {
    setCache('note', game, binding.uid, result);
    return result;
  });
}

function checkIn(game) {
  var binding = currentBinding(game);
  if (!binding) {
    return Promise.reject(new Error('还没有绑定米游社账号'));
  }
  return call('checkIn', { game: game, uid: binding.uid, cookie: binding.cookie }).then(function (result) {
    if (result.checkedIn) {
      patchBinding(game, binding.uid, {
        lastCheckInDate: today(),
        lastCheckInMessage: result.message || '签到成功',
        lastCheckInAt: Date.now()
      });
    }
    clearCache('note', game, binding.uid);
    return result;
  });
}

function autoSignDue(game) {
  var binding = currentBinding(game);
  if (!binding || !binding.autoSign || binding.lastCheckInDate === today()) {
    return null;
  }
  return binding;
}

/* ---------------- 简易缓存 ---------------- */

function cacheKey(kind, game, uid) {
  return 'sg_mycache_' + kind + '_' + game + '_' + uid;
}

function getCache(kind, game, uid, ttl, force) {
  if (force) {
    return null;
  }
  try {
    var raw = wx.getStorageSync(cacheKey(kind, game, uid));
    if (raw && raw.at && Date.now() - raw.at < ttl) {
      return raw.data;
    }
  } catch (e) {
    return null;
  }
  return null;
}

function setCache(kind, game, uid, data) {
  try {
    wx.setStorageSync(cacheKey(kind, game, uid), { at: Date.now(), data: data });
  } catch (e) {
    // 缓存失败不影响使用
  }
}

function clearCache(kind, game, uid) {
  try {
    wx.removeStorageSync(cacheKey(kind, game, uid));
  } catch (e) {
    // 忽略
  }
}

/* ---------------- 成就 ---------------- */

/**
 * 米游社返回层级不固定（逐条、按系列嵌套、或 {id: 状态}），
 * 统一递归找出带 id 的条目，得到 {id: 是否完成}。
 */
function extractStatus(data) {
  var map = {};
  if (!data) {
    return map;
  }
  walk(data, 0);
  return map;

  function isTruthyStatus(status) {
    return status === true || status === 2 || status === 'FINISHED'
      || status === 'finished' || status === 'Finish' || status === 'SUCCESS'
      || status === 'Achieved';
  }

  function readItem(item) {
    if (!item || typeof item !== 'object') {
      return;
    }
    var id = item.id || item.achievement_id || item.achievementId;
    if (!id) {
      return;
    }
    var percentage = Number(item.percentage);
    var finishNum = Number(item.finish_num);
    var done = item.finished === true
      || item.is_finished === true
      || item.done === true
      || item.achieved === true
      || item.is_finish === true
      || (isFinite(percentage) && percentage >= 100)
      || (isFinite(finishNum) && finishNum > 0 && !isFinite(percentage))
      || isTruthyStatus(item.status);
    map[String(id)] = done;
  }

  function walk(node, depth) {
    if (!node || depth > 4) {
      return;
    }
    if (Array.isArray(node)) {
      node.forEach(function (item) {
        walk(item, depth + 1);
      });
      return;
    }
    if (typeof node !== 'object') {
      return;
    }
    readItem(node);
    Object.keys(node).forEach(function (key) {
      var value = node[key];
      if (value && typeof value === 'object') {
        walk(value, depth + 1);
      } else if (/^\d+$/.test(key) && typeof value === 'boolean') {
        map[key] = value;
      } else if (/^\d+$/.test(key) && typeof value === 'number') {
        map[key] = value === 1 || value === 2;
      }
    });
  }
}

/** 成就系列进度（原神给 percentage / finish_num，星铁给 cur / max） */
function extractSeries(data) {
  var list = data && (data.achievement_series_list
    || data.list || data.achievement_list || data.achievements || data.items);
  if (!Array.isArray(list)) {
    return [];
  }
  return list.filter(function (item) {
    return item && typeof item === 'object'
      && (item.name || item.percentage !== undefined || item.max !== undefined);
  }).map(function (item) {
    var cur = Number(item.cur);
    var max = Number(item.max);
    var percentage = Number(item.percentage);
    if (!isFinite(percentage) && isFinite(cur) && isFinite(max) && max > 0) {
      percentage = cur * 100 / max;
    }
    var finishNum = Number(item.finish_num);
    if (!isFinite(finishNum) && isFinite(cur)) {
      finishNum = cur;
    }
    return {
      id: String(item.id || ''),
      seriesId: item.series_id != null ? String(item.series_id) : '',
      name: item.name || item.title || '未命名系列',
      percentage: isFinite(percentage) ? percentage : 0,
      max: item.max != null && isFinite(max) ? max : null,
      finishNum: isFinite(finishNum) ? finishNum : 0
    };
  });
}

function officialCount(data) {
  var stats = (data && data.stats) || {};
  var candidates = [stats.achievement_number, stats.achievement_num, stats.achievement_count];
  for (var i = 0; i < candidates.length; i++) {
    var value = Number(candidates[i]);
    if (isFinite(value) && value >= 0) {
      return value;
    }
  }
  return null;
}

/** 星铁互斥成就分组：parent + sub_achievements 属于同一组 */
function extractGroups(data) {
  var groups = [];
  var list = (data && data.achievement_list) || [];
  list.forEach(function (item) {
    if (!item || item.id == null) {
      return;
    }
    var subs = Array.isArray(item.sub_achievements) ? item.sub_achievements : [];
    if (!subs.length) {
      return;
    }
    var ids = [String(item.id)];
    subs.forEach(function (sub) {
      if (sub && sub.id != null && ids.indexOf(String(sub.id)) < 0) {
        ids.push(String(sub.id));
      }
    });
    groups.push(ids);
  });
  return groups;
}

function groupKey(game) {
  return 'sg_ach_groups_' + game;
}

function manualKey(game, uid) {
  return 'sg_ach_manual_' + game + '_' + uid;
}

function statusKey(game, uid) {
  return 'sg_ach_status_' + game + '_' + uid;
}

function seriesKey(game, uid) {
  return 'sg_ach_series_' + game + '_' + uid;
}

function readJson(key, fallback) {
  try {
    var raw = wx.getStorageSync(key);
    return raw && typeof raw === 'object' ? raw : fallback;
  } catch (e) {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    wx.setStorageSync(key, value);
  } catch (e) {
    // 忽略
  }
}

function loadGroups(game) {
  var groups = readJson(groupKey(game), []);
  return Array.isArray(groups) ? groups.filter(function (ids) {
    return Array.isArray(ids) && ids.length > 1;
  }) : [];
}

function saveGroups(game, groups) {
  writeJson(groupKey(game), groups || []);
}

/** 用并查集合并可能重叠的互斥分组，保证传递性；返回 {id: 同组 id 列表} */
function buildGroupIndex(groups) {
  var parent = {};
  function find(id) {
    if (parent[id] === undefined) {
      parent[id] = id;
    }
    while (parent[id] !== id) {
      parent[id] = parent[parent[id]];
      id = parent[id];
    }
    return id;
  }
  (groups || []).forEach(function (ids) {
    for (var i = 1; i < ids.length; i++) {
      var a = find(ids[0]);
      var b = find(ids[i]);
      if (a !== b) {
        parent[b] = a;
      }
    }
  });
  var components = {};
  Object.keys(parent).forEach(function (id) {
    var root = find(id);
    if (!components[root]) {
      components[root] = [];
    }
    components[root].push(id);
  });
  var index = {};
  Object.keys(components).forEach(function (root) {
    var ids = components[root];
    if (ids.length < 2) {
      return;
    }
    ids.forEach(function (id) {
      index[id] = ids;
    });
  });
  return index;
}

function mergeGroups(game, incoming) {
  if (!incoming || !incoming.length) {
    return loadGroups(game);
  }
  var seen = {};
  var merged = [];
  loadGroups(game).concat(incoming).forEach(function (ids) {
    var key = ids.slice().sort().join(',');
    if (seen[key]) {
      return;
    }
    seen[key] = true;
    merged.push(ids);
  });
  saveGroups(game, merged);
  return merged;
}

/** 读取某 UID 的成就同步状态与手动勾选 */
function achievementState(game, uid) {
  var manual = readJson(manualKey(game, uid), {});
  var status = readJson(statusKey(game, uid), {});
  var series = readJson(seriesKey(game, uid), []);
  var groups = loadGroups(game);
  return {
    manual: manual,
    status: status,
    series: Array.isArray(series) ? series : [],
    groups: groups,
    groupOf: buildGroupIndex(groups)
  };
}

function saveAchievementState(game, uid, state) {
  writeJson(manualKey(game, uid), state.manual || {});
  writeJson(statusKey(game, uid), state.status || {});
  writeJson(seriesKey(game, uid), state.series || []);
}

function achievements(game, force) {
  var binding = currentBinding(game);
  if (!binding) {
    return Promise.reject(new Error('还没有绑定米游社账号'));
  }
  return call('achievements', { game: game, uid: binding.uid, cookie: binding.cookie })
    .then(function (result) {
      var state = achievementState(game, binding.uid);
      state.status = extractStatus(result.data);
      state.series = extractSeries(result.data);
      state.groups = mergeGroups(game, result.groups || extractGroups(result.data));
      state.groupOf = buildGroupIndex(state.groups);
      state.officialCount = officialCount(result.data) != null
        ? officialCount(result.data)
        : officialCount({ stats: result.stats });
      state.syncedAt = Date.now();
      saveAchievementState(game, binding.uid, state);
      return state;
    });
}

/* ---------------- 角色 ---------------- */

function characters(game, force) {
  var binding = currentBinding(game);
  if (!binding) {
    return Promise.reject(new Error('还没有绑定米游社账号'));
  }
  var cache = getCache('characters', game, binding.uid, CHAR_TTL, force);
  if (cache) {
    return Promise.resolve(cache);
  }
  return call('characters', { game: game, uid: binding.uid, cookie: binding.cookie })
    .then(function (result) {
      setCache('characters', game, binding.uid, result);
      return result;
    });
}

function characterDetail(game, avatarId, force) {
  var binding = currentBinding('genshin');
  if (!binding) {
    return Promise.reject(new Error('还没有绑定原神米游社账号'));
  }
  var cache = getCache('char' + avatarId, 'genshin', binding.uid, CHAR_TTL, force);
  if (cache) {
    return Promise.resolve(cache);
  }
  return call('characterDetail', {
    uid: binding.uid, avatarId: avatarId
  }).then(function (result) {
    setCache('char' + avatarId, 'genshin', binding.uid, result);
    return result;
  });
}

/* ---------------- 收藏图鉴同步 ---------------- */

function syncedKey(game) {
  return 'sg_synced_' + game;
}

function getSynced(game) {
  return readJson(syncedKey(game), { characters4: {}, characters5: {}, weapons5: {} });
}

function saveSynced(game, data) {
  writeJson(syncedKey(game), data);
}

/**
 * 从米游社同步收藏图鉴：角色按命座、已装备五星武器 / 光锥按精炼写入
 * sg_synced_<game>，并清掉同名的重复手动补充。
 */
function syncCollection(game) {
  return characters(game, true).then(function (result) {
    var list = (result && result.list) || [];
    if (!list.length) {
      throw new Error('米游社没有返回角色数据');
    }
    var synced = getSynced(game);
    synced.characters4 = synced.characters4 || {};
    synced.characters5 = synced.characters5 || {};
    synced.weapons5 = synced.weapons5 || {};
    var manual = readJson('sg_owned_' + game, { characters4: {}, characters5: {}, weapons5: {} });
    var manualChanged = false;
    var fourStars = gameLib.FOUR_STAR_CHARACTERS[game] || [];
    var avatarMap = avatars[game] || {};
    var weaponMap = weaponIcons[game] || {};
    var charCount = 0;
    var weaponCount = 0;

    list.forEach(function (info) {
      if (!info || !info.name) {
        return;
      }
      var rarity = Number(info.rarity) || 0;
      var four = rarity ? rarity === 4 : fourStars.indexOf(info.name) >= 0;
      var section = four ? 'characters4' : 'characters5';
      var constellation = Math.max(0, Math.min(6, Number(info.constellation) || 0));
      synced[section][info.name] = constellation;
      if (manual[section] && manual[section][info.name] !== undefined) {
        delete manual[section][info.name];
        manualChanged = true;
      }
      charCount++;

      var weapon = info.weapon;
      if (weapon && weapon.name
        && (Number(weapon.rarity) === 5 || weaponMap[weapon.name])) {
        var affix = Math.max(1, Math.min(5, Number(weapon.affix) || 1));
        synced.weapons5[weapon.name] = affix;
        if (manual.weapons5 && manual.weapons5[weapon.name] !== undefined) {
          delete manual.weapons5[weapon.name];
          manualChanged = true;
        }
        weaponCount++;
      }
    });
    if (manualChanged) {
      writeJson('sg_owned_' + game, manual);
    }
    saveSynced(game, synced);
    return {
      characters: charCount,
      weapons: weaponCount,
      syncedAt: Date.now()
    };
  });
}

function removeSynced(game, section, name) {
  var synced = getSynced(game);
  if (synced[section]) {
    delete synced[section][name];
    saveSynced(game, synced);
  }
}

/* ---------------- 图鉴代理 / OCR ---------------- */

function yatta(path) {
  return call('yatta', { path: path }).then(function (result) {
    return result.data;
  });
}

function starrailCatalog() {
  return call('starrailCatalog').then(function (result) {
    return result.data;
  });
}

function ocr(imageBase64) {
  return call('ocr', { image: imageBase64 });
}

module.exports = {
  available: available,
  call: call,
  listBindings: listBindings,
  currentBinding: currentBinding,
  findBinding: findBinding,
  saveBinding: saveBinding,
  removeBinding: removeBinding,
  setCurrentUid: setCurrentUid,
  patchBinding: patchBinding,
  serverOf: serverOf,
  maskAccount: maskAccount,
  today: today,
  qrCreate: qrCreate,
  qrStatus: qrStatus,
  bind: bind,
  note: note,
  checkIn: checkIn,
  autoSignDue: autoSignDue,
  achievements: achievements,
  achievementState: achievementState,
  saveAchievementState: saveAchievementState,
  extractStatus: extractStatus,
  extractSeries: extractSeries,
  extractGroups: extractGroups,
  officialCount: officialCount,
  buildGroupIndex: buildGroupIndex,
  loadGroups: loadGroups,
  mergeGroups: mergeGroups,
  characters: characters,
  characterDetail: characterDetail,
  getSynced: getSynced,
  syncCollection: syncCollection,
  removeSynced: removeSynced,
  yatta: yatta,
  starrailCatalog: starrailCatalog,
  ocr: ocr,
  clearCache: clearCache
};
