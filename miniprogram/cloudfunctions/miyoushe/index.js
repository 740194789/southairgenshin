/**
 * 云函数 miyoushe
 *
 * 把电脑端（Spring Boot）的米游社能力搬到云端，供小程序直接调用：
 * 扫码登录、绑定校验、实时便笺、每日签到、成就、角色列表 / 详情、养成背包同步、
 * Yatta 图鉴代理、星铁成就图鉴代理、截图 OCR（腾讯云）。
 *
 * 设计约定：
 * 1. Cookie 由小程序本地保存、每次调用时传入；云函数不落库、不打印 Cookie。
 * 2. 所有签名（DS / passport / 腾讯云 TC3）都在这里完成，小程序端只传业务参数。
 * 3. 外部请求全部在云函数里发出，小程序不需要配置 request 合法域名。
 */

var https = require('https');
var crypto = require('crypto');

var RECORD_BASE = 'https://api-takumi-record.mihoyo.com';
var SIGN_BASE = 'https://api-takumi.mihoyo.com';
var PASSPORT = 'https://passport-api.mihoyo.com';
var DEVICE_FP_URL = 'https://public-data-api.mihoyo.com/device-fp/api/getFp';
var YATTA_BASE = 'https://gi.yatta.moe';
var STARRAIL_ACH = 'https://fastly.jsdelivr.net/gh/Mar-7th/StarRailRes@master/index_min/cn/achievements.json';

/* ---------------- 常量（与电脑端 MihoyoApiClient / MihoyoProperties 一致） ---------------- */

var WEB_SALT = 'xV8v4Qu54lUKrEYFZkJhB8cuOh9Asafs';
var SIGN_SALT = '9nQiU3AV0rJSIBWgdynfoGMGKaklfbM7';
var APP_SALT = 't0qEgfub6cvueAPgR5m9aQWWVciEer7v';
var PASSPORT_SALT = 'JwYDpKvLj6MrMqqYU6jTKF17KNO2PXoS';
var APP_VERSION = '2.112.0';
var CLIENT_TYPE = '5';
var APP_CLIENT_TYPE = '2';
var MOBILE_APP_VERSION = '2.112.0';
var SIGN_APP_VERSION = '2.95.1';
var SIGN_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) miHoYoBBS/2.95.1';
var DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';
var MOBILE_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 12; Unspecified Device) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Version/4.0 Chrome/103.0.5060.129 Mobile Safari/537.36 miHoYoBBS/2.112.0';
var WEB_REFERER = 'https://webstatic.mihoyo.com/';
var SIGN_REFERER = 'https://webstatic.mihoyo.com/bbs/event/signin-ys/index.html';
var CARD_API = '/game_record/app/card/wapi';
var GENSHIN_ACT_ID = 'e202311201442471';
var STARRAIL_ACT_ID = 'e202304121516551';
var PASSPORT_APP_ID = 'bll8iq97cem8';
var PASSPORT_APP_VERSION = '2.44.0';

var RISK_CODES = [5003, 1034, 10035, 10041];
var REQUEST_TIMEOUT = 10000;

/* 设备指纹缓存：云函数实例复用时避免重复注册 */
var fpCache = {};
var qrDeviceId = uuidFromSeed('southair-miyoushe-qr');
var qrLifecycleId = uuidFromSeed('southair-miyoushe-life');

/* ---------------- 基础工具 ---------------- */

function md5(text) {
  return crypto.createHash('md5').update(text, 'utf8').digest('hex');
}

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function hmac(key, text) {
  return crypto.createHmac('sha256', key).update(text, 'utf8').digest();
}

function uuidFromSeed(seed) {
  var hash = crypto.createHash('md5').update(seed, 'utf8').digest();
  hash[6] = (hash[6] & 0x0f) | 0x30;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  var hex = hash.toString('hex');
  return hex.substring(0, 8) + '-' + hex.substring(8, 12) + '-' + hex.substring(12, 16) + '-'
    + hex.substring(16, 20) + '-' + hex.substring(20);
}

function randomInt(max) {
  return Math.floor(Math.random() * max);
}

function randomHex(length) {
  var chars = '0123456789abcdef';
  var out = '';
  for (var i = 0; i < length; i++) {
    out += chars[randomInt(16)];
  }
  return out;
}

function randomUpper(length) {
  var chars = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  var out = '';
  for (var i = 0; i < length; i++) {
    out += chars[randomInt(chars.length)];
  }
  return out;
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

function sortedQuery(query) {
  if (!query) {
    return '';
  }
  return String(query).split('&').sort().join('&');
}

function ds(salt, query, body) {
  var t = nowSeconds();
  var r = String(100001 + randomInt(100000));
  var raw = 'salt=' + salt + '&t=' + t + '&r=' + r
    + '&b=' + (body == null ? '' : body) + '&q=' + sortedQuery(query);
  return t + ',' + r + ',' + md5(raw);
}

function webDs(query, body) {
  return ds(WEB_SALT, query, body);
}

function signDs() {
  var t = nowSeconds();
  var r = randomUpper(6);
  return t + ',' + r + ',' + md5('salt=' + SIGN_SALT + '&t=' + t + '&r=' + r);
}

function passportDs(body) {
  var t = nowSeconds();
  var r = randomUpper(6);
  var raw = 'salt=' + PASSPORT_SALT + '&t=' + t + '&r=' + r + '&b=' + body + '&q=';
  return t + ',' + r + ',' + md5(raw);
}

function parseCookie(cookie) {
  var map = {};
  String(cookie || '').split(';').forEach(function (part) {
    var index = part.indexOf('=');
    if (index <= 0) {
      return;
    }
    var key = part.substring(0, index).trim();
    var value = part.substring(index + 1).trim();
    if (key && value) {
      map[key] = value;
    }
  });
  return map;
}

function cookieValue(cookie, key) {
  var map = parseCookie(cookie);
  var keys = Object.keys(map);
  for (var i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === String(key).toLowerCase()) {
      return map[keys[i]];
    }
  }
  return '';
}

function firstNonEmpty() {
  for (var i = 0; i < arguments.length; i++) {
    var value = arguments[i];
    if (value != null && String(value).trim() !== '') {
      return String(value).trim();
    }
  }
  return '';
}

function deviceId(cookie) {
  var uuid = cookieValue(cookie, '_MHYUUID');
  if (uuid) {
    return uuid;
  }
  var account = firstNonEmpty(
    cookieValue(cookie, 'ltuid_v2'), cookieValue(cookie, 'ltuid'),
    cookieValue(cookie, 'account_id'), cookieValue(cookie, 'stuid')
  );
  return uuidFromSeed('southair-mihoyo-' + (account || cookie));
}

function isStarRail(game) {
  return game === 'starrail';
}

function normalizeGame(game) {
  return isStarRail(game) ? 'starrail' : 'genshin';
}

function serverOf(game, uid) {
  var first = String(uid || '').charAt(0);
  if (isStarRail(game)) {
    if (first === '1' || first === '2') {
      return 'prod_gf_cn';
    }
    if (first === '5') {
      return 'prod_qd_cn';
    }
    throw new Error('暂只支持国服米游社账号（星铁 UID 1/2/5 开头）');
  }
  if (first >= '1' && first <= '4') {
    return 'cn_gf01';
  }
  if (first === '5') {
    return 'cn_qd01';
  }
  throw new Error('暂只支持国服米游社账号（原神 UID 1–5 开头）');
}

function friendlyError(code, message) {
  if (code === -100 || code === -101 || code === 1008 || code === 10001) {
    return '米游社 Cookie 已失效，请重新扫码登录';
  }
  if (RISK_CODES.indexOf(Number(code)) >= 0) {
    return '米游社要求人机验证（错误码 ' + code + '）。请用「扫码登录」重新登录一次：'
      + '扫码会同时写入 stoken，之后便笺走免验证通道；也可以到米游社 App「我的 → 设置 → 隐私设置」开启游戏数据共享。';
  }
  if (code === 10102) {
    return '这个账号今天已经签到过了';
  }
  return '米游社返回：' + (message || ('错误码 ' + code));
}

/* ---------------- HTTP 请求 ---------------- */

function request(method, url, headers, body, timeoutMs) {
  return new Promise(function (resolve, reject) {
    var target;
    try {
      target = new URL(url);
    } catch (e) {
      reject(new Error('接口地址格式不正确'));
      return;
    }
    var payload = body == null ? null : Buffer.from(String(body), 'utf8');
    var options = {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || 443,
      path: target.pathname + (target.search || ''),
      method: method,
      headers: headers || {}
    };
    if (payload) {
      options.headers['Content-Length'] = payload.length;
    }
    var req = https.request(options, function (res) {
      var chunks = [];
      var size = 0;
      res.on('data', function (chunk) {
        size += chunk.length;
        if (size > 8 * 1024 * 1024) {
          req.destroy(new Error('返回内容超过 8MB'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', function () {
        var text = Buffer.concat(chunks).toString('utf8');
        var json = null;
        try {
          json = JSON.parse(text);
        } catch (e) {
          json = null;
        }
        resolve({
          status: res.statusCode || 0,
          headers: res.headers || {},
          text: text,
          json: json
        });
      });
      res.on('error', reject);
    });
    req.setTimeout(timeoutMs || REQUEST_TIMEOUT, function () {
      req.destroy(new Error('请求米游社超时，请稍后重试'));
    });
    req.on('error', reject);
    if (payload) {
      req.write(payload);
    }
    req.end();
  });
}

function responseCookie(headers, name) {
  var raw = (headers && headers['set-cookie']) || [];
  if (!Array.isArray(raw)) {
    raw = [raw];
  }
  for (var i = 0; i < raw.length; i++) {
    var parts = String(raw[i]).split(';');
    for (var j = 0; j < parts.length; j++) {
      var item = parts[j].trim();
      if (item.indexOf(name + '=') === 0) {
        return item.substring(name.length + 1);
      }
    }
  }
  return '';
}

/* ---------------- 设备指纹 ---------------- */

function iosExtFields(deviceUuid) {
  return {
    proxyStatus: '0',
    accelerometer: '-0.159515x-0.830887x-0.682495',
    ramCapacity: '3746',
    IDFV: deviceUuid,
    gyroscope: '-0.191951x-0.112927x0.632637',
    isJailBreak: '0',
    model: 'iPhone12,5',
    ramRemain: '115',
    chargeStatus: '1',
    networkType: 'WIFI',
    vendor: '--',
    osVersion: '17.0.2',
    batteryStatus: '50',
    screenSize: '414×896',
    cpuCores: '6',
    appMemory: '55',
    romCapacity: '488153',
    romRemain: '157348',
    cpuType: 'CPU_TYPE_ARM64',
    magnetometer: '-84.426331x-89.708435x-37.117889'
  };
}

async function deviceFp(cookie) {
  var existing = cookieValue(cookie, 'DEVICEFP');
  if (existing) {
    return existing;
  }
  var account = firstNonEmpty(
    cookieValue(cookie, 'ltuid_v2'), cookieValue(cookie, 'ltuid'),
    cookieValue(cookie, 'account_id'), cookieValue(cookie, 'stuid')
  );
  var key = account || deviceId(cookie);
  if (fpCache[key] !== undefined) {
    return fpCache[key];
  }
  var deviceUuid = deviceId(cookie).toUpperCase();
  var body = JSON.stringify({
    seed_id: randomHex(16),
    device_id: deviceUuid,
    platform: '1',
    seed_time: String(Date.now()),
    ext_fields: JSON.stringify(iosExtFields(deviceUuid)),
    app_name: 'bbs_cn',
    device_fp: '38d7ee834d1e9'
  });
  var fp = '';
  try {
    var res = await request('POST', DEVICE_FP_URL, {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Referer: 'https://act.mihoyo.com/',
      'User-Agent': DESKTOP_USER_AGENT
    }, body, 8000);
    var data = res.json && res.json.data;
    if (res.json && res.json.retcode === 0 && data && Number(data.code) === 200
      && /^[a-zA-Z0-9]{6,100}$/.test(String(data.device_fp || ''))) {
      fp = String(data.device_fp);
    }
  } catch (e) {
    fp = '';
  }
  fpCache[key] = fp;
  return fp;
}

/* ---------------- 米游社请求封装 ---------------- */

function isRiskCode(code) {
  return RISK_CODES.indexOf(Number(code)) >= 0;
}

/**
 * 战绩接口通用请求：Web 通道（client_type=5）+ 设备指纹；
 * 被风控且 Cookie 里有 stoken 时自动改走 App 通道（client_type=2）。
 */
async function recordRequest(method, url, query, body, cookie, game) {
  var result = await webRequest(method, url, query, body, cookie, WEB_REFERER);
  var code = result.json ? Number(result.json.retcode) : -1;
  if (!isRiskCode(code) || !cookieValue(cookie, 'stoken')) {
    return result;
  }
  var appResult = await appRequest(method, url, query, body, cookie);
  if (appResult.json && Number(appResult.json.retcode) === 0) {
    return appResult;
  }
  return result;
}

async function webRequest(method, url, query, body, cookie, referer) {
  var fp = await deviceFp(cookie);
  var headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Cookie: cookie,
    'User-Agent': DESKTOP_USER_AGENT,
    Referer: referer || WEB_REFERER,
    Origin: 'https://webstatic.mihoyo.com',
    DS: webDs(query || '', body || ''),
    'x-rpc-app_version': APP_VERSION,
    'x-rpc-client_type': CLIENT_TYPE,
    'x-rpc-device_id': deviceId(cookie),
    'x-rpc-platform': '4',
    'x-rpc-channel': 'miyousheluodi'
  };
  if (fp) {
    headers['x-rpc-device_fp'] = fp;
  }
  return request(method, url, headers, body);
}

async function appRequest(method, url, query, body, cookie) {
  var headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Cookie: cookie,
    'User-Agent': MOBILE_USER_AGENT,
    Referer: WEB_REFERER,
    Origin: 'https://webstatic.mihoyo.com',
    DS: ds(APP_SALT, query || '', body || ''),
    'x-rpc-app_version': MOBILE_APP_VERSION,
    'x-rpc-client_type': APP_CLIENT_TYPE,
    'x-rpc-device_id': deviceId(cookie),
    'x-rpc-channel': 'miyousheluodi',
    'x-rpc-platform': '2'
  };
  return request(method, url, headers, body);
}

function ensureOk(result) {
  if (!result.json) {
    throw new Error('米游社返回了无法解析的内容，请稍后再试');
  }
  var code = Number(result.json.retcode);
  if (code !== 0) {
    throw new Error(friendlyError(code, result.json.message));
  }
  return result.json.data;
}

/* ---------------- 扫码登录 ---------------- */

function passportHeaders(withDs) {
  var headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': 'Mozilla/5.0 (Linux; Android 12) Mobile miHoYoBBS/' + PASSPORT_APP_VERSION,
    'x-rpc-app_id': PASSPORT_APP_ID,
    'x-rpc-device_id': qrDeviceId,
    'x-rpc-client_type': '2',
    'x-rpc-game_biz': 'bbs_cn',
    'x-rpc-app_version': PASSPORT_APP_VERSION,
    'x-rpc-sdk_version': PASSPORT_APP_VERSION,
    'x-rpc-account_version': PASSPORT_APP_VERSION,
    'x-rpc-device_name': 'PC',
    'x-rpc-sys_version': '12',
    'x-rpc-lifecycle_id': qrLifecycleId
  };
  if (withDs) {
    headers.DS = withDs;
  }
  return headers;
}

async function qrCreate() {
  var res = await request('POST', PASSPORT + '/account/ma-cn-passport/app/createQRLogin',
    passportHeaders(null), '{}', 12000);
  var data = ensureOk(res);
  var url = data.url || '';
  var ticket = data.ticket || '';
  if (!url || !ticket) {
    throw new Error('米游社没有返回二维码，请稍后重试');
  }
  var image = '';
  try {
    var QRCode = require('qrcode');
    image = await QRCode.toDataURL(url, { margin: 1, width: 420 });
  } catch (e) {
    // 没有安装 qrcode 依赖时只返回链接，由小程序提示
    image = '';
  }
  return { ok: true, url: url, ticket: ticket, image: image };
}

async function exchangeToken(dstType, stoken, mid) {
  var body = JSON.stringify({
    dst_token_type: dstType,
    mid: mid,
    src_token: { token_type: 1, token: stoken }
  });
  var res = await request('POST', PASSPORT + '/account/ma-cn-session/app/exchange',
    passportHeaders(passportDs(body)), body, 12000);
  if (!res.json || Number(res.json.retcode) !== 0) {
    return '';
  }
  var token = res.json.data && res.json.data.token;
  return (token && token.token) || '';
}

function buildCookie(aid, mid, ltoken, cookieToken, stoken) {
  return 'stoken=' + stoken
    + ';stuid=' + aid
    + ';ltoken=' + ltoken
    + ';ltuid=' + aid
    + ';account_id=' + aid
    + ';cookie_token=' + cookieToken
    + ';account_mid_v2=' + mid
    + ';account_id_v2=' + aid
    + ';cookie_token_v2=' + cookieToken
    + ';ltoken_v2=' + ltoken
    + ';ltmid_v2=' + mid
    + ';ltuid_v2=' + aid;
}

async function qrStatus(ticket) {
  var body = JSON.stringify({ ticket: ticket });
  var res = await request('POST', PASSPORT + '/account/ma-cn-passport/app/queryQRLoginStatus',
    passportHeaders(null), body, 12000);
  var code = res.json ? Number(res.json.retcode) : -1;
  if (code === -3501) {
    return { ok: true, status: 'Expired', message: '二维码已失效，请刷新后重新扫码' };
  }
  if (code === -3505) {
    return { ok: true, status: 'Expired', message: '扫码登录已取消，请重新生成' };
  }
  if (!res.json || code !== 0) {
    throw new Error('米游社返回：' + ((res.json && res.json.message) || ('错误码 ' + code)));
  }
  var data = res.json.data || {};
  var status = data.status || 'Created';
  if (status !== 'Confirmed') {
    return { ok: true, status: status };
  }
  var stoken = '';
  (data.tokens || []).forEach(function (token) {
    if (Number(token.token_type) === 1 && !stoken) {
      stoken = token.token || '';
    }
  });
  var userInfo = data.user_info || {};
  var aid = String(userInfo.aid || '');
  var mid = String(userInfo.mid || '');
  if (!stoken || !aid || !mid) {
    return { ok: true, status: 'Confirmed', message: '登录成功但没拿到会话令牌，请改用手动粘贴 Cookie' };
  }
  var ltoken = await exchangeToken(2, stoken, mid);
  var cookieToken = await exchangeToken(4, stoken, mid);
  if (!ltoken || !cookieToken) {
    return { ok: true, status: 'Confirmed', message: '换取 Cookie 失败，请稍后重试或手动粘贴 Cookie' };
  }
  return {
    ok: true,
    status: 'Confirmed',
    cookie: buildCookie(aid, mid, ltoken, cookieToken, stoken),
    account: aid
  };
}

/* ---------------- 实时便笺 ---------------- */

function percent(value, max) {
  if (!max || max <= 0) {
    return 0;
  }
  var result = Math.round(Number(value) * 100 / Number(max));
  return Math.max(0, Math.min(100, result));
}

function durationText(seconds) {
  var value = Number(seconds) || 0;
  if (value <= 0) {
    return '已回满';
  }
  var hours = Math.floor(value / 3600);
  var minutes = Math.floor((value % 3600) / 60);
  if (hours > 0) {
    return hours + ' 小时 ' + minutes + ' 分钟后回满';
  }
  return Math.max(minutes, 1) + ' 分钟后回满';
}

function longDuration(seconds) {
  var value = Number(seconds) || 0;
  var days = Math.floor(value / 86400);
  var hours = Math.floor((value % 86400) / 3600);
  var minutes = Math.floor((value % 3600) / 60);
  if (days > 0) {
    return days + ' 天 ' + hours + ' 小时';
  }
  if (hours > 0) {
    return hours + ' 小时 ' + minutes + ' 分';
  }
  return Math.max(minutes, 1) + ' 分钟';
}

function transformerText(transformer) {
  if (!transformer || typeof transformer !== 'object') {
    return '';
  }
  if (!transformer.obtained) {
    return '参量质变仪：未获得';
  }
  var recovery = transformer.recovery_time || {};
  if (recovery.reached) {
    return '参量质变仪：已就绪';
  }
  var seconds = (Number(recovery.Day) || 0) * 86400
    + (Number(recovery.Hour) || 0) * 3600
    + (Number(recovery.Minute) || 0) * 60
    + (Number(recovery.Second) || 0);
  return seconds <= 0 ? '参量质变仪：已就绪' : '参量质变仪：还需 ' + longDuration(seconds);
}

function buildNote(game, data) {
  var metrics = [];
  if (isStarRail(game)) {
    var stamina = Number(data.current_stamina) || 0;
    var staminaMax = Number(data.max_stamina) || 240;
    metrics.push({
      key: 'resin',
      label: '开拓力',
      value: stamina + ' / ' + staminaMax,
      note: stamina >= staminaMax ? '已达上限' : durationText(data.stamina_recover_time),
      percent: percent(stamina, staminaMax)
    });
    var train = Number(data.current_train_score) || 0;
    var trainMax = Number(data.max_train_score) || 0;
    if (trainMax > 0) {
      metrics.push({
        key: 'task', label: '每日实训', value: train + ' / ' + trainMax,
        note: '今日实训进度', percent: percent(train, trainMax)
      });
    }
    var rogue = Number(data.current_rogue_score) || 0;
    var rogueMax = Number(data.max_rogue_score) || 0;
    if (rogueMax > 0) {
      metrics.push({
        key: 'home', label: '模拟宇宙积分', value: rogue + ' / ' + rogueMax,
        note: '本周积分', percent: percent(rogue, rogueMax)
      });
    }
    var expedition = Number(data.accepted_epedition_num || data.accepted_expedition_num) || 0;
    var expeditionMax = Number(data.total_expedition_num) || 0;
    if (expeditionMax > 0) {
      metrics.push({
        key: 'expedition', label: '委托派遣', value: expedition + ' / ' + expeditionMax,
        note: '进行中的派遣', percent: percent(expedition, expeditionMax)
      });
    }
    return { metrics: metrics, extraText: '' };
  }

  var resin = Number(data.current_resin) || 0;
  var maxResin = Number(data.max_resin) || 160;
  metrics.push({
    key: 'resin',
    label: '原粹树脂',
    value: resin + ' / ' + maxResin,
    note: resin >= maxResin ? '已达上限' : durationText(data.resin_recovery_time),
    percent: percent(resin, maxResin)
  });
  var task = Number(data.finished_task_num) || 0;
  var taskTotal = Number(data.total_task_num) || 4;
  metrics.push({
    key: 'task', label: '每日委托', value: task + ' / ' + taskTotal,
    note: data.is_extra_task_reward_received ? '额外奖励已领取' : '额外奖励未领取',
    percent: percent(task, taskTotal)
  });
  var coin = Number(data.current_home_coin) || 0;
  var coinMax = Number(data.max_home_coin) || 0;
  if (coinMax > 0) {
    metrics.push({
      key: 'home', label: '洞天宝钱', value: coin + ' / ' + coinMax,
      note: coin >= coinMax ? '已存满' : durationText(data.home_coin_recovery_time),
      percent: percent(coin, coinMax)
    });
  }
  var weekly = Number(data.remain_resin_discount_num) || 0;
  var weeklyMax = Number(data.resin_discount_num_limit) || 0;
  if (weeklyMax > 0) {
    metrics.push({
      key: 'weekly', label: '周本折扣', value: weekly + ' / ' + weeklyMax,
      note: '本周剩余次数', percent: percent(weekly, weeklyMax)
    });
  }
  var exp = Number(data.current_expedition_num) || 0;
  var expMax = Number(data.max_expedition_num) || 0;
  if (expMax > 0) {
    metrics.push({
      key: 'expedition', label: '探索派遣', value: exp + ' / ' + expMax,
      note: '进行中的派遣', percent: percent(exp, expMax)
    });
  }
  return { metrics: metrics, extraText: transformerText(data.transformer) };
}

/** 便笺组件接口：只需要 stoken，被风控时的免验证兜底 */
async function widgetNote(cookie) {
  var stoken = cookieValue(cookie, 'stoken');
  if (!stoken) {
    return null;
  }
  var mid = firstNonEmpty(cookieValue(cookie, 'mid'), cookieValue(cookie, 'account_mid_v2'),
    cookieValue(cookie, 'ltmid_v2'));
  var stuid = firstNonEmpty(cookieValue(cookie, 'stuid'), cookieValue(cookie, 'account_id'),
    cookieValue(cookie, 'ltuid_v2'));
  var widgetCookie = 'stoken=' + stoken
    + (mid ? ';mid=' + mid : '')
    + (stuid ? ';stuid=' + stuid : '');
  var query = 'game_id=2';
  var res = await request('GET', RECORD_BASE + '/game_record/app/genshin/aapi/widget/v2?' + query, {
    Cookie: widgetCookie,
    'User-Agent': MOBILE_USER_AGENT,
    Referer: WEB_REFERER,
    Origin: 'https://webstatic.mihoyo.com',
    Accept: 'application/json, text/plain, */*',
    DS: webDs(query, ''),
    'x-rpc-app_version': MOBILE_APP_VERSION,
    'x-rpc-client_type': CLIENT_TYPE,
    'x-rpc-device_id': deviceId(cookie),
    'x-rpc-channel': 'miyousheluodi'
  }, null, 10000);
  if (!res.json || Number(res.json.retcode) !== 0 || !res.json.data) {
    return null;
  }
  return res.json.data;
}

async function dailyNote(game, uid, server, cookie) {
  var query = 'server=' + server + '&role_id=' + uid;
  var path = isStarRail(game)
    ? '/game_record/app/hkrpg/api/note'
    : '/game_record/app/genshin/api/dailyNote';
  var res = await recordRequest('GET', RECORD_BASE + path + '?' + query, query, null, cookie, game);
  return ensureOk(res);
}

/* ---------------- 签到 ---------------- */

async function checkIn(game, uid, server, cookie) {
  var body = JSON.stringify({
    act_id: isStarRail(game) ? STARRAIL_ACT_ID : GENSHIN_ACT_ID,
    uid: uid,
    region: server,
    lang: 'zh-cn'
  });
  var url = SIGN_BASE + (isStarRail(game) ? '/event/luna/hkrpg/sign' : '/event/luna/sign');
  var headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Cookie: cookie,
    'User-Agent': SIGN_USER_AGENT,
    Referer: SIGN_REFERER,
    'X-Requested-With': 'com.mihoyo.hyperion',
    DS: signDs(),
    'x-rpc-app_version': SIGN_APP_VERSION,
    'x-rpc-client_type': CLIENT_TYPE,
    'x-rpc-device_id': deviceId(cookie),
    'x-rpc-channel': 'miyousheluodi',
    'x-rpc-platform': '1',
    'x-rpc-signgame': isStarRail(game) ? 'hkrpg' : 'hk4e'
  };
  var res = await request('POST', url, headers, body, 12000);
  if (!res.json) {
    throw new Error('米游社返回了无法解析的内容，请稍后再试');
  }
  var code = Number(res.json.retcode);
  var message = res.json.message || '';
  var data = res.json.data || {};
  if (data.gt) {
    throw new Error('米游社要求人机验证，暂时无法在小程序内签到；可以先用米游社 App 签到。');
  }
  if (code === -5003 || message.indexOf('已签到') >= 0 || message.indexOf('已经签到') >= 0) {
    return { ok: true, checkedIn: true, already: true, message: '今天已经签到过了' };
  }
  if (code !== 0) {
    throw new Error(friendlyError(code, message));
  }
  if (Number(data.success) === 0) {
    return { ok: true, checkedIn: true, already: true, message: '今天已经签到过了' };
  }
  var reward = data.reward_name || '';
  return {
    ok: true,
    checkedIn: true,
    already: false,
    reward: reward,
    message: '签到成功' + (reward ? '，获得 ' + reward : '')
  };
}

/* ---------------- 成就 ---------------- */

async function starRailAchievementDetails(uid, server, cookie) {
  var query = 'show_hide=true&need_all=true&page_size=10000';
  var url = SIGN_BASE + '/event/rpgcultivate/achievement/list?' + query;
  var activityCookie = cookie;
  if (!cookieValue(cookie, 'e_hkrpg_token')) {
    activityCookie = appendBadgeLogin(uid, server, cookie);
  }
  var result = await actRequest(url, activityCookie);
  if (result.json && Number(result.json.retcode) === -100) {
    var refreshed = appendBadgeLogin(uid, server, stripActivityTokens(cookie));
    if (cookieValue(refreshed, 'e_hkrpg_token')) {
      result = await actRequest(url, refreshed);
    }
  }
  return ensureOk(result);
}

function stripActivityTokens(cookie) {
  return String(cookie || '').split(';').map(function (part) {
    return part.trim();
  }).filter(function (part) {
    return part && part.indexOf('e_hkrpg_token=') !== 0 && part.indexOf('e_lrsag=') !== 0;
  }).join('; ');
}

async function badgeLogin(uid, server, cookie) {
  var body = JSON.stringify({
    game_biz: 'hkrpg_cn',
    lang: 'zh-cn',
    region: server,
    uid: uid
  });
  var headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Cookie: cookie,
    'User-Agent': MOBILE_USER_AGENT,
    DS: webDs('', body),
    'x-rpc-app_version': APP_VERSION,
    'x-rpc-client_type': CLIENT_TYPE,
    'x-rpc-lang': 'zh-cn',
    'x-rpc-language': 'zh-cn'
  };
  try {
    var res = await request('POST', SIGN_BASE + '/common/badge/v1/login/account', headers, body, 10000);
    if (!res.json || Number(res.json.retcode) !== 0) {
      return '';
    }
    var token = responseCookie(res.headers, 'e_hkrpg_token');
    if (!token) {
      return '';
    }
    var risk = responseCookie(res.headers, 'e_lrsag');
    return 'e_hkrpg_token=' + token + (risk ? '; e_lrsag=' + risk : '');
  } catch (e) {
    return '';
  }
}

async function appendBadgeLogin(uid, server, cookie) {
  var extra = await badgeLogin(uid, server, cookie);
  return extra ? cookie + '; ' + extra : cookie;
}

async function actRequest(url, cookie, withDeviceId) {
  var headers = {
    Accept: 'application/json',
    Cookie: cookie,
    'User-Agent': MOBILE_USER_AGENT,
    Referer: 'https://act.mihoyo.com/',
    Origin: 'https://act.mihoyo.com',
    'x-rpc-lang': 'zh-cn'
  };
  var useDevice = withDeviceId !== false;
  if (useDevice) {
    headers['x-rpc-device_id'] = deviceId(cookie);
  }
  var res = await request('GET', url, headers, null, 12000);
  if (useDevice && res.json && Number(res.json.retcode) === -100) {
    return actRequest(url, cookie, false);
  }
  return res;
}

/** 从星铁逐条成就里提出互斥成就分组（parent + sub_achievements） */
function extractGroups(data) {
  var list = (data && data.achievement_list) || [];
  var groups = [];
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

async function playerIndex(game, uid, server, cookie) {
  var query = 'role_id=' + uid + '&server=' + server;
  var path = isStarRail(game) ? '/game_record/app/hkrpg/api/index' : '/game_record/app/genshin/api/index';
  var res = await recordRequest('GET', RECORD_BASE + path + '?' + query, query, null, cookie, game);
  return ensureOk(res);
}

async function achievements(game, uid, server, cookie) {
  var data;
  var source = 'record';
  if (isStarRail(game)) {
    try {
      data = await starRailAchievementDetails(uid, server, cookie);
      source = 'rpgcultivate';
      if (!Array.isArray(data.achievement_list) || !data.achievement_list.length) {
        data = null;
      }
    } catch (e) {
      data = null;
    }
    if (!data) {
      var query = 'role_id=' + uid + '&server=' + server;
      var res = await recordRequest('GET',
        RECORD_BASE + '/game_record/app/hkrpg/api/achievement_info?' + query,
        query, null, cookie, game);
      data = ensureOk(res);
      source = 'achievement_info';
    }
  } else {
    var body = JSON.stringify({ role_id: uid, server: server });
    var achRes = await recordRequest('POST',
      RECORD_BASE + '/game_record/app/genshin/api/achievement', '', body, cookie, game);
    data = ensureOk(achRes);
  }

  var groups = extractGroups(data);
  var stats = data.stats || null;
  if (!stats) {
    try {
      stats = (await playerIndex(game, uid, server, cookie)).stats || null;
      if (stats) {
        data.stats = stats;
      }
    } catch (e) {
      stats = null;
    }
  }
  return { data: data, stats: stats, groups: groups, source: source };
}

/* ---------------- 角色列表 / 详情 ---------------- */

function pickWeapon(weapon) {
  if (!weapon || typeof weapon !== 'object') {
    return null;
  }
  var name = weapon.name || '';
  if (!name) {
    return null;
  }
  return {
    name: name,
    rarity: Number(weapon.rarity) || 0,
    affix: Number(weapon.affix_level || weapon.rank) || 1,
    level: Number(weapon.level) || 0
  };
}

function normalizeCharacters(game, data) {
  var list = [];
  if (isStarRail(game)) {
    (data.avatar_list || []).forEach(function (avatar) {
      var name = avatar.name || '';
      if (!name) {
        return;
      }
      list.push({
        id: Number(avatar.id) || 0,
        name: name,
        rarity: Number(avatar.rarity) || 0,
        constellation: Number(avatar.rank) || 0,
        level: Number(avatar.level) || 0,
        weapon: pickWeapon(avatar.equip)
      });
    });
  } else {
    (data.list || []).forEach(function (item) {
      var base = item.base || {};
      var name = base.name || '';
      if (!name) {
        return;
      }
      list.push({
        id: Number(base.id || item.id) || 0,
        name: name,
        rarity: Number(base.rarity) || 0,
        constellation: Number(base.actived_constellation_num) || 0,
        level: Number(base.level) || 0,
        fetter: Number(base.fetter) || 0,
        weapon: pickWeapon(item.weapon)
      });
    });
  }
  return list;
}

async function characters(game, uid, server, cookie) {
  var data;
  if (isStarRail(game)) {
    var query = 'need_wiki=true&role_id=' + uid + '&server=' + server;
    var res = await recordRequest('GET',
      RECORD_BASE + '/game_record/app/hkrpg/api/avatar/info?' + query, query, null, cookie, game);
    data = ensureOk(res);
  } else {
    var body = JSON.stringify({ role_id: uid, server: server });
    var listRes = await recordRequest('POST',
      RECORD_BASE + '/game_record/app/genshin/api/character/list', '', body, cookie, game);
    data = ensureOk(listRes);
  }
  return { list: normalizeCharacters(game, data) };
}

async function characterDetail(uid, server, cookie, avatarId) {
  var body = JSON.stringify({
    role_id: uid,
    server: server,
    character_ids: [Number(avatarId) || 0]
  });
  var res = await recordRequest('POST',
    RECORD_BASE + '/game_record/app/genshin/api/character/detail', '', body, cookie, 'genshin');
  return ensureOk(res);
}

/* ---------------- 养成背包同步 ---------------- */

function clamp(value, min, max, fallback) {
  var current = Number(value) > 0 ? Number(value) : fallback;
  return Math.max(min, Math.min(max, current));
}

function elementAttributeId(element) {
  var value = String(element || '').trim().toLowerCase();
  var map = {
    fire: 1, pyro: 1, wind: 2, anemo: 2, rock: 3, geo: 3, grass: 4, dendro: 4,
    electric: 5, electro: 5, water: 6, hydro: 6, ice: 7, cryo: 7
  };
  return map[value] || 0;
}

function promoteLevel(level) {
  if (level >= 80) {
    return 6;
  }
  if (level >= 70) {
    return 5;
  }
  if (level >= 60) {
    return 4;
  }
  if (level >= 50) {
    return 3;
  }
  if (level >= 40) {
    return 2;
  }
  if (level >= 20) {
    return 1;
  }
  return 0;
}

async function inventorySync(uid, region, cookie, plan) {
  if (!plan || !plan.avatarId) {
    throw new Error('缺少角色 ID，无法同步背包');
  }
  var avatarCurrent = clamp(plan.avatarLevelCurrent, 1, 90, 1);
  var avatarTarget = clamp(plan.avatarLevelTarget, avatarCurrent, 90, 90);
  var talentTarget = clamp(plan.talentTarget, 1, 10, 10);
  var weaponCurrent = clamp(plan.weaponLevelCurrent, 1, 90, 1);
  var weaponTarget = clamp(plan.weaponLevelTarget, weaponCurrent, 90, 90);

  var detailQuery = 'avatar_id=' + plan.avatarId + '&uid=' + uid + '&region=' + region;
  var detailUrl = SIGN_BASE + '/event/e20200928calculate/v1/sync/avatar/detail?' + detailQuery;
  var detailRes = await webRequest('GET', detailUrl, detailQuery, null, cookie, WEB_REFERER);
  var detail = ensureOk(detailRes);

  var item = {
    avatar_id: Number(plan.avatarId),
    avatar_level_current: avatarCurrent,
    avatar_level_target: avatarTarget,
    element_attr_id: elementAttributeId(plan.element),
    avatar_promote_level: promoteLevel(avatarCurrent),
    from_user_sync: true,
    skill_list: []
  };
  var skillCount = 0;
  (detail.skill_list || []).forEach(function (skill) {
    if (skillCount >= 3) {
      return;
    }
    var groupId = Number(skill.group_id) || 0;
    if (groupId <= 0) {
      return;
    }
    var current = Math.max(1, Number(skill.level_current) || 1);
    item.skill_list.push({
      id: groupId,
      level_current: current,
      level_target: Math.max(current, talentTarget)
    });
    skillCount++;
  });
  if (plan.weaponId) {
    item.weapon = {
      id: Number(plan.weaponId),
      level_current: weaponCurrent,
      level_target: weaponTarget
    };
  }

  var body = JSON.stringify({ items: [item], region: region, uid: uid });
  var computeRes = await webRequest('POST', SIGN_BASE + '/event/e20200928calculate/v3/batch_compute',
    '', body, cookie, WEB_REFERER);
  var data = ensureOk(computeRes);

  var owned = {};
  var lack = {};
  var materials = {};
  function collect(array) {
    if (!Array.isArray(array)) {
      return;
    }
    array.forEach(function (node) {
      var id = String(node.id || '');
      if (!id) {
        return;
      }
      var num = Number(node.num) || 0;
      var lackNum = Number(node.lack_num) || 0;
      var name = node.name || '';
      owned[id] = Math.max(owned[id] || 0, num);
      lack[id] = Math.max(lack[id] || 0, lackNum);
      if (!materials[id]) {
        materials[id] = { id: id, name: '', num: 0, lackNum: 0, level: 0 };
      }
      if (name) {
        materials[id].name = name;
      }
      materials[id].num = owned[id];
      materials[id].lackNum = lack[id];
      materials[id].level = Number(node.level) || 0;
    });
  }
  collect(data.available_material);
  collect(data.overall_consume);
  (data.items || []).forEach(function (row) {
    collect(row.avatar_consume);
    collect(row.avatar_skill_consume);
    collect(row.weapon_consume);
    (row.skills_consume || []).forEach(function (skill) {
      collect(skill.consume_list);
    });
  });
  return {
    owned: owned,
    lack: lack,
    materials: Object.keys(materials).map(function (id) {
      return materials[id];
    }),
    syncedAt: Date.now()
  };
}

/* ---------------- 图鉴代理（Yatta / 星铁成就） ---------------- */

async function yattaProxy(path) {
  var clean = String(path || '');
  if (!/^\/api\/v2\/chs\/(avatar|weapon|achievement)(\/\d+)?$/.test(clean)) {
    throw new Error('不支持的图鉴路径');
  }
  var res = await request('GET', YATTA_BASE + clean, {
    Accept: 'application/json',
    'User-Agent': DESKTOP_USER_AGENT
  }, null, 15000);
  if (!res.json) {
    throw new Error('图鉴接口返回了无法解析的内容');
  }
  return res.json;
}

async function starrailCatalog() {
  var res = await request('GET', STARRAIL_ACH, {
    Accept: 'application/json',
    'User-Agent': DESKTOP_USER_AGENT
  }, null, 15000);
  if (!res.json) {
    throw new Error('星铁成就图鉴返回了无法解析的内容');
  }
  return res.json;
}

/* ---------------- 截图 OCR（腾讯云） ---------------- */

async function tencentOcr(imageBase64) {
  var secretId = process.env.TENCENT_SECRET_ID || '';
  var secretKey = process.env.TENCENT_SECRET_KEY || '';
  if (!secretId || !secretKey) {
    return {
      ok: false,
      code: 'NO_OCR',
      error: '还没有配置腾讯云 OCR 密钥：请在云开发控制台给 miyoushe 云函数添加环境变量 TENCENT_SECRET_ID 与 TENCENT_SECRET_KEY。'
    };
  }
  var host = 'ocr.tencentcloudapi.com';
  var service = 'ocr';
  var action = 'GeneralAccurateOCR';
  var version = '2018-11-19';
  var region = process.env.TENCENT_OCR_REGION || 'ap-guangzhou';
  var timestamp = nowSeconds();
  var date = new Date(timestamp * 1000).toISOString().substring(0, 10);
  var payload = JSON.stringify({ ImageBase64: imageBase64 });
  var contentType = 'application/json; charset=utf-8';

  var canonicalHeaders = 'content-type:' + contentType + '\nhost:' + host + '\n';
  var signedHeaders = 'content-type;host';
  var canonicalRequest = 'POST\n/\n\n' + canonicalHeaders + '\n' + signedHeaders + '\n'
    + sha256(payload);
  var credentialScope = date + '/' + service + '/tc3_request';
  var stringToSign = 'TC3-HMAC-SHA256\n' + timestamp + '\n' + credentialScope + '\n'
    + sha256(canonicalRequest);
  var secretDate = hmac('TC3' + secretKey, date);
  var secretService = hmac(secretDate, service);
  var secretSigning = hmac(secretService, 'tc3_request');
  var signature = crypto.createHmac('sha256', secretSigning).update(stringToSign, 'utf8').digest('hex');
  var authorization = 'TC3-HMAC-SHA256 Credential=' + secretId + '/' + credentialScope
    + ', SignedHeaders=' + signedHeaders + ', Signature=' + signature;

  var res = await request('POST', 'https://' + host, {
    Authorization: authorization,
    'Content-Type': contentType,
    Host: host,
    'X-TC-Action': action,
    'X-TC-Timestamp': String(timestamp),
    'X-TC-Version': version,
    'X-TC-Region': region
  }, payload, 20000);
  if (!res.json) {
    throw new Error('OCR 接口返回了无法解析的内容');
  }
  var response = res.json.Response || {};
  if (response.Error) {
    throw new Error('OCR 识别失败：' + (response.Error.Message || response.Error.Code));
  }
  var lines = (response.TextDetections || []).map(function (item) {
    return String(item.DetectedText || '').trim();
  }).filter(function (text) {
    return text;
  });
  return { ok: true, lines: lines, text: lines.join('\n') };
}

/* ---------------- 入口 ---------------- */

function requireCookie(event) {
  var cookie = String(event.cookie || '').trim();
  if (!cookie) {
    throw new Error('缺少米游社 Cookie，请先在「账号」页登录');
  }
  return cookie;
}

function requireUid(event) {
  var uid = String(event.uid || '').trim();
  if (!/^\d{9,10}$/.test(uid)) {
    throw new Error('请先绑定 9–10 位游戏 UID');
  }
  return uid;
}

exports.main = async function (event, context) {
  var action = String((event && event.action) || '');
  try {
    switch (action) {
      case 'qrCreate':
        return await qrCreate();
      case 'qrStatus':
        return await qrStatus(String(event.ticket || ''));
      case 'bind':
      case 'note': {
        var game = normalizeGame(event.game);
        var uid = requireUid(event);
        var server = serverOf(game, uid);
        var cookie = requireCookie(event);
        var noteData = null;
        var usedWidget = false;
        try {
          noteData = await dailyNote(game, uid, server, cookie);
        } catch (e) {
          if (!isStarRail(game)) {
            noteData = await widgetNote(cookie);
            usedWidget = !!noteData;
          }
          if (!noteData) {
            throw e;
          }
        }
        var built = buildNote(game, noteData);
        return {
          ok: true,
          game: game,
          uid: uid,
          server: server,
          account: firstNonEmpty(cookieValue(cookie, 'ltuid_v2'), cookieValue(cookie, 'ltuid'),
            cookieValue(cookie, 'account_id'), cookieValue(cookie, 'stuid')),
          widget: usedWidget,
          metrics: built.metrics,
          extraText: built.extraText,
          fetchedAt: Date.now()
        };
      }
      case 'checkIn': {
        var game2 = normalizeGame(event.game);
        var uid2 = requireUid(event);
        var server2 = serverOf(game2, uid2);
        return await checkIn(game2, uid2, server2, requireCookie(event));
      }
      case 'achievements': {
        var game3 = normalizeGame(event.game);
        var uid3 = requireUid(event);
        var server3 = serverOf(game3, uid3);
        return await achievements(game3, uid3, server3, requireCookie(event));
      }
      case 'characters': {
        var game4 = normalizeGame(event.game);
        var uid4 = requireUid(event);
        var server4 = serverOf(game4, uid4);
        return await characters(game4, uid4, server4, requireCookie(event));
      }
      case 'characterDetail': {
        var uid5 = requireUid(event);
        var server5 = serverOf('genshin', uid5);
        return await characterDetail(uid5, server5, requireCookie(event), event.avatarId);
      }
      case 'inventorySync': {
        var game6 = normalizeGame(event.game);
        var uid6 = requireUid(event);
        if (isStarRail(game6)) {
          throw new Error('背包同步目前仅支持原神');
        }
        var server6 = serverOf(game6, uid6);
        return await inventorySync(uid6, server6, requireCookie(event), event.plan);
      }
      case 'yatta':
        return { ok: true, data: await yattaProxy(event.path) };
      case 'starrailCatalog':
        return { ok: true, data: await starrailCatalog() };
      case 'ocr':
        return await tencentOcr(String(event.image || ''));
      default:
        return { ok: false, error: '不支持的操作：' + action };
    }
  } catch (e) {
    return { ok: false, error: (e && e.message) || '操作失败，请稍后重试' };
  }
};
