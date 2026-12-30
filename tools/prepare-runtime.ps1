# App-local Windows x64 runtime. Model weights are never fetched by this script.
param([string]$Cache = (Join-Path $PSScriptRoot '..\.work\runtime-cache'))
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$runtime = Join-Path $repo 'src-tauri\runtime'
$ffmpeg = 'ffmpeg-8.1.1-essentials_build'
$whisper = 'b5907'
$llama = 'b13368'
$translator = Join-Path $runtime 'translation'
$speech = Join-Path $runtime 'speech'
$speechSrc = Join-Path $PSScriptRoot 'speech'
$translationSrc = Join-Path $PSScriptRoot 'translation'
$worker = Join-Path $translator 'ez-translate-worker.exe'
$headers = Join-Path $Cache "headers-$llama"
$stamp = "$ffmpeg-$whisper"
$marker = Join-Path $runtime $stamp
$fingerprint = "$stamp-$llama-" + ((Get-ChildItem -File -LiteralPath $translationSrc,$speechSrc,$PSCommandPath | Sort-Object FullName | Get-FileHash).Hash -join '-')
New-Item -Force -ItemType Directory -Path $runtime, $Cache, $headers, $translator, $speech | Out-Null
Copy-Item -LiteralPath (Join-Path $repo 'docs\THIRD_PARTY.md') -Destination $runtime -Force
Get-ChildItem "$repo\assets\*-OFL.txt", "$repo\assets\*-LICENSE.txt", "$PSScriptRoot\licenses\*-LICENSE.txt" | Copy-Item -Destination $runtime -Force
$required = @('whisper-cli.exe', 'whisper-vad-speech-segments.exe', 'whisper.dll', 'ggml.dll', 'ggml-base.dll', 'ggml-cpu-x64.dll', 'ffmpeg.exe', 'ffprobe.exe')
$required += 'translation\ez-translate-worker.exe', 'translation\ggml.dll', 'translation\llama.dll', 'translation\ggml-base.dll', 'translation\ggml-cpu-x64.dll', 'translation\libomp.dll', 'translation\llama-LICENSE.txt', 'translation\LLVM-OpenMP-LICENSE.txt'
$required += 'speech\ez-speech-worker.exe', 'speech\ggml.dll', 'speech\ggml-base.dll', 'speech\ggml-cpu-x64.dll', 'speech\libomp.dll', 'speech\vulkan\ggml-vulkan.dll', 'speech\llama-LICENSE.txt', 'speech\LLVM-OpenMP-LICENSE.txt'
if ((Test-Path -LiteralPath $marker) -and ((Get-Content -LiteralPath $marker -TotalCount 1) -eq $fingerprint) -and !($required | Where-Object { !(Test-Path -LiteralPath (Join-Path $runtime $_)) })) {
    Write-Host "Runtime ready ($stamp)"
    exit 0
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
function Copy-VerifiedRuntime([string]$Name, [string]$Url, [string]$Hash, [string]$Files, [string]$OutDir = $runtime, [switch]$MatchPath) {
    $zip = Join-Path $Cache "$Name.zip"
    if (!(Test-Path -LiteralPath $zip) -or (Get-FileHash -LiteralPath $zip).Hash -ne $Hash) {
        Write-Host "Fetching $Name"
        curl.exe --fail --location --silent --show-error --retry 3 --connect-timeout 20 --speed-limit 1024 --speed-time 45 -o "$zip.part" $Url
        if ($LASTEXITCODE -ne 0) { throw "Could not download $Name. Check the network and retry." }
        if ((Get-FileHash -LiteralPath "$zip.part").Hash -ne $Hash) { throw "Invalid $Name SHA-256" }
        Move-Item -LiteralPath "$zip.part" -Destination $zip -Force
    }
    $archive = [IO.Compression.ZipFile]::OpenRead($zip)
    try {
        foreach ($item in $archive.Entries) {
            $key = if ($MatchPath) { $item.FullName } else { $item.Name }
            if ($key -match $Files) {
                $file = switch ($item.Name) {
                    'LICENSE' { if ($MatchPath) { 'llama-LICENSE.txt' } else { 'ffmpeg-LICENSE.txt' } }
                    'LICENSE-LLVM-OpenMP' { 'LLVM-OpenMP-LICENSE.txt' }
                    'README.txt' { 'ffmpeg-README.txt' }
                    default { $item.Name }
                }
                [IO.Compression.ZipFileExtensions]::ExtractToFile($item, (Join-Path $OutDir $file), $true)
            }
        }
    } finally { $archive.Dispose() }
}

Copy-VerifiedRuntime $ffmpeg "https://github.com/GyanD/codexffmpeg/releases/download/8.1.1/$ffmpeg.zip" '6f58ce889f59c311410f7d2b18895b33c03456463486f3b1ebc93d97a0f54541' '^(ffmpeg\.exe|ffprobe\.exe|LICENSE|README\.txt)$'
Copy-VerifiedRuntime $whisper "https://github.com/ggml-org/whisper.cpp/releases/download/$whisper/whisper-bin-x64.zip" 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b' '^(whisper-cli\.exe|whisper-vad-speech-segments\.exe|whisper\.dll|ggml[\w-]*\.dll)$'

# Keep ggml builds in separate directories. Do not package llama-server,
# RPC, network tools or model weights. Build our pipe-only worker against the
# exact same release's headers and C exports.
Copy-VerifiedRuntime "llama-$llama" "https://github.com/ggml-org/llama.cpp/releases/download/$llama/llama-$llama-bin-win-cpu-x64.zip" '6ddc1b22f4d41c191097cb1474e6ccc64d76f006c2b178cb04c61e64cddc103f' '^((llama|ggml|ggml-base|ggml-cpu-[\w-]+|libomp)\.dll|LICENSE-LLVM-OpenMP)$' $translator
Copy-VerifiedRuntime "llama-api-$llama" "https://codeload.github.com/ggml-org/llama.cpp/zip/refs/tags/$llama" '4b7bd84e4dd0d35bd086dc6c29e165edad1b6276014d584203f71b06b52d3efb' '^[^/]+/((ggml/)?include/[\w-]+\.h|LICENSE)$' $headers -MatchPath
Copy-Item -LiteralPath (Join-Path $headers 'llama-LICENSE.txt') -Destination $translator -Force

# Only use the redistributable files in the installed Visual Studio toolchain.
$vswhere = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio\Installer\vswhere.exe'
if (Test-Path -LiteralPath $vswhere) {
    $vs = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    if ($vs) {
        if (!(Get-Command cl.exe -ErrorAction SilentlyContinue)) {
            & "$vs\Common7\Tools\Launch-VsDevShell.ps1" -Arch amd64 -HostArch amd64 -SkipAutomaticLocation | Out-Null
        }
        $vc = Get-ChildItem "$vs\VC\Redist\MSVC\*\x64" -Directory -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | Select-Object -First 1
        if ($vc) {
            Get-ChildItem "$($vc.FullName)\Microsoft.VC*.CRT\*.dll", "$($vc.FullName)\Microsoft.VC*.OpenMP\vcomp140.dll" | Copy-Item -Destination $runtime -Force
        }
    }
}
if (!(Get-Command cl.exe -ErrorAction SilentlyContinue)) {
    throw 'Run npm run runtime from an x64 Visual Studio Developer PowerShell with C++ tools.'
}
Get-ChildItem "$runtime\msvcp*.dll", "$runtime\vcruntime*.dll" | Copy-Item -Destination $translator -Force
Push-Location -LiteralPath $headers
try {
    foreach ($name in 'llama','ggml') {
        & lib.exe /nologo /machine:x64 "/def:$translationSrc\$name.def" "/out:$name.lib"
        if ($LASTEXITCODE) { throw "Failed to create $name import library" }
    }
    & cl.exe /nologo /utf-8 /O2 /std:c++17 /MD /EHsc /W4 /I. "$translationSrc\worker.cpp" "/Fe:$worker" /link llama.lib ggml.lib
    if ($LASTEXITCODE) { throw 'Failed to build the translation worker.' }
} finally { Pop-Location }
& "$speechSrc\build.ps1" -Cache $Cache -Headers $headers -OutDir $speech -Runtime $runtime -Whisper $whisper -Ggml $llama
if (!(Test-Path (Join-Path $runtime 'vcomp140.dll'))) {
    Write-Warning 'Microsoft Visual C++ x64 Redistributable is required on the target machine.'
}
foreach ($file in $required) {
    if (!(Test-Path -LiteralPath (Join-Path $runtime $file))) { throw "Missing $file" }
}
Set-Content -LiteralPath $marker -Value $fingerprint -Encoding ASCII
Write-Host "Runtime ready ($stamp)"
