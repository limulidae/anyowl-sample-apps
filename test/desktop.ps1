# What a person sees on Windows when they open what they downloaded: first the warning, then the page in their own browser.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
New-Item -ItemType Directory -Force pictures | Out-Null
function Shot($name) {
  $all = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $b = New-Object System.Drawing.Bitmap $all.Width, $all.Height
  [System.Drawing.Graphics]::FromImage($b).CopyFromScreen(0, 0, 0, 0, $b.Size)
  $b.Save("$PWD\pictures\$name.jpg", [System.Drawing.Imaging.ImageFormat]::Jpeg)
}
foreach ($one in 'Small-talk', 'Sum-up') {
  $file = "$PWD\dist\$one-Windows.exe"
  Set-Content -Path $file -Stream Zone.Identifier -Value "[ZoneTransfer]`r`nZoneId=3`r`nHostUrl=https://github.com/"
  explorer.exe $file
  Start-Sleep 10
  Shot "windows-$one-downloaded"
  Get-Process smartscreen, "$one-Windows" -ErrorAction SilentlyContinue | Stop-Process -Force
  Unblock-File $file
  explorer.exe $file
  Start-Sleep 12
  Shot "windows-$one-open"
  if (-not (Get-Process "$one-Windows" -ErrorAction SilentlyContinue)) { Write-Host "NOT  $one does not run"; exit 1 }
  if ($one -eq 'Small-talk') {
    Get-Process msedge, chrome, firefox -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep 13
    if (Get-Process "$one-Windows" -ErrorAction SilentlyContinue) { Write-Host "NOT  $one still runs without its page"; exit 1 }
    Write-Host "ok   $one opens the browser, and ends with it"
  }
  Get-Process "$one-Windows" -ErrorAction SilentlyContinue | Stop-Process -Force
}
exit 0
