# Assemble the installer and portable application folder without user data.
[CmdletBinding()]
param([switch]$SkipBuild)

$ErrorActionPreference = 'Stop'
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Push-Location -LiteralPath $repo
try {
    if (!((rustc -vV) -contains 'host: x86_64-pc-windows-msvc')) {
        throw 'The x86_64-pc-windows-msvc Rust toolchain is required for this build.'
    }
    if (!$SkipBuild) {
        npm.cmd run package
        if ($LASTEXITCODE) { throw 'Tauri build failed.' }
    }
    $cfg = Get-Content -Raw -Encoding UTF8 -LiteralPath 'src-tauri\tauri.conf.json' | ConvertFrom-Json
    $target = (cargo metadata --locked --offline --no-deps --manifest-path src-tauri/Cargo.toml --format-version 1 | ConvertFrom-Json).target_directory
    if (!$target -or $LASTEXITCODE) { throw 'Unable to resolve the Cargo target directory.' }
    $version = $cfg.version
    $product = $cfg.productName
    $build = Join-Path $target 'release'
    $base = "EZ-Subtitle-$version-Windows-x64"
    $out = Join-Path $repo 'release'
    $portable = Join-Path $out $base
    $zip = Join-Path $out "$base.zip"
    $setup = Join-Path $out "EZ-Subtitle-$version-x64-setup.exe"
    $install = Join-Path $build "bundle\nsis\$($product)_$($version)_x64-setup.exe"
    $main = Join-Path $portable "$product.exe"
    $cli = Join-Path $portable 'ez-subtitle-cli.exe'

    New-Item -ItemType Directory -Force -Path (Join-Path $portable 'runtime') | Out-Null
    Copy-Item -Force -LiteralPath $install -Destination $setup
    Copy-Item -Force -LiteralPath (Join-Path $build 'ez-subtitle.exe') -Destination $main
    Copy-Item -Force -LiteralPath (Join-Path $build 'ez-subtitle-cli.exe') -Destination $cli
    Copy-Item -Force -LiteralPath 'docs\WINDOWS.txt' -Destination (Join-Path $portable 'README.txt')
    $paths = @("$product.exe",'ez-subtitle-cli.exe','README.txt')
    $runtime = Join-Path $repo 'src-tauri\runtime'
    $dirs = @($runtime)
    foreach ($subdir in 'translation','speech','speech\vulkan') {
        $dirs += Join-Path $runtime $subdir
        New-Item -ItemType Directory -Force -Path (Join-Path $portable "runtime\$subdir") | Out-Null
    }
    foreach ($file in (Get-ChildItem -File -LiteralPath $dirs | Sort-Object FullName)) {
        if ($file.Extension -notin @('.exe','.dll','.txt','.md')) { continue }
        $rel = 'runtime\' + $file.FullName.Substring($runtime.Length + 1)
        $source = Join-Path $build $rel
        if ((Get-FileHash -LiteralPath $file.FullName).Hash -ne (Get-FileHash -LiteralPath $source).Hash) {
            throw "Runtime changed since the build: $rel"
        }
        Copy-Item -Force -LiteralPath $source -Destination (Join-Path $portable $rel)
        $paths += $rel
    }
    foreach ($name in 'whisper-cli.exe','whisper-vad-speech-segments.exe','ffprobe.exe','ffmpeg.exe','THIRD-PARTY-NOTICES.txt','translation\ez-translate-worker.exe','translation\llama.dll','translation\ggml.dll','translation\libomp.dll','speech\ez-speech-worker.exe','speech\vulkan\ggml-vulkan.dll','speech\ggml.dll','speech\libomp.dll') {
        if ("runtime\$name" -notin $paths) { throw "Missing $name" }
    }

    # Only paths staged above go into the portable zip.
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $stream = [IO.File]::Open($zip, [IO.FileMode]::Create)
    try {
        $archive = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Create, $true)
        try {
            foreach ($rel in $paths) {
                $inside = $base + '/' + $rel.Replace('\','/')
                [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, (Join-Path $portable $rel), $inside) | Out-Null
            }
        } finally { $archive.Dispose() }
    } finally { $stream.Dispose() }
    $verify = [IO.Compression.ZipFile]::OpenRead($zip)
    try {
        if ($verify.Entries.Count -ne $paths.Count) { throw 'Unexpected archive contents.' }
        foreach ($entry in $verify.Entries) {
            $expected = Join-Path $out $entry.FullName
            $hash = [Security.Cryptography.SHA256]::Create()
            $content = $entry.Open()
            try {
                $digest = [BitConverter]::ToString($hash.ComputeHash($content)).Replace('-','')
                if ($digest -ne (Get-FileHash -LiteralPath $expected).Hash) { throw "Corrupt entry: $expected" }
            } finally { $content.Dispose(); $hash.Dispose() }
        }
    } finally { $verify.Dispose() }
    $sums = foreach ($path in $setup, $zip, $main, $cli) {
        $info = Get-Item -LiteralPath $path
        Write-Host ('{0}  {1:N2} MiB' -f $info.FullName, ($info.Length / 1MB))
        $digest = (Get-FileHash -LiteralPath $path).Hash.ToLowerInvariant()
        "$digest  " + $info.FullName.Substring($out.Length+1).Replace('\','/')
    }
    Set-Content -LiteralPath (Join-Path $out 'SHA256SUMS.txt') -Encoding Ascii -Value $sums
} finally { Pop-Location }
