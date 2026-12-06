using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace SouthAirLauncher
{
    internal static class Program
    {
        private const string WindowTitle = "南空提瓦特小助手";

        [STAThread]
        private static void Main()
        {
            bool created;
            Mutex mutex = new Mutex(true, "NankongTeyvatLauncherSingleInstance", out created);
            if (!created)
            {
                IntPtr handle = FindWindow(null, WindowTitle);
                if (handle != IntPtr.Zero)
                {
                    ShowWindow(handle, 9);
                    SetForegroundWindow(handle);
                }
                return;
            }

            CleanupOldLauncher();
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new LauncherForm());
            GC.KeepAlive(mutex);
        }

        /** 启动时清理上次更新留下的旧文件：旧 exe、旧 jar 备份与下载临时文件 */
        private static void CleanupOldLauncher()
        {
            string dir = AppDomain.CurrentDomain.BaseDirectory;
            TryDelete(Application.ExecutablePath + ".old");
            TryDelete(Path.Combine(dir, "SouthAirLauncher.new.exe"));
            TryDelete(Path.Combine(dir, "南空提瓦特小助手.jar.bak"));
            TryDelete(Path.Combine(dir, "南空提瓦特小助手.jar.new"));
            try
            {
                foreach (string path in Directory.GetFiles(dir, "*.new"))
                {
                    TryDelete(path);
                }
            }
            catch
            {
                // 目录不可读时跳过，不影响启动
            }
        }

        private static void TryDelete(string path)
        {
            try
            {
                if (File.Exists(path))
                {
                    File.Delete(path);
                }
            }
            catch
            {
                // 仍被占用时留着，下次启动再清
            }
        }

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr FindWindow(string className, string windowName);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr handle);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr handle, int command);
    }

    /// <summary>侧边栏按钮：自绘圆角，支持选中 / 悬停 / 高亮三种状态。</summary>
    internal class SideButton : Control
    {
        public bool Active;
        public bool Accent;
        public string Glyph = "";
        public int GlyphWidth = 26;

        private bool hover;

        public SideButton()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint
                | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            Cursor = Cursors.Hand;
            Font = new Font("Microsoft YaHei UI", 9.5f);
            Height = 42;
        }

        protected override void OnMouseEnter(EventArgs e)
        {
            hover = true;
            Invalidate();
            base.OnMouseEnter(e);
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            hover = false;
            Invalidate();
            base.OnMouseLeave(e);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            float scale = g.DpiX / 96f;
            Rectangle rect = new Rectangle(1, 1, Width - 3, Height - 3);

            Color back = Color.Transparent;
            Color fore = Color.FromArgb(200, 204, 219);
            Color glyphColor = UiColors.Gold;

            if (Active)
            {
                back = UiColors.Gold;
                fore = Color.FromArgb(24, 22, 16);
                glyphColor = Color.FromArgb(96, 76, 34);
            }
            else if (Accent)
            {
                back = hover ? UiColors.Hover : UiColors.Card;
                fore = UiColors.Text;
            }
            else if (hover)
            {
                back = UiColors.Hover;
                fore = UiColors.Text;
            }

            if (back != Color.Transparent)
            {
                using (GraphicsPath path = RoundedRect(rect, (int)Math.Round(12 * scale)))
                {
                    if (Active)
                    {
                        using (LinearGradientBrush brush = new LinearGradientBrush(
                            rect, UiColors.GoldLight, UiColors.Gold, 90f))
                        {
                            g.FillPath(brush, path);
                        }
                    }
                    else
                    {
                        using (SolidBrush brush = new SolidBrush(back))
                        {
                            g.FillPath(brush, path);
                        }
                    }
                }
            }

            if (Active)
            {
                using (Pen pen = new Pen(Color.FromArgb(80, 255, 255, 255)))
                using (GraphicsPath path = RoundedRect(rect, (int)Math.Round(12 * scale)))
                {
                    g.DrawPath(pen, path);
                }
            }
            else if (hover)
            {
                using (Pen pen = new Pen(Color.FromArgb(46, 211, 188, 142)))
                using (GraphicsPath path = RoundedRect(rect, (int)Math.Round(12 * scale)))
                {
                    g.DrawPath(pen, path);
                }
            }

            if (!string.IsNullOrEmpty(Glyph))
            {
                using (Font glyphFont = new Font("Segoe UI Symbol", 12f, FontStyle.Regular))
                using (SolidBrush glyphBrush = new SolidBrush(glyphColor))
                {
                    g.DrawString(Glyph, glyphFont, glyphBrush,
                        15 * scale, (Height - 20 * scale) / 2f);
                }
            }

            Rectangle textRect = new Rectangle(
                (int)Math.Round((15 + GlyphWidth) * scale), 0,
                Width - (int)Math.Round((GlyphWidth + 26) * scale), Height);
            using (StringFormat format = new StringFormat())
            {
                format.LineAlignment = StringAlignment.Center;
                format.Alignment = StringAlignment.Near;
                format.Trimming = StringTrimming.EllipsisCharacter;
                using (SolidBrush brush = new SolidBrush(fore))
                {
                    g.DrawString(Text, Font, brush, textRect, format);
                }
            }
        }

        internal static GraphicsPath RoundedRect(Rectangle rect, int radius)
        {
            GraphicsPath path = new GraphicsPath();
            int d = radius * 2;
            path.AddArc(rect.X, rect.Y, d, d, 180, 90);
            path.AddArc(rect.Right - d, rect.Y, d, d, 270, 90);
            path.AddArc(rect.Right - d, rect.Bottom - d, d, d, 0, 90);
            path.AddArc(rect.X, rect.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }
    }

    /// <summary>侧边栏主操作卡：渐变底 + 金色描边，突出「启动原神」这个第一动作。</summary>
    internal class LaunchCard : Control
    {
        private bool hover;

        public LaunchCard()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint
                | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            Cursor = Cursors.Hand;
        }

        protected override void OnMouseEnter(EventArgs e)
        {
            hover = true;
            Invalidate();
            base.OnMouseEnter(e);
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            hover = false;
            Invalidate();
            base.OnMouseLeave(e);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
            float scale = g.DpiX / 96f;
            Rectangle rect = new Rectangle(0, 0, Width - 1, Height - 1);

            using (GraphicsPath path = SideButton.RoundedRect(rect, (int)Math.Round(14 * scale)))
            {
                using (LinearGradientBrush brush = new LinearGradientBrush(
                    rect,
                    hover ? Color.FromArgb(42, 51, 76) : Color.FromArgb(32, 39, 59),
                    hover ? Color.FromArgb(22, 27, 43) : Color.FromArgb(16, 20, 33),
                    105f))
                {
                    g.FillPath(brush, path);
                }
                using (Pen pen = new Pen(hover
                    ? Color.FromArgb(205, 211, 188, 142)
                    : Color.FromArgb(105, 211, 188, 142),
                    Math.Max(1f, (float)Math.Round(scale))))
                {
                    g.DrawPath(pen, path);
                }
            }

            int circle = (int)Math.Round(42 * scale);
            Rectangle badge = new Rectangle((int)Math.Round(14 * scale),
                (Height - circle) / 2, circle, circle);
            using (LinearGradientBrush brush = new LinearGradientBrush(
                badge, UiColors.GoldLight, UiColors.GoldDeep, 60f))
            {
                g.FillEllipse(brush, badge);
            }
            using (Font glyphFont = new Font("Segoe UI Symbol", 10f, FontStyle.Bold))
            using (SolidBrush brush = new SolidBrush(Color.FromArgb(30, 26, 17)))
            using (StringFormat format = new StringFormat())
            {
                format.Alignment = StringAlignment.Center;
                format.LineAlignment = StringAlignment.Center;
                g.DrawString("▶", glyphFont, brush, badge, format);
            }

            int textLeft = (int)Math.Round(68 * scale);
            using (Font titleFont = new Font("Microsoft YaHei UI", 11f, FontStyle.Bold))
            using (SolidBrush brush = new SolidBrush(hover ? Color.White : UiColors.GoldLight))
            {
                g.DrawString("启动原神", titleFont, brush,
                    textLeft, (int)Math.Round(19 * scale));
            }
            using (Font subFont = new Font("Microsoft YaHei UI", 7.5f))
            using (SolidBrush brush = new SolidBrush(UiColors.TextDim))
            {
                g.DrawString("自动搜索 · 一键启动", subFont, brush,
                    textLeft, (int)Math.Round(46 * scale));
            }
            using (Font arrowFont = new Font("Segoe UI Symbol", 13f))
            using (SolidBrush brush = new SolidBrush(UiColors.Gold))
            using (StringFormat format = new StringFormat())
            {
                format.Alignment = StringAlignment.Center;
                format.LineAlignment = StringAlignment.Center;
                g.DrawString("›", arrowFont, brush,
                    new RectangleF(Width - (int)Math.Round(36 * scale), 0,
                        (int)Math.Round(26 * scale), Height), format);
            }
        }
    }

    /// <summary>轻量金色进度条，替代系统 ProgressBar 的灰色跑马灯。</summary>
    internal class IndeterminateBar : Control
    {
        private readonly System.Windows.Forms.Timer timer;
        private float phase;

        public IndeterminateBar()
        {
            SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint
                | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            timer = new System.Windows.Forms.Timer();
            timer.Interval = 16;
            timer.Tick += delegate
            {
                phase += 0.012f;
                if (phase > 1f)
                {
                    phase -= 1f;
                }
                Invalidate();
            };
        }

        protected override void OnVisibleChanged(EventArgs e)
        {
            base.OnVisibleChanged(e);
            if (Visible)
            {
                timer.Start();
            }
            else
            {
                timer.Stop();
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                timer.Dispose();
            }
            base.Dispose(disposing);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            float scale = g.DpiX / 96f;
            int radius = Math.Max(1, Height / 2);
            Rectangle track = new Rectangle(0, 0, Width, Height);
            GraphicsPath shape = SideButton.RoundedRect(track, radius);
            try
            {
                using (SolidBrush brush = new SolidBrush(Color.FromArgb(32, 39, 58)))
                {
                    g.FillPath(brush, shape);
                }

                int barWidth = Math.Max((int)Math.Round(90 * scale), Width / 3);
                int left = (int)Math.Round(phase * (Width + barWidth)) - barWidth;
                Rectangle piece = new Rectangle(left, 0, barWidth, Height);
                Region previous = g.Clip;
                g.SetClip(shape);
                using (LinearGradientBrush brush = new LinearGradientBrush(
                    piece, Color.FromArgb(0, 211, 188, 142), Color.FromArgb(0, 211, 188, 142), 0f))
                {
                    ColorBlend blend = new ColorBlend(3);
                    blend.Colors = new[]
                    {
                        Color.FromArgb(0, 211, 188, 142),
                        Color.FromArgb(235, 242, 226, 189),
                        Color.FromArgb(0, 211, 188, 142)
                    };
                    blend.Positions = new[] { 0f, 0.5f, 1f };
                    brush.InterpolationColors = blend;
                    g.FillRectangle(brush, piece);
                }
                g.Clip = previous;
            }
            finally
            {
                shape.Dispose();
            }
        }
    }

    internal static class UiColors
    {
        public static readonly Color Bg = Color.FromArgb(14, 17, 29);
        public static readonly Color SideBg = Color.FromArgb(9, 11, 19);
        public static readonly Color SideSoft = Color.FromArgb(15, 18, 30);
        public static readonly Color Card = Color.FromArgb(20, 24, 39);
        public static readonly Color Hover = Color.FromArgb(27, 33, 50);
        public static readonly Color Line = Color.FromArgb(40, 46, 68);
        public static readonly Color Gold = Color.FromArgb(211, 188, 142);
        public static readonly Color GoldLight = Color.FromArgb(242, 226, 189);
        public static readonly Color GoldDeep = Color.FromArgb(166, 132, 78);
        public static readonly Color Text = Color.FromArgb(230, 232, 240);
        public static readonly Color TextDim = Color.FromArgb(139, 147, 167);
        public static readonly Color TextFaint = Color.FromArgb(96, 103, 124);
        public static readonly Color Green = Color.FromArgb(112, 214, 144);
        public static readonly Color Red = Color.FromArgb(255, 138, 138);
    }

    internal class LauncherForm : Form
    {
        /** 首选端口：避开 8080 这类常被开发工具、其它服务占用的端口 */
        private const int PreferredPort = 25380;
        /** 首选端口被占用时向后顺延尝试的个数 */
        private const int PortSearchSpan = 20;
        private int port = PreferredPort;
        private string ServiceUrl
        {
            get { return "http://127.0.0.1:" + port + "/"; }
        }
        private const int MaxTicks = 240; // 400ms * 240 ≈ 96 秒
        private const string RepoLatestRelease =
            "https://api.github.com/repos/740194789/southairgenshin/releases/latest";
        /** GitHub 不可达时的自建中转：云函数服务端回源，取版本与下载地址 */
        private const string CloudUpdateUrl =
            "https://qq740194789-d5ghcyv7x748499f9.service.tcloudbase.com/syncStore";
        /** Release 订阅源：无频率限制，可当备用元数据源 */
        private const string RepoAtomFeed =
            "https://github.com/740194789/southairgenshin/releases.atom";
        private const string RepoDownloadBase =
            "https://github.com/740194789/southairgenshin/releases/download/";
        /** 直连失败时按顺序尝试的公共镜像前缀 */
        private static readonly string[] UpdateMirrorPrefixes = {
            "https://ghfast.top/",
            "https://gh-proxy.com/",
            "https://ghproxy.net/"
        };
        private const string JarFileName = "南空提瓦特小助手.jar";
        private const string UpdateUserAgent = "NankongTeyvat-Launcher";

        private readonly string baseDir;
        private readonly string dataDir;
        private readonly string logPath;
        private readonly object logLock = new object();

        private Panel titleBar;
        private Panel sidebar;
        private Panel contentHost;
        private Panel loadingPanel;
        private Panel loadingCard;
        private WebView2 webView;
        private CoreWebView2Environment coreEnvironment;

        /* ---------------- 抽卡链接自动获取 ---------------- */
        /** 扫描游戏日志 / webCaches 缓存；都失败时由用户确认后启用代理兜底 */
        private readonly GachaUrlScanner gachaUrlScanner = new GachaUrlScanner();
        private LocalGachaProxy gachaProxy;
        private LaunchCard launchCard;
        private float uiScale = 1f;

        private Panel statusPill;
        private Label statusDot;
        private Label statusText;
        private Label loadingTitle;
        private Label loadingHint;
        private Label errorLabel;
        private Label versionLabel;
        private IndeterminateBar progressBar;
        private Panel errorActions;

        private System.Windows.Forms.Timer pollTimer;
        private Process javaProcess;
        private int ticks;
        private bool serviceReady;
        private bool webInitialized;
        private bool closing;
        private bool updateBusy;

        private readonly Dictionary<string, SideButton> navButtons = new Dictionary<string, SideButton>();

        public LauncherForm()
        {
            baseDir = Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory);
            dataDir = Path.Combine(baseDir, "data");
            logPath = Path.Combine(baseDir, "launcher.log");

            Text = "南空提瓦特小助手";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            BackColor = UiColors.Bg;
            DoubleBuffered = true;
            // 清单已声明 DPI 感知，这里按系统 DPI 手动缩放布局，避免整窗被系统位图拉伸导致发虚
            AutoScaleMode = AutoScaleMode.None;
            Font = new Font("Microsoft YaHei UI", 9f);
            KeyPreview = true;
            uiScale = DpiScale();
            float scale = uiScale;
            MinimumSize = new Size((int)Math.Round(1000 * scale), (int)Math.Round(900 * scale));
            Size = new Size((int)Math.Round(1180 * scale), (int)Math.Round(900 * scale));

            try
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch
            {
                // 没有图标时使用默认窗口图标
            }

            BuildUi();
            ScaleControlTree(this, scale);
            FitToWorkingArea();
            AppendLog("界面缩放 " + (int)Math.Round(scale * 100) + "%，窗口 "
                + Width + "x" + Height);
            pollTimer = new System.Windows.Forms.Timer();
            pollTimer.Interval = 400;
            pollTimer.Tick += PollTimer_Tick;

            Shown += delegate
            {
                FitToWorkingArea();
                PrepareWebView();
                StartService(false);
            };
            FormClosing += LauncherForm_FormClosing;
        }

        /** 系统 DPI 缩放比（150% = 1.5）；旧系统取不到时退回 Graphics.DpiX */
        internal static float DpiScale()
        {
            try
            {
                uint dpi = GetDpiForSystem();
                if (dpi >= 96)
                {
                    return Math.Min(3f, dpi / 96f);
                }
            }
            catch
            {
                // Windows 10 1607 以下没有 GetDpiForSystem
            }
            using (Graphics graphics = Graphics.FromHwnd(IntPtr.Zero))
            {
                return Math.Min(3f, graphics.DpiX / 96f);
            }
        }

        internal static void ScaleControlTree(Control parent, float scale)
        {
            if (Math.Abs(scale - 1f) < 0.01f)
            {
                return;
            }
            foreach (Control child in parent.Controls)
            {
                child.SetBounds(
                    (int)Math.Round(child.Left * scale),
                    (int)Math.Round(child.Top * scale),
                    (int)Math.Round(child.Width * scale),
                    (int)Math.Round(child.Height * scale));
                ScaleControlTree(child, scale);
            }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            try
            {
                // Win11：窗口圆角（DWMWA_WINDOW_CORNER_PREFERENCE = 33, DWMWCP_ROUND = 2）
                int preference = 2;
                DwmSetWindowAttribute(Handle, 33, ref preference, 4);
            }
            catch
            {
                // Windows 10 没有该属性，保持直角即可
            }
        }

        private void FitToWorkingArea()
        {
            Rectangle area = Screen.FromControl(this).WorkingArea;
            if (Width > area.Width)
            {
                Width = area.Width;
            }
            if (Height > area.Height)
            {
                Height = area.Height;
            }
            Left = area.X + Math.Max(0, (area.Width - Width) / 2);
            Top = area.Y + Math.Max(0, (area.Height - Height) / 2);
        }

        /* ------------------------------ 界面 ------------------------------ */

        private void BuildUi()
        {
            Panel border = new Panel();
            border.Dock = DockStyle.Fill;
            border.BackColor = UiColors.Line;
            border.Padding = new Padding(1);
            Controls.Add(border);

            Panel root = new Panel();
            root.Dock = DockStyle.Fill;
            root.BackColor = UiColors.Bg;
            border.Controls.Add(root);

            contentHost = new Panel();
            contentHost.Dock = DockStyle.Fill;
            contentHost.BackColor = UiColors.Bg;
            contentHost.Resize += delegate { CenterLoadingCard(); };
            root.Controls.Add(contentHost);

            BuildSidebar();
            root.Controls.Add(sidebar);

            BuildTitleBar();
            root.Controls.Add(titleBar);

            BuildWebView();
            BuildLoadingPanel();
        }

        private void BuildTitleBar()
        {
            titleBar = new Panel();
            titleBar.Dock = DockStyle.Top;
            titleBar.Height = 52;
            titleBar.BackColor = UiColors.SideBg;
            titleBar.Paint += delegate(object sender, PaintEventArgs e)
            {
                Graphics g = e.Graphics;
                using (LinearGradientBrush brush = new LinearGradientBrush(
                    new Rectangle(0, 0, Math.Max(1, titleBar.Width), titleBar.Height),
                    Color.FromArgb(11, 14, 24), UiColors.Bg, 0f))
                {
                    g.FillRectangle(brush, 0, 0, titleBar.Width, titleBar.Height);
                }
                using (Pen pen = new Pen(Color.FromArgb(40, 46, 68)))
                {
                    g.DrawLine(pen, 0, titleBar.Height - 1, titleBar.Width, titleBar.Height - 1);
                }
                using (Pen pen = new Pen(Color.FromArgb(80, 211, 188, 142)))
                {
                    g.DrawLine(pen, 0, titleBar.Height - 1,
                        (int)Math.Round(62 * uiScale), titleBar.Height - 1);
                }
            };
            titleBar.MouseDown += DragArea_MouseDown;
            titleBar.DoubleClick += delegate { ToggleMaximize(); };

            Panel logo = new Panel();
            logo.SetBounds(20, 13, 28, 28);
            logo.Paint += delegate(object sender, PaintEventArgs e)
            {
                Graphics g = e.Graphics;
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                if (Icon != null)
                {
                    g.DrawIcon(Icon, new Rectangle(0, 0, 28, 28));
                }
            };
            logo.MouseDown += DragArea_MouseDown;
            logo.DoubleClick += delegate { ToggleMaximize(); };
            titleBar.Controls.Add(logo);

            statusPill = new Panel();
            statusPill.Size = new Size(196, 30);
            statusPill.Anchor = AnchorStyles.Top | AnchorStyles.Right;
            statusPill.BackColor = Color.Transparent;
            statusPill.Paint += delegate(object sender, PaintEventArgs e)
            {
                Graphics g = e.Graphics;
                g.SmoothingMode = SmoothingMode.AntiAlias;
                Rectangle box = new Rectangle(0, 0, statusPill.Width - 1, statusPill.Height - 1);
                using (GraphicsPath path = SideButton.RoundedRect(box,
                    (int)Math.Round(15 * uiScale)))
                using (SolidBrush brush = new SolidBrush(Color.FromArgb(18, 22, 36)))
                {
                    g.FillPath(brush, path);
                }
                using (Pen pen = new Pen(Color.FromArgb(44, 50, 72)))
                using (GraphicsPath path = SideButton.RoundedRect(box,
                    (int)Math.Round(15 * uiScale)))
                {
                    g.DrawPath(pen, path);
                }
            };
            statusPill.MouseDown += DragArea_MouseDown;
            titleBar.Controls.Add(statusPill);

            statusDot = new Label();
            statusDot.AutoSize = true;
            statusDot.Text = "●";
            statusDot.ForeColor = UiColors.Gold;
            statusDot.Font = new Font("Segoe UI Symbol", 9f);
            statusDot.Location = new Point(12, 6);
            statusDot.BackColor = Color.Transparent;
            statusPill.Controls.Add(statusDot);

            statusText = new Label();
            statusText.AutoSize = false;
            statusText.Text = "准备启动";
            statusText.ForeColor = UiColors.TextDim;
            statusText.Font = new Font("Microsoft YaHei UI", 8.5f);
            statusText.BackColor = Color.Transparent;
            statusText.SetBounds(28, 5, 158, 20);
            statusPill.Controls.Add(statusText);

            Button close = MakeWindowButton("✕", Color.FromArgb(255, 138, 138));
            close.Click += delegate { Close(); };
            close.Anchor = AnchorStyles.Top | AnchorStyles.Right;
            close.Location = new Point(titleBar.Width - (int)Math.Round(54 * uiScale),
                (int)Math.Round(10 * uiScale));
            titleBar.Controls.Add(close);

            Button maximize = MakeWindowButton("□", UiColors.TextDim);
            maximize.Click += delegate { ToggleMaximize(); };
            maximize.Anchor = AnchorStyles.Top | AnchorStyles.Right;
            maximize.Location = new Point(titleBar.Width - (int)Math.Round(100 * uiScale),
                (int)Math.Round(10 * uiScale));
            titleBar.Controls.Add(maximize);

            Button minimize = MakeWindowButton("—", UiColors.TextDim);
            minimize.Click += delegate { WindowState = FormWindowState.Minimized; };
            minimize.Anchor = AnchorStyles.Top | AnchorStyles.Right;
            minimize.Location = new Point(titleBar.Width - (int)Math.Round(146 * uiScale),
                (int)Math.Round(10 * uiScale));
            titleBar.Controls.Add(minimize);

            titleBar.Resize += delegate
            {
                statusPill.Location = new Point(
                    titleBar.Width - statusPill.Width - (int)Math.Round(156 * uiScale),
                    (int)Math.Round(11 * uiScale));
                close.Location = new Point(titleBar.Width - (int)Math.Round(54 * uiScale),
                    (int)Math.Round(10 * uiScale));
                maximize.Location = new Point(titleBar.Width - (int)Math.Round(100 * uiScale),
                    (int)Math.Round(10 * uiScale));
                minimize.Location = new Point(titleBar.Width - (int)Math.Round(146 * uiScale),
                    (int)Math.Round(10 * uiScale));
            };
        }

        private Button MakeWindowButton(string text, Color hoverColor)
        {
            Button button = new Button();
            button.Text = text;
            button.Size = new Size(42, 32);
            button.FlatStyle = FlatStyle.Flat;
            button.FlatAppearance.BorderSize = 0;
            button.BackColor = Color.Transparent;
            button.ForeColor = UiColors.TextDim;
            button.Font = new Font("Segoe UI", 10f);
            button.Cursor = Cursors.Hand;
            button.TabStop = false;
            button.MouseEnter += delegate
            {
                button.BackColor = UiColors.Hover;
                button.ForeColor = hoverColor;
            };
            button.MouseLeave += delegate
            {
                button.BackColor = Color.Transparent;
                button.ForeColor = UiColors.TextDim;
            };
            return button;
        }

        private void BuildSidebar()
        {
            sidebar = new Panel();
            sidebar.Dock = DockStyle.Left;
            sidebar.Width = 260;
            sidebar.BackColor = UiColors.SideBg;
            sidebar.Paint += delegate(object sender, PaintEventArgs e)
            {
                using (Pen pen = new Pen(Color.FromArgb(34, 40, 60)))
                {
                    e.Graphics.DrawLine(pen, sidebar.Width - 1, 0,
                        sidebar.Width - 1, sidebar.Height);
                }
            };

            Panel brand = new Panel();
            brand.Dock = DockStyle.Top;
            brand.Height = 96;
            brand.BackColor = UiColors.SideBg;
            brand.Paint += delegate(object sender, PaintEventArgs e)
            {
                Graphics g = e.Graphics;
                g.SmoothingMode = SmoothingMode.AntiAlias;
                using (LinearGradientBrush brush = new LinearGradientBrush(
                    new Rectangle(16, 34, 3, 34), UiColors.GoldLight, UiColors.GoldDeep, 90f))
                using (GraphicsPath path = SideButton.RoundedRect(
                    new Rectangle(16, 34, 3, 34), (int)Math.Round(2 * uiScale)))
                {
                    g.FillPath(brush, path);
                }
                using (Pen pen = new Pen(Color.FromArgb(30, 36, 54)))
                {
                    g.DrawLine(pen, 16, brand.Height - 1, brand.Width - 16, brand.Height - 1);
                }
            };

            Label brandTitle = new Label();
            brandTitle.AutoSize = true;
            brandTitle.Text = "南空提瓦特小助手";
            brandTitle.ForeColor = UiColors.GoldLight;
            brandTitle.Font = new Font("Microsoft YaHei UI", 15f, FontStyle.Bold);
            brandTitle.Location = new Point(30, 24);
            brand.Controls.Add(brandTitle);

            Label brandSub = new Label();
            brandSub.AutoSize = true;
            brandSub.Text = "提瓦特数据 · 本地工作台";
            brandSub.ForeColor = UiColors.TextDim;
            brandSub.Font = new Font("Microsoft YaHei UI", 8.5f);
            brandSub.Location = new Point(32, 56);
            brand.Controls.Add(brandSub);

            Panel launchPanel = new Panel();
            launchPanel.Dock = DockStyle.Top;
            launchPanel.Height = 100;
            launchPanel.BackColor = UiColors.SideBg;

            launchCard = new LaunchCard();
            launchCard.SetBounds(16, 8, 228, 84);
            launchCard.Click += delegate { LaunchGenshin(); };
            launchPanel.Controls.Add(launchCard);

            Panel navPanel = new Panel();
            navPanel.Dock = DockStyle.Top;
            navPanel.Height = 270;
            navPanel.BackColor = UiColors.SideBg;

            Label navLabel = new Label();
            navLabel.AutoSize = true;
            navLabel.Text = "功能";
            navLabel.ForeColor = UiColors.TextFaint;
            navLabel.Font = new Font("Microsoft YaHei UI", 8f);
            navLabel.Location = new Point(30, 4);
            navPanel.Controls.Add(navLabel);

            AddNav(navPanel, "dashboard", "◈", "资源", 26);
            AddNav(navPanel, "stats", "◎", "统计", 76);
            AddNav(navPanel, "wishes", "✧", "抽卡记录", 126);
            AddNav(navPanel, "collection", "✦", "收藏图鉴", 176);
            AddNav(navPanel, "settings", "⚙", "设置", 226);
            navButtons["dashboard"].Active = true;

            // Dock=Top 按添加顺序反向排列：先加 nav / launch，最后加 brand，
            // 实际自上而下为 brand → launch → nav；游戏切换保留页面顶栏那一组
            sidebar.Controls.Add(navPanel);
            sidebar.Controls.Add(launchPanel);
            sidebar.Controls.Add(brand);

            Panel tipPanel = new Panel();
            tipPanel.Dock = DockStyle.Bottom;
            tipPanel.Height = 110;
            tipPanel.BackColor = UiColors.SideBg;
            tipPanel.Paint += delegate(object sender, PaintEventArgs e)
            {
                Graphics g = e.Graphics;
                g.SmoothingMode = SmoothingMode.AntiAlias;
                float scale = g.DpiX / 96f;
                Rectangle card = new Rectangle((int)Math.Round(16 * scale),
                    (int)Math.Round(6 * scale),
                    (int)Math.Round(228 * scale), (int)Math.Round(96 * scale));
                using (GraphicsPath path = SideButton.RoundedRect(card,
                    (int)Math.Round(12 * scale)))
                using (SolidBrush brush = new SolidBrush(UiColors.SideSoft))
                {
                    g.FillPath(brush, path);
                }
                using (Pen pen = new Pen(Color.FromArgb(40, 46, 68)))
                using (GraphicsPath path = SideButton.RoundedRect(card,
                    (int)Math.Round(12 * scale)))
                {
                    g.DrawPath(pen, path);
                }

                using (Font titleFont = new Font("Microsoft YaHei UI", 8f, FontStyle.Bold))
                using (SolidBrush brush = new SolidBrush(UiColors.Gold))
                {
                    g.DrawString("小提示", titleFont, brush,
                        (int)Math.Round(30 * scale), (int)Math.Round(20 * scale));
                }
                using (Font textFont = new Font("Microsoft YaHei UI", 8f))
                using (SolidBrush brush = new SolidBrush(UiColors.TextDim))
                {
                    g.DrawString("识图弹窗支持原神实时画面", textFont, brush,
                        (int)Math.Round(30 * scale), (int)Math.Round(44 * scale));
                    g.DrawString("窗口化 / 无边框模式识别更稳定", textFont, brush,
                        (int)Math.Round(30 * scale), (int)Math.Round(66 * scale));
                }
            };
            sidebar.Controls.Add(tipPanel);

            Panel bottom = new Panel();
            bottom.Dock = DockStyle.Bottom;
            bottom.Height = 222;
            bottom.BackColor = UiColors.SideBg;
            sidebar.Controls.Add(bottom);

            AddSideAction(bottom, "打开数据目录", 10, OpenDataFolder);
            AddSideAction(bottom, "查看启动日志", 48, OpenLog);
            AddSideAction(bottom, "重启本地服务", 86, RestartService);
            AddSideAction(bottom, "刷新页面", 124, RefreshPage);
            AddSideAction(bottom, "检查更新", 162, CheckUpdate);

            string localVersion = ReadLocalVersion();
            versionLabel = new Label();
            versionLabel.AutoSize = false;
            versionLabel.Text = "v" + (localVersion.Length > 0 ? localVersion : "1.5.0")
                + " · 本地端口 " + port;
            versionLabel.ForeColor = UiColors.TextFaint;
            versionLabel.Font = new Font("Microsoft YaHei UI", 8f);
            versionLabel.SetBounds(30, 198, 204, 20);
            bottom.Controls.Add(versionLabel);
        }

        private void AddNav(Panel parent, string view, string glyph, string text, int top)
        {
            SideButton button = new SideButton();
            button.Text = text;
            button.Glyph = glyph;
            button.GlyphWidth = 26;
            button.Font = new Font("Microsoft YaHei UI", 9.5f);
            button.SetBounds(14, top, 232, 44);
            button.Click += delegate { NavigateView(view); };
            parent.Controls.Add(button);
            navButtons[view] = button;
        }

        private void AddSideAction(Panel parent, string text, int top, EventHandler handler)
        {
            SideButton button = new SideButton();
            button.Text = text;
            button.Accent = true;
            button.GlyphWidth = 0;
            button.SetBounds(14, top, 232, 34);
            button.Font = new Font("Microsoft YaHei UI", 8.5f);
            button.Click += handler;
            parent.Controls.Add(button);
        }

        private void BuildWebView()
        {
            webView = new WebView2();
            webView.Dock = DockStyle.Fill;
            webView.Visible = false;
            webView.DefaultBackgroundColor = UiColors.Bg;
            contentHost.Controls.Add(webView);
        }

        private void BuildLoadingPanel()
        {
            loadingPanel = new Panel();
            loadingPanel.Dock = DockStyle.Fill;
            loadingPanel.BackColor = UiColors.Bg;
            loadingPanel.Resize += delegate { CenterLoadingCard(); };
            contentHost.Controls.Add(loadingPanel);
            loadingPanel.BringToFront();

            loadingCard = new Panel();
            loadingCard.Size = new Size(520, 262);
            loadingCard.BackColor = UiColors.Bg;
            loadingCard.Paint += delegate(object sender, PaintEventArgs e)
            {
                Graphics g = e.Graphics;
                g.SmoothingMode = SmoothingMode.AntiAlias;
                float scale = g.DpiX / 96f;
                Rectangle rect = new Rectangle(0, 0, loadingCard.Width - 1, loadingCard.Height - 1);
                using (GraphicsPath path = SideButton.RoundedRect(rect,
                    (int)Math.Round(16 * scale)))
                using (SolidBrush brush = new SolidBrush(UiColors.Card))
                {
                    g.FillPath(brush, path);
                }
                using (Pen pen = new Pen(UiColors.Line))
                using (GraphicsPath path = SideButton.RoundedRect(rect,
                    (int)Math.Round(16 * scale)))
                {
                    g.DrawPath(pen, path);
                }
                using (Pen pen = new Pen(Color.FromArgb(150, 211, 188, 142),
                    Math.Max(1f, (float)Math.Round(scale))))
                {
                    g.DrawLine(pen, (int)Math.Round(26 * scale), 0,
                        (int)Math.Round(98 * scale), 0);
                }
            };
            loadingPanel.Controls.Add(loadingCard);

            loadingTitle = new Label();
            loadingTitle.AutoSize = false;
            loadingTitle.Text = "正在启动本地服务";
            loadingTitle.ForeColor = UiColors.GoldLight;
            loadingTitle.BackColor = UiColors.Card;
            loadingTitle.Font = new Font("Microsoft YaHei UI", 16f, FontStyle.Bold);
            loadingTitle.SetBounds(32, 28, 456, 36);
            loadingCard.Controls.Add(loadingTitle);

            loadingHint = new Label();
            loadingHint.AutoSize = false;
            loadingHint.Text = "首次启动需要加载数据与 OCR 组件，大约 10 秒。请稍候…";
            loadingHint.ForeColor = UiColors.TextDim;
            loadingHint.BackColor = UiColors.Card;
            loadingHint.Font = new Font("Microsoft YaHei UI", 9.5f);
            loadingHint.SetBounds(32, 72, 456, 46);
            loadingCard.Controls.Add(loadingHint);

            progressBar = new IndeterminateBar();
            progressBar.SetBounds(32, 128, 456, 6);
            loadingCard.Controls.Add(progressBar);

            errorLabel = new Label();
            errorLabel.AutoSize = false;
            errorLabel.Visible = false;
            errorLabel.ForeColor = UiColors.Red;
            errorLabel.BackColor = UiColors.Card;
            errorLabel.Font = new Font("Microsoft YaHei UI", 9f);
            errorLabel.SetBounds(32, 146, 456, 52);
            loadingCard.Controls.Add(errorLabel);

            errorActions = new Panel();
            errorActions.Visible = false;
            errorActions.SetBounds(32, 204, 456, 34);
            errorActions.BackColor = UiColors.Card;
            loadingCard.Controls.Add(errorActions);

            Button retry = new Button();
            retry.Text = "重新启动服务";
            retry.SetBounds(0, 0, 126, 32);
            retry.FlatStyle = FlatStyle.Flat;
            retry.FlatAppearance.BorderColor = UiColors.Gold;
            retry.BackColor = Color.FromArgb(30, 36, 54);
            retry.ForeColor = UiColors.GoldLight;
            retry.Font = new Font("Microsoft YaHei UI", 9f);
            retry.Cursor = Cursors.Hand;
            retry.Click += delegate { RestartService(null, EventArgs.Empty); };
            errorActions.Controls.Add(retry);

            Button log = new Button();
            log.Text = "查看日志";
            log.SetBounds(136, 0, 96, 32);
            log.FlatStyle = FlatStyle.Flat;
            log.FlatAppearance.BorderColor = UiColors.Line;
            log.BackColor = Color.FromArgb(20, 24, 39);
            log.ForeColor = UiColors.Text;
            log.Font = new Font("Microsoft YaHei UI", 9f);
            log.Cursor = Cursors.Hand;
            log.Click += delegate { OpenLog(null, EventArgs.Empty); };
            errorActions.Controls.Add(log);

            Button quit = new Button();
            quit.Text = "退出启动器";
            quit.SetBounds(242, 0, 96, 32);
            quit.FlatStyle = FlatStyle.Flat;
            quit.FlatAppearance.BorderColor = UiColors.Line;
            quit.BackColor = Color.FromArgb(20, 24, 39);
            quit.ForeColor = UiColors.TextDim;
            quit.Font = new Font("Microsoft YaHei UI", 9f);
            quit.Cursor = Cursors.Hand;
            quit.Click += delegate { Close(); };
            errorActions.Controls.Add(quit);
        }

        private void CenterLoadingCard()
        {
            if (loadingPanel == null || loadingCard == null)
            {
                return;
            }
            loadingCard.Left = Math.Max(0, (loadingPanel.ClientSize.Width - loadingCard.Width) / 2);
            loadingCard.Top = Math.Max(0, (loadingPanel.ClientSize.Height - loadingCard.Height) / 2);
        }

        /* ------------------------------ 服务 ------------------------------ */

        /// <summary>
        /// JWT 密钥：优先使用环境变量 SA_JWT_SECRET；否则在 data/jwt.secret 生成并复用，
        /// 保证每个安装实例都有独立的随机密钥，也不会把密钥写进仓库。
        /// </summary>
        private string ResolveJwtSecret()
        {
            string env = Environment.GetEnvironmentVariable("SA_JWT_SECRET");
            if (!string.IsNullOrEmpty(env) && env.Trim().Length >= 32)
            {
                return env.Trim();
            }
            string path = Path.Combine(dataDir, "jwt.secret");
            try
            {
                if (File.Exists(path))
                {
                    string saved = File.ReadAllText(path).Trim();
                    if (saved.Length >= 32)
                    {
                        return saved;
                    }
                }
                byte[] bytes = new byte[48];
                using (System.Security.Cryptography.RNGCryptoServiceProvider rng =
                       new System.Security.Cryptography.RNGCryptoServiceProvider())
                {
                    rng.GetBytes(bytes);
                }
                string secret = Convert.ToBase64String(bytes);
                File.WriteAllText(path, secret);
                AppendLog("已生成本机 JWT 密钥：" + path);
                return secret;
            }
            catch (Exception ex)
            {
                AppendLog("生成 JWT 密钥失败：" + ex.Message);
                return null;
            }
        }

        private void StartService(bool restarting)
        {
            if (closing)
            {
                return;
            }

            Directory.CreateDirectory(dataDir);
            string jarPath = Path.Combine(baseDir, JarFileName);
            string javaPath = Path.Combine(baseDir, Path.Combine("jre", Path.Combine("bin", "java.exe")));

            if (!File.Exists(jarPath))
            {
                ShowError("缺少南空提瓦特小助手.jar，请确认整个绿色版文件夹完整。");
                return;
            }
            if (!File.Exists(javaPath))
            {
                ShowError("缺少内置 Java 运行环境（jre\\bin\\java.exe），请重新解压完整绿色版。");
                return;
            }
            // 先清掉脱离管理的旧服务，否则它会一直占着 H2 数据库导致新进程起不来
            KillStaleServices();
            port = ResolvePort();
            if (port <= 0)
            {
                ShowError("端口 " + PreferredPort + " ~ " + (PreferredPort + PortSearchSpan)
                    + " 都被占用，请关闭占用这些端口的程序后重试。");
                return;
            }

            ticks = 0;
            serviceReady = false;
            SetStatus(restarting ? "正在重启本地服务…" : "正在启动本地服务…", UiColors.Gold, true);
            loadingPanel.Visible = true;
            loadingPanel.BringToFront();
            webView.Visible = false;
            loadingTitle.Text = restarting ? "正在重启本地服务" : "正在启动本地服务";
            loadingHint.Text = "首次启动需要加载数据与 OCR 组件，大约 10 秒。请稍候…";
            loadingHint.Visible = true;
            progressBar.Visible = true;
            errorLabel.Visible = false;
            errorActions.Visible = false;

            try
            {
                ProcessStartInfo info = new ProcessStartInfo();
                info.FileName = javaPath;
                info.Arguments = "-Xms64m -Xmx512m -Dfile.encoding=UTF-8 -jar \"" + jarPath
                    + "\" --server.port=" + port;
                info.WorkingDirectory = baseDir;
                info.UseShellExecute = false;
                info.CreateNoWindow = true;
                info.RedirectStandardOutput = true;
                info.RedirectStandardError = true;
                info.StandardOutputEncoding = Encoding.UTF8;
                info.StandardErrorEncoding = Encoding.UTF8;

                string tesseractDir = Path.Combine(baseDir, "tesseract");
                string tesseractCmd = Path.Combine(tesseractDir, "tesseract.exe");
                if (File.Exists(tesseractCmd))
                {
                    info.EnvironmentVariables["SA_TESSERACT_CMD"] = tesseractCmd;
                    // Tesseract 5 的 TESSDATA_PREFIX 必须指向 tessdata 目录本身
                    info.EnvironmentVariables["TESSDATA_PREFIX"] =
                        Path.Combine(tesseractDir, "tessdata");
                }

                // 后端不再内置默认 JWT 密钥：由启动器注入本机随机密钥（或外部 SA_JWT_SECRET）
                string jwtSecret = ResolveJwtSecret();
                if (jwtSecret != null)
                {
                    info.EnvironmentVariables["SA_JWT_SECRET"] = jwtSecret;
                }

                AppendLog("启动本地服务：\"" + javaPath + "\" " + info.Arguments);
                javaProcess = Process.Start(info);
                javaProcess.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (e.Data != null) AppendLog("[服务] " + e.Data);
                };
                javaProcess.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (e.Data != null) AppendLog("[错误] " + e.Data);
                };
                javaProcess.BeginOutputReadLine();
                javaProcess.BeginErrorReadLine();

                pollTimer.Start();
            }
            catch (Exception ex)
            {
                ShowError("启动本地服务失败：" + ex.Message);
            }
        }

        private void PollTimer_Tick(object sender, EventArgs e)
        {
            ticks += 1;

            if (javaProcess != null && javaProcess.HasExited)
            {
                ShowError("本地服务已退出（退出码 " + javaProcess.ExitCode + "）。");
                return;
            }

            if (serviceReady)
            {
                if (ticks % 10 == 0)
                {
                    SetStatus("本地服务运行中 · 端口 " + port, UiColors.Green, false);
                }
                return;
            }

            if (PortOpen(port))
            {
                serviceReady = true;
                pollTimer.Stop();
                SetStatus("本地服务运行中 · 端口 " + port, UiColors.Green, false);
                AppendLog("本地服务就绪，正在打开内嵌界面。");
                ShowWeb();
                return;
            }

            if (ticks >= MaxTicks)
            {
                ShowError("启动超时（约 96 秒）。请查看日志，确认端口未被占用、data 目录可写。");
                return;
            }

            if (ticks % 5 == 0)
            {
                loadingHint.Text = "正在等待本地服务就绪… 已等待 " + (ticks * 400 / 1000) + " 秒";
            }
        }

        private void ShowWeb()
        {
            loadingPanel.Visible = false;
            webView.Visible = true;
            if (webInitialized)
            {
                NavigateService();
                return;
            }
            InitWebView(true);
        }

        /** 页面就绪前先在后台把 WebView2 预加载好，缩短「等待本地服务」后的空白期 */
        private void PrepareWebView()
        {
            InitWebView(false);
        }

        private void NavigateService()
        {
            try
            {
                webView.CoreWebView2.Navigate(ServiceUrl);
            }
            catch
            {
                // 忽略导航异常，交由 WebView2 的事件提示
            }
        }

        private async void InitWebView(bool navigate)
        {
            if (webInitialized)
            {
                if (navigate)
                {
                    NavigateService();
                }
                return;
            }
            try
            {
                string userData = Path.Combine(dataDir, "webview2");
                Directory.CreateDirectory(userData);
                coreEnvironment = await CoreWebView2Environment.CreateAsync(null, userData, null);
                await webView.EnsureCoreWebView2Async(coreEnvironment);

                webInitialized = true;
                CoreWebView2 core = webView.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.AreBrowserAcceleratorKeysEnabled = true;
                core.Settings.IsZoomControlEnabled = true;
                core.Settings.IsSwipeNavigationEnabled = false;
                core.Settings.IsPinchZoomEnabled = false;
                core.Settings.IsBuiltInErrorPageEnabled = false;
                webView.ZoomFactor = 1.0;
                core.NavigationCompleted += WebView_NavigationCompleted;
                core.ProcessFailed += WebView_ProcessFailed;
                core.WebMessageReceived += WebView_WebMessageReceived;

                if (navigate)
                {
                    webView.Visible = true;
                    loadingPanel.Visible = false;
                    NavigateService();
                    AppendLog("WebView2 已初始化，加载 " + ServiceUrl);
                }
                else
                {
                    AppendLog("WebView2 已预加载，等待本地服务就绪");
                }
            }
            catch (Exception ex)
            {
                if (navigate)
                {
                    ShowError("内嵌界面初始化失败：" + ex.Message
                        + "\n请安装 Microsoft Edge WebView2 Runtime 后重试（Windows 10/11 通常已自带）。");
                }
                else
                {
                    AppendLog("WebView2 预加载失败：" + ex.Message);
                }
            }
        }

        private async void WebView_NavigationCompleted(object sender,
            CoreWebView2NavigationCompletedEventArgs e)
        {
            if (!e.IsSuccess)
            {
                SetStatus("页面加载失败：" + e.WebErrorStatus, UiColors.Red, true);
                return;
            }

            try
            {
                string css = "(function(){if(document.getElementById('launcher-shell')){return;}"
                    + "var s=document.createElement('style');s.id='launcher-shell';"
                    + "s.textContent='.topbar .brand.brand-sm{display:none!important}'"
                    + "+'.topbar .nav{display:none!important}'"
                    + "+'.topbar-inner{padding-left:22px!important}'"
                    + "+'.tabbar{display:none!important}'"
                    // 毛玻璃滤镜在嵌入窗口里开销明显，去掉后滚动更跟手
                    + "+'.topbar,.modal-mask,.tabbar{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}';"
                    + "document.head.appendChild(s);})();";
                await webView.ExecuteScriptAsync(css);
            }
            catch
            {
                // 注入失败不影响页面本身
            }
        }

        private void WebView_ProcessFailed(object sender,
            CoreWebView2ProcessFailedEventArgs e)
        {
            SetStatus("内嵌页面进程异常，请点击「重启本地服务」", UiColors.Red, true);
        }

        /* ---------------- 抓取原神窗口 ---------------- */

        /** 识图弹窗打开期间的实时抓图定时器；关闭弹窗后立即停止 */
        private System.Windows.Forms.Timer liveCaptureTimer;
        private bool liveCaptureStopped;
        private bool liveCaptureWindowLogged;
        private int liveCaptureMisses;

        private void WebView_WebMessageReceived(object sender,
            CoreWebView2WebMessageReceivedEventArgs e)
        {
            string message = e.WebMessageAsJson;
            if (message == null)
            {
                return;
            }
            if (message.IndexOf("captureLiveStart", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                StartLiveCapture();
            }
            else if (message.IndexOf("captureLiveStop", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                StopLiveCapture();
            }
            else if (message.IndexOf("captureGame", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                CaptureGameWindow();
            }
            else if (message.IndexOf("gachaUrlAuto", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                StartGachaAutoLookup();
            }
            else if (message.IndexOf("gachaProxyStart", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                StartGachaProxy();
            }
            else if (message.IndexOf("gachaProxyStop", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                StopGachaProxy(true);
            }
            else if (message.IndexOf("mihoyoLogin", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                OpenMihoyoLoginWindow();
            }
        }

        /* ---------------- 米游社登录（内嵌窗口） ---------------- */

        /** 登录窗口只保留一个实例，重复点击时激活已有窗口 */
        private Form mihoyoLoginForm;

        /** 页面点「在小助手中登录」：弹出内嵌浏览器，登录成功后把 Cookie 回传给页面 */
        private async void OpenMihoyoLoginWindow()
        {
            if (mihoyoLoginForm != null && !mihoyoLoginForm.IsDisposed)
            {
                mihoyoLoginForm.Activate();
                return;
            }
            try
            {
                // 每次都用全新的临时配置目录：不复用登录态，保证每次都要重新登录
                string loginData = Path.Combine(Path.GetTempPath(),
                    "southair-mihoyo-login-" + Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(loginData);
                CoreWebView2Environment loginEnvironment =
                    await CoreWebView2Environment.CreateAsync(null, loginData, null);

                Form form = new Form();
                form.Text = "米游社登录 · 南空提瓦特小助手";
                form.StartPosition = FormStartPosition.CenterParent;
                form.MinimizeBox = false;
                form.MaximizeBox = false;
                form.ShowInTaskbar = false;
                form.BackColor = UiColors.Bg;
                form.Font = new Font("Microsoft YaHei UI", 9f);
                // 签到页是手机竖屏 H5：窗口做成手机比例，避免弹出「请把设备竖/横过来」的提示
                form.ClientSize = new Size((int)Math.Round(400 * uiScale), (int)Math.Round(820 * uiScale));
                form.FormClosed += delegate
                {
                    mihoyoLoginForm = null;
                    // 关闭后删除临时配置目录，下一次打开仍是未登录状态
                    DeleteDirectoryLater(loginData);
                };
                mihoyoLoginForm = form;

                // 先加填充区域，再加底部条：后添加的控件先参与停靠，底部条才不会被盖住
                WebView2 view = new WebView2();
                view.Dock = DockStyle.Fill;
                view.DefaultBackgroundColor = Color.White;
                form.Controls.Add(view);

                Panel bar = new Panel();
                bar.Dock = DockStyle.Bottom;
                bar.Height = (int)Math.Round(58 * uiScale);
                bar.BackColor = UiColors.Card;
                form.Controls.Add(bar);

                Label hint = new Label();
                hint.Dock = DockStyle.Fill;
                hint.Text = "每次都需重新登录；点页面里的「登录」会在小窗口里完成，登录成功会自动读取并关闭。";
                hint.ForeColor = UiColors.TextDim;
                hint.TextAlign = ContentAlignment.MiddleLeft;
                hint.Padding = new Padding((int)Math.Round(16 * uiScale), 0, 0, 0);
                bar.Controls.Add(hint);

                Button read = new Button();
                read.Text = "读取登录状态";
                read.Width = (int)Math.Round(128 * uiScale);
                read.FlatStyle = FlatStyle.Flat;
                read.FlatAppearance.BorderColor = UiColors.Line;
                read.BackColor = UiColors.Hover;
                read.ForeColor = UiColors.GoldLight;
                read.Dock = DockStyle.Right;
                bar.Controls.Add(read);

                await view.EnsureCoreWebView2Async(loginEnvironment);
                CoreWebView2 core = view.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                // 用手机 UA：米游社桌面上会只给「扫码下载手机端」，手机 UA 才会显示账号 / 短信登录
                string loginUserAgent = "Mozilla/5.0 (Linux; Android 13; Pixel 7) "
                    + "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
                core.Settings.UserAgent = loginUserAgent;

                read.Click += delegate { ReadMihoyoCookie(core, form); };
                core.NavigationCompleted += delegate { ReadMihoyoCookie(core, form); };
                // 记录页面实际视口，便于排查横竖屏提示
                core.NavigationCompleted += async (sender3, args3) =>
                {
                    try
                    {
                        string info = await core.ExecuteScriptAsync(
                            "window.innerWidth + 'x' + window.innerHeight"
                            + " + ' portrait=' + (window.innerHeight > window.innerWidth)");
                        AppendLog("米游社登录页视口：" + info);
                    }
                    catch
                    {
                        // 页面未就绪时忽略
                    }
                };

                // 签到页的「登录」是弹出小窗口，WebView2 默认会拦截；这里自己开一个共用配置的弹窗
                core.NewWindowRequested += async (sender2, args) =>
                {
                    args.Handled = true;
                    CoreWebView2Deferral deferral = args.GetDeferral();
                    try
                    {
                        Form popup = new Form();
                        popup.Text = "米游社登录";
                        popup.StartPosition = FormStartPosition.CenterParent;
                        popup.ShowInTaskbar = false;
                        popup.MinimizeBox = false;
                        popup.MaximizeBox = false;
                        popup.BackColor = Color.White;
                        popup.ClientSize = new Size((int)Math.Round(400 * uiScale),
                            (int)Math.Round(760 * uiScale));

                        WebView2 popupView = new WebView2();
                        popupView.Dock = DockStyle.Fill;
                        popup.Controls.Add(popupView);

                        await popupView.EnsureCoreWebView2Async(loginEnvironment);
                        CoreWebView2 popupCore = popupView.CoreWebView2;
                        popupCore.Settings.UserAgent = core.Settings.UserAgent;
                        popupCore.Settings.AreDevToolsEnabled = false;
                        popupCore.Settings.IsStatusBarEnabled = false;
                        popupCore.WindowCloseRequested += delegate { popup.Close(); };
                        args.NewWindow = popupCore;
                        popup.Show(form);

                        // 有些页面用 window.open 后自己写内容（about:blank），只有真实网址才需要手动导航
                        string target = args.Uri;
                        if (!string.IsNullOrEmpty(target)
                            && !target.StartsWith("about:", StringComparison.OrdinalIgnoreCase))
                        {
                            popupCore.Navigate(target);
                        }
                    }
                    catch (Exception ex)
                    {
                        AppendLog("打开米游社登录弹窗失败：" + ex.Message);
                    }
                    finally
                    {
                        deferral.Complete();
                    }
                };

                // 登录多在弹层里完成，不会触发页面跳转，这里每 2 秒轮询一次
                System.Windows.Forms.Timer poll = new System.Windows.Forms.Timer();
                poll.Interval = 2000;
                poll.Tick += delegate { ReadMihoyoCookie(core, form); };
                form.FormClosed += delegate
                {
                    poll.Stop();
                    poll.Dispose();
                };
                poll.Start();

                // 用网页签到页登录：这里下发的是 ltuid + ltoken（v1），战绩 / 便笺接口才认
                core.Navigate("https://webstatic.mihoyo.com/bbs/event/signin-ys/index.html");
                form.Show(this);
            }
            catch (Exception ex)
            {
                mihoyoLoginForm = null;
                AppendLog("打开米游社登录窗口失败：" + ex.Message);
                PostLauncherJson("{\"action\":\"mihoyoCookie\",\"cookie\":\"\",\"message\":\""
                    + EscapeJsonText("登录窗口打开失败：" + ex.Message) + "\"}");
            }
        }

        /** 轮询与导航回调可能同时触发，读 Cookie 期间忽略重复调用 */
        private bool mihoyoCookieReading;

        /** 读取内嵌页面里的米游社 Cookie；拿到登录票据就回传页面并关闭窗口 */
        private async void ReadMihoyoCookie(CoreWebView2 core, Form form)
        {
            if (core == null || form == null || form.IsDisposed || mihoyoCookieReading)
            {
                return;
            }
            mihoyoCookieReading = true;
            try
            {
                // 登录跳转后 Cookie 写入略有延迟，等一会儿再读
                await Task.Delay(1200);
                if (form.IsDisposed)
                {
                    return;
                }
                List<CoreWebView2Cookie> cookies = new List<CoreWebView2Cookie>();
                string[] uris =
                {
                    "https://webstatic.mihoyo.com/",
                    "https://user.mihoyo.com/",
                    "https://www.miyoushe.com/",
                    "https://api-takumi.mihoyo.com/",
                    "https://api-takumi-record.mihoyo.com/",
                    "https://mihoyo.com/"
                };
                foreach (string uri in uris)
                {
                    try
                    {
                        cookies.AddRange(await core.CookieManager.GetCookiesAsync(uri));
                    }
                    catch
                    {
                        // 单个域读取失败不影响其它域
                    }
                }
                string cookie = MihoyoCookiePicker.Build(cookies);
                if (cookie == null)
                {
                    return;
                }
                PostLauncherJson("{\"action\":\"mihoyoCookie\",\"cookie\":\""
                    + EscapeJsonText(cookie) + "\"}");
                AppendLog("已从内嵌登录窗口读取米游社 Cookie");
                form.Close();
            }
            catch (Exception ex)
            {
                AppendLog("读取米游社 Cookie 失败：" + ex.Message);
            }
            finally
            {
                mihoyoCookieReading = false;
            }
        }

        /** 关闭窗口后异步删除临时配置目录：浏览器进程退出需要一点时间，失败就重试几次 */
        private static void DeleteDirectoryLater(string dir)
        {
            if (string.IsNullOrEmpty(dir))
            {
                return;
            }
            Task.Run(new Action(delegate
            {
                for (int i = 0; i < 10; i++)
                {
                    try
                    {
                        if (!Directory.Exists(dir))
                        {
                            return;
                        }
                        Directory.Delete(dir, true);
                        return;
                    }
                    catch
                    {
                        Thread.Sleep(500);
                    }
                }
            }));
        }

        private static string EscapeJsonText(string text)
        {
            if (text == null)
            {
                return string.Empty;
            }
            return text.Replace("\\", "\\\\").Replace("\"", "\\\"")
                .Replace("\r", "\\r").Replace("\n", "\\n");
        }

        /// <summary>抓取原神窗口画面，转成 JPEG data URL 回传给页面做资源识别。</summary>
        private void CaptureGameWindow()
        {
            try
            {
                IntPtr handle = FindGameWindow();
                if (handle == IntPtr.Zero)
                {
                    PostCaptureError("没有找到原神窗口，请先启动游戏（需窗口化或无边框模式）");
                    return;
                }
                if (IsIconic(handle))
                {
                    PostCaptureError("原神窗口已最小化，请先还原窗口再抓取");
                    return;
                }

                RECT rect;
                if (!GetWindowRect(handle, out rect))
                {
                    PostCaptureError("读取原神窗口位置失败");
                    return;
                }
                int width = rect.Right - rect.Left;
                int height = rect.Bottom - rect.Top;
                if (width <= 0 || height <= 0 || width > 8000 || height > 5000)
                {
                    PostCaptureError("原神窗口尺寸异常，请切换为窗口化模式后重试");
                    return;
                }

                using (Bitmap bitmap = new Bitmap(width, height))
                {
                    bool printed = false;
                    using (Graphics graphics = Graphics.FromImage(bitmap))
                    {
                        IntPtr hdc = graphics.GetHdc();
                        try
                        {
                            printed = PrintWindow(handle, hdc, 2);
                        }
                        finally
                        {
                            graphics.ReleaseHdc(hdc);
                        }
                    }

                    if (!printed || IsBlank(bitmap))
                    {
                        // 独占全屏或 DWM 不返回画面时，退化为抓取屏幕对应区域
                        SetForegroundWindow(handle);
                        Thread.Sleep(350);
                        using (Graphics graphics = Graphics.FromImage(bitmap))
                        {
                            graphics.CopyFromScreen(rect.Left, rect.Top, 0, 0,
                                new Size(width, height));
                        }
                        if (IsBlank(bitmap))
                        {
                            PostCaptureError("抓取到的是黑屏，请把原神切换为窗口化或无边框模式后再试");
                            return;
                        }
                    }

                    using (MemoryStream stream = new MemoryStream())
                    {
                        ImageCodecInfo jpeg = FindJpegCodec();
                        EncoderParameters options = new EncoderParameters(1);
                        options.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 88L);
                        bitmap.Save(stream, jpeg, options);
                        string base64 = Convert.ToBase64String(stream.ToArray());
                        PostLauncherJson("{\"action\":\"gameCapture\","
                            + "\"dataUrl\":\"data:image/jpeg;base64," + base64 + "\"}");
                    }
                    SetStatus("已抓取原神窗口，正在识别资源…", UiColors.Gold, false);
                }
            }
            catch (Exception ex)
            {
                PostCaptureError("抓取原神窗口失败：" + ex.Message);
            }
        }

        /* ---------------- 实时抓图（识图弹窗打开期间每秒一帧） ---------------- */

        private void StartLiveCapture()
        {
            StopLiveCapture();
            liveCaptureStopped = false;
            liveCaptureWindowLogged = false;
            liveCaptureMisses = 0;
            liveCaptureTimer = new System.Windows.Forms.Timer();
            liveCaptureTimer.Interval = 1000;
            liveCaptureTimer.Tick += delegate { CaptureLiveFrame(); };
            liveCaptureTimer.Start();
            SetStatus("实时识图中，正在抓取原神画面…", UiColors.Gold, false);
            CaptureLiveFrame();
        }

        private void StopLiveCapture()
        {
            if (liveCaptureTimer != null)
            {
                liveCaptureTimer.Stop();
                liveCaptureTimer.Dispose();
                liveCaptureTimer = null;
            }
        }

        /// <summary>实时预览只走 PrintWindow，不抢焦点；独占全屏通常抓不到，会提示切换窗口化。</summary>
        private void CaptureLiveFrame()
        {
            if (liveCaptureStopped)
            {
                return;
            }
            try
            {
                IntPtr handle = FindGameWindow();
                if (handle == IntPtr.Zero)
                {
                    liveCaptureMisses++;
                    if (liveCaptureMisses < 15)
                    {
                        SetStatus("等待原神窗口…（请进入游戏画面）", UiColors.Gold, false);
                        return;
                    }
                    AppendLog("[抓图] 没有找到原神窗口；匹配进程：" + DescribeGenshinProcesses());
                    FailLiveCapture("没有找到原神窗口，请先进入游戏画面（需窗口化或无边框模式）");
                    return;
                }
                if (!liveCaptureWindowLogged)
                {
                    uint pid;
                    GetWindowThreadProcessId(handle, out pid);
                    AppendLog("[抓图] 找到原神窗口 PID " + pid);
                    liveCaptureWindowLogged = true;
                }
                if (IsIconic(handle))
                {
                    liveCaptureMisses++;
                    if (liveCaptureMisses < 15)
                    {
                        SetStatus("原神窗口已最小化，等待窗口还原…", UiColors.Gold, false);
                        return;
                    }
                    FailLiveCapture("原神窗口已最小化，请先还原窗口再识图");
                    return;
                }
                liveCaptureMisses = 0;

                Bitmap bitmap = CaptureGameBitmap(handle);
                if (bitmap == null)
                {
                    FailLiveCapture("读取原神画面失败，请把游戏切换为窗口化或无边框模式后重试");
                    return;
                }
                using (bitmap)
                {
                    if (IsBlank(bitmap))
                    {
                        FailLiveCapture("无法实时抓取原神画面，请把游戏切换为窗口化或无边框模式（独占全屏不支持实时预览）");
                        return;
                    }

                    using (MemoryStream stream = new MemoryStream())
                    {
                        ImageCodecInfo jpeg = FindJpegCodec();
                        EncoderParameters options = new EncoderParameters(1);
                        options.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 72L);
                        bitmap.Save(stream, jpeg, options);
                        string base64 = Convert.ToBase64String(stream.ToArray());
                        PostLauncherJson("{\"action\":\"gameCaptureFrame\","
                            + "\"dataUrl\":\"data:image/jpeg;base64," + base64 + "\"}");
                    }
                }
            }
            catch (Exception ex)
            {
                FailLiveCapture("实时抓取原神窗口失败：" + ex.Message);
            }
        }

        private void FailLiveCapture(string text)
        {
            liveCaptureStopped = true;
            StopLiveCapture();
            string safe = text.Replace("\\", "\\\\").Replace("\"", "\\\"");
            PostLauncherJson("{\"action\":\"gameCaptureError\",\"live\":true,\"message\":\""
                + safe + "\"}");
            SetStatus(text, UiColors.Red, true);
        }

        private IntPtr FindGameWindow()
        {
            Process[] processes;
            try
            {
                processes = Process.GetProcesses();
            }
            catch
            {
                return IntPtr.Zero;
            }

            IntPtr best = IntPtr.Zero;
            int bestArea = 0;
            int selfId = Process.GetCurrentProcess().Id;

            // 先按已知的游戏进程名查找，避免读取 ProcessName 时因权限不足被跳过
            string[] knownNames = { "YuanShen", "GenshinImpact", "Genshin Impact" };
            foreach (string knownName in knownNames)
            {
                Process[] named;
                try
                {
                    named = Process.GetProcessesByName(knownName);
                }
                catch
                {
                    continue;
                }
                foreach (Process process in named)
                {
                    try
                    {
                        if (process.Id != selfId)
                        {
                            CheckGameProcess(process, ref best, ref bestArea);
                        }
                    }
                    catch
                    {
                        // 进程退出或无权限时忽略
                    }
                    finally
                    {
                        process.Dispose();
                    }
                }
            }
            if (best != IntPtr.Zero)
            {
                return best;
            }

            // 兜底：只匹配 yuanshen / genshinimpact，并排除启动器自身（南空提瓦特小助手）
            foreach (Process process in processes)
            {
                try
                {
                    if (process.Id == selfId)
                    {
                        continue;
                    }
                    string name;
                    try
                    {
                        name = process.ProcessName.ToLowerInvariant();
                    }
                    catch
                    {
                        continue;
                    }
                    if (name.Contains("southair") || name.Contains("南空提瓦特小助手"))
                    {
                        continue;
                    }
                    if (!name.Contains("yuanshen") && !name.Contains("genshinimpact"))
                    {
                        continue;
                    }
                    CheckGameProcess(process, ref best, ref bestArea);
                }
                catch
                {
                    // 进程退出或无权限时忽略
                }
                finally
                {
                    process.Dispose();
                }
            }
            return best;
        }

        /** 取进程面积最大的可见窗口；MainWindowHandle 为 0 时也能兜底。 */
        private void CheckGameProcess(Process process, ref IntPtr best, ref int bestArea)
        {
            IntPtr handle = FindLargestWindow(process.Id);
            if (handle == IntPtr.Zero)
            {
                handle = process.MainWindowHandle;
            }
            if (handle == IntPtr.Zero)
            {
                return;
            }
            RECT rect;
            if (!GetWindowRect(handle, out rect))
            {
                return;
            }
            int area = (rect.Right - rect.Left) * (rect.Bottom - rect.Top);
            if (area > bestArea)
            {
                bestArea = area;
                best = handle;
            }
        }

        /** 用 BitBlt 从窗口客户区抓取画面；对原神的 DirectX 窗口比 PrintWindow 可靠。 */
        private Bitmap CaptureGameBitmap(IntPtr handle)
        {
            RECT rect;
            if (!GetClientRect(handle, out rect))
            {
                return null;
            }
            int width = rect.Right - rect.Left;
            int height = rect.Bottom - rect.Top;
            if (width <= 0 || height <= 0 || width > 8000 || height > 5000)
            {
                return null;
            }

            IntPtr srcDc = IntPtr.Zero;
            IntPtr memDc = IntPtr.Zero;
            IntPtr bmp = IntPtr.Zero;
            try
            {
                srcDc = GetDC(handle);
                if (srcDc == IntPtr.Zero)
                {
                    return null;
                }
                memDc = CreateCompatibleDC(srcDc);
                if (memDc == IntPtr.Zero)
                {
                    return null;
                }
                bmp = CreateCompatibleBitmap(srcDc, width, height);
                if (bmp == IntPtr.Zero)
                {
                    return null;
                }
                SelectObject(memDc, bmp);
                if (!BitBlt(memDc, 0, 0, width, height, srcDc, 0, 0, SrcCopy))
                {
                    return null;
                }

                Bitmap bitmap = new Bitmap(width, height);
                using (Graphics graphics = Graphics.FromImage(bitmap))
                {
                    IntPtr hdc = graphics.GetHdc();
                    try
                    {
                        BitBlt(hdc, 0, 0, width, height, memDc, 0, 0, SrcCopy);
                    }
                    finally
                    {
                        graphics.ReleaseHdc(hdc);
                    }
                }
                return bitmap;
            }
            finally
            {
                if (bmp != IntPtr.Zero)
                {
                    DeleteObject(bmp);
                }
                if (memDc != IntPtr.Zero)
                {
                    DeleteDC(memDc);
                }
                if (srcDc != IntPtr.Zero)
                {
                    ReleaseDC(handle, srcDc);
                }
            }
        }

        /** 枚举属于指定进程的可见顶层窗口，返回面积最大的一个。 */
        private IntPtr FindLargestWindow(int processId)
        {
            IntPtr best = IntPtr.Zero;
            int bestArea = 0;
            EnumWindows(delegate(IntPtr handle, IntPtr lParam)
            {
                uint pid;
                GetWindowThreadProcessId(handle, out pid);
                if ((int)pid != processId || !IsWindowVisible(handle))
                {
                    return true;
                }
                RECT rect;
                if (!GetWindowRect(handle, out rect))
                {
                    return true;
                }
                int width = rect.Right - rect.Left;
                int height = rect.Bottom - rect.Top;
                if (width <= 0 || height <= 0)
                {
                    return true;
                }
                int area = width * height;
                if (area > bestArea)
                {
                    bestArea = area;
                    best = handle;
                }
                return true;
            }, IntPtr.Zero);
            return best;
        }

        /** 抓图失败时把当前匹配到的原神相关进程写进日志，便于排查。 */
        private string DescribeGenshinProcesses()
        {
            List<string> names = new List<string>();
            int selfId = Process.GetCurrentProcess().Id;
            try
            {
                foreach (Process process in Process.GetProcesses())
                {
                    try
                    {
                        if (process.Id == selfId)
                        {
                            continue;
                        }
                        string name = process.ProcessName;
                        string lower = name.ToLowerInvariant();
                        if (lower.Contains("southair") || lower.Contains("南空提瓦特小助手"))
                        {
                            continue;
                        }
                        if (lower.Contains("yuanshen") || lower.Contains("genshinimpact"))
                        {
                            names.Add(name + "(" + process.Id + ")");
                        }
                    }
                    finally
                    {
                        process.Dispose();
                    }
                }
            }
            catch
            {
                // 忽略枚举失败
            }
            return names.Count > 0 ? string.Join(", ", names.ToArray()) : "无";
        }

        /// <summary>PrintWindow 失败时通常得到整幅纯黑，用采样比例判断。</summary>
        private bool IsBlank(Bitmap bitmap)
        {
            int stepX = Math.Max(1, bitmap.Width / 24);
            int stepY = Math.Max(1, bitmap.Height / 16);
            int total = 0;
            int dark = 0;
            int bright = 0;
            for (int y = 0; y < bitmap.Height; y += stepY)
            {
                for (int x = 0; x < bitmap.Width; x += stepX)
                {
                    Color color = bitmap.GetPixel(x, y);
                    total++;
                    if (color.R < 10 && color.G < 10 && color.B < 10)
                    {
                        dark++;
                    }
                    else if (color.R > 245 && color.G > 245 && color.B > 245)
                    {
                        bright++;
                    }
                }
            }
            return total > 0 && (dark * 100 / total >= 97 || bright * 100 / total >= 97);
        }

        private ImageCodecInfo FindJpegCodec()
        {
            foreach (ImageCodecInfo codec in ImageCodecInfo.GetImageEncoders())
            {
                if (codec.FormatID == ImageFormat.Jpeg.Guid)
                {
                    return codec;
                }
            }
            return ImageCodecInfo.GetImageEncoders()[0];
        }

        private void PostLauncherJson(string json)
        {
            if (!webInitialized)
            {
                return;
            }
            if (InvokeRequired)
            {
                try
                {
                    BeginInvoke(new Action(delegate { PostLauncherJson(json); }));
                }
                catch
                {
                    // 窗口已关闭时忽略
                }
                return;
            }
            try
            {
                webView.CoreWebView2.PostWebMessageAsJson(json);
            }
            catch
            {
                // 页面已关闭时忽略
            }
        }

        private void PostCaptureError(string text)
        {
            string safe = text.Replace("\\", "\\\\").Replace("\"", "\\\"");
            PostLauncherJson("{\"action\":\"gameCaptureError\",\"message\":\"" + safe + "\"}");
            SetStatus(text, UiColors.Red, true);
        }

        /* ---------------- 抽卡链接自动获取 ---------------- */

        /** 页面点击「从本机自动读取」：先扫日志，再扫 webCaches，都没有就提示是否启用代理 */
        private void StartGachaAutoLookup()
        {
            Task.Run(new Action(delegate
            {
                string url = null;
                string source = null;
                try
                {
                    url = gachaUrlScanner.FindFromLogs();
                    if (url != null)
                    {
                        source = "本机日志";
                    }
                    else
                    {
                        url = gachaUrlScanner.FindFromWebCaches();
                        if (url != null)
                        {
                            source = "webCaches 缓存";
                        }
                    }
                }
                catch (Exception ex)
                {
                    AppendLog("扫描抽卡链接失败：" + ex.Message);
                }
                if (url != null)
                {
                    PostGachaUrl(url, source);
                }
                else
                {
                    PostLauncherJson("{\"action\":\"gachaUrlProxyPrompt\"}");
                }
            }));
        }

        private void PostGachaUrl(string url, string source)
        {
            // authkey 是账号凭证：只回传给页面，不写日志、不落盘
            AppendLog("已获取抽卡记录链接（来源：" + source + "），authkey 未写入日志");
            PostLauncherJson("{\"action\":\"gachaUrlResult\",\"url\":\"" + JsonEscape(url)
                + "\",\"sourceText\":\"" + JsonEscape(source) + "\"}");
        }

        private void PostGachaError(string text)
        {
            PostLauncherJson("{\"action\":\"gachaUrlError\",\"message\":\"" + JsonEscape(text) + "\"}");
        }

        private string JsonEscape(string text)
        {
            return text == null ? "" : text.Replace("\\", "\\\\").Replace("\"", "\\\"");
        }

        /** 兜底：启动本地代理，让游戏重新打开抽卡记录页时把带 authkey 的 URL 送过来 */
        private void StartGachaProxy()
        {
            StopGachaProxy(false);
            try
            {
                gachaProxy = new LocalGachaProxy(delegate(string url) { OnGachaProxyCaptured(url); },
                    delegate(string text) { AppendLog(text); });
                gachaProxy.Start();
                PostLauncherJson("{\"action\":\"gachaUrlProxyStarted\",\"port\":" + gachaProxy.Port + "}");
                AppendLog("代理模式已启动（127.0.0.1:" + gachaProxy.Port + "），等待游戏打开抽卡记录");
                gachaProxyTimeout = new System.Threading.Timer(delegate
                {
                    if (gachaProxy == null)
                    {
                        return;
                    }
                    StopGachaProxy(false);
                    PostGachaError("代理模式等待超时：请在游戏内重新打开「抽卡记录」页面后重试");
                }, null, 120000, Timeout.Infinite);
            }
            catch (Exception ex)
            {
                StopGachaProxy(false);
                PostGachaError("代理模式启动失败：" + ex.Message);
            }
        }

        private void OnGachaProxyCaptured(string url)
        {
            System.Threading.Timer timer = gachaProxyTimeout;
            if (timer != null)
            {
                timer.Dispose();
                gachaProxyTimeout = null;
            }
            StopGachaProxy(false);
            PostGachaUrl(url, "代理模式");
        }

        private void StopGachaProxy(bool notify)
        {
            System.Threading.Timer timer = gachaProxyTimeout;
            gachaProxyTimeout = null;
            if (timer != null)
            {
                timer.Dispose();
            }
            if (gachaProxy != null)
            {
                try
                {
                    gachaProxy.Stop();
                }
                catch
                {
                    // 代理已结束时忽略
                }
                gachaProxy = null;
                AppendLog("已关闭抽卡链接代理并恢复系统代理设置");
            }
            if (notify)
            {
                PostLauncherJson("{\"action\":\"gachaProxyStopped\"}");
            }
        }

        private System.Threading.Timer gachaProxyTimeout;

        private async void NavigateView(string view)
        {
            if (!webInitialized)
            {
                return;
            }
            try
            {
                string script = "(function(){return window.SG_LAUNCHER ? SG_LAUNCHER.nav('"
                    + view + "') : false;})()";
                string result = await webView.ExecuteScriptAsync(script);
                if (result == "true")
                {
                    SetActiveNav(view);
                }
            }
            catch
            {
                // 页面尚未登录或正在刷新时忽略
            }
        }

        private void SetActiveNav(string view)
        {
            foreach (KeyValuePair<string, SideButton> entry in navButtons)
            {
                entry.Value.Active = entry.Key == view;
                entry.Value.Invalidate();
            }
        }

        private void SetStatus(string text, Color color, bool starting)
        {
            if (statusText == null)
            {
                return;
            }
            statusText.Text = text;
            statusText.ForeColor = starting ? color : UiColors.TextDim;
            statusDot.ForeColor = color;
        }

        private void ShowError(string message)
        {
            if (closing)
            {
                return;
            }
            pollTimer.Stop();
            serviceReady = false;
            SetStatus("启动失败", UiColors.Red, true);
            loadingPanel.Visible = true;
            loadingPanel.BringToFront();
            webView.Visible = false;
            loadingTitle.Text = "启动失败";
            loadingHint.Visible = false;
            progressBar.Visible = false;
            errorLabel.Visible = true;
            errorLabel.Text = message + Environment.NewLine + Environment.NewLine + TailLog(6);
            errorActions.Visible = true;
            loadingCard.Height = 260;
            CenterLoadingCard();
            AppendLog("启动失败：" + message);
            KillJava();
        }

        private void RestartService(object sender, EventArgs e)
        {
            if (webInitialized)
            {
                try
                {
                    webView.CoreWebView2.Navigate("about:blank");
                }
                catch
                {
                    // 忽略
                }
            }
            KillJava();
            StartService(true);
        }

        private void RefreshPage(object sender, EventArgs e)
        {
            if (webInitialized && serviceReady)
            {
                try
                {
                    webView.CoreWebView2.Reload();
                }
                catch
                {
                    // 忽略
                }
            }
        }

        /* ---------------- 检查更新 ---------------- */

        private string LocalVersionPath
        {
            get { return Path.Combine(baseDir, "version.json"); }
        }

        private string ReadLocalVersion()
        {
            return ReadLocalVersionField("\"version\"\\s*:\\s*\"([^\"]+)\"");
        }

        private string ReadLocalCommit()
        {
            return ReadLocalVersionField("\"commit\"\\s*:\\s*\"([a-fA-F0-9]+)\"");
        }

        private string ReadLocalLauncherCommit()
        {
            return ReadLocalVersionField("\"launcher\"\\s*:\\s*\"([a-fA-F0-9]+)\"");
        }

        private string ReadLocalVersionField(string pattern)
        {
            try
            {
                if (!File.Exists(LocalVersionPath))
                {
                    return "";
                }
                string json = File.ReadAllText(LocalVersionPath, Encoding.UTF8);
                Match match = Regex.Match(json, pattern);
                return match.Success ? match.Groups[1].Value : "";
            }
            catch
            {
                return "";
            }
        }

        private void WriteLocalVersion(string commit, string launcherCommit)
        {
            try
            {
                string version = ReadLocalVersion();
                if (version.Length == 0)
                {
                    version = "1.5.0";
                }
                if (commit.Length == 0)
                {
                    commit = ReadLocalCommit();
                }
                if (launcherCommit.Length == 0)
                {
                    launcherCommit = ReadLocalLauncherCommit();
                }
                string json = "{\"version\":\"" + version + "\",\"commit\":\"" + commit
                    + "\",\"launcher\":\"" + launcherCommit
                    + "\",\"built\":\"" + DateTime.Now.ToString("yyyy-MM-ddTHH:mm:ssK") + "\"}";
                File.WriteAllText(LocalVersionPath, json, new UTF8Encoding(false));
            }
            catch (Exception ex)
            {
                AppendLog("写入 version.json 失败：" + ex.Message);
            }
        }

        private static string ShortCommit(string commit)
        {
            return commit.Length > 7 ? commit.Substring(0, 7) : commit;
        }

        /** 本地与 Release 标签都按短提交号比较，避免长度与大小写差异 */
        private static bool SameCommit(string local, string remote)
        {
            if (local.Length == 0 || remote.Length == 0)
            {
                return false;
            }
            int length = Math.Min(7, Math.Min(local.Length, remote.Length));
            return string.Equals(local.Substring(0, length), remote.Substring(0, length),
                StringComparison.OrdinalIgnoreCase);
        }

        private void ResetStatus()
        {
            if (serviceReady)
            {
                SetStatus("本地服务运行中 · 端口 " + port, UiColors.Green, false);
            }
            else
            {
                SetStatus("正在启动本地服务…", UiColors.Gold, true);
            }
        }

        /** 更新通道统一设置：TLS 1.2、关闭 Expect:100、放宽并发连接 */
        private static void PrepareUpdateNetwork()
        {
            try
            {
                // 旧版 .NET Framework 默认可能不带 TLS 1.2，GitHub 会直接断开
                ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072;
            }
            catch
            {
                // 不支持时保持默认协议
            }
            try
            {
                ServicePointManager.Expect100Continue = false;
                if (ServicePointManager.DefaultConnectionLimit < 8)
                {
                    ServicePointManager.DefaultConnectionLimit = 8;
                }
            }
            catch
            {
                // 个别精简运行时没有这些开关
            }
        }

        /** 单次 HTTP 请求；超时是必须的，否则被墙的 IP 会卡很久才报错 */
        private static string FetchText(string url, string accept, string method, string postBody)
        {
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create(url);
            request.UserAgent = UpdateUserAgent;
            request.Accept = accept;
            request.Method = method;
            request.AllowAutoRedirect = true;
            request.Timeout = 12000;
            request.ReadWriteTimeout = 15000;
            request.KeepAlive = false;
            if (postBody != null)
            {
                byte[] bytes = Encoding.UTF8.GetBytes(postBody);
                request.ContentType = "application/json; charset=utf-8";
                request.ContentLength = bytes.Length;
                using (Stream stream = request.GetRequestStream())
                {
                    stream.Write(bytes, 0, bytes.Length);
                }
            }
            using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
            using (Stream stream = response.GetResponseStream())
            using (StreamReader reader = new StreamReader(stream, Encoding.UTF8))
            {
                return reader.ReadToEnd();
            }
        }

        /** 单个地址失败后退避重试一次；镜像偶发 5xx 时比直接失败划算 */
        private static string FetchTextWithRetry(string url, string accept, string method, string postBody)
        {
            Exception last = null;
            for (int attempt = 0; attempt < 2; attempt++)
            {
                try
                {
                    return FetchText(url, accept, method, postBody);
                }
                catch (Exception ex)
                {
                    last = ex;
                    Thread.Sleep(400 * (attempt + 1));
                }
            }
            throw last;
        }

        /** 由标签推出资产地址：Release 资产名固定，不依赖 API 返回的 JSON */
        private static ReleaseInfo ReleaseFromTag(string tag)
        {
            if (!tag.StartsWith("build-", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException("最新 Release 标签不是 build-<commit> 格式");
            }
            ReleaseInfo info = new ReleaseInfo();
            info.Tag = tag;
            info.Commit = tag.Substring("build-".Length);
            string baseUrl = RepoDownloadBase + tag + "/";
            info.AssetUrl = baseUrl + "SouthAirGenshin.jar";
            info.LauncherUrl = baseUrl + "SouthAirLauncher.exe";
            return info;
        }

        private static ReleaseInfo ParseGitHubApi(string json)
        {
            Match tag = Regex.Match(json, "\"tag_name\"\\s*:\\s*\"([^\"]+)\"");
            if (!tag.Success)
            {
                throw new InvalidOperationException("GitHub 接口没有返回版本标签");
            }
            ReleaseInfo info = ReleaseFromTag(tag.Groups[1].Value);
            /* 资产名可能包含中文，browser_download_url 是百分号编码，所以只按后缀匹配 */
            Match asset = Regex.Match(json, "\"browser_download_url\"\\s*:\\s*\"([^\"]+\\.jar)\"");
            if (asset.Success)
            {
                info.AssetUrl = asset.Groups[1].Value;
            }
            Match launcher = Regex.Match(json,
                "\"browser_download_url\"\\s*:\\s*\"([^\"]+\\.exe)\"");
            if (launcher.Success)
            {
                info.LauncherUrl = launcher.Groups[1].Value;
            }
            return info;
        }

        private static ReleaseInfo ParseAtomFeed(string xml)
        {
            Match entry = Regex.Match(xml,
                "<id>tag:github\\.com,2008:Repository/\\d+/([^<]+)</id>");
            if (!entry.Success)
            {
                throw new InvalidOperationException("Release 订阅源里没有版本标签");
            }
            return ReleaseFromTag(entry.Groups[1].Value.Trim());
        }

        private static ReleaseInfo ParseCloudRelease(string json)
        {
            Match tag = Regex.Match(json, "\"tag\"\\s*:\\s*\"([^\"]+)\"");
            if (!tag.Success)
            {
                throw new InvalidOperationException("中转服务没有返回版本标签");
            }
            ReleaseInfo info = ReleaseFromTag(tag.Groups[1].Value);
            Match jar = Regex.Match(json, "\"jarUrl\"\\s*:\\s*\"([^\"]+)\"");
            if (jar.Success)
            {
                info.AssetUrl = UnescapeJsonUrl(jar.Groups[1].Value);
            }
            Match exe = Regex.Match(json, "\"exeUrl\"\\s*:\\s*\"([^\"]+)\"");
            if (exe.Success)
            {
                info.LauncherUrl = UnescapeJsonUrl(exe.Groups[1].Value);
            }
            return info;
        }

        private static string UnescapeJsonUrl(string value)
        {
            return value.Replace("\\/", "/").Replace("\\u0026", "&");
        }

        /** 读取最新 Release：自建中转 → GitHub 接口 → 订阅源 → 镜像订阅源 */
        private static ReleaseInfo FetchLatestRelease()
        {
            PrepareUpdateNetwork();
            List<string> errors = new List<string>();

            try
            {
                string json = FetchTextWithRetry(CloudUpdateUrl, "application/json", "POST",
                    "{\"action\":\"release\"}");
                return ParseCloudRelease(json);
            }
            catch (Exception ex)
            {
                errors.Add("中转服务：" + ex.Message);
            }

            try
            {
                string json = FetchTextWithRetry(RepoLatestRelease,
                    "application/vnd.github+json", "GET", null);
                return ParseGitHubApi(json);
            }
            catch (Exception ex)
            {
                errors.Add("GitHub 接口：" + ex.Message);
            }

            try
            {
                string xml = FetchTextWithRetry(RepoAtomFeed, "application/atom+xml", "GET", null);
                return ParseAtomFeed(xml);
            }
            catch (Exception ex)
            {
                errors.Add("GitHub 订阅源：" + ex.Message);
            }

            foreach (string prefix in UpdateMirrorPrefixes)
            {
                try
                {
                    string xml = FetchTextWithRetry(prefix + RepoAtomFeed,
                        "application/atom+xml", "GET", null);
                    return ParseAtomFeed(xml);
                }
                catch (Exception ex)
                {
                    errors.Add(prefix + "：" + ex.Message);
                }
            }

            throw new InvalidOperationException(
                "无法连接更新服务器，已尝试中转、GitHub 与镜像。" + Environment.NewLine
                    + string.Join(Environment.NewLine, errors.ToArray()) + Environment.NewLine
                    + Environment.NewLine
                    + "可以稍后重试、开着代理再试，或到 Release 页手动下载覆盖。");
        }

        /** 下载更新文件：直连失败自动换镜像，并用校验函数挡住镜像的错误页 */
        private static void DownloadAsset(string url, string target, Func<string, bool> validator)
        {
            PrepareUpdateNetwork();
            List<string> candidates = new List<string>();
            if (url.StartsWith("http", StringComparison.OrdinalIgnoreCase))
            {
                candidates.Add(url);
            }
            if (url.IndexOf("github.com/", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                foreach (string prefix in UpdateMirrorPrefixes)
                {
                    candidates.Add(prefix + url);
                }
            }

            List<string> errors = new List<string>();
            foreach (string candidate in candidates)
            {
                for (int attempt = 0; attempt < 2; attempt++)
                {
                    try
                    {
                        if (File.Exists(target))
                        {
                            File.Delete(target);
                        }
                        DownloadOnce(candidate, target);
                        if (validator != null && !validator(target))
                        {
                            throw new InvalidOperationException("文件校验未通过");
                        }
                        return;
                    }
                    catch (Exception ex)
                    {
                        errors.Add(candidate + "：" + ex.Message);
                        Thread.Sleep(300 * (attempt + 1));
                    }
                }
            }

            if (File.Exists(target))
            {
                try
                {
                    File.Delete(target);
                }
                catch
                {
                    // 临时文件删不掉也不影响下次重试
                }
            }
            throw new InvalidOperationException(
                "更新文件下载失败，已尝试 " + candidates.Count + " 个下载地址。"
                    + Environment.NewLine + string.Join(Environment.NewLine, errors.ToArray()));
        }

        private static void DownloadOnce(string url, string target)
        {
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create(url);
            request.UserAgent = UpdateUserAgent;
            request.Accept = "*/*";
            request.AllowAutoRedirect = true;
            request.Timeout = 15000;
            request.ReadWriteTimeout = 60000;
            request.KeepAlive = false;
            using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
            using (Stream input = response.GetResponseStream())
            using (FileStream output = new FileStream(target, FileMode.Create, FileAccess.Write))
            {
                byte[] buffer = new byte[81920];
                int read;
                while ((read = input.Read(buffer, 0, buffer.Length)) > 0)
                {
                    output.Write(buffer, 0, read);
                }
            }
        }

        /** Spring Boot 的可执行 jar 本身就是 zip，能打开即可视为下载完整 */
        private static bool IsValidJar(string path)
        {
            try
            {
                if (!File.Exists(path) || new FileInfo(path).Length < 1024 * 1024)
                {
                    return false;
                }
                using (System.IO.Compression.ZipArchive archive =
                    System.IO.Compression.ZipFile.OpenRead(path))
                {
                    return archive.Entries.Count > 0;
                }
            }
            catch
            {
                return false;
            }
        }

        private async void CheckUpdate(object sender, EventArgs e)
        {
            if (updateBusy)
            {
                return;
            }
            updateBusy = true;
            bool applied = false;
            try
            {
                SetStatus("正在检查更新…", UiColors.Gold, true);
                ReleaseInfo release = await Task.Run(() => FetchLatestRelease());
                string localCommit = ReadLocalCommit();
                bool jarCurrent = SameCommit(localCommit, release.Commit);
                // Release 里带 .exe 资产时才检查启动器本体，旧版本发布不受影响
                bool exeCurrent = release.LauncherUrl.Length == 0
                    || SameCommit(ReadLocalLauncherCommit(), release.Commit);

                if (jarCurrent && exeCurrent)
                {
                    MessageBox.Show(this,
                        "当前已是最新版本。" + Environment.NewLine + Environment.NewLine
                            + "本地提交：" + ShortCommit(localCommit) + Environment.NewLine
                            + "最新发布：" + release.Tag,
                        "检查更新", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return;
                }

                string localText = localCommit.Length > 0
                    ? ShortCommit(localCommit) : "未记录（旧版绿色包）";
                StringBuilder detail = new StringBuilder();
                if (!jarCurrent)
                {
                    detail.Append("将下载新的南空提瓦特小助手.jar 并替换，随后自动重启本地服务；"
                        + Environment.NewLine);
                }
                if (!exeCurrent)
                {
                    detail.Append("将同时更新启动器本体，更新后需要重新打开启动器生效；"
                        + Environment.NewLine);
                }
                DialogResult answer = MessageBox.Show(this,
                    "发现新版本：" + release.Tag + Environment.NewLine
                        + "本地提交：" + localText + " → 最新提交：" + ShortCommit(release.Commit)
                        + Environment.NewLine + Environment.NewLine
                        + detail
                        + "data 目录与配置都会保留。" + Environment.NewLine + Environment.NewLine
                        + "现在下载并更新吗？",
                    "发现新版本", MessageBoxButtons.YesNo, MessageBoxIcon.Question);
                if (answer != DialogResult.Yes)
                {
                    return;
                }

                SetStatus("正在下载更新…", UiColors.Gold, true);
                bool exeUpdated = false;

                if (!exeCurrent)
                {
                    string tempExe = Path.Combine(baseDir, "SouthAirLauncher.new.exe");
                    if (File.Exists(tempExe))
                    {
                        File.Delete(tempExe);
                    }
                    await Task.Run(delegate { DownloadAsset(release.LauncherUrl, tempExe, IsValidExe); });
                    if (!IsValidExe(tempExe))
                    {
                        File.Delete(tempExe);
                        throw new InvalidOperationException("下载的启动器校验失败，请稍后重试");
                    }
                    try
                    {
                        ApplyExeUpdate(tempExe);
                    }
                    catch (Exception ex)
                    {
                        throw new InvalidOperationException(
                            "启动器本体更新失败（可能被安全软件拦截）：" + ex.Message
                            + "。请关闭启动器后，用 Release 里的 SouthAirLauncher.exe 手动覆盖。", ex);
                    }
                    exeUpdated = true;
                }

                if (!jarCurrent)
                {
                    string temp = Path.Combine(baseDir, JarFileName + ".new");
                    if (File.Exists(temp))
                    {
                        File.Delete(temp);
                    }
                    await Task.Run(delegate { DownloadAsset(release.AssetUrl, temp, IsValidJar); });
                    if (!IsValidJar(temp))
                    {
                        File.Delete(temp);
                        throw new InvalidOperationException("下载的 jar 校验失败，请稍后重试");
                    }
                    ApplyJarUpdate(temp, release, exeUpdated ? release.Commit : "");
                }
                else if (exeUpdated)
                {
                    WriteLocalVersion(release.Commit, release.Commit);
                    SetStatus("启动器已更新", UiColors.Gold, false);
                }
                applied = true;

                if (exeUpdated)
                {
                    MessageBox.Show(this,
                        "启动器本体已更新，请关闭当前窗口并重新打开「南空提瓦特小助手」后生效。",
                        "更新完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                }
            }
            catch (WebException ex)
            {
                AppendLog("检查更新失败：" + ex.Message);
                MessageBox.Show(this,
                    "检查更新失败：" + ex.Message + Environment.NewLine + Environment.NewLine
                        + "如果 GitHub 仓库尚未设为公开，匿名访问会返回 404；"
                        + "把仓库改为 Public 后再试即可。",
                    "检查更新", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
            catch (Exception ex)
            {
                AppendLog("检查更新失败：" + ex.Message);
                MessageBox.Show(this, "检查更新失败：" + ex.Message,
                    "检查更新", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
            finally
            {
                updateBusy = false;
                if (!applied)
                {
                    ResetStatus();
                }
            }
        }

        /** 替换 jar 前先停服务并备份旧文件，替换失败时回滚到旧版本 */
        private void ApplyJarUpdate(string tempPath, ReleaseInfo release, string launcherCommit)
        {
            string jarPath = Path.Combine(baseDir, JarFileName);
            string backupPath = jarPath + ".bak";
            KillJava();
            // 更新前必须确保没有其它实例仍开着旧 jar，否则数据库连接会失败
            KillStaleServices();
            try
            {
                if (File.Exists(jarPath))
                {
                    File.Copy(jarPath, backupPath, true);
                    File.Delete(jarPath);
                }
                File.Move(tempPath, jarPath);
            }
            catch
            {
                try
                {
                    if (!File.Exists(jarPath) && File.Exists(backupPath))
                    {
                        File.Copy(backupPath, jarPath, true);
                    }
                }
                catch
                {
                    // 回滚失败时由上层提示，避免掩盖原始错误
                }
                throw;
            }

            WriteLocalVersion(release.Commit, launcherCommit);
            AppendLog("已更新到 " + release.Tag + "，旧 jar 备份为 " + Path.GetFileName(backupPath));
            SetStatus("更新完成，正在重启本地服务…", UiColors.Gold, true);
            RestartService(null, EventArgs.Empty);
        }

        /** 运行中的 exe 允许改名但禁止覆盖：改名成 .old，把新文件放回原位，下次启动清理 .old */
        private static void ApplyExeUpdate(string tempPath)
        {
            string exePath = Application.ExecutablePath;
            string backupPath = exePath + ".old";
            try
            {
                if (File.Exists(backupPath))
                {
                    try
                    {
                        File.Delete(backupPath);
                    }
                    catch
                    {
                        // 旧备份仍被占用时忽略，下面改名会失败并走统一提示
                    }
                }
                File.Move(exePath, backupPath);
                try
                {
                    File.Move(tempPath, exePath);
                }
                catch
                {
                    File.Move(backupPath, exePath);
                    throw;
                }
            }
            catch
            {
                try
                {
                    if (File.Exists(tempPath))
                    {
                        File.Delete(tempPath);
                    }
                }
                catch
                {
                    // 删除临时文件失败不影响提示
                }
                throw;
            }
        }

        /** 启动器是原生 PE 文件，检查大小与 MZ 头即可排除下载到错误内容 */
        private static bool IsValidExe(string path)
        {
            try
            {
                if (!File.Exists(path) || new FileInfo(path).Length < 60 * 1024)
                {
                    return false;
                }
                using (FileStream stream = File.OpenRead(path))
                {
                    byte[] head = new byte[2];
                    if (stream.Read(head, 0, 2) != 2)
                    {
                        return false;
                    }
                    return head[0] == 0x4D && head[1] == 0x5A;
                }
            }
            catch
            {
                return false;
            }
        }

        private sealed class ReleaseInfo
        {
            public string Tag = "";
            public string Commit = "";
            public string AssetUrl = "";
            public string LauncherUrl = "";
        }

        /* ---------------- 启动原神 ---------------- */

        private static readonly string[] GameExeNames = { "YuanShen.exe", "GenshinImpact.exe" };
        private static readonly string[] GameLauncherExeNames = { "HoYoPlay.exe", "launcher.exe" };
        private bool launchingGame;

        /** 启动原神：优先走官方启动器；找不到启动器再直接启动游戏本体 */
        private async void LaunchGenshin()
        {
            // 连点保护：同一次启动流程里只允许一个在跑，避免拉起两个游戏进程
            if (launchingGame)
            {
                return;
            }
            launchingGame = true;
            try
            {
                if (IsGenshinRunning())
                {
                    SetStatus("原神已在运行，无需重复启动", UiColors.Gold, false);
                    return;
                }

                string path = LoadGamePath();
                if (path == null || !File.Exists(path))
                {
                    SetStatus("正在搜索原神安装目录…", UiColors.Gold, false);
                    Cursor = Cursors.WaitCursor;
                    try
                    {
                        path = await Task.Run(() => FindGenshinExe());
                    }
                    finally
                    {
                        Cursor = Cursors.Default;
                    }
                    if (path == null)
                    {
                        SetStatus("未自动找到原神，请手动选择游戏程序", UiColors.Gold, false);
                        path = AskGameExe();
                        if (path == null)
                        {
                            return;
                        }
                    }
                    SaveGamePath(path);
                }

                StartGame(path);
            }
            finally
            {
                launchingGame = false;
            }
        }

        /** 直接启动游戏本体；只有启动失败时才退回官方启动器 */
        private void StartGame(string gameExe)
        {
            try
            {
                ProcessStartInfo info = new ProcessStartInfo(gameExe);
                info.WorkingDirectory = Path.GetDirectoryName(gameExe);
                info.UseShellExecute = true;
                Process.Start(info);
                AppendLog("启动原神：" + gameExe);
                SetStatus("已启动原神 · " + Path.GetFileName(gameExe), UiColors.Green, false);
            }
            catch (Exception ex)
            {
                // 游戏本体拉不起来时，再尝试打开米哈游启动器
                string launcher = FindGameLauncher(gameExe);
                if (launcher != null)
                {
                    try
                    {
                        ProcessStartInfo viaLauncher = new ProcessStartInfo(launcher);
                        viaLauncher.WorkingDirectory = Path.GetDirectoryName(launcher);
                        viaLauncher.UseShellExecute = true;
                        Process.Start(viaLauncher);
                        AppendLog("直接启动失败，已打开米哈游启动器：" + launcher);
                        SetStatus("已打开米哈游启动器 · 请在启动器里点「开始游戏」", UiColors.Gold, false);
                        return;
                    }
                    catch
                    {
                        // 启动器也失败时走下面的统一提示
                    }
                }
                SetStatus("启动原神失败：" + ex.Message, UiColors.Red, true);
                SaveGamePath(null);
            }
        }

        /** 游戏本体上层目录里找官方启动器：HoYoPlay 装机时 HoYoPlay.exe / launcher.exe 就在附近 */
        private static string FindGameLauncher(string gameExe)
        {
            try
            {
                string dir = Path.GetDirectoryName(gameExe);
                for (int level = 0; level < 4 && dir != null; level += 1)
                {
                    foreach (string name in GameLauncherExeNames)
                    {
                        string candidate = Path.Combine(dir, name);
                        if (File.Exists(candidate))
                        {
                            return candidate;
                        }
                    }
                    dir = Path.GetDirectoryName(dir);
                }
            }
            catch
            {
                // 路径异常时退回直接启动
            }
            return null;
        }

        private static bool IsGenshinRunning()
        {
            foreach (string name in new[] { "YuanShen", "GenshinImpact" })
            {
                try
                {
                    if (Process.GetProcessesByName(name).Length > 0)
                    {
                        return true;
                    }
                }
                catch
                {
                    // 读取进程列表失败时按未运行处理
                }
            }
            return false;
        }

        private string GamePathFile()
        {
            return Path.Combine(dataDir, "genshin-path.txt");
        }

        private string LoadGamePath()
        {
            try
            {
                string file = GamePathFile();
                if (!File.Exists(file))
                {
                    return null;
                }
                string text = File.ReadAllText(file, Encoding.UTF8).Trim();
                return text.Length == 0 ? null : text;
            }
            catch
            {
                return null;
            }
        }

        private void SaveGamePath(string path)
        {
            try
            {
                string file = GamePathFile();
                if (path == null)
                {
                    if (File.Exists(file))
                    {
                        File.Delete(file);
                    }
                    return;
                }
                Directory.CreateDirectory(dataDir);
                File.WriteAllText(file, path, Encoding.UTF8);
            }
            catch
            {
                // 保存失败不影响本次启动
            }
        }

        /** 注册表（米哈游 / HoYoPlay）与各盘常见安装目录，只检查固定路径，不做全盘递归 */
        private string FindGenshinExe()
        {
            string fromRegistry = FindGenshinInRegistry();
            if (fromRegistry != null)
            {
                return fromRegistry;
            }
            foreach (string dir in CandidateGameDirs())
            {
                string hit = ProbeGameDir(dir);
                if (hit != null)
                {
                    return hit;
                }
            }
            // 常见目录都没有时，再做一次限深搜索（装在自定义目录里的情况）
            return ScanDrivesForGame();
        }

        private const int ScanMaxDepth = 4;
        private const int ScanBudgetMs = 8000;

        /** 限深扫描时跳过的系统/大型目录，避免拖慢或陷入无意义遍历 */
        private static readonly HashSet<string> ScanSkip = new HashSet<string>(
            StringComparer.OrdinalIgnoreCase)
        {
            "Windows", "$Recycle.Bin", "System Volume Information", "node_modules", ".git",
            "ProgramData", "Recovery", "PerfLogs", "Users", "Program Files",
            "Program Files (x86)", "Intel", "AMD", "NVIDIA", "MSOCache", "Config.Msi",
            "$WinREAgent"
        };

        private static string ScanDrivesForGame()
        {
            Stopwatch watch = Stopwatch.StartNew();
            foreach (DriveInfo drive in DriveInfo.GetDrives())
            {
                if (drive.DriveType != DriveType.Fixed && drive.DriveType != DriveType.Removable)
                {
                    continue;
                }
                string hit = ScanTree(drive.RootDirectory.FullName, watch);
                if (hit != null)
                {
                    return hit;
                }
                if (watch.ElapsedMilliseconds >= ScanBudgetMs)
                {
                    break;
                }
            }
            return null;
        }

        private static string ScanTree(string root, Stopwatch watch)
        {
            Queue<ScanNode> queue = new Queue<ScanNode>();
            queue.Enqueue(new ScanNode(root, 0));
            while (queue.Count > 0)
            {
                if (watch.ElapsedMilliseconds >= ScanBudgetMs)
                {
                    return null;
                }
                ScanNode node = queue.Dequeue();
                foreach (string exe in GameExeNames)
                {
                    string direct = Path.Combine(node.Dir, exe);
                    if (File.Exists(direct))
                    {
                        return direct;
                    }
                }
                if (node.Depth > ScanMaxDepth)
                {
                    continue;
                }
                string[] subDirs;
                try
                {
                    subDirs = Directory.GetDirectories(node.Dir);
                }
                catch
                {
                    continue;
                }
                foreach (string sub in subDirs)
                {
                    string name = Path.GetFileName(sub);
                    if (ScanSkip.Contains(name))
                    {
                        continue;
                    }
                    if (name.Equals("Genshin Impact Game", StringComparison.OrdinalIgnoreCase))
                    {
                        string hit = ProbeGameDir(sub);
                        if (hit != null)
                        {
                            return hit;
                        }
                    }
                    queue.Enqueue(new ScanNode(sub, node.Depth + 1));
                }
            }
            return null;
        }

        private class ScanNode
        {
            public readonly string Dir;
            public readonly int Depth;

            public ScanNode(string dir, int depth)
            {
                Dir = dir;
                Depth = depth;
            }
        }

        private string FindGenshinInRegistry()
        {
            string[] roots = { @"SOFTWARE\miHoYo", @"SOFTWARE\WOW6432Node\miHoYo", @"Software\miHoYo" };
            RegistryKey[] hives = { Registry.LocalMachine, Registry.CurrentUser };
            foreach (RegistryKey hive in hives)
            {
                foreach (string root in roots)
                {
                    try
                    {
                        using (RegistryKey key = hive.OpenSubKey(root))
                        {
                            if (key == null)
                            {
                                continue;
                            }
                            foreach (string sub in key.GetSubKeyNames())
                            {
                                string hit = ProbeRegistryKey(key, sub);
                                if (hit != null)
                                {
                                    return hit;
                                }
                            }
                        }
                    }
                    catch
                    {
                        // 无权访问或键不存在时继续
                    }
                }
            }
            return null;
        }

        private static string ProbeRegistryKey(RegistryKey parent, string sub)
        {
            try
            {
                using (RegistryKey key = parent.OpenSubKey(sub))
                {
                    if (key == null)
                    {
                        return null;
                    }
                    foreach (string valueName in key.GetValueNames())
                    {
                        string text = Convert.ToString(key.GetValue(valueName)).Trim();
                        if (text.Length == 0)
                        {
                            continue;
                        }
                        string hit = ProbeGameDir(text);
                        if (hit != null)
                        {
                            return hit;
                        }
                    }
                }
            }
            catch
            {
                // 忽略单个键的读取失败
            }
            return null;
        }

        private static IEnumerable<string> CandidateGameDirs()
        {
            List<string> dirs = new List<string>();
            string programFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string programFilesX86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            dirs.Add(Path.Combine(programFiles, "Genshin Impact"));
            dirs.Add(Path.Combine(programFiles, "HoYoPlay", "games", "Genshin Impact"));
            dirs.Add(Path.Combine(programFilesX86, "Genshin Impact"));
            dirs.Add(Path.Combine(localApp, "Programs", "Genshin Impact"));
            dirs.Add(Path.Combine(localApp, "miHoYo", "Genshin Impact"));
            try
            {
                foreach (DriveInfo drive in DriveInfo.GetDrives())
                {
                    if (drive.DriveType != DriveType.Fixed && drive.DriveType != DriveType.Removable)
                    {
                        continue;
                    }
                    string root = drive.RootDirectory.FullName;
                    dirs.Add(Path.Combine(root, "Genshin Impact"));
                    dirs.Add(Path.Combine(root, "Games", "Genshin Impact"));
                    dirs.Add(Path.Combine(root, "Program Files", "Genshin Impact"));
                    dirs.Add(Path.Combine(root, "原神"));
                }
            }
            catch
            {
                // 枚举磁盘失败时只用固定目录
            }
            return dirs;
        }

        /** 传入目录或 exe 路径，返回可执行的原神游戏程序 */
        private static string ProbeGameDir(string raw)
        {
            string path = raw.Trim().Trim('"');
            if (path.Length < 3)
            {
                return null;
            }
            if (path.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
            {
                return File.Exists(path) && IsGameExe(Path.GetFileName(path)) ? path : null;
            }
            foreach (string exe in GameExeNames)
            {
                string direct = Path.Combine(path, exe);
                if (File.Exists(direct))
                {
                    return direct;
                }
                string nested = Path.Combine(path, "Genshin Impact Game", exe);
                if (File.Exists(nested))
                {
                    return nested;
                }
            }
            return null;
        }

        private static bool IsGameExe(string name)
        {
            foreach (string exe in GameExeNames)
            {
                if (name.Equals(exe, StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }
            return false;
        }

        private string AskGameExe()
        {
            using (OpenFileDialog dialog = new OpenFileDialog())
            {
                dialog.Title = "选择原神的游戏程序";
                dialog.Filter = "原神游戏程序 (YuanShen.exe;GenshinImpact.exe)|YuanShen.exe;GenshinImpact.exe|所有程序 (*.exe)|*.exe";
                dialog.CheckFileExists = true;
                dialog.FileName = "YuanShen.exe";
                if (dialog.ShowDialog(this) != DialogResult.OK)
                {
                    return null;
                }
                if (!IsGameExe(Path.GetFileName(dialog.FileName)))
                {
                    MessageBox.Show(this, "请选择 Genshin Impact Game 目录下的 YuanShen.exe 或 GenshinImpact.exe。",
                        "路径不正确", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return null;
                }
                return dialog.FileName;
            }
        }

        private void OpenDataFolder(object sender, EventArgs e)
        {
            Directory.CreateDirectory(dataDir);
            try
            {
                Process.Start("explorer.exe", "\"" + dataDir + "\"");
            }
            catch
            {
                // 忽略资源管理器异常
            }
        }

        private void OpenLog(object sender, EventArgs e)
        {
            try
            {
                if (!File.Exists(logPath))
                {
                    AppendLog("启动器日志已创建。");
                }
                Process.Start("notepad.exe", "\"" + logPath + "\"");
            }
            catch
            {
                // 忽略
            }
        }

        private void KillJava()
        {
            try
            {
                if (javaProcess != null && !javaProcess.HasExited)
                {
                    javaProcess.Kill();
                    javaProcess.WaitForExit(3000);
                }
            }
            catch
            {
                // 进程可能已退出
            }
            javaProcess = null;
            serviceReady = false;
        }

        /**
         * 结束所有用本目录 jar 启动的 java 进程。
         *
         * <p>启动器重启或自动更新后可能留下脱离管理的旧服务，它仍占着 H2 数据库（AUTO_SERVER），
         * 新进程再去连就会报 NoClassDefFoundError 而启动失败。这里只结束命令行包含本目录 jar 路径的进程。</p>
         */
        private void KillStaleServices()
        {
            string jarPath = Path.Combine(baseDir, JarFileName);
            try
            {
                using (System.Management.ManagementObjectSearcher searcher =
                    new System.Management.ManagementObjectSearcher(
                        "SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name='java.exe' OR Name='javaw.exe'"))
                {
                    foreach (System.Management.ManagementObject item in searcher.Get())
                    {
                        string commandLine = item["CommandLine"] as string;
                        if (string.IsNullOrEmpty(commandLine)
                            || commandLine.IndexOf(jarPath, StringComparison.OrdinalIgnoreCase) < 0)
                        {
                            continue;
                        }
                        int pid = Convert.ToInt32(item["ProcessId"]);
                        if (javaProcess != null && javaProcess.Id == pid)
                        {
                            continue;
                        }
                        try
                        {
                            using (Process stale = Process.GetProcessById(pid))
                            {
                                stale.Kill();
                                stale.WaitForExit(3000);
                                AppendLog("已结束残留的本地服务进程：" + pid);
                            }
                        }
                        catch
                        {
                            // 进程可能已经退出
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                AppendLog("清理残留本地服务失败：" + ex.Message);
            }
        }

        /** 选一个可用端口：优先 25380，被其它程序占用就顺延找空位，全部占用返回 0 */
        private static int ResolvePort()
        {
            if (!PortOpen(PreferredPort))
            {
                return PreferredPort;
            }
            for (int candidate = PreferredPort + 1; candidate <= PreferredPort + PortSearchSpan; candidate++)
            {
                if (!PortOpen(candidate))
                {
                    return candidate;
                }
            }
            return 0;
        }

        private static bool PortOpen(int port)
        {
            try
            {
                using (TcpClient client = new TcpClient())
                {
                    client.Connect("127.0.0.1", port);
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }

        private void AppendLog(string line)
        {
            lock (logLock)
            {
                try
                {
                    File.AppendAllText(logPath,
                        DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + line + Environment.NewLine,
                        Encoding.UTF8);
                }
                catch
                {
                    // 日志失败不影响运行
                }
            }
        }

        private string TailLog(int lines)
        {
            try
            {
                if (!File.Exists(logPath))
                {
                    return "";
                }
                string[] all = File.ReadAllLines(logPath, Encoding.UTF8);
                int start = Math.Max(0, all.Length - lines);
                StringBuilder builder = new StringBuilder();
                for (int i = start; i < all.Length; i += 1)
                {
                    builder.AppendLine(all[i]);
                }
                return builder.ToString().Trim();
            }
            catch
            {
                return "";
            }
        }

        /* ------------------------------ 窗口行为 ------------------------------ */

        private void DragArea_MouseDown(object sender, MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Left)
            {
                ReleaseCapture();
                SendMessage(Handle, 0xA1, (IntPtr)2, IntPtr.Zero);
            }
        }

        private void ToggleMaximize()
        {
            if (WindowState == FormWindowState.Maximized)
            {
                WindowState = FormWindowState.Normal;
            }
            else
            {
                MaximizedBounds = Screen.FromControl(this).WorkingArea;
                WindowState = FormWindowState.Maximized;
            }
        }

        private void LauncherForm_FormClosing(object sender, FormClosingEventArgs e)
        {
            closing = true;
            StopGachaProxy(false);
            if (pollTimer != null)
            {
                pollTimer.Stop();
            }
            KillJava();
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == 0x0084) // WM_NCHITTEST
            {
                base.WndProc(ref m);
                if ((int)m.Result == 1)
                {
                    long value = m.LParam.ToInt64();
                    int x = (int)(value & 0xFFFF);
                    int y = (int)((value >> 16) & 0xFFFF);
                    Point point = PointToClient(new Point(x, y));
                    int edge = 6;
                    bool left = point.X <= edge;
                    bool right = point.X >= ClientSize.Width - edge;
                    bool top = point.Y <= edge;
                    bool bottom = point.Y >= ClientSize.Height - edge;
                    if (top && left) m.Result = (IntPtr)13;
                    else if (top && right) m.Result = (IntPtr)14;
                    else if (bottom && left) m.Result = (IntPtr)16;
                    else if (bottom && right) m.Result = (IntPtr)17;
                    else if (left) m.Result = (IntPtr)10;
                    else if (right) m.Result = (IntPtr)11;
                    else if (top) m.Result = (IntPtr)12;
                    else if (bottom) m.Result = (IntPtr)15;
                }
                return;
            }
            base.WndProc(ref m);
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ClassStyle |= 0x20000; // CS_DROPSHADOW
                return cp;
            }
        }

        [DllImport("user32.dll")]
        private static extern uint GetDpiForSystem();

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr handle, int attribute, ref int value, int size);

        [DllImport("user32.dll")]
        private static extern bool ReleaseCapture();

        [DllImport("user32.dll")]
        private static extern bool PrintWindow(IntPtr handle, IntPtr hdc, uint flags);

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr handle, out RECT rect);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr handle);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr handle);

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        private const uint SrcCopy = 0x00CC0020;

        [DllImport("user32.dll")]
        private static extern IntPtr GetDC(IntPtr handle);

        [DllImport("user32.dll")]
        private static extern int ReleaseDC(IntPtr handle, IntPtr hdc);

        [DllImport("user32.dll")]
        private static extern bool GetClientRect(IntPtr handle, out RECT rect);

        [DllImport("gdi32.dll")]
        private static extern IntPtr CreateCompatibleDC(IntPtr hdc);

        [DllImport("gdi32.dll")]
        private static extern IntPtr CreateCompatibleBitmap(IntPtr hdc, int width, int height);

        [DllImport("gdi32.dll")]
        private static extern IntPtr SelectObject(IntPtr hdc, IntPtr obj);

        [DllImport("gdi32.dll")]
        private static extern bool BitBlt(IntPtr dest, int x, int y, int width, int height,
            IntPtr src, int srcX, int srcY, uint rop);

        [DllImport("gdi32.dll")]
        private static extern bool DeleteObject(IntPtr obj);

        [DllImport("gdi32.dll")]
        private static extern bool DeleteDC(IntPtr hdc);

        [DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr handle, int message, IntPtr wParam, IntPtr lParam);

        private delegate bool EnumWindowsProc(IntPtr handle, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr handle, out uint processId);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr handle);
    }

    /* ============================ 米游社 Cookie 整理 ============================ */

    /**
     * 从内嵌登录窗口的 Cookie 里挑出接口需要的登录票据。
     *
     * <p>米游社网页登录后会在 .mihoyo.com 上写入 ltuid / ltoken 或 _v2 版本，
     * 这里按域名去重合并，只要凑齐 uid 与 token 就能用，其余统计类 Cookie 不带。</p>
     */
    internal static class MihoyoCookiePicker
    {
        /** 需要带回的 Cookie 名；v1 / v2 同时带上，兼容不同接口版本 */
        private static readonly string[] Names =
        {
            "ltuid", "ltoken", "ltuid_v2", "ltoken_v2",
            "cookie_token", "cookie_token_v2", "account_id", "account_id_v2",
            "stuid", "stoken", "mid"
        };

        public static string Build(List<CoreWebView2Cookie> cookies)
        {
            if (cookies == null || cookies.Count == 0)
            {
                return null;
            }
            Dictionary<string, string> picked = new Dictionary<string, string>();
            foreach (CoreWebView2Cookie cookie in cookies)
            {
                if (cookie == null || cookie.Name == null || cookie.Value == null)
                {
                    continue;
                }
                if (Array.IndexOf(Names, cookie.Name) < 0 || cookie.Value.Length == 0)
                {
                    continue;
                }
                picked[cookie.Name] = cookie.Value;
            }
            bool hasUid = picked.ContainsKey("ltuid") || picked.ContainsKey("account_id")
                || picked.ContainsKey("stuid");
            // 战绩 / 便笺接口只认 v1 的 ltoken / cookie_token；
            // 只有 v2 票据时不能算登录成功，否则窗口会在登录前就被关掉
            bool hasToken = picked.ContainsKey("ltoken") || picked.ContainsKey("cookie_token");
            if (!hasUid || !hasToken)
            {
                return null;
            }
            StringBuilder text = new StringBuilder();
            foreach (string name in Names)
            {
                string value;
                if (!picked.TryGetValue(name, out value))
                {
                    continue;
                }
                if (text.Length > 0)
                {
                    text.Append("; ");
                }
                text.Append(name).Append('=').Append(value);
            }
            return text.ToString();
        }
    }

    /* ============================ 抽卡链接自动获取 ============================ */

    /**
     * 从本机游戏日志 / webCaches 中查找带 authkey 的抽卡记录链接。
     *
     * <p>sink：游戏内打开「抽卡记录」时，日志会写入
     * {@code OnGetWebViewPageFinish:https://webstatic...authkey=...#/log}；
     * 日志被滚动覆盖时，退回游戏安装目录下 webCaches 的 data_2 缓存里再找一次。</p>
     */
    internal sealed class GachaUrlScanner
    {
        private static readonly Regex HeaderUrl = new Regex(
            "OnGetWebViewPageFinish\\s*:\\s*(https?://[^\\s\"'<>]+)", RegexOptions.Compiled);
        private static readonly Regex AnyUrl = new Regex(
            "https?://[^\\s\"'<>\\x00]+", RegexOptions.Compiled);
        private static readonly Regex GameDataDir = new Regex(
            "([A-Za-z]:\\\\[^\\r\\n\"']{0,260}?(?:GenshinImpact_Data|YuanShen_Data|StarRail_Data))",
            RegexOptions.Compiled);

        /** authkey 官方约 24 小时失效，这里留 4 小时余量，避免把缓存里的旧链接自动填进输入框 */
        private const long AUTHKEY_TTL_SECONDS = 20L * 3600;

        public string FindFromLogs()
        {
            string best = null;
            long bestTs = -1;
            foreach (string log in LogCandidates())
            {
                string text = ReadTail(log, 2L * 1024 * 1024);
                if (string.IsNullOrEmpty(text))
                {
                    continue;
                }
                DateTime modified;
                try
                {
                    modified = File.GetLastWriteTime(log);
                }
                catch
                {
                    modified = DateTime.MinValue;
                }
                List<string> urls = CollectGachaUrls(HeaderUrl, text);
                urls.AddRange(CollectGachaUrls(AnyUrl, text));
                foreach (string url in urls)
                {
                    long timestamp = TimestampOf(url);
                    if (!IsFresh(timestamp, modified))
                    {
                        continue;
                    }
                    if (timestamp > bestTs)
                    {
                        bestTs = timestamp;
                        best = url;
                    }
                }
            }
            return best;
        }

        public string FindFromWebCaches()
        {
            string best = null;
            long bestTs = 0;
            foreach (string log in LogCandidates())
            {
                string text = ReadTail(log, 1024 * 1024);
                if (string.IsNullOrEmpty(text))
                {
                    continue;
                }
                MatchCollection matches = GameDataDir.Matches(text);
                for (int i = matches.Count - 1; i >= 0; i -= 1)
                {
                    List<string> urls = ScanWebCaches(matches[i].Groups[1].Value);
                    foreach (string url in urls)
                    {
                        long timestamp = TimestampOf(url);
                        // 缓存里可能留着几周前的旧链接，必须按 timestamp 过滤
                        if (!IsFresh(timestamp, DateTime.MinValue))
                        {
                            continue;
                        }
                        if (timestamp > bestTs)
                        {
                            bestTs = timestamp;
                            best = url;
                        }
                    }
                }
            }
            return best;
        }

        private static IEnumerable<string> LogCandidates()
        {
            string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            // 国服 / 国际服原神（Unity 日志）
            yield return Path.Combine(home, "AppData", "LocalLow", "miHoYo", "原神", "output_log.txt");
            yield return Path.Combine(home, "AppData", "LocalLow", "miHoYo", "Genshin Impact", "output_log.txt");
            // 星穹铁道
            yield return Path.Combine(home, "AppData", "LocalLow", "miHoYo", "Star Rail", "Player.log");
            yield return Path.Combine(home, "AppData", "LocalLow", "Cognosphere", "Star Rail", "Player.log");
            // 云原神
            yield return Path.Combine(home, "AppData", "Local", "miHoYo", "GenshinImpactCloudGame",
                "config", "logs", "MiHoYoSDK.log");
        }

        private static List<string> ScanWebCaches(string dataDir)
        {
            List<string> found = new List<string>();
            try
            {
                string cacheRoot = Path.Combine(dataDir, "webCaches");
                if (!Directory.Exists(cacheRoot))
                {
                    return found;
                }
                List<string> files = new List<string>();
                foreach (string version in Directory.GetDirectories(cacheRoot))
                {
                    string file = Path.Combine(version, "Cache", "Cache_Data", "data_2");
                    if (File.Exists(file))
                    {
                        files.Add(file);
                    }
                }
                files.Sort();
                int checkedFiles = 0;
                for (int i = files.Count - 1; i >= 0 && checkedFiles < 3; i -= 1, checkedFiles += 1)
                {
                    string text = ReadBytesAsText(files[i], 32L * 1024 * 1024);
                    if (text == null)
                    {
                        continue;
                    }
                    found.AddRange(CollectGachaUrls(AnyUrl, text));
                }
            }
            catch
            {
                // 缓存目录不可读时直接跳过
            }
            return found;
        }

        private static List<string> CollectGachaUrls(Regex regex, string text)
        {
            List<string> urls = new List<string>();
            MatchCollection matches = regex.Matches(text);
            for (int i = 0; i < matches.Count; i += 1)
            {
                string value = matches[i].Groups.Count > 1
                    ? matches[i].Groups[1].Value : matches[i].Value;
                value = value.Trim().TrimEnd(')', '"', '\'', ',', ';');
                if (IsGachaUrl(value))
                {
                    urls.Add(value);
                }
            }
            return urls;
        }

        /** 链接里的 timestamp 参数（authkey 生成时间） */
        private static long TimestampOf(string url)
        {
            if (url == null)
            {
                return 0;
            }
            Match match = Regex.Match(url, "[?&]timestamp=(\\d{6,12})");
            if (!match.Success)
            {
                return 0;
            }
            long value;
            return long.TryParse(match.Groups[1].Value, out value) ? value : 0;
        }

        /**
         * 只接受较新的 authkey：链接带 timestamp 时按它判断；
         * 没有 timestamp 的老格式只在日志文件最近更新过时才采信。
         */
        private static bool IsFresh(long timestamp, DateTime logModified)
        {
            long now = DateTimeOffset.Now.ToUnixTimeSeconds();
            if (timestamp > 0)
            {
                return timestamp <= now + 3600 && now - timestamp <= AUTHKEY_TTL_SECONDS;
            }
            return logModified != DateTime.MinValue
                && (DateTime.Now - logModified).TotalSeconds <= AUTHKEY_TTL_SECONDS;
        }

        private static bool IsGachaUrl(string url)
        {
            if (url == null)
            {
                return false;
            }
            string lower = url.ToLowerInvariant();
            if (!lower.Contains("authkey="))
            {
                return false;
            }
            return lower.Contains("webview_gacha") || lower.Contains("game_biz=hk4e_")
                || lower.Contains("game_biz=hkrpg_") || lower.Contains("gacha_info")
                || lower.Contains("gacha_record");
        }

        private static string ReadTail(string path, long maxBytes)
        {
            try
            {
                if (!File.Exists(path))
                {
                    return null;
                }
                using (FileStream stream = new FileStream(path, FileMode.Open, FileAccess.Read,
                           FileShare.ReadWrite))
                {
                    long length = stream.Length;
                    stream.Seek(Math.Max(0, length - maxBytes), SeekOrigin.Begin);
                    using (StreamReader reader = new StreamReader(stream, Encoding.UTF8))
                    {
                        return reader.ReadToEnd();
                    }
                }
            }
            catch
            {
                return null;
            }
        }

        private static string ReadBytesAsText(string path, long maxBytes)
        {
            try
            {
                using (FileStream stream = new FileStream(path, FileMode.Open, FileAccess.Read,
                           FileShare.ReadWrite))
                {
                    long length = Math.Min(stream.Length, maxBytes);
                    byte[] bytes = new byte[length];
                    int read = 0;
                    while (read < bytes.Length)
                    {
                        int count = stream.Read(bytes, read, bytes.Length - read);
                        if (count <= 0)
                        {
                            break;
                        }
                        read += count;
                    }
                    return Encoding.UTF8.GetString(bytes);
                }
            }
            catch
            {
                return null;
            }
        }
    }

    /**
     * 本地 HTTPS 代理兜底：只对米哈游域名做 TLS 中间人，抓到带 authkey 的请求后
     * 立即回传并关闭；其它域名原样隧道转发，不读内容。
     */
    internal sealed class LocalGachaProxy
    {
        private readonly Action<string> onUrl;
        private readonly Action<string> onStatus;
        private TcpListener listener;
        private Thread acceptThread;
        private volatile bool running;
        private readonly Dictionary<string, X509Certificate2> certificates =
            new Dictionary<string, X509Certificate2>();
        private readonly object certificateLock = new object();

        public int Port { get; private set; }

        public LocalGachaProxy(Action<string> onUrl, Action<string> onStatus)
        {
            this.onUrl = onUrl;
            this.onStatus = onStatus;
        }

        public void Start()
        {
            listener = new TcpListener(IPAddress.Loopback, 0);
            listener.Start();
            Port = ((IPEndPoint)listener.LocalEndpoint).Port;
            running = true;
            acceptThread = new Thread(AcceptLoop);
            acceptThread.IsBackground = true;
            acceptThread.Start();
            SystemProxy.Enable("127.0.0.1:" + Port);
        }

        public void Stop()
        {
            running = false;
            try
            {
                if (listener != null)
                {
                    listener.Stop();
                }
            }
            catch
            {
                // 已停止时忽略
            }
            SystemProxy.Restore();
        }

        private void AcceptLoop()
        {
            while (running)
            {
                try
                {
                    TcpClient client = listener.AcceptTcpClient();
                    Thread thread = new Thread(new ThreadStart(delegate { HandleClient(client); }));
                    thread.IsBackground = true;
                    thread.Start();
                }
                catch
                {
                    if (!running)
                    {
                        break;
                    }
                }
            }
        }

        private void HandleClient(TcpClient client)
        {
            try
            {
                client.ReceiveTimeout = 15000;
                client.SendTimeout = 15000;
                NetworkStream stream = client.GetStream();
                byte[] header = ReadHeader(stream);
                if (header == null)
                {
                    return;
                }
                string text = Encoding.ASCII.GetString(header);
                string firstLine = text.Split(new string[] { "\r\n" }, 2,
                    StringSplitOptions.None)[0];
                string[] parts = firstLine.Split(' ');
                if (parts.Length < 2 || !parts[0].Equals("CONNECT", StringComparison.OrdinalIgnoreCase))
                {
                    return;
                }

                string hostPort = parts[1];
                int colon = hostPort.LastIndexOf(':');
                string host = colon > 0 ? hostPort.Substring(0, colon) : hostPort;
                int port = colon > 0 ? int.Parse(hostPort.Substring(colon + 1)) : 443;

                byte[] established = Encoding.ASCII.GetBytes(
                    "HTTP/1.1 200 Connection Established\r\n\r\n");
                stream.Write(established, 0, established.Length);
                stream.Flush();

                if (IsHoyoHost(host))
                {
                    Mitm(client, stream, host, port);
                }
                else
                {
                    Tunnel(stream, host, port);
                }
            }
            catch
            {
                // 单条连接失败不影响后续抓取
            }
            finally
            {
                try
                {
                    client.Close();
                }
                catch
                {
                    // 已关闭时忽略
                }
            }
        }

        private static bool IsHoyoHost(string host)
        {
            string lower = host.ToLowerInvariant();
            return lower.Contains("webstatic") || lower.Contains("public-operation")
                || lower.EndsWith(".mihoyo.com") || lower.EndsWith(".hoyoverse.com");
        }

        private void Mitm(TcpClient client, NetworkStream stream, string host, int port)
        {
            try
            {
                using (SslStream ssl = new SslStream(stream, false))
                {
                    ssl.AuthenticateAsServer(GetCertificate(host), false, SslProtocols.Tls12, false);
                    byte[] header = ReadHeader(ssl);
                    if (header == null)
                    {
                        return;
                    }
                    string url = ExtractAuthUrl(Encoding.ASCII.GetString(header), host);
                    if (url != null && onUrl != null)
                    {
                        onUrl(url);
                    }
                    Relay(ssl, host, port, header);
                }
            }
            catch (Exception ex)
            {
                if (onStatus != null)
                {
                    onStatus("代理握手失败：" + ex.Message);
                }
            }
        }

        private static string ExtractAuthUrl(string request, string host)
        {
            Match match = Regex.Match(request, "^(?:GET|POST)\\s+(\\S+)\\s+HTTP/",
                RegexOptions.Multiline);
            if (!match.Success)
            {
                return null;
            }
            string target = match.Groups[1].Value;
            if (!target.Contains("authkey="))
            {
                return null;
            }
            return "https://" + host + (target.StartsWith("/") ? target : "/" + target);
        }

        private void Relay(SslStream clientSsl, string host, int port, byte[] header)
        {
            TcpClient upstream = new TcpClient();
            try
            {
                upstream.Connect(host, port);
                upstream.ReceiveTimeout = 8000;
                using (SslStream up = new SslStream(upstream.GetStream(), false,
                           delegate { return true; }))
                {
                    up.AuthenticateAsClient(host);
                    up.Write(header, 0, header.Length);
                    up.Flush();
                    byte[] buffer = new byte[8192];
                    while (true)
                    {
                        int read = up.Read(buffer, 0, buffer.Length);
                        if (read <= 0)
                        {
                            break;
                        }
                        clientSsl.Write(buffer, 0, read);
                        clientSsl.Flush();
                    }
                }
            }
            catch
            {
                // 上游读取失败时直接关闭
            }
            finally
            {
                try
                {
                    upstream.Close();
                }
                catch
                {
                    // 已关闭时忽略
                }
            }
        }

        private void Tunnel(NetworkStream client, string host, int port)
        {
            TcpClient upstream = new TcpClient();
            try
            {
                upstream.Connect(host, port);
                NetworkStream up = upstream.GetStream();
                Thread thread = new Thread(new ThreadStart(delegate
                {
                    try
                    {
                        CopyStream(up, client);
                    }
                    catch
                    {
                        // 任一端关闭即结束
                    }
                    finally
                    {
                        try
                        {
                            client.Close();
                        }
                        catch
                        {
                            // 已关闭时忽略
                        }
                    }
                }));
                thread.IsBackground = true;
                thread.Start();
                CopyStream(client, up);
            }
            catch
            {
                // 连接失败时直接关闭
            }
            finally
            {
                try
                {
                    upstream.Close();
                }
                catch
                {
                    // 已关闭时忽略
                }
            }
        }

        private static void CopyStream(Stream from, Stream to)
        {
            byte[] buffer = new byte[8192];
            while (true)
            {
                int read = from.Read(buffer, 0, buffer.Length);
                if (read <= 0)
                {
                    break;
                }
                to.Write(buffer, 0, read);
                to.Flush();
            }
        }

        private static byte[] ReadHeader(Stream stream)
        {
            MemoryStream data = new MemoryStream();
            byte[] one = new byte[1];
            while (data.Length < 16384)
            {
                int read = stream.Read(one, 0, 1);
                if (read <= 0)
                {
                    break;
                }
                data.Write(one, 0, 1);
                if (data.Length >= 4)
                {
                    byte[] all = data.ToArray();
                    int n = all.Length;
                    if (all[n - 4] == 13 && all[n - 3] == 10 && all[n - 2] == 13 && all[n - 1] == 10)
                    {
                        return all;
                    }
                }
            }
            return data.Length == 0 ? null : data.ToArray();
        }

        private X509Certificate2 GetCertificate(string host)
        {
            lock (certificateLock)
            {
                if (certificates.ContainsKey(host))
                {
                    return certificates[host];
                }
                RSACryptoServiceProvider rsa = new RSACryptoServiceProvider(2048);
                CertificateRequest request = new CertificateRequest("CN=" + host, rsa,
                    HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
                request.CertificateExtensions.Add(
                    new X509BasicConstraintsExtension(false, false, 0, false));
                request.CertificateExtensions.Add(
                    new X509KeyUsageExtension(X509KeyUsageFlags.DigitalSignature
                        | X509KeyUsageFlags.KeyEncipherment, false));
                X509Certificate2 cert = request.CreateSelfSigned(
                    DateTimeOffset.Now.AddDays(-1), DateTimeOffset.Now.AddDays(7));
                X509Certificate2 exportable = new X509Certificate2(cert.Export(X509ContentType.Pfx),
                    "", X509KeyStorageFlags.Exportable);
                certificates[host] = exportable;
                return exportable;
            }
        }
    }

    /**
     * 临时把当前用户的系统代理指向本地抓包端口；关闭代理后恢复原设置。
     * 只写 HKCU，不修改系统级配置，也不安装证书。
     */
    internal static class SystemProxy
    {
        private const string KeyPath = @"Software\Microsoft\Windows\CurrentVersion\Internet Settings";
        private static readonly object Sync = new object();
        private static bool active;
        private static object oldEnable;
        private static object oldServer;
        private static object oldOverride;

        public static void Enable(string server)
        {
            lock (Sync)
            {
                if (active)
                {
                    return;
                }
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(KeyPath, true))
                {
                    if (key == null)
                    {
                        return;
                    }
                    oldEnable = key.GetValue("ProxyEnable");
                    oldServer = key.GetValue("ProxyServer");
                    oldOverride = key.GetValue("ProxyOverride");
                    key.SetValue("ProxyEnable", 1, RegistryValueKind.DWord);
                    key.SetValue("ProxyServer", server, RegistryValueKind.String);
                    key.SetValue("ProxyOverride",
                        "localhost;127.*;10.*;172.16.*;172.17.*;172.18.*;172.19.*;172.20.*;"
                        + "172.21.*;172.22.*;172.23.*;172.24.*;172.25.*;172.26.*;172.27.*;"
                        + "172.28.*;172.29.*;172.30.*;172.31.*;192.168.*;<local>",
                        RegistryValueKind.String);
                    active = true;
                }
            }
            Notify();
        }

        public static void Restore()
        {
            lock (Sync)
            {
                if (!active)
                {
                    return;
                }
                active = false;
                try
                {
                    using (RegistryKey key = Registry.CurrentUser.OpenSubKey(KeyPath, true))
                    {
                        if (key == null)
                        {
                            return;
                        }
                        if (oldEnable != null)
                        {
                            key.SetValue("ProxyEnable", oldEnable, RegistryValueKind.DWord);
                        }
                        else
                        {
                            key.DeleteValue("ProxyEnable", false);
                        }
                        if (oldServer != null)
                        {
                            key.SetValue("ProxyServer", oldServer, RegistryValueKind.String);
                        }
                        else
                        {
                            key.DeleteValue("ProxyServer", false);
                        }
                        if (oldOverride != null)
                        {
                            key.SetValue("ProxyOverride", oldOverride, RegistryValueKind.String);
                        }
                        else
                        {
                            key.DeleteValue("ProxyOverride", false);
                        }
                    }
                }
                catch
                {
                    // 恢复失败时不影响退出
                }
            }
            Notify();
        }

        private static void Notify()
        {
            try
            {
                InternetSetOption(IntPtr.Zero, 39, IntPtr.Zero, 0); // SETTINGS_CHANGED
                InternetSetOption(IntPtr.Zero, 37, IntPtr.Zero, 0); // REFRESH
            }
            catch
            {
                // 通知失败时下次系统读取代理设置仍会生效
            }
        }

        [DllImport("wininet.dll", SetLastError = true)]
        private static extern bool InternetSetOption(IntPtr hInternet, int option,
            IntPtr buffer, int length);
    }

}
