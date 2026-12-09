using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class Polylogue : Form
{
    private static readonly Uri DefaultOrigin = new Uri("https://119.45.71.176/");
    private const string FontName = "Microsoft YaHei UI";

    private readonly string data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Polylogue");
    private readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill, Visible = true };
    private readonly float scale;
    private readonly Panel offlinePanel;
    private readonly Label offlineTitle;
    private readonly Label offlineDetail;
    private readonly Button retryButton;
    private HashSet<string> trustedCertSha256;
    private bool initialized;
    private ulong navigationId;
    private DateTime lastAuto = DateTime.MinValue;
    private readonly object runnerLock = new object();
    private Process runnerProcess;

    [STAThread]
    public static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        bool first;
        using (var instance = new Mutex(true, @"Local\Polylogue.Workbench.2", out first))
        {
            if (!first)
            {
                MessageBox.Show("Polylogue 已打开，请切换到现有窗口。", "Polylogue");
                return;
            }
            try { Application.Run(new Polylogue()); }
            finally { instance.ReleaseMutex(); }
        }
    }

    private int S(int v) { return (int)Math.Round(v * scale); }

    private Polylogue()
    {
        using (var g = CreateGraphics()) scale = g.DpiX / 96f;
        Text = "Polylogue 2.3 · 多人多 Agent 合作开发";
        Font = new Font(FontName, 9.5f);
        BackColor = Color.FromArgb(13, 16, 23);
        var area = Screen.PrimaryScreen.WorkingArea;
        ClientSize = new Size(Math.Min(S(1180), (int)(area.Width * 0.9)), Math.Min(S(820), (int)(area.Height * 0.88)));
        MinimumSize = new Size(Math.Min(S(800), area.Width), Math.Min(S(560), area.Height));
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (Exception) { }
        StartPosition = FormStartPosition.CenterScreen;

        offlinePanel = new Panel { Dock = DockStyle.Fill, BackColor = Color.FromArgb(13, 16, 23), Visible = false };
        offlineTitle = new Label
        {
            Text = "无法连接 Polylogue 服务",
            AutoSize = false,
            TextAlign = ContentAlignment.MiddleCenter,
            Font = new Font(FontName, 18f, FontStyle.Bold),
            ForeColor = Color.FromArgb(236, 239, 244),
        };
        offlineDetail = new Label
        {
            Text = "请检查网络连接或服务端 HTTPS 证书状态后重试。",
            AutoSize = false,
            TextAlign = ContentAlignment.MiddleCenter,
            Font = new Font(FontName, 10f),
            ForeColor = Color.FromArgb(148, 156, 170),
        };
        retryButton = new Button
        {
            Text = "重试",
            FlatStyle = FlatStyle.Flat,
            BackColor = Color.FromArgb(18, 150, 110),
            ForeColor = Color.White,
            Font = new Font(FontName, 10f, FontStyle.Bold),
            Cursor = Cursors.Hand,
        };
        retryButton.FlatAppearance.BorderSize = 0;
        retryButton.Click += Connect;

        offlinePanel.Controls.AddRange(new Control[] { offlineTitle, offlineDetail, retryButton });
        offlinePanel.Resize += (s, e) => LayoutOffline();

        Controls.Add(view);
        Controls.Add(offlinePanel);
        LayoutOffline();

        Shown += Connect;
        Shown += (s, e) => TryStartRunner();
    }

    private void LayoutOffline()
    {
        int w = offlinePanel.Width;
        int cy = offlinePanel.Height / 2;
        offlineTitle.SetBounds(S(24), cy - S(64), Math.Max(S(200), w - S(48)), S(38));
        offlineDetail.SetBounds(S(24), cy - S(20), Math.Max(S(200), w - S(48)), S(28));
        int bw = S(116), bh = S(38);
        retryButton.SetBounds((w - bw) / 2, cy + S(24), bw, bh);
    }

    private void ShowOffline(string detail)
    {
        offlineDetail.Text = string.IsNullOrEmpty(detail)
            ? "请检查网络连接或服务端 HTTPS 证书状态后重试。"
            : detail;
        view.Visible = false;
        offlinePanel.Visible = true;
        offlinePanel.BringToFront();
        retryButton.Enabled = true;
    }

    private void NavigateDefault()
    {
        view.CoreWebView2.Navigate(DefaultOrigin.AbsoluteUri);
    }

    private async void Connect(object sender, EventArgs args)
    {
        retryButton.Enabled = false;
        try
        {
            trustedCertSha256 = LoadTrustedCertFingerprints();
            if (initialized)
            {
                await view.CoreWebView2.ClearServerCertificateErrorActionsAsync();
                NavigateDefault();
                return;
            }
            Directory.CreateDirectory(data);
            var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(data, "WebView2"));
            await view.EnsureCoreWebView2Async(environment);
            var core = view.CoreWebView2;
            core.Settings.UserAgent += " PolylogueDesktop/2.3";
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsWebMessageEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.NavigationStarting += OnNavigation;
            core.ServerCertificateErrorDetected += OnServerCertificateError;
            core.BasicAuthenticationRequested += (s, e) => {
                Uri target;
                if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out target) || !SameOrigin(target, DefaultOrigin))
                {
                    e.Cancel = true;
                    return;
                }
                string user, pass;
                bool retry = (DateTime.UtcNow - lastAuto).TotalSeconds < 15;
                if (!retry && LoadCredential(out user, out pass))
                {
                    lastAuto = DateTime.UtcNow;
                    e.Response.UserName = user;
                    e.Response.Password = pass;
                    return;
                }
                if (retry) ClearCredential();
                if (PromptCredential(out user, out pass))
                {
                    e.Response.UserName = user;
                    e.Response.Password = pass;
                }
                else e.Cancel = true;
            };
            core.NewWindowRequested += (s, e) => {
                e.Handled = true;
                Uri target;
                if (Uri.TryCreate(e.Uri, UriKind.Absolute, out target) && SameOrigin(target, DefaultOrigin))
                    core.Navigate(target.AbsoluteUri);
            };
            core.NavigationCompleted += (s, e) => {
                if (e.NavigationId != navigationId) return;
                if (e.IsSuccess)
                {
                    offlinePanel.Visible = false;
                    view.Visible = true;
                }
                else if (e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                {
                    ShowOffline("无法连接到 " + DefaultOrigin.Host + "（" + e.WebErrorStatus + "），请检查网络或 HTTPS 证书。");
                }
                else if (offlinePanel.Visible) retryButton.Enabled = true;
            };
            initialized = true;
            NavigateDefault();
        }
        catch (Exception ex)
        {
            ShowOffline("WebView2 初始化失败：" + ex.Message);
        }
    }

    private void OnServerCertificateError(object sender, CoreWebView2ServerCertificateErrorDetectedEventArgs e)
    {
        Uri target;
        if (Uri.TryCreate(e.RequestUri, UriKind.Absolute, out target) &&
            SameOrigin(target, DefaultOrigin) &&
            trustedCertSha256.Count > 0 &&
            e.ServerCertificate != null)
        {
            try
            {
                using (var cert = e.ServerCertificate.ToX509Certificate2())
                using (var sha = SHA256.Create())
                {
                    var fp = BitConverter.ToString(sha.ComputeHash(cert.RawData)).Replace("-", "");
                    if (trustedCertSha256.Contains(fp))
                    {
                        e.Action = CoreWebView2ServerCertificateErrorAction.AlwaysAllow;
                        return;
                    }
                }
            }
            catch (Exception) { }
        }
        e.Action = CoreWebView2ServerCertificateErrorAction.Cancel;
    }

    private HashSet<string> LoadTrustedCertFingerprints()
    {
        var set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var paths = new[]
        {
            Path.Combine(data, "cert-sha256.txt"),
            Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "cert-sha256.txt"),
        };
        foreach (var path in paths)
        {
            try
            {
                if (!File.Exists(path)) continue;
                foreach (var rawLine in File.ReadAllLines(path))
                {
                    var line = rawLine.Trim();
                    if (line.Length == 0 || line.StartsWith("#")) continue;
                    var normalized = line.Replace(":", "").Replace(" ", "").Replace("-", "").ToUpperInvariant();
                    if (normalized.Length == 64 && Array.TrueForAll(normalized.ToCharArray(), Uri.IsHexDigit))
                        set.Add(normalized);
                }
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
        return set;
    }

    private string CredentialFile { get { return Path.Combine(data, "gateway.cred"); } }

    private bool LoadCredential(out string user, out string pass)
    {
        user = pass = null;
        try
        {
            if (!File.Exists(CredentialFile)) return false;
            var raw = ProtectedData.Unprotect(File.ReadAllBytes(CredentialFile), null, DataProtectionScope.CurrentUser);
            var parts = System.Text.Encoding.UTF8.GetString(raw).Split(new[] { '\n' }, 3);
            Uri origin;
            if (parts.Length != 3 || !Uri.TryCreate(parts[0].Trim(), UriKind.Absolute, out origin) ||
                !SameOrigin(origin, DefaultOrigin) || parts[1].Length == 0)
                return false;
            user = parts[1]; pass = parts[2];
            return true;
        }
        catch (Exception) { return false; }
    }

    private void ClearCredential()
    {
        try { File.Delete(CredentialFile); } catch (IOException) { }
    }

    private bool PromptCredential(out string user, out string pass)
    {
        user = pass = null;
        using (var form = new Form { Text = "网关登录", ClientSize = new Size(S(400), S(220)), Font = Font,
                   FormBorderStyle = FormBorderStyle.FixedDialog, StartPosition = FormStartPosition.CenterParent,
                   MaximizeBox = false, MinimizeBox = false })
        {
            var u = new TextBox { Left = S(14), Top = S(36), Width = S(372) };
            var p = new TextBox { Left = S(14), Top = S(94), Width = S(372), UseSystemPasswordChar = true };
            var remember = new CheckBox { Left = S(14), Top = S(128), Width = S(372), Checked = true,
                Text = "记住登录（加密保存在本机，下次自动登录）" };
            var ok = new Button { Left = S(280), Top = S(170), Width = S(106), Height = S(34), Text = "登录" };
            form.Controls.AddRange(new Control[] {
                new Label { Left = S(14), Top = S(12), Width = S(372), Text = "网关用户名" }, u,
                new Label { Left = S(14), Top = S(70), Width = S(372), Text = "网关密码" }, p, remember, ok });
            form.AcceptButton = ok;
            ok.Click += (s, e) => {
                if (u.Text.Length == 0 || p.Text.Length == 0) return;
                form.DialogResult = DialogResult.OK;
            };
            if (form.ShowDialog(this) != DialogResult.OK) return false;
            user = u.Text; pass = p.Text;
            if (remember.Checked)
            {
                try
                {
                    var bytes = ProtectedData.Protect(System.Text.Encoding.UTF8.GetBytes(DefaultOrigin.AbsoluteUri + "\n" + user + "\n" + pass), null, DataProtectionScope.CurrentUser);
                    File.WriteAllBytes(CredentialFile, bytes);
                }
                catch (Exception) { }
            }
            lastAuto = DateTime.UtcNow;
            TryStartRunner();
            return true;
        }
    }

    private static string GetRunnerHome()
    {
        var configured = Environment.GetEnvironmentVariable("POLYLOGUE_RUNNER_HOME");
        if (!string.IsNullOrWhiteSpace(configured)) return Path.GetFullPath(configured.Trim());
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".polylogue-runner");
    }

    private static bool IsRunnerDeviceBound(string runnerHome)
    {
        try
        {
            var configPath = Path.Combine(runnerHome, "config.json");
            if (!File.Exists(configPath)) return false;
            var json = File.ReadAllText(configPath, Encoding.UTF8);
            var serverMatch = Regex.Match(json, "\"server\"\\s*:\\s*\"([^\"]+)\"");
            var tokenMatch = Regex.Match(json, "\"token\"\\s*:\\s*\"([^\"]+)\"");
            if (!serverMatch.Success || !tokenMatch.Success) return false;
            var server = serverMatch.Groups[1].Value.Trim();
            var token = tokenMatch.Groups[1].Value.Trim();
            return (server.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
                    server.StartsWith("http://", StringComparison.OrdinalIgnoreCase)) &&
                   token.IndexOf('.') > 0;
        }
        catch (Exception)
        {
            return false;
        }
    }

    private static string FindRunnerWorkingDirectory()
    {
        var baseDir = AppDomain.CurrentDomain.BaseDirectory;
        var parentDir = Directory.GetParent(baseDir.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));
        var candidates = new List<string>();
        if (parentDir != null) candidates.Add(Path.Combine(parentDir.FullName, "runner"));
        candidates.Add(Path.Combine(baseDir, "runner"));
        foreach (var dir in candidates)
        {
            if (File.Exists(Path.Combine(dir, "polylogue_runner", "__main__.py")))
                return dir;
        }
        return null;
    }

    private static void AppendRunnerLog(string logPath, string line)
    {
        if (string.IsNullOrEmpty(line)) return;
        try
        {
            File.AppendAllText(logPath, "[" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "] " + line + Environment.NewLine, Encoding.UTF8);
        }
        catch (Exception) { }
    }

    private void TryStartRunner()
    {
        lock (runnerLock)
        {
            try
            {
                if (runnerProcess != null && !runnerProcess.HasExited) return;
                var runnerHome = GetRunnerHome();
                if (!IsRunnerDeviceBound(runnerHome)) return;

                var runnerDir = FindRunnerWorkingDirectory();
                var logPath = Path.Combine(runnerHome, "desktop-runner.log");
                var startInfo = new ProcessStartInfo
                {
                    FileName = "python",
                    Arguments = "-u -m polylogue_runner run",
                    WorkingDirectory = runnerDir ?? runnerHome,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    StandardOutputEncoding = Encoding.UTF8,
                    StandardErrorEncoding = Encoding.UTF8,
                };
                if (!string.IsNullOrEmpty(runnerDir))
                {
                    var existingPyPath = startInfo.EnvironmentVariables["PYTHONPATH"];
                    startInfo.EnvironmentVariables["PYTHONPATH"] = string.IsNullOrEmpty(existingPyPath)
                        ? runnerDir
                        : runnerDir + Path.PathSeparator + existingPyPath;
                }
                if (string.IsNullOrEmpty(startInfo.EnvironmentVariables["POLYLOGUE_GATEWAY_USER"]) ||
                    string.IsNullOrEmpty(startInfo.EnvironmentVariables["POLYLOGUE_GATEWAY_PASSWORD"]))
                {
                    string gwUser, gwPass;
                    if (LoadCredential(out gwUser, out gwPass))
                    {
                        startInfo.EnvironmentVariables["POLYLOGUE_GATEWAY_USER"] = gwUser;
                        startInfo.EnvironmentVariables["POLYLOGUE_GATEWAY_PASSWORD"] = gwPass;
                    }
                }

                var proc = new Process { StartInfo = startInfo, EnableRaisingEvents = true };
                proc.OutputDataReceived += (s, e) => AppendRunnerLog(logPath, e.Data);
                proc.ErrorDataReceived += (s, e) => AppendRunnerLog(logPath, e.Data);
                if (proc.Start())
                {
                    AppendRunnerLog(logPath, "Auto-started Runner (PID " + proc.Id + ") from Polylogue Desktop.");
                    proc.BeginOutputReadLine();
                    proc.BeginErrorReadLine();
                    runnerProcess = proc;
                }
                else
                {
                    proc.Dispose();
                }
            }
            catch (Exception ex)
            {
                try { AppendRunnerLog(Path.Combine(GetRunnerHome(), "desktop-runner.log"), "Auto-start Runner failed: " + ex.Message); }
                catch (Exception) { }
            }
        }
    }

    private void StopRunner()
    {
        lock (runnerLock)
        {
            if (runnerProcess == null) return;
            try
            {
                if (!runnerProcess.HasExited)
                    runnerProcess.Kill();
            }
            catch (Exception) { }
            finally
            {
                try { runnerProcess.Dispose(); } catch (Exception) { }
                runnerProcess = null;
            }
        }
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        StopRunner();
        base.OnFormClosed(e);
    }

    private static bool SameOrigin(Uri uri, Uri origin)
    {
        return origin != null && uri.Scheme == origin.Scheme &&
            String.Equals(uri.IdnHost, origin.IdnHost, StringComparison.OrdinalIgnoreCase) && uri.Port == origin.Port && uri.UserInfo.Length == 0;
    }

    private void OnNavigation(object sender, CoreWebView2NavigationStartingEventArgs args)
    {
        Uri target;
        if (Uri.TryCreate(args.Uri, UriKind.Absolute, out target) && SameOrigin(target, DefaultOrigin))
        {
            navigationId = args.NavigationId;
            return;
        }
        args.Cancel = true;
    }
}
