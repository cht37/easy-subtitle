# Invoked from the NSIS finish page and uninstaller. Keep Windows PowerShell 5.1
# compatibility. Read the raw *user* value, never the process's merged PATH.
param(
    [ValidateSet('Add', 'Remove')][string]$Action,
    [string]$InstallDir,
    [string]$StateKey
)

function Update-EzSubtitleUserPath {
    param(
        [Microsoft.Win32.RegistryKey]$EnvironmentKey,
        [Microsoft.Win32.RegistryKey]$OwnerKey,
        [ValidateSet('Add', 'Remove')][string]$Action,
        [string]$InstallDir
    )

    if (!$InstallDir -or $InstallDir.Contains(';') -or ![IO.Path]::IsPathRooted($InstallDir)) {
        throw 'Invalid CLI directory for PATH.'
    }
    $owner = $OwnerKey.GetValue('Directory')
    if ($Action -eq 'Remove' -and $owner -ine $InstallDir) { return $false }

    $raw = $EnvironmentKey.GetValue('Path', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    $created = $null -eq $raw
    $kind = [Microsoft.Win32.RegistryValueKind]::ExpandString
    if (!$created) {
        $kind = $EnvironmentKey.GetValueKind('Path')
        if ($kind -notin 'String', 'ExpandString') { throw 'Unsupported PATH registry type.' }
    }

    $parts = [Collections.Generic.List[string]]::new()
    if ($raw) { $parts.AddRange($raw.Split(';')) }
    if ($owner) {
        # Never remove a user's equivalent spelling or more than one occurrence.
        $index = $parts.LastIndexOf($owner)
        if ($index -ge 0) {
            if ($Action -eq 'Add' -and $owner -ieq $InstallDir) { return $false }
            $parts.RemoveAt($index)
            $created = $OwnerKey.GetValue('CreatedValue') -eq 1
        }
    }

    $add = $Action -eq 'Add'
    if ($add) {
        foreach ($part in $parts) {
            $entry = $part.Trim().Trim('"')
            if ($kind -eq 'ExpandString') { $entry = [Environment]::ExpandEnvironmentVariables($entry) }
            if ($entry.Replace('/', '\').TrimEnd('\') -ieq $InstallDir.TrimEnd('\')) {
                $add = $false
                break
            }
        }
        if ($add) { $parts.Add($InstallDir) }
    }

    $next = $parts -join ';'
    $changed = $next -cne [string]$raw
    if ($changed) {
        if ($next.Length -ge 32767) { throw 'PATH exceeds the Windows environment variable limit.' }
        if (!$parts.Count -and $created) {
            $EnvironmentKey.DeleteValue('Path', $false)
        } else {
            $EnvironmentKey.SetValue('Path', $next, $kind)
        }
    }
    if ($add) {
        $OwnerKey.SetValue('CreatedValue', [int]$created)
        $OwnerKey.SetValue('Directory', $InstallDir)
    } elseif ($owner) {
        $OwnerKey.DeleteValue('Directory', $false)
        $OwnerKey.DeleteValue('CreatedValue', $false)
    }
    return $changed
}

# Tests dot-source the function with isolated keys.
if ($MyInvocation.InvocationName -eq '.') { return }
$ErrorActionPreference = 'Stop'
if (!$Action -or !$StateKey -or !$InstallDir) { throw 'Missing installer arguments.' }
$userKey = [Microsoft.Win32.Registry]::CurrentUser
$environmentKey = $userKey.CreateSubKey('Environment')
$ownerKey = $userKey.CreateSubKey($StateKey)
try {
    $changed = Update-EzSubtitleUserPath $environmentKey $ownerKey $Action $InstallDir
} finally {
    $ownerKey.Dispose()
    $environmentKey.Dispose()
}
if (!$changed) { exit 10 }
