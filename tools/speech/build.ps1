# Invoked by prepare-runtime.ps1. Compile whisper.cpp against the same headers
# as this isolated ggml build. The legacy b5907 CLI keeps its own CPU DLLs.
param($Cache, $Headers, $OutDir, $Runtime, $Whisper, $Ggml)
$ErrorActionPreference = 'Stop'
$source = Join-Path $Cache "speech-$Whisper"
$ane = Join-Path $source 'aneforge'
$vulkan = Join-Path $OutDir 'vulkan'
New-Item -ItemType Directory -Force -Path $source,$ane,$vulkan | Out-Null
$url = "https://github.com/ggml-org/llama.cpp/releases/download/$Ggml/llama-$Ggml-bin-win-vulkan-x64.zip"
$hash = '77549767d85ad0fa04d8c5823394baad7b24ee032e2f444b065c65d51e125a07'
Copy-VerifiedRuntime "vulkan-$Ggml" $url $hash '^((ggml|ggml-base|ggml-cpu-[\w-]+|libomp)\.dll|LICENSE-LLVM-OpenMP)$' $OutDir
Copy-VerifiedRuntime "vulkan-$Ggml" $url $hash '^ggml-vulkan\.dll$' $vulkan
Copy-Item -LiteralPath (Join-Path $Headers 'llama-LICENSE.txt') -Destination $OutDir -Force
Get-ChildItem "$Runtime\msvcp*.dll","$Runtime\vcruntime*.dll" | Copy-Item -Destination $OutDir -Force
$url = "https://codeload.github.com/ggml-org/whisper.cpp/zip/refs/tags/$Whisper"
$hash = 'c4ada18a578ef5e40b71737088182e0bae6249b46fc84e4634d1a582d7a687c3'
Copy-VerifiedRuntime "whisper-api-$Whisper" $url $hash '^[^/]+/(include/whisper\.h|src/whisper(\.cpp|-arch\.h|-logging\.h)|examples/json\.hpp)$' $source -MatchPath
Copy-VerifiedRuntime "whisper-api-$Whisper" $url $hash '^[^/]+/src/aneforge/whisper-aneforge\.(h|cpp)$' $ane -MatchPath

$exe = Join-Path $OutDir 'ez-speech-worker.exe'
Push-Location -LiteralPath $source
try {
    # The Windows binary archive ships C exports without import libraries.
    foreach ($name in 'ggml','ggml-base') {
        $symbols = dumpbin.exe /nologo /exports "$OutDir\$name.dll" | ForEach-Object {
            if ($_ -match '^\s*\d+\s+\w+\s+\w+\s+(ggml_\w+)\s*$') { $Matches[1] }
        }
        if ($LASTEXITCODE -or !$symbols) { throw "Missing $name exports" }
        @("LIBRARY $name.dll", 'EXPORTS') + $symbols | Set-Content -LiteralPath "$name.def" -Encoding Ascii
        & lib.exe /nologo /machine:x64 "/def:$name.def" "/out:$name.lib"
        if ($LASTEXITCODE) { throw "Failed to create $name import library" }
    }
    $flags = @('/nologo','/utf-8','/std:c++17','/O2','/MD','/EHsc','/DNDEBUG','/I.',"/I$Headers")
    $versionFlag = '/DWHISPER_VERSION=\"' + $Whisper + '\"'
    & cl.exe @flags /c /W2 /wd4244 /wd4305 /D_CRT_SECURE_NO_WARNINGS $versionFlag whisper.cpp aneforge\whisper-aneforge.cpp
    if ($LASTEXITCODE) { throw 'Failed to compile whisper.cpp.' }
    & cl.exe @flags /W4 "$PSScriptRoot\worker.cpp" "/Fe:$exe" /link whisper.obj whisper-aneforge.obj ggml.lib ggml-base.lib
    if ($LASTEXITCODE) { throw 'Failed to build the speech worker.' }
} finally { Pop-Location }
