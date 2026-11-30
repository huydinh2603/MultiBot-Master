param(
  [string]$ServerUrl = "http://192.168.1.129:3000",
  [string]$SyncKey = "LamiaSync2026",
  [int]$PollMs = 450
)

$ErrorActionPreference = "SilentlyContinue"
Add-Type -AssemblyName System.Runtime.WindowsRuntime

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRt($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  return $netTask.Result
}

[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null
$mgr = Await-WinRt ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])

$endpoint = $ServerUrl.TrimEnd('/') + "/api/spotify/sync-playback"
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  SPOTIFY PC -> TERMUX WIDGET REAL-TIME SYNC BRIDGE       " -ForegroundColor Green
Write-Host "  Target: $endpoint" -ForegroundColor Gray
Write-Host "  Mo Spotify PC va phat nhac de tu dong dong bo tuyet doi!" -ForegroundColor Gray
Write-Host "==========================================================" -ForegroundColor Cyan

$lastTitle = ""
$lastArtist = ""
$lastPlaying = $null
$lastSyncUtc = [DateTime]::MinValue
$projectedPos = 0.0
$lastLoopUtc = [DateTime]::UtcNow

while ($true) {
  $nowUtc = [DateTime]::UtcNow
  $dt = ($nowUtc - $lastLoopUtc).TotalSeconds
  $lastLoopUtc = $nowUtc

  try {
    $sessions = $mgr.GetSessions()
    $spotifySession = $null
    foreach ($s in $sessions) {
      if ($s.SourceAppUserModelId -match 'Spotify') {
        $spotifySession = $s
        break
      }
    }

    if ($null -ne $spotifySession) {
      $media = Await-WinRt ($spotifySession.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
      $tl = $spotifySession.GetTimelineProperties()
      $pb = $spotifySession.GetPlaybackInfo()

      $title = [string]$media.Title
      $artist = [string]$media.Artist
      $album = [string]$media.AlbumTitle
      $isPlaying = ($pb.PlaybackStatus.ToString() -eq 'Playing')
      $endSec = [math]::Round($tl.EndTime.TotalSeconds, 2)
      $rawPos = $tl.Position.TotalSeconds

      if ($isPlaying) {
        $delta = ($nowUtc - $tl.LastUpdatedTime.ToUniversalTime()).TotalSeconds
        if ($delta -gt 0 -and $delta -lt 600) {
          $rawPos += $delta
        }
        $projectedPos += $dt
      }
      if ($endSec -gt 0 -and $rawPos -gt $endSec) { $rawPos = $endSec }
      if ($rawPos -lt 0) { $rawPos = 0 }

      $posRounded = [math]::Round($rawPos, 2)
      $trackChanged = ($title -ne $lastTitle -or $artist -ne $lastArtist)
      $stateChanged = ($lastPlaying -ne $isPlaying)
      $seekDetected = ([math]::Abs($posRounded - $projectedPos) -gt 0.7)
      $heartbeatDue = (($nowUtc - $lastSyncUtc).TotalSeconds -ge 2.5)

      if ($title -and ($trackChanged -or $stateChanged -or $seekDetected -or $heartbeatDue)) {
        $payloadObj = @{
          key = $SyncKey
          source = "Spotify PC"
          title = $title
          artist = $artist
          album = $album
          positionSec = $posRounded
          durationSec = [math]::Round($endSec)
          isPlaying = $isPlaying
          clientSentAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        }
        $json = $payloadObj | ConvertTo-Json -Compress
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
        Invoke-RestMethod -Uri $endpoint -Method Post -ContentType "application/json; charset=utf-8" -Body $bytes -TimeoutSec 4 | Out-Null

        if ($trackChanged -or $stateChanged -or $seekDetected) {
          $tag = if ($isPlaying) { "PLAY" } else { "PAUSE" }
          Write-Host ("[{0}] {1} | {2} - {3} ({4:N1}s / {5}s)" -f (Get-Date -Format "HH:mm:ss"), $tag, $title, $artist, $posRounded, [math]::Round($endSec)) -ForegroundColor Green
        }

        $lastTitle = $title
        $lastArtist = $artist
        $lastPlaying = $isPlaying
        $projectedPos = $posRounded
        $lastSyncUtc = $nowUtc
      }
    }
  } catch {
    # Bo qua loi mang tam thoi va thu lai o chu ky tiep theo
  }

  Start-Sleep -Milliseconds $PollMs
}
