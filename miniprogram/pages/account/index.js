var app = getApp();
var gameLib = require('../../utils/game');
var miyou = require('../../utils/miyoushe');

Page({
  data: {
    statusBarHeight: 20,
    game: 'genshin',
    g: gameLib.config('genshin'),
    bound: false,
    bindings: [],
    binding: null,
    note: null,
    noteLoading: false,
    checking: false,
    autoSign: true,
    qrVisible: false,
    qrLoading: false,
    qrImage: '',
    qrUrl: '',
    qrStatus: '',
    qrMessage: '',
    cookieMode: false,
    cookieText: '',
    uidInput: ''
  },

  onLoad: function () {
    var info = wx.getSystemInfoSync();
    this.setData({ statusBarHeight: info.statusBarHeight || 20 });
  },

  onShow: function () {
    this.load(app.globalData.game);
  },

  onHide: function () {
    this.stopPolling();
  },

  onUnload: function () {
    this.stopPolling();
  },

  onSwitchGame: function (event) {
    app.setGame(event.detail.game);
    this.stopPolling();
    this._autoSigned = false;
    this.load(event.detail.game);
  },

  /** 读取绑定列表与当前 UID，有绑定就刷新便笺 */
  load: function (game) {
    var binding = miyou.currentBinding(game);
    var bindings = miyou.listBindings(game).map(function (item) {
      return {
        uid: item.uid,
        accountMask: miyou.maskAccount(item.account),
        current: !!binding && item.uid === binding.uid,
        checkedInToday: item.lastCheckInDate === miyou.today()
      };
    });
    this.setData({
      game: game,
      g: gameLib.config(game),
      bound: !!binding,
      bindings: bindings,
      binding: binding ? this.bindingView(binding) : null,
      autoSign: binding ? binding.autoSign !== false : true,
      note: binding ? this.data.note : null
    });
    if (!binding) {
      this.setData({ note: null });
      return;
    }
    this.refreshNote(false);
    this.tryAutoSign(binding);
  },

  bindingView: function (binding) {
    return {
      uid: binding.uid,
      server: binding.server,
      accountMask: miyou.maskAccount(binding.account),
      checkedInToday: binding.lastCheckInDate === miyou.today(),
      lastCheckInDate: binding.lastCheckInDate || '',
      lastCheckInMessage: binding.lastCheckInMessage || ''
    };
  },

  /** 扫码登录：生成二维码并轮询扫码状态 */
  onQrLogin: function () {
    var that = this;
    if (!miyou.available()) {
      wx.showToast({ title: '未开通云开发，无法扫码登录', icon: 'none' });
      return;
    }
    if (this.data.qrLoading) {
      return;
    }
    this.setData({
      qrVisible: true,
      qrLoading: true,
      qrImage: '',
      qrUrl: '',
      qrStatus: '',
      qrMessage: '',
      cookieMode: false
    });
    miyou.qrCreate().then(function (result) {
      that.setData({
        qrLoading: false,
        qrImage: result.image || '',
        qrUrl: result.url || '',
        qrStatus: 'Created'
      });
      that.startPolling(result.ticket);
      if (!result.image) {
        wx.showToast({ title: '二维码图片生成失败，请改用手动 Cookie', icon: 'none' });
      }
    }, function (err) {
      that.setData({ qrLoading: false, qrVisible: false });
      wx.showModal({
        title: '扫码登录失败',
        content: (err && err.message) || '请确认已部署 miyoushe 云函数，并把超时调到 20 秒',
        showCancel: false
      });
    });
  },

  startPolling: function (ticket) {
    var that = this;
    this.stopPolling();
    this._pollAt = Date.now();
    this._pollTimer = setInterval(function () {
      if (Date.now() - that._pollAt > 120000) {
        that.stopPolling();
        that.setData({ qrStatus: 'Expired', qrMessage: '二维码已超时，请刷新' });
        return;
      }
      miyou.qrStatus(ticket).then(function (result) {
        if (result.status === 'Confirmed' && result.cookie) {
          that.stopPolling();
          that.setData({ qrVisible: false, qrStatus: 'Confirmed' });
          that.askBindUid(result.cookie);
          return;
        }
        that.setData({
          qrStatus: result.status || 'Created',
          qrMessage: result.message || ''
        });
        if (result.status === 'Expired') {
          that.stopPolling();
        }
      }, function () {
        // 轮询失败不打断，等下一次
      });
    }, 2000);
  },

  stopPolling: function () {
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
  },

  closeQr: function () {
    this.stopPolling();
    this.setData({ qrVisible: false });
  },

  /** 扫码确认后用弹窗输入要绑定的游戏 UID */
  askBindUid: function (cookie) {
    var that = this;
    wx.showModal({
      title: '绑定游戏 UID',
      editable: true,
      placeholderText: '9–10 位游戏 UID',
      success: function (res) {
        if (!res.confirm) {
          return;
        }
        that.doBind(String(res.content || '').trim(), cookie);
      }
    });
  },

  /* ---------------- 手动粘贴 Cookie ---------------- */

  toggleCookieMode: function () {
    var binding = this.data.binding;
    this.setData({
      cookieMode: !this.data.cookieMode,
      uidInput: this.data.uidInput || (binding ? binding.uid : '')
    });
  },

  onCookieInput: function (event) {
    this.setData({ cookieText: event.detail.value });
  },

  onUidInput: function (event) {
    this.setData({ uidInput: event.detail.value });
  },

  onCookieBind: function () {
    this.doBind(this.data.uidInput.trim(), this.data.cookieText.trim());
  },

  doBind: function (uid, cookie) {
    var that = this;
    if (!/^\d{9,10}$/.test(uid)) {
      wx.showToast({ title: 'UID 应为 9–10 位数字', icon: 'none' });
      return;
    }
    if (!cookie) {
      wx.showToast({ title: '请先粘贴米游社 Cookie', icon: 'none' });
      return;
    }
    wx.showLoading({ title: '正在验证…', mask: true });
    miyou.bind(this.data.game, uid, cookie).then(function () {
      wx.hideLoading();
      that.setData({ cookieMode: false, cookieText: '', uidInput: '' });
      wx.showToast({ title: '绑定成功', icon: 'success' });
      that.load(that.data.game);
    }, function (err) {
      wx.hideLoading();
      wx.showModal({
        title: '绑定失败',
        content: (err && err.message) || '请检查 Cookie 与 UID',
        showCancel: false
      });
    });
  },

  onSwitchUid: function (event) {
    var uid = event.currentTarget.dataset.uid;
    if (!uid) {
      return;
    }
    miyou.setCurrentUid(this.data.game, uid);
    this._autoSigned = false;
    this.setData({ note: null });
    this.load(this.data.game);
  },

  onUnbind: function () {
    var that = this;
    var binding = this.data.binding;
    if (!binding) {
      return;
    }
    wx.showModal({
      title: '解绑米游社',
      content: '确定解绑 UID ' + binding.uid + ' 吗？本机保存的 Cookie 会一起删除。',
      confirmColor: '#ff6b6b',
      success: function (res) {
        if (!res.confirm) {
          return;
        }
        miyou.removeBinding(that.data.game, binding.uid);
        that.setData({ note: null });
        that.load(that.data.game);
      }
    });
  },

  onAutoSignChange: function (event) {
    var binding = this.data.binding;
    if (!binding) {
      return;
    }
    var enabled = !!event.detail.value;
    miyou.patchBinding(this.data.game, binding.uid, { autoSign: enabled });
    this.setData({ autoSign: enabled });
  },

  /* ---------------- 便笺 / 签到 ---------------- */

  refreshNote: function (force) {
    var that = this;
    if (!this.data.bound || this.data.noteLoading) {
      return;
    }
    this.setData({ noteLoading: true });
    miyou.note(this.data.game, !!force).then(function (note) {
      that.setData({ noteLoading: false, note: note });
    }, function (err) {
      that.setData({ noteLoading: false });
      wx.showToast({ title: (err && err.message) || '便笺读取失败', icon: 'none' });
    });
  },

  onRefreshNote: function () {
    this.refreshNote(true);
  },

  onCheckIn: function () {
    var that = this;
    if (!this.data.bound || this.data.checking) {
      return;
    }
    this.setData({ checking: true });
    miyou.checkIn(this.data.game).then(function (result) {
      that.setData({ checking: false });
      wx.showToast({ title: (result && result.message) || '签到完成', icon: 'none' });
      that.load(that.data.game);
    }, function (err) {
      that.setData({ checking: false });
      wx.showModal({
        title: '签到失败',
        content: (err && err.message) || '请稍后重试',
        showCancel: false
      });
    });
  },

  /** 打开页面时自动签到：一天一次，失败只提示不阻塞 */
  tryAutoSign: function (binding) {
    if (this._autoSigned || !binding || binding.autoSign === false
      || binding.lastCheckInDate === miyou.today()) {
      return;
    }
    var that = this;
    this._autoSigned = true;
    miyou.checkIn(this.data.game).then(function (result) {
      that.load(that.data.game);
      wx.showToast({ title: (result && result.message) || '自动签到完成', icon: 'none' });
    }, function () {
      // 自动签到失败时静默，用户可手动点签到
    });
  },

  /* ---------------- 功能入口 ---------------- */

  goAchievements: function () {
    wx.navigateTo({ url: '/pages/achievements/index' });
  },

  goCharacters: function () {
    wx.navigateTo({ url: '/pages/characters/index' });
  },

  goMaterials: function () {
    wx.navigateTo({ url: '/pages/materials/index' });
  },

  goCollection: function () {
    wx.switchTab({ url: '/pages/collection/index' });
  },

  goOcr: function () {
    wx.navigateTo({ url: '/pages/ocr/index' });
  },

  noop: function () {
  }
});
