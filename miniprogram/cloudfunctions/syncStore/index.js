/**
 * 云函数 syncStore
 *
 * 小程序 ↔ 电脑端的加密中转：只按「同步码哈希」定位文档，文档里只放密文。
 * 不读取、不保存 openid / 昵称 / 设备信息；不打印同步码与数据内容。
 *
 * 集合：sync_data
 *   文档 _id = SHA-256(同步码) 前 32 位（云数据库里没有同步码原文）
 *   字段 payload = 密文（客户端端到端加密），rev = 版本号，updatedAt = 更新时间
 *
 * 支持两种调用方式：
 *   1. 小程序 wx.cloud.callFunction（event 直接带 action）
 *   2. 云开发「HTTP 访问服务」（event 带 httpMethod / body）
 *
 * 另外提供 action=release：服务端回源 GitHub Release，返回版本标签与下载地址
 * （含镜像），供桌面启动器检查更新，避免客户端直连 GitHub 失败。
 */

var crypto = require('crypto');
var https = require('https');
var cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
var db = cloud.database();

var COLLECTION = 'sync_data';
var RELEASE_COLLECTION = 'release_info';
var MAX_PAYLOAD = 900 * 1024;
var CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
var CODE_LENGTH = 24;
var CODE_PATTERN = new RegExp('^[' + CODE_ALPHABET + ']{20,64}$');

/* 更新通道：服务端回源 GitHub，客户端不必直连（国内网络更容易成功） */
var GITHUB_REPO = '740194789/southairgenshin';
var RELEASE_CACHE_MS = 10 * 60 * 1000;
var RELEASE_MIRRORS = [
  'https://ghfast.top/',
  'https://gh-proxy.com/',
  'https://ghproxy.net/'
];

/* ---------------- 工具 ---------------- */

function hashCode(code) {
  return crypto.createHash('sha256').update('southair-sync-v1|' + code + '|id', 'utf8')
    .digest('hex').substring(0, 32);
}

function newCode() {
  var bytes = crypto.randomBytes(CODE_LENGTH);
  var text = '';
  for (var i = 0; i < CODE_LENGTH; i++) {
    // 256 / 32 整除，取模不会产生偏差
    text += CODE_ALPHABET.charAt(bytes[i] % CODE_ALPHABET.length);
  }
  return text;
}

function normalizeCode(raw) {
  return String(raw || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
}

function toMs(value) {
  if (!value) {
    return 0;
  }
  if (typeof value === 'number') {
    return value;
  }
  if (value instanceof Date) {
    return value.getTime();
  }
  var parsed = new Date(value).getTime();
  return isNaN(parsed) ? 0 : parsed;
}

function isHttp(event) {
  return !!(event && (event.httpMethod || event.requestContext));
}

function respond(event, payload) {
  if (!isHttp(event)) {
    return payload;
  }
  return {
    statusCode: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'content-type',
      'access-control-allow-methods': 'POST, OPTIONS'
    },
    body: JSON.stringify(payload)
  };
}

function parseJson(text) {
  if (typeof text !== 'string') {
    return null;
  }
  var trimmed = text.trim();
  if (trimmed.charAt(0) !== '{') {
    return null;
  }
  try {
    return JSON.parse(trimmed);
  } catch (e) {
    return null;
  }
}

/**
 * HTTP 网关 / HTTP 访问服务 / 小程序 callFunction 的入参统一成对象。
 * 新版网关有时会把 JSON body 再做一次 base64，这里两种都兼容。
 */
function readEvent(event) {
  var data = event || {};
  var raw = data.body;
  if (Buffer.isBuffer(raw)) {
    raw = raw.toString('utf8');
  }
  if (typeof raw !== 'string' || !raw) {
    return data;
  }

  var parsed = parseJson(raw);
  if (!parsed && data.isBase64Encoded) {
    try {
      parsed = parseJson(Buffer.from(raw, 'base64').toString('utf8'));
    } catch (e) {
      parsed = null;
    }
  }
  if (!parsed && !data.isBase64Encoded) {
    try {
      parsed = parseJson(Buffer.from(raw, 'base64').toString('utf8'));
    } catch (e) {
      parsed = null;
    }
  }
  if (!parsed) {
    try {
      parsed = parseJson(decodeURIComponent(raw));
    } catch (e) {
      parsed = null;
    }
  }
  if (!parsed) {
    // 只带回请求体形态，不带任何内容，便于排查网关编码问题
    var detail = 'type=' + (Buffer.isBuffer(data.body) ? 'buffer' : typeof data.body)
      + '，长度=' + (typeof data.body === 'string' ? data.body.length : 0)
      + '，b64=' + (data.isBase64Encoded ? '1' : '0');
    throw new Error('请求内容不是有效的 JSON（' + detail + '）');
  }
  return parsed;
}

async function getDoc(id) {
  try {
    var res = await db.collection(COLLECTION).doc(id).get();
    return res && res.data ? res.data : null;
  } catch (e) {
    return null;
  }
}

/* ---------------- 更新通道 ---------------- */

/** 服务端拉取文本（跟随 3 次重定向），拿 Release 订阅源用 */
function fetchText(url, redirects) {
  return new Promise(function (resolve, reject) {
    var left = redirects === undefined ? 3 : redirects;
    var req = https.get(url, {
      headers: { 'user-agent': 'NankongTeyvat-Launcher', 'accept': '*/*' },
      timeout: 8000
    }, function (res) {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && left > 0) {
        res.resume();
        var next = res.headers.location;
        if (next.charAt(0) === '/') {
          next = 'https://github.com' + next;
        }
        resolve(fetchText(next, left - 1));
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error('HTTP ' + res.statusCode));
        return;
      }
      var chunks = [];
      var size = 0;
      res.on('data', function (chunk) {
        size += chunk.length;
        if (size > 512 * 1024) {
          req.destroy(new Error('响应内容过大'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', function () {
        resolve(Buffer.concat(chunks).toString('utf8'));
      });
    });
    req.on('timeout', function () { req.destroy(new Error('请求超时')); });
    req.on('error', reject);
  });
}

/** Release 资产名固定，拿到标签就能拼出直连与镜像下载地址 */
function buildRelease(tag) {
  var base = 'https://github.com/' + GITHUB_REPO + '/releases/download/' + tag + '/';
  var jarUrl = base + 'SouthAirGenshin.jar';
  var exeUrl = base + 'SouthAirLauncher.exe';
  var jarSources = [jarUrl];
  var exeSources = [exeUrl];
  for (var i = 0; i < RELEASE_MIRRORS.length; i++) {
    jarSources.push(RELEASE_MIRRORS[i] + jarUrl);
    exeSources.push(RELEASE_MIRRORS[i] + exeUrl);
  }
  return {
    ok: true,
    tag: tag,
    commit: tag.indexOf('build-') === 0 ? tag.substring(6) : tag,
    jarUrl: jarUrl,
    exeUrl: exeUrl,
    jarSources: jarSources,
    exeSources: exeSources
  };
}

/** releases.atom 没有频率限制，比 API 更适合当回源 */
function parseAtomTag(xml) {
  var match = /<id>tag:github\.com,2008:Repository\/\d+\/([^<]+)<\/id>/.exec(xml);
  if (!match) {
    match = /\/releases\/tag\/([^"<]+)"/.exec(xml);
  }
  return match ? match[1] : '';
}

async function readReleaseCache() {
  try {
    var res = await db.collection(RELEASE_COLLECTION).doc('latest').get();
    return res && res.data ? res.data : null;
  } catch (e) {
    return null;
  }
}

async function writeReleaseCache(info) {
  try {
    await db.collection(RELEASE_COLLECTION).doc('latest').set({
      data: {
        tag: info.tag,
        commit: info.commit,
        jarUrl: info.jarUrl,
        exeUrl: info.exeUrl,
        jarSources: info.jarSources,
        exeSources: info.exeSources,
        updatedAt: db.serverDate()
      }
    });
  } catch (e) {
    // 没建 release_info 集合只是少了缓存，不影响返回
  }
}

async function releaseInfo() {
  var cached = await readReleaseCache();
  if (cached && cached.tag && Date.now() - toMs(cached.updatedAt) < RELEASE_CACHE_MS) {
    return Object.assign({ ok: true, cached: true }, buildRelease(cached.tag));
  }
  try {
    var xml = await fetchText('https://github.com/' + GITHUB_REPO + '/releases.atom');
    var tag = parseAtomTag(xml);
    if (!tag) {
      throw new Error('未解析到最新版本标签');
    }
    var info = buildRelease(tag);
    await writeReleaseCache(info);
    return info;
  } catch (e) {
    // 回源失败时退回上一次缓存，客户端仍能拿到可用的下载地址
    if (cached && cached.tag) {
      return Object.assign({ ok: true, stale: true, error: '取最新版本失败：' + e.message },
        buildRelease(cached.tag));
    }
    throw e;
  }
}

/* ---------------- 业务 ---------------- */

async function create() {
  var code = newCode();
  var id = hashCode(code);
  var now = db.serverDate();
  try {
    await db.collection(COLLECTION).add({
      data: {
        _id: id,
        payload: '',
        rev: 0,
        createdAt: now,
        updatedAt: now
      }
    });
  } catch (e) {
    // 概率极低的重码：换一个再来一次
    code = newCode();
    id = hashCode(code);
    await db.collection(COLLECTION).add({
      data: {
        _id: id,
        payload: '',
        rev: 0,
        createdAt: now,
        updatedAt: now
      }
    });
  }
  return { ok: true, code: code };
}

async function pull(code) {
  var doc = await getDoc(hashCode(code));
  if (!doc) {
    return { ok: true, exists: false };
  }
  return {
    ok: true,
    exists: true,
    payload: doc.payload || '',
    rev: Number(doc.rev) || 0,
    updatedAt: toMs(doc.updatedAt)
  };
}

async function push(code, data) {
  var payload = typeof data.payload === 'string' ? data.payload : '';
  if (!payload) {
    return { ok: false, error: '同步内容为空' };
  }
  if (payload.length > MAX_PAYLOAD) {
    return { ok: false, error: '同步数据过大，请先精简记录' };
  }

  var id = hashCode(code);
  var doc = await getDoc(id);
  if (!doc) {
    return { ok: false, code: 'notfound', error: '同步码不存在，请重新生成或核对' };
  }

  var hasData = !!(doc.payload && String(doc.payload).length > 0);
  var prev = data.prevUpdatedAt === undefined || data.prevUpdatedAt === null
    ? null : Number(data.prevUpdatedAt);
  var current = toMs(doc.updatedAt);
  // 云端已有更新版本时拒绝写入，让客户端重新拉取合并后再推
  if (hasData && (prev === null || prev !== current)) {
    return { ok: false, code: 'conflict', updatedAt: current };
  }

  await db.collection(COLLECTION).doc(id).update({
    data: {
      payload: payload,
      rev: (Number(doc.rev) || 0) + 1,
      updatedAt: db.serverDate()
    }
  });

  var fresh = await getDoc(id);
  return {
    ok: true,
    rev: fresh ? Number(fresh.rev) || 0 : 0,
    updatedAt: fresh ? toMs(fresh.updatedAt) : Date.now()
  };
}

async function remove(code) {
  try {
    await db.collection(COLLECTION).doc(hashCode(code)).remove();
  } catch (e) {
    return { ok: true };
  }
  return { ok: true };
}

async function handle(event) {
  var data = readEvent(event);
  var action = String(data.action || '');

  if (!action) {
    return { ok: false, error: '缺少操作类型' };
  }
  if (action === 'create') {
    return await create();
  }
  if (action === 'release') {
    return await releaseInfo();
  }

  var code = normalizeCode(data.code);
  if (!CODE_PATTERN.test(code)) {
    return { ok: false, error: '同步码格式不正确（20–64 位字母数字）' };
  }

  if (action === 'pull') {
    return await pull(code);
  }
  if (action === 'push') {
    return await push(code, data);
  }
  if (action === 'delete') {
    return await remove(code);
  }
  return { ok: false, error: '不支持的操作' };
}

exports.main = async function (event) {
  var httpMode = isHttp(event);
  if (httpMode && String((event && event.httpMethod) || '').toUpperCase() === 'OPTIONS') {
    return respond(event, { ok: true });
  }
  try {
    return respond(event, await handle(event));
  } catch (e) {
    var message = '云端同步失败，请稍后重试';
    if (e && e.message && e.message.indexOf('请求内容不是有效的 JSON') === 0) {
      message = e.message;
    } else if (e && /collection/i.test(e.message || '')) {
      message = '云数据库集合 sync_data 尚未创建';
    }
    return respond(event, { ok: false, error: message });
  }
};
