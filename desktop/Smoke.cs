using System;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace EZSubtitle {
    internal sealed partial class Editor {
        string testDir, reportFile;
        string PrepareTest() {
            // The test never opens the editor's real profile, including on a second run.
            string run = Guid.NewGuid().ToString("N");
            var project = Path.GetFullPath(Path.Combine(root, ".."));
            string target = File.Exists(Path.Combine(project, "desktop", "Smoke.cs"))
                ? Path.Combine(project,"output","playwright") : Path.Combine(Path.GetTempPath(),"EZSubtitleTest",run);
            testDir = Path.Combine(target, "native", run);
            Directory.CreateDirectory(testDir);
            reportFile = Path.Combine(target, "native.log");
            File.WriteAllText(reportFile, "Test " + run + Environment.NewLine);
            return Path.Combine(testDir, "profile");
        }

        void Report(string line) {
            if (!String.IsNullOrEmpty(reportFile)) File.AppendAllText(reportFile, line + Environment.NewLine);
        }

        async Task Check(string name, string js, int attempts=1) {
            for (int i=0; i<attempts; i++) {
                if (await web.ExecuteScriptAsync("Boolean(" + js + ")") == "true") {
                    Report("PASS " + name);
                    return;
                }
                await Task.Delay(120);
            }
            string diag = await web.ExecuteScriptAsync("[innerWidth,innerHeight,document.title,document.querySelector('video')?.readyState,document.querySelector('video')?.currentTime,document.querySelector('#toast')?.textContent]");
            throw new Exception("Assertion " + name + " " + diag);
        }

        async Task CaptureFrame(string id) {
            await Task.Delay(280);
            using (var stream = File.Create(Path.Combine(Path.GetDirectoryName(reportFile), id + ".png")))
                await web.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream);
        }

        async Task Verify() {
            try {
                await Check("Native chrome", "document.querySelector('#studio.native') && !document.querySelector('#windowControls').hidden", 30);
                await Check("Video initialized", "document.querySelector('#media').videoWidth===1440 && document.querySelector('#media').readyState>=2 && Math.abs(document.querySelector('#media').currentTime-8.12)<0.04", 60);
                await Check("Localized captions", "document.querySelector('#overlayText').textContent.includes('树叶') && document.querySelectorAll('.block').length===11");
                Report(await web.ExecuteScriptAsync("[innerWidth,innerHeight,devicePixelRatio,document.body.scrollWidth,document.body.scrollHeight]"));
                await CaptureFrame("native");
                await web.ExecuteScriptAsync("document.querySelector('#sideToggle').click()");
                await Check("Transcript panel", "document.querySelector('#rowList').clientWidth>300 && document.querySelectorAll('.cue').length===11", 15);
                await CaptureFrame("native-script");
                await web.ExecuteScriptAsync("document.querySelector('#media').muted=true;document.querySelector('#togglePlay').click()");
                await Check("Motion", "document.querySelector('#media').currentTime > 8.3", 30);
                await web.ExecuteScriptAsync("document.querySelector('#togglePlay').click();document.querySelector('#exportButton').click()");
                await Check("SRT preview", "document.querySelector('#exportPreview')?.textContent.includes('-->')", 15);
                await web.ExecuteScriptAsync("document.querySelector('#modal [data-act=download]').click()");
                var file = Path.Combine(testDir, "native-output.srt");
                for (int i=0; !File.Exists(file) && i<45; i++) await Task.Delay(100);
                await Task.Delay(180);
                if (!File.Exists(file) || !File.ReadAllText(file).Contains("树叶")) throw new Exception("SRT save failed: " + await web.ExecuteScriptAsync("document.querySelector('#toast')?.textContent"));
                Report("PASS Exported SRT " + new FileInfo(file).Length);
                await web.ExecuteScriptAsync("document.querySelector('[data-act=winMax]').click()");
                await Check("Native maximize", "document.querySelector('[data-act=winMax]').getAttribute('aria-label')==='向下还原'", 20);
                await web.ExecuteScriptAsync("document.querySelector('[data-act=winMax]').click()");
                await Check("Native restore", "document.querySelector('[data-act=winMax]').getAttribute('aria-label')==='最大化'", 20);
                Report("PASS All native checks");
                BeginInvoke(new Action(Close));
            } catch (Exception ex) { Fail(ex); }
        }
    }
}
