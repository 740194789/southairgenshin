/* ============================================================
   南空提瓦特小助手 前端逻辑（原生 JS，无构建步骤）
   核心：抽卡记录 + 原石 / 摩拉 / 抽数换算
   ============================================================ */
(function () {
    'use strict';

    var TOKEN_KEY = 'sg_token';
    var USER_KEY = 'sg_user';
    var GAME_KEY = 'sg_game';
    var UID_KEY = 'sg_uid_';

    /* 云同步：只在本机保存服务地址、同步码与同步时间 */
    var CLOUD_SERVICE_KEY = 'sg_cloud_service';
    var CLOUD_CODE_KEY = 'sg_cloud_code';
    var CLOUD_META_KEY = 'sg_cloud_meta';
    var CLOUD_AUTO_KEY = 'sg_cloud_auto';
    var CLOUD_DEFAULT_SERVICE = 'https://qq740194789-d5ghcyv7x748499f9.service.tcloudbase.com/syncStore';
    var cloudSyncing = false;

    /* 两套游戏的卡池、货币与文案配置 */
    var GAMES = {
        genshin: {
            key: 'genshin',
            switchLabel: '原神',
            fullName: '原神',
            title: '南空提瓦特小助手 · 原神数据记录',
            subtitle: '提瓦特数据记录 · Web / Mobile',
            heroSub: 'Wish Planner',
            pools: ['角色活动', '武器活动', '集录祈愿', '常驻'],
            itemTypes: ['角色', '武器'],
            currency: '原石',
            credit: '摩拉',
            fateLimited: '纠缠之缘',
            fateStandard: '相遇之缘',
            genesisCrystal: '创世结晶',
            threeStarType: '武器',
            charPool: '角色活动',
            weaponPool: '武器活动'
        },
        starrail: {
            key: 'starrail',
            switchLabel: '星穹铁道',
            fullName: '崩坏：星穹铁道',
            title: '南空提瓦特小助手 · 崩坏：星穹铁道记录',
            subtitle: '星穹列车数据记录 · Web / Mobile',
            heroSub: 'Warp Planner',
            pools: ['角色活动', '光锥活动', '联动', '常驻'],
            itemTypes: ['角色', '光锥'],
            currency: '星琼',
            credit: '信用点',
            fateLimited: '星轨专票',
            fateStandard: '星轨通票',
            genesisCrystal: '古老梦华',
            threeStarType: '光锥',
            charPool: '角色活动',
            weaponPool: '光锥活动'
        }
    };

    var state = {
        token: localStorage.getItem(TOKEN_KEY) || '',
        user: safeParse(localStorage.getItem(USER_KEY)),
        game: GAMES[localStorage.getItem(GAME_KEY)] ? localStorage.getItem(GAME_KEY) : 'genshin',
        profileUid: localStorage.getItem(UID_KEY + (localStorage.getItem(GAME_KEY) || 'genshin')) || '',
        profiles: [],
        profilesAll: { genshin: [], starrail: [] },
        view: 'dashboard',
        pages: { wishes: 1 },
        wishPool: '',
        wishOnlyFive: false,
        wishKeyword: '',
        wishStart: '',
        wishEnd: '',
        wishSelected: new Set()
    };

    var cache = { wishes: [] };

    var authMode = 'login';

    /* ---------------- 基础工具 ---------------- */

    function gameConfig() {
        return GAMES[state.game] || GAMES.genshin;
    }

    /* ---------------- UID 档案 ---------------- */

    function baseGameOf(game) {
        return String(game || '').split('#')[0] || 'genshin';
    }

    function uidForGame(base) {
        var game = baseGameOf(base);
        if (game === state.game) {
            return state.profileUid || '';
        }
        return localStorage.getItem(UID_KEY + game) || '';
    }

    /** 当前游戏的数据键：默认档案是 genshin，多 UID 是 genshin#100000000 */
    function profileGame() {
        var uid = state.profileUid || '';
        return uid ? state.game + '#' + uid : state.game;
    }

    function profileKeyOf(base) {
        var game = baseGameOf(base);
        var uid = uidForGame(game);
        return uid ? game + '#' + uid : game;
    }

    /* 卡池展示名：库内值保持不变，避免历史记录、备份与导入失效 */
    var POOL_LABELS = {
        '角色活动': '角色卡池',
        '武器活动': '武器卡池',
        '光锥活动': '光锥卡池'
    };

    function poolLabel(pool) {
        return POOL_LABELS[pool] || pool || '';
    }

    /* 常驻名单：用于自动判定五星是否 UP（与链接导入口径一致） */
    var STANDARD_ITEMS = {
        genshin: {
            characters: ['迪卢克', '琴', '莫娜', '七七', '刻晴', '提纳里', '迪希雅', '梦见月瑞希'],
            weapons: ['天空之刃', '天空之翼', '天空之傲', '天空之卷', '天空之脊', '阿莫斯之弓',
                '狼的末路', '风鹰剑', '四风原典', '和璞鸢']
        },
        starrail: {
            characters: ['姬子', '瓦尔特', '布洛妮娅', '克拉拉', '杰帕德', '彦卿', '白露'],
            weapons: ['银河铁道之夜', '无可取代的东西', '但战斗还未结束', '以世界之名',
                '制胜的瞬间', '于夜色中', '时节不居']
        }
    };

    /* 崩铁「星缘相邀」：角色 → 加入该名单的版本更新时间（此前只可能是当期 UP） */
    var XINGYUAN_JOINED = {
        // 3.2（2025-04-09）星缘相邀上线时的初始可选名单
        '符玄': '2025-04-09 06:00:00',
        '刃': '2025-04-09 06:00:00',
        '希儿': '2025-04-09 06:00:00',
        // 4.2（2026-04-22）名单扩充加入
        '云璃': '2026-04-22 06:00:00',
        '银枝': '2026-04-22 06:00:00',
        '银狼': '2026-04-22 06:00:00'
    };

    /** 统一成 yyyy-MM-dd HH:mm:ss，便于与加入时间比较 */
    function normalizedTime(value) {
        return String(value || '').replace('T', ' ').slice(0, 19);
    }

    /** 星缘相邀角色是否算 UP：加入名单之前抽到算 UP，之后算歪；不在名单返回 null */
    function xingyuanIsUp(name, wishTime) {
        var joined = XINGYUAN_JOINED[name];
        if (!joined) {
            return null;
        }
        var time = normalizedTime(wishTime);
        if (!time) {
            return false;
        }
        return time < joined;
    }

    function inferIsUp(game, pool, name, itemType, wishTime) {
        var standard = STANDARD_ITEMS[game];
        if (!standard || !name) {
            return false;
        }
        if (pool === '角色活动') {
            if (game === 'starrail') {
                if (standard.characters.indexOf(name) >= 0) {
                    return false;
                }
                var xingyuan = xingyuanIsUp(name, wishTime);
                return xingyuan === null ? true : xingyuan;
            }
            return standard.characters.indexOf(name) < 0;
        }
        if (pool === '武器活动' || pool === '光锥活动') {
            return standard.weapons.indexOf(name) < 0;
        }
        // 崩铁联动池：五星角色全部视为当期 UP
        if (pool === '联动') {
            return true;
        }
        return false;
    }

    function nameLists(game) {
        var characterMap = (window.SG_AVATARS || {})[game] || {};
        var weaponMap = (window.SG_WEAPON_ICONS || {})[game] || {};
        function sortNames(list) {
            return list.sort(function (a, b) {
                return a.localeCompare(b, 'zh-Hans-CN');
            });
        }
        return {
            characters: sortNames(Object.keys(characterMap)),
            weapons: sortNames(Object.keys(weaponMap))
        };
    }

    function inferItemType(game, name) {
        var lists = nameLists(game);
        if (lists.characters.indexOf(name) >= 0) {
            return GAMES[game].itemTypes[0];
        }
        if (lists.weapons.indexOf(name) >= 0) {
            return GAMES[game].itemTypes[1];
        }
        return null;
    }

    /* 主角：只在收藏「补充已有」中可选，抽卡记录不会出现 */
    var PROTAGONISTS = { genshin: '旅行者', starrail: '开拓者' };

    /* 四星角色名单：补充已有按类别选择时用于切分四星 / 五星角色 */
    var FOUR_STAR_CHARACTERS = {
        genshin: ['丽莎', '芭芭拉', '凯亚', '雷泽', '安柏', '香菱', '北斗', '行秋', '凝光', '菲谢尔',
            '班尼特', '诺艾尔', '重云', '迪奥娜', '砂糖', '辛焱', '罗莎莉亚', '烟绯', '托马', '早柚',
            '五郎', '九条裟罗', '鹿野院平藏', '绮良良', '云堇', '久岐忍', '柯莱', '多莉', '坎蒂丝',
            '莱依拉', '珐露珊', '瑶瑶', '米卡', '卡维', '琳妮特', '菲米尼', '夏洛蒂', '夏沃蕾',
            '嘉明', '赛索斯', '卡齐娜', '欧洛伦', '蓝砚', '伊安珊', '伊法', '塔利雅', '爱诺',
            '雅珂达', '叶洛亚', '布伦妮', '阿罗夏', '瓦列里'],
        starrail: ['三月七', '丹恒', '阿兰', '艾丝妲', '黑塔', '希露瓦', '娜塔莎', '佩拉', '桑博',
            '虎克', '玲可', '卢卡', '青雀', '停云', '素裳', '驭空', '桂乃芬', '雪衣', '寒鸦',
            '貊泽', '加拉赫', '米沙']
    };

    /** 在线图鉴拿到的星级优先（新角色也能自动归类），拿不到时退回内置四星名单 */
    function isFourStarCharacter(game, name) {
        var ranks = (CATALOG_RANKS || {})[game] || {};
        var rank = ranks[name];
        if (rank) {
            return Number(rank) === 4;
        }
        return (FOUR_STAR_CHARACTERS[game] || []).indexOf(name) >= 0;
    }

    function ownedNameOptions(game, category) {
        var lists = nameLists(game);
        if (category === 'weapons5') {
            return lists.weapons;
        }
        var wantFour = category === 'characters4';
        return lists.characters.filter(function (name) {
            return isFourStarCharacter(game, name) === wantFour;
        });
    }

    function $(selector, root) {
        return (root || document).querySelector(selector);
    }

    function $$(selector, root) {
        return Array.prototype.slice.call((root || document).querySelectorAll(selector));
    }

    function safeParse(text) {
        try {
            return text ? JSON.parse(text) : null;
        } catch (e) {
            return null;
        }
    }

    function esc(value) {
        return String(value === null || value === undefined ? '' : value)
            .replace(/[&<>"']/g, function (ch) {
                return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
            });
    }

    /* 所有日期时间文本框统一限制年份最多 4 位 */
    document.addEventListener('input', function (event) {
        var input = event.target;
        if (!input || !input.getAttribute || input.getAttribute('data-datetime') !== '1') {
            return;
        }
        var text = String(input.value || '');
        var match = /^(\d{4,})(.*)$/.exec(text);
        if (match && match[1].length > 4) {
            input.value = match[1].slice(0, 4) + match[2];
        }
    });

    function fmt(value) {
        var n = Number(value);
        if (!isFinite(n)) {
            return '0';
        }
        return n.toLocaleString('zh-CN');
    }

    function num(value) {
        if (value === null || value === undefined || value === '') {
            return '0';
        }
        var n = Number(value);
        return Number.isInteger(n) ? String(n) : n.toFixed(1);
    }

    /* ---------------- 养成经验（原神） ---------------- */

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

    /* 角色经验书只计算 1–90 级，90 级以上突破不消耗经验书 */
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

    /* 地脉衍出·启示之花：每次消耗 20 树脂，掉落数量随世界等级变化（区间来自官方观测数据） */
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
    var EXP_FLOWER_LEVEL_KEY = 'sg_exp_flower_wl';

    function expFlowerReward(level) {
        return EXP_FLOWER_REWARDS[toInt(level)] || EXP_FLOWER_REWARDS[8];
    }

    /** 单次经验花的经验区间与掉落文案 */
    function expFlowerPerRun(level) {
        var row = expFlowerReward(level);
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

    /** 还差 exp 经验时，需要打经验花的次数与树脂区间 */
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
            return '还需打 <strong>' + plan.minRuns + '</strong> 次经验花'
                + '（约 ' + fmt(plan.resinMin) + ' 树脂）';
        }
        return '还需打 <strong>' + plan.minRuns + '–' + plan.maxRuns + '</strong> 次经验花'
            + '（约 ' + fmt(plan.resinMin) + '–' + fmt(plan.resinMax) + ' 树脂）';
    }

    function expFlowerLevelOptionsHtml(selected) {
        var list = [];
        for (var level = 0; level <= 9; level += 1) {
            list.push('<option value="' + level + '"'
                + (level === toInt(selected) ? ' selected' : '') + '>世界等级 ' + level + '</option>');
        }
        return list.join('');
    }

    function expFlowerSavedLevel() {
        var saved = localStorage.getItem(EXP_FLOWER_LEVEL_KEY);
        return saved === null || saved === '' ? 8 : Math.max(0, Math.min(9, toInt(saved)));
    }

    function toInt(value) {
        var number = parseInt(value, 10);
        return isNaN(number) ? 0 : number;
    }

    function expBookTotal(resource) {
        return (toInt(resource.heroWit) * CHAR_ITEM_EXP.heroWit
            + toInt(resource.adventurerExp) * CHAR_ITEM_EXP.adventurerExp
            + toInt(resource.wandererAdvice) * CHAR_ITEM_EXP.wandererAdvice);
    }

    function artifactItemTotal(resource) {
        return (toInt(resource.sanctifyingUnction) * ART_ITEM_EXP.sanctifyingUnction
            + toInt(resource.sanctifyingEssence) * ART_ITEM_EXP.sanctifyingEssence);
    }

    function starText(rarity) {
        var count = Math.max(0, Math.min(5, Number(rarity) || 0));
        return new Array(count + 1).join('★');
    }

    function nowLocal() {
        var d = new Date();

        function pad(n) {
            return (n < 10 ? '0' : '') + n;
        }

        return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
            + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    }

    /** 统一成后端要求的 yyyy-MM-dd HH:mm:ss，单位数月份 / 日期 / 时间自动补零 */
    function toApiTime(value) {
        if (!value) {
            return null;
        }
        var text = String(value).trim().replace('T', ' ');
        var match = /^(\d{4})\D(\d{1,2})\D(\d{1,2})(?:\D+(\d{1,2})\D(\d{1,2})(?:\D(\d{1,2}))?)?/
            .exec(text);
        if (!match) {
            return text;
        }
        function pad(part) {
            var number = Number(part);
            return (number < 10 ? '0' : '') + number;
        }
        var result = match[1] + '-' + pad(match[2]) + '-' + pad(match[3]);
        if (match[4] === undefined) {
            return result + ' 00:00:00';
        }
        result += ' ' + pad(match[4]) + ':' + pad(match[5]);
        return result + ':' + (match[6] === undefined ? '00' : pad(match[6]));
    }

    var toastTimer = null;

    function toast(message, type) {
        var el = $('#toast');
        el.textContent = message;
        el.className = 'toast show' + (type === 'error' ? ' error' : '');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () {
            el.className = 'toast';
        }, 2400);
    }

    function guard(fn) {
        return Promise.resolve()
            .then(fn)
            .catch(function (err) {
                toast(err && err.message ? err.message : '操作失败', 'error');
            });
    }

    /* ---------------- 接口请求 ---------------- */

    function withGame(path, game) {
        if (path.indexOf('/api/') !== 0 || path.indexOf('/api/auth/') === 0) {
            return path;
        }
        var key;
        if (!game) {
            key = profileGame();
        } else if (String(game).indexOf('#') >= 0) {
            key = game;
        } else if (game === state.game) {
            key = profileGame();
        } else {
            key = game;
        }
        return path + (path.indexOf('?') >= 0 ? '&' : '?') + 'game=' + encodeURIComponent(key);
    }

    function api(path, options, game) {
        var opts = Object.assign({}, options || {});
        opts.headers = Object.assign({}, opts.headers || {});
        if (state.token) {
            opts.headers.Authorization = 'Bearer ' + state.token;
        }
        if (opts.body && typeof opts.body !== 'string') {
            opts.headers['Content-Type'] = 'application/json;charset=UTF-8';
            opts.body = JSON.stringify(opts.body);
        }

        return fetch(withGame(path, game), opts).catch(function () {
            // 浏览器网络层错误（服务未启动 / 连接被拒绝）统一转成可读提示
            throw new Error('无法连接服务器，请确认应用已启动后重试');
        }).then(function (res) {
            return res.text().then(function (text) {
                var payload = safeParse(text);
                if (res.status === 401) {
                    logout(true);
                    throw new Error((payload && payload.message) || '登录已失效，请重新登录');
                }
                if (!res.ok) {
                    var error = new Error((payload && payload.message) || ('请求失败（' + res.status + '）'));
                    error.code = (payload && payload.code) || res.status;
                    throw error;
                }
                if (payload && payload.code !== 0) {
                    var failure = new Error(payload.message || '请求失败');
                    failure.code = payload.code;
                    throw failure;
                }
                return payload ? payload.data : null;
            });
        });
    }

    /* ---------------- 登录 / 注册 ---------------- */

    function setAuthMode(mode) {
        authMode = mode;
        var isLogin = mode === 'login';
        $('#auth-nickname-field').hidden = isLogin;
        $('#auth-submit').textContent = isLogin ? '登 录' : '注 册';
        $('#auth-toggle').textContent = isLogin ? '没有账号？立即注册' : '已有账号？返回登录';
        $('#auth-forgot').hidden = !isLogin;
    }

    function resetAuthForm() {
        $('#auth-form').reset();
        setAuthMode('login');
    }

    function saveSession(data) {
        state.token = data.token;
        state.user = data.user;
        localStorage.setItem(TOKEN_KEY, state.token);
        localStorage.setItem(USER_KEY, JSON.stringify(state.user));
    }

    function logout(expired) {
        state.token = '';
        state.user = null;
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(USER_KEY);
        $('#app-view').hidden = true;
        $('#auth-view').hidden = false;
        resetAuthForm();
        if (expired) {
            toast('登录已失效，请重新登录', 'error');
        }
    }

    function enterApp() {
        $('#auth-view').hidden = true;
        $('#app-view').hidden = false;
        var name = (state.user && (state.user.nickname || state.user.username)) || '旅行者';
        $('#user-name').textContent = name;
        applyGameUI();
        loadAllProfiles(true).catch(function () {
            switchView('dashboard');
        });
    }

    function bindAuth() {
        $('#auth-toggle').addEventListener('click', function () {
            setAuthMode(authMode === 'login' ? 'register' : 'login');
        });
        $('#auth-forgot').addEventListener('click', function () {
            openForgotPassword();
        });

        $('#auth-form').addEventListener('submit', function (event) {
            event.preventDefault();
            var username = $('#auth-username').value.trim();
            var password = $('#auth-password').value;
            if (username.length < 3) {
                toast('账号至少 3 位', 'error');
                return;
            }
            if (password.length < 6) {
                toast('密码至少 6 位', 'error');
                return;
            }

            var isLogin = authMode === 'login';
            var body = { username: username, password: password };
            if (!isLogin) {
                body.nickname = $('#auth-nickname').value.trim();
            }

            var submit = $('#auth-submit');
            submit.disabled = true;
            api(isLogin ? '/api/auth/login' : '/api/auth/register', { method: 'POST', body: body })
                .then(function (data) {
                    saveSession(data);
                    if (!isLogin && data.recoveryCode) {
                        // 恢复码只在注册时返回一次，务必让用户先保存
                        return showRecoveryCode(data.recoveryCode).then(function () {
                            toast('注册成功');
                            enterApp();
                        });
                    }
                    toast(isLogin ? '欢迎回来' : '注册成功');
                    enterApp();
                    return null;
                })
                .catch(function (err) {
                    toast(err.message || '操作失败', 'error');
                })
                .then(function () {
                    submit.disabled = false;
                });
        });
    }

    /** 展示一次性恢复码（注册成功、设置里重新生成时共用） */
    function showRecoveryCode(code) {
        return openForm('保存账号恢复码', [
            { key: 'code', label: '恢复码', readonly: true, full: true }
        ], { code: code }, {
            hint: '忘记密码时需要「账号 + 恢复码」。请现在抄写或截图保存，关闭后不再显示；'
                + '也可以在「设置 · 账号安全」里重新生成。',
            submitText: '我已保存'
        });
    }

    /** 忘记密码：账号 + 恢复码 + 新密码，成功后直接登录 */
    function openForgotPassword() {
        return openForm('忘记密码', [
            { key: 'username', label: '账号', required: true, placeholder: '注册时的登录账号' },
            { key: 'recoveryCode', label: '恢复码', required: true, placeholder: 'XXXX-XXXX-XXXX-XXXX' },
            { key: 'newPassword', label: '新密码', type: 'password', required: true, placeholder: '至少 6 位' }
        ], {}, {
            hint: '恢复码在注册成功时显示过一次；如果没保存，可以先登录后在「设置 · 账号安全」重新生成。',
            submitText: '重置并登录'
        }).then(function (values) {
            if (!values) {
                return null;
            }
            var username = String(values.username || '').trim();
            var code = String(values.recoveryCode || '').trim();
            var password = String(values.newPassword || '');
            if (username.length < 3) {
                toast('账号至少 3 位', 'error');
                return null;
            }
            if (!code) {
                toast('请输入恢复码', 'error');
                return null;
            }
            if (password.length < 6) {
                toast('密码至少 6 位', 'error');
                return null;
            }
            return api('/api/auth/reset-password', {
                method: 'POST',
                body: { username: username, recoveryCode: code, newPassword: password }
            });
        }).then(function (data) {
            if (!data) {
                return null;
            }
            saveSession(data);
            toast('密码已重置，已自动登录');
            enterApp();
            return null;
        }).catch(function (err) {
            toast(err.message || '重置失败', 'error');
            return null;
        });
    }

    /* ---------------- 视图切换 ---------------- */

    function switchView(view) {
        state.view = view;
        document.body.dataset.view = view;
        $$('.nav-btn').forEach(function (btn) {
            btn.classList.toggle('active', btn.dataset.view === view);
        });
        $$('.tab-btn').forEach(function (btn) {
            btn.classList.toggle('active', btn.dataset.view === view);
        });
        ['dashboard', 'stats', 'achievements', 'wishes', 'collection', 'settings'].forEach(function (name) {
            $('#view-' + name).hidden = name !== view;
        });

        var main = $('.main');
        if (main) {
            main.scrollTop = 0;
        }

        var loaders = {
            dashboard: loadDashboard,
            stats: loadStats,
            achievements: loadAchievements,
            wishes: loadWishes,
            collection: loadCollection,
            settings: loadSettings
        };
        loaders[view]();
    }

    function emptyHtml(text) {
        return '<p class="empty">' + esc(text) + '</p>';
    }

    /** 页面内的模块分组标题：统一各页面的层级与间距 */
    function sectionHeadHtml(title, hint) {
        return '<div class="section-head"><h3>' + esc(title) + '</h3>'
            + (hint ? '<span>' + esc(hint) + '</span>' : '') + '</div>';
    }

    function errorHtml(error) {
        return '<p class="empty">' + esc(error && error.message ? error.message : '加载失败') + '</p>'
            + '<div class="panel-actions error-retry">'
            + '<button class="btn btn-outline btn-sm" type="button" data-retry="1">重试</button></div>';
    }

    function pagerHtml(data) {
        if (!data || !data.total) {
            return '';
        }
        var page = data.page || 1;
        var pages = Math.max(data.pages || 1, 1);
        return '<button class="btn btn-text" type="button" data-page="' + (page - 1) + '"'
            + (page <= 1 ? ' disabled' : '') + '>上一页</button>'
            + '<span>第 ' + page + ' / ' + pages + ' 页 · 共 ' + data.total + ' 条</span>'
            + '<button class="btn btn-text" type="button" data-page="' + (page + 1) + '"'
            + (page >= pages ? ' disabled' : '') + '>下一页</button>';
    }

    /* ---------------- 概览 ---------------- */

    function statCard(label, value, extra, tone) {
        return '<div class="stat-card' + (tone ? ' tone-' + tone : '') + '">'
            + '<div class="stat-label">' + esc(label) + '</div>'
            + '<div class="stat-value">' + esc(value) + '</div>'
            + '<div class="stat-extra">' + esc(extra) + '</div>'
            + '</div>';
    }

    /* 桑多涅主题资源图标：瓷器白 / 银灰 / 猩红宝石质感，统一走内联 SVG */
    var TILE_ICONS = {
        gem: '<path d="M12 2.8l5.3 3.7 2 6.6L12 21.2 4.7 13.1l2-6.6z"/><path d="M12 2.8v18.4"/><path d="M6.7 6.5h10.6"/>',
        coin: '<circle cx="12" cy="12" r="7.6"/><circle cx="12" cy="12" r="3.4"/><path d="M12 4.4v2.6M12 17v2.6M4.4 12h2.6M17 12h2.6"/>',
        fate: '<circle cx="12" cy="12" r="7.8"/><path d="M12 5.8l1.6 3.6 3.9.5-2.9 2.7.8 3.8-3.4-1.9-3.4 1.9.8-3.8-2.9-2.7 3.9-.5z"/>',
        fateStandard: '<path d="M12 3.2l1.9 5.9 5.9 1.9-5.9 1.9L12 18.8l-1.9-5.9L4.2 11l5.9-1.9z"/><path d="M12 18.8v2.6"/>',
        crystal: '<path d="M12 2.6l5.8 6.1-2.3 10.6L12 21.4l-3.5-2.1L6.2 8.7z"/><path d="M6.2 8.7h11.6M12 2.6v18.8M8.5 8.7L12 21.4l3.5-12.7"/>'
    };

    function tileGlyph(key) {
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"'
            + ' stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">'
            + (TILE_ICONS[key] || '') + '</svg>';
    }

    function resourceTile(icon, label, value, extra) {
        return '<article class="inventory-tile">'
            + '<span class="tile-glyph" aria-hidden="true">' + tileGlyph(icon) + '</span>'
            + '<span class="tile-label">' + esc(label) + '</span>'
            + '<strong class="tile-value">' + esc(fmt(value)) + '</strong>'
            + '<span class="tile-note">' + esc(extra) + '</span>'
            + '</article>';
    }

    function ledgerItem(label, value, note, highlight) {
        return '<div class="ledger-item' + (highlight ? ' highlight' : '') + '">'
            + '<span class="ledger-label">' + esc(label) + '</span>'
            + '<strong class="ledger-value">' + esc(value) + '</strong>'
            + '<span class="ledger-note">' + esc(note) + '</span>'
            + '</div>';
    }

    function avatarHtml(item) {
        if (!item) {
            return '';
        }
        var isCharacter = item.itemType === '角色';
        var map = isCharacter
            ? (window.SG_AVATARS || {})[state.game]
            : (window.SG_WEAPON_ICONS || {})[state.game];
        var url = map ? map[item.itemName] : '';
        if (!url) {
            return '';
        }
        return '<img class="char-avatar" src="' + esc(url) + '" alt="" loading="lazy"'
            + ' onerror="this.remove()"/>';
    }

    function miniWishes(list) {
        if (!list || !list.length) {
            return emptyHtml('还没有抽卡记录');
        }
        return '<div class="mini-list">' + list.map(function (item) {
            var time = (item.wishTime || '').slice(5, 16);
            var rarity = Number(item.rarity) || 3;
            return '<div class="mini-item rarity-' + rarity + '">'
                + '<span class="name">' + avatarHtml(item)
                + '<span class="stars">' + starText(item.rarity) + '</span>'
                + esc(item.itemName) + '</span>'
                + (rarity >= 5 && item.pool
                    ? '<span class="mini-meta">' + esc(poolLabel(item.pool)) + ' · ' + (item.pityCount || 1) + ' 抽</span>'
                    : '')
                + '<span class="time">' + esc(time) + '</span>'
                + '</div>';
        }).join('') + '</div>';
    }

    function capturePanelHtml(data) {
        if (state.game !== 'genshin') {
            return '';
        }
        var count = data.captureLossCount || 0;
        var percent = Math.min(100, Math.round(count / 3 * 100));
        var remaining = data.captureRemaining || 0;
        var rate = data.captureNextUpRate || 50;
        var status = data.captureGuaranteed
            ? '明光计数已满：下一次小保底必定为当期 UP'
            : (count === 0
                ? '当前小保底：下次五星 50% 为当期 UP'
                : '明光计数 ' + count + '：下次小保底 UP 概率约 ' + rate + '%');

        return '<section class="panel capture-panel">'
            + '<h3>捕获明光<span class="pool-tag">角色活动 · 原神</span></h3>'
            + '<div class="pity-bar"><span style="width:' + percent + '%"></span></div>'
            + '<div class="pity-line">'
            + '<span>明光计数 <strong>' + count + ' / 3</strong></span>'
            + '<span>距必定捕获还差 <strong>' + remaining + ' 次</strong></span>'
            + '</div>'
            + '<p class="pity-note">' + esc(status) + '</p>'
            + '<p class="pity-note">角色池五星 ' + data.characterFiveStarWishes + ' 次，UP '
            + data.characterUpWishes + ' 次（UP 率 ' + data.characterUpRate + '%）</p>'
            + '<p class="pity-note">规则：歪一次计数 +1、没歪 -1；计数到 3 后下一次小保底必定 UP，'
            + '触发后计数重置为 1（含捕获明光综合 UP 率约 55%）。</p>'
            + '</section>';
    }

    function poolStatsPanelHtml(data, active) {
        var all = data.poolStats || [];
        var list = active
            ? all.filter(function (item) { return item.pool === active; })
            : all;
        if (!list.length) {
            return '';
        }

        function guaranteeText(pool) {
            if (pool === '集录祈愿') {
                return '命定值满 · 下次必定定轨物品';
            }
            if (pool === '武器活动') {
                return '命定值满 · 下次必定定轨武器';
            }
            return '大保底 · 下次必定 UP';
        }

        return '<section class="panel pool-stats-panel">'
            + '<h3>卡池保底统计<span class="pool-tag">'
            + esc(active ? poolLabel(active) : '保底 · 出货') + '</span></h3>'
            + '<div class="pool-stat-list">'
            + list.map(function (item) {
                var percent = item.cap > 0
                    ? Math.min(100, Math.round(item.currentPity / item.cap * 100)) : 0;
                return '<div class="pool-stat">'
                    + '<div class="pool-stat-head">'
                    + '<span class="pool-tag">' + esc(poolLabel(item.pool)) + '</span>'
                    + '<span class="pool-stat-pity">已垫 ' + item.currentPity + ' / ' + item.cap + ' 抽</span>'
                    + '</div>'
                    + '<div class="pity-bar"><span style="width:' + percent + '%"></span></div>'
                    + '<div class="pool-stat-meta">'
                    + '<span>五星 ' + item.fiveStarCount + ' 次</span>'
                    + '<span>平均 ' + item.avgFiveStarPity + ' 抽</span>'
                    + '<span>距保底 ' + item.pullsToPity + ' 抽</span>'
                    + (item.upGuaranteed
                        ? '<span class="pool-tag up">' + esc(guaranteeText(item.pool)) + '</span>'
                        : '')
                    + '</div>'
                    + (item.pool === '武器活动' && state.game === 'genshin'
                        ? fateRowHtml(item) : '')
                    + '</div>';
            }).join('')
            + '</div></section>';
    }

    var WEAPON_TARGET_KEY = 'sg_weapon_target_';

    function weaponTargetName() {
        try {
            return localStorage.getItem(WEAPON_TARGET_KEY + state.game) || '';
        } catch (e) {
            return '';
        }
    }

    /** 当期武器池的 UP 五星武器：来自实时 / 内置卡池日历，无法识别时返回空 */
    function currentWeaponNames() {
        if (state.game !== 'genshin') {
            return [];
        }
        var info = calendarInfo(cache.calendar);
        var phase = info.current && info.current.phase;
        if (!phase) {
            return [];
        }
        var names = [];
        (phase.banners || []).forEach(function (banner) {
            if (typeof banner === 'string') {
                return;
            }
            var pool = banner.pool;
            var name = banner.name;
            if (pool === '武器活动' && name && name !== '武器活动' && names.indexOf(name) < 0) {
                names.push(name);
            }
        });
        return names;
    }

    /** 原神武器池的定轨目标与命定值：目标仅本地记录，用于提示 */
    function fateRowHtml(item) {
        var weapons = currentWeaponNames();
        if (!weapons.length) {
            weapons = nameLists(state.game).weapons;
        }
        var target = weaponTargetName();
        if (target && weapons.indexOf(target) < 0) {
            weapons = weapons.concat(target);
        }
        var points = Number(item.fatePoints) || 0;
        var options = '<option value="">选择定轨目标</option>' + weapons.map(function (name) {
            return '<option value="' + esc(name) + '"'
                + (target === name ? ' selected' : '') + '>' + esc(name) + '</option>';
        }).join('');
        return '<div class="fate-row">'
            + '<select class="input fate-target" id="fate-target">' + options + '</select>'
            + '<span class="pool-tag' + (points > 0 ? ' up' : '') + '">命定值 ' + points + ' / 1</span>'
            + '<span class="fate-note">'
            + (points > 0
                ? (target ? '下次五星必定定轨「' + esc(target) + '」' : '下次五星必定定轨')
                : (target ? '目标「' + esc(target) + '」：未命中定轨后命定值 +1' : '未选择定轨目标'))
            + '</span></div>';
    }

    /** 统计视图的委托事件：定轨目标选择后写入本机 */
    function bindStatsDelegates(hostId) {
        var host = $('#' + (hostId || 'view-stats'));
        if (!host || host.getAttribute('data-fate-bound') === '1') {
            return;
        }
        host.setAttribute('data-fate-bound', '1');
        host.addEventListener('change', function (event) {
            var target = event.target;
            if (!target || target.id !== 'fate-target') {
                return;
            }
            try {
                localStorage.setItem(WEAPON_TARGET_KEY + state.game, target.value);
            } catch (e) {
                /* 忽略隐私模式下的写入失败 */
            }
            toast(target.value ? '定轨目标已设为 ' + target.value : '已清除定轨目标');
            var host = $('#stats-pity-content');
            if (host && cache.stats) {
                host.innerHTML = statsPityContentHtml(cache.stats,
                    resolveStatsPool(cache.stats, cache.statsPools[state.game]));
            }
        });
    }

    /* ---------------- 抽卡期望 ---------------- */

    /* 保底分析的卡池筛选：只列出有记录 / 有保底数据的卡池 */
    function statsPoolOptions(data) {
        return (data.poolStats || []).map(function (item) {
            return { key: item.pool, label: poolLabel(item.pool) };
        });
    }

    /** 当前选中的卡池：缓存值不在列表里时退回第一个卡池，没有卡池时返回空串 */
    function resolveStatsPool(data, value) {
        var options = statsPoolOptions(data || {});
        var exists = options.some(function (option) {
            return option.key === value;
        });
        if (exists) {
            return value;
        }
        return options.length ? options[0].key : '';
    }

    function statsPoolFilterHtml(data, active) {
        return '<div class="pull-pools stats-pool-filter" id="stats-pool-filter">'
            + statsPoolOptions(data).map(function (option) {
                return '<button class="pull-pool' + (option.key === active ? ' active' : '') + '"'
                    + ' type="button" data-pool="' + esc(option.key) + '">'
                    + esc(option.label) + '</button>';
            }).join('') + '</div>';
    }

    function statsPityContentHtml(data, active) {
        var g = gameConfig();
        // 捕获明光只跟角色卡池有关
        var showCapture = state.game === 'genshin' && active === g.charPool;
        return (showCapture ? capturePanelHtml(data) : '') + poolStatsPanelHtml(data, active);
    }

    var EXPECT_KEY = 'sg_expect_';

    /* 官方 / 社区通行估算值 */
    var EXPECT_MODEL = {
        fiveStarAvg: 62.5,
        weaponFiveStarAvg: 53.3,
        genshinCharUpRate: 0.55,
        starrailCharUpRate: 0.5,
        starrailWeaponUpRate: 0.75,
        genshinWeaponFives: 2
    };

    function expectPrefs() {
        var raw = safeParse(localStorage.getItem(EXPECT_KEY + state.game)) || {};
        var days = raw.days === undefined ? 21 : Number(raw.days);
        return {
            c: Math.max(0, Math.min(6, Number(raw.c) || 0)),
            r: Math.max(0, Math.min(5, Number(raw.r) || 0)),
            mode: raw.mode === 'theory' ? 'theory' : 'history',
            days: isFinite(days) ? Math.max(0, Math.min(365, Math.round(days))) : 21
        };
    }

    function saveExpectPrefs(prefs) {
        try {
            localStorage.setItem(EXPECT_KEY + state.game, JSON.stringify(prefs));
        } catch (e) {
            /* 忽略隐私模式下的写入失败 */
        }
    }

    function poolStatOf(data, pool) {
        var list = data.poolStats || [];
        for (var i = 0; i < list.length; i++) {
            if (list[i].pool === pool) {
                return list[i];
            }
        }
        return null;
    }

    /**
     * 把五星记录按卡池累计成「UP 周期」样本：从上次 UP 到这次 UP 一共花了多少抽
     * （含中间歪掉的五星），与后端口径一致。
     */
    function upCycleSamples(records, pools) {
        var cycles = [];
        var acc = 0;
        (records || []).forEach(function (record) {
            if (Number(record.rarity) !== 5 || pools.indexOf(record.pool) < 0) {
                return;
            }
            acc += Number(record.pityCount) || 0;
            if (record.isUp === true) {
                if (acc > 0) {
                    cycles.push(acc);
                }
                acc = 0;
            }
        });
        return cycles;
    }

    /** 线性插值分位数，用于从往期样本得到区间。 */
    function percentile(values, p) {
        if (!values.length) {
            return 0;
        }
        var sorted = values.slice().sort(function (a, b) {
            return a - b;
        });
        if (sorted.length === 1) {
            return sorted[0];
        }
        var index = (sorted.length - 1) * p;
        var low = Math.floor(index);
        var high = Math.ceil(index);
        var weight = index - low;
        return sorted[low] * (1 - weight) + sorted[high] * weight;
    }

    /**
     * 目标（角色 c 命 + 武器 r 精炼）的抽数期望。
     * theory：按平均五星抽数与 UP 概率推算单点期望；
     * history：用往期 UP 周期样本的 25%–75% 分位得到区间。
     * 首个 UP 会先抵扣当前保底进度；已有大保底时首个 UP 只需一个五星。
     */
    function expectationPlan(data, prefs) {
        var g = gameConfig();
        var isSR = state.game === 'starrail';
        var charPool = poolStatOf(data, g.charPool);
        var weaponPool = poolStatOf(data, g.weaponPool);
        var charPity = charPool ? Math.max(0, charPool.currentPity || 0) : 0;
        var weaponPity = weaponPool ? Math.max(0, weaponPool.currentPity || 0) : 0;
        var charGuaranteed = !!(charPool && charPool.upGuaranteed);
        var weaponGuaranteed = !!(weaponPool && weaponPool.upGuaranteed);

        var charRate = isSR ? EXPECT_MODEL.starrailCharUpRate : EXPECT_MODEL.genshinCharUpRate;
        var charUnitTheory = EXPECT_MODEL.fiveStarAvg * (1 + (1 - charRate));
        var weaponUnitTheory = isSR
            ? EXPECT_MODEL.weaponFiveStarAvg * (1 + (1 - EXPECT_MODEL.starrailWeaponUpRate))
            : EXPECT_MODEL.weaponFiveStarAvg * EXPECT_MODEL.genshinWeaponFives;

        var charSamples = Number(data.characterUpSamples) || 0;
        var weaponSamples = Number(data.weaponUpSamples) || 0;
        var charCycles = upCycleSamples(data.fiveStarRecords, [g.charPool]);
        var weaponCycles = upCycleSamples(data.fiveStarRecords, [g.weaponPool]);
        var historyReady = charCycles.length >= 2 && data.characterUpAvgPity > 0;
        var useHistory = prefs.mode === 'history' && historyReady;
        var weaponHistory = useHistory && weaponCycles.length >= 2 && data.weaponUpAvgPity > 0;

        var charUnitLow;
        var charUnitHigh;
        if (useHistory) {
            charUnitLow = percentile(charCycles, 0.25);
            charUnitHigh = percentile(charCycles, 0.75);
        } else {
            charUnitLow = charUnitTheory;
            charUnitHigh = charUnitTheory;
        }

        var weaponUnitLow;
        var weaponUnitHigh;
        if (weaponHistory) {
            weaponUnitLow = percentile(weaponCycles, 0.25);
            weaponUnitHigh = percentile(weaponCycles, 0.75);
        } else {
            weaponUnitLow = weaponUnitTheory;
            weaponUnitHigh = weaponUnitTheory;
        }

        var charFirstLow = Math.max(1, (charGuaranteed ? EXPECT_MODEL.fiveStarAvg : charUnitLow) - charPity);
        var charFirstHigh = Math.max(1, (charGuaranteed ? EXPECT_MODEL.fiveStarAvg : charUnitHigh) - charPity);
        var charCostLow = charFirstLow + prefs.c * charUnitLow;
        var charCostHigh = charFirstHigh + prefs.c * charUnitHigh;

        var weaponCostLow = 0;
        var weaponCostHigh = 0;
        if (prefs.r > 0) {
            var weaponFirstLow = Math.max(1, (weaponGuaranteed ? EXPECT_MODEL.weaponFiveStarAvg : weaponUnitLow)
                - weaponPity);
            var weaponFirstHigh = Math.max(1, (weaponGuaranteed ? EXPECT_MODEL.weaponFiveStarAvg : weaponUnitHigh)
                - weaponPity);
            weaponCostLow = weaponFirstLow + (prefs.r - 1) * weaponUnitLow;
            weaponCostHigh = weaponFirstHigh + (prefs.r - 1) * weaponUnitHigh;
        }

        return {
            totalLow: Math.max(1, Math.round(charCostLow + weaponCostLow)),
            totalHigh: Math.max(1, Math.round(charCostHigh + weaponCostHigh)),
            charCostLow: charCostLow,
            charCostHigh: charCostHigh,
            weaponCostLow: weaponCostLow,
            weaponCostHigh: weaponCostHigh,
            charUnitLow: charUnitLow,
            charUnitHigh: charUnitHigh,
            weaponUnitLow: weaponUnitLow,
            weaponUnitHigh: weaponUnitHigh,
            charPity: charPity,
            weaponPity: weaponPity,
            charGuaranteed: charGuaranteed,
            weaponGuaranteed: weaponGuaranteed,
            useHistory: useHistory,
            historyReady: historyReady,
            weaponHistory: weaponHistory,
            charSamples: charSamples,
            weaponSamples: weaponSamples,
            available: data.resource.totalPulls || 0,
            dailyPrimogems: data.resource.dailyPrimogems || 0,
            currencyPerPull: data.resource.primogemsPerPull || 160
        };
    }

    function expectStepper(kind, value, min, max, unit) {
        return '<div class="expect-stepper">'
            + '<button class="expect-step" type="button" data-step="' + kind + '" data-dir="-1"'
            + (value <= min ? ' disabled' : '') + ' aria-label="减少">−</button>'
            + '<strong class="expect-step-value">' + value + '<em>' + unit + '</em></strong>'
            + '<button class="expect-step" type="button" data-step="' + kind + '" data-dir="1"'
            + (value >= max ? ' disabled' : '') + ' aria-label="增加">＋</button>'
            + '</div>';
    }

    /** 把上下限渲染成「A–B」或单个数（上下限相同时）。 */
    function rangeText(low, high) {
        var lo = Math.max(0, Math.round(low));
        var hi = Math.max(lo, Math.round(high));
        return hi > lo ? fmt(lo) + '–' + fmt(hi) : fmt(lo);
    }

    /** 攒抽规划：按「每天可攒原石 + 卡池剩余天数」估算到期时能否攒够目标。 */
    function plannerHtml(plan, prefs) {
        var g = gameConfig();
        var unit = plan.currencyPerPull || 160;
        var dailyPrimogems = Math.max(0, Math.round(Number(plan.dailyPrimogems) || 0));
        var dailyPulls = dailyPrimogems / unit;
        var income = Math.round(dailyPulls * prefs.days * 10) / 10;
        var projected = Math.round((plan.available + income) * 10) / 10;
        var gapHigh = Math.max(0, plan.totalHigh - projected);
        var gapLow = Math.max(0, plan.totalLow - projected);
        var percent = plan.totalHigh > 0
            ? Math.min(100, Math.round(projected / plan.totalHigh * 100)) : 100;
        var enoughHigh = projected >= plan.totalHigh;
        var enoughLow = projected >= plan.totalLow;

        var status;
        if (enoughHigh) {
            status = '到期预计 <strong>' + num(projected) + '</strong> 抽，已达到区间上限，余 '
                + num(projected - plan.totalHigh) + ' 抽';
        } else if (enoughLow) {
            status = '到期预计 <strong>' + num(projected) + '</strong> 抽，达到区间下限，距上限还差 '
                + num(gapHigh) + ' 抽';
        } else {
            status = '到期预计 <strong>' + num(projected) + '</strong> 抽，还差 '
                + (gapHigh > gapLow ? num(gapLow) + '–' + num(gapHigh) : num(gapHigh)) + ' 抽';
        }

        var advice = '';
        if (gapHigh > 0) {
            var parts = [];
            if (prefs.days > 0) {
                parts.push('每天需攒 ' + fmt(Math.ceil(gapHigh * unit / prefs.days)) + ' ' + g.currency);
            }
            if (dailyPrimogems > 0) {
                var needDays = Math.ceil(gapHigh * unit / dailyPrimogems);
                var eta = new Date(Date.now() + needDays * 86400000);
                parts.push('还需 ' + needDays + ' 天（约 ' + eta.getFullYear() + '-'
                    + ('0' + (eta.getMonth() + 1)).slice(-2) + '-' + ('0' + eta.getDate()).slice(-2) + '）');
            }
            advice = parts.join(' · ');
        } else {
            advice = '保持当前节奏即可，不必额外投入。';
        }

        return '<div class="expect-planner">'
            + '<div class="planner-head"><strong>攒抽规划</strong>'
            + '<span>按卡池剩余天数估算到期可抽</span></div>'
            + '<div class="planner-fields">'
            + '<label class="planner-field"><span>每天可攒</span>'
            + '<input id="plan-daily" type="number" min="0" max="999999" step="10" value="'
            + dailyPrimogems + '"/><em>' + esc(g.currency) + '</em></label>'
            + '<label class="planner-field"><span>卡池还剩</span>'
            + '<input id="plan-days" type="number" min="0" max="365" step="1" value="'
            + prefs.days + '"/><em>天</em></label>'
            + '</div>'
            + '<p class="planner-rate">≈ <strong>' + num(dailyPulls) + '</strong> 抽/天 · '
            + prefs.days + ' 天共 +<strong>' + fmt(dailyPrimogems * prefs.days) + '</strong> '
            + esc(g.currency) + '（每天自动计入资源）</p>'
            + '<div class="planner-numbers">'
            + '<div><span>当前可抽</span><strong>' + fmt(plan.available) + '</strong></div>'
            + '<div><span>期间可得</span><strong>+' + num(income) + '</strong></div>'
            + '<div><span>到期合计</span><strong>' + num(projected) + '</strong></div>'
            + '</div>'
            + '<div class="expect-bar' + (enoughHigh ? ' done' : '') + '">'
            + '<span style="width:' + percent + '%"></span></div>'
            + '<p class="expect-compare">' + status + '</p>'
            + '<p class="expect-note">' + esc(advice)
            + '（目标按当前' + esc(g.currency) + '储备折算，不含版本活动等临时收入。）</p>'
            + '</div>';
    }

    /* ---------------- 版本 / 卡池日历（内置数据） ---------------- */

    function dateOnly(value) {
        return String(value || '').slice(0, 10);
    }

    function parseDateOnly(text) {
        var parts = dateOnly(text).split('-');
        if (parts.length !== 3) {
            return null;
        }
        var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
        return isNaN(d.getTime()) ? null : d;
    }

    function daysUntil(text) {
        var end = parseDateOnly(text);
        if (!end) {
            return 0;
        }
        var now = new Date();
        var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        return Math.round((end.getTime() - today.getTime()) / 86400000);
    }

    function flatCalendarPhases(calendar) {
        var list = [];
        ((calendar && calendar.versions) || []).forEach(function (version) {
            (version.phases || []).forEach(function (phase) {
                list.push({ version: version.version, phase: phase });
            });
        });
        return list;
    }

    function calendarInfo(calendar) {
        var today = dateOnly(nowLocal());
        var list = flatCalendarPhases(calendar);
        for (var i = 0; i < list.length; i++) {
            if (list[i].phase.start <= today && today <= list[i].phase.end) {
                return { current: list[i], next: list[i + 1] || null };
            }
        }
        for (var j = 0; j < list.length; j++) {
            if (list[j].phase.start > today) {
                return { current: null, next: list[j] };
            }
        }
        return { current: null, next: null };
    }

    function calendarRowHtml(item, current, unit) {
        var g = gameConfig();
        var phase = item.phase;
        var left = Math.max(0, daysUntil(phase.end));
        var income = Number(phase.incomePrimogems) || 0;
        var names = (phase.banners || []).map(function (banner) {
            return typeof banner === 'string' ? banner : (banner && banner.name) || '';
        }).filter(function (name) {
            return name;
        }).join(' / ');
        return '<div class="calendar-row' + (current ? ' is-current' : '') + '">'
            + '<span class="calendar-badge">' + (current ? '进行中' : '下一期') + '</span>'
            + '<div class="calendar-body">'
            + '<strong>' + esc(item.version) + ' · ' + esc(phase.name || '') + '</strong>'
            + '<span>' + esc(dateOnly(phase.start)) + ' ~ ' + esc(dateOnly(phase.end))
            + ' · ' + (current ? '剩余 ' : '还有 ') + left + ' 天</span>'
            + (names ? '<span>' + esc(names) + '</span>' : '')
            + (income > 0
                ? '<span>本期预估 +' + fmt(income) + ' ' + esc(g.currency)
                    + ' ≈ ' + num(income / unit) + ' 抽</span>'
                : '')
            + '</div>'
            + (current
                ? '<button class="btn btn-outline btn-sm" type="button" id="calendar-use-days"'
                    + ' data-days="' + left + '">用剩余 ' + left + ' 天</button>'
                : '')
            + '</div>';
    }

    function calendarPanelHtml(calendar, unit) {
        if (!calendar || !(calendar.versions || []).length) {
            return '';
        }
        var info = calendarInfo(calendar);
        var rows = '';
        if (info.current) {
            rows += calendarRowHtml(info.current, true, unit);
        }
        if (info.next) {
            rows += calendarRowHtml(info.next, false, unit);
        }
        if (!rows) {
            rows = '<p class="panel-desc">当前没有进行中或即将开始的卡池。</p>';
        }
        var live = !!calendar._live;
        return '<section class="panel calendar-panel">'
            + '<h3>卡池日历<span class="pool-tag">' + (live ? '实时' : '内置') + ' · '
            + esc(dateOnly(calendar.updatedAt) || '未标注') + '</span></h3>'
            + '<div class="calendar-list">' + rows + '</div>'
            + '<p class="panel-desc">' + esc(calendar.note || '按官方公告维护版本与卡池时间。') + '</p>'
            + '<div class="panel-actions"><button class="btn btn-outline btn-sm"'
            + ' id="calendar-live" type="button">联网更新卡池</button></div>'
            + '</section>';
    }

    var LIVE_CALENDAR_KEY = 'sg_calendar_live_';

    /** 读取 24 小时内的实时卡池缓存 */
    function loadLiveCalendar(game) {
        var cached = safeParse(localStorage.getItem(LIVE_CALENDAR_KEY + game));
        if (!cached || !cached.data || !cached.data.versions) {
            return null;
        }
        if (Date.now() - (Number(cached.savedAt) || 0) > 24 * 3600 * 1000) {
            return null;
        }
        var data = cached.data;
        data._live = true;
        return data;
    }

    function refreshLiveCalendar() {
        return api('/api/calendar/live').then(function (live) {
            if (!live || !(live.versions || []).length) {
                throw new Error('官方公告里没有可用卡池');
            }
            live._live = true;
            try {
                localStorage.setItem(LIVE_CALENDAR_KEY + state.game,
                    JSON.stringify({ savedAt: Date.now(), data: live }));
            } catch (e) {
                /* 忽略隐私模式下的写入失败 */
            }
            toast('卡池日历已更新（官方公告）');
            loadStats();
        });
    }

    function bindCalendar(data) {
        var liveBtn = $('#calendar-live');
        if (liveBtn) {
            liveBtn.addEventListener('click', function () {
                guard(refreshLiveCalendar);
            });
        }
        var btn = $('#calendar-use-days');
        if (!btn) {
            return;
        }
        btn.addEventListener('click', function () {
            var days = Math.max(0, Math.min(365, Math.round(Number(btn.getAttribute('data-days')) || 0)));
            var prefs = expectPrefs();
            prefs.days = days;
            saveExpectPrefs(prefs);
            var host = $('.expect-panel');
            if (host) {
                host.outerHTML = expectationPanelHtml(data);
                bindExpectation(data);
            }
            toast('已填入卡池剩余 ' + days + ' 天');
        });
    }

    function expectationPanelHtml(data) {
        var g = gameConfig();
        var prefs = expectPrefs();
        var plan = expectationPlan(data, prefs);
        var historyOn = plan.useHistory;
        var targetName = 'C' + prefs.c + (prefs.r > 0 ? ' + R' + prefs.r : '');
        var totalLow = plan.totalLow;
        var totalHigh = plan.totalHigh;
        var isRange = totalHigh > totalLow;
        var available = plan.available;
        var enough = available >= totalHigh;
        var percent = Math.min(100, Math.round(available / totalHigh * 100));

        var compareText;
        if (enough) {
            compareText = '当前可抽 <strong>' + fmt(available) + '</strong> 抽 · 已足够（按区间上限），余 <strong>'
                + fmt(available - totalHigh) + '</strong> 抽';
        } else if (available >= totalLow) {
            compareText = '当前可抽 <strong>' + fmt(available) + '</strong> 抽 · 已达到区间下限，按上限还差 <strong>'
                + fmt(totalHigh - available) + '</strong> 抽（约 '
                + fmt((totalHigh - available) * plan.currencyPerPull) + ' ' + esc(g.currency) + '）';
        } else {
            var gapLow = totalLow - available;
            var gapHigh = totalHigh - available;
            compareText = '当前可抽 <strong>' + fmt(available) + '</strong> 抽 · 还差 <strong>'
                + (isRange ? fmt(gapLow) + '–' + fmt(gapHigh) : fmt(gapLow)) + '</strong> 抽（约 '
                + (isRange
                    ? fmt(gapLow * plan.currencyPerPull) + '–' + fmt(gapHigh * plan.currencyPerPull)
                    : fmt(gapLow * plan.currencyPerPull))
                + ' ' + esc(g.currency) + '）';
        }

        var sourceNote;
        if (historyOn) {
            sourceNote = '往期区间：角色 UP 共 ' + plan.charSamples + ' 次，单次 UP '
                + rangeText(plan.charUnitLow, plan.charUnitHigh) + ' 抽（25%–75% 分位）';
            if (prefs.r > 0) {
                sourceNote += plan.weaponHistory
                    ? ' · 武器 UP 共 ' + plan.weaponSamples + ' 次，单次 '
                        + rangeText(plan.weaponUnitLow, plan.weaponUnitHigh) + ' 抽'
                    : ' · 武器样本不足 2 次，改用理论值';
            }
        } else {
            sourceNote = state.game === 'starrail'
                ? '理论模型：角色池五星平均 62.5 抽、UP 基础 50%；光锥池五星平均 53.3 抽、UP 75%，歪后大保底。'
                : '理论模型：角色池五星平均 62.5 抽、UP 综合 55%（含捕获明光）；'
                    + '武器池五星平均 53.3 抽、定轨约需 2 个五星。';
        }

        var pityNote = '已扣除当前保底进度：' + esc(g.charPool) + ' ' + plan.charPity + ' / 90'
            + (prefs.r > 0 ? '，' + esc(g.weaponPool) + ' ' + plan.weaponPity + ' / 80' : '')
            + (plan.charGuaranteed ? ' · 角色池大保底' : '')
            + (plan.weaponGuaranteed && prefs.r > 0 ? ' · 武器池大保底' : '') + '。';

        return '<section class="panel expect-panel">'
            + '<div class="expect-head">'
            + '<h3>抽卡期望<span class="pool-tag">目标模拟</span></h3>'
            + '<div class="expect-modes">'
            + '<button class="expect-mode' + (historyOn ? '' : ' is-on')
            + '" type="button" data-mode="theory">理论模型</button>'
            + '<button class="expect-mode' + (historyOn ? ' is-on' : '')
            + '" type="button" data-mode="history"'
            + (plan.historyReady ? '' : ' disabled title="往期 UP 样本不足 2 次"')
            + '>往期区间</button>'
            + '</div>'
            + '</div>'

            + '<div class="expect-targets">'
            + '<div class="expect-target">'
            + '<span class="expect-target-label">角色命座</span>'
            + expectStepper('c', prefs.c, 0, 6, '命')
            + '<span class="expect-target-note">'
            + (prefs.c === 0 ? '仅本体，不追命座' : '本体 + ' + prefs.c + ' 命') + '</span>'
            + '</div>'
            + '<div class="expect-target">'
            + '<span class="expect-target-label">武器精炼</span>'
            + expectStepper('r', prefs.r, 0, 5, '精')
            + '<span class="expect-target-note">'
            + (prefs.r === 0 ? '不抽武器' : '本体 + ' + (prefs.r - 1) + ' 把精炼') + '</span>'
            + '</div>'
            + '</div>'

            + '<div class="expect-readout">'
            + '<span class="expect-kicker">目标 ' + esc(targetName) + ' · '
            + (historyOn ? '往期区间' : '理论期望') + '</span>'
            + '<div class="expect-number' + (isRange ? ' is-range' : '') + '">'
            + rangeText(totalLow, totalHigh) + '<span class="unit">抽</span></div>'
            + '<p class="expect-compare">' + compareText + '</p>'
            + '<div class="expect-bar' + (enough ? ' done' : '') + '">'
            + '<span style="width:' + percent + '%"></span></div>'
            + '</div>'

            + '<div class="expect-split">'
            + '<div class="expect-part">'
            + '<span class="expect-part-label">角色 C' + prefs.c + '</span>'
            + '<strong>' + rangeText(plan.charCostLow, plan.charCostHigh) + ' 抽</strong>'
            + '<em>' + (prefs.c + 1) + ' 个 UP</em>'
            + '</div>'
            + '<div class="expect-part">'
            + '<span class="expect-part-label">' + (prefs.r > 0 ? '武器 R' + prefs.r : '武器') + '</span>'
            + '<strong>' + (prefs.r > 0 ? rangeText(plan.weaponCostLow, plan.weaponCostHigh) + ' 抽' : '—') + '</strong>'
            + '<em>' + (prefs.r > 0 ? prefs.r + ' 把 UP' : '未选择') + '</em>'
            + '</div>'
            + '</div>'

            + '<p class="expect-note">' + esc(sourceNote) + '</p>'
            + '<p class="expect-note">' + esc(pityNote)
            + (historyOn
                ? '区间取往期 UP 周期的 25%–75% 分位，约一半情况落在此范围。'
                : '理论值为单点估算，约一半概率在期望抽数内达成。')
            + '</p>'
            + plannerHtml(plan, prefs)
            + '</section>';
    }

    function bindExpectation(data) {
        var panel = $('.expect-panel');
        if (!panel) {
            return;
        }
        panel.addEventListener('click', function (event) {
            var modeBtn = event.target.closest('[data-mode]');
            var stepBtn = event.target.closest('[data-step]');
            if (!modeBtn && !stepBtn) {
                return;
            }
            var prefs = expectPrefs();
            if (modeBtn) {
                if (modeBtn.dataset.mode === 'history' && !expectationPlan(data, prefs).historyReady) {
                    toast('往期 UP 样本不足 2 次，先记录更多抽卡数据', 'error');
                    return;
                }
                prefs.mode = modeBtn.dataset.mode;
            }
            if (stepBtn) {
                var dir = Number(stepBtn.dataset.dir) || 0;
                if (stepBtn.dataset.step === 'c') {
                    prefs.c = Math.max(0, Math.min(6, prefs.c + dir));
                } else if (stepBtn.dataset.step === 'r') {
                    prefs.r = Math.max(0, Math.min(5, prefs.r + dir));
                }
            }
            saveExpectPrefs(prefs);

            var host = $('.expect-panel');
            if (host) {
                host.outerHTML = expectationPanelHtml(data);
                bindExpectation(data);
            }
        });

        panel.addEventListener('change', function (event) {
            var id = event.target && event.target.id;
            if (id !== 'plan-daily' && id !== 'plan-days') {
                return;
            }
            var value = Number(event.target.value);
            if (id === 'plan-daily') {
                var current = Number(data.resource.dailyPrimogems) || 0;
                var daily = isFinite(value)
                    ? Math.max(0, Math.min(999999, Math.round(value))) : current;
                var rerender = function () {
                    var host = $('.expect-panel');
                    if (host) {
                        host.outerHTML = expectationPanelHtml(data);
                        bindExpectation(data);
                    }
                };
                if (daily === current) {
                    rerender();
                    return;
                }
                api('/api/resources', { method: 'PUT', body: { dailyPrimogems: daily } })
                    .then(function (updated) {
                        data.resource = updated;
                        rerender();
                        toast('每天 ' + fmt(daily) + ' ' + gameConfig().currency + ' 已保存');
                    })
                    .catch(function (err) {
                        rerender();
                        toast(err.message || '保存每日' + gameConfig().currency + '失败', 'error');
                    });
                return;
            }
            var prefs = expectPrefs();
            prefs.days = isFinite(value) ? Math.max(0, Math.min(365, Math.round(value))) : prefs.days;
            saveExpectPrefs(prefs);
            var host = $('.expect-panel');
            if (host) {
                host.outerHTML = expectationPanelHtml(data);
                bindExpectation(data);
            }
        });
    }

    function resourceExpHtml(resource) {
        if (state.game !== 'genshin') {
            return '';
        }
        var charTotal = expBookTotal(resource);
        var artTotal = artifactItemTotal(resource);
        return '<section class="panel exp-panel hidden" id="exp-panel">'
            + '<div class="ledger-head"><h3>养成经验</h3>'
            + '<span>经验书 / 圣遗物经验可练到多少级</span></div>'
            + '<div class="exp-grid">'
            + '<div class="exp-card">'
            + '<h4>角色经验书</h4>'
            + '<p class="exp-total">合计经验 <strong>' + fmt(charTotal) + '</strong>'
            + '<span class="exp-hint">（持有数量在「经验素材」里查看）</span></p>'
            + '<div class="exp-controls exp-add">'
            + '<label>角色 <button class="btn btn-outline btn-sm exp-pick" id="exp-char-pick" type="button">'
            + '<span id="exp-char-name-label">选择角色</span></button></label>'
            + '<label>当前等级 <input id="exp-char-from" type="number" min="1" max="90" step="1" value="1" inputmode="numeric"/></label>'
            + '<label>目标等级 <input id="exp-char-to" type="number" min="1" max="90" step="1" value="2" inputmode="numeric"/></label>'
            + '<button class="btn btn-outline btn-sm" id="exp-char-add" type="button">保留结果</button>'
            + '</div>'
            + '<p class="exp-hint-line">等级范围 1–90；目标等级不能低于当前等级。</p>'
            + '<div class="exp-result" id="exp-char-result"></div>'
            + '<div class="exp-rows" id="exp-char-rows"></div>'
            + '<div class="exp-result exp-sum" id="exp-char-sum"></div>'
            + '<div class="exp-flower">'
            + '<div class="exp-flower-head">'
            + '<label>经验花 <select id="exp-flower-wl">' + expFlowerLevelOptionsHtml(expFlowerSavedLevel()) + '</select></label>'
            + '<span class="exp-flower-per" id="exp-flower-per"></span>'
            + '</div>'
            + '<p class="exp-flower-result" id="exp-flower-result"></p>'
            + '<p class="exp-flower-result exp-flower-sum" id="exp-flower-sum" hidden></p>'
            + '</div>'
            + '</div>'
            + '<div class="exp-card">'
            + '<h4>圣遗物经验</h4>'
            + '<p class="exp-total">合计经验 <strong>' + fmt(artTotal) + '</strong>'
            + '<span class="exp-hint">（每个五星圣遗物 +0 → +20 需 270,475）</span></p>'
            + '<div class="exp-result" id="exp-art-result"></div>'
            + '</div>'
            + '</div>'
            + '<p class="ledger-foot">经验书 20,000 / 5,000 / 1,000；祝圣油膏 2,500、祝圣精华 10,000。</p>'
            + '</section>';
    }

    function resourceStockHtml(resource) {
        if (state.game !== 'genshin') {
            return '';
        }
        var items = [
            { label: '大英雄的经验', value: resource.heroWit || 0, note: '20,000 经验 / 本' },
            { label: '冒险家的经验', value: resource.adventurerExp || 0, note: '5,000 经验 / 本' },
            { label: '流浪者的经验', value: resource.wandererAdvice || 0, note: '1,000 经验 / 本' },
            { label: '祝圣油膏', value: resource.sanctifyingUnction || 0, note: '2,500 经验 / 个' },
            { label: '祝圣精华', value: resource.sanctifyingEssence || 0, note: '10,000 经验 / 个' }
        ];
        return '<section class="panel exp-stock hidden" id="exp-stock">'
            + '<div class="ledger-head"><h3>经验素材</h3><span>当前持有数量 · 在「编辑资源」里修改</span></div>'
            + '<div class="exp-stock-grid">'
            + items.map(function (item) {
                return '<div class="exp-stock-item"><span class="exp-stock-label">' + item.label + '</span>'
                    + '<strong>' + fmt(item.value) + '</strong>'
                    + '<span class="exp-stock-note">' + item.note + '</span></div>';
            }).join('')
            + '</div></section>';
    }

    function bindResourceExp(resource) {
        if (state.game !== 'genshin') {
            return;
        }
        var charTotal = expBookTotal(resource);
        var artTotal = artifactItemTotal(resource);
        var charFrom = $('#exp-char-from');
        var charTo = $('#exp-char-to');
        var charPick = $('#exp-char-pick');
        var charLabel = $('#exp-char-name-label');
        var charAdd = $('#exp-char-add');
        var charRowsEl = $('#exp-char-rows');
        var charSum = $('#exp-char-sum');
        var charOut = $('#exp-char-result');
        var artOut = $('#exp-art-result');
        var flowerWl = $('#exp-flower-wl');
        var flowerPer = $('#exp-flower-per');
        var flowerResult = $('#exp-flower-result');
        var flowerSum = $('#exp-flower-sum');
        if (!charFrom || !charTo || !charRowsEl || !charOut || !artOut) {
            return;
        }
        var charRows = [];
        var selectedChar = '';

        function renderChar() {
            var needed = 0;
            charRows.forEach(function (row) {
                var plan = levelPlan(row.from, row.to);
                row.exp = plan.exp;
                needed += plan.exp;
            });

            charRowsEl.innerHTML = charRows.map(function (row, index) {
                return '<div class="exp-row"><span>' + esc(row.name || ('角色 ' + (index + 1)))
                    + ' · Lv ' + row.from + ' → <strong>Lv ' + row.to + '</strong>'
                    + ' · 需 ' + fmt(row.exp) + ' 经验</span>'
                    + '<button class="exp-row-del" type="button" data-index="' + index + '" aria-label="删除">×</button></div>';
            }).join('');

            if (charRows.length) {
                charSum.hidden = false;
                charSum.innerHTML = '已保留 ' + charRows.length + ' 个角色 · 合计需要 <strong>'
                    + fmt(needed) + '</strong> 经验 · 可用 ' + fmt(charTotal)
                    + (needed > charTotal
                        ? ' · 还差 <strong>' + fmt(needed - charTotal) + '</strong>'
                        : ' · 剩余 ' + fmt(charTotal - needed));
            } else {
                charSum.hidden = true;
                charSum.innerHTML = '';
            }

            var levels = readCharLevels(charFrom.value, charTo.value);
            if (levels.error) {
                charOut.innerHTML = '<span class="exp-error">' + esc(levels.error) + '</span>';
                if (flowerResult) {
                    flowerResult.innerHTML = '';
                }
                return;
            }

            var available = Math.max(0, charTotal - needed);
            var plan = levelPlan(levels.from, levels.to);
            charOut.innerHTML = 'Lv ' + plan.from + ' → <strong>Lv ' + plan.to + '</strong>'
                + ' · 需 ' + fmt(plan.exp) + ' 经验'
                + (plan.exp > available
                    ? ' · 还差 ' + fmt(plan.exp - available)
                    : ' · 可用 ' + fmt(available) + '，足够');
            renderFlower(plan, available, needed);
        }

        function renderFlower(plan, available, needed) {
            if (!flowerWl || !flowerPer || !flowerResult || !flowerSum) {
                return;
            }
            var level = Math.max(0, Math.min(9, toInt(flowerWl.value)));
            localStorage.setItem(EXP_FLOWER_LEVEL_KEY, String(level));
            var per = expFlowerPerRun(level);
            flowerPer.textContent = '每次 ' + per.books + ' ≈ ' + fmt(per.min) + '–'
                + fmt(per.max) + ' 经验 · 20 树脂';

            if (plan.exp <= 0) {
                flowerResult.innerHTML = '当前等级已达到目标等级，不需要打经验花';
            } else {
                flowerResult.innerHTML = '当前选择：'
                    + expFlowerRunsText(expFlowerPlan(plan.exp - available, level));
            }

            if (charRows.length) {
                var deficit = Math.max(0, needed - charTotal);
                flowerSum.hidden = false;
                flowerSum.innerHTML = '已保留 ' + charRows.length + ' 个角色 · '
                    + (deficit > 0
                        ? '合计还差 ' + fmt(deficit) + ' 经验，' + expFlowerRunsText(expFlowerPlan(deficit, level))
                        : '经验书已足够（剩余 ' + fmt(charTotal - needed) + ' 经验）');
            } else {
                flowerSum.hidden = true;
                flowerSum.innerHTML = '';
            }
        }

        function addChar() {
            var levels = readCharLevels(charFrom.value, charTo.value);
            if (levels.error) {
                toast(levels.error);
                return;
            }
            charRows.push({
                name: selectedChar,
                from: levels.from,
                to: levels.to
            });
            selectedChar = '';
            if (charLabel) {
                charLabel.textContent = '选择角色';
            }
            charFrom.value = '1';
            charTo.value = '2';
            renderChar();
        }

        if (charPick && charLabel) {
            charPick.addEventListener('click', function () {
                openNamePicker(selectedChar, function (name) {
                    selectedChar = name;
                    charLabel.textContent = name;
                }, {
                    names: nameLists('genshin').characters,
                    label: '角色',
                    title: '选择角色'
                });
            });
        }

        if (charAdd && charRowsEl) {
            charAdd.addEventListener('click', addChar);
            charRowsEl.addEventListener('click', function (event) {
                var target = event.target.closest('.exp-row-del');
                if (!target) {
                    return;
                }
                charRows.splice(Number(target.getAttribute('data-index')), 1);
                renderChar();
            });
        }

        function renderArt() {
            var count = Math.floor(artTotal / FIVE_STAR_ARTIFACT_EXP);
            var rest = artTotal % FIVE_STAR_ARTIFACT_EXP;
            artOut.innerHTML = '可升满 <strong>' + fmt(count) + '</strong> 个五星圣遗物（+0 → +20）'
                + ' · 剩余 ' + fmt(rest) + ' 经验'
                + (rest > 0 ? '（距下一个还差 ' + fmt(FIVE_STAR_ARTIFACT_EXP - rest) + '）' : '');
        }

        charFrom.addEventListener('input', renderChar);
        charTo.addEventListener('input', renderChar);
        if (flowerWl) {
            flowerWl.addEventListener('change', renderChar);
        }
        renderChar();
        renderArt();
    }

    function loadDashboard() {
        var el = $('#view-dashboard');
        var g = gameConfig();
        el.innerHTML = '<div class="loading">加载中…</div>';

        return api('/api/stats/overview').then(function (data) {
            var resource = data.resource;
            var total = resource.totalPulls || 0;
            var currencyPulls = resource.pullsFromPrimogems || 0;
            var limited = resource.intertwinedFates || 0;
            var standard = resource.acquaintedFates || 0;
            var currencyPct = total > 0 ? Math.round(currencyPulls * 100 / total) : 0;
            var fatePct = total > 0 ? 100 - currencyPct : 0;
            var daily = resource.dailyPrimogems || 0;
            var dailyPulls = Math.round(daily / (resource.primogemsPerPull || 160) * 10) / 10;

            el.innerHTML =
                '<div class="page-head">'
                + '<div><p class="eyebrow">Resources</p><h2>账号资源</h2>'
                + '<p class="sub">' + esc(g.fullName) + ' · 资源总览与抽数换算 · 每日自动累加</p></div>'
                + '<div class="head-actions"><span class="head-badge">1 抽 = '
                + esc(fmt(resource.primogemsPerPull)) + ' ' + esc(g.currency) + '</span></div>'
                + '</div>'

                + resourceTabsHtml(cache.resourceTab)

                + '<div data-resource-pane="overview">'
                + '<section class="note-panel" id="daily-note">'
                + '<div class="loading">加载实时便笺…</div>'
                + '</section>'

                + '<section class="fortune">'
                + '<div class="fortune-copy">'
                + '<span class="fortune-kicker">合计可抽 · Total pulls</span>'
                + '<div class="fortune-number">' + esc(fmt(total)) + '<span class="unit">抽</span></div>'
                + '<div class="compose" role="img" aria-label="可抽构成">'
                + '<span class="seg-currency" style="width:' + currencyPct + '%"></span>'
                + '<span class="seg-fate" style="width:' + fatePct + '%"></span>'
                + '</div>'
                + '<div class="fortune-legend">'
                + '<span><i class="legend-dot currency"></i>' + esc(g.currency) + '兑换 <strong>'
                + fmt(currencyPulls) + '</strong> 抽</span>'
                + '<span><i class="legend-dot fate"></i>' + esc(g.fateLimited) + ' <strong>'
                + fmt(limited) + '</strong> 抽</span>'
                + '<span class="legend-muted">' + esc(g.fateStandard) + ' ' + fmt(standard)
                + ' 抽不计入</span>'
                + '</div>'
                + '</div>'
                + '<aside class="fortune-side">'
                + '<div class="asset">'
                + '<span class="asset-label">总资产</span>'
                + '<strong class="asset-value">' + esc(fmt(resource.totalPrimogems))
                + '<span class="asset-unit">' + esc(g.currency) + '</span></strong>'
                + '</div>'
                + '<div class="asset asset-daily">'
                + '<span class="asset-label">每日积累</span>'
                + '<strong class="asset-value">+' + esc(fmt(daily))
                + '<span class="asset-unit">' + esc(g.currency) + '/天</span></strong>'
                + '<span class="asset-note">≈ ' + num(dailyPulls) + ' 抽/天 · 每天自动计入资源</span>'
                + '</div>'
                + '<div class="fortune-actions">'
                + '<button class="btn btn-outline" id="resource-enter" type="button">录入资源</button>'
                + '</div>'
                + '</aside>'
                + '</section>'

                + sectionHeadHtml('资源存量', '各货币实时余额')
                + '<div class="inventory">'
                + resourceTile('gem', g.currency, resource.primogems, '≈ ' + fmt(currencyPulls) + ' 抽')
                + resourceTile('coin', g.credit, resource.mora, '游戏内通用货币')
                + resourceTile('fate', g.fateLimited, limited, '限定池 · 1 枚 = 1 抽')
                + resourceTile('fateStandard', g.fateStandard, standard, '常驻池 · 不计入合计')
                + resourceTile('crystal', g.genesisCrystal, resource.genesisCrystals || 0, '可兑换 ' + g.currency)
                + '</div>'

                + '<section class="ledger" id="resource-ledger">'
                + '<div class="ledger-head"><h3>抽数换算</h3>'
                + '<span>常驻抽数不计入折算与合计</span></div>'
                + '<div class="ledger-grid">'
                + ledgerItem(g.currency + '可兑换', fmt(currencyPulls) + ' 抽',
                    '余 ' + fmt(resource.primogemsRemainder) + ' ' + g.currency)
                + ledgerItem(g.fateLimited + '折算', fmt(resource.primogemsFromFates) + ' ' + g.currency,
                    limited + ' 枚 × ' + resource.primogemsPerPull)
                + ledgerItem('合计可抽', fmt(total) + ' 抽',
                    '折合总资产 ' + fmt(resource.totalPrimogems) + ' ' + g.currency, true)
                + '</div>'
                + '<p class="ledger-foot">换算基准：1 抽 = ' + resource.primogemsPerPull
                + ' ' + esc(g.currency) + '；每日 ' + esc(fmt(daily)) + ' ' + esc(g.currency)
                + ' 按自然日自动累加</p>'
                + '</section>'
                + '</div>'

                + '<div data-resource-pane="growth" hidden>'
                + (state.game === 'genshin'
                    ? sectionHeadHtml('养成规划', '经验素材与养成经验换算')
                        + '<div class="resource-tools">'
                        + '<button class="btn btn-text" id="resource-stock" type="button" aria-expanded="false">经验素材</button>'
                        + '<button class="btn btn-text" id="resource-exp" type="button" aria-expanded="false">养成经验</button>'
                        + '</div>'
                    : '')

                + resourceStockHtml(resource)
                + resourceExpHtml(resource)

                + (state.game === 'genshin'
                    ? sectionHeadHtml('材料与树脂', '角色 / 天赋 / 武器所需材料与树脂估算')
                        + calcPanelHtml()
                    : sectionHeadHtml('材料与树脂', '星铁材料计算暂未接入')
                        + '<section class="panel"><p class="panel-desc" style="margin:0">'
                        + '当前版本的材料与树脂计算仅支持原神。</p></section>')
                + '</div>'

                + '<div data-resource-pane="bag" hidden>'
                + (state.game === 'genshin'
                    ? sectionHeadHtml('背包库存', '导入背包扫描结果，按分类筛选查看')
                        + bagInventoryHtml()
                    : '<section class="panel"><p class="panel-desc" style="margin:0">'
                        + '背包扫描导入目前仅支持原神。</p></section>')
                + '</div>';

            var enterBtn = $('#resource-enter');
            if (enterBtn) {
                enterBtn.addEventListener('click', function () {
                    var actions = [];
                    if (state.game === 'genshin') {
                        actions.push({
                            key: 'ocr',
                            label: '识图填充',
                            run: function () {
                                return openResourceOcr(resource);
                            }
                        });
                    }
                    actions.push({
                        key: 'ai',
                        label: 'AI 自然语言录入',
                        primary: true,
                        run: openAiInput
                    });
                    actions.push({
                        key: 'manual',
                        label: '手动填写',
                        run: function () {
                            return editResource(resource);
                        }
                    });
                    guard(function () {
                        return openEntryMenu('录入资源', '选择录入方式', actions);
                    });
                });
            }

            function bindToggle(buttonId, panelId) {
                var button = $(buttonId);
                var panel = $(panelId);
                if (!button || !panel) {
                    return;
                }
                button.addEventListener('click', function () {
                    var show = panel.classList.contains('hidden');
                    panel.classList.toggle('hidden', !show);
                    button.classList.toggle('active', show);
                    button.setAttribute('aria-expanded', show ? 'true' : 'false');
                });
            }

            bindToggle('#resource-stock', '#exp-stock');
            bindToggle('#resource-exp', '#exp-panel');

            bindResourceExp(resource);
            loadDailyNote();
            bindCalculator(resource);
            bindBagInventory();
            bindResourceTabs();
        }).catch(function (err) {
            if (state.token) {
                el.innerHTML = errorHtml(err);
            }
        });
    }

    function dailyNoteHtml(note) {
        var g = gameConfig();
        if (!note || !note.bound) {
            var hasProfile = !!state.profileUid;
            return '<div class="note-empty">'
                + '<div class="note-empty-main"><strong>'
                + (hasProfile ? '绑定米游社账号' : '添加 UID 档案') + '</strong>'
                + '<span>' + (hasProfile
                    ? '查看原粹树脂、每日委托、洞天宝钱与参量质变仪，并支持每天自动签到'
                    : '多 UID 档案已启用：先添加一个游戏 UID，再绑定米游社查看实时便笺') + '</span></div>'
                + '<button class="btn btn-outline btn-sm" type="button" '
                + (hasProfile ? 'data-note-go' : 'data-note-add') + '>'
                + (hasProfile ? '去设置绑定' : '添加 UID 档案') + '</button>'
                + '</div>';
        }
        var metrics = (note.metrics || []).map(function (metric) {
            var percent = Math.max(0, Math.min(100, Number(metric.percent) || 0));
            return '<div class="note-item">'
                + '<span class="note-label">' + esc(metric.label) + '</span>'
                + '<strong class="note-value">' + esc(metric.value) + '</strong>'
                + '<span class="note-meta">' + esc(metric.note || '') + '</span>'
                + '<i class="note-bar"><b style="width:' + percent + '%"></b></i>'
                + '</div>';
        }).join('');
        var signText = note.checkedInToday ? '今日已签到'
            : (note.autoCheckIn ? '自动签到已开启' : '今日未签到');
        return '<div class="note-head">'
            + '<div>'
            + '<span class="note-kicker">实时便笺 · Daily Note</span>'
            + '<h3>' + esc(g.fullName) + ' · ' + esc(note.uid) + '</h3>'
            + '<p class="note-sub">' + esc(signText)
            + (note.lastCheckInMessage ? ' · ' + esc(note.lastCheckInMessage) : '') + '</p>'
            + '</div>'
            + '<div class="note-actions">'
            + '<button class="btn btn-text btn-sm" type="button" data-note-refresh>刷新</button>'
            + '<button class="btn btn-primary btn-sm" type="button" data-note-sign'
            + (note.checkedInToday ? ' disabled' : '') + '>'
            + (note.checkedInToday ? '已签到' : '立即签到') + '</button>'
            + '</div>'
            + '</div>'
            + '<div class="note-grid">' + metrics + '</div>'
            + (note.extraText ? '<p class="note-foot">' + esc(note.extraText) + '</p>' : '');
    }

    function loadDailyNote(force) {
        var box = $('#daily-note');
        if (!box) {
            return;
        }
        box.innerHTML = '<div class="loading">加载实时便笺…</div>';
        api('/api/mihoyo/daily-note' + (force ? '?force=1' : ''))
            .then(function (note) {
                var current = $('#daily-note');
                if (!current) {
                    return;
                }
                current.innerHTML = dailyNoteHtml(note);
                bindDailyNote(current);
            })
            .catch(function (err) {
                var current = $('#daily-note');
                if (!current) {
                    return;
                }
                current.innerHTML = '<div class="note-empty">'
                    + '<div class="note-empty-main"><strong>实时便笺加载失败</strong>'
                    + '<span>' + esc(err.message || '请稍后重试') + '</span></div>'
                    + '<button class="btn btn-outline btn-sm" type="button" data-note-retry>重试</button>'
                    + '</div>';
                var retry = current.querySelector('[data-note-retry]');
                if (retry) {
                    retry.addEventListener('click', function () {
                        loadDailyNote(true);
                    });
                }
            });
    }

    function bindDailyNote(box) {
        var go = box.querySelector('[data-note-go]');
        if (go) {
            go.addEventListener('click', function () {
                switchView('settings');
            });
        }
        var addProfile = box.querySelector('[data-note-add]');
        if (addProfile) {
            addProfile.addEventListener('click', promptAddProfile);
        }
        var refresh = box.querySelector('[data-note-refresh]');
        if (refresh) {
            refresh.addEventListener('click', function () {
                loadDailyNote(true);
            });
        }
        var sign = box.querySelector('[data-note-sign]');
        if (sign) {
            sign.addEventListener('click', function () {
                sign.disabled = true;
                api('/api/mihoyo/check-in', { method: 'POST' })
                    .then(function (data) {
                        toast((data && data.message) || '签到完成');
                        loadDailyNote(true);
                    })
                    .catch(function (err) {
                        toast(err.message || '签到失败', 'error');
                        sign.disabled = false;
                    });
            });
        }
    }

    /* ---------------- 材料与树脂计算 ---------------- */

    var CALC_AVATAR_CACHE = 'sg_calc_avatars';
    var CALC_WEAPON_CACHE = 'sg_calc_weapons';
    var calcState = { avatars: null, weapons: null, avatarId: null, avatarName: '', weaponId: null, weaponName: '' };

    /* ---------------- 资源页三个分组：资源 / 养成规划 / 背包库存 ---------------- */

    var RESOURCE_TABS = [
        { key: 'overview', label: '资源' },
        { key: 'growth', label: '养成规划' },
        { key: 'bag', label: '背包库存' }
    ];

    function resourceTabsHtml(active) {
        var key = active || 'overview';
        return '<div class="stats-tabs" id="resource-tabs" role="tablist">'
            + RESOURCE_TABS.map(function (tab) {
                var on = tab.key === key;
                return '<button class="stats-tab' + (on ? ' active' : '') + '" type="button"'
                    + ' role="tab" data-resource-tab="' + tab.key + '"'
                    + ' aria-selected="' + (on ? 'true' : 'false') + '">' + tab.label + '</button>';
            }).join('') + '</div>';
    }

    function applyResourceTab(key) {
        cache.resourceTab = key;
        document.querySelectorAll('[data-resource-pane]').forEach(function (pane) {
            pane.hidden = pane.getAttribute('data-resource-pane') !== key;
        });
        var bar = $('#resource-tabs');
        if (bar) {
            Array.prototype.forEach.call(bar.querySelectorAll('[data-resource-tab]'), function (btn) {
                var on = btn.getAttribute('data-resource-tab') === key;
                btn.classList.toggle('active', on);
                btn.setAttribute('aria-selected', on ? 'true' : 'false');
            });
        }
    }

    function bindResourceTabs() {
        var bar = $('#resource-tabs');
        if (!bar) {
            return;
        }
        bar.addEventListener('click', function (event) {
            var btn = event.target.closest ? event.target.closest('[data-resource-tab]') : null;
            if (!btn) {
                return;
            }
            applyResourceTab(btn.getAttribute('data-resource-tab'));
        });
        applyResourceTab(cache.resourceTab || 'overview');
    }

    /* ---------------- 背包扫描结果：导入、分类筛选、搜索 ---------------- */

    var BAG_RENDER_LIMIT = 400;
    var bagState = { category: '', keyword: '' };
    /** 这两类是货币 / 狗粮，导入后直接并入「资源」分组，不在背包列表里重复展示 */
    var BAG_MERGED_CATEGORIES = ['抽卡资源&摩拉', '狗粮经验'];

    function bagStorageKey() {
        return 'sg_bag_scan_' + storageUser() + '_' + profileGame();
    }

    function loadBagScan() {
        return safeParse(localStorage.getItem(bagStorageKey()));
    }

    function saveBagScan(data) {
        localStorage.setItem(bagStorageKey(), JSON.stringify(data));
    }

    /**
     * 解析「背包扫描结果」文本：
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

    function bagInventoryHtml() {
        var data = loadBagScan();
        var disabled = data ? '' : ' disabled';
        return '<section class="panel bag-panel" id="bag-panel">'
            + '<p class="panel-desc">把背包扫描脚本生成的 txt <strong>直接拖到这里</strong>，或点「导入扫描结果」/「粘贴导入」。'
            + '解析后按分类查看、搜索；抽卡资源与摩拉、狗粮经验会自动并入「资源」分组。</p>'
            + '<div class="panel-actions">'
            + '<label class="btn btn-primary btn-sm" for="bag-file">导入扫描结果</label>'
            + '<input id="bag-file" type="file" accept=".txt,text/plain" hidden/>'
            + '<button class="btn btn-text btn-sm" id="bag-paste-toggle" type="button">粘贴导入</button>'
            + '<button class="btn btn-outline btn-sm" id="bag-to-calc" type="button"' + disabled + '>填入材料计算</button>'
            + '<button class="btn btn-text btn-sm" id="bag-clear" type="button"' + disabled + '>清空</button>'
            + '</div>'
            + '<div id="bag-paste-box" hidden>'
            + '<textarea id="bag-paste" class="input" rows="6" '
            + 'placeholder="把「背包扫描结果」整段文字粘贴到这里"></textarea>'
            + '<div class="panel-actions"><button class="btn btn-primary btn-sm" id="bag-parse-paste" '
            + 'type="button">解析粘贴内容</button></div></div>'
            + '<div id="bag-body">' + bagBodyHtml() + '</div>'
            + '</section>';
    }

    function bagBodyHtml() {
        var data = loadBagScan();
        if (!data) {
            return '<p class="empty">还没有导入背包扫描结果。</p>';
        }
        var categories = (data.categories || []).filter(function (category) {
            return BAG_MERGED_CATEGORIES.indexOf(category.name) < 0;
        });
        var total = 0;
        categories.forEach(function (category) {
            total += category.items.length;
        });
        var html = '<div class="bag-meta">导入时间 ' + esc(data.at || '未记录')
            + ' · ' + categories.length + ' 个分类 · ' + fmt(total) + ' 种物品'
            + (data.source ? ' · ' + esc(data.source) : '') + '</div>';
        html += '<div class="bag-filters">'
            + bagFilterButton('', '全部', total)
            + categories.map(function (category) {
                return bagFilterButton(category.name, category.name, category.items.length);
            }).join('')
            + '</div>';
        html += '<div class="toolbar"><div class="toolbar-filters">'
            + '<input id="bag-search" class="input" type="search" placeholder="搜索物品名称" value="'
            + esc(bagState.keyword) + '"/></div>'
            + '<div class="toolbar-actions"><span class="ach-count" id="bag-count"></span></div></div>'
            + '<div class="bag-list" id="bag-list"></div>';
        return html;
    }

    function bagFilterButton(value, label, count) {
        var active = (bagState.category || '') === value;
        return '<button class="bag-filter' + (active ? ' active' : '') + '" type="button"'
            + ' data-bag-cat="' + esc(value) + '">' + esc(label)
            + '<em>' + fmt(count) + '</em></button>';
    }

    function bagVisibleItems() {
        var data = loadBagScan();
        if (!data) {
            return [];
        }
        var keyword = (bagState.keyword || '').trim().toLowerCase();
        var out = [];
        (data.categories || []).forEach(function (category) {
            if (BAG_MERGED_CATEGORIES.indexOf(category.name) >= 0) {
                return;
            }
            if (bagState.category && category.name !== bagState.category) {
                return;
            }
            category.items.forEach(function (item) {
                if (keyword && item.name.toLowerCase().indexOf(keyword) < 0) {
                    return;
                }
                out.push({ name: item.name, count: item.count, category: category.name });
            });
        });
        return out;
    }

    function renderBagList() {
        var list = $('#bag-list');
        if (!list) {
            return;
        }
        var items = bagVisibleItems();
        var shown = items.slice(0, BAG_RENDER_LIMIT);
        list.innerHTML = shown.length
            ? shown.map(function (item) {
                return '<div class="bag-row">'
                    + '<span class="bag-name">' + esc(item.name) + '</span>'
                    + '<span class="bag-cat">' + esc(item.category) + '</span>'
                    + '<em class="bag-num' + (item.count == null ? ' unknown' : '') + '">×'
                    + (item.count == null ? '?' : fmt(item.count)) + '</em>'
                    + '</div>';
            }).join('')
                + (items.length > shown.length
                    ? '<p class="ach-limit">仅显示前 ' + BAG_RENDER_LIMIT + ' 项，请用分类或搜索缩小范围。</p>'
                    : '')
            : '<p class="empty">没有符合条件的物品</p>';
        var count = $('#bag-count');
        if (count) {
            count.textContent = '显示 ' + Math.min(items.length, BAG_RENDER_LIMIT)
                + ' / ' + items.length + ' 项';
        }
    }

    function rerenderBagBody() {
        var body = $('#bag-body');
        if (!body) {
            return;
        }
        body.innerHTML = bagBodyHtml();
        bindBagBody();
        renderBagList();
    }

    function bindBagBody() {
        var bar = $('.bag-filters');
        if (bar && !bar.dataset.bound) {
            bar.dataset.bound = '1';
            bar.addEventListener('click', function (event) {
                var btn = event.target.closest ? event.target.closest('[data-bag-cat]') : null;
                if (!btn) {
                    return;
                }
                bagState.category = btn.getAttribute('data-bag-cat') || '';
                Array.prototype.forEach.call(bar.querySelectorAll('[data-bag-cat]'), function (item) {
                    item.classList.toggle('active',
                        (item.getAttribute('data-bag-cat') || '') === bagState.category);
                });
                renderBagList();
            });
        }
        var search = $('#bag-search');
        if (search && !search.dataset.bound) {
            search.dataset.bound = '1';
            search.addEventListener('input', function () {
                bagState.keyword = search.value || '';
                renderBagList();
            });
        }
    }

    function bindBagInventory() {
        var panel = $('#bag-panel');
        if (!panel) {
            return;
        }
        bindBagBody();
        renderBagList();

        var file = $('#bag-file');
        if (file) {
            file.addEventListener('change', function () {
                var picked = file.files && file.files[0];
                if (!picked) {
                    return;
                }
                var reader = new FileReader();
                reader.onload = function () {
                    importBagText(String(reader.result || ''), picked.name);
                };
                reader.readAsText(picked, 'utf-8');
                file.value = '';
            });
        }

        var pasteToggle = $('#bag-paste-toggle');
        var pasteBox = $('#bag-paste-box');
        if (pasteToggle && pasteBox) {
            pasteToggle.addEventListener('click', function () {
                pasteBox.hidden = !pasteBox.hidden;
            });
        }
        var parsePaste = $('#bag-parse-paste');
        if (parsePaste) {
            parsePaste.addEventListener('click', function () {
                var input = $('#bag-paste');
                importBagText(input ? input.value : '', '粘贴内容');
            });
        }

        // 拖入 txt 直接导入
        panel.addEventListener('dragover', function (event) {
            event.preventDefault();
            panel.classList.add('dragging');
        });
        panel.addEventListener('dragleave', function (event) {
            if (event.target === panel) {
                panel.classList.remove('dragging');
            }
        });
        panel.addEventListener('drop', function (event) {
            event.preventDefault();
            panel.classList.remove('dragging');
            var dropped = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
            if (!dropped) {
                return;
            }
            var reader = new FileReader();
            reader.onload = function () {
                importBagText(String(reader.result || ''), dropped.name);
            };
            reader.readAsText(dropped, 'utf-8');
        });

        var toCalc = $('#bag-to-calc');
        if (toCalc) {
            toCalc.addEventListener('click', function () {
                applyBagToCalc();
            });
        }
        var clear = $('#bag-clear');
        if (clear) {
            clear.addEventListener('click', function () {
                localStorage.removeItem(bagStorageKey());
                bagState.category = '';
                bagState.keyword = '';
                rerenderBagBody();
                toast('已清空背包导入数据');
            });
        }
    }

    /** 导入一段扫描文本（文件或粘贴） */
    function importBagText(text, source) {
        var parsed = parseBagScan(text, source);
        var total = 0;
        parsed.categories.forEach(function (category) {
            total += category.items.length;
        });
        if (!total) {
            toast('没有解析到物品，请确认内容是背包扫描结果文本', 'error');
            return;
        }
        saveBagScan(parsed);
        bagState.category = '';
        bagState.keyword = '';
        rerenderBagBody();
        ['bag-to-calc', 'bag-clear'].forEach(function (id) {
            var btn = $('#' + id);
            if (btn) {
                btn.disabled = false;
            }
        });
        toast('已导入 ' + parsed.categories.length + ' 个分类、' + fmt(total) + ' 种物品');
        // 抽卡资源&摩拉、狗粮经验直接并入「资源」分组
        applyBagToResource(true);
    }

    /** 把「抽卡资源&摩拉」「狗粮经验」里的数值写回资源页 */
    function applyBagToResource(silent) {
        var data = loadBagScan();
        if (!data) {
            return;
        }
        var map = {
            '原石': 'primogems',
            '摩拉': 'mora',
            '纠缠之缘': 'intertwinedFates',
            '相遇之缘': 'acquaintedFates',
            '创世结晶': 'genesisCrystals',
            '祝圣油膏': 'sanctifyingUnction',
            '祝圣精华': 'sanctifyingEssence'
        };
        var body = {};
        var hits = [];
        (data.categories || []).forEach(function (category) {
            category.items.forEach(function (item) {
                var field = map[item.name];
                if (field && item.count != null) {
                    body[field] = item.count;
                    hits.push(item.name + ' ' + fmt(item.count));
                }
            });
        });
        if (!hits.length) {
            if (!silent) {
                toast('没有在扫描结果里找到原石 / 摩拉 / 缘等货币', 'error');
            }
            return;
        }
        api('/api/resources', { method: 'PUT', body: body }).then(function () {
            toast('已写入资源页：' + hits.join(' · '));
            loadDashboard();
        }).catch(function (err) {
            toast(err.message || '写入资源页失败', 'error');
        });
    }

    /** 把扫描到的数量按名称填入材料计算（已有材料） */
    function applyBagToCalc() {
        var data = loadBagScan();
        if (!data) {
            return;
        }
        var owned = loadCalcOwned();
        var special = {
            '摩拉': 'mora',
            '大英雄的经验': 'heroWit',
            '冒险家的经验': 'adventurerExp',
            '流浪者的经验': 'wandererAdvice'
        };
        var filled = 0;
        (data.categories || []).forEach(function (category) {
            category.items.forEach(function (item) {
                if (item.count == null) {
                    return;
                }
                var field = special[item.name];
                if (field) {
                    owned[field] = item.count;
                }
                // 材料计算里的材料按 id 存，这里同时存一份名称键，渲染时按名称回填
                owned['name:' + item.name] = item.count;
                filled++;
            });
        });
        calcState.owned = owned;
        saveCalcOwned();
        toast('已把 ' + fmt(filled) + ' 种物品数量填入材料计算');
        // 已点过「开始计算」时，重新渲染一次让输入框与差值刷新
        if (calcState.model) {
            renderCalcModel();
        }
    }

    function calcPanelHtml() {
        return '<section class="panel calc-panel" id="calc-panel">'
            + '<h3>材料与树脂计算<span class="pool-tag">原神</span></h3>'
            + '<p class="panel-desc">选择角色、目标等级与天赋等级，可再选一把武器；材料名称与数量来自在线图鉴，'
            + '树脂按常用掉落估算，仅供规划参考。</p>'
            + '<div class="calc-grid">'
            + '<label class="field"><span>角色</span>'
            + '<input id="calc-avatar" type="text" readonly placeholder="点击选择角色"/></label>'
            + '<label class="field"><span>当前等级</span>'
            + '<input id="calc-from" type="number" min="1" max="90" value="1"/></label>'
            + '<label class="field"><span>目标等级</span>'
            + '<input id="calc-to" type="number" min="1" max="90" value="90"/></label>'
            + '<label class="field"><span>天赋目标</span>'
            + '<input id="calc-talent" type="number" min="1" max="10" value="10"/></label>'
            + '<label class="field"><span>武器（可选）</span>'
            + '<input id="calc-weapon" type="text" readonly placeholder="点击选择武器"/></label>'
            + '<div class="field"><span>武器等级</span>'
            + '<div class="calc-pair">'
            + '<input id="calc-weapon-from" type="number" min="1" max="90" value="1"/>'
            + '<span>→</span>'
            + '<input id="calc-weapon-to" type="number" min="1" max="90" value="90"/>'
            + '</div></div>'
            + '</div>'
            + '<div class="panel-actions">'
            + '<button class="btn btn-primary" id="calc-run" type="button">开始计算</button>'
            + '</div>'
            + '<div id="calc-result" class="calc-result"><p class="panel-desc">选择角色后点「开始计算」。</p></div>'
            + '</section>';
    }

    function fetchYatta(path) {
        return fetch('https://gi.yatta.moe/api/v2/chs/' + path, { headers: { Accept: 'application/json' } })
            .then(function (res) {
                if (!res.ok) {
                    throw new Error('图鉴接口返回 ' + res.status);
                }
                return res.json();
            })
            .then(function (root) {
                if (!root || Number(root.response) !== 200 || !root.data) {
                    throw new Error('图鉴数据格式不正确');
                }
                return root.data;
            })
            .catch(function () {
                throw new Error('无法读取在线图鉴，请检查网络后重试');
            });
    }

    function loadCalcList(kind) {
        var cacheKey = kind === 'avatar' ? CALC_AVATAR_CACHE : CALC_WEAPON_CACHE;
        var memory = kind === 'avatar' ? calcState.avatars : calcState.weapons;
        if (memory) {
            return Promise.resolve(memory);
        }
        var cached = safeParse(localStorage.getItem(cacheKey));
        if (cached && cached.at && Date.now() - cached.at < 86400000 && cached.items) {
            if (kind === 'avatar') {
                calcState.avatars = cached.items;
            } else {
                calcState.weapons = cached.items;
            }
            return Promise.resolve(cached.items);
        }
        return fetchYatta(kind).then(function (data) {
            var items = [];
            Object.keys(data.items || {}).forEach(function (id) {
                var item = data.items[id] || {};
                if (item.name) {
                    items.push({ id: Number(id), name: item.name, rank: Number(item.rank) || 0 });
                }
            });
            items.sort(function (a, b) {
                return a.name.localeCompare(b.name, 'zh-Hans-CN');
            });
            localStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), items: items }));
            if (kind === 'avatar') {
                calcState.avatars = items;
            } else {
                calcState.weapons = items;
            }
            return items;
        });
    }

    function bindCalculator(resource) {
        var panel = $('#calc-panel');
        if (!panel) {
            return;
        }
        calcState.resource = resource || {};
        var avatarInput = $('#calc-avatar');
        var weaponInput = $('#calc-weapon');
        if (calcState.avatarName) {
            avatarInput.value = calcState.avatarName;
        }
        if (calcState.weaponName) {
            weaponInput.value = calcState.weaponName;
        }

        avatarInput.addEventListener('click', function () {
            loadCalcList('avatar').then(function (items) {
                openNamePicker(calcState.avatarName, function (name) {
                    var found = items.filter(function (item) {
                        return item.name === name;
                    })[0];
                    if (!found) {
                        return;
                    }
                    calcState.avatarId = found.id;
                    calcState.avatarName = found.name;
                    avatarInput.value = found.name;
                }, { names: items.map(function (item) { return item.name; }), label: '角色', title: '选择角色' });
            }).catch(function (err) {
                toast(err.message, 'error');
            });
        });

        weaponInput.addEventListener('click', function () {
            loadCalcList('weapon').then(function (items) {
                // 只看四星 / 五星武器，并按稀有度分页
                var rankOf = {};
                var names = [];
                items.forEach(function (item) {
                    var rank = Number(item.rank) || 0;
                    if (!item.name || rank < 4) {
                        return;
                    }
                    rankOf[item.name] = rank;
                    names.push(item.name);
                });
                openNamePicker(calcState.weaponName, function (name) {
                    var found = items.filter(function (item) {
                        return item.name === name;
                    })[0];
                    if (!found) {
                        return;
                    }
                    calcState.weaponId = found.id;
                    calcState.weaponName = found.name;
                    weaponInput.value = found.name;
                }, { names: names, rankOf: rankOf, label: '武器', title: '选择武器' });
            }).catch(function (err) {
                toast(err.message, 'error');
            });
        });

        $('#calc-run').addEventListener('click', runCalculator);

        var resultBox = $('#calc-result');
        resultBox.addEventListener('input', function (event) {
            var input = event.target.closest ? event.target.closest('[data-calc-owned]') : null;
            if (!input) {
                return;
            }
            var key = input.getAttribute('data-calc-owned');
            calcState.owned[key] = Math.max(0, toInt(input.value));
            calcState.syncedLack = null;
            saveCalcOwned();
            refreshCalcRemaining();
        });
        resultBox.addEventListener('click', function (event) {
            var syncInventory = event.target.closest ? event.target.closest('#calc-sync-inventory') : null;
            if (syncInventory) {
                syncInventoryFromMihoyo(syncInventory);
                return;
            }
            var sync = event.target.closest ? event.target.closest('#calc-sync-resource') : null;
            if (!sync) {
                return;
            }
            var resource = calcState.resource || {};
            calcState.owned.mora = Number(resource.mora) || 0;
            calcState.owned.heroWit = Number(resource.heroWit) || 0;
            calcState.owned.adventurerExp = Number(resource.adventurerExp) || 0;
            calcState.owned.wandererAdvice = Number(resource.wandererAdvice) || 0;
            calcState.syncedLack = null;
            saveCalcOwned();
            ['mora', 'heroWit', 'adventurerExp', 'wandererAdvice'].forEach(function (key) {
                var input = resultBox.querySelector('[data-calc-owned="' + key + '"]');
                if (input) {
                    input.value = calcState.owned[key];
                }
            });
            refreshCalcRemaining();
            toast('已从资源页同步摩拉与经验书');
        });
    }

    function runCalculator() {
        var result = $('#calc-result');
        if (!result) {
            return;
        }
        if (!calcState.avatarId) {
            toast('请先选择角色', 'error');
            return;
        }
        var from = toInt($('#calc-from').value);
        var to = toInt($('#calc-to').value);
        var talentTo = toInt($('#calc-talent').value);
        var wFrom = toInt($('#calc-weapon-from').value) || 1;
        var wTo = toInt($('#calc-weapon-to').value) || 90;
        if (from < 1 || to > 90 || to < from) {
            toast('角色等级需在 1–90，且目标不低于当前', 'error');
            return;
        }
        if (talentTo < 1 || talentTo > 10) {
            toast('天赋目标等级需在 1–10', 'error');
            return;
        }
        if (wFrom < 1 || wTo > 90 || wTo < wFrom) {
            toast('武器等级需在 1–90，且目标不低于当前', 'error');
            return;
        }
        result.innerHTML = '<div class="loading">正在读取图鉴数据…</div>';
        var tasks = [fetchYatta('avatar/' + calcState.avatarId)];
        if (calcState.weaponId) {
            tasks.push(fetchYatta('weapon/' + calcState.weaponId));
        }
        Promise.all(tasks).then(function (data) {
            renderCalcResult(result, data[0], data[1] || null, from, to, talentTo, wFrom, wTo);
        }).catch(function (err) {
            result.innerHTML = '<p class="empty">' + esc(err.message || '计算失败') + '</p>';
        });
    }

    function renderCalcResult(box, avatar, weapon, from, to, talentTo, wFrom, wTo) {
        var charExp = levelPlan(from, to).exp;
        var charPromote = sumPromoteCost(avatar.upgrade && avatar.upgrade.promote, from, to);
        var charMora = charPromote.coin + Math.round(charExp * 0.2);
        var talent = sumTalentCost(avatar.talent, talentTo);
        var weaponExp = 0;
        var weaponPromote = { items: {}, coin: 0 };
        if (weapon) {
            weaponExp = weaponExpFor(weapon.rank, wFrom, wTo);
            weaponPromote = sumPromoteCost(weapon.upgrade && weapon.upgrade.promote, wFrom, wTo);
        }
        var weaponMora = weaponPromote.coin + Math.round(weaponExp * 0.125);
        var names = Object.assign({}, avatar.items || {}, (weapon && weapon.items) || {});
        calcState.model = {
            box: box,
            names: names,
            avatarId: calcState.avatarId,
            element: avatar.element || '',
            weaponId: calcState.weaponId || null,
            from: from,
            to: to,
            talentTo: talentTo,
            wFrom: wFrom,
            wTo: wTo,
            charExp: charExp,
            charPromote: charPromote,
            talent: talent,
            weaponExp: weaponExp,
            weaponPromote: weaponPromote,
            charMora: charMora,
            weaponMora: weaponMora,
            totalMora: charMora + talent.coin + weaponMora
        };
        calcState.owned = loadCalcOwned();
        calcState.syncedLack = null;
        applyCalcOwnedDefaults();
        renderCalcModel();
    }

    function calcOwnedKey() {
        return 'sg_calc_owned_' + storageUser() + '_' + profileGame();
    }

    function loadCalcOwned() {
        return safeParse(localStorage.getItem(calcOwnedKey())) || {};
    }

    function saveCalcOwned() {
        localStorage.setItem(calcOwnedKey(), JSON.stringify(calcState.owned || {}));
    }

    function applyCalcOwnedDefaults() {
        var owned = calcState.owned;
        var resource = calcState.resource || {};
        if (owned.mora === undefined) {
            owned.mora = Number(resource.mora) || 0;
        }
        if (owned.heroWit === undefined) {
            owned.heroWit = Number(resource.heroWit) || 0;
        }
        if (owned.adventurerExp === undefined) {
            owned.adventurerExp = Number(resource.adventurerExp) || 0;
        }
        if (owned.wandererAdvice === undefined) {
            owned.wandererAdvice = Number(resource.wandererAdvice) || 0;
        }
        if (owned.weaponExp === undefined) {
            owned.weaponExp = 0;
        }
    }

    function renderCalcModel() {
        var model = calcState.model;
        if (!model) {
            return;
        }
        var totals = {};
        mergeCostItems(totals, model.charPromote.items);
        mergeCostItems(totals, model.talent.items);
        mergeCostItems(totals, model.weaponPromote.items);

        var html = '<div class="calc-summary">'
            + calcSummaryRaw('总摩拉', '<span id="calc-sum-mora">—</span>')
            + calcSummaryRaw('角色经验', '<span id="calc-sum-exp">—</span>')
            + calcSummaryRaw('武器经验', '<span id="calc-sum-weapon">—</span>')
            + calcSummaryRaw('预计树脂', '<span id="calc-sum-resin">—</span>')
            + calcSummaryRaw('自然回复', '<span id="calc-sum-days">—</span>')
            + '</div>';

        html += calcMaterialSection('角色突破 · Lv ' + model.from + ' → ' + model.to,
            model.charPromote.items, model.names, '突破摩拉 ' + fmt(model.charPromote.coin));
        html += calcMaterialSection('天赋 · ' + (model.talentTo > 1 ? '1 → ' + model.talentTo : '不计算'),
            model.talent.items, model.names,
            model.talentTo > 1 ? '天赋摩拉 ' + fmt(model.talent.coin) : '');
        if (model.weaponExp > 0 || Object.keys(model.weaponPromote.items).length) {
            html += calcMaterialSection('武器突破 · Lv ' + model.wFrom + ' → ' + model.wTo,
                model.weaponPromote.items, model.names,
                '突破摩拉 ' + fmt(model.weaponPromote.coin));
        }

        var rows = materialRows(totals, model.names);
        // 背包导入按名称存过数量时，回填到对应材料 id，后面「还差」计算即可直接复用
        rows.forEach(function (row) {
            var id = String(row.id);
            var byName = calcState.owned['name:' + row.name];
            if (byName !== undefined && calcState.owned[id] === undefined) {
                calcState.owned[id] = byName;
            }
        });

        html += '<div class="calc-owned"><h4>已有材料 · 还差</h4>'
            + '<p class="calc-extra">摩拉和经验书默认取自资源页；其他材料按当前背包填写，'
            + '自动保存在本机当前 UID 档案。</p>'
            + '<div class="calc-owned-list">'
            + ownedRow('mora', '摩拉', model.totalMora, true)
            + ownedRow('heroWit', '大英雄的经验', 0, false, '20,000 经验/本')
            + ownedRow('adventurerExp', '冒险家的经验', 0, false, '5,000 经验/本')
            + ownedRow('wandererAdvice', '流浪者的经验', 0, false, '1,000 经验/本')
            + (model.weaponExp > 0 ? ownedRow('weaponExp', '已有武器经验', model.weaponExp, true) : '')
            + rows.map(function (row) {
                return ownedRow(String(row.id), row.name, row.count, true);
            }).join('')
            + '</div>'
            + '<div class="panel-actions" style="margin-top:10px">'
            + '<button class="btn btn-primary btn-sm" id="calc-sync-inventory" type="button">'
            + '同步背包</button>'
            + '<button class="btn btn-text btn-sm" id="calc-sync-resource" type="button">'
            + '从资源同步摩拉 / 经验书</button>'
            + '<span class="calc-sync-status" id="calc-sync-status"></span>'
            + '</div></div>';

        html += '<p class="calc-note">树脂估算：首领 40/次、天赋/武器本 20/次、周本 30/次、地脉 20/次；'
            + '按剩余材料折算，实际以游戏内为准。武器经验按满级总量线性估算。</p>';
        model.box.innerHTML = html;
        refreshCalcRemaining();
    }

    function calcSummaryRaw(label, html) {
        return '<div class="calc-summary-item"><span>' + esc(label) + '</span>'
            + '<strong>' + html + '</strong></div>';
    }

    function ownedRow(key, label, need, showNeed, note) {
        var owned = calcState.owned || {};
        var value = Number(owned[key]) || 0;
        return '<div class="calc-owned-row" data-need-row="' + esc(key) + '">'
            + '<span class="calc-owned-name">' + esc(label)
            + (note ? '<em>' + esc(note) + '</em>' : '') + '</span>'
            + (showNeed ? '<span class="calc-owned-need">需 ' + fmt(need) + '</span>' : '<span></span>')
            + '<input type="number" min="0" class="calc-owned-input" data-calc-owned="'
            + esc(key) + '" value="' + value + '"/>'
            + '<span class="calc-left" data-calc-left="' + esc(key) + '"></span>'
            + '</div>';
    }

    function refreshCalcRemaining() {
        var model = calcState.model;
        if (!model) {
            return;
        }
        var owned = calcState.owned || {};
        var bookExp = (Number(owned.heroWit) || 0) * 20000
            + (Number(owned.adventurerExp) || 0) * 5000
            + (Number(owned.wandererAdvice) || 0) * 1000;
        var charLeft = Math.max(0, model.charExp - bookExp);
        var weaponLeft = Math.max(0, model.weaponExp - (Number(owned.weaponExp) || 0));
        var lack = calcState.syncedLack || {};
        var moraLeft = lack['202'] !== undefined
            ? Math.max(0, Number(lack['202']) || 0)
            : Math.max(0, model.totalMora - (Number(owned.mora) || 0));

        setCalcText('calc-sum-mora', '还差 ' + fmt(moraLeft) + ' / 需 ' + fmt(model.totalMora));
        setCalcText('calc-sum-exp', '还差 ' + fmt(charLeft) + ' / 需 ' + fmt(model.charExp));
        setCalcText('calc-sum-weapon', model.weaponExp > 0
            ? '还差 ' + fmt(weaponLeft) + ' / 需 ' + fmt(model.weaponExp)
            : '—');

        document.querySelectorAll('[data-calc-left]').forEach(function (el) {
            var key = el.getAttribute('data-calc-left');
            if (key === 'mora') {
                el.textContent = '还差 ' + fmt(moraLeft);
                return;
            }
            if (key === 'weaponExp') {
                el.textContent = model.weaponExp > 0 ? '还差 ' + fmt(weaponLeft) : '';
                return;
            }
            if (key === 'heroWit' || key === 'adventurerExp' || key === 'wandererAdvice') {
                el.textContent = '';
                return;
            }
            var row = el.closest ? el.closest('[data-need-row]') : null;
            var needText = row ? row.querySelector('.calc-owned-need') : null;
            var need = needText ? Number(needText.textContent.replace(/[^\d]/g, '')) : 0;
            var official = calcState.syncedLack && calcState.syncedLack[key];
            var left = official !== undefined
                ? Math.max(0, Number(official) || 0)
                : Math.max(0, need - (Number(owned[key]) || 0));
            el.textContent = need > 0 ? (left > 0 ? '还差 ' + fmt(left) : '已足够') : '';
        });

        var resin = estimateResinRemaining(model, owned, charLeft, weaponLeft);
        setCalcText('calc-sum-resin', fmt(resin));
        setCalcText('calc-sum-days', resin > 0 ? Math.ceil(resin / 180) + ' 天' : '—');
    }

    function syncInventoryFromMihoyo(button) {
        var model = calcState.model;
        if (!model || !model.avatarId) {
            toast('请先选择角色并计算', 'error');
            return;
        }
        var status = document.getElementById('calc-sync-status');
        if (status) {
            status.textContent = '正在同步背包…';
        }
        button.disabled = true;
        var body = {
            avatarId: model.avatarId,
            avatarLevelCurrent: model.from,
            avatarLevelTarget: model.to,
            element: model.element,
            talentTarget: model.talentTo,
            weaponId: model.weaponId || null,
            weaponLevelCurrent: model.wFrom,
            weaponLevelTarget: model.wTo
        };
        api('/api/mihoyo/inventory-sync', { method: 'POST', body: body })
            .then(function (data) {
                var owned = (data && data.owned) || {};
                var count = 0;
                Object.keys(owned).forEach(function (id) {
                    var value = Math.max(0, Number(owned[id]) || 0);
                    if (id === '202') {
                        calcState.owned.mora = value;
                    } else if (id === '104003') {
                        calcState.owned.heroWit = value;
                    } else if (id === '104002') {
                        calcState.owned.adventurerExp = value;
                    } else if (id === '104001') {
                        calcState.owned.wandererAdvice = value;
                    } else {
                        calcState.owned[id] = value;
                    }
                    count++;
                });
                saveCalcOwned();
                updateCalcInputs();
                calcState.syncedLack = (data && data.lack) || {};
                refreshCalcRemaining();
                if (status) {
                    status.textContent = '背包已同步 · ' + new Date().toLocaleTimeString();
                }
                toast('背包同步成功：' + count + ' 项材料');
            })
            .catch(function (err) {
                if (status) {
                    status.textContent = '同步失败：' + (err.message || '请检查米游社绑定');
                }
                toast(err.message || '同步背包失败', 'error');
            })
            .then(function () {
                button.disabled = false;
            });
    }

    function updateCalcInputs() {
        var box = $('#calc-result');
        if (!box) {
            return;
        }
        Array.prototype.forEach.call(box.querySelectorAll('[data-calc-owned]'), function (input) {
            var key = input.getAttribute('data-calc-owned');
            if (calcState.owned && calcState.owned[key] !== undefined) {
                input.value = calcState.owned[key];
            }
        });
    }

    function setCalcText(id, text) {
        var el = document.getElementById(id);
        if (el) {
            el.textContent = text;
        }
    }

    function calcSummaryItem(label, value) {
        return '<div class="calc-summary-item"><span>' + esc(label) + '</span>'
            + '<strong>' + esc(value) + '</strong></div>';
    }

    function calcMaterialSection(title, items, names, extra) {
        var list = materialRows(items, names);
        if (!list.length) {
            return '';
        }
        return '<div class="calc-section"><h4>' + esc(title) + '</h4>'
            + (extra ? '<p class="calc-extra">' + esc(extra) + '</p>' : '')
            + '<div class="calc-items">' + list.map(function (row) {
                return '<div class="calc-item"><span>' + esc(row.name) + '</span>'
                    + '<b>×' + fmt(row.count) + '</b></div>';
            }).join('') + '</div></div>';
    }

    function materialRows(items, names) {
        return Object.keys(items || {}).map(function (id) {
            var info = (names && names[id]) || {};
            return {
                id: id,
                name: info.name || ('材料 ' + id),
                rank: Number(info.rank) || 0,
                count: Number(items[id]) || 0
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

    function mergeCostItems(target, source) {
        Object.keys(source || {}).forEach(function (id) {
            target[id] = (target[id] || 0) + (Number(source[id]) || 0);
        });
    }

    function weaponExpFor(rank, from, to) {
        var totals = { 5: 9064450, 4: 6291600, 3: 3996450, 2: 1998725, 1: 999625 };
        var total = totals[Number(rank)] || totals[3];
        if (to <= from) {
            return 0;
        }
        return Math.round(total * (to - from) / 89);
    }

    function estimateResinRemaining(model, owned, charLeft, weaponLeft) {
        var boss = sumRemaining(model.charPromote.items, owned, /^113/);
        var books = sumRemaining(model.talent.items, owned, /^1043/);
        var weekly = sumRemaining(model.talent.items, owned, /^113/);
        var weaponMats = sumRemaining(model.weaponPromote.items, owned, /^114/);
        var exp = charLeft + weaponLeft;
        var total = 0;
        if (boss > 0) {
            total += Math.ceil(boss / 1.5) * 40;
        }
        if (books > 0) {
            total += Math.ceil(books / 2.2) * 20;
        }
        if (weekly > 0) {
            total += Math.ceil(weekly / 1.5) * 30;
        }
        if (weaponMats > 0) {
            total += Math.ceil(weaponMats / 2.2) * 20;
        }
        if (exp > 0) {
            total += Math.ceil(exp / 110000) * 20;
        }
        return total;
    }

    function sumRemaining(items, owned, pattern) {
        var total = 0;
        Object.keys(items || {}).forEach(function (id) {
            if (id === '104319' || !pattern.test(id)) {
                return;
            }
            var official = calcState.syncedLack && calcState.syncedLack[id];
            var left = official !== undefined
                ? Math.max(0, Number(official) || 0)
                : Math.max(0, (Number(items[id]) || 0) - (Number(owned[id]) || 0));
            total += left;
        });
        return total;
    }

    function luckPanelHtml(data) {
        var g = gameConfig();
        var weaponWord = g.weaponPool === '光锥活动' ? '光锥' : '武器';
        var charSamples = Number(data.characterUpSamples) || 0;
        var weaponSamples = Number(data.weaponUpSamples) || 0;
        var captureCard = state.game === 'genshin'
            ? statCard('捕获明光触发', data.captureTriggeredCount || 0, '按角色卡池记录自动判定')
            : '';

        return '<section class="panel luck-panel" id="stats-luck-panel">'
            + '<h3>抽卡统计<span class="pool-tag">角色活动 · ' + esc(g.weaponPool) + '</span></h3>'
            + '<div class="stat-grid">'
            + statCard('出货记录', data.wishCount, '全部抽卡记录')
            + statCard('一共抽过', fmt(data.totalPulls || 0) + ' 抽',
                '五星 ' + data.fiveStarWishes + ' 次')
            + statCard('歪了几次', (data.lostCount || 0) + ' 次',
                '小保底 ' + (data.softPityCount || 0) + ' 次')
            + statCard('小保底不歪', (data.softPityUpCount || 0) + ' 次',
                '不歪率 ' + (data.softPityUpRate || 0) + '%')
            + statCard('最多连歪', (data.maxLossStreak || 0) + ' 次',
                '最多连不歪 ' + (data.maxUpStreak || 0) + ' 次')
            + statCard('平均 UP 角色', charSamples ? num(data.characterUpAvgPity) + ' 抽' : '—',
                'UP ' + charSamples + ' 次')
            + statCard('平均 UP ' + weaponWord, weaponSamples ? num(data.weaponUpAvgPity) + ' 抽' : '—',
                'UP ' + weaponSamples + ' 次')
            + statCard('平均每个 UP 角色', charSamples
                ? fmt(data.avgPrimogemsPerUpCharacter) + ' ' + g.currency : '—',
                charSamples ? '均 ' + num(data.characterUpAvgPity) + ' 抽 × 160' : '暂无样本')
            + statCard('平均限定' + weaponWord, weaponSamples
                ? fmt(data.avgPrimogemsPerUpWeapon) + ' ' + g.currency : '—',
                weaponSamples ? '均 ' + num(data.weaponUpAvgPity) + ' 抽 × 160' : '暂无样本')
            + captureCard
            + '</div></section>';
    }

    /* ---------- 五星抽数柱形图 ---------- */

    /** 把五星记录转换成柱形图数据；real 为 true 时隐藏歪的记录并按 UP 周期累计真实抽数。 */
    function pullChartPoints(list, real) {
        var points = [];
        if (real) {
            var cycles = {};
            (list || []).forEach(function (item) {
                var pool = item.pool || '未知卡池';
                var acc = (cycles[pool] || 0) + (Number(item.pityCount) || 0);
                if (item.isUp === true) {
                    points.push({ name: item.itemName || '未命名', type: item.itemType,
                        pool: pool, value: acc, up: true });
                    acc = 0;
                }
                cycles[pool] = acc;
            });
            // 记录按时间升序参与周期累计，展示时最新的一根在上
            return points.reverse();
        }
        return (list || []).map(function (item) {
            return {
                name: item.itemName || '未命名',
                type: item.itemType,
                pool: item.pool || '未知卡池',
                value: Number(item.pityCount) || 0,
                up: item.isUp === true
            };
        }).reverse();
    }

    function pullChartHtml(points, emptyText) {
        if (!points.length) {
            return emptyHtml(emptyText || '还没有五星记录');
        }
        var max = 1;
        points.forEach(function (point) {
            max = Math.max(max, point.value);
        });
        return '<div class="pull-chart">' + points.map(function (point) {
            var width = Math.max(4, Math.round(point.value / max * 100));
            return '<div class="pull-row' + (point.up ? '' : ' lost') + '" title="' + esc(poolLabel(point.pool)) + ' · '
                + (point.up ? 'UP' : '歪') + ' · 用了 ' + point.value + ' 抽">'
                + '<div class="pull-label">'
                + avatarHtml({ itemName: point.name, itemType: point.type })
                + '<span class="pull-name">' + esc(point.name) + '</span></div>'
                + '<div class="pull-track"><span class="pull-bar" style="width:' + width + '%"></span></div>'
                + '<span class="pull-val">' + point.value + '</span>'
                + '</div>';
        }).join('') + '</div>';
    }

    /** 卡池筛选按钮已上移到「保底分析」顶部，图表跟随同一筛选。 */
    function pullPanelHtml() {
        return '<section class="panel pull-panel" id="stats-pull-panel">'
            + '<h3>五星抽数<span class="pool-tag">每次五星用了多少抽</span>'
            + '<button class="btn btn-text pull-toggle" type="button" id="pull-toggle">显示真实抽数</button></h3>'
            + '<p class="pull-summary" id="pull-summary"></p>'
            + '<div class="pull-chart-wrap" id="pull-chart-wrap"></div></section>';
    }

    function renderPullChart(real) {
        var all = (cache.stats && cache.stats.fiveStarRecords) || [];
        cache.pullReal = real;
        var selected = cache.statsPool || '';
        var list = selected ? all.filter(function (item) {
            return (item.pool || '未知卡池') === selected;
        }) : all;
        var points = pullChartPoints(list, real);
        var wrap = $('#pull-chart-wrap');
        var summary = $('#pull-summary');
        var toggle = $('#pull-toggle');
        if (!wrap) {
            return;
        }
        wrap.innerHTML = pullChartHtml(points, selected
            ? poolLabel(selected) + ' 还没有五星记录' : '还没有五星记录');
        if (toggle) {
            toggle.textContent = real ? '显示原始抽数' : '显示真实抽数';
            toggle.classList.toggle('active', real);
        }
        var total = 0;
        points.forEach(function (point) {
            total += point.value;
        });
        if (summary) {
            var scope = selected ? poolLabel(selected) + '：' : '';
            if (real) {
                var hidden = list.filter(function (item) {
                    return item.isUp !== true;
                }).length;
                summary.textContent = scope + '已隐藏 ' + hidden + ' 次歪的记录 · 抽到 UP 一共用了 '
                    + total + ' 抽（含歪掉的抽数）';
            } else {
                summary.textContent = scope + '共 ' + points.length + ' 次五星，合计 ' + total
                    + ' 抽；深色柱为歪掉的五星';
            }
        }
    }

    function bindPullChart() {
        var toggle = $('#pull-toggle');
        if (!toggle) {
            return;
        }
        cache.pullReal = false;
        toggle.addEventListener('click', function () {
            renderPullChart(!cache.pullReal);
        });
        renderPullChart(false);
    }

    /** 保底分析的卡池筛选：同时刷新保底面板与五星抽数。 */
    function bindStatsPoolFilter(data) {
        var bar = $('#stats-pool-filter');
        if (!bar) {
            return;
        }
        bar.addEventListener('click', function (event) {
            var btn = event.target.closest ? event.target.closest('.pull-pool') : null;
            if (!btn || !bar.contains(btn)) {
                return;
            }
            var pool = btn.getAttribute('data-pool');
            if (pool === cache.statsPool) {
                return;
            }
            cache.statsPool = pool;
            cache.statsPools[state.game] = pool;
            Array.prototype.forEach.call(bar.querySelectorAll('.pull-pool'), function (item) {
                item.classList.toggle('active', item.getAttribute('data-pool') === pool);
            });
            var wrap = $('#stats-pity-content');
            if (wrap) {
                var html = statsPityContentHtml(data, pool);
                wrap.innerHTML = html;
                wrap.hidden = !html;
            }
            renderPullChart(cache.pullReal);
        });
    }

    function loadStats() {
        var el = $('#view-stats');
        var g = gameConfig();
        el.innerHTML = '<div class="loading">加载中…</div>';

        return api('/api/stats/overview').then(function (data) {
            var resource = data.resource || {};
            var name = (state.user && (state.user.nickname || state.user.username)) || '旅行者';
            cache.stats = data;

            var active = cache.statsTab || 'character';
            var known = STATS_TABS.some(function (tab) {
                return tab.key === active;
            });
            if (!known) {
                active = 'character';
            }
            cache.statsTab = active;

            el.innerHTML =
                '<div class="page-head">'
                + '<div><p class="eyebrow">Statistics</p><h2>统计</h2>'
                + '<p class="sub">' + esc(name) + ' · 合计可抽 <strong>' + fmt(resource.totalPulls || 0)
                + '</strong> 抽 · 总资产 ' + fmt(resource.totalPrimogems || 0) + ' ' + esc(g.currency)
                + ' · 资源明细见「资源」页</p></div>'
                + '</div>'
                + statsTabsHtml(active)
                + '<div id="stats-tab-body"></div>';

            bindStatsTabs();
            renderStatsTab(active);
        }).catch(function (err) {
            if (state.token) {
                el.innerHTML = errorHtml(err);
            }
        });
    }

    /* ---------------- 统计页：角色面板 / 成就 ---------------- */

    var STATS_TABS = [
        { key: 'character', label: '角色面板' },
        { key: 'achievements', label: '成就' }
    ];

    function statsTabsHtml(active) {
        return '<div class="stats-tabs" id="stats-tabs" role="tablist">'
            + STATS_TABS.map(function (tab) {
                var on = tab.key === active;
                return '<button class="stats-tab' + (on ? ' active' : '') + '" type="button"'
                    + ' role="tab" data-stats-tab="' + tab.key + '"'
                    + ' aria-selected="' + (on ? 'true' : 'false') + '">' + tab.label + '</button>';
            }).join('') + '</div>';
    }

    function bindStatsTabs() {
        var bar = $('#stats-tabs');
        if (!bar) {
            return;
        }
        bar.addEventListener('click', function (event) {
            var btn = event.target.closest ? event.target.closest('[data-stats-tab]') : null;
            if (!btn) {
                return;
            }
            var key = btn.getAttribute('data-stats-tab');
            if (key === cache.statsTab) {
                return;
            }
            cache.statsTab = key;
            Array.prototype.forEach.call(bar.querySelectorAll('[data-stats-tab]'), function (item) {
                var on = item.getAttribute('data-stats-tab') === key;
                item.classList.toggle('active', on);
                item.setAttribute('aria-selected', on ? 'true' : 'false');
            });
            renderStatsTab(key);
        });
    }

    function renderStatsTab(key) {
        var body = $('#stats-tab-body');
        if (!body) {
            return;
        }
        if (key === 'achievements') {
            body.innerHTML = '<div id="stats-ach-body"></div>';
            loadAchievements($('#stats-ach-body'), true);
            return;
        }
        body.innerHTML = '<div id="stats-character" class="stats-character">'
            + '<div class="loading">加载角色面板…</div></div>';
        loadCharacterPanel();
    }

    /* ---------------- 角色面板 / 已装备圣遗物 ---------------- */
    var charPanelState = { list: null, avatarId: null, detail: null, scoreMode: 'cv' };
    var PANEL_TARGET_DEFAULT = { cr: 60, cd: 120, atk: 2000, hp: 30000, def: 2000, er: 120, em: 100 };

    /** 毕业目标可选的目标行：标签、单位、取哪个面板属性 */
    var PANEL_TARGET_ROWS = {
        cr: { label: '暴击率', unit: '%', step: 0.1 },
        cd: { label: '暴击伤害', unit: '%', step: 0.1 },
        atk: { label: '攻击力', unit: '', step: 10, flat: 'FIGHT_PROP_ATTACK' },
        hp: { label: '生命值', unit: '', step: 100, flat: 'FIGHT_PROP_HP' },
        def: { label: '防御力', unit: '', step: 10, flat: 'FIGHT_PROP_DEFENSE' },
        er: { label: '元素充能', unit: '%', step: 0.1 },
        em: { label: '元素精通', unit: '', step: 10 }
    };

    /** 词条组：rows 决定展示哪些目标，values 里缺的项用默认目标补齐 */
    function targetProfile(rows, values) {
        var merged = {};
        rows.forEach(function (key) {
            merged[key] = values && values[key] != null ? values[key] : PANEL_TARGET_DEFAULT[key];
        });
        var main = 'atk';
        if (rows.indexOf('hp') >= 0) {
            main = 'hp';
        } else if (rows.indexOf('def') >= 0) {
            main = 'def';
        } else if (rows.indexOf('em') >= 0 && rows.indexOf('atk') < 0) {
            main = 'em';
        }
        return { rows: rows, values: merged, main: main };
    }

    /** 攻击向默认模板：双爆 + 攻击力 + 充能 */
    var PANEL_TARGET_ATK = targetProfile(['cr', 'cd', 'atk', 'er'], {});

    /**
     * 角色毕业词条：按社区面板参考（低命 + 精一 / 四星武器）整理，
     * 数值取主流配装的可达线；未收录的角色走攻击向默认模板。
     */
    var PANEL_CHAR_TARGETS = {
        /* ---- 攻击向主 C ---- */
        '迪卢克': targetProfile(['cr', 'cd', 'atk', 'em'], { cr: 80, cd: 170, atk: 2200, em: 150 }),
        '可莉': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 75, cd: 170, atk: 2200, er: 130 }),
        '刻晴': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 80, cd: 200, atk: 2200, er: 120 }),
        '甘雨': targetProfile(['cr', 'cd', 'atk', 'em'], { cr: 65, cd: 180, atk: 2300, em: 300 }),
        '魈': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 85, cd: 190, atk: 2300, er: 120 }),
        '宵宫': targetProfile(['cr', 'cd', 'atk', 'em'], { cr: 75, cd: 150, atk: 2200, em: 100 }),
        '神里绫华': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 45, cd: 220, atk: 2200, er: 130 }),
        '优菈': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 70, cd: 180, atk: 2200, er: 130 }),
        '神里绫人': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 90, cd: 200, atk: 2200, er: 120 }),
        '流浪者': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 75, cd: 180, atk: 2200, er: 120 }),
        '林尼': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 60, cd: 240, atk: 2200, er: 120 }),
        '莱欧斯利': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 50, cd: 240, atk: 2200, er: 120 }),
        '娜维娅': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 85, cd: 180, atk: 2200, er: 120 }),
        '嘉明': targetProfile(['cr', 'cd', 'atk', 'em'], { cr: 70, cd: 170, atk: 2000, em: 100 }),
        '阿蕾奇诺': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 90, cd: 180, atk: 2300, er: 110 }),
        '克洛琳德': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 75, cd: 220, atk: 2200, er: 130 }),
        '艾梅莉埃': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 90, cd: 180, atk: 2200, er: 120 }),
        '基尼奇': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 70, cd: 180, atk: 2200, er: 120 }),
        '恰斯卡': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 70, cd: 160, atk: 2100, er: 120 }),
        '玛薇卡': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 75, cd: 180, atk: 2300, er: 120 }),
        '丝柯克': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 70, cd: 200, atk: 2400, er: 120 }),
        '瓦雷莎': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 70, cd: 160, atk: 2200, er: 130 }),
        '菲林斯': targetProfile(['atk', 'cr', 'cd', 'em'], { atk: 2400, cr: 65, cd: 190, em: 200 }),
        '赛索斯': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 70, cd: 150, atk: 2000, er: 130 }),
        '菲米尼': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 70, cd: 150, atk: 2100, er: 120 }),
        '凝光': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 70, cd: 150, atk: 2000, er: 130 }),
        '烟绯': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 70, cd: 150, atk: 2000, er: 130 }),
        '重云': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 65, cd: 130, atk: 2000, er: 130 }),
        '雷泽': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 65, cd: 130, atk: 2100, er: 120 }),
        '安柏': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 65, cd: 130, atk: 2000, er: 130 }),
        '凯亚': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 65, cd: 130, atk: 2000, er: 140 }),
        '丽莎': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 65, cd: 130, atk: 2000, er: 160 }),
        '埃洛伊': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 65, cd: 130, atk: 2100, er: 120 }),
        '菲谢尔': targetProfile(['cr', 'cd', 'atk', 'em'], { cr: 75, cd: 160, atk: 2100, em: 100 }),
        '北斗': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 65, cd: 130, atk: 1900, er: 170 }),
        '辛焱': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 65, cd: 130, atk: 2000, er: 130 }),
        '达达利亚': targetProfile(['cr', 'cd', 'atk', 'em'], { cr: 85, cd: 190, atk: 2200, em: 150 }),
        '旅行者': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 65, cd: 130, atk: 2000, er: 130 }),
        '奇偶·男性': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 65, cd: 130, atk: 2000, er: 120 }),
        '奇偶·女性': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 65, cd: 130, atk: 2000, er: 120 }),
        /* ---- 生命向 ---- */
        '胡桃': targetProfile(['hp', 'cr', 'cd', 'em'], { hp: 32000, cr: 70, cd: 200, em: 150 }),
        '夜兰': targetProfile(['hp', 'cr', 'cd', 'er'], { hp: 33000, cr: 75, cd: 150, er: 180 }),
        '那维莱特': targetProfile(['hp', 'cr', 'cd', 'er'], { hp: 40000, cr: 60, cd: 250, er: 110 }),
        '芙宁娜': targetProfile(['hp', 'er', 'cr', 'cd'], { hp: 38000, er: 150, cr: 85, cd: 200 }),
        '玛拉妮': targetProfile(['hp', 'cr', 'cd', 'em'], { hp: 30000, cr: 70, cd: 160, em: 100 }),
        '哥伦比娅': targetProfile(['hp', 'cr', 'cd', 'er'], { hp: 33000, cr: 70, cd: 140, er: 140 }),
        '珊瑚宫心海': targetProfile(['hp', 'er'], { hp: 40000, er: 130 }),
        '妮露': targetProfile(['hp', 'em'], { hp: 70000, em: 200 }),
        '希格雯': targetProfile(['hp', 'er'], { hp: 60000, er: 140 }),
        '白术': targetProfile(['hp', 'em', 'er'], { hp: 30000, em: 200, er: 220 }),
        '钟离': targetProfile(['hp', 'er'], { hp: 50000, er: 130 }),
        '迪奥娜': targetProfile(['hp', 'er'], { hp: 30000, er: 220 }),
        '托马': targetProfile(['hp', 'er'], { hp: 30000, er: 180 }),
        '莱依拉': targetProfile(['hp', 'er'], { hp: 30000, er: 150 }),
        '瑶瑶': targetProfile(['hp', 'er'], { hp: 42000, er: 150 }),
        '夏沃蕾': targetProfile(['hp', 'er'], { hp: 40000, er: 160 }),
        '芭芭拉': targetProfile(['hp', 'er'], { hp: 30000, er: 180 }),
        '多莉': targetProfile(['hp', 'er'], { hp: 30000, er: 200 }),
        '绮良良': targetProfile(['hp', 'er'], { hp: 30000, er: 180 }),
        '坎蒂丝': targetProfile(['hp', 'er'], { hp: 30000, er: 200 }),
        '迪希雅': targetProfile(['hp', 'cr', 'cd', 'er'], { hp: 30000, cr: 80, cd: 170, er: 160 }),
        '久岐忍': targetProfile(['em', 'hp', 'er'], { em: 900, hp: 30000, er: 140 }),
        '夏洛蒂': targetProfile(['er', 'atk'], { er: 200, atk: 2000 }),
        '米卡': targetProfile(['hp', 'er'], { hp: 30000, er: 230 }),
        '七七': targetProfile(['atk', 'er'], { atk: 2200, er: 180 }),
        '闲云': targetProfile(['atk', 'er'], { atk: 4000, er: 160 }),
        '爱可菲': targetProfile(['atk', 'er'], { atk: 2200, er: 200 }),
        /* ---- 防御向 ---- */
        '荒泷一斗': targetProfile(['def', 'cr', 'cd', 'er'], { def: 2400, cr: 90, cd: 200, er: 130 }),
        '阿贝多': targetProfile(['def', 'cr', 'cd'], { def: 2600, cr: 70, cd: 120 }),
        '千织': targetProfile(['def', 'cr', 'cd'], { def: 2400, cr: 90, cd: 200 }),
        '诺艾尔': targetProfile(['def', 'cr', 'cd', 'er'], { def: 2200, cr: 60, cd: 120, er: 130 }),
        '兹白': targetProfile(['def', 'cr', 'cd', 'er'], { def: 2400, cr: 60, cd: 120, er: 120 }),
        '希诺宁': targetProfile(['def', 'er'], { def: 2500, er: 150 }),
        '五郎': targetProfile(['def', 'er'], { def: 2000, er: 250 }),
        '云堇': targetProfile(['def', 'er'], { def: 2600, er: 180 }),
        '卡齐娜': targetProfile(['def', 'er'], { def: 2000, er: 150 }),
        '莉奈娅': targetProfile(['def', 'cr', 'cd', 'er'], { def: 2600, cr: 60, cd: 120, er: 170 }),
        /* ---- 精通向 ---- */
        '枫原万叶': targetProfile(['em', 'er'], { em: 950, er: 130 }),
        '砂糖': targetProfile(['em', 'er'], { em: 900, er: 190 }),
        '纳西妲': targetProfile(['em', 'cr', 'cd', 'er'], { em: 750, cr: 55, cd: 150, er: 120 }),
        '艾尔海森': targetProfile(['em', 'cr', 'cd'], { em: 300, cr: 70, cd: 190 }),
        '提纳里': targetProfile(['em', 'cr', 'cd'], { em: 350, cr: 80, cd: 180 }),
        '赛诺': targetProfile(['em', 'cr', 'cd', 'er'], { em: 350, cr: 90, cd: 200, er: 130 }),
        '八重神子': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 75, cd: 180, atk: 2100, er: 120 }),
        '鹿野院平藏': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 75, cd: 150, atk: 2000, er: 120 }),
        '梦见月瑞希': targetProfile(['em', 'er'], { em: 900, er: 160 }),
        '茜特菈莉': targetProfile(['em', 'er'], { em: 700, er: 150 }),
        '蓝砚': targetProfile(['atk', 'er'], { atk: 2000, er: 150 }),
        '柯莱': targetProfile(['em', 'er'], { em: 500, er: 220 }),
        '卡维': targetProfile(['em', 'er'], { em: 700, er: 130 }),
        '早柚': targetProfile(['em', 'er'], { em: 800, er: 160 }),
        '菈乌玛': targetProfile(['em', 'er', 'cr', 'cd'], { em: 1000, er: 180, cr: 50, cd: 150 }),
        '奈芙尔': targetProfile(['em', 'cr', 'cd', 'er'], { em: 700, cr: 60, cd: 170, er: 125 }),
        /* ---- 高充能辅助 ---- */
        '雷电将军': targetProfile(['er', 'atk', 'cr', 'cd'], { er: 280, atk: 2000, cr: 60, cd: 140 }),
        '香菱': targetProfile(['er', 'atk', 'cr', 'cd'], { er: 220, atk: 1800, cr: 60, cd: 140 }),
        '行秋': targetProfile(['er', 'atk', 'cr', 'cd'], { er: 220, atk: 1500, cr: 65, cd: 130 }),
        '班尼特': targetProfile(['er', 'hp'], { er: 240, hp: 22000 }),
        '申鹤': targetProfile(['atk', 'er'], { atk: 4000, er: 160 }),
        '九条裟罗': targetProfile(['er', 'cr', 'cd', 'atk'], { er: 210, cr: 80, cd: 140, atk: 1800 }),
        '莫娜': targetProfile(['er', 'cr', 'cd'], { er: 270, cr: 50, cd: 100 }),
        '珐露珊': targetProfile(['er', 'atk'], { er: 240, atk: 1800 }),
        '琴': targetProfile(['er', 'atk'], { er: 240, atk: 1800 }),
        '罗莎莉亚': targetProfile(['er', 'cr', 'cd'], { er: 160, cr: 70, cd: 120 }),
        '琳妮特': targetProfile(['er', 'atk'], { er: 180, atk: 1800 }),
        '欧洛伦': targetProfile(['er', 'atk'], { er: 200, atk: 1800 }),
        '温迪': targetProfile(['er', 'cr', 'cd', 'atk'], { er: 250, cr: 55, cd: 110, atk: 1800 }),
        '伊安珊': targetProfile(['er', 'atk'], { er: 200, atk: 2000 }),
        '伊法': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 70, cd: 150, atk: 2100, er: 140 }),
        /* ---- 6.x–7.x 新角色（观测枢 / 米游社 / Icy Veins 资料） ---- */
        '杜林': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 70, cd: 160, atk: 2100, er: 130 }),
        '爱诺': targetProfile(['em', 'er', 'cr'], { em: 600, er: 200, cr: 65 }),
        '雅珂达': targetProfile(['em', 'er'], { em: 500, er: 200 }),
        '叶洛亚': targetProfile(['em', 'er'], { em: 600, er: 200 }),
        '法尔伽': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 70, cd: 180, atk: 2300, er: 120 }),
        '洛恩': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 75, cd: 180, atk: 2300, er: 120 }),
        '尼可': targetProfile(['atk', 'er'], { atk: 2600, er: 190 }),
        '布伦妮': targetProfile(['atk', 'er'], { atk: 3000, er: 180 }),
        '桑多涅': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 75, cd: 190, atk: 2300, er: 120 }),
        '沃雅妮莎': targetProfile(['hp', 'er'], { hp: 35000, er: 180 }),
        '薇斯纳': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 75, cd: 180, atk: 2300, er: 120 }),
        '阿罗夏': targetProfile(['er', 'atk'], { er: 240, atk: 1800 }),
        '奥黛塔': targetProfile(['cr', 'cd', 'atk', 'er'], { cr: 70, cd: 190, atk: 2400, er: 120 }),
        '伊涅芙': targetProfile(['atk', 'cr', 'cd', 'er'], { atk: 2100, cr: 70, cd: 150, er: 130 }),
        '塔利雅': targetProfile(['hp', 'er'], { hp: 40000, er: 180 })
    };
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
    /** 新版角色详情把属性名换成数字 ID，这里映射回旧字段名 */
    var PANEL_PROP_KEYS_BY_ID = {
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

    function panelPropKey(type) {
        if (type === undefined || type === null || type === '') {
            return '';
        }
        return PANEL_PROP_KEYS_BY_ID[String(type)] || String(type);
    }

    function panelNum(value) {
        return Number(value) || 0;
    }

    /** 把官方字符串（可能带 %）统一成旧口径：百分比存成 0.456 这样的比例 */
    function panelValueOf(type, value) {
        var text = String(value === undefined || value === null ? '' : value).trim();
        var num = parseFloat(text);
        if (isNaN(num)) {
            return 0;
        }
        if (PERCENT_PROPS[panelPropKey(type)]) {
            return text.indexOf('%') >= 0 ? num / 100 : num;
        }
        return num;
    }

    function panelPercentOf(type, value) {
        return panelValueOf(type, value) * 100;
    }

    /** 详情里的属性对象可能叫 final / final_value / value */
    function panelPropRaw(item) {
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

    function panelPercent(value) {
        return panelNum(value) * 100;
    }

    function panelPropText(type, value) {
        var key = panelPropKey(type);
        if (PERCENT_PROPS[key]) {
            return panelPercentOf(key, value).toFixed(1) + '%';
        }
        return fmt(Math.round(panelValueOf(key, value)));
    }

    function panelPropLabel(type) {
        var key = panelPropKey(type);
        return PROP_LABELS[key] || (key || '属性');
    }

    function charPanelPropMap(detail) {
        var map = {};
        if (!detail) {
            return map;
        }
        // 新版详情把面板拆成四组属性，selected 的最终值优先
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
                    var key = panelPropKey(item.property_type);
                    if (key) {
                        map[key] = panelValueOf(key, panelPropRaw(item));
                    }
                });
            });
        // 兼容旧结构
        (detail.prop || []).forEach(function (item) {
            if (!item) {
                return;
            }
            var key = panelPropKey(item.property_type);
            if (key && map[key] === undefined) {
                map[key] = panelValueOf(key, panelPropRaw(item));
            }
        });
        return map;
    }

    function loadCharacterPanel(force) {
        var box = $('#stats-character');
        if (!box) {
            return;
        }
        if (state.game !== 'genshin') {
            box.innerHTML = '<p class="empty">角色面板目前仅支持原神</p>';
            return;
        }
        if (!state.profileUid) {
            box.innerHTML = '<section class="panel"><p class="panel-desc">'
                + '角色面板需要绑定具体 UID 档案。请先在顶部添加或切换到具体 UID，再绑定米游社。</p>'
                + '<div class="panel-actions"><button class="btn btn-primary btn-sm" '
                + 'id="char-add-uid" type="button">添加 UID 档案</button></div></section>';
            var add = $('#char-add-uid');
            if (add) {
                add.addEventListener('click', promptAddProfile);
            }
            return;
        }
        if (charPanelState.list && !force) {
            renderCharacterShell(box);
            return;
        }
        box.innerHTML = '<div class="loading">正在读取角色列表…</div>';
        api('/api/mihoyo/characters' + (force ? '?force=true' : '')).then(function (data) {
            var list = mergeAvatarList(data);
            charPanelState.list = list;
            if (!list.length) {
                box.innerHTML = '<p class="empty">账号里还没有可展示的角色</p>';
                return;
            }
            if (!charPanelState.avatarId) {
                charPanelState.avatarId = list[0].id;
            }
            renderCharacterShell(box);
            loadCharacterDetail(charPanelState.avatarId, force);
        }).catch(function (err) {
            box.innerHTML = '<section class="panel"><p class="panel-desc">'
                + esc(err.message || '读取角色列表失败')
                + '</p><div class="panel-actions"><button class="btn btn-outline btn-sm" '
                + 'id="char-retry" type="button">重试</button></div></section>';
            var retry = $('#char-retry');
            if (retry) {
                retry.addEventListener('click', function () {
                    charPanelState.list = null;
                    loadCharacterPanel(true);
                });
            }
        });
    }

    /** 角色列表兼容 list / avatars 等字段，多个都在时按 id 合并，避免新版角色被旧字段截断 */
    function mergeAvatarList(data) {
        var groups = [];
        ['list', 'avatars', 'avatar_list', 'character_list'].forEach(function (key) {
            if (data && Array.isArray(data[key])) {
                groups.push(data[key]);
            }
        });
        if (!groups.length && Array.isArray(data)) {
            groups.push(data);
        }
        var merged = [];
        var seen = {};
        groups.forEach(function (group) {
            group.forEach(function (item) {
                var id = item && item.id;
                if (!id || seen[id]) {
                    return;
                }
                seen[id] = 1;
                merged.push(item);
            });
        });
        return merged;
    }

    function renderCharacterShell(box) {
        var list = (charPanelState.list || []).slice().sort(function (a, b) {
            return (b.level || 0) - (a.level || 0);
        });
        var options = list.map(function (item) {
            return '<option value="' + item.id + '"'
                + (item.id === charPanelState.avatarId ? ' selected' : '') + '>'
                + esc(item.name || ('角色 ' + item.id)) + ' · Lv.' + (item.level || 1) + '</option>';
        }).join('');
        box.innerHTML = '<section class="panel char-panel">'
            + '<div class="char-panel-head">'
            + '<h3>角色面板<span class="pool-tag">官方详情 · 共 ' + list.length + ' 位</span></h3>'
            + '<div class="char-panel-tools">'
            + '<label class="field char-picker"><span>选择角色</span>'
            + '<select id="char-panel-select">' + options + '</select></label>'
            + '<button class="btn btn-outline btn-sm" id="char-refresh" type="button">刷新</button>'
            + '</div>'
            + '</div>'
            + '<div id="char-panel-detail" class="char-panel-detail">'
            + '<div class="loading">加载角色详情…</div></div>'
            + '</section>';
        var select = $('#char-panel-select');
        if (select) {
            select.addEventListener('change', function () {
                charPanelState.avatarId = Number(select.value);
                charPanelState.detail = null;
                loadCharacterDetail(charPanelState.avatarId, false);
            });
        }
        var refresh = $('#char-refresh');
        if (refresh) {
            refresh.addEventListener('click', function () {
                charPanelState.list = null;
                charPanelState.detail = null;
                loadCharacterPanel(true);
            });
        }
        if (charPanelState.detail) {
            renderCharacterDetail();
        }
    }

    function loadCharacterDetail(avatarId, force) {
        var box = $('#char-panel-detail');
        if (!box) {
            return;
        }
        box.innerHTML = '<div class="loading">加载角色详情…</div>';
        api('/api/mihoyo/character-detail?avatarId=' + avatarId
            + (force ? '&force=true' : '')).then(function (data) {
            var list = data && (data.list || data.avatars);
            var detail = Array.isArray(list) ? list[0] : (data || {});
            charPanelState.detail = detail;
            renderCharacterDetail();
        }).catch(function (err) {
            box.innerHTML = '<p class="empty">' + esc(err.message || '读取角色详情失败') + '</p>';
        });
    }

    function charPanelTargetKey(avatarId) {
        return 'sg_panel_target_' + storageUser() + '_' + profileGame() + '_' + avatarId;
    }

    function panelCharName() {
        var char = (charPanelState.list || []).filter(function (item) {
            return item.id === charPanelState.avatarId;
        })[0] || {};
        var base = (charPanelState.detail || {}).base || {};
        return char.name || base.name || '';
    }

    /** 当前角色的毕业词条组：未收录的角色走攻击向默认模板 */
    function panelCharProfile() {
        return PANEL_CHAR_TARGETS[panelCharName()] || PANEL_TARGET_ATK;
    }

    /** 某条目标行的当前面板值 */
    function panelTargetCurrent(key, props) {
        if (key === 'cr') {
            return panelPercent(props.FIGHT_PROP_CRITICAL);
        }
        if (key === 'cd') {
            return panelPercent(props.FIGHT_PROP_CRITICAL_HURT);
        }
        if (key === 'er') {
            return panelPercent(props.FIGHT_PROP_CHARGE_EFFICIENCY);
        }
        if (key === 'em') {
            return panelNum(props.FIGHT_PROP_ELEMENT_MASTERY);
        }
        return panelNum(props[PANEL_TARGET_ROWS[key].flat]);
    }

    /** 毕业目标模板：角色词条组 + 武器副属性 + 四件套效果微调 */
    function panelTargetTemplate() {
        var profile = panelCharProfile();
        var targets = Object.assign({}, profile.values);
        var detail = charPanelState.detail || {};
        var weapon = detail.weapon || {};
        var subType = panelPropKey((weapon.sub_property || {}).property_type);
        if (subType === 'FIGHT_PROP_CRITICAL') {
            if (targets.cr != null) {
                targets.cr = 70;
            }
            if (targets.cd != null) {
                targets.cd = 140;
            }
        } else if (subType === 'FIGHT_PROP_CRITICAL_HURT') {
            if (targets.cd != null) {
                targets.cd = 160;
            }
        } else if (subType === 'FIGHT_PROP_ATTACK_PERCENT') {
            if (targets.atk != null) {
                targets.atk = 2200;
            }
        } else if (subType === 'FIGHT_PROP_HP_PERCENT') {
            if (targets.hp != null) {
                targets.hp = 33000;
            }
            if (targets.atk != null) {
                targets.atk = 1900;
            }
        } else if (subType === 'FIGHT_PROP_DEFENSE_PERCENT') {
            if (targets.def != null) {
                targets.def = 2200;
            }
            if (targets.atk != null) {
                targets.atk = 1900;
            }
        } else if (subType === 'FIGHT_PROP_CHARGE_EFFICIENCY') {
            if (targets.er != null) {
                targets.er = Math.max(targets.er, 180);
            }
        } else if (subType === 'FIGHT_PROP_ELEMENT_MASTERY') {
            if (targets.em != null) {
                targets.em = Math.max(targets.em, 200);
            }
        }

        var counts = {};
        (detail.relics || detail.reliquary_list || []).forEach(function (art) {
            var setName = art && art.set && art.set.name;
            if (setName) {
                counts[setName] = (counts[setName] || 0) + 1;
            }
        });
        var mainSet = Object.keys(counts).filter(function (name) {
            return counts[name] >= 4;
        })[0];
        if (mainSet === '绝缘之旗印') {
            if (targets.er != null) {
                targets.er = Math.max(targets.er, 200);
            }
            if (targets.atk != null) {
                targets.atk = Math.max(targets.atk, 2100);
            }
        } else if (mainSet === '冰风迷途的勇士' || mainSet === '逐影猎人') {
            if (targets.cr != null) {
                targets.cr = Math.min(targets.cr, 50);
            }
            if (targets.cd != null) {
                targets.cd = Math.max(targets.cd, 150);
            }
        } else if (mainSet === '深林的记忆' || mainSet === '饰金之梦') {
            if (targets.em != null) {
                targets.em = Math.max(targets.em, 400);
            }
        } else if (mainSet === '翠绿之影') {
            if (targets.em != null) {
                targets.em = Math.max(targets.em, 400);
            }
        } else if (mainSet === '华馆梦醒形骸记') {
            if (targets.def != null) {
                targets.def = Math.max(targets.def, 2400);
            }
        } else if (mainSet === '千岩牢固') {
            if (targets.hp != null) {
                targets.hp = Math.max(targets.hp, 33000);
            }
        } else if (mainSet === '花海甘露之光') {
            if (targets.hp != null) {
                targets.hp = Math.max(targets.hp, 35000);
            }
        }
        return targets;
    }

    function loadCharPanelTargets(avatarId) {
        var profile = panelCharProfile();
        var saved = safeParse(localStorage.getItem(charPanelTargetKey(avatarId))) || {};
        var targets = panelTargetTemplate();
        profile.rows.forEach(function (key) {
            if (saved[key] != null) {
                targets[key] = panelNum(saved[key]);
            }
        });
        /* 旧版把生命 / 防御目标也写在 atk 键上，按当前词条组迁移 */
        if (saved.atk != null && saved.hp == null && saved.def == null) {
            var legacy = panelNum(saved.atk);
            if (profile.main === 'hp' && legacy >= 10000 && targets.hp != null) {
                targets.hp = legacy;
            } else if (profile.main === 'def' && legacy >= 500 && targets.def != null) {
                targets.def = legacy;
            }
        }
        return targets;
    }

    function saveCharPanelTargets(avatarId, targets) {
        localStorage.setItem(charPanelTargetKey(avatarId), JSON.stringify(targets));
    }

    function renderCharacterDetail() {
        var box = $('#char-panel-detail');
        var detail = charPanelState.detail;
        if (!box || !detail) {
            return;
        }
        var char = (charPanelState.list || []).filter(function (item) {
            return item.id === charPanelState.avatarId;
        })[0] || {};
        var props = charPanelPropMap(detail);
        var weapon = detail.weapon || {};
        var artifacts = detail.relics || detail.reliquary_list || [];
        var targets = loadCharPanelTargets(charPanelState.avatarId);
        var elemental = elementalBonus(props);

        var html = '<div class="char-hero">'
            + '<div class="char-hero-main">'
            + (char.icon ? '<img class="char-hero-avatar" src="' + esc(char.icon) + '" alt=""/ >' : '')
            + '<div><strong>' + esc(char.name || '角色') + '</strong>'
            + '<span>Lv.' + esc(String(char.level || '')) + ' · ' + esc(char.element || '')
            + '</span></div></div>'
            + '<div class="char-hero-meta">'
            + '<span>命座 ' + esc(String(char.actived_constellation_num || 0)) + '</span>'
            + '<span>好感 ' + esc(String(char.fetter || 0)) + '</span>'
            + '</div></div>';

        html += '<div class="char-stats">'
            + charPanelStat('生命值', fmt(Math.round(panelNum(props.FIGHT_PROP_HP))))
            + charPanelStat('攻击力', fmt(Math.round(panelNum(props.FIGHT_PROP_ATTACK))))
            + charPanelStat('防御力', fmt(Math.round(panelNum(props.FIGHT_PROP_DEFENSE))))
            + charPanelStat('暴击率', panelPercent(props.FIGHT_PROP_CRITICAL).toFixed(1) + '%')
            + charPanelStat('暴击伤害', panelPercent(props.FIGHT_PROP_CRITICAL_HURT).toFixed(1) + '%')
            + charPanelStat('元素充能', panelPercent(props.FIGHT_PROP_CHARGE_EFFICIENCY).toFixed(1) + '%')
            + charPanelStat('元素精通', fmt(Math.round(panelNum(props.FIGHT_PROP_ELEMENT_MASTERY))))
            + charPanelStat('元素伤害', elemental)
            + '</div>';

        html += charWeaponHtml(weapon);
        html += charTargetsHtml(props, targets);
        html += charArtifactsHtml(artifacts, props);
        html += charSimulationHtml(weapon, props);
        box.innerHTML = html;
        bindCharPanelTargets(props);
        bindCharScoreTabs();
        bindCharSimulation(props);
    }

    function bindCharScoreTabs() {
        var box = $('#char-panel-detail');
        if (!box) {
            return;
        }
        Array.prototype.forEach.call(box.querySelectorAll('[data-score-mode]'), function (button) {
            button.addEventListener('click', function () {
                var mode = button.getAttribute('data-score-mode');
                if (mode === charPanelState.scoreMode) {
                    return;
                }
                charPanelState.scoreMode = mode;
                renderCharacterDetail();
            });
        });
    }

    function charPanelStat(label, value) {
        return '<div class="char-stat"><span>' + esc(label) + '</span>'
            + '<strong>' + esc(value) + '</strong></div>';
    }

    function elementalBonus(props) {
        var best = 0;
        Object.keys(props).forEach(function (key) {
            if (key.indexOf('_ADD_HURT') >= 0 && key !== 'FIGHT_PROP_PHYSICAL_ADD_HURT') {
                best = Math.max(best, panelPercent(props[key]));
            }
        });
        return best > 0 ? best.toFixed(1) + '%' : '—';
    }

    function charWeaponHtml(weapon) {
        if (!weapon || !weapon.name) {
            return '';
        }
        var main = weapon.main_property || {};
        var sub = weapon.sub_property || {};
        return '<div class="char-weapon">'
            + '<div class="char-weapon-name"><strong>' + esc(weapon.name) + '</strong>'
            + '<span>Lv.' + esc(String(weapon.level || ''))
            + ' · 精炼 ' + esc(String(weapon.affix_level || 1)) + '</span></div>'
            + '<div class="char-weapon-stats">'
            + '<span>' + esc(panelPropLabel(main.property_type)) + ' '
            + esc(panelPropText(main.property_type, panelPropRaw(main))) + '</span>'
            + (sub.property_type ? '<span>' + esc(panelPropLabel(sub.property_type)) + ' '
                + esc(panelPropText(sub.property_type, panelPropRaw(sub))) + '</span>' : '')
            + '</div></div>';
    }

    function charTargetsHtml(props, targets) {
        var profile = panelCharProfile();
        var rows = profile.rows.map(function (key) {
            var def = PANEL_TARGET_ROWS[key];
            return {
                key: key,
                label: def.label,
                unit: def.unit,
                step: def.step,
                current: panelTargetCurrent(key, props)
            };
        });
        return '<div class="char-targets"><h4>毕业目标</h4>'
            + '<p class="panel-desc">按该角色的主流词条生成模板，可自行修改并保存在本机；攻击 / 生命 / 防御按面板总值计算。</p>'
            + rows.map(function (row) {
                var target = panelNum(targets[row.key]);
                var diff = target - row.current;
                var gap = row.unit === '%' ? diff.toFixed(1) : String(Math.round(diff));
                var current = row.unit === '%' ? row.current.toFixed(1) : String(Math.round(row.current));
                var diffText = diff <= 0 ? '已达标' : '还差 ' + gap + row.unit;
                return '<div class="char-target-row" data-target-row="' + row.key + '">'
                    + '<span>' + esc(row.label) + '</span>'
                    + '<em>当前 ' + current + row.unit + '</em>'
                    + '<input type="number" step="' + row.step + '" data-char-target="' + row.key
                    + '" value="' + target + '"/>'
                    + '<b data-target-diff="' + row.key + '">' + esc(diffText) + '</b>'
                    + '</div>';
            }).join('') + '</div>';
    }

    function bindCharPanelTargets(props) {
        var box = $('#char-panel-detail');
        if (!box) {
            return;
        }
        var profile = panelCharProfile();
        var targets = loadCharPanelTargets(charPanelState.avatarId);
        var currentMap = {};
        profile.rows.forEach(function (key) {
            currentMap[key] = panelTargetCurrent(key, props);
        });
        Array.prototype.forEach.call(box.querySelectorAll('[data-char-target]'), function (input) {
            input.addEventListener('input', function () {
                var key = input.getAttribute('data-char-target');
                targets[key] = panelNum(input.value);
                saveCharPanelTargets(charPanelState.avatarId, targets);
                var unit = (PANEL_TARGET_ROWS[key] || {}).unit || '';
                var diff = targets[key] - currentMap[key];
                var el = box.querySelector('[data-target-diff="' + key + '"]');
                if (el) {
                    var gap = unit === '%' ? diff.toFixed(1) : String(Math.round(diff));
                    el.textContent = diff <= 0 ? '已达标' : '还差 ' + gap + unit;
                    el.classList.toggle('ok', diff <= 0);
                }
            });
        });
    }

    /** 单件圣遗物评分：双爆 / 综合（综合按角色主堆属性加权） */
    function artifactScore(art, mode) {
        var cr = 0;
        var cd = 0;
        var atk = 0;
        var hp = 0;
        var def = 0;
        var er = 0;
        var em = 0;
        (art.sub_property_list || []).forEach(function (sub) {
            var key = panelPropKey(sub.property_type);
            var value = panelPercentOf(sub.property_type, panelPropRaw(sub));
            if (key === 'FIGHT_PROP_CRITICAL') {
                cr = value;
            } else if (key === 'FIGHT_PROP_CRITICAL_HURT') {
                cd = value;
            } else if (key === 'FIGHT_PROP_ATTACK_PERCENT') {
                atk = value;
            } else if (key === 'FIGHT_PROP_HP_PERCENT') {
                hp = value;
            } else if (key === 'FIGHT_PROP_DEFENSE_PERCENT') {
                def = value;
            } else if (key === 'FIGHT_PROP_CHARGE_EFFICIENCY') {
                er = value;
            } else if (key === 'FIGHT_PROP_ELEMENT_MASTERY') {
                em = panelValueOf(key, panelPropRaw(sub));
            }
        });
        var cv = cr * 2 + cd;
        if (mode === 'cv') {
            return cv;
        }
        var main = panelCharProfile().main;
        if (main === 'em') {
            return cv + em * 1 + er * 0.5;
        }
        var mainPct = main === 'hp' ? hp : (main === 'def' ? def : atk);
        return cv + mainPct * 1.33 + er * 0.5 + em * 0.33;
    }

    function charArtifactsHtml(artifacts, props) {
        var profile = panelCharProfile();
        var mode = charPanelState.scoreMode || 'cv';
        var isCv = mode === 'cv';
        var scoreName = isCv ? '双爆' : '综合';
        var tabs = '<div class="char-score-tabs">'
            + '<button type="button" class="btn btn-sm ' + (isCv ? 'btn-primary' : 'btn-outline')
            + '" data-score-mode="cv">双爆</button>'
            + '<button type="button" class="btn btn-sm ' + (!isCv ? 'btn-primary' : 'btn-outline')
            + '" data-score-mode="overall">综合评分</button>'
            + '</div>';
        var mainLabel = profile.main === 'hp' ? '生命值%'
            : (profile.main === 'def' ? '防御力%' : '攻击力%');
        var desc = isCv
            ? '双爆分 = 暴击率 × 2 + 暴击伤害。'
            : (profile.main === 'em'
                ? '综合分 = 双爆 + 元素精通 × 1.0 + 元素充能 × 0.5（仅供参考）。'
                : '综合分 = 双爆 + ' + mainLabel + ' × 1.33 + 元素充能 × 0.5 + 元素精通 × 0.33（仅供参考）。');
        if (!artifacts || !artifacts.length) {
            return '<div class="char-artifacts"><div class="char-artifacts-head"><h4>已装备圣遗物</h4>'
                + tabs + '</div><p class="panel-desc">该角色没有可展示的圣遗物，或接口未返回。</p></div>';
        }
        var slots = { 1: '生之花', 2: '死之羽', 3: '时之沙', 4: '空之杯', 5: '理之冠' };
        var total = 0;
        var cards = artifacts.map(function (art) {
            var main = art.main_property || {};
            var subs = art.sub_property_list || [];
            var score = artifactScore(art, mode);
            total += score;
            return '<div class="char-artifact">'
                + '<div class="char-artifact-head">'
                + '<strong>' + esc(art.name || '圣遗物') + '</strong>'
                + '<span>' + esc((art.set && art.set.name) || '') + '</span>'
                + '</div>'
                + '<div class="char-artifact-main">'
                + esc(slots[art.pos] || '') + ' · ' + esc(panelPropLabel(main.property_type)) + ' '
                + esc(panelPropText(main.property_type, panelPropRaw(main)))
                + '</div>'
                + '<div class="char-artifact-subs">'
                + subs.map(function (sub) {
                    return '<span>' + esc(panelPropLabel(sub.property_type)) + ' '
                        + esc(panelPropText(sub.property_type, panelPropRaw(sub))) + '</span>';
                }).join('')
                + '</div>'
                + '<div class="char-artifact-foot"><span>Lv.' + esc(String(art.level || 0))
                + '</span><b>' + scoreName + ' ' + score.toFixed(1) + '</b></div>'
                + '</div>';
        }).join('');
        return '<div class="char-artifacts"><div class="char-artifacts-head"><h4>已装备圣遗物</h4>'
            + tabs + '</div>'
            + '<p class="panel-desc">' + esc(desc) + '</p>'
            + '<div class="char-artifact-grid">' + cards + '</div>'
            + '<div class="char-artifact-total">' + artifacts.length + ' 件合计 · '
            + scoreName + ' <strong>' + total.toFixed(1) + '</strong></div></div>';
    }

    function weaponStatsOf(name) {
        var data = (window.SG_WEAPON_STATS || {}).genshin || {};
        return data[name] || null;
    }

    function charWeaponType(weapon) {
        var char = (charPanelState.list || []).filter(function (item) {
            return item.id === charPanelState.avatarId;
        })[0] || {};
        return Number(char.weapon_type || (weapon && weapon.type) || 0);
    }

    function weaponOptionsHtml(currentName, weaponType) {
        var data = (window.SG_WEAPON_STATS || {}).genshin || {};
        var names = Object.keys(data).filter(function (name) {
            return !weaponType || data[name].t === weaponType;
        }).sort(function (a, b) {
            return data[b].r - data[a].r || a.localeCompare(b, 'zh');
        });
        if (currentName && names.indexOf(currentName) < 0) {
            names.unshift(currentName);
        }
        return names.map(function (name) {
            var item = data[name];
            var label = item
                ? name + ' · ' + item.r + '★ · 攻击 ' + item.atk
                : name;
            return '<option value="' + esc(name) + '"' + (name === currentName ? ' selected' : '') + '>'
                + esc(label) + '</option>';
        }).join('');
    }

    function charSimulationHtml(weapon, props) {
        var name = (weapon && weapon.name) || '';
        return '<div class="char-sim"><h4>换武器模拟</h4>'
            + '<p class="panel-desc">选择同类型武器，自动使用该武器 90 级基础攻击与副属性估算面板变化。</p>'
            + '<div class="char-sim-grid">'
            + '<label class="field field-full"><span>模拟武器</span>'
            + '<select id="char-sim-weapon">' + weaponOptionsHtml(name, charWeaponType(weapon)) + '</select>'
            + '</label>'
            + '</div>'
            + '<p class="char-sim-current" id="char-sim-current"></p>'
            + '<div id="char-sim-result" class="char-sim-result"></div>'
            + '</div>';
    }

    function bindCharSimulation(props) {
        var select = $('#char-sim-weapon');
        var out = $('#char-sim-result');
        var info = $('#char-sim-current');
        if (!select || !out) {
            return;
        }
        var detail = charPanelState.detail || {};
        var weapon = detail.weapon || {};
        var currentBase = panelValueOf((weapon.main_property || {}).property_type,
            panelPropRaw(weapon.main_property));
        var curSub = weapon.sub_property || {};
        var curType = panelPropKey(curSub.property_type);
        var curValue = PERCENT_PROPS[curType]
            ? panelPercentOf(curType, panelPropRaw(curSub))
            : panelValueOf(curType, panelPropRaw(curSub));

        function subText(type, value) {
            if (!type) {
                return '';
            }
            var label = PROP_LABELS[type] || panelPropLabel(type);
            return label + ' ' + (PERCENT_PROPS[type] ? value.toFixed(1) + '%' : value.toFixed(0));
        }

        function refresh() {
            var picked = weaponStatsOf(select.value);
            var newBase = picked ? picked.atk : currentBase;
            var newType = picked ? panelPropKey(picked.s) : curType;
            var newValue = picked
                ? (PERCENT_PROPS[newType] ? picked.v * 100 : picked.v)
                : curValue;
            if (info) {
                info.textContent = picked
                    ? '基础攻击 ' + picked.atk + ' · ' + (subText(newType, newValue) || '无副属性')
                    : '该武器暂无 90 级数据，按当前武器估算';
            }
            var atk = panelNum(props.FIGHT_PROP_ATTACK) - currentBase + newBase;
            var cr = panelPercent(props.FIGHT_PROP_CRITICAL);
            var cd = panelPercent(props.FIGHT_PROP_CRITICAL_HURT);
            var er = panelPercent(props.FIGHT_PROP_CHARGE_EFFICIENCY);
            var em = panelNum(props.FIGHT_PROP_ELEMENT_MASTERY);
            var atkPct = panelPercent(props.FIGHT_PROP_ATTACK_PERCENT);
            // 先去掉当前武器副属性，再叠加新武器副属性
            if (curType === 'FIGHT_PROP_CRITICAL') {
                cr -= curValue;
            } else if (curType === 'FIGHT_PROP_CRITICAL_HURT') {
                cd -= curValue;
            } else if (curType === 'FIGHT_PROP_ATTACK_PERCENT') {
                atkPct -= curValue;
            } else if (curType === 'FIGHT_PROP_CHARGE_EFFICIENCY') {
                er -= curValue;
            } else if (curType === 'FIGHT_PROP_ELEMENT_MASTERY') {
                em -= curValue;
            }
            if (newType === 'FIGHT_PROP_CRITICAL') {
                cr += newValue;
            } else if (newType === 'FIGHT_PROP_CRITICAL_HURT') {
                cd += newValue;
            } else if (newType === 'FIGHT_PROP_ATTACK_PERCENT') {
                atkPct += newValue;
            } else if (newType === 'FIGHT_PROP_CHARGE_EFFICIENCY') {
                er += newValue;
            } else if (newType === 'FIGHT_PROP_ELEMENT_MASTERY') {
                em += newValue;
            }
            out.innerHTML = '模拟面板：攻击力 <strong>' + fmt(Math.round(atk))
                + '</strong> · 暴击率 <strong>' + cr.toFixed(1) + '%</strong>'
                + ' · 暴击伤害 <strong>' + cd.toFixed(1) + '%</strong>'
                + ' · 充能 <strong>' + er.toFixed(1) + '%</strong>'
                + ' · 精通 <strong>' + fmt(Math.round(em)) + '</strong>'
                + (atkPct > 0 ? ' · 攻击力% <strong>' + atkPct.toFixed(1) + '%</strong>' : '');
        }
        select.addEventListener('change', refresh);
        refresh();
    }

    /* ---------------- 成就管理 ---------------- */

    var ACH_CATALOG_KEY = 'sg_ach_catalog';
    var ACH_RENDER_LIMIT = 300;
    var achState = {
        categories: [],
        all: [],
        status: {},
        series: [],
        groups: [],
        groupOf: {},
        officialCount: null,
        manual: {},
        synced: false,
        category: '',
        filter: 'all',
        keyword: ''
    };

    function loadAchievements(target, compact) {
        var el = target || $('#view-achievements');
        if (!el) {
            return;
        }
        el.innerHTML = '<div class="loading">正在加载成就图鉴…</div>';
        achState.manual = loadAchievementManual();
        var catalogTask = loadAchievementCatalog();
        var statusTask = state.profileUid
            ? api('/api/mihoyo/achievements').catch(function () {
                return null;
            })
            : Promise.resolve(null);
        Promise.all([catalogTask, statusTask]).then(function (results) {
            applyAchievementCatalog(results[0]);
            achState.groups = loadAchievementGroups();
            buildAchievementGroupIndex();
            achState.status = extractAchievementStatus(results[1]);
            achState.series = extractAchievementSeries(results[1]);
            achState.officialCount = extractOfficialCount(results[1]);
            achState.synced = !!results[1];
            applySeriesNames();
            bindAchievements(el);
            renderAchievements(el, compact);
        }).catch(function (err) {
            el.innerHTML = errorHtml(err);
        });
    }

    /** index 接口里的官方已完成成就数（原神 achievement_number，星铁 achievement_num） */
    function extractOfficialCount(data) {
        var stats = data && data.stats;
        if (!stats) {
            return null;
        }
        var value = Number(stats.achievement_number);
        if (!isFinite(value) || value < 0) {
            value = Number(stats.achievement_num);
        }
        if (!isFinite(value) || value < 0) {
            value = Number(stats.achievement_count);
        }
        return isFinite(value) && value >= 0 ? value : null;
    }

    function loadAchievementCatalog() {
        var cacheKey = ACH_CATALOG_KEY + '_' + state.game;
        var cached = safeParse(localStorage.getItem(cacheKey));
        if (cached && cached.at && Date.now() - cached.at < 86400000 && cached.data) {
            return Promise.resolve(cached.data);
        }
        var starrail = state.game === 'starrail';
        var url = starrail
            ? 'https://fastly.jsdelivr.net/gh/Mar-7th/StarRailRes@master/index_min/cn/achievements.json'
            : 'https://gi.yatta.moe/api/v2/chs/achievement';
        return fetch(url, {
            headers: { Accept: 'application/json' }
        }).then(function (res) {
            if (!res.ok) {
                throw new Error('成就图鉴接口返回 ' + res.status);
            }
            return res.json();
        }).then(function (root) {
            var data = starrail ? normalizeStarRailCatalog(root) : (root && root.data);
            if (!data || (!starrail && Number(root.response) !== 200)) {
                throw new Error('成就图鉴数据格式不正确');
            }
            localStorage.setItem(cacheKey, JSON.stringify({
                at: Date.now(),
                data: data
            }));
            return data;
        }).catch(function () {
            // 联网失败时退回上一次的缓存图鉴（哪怕已过期），否则成就页会整页报错
            if (cached && cached.data) {
                return cached.data;
            }
            throw new Error('无法读取在线成就图鉴，请检查网络后重试');
        });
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
                                description: item.hide
                                    ? (item.hide_desc || item.desc || '')
                                    : (item.desc || ''),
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

    function applyAchievementCatalog(catalog) {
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
        achState.categories = categories;
        achState.all = all;
    }

    function extractAchievementStatus(data) {
        var map = {};
        if (!data) {
            return map;
        }
        // 星铁 / 原神返回层级不一致（逐条、按系列嵌套、或 {id: 状态}），统一递归找带 id 的条目
        walk(data, 0);
        return map;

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
            readStatusItem(node);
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

        function readStatusItem(item) {
            if (!item || typeof item !== 'object') {
                return;
            }
            var id = item.id || item.achievement_id || item.achievementId;
            if (!id) {
                return;
            }
            // 米游社现在返回 { id, name, percentage, finish_num }：percentage=100 即已完成
            var percentage = Number(item.percentage);
            var finishNum = Number(item.finish_num);
            var status = item.status;
            var done = item.finished === true
                || item.is_finished === true
                || item.done === true
                || item.achieved === true
                || item.is_finish === true
                || (isFinite(percentage) && percentage >= 100)
                || (isFinite(finishNum) && finishNum > 0 && !isFinite(percentage))
                || status === true
                || status === 2
                || status === 'FINISHED'
                || status === 'finished'
                || status === 'Finish'
                || status === 'SUCCESS'
                || status === 'Achieved';
            map[String(id)] = done;
        }
    }

    /** 米游社返回的是「成就系列」进度，单独存一份用于展示（原神给 percentage / finish_num，星铁给 cur / max） */
    function extractAchievementSeries(data) {
        var list = data && (data.achievement_series_list
            || data.list || data.achievement_list || data.achievements || data.items);
        if (!Array.isArray(list)) {
            return [];
        }
        return list.filter(function (item) {
            return item && typeof item === 'object' && (item.name || item.percentage !== undefined);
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

    /** 星铁图鉴按 series_id 分组，系列中文名只有米游社返回，同步后回填到分类标题 */
    function applySeriesNames() {
        if (state.game !== 'starrail') {
            return;
        }
        var byId = {};
        (achState.series || []).forEach(function (item) {
            if (item.seriesId && item.name) {
                byId[item.seriesId] = item.name;
            }
        });
        (achState.categories || []).forEach(function (category) {
            var name = byId[category.id];
            if (!name) {
                return;
            }
            category.name = name;
            category.items.forEach(function (item) {
                item.categoryName = name;
            });
        });
    }

    /**
     * 米游社只给「系列完成度」。100% 的系列说明该系列下所有成就都已完成，
     * 0% 说明一条都没做，这两种可以安全推断，剩下的留给手动勾选。
     */
    function applySeriesInference() {
        var series = achState.series || [];
        if (!series.length || !achState.categories.length) {
            return 0;
        }
        var byName = {};
        var byId = {};
        series.forEach(function (item) {
            byName[item.name] = item;
            // 星铁图鉴分类 id 就是官方的 series_id（原神两套 id 不保证一致，仍按名称匹配）
            if (state.game === 'starrail' && item.seriesId) {
                byId[item.seriesId] = item;
            }
        });
        var changed = 0;
        achState.categories.forEach(function (category) {
            var matched = byId[category.id] || byName[category.name];
            if (!matched) {
                return;
            }
            // 星铁 max 为 0 时算不出真实进度，别据此把整个系列判成未完成
            if (matched.max != null && !(matched.max > 0)) {
                return;
            }
            var allDone = matched.percentage >= 100;
            var allUndone = matched.percentage <= 0;
            if (!allDone && !allUndone) {
                return;
            }
            category.items.forEach(function (item) {
                // 官方已返回该条的完成状态时不再用系列进度推断
                if (achState.status[item.id] !== undefined) {
                    return;
                }
                if (achievementDone(item.id) === allDone) {
                    return;
                }
                achState.manual[item.id] = allDone;
                changed++;
            });
        });
        if (changed) {
            saveAchievementManual();
        }
        return changed;
    }

    function achievementManualKey() {
        return 'sg_ach_manual_' + storageUser() + '_' + profileGame();
    }

    function loadAchievementManual() {
        return safeParse(localStorage.getItem(achievementManualKey())) || {};
    }

    function saveAchievementManual() {
        localStorage.setItem(achievementManualKey(), JSON.stringify(achState.manual || {}));
    }

    function achievementDoneRaw(id) {
        if (achState.manual[id] !== undefined) {
            return !!achState.manual[id];
        }
        return !!achState.status[id];
    }

    /** 互斥成就（二选一 / 三选一）同组任一达成，其余默认视为达成 */
    function achievementDone(id) {
        if (achievementDoneRaw(id)) {
            return true;
        }
        var group = achState.groupOf && achState.groupOf[id];
        if (!group) {
            return false;
        }
        for (var i = 0; i < group.length; i++) {
            if (group[i] !== id && achievementDoneRaw(group[i])) {
                return true;
            }
        }
        return false;
    }

    /** 同组成就只算一项，返回 { units, done }（完成按官方 / 手动原始状态判断） */
    function achievementUnitStats(items) {
        var seen = {};
        var units = 0;
        var done = 0;
        (items || []).forEach(function (item) {
            var group = achState.groupOf && achState.groupOf[item.id];
            var key = group ? 'g:' + group.join(',') : 'i:' + item.id;
            if (seen[key]) {
                return;
            }
            seen[key] = true;
            units++;
            var members = group || [item.id];
            for (var i = 0; i < members.length; i++) {
                if (achievementDoneRaw(members[i])) {
                    done++;
                    break;
                }
            }
        });
        return { units: units, done: done };
    }

    var ACH_GROUPS_KEY = 'sg_ach_groups_';

    /**
     * 星铁互斥成就分组：米游社成就接口把「二选一 / 三选一」的其他成就放在 sub_achievements 里，
     * 与 parent 一起构成同一组，官方也只按一项计入成就总数。
     */
    function extractAchievementGroups(data) {
        var list = data && data.achievement_list;
        if (!Array.isArray(list)) {
            return [];
        }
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

    function loadAchievementGroups() {
        if (state.game !== 'starrail') {
            return [];
        }
        var groups = safeParse(localStorage.getItem(ACH_GROUPS_KEY + state.game));
        return Array.isArray(groups)
            ? groups.filter(function (ids) {
                return Array.isArray(ids) && ids.length > 1;
            })
            : [];
    }

    function saveAchievementGroups(groups) {
        try {
            localStorage.setItem(ACH_GROUPS_KEY + state.game, JSON.stringify(groups || []));
        } catch (e) {
            // 存储失败不影响当前展示
        }
    }

    /** 成就 id -> 同组 id 列表（用并查集合并可能重叠的分组，保证传递性） */
    function buildAchievementGroupIndex() {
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
        (achState.groups || []).forEach(function (ids) {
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
        achState.groupOf = index;
    }

    /** 合并本次同步拿到的分组（新版本可能有新增 / 变动的互斥小组） */
    function mergeAchievementGroups(groups) {
        if (!groups || !groups.length) {
            return;
        }
        var seen = {};
        var merged = [];
        (achState.groups || []).concat(groups).forEach(function (ids) {
            var key = ids.slice().sort().join(',');
            if (seen[key]) {
                return;
            }
            seen[key] = true;
            merged.push(ids);
        });
        achState.groups = merged;
        saveAchievementGroups(merged);
        buildAchievementGroupIndex();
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

    function bindAchievements(el) {
        if (el.dataset.achBound === '1') {
            return;
        }
        el.dataset.achBound = '1';

        el.addEventListener('click', function (event) {
            var target = event.target;
            var category = target.closest ? target.closest('[data-ach-cat]') : null;
            if (category) {
                achState.category = category.getAttribute('data-ach-cat');
                renderAchievements(el);
                return;
            }
            var toggle = target.closest ? target.closest('[data-ach-toggle]') : null;
            if (toggle) {
                var id = toggle.getAttribute('data-ach-toggle');
                achState.manual[id] = !achievementDone(id);
                saveAchievementManual();
                renderAchievements(el);
                return;
            }
            if (target.closest && target.closest('#ach-sync')) {
                syncAchievements(el, target.closest('#ach-sync'));
                return;
            }
            if (target.closest && target.closest('#ach-refresh')) {
                localStorage.removeItem(ACH_CATALOG_KEY + '_genshin');
                localStorage.removeItem(ACH_CATALOG_KEY + '_starrail');
                loadAchievements(el, el.id === 'stats-ach-body');
                return;
            }
            if (target.closest && target.closest('#ach-add-uid')) {
                promptAddProfile();
            }
        });

        el.addEventListener('input', function (event) {
            if (event.target && event.target.id === 'ach-search') {
                achState.keyword = event.target.value.trim();
                updateAchievementList();
            }
        });

        el.addEventListener('change', function (event) {
            if (event.target && event.target.id === 'ach-filter') {
                achState.filter = event.target.value;
                updateAchievementList();
            }
        });
    }

    function syncAchievements(el, button) {
        if (!state.profileUid) {
            promptAddProfile();
            return;
        }
        button.disabled = true;
        // 手动同步必须绕过服务端 5 分钟缓存
        api('/api/mihoyo/achievements?force=true').then(function (data) {
            achState.status = extractAchievementStatus(data);
            achState.series = extractAchievementSeries(data);
            achState.officialCount = extractOfficialCount(data);
            achState.synced = !!data;
            mergeAchievementGroups(extractAchievementGroups(data));
            applySeriesNames();
            // 满进度 / 零进度的系列直接推断成已勾选，减少手工量
            var inferred = applySeriesInference();
            renderAchievements(el);
            var matched = achievementUnitStats(achState.all).done;
            var seriesCount = (achState.series || []).length;
            var statusCount = Object.keys(achState.status || {}).length;
            if (achState.officialCount != null) {
                toast('同步完成：米游社显示已完成 ' + fmt(achState.officialCount) + ' 项'
                    + (statusCount ? '，逐条状态 ' + fmt(statusCount) + ' 条' : '')
                    + (inferred > 0 ? '，自动勾选 ' + fmt(inferred) + ' 条' : ''));
            } else if (achState.all.length && matched === 0) {
                toast(seriesCount
                    ? '已同步 ' + seriesCount + ' 个成就系列的进度；米游社未提供逐条完成状态，可继续用「标记完成」'
                    : '已同步，但米游社没有返回成就数据', 'error');
            } else if (inferred > 0) {
                toast('已同步 ' + seriesCount + ' 个系列，按满进度自动勾选 ' + fmt(inferred) + ' 条成就');
            } else {
                toast('成就状态已同步：已完成 ' + fmt(matched) + ' 项'
                    + (statusCount ? '，逐条状态 ' + fmt(statusCount) + ' 条' : ''));
            }
        }).catch(function (err) {
            toast(err.message || '成就同步失败', 'error');
        }).then(function () {
            button.disabled = false;
        });
    }

    function filteredAchievements() {
        var keyword = achState.keyword.toLowerCase();
        return achState.all.filter(function (item) {
            if (achState.category && item.categoryId !== achState.category) {
                return false;
            }
            if (achState.filter === 'done' && !achievementDone(item.id)) {
                return false;
            }
            if (achState.filter === 'undone' && achievementDone(item.id)) {
                return false;
            }
            if (achState.filter === 'hidden' && !item.hidden) {
                return false;
            }
            if (keyword) {
                var text = (item.title + ' ' + item.description).toLowerCase();
                if (text.indexOf(keyword) < 0) {
                    return false;
                }
            }
            return true;
        });
    }

    function achievementItemHtml(item) {
        var done = achievementDone(item.id);
        var primos = achievementPrimos(item);
        return '<div class="ach-item' + (done ? ' done' : '') + '">'
            + '<button class="ach-check' + (done ? ' on' : '') + '" type="button"'
            + ' data-ach-toggle="' + esc(item.id) + '" aria-label="' + (done ? '取消完成' : '标记完成')
            + '">' + (done ? '✓' : '') + '</button>'
            + '<div class="ach-main">'
            + '<div class="ach-title">' + esc(item.title)
            + (item.version ? '<span class="pool-tag">' + esc(item.version) + '</span>' : '')
            + (item.hidden ? '<span class="ach-hidden">隐藏</span>' : '')
            + '</div>'
            + (item.description ? '<p class="ach-desc">' + esc(item.description) + '</p>' : '')
            + '<div class="ach-meta">'
            + (item.progress > 1 ? '<span>目标 ' + fmt(item.progress) + '</span>' : '')
            + (primos > 0 ? '<span>原石 ×' + fmt(primos) + '</span>' : '')
            + '<span>' + esc(item.categoryName) + '</span>'
            + '</div></div>'
            + '<span class="ach-state">' + (done ? '已完成' : '未完成') + '</span>'
            + '</div>';
    }

    function achievementListHtml() {
        var filtered = filteredAchievements();
        if (!filtered.length) {
            return '<p class="empty">没有符合条件的成就</p>';
        }
        var shown = filtered.slice(0, ACH_RENDER_LIMIT);
        var html = shown.map(achievementItemHtml).join('');
        if (filtered.length > shown.length) {
            html += '<p class="ach-limit">仅显示前 ' + ACH_RENDER_LIMIT
                + ' 项，请使用分类或搜索缩小范围。</p>';
        }
        return html;
    }

    function updateAchievementList() {
        var list = $('#ach-list');
        if (!list) {
            return;
        }
        list.innerHTML = achievementListHtml();
        var count = $('#ach-count');
        if (count) {
            var filtered = filteredAchievements();
            count.textContent = '显示 ' + Math.min(filtered.length, ACH_RENDER_LIMIT)
                + ' / ' + filtered.length + ' 项';
        }
    }

    function renderAchievements(el, compact) {
        // 统计页内的分组容器用紧凑标题，独立成就页用完整页头
        compact = compact || el.id === 'stats-ach-body';
        var all = achState.all;
        // 二选一 / 三选一这类互斥成就按一组算一项，进度上限才与米游社一致
        var unitStats = achievementUnitStats(all);
        var totalUnits = unitStats.units;
        var done = unitStats.done;
        var hidden = all.filter(function (item) {
            return item.hidden;
        }).length;
        var primos = all.reduce(function (sum, item) {
            return sum + achievementPrimos(item);
        }, 0);
        // 米游社 index 接口给的官方已完成数优先，本机勾选只作为兜底
        var official = achState.officialCount;
        var doneShown = official == null ? done : official;
        var percent = totalUnits
            ? Math.max(0, Math.min(100, Math.round(doneShown * 100 / totalUnits)))
            : 0;
        var isStarRail = state.game === 'starrail';
        var filtered = filteredAchievements();

        var actions = (state.profileUid
            ? '<button class="btn btn-primary btn-sm" id="ach-sync" type="button">同步成就</button>'
            : '<button class="btn btn-primary btn-sm" id="ach-add-uid" type="button">添加 UID 档案</button>')
            + '<button class="btn btn-text btn-sm" id="ach-refresh" type="button">刷新图鉴</button>';

        var summary = '共 ' + fmt(totalUnits) + ' 项 · 已完成 ' + fmt(doneShown)
            + (official == null ? '' : '（米游社）') + ' · 完成度 ' + percent + '%';

        var html;
        if (compact) {
            // 统计页里的分组：不再套一层 page-head，只留一行标题与操作
            html = '<div class="section-head"><h3>成就</h3>'
                + '<span>' + summary + '</span>'
                + '<div class="head-actions">' + actions + '</div></div>';
        } else {
            html = '<div class="page-head">'
                + '<div><p class="eyebrow">Achievements</p><h2>成就管理</h2>'
                + '<p class="sub">' + summary + '</p></div>'
                + '<div class="head-actions">'
                + '<span class="head-badge">已完成 <strong>' + fmt(doneShown) + '</strong></span>'
                + actions
                + '<button class="btn btn-text btn-sm" id="ach-back" type="button">返回统计</button>'
                + '</div></div>';
        }

        html += '<div class="stat-grid">'
            + statCard('全部成就', fmt(totalUnits), isStarRail
                ? ('星穹铁道成就图鉴' + (achState.groups && achState.groups.length ? ' · 互斥成就已合并' : ''))
                : '原神成就图鉴')
            + statCard('已完成', fmt(doneShown), '完成度 ' + percent + '%', 'gold')
            + statCard('未完成', fmt(Math.max(0, totalUnits - doneShown)), hidden ? '含隐藏 ' + hidden + ' 项' : '')
            + (isStarRail
                ? statCard('成就系列', fmt(achState.categories.length), '按系列查看进度')
                : statCard('成就原石', fmt(primos), '按图鉴奖励统计'))
            + '</div>';

        if (achState.series && achState.series.length) {
            html += '<div class="section-head"><h3>成就系列</h3>'
                + '<span>共 ' + achState.series.length + ' 个系列 · 来自米游社</span></div>'
                + '<div class="ach-series">' + achState.series.map(function (series) {
                    var value = Math.max(0, Math.min(100, series.percentage));
                    return '<div class="ach-series-item">'
                        + '<div class="ach-series-head"><span>' + esc(series.name) + '</span>'
                        + '<em>' + (Math.round(series.percentage * 10) / 10) + '%</em></div>'
                        + '<div class="ach-series-bar"><i style="width:' + value + '%"></i></div>'
                        + '</div>';
                }).join('') + '</div>';
        }

        var categories = [{ id: '', name: '全部', count: totalUnits }].concat(
            achState.categories.map(function (category) {
                var stats = achievementUnitStats(category.items);
                return {
                    id: category.id,
                    name: category.name,
                    count: stats.done + ' / ' + stats.units
                };
            })
        );
        html += '<div class="ach-tabs">' + categories.map(function (category) {
            var active = (category.id || '') === (achState.category || '');
            return '<button class="ach-tab' + (active ? ' active' : '') + '" type="button"'
                + ' data-ach-cat="' + esc(category.id) + '">' + esc(category.name)
                + '<em>' + esc(String(category.count)) + '</em></button>';
        }).join('') + '</div>';

        html += '<div class="toolbar"><div class="toolbar-filters">'
            + '<input id="ach-search" class="input ach-search" type="search"'
            + ' placeholder="搜索成就名称或描述" value="' + esc(achState.keyword) + '"/>'
            + '<select id="ach-filter" class="input">'
            + '<option value="all"' + (achState.filter === 'all' ? ' selected' : '') + '>全部状态</option>'
            + '<option value="undone"' + (achState.filter === 'undone' ? ' selected' : '') + '>未完成</option>'
            + '<option value="done"' + (achState.filter === 'done' ? ' selected' : '') + '>已完成</option>'
            + '<option value="hidden"' + (achState.filter === 'hidden' ? ' selected' : '') + '>隐藏成就</option>'
            + '</select></div>'
            + '<div class="toolbar-actions"><span id="ach-count" class="ach-count">显示 '
            + Math.min(filtered.length, ACH_RENDER_LIMIT) + ' / ' + filtered.length + ' 项</span></div>'
            + '</div>';

        if (!achState.synced) {
            html += '<p class="ach-banner">未绑定米游社或同步失败：当前使用手动标记。'
                + '绑定后可点「同步成就」读取官方完成状态。</p>';
        }

        html += '<div class="ach-list" id="ach-list">' + achievementListHtml() + '</div>';
        el.innerHTML = html;
        var back = $('#ach-back', el);
        if (back) {
            back.addEventListener('click', function () {
                switchView('stats');
            });
        }
    }

    /* ---------------- 抽卡记录 ---------------- */

    function wishRow(item) {
        var name = item.itemName || '未命名';
        var rarity = Number(item.rarity) || 3;
        var fiveStar = rarity >= 5;
        var meta = ['<span>' + esc(item.itemType || '—') + '</span>'];
        if (fiveStar) {
            meta.push('<span class="meta-pill ' + (item.isUp ? 'good' : 'bad') + '">'
                + (item.isUp ? 'UP 内' : '未中 UP') + '</span>');
            meta.push('<span class="meta-pill pity-pill">' + (item.pityCount || 1) + ' 抽</span>');
            if (item.captureTriggered) {
                meta.push('<span class="meta-pill capture-mark">捕获明光</span>');
            }
        }
        return '<div class="record-row rarity-' + rarity + '" data-id="' + item.id + '">'
            + '<div class="record-main">'
            + '<input type="checkbox" class="record-check" data-check'
            + (state.wishSelected.has(item.id) ? ' checked' : '') + ' aria-label="选择"/>'
            + '<div class="record-avatar">'
            + (avatarHtml(item) || '<span>' + esc(name.charAt(0)) + '</span>')
            + '</div>'
            + '<div class="record-info">'
            + '<div class="record-title">'
            + '<span class="name' + (rarity === 3 ? ' muted' : '') + '">' + esc(name) + '</span>'
            // 限时池里没歪到 UP 的角色，名字旁补一个红色的「歪」
            + (fiveStar && item.itemType === '角色' && item.isUp === false
                && item.pool !== '常驻' ? '<span class="lost-badge">歪</span>' : '')
            + '<span class="stars">' + starText(rarity) + '</span>'
            + '<span class="pool-tag' + (item.isUp ? ' up' : '') + '">'
            + esc(poolLabel(item.pool) || '未知卡池') + '</span>'
            + '</div>'
            + '<div class="record-sub">' + meta.join('') + '</div>'
            + '</div>'
            + '<div class="record-time">' + esc(item.wishTime || '') + '</div>'
            + '<div class="record-actions">'
            + '<button class="icon-btn" type="button" data-act="edit">编辑</button>'
            + '<button class="icon-btn danger" type="button" data-act="delete">删除</button>'
            + '</div>'
            + '</div>'
            + '</div>';
    }

    function pad2(value) {
        var text = String(value);
        return text.length < 2 ? '0' + text : text;
    }

    /** 日期输入只保留 4 位年份，并自动补 YYYY-MM-DD 的分隔符 */
    function formatWishDate(value) {
        var text = String(value || '');
        var separated = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
        if (separated) {
            return separated[1] + '-' + pad2(separated[2]) + '-' + pad2(separated[3]);
        }
        var digits = text.replace(/\D/g, '').slice(0, 8);
        if (digits.length <= 4) {
            return digits;
        }
        if (digits.length <= 6) {
            return digits.slice(0, 4) + '-' + digits.slice(4);
        }
        return digits.slice(0, 4) + '-' + digits.slice(4, 6) + '-' + digits.slice(6, 8);
    }

    function isValidDateText(value) {
        if (!value) {
            return true;
        }
        var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
        if (!match) {
            return false;
        }
        var year = Number(match[1]);
        var month = Number(match[2]);
        var day = Number(match[3]);
        if (month < 1 || month > 12 || day < 1 || day > 31) {
            return false;
        }
        var date = new Date(year, month - 1, day);
        return date.getFullYear() === year
            && date.getMonth() === month - 1
            && date.getDate() === day;
    }

    function wishDateFieldHtml(id, value) {
        return '<div class="wish-date-field">'
            + '<input id="' + id + '" class="input wish-date" type="text" inputmode="numeric"'
            + ' maxlength="10" placeholder="YYYY-MM-DD" autocomplete="off" value="' + esc(value) + '"/>'
            + '<button class="wish-date-pick" type="button" data-date-pick="' + id + '" aria-label="选择日期">'
            + '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">'
            + '<rect x="2" y="3" width="12" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.2"/>'
            + '<path d="M2 7h12M5 2v3M11 2v3" fill="none" stroke="currentColor" stroke-width="1.2"/>'
            + '</svg></button>'
            + '<input id="' + id + '-picker" class="wish-date-native" type="date" tabindex="-1" aria-hidden="true"/>'
            + '</div>';
    }

    /* ---------------- 抽卡页：记录 / 概览 / 保底分析 / 期望 ---------------- */

    var WISH_TABS = [
        { key: 'overview', label: '概览' },
        { key: 'pity', label: '保底分析' },
        { key: 'expect', label: '期望' },
        { key: 'records', label: '抽卡记录' }
    ];

    function wishTabsHtml(active) {
        return '<div class="stats-tabs" id="wish-tabs" role="tablist">'
            + WISH_TABS.map(function (tab) {
                var on = tab.key === active;
                return '<button class="stats-tab' + (on ? ' active' : '') + '" type="button"'
                    + ' role="tab" data-wish-tab="' + tab.key + '"'
                    + ' aria-selected="' + (on ? 'true' : 'false') + '">' + tab.label + '</button>';
            }).join('') + '</div>';
    }

    function loadWishes() {
        var page = $('#view-wishes');
        if (!page) {
            return;
        }
        var g = gameConfig();
        // 默认停在概览，记录列表改为最后一个分组
        var active = cache.wishTab || 'overview';
        var known = WISH_TABS.some(function (tab) {
            return tab.key === active;
        });
        if (!known) {
            active = 'overview';
        }
        cache.wishTab = active;
        page.innerHTML = '<div class="page-head">'
            + '<div><p class="eyebrow">Wish Records</p><h2>抽卡记录</h2>'
            + '<p class="sub">' + esc(g.switchLabel) + ' · 记录、概览、保底分析与期望'
            + '用上方按钮切换</p></div>'
            + '<div class="head-actions">'
            + (isDesktopApp()
                ? '<button class="btn btn-outline" id="wish-proxy-capture" type="button">代理模式抓链接</button>'
                : '')
            + '<button class="btn btn-primary" id="wish-enter" type="button">+ 录入记录</button>'
            + '</div>'
            + '</div>'
            + wishTabsHtml(active)
            + '<div id="wish-tab-body"></div>';

        bindWishHead();
        bindWishTabs();
        renderWishTab(active);
    }

    /** 页头的两个操作与分组无关：录入记录、代理抓链接 */
    function bindWishHead() {
        var enter = $('#wish-enter');
        if (enter) {
            enter.addEventListener('click', function () {
                guard(function () {
                    return openEntryMenu('录入抽卡记录', '选择录入方式', [
                        {
                            key: 'manual',
                            label: '手动录入五星',
                            primary: true,
                            run: function () {
                                return openEditor('wishes', null);
                            }
                        },
                        { key: 'ai', label: 'AI 自然语言录入', run: openAiInput },
                        {
                            key: 'ocr',
                            label: '截图识别',
                            run: function () {
                                return openOcrDialog();
                            }
                        },
                        { key: 'link', label: '链接导入（自动读取）', run: importFromLink }
                    ]);
                });
            });
        }
        var proxyCapture = $('#wish-proxy-capture');
        if (proxyCapture) {
            gachaProxyPageButton = proxyCapture;
            proxyCapture.addEventListener('click', function () {
                guard(function () {
                    return startGachaProxyCapture();
                });
            });
        }
    }

    function bindWishTabs() {
        var bar = $('#wish-tabs');
        if (!bar) {
            return;
        }
        bar.addEventListener('click', function (event) {
            var btn = event.target.closest ? event.target.closest('[data-wish-tab]') : null;
            if (!btn) {
                return;
            }
            var key = btn.getAttribute('data-wish-tab');
            if (key === cache.wishTab) {
                return;
            }
            cache.wishTab = key;
            Array.prototype.forEach.call(bar.querySelectorAll('[data-wish-tab]'), function (item) {
                var on = item.getAttribute('data-wish-tab') === key;
                item.classList.toggle('active', on);
                item.setAttribute('aria-selected', on ? 'true' : 'false');
            });
            renderWishTab(key);
        });
    }

    function renderWishTab(tab) {
        if (tab === 'overview' || tab === 'pity' || tab === 'expect') {
            renderWishAnalysisTab(tab);
            return;
        }
        renderWishRecordsTab();
    }

    function renderWishRecordsTab() {
        var el = $('#wish-tab-body');
        if (!el) {
            return;
        }
        var pools = gameConfig().pools;
        var poolOptions = [''].concat(pools).map(function (pool) {
            return '<option value="' + pool + '"' + (state.wishPool === pool ? ' selected' : '') + '>'
                + (pool ? poolLabel(pool) : '全部卡池') + '</option>';
        }).join('');

        el.innerHTML =
            '<div class="toolbar">'
            + '<div class="toolbar-filters">'
            + '<select id="wish-pool" class="input">' + poolOptions + '</select>'
            + '<input id="wish-keyword" class="input wish-search" type="search" placeholder="搜索名称"'
            + ' value="' + esc(state.wishKeyword) + '"/>'
            + wishDateFieldHtml('wish-start', state.wishStart)
            + wishDateFieldHtml('wish-end', state.wishEnd)
            + '<label class="filter-check"><input type="checkbox" id="wish-only-five"'
            + (state.wishOnlyFive ? ' checked' : '') + '/>只看五星</label>'
            + '<div class="toolbar-actions">'
            + '<button class="btn btn-text btn-sm" id="wish-filter-reset" type="button">重置筛选</button>'
            + '<button class="btn btn-text btn-sm" id="wish-batch-edit" type="button">批量编辑本页</button>'
            + '<button class="btn btn-text btn-sm" id="wish-select-all" type="button">全选本页</button>'
            + '<button class="btn btn-text btn-sm btn-danger" id="wish-batch-del" type="button" disabled>批量删除</button>'
            + '</div>'
            + '</div>'
            + '</div>'
            + sectionHeadHtml('记录列表', '支持筛选、搜索与批量编辑')
            + '<div id="wish-list"><div class="loading">加载中…</div></div>'
            + '<div id="wish-pager" class="pager"></div>';

        $('#wish-only-five').addEventListener('change', function (event) {
            state.wishOnlyFive = event.target.checked;
            state.pages.wishes = 1;
            refreshWishList();
        });

        var keywordInput = $('#wish-keyword');
        var keywordTimer = null;
        if (keywordInput) {
            keywordInput.addEventListener('input', function (event) {
                var value = event.target.value.trim();
                clearTimeout(keywordTimer);
                keywordTimer = setTimeout(function () {
                    state.wishKeyword = value;
                    state.pages.wishes = 1;
                    refreshWishList();
                }, 400);
            });
        }

        function bindWishDateField(id, key) {
            var input = $('#' + id);
            var picker = $('#' + id + '-picker');
            var button = $('[data-date-pick="' + id + '"]');
            if (!input) {
                return;
            }
            function apply(value) {
                input.value = value;
                state[key] = value;
                state.pages.wishes = 1;
                refreshWishList();
            }
            input.addEventListener('input', function () {
                var formatted = formatWishDate(input.value);
                if (formatted !== input.value) {
                    input.value = formatted;
                }
                if (formatted === '' || isValidDateText(formatted)) {
                    state[key] = formatted;
                    state.pages.wishes = 1;
                    refreshWishList();
                }
            });
            input.addEventListener('blur', function () {
                if (input.value && !isValidDateText(input.value)) {
                    toast('日期请填写 YYYY-MM-DD，年份最多 4 位', 'error');
                    input.value = state[key] || '';
                    return;
                }
                if (state[key] !== input.value) {
                    apply(input.value);
                }
            });
            input.addEventListener('keydown', function (event) {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    input.blur();
                }
            });
            if (!button || !picker) {
                return;
            }
            button.addEventListener('click', function () {
                picker.value = isValidDateText(input.value) ? input.value : '';
                if (typeof picker.showPicker === 'function') {
                    try {
                        picker.showPicker();
                    } catch (e) {
                        picker.focus();
                        picker.click();
                    }
                } else {
                    picker.focus();
                    picker.click();
                }
            });
            picker.addEventListener('change', function () {
                if (picker.value) {
                    apply(picker.value);
                }
            });
        }

        bindWishDateField('wish-start', 'wishStart');
        bindWishDateField('wish-end', 'wishEnd');

        var resetBtn = $('#wish-filter-reset');
        if (resetBtn) {
            resetBtn.addEventListener('click', function () {
                state.wishPool = '';
                state.wishKeyword = '';
                state.wishStart = '';
                state.wishEnd = '';
                state.wishOnlyFive = false;
                state.pages.wishes = 1;
                loadWishes();
            });
        }

        $('#wish-select-all').addEventListener('click', function () {
            var ids = cache.wishes.map(function (item) {
                return Number(item.id);
            });
            var allSelected = ids.length > 0 && ids.every(function (id) {
                return state.wishSelected.has(id);
            });
            ids.forEach(function (id) {
                if (allSelected) {
                    state.wishSelected.delete(id);
                } else {
                    state.wishSelected.add(id);
                }
            });
            $$('.record-check', $('#wish-list')).forEach(function (cb) {
                var row = cb.closest('.record-row');
                if (row) {
                    cb.checked = state.wishSelected.has(Number(row.dataset.id));
                }
            });
            updateBatchDelBtn();
            updateSelectAllBtn();
        });

        $('#wish-batch-del').addEventListener('click', function () {
            var ids = Array.from(state.wishSelected);
            if (!ids.length) {
                return;
            }
            guard(function () {
                if (!window.confirm('确定删除选中的 ' + ids.length + ' 条抽卡记录吗？')) {
                    return Promise.resolve();
                }
                return api('/api/wishes/batch', { method: 'DELETE', body: ids }).then(function () {
                    toast('已删除 ' + ids.length + ' 条记录');
                    refreshWishList();
                });
            });
        });

        $('#wish-pool').addEventListener('change', function (event) {
            state.wishPool = event.target.value;
            state.pages.wishes = 1;
            refreshWishList();
        });

        bindWishTools();

        return refreshWishList();
    }

    /** 抽卡页的分析分组：概览 / 保底分析 / 期望，数据与统计接口一致 */
    function renderWishAnalysisTab(tab) {
        var el = $('#wish-tab-body');
        if (!el) {
            return;
        }
        el.innerHTML = '<div class="loading">加载中…</div>';
        Promise.all([
            api('/api/stats/overview'),
            api('/api/calendar').catch(function () {
                return null;
            })
        ]).then(function (responses) {
            var data = responses[0];
            var calendar = state.game === 'genshin'
                ? (loadLiveCalendar('genshin') || responses[1])
                : null;
            cache.calendar = calendar;
            cache.stats = data;
            cache.statsPools = cache.statsPools || {};
            var activePool = resolveStatsPool(data, cache.statsPools[state.game]);
            cache.statsPools[state.game] = activePool;
            cache.statsPool = activePool;

            if (tab === 'overview') {
                // 抽卡统计放最上面，出货记录已并入其中；单独的星级统计不再单列
                el.innerHTML = luckPanelHtml(data)
                    + '<section class="panel"><h3>最近出货<span class="pool-tag">最近 '
                    + (data.recentWishes || []).length + ' 条</span></h3>'
                    + miniWishes(data.recentWishes) + '</section>';
                return;
            }

            if (tab === 'pity') {
                if (!activePool) {
                    el.innerHTML = emptyHtml('还没有抽卡记录，录入后可以查看各卡池的保底进度');
                    return;
                }
                var pityHtml = statsPityContentHtml(data, activePool);
                el.innerHTML = statsPoolFilterHtml(data, activePool)
                    + '<div class="stats-duo" id="stats-pity-content"'
                    + (pityHtml ? '' : ' hidden') + '>' + pityHtml + '</div>'
                    + pullPanelHtml();
                bindStatsPoolFilter(data);
                bindPullChart();
                bindStatsDelegates('view-wishes');
                return;
            }

            el.innerHTML = calendarPanelHtml(calendar, data.resource.primogemsPerPull || 160)
                + expectationPanelHtml(data);
            bindCalendar(data);
            bindExpectation(data);
        }).catch(function (err) {
            el.innerHTML = errorHtml(err);
        });
    }

    function updateBatchDelBtn() {
        var btn = $('#wish-batch-del');
        if (!btn) {
            return;
        }
        var n = state.wishSelected.size;
        btn.disabled = n === 0;
        btn.textContent = n > 0 ? '批量删除（' + n + '）' : '批量删除';
    }

    function updateSelectAllBtn() {
        var btn = $('#wish-select-all');
        if (!btn) {
            return;
        }
        var ids = cache.wishes.map(function (item) {
            return Number(item.id);
        });
        var allSelected = ids.length > 0 && ids.every(function (id) {
            return state.wishSelected.has(id);
        });
        btn.disabled = ids.length === 0;
        btn.textContent = allSelected ? '取消全选' : '全选本页';
    }

    function refreshWishList() {
        var box = $('#wish-list');
        var pager = $('#wish-pager');
        state.wishSelected.clear();
        updateBatchDelBtn();
        updateSelectAllBtn();
        // 当前不在「抽卡记录」分组时不用刷新列表，切回来时会重新加载
        if (!box || !pager) {
            return Promise.resolve(null);
        }
        var params = new URLSearchParams();
        params.set('page', state.pages.wishes);
        params.set('size', '10');
        if (state.wishOnlyFive) {
            params.set('rarity', '5');
        }
        if (state.wishPool) {
            params.set('pool', state.wishPool);
        }
        if (state.wishKeyword) {
            params.set('keyword', state.wishKeyword);
        }
        if (state.wishStart) {
            params.set('start', state.wishStart);
        }
        if (state.wishEnd) {
            params.set('end', state.wishEnd);
        }

        return api('/api/wishes?' + params.toString()).then(function (data) {
            cache.wishes = data.records || [];
            box.innerHTML = cache.wishes.length
                ? cache.wishes.map(wishRow).join('')
                : emptyHtml('暂无抽卡记录，点击右上角“录入五星”开始记录');
            pager.innerHTML = pagerHtml(data);
            pager.onclick = function (event) {
                var btn = event.target.closest('[data-page]');
                if (!btn || btn.disabled) {
                    return;
                }
                state.pages.wishes = Number(btn.dataset.page);
                refreshWishList();
            };
            box.onchange = function (event) {
                var cb = event.target.closest('[data-check]');
                if (!cb) {
                    return;
                }
                var cbRow = cb.closest('.record-row');
                if (!cbRow) {
                    return;
                }
                var cbId = Number(cbRow.dataset.id);
                if (cb.checked) {
                    state.wishSelected.add(cbId);
                } else {
                    state.wishSelected.delete(cbId);
                }
                updateBatchDelBtn();
                updateSelectAllBtn();
            };
            box.onclick = function (event) {
                var btn = event.target.closest('[data-act]');
                var row = event.target.closest('.record-row');
                if (!btn || !row) {
                    return;
                }
                var item = cache.wishes.filter(function (x) {
                    return String(x.id) === row.dataset.id;
                })[0];
                if (!item) {
                    return;
                }
                if (btn.dataset.act === 'edit') {
                    guard(function () {
                        return openEditor('wishes', item);
                    });
                } else if (btn.dataset.act === 'delete') {
                    guard(function () {
                        return removeRecord('wishes', item, item.itemName, refreshWishList);
                    });
                }
            };
            updateSelectAllBtn();
        }).catch(function (err) {
            box.innerHTML = errorHtml(err);
        });
    }

    /* ---------------- 表单配置 ---------------- */

    /* 录入五星时只提供五星角色与五星武器 / 光锥 */
    function fiveStarNameOptions() {
        var lists = nameLists(state.game);
        var protagonist = PROTAGONISTS[state.game];
        var characters = lists.characters.filter(function (name) {
            return name !== protagonist && !isFourStarCharacter(state.game, name);
        });
        return characters.concat(lists.weapons);
    }

    function formConfig(type, isEdit) {
        var g = gameConfig();
        var fields = [
            { key: 'itemName', label: '选择角色 / 物品', type: 'name-picker', full: true,
                options: isEdit ? null : fiveStarNameOptions() },
            { key: 'rarity', type: 'hidden', default: 5 },
            {
                key: 'pool', label: '卡池', type: 'select',
                options: g.pools.map(function (pool) {
                    return { value: pool, label: poolLabel(pool) };
                }),
                default: g.pools[0]
            },
            { key: 'pityCount', label: '抽到五星用了多少抽', type: 'number', min: 1, max: 90, default: 1 }
        ];
        if (state.game === 'genshin') {
            fields.push({
                key: 'captureTriggered', label: '是否触发捕获明光', type: 'select',
                options: [{ value: true, label: '是' }, { value: false, label: '否' }], default: false
            });
        }
        fields.push({ key: 'wishTime', label: '抽卡时间', type: 'datetime', full: true, default: nowLocal() });
        return {
            title: '抽卡',
            endpoint: '/api/wishes',
            fields: fields
        };
    }

    /** 混池 / 常驻 / 联动：角色与武器都可能出，选名称时不自动改卡池 */
    function isMixedPool(g, pool) {
        return pool === '常驻' || pool === '集录祈愿' || pool === '联动';
    }

    /** 卡池与名称候选联动：武器池只列武器，角色池只列角色，混池列出全部 */
    function bindWishPoolPicker(form, fields) {
        var nameField = fields.filter(function (field) { return field.key === 'itemName'; })[0];
        var poolEl = form.querySelector('[name="pool"]');
        var nameEl = form.querySelector('[name="itemName"]');
        if (!nameField || !poolEl || !nameEl) {
            return;
        }
        var trigger = $('.name-picker-trigger[data-picker-key="itemName"]', form);
        var g = gameConfig();
        var lists = nameLists(state.game);
        // 编辑已有记录时名称可能不在五星名单里，用全量名单作为基准，避免被清空
        var base = (nameField.options || lists.characters.concat(lists.weapons)).slice();

        function candidates(pool) {
            if (pool === g.weaponPool) {
                return base.filter(function (name) {
                    return lists.weapons.indexOf(name) >= 0;
                });
            }
            if (pool === g.charPool) {
                return base.filter(function (name) {
                    return lists.weapons.indexOf(name) < 0;
                });
            }
            return base.slice();
        }

        function apply(pool) {
            nameField.options = candidates(pool);
            if (nameEl.value && nameField.options.indexOf(nameEl.value) < 0) {
                nameEl.value = '';
                if (trigger) {
                    updateNameTrigger(trigger, '');
                }
            }
        }

        apply(poolEl.value);
        poolEl.addEventListener('change', function () {
            apply(poolEl.value);
        });
    }

    /** 名称图标：角色取头像、武器 / 光锥取图标，缺失时回退首字 */
    function itemIconUrl(name) {
        var lists = nameLists(state.game);
        var avatarMap = (window.SG_AVATARS || {})[state.game] || {};
        var weaponMap = (window.SG_WEAPON_ICONS || {})[state.game] || {};
        return lists.characters.indexOf(name) >= 0
            ? (avatarMap[name] || '')
            : (weaponMap[name] || '');
    }

    function nameIconHtml(name, sizeClass) {
        var url = itemIconUrl(name);
        return '<span class="name-picker-icon' + (sizeClass ? ' ' + sizeClass : '') + '">'
            + '<span>' + esc((name || '?').charAt(0)) + '</span>'
            + (url ? '<img src="' + esc(url) + '" alt="" loading="lazy" onerror="this.remove()"/>' : '')
            + '</span>';
    }

    /** 头像 + 名字的网格选择弹窗，一排 5 个；opts.names 用于收藏按类别限定名单 */
    function openNamePicker(currentName, onPick, opts) {
        var g = gameConfig();
        var options = opts || {};
        var lists = nameLists(state.game);
        var groups;
        if (options.names) {
            // 同名只保留一个：图鉴里「旅行者」每个元素都有一条记录，选择时合并成一个
            var chosen = [];
            var seenNames = {};
            options.names.forEach(function (name) {
                if (!name || seenNames[name]) {
                    return;
                }
                seenNames[name] = true;
                chosen.push(name);
            });
            if (options.rankOf) {
                // 武器按四星 / 五星分页，比角色 / 武器分组更好用
                groups = [
                    { key: 'five', label: '五星', list: chosen.filter(function (name) {
                        return Number(options.rankOf[name]) >= 5;
                    }) },
                    { key: 'four', label: '四星', list: chosen.filter(function (name) {
                        return Number(options.rankOf[name]) === 4;
                    }) }
                ].filter(function (group) {
                    return group.list.length > 0;
                });
            } else {
                // 传入限定名单时仍按角色 / 武器分组，只有一类时退化成单页签
                groups = [
                    { key: 'characters', label: g.itemTypes[0], list: chosen.filter(function (name) {
                        return lists.weapons.indexOf(name) < 0;
                    }) },
                    { key: 'weapons', label: g.itemTypes[1], list: chosen.filter(function (name) {
                        return lists.weapons.indexOf(name) >= 0;
                    }) }
                ].filter(function (group) {
                    return group.list.length > 0;
                });
            }
            if (!groups.length) {
                groups = [{ key: 'custom', label: options.label || '可选', list: chosen }];
            }
        } else {
            /* 抽卡记录不会出现主角，角色分页里排除 */
            var protagonist = PROTAGONISTS[state.game];
            var characters = lists.characters.filter(function (name) {
                return name !== protagonist;
            });
            groups = [
                { key: 'characters', label: g.itemTypes[0], list: characters },
                { key: 'weapons', label: g.itemTypes[1], list: lists.weapons }
            ].filter(function (group) {
                return group.list.length > 0;
            });
        }
        var active = groups[0] ? groups[0].key : '';
        if (currentName) {
            // 当前名称所在的分组默认选中，编辑旧记录时不会跳错页
            var matched = groups.filter(function (group) {
                return group.list.indexOf(currentName) >= 0;
            })[0];
            if (matched) {
                active = matched.key;
            }
        }

        var mask = document.createElement('div');
        mask.className = 'modal-mask name-picker-mask';
        mask.innerHTML = '<div class="modal name-picker-modal">'
            + '<header><h3>' + esc(options.title || '选择角色 / 物品') + '</h3>'
            + '<button class="modal-close" type="button" aria-label="关闭">×</button></header>'
            + '<div class="name-picker-search">'
            + '<input type="search" class="input name-picker-search-input"'
            + ' placeholder="搜索角色 / 物品名称" autocomplete="off"/></div>'
            + (groups.length > 1 ? '<div class="name-picker-tabs">' + groups.map(function (group) {
                return '<button type="button" class="name-picker-tab'
                    + (group.key === active ? ' active' : '') + '" data-key="' + group.key + '">'
                    + esc(group.label) + '<span>' + group.list.length + '</span></button>';
            }).join('') + '</div>' : '')
            + '<div class="name-picker-body"><div class="name-picker-grid"></div></div>'
            + '</div>';

        var grid = $('.name-picker-grid', mask);
        var tabs = $$('.name-picker-tab', mask);
        var tabsWrap = $('.name-picker-tabs', mask);
        var search = $('.name-picker-search-input', mask);

        function renderGrid() {
            var keyword = String(search.value || '').trim().toLowerCase();
            /* 搜索时隐藏分类页签，结果跨分类合并，避免在错误页签里搜不到 */
            if (tabsWrap) {
                tabsWrap.style.display = keyword ? 'none' : '';
            }
            var group = groups.filter(function (item) {
                return item.key === active;
            })[0] || groups[0];
            var list = [];
            if (keyword) {
                var seen = {};
                groups.forEach(function (item) {
                    item.list.forEach(function (name) {
                        var lower = name.toLowerCase();
                        if (!seen[lower] && lower.indexOf(keyword) >= 0) {
                            seen[lower] = true;
                            list.push(name);
                        }
                    });
                });
            } else if (group) {
                /* 原记录名称不在名单时，在当前分组置顶保留，避免改名后无法还原；主角不在此列 */
                list = group.list.slice();
                if (currentName && currentName !== PROTAGONISTS[state.game]
                        && lists.characters.indexOf(currentName) < 0
                        && lists.weapons.indexOf(currentName) < 0) {
                    list.unshift(currentName);
                }
            }
            if (!list.length) {
                grid.innerHTML = '<div class="name-picker-empty">'
                    + (keyword ? '没有匹配的名称' : '暂无可选名称') + '</div>';
                return;
            }
            grid.innerHTML = list.map(function (name) {
                return '<button type="button" class="name-picker-cell'
                    + (name === currentName ? ' active' : '') + '" data-name="' + esc(name) + '">'
                    + nameIconHtml(name, 'md')
                    + '<span class="name-picker-name">' + esc(name) + '</span></button>';
            }).join('');
        }

        function close() {
            mask.remove();
        }

        tabs.forEach(function (tab) {
            tab.addEventListener('click', function () {
                active = tab.dataset.key;
                tabs.forEach(function (item) {
                    item.classList.toggle('active', item === tab);
                });
                renderGrid();
            });
        });

        grid.addEventListener('click', function (event) {
            var cell = event.target.closest('.name-picker-cell');
            if (!cell) {
                return;
            }
            var name = cell.dataset.name;
            close();
            if (typeof onPick === 'function') {
                onPick(name);
            }
        });

        search.addEventListener('input', renderGrid);
        $('.modal-close', mask).addEventListener('click', close);

        renderGrid();
        document.body.appendChild(mask);
        search.focus();
    }

    function nameTriggerHtml(key, name) {
        return '<button type="button" class="input name-picker-trigger" data-picker-key="' + esc(key) + '">'
            + '<span class="name-picker-value">' + nameTriggerValueHtml(name) + '</span>'
            + '<span class="name-picker-arrow">▾</span></button>';
    }

    function nameTriggerValueHtml(name) {
        return name
            ? nameIconHtml(name, 'sm') + '<b>' + esc(name) + '</b>'
            : '<b class="name-picker-placeholder">请选择角色 / 物品</b>';
    }

    function updateNameTrigger(btn, name) {
        var valueEl = $('.name-picker-value', btn);
        if (valueEl) {
            valueEl.innerHTML = nameTriggerValueHtml(name);
        }
    }

    function namePickerHtml(field, current) {
        var currentName = String(current === undefined || current === null ? '' : current);
        return '<label class="field field-full"><span>' + esc(field.label) + '</span>'
            + '<input type="hidden" name="' + field.key + '" value="' + esc(currentName) + '"/>'
            + nameTriggerHtml(field.key, currentName)
            + '</label>';
    }

    function fieldHtml(field, value) {
        var current = value === undefined || value === null ? (field.default === undefined ? '' : field.default) : value;
        var wrapClass = 'field' + (field.full ? ' field-full' : '');
        var required = field.required ? ' required' : '';

        if (field.type === 'hidden') {
            return '<input type="hidden" name="' + field.key + '" value="' + esc(current) + '"/>';
        }

        if (field.type === 'name-picker') {
            return namePickerHtml(field, current);
        }

        if (field.type === 'select') {
            var options = (field.options || []).map(function (option) {
                return typeof option === 'object' ? option : { value: option, label: option };
            });
            return '<label class="' + wrapClass + '"><span>' + esc(field.label) + '</span>'
                + '<select name="' + field.key + '"' + required + '>'
                + options.map(function (option) {
                    var selected = String(option.value) === String(current) ? ' selected' : '';
                    return '<option value="' + esc(option.value) + '"' + selected + '>' + esc(option.label) + '</option>';
                }).join('')
                + '</select></label>';
        }

        if (field.type === 'textarea') {
            return '<label class="' + wrapClass + '"><span>' + esc(field.label) + '</span>'
                + '<textarea name="' + field.key + '" rows="2" placeholder="' + esc(field.placeholder || '') + '">'
                + esc(current) + '</textarea></label>';
        }

        var valueText = current === null || current === undefined ? '' : String(current);
        if (field.type === 'datetime') {
            valueText = valueText.replace('T', ' ');
        }
        var attrs = ' name="' + field.key + '" value="' + esc(valueText) + '"';
        if (field.type === 'datetime') {
            attrs += ' type="text" placeholder="YYYY-MM-DD HH:mm 或 HH:mm:ss" autocomplete="off"'
                + ' maxlength="19" data-datetime="1"';
        } else {
            attrs += ' type="' + (field.type || 'text') + '"';
        }
        if (field.min !== undefined) {
            attrs += ' min="' + field.min + '"';
        }
        if (field.max !== undefined) {
            attrs += ' max="' + field.max + '"';
        }
        if (field.step !== undefined) {
            attrs += ' step="' + field.step + '"';
        }
        if (field.placeholder) {
            attrs += ' placeholder="' + esc(field.placeholder) + '"';
        }
        if (field.readonly) {
            attrs += ' readonly';
        }

        return '<label class="' + wrapClass + '"><span>' + esc(field.label) + '</span>'
            + '<input' + attrs + required + '/></label>';
    }

    function openForm(title, fields, values, options) {
        var opts = options || {};
        return new Promise(function (resolve) {
            var mask = document.createElement('div');
            mask.className = 'modal-mask';
            mask.innerHTML = '<div class="modal">'
                + '<header><h3>' + esc(title) + '</h3>'
                + '<button class="modal-close" type="button" aria-label="关闭">×</button></header>'
                + (opts.hint ? '<p class="modal-hint">' + esc(opts.hint) + '</p>' : '')
                + '<form class="modal-body">'
                + fields.map(function (field) {
                    return fieldHtml(field, values ? values[field.key] : undefined);
                }).join('')
                + '<footer class="modal-foot">'
                + '<button type="button" class="btn btn-text modal-cancel">取消</button>'
                + '<button type="submit" class="btn btn-primary">' + esc(opts.submitText || '保存') + '</button>'
                + '</footer></form></div>';

            document.body.appendChild(mask);
            document.body.style.overflow = 'hidden';

            var form = $('form', mask);

            if (opts.onMount) {
                opts.onMount(mask, form);
            }

            $$('.name-picker-trigger', form).forEach(function (btn) {
                btn.addEventListener('click', function () {
                    var key = btn.dataset.pickerKey;
                    var input = form.querySelector('[name="' + key + '"]');
                    if (!input) {
                        return;
                    }
                    var field = fields.filter(function (item) {
                        return item.key === key;
                    })[0];
                    var pickerOpts = field && field.type === 'name-picker' && field.options
                        ? { names: field.options.slice(), title: '选择' + field.label }
                        : null;
                    openNamePicker(input.value, function (name) {
                        input.value = name;
                        updateNameTrigger(btn, name);
                        if (typeof opts.onNamePick === 'function') {
                            opts.onNamePick(key, name, form);
                        }
                    }, pickerOpts);
                });
            });

            function close(result) {
                mask.remove();
                document.body.style.overflow = '';
                resolve(result);
            }

            $('.modal-close', mask).addEventListener('click', function () {
                close(null);
            });
            $('.modal-cancel', mask).addEventListener('click', function () {
                close(null);
            });
            form.addEventListener('submit', function (event) {
                event.preventDefault();
                var values = collectValues(form, fields);
                if (opts.validate) {
                    var message = opts.validate(values);
                    if (message) {
                        toast(message, 'error');
                        return;
                    }
                }
                close(values);
            });

            var first = $('input,select,textarea', form);
            if (first) {
                first.focus();
            }
        });
    }

    function collectValues(form, fields) {
        var data = {};
        fields.forEach(function (field) {
            var el = form.querySelector('[name="' + field.key + '"]');
            if (!el) {
                return;
            }
            var value = el.value;
            if (field.type === 'number' || field.type === 'hidden') {
                data[field.key] = value === '' ? null : Number(value);
            } else if (field.type === 'select' && field.options && typeof field.options[0] === 'object') {
                var matched = field.options.filter(function (option) {
                    return String(option.value) === value;
                })[0];
                data[field.key] = matched ? matched.value : value;
            } else if (field.type === 'datetime') {
                data[field.key] = toApiTime(value);
            } else {
                data[field.key] = value.trim();
            }
        });
        return data;
    }

    function toFormValues(type, item) {
        var values = {};
        Object.keys(item).forEach(function (key) {
            values[key] = item[key];
        });
        if (type === 'wishes' && item.wishTime) {
            values.wishTime = String(item.wishTime).replace(' ', 'T').slice(0, 19);
        }
        return values;
    }

    function openEditor(type, item, initial) {
        var isEdit = !!item;
        var config = formConfig(type, isEdit);
        var values = isEdit ? toFormValues(type, item) : (initial || null);

        return openForm((isEdit ? '编辑' : '新增') + config.title, config.fields, values, {
            validate: function (data) {
                if (!data.itemName) {
                    return '请选择角色 / 物品';
                }
                if (!data.pityCount || data.pityCount < 1 || data.pityCount > 90) {
                    return '抽到五星用了多少抽需在 1-90 之间';
                }
                return null;
            },
            onMount: function (mask, form) {
                bindWishPoolPicker(form, config.fields);
            },
            onNamePick: function (key, name, form) {
                if (key !== 'itemName') {
                    return;
                }
                var poolEl = form.querySelector('[name="pool"]');
                if (!poolEl) {
                    return;
                }
                var g = gameConfig();
                // 混池 / 常驻 / 联动里角色武器都有，保持用户自定义的卡池不动
                if (isMixedPool(g, poolEl.value)) {
                    return;
                }
                var isWeapon = nameLists(state.game).weapons.indexOf(name) >= 0;
                poolEl.value = isWeapon ? g.weaponPool : g.charPool;
            }
        }).then(function (data) {
            if (!data) {
                return null;
            }
            /* 类型由所选名称推断，是否 UP 按卡池常驻名单自动判定 */
            data.itemType = inferItemType(state.game, data.itemName)
                || (item && item.itemType) || gameConfig().itemTypes[0];
            data.isUp = inferIsUp(state.game, data.pool, data.itemName, data.itemType, data.wishTime);
            var path = isEdit ? config.endpoint + '/' + item.id : config.endpoint;
            return api(path, { method: isEdit ? 'PUT' : 'POST', body: data }).then(function (saved) {
                toast(isEdit ? '修改已保存' : '新增成功');
                refreshWishList();
                return saved;
            });
        });
    }

    function removeRecord(type, item, label, reload) {
        var config = formConfig(type);
        if (!window.confirm('确定删除「' + label + '」这条' + config.title + '记录吗？')) {
            return Promise.resolve();
        }
        return api(config.endpoint + '/' + item.id, { method: 'DELETE' }).then(function () {
            toast('已删除');
            reload();
        });
    }

    /* ---------------- 批量编辑本页 ---------------- */

    var BATCH_LIMIT = 10;

    function batchRowHtml(index, item) {
        var rarity = item && item.rarity ? Number(item.rarity) : 5;
        var name = item && item.itemName ? item.itemName : '';
        var up = item ? !!item.isUp : false;
        var pity = item && item.pityCount ? item.pityCount : 1;
        var time = item && item.wishTime ? String(item.wishTime).slice(0, 16) : '';

        return '<div class="batch-row has-time" data-index="' + index + '">'
            + '<span class="batch-no">' + (index + 1) + '</span>'
            + '<span class="batch-stars">' + starText(rarity) + '</span>'
            + '<input class="batch-name" type="text" maxlength="64" value="' + esc(name) + '"'
            + ' placeholder="角色 / 武器名称"/>'
            + '<label class="batch-up"><input class="batch-isup" type="checkbox"' + (up ? ' checked' : '') + '/>UP</label>'
            + '<input class="batch-pity" type="number" min="1" max="90" value="' + esc(pity) + '" title="用了多少抽"/>'
            + '<input class="batch-time" type="text" placeholder="YYYY-MM-DD HH:mm" maxlength="16"'
            + ' data-datetime="1" value="' + esc(time) + '"/>'
            + '</div>';
    }

    function openBatchEditor() {
        var items = cache.wishes.slice(0, BATCH_LIMIT);
        if (!items.length) {
            toast('当前页没有可编辑的记录', 'error');
            return Promise.resolve(null);
        }

        return new Promise(function (resolve) {
            var mask = document.createElement('div');
            mask.className = 'modal-mask';

            var rows = [];
            for (var i = 0; i < items.length; i++) {
                rows.push(batchRowHtml(i, items[i]));
            }

            mask.innerHTML = '<div class="modal modal-wide">'
                + '<header><h3>批量编辑本页</h3>'
                + '<button class="modal-close" type="button" aria-label="关闭">×</button></header>'
                + '<p class="modal-hint">一次修改当前页的记录，每条时间可单独调整；星级、卡池与类型保持不变。</p>'
                + '<form class="modal-body batch-body">'
                + '<div class="batch-rows">' + rows.join('') + '</div>'
                + '<footer class="modal-foot">'
                + '<button type="button" class="btn btn-text modal-cancel">取消</button>'
                + '<button type="submit" class="btn btn-primary">保存修改</button>'
                + '</footer></form></div>';

            document.body.appendChild(mask);
            document.body.style.overflow = 'hidden';

            var form = $('form', mask);

            function close(result) {
                mask.remove();
                document.body.style.overflow = '';
                resolve(result);
            }

            $('.modal-close', mask).addEventListener('click', function () {
                close(null);
            });
            $('.modal-cancel', mask).addEventListener('click', function () {
                close(null);
            });

            form.addEventListener('submit', function (event) {
                event.preventDefault();
                var records;
                try {
                    records = collectBatchRecords(mask, items);
                } catch (err) {
                    toast(err.message || '请检查填写内容', 'error');
                    return;
                }
                close(records);
            });
        });
    }

    function collectBatchRecords(mask, items) {
        var records = [];
        $$('.batch-row', mask).forEach(function (row, index) {
            var original = items[index];
            var name = $('.batch-name', row).value.trim();
            if (!name) {
                throw new Error('第 ' + (index + 1) + ' 行请填写名称');
            }
            records.push({
                id: original.id,
                itemName: name,
                rarity: original.rarity,
                itemType: original.itemType,
                pool: original.pool,
                isUp: $('.batch-isup', row).checked,
                pityCount: Number($('.batch-pity', row).value) || 1,
                wishTime: toApiTime($('.batch-time', row).value) || original.wishTime
            });
        });
        return records;
    }

    function submitBatchEditor() {
        return openBatchEditor().then(function (records) {
            if (!records) {
                return null;
            }
            return api('/api/wishes/batch', { method: 'PUT', body: { records: records } })
                .then(function (saved) {
                    toast('已保存 ' + records.length + ' 条修改');
                    refreshWishList();
                    return saved;
                });
        });
    }

    /* ---------------- 抽卡记录导入导出 ---------------- */

    function bindWishTools() {
        $('#wish-batch-edit').addEventListener('click', function () {
            guard(function () {
                return submitBatchEditor();
            });
        });
    }

    /* 抽卡链接导入：后端代理读取抽卡记录接口，避开浏览器跨域限制 */
    /* 链接导入时的进度提示：轮询后端「第几页 / 已读多少条」 */
    function showWishImportStatus(text) {
        var el = document.getElementById('wish-import-status');
        if (!el) {
            el = document.createElement('div');
            el.id = 'wish-import-status';
            el.className = 'import-status';
            document.body.appendChild(el);
        }
        el.textContent = text;
    }

    function stopWishImportStatus() {
        var el = document.getElementById('wish-import-status');
        if (el) {
            el.remove();
        }
    }

    function startWishImportProgress() {
        var stopped = false;
        var timer = setInterval(function () {
            if (stopped) {
                return;
            }
            api('/api/wishes/import-progress').then(function (progress) {
                if (stopped || !progress || !progress.running) {
                    return;
                }
                var parts = [];
                if (progress.pool) {
                    parts.push(progress.pool);
                }
                if (progress.page) {
                    parts.push('第 ' + progress.page + ' 页');
                }
                if (progress.records) {
                    parts.push('已读 ' + fmt(progress.records) + ' 条');
                }
                showWishImportStatus(progress.message || ('正在读取 ' + parts.join(' · ')));
            }).catch(function () {
                // 进度查不到不影响导入本身
            });
        }, 700);
        showWishImportStatus('正在读取抽卡记录…');
        return function () {
            stopped = true;
            clearInterval(timer);
            stopWishImportStatus();
        };
    }

    function importFromLink(prefillUrl) {
        var g = gameConfig();
        return openForm('从抽卡链接导入 · ' + g.fullName, [
            {
                key: 'url',
                label: '抽卡记录链接',
                type: 'textarea',
                full: true,
                placeholder: '粘贴抽卡记录网页链接或 getGachaLog 接口链接'
            }
        ], prefillUrl ? { url: prefillUrl } : null, {
            hint: '游戏内打开「抽卡记录 > 历史记录」复制链接即可，网页链接与接口链接都支持，有效期约 24 小时，'
                + '链接含账号凭证请勿分享。五星歪没歪会自动判定：'
                + '角色活动池按常驻名单（崩铁还包含星缘相邀可选名单）判歪，其它五星算 UP。',
            submitText: '读取并导入',
            validate: function (values) {
                var url = values.url || '';
                var hostOk = /^https:\/\/(public-operation-(hk4e|hkrpg)|webstatic(-sea)?)\.(mihoyo|hoyoverse)\.com/.test(url);
                if (!hostOk || url.indexOf('authkey=') < 0) {
                    return '请粘贴完整的抽卡记录链接';
                }
                return null;
            },
            onMount: function (mask, form) {
                bindGachaAuto(mask, form);
            }
        }).then(function (values) {
            if (!values) {
                return null;
            }
            toast('正在读取抽卡记录…');
            var stopImportProgress = startWishImportProgress();
            return api('/api/wishes/import-url?mode=merge', {
                method: 'POST',
                body: { url: values.url }
            }).then(function (result) {
                stopImportProgress();
                toast('读取完成：新增 ' + result.imported + ' 条'
                    + (result.skipped ? '，跳过重复 ' + result.skipped + ' 条' : '')
                    + (result.filtered ? '，忽略 ' + result.filtered + ' 条' : ''));
                refreshWishList();
                return result;
            }).catch(function (err) {
                stopImportProgress();
                var message = String(err && err.message ? err.message : '');
                // authkey 已过期：提示重新获取，而不是只弹一句失败
                if (/authkey|抽卡记录/i.test(message)) {
                    var actions = [];
                    if (isDesktopApp()) {
                        actions.push({ key: 'proxy', label: '启动代理模式抓链接', primary: true });
                    }
                    actions.push({ key: 'retry', label: isDesktopApp() ? '手动粘贴链接' : '重新获取链接', primary: !isDesktopApp() });
                    openChoice('抽卡链接已失效', message
                        + (isDesktopApp()
                            ? '。可以直接启动代理模式抓取新链接：在游戏内重新打开「抽卡记录」页面即可。'
                            : '。建议重新获取：先打开游戏内「抽卡记录」页面，再点「从本机自动读取」。'),
                        actions).then(function (choice) {
                        if (choice === 'proxy') {
                            return startGachaProxyCapture();
                        }
                        if (choice === 'retry') {
                            return importFromLink();
                        }
                        return null;
                    });
                    return null;
                }
                throw err;
            });
        });
    }

    /* 桌面启动器：从本机日志 / webCaches / 代理获取带 authkey 的抽卡链接 */
    var gachaAutoTarget = null;
    var gachaProxyPageButton = null;

    function isDesktopApp() {
        return !!(window.chrome && window.chrome.webview);
    }

    /** 抽卡页「代理模式抓链接」：启动启动器代理，抓到链接后自动打开导入弹窗 */
    function startGachaProxyCapture() {
        if (!isDesktopApp()) {
            return Promise.resolve(null);
        }
        return openChoice('代理模式抓取抽卡链接',
            '将临时把系统代理指向本程序，请在游戏内重新打开「抽卡记录」页面；'
            + '抓到链接后会自动关闭代理并恢复原来的系统代理设置。',
            [{ key: 'start', label: '开始抓取', primary: true }]
        ).then(function (choice) {
            if (choice !== 'start') {
                return null;
            }
            window.chrome.webview.postMessage({ action: 'gachaProxyStart' });
            toast('代理模式已开启，请在游戏内打开「抽卡记录」页面（最多等待 2 分钟）');
            return null;
        });
    }

    function setGachaProxyButton(waiting) {
        if (!gachaProxyPageButton || !gachaProxyPageButton.isConnected) {
            return;
        }
        gachaProxyPageButton.disabled = waiting;
        gachaProxyPageButton.textContent = waiting ? '等待游戏打开抽卡记录…' : '代理模式抓链接';
    }

    function bindGachaAuto(mask, form) {
        if (!(window.chrome && window.chrome.webview)) {
            return;
        }
        var input = $('textarea[name="url"], input[name="url"]', mask);
        var foot = $('.modal-foot', mask);
        if (!input || !foot) {
            return;
        }
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-outline';
        button.textContent = '从本机自动读取';
        button.addEventListener('click', function () {
            button.disabled = true;
            button.textContent = '正在读取本机记录…';
            window.chrome.webview.postMessage({ action: 'gachaUrlAuto', game: state.game });
        });
        foot.insertBefore(button, $('.modal-cancel', mask));
        gachaAutoTarget = { mask: mask, input: input, button: button };
        // 弹窗关闭时通知启动器停止代理并恢复系统代理设置
        var observer = new MutationObserver(function () {
            if (!mask.isConnected) {
                observer.disconnect();
                gachaAutoTarget = null;
                window.chrome.webview.postMessage({ action: 'gachaProxyStop' });
            }
        });
        observer.observe(document.body, { childList: true });
    }

    function resetGachaButton() {
        if (!gachaAutoTarget) {
            return;
        }
        gachaAutoTarget.button.disabled = false;
        gachaAutoTarget.button.textContent = '从本机自动读取';
    }

    /* ---------------- UIGF / SRGF 互转 ---------------- */

    function onUigfFileSelected(event, game) {
        var file = event.target.files && event.target.files[0];
        event.target.value = '';
        if (!file) {
            return;
        }
        if (!/\.json$/i.test(file.name)) {
            toast('UIGF / SRGF 只支持 .json 文件', 'error');
            return;
        }
        if (file.size > 20 * 1024 * 1024) {
            toast('文件不能超过 20MB', 'error');
            return;
        }
        var reader = new FileReader();
        reader.onload = function () {
            guard(function () {
                return importUigf(file.name, String(reader.result || ''), game);
            });
        };
        reader.onerror = function () {
            toast('读取文件失败', 'error');
        };
        reader.readAsText(file, 'utf-8');
    }

    /** UIGF / SRGF 导入：先预演统计，确认后再写入。 */
    function importUigf(fileName, text, game) {
        var g = GAMES[game || state.game] || gameConfig();
        var formatName = (game === 'starrail' ? 'SRGF' : 'UIGF');
        return api('/api/wishes/import-uigf?preview=true&mode=merge', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json;charset=UTF-8' },
            body: text
        }, game).then(function (preview) {
            return openForm('导入 ' + formatName + ' · ' + g.fullName, [
                {
                    key: 'mode',
                    label: '导入方式',
                    type: 'select',
                    full: true,
                    options: [
                        { value: 'merge', label: '合并：保留现有记录，自动跳过重复' },
                        { value: 'replace', label: '覆盖：先清空当前账号的抽卡记录' }
                    ],
                    default: 'merge'
                }
            ], null, {
                hint: '文件：' + fileName + '。共 ' + preview.total + ' 条，将新增 '
                    + preview.imported + ' 条，跳过重复 ' + preview.skipped + ' 条，按规则忽略 '
                    + preview.filtered + ' 条'
                    + (preview.invalid ? '，格式无效 ' + preview.invalid + ' 条' : '')
                    + '。多 UID 文件会按 UID 分别保留。',
                submitText: '确认导入'
            }).then(function (values) {
                if (!values) {
                    return null;
                }
                if (values.mode === 'replace'
                    && !window.confirm('覆盖导入会清空「' + g.fullName + '」的全部抽卡记录，确定继续吗？')) {
                    return null;
                }
                return api('/api/wishes/import-uigf?mode=' + encodeURIComponent(values.mode), {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json;charset=UTF-8' },
                    body: text
                }, game).then(function (result) {
                    toast(formatName + ' 导入完成：新增 ' + result.imported + ' 条'
                        + (result.skipped ? '，跳过 ' + result.skipped + ' 条' : '')
                        + (result.filtered ? '，忽略 ' + result.filtered + ' 条' : ''));
                    if ((game || state.game) === state.game) {
                        switchView(state.view);
                    }
                    return result;
                });
            });
        });
    }

    /* ---------------- 账号资源 ---------------- */

    function resourceFormFields(resource, overrides) {
        var g = gameConfig();
        var fields = [
            { key: 'primogems', label: g.currency, type: 'number', min: 0, max: 999999999, step: '1', default: resource.primogems },
            { key: 'mora', label: g.credit, type: 'number', min: 0, max: 999999999, step: '1', default: resource.mora },
            { key: 'intertwinedFates', label: g.fateLimited + '（抽）', type: 'number', min: 0, max: 99999, step: '1', default: resource.intertwinedFates },
            { key: 'acquaintedFates', label: g.fateStandard + '（抽）', type: 'number', min: 0, max: 99999, step: '1', default: resource.acquaintedFates },
            { key: 'genesisCrystals', label: g.genesisCrystal, type: 'number', min: 0, max: 999999999, step: '1', default: resource.genesisCrystals || 0 },
            { key: 'dailyPrimogems', label: '每天自动增加 ' + g.currency, type: 'number', min: 0, max: 999999, step: '10', default: resource.dailyPrimogems || 0 }
        ];
        if (state.game === 'genshin') {
            fields = fields.concat([
                { key: 'heroWit', label: '大英雄的经验（本）', type: 'number', min: 0, max: 999999, step: '1', default: resource.heroWit || 0 },
                { key: 'adventurerExp', label: '冒险家的经验（本）', type: 'number', min: 0, max: 999999, step: '1', default: resource.adventurerExp || 0 },
                { key: 'wandererAdvice', label: '流浪者的经验（本）', type: 'number', min: 0, max: 999999, step: '1', default: resource.wandererAdvice || 0 },
                { key: 'sanctifyingUnction', label: '祝圣油膏（个）', type: 'number', min: 0, max: 999999, step: '1', default: resource.sanctifyingUnction || 0 },
                { key: 'sanctifyingEssence', label: '祝圣精华（个）', type: 'number', min: 0, max: 999999, step: '1', default: resource.sanctifyingEssence || 0 }
            ]);
        }
        /* 智能录入解析出的字段直接作为表单默认值 */
        var patch = overrides || {};
        fields.forEach(function (field) {
            if (patch[field.key] !== undefined && patch[field.key] !== null) {
                field.default = patch[field.key];
            }
        });
        return fields;
    }

    function editResource(resource, overrides, batchLines) {
        var g = gameConfig();
        var fields = resourceFormFields(resource, overrides);
        return openForm('编辑账号资源 · ' + g.fullName, fields, null, {
            hint: (batchLines > 1 ? '已从 ' + batchLines + ' 行文本解析并填入下方数值，核对后保存。' : '')
                + '1 抽 = ' + resource.primogemsPerPull + ' ' + g.currency
                + '；每日额度按自然日自动累加到资源，手动修改资产或额度后从当天重新计',
            submitText: '保存资源'
        }).then(function (values) {
            if (!values) {
                return null;
            }
            return api('/api/resources', { method: 'PUT', body: values }).then(function (updated) {
                toast('资源已更新');
                loadDashboard();
                return updated;
            });
        });
    }

    /* ---------------- 离线 AI 录入（本地语义解析，不联网） ---------------- */

    /* 资源关键词：命中的数值回填到对应字段 */
    var AI_RESOURCE_WORDS = [
        { key: 'primogems', words: ['原石', '星琼', '石头'] },
        { key: 'mora', words: ['摩拉', '信用点'] },
        { key: 'intertwinedFates', words: ['纠缠之缘', '纠缠', '星轨专票', '专票'] },
        { key: 'acquaintedFates', words: ['相遇之缘', '相遇', '星轨通票', '通票'] },
        { key: 'genesisCrystals', words: ['创世结晶', '创世', '结晶'] },
        { key: 'heroWit', words: ['大英雄的经验', '大英雄', '经验书', '紫书'] },
        { key: 'adventurerExp', words: ['冒险家的经验', '冒险家', '蓝书'] },
        { key: 'wandererAdvice', words: ['流浪者的经验', '流浪者', '绿书'] },
        { key: 'sanctifyingUnction', words: ['祝圣油膏', '油膏'] },
        { key: 'sanctifyingEssence', words: ['祝圣精华', '精华'] }
    ];

    var AI_NUMBER = '([0-9][0-9,]*(?:\\.[0-9]+)?|[零〇一二两三四五六七八九十百千万]+)';

    function aiCompact(text) {
        return String(text || '').replace(/\s+/g, '');
    }

    function aiPad(n) {
        return (n < 10 ? '0' : '') + n;
    }

    /** 阿拉伯数字 / 中文数字统一转数值（支持「六百」「六十六」「1.2万」这类说法） */
    function aiNumber(text) {
        var raw = String(text || '').replace(/,/g, '');
        if (/^[0-9]+(\.[0-9]+)?$/.test(raw)) {
            return Number(raw);
        }
        var digit = { '零': 0, '〇': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4,
            '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
        var unit = { '十': 10, '百': 100, '千': 1000 };
        var total = 0;
        var section = 0;
        var number = 0;
        for (var i = 0; i < raw.length; i += 1) {
            var ch = raw.charAt(i);
            if (digit[ch] !== undefined) {
                number = digit[ch];
            } else if (ch === '万') {
                total += (section + number) * 10000;
                section = 0;
                number = 0;
            } else if (unit[ch]) {
                section += (number || 1) * unit[ch];
                number = 0;
            } else {
                return NaN;
            }
        }
        return total + section + number;
    }

    /** 在关键词前后找数值，兼容「600原石」「原石：600」两种语序 */
    function aiAmountNear(text, word) {
        var escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        var patterns = [
            new RegExp(AI_NUMBER + '\\s*(万|w|W)?\\s*(?:个|枚|抽|本|份)?\\s*' + escaped),
            new RegExp(escaped + '\\s*(?:还有|有|是|大概|约|剩|：|:|＝|=)?\\s*' + AI_NUMBER + '\\s*(万|w|W)?')
        ];
        for (var i = 0; i < patterns.length; i += 1) {
            var match = patterns[i].exec(text);
            if (!match) {
                continue;
            }
            var value = aiNumber(match[1]);
            if (isNaN(value)) {
                continue;
            }
            return /万|w|W/.test(match[2] || '') ? value * 10000 : value;
        }
        return null;
    }

    /** 资源类语句 → 表单字段 */
    function aiParseResource(text, game) {
        var fields = resourceFormFields({});
        var values = {};
        var found = 0;
        AI_RESOURCE_WORDS.forEach(function (token) {
            var allowed = fields.some(function (field) {
                return field.key === token.key;
            });
            if (!allowed) {
                return;
            }
            for (var i = 0; i < token.words.length; i += 1) {
                var amount = aiAmountNear(text, token.words[i]);
                if (amount !== null) {
                    values[token.key] = amount;
                    found += 1;
                    return;
                }
            }
        });
        return found ? values : null;
    }

    /** 抽卡时间：绝对日期、相对日期与可选时刻（支持 20:01:05、20时01分05秒） */
    function aiWishTime(text) {
        var now = new Date();
        var h = 12;
        var mi = 0;
        var sec = null;
        // 24 小时制：20:01 或 20:01:05
        var clock = /(\d{1,2})\s*[:：]\s*(\d{1,2})(?:\s*[:：]\s*(\d{1,2}))?/.exec(text);
        // 口语：下午3点 / 20时01分05秒 / 8点20分
        var spoken = /(上午|中午|下午|傍晚|晚上|凌晨|清晨|早上)?\s*(\d{1,2})\s*[点时](?:\s*(\d{1,2})\s*分?)?(?:\s*(\d{1,2})\s*秒)?/
            .exec(text);
        if (clock) {
            h = Number(clock[1]);
            mi = Number(clock[2]);
            if (clock[3] !== undefined) {
                sec = Number(clock[3]);
            }
        } else if (spoken) {
            var period = spoken[1] || '';
            h = Number(spoken[2]);
            mi = spoken[3] ? Number(spoken[3]) : 0;
            if (spoken[4] !== undefined) {
                sec = Number(spoken[4]);
            }
            if (/下午|傍晚|晚上/.test(period) && h < 12) {
                h += 12;
            }
            if (/凌晨|清晨|早上|上午/.test(period) && h === 12) {
                h = 0;
            }
        }
        if (h > 23) {
            h = 23;
        }
        if (mi > 59) {
            mi = 59;
        }
        if (sec !== null && (sec > 59 || isNaN(sec))) {
            sec = null;
        }

        var y = now.getFullYear();
        var m = now.getMonth() + 1;
        var d = now.getDate();
        var full = /(\d{4})[年\-/．.](\d{1,2})[月\-/．.](\d{1,2})[日号]?/.exec(text);
        var monthDay = /(\d{1,2})月(\d{1,2})[日号]?/.exec(text);
        var dayOnly = /(\d{1,2})[日号]/.exec(text);
        var relative = /前天|昨天|昨日|昨晚|今天|今日|刚才|刚刚|现在/.test(text);

        if (full) {
            y = Number(full[1]);
            m = Number(full[2]);
            d = Number(full[3]);
        } else if (monthDay) {
            m = Number(monthDay[1]);
            d = Number(monthDay[2]);
        } else if (dayOnly) {
            d = Number(dayOnly[1]);
        } else if (/前天/.test(text)) {
            d -= 2;
        } else if (/昨天|昨日|昨晚/.test(text)) {
            d -= 1;
        }
        if (!clock && !spoken && relative) {
            h = now.getHours();
            mi = now.getMinutes();
        }

        var built = new Date(y, Math.max(1, m) - 1, Math.max(1, d), h, mi);
        if (built.getTime() > now.getTime() + 24 * 3600 * 1000 && !full) {
            built.setFullYear(built.getFullYear() - 1);
        }
        var result = built.getFullYear() + '-' + aiPad(built.getMonth() + 1) + '-' + aiPad(built.getDate())
            + 'T' + aiPad(built.getHours()) + ':' + aiPad(built.getMinutes());
        // 原文给了秒就一并保留，字段长度按 19 位处理
        return sec === null ? result : result + ':' + aiPad(sec);
    }

    /** 文本里找名称：先整词命中（取最长），再对 3 字以上的名称容错 1 个字 */
    function aiMatchName(text, names) {
        var best = null;
        names.forEach(function (name) {
            var idx = text.indexOf(name);
            if (idx >= 0 && (!best || name.length > best.name.length)) {
                best = { name: name, index: idx };
            }
        });
        if (best) {
            return best;
        }
        names.forEach(function (name) {
            if (name.length < 3 || best) {
                return;
            }
            // 只允许同长度容错，避免「黑塔」被补成「大黑塔」
            for (var i = 0; i + name.length <= text.length; i += 1) {
                if (aiEditDistance(name, text.substr(i, name.length)) <= 1) {
                    best = { name: name, index: i };
                    return;
                }
            }
        });
        return best;
    }

    function aiEditDistance(a, b) {
        var prev = [];
        for (var j = 0; j <= b.length; j += 1) {
            prev[j] = j;
        }
        for (var i = 1; i <= a.length; i += 1) {
            var cur = [i];
            for (var k = 1; k <= b.length; k += 1) {
                cur[k] = Math.min(prev[k] + 1, cur[k - 1] + 1,
                    prev[k - 1] + (a.charAt(i - 1) === b.charAt(k - 1) ? 0 : 1));
            }
            prev = cur;
        }
        return prev[b.length];
    }

    /** 卡池：按文字里的「角色池 / 武器池 / 混池 / 联动池 / 常驻」判定，说明不清时按物品类型兜底 */
    function aiPool(text, game, isWeapon) {
        var g = GAMES[game];
        if (/常驻|标准池|标准祈愿|普池/.test(text)) {
            return '常驻';
        }
        if (game === 'genshin') {
            if (/集录|混池|混合池|自选池/.test(text)) {
                return '集录祈愿';
            }
        } else if (/联动|Fate|fate|Saber|saber|Archer|archer|命运之夜|远坂凛|吉尔伽美什/.test(text)) {
            return '联动';
        }
        if (/武器池|武器卡池|武器活动|武器祈愿|光锥池|光锥卡池|光锥活动|光锥祈愿/.test(text)) {
            return g.weaponPool;
        }
        if (/角色池|角色卡池|角色活动|角色祈愿|限定池|限定祈愿|UP池|up池|星缘相邀/.test(text)) {
            return g.charPool;
        }
        return isWeapon ? g.weaponPool : g.charPool;
    }

    /** 抽数：优先取靠近「出 / 抽到 / 歪」的那个数字 */
    function aiPity(text, nameIndex) {
        var re = /([0-9]{1,3}|[零〇一二三四五六七八九十百]{1,5})\s*(?:抽|连|发)/g;
        var best = null;
        var match;
        while ((match = re.exec(text)) !== null) {
            var value = aiNumber(match[1]);
            if (isNaN(value) || value < 1 || value > 200) {
                continue;
            }
            var around = text.slice(Math.max(0, match.index - 12), match.index + match[0].length + 14);
            var score = /出|歪|中|拿到|来了|获得|抽到/.test(around) ? 2 : 0;
            if (nameIndex !== undefined && match.index > nameIndex && match.index - nameIndex < 30) {
                score += 1;
            }
            if (!best || score > best.score) {
                best = { value: value, score: score };
            }
        }
        return best ? best.value : null;
    }

    /** 收藏补充：按名称判断分栏，并把「N命 / 精N」换算成目标总份数（C0 = 1 份） */
    function aiOwnedTarget(text, game, name) {
        var lists = nameLists(game);
        var category = 'characters5';
        if (lists.weapons.indexOf(name) >= 0) {
            category = 'weapons5';
        } else if (isFourStarCharacter(game, name)) {
            category = 'characters4';
        }
        var target = 1;
        if (category === 'weapons5') {
            if (/满精/.test(text)) {
                target = 5;
            } else {
                var refine = /精[炼]?\s*([0-9一二两三四五])(?![\d])/.exec(text)
                    || /([0-9一二两三四五])\s*精/.exec(text);
                target = refine ? aiNumber(refine[1]) : 1;
            }
            if (!isFinite(target) || target < 1) {
                target = 1;
            }
            target = Math.min(5, target);
        } else {
            if (/满命/.test(text)) {
                target = 7;
            } else {
                var con = /([0-9一二两三四五六])\s*命/.exec(text);
                target = con ? (aiNumber(con[1]) || 0) + 1 : 1;
            }
            if (!isFinite(target) || target < 1) {
                target = 1;
            }
            target = Math.min(7, target);
        }
        return { category: category, name: name, target: target };
    }

    /** 目标份数 → 展示用徽标：角色 C0–C6，武器 R1–R5 */
    function ownedBadgeText(category, copies) {
        if (category === 'weapons5') {
            return 'R' + Math.min(5, Math.max(1, Number(copies) || 1));
        }
        return 'C' + Math.min(6, Math.max(0, (Number(copies) || 1) - 1));
    }

    /** 一句话 → 动作类型 + 预填字段；解析不出来返回 null */
    function parseNaturalEntry(raw, game) {
        var text = aiCompact(raw);
        if (!text) {
            return null;
        }
        var hit = aiMatchName(text, fiveStarNameOptions());
        var hasPull = /抽|出|歪|获得|拿到|中了/.test(text);
        if (hit && hasPull) {
            var isWeapon = nameLists(game).weapons.indexOf(hit.name) >= 0;
            var pool = aiPool(text, game, isWeapon);
            var values = {
                itemName: hit.name,
                rarity: 5,
                pool: pool,
                wishTime: aiWishTime(text),
                captureTriggered: false
            };
            var pity = aiPity(text, hit.index);
            if (pity) {
                // 武器池硬保底 80 抽，其余卡池 90 抽
                values.pityCount = Math.min(pool === GAMES[game].weaponPool ? 80 : 90, pity);
            }
            return { type: 'wish', name: hit.name, values: values };
        }
        var resources = aiParseResource(text, game);
        if (resources) {
            return { type: 'resource', values: resources };
        }
        var lists = nameLists(game);
        var owned = hit || aiMatchName(text, lists.characters.concat(lists.weapons));
        if (owned) {
            return { type: 'owned', name: owned.name, values: aiOwnedTarget(text, game, owned.name) };
        }
        return null;
    }

    function openAiInput() {
        var g = gameConfig();
        var examples = state.game === 'genshin'
            ? ['7抽莫娜 2025年10月22日 20时01分05秒', '混池 30抽出了天空之刃',
                '我现在有600原石', '原石9195\n摩拉22219696\n纠缠之缘12', '七七2命\n天空之刃精2\n芙宁娜满命']
            : ['66抽姬子 2025年10月22日 20:01:05', '联动池40抽出了Saber',
                '我现在有600星琼', '星琼91950\n信用点22219696\n星轨专票12', '三月七3命\n于夜色中精2'];
        var parsed = null;

        return openForm('AI 录入 · ' + g.fullName, [
            {
                key: 'text',
                label: '用一句话说清楚',
                type: 'textarea',
                full: true,
                placeholder: '一行一条，例如：7抽莫娜 2025年10月22日 20时01分05秒'
            }
        ], null, {
            hint: '本地离线解析，不联网、不上传。一行一条，可一次粘贴多行批量录入（抽卡 / 资源 / 收藏各自一份列表）；'
                + '多行时请保持同一类型。收藏补充写「几命 / 精几」即可，会按抽卡记录自动算出还差几份。',
            submitText: '解析并填充',
            onMount: function (mask, form) {
                var area = $('textarea[name="text"]', form);
                var box = document.createElement('div');
                box.className = 'ai-examples';
                box.innerHTML = '<span class="ai-examples-label">示例</span>'
                    + examples.map(function (example) {
                        return '<button type="button" class="ai-example">' + esc(example) + '</button>';
                    }).join('');
                $$('.ai-example', box).forEach(function (btn) {
                    btn.addEventListener('click', function () {
                        area.value = btn.textContent;
                        area.focus();
                    });
                });
                form.insertBefore(box, $('.modal-foot', form));
            },
            validate: function (values) {
                if (!aiCompact(values.text)) {
                    return '先输入一句话';
                }
                var batch = aiBatch(values.text, state.game);
                if (batch.lines.length > 1) {
                    if (batch.failures.length) {
                        return '第 ' + batch.failures.join('、') + ' 行没解析出来，'
                            + '参考写法「7抽莫娜 2025年10月22日 20时01分05秒」「七七2命」';
                    }
                    if (!batch.type) {
                        return '批量录入请只放同一类内容：抽卡记录、账号资源或收藏补充';
                    }
                    parsed = batch;
                    return null;
                }
                parsed = parseNaturalEntry(values.text, state.game);
                if (!parsed) {
                    return '没解析出来，换个说法试试，例如「10月3日 66抽 出了七七」「七七2命」';
                }
                return null;
            }
        }).then(function (values) {
            if (!values || !parsed) {
                return null;
            }
            if (parsed.items) {
                return aiApplyBatch(parsed);
            }
            if (parsed.type === 'wish') {
                toast('已解析：' + parsed.name + ' · ' + parsed.values.pool
                    + (parsed.values.pityCount ? ' · ' + parsed.values.pityCount + ' 抽' : ''));
                return openEditor('wishes', null, parsed.values);
            }
            if (parsed.type === 'resource') {
                return api('/api/resources').then(function (resource) {
                    return editResource(resource, parsed.values);
                });
            }
            return openOwnedByTarget(parsed.values);
        });
    }

    /** 多行文本按行解析：支持抽卡、资源、收藏三类，返回统一的批量结果 */
    function aiBatch(raw, game) {
        var lines = String(raw || '').split(/[\r\n]+/)
            .map(function (line) { return line.trim(); })
            .filter(Boolean);
        var items = [];
        var resources = {};
        var failures = [];
        var types = [];
        lines.forEach(function (line, index) {
            var one = parseNaturalEntry(line, game);
            if (!one) {
                failures.push(index + 1);
                return;
            }
            if (one.type === 'resource') {
                Object.keys(one.values).forEach(function (key) {
                    resources[key] = one.values[key];
                });
            } else {
                items.push(one);
            }
            types.push(one.type);
        });
        var type = '';
        if (types.length) {
            type = types.every(function (item) { return item === types[0]; }) ? types[0] : '';
        }
        return { lines: lines, items: items, resources: resources, failures: failures, type: type };
    }

    function aiApplyBatch(batch) {
        if (batch.type === 'wish') {
            return confirmBatchWishes(batch.items);
        }
        if (batch.type === 'owned') {
            return confirmBatchOwned(batch.items);
        }
        return api('/api/resources').then(function (resource) {
            toast('已解析 ' + batch.lines.length + ' 行资源');
            return editResource(resource, batch.resources, batch.lines.length);
        });
    }

    /** 拉取收藏里每个条目的抽卡数量，用于计算「还差几份到 C/R」 */
    function collectionTotals() {
        return api('/api/wishes/collection').then(function (items) {
            var defs = collectionDefs(gameConfig());
            var totals = {};
            (items || []).forEach(function (item) {
                var section = collectionSectionOf(item, defs);
                if (!section) {
                    return;
                }
                totals[section + '|' + item.itemName] = Number(item.count) || 0;
            });
            return totals;
        });
    }

    /** 目标份数 - (抽卡数量 + 手动补充) = 还需要补充的份数 */
    function ownedPlan(totals, owned, values) {
        var key = values.category + '|' + values.name;
        var manual = owned[values.category] ? Number(owned[values.category][values.name]) || 0 : 0;
        var current = (totals[key] || 0) + manual;
        return {
            category: values.category,
            name: values.name,
            target: values.target,
            current: current,
            delta: Math.max(0, values.target - current)
        };
    }

    /** 单条收藏补充：按「说到几命就补到几命」计算需要补的份数 */
    function openOwnedByTarget(values) {
        return Promise.all([collectionTotals(), Promise.resolve(loadOwnedData())]).then(function (result) {
            var plan = ownedPlan(result[0], result[1], values);
            var badge = ownedBadgeText(plan.category, plan.target);
            if (plan.delta === 0) {
                toast(plan.name + ' 已是 ' + badge + '，无需补充');
                return loadCollection();
            }
            toast(plan.name + ' 目标 ' + badge + ' · 需补 ' + plan.delta + ' 份');
            return openOwnedForm({
                category: plan.category,
                name: plan.name,
                copies: plan.delta,
                hint: '目标 ' + badge + '：抽卡记录已有 ' + plan.current + ' 份，补 ' + plan.delta + ' 份即可。'
            });
        });
    }

    /** 批量收藏补充：先列出每个条目要补多少份，确认后一次写入本机 */
    function confirmBatchOwned(items) {
        return Promise.all([collectionTotals(), Promise.resolve(loadOwnedData())]).then(function (result) {
            var totals = result[0];
            var owned = result[1];
            var defs = collectionDefs(gameConfig());
            var plans = items.map(function (item) {
                return ownedPlan(totals, owned, item.values);
            });
            var rows = plans.map(function (plan) {
                var title = defs.filter(function (def) {
                    return def.key === plan.category;
                }).map(function (def) {
                    return def.title;
                })[0] || '';
                return [
                    plan.name,
                    title,
                    '目标 ' + ownedBadgeText(plan.category, plan.target),
                    plan.delta > 0 ? '补 ' + plan.delta + ' 份' : '已达标'
                ];
            });
            return confirmAiBatch('批量录入确认 · 收藏',
                '共 ' + plans.length + ' 条；按「说到几命就补到几命」计算，'
                + '已够的不会重复叠加，确认后写入本机收藏。',
                '确认补充', rows, function () {
                    var data = loadOwnedData();
                    var added = 0;
                    plans.forEach(function (plan) {
                        if (plan.delta <= 0) {
                            return;
                        }
                        data[plan.category][plan.name] = (Number(data[plan.category][plan.name]) || 0)
                            + plan.delta;
                        added += plan.delta;
                    });
                    saveOwnedData(data);
                    toast('收藏补充完成：共补 ' + added + ' 份');
                    return loadCollection();
                });
        });
    }

    /** 通用批量确认弹窗：rows 为每行的单元格文本 */
    function confirmAiBatch(title, hint, confirmText, rows, run) {
        return new Promise(function (resolve) {
            var mask = document.createElement('div');
            mask.className = 'modal-mask';
            mask.innerHTML = '<div class="modal ai-batch-modal">'
                + '<header><h3>' + esc(title) + '</h3>'
                + '<button class="modal-close" type="button" aria-label="关闭">×</button></header>'
                + '<p class="modal-hint">' + esc(hint) + '</p>'
                + '<div class="modal-body"><ul class="ai-batch-list">'
                + rows.map(function (cells, index) {
                    return '<li class="ai-batch-row">'
                        + '<span class="ai-batch-index">' + (index + 1) + '</span>'
                        + '<span class="ai-batch-name">' + esc(cells[0]) + '</span>'
                        + cells.slice(1).map(function (cell) {
                            return '<span class="ai-batch-meta">' + esc(cell) + '</span>';
                        }).join('')
                        + '</li>';
                }).join('')
                + '</ul></div>'
                + '<footer class="modal-foot">'
                + '<button type="button" class="btn btn-text modal-cancel">取消</button>'
                + '<button type="button" class="btn btn-primary modal-confirm">' + esc(confirmText) + '</button>'
                + '</footer></div>';
            document.body.appendChild(mask);
            document.body.style.overflow = 'hidden';

            function close(result) {
                mask.remove();
                document.body.style.overflow = '';
                resolve(result);
            }

            $('.modal-close', mask).addEventListener('click', function () {
                close(null);
            });
            $('.modal-cancel', mask).addEventListener('click', function () {
                close(null);
            });
            $('.modal-confirm', mask).addEventListener('click', function () {
                var button = this;
                button.disabled = true;
                button.textContent = '正在处理…';
                Promise.resolve()
                    .then(run)
                    .then(close)
                    .catch(function (err) {
                        button.disabled = false;
                        button.textContent = confirmText;
                        toast(err && err.message ? err.message : '处理失败', 'error');
                    });
            });
        });
    }

    /** 批量录入抽卡记录：列出解析结果供核对，确认后一次提交，重复记录自动跳过 */
    function confirmBatchWishes(items) {
        var g = gameConfig();
        var lists = nameLists(state.game);
        var characterType = g.itemTypes[0];
        var weaponType = g.itemTypes[1];
        var records = items.map(function (item) {
            var isWeapon = lists.weapons.indexOf(item.name) >= 0;
            var pool = item.values.pool;
            var itemType = isWeapon ? weaponType : characterType;
            return {
                itemName: item.name,
                rarity: 5,
                itemType: itemType,
                pool: pool,
                isUp: inferIsUp(state.game, pool, item.name, itemType, item.values.wishTime),
                pityCount: item.values.pityCount || 1,
                wishTime: toApiTime(item.values.wishTime)
            };
        });
        var rows = records.map(function (record) {
            return [
                record.itemName,
                poolLabel(record.pool),
                record.pityCount + ' 抽',
                String(record.wishTime).slice(0, 19),
                record.isUp ? 'UP' : '歪'
            ];
        });
        return confirmAiBatch('批量录入确认 · ' + g.fullName,
            '共 ' + records.length + ' 条五星记录；UP 按常驻名单自动判断，'
            + '确认后一次性导入，重复记录会自动跳过。',
            '确认导入', rows, function () {
                return api('/api/wishes/import?format=json&mode=merge', {
                    method: 'POST',
                    body: records
                }).then(function (result) {
                    toast('批量导入完成：新增 ' + result.imported + ' 条'
                        + (result.skipped ? '，跳过重复 ' + result.skipped + ' 条' : '')
                        + (result.filtered ? '，忽略 ' + result.filtered + ' 条' : ''));
                    if ($('#wish-list')) {
                        refreshWishList();
                    }
                    return result;
                });
            });
    }

    /* ---------------- 实时抓图（启动器每秒回传原神窗口画面） ---------------- */

    var liveCaptureSession = null;

    function liveCaptureSupported() {
        return !!(window.chrome && window.chrome.webview);
    }

    /** 打开实时预览弹窗，点「识别当前画面」后以 File 形式返回当前帧。 */
    function openLiveCapture(options) {
        var opts = options || {};
        if (!liveCaptureSupported()) {
            return Promise.reject(new Error('识图需要在南空提瓦特小助手内运行，并保持原神窗口化或无边框模式'));
        }
        return new Promise(function (resolve) {
            var mask = document.createElement('div');
            mask.className = 'modal-mask';
            mask.innerHTML = '<div class="modal live-capture-modal">'
                + '<header><h3>' + esc(opts.title || '实时识图') + '</h3>'
                + '<button class="modal-close" type="button" aria-label="关闭">×</button></header>'
                + (opts.hint ? '<p class="modal-hint">' + esc(opts.hint) + '</p>' : '')
                + '<div class="live-capture-body">'
                + '<img id="live-preview" class="live-capture-preview" alt="原神实时画面" hidden/>'
                + '<div id="live-placeholder" class="live-capture-placeholder">正在连接原神窗口…</div>'
                + '</div>'
                + '<div class="live-capture-bar">'
                + '<span id="live-status" class="live-capture-status">正在连接…</span>'
                + '<button id="live-retry" class="btn btn-outline btn-sm" type="button" hidden>重试</button>'
                + '<button id="live-recognize" class="btn btn-primary btn-sm" type="button" disabled>识别当前画面</button>'
                + '</div></div>'
                + '<footer class="modal-foot"><button type="button" class="btn btn-text modal-cancel">关闭</button></footer>'
                + '</div>';
            document.body.appendChild(mask);
            document.body.style.overflow = 'hidden';

            var preview = $('#live-preview', mask);
            var placeholder = $('#live-placeholder', mask);
            var statusEl = $('#live-status', mask);
            var retryBtn = $('#live-retry', mask);
            var recognizeBtn = $('#live-recognize', mask);
            var latest = null;
            var closed = false;
            var connectTimer = null;

            function setStatus(text, isError) {
                statusEl.textContent = text || '';
                statusEl.className = 'live-capture-status' + (isError ? ' error' : '');
            }

            function clearConnectTimer() {
                if (connectTimer) {
                    clearTimeout(connectTimer);
                    connectTimer = null;
                }
            }

            function stopCapture() {
                liveCaptureSession = null;
                try {
                    window.chrome.webview.postMessage({ action: 'captureLiveStop' });
                } catch (e) {
                    // 启动器已关闭时忽略
                }
            }

            function showError(message) {
                latest = null;
                preview.hidden = true;
                placeholder.hidden = false;
                placeholder.textContent = message || '抓取失败';
                recognizeBtn.disabled = true;
                retryBtn.hidden = false;
                setStatus(message || '抓取失败', true);
            }

            function startCapture() {
                latest = null;
                preview.hidden = true;
                preview.removeAttribute('src');
                placeholder.hidden = false;
                placeholder.textContent = '正在连接原神窗口…';
                recognizeBtn.disabled = true;
                retryBtn.hidden = true;
                setStatus('正在连接…');
                clearConnectTimer();
                liveCaptureSession = {
                    onFrame: function (message) {
                        if (closed) {
                            return;
                        }
                        clearConnectTimer();
                        latest = message.dataUrl;
                        preview.src = latest;
                        preview.hidden = false;
                        placeholder.hidden = true;
                        recognizeBtn.disabled = false;
                        retryBtn.hidden = true;
                        setStatus('实时画面 · 每秒刷新');
                    },
                    onError: function (message) {
                        if (closed) {
                            return;
                        }
                        clearConnectTimer();
                        showError(message);
                    }
                };
                window.chrome.webview.postMessage({ action: 'captureLiveStart' });
                connectTimer = setTimeout(function () {
                    if (!closed && !latest) {
                        stopCapture();
                        showError('等待原神画面超时，请确认游戏已启动、未最小化，并切换为窗口化或无边框模式');
                    }
                }, 20000);
            }

            function close(file) {
                if (closed) {
                    return;
                }
                closed = true;
                clearConnectTimer();
                stopCapture();
                document.removeEventListener('pagehide', onPageHide);
                mask.remove();
                document.body.style.overflow = '';
                resolve(file || null);
            }

            function onPageHide() {
                stopCapture();
            }

            startCapture();
            document.addEventListener('pagehide', onPageHide);
            $('.modal-close', mask).addEventListener('click', function () {
                close(null);
            });
            $('.modal-cancel', mask).addEventListener('click', function () {
                close(null);
            });
            retryBtn.addEventListener('click', startCapture);
            recognizeBtn.addEventListener('click', function () {
                if (!latest) {
                    return;
                }
                recognizeBtn.disabled = true;
                setStatus('正在读取当前画面…');
                fetch(latest).then(function (res) {
                    return res.blob();
                }).then(function (blob) {
                    var type = blob.type || 'image/jpeg';
                    var ext = /jpeg|jpg/.test(type) ? '.jpg' : '.png';
                    close(new File([blob], 'genshin-live' + ext, { type: type }));
                }).catch(function (err) {
                    recognizeBtn.disabled = false;
                    setStatus('截图读取失败：' + (err.message || ''), true);
                });
            });
        });
    }

    function uploadRawImage(file, mode) {
        var form = new FormData();
        form.append('file', file);
        var headers = {};
        if (state.token) {
            headers.Authorization = 'Bearer ' + state.token;
        }
        return fetch('/api/ocr/raw?engine=tesseract&mode=' + encodeURIComponent(mode || 'history'), {
            method: 'POST',
            headers: headers,
            body: form
        }).then(function (res) {
            return res.text().then(function (text) {
                var payload = safeParse(text);
                if (res.status === 401) {
                    logout(true);
                    throw new Error('登录已失效，请重新登录');
                }
                if (!res.ok) {
                    throw new Error((payload && payload.message) || ('识别失败（' + res.status + '）'));
                }
                if (payload && payload.code !== 0) {
                    throw new Error(payload.message || '识别失败');
                }
                return payload ? payload.data : null;
            });
        });
    }

    /* ---------------- 资源截图识别 ---------------- */

    var RESOURCE_OCR_LABELS = {
        primogems: '原石',
        mora: '摩拉',
        intertwinedFates: '纠缠之缘',
        acquaintedFates: '相遇之缘',
        genesisCrystals: '创世结晶',
        heroWit: '大英雄的经验',
        adventurerExp: '冒险家的经验',
        wandererAdvice: '流浪者的经验',
        sanctifyingUnction: '祝圣油膏',
        sanctifyingEssence: '祝圣精华'
    };

    function openResourceOcr(resource) {
        return openLiveCapture({
            title: '识图填充 · 原神资源',
            hint: '打开背包「贵重道具」看原石/摩拉/纠缠/相遇/创世结晶，「养成道具」看三本经验书，或「圣遗物」页底部看祝圣油膏/祝圣精华；按图案识别，不限排序，再点「识别当前画面」。识别结果只作为候选，需确认后保存。'
        }).then(function (file) {
            if (!file) {
                return null;
            }
            toast('正在识别资源截图…');
            return uploadResourceImage(file).then(function (result) {
                var found = result.values || {};
                var merged = {};
                var foundKeys = [];
                var missingKeys = [];
                Object.keys(RESOURCE_OCR_LABELS).forEach(function (key) {
                    if (found[key] != null) {
                        merged[key] = found[key];
                        foundKeys.push(key);
                    } else {
                        merged[key] = resource[key] || 0;
                        missingKeys.push(RESOURCE_OCR_LABELS[key]);
                    }
                });
                var hint = '识别到 ' + foundKeys.length + ' 项'
                    + (foundKeys.length
                        ? '：' + foundKeys.map(function (key) {
                            return RESOURCE_OCR_LABELS[key] + ' ' + fmt(merged[key]);
                        }).join(' · ')
                        : '')
                    + (missingKeys.length
                        ? '。未识别：' + missingKeys.join('、') + '（保留原值）'
                        : '')
                    + '。请核对后再保存。';
                var fields = resourceFormFields(resource);
                return openForm('识图结果 · 原神资源', fields, merged, {
                    hint: hint,
                    submitText: '确认填入'
                }).then(function (values) {
                    if (!values) {
                        return null;
                    }
                    return api('/api/resources', { method: 'PUT', body: values }).then(function (updated) {
                        toast('资源已更新');
                        loadDashboard();
                        return updated;
                    });
                });
            });
        });
    }

    /** 启动器回传的实时画面消息。 */
    function bindLauncherMessages() {
        if (!(window.chrome && window.chrome.webview)) {
            return;
        }
        window.chrome.webview.addEventListener('message', function (event) {
            var message = event.data || {};
            if (message.action === 'gachaUrlResult' && message.url) {
                if (gachaAutoTarget && gachaAutoTarget.mask.isConnected) {
                    gachaAutoTarget.input.value = message.url;
                    resetGachaButton();
                    toast('已从' + (message.sourceText || '本机') + '获取抽卡链接，请点击「读取并导入」');
                    return;
                }
                setGachaProxyButton(false);
                toast('已通过' + (message.sourceText || '本机') + '获取抽卡链接，请点击「读取并导入」');
                importFromLink(message.url);
                return;
            }
            if (message.action === 'gachaUrlProxyPrompt') {
                resetGachaButton();
                if (!gachaAutoTarget || !gachaAutoTarget.mask.isConnected) {
                    return;
                }
                openChoice('本机日志和缓存里没有抽卡链接',
                    '可以启用代理模式：临时把系统代理指向本程序，然后在游戏内重新打开「抽卡记录」页面。'
                    + '抓到链接后会自动关闭代理并恢复原来的系统代理设置。',
                    [
                        { key: 'proxy', label: '启用代理模式', primary: true },
                        { key: 'cancel', label: '取消' }
                    ]).then(function (choice) {
                    if (choice === 'proxy' && window.chrome && window.chrome.webview) {
                        window.chrome.webview.postMessage({ action: 'gachaProxyStart' });
                        toast('代理模式已开启，请在游戏内打开「抽卡记录」页面（最多等待 2 分钟）');
                    }
                });
                return;
            }
            if (message.action === 'gachaUrlProxyStarted') {
                setGachaProxyButton(true);
                if (gachaAutoTarget && gachaAutoTarget.mask.isConnected) {
                    gachaAutoTarget.button.disabled = true;
                    gachaAutoTarget.button.textContent = '等待游戏打开抽卡记录…';
                }
                return;
            }
            if (message.action === 'gachaProxyStopped') {
                setGachaProxyButton(false);
                resetGachaButton();
                return;
            }
            if (message.action === 'gachaUrlError') {
                setGachaProxyButton(false);
                resetGachaButton();
                toast(message.message || '没有获取到抽卡链接', 'error');
                return;
            }
            if (message.action === 'gameCaptureFrame' && message.dataUrl) {
                if (liveCaptureSession && liveCaptureSession.onFrame) {
                    liveCaptureSession.onFrame(message);
                }
                return;
            }
            if (message.action === 'gameCaptureError' && message.live) {
                if (liveCaptureSession && liveCaptureSession.onError) {
                    liveCaptureSession.onError(message.message || '抓取原神窗口失败');
                }
                return;
            }
            if (message.action === 'mihoyoCookie') {
                applyMihoyoLoginResult(message);
                return;
            }
        });
    }

    function uploadResourceImage(file) {
        var form = new FormData();
        form.append('file', file);
        var headers = {};
        if (state.token) {
            headers.Authorization = 'Bearer ' + state.token;
        }
        return fetch('/api/ocr/resource?engine=tesseract', {
            method: 'POST',
            headers: headers,
            body: form
        }).then(function (res) {
            return res.text().then(function (text) {
                var payload = safeParse(text);
                if (res.status === 401) {
                    logout(true);
                    throw new Error('登录已失效，请重新登录');
                }
                if (!res.ok) {
                    throw new Error((payload && payload.message) || ('识别失败（' + res.status + '）'));
                }
                if (payload && payload.code !== 0) {
                    throw new Error(payload.message || '识别失败');
                }
                return payload ? payload.data : null;
            });
        });
    }

    /* ---------------- 导入 / 导出 ---------------- */

    function openChoice(title, hint, actions) {
        return new Promise(function (resolve) {
            var mask = document.createElement('div');
            mask.className = 'modal-mask';
            mask.innerHTML = '<div class="modal choice-modal">'
                + '<header><h3>' + esc(title) + '</h3>'
                + '<button class="modal-close" type="button" aria-label="关闭">×</button></header>'
                + (hint ? '<p class="modal-hint">' + esc(hint) + '</p>' : '')
                + '<div class="modal-body"><div class="choice-actions">'
                + actions.map(function (action) {
                    return '<button type="button" class="btn '
                        + (action.primary ? 'btn-primary' : 'btn-outline')
                        + '" data-choice="' + esc(action.key) + '">' + esc(action.label) + '</button>';
                }).join('')
                + '</div></div>'
                + '<footer class="modal-foot">'
                + '<button type="button" class="btn btn-text modal-cancel">取消</button>'
                + '</footer></div>';

            document.body.appendChild(mask);
            document.body.style.overflow = 'hidden';

            function close(result) {
                mask.remove();
                document.body.style.overflow = '';
                resolve(result);
            }

            $('.modal-close', mask).addEventListener('click', function () {
                close(null);
            });
            $('.modal-cancel', mask).addEventListener('click', function () {
                close(null);
            });
            $('.choice-actions', mask).addEventListener('click', function (event) {
                var btn = event.target.closest('[data-choice]');
                if (btn) {
                    close(btn.dataset.choice);
                }
            });
        });
    }

    /** 一个「录入」入口 → 弹出录入方式选项 → 执行所选操作 */
    function openEntryMenu(title, hint, actions) {
        return openChoice(title, hint, actions).then(function (choice) {
            if (!choice) {
                return null;
            }
            for (var i = 0; i < actions.length; i += 1) {
                if (actions[i].key === choice) {
                    return actions[i].run();
                }
            }
            return null;
        });
    }

    /** 点击导入时先让用户选择：下载模板（CSV / JSON）或直接导入。 */
    function chooseImport(kind, fileInputId, game) {
        var g = GAMES[game || state.game] || gameConfig();
        var isWish = kind === 'wishes';
        return openChoice(
            (isWish ? '导入抽卡记录' : '导入账号资源') + ' · ' + g.fullName,
            isWish
                ? '可以先下载模板，按列名填好后再导入；模板里的示例行是三星物品，导入时会被自动忽略。'
                : '可以先下载模板，填入数值后再导入；空着的单元格不会改动现有资源。',
            [
                { key: 'csv', label: '下载 CSV 模板' },
                { key: 'json', label: '下载 JSON 模板' },
                { key: 'import', label: '直接导入', primary: true }
            ]
        ).then(function (choice) {
            if (!choice) {
                return null;
            }
            var work = choice === 'import'
                ? Promise.resolve()
                : downloadFile((isWish ? '/api/wishes/template' : '/api/resources/template')
                    + '?format=' + choice,
                '南空提瓦特小助手-' + (isWish ? 'wishes' : 'resources') + '-template.' + choice,
                '模板已下载，填写后再导入', game);
            return work.then(function () {
                var input = document.getElementById(fileInputId);
                if (input) {
                    input.click();
                }
            });
        });
    }

    /** 只下载模板，不触发文件选择。 */
    function chooseTemplate(kind, game) {
        var isWish = kind === 'wishes';
        return openChoice(
            (isWish ? '抽卡记录导入模板' : '账号资源导入模板'),
            isWish
                ? 'CSV 为表头 + 一条三星示例行，JSON 为一条示例记录；示例数据导入时会被忽略。'
                : 'CSV 只有表头，JSON 字段为空；填入数值后再使用「导入」。',
            [
                { key: 'csv', label: '下载 CSV 模板' },
                { key: 'json', label: '下载 JSON 模板', primary: true }
            ]
        ).then(function (choice) {
            if (!choice) {
                return null;
            }
            return downloadFile((isWish ? '/api/wishes/template' : '/api/resources/template')
                + '?format=' + choice,
            '南空提瓦特小助手-' + (isWish ? 'wishes' : 'resources') + '-template.' + choice,
            '模板已下载', game);
        });
    }

    function downloadFile(path, fallbackName, successMessage, game) {
        return fetch(withGame(path, game), {
            headers: state.token ? { Authorization: 'Bearer ' + state.token } : {}
        }).then(function (res) {
            if (res.status === 401) {
                logout(true);
                throw new Error('登录已失效，请重新登录');
            }
            if (!res.ok) {
                return res.text().then(function (text) {
                    var payload = safeParse(text);
                    throw new Error((payload && payload.message) || '导出失败');
                });
            }

            var filename = fallbackName;
            var disposition = res.headers.get('Content-Disposition') || '';
            var matched = disposition.match(/filename="?([^";]+)"?/);
            if (matched && matched[1]) {
                filename = matched[1];
            }

            return res.blob().then(function (blob) {
                var url = URL.createObjectURL(blob);
                var link = document.createElement('a');
                link.href = url;
                link.download = filename;
                document.body.appendChild(link);
                link.click();
                link.remove();
                setTimeout(function () {
                    URL.revokeObjectURL(url);
                }, 1500);
                toast(successMessage);
            });
        });
    }

    /** 前端生成 JSON 并下载（全量备份需要追加手动补充数据） */
    function downloadJsonObject(data, filename) {
        var text = JSON.stringify(data, null, 2);
        var blob = new Blob([text], { type: 'application/json;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(function () {
            URL.revokeObjectURL(url);
        }, 1500);
    }

    function importAllBackup(data) {
        var games = data.games || {};
        var counts = [];
        ['genshin', 'starrail'].forEach(function (key) {
            var item = games[key];
            if (!item) {
                return;
            }
            counts.push(GAMES[key].fullName + ' 抽卡 ' + ((item.wishes || []).length) + ' 条'
                + (item.resource ? ' + 资源' : ''));
        });

        return openForm('导入全部数据', [
            {
                key: 'mode',
                label: '导入方式',
                type: 'select',
                full: true,
                options: [
                    { value: 'merge', label: '合并：保留现有数据，自动跳过重复' },
                    { value: 'replace', label: '覆盖：先清空两个游戏的抽卡记录' }
                ],
                default: 'merge'
            }
        ], null, {
            hint: '备份文件包含：' + (counts.join('；') || '未识别到游戏数据'),
            submitText: '开始导入'
        }).then(function (values) {
            if (!values) {
                return null;
            }
            if (values.mode === 'replace'
                && !window.confirm('覆盖导入会清空两个游戏的全部抽卡记录，确定继续吗？')) {
                return null;
            }
            return api('/api/backup/import-all?mode=' + encodeURIComponent(values.mode), {
                method: 'POST',
                body: data
            }).then(function (result) {
                restoreOwnedSnapshot(data.owned, values.mode);
                toast('全部数据导入完成：抽卡 ' + result.wishes + ' 条'
                    + (result.resourceUpdated ? '，资源已更新' : '')
                    + (data.owned ? '，收藏补充已恢复' : '')
                    + (result.skipped ? '，跳过 ' + result.skipped + ' 条' : ''));
                switchView('settings');
                return result;
            });
        });
    }

    function onAllBackupFileSelected(event) {
        var file = event.target.files && event.target.files[0];
        event.target.value = '';
        if (!file) {
            return;
        }
        if (!/\.json$/i.test(file.name)) {
            toast('全量备份仅支持 .json 文件', 'error');
            return;
        }
        if (file.size > 20 * 1024 * 1024) {
            toast('备份文件不能超过 20MB', 'error');
            return;
        }
        var reader = new FileReader();
        reader.onload = function () {
            var data = safeParse(String(reader.result));
            if (!data || typeof data !== 'object' || !data.games) {
                toast('这不是南空提瓦特小助手的全量备份文件', 'error');
                return;
            }
            guard(function () {
                return importAllBackup(data);
            });
        };
        reader.onerror = function () {
            toast('读取文件失败', 'error');
        };
        reader.readAsText(file, 'utf-8');
    }

    /* ---------------- 图鉴数据源 ---------------- */

    var CATALOG_KEY = 'sg_catalog_';
    var CATALOG_WEAPON_KEY = 'sg_catalog_weapons_';
    var CATALOG_RANK_KEY = 'sg_catalog_ranks_';
    /** 在线刷新得到的武器图标 / 星级，启动时合并进本地映射 */
    var CATALOG_WEAPONS = { genshin: {}, starrail: {} };
    var CATALOG_RANKS = { genshin: {}, starrail: {} };

    function loadCatalogCache() {
        ['genshin', 'starrail'].forEach(function (game) {
            var cached = safeParse(localStorage.getItem(CATALOG_KEY + game));
            if (cached && typeof cached === 'object') {
                window.SG_AVATARS = window.SG_AVATARS || {};
                // 内置映射优先：缓存里的在线地址可能已失效（如新角色 / 新光锥）
                window.SG_AVATARS[game] = Object.assign({}, cached, window.SG_AVATARS[game] || {});
            }
            var cachedWeapons = safeParse(localStorage.getItem(CATALOG_WEAPON_KEY + game));
            if (cachedWeapons && typeof cachedWeapons === 'object') {
                CATALOG_WEAPONS[game] = cachedWeapons;
                window.SG_WEAPON_ICONS = window.SG_WEAPON_ICONS || {};
                window.SG_WEAPON_ICONS[game] = Object.assign({},
                    cachedWeapons, window.SG_WEAPON_ICONS[game] || {});
            }
            var cachedRanks = safeParse(localStorage.getItem(CATALOG_RANK_KEY + game));
            if (cachedRanks && typeof cachedRanks === 'object') {
                CATALOG_RANKS[game] = cachedRanks;
            }
        });
    }

    /* 图鉴源直连：Yatta / StarRailRes 都允许跨域，优先由浏览器直接获取 */
    var CATALOG_URLS = {
        genshin: 'https://gi.yatta.moe/api/v2/chs/avatar',
        starrail: 'https://fastly.jsdelivr.net/gh/Mar-7th/StarRailRes@master/index_min/cn/characters.json'
    };

    var CATALOG_WEAPON_URLS = {
        genshin: 'https://gi.yatta.moe/api/v2/chs/weapon',
        starrail: 'https://fastly.jsdelivr.net/gh/Mar-7th/StarRailRes@master/index_min/cn/light_cones.json'
    };

    function parseCatalog(game, root) {
        var map = {};
        if (game === 'starrail') {
            Object.keys(root || {}).forEach(function (id) {
                var name = root[id] && root[id].name;
                if (name) {
                    map[name] = 'https://enka.network/ui/hsr/SpriteOutput/AvatarRoundIcon/' + id + '.png';
                }
            });
            return map;
        }
        var items = root && root.data && root.data.items ? root.data.items : {};
        Object.keys(items).forEach(function (id) {
            var item = items[id] || {};
            var icon = String(item.icon || '');
            if (item.name && icon) {
                map[item.name] = 'https://gi.yatta.moe/assets/UI/' + icon
                    + (icon.slice(-4) === '.png' ? '' : '.png');
            }
        });
        return map;
    }

    /* 五星武器 / 光锥图标：原神取 rank=5，星铁取 rarity=5 */
    function parseWeaponCatalog(game, root) {
        var map = {};
        if (game === 'starrail') {
            Object.keys(root || {}).forEach(function (id) {
                var item = root[id] || {};
                if (Number(item.rarity) !== 5) {
                    return;
                }
                if (item.name && item.icon) {
                    map[item.name] = 'https://vizualabstract.github.io/StarRailStaticAPI/assets/'
                        + item.icon;
                }
            });
            return map;
        }
        var items = root && root.data && root.data.items ? root.data.items : {};
        Object.keys(items).forEach(function (id) {
            var item = items[id] || {};
            if (Number(item.rank) !== 5) {
                return;
            }
            var icon = String(item.icon || '');
            if (item.name && icon) {
                map[item.name] = 'https://gi.yatta.moe/assets/UI/' + icon
                    + (icon.slice(-4) === '.png' ? '' : '.png');
            }
        });
        return map;
    }

    /* 名称 → 星级：原神 avatar/weapon 的 rank，星铁 characters/light_cones 的 rarity */
    function parseRanks(game, root) {
        var map = {};
        if (!root) {
            return map;
        }
        if (game === 'starrail') {
            Object.keys(root).forEach(function (id) {
                var item = root[id] || {};
                if (item.name && Number(item.rarity) > 0) {
                    map[item.name] = Number(item.rarity);
                }
            });
            return map;
        }
        var items = root.data && root.data.items ? root.data.items : {};
        Object.keys(items).forEach(function (id) {
            var item = items[id] || {};
            if (item.name && Number(item.rank) > 0) {
                map[item.name] = Number(item.rank);
            }
        });
        return map;
    }

    function fetchJson(url) {
        var opts = { headers: { Accept: 'application/json' }, cache: 'no-store' };
        var timer = null;
        if (typeof AbortController !== 'undefined') {
            var controller = new AbortController();
            opts.signal = controller.signal;
            timer = setTimeout(function () {
                controller.abort();
            }, 15000);
        }
        return fetch(url, opts).then(function (res) {
            clearTimeout(timer);
            if (!res.ok) {
                throw new Error('HTTP ' + res.status);
            }
            return res.json();
        });
    }

    function refreshCatalog(game) {
        return Promise.all([
            fetchJson(CATALOG_URLS[game]).catch(function () {
                return null;
            }),
            fetchJson(CATALOG_WEAPON_URLS[game]).catch(function () {
                return null;
            })
        ]).then(function (roots) {
            var avatars = roots[0] ? parseCatalog(game, roots[0]) : {};
            var weapons = roots[1] ? parseWeaponCatalog(game, roots[1]) : {};
            var ranks = {};
            if (roots[0]) {
                ranks = Object.assign(ranks, parseRanks(game, roots[0]));
            }
            if (roots[1]) {
                ranks = Object.assign(ranks, parseRanks(game, roots[1]));
            }
            // 直连失败的单项回退到本机服务代取
            var avatarTask = Object.keys(avatars).length ? Promise.resolve(avatars)
                : api('/api/catalog', null, game).catch(function () {
                    return {};
                });
            var weaponTask = Object.keys(weapons).length ? Promise.resolve(weapons)
                : api('/api/catalog/weapons', null, game).catch(function () {
                    return {};
                });
            var rankTask = Object.keys(ranks).length ? Promise.resolve(ranks)
                : api('/api/catalog/ranks', null, game).catch(function () {
                    return {};
                });
            return Promise.all([avatarTask, weaponTask, rankTask]);
        }).then(function (parts) {
            var avatars = parts[0] || {};
            var weapons = parts[1] || {};
            var ranks = parts[2] || {};
            if (!Object.keys(avatars).length) {
                throw new Error('图鉴数据为空');
            }
            window.SG_AVATARS = window.SG_AVATARS || {};
            // 在线图鉴只补充缺失项，内置 / 已确认可用的图标优先
            window.SG_AVATARS[game] = Object.assign({}, avatars, window.SG_AVATARS[game] || {});
            if (Object.keys(weapons).length) {
                CATALOG_WEAPONS[game] = Object.assign({}, CATALOG_WEAPONS[game] || {}, weapons);
                window.SG_WEAPON_ICONS = window.SG_WEAPON_ICONS || {};
                window.SG_WEAPON_ICONS[game] = Object.assign({},
                    weapons, window.SG_WEAPON_ICONS[game] || {});
            }
            if (Object.keys(ranks).length) {
                CATALOG_RANKS[game] = Object.assign({}, CATALOG_RANKS[game] || {}, ranks);
            }
            try {
                localStorage.setItem(CATALOG_KEY + game, JSON.stringify(avatars));
                if (Object.keys(weapons).length) {
                    localStorage.setItem(CATALOG_WEAPON_KEY + game,
                        JSON.stringify(CATALOG_WEAPONS[game]));
                }
                if (Object.keys(ranks).length) {
                    localStorage.setItem(CATALOG_RANK_KEY + game,
                        JSON.stringify(CATALOG_RANKS[game]));
                }
            } catch (e) {
                /* 忽略隐私模式下的写入失败 */
            }
            toast('图鉴已更新：' + Object.keys(avatars).length + ' 个角色 · '
                + Object.keys(CATALOG_WEAPONS[game] || {}).length + ' 把武器');
            var view = state.view;
            if (view === 'stats') {
                loadStats();
            } else if (view === 'wishes') {
                loadWishes();
            } else if (view === 'collection') {
                loadCollection();
            } else if (view === 'dashboard') {
                loadDashboard();
            }
        });
    }

    /* ---------------- 设置 ---------------- */

    function gameDataPanelHtml(game) {
        var g = GAMES[game];
        return '<section class="panel">'
            + '<h3>' + esc(g.fullName) + '</h3>'
            + '<p class="panel-desc">使用 UIGF / SRGF 标准格式导入导出抽卡记录。</p>'
            + '<div class="settings-group">'
            + '<span class="settings-label">' + (game === 'starrail' ? 'SRGF v1.0' : 'UIGF v4.2') + '</span>'
            + '<div class="panel-actions">'
            + '<button class="btn btn-outline btn-sm" type="button" data-sg="uigf-export" data-game="'
            + game + '">导出 ' + (game === 'starrail' ? 'SRGF' : 'UIGF') + '</button>'
            + '<button class="btn btn-outline btn-sm" type="button" data-sg="uigf-import" data-game="'
            + game + '">导入 ' + (game === 'starrail' ? 'SRGF' : 'UIGF') + '</button>'
            + '<input id="sg-uigf-file-' + game + '" class="sg-file" type="file" '
            + 'accept=".json,application/json" data-sg-file="uigf" data-game="' + game + '" hidden/>'
            + '</div></div>'
            + '</section>';
    }

    /* ---------------- 收藏图鉴 ---------------- */

    function storageUser() {
        return (state.user && (state.user.id || state.user.username)) || 'guest';
    }

    function profileStorageKey(kind, base, uid) {
        return 'sg_' + kind + '_' + storageUser() + '_' + base + '_' + (uid || 'default');
    }

    function legacyOwnedKey(base) {
        return 'sg_owned_' + storageUser() + '_' + base;
    }

    /** 备份里的键：genshin 表示默认档案，genshin#uid 表示具体档案 */
    function profileOfKey(gameKey) {
        var text = String(gameKey || '');
        var index = text.indexOf('#');
        if (index >= 0) {
            return { base: text.slice(0, index), uid: text.slice(index + 1) };
        }
        return { base: baseGameOf(text), uid: '' };
    }

    /** 当前页面使用的档案：基础游戏名时取当前选中的 UID */
    function activeProfileOf(game) {
        var text = String(game || '');
        var index = text.indexOf('#');
        if (index >= 0) {
            return { base: text.slice(0, index), uid: text.slice(index + 1) };
        }
        var base = baseGameOf(text);
        return { base: base, uid: uidForGame(base) };
    }

    function loadOwnedDataByProfile(base, uid) {
        var key = profileStorageKey('owned', base, uid);
        var raw = safeParse(localStorage.getItem(key));
        if (!raw && !uid) {
            raw = safeParse(localStorage.getItem(legacyOwnedKey(base)));
            if (raw) {
                localStorage.setItem(key, JSON.stringify(raw));
            }
        }
        raw = raw || {};
        return {
            characters4: raw.characters4 || {},
            characters5: raw.characters5 || {},
            weapons5: raw.weapons5 || {}
        };
    }

    function loadOwnedDataFor(game) {
        var profile = activeProfileOf(game);
        return loadOwnedDataByProfile(profile.base, profile.uid);
    }

    function loadOwnedData() {
        return loadOwnedDataFor(state.game);
    }

    function saveOwnedDataFor(game, data) {
        var profile = activeProfileOf(game);
        localStorage.setItem(profileStorageKey('owned', profile.base, profile.uid), JSON.stringify(data));
    }

    function saveOwnedData(data) {
        saveOwnedDataFor(state.game, data);
    }

    /** 全量备份用：默认档案与所有 UID 档案的收藏补充一起打包 */
    function ownedSnapshotFor(base, uid) {
        var data = loadOwnedDataByProfile(base, uid);
        data.ocr = loadOcrOwnedByProfile(base, uid);
        data.sync = loadSyncedOwnedByProfile(base, uid);
        return data;
    }

    function ownedSnapshot() {
        var result = {};
        ['genshin', 'starrail'].forEach(function (base) {
            result[base] = ownedSnapshotFor(base, '');
            (state.profilesAll[base] || []).forEach(function (item) {
                if (item.uid) {
                    result[base + '#' + item.uid] = ownedSnapshotFor(base, item.uid);
                }
            });
        });
        return result;
    }

    /** 恢复手动补充与识图记录：手动补充合并取较大值，覆盖直接用备份值 */
    function restoreOwnedSnapshot(owned, mode) {
        if (!owned || typeof owned !== 'object') {
            return;
        }
        Object.keys(owned).forEach(function (gameKey) {
            var profile = profileOfKey(gameKey);
            if (!GAMES[profile.base]) {
                return;
            }
            var incoming = owned[gameKey];
            if (!incoming || typeof incoming !== 'object') {
                return;
            }
            var data = {
                characters4: {},
                characters5: {},
                weapons5: {}
            };
            var exists = mode !== 'replace' ? loadOwnedDataByProfile(profile.base, profile.uid) : null;
            ['characters4', 'characters5', 'weapons5'].forEach(function (key) {
                var source = incoming[key] || {};
                var base = exists ? (exists[key] || {}) : {};
                Object.keys(source).forEach(function (name) {
                    var value = Math.max(0, Math.floor(Number(source[name]) || 0));
                    if (!value) {
                        return;
                    }
                    data[key][name] = exists ? Math.max(base[name] || 0, value) : value;
                });
                if (exists) {
                    Object.keys(base).forEach(function (name) {
                        if (!data[key][name]) {
                            data[key][name] = base[name];
                        }
                    });
                }
            });
            localStorage.setItem(profileStorageKey('owned', profile.base, profile.uid), JSON.stringify(data));

            var ocrIncoming = incoming.ocr && typeof incoming.ocr === 'object' ? incoming.ocr : null;
            if (ocrIncoming) {
                var ocrBase = mode !== 'replace' ? loadOcrOwnedByProfile(profile.base, profile.uid) : null;
                var ocrData = {
                    characters4: {},
                    characters5: {},
                    weapons5: {}
                };
                ['characters4', 'characters5', 'weapons5'].forEach(function (key) {
                    if (ocrBase) {
                        Object.keys(ocrBase[key] || {}).forEach(function (name) {
                            ocrData[key][name] = ocrBase[key][name];
                        });
                    }
                    var source = ocrIncoming[key] || {};
                    Object.keys(source).forEach(function (name) {
                        var rank = Math.floor(Number(source[name]));
                        if (isFinite(rank) && rank >= 0) {
                            ocrData[key][name] = rank;
                        }
                    });
                });
                localStorage.setItem(profileStorageKey('owned_ocr', profile.base, profile.uid),
                    JSON.stringify(ocrData));
            }

            var syncIncoming = incoming.sync && typeof incoming.sync === 'object' ? incoming.sync : null;
            if (!syncIncoming) {
                return;
            }
            var syncBase = mode !== 'replace' ? loadSyncedOwnedByProfile(profile.base, profile.uid) : null;
            var syncData = {
                characters4: {},
                characters5: {},
                weapons5: {}
            };
            ['characters4', 'characters5', 'weapons5'].forEach(function (key) {
                if (syncBase) {
                    Object.keys(syncBase[key] || {}).forEach(function (name) {
                        syncData[key][name] = syncBase[key][name];
                    });
                }
                var source = syncIncoming[key] || {};
                Object.keys(source).forEach(function (name) {
                    var rank = Math.floor(Number(source[name]));
                    if (isFinite(rank) && rank >= 0) {
                        syncData[key][name] = rank;
                    }
                });
            });
            localStorage.setItem(profileStorageKey('owned_sync', profile.base, profile.uid),
                JSON.stringify(syncData));
        });
    }

    /* ---------------- 收藏识图（游戏截图 OCR，仅原神） ---------------- */

    function legacyOcrKey(base) {
        return 'sg_owned_ocr_' + storageUser() + '_' + base;
    }

    function loadOcrOwnedByProfile(base, uid) {
        var key = profileStorageKey('owned_ocr', base, uid);
        var raw = safeParse(localStorage.getItem(key));
        if (!raw && !uid) {
            raw = safeParse(localStorage.getItem(legacyOcrKey(base)));
            if (raw) {
                localStorage.setItem(key, JSON.stringify(raw));
            }
        }
        raw = raw || {};
        return {
            characters4: raw.characters4 || {},
            characters5: raw.characters5 || {},
            weapons5: raw.weapons5 || {}
        };
    }

    function loadOcrOwnedFor(game) {
        var profile = activeProfileOf(game);
        return loadOcrOwnedByProfile(profile.base, profile.uid);
    }

    function loadOcrOwned() {
        return loadOcrOwnedFor(state.game);
    }

    function saveOcrOwnedFor(game, data) {
        var profile = activeProfileOf(game);
        localStorage.setItem(profileStorageKey('owned_ocr', profile.base, profile.uid),
            JSON.stringify(data));
    }

    function saveOcrOwned(data) {
        saveOcrOwnedFor(state.game, data);
    }

    /* ---------------- 收藏：米游社同步数据（命座 / 精炼，独立于手动补充） ---------------- */

    function legacySyncedKey(base) {
        return 'sg_owned_sync_' + storageUser() + '_' + base;
    }

    function loadSyncedOwnedByProfile(base, uid) {
        var key = profileStorageKey('owned_sync', base, uid);
        var raw = safeParse(localStorage.getItem(key));
        if (!raw && !uid) {
            raw = safeParse(localStorage.getItem(legacySyncedKey(base)));
            if (raw) {
                localStorage.setItem(key, JSON.stringify(raw));
            }
        }
        raw = raw || {};
        return {
            characters4: raw.characters4 || {},
            characters5: raw.characters5 || {},
            weapons5: raw.weapons5 || {}
        };
    }

    function loadSyncedOwned() {
        var profile = activeProfileOf(state.game);
        return loadSyncedOwnedByProfile(profile.base, profile.uid);
    }

    function saveSyncedOwned(data) {
        var profile = activeProfileOf(state.game);
        localStorage.setItem(profileStorageKey('owned_sync', profile.base, profile.uid),
            JSON.stringify(data));
    }

    var OCR_CN_DIGITS = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6 };

    function parseOcrDigit(value) {
        if (value === undefined || value === null) {
            return null;
        }
        var text = String(value).trim();
        if (/^\d+$/.test(text)) {
            return Number(text);
        }
        return OCR_CN_DIGITS[text] || null;
    }

    /** 从 OCR 文本里读命座 / 精炼等级；读不到时返回 null，交给用户确认 */
    function parseOcrRank(text, kind) {
        var compact = String(text || '').replace(/\s+/g, '');
        var patterns;
        var i;
        var value;
        if (kind === 'weapon') {
            patterns = [
                /精炼[^0-9一二三四五六]{0,8}([0-9一二三四五六])/,
                /([0-9一二三四五六])[阶级]?精炼/,
                /精炼[^0-9一二三四五六]{0,8}R([0-9一二三四五六])/
            ];
            for (i = 0; i < patterns.length; i += 1) {
                value = parseOcrDigit((compact.match(patterns[i]) || [])[1]);
                if (value !== null && value >= 1 && value <= 5) {
                    return value;
                }
            }
            return null;
        }
        patterns = [
            /命之座[^0-9一二三四五六]{0,8}([0-9一二三四五六])/,
            /命座[^0-9一二三四五六]{0,8}([0-9一二三四五六])/,
            /第([0-9一二三四五六])[层命]/,
            /([0-9])命/
        ];
        for (i = 0; i < patterns.length; i += 1) {
            value = parseOcrDigit((compact.match(patterns[i]) || [])[1]);
            if (value !== null && value >= 0 && value <= 6) {
                return value;
            }
        }
        /* 部分界面逐条标注激活状态：至少出现 3 条状态时才按「已激活」计数 */
        var activated = compact.match(/已激活/g) || [];
        var locked = compact.match(/未激活|未解锁/g) || [];
        if (activated.length + locked.length >= 3 && activated.length <= 6) {
            return activated.length;
        }
        return null;
    }

    /** 命之座名称 -> 角色：识图没读到角色名时，用右侧命座名反查（每个角色的 6 个命座名唯一） */
    function constellationCharacter(text, labelText) {
        var genshin = (window.SG_CONSTELLATIONS || {}).genshin || {};
        var labels = normalizeOcrLine(labelText);
        var page = normalizeOcrLine(text);
        if (!labels && !page) {
            return null;
        }
        var labelLines = String(labelText || '').split(/[\r\n]+/)
            .map(normalizeOcrLine).filter(Boolean);
        // 命座名是长句（如芙宁娜的「爱是难驯鸟…」）时，小字 OCR 常错两三个字，
        // 按整行相似度过一遍，避免只靠逐字容错漏掉这类角色
        function fuzzyLabelHit(nodeName) {
            for (var i = 0; i < labelLines.length; i += 1) {
                if (lineSimilarity(labelLines[i], nodeName) >= 0.65) {
                    return true;
                }
            }
            return false;
        }
        function matched(nodeName) {
            // 命座名里可能带引号 / 逗号（如芙宁娜的长句命座），比较前统一去掉标点
            var key = normalizeOcrLine(nodeName) || nodeName;
            if (labels && labels.indexOf(key) >= 0) {
                return true;
            }
            // 两字命座名（如「雷厉」「廉贞」）只在命座名列里做 1 个字的容错，
            // 不参与整页匹配，否则「心魔」「我界」这类词会在别处误命中
            if (labels) {
                for (var at = 0; at + key.length <= labels.length; at += 1) {
                    if (editDistance(labels.substr(at, key.length), key) <= 1) {
                        return true;
                    }
                }
            }
            if (key.length < 4) {
                return false;
            }
            if (fuzzyLabelHit(key)) {
                return true;
            }
            // 整页文字只认四字及以上的长命座名，避免「心魔」「我界」这类词在别处误命中
            return Boolean(page && page.indexOf(key) >= 0);
        }
        var counts = {};
        Object.keys(genshin).forEach(function (nodeName) {
            if (nodeName.indexOf('·') >= 0) {
                return;
            }
            if (matched(nodeName)) {
                var who = genshin[nodeName];
                counts[who] = (counts[who] || 0) + 1;
            }
        });
        var best = null;
        Object.keys(counts).forEach(function (who) {
            if (!best || counts[who] > counts[best]) {
                best = who;
            }
        });
        // 至少命中两个命座名才采信，避免把描述文字里的词当成命座
        return best && counts[best] >= 2 ? best : null;
    }

    function normalizeOcrLine(text) {
        return String(text || '').replace(/\s+/g, '')
            .replace(/[·•・\-–—_:：,，.。!！?？"'“”‘’「」『』()（）\[\]【】<>《》/\\|+*#%&@~^$]/g, '');
    }

    function editDistance(a, b) {
        var prev = [];
        var i;
        var j;
        for (j = 0; j <= b.length; j += 1) {
            prev[j] = j;
        }
        for (i = 1; i <= a.length; i += 1) {
            var curr = [i];
            for (j = 1; j <= b.length; j += 1) {
                curr[j] = Math.min(
                    prev[j] + 1,
                    curr[j - 1] + 1,
                    prev[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1)
                );
            }
            prev = curr;
        }
        return prev[b.length];
    }

    function lineSimilarity(a, b) {
        if (!a || !b) {
            return 0;
        }
        if (a === b) {
            return 1;
        }
        return 1 - editDistance(a, b) / Math.max(a.length, b.length);
    }

    /** 在 OCR 文本里找最可能的名称；单字名只认短行，避免误匹配 */
    function matchOcrName(text, names) {
        var source = String(text || '');
        if (!source.trim() || !names.length) {
            return null;
        }
        var compact = normalizeOcrLine(source);
        var lines = source.split(/[\r\n]+/).map(normalizeOcrLine).filter(Boolean);
        var best = null;
        names.forEach(function (name) {
            var key = normalizeOcrLine(name);
            if (!key) {
                return;
            }
            var score = 0;
            if (key.length === 1) {
                lines.forEach(function (line) {
                    if (line === key) {
                        score = 1;
                    } else if (line.indexOf(key) === 0 && line.length <= 4) {
                        score = Math.max(score, 0.9);
                    }
                });
            } else {
                var hits = 0;
                var from = 0;
                while (true) {
                    var at = compact.indexOf(key, from);
                    if (at < 0) {
                        break;
                    }
                    hits += 1;
                    from = at + key.length;
                }
                if (hits) {
                    score = 1 + Math.min(hits, 5) * 0.1;
                } else {
                    lines.forEach(function (line) {
                        if (Math.abs(line.length - key.length) <= 3) {
                            score = Math.max(score, lineSimilarity(line, key));
                        }
                    });
                }
            }
            if (score > (best ? best.score : 0.62)) {
                best = { name: name, score: score };
            }
        });
        return best;
    }

    function ocrRankOptions(section) {
        if (section === 'weapons5') {
            return [1, 2, 3, 4, 5].map(function (n) {
                return { value: n, label: 'R' + n + ' · 精炼 ' + n + ' 阶' };
            });
        }
        return [0, 1, 2, 3, 4, 5, 6].map(function (n) {
            return { value: n, label: n === 0 ? 'C0 · 暂无命座' : 'C' + n + ' · ' + n + ' 命' };
        });
    }

    function renderSelectOptions(selectEl, options, current) {
        selectEl.innerHTML = options.map(function (option) {
            return '<option value="' + esc(option.value) + '"'
                + (String(option.value) === String(current) ? ' selected' : '')
                + '>' + esc(option.label) + '</option>';
        }).join('');
    }

    /** 识图结果先做成候选，确认后才写入本机收藏记录 */
    function openCollectionOcrForm(text, constellation, characterName, weaponName, weaponRank,
                                   constellationText) {
        var g = gameConfig();
        var defs = collectionDefs(g);
        var lists = nameLists('genshin');
        var header = String(characterName || '').trim();
        var weaponHeader = String(weaponName || '').trim();
        // 左上角标题单独识别后再匹配；命中不够可信时仍回退到整页文本
        function headerMatch(names) {
            var match = header ? matchOcrName(header, names) : null;
            return match && match.score >= 0.8 ? match : null;
        }
        var hasConstellation = constellation !== null && constellation !== undefined
            && isFinite(Number(constellation));
        // 右侧命座名与角色一一对应：识别到命座后优先用它反查（例如「雷厉 / 苛捐 / 登楼 …」→ 刻晴）
        var constellationChar = hasConstellation
            ? constellationCharacter(text, constellationText) : null;
        var headerHit = headerMatch(lists.characters);
        var charMatch;
        if (headerHit && headerHit.score >= 1) {
            // 标题完整命中（不是相似度凑出来的）时最可信
            charMatch = headerHit;
        } else if (constellationChar) {
            // 标题读错或读不到时，以 6 个命座名为准
            charMatch = { name: constellationChar, score: 1 };
        } else {
            charMatch = headerHit || matchOcrName(text, lists.characters);
        }
        var weaponMatch = headerMatch(lists.weapons) || matchOcrName(text, lists.weapons);
        var hasWeapon = !hasConstellation && weaponHeader
            && lists.weapons.indexOf(weaponHeader) >= 0;
        var kind = 'character';
        var best = null;
        if (hasConstellation) {
            // 命之座界面必然是角色：标题识别不稳时也不能回退成武器（例如把「水元素 / 芙宁娜」错读成武器名）
            best = charMatch && charMatch.score >= 0.72 ? charMatch : null;
        } else if (hasWeapon) {
            // 武器详情页由后端单独识别，名称直接采用，不再和角色名单做模糊匹配
            kind = 'weapon';
            best = { name: weaponHeader, score: 1.1 };
        } else if (charMatch && (!weaponMatch || charMatch.score >= weaponMatch.score)) {
            best = charMatch;
        } else if (weaponMatch) {
            best = weaponMatch;
            kind = 'weapon';
        }
        if (best && best.score < 0.72) {
            best = null;
        }

        var section = best
            ? (kind === 'weapon'
                ? 'weapons5'
                : (isFourStarCharacter('genshin', best.name) ? 'characters4' : 'characters5'))
            : 'characters5';
        var name = best ? best.name : '';
        var scannedRank = parseOcrRank(text, kind);
        /* 武器详情页的精炼等级由后端单独读取 */
        if (kind === 'weapon' && weaponRank !== null && weaponRank !== undefined
            && isFinite(Number(weaponRank))) {
            scannedRank = Math.max(1, Math.min(5, Math.floor(Number(weaponRank))));
        }
        /* 命之座界面没有命座数字文字，用后端数出的点亮节点数兜底 */
        if (scannedRank === null && kind === 'character'
            && constellation !== null && constellation !== undefined
            && isFinite(Number(constellation))) {
            scannedRank = Math.max(0, Math.min(6, Math.floor(Number(constellation))));
        }
        var rank = scannedRank;
        var ocr = loadOcrOwned();
        if (rank === null && name && ocr[section] && ocr[section][name] != null) {
            rank = Number(ocr[section][name]);
        }
        if (rank === null) {
            rank = section === 'weapons5' ? 1 : 0;
        }
        var rankLabel = section === 'weapons5' ? '精炼等级' : '命座数';
        var hint = best
            ? '识别到「' + best.name + '」' + ((header || weaponHeader) ? '（左上角）' : '') + '，' + rankLabel
                + (scannedRank === null ? '未读到，请手动确认' : '为 ' + rank)
            : (header ? '左上角读到「' + header + '」但未匹配到收藏，请手动选择' : '没有识别到角色 / 武器名称，请手动选择');

        var categoryField = {
            key: 'category',
            label: '类别',
            type: 'select',
            full: true,
            options: defs.map(function (def) {
                return { value: def.key, label: def.title };
            }),
            default: section
        };
        var nameField = {
            key: 'name',
            label: '名称',
            type: 'name-picker',
            full: true,
            options: ownedNameOptions('genshin', section)
        };
        var rankField = {
            key: 'rank',
            label: rankLabel,
            type: 'select',
            full: true,
            options: ocrRankOptions(section)
        };

        return openForm('识图确认 · 原神收藏', [
            categoryField,
            nameField,
            rankField
        ], { category: section, name: name, rank: rank }, {
            hint: hint + '。核对后保存，同一名称会覆盖旧的识图记录。',
            submitText: '写入收藏',
            onMount: function (mask) {
                var categoryEl = $('select[name="category"]', mask);
                var nameEl = $('input[name="name"]', mask);
                var rankEl = $('select[name="rank"]', mask);
                var trigger = $('.name-picker-trigger[data-picker-key="name"]', mask);
                if (!categoryEl || !nameEl || !rankEl || !trigger) {
                    return;
                }
                var rankLabelEl = rankEl.parentNode ? $('span', rankEl.parentNode) : null;
                categoryEl.addEventListener('change', function () {
                    var next = categoryEl.value;
                    section = next;
                    nameField.options = ownedNameOptions('genshin', next);
                    nameEl.value = '';
                    updateNameTrigger(trigger, '');
                    rankField.options = ocrRankOptions(next);
                    renderSelectOptions(rankEl, rankField.options, next === 'weapons5' ? 1 : 0);
                    if (rankLabelEl) {
                        rankLabelEl.textContent = next === 'weapons5' ? '精炼等级' : '命座数';
                    }
                });
            },
            validate: function (values) {
                if (!String(values.name || '').trim()) {
                    return '请选择角色 / 武器';
                }
                var value = Math.floor(Number(values.rank));
                if (!isFinite(value)) {
                    return '请选择' + (values.category === 'weapons5' ? '精炼等级' : '命座数');
                }
                return null;
            }
        }).then(function (values) {
            if (!values) {
                return null;
            }
            var ocrData = loadOcrOwned();
            var sectionKey = values.category;
            var itemName = String(values.name || '').trim();
            var value = Math.floor(Number(values.rank));
            var max = sectionKey === 'weapons5' ? 5 : 6;
            var min = sectionKey === 'weapons5' ? 1 : 0;
            value = Math.max(min, Math.min(max, value));
            ['characters4', 'characters5', 'weapons5'].forEach(function (key) {
                if (key !== sectionKey && ocrData[key]) {
                    delete ocrData[key][itemName];
                }
            });
            ocrData[sectionKey][itemName] = value;
            saveOcrOwned(ocrData);
            toast('已记录 ' + itemName + ' · ' + (sectionKey === 'weapons5' ? 'R' + value : 'C' + value));
            loadCollection();
            return values;
        });
    }

    function openCollectionOcr() {
        if (state.game !== 'genshin') {
            toast('识图目前只支持原神', 'error');
            return null;
        }
        return openLiveCapture({
            title: '识图读取收藏',
            hint: '打开「角色 → 命之座」界面（会自动数右侧命座点亮个数），或武器详情（看精炼等级），再点「识别当前画面」。'
        }).then(function (file) {
            if (!file) {
                return null;
            }
            toast('正在识别截图…');
            return uploadRawImage(file, 'page');
        }).then(function (raw) {
            if (!raw) {
                return null;
            }
            return openCollectionOcrForm(raw.text || '', raw.constellation, raw.characterName,
                raw.weaponName, raw.weaponRank, raw.constellationText);
        });
    }

    function collectionDefs(g) {
        return [
            { key: 'characters5', title: '五星角色', kind: 'character', rarity: 5 },
            { key: 'weapons5', title: g.itemTypes[1] === '光锥' ? '五星光锥' : '五星武器',
                kind: 'weapon', rarity: 5 },
            { key: 'characters4', title: '四星角色', kind: 'character', rarity: 4 }
        ];
    }

    function collectionSectionOf(item, defs) {
        if (Number(item.rarity) === 5 && item.itemType !== '角色') {
            return 'weapons5';
        }
        if (item.itemType === '角色' && Number(item.rarity) === 4) {
            return 'characters4';
        }
        if (item.itemType === '角色' && Number(item.rarity) === 5) {
            return 'characters5';
        }
        return '';
    }

    function collectionCardHtml(game, sectionKey, kind, name, copies, manual, syncedRank,
                                 iconMap, rarity, ocrRank, gachaCount) {
        var icon = iconMap[name] || '';
        var scanned = ocrRank !== null && ocrRank !== undefined && isFinite(Number(ocrRank));
        var synced = syncedRank !== null && syncedRank !== undefined && isFinite(Number(syncedRank));
        var stock = Math.max(0, Number(copies) || 0);
        var pulled = Math.max(0, Number(gachaCount) || 0);
        var rank;
        var source;
        if (synced) {
            rank = kind === 'character'
                ? Math.min(6, Math.max(0, Math.floor(Number(syncedRank))))
                : Math.min(5, Math.max(1, Math.floor(Number(syncedRank))));
            source = '米游社同步';
        } else if (scanned) {
            rank = kind === 'character'
                ? Math.min(6, Math.max(0, Math.floor(Number(ocrRank))))
                : Math.min(5, Math.max(1, Math.floor(Number(ocrRank))));
            source = '识图确认';
        } else if (manual > 0) {
            rank = kind === 'character' ? Math.min(6, Math.max(0, stock - 1)) : Math.min(5, stock);
            source = '手动补充';
        } else if (stock > 0) {
            rank = kind === 'character' ? Math.min(6, stock - 1) : Math.min(5, stock);
            source = '抽卡 ' + stock + (kind === 'character' ? ' 份（补充）' : ' 把（补充）');
        } else {
            rank = kind === 'character' ? 0 : 1;
            source = '未拥有';
        }
        var badge = (kind === 'character' ? 'C' : 'R') + rank;
        var sub = source;
        if (pulled > 0 && (scanned || synced)) {
            sub += ' · 抽卡 ' + pulled + (kind === 'character' ? ' 份' : ' 把');
        }
        return '<div class="collection-card rarity-' + rarity + '">'
            + '<div class="collection-icon"><span>' + esc(name.charAt(0)) + '</span>'
            + (icon ? '<img src="' + esc(icon) + '" alt="" loading="lazy" onerror="this.remove()">' : '')
            + '</div>'
            + '<div class="collection-name" title="' + esc(name) + '">' + esc(name) + '</div>'
            + '<div class="collection-meta"><span class="collection-rank">' + badge + '</span>'
            + '<span>' + esc(sub) + '</span></div>'
            + (scanned
                ? '<button class="collection-ocr-chip" type="button" title="长按清除识图记录" data-section="'
                    + esc(sectionKey) + '" data-name="' + esc(name) + '">识图 ' + badge + '</button>'
                : '')
            + (synced
                ? '<button class="collection-sync-chip" type="button" title="长按清除米游社同步记录" data-section="'
                    + esc(sectionKey) + '" data-name="' + esc(name) + '">米游社 ' + badge + '</button>'
                : '')
            + (manual > 0
                ? '<button class="collection-manual-chip" type="button" title="长按清除手动补充" data-section="'
                    + esc(sectionKey) + '" data-name="' + esc(name) + '">手动 +' + manual + '</button>'
                : '')
            + '</div>';
    }

    function collectionSectionsHtml(game, items, owned, synced, g, ocr) {
        var defs = collectionDefs(g);
        var avatarMap = (window.SG_AVATARS || {})[game] || {};
        var weaponMap = (window.SG_WEAPON_ICONS || {})[game] || {};
        var sections = {};
        defs.forEach(function (def) {
            sections[def.key] = [];
        });

        items.forEach(function (item) {
            var key = collectionSectionOf(item, defs);
            if (!key) {
                return;
            }
            var name = String(item.itemName || '').trim();
            if (!name) {
                return;
            }
            sections[key].push({
                name: name,
                count: Number(item.count) || 0,
                manual: 0
            });
        });

        defs.forEach(function (def) {
            var manualMap = owned[def.key] || {};
            Object.keys(manualMap).forEach(function (name) {
                var copies = Math.floor(Number(manualMap[name]) || 0);
                if (copies <= 0) {
                    return;
                }
                var existing = sections[def.key].filter(function (entry) {
                    return entry.name === name;
                })[0];
                if (existing) {
                    existing.manual = copies;
                } else {
                    sections[def.key].push({ name: name, count: 0, manual: copies });
                }
            });
            var ocrMap = (ocr && ocr[def.key]) || {};
            Object.keys(ocrMap).forEach(function (name) {
                var rank = Math.floor(Number(ocrMap[name]));
                if (!isFinite(rank) || rank < 0) {
                    return;
                }
                var existing = sections[def.key].filter(function (entry) {
                    return entry.name === name;
                })[0];
                if (existing) {
                    existing.ocrRank = rank;
                } else {
                    sections[def.key].push({ name: name, count: 0, manual: 0, ocrRank: rank });
                }
            });
            var syncMap = (synced && synced[def.key]) || {};
            Object.keys(syncMap).forEach(function (name) {
                var rank = Math.floor(Number(syncMap[name]));
                if (!isFinite(rank) || rank < 0) {
                    return;
                }
                var existing = sections[def.key].filter(function (entry) {
                    return entry.name === name;
                })[0];
                if (existing) {
                    existing.syncRank = rank;
                } else {
                    sections[def.key].push({ name: name, count: 0, manual: 0, syncRank: rank });
                }
            });
            sections[def.key].sort(function (a, b) {
                var rankA = a.syncRank !== undefined ? a.syncRank
                    : (a.ocrRank !== undefined ? a.ocrRank : a.count + a.manual);
                var rankB = b.syncRank !== undefined ? b.syncRank
                    : (b.ocrRank !== undefined ? b.ocrRank : b.count + b.manual);
                if (rankA !== rankB) {
                    return rankB - rankA;
                }
                return a.name.localeCompare(b.name, 'zh-CN');
            });
        });

        return defs.map(function (def) {
            var iconMap = def.kind === 'character' ? avatarMap : weaponMap;
            var cards = sections[def.key].map(function (entry) {
                var copies = entry.count + entry.manual;
                return collectionCardHtml(game, def.key, def.kind, entry.name, copies,
                    entry.manual, entry.syncRank, iconMap, def.rarity, entry.ocrRank, entry.count);
            }).join('');
            return '<section class="panel collection-panel">'
                + '<h3>' + esc(def.title) + '<span class="pool-tag">' + sections[def.key].length + '</span></h3>'
                + (cards
                    ? '<div class="collection-grid">' + cards + '</div>'
                    : emptyHtml('还没有' + def.title))
                + '</section>';
        }).join('');
    }

    function openOwnedForm(initial) {
        var g = gameConfig();
        var defs = collectionDefs(g);
        var seed = initial || {};
        var seedCategory = seed.category;
        var hasSeedCategory = defs.some(function (def) {
            return def.key === seedCategory;
        });
        // 单独持有名称字段，类别切换时直接改它的候选名单
        var nameField = {
            key: 'name',
            label: '名称',
            type: 'name-picker',
            full: true,
            default: seed.name || '',
            options: ownedNameOptions(state.game, hasSeedCategory ? seedCategory : defs[0].key)
        };
        return openForm('补充已有 · ' + g.fullName, [
            {
                key: 'category',
                label: '类别',
                type: 'select',
                full: true,
                options: defs.map(function (def) {
                    return { value: def.key, label: def.title };
                }),
                default: hasSeedCategory ? seedCategory : defs[0].key
            },
            nameField,
            {
                key: 'copies',
                label: '额外数量',
                type: 'number',
                full: true,
                min: 1,
                max: 7,
                default: seed.copies || 1
            }
        ], null, {
            hint: seed.hint || '类别决定分栏；额外数量会叠加到抽卡记录统计，角色按命座展示（最高 C6），武器按精炼展示（最高 R5）。',
            submitText: '保存',
            onMount: function (mask) {
                var categoryEl = $('select[name="category"]', mask);
                var nameEl = $('input[name="name"]', mask);
                if (!categoryEl || !nameEl) {
                    return;
                }
                var trigger = $('.name-picker-trigger[data-picker-key="name"]', mask);
                categoryEl.addEventListener('change', function () {
                    nameField.options = ownedNameOptions(state.game, categoryEl.value);
                    nameEl.value = '';
                    if (trigger) {
                        updateNameTrigger(trigger, '');
                    }
                });
            },
            validate: function (values) {
                if (!String(values.name || '').trim()) {
                    return '请选择角色 / 物品';
                }
                var copies = Number(values.copies);
                if (!isFinite(copies) || copies < 1 || copies > 7) {
                    return '额外数量需在 1–7 之间';
                }
                return null;
            }
        }).then(function (values) {
            if (!values) {
                return null;
            }
            var owned = loadOwnedData();
            var name = String(values.name || '').trim();
            var copies = Math.floor(Number(values.copies) || 0);
            owned[values.category][name] = (Number(owned[values.category][name]) || 0) + copies;
            saveOwnedData(owned);
            toast('已补充 ' + name + ' ×' + copies);
            loadCollection();
            return null;
        });
    }

    /**
     * 从米游社同步命座（全部已拥有角色）与精炼（仅当前已装备的五星武器 / 光锥）。
     *
     * 原神返回 character/list（base + weapon），星铁由后端把 hkrpg/avatar/info 归一化成同一结构，
     * 所以这里按当前游戏取名单与四星判定即可。
     */
    function syncCollectionFromMihoyo(button) {
        if (!state.profileUid) {
            toast('请先在顶部切换到具体 UID 档案', 'error');
            return;
        }
        var game = state.game;
        var weaponLabel = game === 'starrail' ? '光锥' : '武器';
        var label = button.textContent;
        button.disabled = true;
        button.textContent = '同步中…';
        api('/api/mihoyo/characters').then(function (data) {
            var list = (data && (data.list || data.avatars)) || [];
            if (!list.length) {
                throw new Error('米游社没有返回角色数据');
            }
            var synced = loadSyncedOwned();
            var manual = loadOwnedData();
            var manualChanged = false;
            var weaponNames = nameLists(game).weapons;
            var characters = 0;
            var weapons = 0;
            list.forEach(function (item) {
                if (!item) {
                    return;
                }
                var info = item.base || item;
                var name = info.name;
                if (!name) {
                    return;
                }
                var rarity = Number(info.rarity) || 0;
                var four = rarity ? rarity === 4 : isFourStarCharacter(game, name);
                var section = four ? 'characters4' : 'characters5';
                var constellation = Number(info.actived_constellation_num);
                if (!isNaN(constellation)) {
                    synced[section][name] = Math.max(0, Math.min(6, constellation));
                    // 官方数据已覆盖同名手动记录，避免重复展示
                    if (manual[section] && manual[section][name] !== undefined) {
                        delete manual[section][name];
                        manualChanged = true;
                    }
                    characters++;
                }
                var weapon = item.weapon || info.weapon;
                if (weapon && weapon.name
                        && (Number(weapon.rarity) === 5 || weaponNames.indexOf(weapon.name) >= 0)) {
                    var affix = Number(weapon.affix_level);
                    if (!isNaN(affix)) {
                        synced.weapons5[weapon.name] = Math.max(1, Math.min(5, affix));
                        if (manual.weapons5[weapon.name] !== undefined) {
                            delete manual.weapons5[weapon.name];
                            manualChanged = true;
                        }
                        weapons++;
                    }
                }
            });
            if (manualChanged) {
                saveOwnedData(manual);
            }
            saveSyncedOwned(synced);
            toast('同步完成：角色 ' + characters + ' 名，已装备五星' + weaponLabel + ' ' + weapons + ' 把'
                + (weapons ? '' : '（未装备的' + weaponLabel + '米游社不返回精炼）'));
            loadCollection();
        }).catch(function (err) {
            toast(err.message || '从米游社同步失败', 'error');
            button.disabled = false;
            button.textContent = label;
        });
    }

    function loadCollection() {
        var el = $('#view-collection');
        var game = state.game;
        var g = gameConfig();
        el.innerHTML = '<div class="loading">加载中…</div>';
        return api('/api/wishes/collection').then(function (items) {
            var owned = loadOwnedData();
            var ocr = loadOcrOwned();
            var synced = loadSyncedOwned();
            el.innerHTML =
                '<div class="page-head">'
                + '<div><p class="eyebrow">Collection</p><h2>收藏图鉴</h2>'
                + '<p class="sub">五星角色 · 五星' + (g.itemTypes[1] === '光锥' ? '光锥' : '武器')
                + ' · 四星角色'
                + ' · 角色最高 C6，' + g.itemTypes[1] + '最高 R5'
                + (game === 'genshin' ? ' · 支持截图识图' : '') + '</p></div>'
                + '<div class="head-actions">'
                + (state.profileUid
                    ? '<button class="btn btn-outline" id="collection-sync-mihoyo" type="button">'
                    + '从米游社同步</button>'
                    : '')
                + '<button class="btn btn-primary" id="collection-enter" type="button">+ 录入图鉴</button>'
                + '</div></div>'
                + collectionSectionsHtml(game, items || [], owned, synced, g, ocr)
                + '<p class="foot-tip">手动补充、识图与米游社同步记录保存在本机浏览器，已随全量备份一起导出 / 导入；'
                + '长按「手动 +N」「识图 C/R」或「米游社 C/R」标签才会清除，抽卡记录会随导入自动更新。</p>';

            $('#collection-enter').addEventListener('click', function () {
                var actions = [];
                if (game === 'genshin') {
                    actions.push({ key: 'ocr', label: '识图读取', run: openCollectionOcr });
                }
                actions.push({ key: 'ai', label: 'AI 自然语言录入', primary: true, run: openAiInput });
                actions.push({ key: 'manual', label: '手动补充已有', run: openOwnedForm });
                guard(function () {
                    return openEntryMenu('录入收藏图鉴', '选择录入方式', actions);
                });
            });

            var syncButton = $('#collection-sync-mihoyo');
            if (syncButton) {
                syncButton.addEventListener('click', function () {
                    syncCollectionFromMihoyo(syncButton);
                });
            }

            function removeOwned(section, name) {
                if (!window.confirm('清除「' + name + '」的手动补充？')) {
                    return;
                }
                var data = loadOwnedData();
                if (data[section]) {
                    delete data[section][name];
                }
                saveOwnedData(data);
                toast('已清除 ' + name + ' 的手动补充');
                loadCollection();
            }

            function removeOcr(section, name) {
                if (!window.confirm('清除「' + name + '」的识图记录？')) {
                    return;
                }
                var data = loadOcrOwned();
                if (data[section]) {
                    delete data[section][name];
                }
                saveOcrOwned(data);
                toast('已清除 ' + name + ' 的识图记录');
                loadCollection();
            }

            function removeSynced(section, name) {
                if (!window.confirm('清除「' + name + '」的米游社同步记录？')) {
                    return;
                }
                var data = loadSyncedOwned();
                if (data[section]) {
                    delete data[section][name];
                }
                saveSyncedOwned(data);
                toast('已清除 ' + name + ' 的米游社同步记录');
                loadCollection();
            }

            function bindLongPress(selector, handler) {
                $$(selector, el).forEach(function (btn) {
                    var timer = null;
                    function cancel() {
                        if (timer) {
                            clearTimeout(timer);
                            timer = null;
                        }
                    }
                    btn.addEventListener('pointerdown', function () {
                        cancel();
                        timer = setTimeout(function () {
                            timer = null;
                            handler(btn.dataset.section, btn.dataset.name);
                        }, 650);
                    });
                    ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (name) {
                        btn.addEventListener(name, cancel);
                    });
                });
            }

            bindLongPress('.collection-manual-chip', removeOwned);
            bindLongPress('.collection-ocr-chip', removeOcr);
            bindLongPress('.collection-sync-chip', removeSynced);
        }).catch(function (err) {
            el.innerHTML = errorHtml(err);
        });
    }


    /* ---------------- 云同步（电脑端 ↔ 小程序） ---------------- */

    function cloudServiceUrl() {
        var saved = localStorage.getItem(CLOUD_SERVICE_KEY);
        return (saved && saved.trim()) || CLOUD_DEFAULT_SERVICE;
    }

    function cloudCode() {
        var saved = localStorage.getItem(CLOUD_CODE_KEY) || '';
        return saved.toUpperCase().replace(/[^0-9A-Z]/g, '');
    }

    function prettySyncCode(code) {
        var text = String(code || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
        var groups = [];
        for (var i = 0; i < text.length; i += 4) {
            groups.push(text.substring(i, i + 4));
        }
        return groups.join('-');
    }

    function cloudMeta() {
        try {
            var raw = JSON.parse(localStorage.getItem(CLOUD_META_KEY) || '{}');
            return raw && typeof raw === 'object' ? raw : {};
        } catch (e) {
            return {};
        }
    }

    function cloudAutoEnabled() {
        return localStorage.getItem(CLOUD_AUTO_KEY) === '1';
    }

    function cloudStatusText() {
        if (!cloudCode()) {
            return '尚未绑定同步码：先点「生成同步码」，再到小程序「资源 · 云同步」里绑定同一串码。';
        }
        var meta = cloudMeta();
        if (!meta.lastSyncAt) {
            return '已绑定同步码，还没有同步过数据。';
        }
        return '上次同步：' + new Date(meta.lastSyncAt).toLocaleString();
    }

    function updateCloudStatus(text) {
        var el = $('#sync-status');
        if (el) {
            el.textContent = text;
        }
    }

    /** 导出当前账号的全量数据，并附加仅存在本机的收藏补充 */
    function fetchFullBackup(forceResourceNewest) {
        // 覆盖上传时由后端先标记 editedAt 再算校验值，避免校验值与内容不一致
        var path = '/api/backup/export-all' + (forceResourceNewest ? '?markNewest=true' : '');
        return fetch(withGame(path), {
            headers: state.token ? { Authorization: 'Bearer ' + state.token } : {}
        }).then(function (res) {
            if (res.status === 401) {
                logout(true);
                throw new Error('登录已失效，请重新登录');
            }
            if (!res.ok) {
                throw new Error('导出失败（' + res.status + '）');
            }
            return res.json();
        }).then(function (data) {
            data.owned = ownedSnapshot();
            return data;
        });
    }

    function createCloudCode() {
        var serviceUrl = $('#sync-service') ? $('#sync-service').value.trim() : cloudServiceUrl();
        if (!serviceUrl) {
            throw new Error('请填写云端服务地址');
        }
        return api('/api/cloud-sync/create', {
            method: 'POST',
            body: { serviceUrl: serviceUrl }
        }).then(function (data) {
            localStorage.setItem(CLOUD_SERVICE_KEY, serviceUrl);
            localStorage.setItem(CLOUD_CODE_KEY, data.code);
            localStorage.removeItem(CLOUD_META_KEY);
            toast('同步码已生成，请复制到小程序里绑定');
            switchView('settings');
            return data;
        });
    }

    function bindCloudCode() {
        var serviceInput = $('#sync-service');
        var codeInput = $('#sync-code');
        var serviceUrl = serviceInput ? serviceInput.value.trim() : cloudServiceUrl();
        var normalized = String(codeInput ? codeInput.value : '')
            .toUpperCase().replace(/[^0-9A-Z]/g, '');
        if (normalized.length < 20 || normalized.length > 64) {
            throw new Error('同步码应为 20–64 位字母数字');
        }
        return api('/api/cloud-sync/pull', {
            method: 'POST',
            body: { serviceUrl: serviceUrl, code: normalized }
        }).then(function () {
            localStorage.setItem(CLOUD_SERVICE_KEY, serviceUrl);
            localStorage.setItem(CLOUD_CODE_KEY, normalized);
            localStorage.removeItem(CLOUD_META_KEY);
            toast('已绑定同步码，点「立即同步」开始互通');
            switchView('settings');
            return null;
        });
    }

    /** 一次完整同步：拉取 → 合并导入 → 重新导出 → 加密上传 */
    function cloudSyncRound(serviceUrl, code, allowRetry) {
        return api('/api/cloud-sync/pull', {
            method: 'POST',
            body: { serviceUrl: serviceUrl, code: code }
        }).then(function (remote) {
            var pulled = Promise.resolve(null);
            if (remote && remote.payload) {
                pulled = api('/api/backup/import-all?mode=merge&skipChecksum=true', {
                    method: 'POST',
                    body: remote.payload
                }).then(function (result) {
                    restoreOwnedSnapshot(remote.payload.owned, 'merge');
                    return result;
                });
            }
            return pulled.then(function (result) {
                return fetchFullBackup().then(function (backup) {
                    return api('/api/cloud-sync/push', {
                        method: 'POST',
                        body: {
                            serviceUrl: serviceUrl,
                            code: code,
                            payload: backup,
                            prevUpdatedAt: (remote && remote.updatedAt) || 0
                        }
                    }).then(function (pushed) {
                        var meta = { lastSyncAt: Date.now(), updatedAt: pushed.updatedAt || 0 };
                        localStorage.setItem(CLOUD_META_KEY, JSON.stringify(meta));
                        return { imported: result, updatedAt: meta.updatedAt };
                    });
                });
            });
        }).catch(function (err) {
            // 另一台设备刚推过：重新拉取合并后再推一次
            if (err && err.code === 409 && allowRetry) {
                return cloudSyncRound(serviceUrl, code, false);
            }
            throw err;
        });
    }

    /** 只上传：先读一次云端更新时间做并发校验，再用本机数据覆盖云端。 */
    function runCloudPush(serviceUrl, code) {
        function attempt(allowRetry) {
            return api('/api/cloud-sync/pull', {
                method: 'POST',
                body: { serviceUrl: serviceUrl, code: code }
            }).then(function (remote) {
                return fetchFullBackup(true).then(function (backup) {
                    return api('/api/cloud-sync/push', {
                        method: 'POST',
                        body: {
                            serviceUrl: serviceUrl,
                            code: code,
                            payload: backup,
                            prevUpdatedAt: (remote && remote.updatedAt) || 0
                        }
                    });
                });
            }).catch(function (err) {
                if (err && err.code === 409 && allowRetry) {
                    return attempt(false);
                }
                throw err;
            });
        }
        return attempt(true).then(function (pushed) {
            localStorage.setItem(CLOUD_META_KEY, JSON.stringify({
                lastSyncAt: Date.now(),
                updatedAt: (pushed && pushed.updatedAt) || 0
            }));
            return pushed;
        });
    }

    function runUploadCloud() {
        var code = cloudCode();
        if (!code) {
            toast('请先生成或绑定同步码', 'error');
            return Promise.resolve(null);
        }
        if (cloudSyncing) {
            return Promise.resolve(null);
        }
        cloudSyncing = true;
        updateCloudStatus('正在上传本地数据…');
        return runCloudPush(cloudServiceUrl(), code).then(function (pushed) {
            cloudSyncing = false;
            updateCloudStatus(cloudStatusText());
            toast('已用本地数据覆盖云端');
            switchView('settings');
            return pushed;
        }).catch(function (err) {
            cloudSyncing = false;
            var message = (err && err.message) || '上传失败';
            updateCloudStatus('上传失败：' + message);
            throw err;
        });
    }

    function runCloudSync(silent) {
        var code = cloudCode();
        if (!code) {
            if (!silent) {
                toast('请先生成或绑定同步码', 'error');
            }
            return Promise.resolve(null);
        }
        if (cloudSyncing) {
            return Promise.resolve(null);
        }
        cloudSyncing = true;
        updateCloudStatus('正在同步…');
        return cloudSyncRound(cloudServiceUrl(), code, true).then(function (result) {
            cloudSyncing = false;
            updateCloudStatus(cloudStatusText());
            if (!silent) {
                var imported = result && result.imported;
                toast(imported
                    ? '同步完成：新增抽卡 ' + imported.wishes + ' 条'
                        + (imported.resourceUpdated ? '，资源已按较新一份合并' : '')
                    : '同步完成：本机数据已加密上传');
                switchView('settings');
            }
            return result;
        }).catch(function (err) {
            cloudSyncing = false;
            var message = (err && err.message) || '同步失败';
            updateCloudStatus('同步失败：' + message);
            if (silent) {
                return null;
            }
            throw err;
        });
    }

    function maybeAutoCloudSync() {
        if (!cloudAutoEnabled() || !cloudCode() || cloudSyncing) {
            return;
        }
        var meta = cloudMeta();
        if (meta.lastSyncAt && Date.now() - meta.lastSyncAt < 5 * 60 * 1000) {
            return;
        }
        runCloudSync(true);
    }

    function loadSettings() {
        var el = $('#view-settings');
        var name = (state.user && (state.user.nickname || state.user.username)) || '旅行者';
        var username = (state.user && state.user.username) || '';
        el.innerHTML =
            '<div class="page-head">'
            + '<div><p class="eyebrow">Settings</p><h2>设置</h2>'
            + '<p class="sub">数据备份与导入导出 · 换设备、长期备份从这里开始</p></div>'
            + '</div>'

            + sectionHeadHtml('数据与备份', '全量备份与云端同步')
            + '<section class="panel">'
            + '<h3>全量备份 · 换设备</h3>'
            + '<p class="panel-desc">把原神与星穹铁道的全部抽卡记录、账号资源打包成一个 JSON 文件；'
            + '在新设备登录后导入即可恢复全部数据。</p>'
            + '<div class="panel-actions">'
            + '<button class="btn btn-primary" id="settings-export-all" type="button">导出全部数据</button>'
            + '<button class="btn btn-outline" id="settings-import-all" type="button">导入全部数据</button>'
            + '<input id="settings-all-file" type="file" accept=".json,application/json" hidden/>'
            + '</div>'
            + '</section>'

            + '<section class="panel">'
            + '<h3>档案数据同步<span class="pool-tag">默认档案 ↔ UID 档案</span></h3>'
            + '<p class="panel-desc">把默认档案里的旧数据合并或覆盖到指定 UID 档案，也可以把某个 UID 的数据写回默认档案。'
            + '抽卡记录、账号资源，以及本机保存的收藏补充、成就标记与角色面板目标会一起同步。</p>'
            + '<div class="profile-fields">'
            + '<label class="field"><span>来源档案</span>'
            + '<select id="profile-sync-source">' + profileSyncOptionsHtml() + '</select></label>'
            + '<label class="field"><span>目标档案</span>'
            + '<select id="profile-sync-target">' + profileSyncOptionsHtml() + '</select></label>'
            + '<label class="field"><span>同步方式</span>'
            + '<select id="profile-sync-mode">'
            + '<option value="merge">合并：保留目标已有记录，重复的跳过</option>'
            + '<option value="replace">覆盖：先清空目标档案的抽卡记录</option>'
            + '</select></label>'
            + '</div>'
            + '<div class="panel-actions">'
            + '<button class="btn btn-primary" id="profile-sync-run" type="button">开始同步</button>'
            + '</div>'
            + '<p class="panel-desc" id="profile-sync-status" style="margin:16px 0 0">'
            + '选择来源与目标后点「开始同步」。</p>'
            + '</section>'

            + '<section class="panel">'
            + '<h3>云同步 · 电脑端 ↔ 小程序<span class="pool-tag">端到端加密</span></h3>'
            + '<p class="panel-desc">抽卡记录与账号资源会先在本机加密再上传，云端只保存密文；'
            + '不会上传登录账号、昵称、设备信息或同步码本身。同步码只显示在本机与小程序里，请自行保管。</p>'
            + '<p class="panel-desc">「立即同步」＝先拉取云端并合并，再把合并结果上传（资源取修改时间较新的那份）；'
            + '想直接用本机数据覆盖云端时，点「上传本地覆盖云端」。</p>'
            + '<div class="profile-fields">'
            + '<label class="field"><span>云端服务地址</span>'
            + '<input id="sync-service" type="text" value="' + esc(cloudServiceUrl()) + '" '
            + 'placeholder="https://xxx.service.tcloudbase.com/syncStore"/></label>'
            + '<label class="field"><span>同步码</span>'
            + '<input id="sync-code" type="text" value="' + esc(prettySyncCode(cloudCode())) + '" '
            + 'placeholder="生成新同步码，或粘贴小程序里的同步码"/></label>'
            + '</div>'
            + '<div class="panel-actions">'
            + '<button class="btn btn-outline" id="sync-create" type="button">生成同步码</button>'
            + '<button class="btn btn-outline" id="sync-bind" type="button">保存并绑定</button>'
            + '<button class="btn btn-primary" id="sync-now" type="button">立即同步</button>'
            + '<button class="btn btn-outline" id="sync-push" type="button">上传本地覆盖云端</button>'
            + '<button class="btn btn-outline" id="sync-unbind" type="button">解绑本机</button>'
            + '<button class="btn btn-outline" id="sync-delete" type="button">删除云端密文</button>'
            + '</div>'
            + '<p class="panel-desc" id="sync-status" style="margin-top:12px">' + esc(cloudStatusText()) + '</p>'
            + '<label class="field" style="flex-direction:row;align-items:center;gap:8px">'
            + '<input id="sync-auto" type="checkbox" ' + (cloudAutoEnabled() ? 'checked' : '') + ' style="width:auto"/>'
            + '<span>打开设置页时自动同步（距上次超过 5 分钟才执行）</span></label>'
            + '</section>'

            + sectionHeadHtml('米游社账号', '实时便笺与每日签到')
            + '<section class="panel">'
            + '<h3>米游社绑定<span class="pool-tag" id="mihoyo-bound-tag">读取中</span></h3>'
            + '<p class="panel-desc">绑定米游社 Cookie 后可查看原粹树脂、每日委托、洞天宝钱与参量质变仪，'
            + '并支持程序运行期间每天自动签到。Cookie 只保存在本机并加密存储，不会上传云端，请勿分享给他人。'
            + '点「扫码登录」用米游社 App 扫码，确认后会自动填入 Cookie 并验证；也可以手动粘贴。' + '</p>'
            + '<div class="profile-fields">'
            + '<label class="field"><span>游戏 UID</span>'
            + '<input id="mihoyo-uid" type="text" inputmode="numeric" maxlength="10"'
            + ' placeholder="国服 UID，如 100000000"/></label>'
            + '<div class="field"><span>自动签到</span>'
            + '<div class="mihoyo-auto"><label class="filter-check">'
            + '<input type="checkbox" id="mihoyo-auto"/>程序运行时每天自动签到</label></div></div>'
            + '</div>'
            + '<label class="field"><span>米游社 Cookie</span>'
            + '<textarea id="mihoyo-cookie" placeholder="留空表示沿用已保存的 Cookie；请粘贴包含 ltuid 与 ltoken 的完整 Cookie"></textarea></label>'
            + '<div class="panel-actions">'
            + '<button class="btn btn-outline" id="mihoyo-qr-login" type="button">扫码登录</button>'
            + '<button class="btn btn-outline" id="mihoyo-verify" type="button">人机验证</button>'
            + '<button class="btn btn-primary" id="mihoyo-save" type="button">保存并验证</button>'
            + '<button class="btn btn-outline" id="mihoyo-checkin" type="button">立即签到</button>'
            + '<button class="btn btn-outline" id="mihoyo-unbind" type="button">解绑</button>'
            + '</div>'
            + '<p class="panel-desc" id="mihoyo-status" style="margin:16px 0 0">正在读取绑定状态…</p>'
            + '</section>'

            + sectionHeadHtml('游戏数据', '按游戏分别导出 / 导入 / 清空')
            + '<div class="panel-grid">'
            + gameDataPanelHtml('genshin')
            + gameDataPanelHtml('starrail')
            + '</div>'

            + sectionHeadHtml('账号与个性化', '图鉴数据源、用户名与账号安全')
            + '<section class="panel">'
            + '<h3>图鉴数据源<span class="pool-tag">在线刷新 · 本机缓存</span></h3>'
            + '<p class="panel-desc">头像默认使用内置静态数据；联网时优先由浏览器直接获取 '
            + 'Yatta（原神）与 StarRailRes（星穹铁道）的数据，失败再尝试本机服务，结果缓存在本机，'
            + '离线时继续使用内置或上次缓存。数据仅用于非商业个人记录。</p>'
            + '<div class="panel-actions">'
            + '<button class="btn btn-outline" id="catalog-refresh-genshin" type="button">刷新原神图鉴</button>'
            + '<button class="btn btn-outline" id="catalog-refresh-starrail" type="button">刷新星铁图鉴</button>'
            + '</div></section>'

            + '<section class="panel">'
            + '<h3>用户名</h3>'
            + '<p class="panel-desc">用户名只用于页面顶部显示，与登录账号、密码分开管理，修改后不影响登录。</p>'
            + '<div class="profile-fields">'
            + '<label class="field"><span>登录账号</span>'
            + '<input id="profile-username" type="text" value="' + esc(username) + '" readonly/></label>'
            + '<label class="field"><span>用户名</span>'
            + '<input id="profile-nickname" type="text" maxlength="32" value="' + esc(name) + '"/></label>'
            + '</div>'
            + '<div class="panel-actions">'
            + '<button class="btn btn-primary" id="profile-save" type="button">保存用户名</button>'
            + '</div>'
            + '</section>'

            + '<section class="panel">'
            + '<h3>账号安全</h3>'
            + '<p class="panel-desc">登录账号：' + esc(username) + '。修改密码需要输入当前密码；'
            + '恢复码用于忘记密码时找回账号，重新生成后旧恢复码立即失效。</p>'
            + '<div class="panel-actions">'
            + '<button class="btn btn-primary" id="password-change" type="button">修改登录密码</button>'
            + '<button class="btn btn-outline" id="recovery-create" type="button">生成恢复码</button>'
            + '</div>'
            + '</section>';

        bindSettings();
        bindProfileSync();
        bindMihoyoSettings();
        maybeAutoCloudSync();
    }

    /** 档案同步下拉：默认档案 + 当前游戏的所有 UID 档案，带上记录条数方便区分 */
    function profileSyncOptionsHtml() {
        var items = state.profiles || [];
        if (!items.length) {
            return '<option value="' + esc(state.game) + '">默认档案</option>';
        }
        return items.map(function (item) {
            var key = item.key || (item.uid ? state.game + '#' + item.uid : state.game);
            var label = item.label || (item.uid ? 'UID ' + item.uid : '默认档案');
            var meta = [];
            if (item.wishCount) {
                meta.push(item.wishCount + ' 条记录');
            }
            if (item.hasResource) {
                meta.push('有资源');
            }
            return '<option value="' + esc(key) + '">' + esc(label)
                + (meta.length ? '（' + esc(meta.join(' · ')) + '）' : '') + '</option>';
        }).join('');
    }

    function bindProfileSync() {
        var run = $('#profile-sync-run');
        var sourceSel = $('#profile-sync-source');
        var targetSel = $('#profile-sync-target');
        var modeSel = $('#profile-sync-mode');
        var status = $('#profile-sync-status');
        if (!run || !sourceSel || !targetSel || !modeSel || !status) {
            return;
        }
        var currentKey = state.profileUid ? state.game + '#' + state.profileUid : state.game;
        sourceSel.value = state.game;
        var others = $$('#profile-sync-target option').filter(function (option) {
            return option.value !== state.game;
        });
        if (!others.length) {
            targetSel.value = state.game;
            run.disabled = true;
            status.textContent = '还没有 UID 档案：先在顶部 UID 下拉框「＋ 添加 UID 档案」，'
                + '再回来把默认档案的数据同步过去。';
            return;
        }
        targetSel.value = currentKey !== state.game ? currentKey : others[0].value;

        run.addEventListener('click', function () {
            var source = sourceSel.value;
            var target = targetSel.value;
            var mode = modeSel.value;
            if (source === target) {
                toast('来源和目标不能是同一个档案', 'error');
                return;
            }
            var sourceLabel = sourceSel.options[sourceSel.selectedIndex].textContent;
            var targetLabel = targetSel.options[targetSel.selectedIndex].textContent;
            var hint = mode === 'replace'
                ? '覆盖会先清空目标档案的抽卡记录，确定继续？'
                : '将把来源档案的数据合并进目标档案，确定继续？';
            if (!window.confirm(hint + '\n\n' + sourceLabel + ' → ' + targetLabel)) {
                return;
            }
            run.disabled = true;
            status.textContent = '正在同步…';
            api('/api/backup/profile-sync', {
                method: 'POST',
                body: { source: source, target: target, mode: mode }
            }).then(function (result) {
                copyLocalProfileData(source, target, mode);
                var parts = [];
                if (result && result.wishes) {
                    parts.push('新增抽卡 ' + result.wishes + ' 条');
                }
                if (result && result.skipped) {
                    parts.push('跳过重复 ' + result.skipped + ' 条');
                }
                if (result && result.resourceUpdated) {
                    parts.push('资源已写入');
                }
                status.textContent = '同步完成：' + (parts.length ? parts.join('，') : '没有需要新增的数据');
                toast('档案数据同步完成');
                return loadAllProfiles(false);
            }).catch(function (err) {
                status.textContent = '同步失败：' + (err.message || '请稍后重试');
                toast(err.message || '档案同步失败', 'error');
            }).then(function () {
                run.disabled = false;
            });
        });
    }

    /** 档案同步时一并搬运只存在本机的数据：收藏补充、识图记录、成就标记与角色面板目标 */
    function copyLocalProfileData(sourceKey, targetKey, mode) {
        if (!sourceKey || !targetKey || sourceKey === targetKey) {
            return;
        }
        var sourceProfile = profileOfKey(sourceKey);
        var snapshot = {};
        snapshot[targetKey] = ownedSnapshotFor(sourceProfile.base, sourceProfile.uid);
        restoreOwnedSnapshot(snapshot, mode);

        var user = storageUser();
        var sourceAchKey = 'sg_ach_manual_' + user + '_' + sourceKey;
        var sourceAch = safeParse(localStorage.getItem(sourceAchKey)) || {};
        var targetAchKey = 'sg_ach_manual_' + user + '_' + targetKey;
        var targetAch = mode === 'replace'
            ? {}
            : (safeParse(localStorage.getItem(targetAchKey)) || {});
        Object.keys(sourceAch).forEach(function (id) {
            if (mode === 'replace' || targetAch[id] === undefined) {
                targetAch[id] = sourceAch[id];
            }
        });
        if (Object.keys(targetAch).length) {
            localStorage.setItem(targetAchKey, JSON.stringify(targetAch));
        }

        var prefix = 'sg_panel_target_' + user + '_' + sourceKey + '_';
        var targetPrefix = 'sg_panel_target_' + user + '_' + targetKey + '_';
        var panelKeys = [];
        for (var i = 0; i < localStorage.length; i++) {
            var key = localStorage.key(i);
            if (key && key.indexOf(prefix) === 0) {
                panelKeys.push(key);
            }
        }
        panelKeys.forEach(function (key) {
            var avatarId = key.substring(prefix.length);
            var targetKeyName = targetPrefix + avatarId;
            if (mode !== 'replace' && localStorage.getItem(targetKeyName)) {
                return;
            }
            localStorage.setItem(targetKeyName, localStorage.getItem(key));
        });

        if (targetKey === profileGame()) {
            charPanelState.list = null;
            charPanelState.detail = null;
            charPanelState.avatarId = null;
        }
    }

    /* 扫码登录：二维码由本机服务向米游社申请，页面只负责展示与轮询 */
    function bindMihoyoSettings() {
        var save = $('#mihoyo-save');
        if (!save) {
            return;
        }

        var qrBtn = $('#mihoyo-qr-login');
        if (qrBtn) {
            qrBtn.addEventListener('click', openMihoyoQrLogin);
        }
        var verifyBtn = $('#mihoyo-verify');
        if (verifyBtn) {
            verifyBtn.addEventListener('click', function () {
                openMihoyoVerify(false);
            });
        }

        save.addEventListener('click', function () {
            var uid = ($('#mihoyo-uid').value || '').trim();
            var cookie = ($('#mihoyo-cookie').value || '').trim();
            var auto = $('#mihoyo-auto').checked;
            if (!uid) {
                toast('请填写游戏 UID', 'error');
                return;
            }
            if (!state.profileUid) {
                toast('请先在顶部添加或切换 UID 档案', 'error');
                return;
            }
            if (uid !== state.profileUid) {
                toast('UID 与当前档案不一致', 'error');
                return;
            }
            if (!cookie) {
                var boundTag = $('#mihoyo-bound-tag');
                if (!boundTag || boundTag.textContent !== '已绑定') {
                    toast('首次绑定请粘贴米游社 Cookie', 'error');
                    return;
                }
            }
            save.disabled = true;
            api('/api/mihoyo/binding', {
                method: 'POST',
                body: { uid: uid, cookie: cookie, autoCheckIn: auto }
            }).then(function (binding) {
                $('#mihoyo-cookie').value = '';
                fillMihoyoBinding(binding);
                toast('绑定成功，已能读取实时便笺');
            }).catch(function (err) {
                toast(err.message || '绑定失败', 'error');
                if (err && [5003, 1034, 10035, 10041].indexOf(err.code) >= 0) {
                    openMihoyoVerify();
                }
            }).then(function () {
                save.disabled = false;
            });
        });

        $('#mihoyo-checkin').addEventListener('click', function () {
            var button = $('#mihoyo-checkin');
            button.disabled = true;
            api('/api/mihoyo/check-in', { method: 'POST' })
                .then(function (data) {
                    toast((data && data.message) || '签到完成');
                    loadMihoyoBinding();
                })
                .catch(function (err) {
                    toast(err.message || '签到失败', 'error');
                })
                .then(function () {
                    button.disabled = false;
                });
        });

        $('#mihoyo-unbind').addEventListener('click', function () {
            if (!window.confirm('解绑后会删除本机保存的米游社 Cookie，确定继续？')) {
                return;
            }
            api('/api/mihoyo/binding', { method: 'DELETE' })
                .then(function () {
                    toast('已解绑米游社账号');
                    fillMihoyoBinding({ bound: false });
                })
                .catch(function (err) {
                    toast(err.message || '解绑失败', 'error');
                });
        });

        $('#mihoyo-auto').addEventListener('change', function () {
            var enabled = $('#mihoyo-auto').checked;
            api('/api/mihoyo/binding/auto?enabled=' + (enabled ? 'true' : 'false'),
                { method: 'POST' })
                .then(function (binding) {
                    fillMihoyoBinding(binding);
                    toast(enabled ? '已开启自动签到' : '已关闭自动签到');
                })
                .catch(function (err) {
                    toast(err.message || '设置失败', 'error');
                    loadMihoyoBinding();
                });
        });

        loadMihoyoBinding();
    }

    /** 启动器回传 Cookie（旧路径）：填入输入框并自动触发「保存并验证」 */
    function applyMihoyoLoginResult(message) {
        var cookie = message && message.cookie ? String(message.cookie) : '';
        if (!cookie) {
            toast((message && message.message) || '没有读取到米游社 Cookie，请重试', 'error');
            return;
        }
        applyMihoyoCookie(cookie);
    }

    function applyMihoyoCookie(cookie) {
        if (state.view !== 'settings') {
            switchView('settings');
        }
        var input = $('#mihoyo-cookie');
        if (!input) {
            toast('请在设置页完成米游社绑定', 'error');
            return;
        }
        input.value = cookie;
        var uidInput = $('#mihoyo-uid');
        if (uidInput && state.profileUid) {
            uidInput.value = state.profileUid;
        }
        toast('已获取登录 Cookie，正在验证…');
        var save = $('#mihoyo-save');
        if (save) {
            save.click();
        }
    }

    /** 米游社 App 扫码登录：展示二维码并轮询状态，确认后自动填入 v1 票据 */
    function openMihoyoQrLogin() {
        if (!state.profileUid) {
            toast('请先在顶部添加或切换 UID 档案', 'error');
            return;
        }
        var mask = document.createElement('div');
        mask.className = 'modal-mask';
        mask.innerHTML = '<div class="modal qr-modal">'
            + '<header><h3>米游社扫码登录</h3>'
            + '<button class="modal-close" type="button" aria-label="关闭">×</button></header>'
            + '<p class="modal-hint">打开米游社 App，用右上角「扫一扫」扫描下方二维码并确认登录；'
            + '确认后会自动填入可用于便笺与战绩的 Cookie。</p>'
            + '<div class="modal-body qr-body">'
            + '<div class="qr-box" id="mihoyo-qr-box">正在生成…</div>'
            + '<p class="qr-status" id="mihoyo-qr-status">正在向米游社申请二维码…</p>'
            + '</div>'
            + '<footer class="modal-foot">'
            + '<button type="button" class="btn btn-text modal-cancel">取消</button>'
            + '<button type="button" class="btn btn-outline" id="mihoyo-qr-refresh">刷新二维码</button>'
            + '</footer></div>';
        document.body.appendChild(mask);
        document.body.style.overflow = 'hidden';

        var box = $('#mihoyo-qr-box', mask);
        var statusEl = $('#mihoyo-qr-status', mask);
        var refreshBtn = $('#mihoyo-qr-refresh', mask);
        var timer = null;
        var ticket = null;
        var round = 0;
        var closed = false;

        function close() {
            closed = true;
            if (timer) {
                clearTimeout(timer);
                timer = null;
            }
            mask.remove();
            document.body.style.overflow = '';
        }

        function setStatus(text) {
            statusEl.textContent = text;
        }

        function drawQr(url) {
            box.innerHTML = '';
            try {
                var qr = window.qrcode(0, 'M');
                qr.addData(url);
                qr.make();
                box.innerHTML = qr.createSvgTag({
                    cellSize: 6, margin: 8, scalable: true, alt: '米游社登录二维码'
                });
            } catch (e) {
                box.textContent = '二维码生成失败，请点「刷新二维码」重试';
            }
        }

        function load() {
            round += 1;
            var current = round;
            if (timer) {
                clearTimeout(timer);
                timer = null;
            }
            ticket = null;
            box.textContent = '正在生成…';
            setStatus('正在向米游社申请二维码…');
            api('/api/mihoyo/qr-login').then(function (data) {
                if (closed || current !== round) {
                    return;
                }
                if (!data || !data.url || !data.ticket) {
                    throw new Error('米游社没有返回二维码');
                }
                ticket = data.ticket;
                drawQr(data.url);
                setStatus('等待扫码…');
                poll(current);
            }).catch(function (err) {
                if (closed || current !== round) {
                    return;
                }
                box.textContent = '生成失败';
                setStatus((err && err.message) || '生成二维码失败，请重试');
            });
        }

        function poll(current) {
            if (closed || current !== round || !ticket) {
                return;
            }
            timer = setTimeout(function () {
                timer = null;
                api('/api/mihoyo/qr-login/status?ticket=' + encodeURIComponent(ticket))
                    .then(function (data) {
                        if (closed || current !== round) {
                            return;
                        }
                        var status = (data && data.status) || '';
                        if (status === 'Confirmed') {
                            if (data && data.cookie) {
                                close();
                                applyMihoyoCookie(data.cookie);
                                return;
                            }
                            box.textContent = '已确认';
                            setStatus((data && data.message)
                                || '登录成功但没拿到可用 Cookie，请改用手动粘贴');
                            return;
                        }
                        if (status === 'Scanned') {
                            setStatus('已扫码，请在手机上确认登录');
                        } else if (status === 'Expired') {
                            setStatus((data && data.message) || '二维码已失效，请点「刷新二维码」');
                            return;
                        } else {
                            setStatus('等待扫码…');
                        }
                        poll(current);
                    })
                    .catch(function (err) {
                        if (closed || current !== round) {
                            return;
                        }
                        setStatus((err && err.message) || '查询扫码状态失败，请点「刷新二维码」重试');
                    });
            }, 2000);
        }

        $('.modal-close', mask).addEventListener('click', close);
        $('.modal-cancel', mask).addEventListener('click', close);
        refreshBtn.addEventListener('click', load);
        load();
    }

    /* 人机验证：米游社返回 5003 时，用极验组件完成滑动验证，再带 x-rpc-challenge 重试 */
    var geetestLoading = null;
    /** 验证失败自动重开一次，避免用户手动关了再点 */
    var mihoyoVerifyRetried = false;

    function loadGeetest() {
        if (window.initGeetest) {
            return Promise.resolve();
        }
        if (geetestLoading) {
            return geetestLoading;
        }
        geetestLoading = new Promise(function (resolve, reject) {
            var script = document.createElement('script');
            script.src = 'https://static.geetest.com/static/js/gt.0.5.2.js';
            script.onload = function () {
                if (window.initGeetest) {
                    resolve();
                } else {
                    geetestLoading = null;
                    reject(new Error('极验组件加载失败'));
                }
            };
            script.onerror = function () {
                geetestLoading = null;
                reject(new Error('无法加载极验组件，请检查网络后重试'));
            };
            document.head.appendChild(script);
        });
        return geetestLoading;
    }

    function openMihoyoVerify(auto) {
        // 不再要求必须选中 UID 档案：默认档案同样存有绑定，交给后端校验即可，
        // 否则点「人机验证」只会弹一句提示、验证弹窗根本不出现
        if (!auto) {
            mihoyoVerifyRetried = false;
        }
        var mask = document.createElement('div');
        mask.className = 'modal-mask';
        mask.innerHTML = '<div class="modal verify-modal">'
            + '<header><h3>米游社人机验证</h3>'
            + '<button class="modal-close" type="button" aria-label="关闭">×</button></header>'
            + '<p class="modal-hint">按提示完成滑动验证。通过后小助手会带着验证凭证重新读取便笺，'
            + '一段时间内无需重复验证。</p>'
            + '<div class="modal-body verify-body">'
            + '<div id="geetest-div" class="geetest-box">正在加载验证组件…</div>'
            + '<p class="qr-status" id="verify-status">正在向米游社申请验证…</p>'
            + '</div>'
            + '<footer class="modal-foot">'
            + '<button type="button" class="btn btn-text modal-cancel">取消</button>'
            + '</footer></div>';
        document.body.appendChild(mask);
        document.body.style.overflow = 'hidden';

        var box = $('#geetest-div', mask);
        var statusEl = $('#verify-status', mask);
        var closed = false;
        var challengeAt = 0;
        var originChallenge = '';

        function setStatus(text) {
            statusEl.textContent = text;
        }

        function close() {
            closed = true;
            mask.remove();
            document.body.style.overflow = '';
        }

        function retryNote() {
            var save = $('#mihoyo-save');
            if (save) {
                save.click();
            }
            if (state.view === 'resource') {
                switchView('resource');
            } else if (state.view !== 'settings') {
                switchView(state.view);
            }
        }

        function restartVerify(reason) {
            if (mihoyoVerifyRetried) {
                setStatus(reason + '，请关闭弹窗后重新验证');
                return false;
            }
            mihoyoVerifyRetried = true;
            close();
            toast(reason + '，已重新申请验证，请再滑一次');
            setTimeout(function () {
                openMihoyoVerify(true);
            }, 400);
            return true;
        }

        function submit(result) {
            // 极验 challenge 有时效，放太久再提交容易被判失效
            if (Date.now() - challengeAt > 90000) {
                restartVerify('验证已过期');
                return;
            }
            setStatus('验证通过，正在提交…');

            function post(challengeValue) {
                return api('/api/mihoyo/verification', {
                    method: 'POST',
                    body: {
                        challenge: challengeValue,
                        validate: result.geetest_validate,
                        seccode: result.geetest_seccode
                    }
                });
            }

            // 极验的 validate 只能用一次：一次失败就重新申请，不要拿同一个值再提交
            post(result.geetest_challenge || originChallenge || '').then(function () {
                mihoyoVerifyRetried = false;
                close();
                toast('人机验证完成，正在重新读取米游社数据');
                retryNote();
            }).catch(function (err) {
                var message = (err && err.message) || '';
                if (/(-1|10306|失效|过期)/.test(message) && restartVerify('验证未通过')) {
                    return;
                }
                setStatus('提交失败：' + (message || '请重试'));
            });
        }

        api('/api/mihoyo/verification').then(function (data) {
            if (closed) {
                return;
            }
            if (data && data.noNeed) {
                setStatus('米游社认为当前环境无需验证，正在重新读取数据…');
                toast('米游社当前无需人机验证，正在重新读取数据');
                retryNote();
                return;
            }
            if (!data || !data.gt || !data.challenge) {
                throw new Error('米游社没有返回验证参数（可稍后再试，或改用扫码登录）');
            }
            challengeAt = Date.now();
            originChallenge = data.challenge;
            setStatus('请完成滑动验证');
            return loadGeetest().then(function () {
                if (closed) {
                    return;
                }
                box.innerHTML = '';
                window.initGeetest({
                    protocol: 'https://',
                    gt: data.gt,
                    challenge: data.challenge,
                    new_captcha: true,
                    product: 'bind',
                    api_server: 'api.geetest.com',
                    width: '100%'
                }, function (captcha) {
                    captcha.onReady(function () {
                        captcha.verify();
                    });
                    captcha.onSuccess(function () {
                        submit(captcha.getValidate() || {});
                    });
                    captcha.onError(function () {
                        setStatus('验证组件出错，请关闭后重试');
                    });
                });
            });
        }).catch(function (err) {
            if (closed) {
                return;
            }
            var message = (err && err.message) || '申请验证失败，请稍后重试';
            // 还没绑定但输入框里有 Cookie：先保存凭证，保存失败会自动再打开本流程
            var input = $('#mihoyo-cookie');
            if (message.indexOf('还没有绑定') >= 0 && input && input.value.trim()) {
                close();
                toast('正在保存米游社凭证…');
                var save = $('#mihoyo-save');
                if (save) {
                    save.click();
                }
                return;
            }
            box.innerHTML = '<p class="empty">无法开始验证</p>'
                + '<button class="btn btn-outline btn-sm" type="button" data-verify-retry>重新申请验证</button>';
            var retryBtn = box.querySelector('[data-verify-retry]');
            if (retryBtn) {
                retryBtn.addEventListener('click', function () {
                    close();
                    openMihoyoVerify(false);
                });
            }
            setStatus(message);
        });

        $('.modal-close', mask).addEventListener('click', close);
        $('.modal-cancel', mask).addEventListener('click', close);
    }

    function loadMihoyoBinding() {
        var status = $('#mihoyo-status');
        if (!status) {
            return;
        }
        api('/api/mihoyo/binding').then(function (binding) {
            fillMihoyoBinding(binding);
        }).catch(function (err) {
            status.textContent = '读取绑定状态失败：' + (err.message || '请稍后重试');
        });
    }

    function fillMihoyoBinding(binding) {
        var tag = $('#mihoyo-bound-tag');
        var uid = $('#mihoyo-uid');
        var auto = $('#mihoyo-auto');
        var status = $('#mihoyo-status');
        if (!tag || !uid || !auto || !status) {
            return;
        }
        var bound = !!(binding && binding.bound);
        var profileUid = state.profileUid || '';
        tag.textContent = bound ? '已绑定' : '未绑定';
        auto.checked = bound && !!binding.autoCheckIn;
        if (!profileUid) {
            uid.value = bound ? (binding.uid || '') : '';
            uid.readOnly = true;
            auto.checked = false;
            status.textContent = bound
                ? '默认档案中的旧绑定：UID ' + binding.uid + '。建议切换到该 UID 档案后使用；保存与自动签到需要具体档案。'
                : '默认档案不绑定米游社。请先在顶部 UID 下拉框添加或切换到具体 UID 档案。';
            return;
        }
        uid.value = profileUid;
        uid.readOnly = true;
        if (!bound) {
            status.textContent = '当前档案 UID ' + profileUid
                + ' 尚未绑定。粘贴米游社 Cookie 后点「保存并验证」即可。';
            return;
        }
        var parts = ['UID ' + binding.uid];
        if (binding.account) {
            parts.push('账号 ' + binding.account);
        }
        parts.push(binding.checkedInToday ? '今日已签到' : '今日未签到');
        if (binding.lastCheckInMessage) {
            parts.push(binding.lastCheckInMessage);
        }
        if (binding.lastCheckInAt) {
            parts.push('最近 ' + binding.lastCheckInAt);
        }
        status.textContent = parts.join(' · ');
    }

    function bindSettings() {
        var el = $('#view-settings');
        var exportAllBtn = $('#settings-export-all');
        var importAllBtn = $('#settings-import-all');
        var allFile = $('#settings-all-file');
        if (!el || !exportAllBtn || !importAllBtn || !allFile) {
            return;
        }

        exportAllBtn.addEventListener('click', function () {
            guard(function () {
                return fetch(withGame('/api/backup/export-all'), {
                    headers: state.token ? { Authorization: 'Bearer ' + state.token } : {}
                }).then(function (res) {
                    if (res.status === 401) {
                        logout(true);
                        throw new Error('登录已失效，请重新登录');
                    }
                    if (!res.ok) {
                        throw new Error('导出失败（' + res.status + '）');
                    }
                    return res.json();
                }).then(function (data) {
                    data.owned = ownedSnapshot();
                    downloadJsonObject(data, '南空提瓦特小助手-全量备份.json');
                    toast('全部数据已导出（含收藏补充与识图）');
                    return data;
                });
            });
        });
        importAllBtn.addEventListener('click', function () {
            allFile.click();
        });
        allFile.addEventListener('change', onAllBackupFileSelected);

        var syncCreateBtn = $('#sync-create');
        if (syncCreateBtn) {
            syncCreateBtn.addEventListener('click', function () {
                guard(function () {
                    return createCloudCode();
                });
            });
        }
        var syncBindBtn = $('#sync-bind');
        if (syncBindBtn) {
            syncBindBtn.addEventListener('click', function () {
                guard(function () {
                    return bindCloudCode();
                });
            });
        }
        var syncNowBtn = $('#sync-now');
        if (syncNowBtn) {
            syncNowBtn.addEventListener('click', function () {
                guard(function () {
                    return runCloudSync(false);
                });
            });
        }
        var syncPushBtn = $('#sync-push');
        if (syncPushBtn) {
            syncPushBtn.addEventListener('click', function () {
                if (!cloudCode()) {
                    toast('请先生成或绑定同步码');
                    return;
                }
                if (!window.confirm('会用本机数据覆盖云端备份，其它设备下次同步会拉取这份数据。确定上传吗？')) {
                    return;
                }
                guard(function () {
                    return runUploadCloud();
                });
            });
        }
        var syncUnbindBtn = $('#sync-unbind');
        if (syncUnbindBtn) {
            syncUnbindBtn.addEventListener('click', function () {
                if (!cloudCode()) {
                    toast('本机还没有绑定同步码');
                    return;
                }
                if (!window.confirm('解绑只清除本机保存的同步码，云端密文仍保留，之后可用同一同步码重新绑定。确定解绑吗？')) {
                    return;
                }
                localStorage.removeItem(CLOUD_CODE_KEY);
                localStorage.removeItem(CLOUD_META_KEY);
                toast('已解绑本机云同步');
                switchView('settings');
            });
        }
        var syncAutoBox = $('#sync-auto');
        if (syncAutoBox) {
            syncAutoBox.addEventListener('change', function () {
                if (syncAutoBox.checked) {
                    localStorage.setItem(CLOUD_AUTO_KEY, '1');
                    maybeAutoCloudSync();
                } else {
                    localStorage.removeItem(CLOUD_AUTO_KEY);
                }
            });
        }
        var syncDeleteBtn = $('#sync-delete');
        if (syncDeleteBtn) {
            syncDeleteBtn.addEventListener('click', function () {
                if (!cloudCode()) {
                    toast('本机还没有绑定同步码');
                    return;
                }
                if (!window.confirm('将删除云端的加密副本并解绑本机，其他设备需要重新生成同步码。确定删除吗？')) {
                    return;
                }
                guard(function () {
                    return api('/api/cloud-sync/delete', {
                        method: 'POST',
                        body: { serviceUrl: cloudServiceUrl(), code: cloudCode() }
                    }).then(function () {
                        localStorage.removeItem(CLOUD_CODE_KEY);
                        localStorage.removeItem(CLOUD_META_KEY);
                        toast('云端数据已删除');
                        switchView('settings');
                    });
                });
            });
        }

        ['genshin', 'starrail'].forEach(function (game) {
            var btn = $('#catalog-refresh-' + game);
            if (btn) {
                btn.addEventListener('click', function () {
                    guard(function () {
                        return refreshCatalog(game);
                    });
                });
            }
        });

        var profileSave = $('#profile-save');
        if (profileSave) {
            profileSave.addEventListener('click', function () {
                guard(saveProfile);
            });
        }
        var nicknameInput = $('#profile-nickname');
        if (nicknameInput) {
            nicknameInput.addEventListener('keydown', function (event) {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    guard(saveProfile);
                }
            });
        }

        var passwordChangeBtn = $('#password-change');
        if (passwordChangeBtn) {
            passwordChangeBtn.addEventListener('click', function () {
                openChangePassword();
            });
        }
        var recoveryCreateBtn = $('#recovery-create');
        if (recoveryCreateBtn) {
            recoveryCreateBtn.addEventListener('click', function () {
                openRecoveryCodeCreate();
            });
        }

        el.addEventListener('click', function (event) {
            var btn = event.target.closest('[data-sg]');
            if (!btn) {
                return;
            }
            var game = btn.dataset.game;
            var action = btn.dataset.sg;
            if (action === 'uigf-export') {
                guard(function () {
                    return downloadFile('/api/wishes/export-uigf',
                        '南空提瓦特小助手-' + game + (game === 'starrail' ? '-srgf.json' : '-uigf.json'),
                        (game === 'starrail' ? 'SRGF' : 'UIGF') + ' 已导出', game);
                });
            } else if (action === 'uigf-import') {
                var input = document.getElementById('sg-uigf-file-' + game);
                if (input) {
                    input.click();
                }
            }
        });

        el.addEventListener('change', function (event) {
            var input = event.target;
            if (!input.classList || !input.classList.contains('sg-file')) {
                return;
            }
            if (input.dataset.sgFile === 'uigf') {
                onUigfFileSelected(event, input.dataset.game);
            }
        });
    }

    /** 修改用户名（昵称）：登录账号与密码保持不变。 */
    function saveProfile() {
        var input = $('#profile-nickname');
        var nickname = input ? input.value.trim() : '';
        if (!nickname) {
            toast('用户名不能为空', 'error');
            return null;
        }
        if (nickname === ((state.user && state.user.nickname) || '')) {
            toast('用户名没有变化');
            return null;
        }
        return api('/api/auth/profile', { method: 'PUT', body: { nickname: nickname } })
            .then(function (user) {
                state.user = user;
                localStorage.setItem(USER_KEY, JSON.stringify(user));
                var label = $('#user-name');
                if (label) {
                    label.textContent = user.nickname || user.username;
                }
                toast('用户名已更新');
                switchView('settings');
                return user;
            });
    }

    /** 设置页：修改登录密码 */
    function openChangePassword() {
        return openForm('修改登录密码', [
            { key: 'currentPassword', label: '当前密码', type: 'password', required: true },
            { key: 'newPassword', label: '新密码', type: 'password', required: true, placeholder: '至少 6 位' },
            { key: 'confirmPassword', label: '确认新密码', type: 'password', required: true }
        ], {}, {
            hint: '修改后当前登录仍然有效；其他设备上的登录需要重新输入新密码。',
            submitText: '保存新密码'
        }).then(function (values) {
            if (!values) {
                return null;
            }
            var current = String(values.currentPassword || '');
            var next = String(values.newPassword || '');
            var confirm = String(values.confirmPassword || '');
            if (next.length < 6) {
                toast('密码至少 6 位', 'error');
                return null;
            }
            if (next !== confirm) {
                toast('两次输入的新密码不一致', 'error');
                return null;
            }
            return api('/api/auth/password', {
                method: 'PUT',
                body: { currentPassword: current, newPassword: next }
            }).then(function () {
                toast('登录密码已更新');
                return null;
            });
        }).catch(function (err) {
            toast(err.message || '修改失败', 'error');
            return null;
        });
    }

    /** 设置页：生成 / 重新生成恢复码 */
    function openRecoveryCodeCreate() {
        return openForm('生成恢复码', [
            { key: 'currentPassword', label: '当前密码', type: 'password', required: true }
        ], {}, {
            hint: '生成后旧恢复码立即失效，新恢复码只显示这一次，请抄写保存。',
            submitText: '生成'
        }).then(function (values) {
            if (!values) {
                return null;
            }
            return api('/api/auth/recovery-code', {
                method: 'POST',
                body: { currentPassword: String(values.currentPassword || '') }
            }).then(function (data) {
                return showRecoveryCode(data.code);
            });
        }).catch(function (err) {
            toast(err.message || '生成失败', 'error');
            return null;
        });
    }

    /* ---------------- 截图识别 ---------------- */

    var OCR_ENGINE_KEY = 'sg_ocr_engine';
    var OCR_MODE_KEY = 'sg_ocr_mode';
    var TESSERACT_SRC = 'https://cdn.jsdelivr.net/npm/tesseract.js@4.1.4/dist/tesseract.min.js';
    var tesseractLoading = null;

    var OCR_MODE_HINTS = {
        wishes: '上传游戏内抽卡记录截图，按文字与角色 / 武器头像识别候选记录；核对名称、星级与卡池后再导入。',
        history: '上传第三方助手「出金历史」截图：每行只认「N抽」次数与左侧头像，'
            + '卡池按顶部标签推断，时间默认当前且可逐条修改。'
    };

    /** 带图片上传的请求：不能设置 Content-Type，交给浏览器生成 boundary */
    function apiUpload(path, formData) {
        var headers = {};
        if (state.token) {
            headers.Authorization = 'Bearer ' + state.token;
        }
        return fetch(withGame(path), { method: 'POST', headers: headers, body: formData })
            .then(function (res) {
                return res.text().then(function (text) {
                    var payload = safeParse(text);
                    if (res.status === 401) {
                        logout(true);
                        throw new Error((payload && payload.message) || '登录已失效，请重新登录');
                    }
                    if (!res.ok) {
                        throw new Error((payload && payload.message) || ('请求失败（' + res.status + '）'));
                    }
                    if (payload && payload.code !== 0) {
                        throw new Error(payload.message || '请求失败');
                    }
                    return payload ? payload.data : null;
                });
            });
    }

    function engineOptions(status) {
        var list = [];
        list.push({
            key: 'tesseract',
            label: '本地 Tesseract',
            note: status.tesseractAvailable ? '已安装' : '未安装',
            enabled: status.tesseractAvailable,
            hint: status.tesseractAvailable ? '离线识别，数字识别较稳' : (status.tesseractHint || '本机未安装 tesseract')
        });
        list.push({
            key: 'browser',
            label: '浏览器 OCR',
            note: 'tesseract.js',
            enabled: true,
            hint: '首次需下载约 10-15MB 模型，速度较慢'
        });
        return list;
    }

    function loadTesseract() {
        if (window.Tesseract) {
            return Promise.resolve(window.Tesseract);
        }
        if (tesseractLoading) {
            return tesseractLoading;
        }
        tesseractLoading = new Promise(function (resolve, reject) {
            var script = document.createElement('script');
            script.src = TESSERACT_SRC;
            script.async = true;
            script.onload = function () {
                window.Tesseract ? resolve(window.Tesseract) : reject(new Error('OCR 脚本加载异常'));
            };
            script.onerror = function () {
                tesseractLoading = null;
                reject(new Error('无法加载浏览器 OCR（请检查网络或使用其它引擎）'));
            };
            document.head.appendChild(script);
        });
        return tesseractLoading;
    }

    /** 浏览器 OCR：只取文字与坐标，原生截图与出金历史各自解析 */
    function browserRecognize(file, onStatus) {
        return loadTesseract().then(function (Tesseract) {
            return Tesseract.recognize(file, 'chi_sim+eng', {
                logger: function (m) {
                    if (!onStatus) {
                        return;
                    }
                    if (m.status === 'recognizing text') {
                        onStatus('浏览器识别中 ' + Math.round((m.progress || 0) * 100) + '%');
                    } else if (m.status) {
                        onStatus('准备模型：' + m.status);
                    }
                }
            }).then(function (res) {
                var data = (res && res.data) || {};
                return { text: data.text || '', tsv: data.tsv || '' };
            });
        });
    }

    function runBrowserOcr(file, onStatus) {
        return browserRecognize(file, onStatus).then(function (data) {
            return api('/api/ocr/parse', {
                method: 'POST',
                body: { text: data.text || '', tsv: data.tsv || '' }
            });
        });
    }

    function ocrWarningsHtml(warnings) {
        if (!warnings || !warnings.length) {
            return '';
        }
        return '<div class="ocr-warn">' + warnings.map(function (item) {
            return '<p>· ' + esc(item) + '</p>';
        }).join('') + '</div>';
    }

    function ocrRawHtml(rawText) {
        if (!rawText) {
            return '';
        }
        return '<details class="ocr-raw"><summary>查看识别原文</summary>'
            + '<pre>' + esc(rawText) + '</pre></details>';
    }

    function localTimeValue(text) {
        if (!text) {
            return '';
        }
        return String(text).replace('T', ' ').slice(0, 16);
    }

    function openOcrDialog() {
        var g = gameConfig();
        if (!liveCaptureSupported()) {
            toast('截图识别需要在南空提瓦特小助手内运行，并保持原神窗口化或无边框模式', 'error');
            return Promise.resolve(false);
        }
        var selected = localStorage.getItem(OCR_ENGINE_KEY) || '';
        var mode = localStorage.getItem(OCR_MODE_KEY) === 'history' ? 'history' : 'wishes';
        var currentFile = null;

        return new Promise(function (resolve) {
            var mask = document.createElement('div');
            mask.className = 'modal-mask';
            mask.innerHTML = '<div class="modal modal-wide ocr-modal">'
                + '<header><h3>截图识别抽卡'
                + '<span class="pool-tag">' + esc(g.fullName) + '</span></h3>'
                + '<button class="modal-close" type="button" aria-label="关闭">×</button></header>'
                + '<div class="modal-body ocr-body">'
                + '<div class="ocr-modes" id="ocr-modes">'
                + '<button type="button" class="ocr-mode" data-mode="wishes">抽卡记录</button>'
                + '<button type="button" class="ocr-mode" data-mode="history">出金历史</button>'
                + '</div>'
                + '<p class="modal-hint" id="ocr-mode-hint">' + esc(OCR_MODE_HINTS[mode]) + '</p>'
                + '<div class="ocr-engines" id="ocr-engines"><span class="ocr-loading">正在检测可用引擎…</span></div>'
                + '<div class="live-capture-body ocr-live-body">'
                + '<img id="ocr-preview" class="live-capture-preview" alt="原神实时画面" hidden/>'
                + '<div id="ocr-live-placeholder" class="live-capture-placeholder">正在连接原神窗口…</div>'
                + '</div>'
                + '<div class="ocr-bar">'
                + '<span class="ocr-status" id="ocr-status">正在连接原神窗口…</span>'
                + '<button class="btn btn-outline btn-sm" id="ocr-live-retry" type="button" hidden>重连</button>'
                + '<button class="btn btn-primary btn-sm" id="ocr-run" type="button" disabled>开始识别</button>'
                + '</div>'
                + '<div id="ocr-result" class="ocr-result"></div>'
                + '</div>'
                + '<footer class="modal-foot"><button type="button" class="btn btn-text modal-cancel">关闭</button></footer>'
                + '</div>';

            document.body.appendChild(mask);
            document.body.style.overflow = 'hidden';

            function close(result) {
                clearLiveTimer();
                stopLiveCapture();
                mask.remove();
                document.body.style.overflow = '';
                resolve(result);
            }

            $('.modal-close', mask).addEventListener('click', function () {
                close(false);
            });
            $('.modal-cancel', mask).addEventListener('click', function () {
                close(false);
            });

            var enginesBox = $('#ocr-engines', mask);
            var modesBox = $('#ocr-modes', mask);
            var modeHint = $('#ocr-mode-hint', mask);
            var preview = $('#ocr-preview', mask);
            var placeholder = $('#ocr-live-placeholder', mask);
            var retryBtn = $('#ocr-live-retry', mask);
            var runBtn = $('#ocr-run', mask);
            var statusEl = $('#ocr-status', mask);
            var resultBox = $('#ocr-result', mask);
            var engines = [];
            var liveLatest = null;
            var liveTimer = null;

            function clearLiveTimer() {
                if (liveTimer) {
                    clearTimeout(liveTimer);
                    liveTimer = null;
                }
            }

            function stopLiveCapture() {
                liveCaptureSession = null;
                try {
                    window.chrome.webview.postMessage({ action: 'captureLiveStop' });
                } catch (e) {
                    // 启动器已关闭时忽略
                }
            }

            function updateRunState() {
                runBtn.disabled = !liveLatest || !selected;
            }

            function startLiveCapture() {
                liveLatest = null;
                currentFile = null;
                preview.hidden = true;
                preview.removeAttribute('src');
                placeholder.hidden = false;
                placeholder.textContent = '正在连接原神窗口…';
                retryBtn.hidden = true;
                setStatus('正在连接原神窗口…');
                updateRunState();
                clearLiveTimer();
                liveCaptureSession = {
                    onFrame: function (message) {
                        clearLiveTimer();
                        liveLatest = message.dataUrl;
                        preview.src = liveLatest;
                        preview.hidden = false;
                        placeholder.hidden = true;
                        retryBtn.hidden = true;
                        setStatus('实时画面 · 每秒刷新');
                        updateRunState();
                    },
                    onError: function (message) {
                        clearLiveTimer();
                        liveLatest = null;
                        currentFile = null;
                        preview.hidden = true;
                        preview.removeAttribute('src');
                        placeholder.hidden = false;
                        placeholder.textContent = message || '抓取失败';
                        retryBtn.hidden = false;
                        setStatus(message || '抓取失败', true);
                        updateRunState();
                    }
                };
                window.chrome.webview.postMessage({ action: 'captureLiveStart' });
                liveTimer = setTimeout(function () {
                    if (!liveLatest) {
                        stopLiveCapture();
                        placeholder.textContent =
                            '等待原神画面超时，请确认游戏已启动、未最小化，并切换为窗口化或无边框模式';
                        retryBtn.hidden = false;
                        setStatus('连接超时', true);
                        updateRunState();
                    }
                }, 20000);
            }

            function frameToFile(dataUrl) {
                return fetch(dataUrl).then(function (res) {
                    return res.blob();
                }).then(function (blob) {
                    var type = blob.type || 'image/jpeg';
                    var ext = /jpeg|jpg/.test(type) ? '.jpg' : '.png';
                    return new File([blob], 'genshin-live' + ext, { type: type });
                });
            }

            function setStatus(text, isError) {
                statusEl.textContent = text || '';
                statusEl.className = 'ocr-status' + (isError ? ' error' : '');
            }

            function renderModes() {
                $$('.ocr-mode', modesBox).forEach(function (btn) {
                    var active = btn.dataset.mode === mode;
                    btn.classList.toggle('active', active);
                    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
                });
                modeHint.textContent = OCR_MODE_HINTS[mode];
            }

            $$('.ocr-mode', modesBox).forEach(function (btn) {
                btn.addEventListener('click', function () {
                    if (btn.dataset.mode === mode) {
                        return;
                    }
                    mode = btn.dataset.mode;
                    localStorage.setItem(OCR_MODE_KEY, mode);
                    renderModes();
                    resultBox.innerHTML = '';
                    setStatus('');
                });
            });
            renderModes();

            function renderEngines() {
                enginesBox.innerHTML = engines.map(function (engine) {
                    var active = engine.key === selected;
                    return '<button type="button" class="ocr-engine'
                        + (active ? ' active' : '') + (engine.enabled ? '' : ' disabled')
                        + '" data-engine="' + engine.key + '"' + (engine.enabled ? '' : ' disabled')
                        + ' title="' + esc(engine.hint) + '">'
                        + '<strong>' + esc(engine.label) + '</strong>'
                        + '<span>' + esc(engine.note) + '</span>'
                        + '</button>';
                }).join('');
                $$('.ocr-engine', enginesBox).forEach(function (btn) {
                    btn.addEventListener('click', function () {
                        if (btn.disabled) {
                            return;
                        }
                        selected = btn.dataset.engine;
                        localStorage.setItem(OCR_ENGINE_KEY, selected);
                        renderEngines();
                        updateRunState();
                    });
                });
            }

            api('/api/ocr/engines').then(function (status) {
                engines = engineOptions(status || {});
                var enabled = engines.filter(function (item) {
                    return item.enabled;
                });
                if (!selected || !enabled.some(function (item) {
                    return item.key === selected;
                })) {
                    selected = enabled.length ? enabled[0].key : '';
                }
                renderEngines();
                updateRunState();
            }).catch(function (err) {
                enginesBox.innerHTML = '<span class="ocr-loading">引擎检测失败：' + esc(err.message) + '</span>';
            });

            startLiveCapture();
            retryBtn.addEventListener('click', startLiveCapture);

            function engineLabel(key) {
                var hit = engines.filter(function (item) {
                    return item.key === key;
                })[0];
                return hit ? hit.label : key;
            }

            function runEngine(engineKey, runMode) {
                var field = new FormData();
                field.append('file', currentFile);
                if (runMode === 'history') {
                    if (engineKey === 'browser') {
                        return browserRecognize(currentFile, setStatus).then(function (raw) {
                            return parseHistoryScreenshot(raw);
                        });
                    }
                    return apiUpload('/api/ocr/raw?engine=' + encodeURIComponent(engineKey), field)
                        .then(function (raw) {
                            return parseHistoryScreenshot(raw);
                        });
                }
                if (engineKey === 'browser') {
                    return runBrowserOcr(currentFile, setStatus);
                }
                return apiUpload('/api/ocr/wishes?engine=' + encodeURIComponent(engineKey), field);
            }

            function showResult(result, runMode) {
                if (!result) {
                    resultBox.innerHTML = ocrWarningsHtml(['没有返回识别结果']);
                    return;
                }
                setStatus('正在匹配头像…');
                var enhance = runMode === 'history' ? enhanceHistoryAvatars : enhanceOcrAvatars;
                var render = runMode === 'history' ? renderOcrHistory : renderOcrWishes;
                enhance(result, currentFile).then(function () {
                    setStatus('识别完成 · ' + engineLabel(selected));
                    render(result, resultBox, close);
                }).catch(function () {
                    render(result, resultBox, close);
                });
            }

            runBtn.addEventListener('click', function () {
                if (!liveLatest || !selected) {
                    return;
                }
                runBtn.disabled = true;
                resultBox.innerHTML = '';
                setStatus('正在读取当前画面…');
                frameToFile(liveLatest).then(function (file) {
                    currentFile = file;
                    runRecognition();
                }).catch(function (err) {
                    setStatus('画面读取失败：' + (err.message || ''), true);
                    runBtn.disabled = false;
                });
            });

            function runRecognition() {
                var runMode = mode;
                // 当前引擎优先，失败时按顺序自动降级到其它可用引擎
                var chain = [selected].concat(engines
                    .filter(function (item) {
                        return item.enabled && item.key !== selected;
                    })
                    .map(function (item) {
                        return item.key;
                    }));
                var index = 0;

                function attempt() {
                    var engineKey = chain[index];
                    setStatus('识别中（' + engineLabel(engineKey) + '）…');
                    runEngine(engineKey, runMode).then(function (result) {
                        setStatus('识别完成 · ' + engineLabel(engineKey));
                        runBtn.disabled = false;
                        if (engineKey !== selected) {
                            selected = engineKey;
                            localStorage.setItem(OCR_ENGINE_KEY, selected);
                            renderEngines();
                        }
                        showResult(result, runMode);
                    }).catch(function (err) {
                        index += 1;
                        if (index < chain.length) {
                            setStatus('「' + engineLabel(chain[index - 1]) + '」失败，切换到 '
                                + engineLabel(chain[index]) + '…');
                            attempt();
                            return;
                        }
                        setStatus(err.message || '识别失败', true);
                        runBtn.disabled = false;
                    });
                }

                attempt();
            }
        });
    }

    /* ---------------- 截图识别：头像 / 武器图标指纹匹配 ---------------- */

    var OCR_HASH_SIZE = 16;
    /* 汉明距离阈值与领先幅度：都满足才认为是可信匹配（256 位） */
    var OCR_MATCH_THRESHOLD = 62;
    var OCR_MATCH_MARGIN = 10;

    function loadOcrImage(file) {
        return new Promise(function (resolve, reject) {
            var url = URL.createObjectURL(file);
            var img = new Image();
            img.onload = function () {
                URL.revokeObjectURL(url);
                resolve(img);
            };
            img.onerror = function () {
                URL.revokeObjectURL(url);
                reject(new Error('图片读取失败'));
            };
            img.src = url;
        });
    }

    /** 把截图中的一块正方形区域缩成 16×16 灰度均值哈希（64 位十六进制） */
    function regionHash(img, sx, sy, side) {
        var canvas = document.createElement('canvas');
        canvas.width = OCR_HASH_SIZE;
        canvas.height = OCR_HASH_SIZE;
        var ctx = canvas.getContext('2d');
        // 取中心 72%，与指纹生成时对图标的裁切保持一致
        var inset = side * 0.14;
        var inner = Math.max(1, side - inset * 2);
        ctx.drawImage(img, sx + inset, sy + inset, inner, inner,
            0, 0, OCR_HASH_SIZE, OCR_HASH_SIZE);
        var pixels = ctx.getImageData(0, 0, OCR_HASH_SIZE, OCR_HASH_SIZE).data;
        var values = [];
        var sum = 0;
        for (var i = 0; i < pixels.length; i += 4) {
            var gray = pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114;
            values.push(gray);
            sum += gray;
        }
        var avg = sum / values.length;
        var bits = '';
        var hex = '';
        for (var j = 0; j < values.length; j++) {
            bits += values[j] >= avg ? '1' : '0';
            if (bits.length === 4) {
                hex += parseInt(bits, 2).toString(16);
                bits = '';
            }
        }
        return hex;
    }

    function hammingHex(a, b) {
        if (!a || !b || a.length !== b.length) {
            return 999;
        }
        var distance = 0;
        for (var i = 0; i < a.length; i++) {
            var diff = parseInt(a.charAt(i), 16) ^ parseInt(b.charAt(i), 16);
            distance += (diff & 1) + ((diff >> 1) & 1) + ((diff >> 2) & 1) + ((diff >> 3) & 1);
        }
        return distance;
    }

    /** 在全部角色 / 武器指纹里找最接近的一个，并记录与第二名的差距 */
    function matchOcrItem(hex) {
        var maps = window.SG_ITEM_HASHES || {};
        var gameMaps = maps[state.game] || {};
        var best = null;
        var second = null;
        ['character', 'weapon'].forEach(function (type) {
            var entries = gameMaps[type] || {};
            Object.keys(entries).forEach(function (name) {
                var distance = hammingHex(hex, entries[name]);
                if (distance >= 999) {
                    return;
                }
                var hit = { name: name, type: type, distance: distance };
                if (!best || distance < best.distance) {
                    second = best;
                    best = hit;
                } else if (!second || distance < second.distance) {
                    second = hit;
                }
            });
        });
        if (!best) {
            return null;
        }
        best.margin = second ? second.distance - best.distance : 256;
        return best;
    }

    /** 头像通常在文字名左侧，行高不同时按多个比例 / 偏移 / 间距尝试 */
    function candidateAvatarRects(box) {
        var h = Math.max(8, Number(box.h) || 0);
        var rects = [];
        [1.6, 2.0, 2.4, 2.8].forEach(function (ratio) {
            var side = h * ratio;
            [0.05, 0.3, 0.6, 0.9].forEach(function (yOffset) {
                [0.2, 0.5, 0.9].forEach(function (gapRatio) {
                    rects.push({
                        x: (Number(box.x) || 0) - side - h * gapRatio,
                        y: (Number(box.y) || 0) - h * yOffset,
                        side: side
                    });
                });
            });
        });
        return rects;
    }

    function matchCandidateAvatar(img, item) {
        if (!item || !Number(item.w) || !Number(item.h)) {
            return null;
        }
        var best = null;
        candidateAvatarRects(item).forEach(function (rect) {
            if (rect.x < 0 || rect.y < 0 || rect.x + rect.side > img.width
                || rect.y + rect.side > img.height) {
                return;
            }
            var hit = matchOcrItem(regionHash(img, rect.x, rect.y, rect.side));
            if (hit && (!best || hit.distance < best.distance)) {
                best = hit;
            }
        });
        return best;
    }

    /** 给候选补上用头像匹配到的名称；文字名称缺失或不在名单里时才自动填入 */
    function enhanceOcrAvatars(result, file) {
        var candidates = (result && result.candidates) || [];
        var maps = window.SG_ITEM_HASHES || {};
        if (!file || !candidates.length || !maps[state.game]) {
            return Promise.resolve(result);
        }
        var lists = nameLists(state.game);
        return loadOcrImage(file).then(function (img) {
            candidates.forEach(function (item) {
                var hit = matchCandidateAvatar(img, item);
                if (!hit) {
                    return;
                }
                var current = String(item.itemName || '').trim();
                var known = lists.characters.indexOf(current) >= 0 || lists.weapons.indexOf(current) >= 0;
                var confident = hit.distance <= OCR_MATCH_THRESHOLD && hit.margin >= OCR_MATCH_MARGIN;
                item.avatarMatch = {
                    name: hit.name,
                    type: hit.type,
                    distance: hit.distance,
                    confident: confident
                };
                if (confident && !known) {
                    item.itemName = hit.name;
                    item.autoName = true;
                }
            });
            return result;
        }).catch(function () {
            return result;
        });
    }

    /* ---------------- 出金历史（第三方助手截图）：只有「N抽」与头像 ---------------- */

    /* 顶部卡池标签 → 系统卡池值；同时出现多个标签时无法判断，默认角色池 */
    var HISTORY_POOL_TABS = {
        genshin: [
            { keys: ['千星', '集录', '混池'], pool: '集录祈愿' },
            { keys: ['武器'], pool: '武器活动' },
            { keys: ['常驻'], pool: '常驻' },
            { keys: ['角色'], pool: '角色活动' }
        ],
        starrail: [
            { keys: ['联动'], pool: '联动' },
            { keys: ['光锥'], pool: '光锥活动' },
            { keys: ['常驻'], pool: '常驻' },
            { keys: ['角色'], pool: '角色活动' }
        ]
    };

    /** tesseract TSV → 单词框（跳过表头与无效行） */
    function parseOcrTsv(tsv) {
        var words = [];
        if (!tsv) {
            return words;
        }
        var rows = String(tsv).split(/\r?\n/);
        for (var i = 1; i < rows.length; i++) {
            var cols = rows[i].split('\t');
            if (cols.length < 12) {
                continue;
            }
            var text = cols.slice(11).join('\t').trim();
            var conf = Number(cols[10]);
            if (!text || (isFinite(conf) && conf < 0)) {
                continue;
            }
            var x = Number(cols[6]);
            var y = Number(cols[7]);
            var w = Number(cols[8]);
            var h = Number(cols[9]);
            if (!isFinite(x) || !isFinite(y) || !w || !h) {
                continue;
            }
            words.push({ text: text, x: x, y: y, w: w, h: h, conf: conf });
        }
        return words;
    }

    /** 按垂直重叠把单词聚成行，便于按行判断「N抽 / 已垫 / 歪」 */
    function groupOcrLines(words) {
        var lines = [];
        words.slice().sort(function (a, b) {
            return a.y - b.y || a.x - b.x;
        }).forEach(function (word) {
            var target = null;
            lines.forEach(function (line) {
                if (target) {
                    return;
                }
                var overlap = Math.min(line.bottom, word.y + word.h) - Math.max(line.top, word.y);
                if (overlap > Math.min(line.height, word.h) * 0.5) {
                    target = line;
                }
            });
            if (!target) {
                lines.push({
                    top: word.y,
                    bottom: word.y + word.h,
                    height: word.h,
                    words: [word]
                });
                return;
            }
            target.words.push(word);
            target.top = Math.min(target.top, word.y);
            target.bottom = Math.max(target.bottom, word.y + word.h);
            target.height = Math.max(target.height, word.h);
        });
        lines.forEach(function (line) {
            line.words.sort(function (a, b) {
                return a.x - b.x;
            });
            line.text = line.words.map(function (word) {
                return word.text;
            }).join(' ');
            line.x = Math.min.apply(null, line.words.map(function (word) {
                return word.x;
            }));
            line.y = line.top;
            var right = Math.max.apply(null, line.words.map(function (word) {
                return word.x + word.w;
            }));
            line.w = right - line.x;
            line.h = line.bottom - line.top;
        });
        lines.sort(function (a, b) {
            return a.y - b.y || a.x - b.x;
        });
        return lines;
    }

    /* 出金历史：数字后缀可能被 OCR 认成近形字，统一按「N抽」处理 */
    var HISTORY_COUNT_RE = /(\d{1,3})\s*[抽拙柚捕探押折东拍拓拒拖抱%]/;

    function detectHistoryPool(lines, game) {
        var tabs = HISTORY_POOL_TABS[game] || [];
        var found = [];
        lines.filter(function (line) {
            return !HISTORY_COUNT_RE.test(line.text);
        }).slice(0, 4).forEach(function (line) {
            tabs.forEach(function (tab) {
                if (found.indexOf(tab.pool) >= 0) {
                    return;
                }
                if (tab.keys.some(function (key) {
                    return line.text.indexOf(key) >= 0;
                })) {
                    found.push(tab.pool);
                }
            });
        });
        if (found.length === 1) {
            return { pool: found[0], found: found, confirmed: true };
        }
        return { pool: gameConfig().charPool, found: found, confirmed: false };
    }

    /** 解析出金历史：每行「N抽」即一次五星，跳过「已垫N抽」 */
    function parseHistoryScreenshot(raw) {
        var g = gameConfig();
        var result = {
            engine: 'history',
            rawText: (raw && raw.text) || '',
            candidates: [],
            warnings: [],
            pendingPity: null
        };
        var lines = groupOcrLines(parseOcrTsv(raw && raw.tsv));
        if (!lines.length) {
            result.warnings.push('没有读取到文字坐标（TSV），可改用其它引擎重试');
            return result;
        }

        var detected = detectHistoryPool(lines, state.game);
        if (!detected.confirmed) {
            result.warnings.push(detected.found.length > 1
                ? '顶部同时出现多个卡池标签，无法判断当前卡池，已默认「' + poolLabel(g.charPool) + '」，请逐条核对'
                : '未识别到顶部卡池标签，已默认「' + poolLabel(g.charPool) + '」，请逐条核对');
        }

        var now = nowLocal();
        var seen = {};
        lines.forEach(function (line) {
            var compact = line.text.replace(/\s+/g, '');
            var match = compact.match(HISTORY_COUNT_RE);
            if (!match) {
                return;
            }
            var count = Number(match[1]);
            if (!count || count > 200) {
                return;
            }
            if (/已垫|垫了/.test(compact)) {
                result.pendingPity = count;
                return;
            }
            var key = Math.round(line.y / Math.max(4, line.h / 2)) + ':' + count;
            if (seen[key]) {
                return;
            }
            seen[key] = true;
            result.candidates.push({
                itemName: '',
                rarity: 5,
                pool: detected.pool,
                pityCount: count,
                wishTime: now,
                x: line.x,
                y: line.y,
                w: line.w,
                h: line.h,
                lostStamp: compact.indexOf('歪') >= 0,
                avatarMatch: null
            });
        });

        if (result.candidates.length) {
            result.warnings.push('截图不含时间，已默认当前时间；「歪」按红章或文字识别，可在每条记录中修改');
        } else {
            result.warnings.push('没有识别到「N抽」文本，请确认截图属于出金历史页面且文字清晰完整');
        }
        return result;
    }

    /** 出金历史里头像与「N抽」文字等高，且紧贴在文字左侧 */
    function historyAvatarRects(box) {
        var h = Math.max(8, Number(box.h) || 0);
        var rects = [];
        [1.4, 1.7, 2.0, 2.3, 2.6].forEach(function (ratio) {
            var side = h * ratio;
            [0, 0.15, -0.15].forEach(function (yOffset) {
                [0.05, 0.2, 0.35, 0.5, 0.7].forEach(function (gapRatio) {
                    rects.push({
                        x: (Number(box.x) || 0) - side - h * gapRatio,
                        y: (Number(box.y) || 0) + h / 2 - side / 2 + h * yOffset,
                        side: side
                    });
                });
            });
        });
        return rects;
    }

    function matchHistoryAvatar(img, item) {
        var best = null;
        historyAvatarRects(item).forEach(function (rect) {
            if (rect.x < 0 || rect.y < 0 || rect.x + rect.side > img.width
                || rect.y + rect.side > img.height) {
                return;
            }
            var hit = matchOcrItem(regionHash(img, rect.x, rect.y, rect.side));
            if (hit && (!best || hit.distance < best.distance)) {
                best = hit;
            }
        });
        return best;
    }

    /** 文字右侧的深红像素块（歪印章）；金色进度条 g 通道较高，不会命中 */
    function hasRedStamp(img, item) {
        var h = Math.max(8, Number(item.h) || 0);
        var startX = Math.round((Number(item.x) || 0) + (Number(item.w) || 0) + h * 0.4);
        var startY = Math.max(0, Math.round((Number(item.y) || 0) - h * 0.15));
        var endX = img.width;
        var endY = Math.min(img.height, Math.round((Number(item.y) || 0) + h * 1.15));
        var sw = endX - startX;
        var sh = endY - startY;
        if (sw < 12 || sh < 8) {
            return false;
        }
        var canvas = document.createElement('canvas');
        canvas.width = Math.min(300, sw);
        canvas.height = Math.max(1, Math.round(canvas.width * sh / sw));
        var ctx = canvas.getContext('2d');
        ctx.drawImage(img, startX, startY, sw, sh, 0, 0, canvas.width, canvas.height);
        var pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        var red = 0;
        var total = 0;
        for (var i = 0; i < pixels.length; i += 4) {
            total += 1;
            if (pixels[i] >= 150 && pixels[i + 1] <= 95 && pixels[i + 2] <= 95) {
                red += 1;
            }
        }
        return red >= Math.max(30, total * 0.012);
    }

    /** 按头像 / 歪章补全名称与 UP 状态；名称已知时用常驻名单推断是否歪 */
    function enhanceHistoryAvatars(result, file) {
        var candidates = (result && result.candidates) || [];
        var maps = window.SG_ITEM_HASHES || {};
        if (!file || !candidates.length || !maps[state.game]) {
            applyHistoryIsUp(result);
            return Promise.resolve(result);
        }
        return loadOcrImage(file).then(function (img) {
            candidates.forEach(function (item) {
                var hit = matchHistoryAvatar(img, item);
                if (hit) {
                    var confident = hit.distance <= OCR_MATCH_THRESHOLD && hit.margin >= OCR_MATCH_MARGIN;
                    item.avatarMatch = {
                        name: hit.name,
                        type: hit.type,
                        distance: hit.distance,
                        confident: confident
                    };
                    if (confident) {
                        item.itemName = hit.name;
                        item.autoName = true;
                    }
                }
                if (!item.lostStamp && hasRedStamp(img, item)) {
                    item.lostStamp = true;
                }
            });
            applyHistoryIsUp(result);
            return result;
        }).catch(function () {
            applyHistoryIsUp(result);
            return result;
        });
    }

    function applyHistoryIsUp(result) {
        (result.candidates || []).forEach(function (item) {
            if (item.pool === '常驻') {
                item.isUp = null;
                return;
            }
            if (item.lostStamp) {
                item.isUp = false;
                return;
            }
            var type = inferItemType(state.game, item.itemName);
            item.isUp = item.itemName
                ? inferIsUp(state.game, item.pool, item.itemName, type, item.time) : true;
        });
    }

    function ocrIsUpSelectHtml(item) {
        var lost = item.isUp === false;
        return '<select class="input" data-w="isUp">'
            + '<option value="1"' + (lost ? '' : ' selected') + '>未歪</option>'
            + '<option value="0"' + (lost ? ' selected' : '') + '>歪了</option>'
            + '</select>';
    }

    function ocrNameSelectHtml(item) {
        var current = String(item.itemName || '');
        return '<input type="hidden" data-w="itemName" value="' + esc(current) + '"/>'
            + '<button type="button" class="input ocr-name-trigger' + (current ? '' : ' empty') + '">'
            + '<span class="ocr-name-label">' + (current ? esc(current) : '请选择角色 / 物品') + '</span>'
            + '<i>▾</i></button>';
    }

    function updateOcrNameTrigger(btn, name) {
        btn.classList.toggle('empty', !name);
        var label = $('.ocr-name-label', btn);
        if (label) {
            label.textContent = name || '请选择角色 / 物品';
        }
    }

    /** 把 OCR 结果里每行的名称按钮接到头像网格弹窗 */
    function bindOcrNamePickers(box) {
        $$('.ocr-name-trigger', box).forEach(function (btn) {
            btn.addEventListener('click', function () {
                var row = btn.closest('.ocr-wish-row');
                var input = $('[data-w=itemName]', row);
                openNamePicker(input.value, function (name) {
                    input.value = name;
                    updateOcrNameTrigger(btn, name);
                    var icon = $('.ocr-item-icon', row);
                    if (icon) {
                        icon.outerHTML = ocrItemIconHtml(name);
                    }
                });
            });
        });
    }

    function ocrItemIconHtml(name) {
        var g = gameConfig();
        var lists = nameLists(state.game);
        var avatarMap = (window.SG_AVATARS || {})[state.game] || {};
        var weaponMap = (window.SG_WEAPON_ICONS || {})[state.game] || {};
        var isCharacter = lists.characters.indexOf(name) >= 0;
        var url = isCharacter ? avatarMap[name] : weaponMap[name];
        return '<div class="ocr-item-icon"><span>' + esc((name || '?').charAt(0)) + '</span>'
            + (url ? '<img src="' + esc(url) + '" alt="" loading="lazy" onerror="this.remove()"/>' : '')
            + '</div>';
    }

    function ocrMatchHtml(item) {
        if (!item.avatarMatch) {
            return '';
        }
        var percent = Math.max(0, Math.round((1 - item.avatarMatch.distance / 256) * 100));
        return '<div class="ocr-match' + (item.avatarMatch.confident ? '' : ' low') + '">'
            + '头像匹配：' + esc(item.avatarMatch.name) + ' · 相似 ' + percent + '%'
            + (item.autoName ? '（已自动填入）' : '')
            + (item.avatarMatch.confident ? '' : '（可信度低，仅供参照）')
            + '</div>';
    }

    function renderOcrWishes(result, box, close) {
        var g = gameConfig();
        var candidates = (result && result.candidates) || [];
        if (!candidates.length) {
            box.innerHTML = ocrWarningsHtml(result.warnings) + ocrRawHtml(result.rawText);
            return;
        }

        box.innerHTML = ocrWarningsHtml(result.warnings)
            + '<div class="ocr-wish-head">共识别 ' + candidates.length + ' 条四星及以上记录，勾选后导入</div>'
            + '<div class="ocr-wish-list">' + candidates.map(function (item, index) {
                var poolOptions = g.pools.map(function (pool) {
                    return '<option value="' + esc(pool) + '"'
                        + (item.pool === pool ? ' selected' : '') + '>' + esc(poolLabel(pool)) + '</option>';
                }).join('');
                return '<div class="ocr-wish-row" data-index="' + index + '">'
                    + '<input type="checkbox" class="ocr-wish-check" checked aria-label="导入该条"/>'
                    + ocrItemIconHtml(item.itemName)
                    + '<div class="ocr-wish-main">'
                    + '<div class="ocr-wish-fields">'
                    + ocrNameSelectHtml(item)
                    + '<select class="input" data-w="rarity">'
                    + '<option value="5"' + (item.rarity === 5 ? ' selected' : '') + '>五星</option>'
                    + '<option value="4"' + (item.rarity === 4 ? ' selected' : '') + '>四星</option>'
                    + '</select>'
                    + '<select class="input" data-w="pool">' + poolOptions + '</select>'
                    + '<input class="input" type="number" min="1" max="90" data-w="pityCount" value="'
                    + (item.pityCount === null || item.pityCount === undefined ? '' : item.pityCount)
                    + '" placeholder="第几抽"/>'
                    + '<input class="input" type="text" placeholder="YYYY-MM-DD HH:mm" maxlength="16"'
                    + ' data-datetime="1" data-w="wishTime" value="'
                    + esc(localTimeValue(item.wishTime)) + '"/>'
                    + '</div>'
                    + ocrMatchHtml(item)
                    + '</div>'
                    + '</div>';
            }).join('') + '</div>'
            + '<div class="ocr-foot"><button class="btn btn-primary btn-sm" id="ocr-import" type="button">'
            + '导入勾选记录</button></div>'
            + ocrRawHtml(result.rawText);

        bindOcrNamePickers(box);

        var importBtn = $('#ocr-import', box);
        importBtn.addEventListener('click', function () {
            guard(function () {
                var payload = [];
                $$('.ocr-wish-row', box).forEach(function (row) {
                    if (!$('.ocr-wish-check', row).checked) {
                        return;
                    }
                    var nameInput = $('[data-w=itemName]', row).value.trim();
                    var rarity = Number($('[data-w=rarity]', row).value);
                    var pool = $('[data-w=pool]', row).value;
                    var pityRaw = $('[data-w=pityCount]', row).value.trim();
                    var timeRaw = $('[data-w=wishTime]', row).value;
                    if (!nameInput) {
                        throw new Error('第 ' + (Number(row.dataset.index) + 1) + ' 条未选择角色 / 物品');
                    }
                    payload.push({
                        itemName: nameInput,
                        rarity: rarity,
                        pool: pool,
                        itemType: inferItemType(state.game, nameInput)
                            || (/武器|光锥/.test(pool) ? g.itemTypes[1] : g.itemTypes[0]),
                        pityCount: pityRaw === '' ? null : Number(pityRaw),
                        wishTime: timeRaw ? toApiTime(timeRaw) : null
                    });
                });
                if (!payload.length) {
                    throw new Error('请至少勾选一条记录');
                }
                return api('/api/wishes/import?format=json&mode=merge', {
                    method: 'POST',
                    body: payload
                }).then(function (res) {
                    toast('已导入 ' + res.imported + ' 条'
                        + (res.skipped ? '，跳过重复 ' + res.skipped + ' 条' : '')
                        + (res.filtered ? '，忽略 ' + res.filtered + ' 条' : ''));
                    close(true);
                    refreshWishList();
                });
            });
        });
    }

    function renderOcrHistory(result, box, close) {
        var g = gameConfig();
        var candidates = (result && result.candidates) || [];
        if (!candidates.length) {
            box.innerHTML = ocrWarningsHtml(result.warnings) + ocrRawHtml(result.rawText);
            return;
        }

        var head = '共识别 ' + candidates.length + ' 条五星记录';
        if (result.pendingPity) {
            head += ' · 截图显示当前已垫 ' + result.pendingPity + ' 抽';
        }
        head += '，时间默认当前，可逐条修改';

        box.innerHTML = ocrWarningsHtml(result.warnings)
            + '<div class="ocr-wish-head">' + head + '</div>'
            + '<div class="ocr-wish-list">' + candidates.map(function (item, index) {
                var poolOptions = g.pools.map(function (pool) {
                    return '<option value="' + esc(pool) + '"'
                        + (item.pool === pool ? ' selected' : '') + '>' + esc(poolLabel(pool)) + '</option>';
                }).join('');
                return '<div class="ocr-wish-row" data-index="' + index + '">'
                    + '<input type="checkbox" class="ocr-wish-check" checked aria-label="导入该条"/>'
                    + ocrItemIconHtml(item.itemName)
                    + '<div class="ocr-wish-main">'
                    + '<div class="ocr-wish-fields">'
                    + ocrNameSelectHtml(item)
                    + ocrIsUpSelectHtml(item)
                    + '<select class="input" data-w="pool">' + poolOptions + '</select>'
                    + '<input class="input" type="number" min="1" max="200" data-w="pityCount" value="'
                    + (item.pityCount === null || item.pityCount === undefined ? '' : item.pityCount)
                    + '" placeholder="第几抽"/>'
                    + '<input class="input" type="text" placeholder="YYYY-MM-DD HH:mm" maxlength="16"'
                    + ' data-datetime="1" data-w="wishTime" value="'
                    + esc(localTimeValue(item.wishTime)) + '"/>'
                    + '</div>'
                    + ocrMatchHtml(item)
                    + '</div>'
                    + '</div>';
            }).join('') + '</div>'
            + '<div class="ocr-foot"><button class="btn btn-primary btn-sm" id="ocr-import" type="button">'
            + '导入勾选记录</button></div>'
            + ocrRawHtml(result.rawText);

        bindOcrNamePickers(box);

        var importBtn = $('#ocr-import', box);
        importBtn.addEventListener('click', function () {
            guard(function () {
                var payload = [];
                $$('.ocr-wish-row', box).forEach(function (row) {
                    if (!$('.ocr-wish-check', row).checked) {
                        return;
                    }
                    var nameInput = $('[data-w=itemName]', row).value.trim();
                    var pool = $('[data-w=pool]', row).value;
                    var pityRaw = $('[data-w=pityCount]', row).value.trim();
                    var timeRaw = $('[data-w=wishTime]', row).value;
                    var isUpRaw = $('[data-w=isUp]', row).value;
                    if (!nameInput) {
                        throw new Error('第 ' + (Number(row.dataset.index) + 1) + ' 条未选择'
                            + g.itemTypes[0] + ' / ' + g.itemTypes[1]);
                    }
                    payload.push({
                        itemName: nameInput,
                        rarity: 5,
                        pool: pool,
                        itemType: inferItemType(state.game, nameInput)
                            || (/武器|光锥/.test(pool) ? g.itemTypes[1] : g.itemTypes[0]),
                        pityCount: pityRaw === '' ? null : Number(pityRaw),
                        wishTime: timeRaw ? toApiTime(timeRaw) : null,
                        isUp: pool === '常驻' ? null : isUpRaw === '1'
                    });
                });
                if (!payload.length) {
                    throw new Error('请至少勾选一条记录');
                }
                return api('/api/wishes/import?format=json&mode=merge', {
                    method: 'POST',
                    body: payload
                }).then(function (res) {
                    toast('已导入 ' + res.imported + ' 条'
                        + (res.skipped ? '，跳过重复 ' + res.skipped + ' 条' : '')
                        + (res.filtered ? '，忽略 ' + res.filtered + ' 条' : ''));
                    close(true);
                    refreshWishList();
                });
            });
        });
    }

    /* ---------------- 游戏切换 ---------------- */

    function applyGameUI() {
        var g = gameConfig();
        document.body.classList.toggle('game-starrail', state.game === 'starrail');
        $$('#game-switch .game-btn').forEach(function (btn) {
            var active = btn.dataset.game === state.game;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        var subtitle = $('#app-subtitle');
        if (subtitle) {
            subtitle.textContent = g.subtitle;
        }
        document.title = g.title;
    }

    function persistProfileUid() {
        localStorage.setItem(UID_KEY + state.game, state.profileUid || '');
        charPanelState.list = null;
        charPanelState.detail = null;
        charPanelState.avatarId = null;
    }

    function loadAllProfiles(reloadView) {
        var tasks = ['genshin', 'starrail'].map(function (game) {
            return api('/api/profiles', null, game).catch(function () {
                return null;
            });
        });
        return Promise.all(tasks).then(function (results) {
            var changed = false;
            if (results[0]) {
                state.profilesAll.genshin = results[0];
                changed = true;
            }
            if (results[1]) {
                state.profilesAll.starrail = results[1];
                changed = true;
            }
            state.profiles = state.profilesAll[state.game] || [];
            if (changed) {
                var exists = state.profiles.some(function (item) {
                    return (item.uid || '') === (state.profileUid || '');
                });
                if (!exists) {
                    state.profileUid = '';
                    persistProfileUid();
                }
            }
            renderProfileSelect();
            if (reloadView) {
                switchView(state.view);
            }
        });
    }

    function renderProfileSelect() {
        var select = $('#profile-select');
        if (!select) {
            return;
        }
        var current = state.profileUid || '';
        var html = '<option value="">默认档案</option>';
        (state.profiles || []).forEach(function (item) {
            if (!item.uid) {
                return;
            }
            var label = item.label || ('UID ' + item.uid);
            html += '<option value="' + esc(item.uid) + '">' + esc(label) + '</option>';
        });
        html += '<option value="__add__">＋ 添加 UID 档案</option>';
        select.innerHTML = html;
        select.value = current;
    }

    function onProfileSelectChange() {
        var select = $('#profile-select');
        if (!select) {
            return;
        }
        var value = select.value;
        if (value === '__add__') {
            select.value = state.profileUid || '';
            promptAddProfile();
            return;
        }
        if ((value || '') === (state.profileUid || '')) {
            return;
        }
        state.profileUid = value || '';
        persistProfileUid();
        toast(value ? '已切换到 UID ' + value : '已切换到默认档案');
        loadAllProfiles(true);
    }

    function promptAddProfile() {
        var uid = window.prompt('请输入 9–10 位游戏 UID');
        if (uid === null) {
            return;
        }
        uid = String(uid).trim();
        if (!/^\d{9,10}$/.test(uid)) {
            toast('UID 应为 9–10 位数字', 'error');
            return;
        }
        api('/api/profiles', { method: 'POST', body: { uid: uid } }, state.game)
            .then(function () {
                state.profileUid = uid;
                persistProfileUid();
                return loadAllProfiles(true);
            })
            .then(function () {
                toast('已添加并切换到 UID ' + uid);
                return offerDefaultProfileSync(uid);
            })
            .catch(function (err) {
                toast(err.message || '添加档案失败', 'error');
            });
    }

    /** 新建 UID 档案后询问是否把默认档案的数据带过来 */
    function offerDefaultProfileSync(uid) {
        var defaults = (state.profiles || []).filter(function (item) {
            return !item.uid;
        })[0];
        if (!defaults || (!defaults.wishCount && !defaults.hasResource)) {
            return Promise.resolve(null);
        }
        var targetKey = state.game + '#' + uid;
        if (!window.confirm('要把默认档案的 ' + (defaults.wishCount || 0)
            + ' 条抽卡记录与账号资源同步到这个 UID 吗？')) {
            return Promise.resolve(null);
        }
        return api('/api/backup/profile-sync', {
            method: 'POST',
            body: { source: state.game, target: targetKey, mode: 'merge' }
        }).then(function (result) {
            copyLocalProfileData(state.game, targetKey, 'merge');
            toast('已从默认档案同步 ' + ((result && result.wishes) || 0) + ' 条记录');
            return loadAllProfiles(true);
        }).catch(function (err) {
            toast('同步默认档案失败：' + (err.message || '请稍后重试'), 'error');
            return null;
        });
    }

    function setGame(game) {
        if (!GAMES[game] || state.game === game) {
            return;
        }
        state.game = game;
        localStorage.setItem(GAME_KEY, game);
        state.profileUid = localStorage.getItem(UID_KEY + game) || '';
        state.pages.wishes = 1;
        state.wishPool = '';
        applyGameUI();
        if (state.token && state.user) {
            loadAllProfiles(true);
        }
    }

    /* ---------------- 初始化 ---------------- */

    function bindShell() {
        $$('.nav-btn, .tab-btn').forEach(function (btn) {
            btn.addEventListener('click', function () {
                switchView(btn.dataset.view);
            });
        });

        $$('#game-switch .game-btn').forEach(function (btn) {
            btn.addEventListener('click', function () {
                setGame(btn.dataset.game);
            });
        });

        var profileSelect = $('#profile-select');
        if (profileSelect) {
            profileSelect.addEventListener('change', onProfileSelectChange);
        }

        $('#logout-btn').addEventListener('click', function () {
            logout(false);
            toast('已退出登录');
        });

        document.addEventListener('click', function (event) {
            var target = event.target;
            var retry = target && target.closest ? target.closest('[data-retry]') : null;
            if (retry) {
                switchView(state.view);
            }
        });
    }

    function init() {
        loadCatalogCache();
        applyGameUI();
        bindAuth();
        bindShell();
        bindLauncherMessages();

        if (!state.token) {
            return;
        }
        api('/api/auth/me').then(function (user) {
            state.user = user;
            localStorage.setItem(USER_KEY, JSON.stringify(user));
            enterApp();
        }).catch(function () {
            if (state.token) {
                logout(true);
            }
        });
    }

    /* 桌面启动器桥接：供内嵌 WebView2 的启动器调用导航与游戏切换 */
    window.SG_LAUNCHER = {
        nav: function (view) {
            if (!$('#app-view') || $('#app-view').hidden) {
                return false;
            }
            switchView(view);
            return true;
        },
        setGame: function (game) {
            setGame(game);
            return state.game;
        },
        current: function () {
            return {
                game: state.game,
                view: state.view,
                loggedIn: !!state.token && !!state.user
            };
        }
    };

    document.addEventListener('DOMContentLoaded', init);
})();
