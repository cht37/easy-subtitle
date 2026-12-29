using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("EZ Subtitle")]
[assembly: AssemblyProduct("EZ Subtitle")]
[assembly: AssemblyDescription("字幕工作台 · 桌面交互原型")]
[assembly: AssemblyVersion("0.4.0.0")]

namespace EZSubtitle {
    internal static class Program {
        [STAThread]
        private static int Main(string[] args) {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            bool testing = args.Length == 1 && args[0] == "--verify";
            using (var instance = new Mutex(false, @"Local\EZSubtitle.Studio.04")) {
                if (!testing && !instance.WaitOne(0)) {
                    // Only the first editor is allowed to write the project store.
                    foreach (var p in System.Diagnostics.Process.GetProcessesByName("EZ Subtitle")) {
                        if (p.Id == System.Diagnostics.Process.GetCurrentProcess().Id || p.MainWindowHandle == IntPtr.Zero) continue;
                        if (IsIconic(p.MainWindowHandle)) ShowWindow(p.MainWindowHandle, 9);
                        SetForegroundWindow(p.MainWindowHandle);
                        break;
                    }
                    return 0;
                }
                try { Application.Run(new Editor(testing)); }
                finally { if (!testing) instance.ReleaseMutex(); }
            }
            return Environment.ExitCode;
        }
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
        [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    }

    internal sealed partial class Editor : Form {
        // The virtual host resolves to one local directory. No server or loopback port is needed.
        const string HostName = "studio.ezsubtitle.example";
        const string Home = "https://" + HostName + "/index.html";
        readonly string root = AppDomain.CurrentDomain.BaseDirectory;
        readonly WebView2 view = new WebView2();
        readonly bool testing;
        CoreWebView2 web;
        bool ready, closing, allowClose, full;
        Rectangle previousBounds;
        FormWindowState previousState;
        int border = 4;

        public Editor(bool verify) {
            testing = verify;
            AutoScaleMode = AutoScaleMode.None;
            FormBorderStyle = FormBorderStyle.None;
            Text = "EZ Subtitle";
            BackColor = Color.FromArgb(39, 35, 37);
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            StartPosition = FormStartPosition.Manual;
            var area = Screen.FromPoint(Cursor.Position).WorkingArea;
            float scale;
            using (var g = CreateGraphics()) scale = g.DpiX / 96f;
            border = Math.Max(3, (int)(4 * scale));
            Size = Fit(1448, 908, scale, area);
            Location = new Point(area.Left + (area.Width - Width) / 2, area.Top + (area.Height - Height) / 2);
            if (!testing) {
                MinimumSize = Fit(976, 592, scale, area);
                if (area.Width < 1460 * scale || area.Height < 925 * scale) WindowState = FormWindowState.Maximized;
            } else {
                ShowInTaskbar = false;
                Opacity = 0;
                Size = new Size((int)(1448 * scale), (int)(908 * scale));
            }
            view.DefaultBackgroundColor = BackColor;
            view.Dock = DockStyle.Fill;
            Controls.Add(view);
            UpdateBorder();
            Shown += Init;
            Resize += delegate { UpdateBorder(); };
            FormClosing += Finish;
        }

        static Size Fit(int w, int h, float scale, Rectangle area) {
            return new Size(Math.Min(area.Width, (int)Math.Ceiling(w * scale)), Math.Min(area.Height, (int)Math.Ceiling(h * scale)));
        }

        protected override bool ShowWithoutActivation { get { return testing; } }
        protected override CreateParams CreateParams {
            get {
                var cp = base.CreateParams;
                cp.Style |= 0x00040000 | 0x00020000 | 0x00010000 | 0x00080000; // resize, minimize, maximize, system menu
                return cp;
            }
        }

        void UpdateBorder() {
            if (WindowState == FormWindowState.Minimized) return;
            bool max = WindowState == FormWindowState.Maximized;
            Padding = new Padding(max || full ? 0 : border);
            if (ready) {
                Notify(max ? "maximized" : "restored");
                FitViewport();
            }
        }
        void FitViewport() {
            if (view.ClientSize.Width < 50 || view.ClientSize.Height < 50) return;
            using (var g = CreateGraphics()) {
                double zoom = Math.Min(1, Math.Min(view.ClientSize.Width / 962d, view.ClientSize.Height / 582d) * 96 / g.DpiX);
                if (Math.Abs(view.ZoomFactor - zoom) > 0.001) view.ZoomFactor = zoom;
            }
        }

        [StructLayout(LayoutKind.Sequential)]
        struct Rect { public int left, top, right, bottom; }
        [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr handle);

        protected override void WndProc(ref Message m) {
            if (m.Msg == 0x0083 && m.WParam != IntPtr.Zero) { // WM_NCCALCSIZE
                if (!full && IsZoomed(m.HWnd)) {
                    var r = Screen.FromHandle(m.HWnd).WorkingArea;
                    Marshal.StructureToPtr(new Rect { left=r.Left, top=r.Top, right=r.Right, bottom=r.Bottom }, m.LParam, false);
                }
                m.Result = IntPtr.Zero;
                return;
            }
            if (m.Msg == 0x0084 && !full && WindowState == FormWindowState.Normal) { // WM_NCHITTEST
                var xy = m.LParam.ToInt64();
                var p = PointToClient(new Point((short)xy, (short)(xy >> 16)));
                bool l = p.X < border, r = p.X >= Width - border, t = p.Y < border, b = p.Y >= Height - border;
                int hit = t ? (l ? 13 : r ? 14 : 12) : b ? (l ? 16 : r ? 17 : 15) : l ? 10 : r ? 11 : 0;
                if (hit != 0) { m.Result = (IntPtr)hit; return; }
            }
            base.WndProc(ref m);
        }

        async void Init(object sender, EventArgs args) {
            try {
                string ui = Path.Combine(root, "ui");
                if (!File.Exists(Path.Combine(ui, "index.html"))) throw new FileNotFoundException("缺少 ui 文件夹。请先解压整个压缩包。");
                string profile = testing ? PrepareTest() :
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "EZ Subtitle", "WebView2");
                var env = await CoreWebView2Environment.CreateAsync(null, profile);
                if (IsDisposed) return;
                await view.EnsureCoreWebView2Async(env);
                if (IsDisposed) return;
                web = view.CoreWebView2;
                var settings = web.Settings;
                settings.IsStatusBarEnabled = false;
                settings.AreBrowserAcceleratorKeysEnabled = false;
                settings.IsZoomControlEnabled = false;
                settings.IsPinchZoomEnabled = false;
                settings.IsNonClientRegionSupportEnabled = true;
                settings.IsPasswordAutosaveEnabled = false;
                settings.IsGeneralAutofillEnabled = false;
                web.SetVirtualHostNameToFolderMapping(HostName, ui, CoreWebView2HostResourceAccessKind.Deny);
                web.NavigationStarting += (s, e) => { if (e.Uri != Home) e.Cancel = true; };
                web.NewWindowRequested += (s, e) => { e.Handled = true; };
                web.PermissionRequested += (s, e) => { e.State = CoreWebView2PermissionState.Deny; };
                web.WebMessageReceived += Command;
                web.DownloadStarting += SaveAs;
                web.DocumentTitleChanged += delegate { Text = web.DocumentTitle; };
                web.ContainsFullScreenElementChanged += delegate { SetFullScreen(web.ContainsFullScreenElement); };
                web.NavigationCompleted += async (s, e) => {
                    if (IsDisposed || closing) return;
                    if (!e.IsSuccess) { Fail(new Exception("无法启动工作台 " + e.WebErrorStatus)); return; }
                    ready = true;
                    UpdateBorder();
                    if (testing) await Verify();
                    else view.Focus();
                };
                web.Navigate(Home);
            } catch (Exception error) { Fail(error); }
        }

        void SetFullScreen(bool enter) {
            if (enter == full) return;
            full = enter;
            if (enter) {
                previousState = WindowState;
                var screen = Screen.FromControl(this);
                WindowState = FormWindowState.Normal;
                previousBounds = Bounds;
                Bounds = screen.Bounds;
            } else {
                Bounds = previousBounds;
                WindowState = previousState;
            }
            UpdateBorder();
        }

        void Command(object sender, CoreWebView2WebMessageReceivedEventArgs e) {
            if (e.Source != Home || closing) return;
            string name;
            try { name = e.TryGetWebMessageAsString(); } catch (ArgumentException) { return; }
            switch (name) {
                case "winMin": WindowState = FormWindowState.Minimized; break;
                case "winMax": WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized; break;
                case "winClose": BeginInvoke(new Action(Close)); break;
            }
        }

        void Notify(string message) {
            if (ready && !closing && !IsDisposed && web != null) web.PostWebMessageAsString(message);
        }

        void SaveAs(object sender, CoreWebView2DownloadStartingEventArgs e) {
            var op = e.DownloadOperation;
            var name = Path.GetFileName(e.ResultFilePath);
            var ext = Path.GetExtension(name).ToLowerInvariant();
            e.Handled = true;
            if (!op.Uri.StartsWith("blob:https://" + HostName + "/", StringComparison.Ordinal) ||
                !(ext == ".srt" || ext == ".ass" || ext == ".vtt" || ext == ".txt")) {
                e.Cancel = true;
                Notify("exportFailed");
                return;
            }
            var wait = e.GetDeferral();
            BeginInvoke(new Action(delegate {
                try {
                    if (testing) e.ResultFilePath = Path.Combine(testDir, "native-output" + ext);
                    else using (var dialog = new SaveFileDialog()) {
                        dialog.FileName = name;
                        dialog.DefaultExt = ext.Substring(1);
                        dialog.Filter = ext.Substring(1).ToUpperInvariant() + " 字幕文件|*" + ext;
                        dialog.Title = "导出字幕";
                        dialog.OverwritePrompt = true;
                        dialog.RestoreDirectory = true;
                        if (dialog.ShowDialog(this) != DialogResult.OK) { e.Cancel = true; return; }
                        if (!String.Equals(Path.GetExtension(dialog.FileName), ext, StringComparison.OrdinalIgnoreCase)) {
                            e.Cancel = true;
                            Notify("exportFailed");
                            return;
                        }
                        e.ResultFilePath = dialog.FileName;
                    }
                    op.StateChanged += delegate {
                        if (op.State == CoreWebView2DownloadState.Completed) Notify("exported");
                        if (op.State == CoreWebView2DownloadState.Interrupted) Notify("exportFailed");
                    };
                } catch (Exception) { e.Cancel = true; Notify("exportFailed"); }
                finally { wait.Complete(); }
            }));
        }

        async void Finish(object sender, FormClosingEventArgs e) {
            if (allowClose || !ready || testing || e.CloseReason == CloseReason.WindowsShutDown) return;
            e.Cancel = true;
            if (closing) return;
            closing = true;
            try {
                var save = web.ExecuteScriptAsync("document.activeElement?.blur();pausePlayback();persist()");
                if (await Task.WhenAny(save, Task.Delay(1800)) != save || await save != "true") {
                    if (MessageBox.Show(this, "项目未能自动保存。仍要退出吗？", "EZ Subtitle", MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes) {
                        closing = false;
                        return;
                    }
                }
            } catch { /* The renderer may have exited before this event. */ }
            allowClose = true;
            BeginInvoke(new Action(Close));
        }

        void Fail(Exception error) {
            if (IsDisposed) return;
            Environment.ExitCode = 1;
            if (testing) Report("FAIL " + error);
            else MessageBox.Show(this, "工作台无法启动。请确认压缩包已完整解压，并已安装 Microsoft Edge WebView2 Runtime。\n\n" + error.Message, "EZ Subtitle", MessageBoxButtons.OK, MessageBoxIcon.Error);
            allowClose = true;
            BeginInvoke(new Action(Close));
        }
    }
}
