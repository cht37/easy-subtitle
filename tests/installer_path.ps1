# Exercise the installer helper using only disposable registry keys. Windows PowerShell 5.1.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\src-tauri\nsis\cli-path.ps1')
$root = [Microsoft.Win32.Registry]::CurrentUser
$sandbox = "Software\EzSubtitlePathTest-$([guid]::NewGuid())"
$testKey = $root.CreateSubKey($sandbox)
$testEnv = $testKey.CreateSubKey('Environment')
$testState = $testKey.CreateSubKey('CliPath')
$cliDir = 'D:\我的工具\EZ Subtitle'

function Assert-TestValue($Actual, $Expected) {
    if ($Actual -cne $Expected) { throw "Expected [$Expected], got [$Actual]" }
}

function Read-TestPath {
    $testEnv.GetValue('Path', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
}

function Invoke-TestPathChange($Operation, $Directory = $cliDir) {
    Update-EzSubtitleUserPath $testEnv $testState $Operation $Directory
}

try {
    # A missing value must remain missing after uninstall.
    Assert-TestValue (Invoke-TestPathChange Add) $true
    Assert-TestValue (Read-TestPath) $cliDir
    Assert-TestValue (Invoke-TestPathChange Add) $false
    Assert-TestValue (Invoke-TestPathChange Remove 'C:\Other install') $false
    Assert-TestValue (Invoke-TestPathChange Remove) $true
    Assert-TestValue (Read-TestPath) $null
    Assert-TestValue ($testState.GetValue('Directory')) $null

    # Do not truncate, expand environment variables or absorb the machine PATH.
    $before = '%USERPROFILE%\bin;;' + ('D:\工作\tools;' * 400) + 'C:\Tools'
    $testEnv.SetValue('Path', $before, 'ExpandString')
    Assert-TestValue (Invoke-TestPathChange Add) $true
    Assert-TestValue (Read-TestPath) "$before;$cliDir"
    $testEnv.SetValue('Path', "$before;$cliDir;E:\Later", 'ExpandString')
    Assert-TestValue (Invoke-TestPathChange Add) $false
    Assert-TestValue (Invoke-TestPathChange Remove) $true
    Assert-TestValue (Read-TestPath) "$before;E:\Later"
    Assert-TestValue ($testEnv.GetValueKind('Path').ToString()) 'ExpandString'

    # Preserve pre-existing aliases, and never claim them on uninstall.
    $manual = 'X:\bin;"d:/我的工具/ez subtitle/";%USERPROFILE%\EZ Subtitle'
    $testEnv.SetValue('Path', $manual, 'ExpandString')
    foreach ($entry in $cliDir, "$env:USERPROFILE\EZ Subtitle") {
        Assert-TestValue (Invoke-TestPathChange Add $entry) $false
        Assert-TestValue ($testState.GetValue('Directory')) $null
        Assert-TestValue (Invoke-TestPathChange Remove $entry) $false
        Assert-TestValue (Read-TestPath) $manual
    }

    $testEnv.SetValue('Path', '', 'String')
    Assert-TestValue (Invoke-TestPathChange Add) $true
    Assert-TestValue (Invoke-TestPathChange Add 'C:\Moved') $true
    Assert-TestValue (Read-TestPath) 'C:\Moved'
    Assert-TestValue (Invoke-TestPathChange Remove 'C:\Moved') $true
    Assert-TestValue (Read-TestPath) ''
    Assert-TestValue ($testEnv.GetValueKind('Path').ToString()) 'String'

    # A successful install followed by a manual edit must not delete that edit.
    Assert-TestValue (Invoke-TestPathChange Add) $true
    $testEnv.SetValue('Path', "$cliDir\", 'String')
    Assert-TestValue (Invoke-TestPathChange Remove) $false
    Assert-TestValue (Read-TestPath) "$cliDir\"
    Assert-TestValue ($testState.GetValue('Directory')) $null
    $rejected = $false
    try { Invoke-TestPathChange Add 'C:\bad;name' } catch { $rejected = $true }
    Assert-TestValue $rejected $true
    Assert-TestValue (Read-TestPath) "$cliDir\"
    Write-Host 'PASS user PATH, ownership, reinstall, relocation, manual entries and uninstall'
} finally {
    $testState.Dispose()
    $testEnv.Dispose()
    $testKey.Dispose()
    $root.DeleteSubKeyTree($sandbox)
}
