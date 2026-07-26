$root = Split-Path -Parent $PSScriptRoot
$shell = New-Object -ComObject WScript.Shell
$lnk = $shell.CreateShortcut((Join-Path $root 'TNDem.lnk'))
$lnk.TargetPath = Join-Path $root 'TNDem.bat'
$lnk.WorkingDirectory = $root
$lnk.IconLocation = (Join-Path $root 'TNDem.ico') + ',0'
$lnk.Description = 'TNDem'
$lnk.Save()
Write-Host ('created: ' + (Join-Path $root 'TNDem.lnk'))
