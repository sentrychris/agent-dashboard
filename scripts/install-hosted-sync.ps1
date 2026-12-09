param([switch]$Live)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$mode = if ($Live) {
    @{ Config = 'hosted-live.env'; Script = 'connect-live.js'; Name = 'Agent Dashboard Live Tunnel';
       Description = 'Keep the read-only live dashboard tunnel connected.'; Limit = [TimeSpan]::Zero }
} else {
    @{ Config = 'hosted-sync.env'; Script = 'sync-hosted.js'; Name = 'Agent Dashboard Hosted Sync';
       Description = 'Upload read-only Agent Dashboard snapshots once a minute.'; Limit = (New-TimeSpan -Minutes 2) }
}
$config = Join-Path (Join-Path $root '.dashboard') $mode.Config
if (!(Test-Path -LiteralPath $config -PathType Leaf)) {
    throw "Create the private configuration file in .dashboard\$($mode.Config) before installing the task."
}

$node = (Get-Command node.exe -CommandType Application).Source
$wscript = (Get-Command wscript.exe -CommandType Application).Source
$launcher = Join-Path $PSScriptRoot 'run-hidden.vbs'
$script = Join-Path $PSScriptRoot $mode.Script
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$arguments = "//B //NoLogo `"$launcher`" `"$node`" `"$config`" `"$script`""
$action = New-ScheduledTaskAction -Execute $wscript -Argument $arguments -WorkingDirectory $root
$triggers = @(
    New-ScheduledTaskTrigger -AtLogOn -User $user
    New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit $mode.Limit
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $mode.Name -Action $action -Trigger $triggers `
    -Settings $settings -Principal $principal -Description $mode.Description -Force
