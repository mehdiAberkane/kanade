# Kanade's track, as Windows' media controls (SMTC) tell it, and its buttons.
#
# Kept open by the mod (hooks/register.tsx) while its pane is open:
# - writes one line of JSON each time something changed: {"app":false} while
#   Kanade is closed, else the track, its state and its position;
# - reads one command a line: play, pause, next, previous. Anything else is
#   left aside. The end of the input ends the script, so it never outlives
#   Claude Code.
# Only the session named by -App is read or controlled: another player's is
# left alone.
#
# Windows PowerShell 5.1: it reaches Windows' WinRT classes by itself, which
# PowerShell 7 does not. It cannot hear their events, so the session is looked
# at twice a second, and more often just after a command; nothing is written
# while nothing changes.
# ASCII only: PowerShell 5.1 reads a script without a BOM in the PC's codepage.
param(
  # Kanade's app id once installed, else its program (`npm run tauri dev`).
  [string]$App = '^(fr\.devsecopsforce\.kanade|(.*\\)?kanade\.exe)$',
  [int]$Every = 500
)
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$Manager = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
$Properties = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]

# PowerShell has no `await`: a WinRT operation is waited for as a .NET task.
$AsTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Wait-Operation($Operation, [type]$Type) {
  $task = $AsTask.MakeGenericMethod($Type).Invoke($null, @($Operation))
  if (-not $task.Wait(3000)) { throw 'Windows did not answer' }
  $task.Result
}

# UTF-8 both ways, whatever the console's codepage.
$utf8 = New-Object System.Text.UTF8Encoding $false
$in = New-Object System.IO.StreamReader ([Console]::OpenStandardInput()), $utf8
$out = New-Object System.IO.StreamWriter ([Console]::OpenStandardOutput()), $utf8
$out.AutoFlush = $true

function Get-Session {
  foreach ($session in $script:sessions.GetSessions()) {
    if ($session.SourceAppUserModelId -match $App) { return $session }
  }
}

function Get-State {
  $session = Get-Session
  if ($null -eq $session) { return [ordered]@{ app = $false } }
  $track = Wait-Operation $session.TryGetMediaPropertiesAsync() $Properties
  $time = $session.GetTimelineProperties()
  [ordered]@{
    app        = $true
    status     = $session.GetPlaybackInfo().PlaybackStatus.ToString().ToLowerInvariant()
    title      = $track.Title
    artist     = $track.Artist
    album      = $track.AlbumTitle
    positionMs = [long]$time.Position.TotalMilliseconds
    durationMs = [long]($time.EndTime - $time.StartTime).TotalMilliseconds
    # When Windows was told that position.
    atMs       = $time.LastUpdatedTime.ToUnixTimeMilliseconds()
  }
}

function Invoke-Button([string]$Button) {
  $session = Get-Session
  if ($null -eq $session) { return }
  $operation = switch -CaseSensitive ($Button) {
    'play' { $session.TryPlayAsync() }
    'pause' { $session.TryPauseAsync() }
    'next' { $session.TrySkipNextAsync() }
    'previous' { $session.TrySkipPreviousAsync() }
  }
  if ($null -ne $operation) { $null = Wait-Operation $operation ([bool]) }
}

$sessions = Wait-Operation $Manager::RequestAsync() $Manager
$said = ''
# How many looks are left at the quicker pace: a button takes a moment to show.
$soon = 0
$line = $in.ReadLineAsync()
while ($true) {
  # A player that closes between two calls fails them: it is looked for again.
  try {
    $state = Get-State | ConvertTo-Json -Compress
    if ($state -cne $said) {
      $out.WriteLine($state)
      $said = $state
    }
  }
  catch [System.IO.IOException] { exit }
  catch { }
  $pause = $Every
  if ($soon -gt 0) {
    $pause = 100
    $soon--
  }
  # A command ends the wait.
  if ($line.Wait($pause)) {
    if ($null -eq $line.Result) { exit }
    try { Invoke-Button $line.Result.Trim() } catch { }
    $soon = 10
    $line = $in.ReadLineAsync()
  }
}
