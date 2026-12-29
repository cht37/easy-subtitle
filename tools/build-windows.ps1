[CmdletBinding()]
param([switch]$SkipBundle, [switch]$SkipZip)

$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$out = Join-Path $root 'windows'
$cache = Join-Path $root '.work'
$version = '1.0.4443.33'
$package = Join-Path $cache "Microsoft.Web.WebView2.$version.nupkg"
$sha256 = 'A570CB0767DB31C525040C4F889AA32CEDBD71FF92D5FC2E0E98B85F9530D44B'

foreach ($folder in @($cache, $out, "$out\ui", "$out\licenses")) {
    [void][IO.Directory]::CreateDirectory($folder)
}
if (-not (Test-Path -LiteralPath $package)) {
    $url = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg"
    Invoke-WebRequest -Uri $url -OutFile $package -UseBasicParsing
}
if ((Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash -ne $sha256) {
    throw 'Unexpected WebView2 package hash.'
}
if (!$SkipBundle) {
    node "$root\tools\bundle.mjs"
    if ($LASTEXITCODE) { throw "HTML bundle failed." }
}
Copy-Item -LiteralPath "$root\EZ-Subtitle-PC.html" -Destination "$out\ui\index.html" -Force
Copy-Item -LiteralPath "$root\desktop\README.txt" -Destination "$out\README.txt" -Force
Get-ChildItem -LiteralPath "$root\assets" -File | Where-Object Name -Match '(-OFL|-LICENSE)\.txt$' | Copy-Item -Destination "$out\licenses" -Force

Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($package)
try {
    $files = @{
      'lib/net462/Microsoft.Web.WebView2.Core.dll' = 'Microsoft.Web.WebView2.Core.dll'
      'lib/net462/Microsoft.Web.WebView2.WinForms.dll' = 'Microsoft.Web.WebView2.WinForms.dll'
      'runtimes/win-x64/native/WebView2Loader.dll' = 'WebView2Loader.dll'
      'LICENSE.txt' = 'licenses\WebView2-LICENSE.txt'
      'NOTICE.txt' = 'licenses\WebView2-NOTICE.txt'
    }
    foreach ($item in $files.GetEnumerator()) {
        $dest = Join-Path $out $item.Value
        if ($item.Value.EndsWith('.dll') -and (Test-Path -LiteralPath $dest)) {
            $tmp = Join-Path $cache $item.Value
            [IO.Compression.ZipFileExtensions]::ExtractToFile($archive.GetEntry($item.Key), $tmp, $true)
            if ((Get-FileHash -LiteralPath $tmp).Hash -eq (Get-FileHash -LiteralPath $dest).Hash) { continue }
        }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($archive.GetEntry($item.Key), $dest, $true)
    }
} finally { $archive.Dispose() }

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $csc /nologo /codepage:65001 /platform:x64 /target:winexe /optimize+ "/out:$out\EZ Subtitle.exe" `
    "/win32manifest:$root\desktop\app.manifest" "/win32icon:$root\desktop\icon.ico" `
    /reference:System.dll /reference:System.Core.dll /reference:System.Drawing.dll /reference:System.Windows.Forms.dll `
    "/reference:$out\Microsoft.Web.WebView2.Core.dll" "/reference:$out\Microsoft.Web.WebView2.WinForms.dll" `
    "$root\desktop\Program.cs" "$root\desktop\Smoke.cs"
if ($LASTEXITCODE) { throw 'C# compilation failed.' }
Write-Host "Built $out\EZ Subtitle.exe"
if (!$SkipZip) {
    $zip = Join-Path $root 'EZ-Subtitle-Windows-x64.zip'
    $contents = @("EZ Subtitle.exe", "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll", "WebView2Loader.dll", "README.txt", "ui", "licenses") | ForEach-Object { Join-Path $out $_ }
    Compress-Archive -LiteralPath $contents -DestinationPath $zip -CompressionLevel Optimal -Force
    Write-Host "Packed $zip"
}
