param([string]$AvdName, [string]$Serial)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$sdkCandidates = @($env:ANDROID_SDK_ROOT, $env:ANDROID_HOME, (Join-Path $env:LOCALAPPDATA 'Android\Sdk'))
$sdkPath = $sdkCandidates | Where-Object { $_ -and (Test-Path -LiteralPath (Join-Path $_ 'platform-tools\adb.exe')) } | Select-Object -First 1
if (-not $sdkPath) { throw 'Install Android Studio and its SDK, then set ANDROID_HOME if the SDK is in a custom location.' }
$adbPath = Join-Path $sdkPath 'platform-tools\adb.exe'
$emulatorPath = Join-Path $sdkPath 'emulator\emulator.exe'
$online = @((& $adbPath devices) | Select-String '^emulator-\d+\s+device$' | ForEach-Object { ($_.Line -split '\s+')[0] })
if (-not $Serial -and $online.Count -eq 1) { $Serial = $online[0] }
if (-not $Serial) {
    if ($online.Count -gt 1) { throw 'Multiple emulators are open. Run START-MOBILE.cmd -Serial emulator-5554 with the intended device serial.' }
    if (-not (Test-Path -LiteralPath $emulatorPath)) { throw 'Install Android Emulator through Android Studio SDK Manager.' }
    $devices = @(& $emulatorPath -list-avds | Where-Object { $_.Trim() })
    if (-not $AvdName -and $devices -contains 'EvacSense_PC') { $AvdName = 'EvacSense_PC' }
    if (-not $AvdName -and $devices.Count -eq 1) { $AvdName = $devices[0].Trim() }
    if (-not $AvdName) { throw ('Create an Android virtual device in Android Studio Device Manager, or pass -AvdName NAME. Available devices: ' + ($devices -join ', ')) }
    if ($devices -notcontains $AvdName) { throw "Android virtual device not found: $AvdName" }
    $logDirectory = Join-Path $projectRoot 'mobile-logs'
    New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
    Start-Process -FilePath $emulatorPath -ArgumentList @('-avd', $AvdName, '-no-snapshot', '-no-boot-anim', '-no-audio', '-no-metrics') -WindowStyle Normal -RedirectStandardOutput (Join-Path $logDirectory 'emulator.log') -RedirectStandardError (Join-Path $logDirectory 'emulator-errors.log') | Out-Null
    $deadline = (Get-Date).AddMinutes(5)
    do {
        $online = @((& $adbPath devices) | Select-String '^emulator-\d+\s+device$' | ForEach-Object { ($_.Line -split '\s+')[0] })
        if ($online.Count -eq 1) { $Serial = $online[0]; break }
        if ((Get-Date) -gt $deadline) { throw 'The emulator did not connect within five minutes.' }
        Start-Sleep -Seconds 2
    } while ($true)
}
Write-Host "Waiting for $Serial to finish booting..."
$deadline = (Get-Date).AddMinutes(5)
do {
    $bootState = (& $adbPath -s $Serial shell getprop sys.boot_completed 2>$null | Out-String).Trim()
    if ($bootState -eq '1') { break }
    if ((Get-Date) -gt $deadline) { throw 'Android did not finish booting within five minutes.' }
    Start-Sleep -Seconds 2
} while ($true)
& $adbPath -s $Serial install -r (Join-Path $projectRoot 'EvacSense-Mobile.apk')
if ($LASTEXITCODE -ne 0) { throw 'Android APK installation failed.' }
& $adbPath -s $Serial shell am start -n com.evacsense.auth.campus/com.evacsense.auth.LoginActivity
if ($LASTEXITCODE -ne 0) { throw 'Android app could not be opened.' }
Write-Host 'EvacSense Campus is open. Use Connection settings to select your campus URL.'
