# Probe on a runner of GitHub only: what the helper does where the Recycle Bin takes nothing. All files are made here.
param([string]$Helper)
$log = Join-Path $env:GITHUB_WORKSPACE 'trash-log.txt'
function Say($text) { Write-Output $text; Add-Content -Path $log -Value $text -Encoding utf8 }
$here = Join-Path $env:USERPROFILE ("vecdo-probe-" + [guid]::NewGuid())
New-Item -ItemType Directory $here | Out-Null
$script:wrong = 0
function InBin($name) {
  @((New-Object -ComObject Shell.Application).NameSpace(10).Items() | Where-Object { $_.Name -eq $name }).Count
}
# Whatever happens, a thing is where it was or in the Recycle Bin, and the helper says which.
function Try-Trash($what, $path) {
  $name = Split-Path $path -Leaf
  $said = (& $Helper trash $path 2>&1 | Out-String).Trim()
  $code = $LASTEXITCODE
  $there = Test-Path -LiteralPath $path
  $bin = InBin $name
  $right = ($code -eq 0 -and -not $there -and $bin -gt 0) -or ($code -ne 0 -and $there -and $bin -eq 0)
  if (-not $right) { $script:wrong++ }
  Say ("{0} {1}: exit {2}, still there {3}, in the bin {4}, said: {5}" -f $(if ($right) { 'ok   ' } else { 'WRONG' }), $what, $code, $there, $bin, $said)
}
function File($name, $mb = 0) {
  $path = Join-Path $here ("$name-" + [guid]::NewGuid() + '.bin')
  $file = [IO.File]::Create($path); $file.SetLength([Math]::Max(1, $mb * 1MB)); $file.Close()
  $path
}
function Folder($name, $mb) {
  $path = Join-Path $here ("$name-" + [guid]::NewGuid())
  New-Item -ItemType Directory $path | Out-Null
  $file = [IO.File]::Create((Join-Path $path 'in.bin')); $file.SetLength($mb * 1MB); $file.Close()
  $path
}
Try-Trash 'a file' (File 'file')
Try-Trash 'a folder of 5 MB' (Folder 'folder' 5)
$long = Join-Path $here ('a' * 200); [IO.Directory]::CreateDirectory("\\?\$long\" + ('b' * 200)) | Out-Null
Try-Trash 'a folder with a path of more than 260 in it' $long
[IO.Directory]::CreateDirectory("\\?\$long") | Out-Null
$deep = "$long\" + ('c' * 100); [IO.File]::WriteAllText("\\?\$deep", 'x')
Try-Trash 'a file with a path of more than 260' $deep
$readonly = File 'readonly'; (Get-Item $readonly).IsReadOnly = $true
Try-Trash 'a file that may only be read' $readonly
$hidden = File 'hidden'; (Get-Item $hidden).Attributes = 'Hidden,System'
Try-Trash 'a hidden file of the system' $hidden

$volume = (Get-Volume -DriveLetter $here.Substring(0, 1)).UniqueId -replace '^.*Volume(\{.*\}).*$', '$1'
$key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\BitBucket\Volume\$volume"
Say "volume $volume, key there: $(Test-Path $key)"
if (Test-Path $key) { Say ((Get-ItemProperty $key | Select-Object MaxCapacity, NukeOnDelete | Out-String).Trim()) }
New-Item -Path $key -Force | Out-Null
Set-ItemProperty $key MaxCapacity 1 -Type DWord; Set-ItemProperty $key NukeOnDelete 0 -Type DWord
Try-Trash 'a file larger than the bin' (File 'large' 5)
Try-Trash 'a folder larger than the bin' (Folder 'largefolder' 5)
Try-Trash 'a small file with a small bin' (File 'small')
Set-ItemProperty $key MaxCapacity 5 -Type DWord
Try-Trash 'a file as large as the bin' (File 'same' 5)
Try-Trash 'a file a little smaller than the bin' (File 'smaller' 4)
Try-Trash 'the next one, for which another has to go' (File 'smaller2' 4)
Remove-ItemProperty $key MaxCapacity
Try-Trash 'a file, nothing says how large the bin is' (File 'unset' 5)
Set-ItemProperty $key MaxCapacity 1 -Type DWord
Set-ItemProperty $key MaxCapacity 5000 -Type DWord; Set-ItemProperty $key NukeOnDelete 1 -Type DWord
Try-Trash 'a file, the bin is turned off' (File 'nuke')
Try-Trash 'a folder, the bin is turned off' (Folder 'nukefolder' 1)
Set-ItemProperty $key NukeOnDelete 0 -Type DWord
$policy = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Policies\Explorer'
New-Item -Path $policy -Force | Out-Null; Set-ItemProperty $policy NoRecycleFiles 1 -Type DWord
Try-Trash 'a file, a policy turned the bin off' (File 'policy')
Remove-ItemProperty $policy NoRecycleFiles

$under = Join-Path $here 'drive'; New-Item -ItemType Directory $under | Out-Null
$name = "subst-" + [guid]::NewGuid() + '.txt'; Set-Content (Join-Path $under $name) 'x'
subst Y: $under
Try-Trash 'a file on a drive that is a folder' "Y:\$name"
subst Y: /d
$letters = (Get-Volume | Where-Object { $_.DriveLetter -and $_.DriveType -ne 'CD-ROM' } | ForEach-Object { "$($_.DriveLetter) $($_.DriveType) $($_.FileSystem)" }) -join ', '
Say "drives: $letters"
Say "size of the folder of the probe: $(& $Helper size $here)"
Say "wrong: $($script:wrong)"
Remove-Item -LiteralPath $here -Recurse -Force -ErrorAction SilentlyContinue
exit $script:wrong
