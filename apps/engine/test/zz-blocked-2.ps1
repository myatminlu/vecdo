# Probe on a runner of GitHub only: what the helper says of a program that a rule of the computer blocks. All here is made
# by the probe, on a computer that is thrown away.
param([string]$Helper)
$folder = 'C:\vecdo-probe-blocked'
New-Item -ItemType Directory $folder -Force | Out-Null
foreach ($name in 'claude', 'ruled') { Copy-Item "$env:SystemRoot\System32\whoami.exe" "$folder\$name.exe" }
# Another file with a hash of its own.
Copy-Item "$env:SystemRoot\System32\hostname.exe" "$folder\hashed.exe" -Force
Set-Content "$folder\broken.exe" 'this is no program'
Write-Output "before the rules: $(& "$folder\claude.exe") $(& "$folder\hashed.exe")"

# The old rules of the group policy (SRP), which give 1260 as AppLocker does.
$safer = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\Safer\CodeIdentifiers'
$rule = "$safer\0\Paths\{dda3f824-d8cb-441b-834d-be2efd2c1a33}"
New-Item $rule -Force | Out-Null
Set-ItemProperty $safer DefaultLevel 0x40000 -Type DWord
Set-ItemProperty $safer TransparentEnabled 1 -Type DWord
Set-ItemProperty $safer PolicyScope 0 -Type DWord
Set-ItemProperty $safer ExecutableTypes @('EXE') -Type MultiString
Set-ItemProperty $rule ItemData "$folder\ruled.exe" -Type String
Set-ItemProperty $rule SaferFlags 0 -Type DWord
$gp = 'HKLM:\SYSTEM\CurrentControlSet\Control\Srp\Gp'
if (Test-Path $gp) { Set-ItemProperty $gp RuleCount 0 -Type DWord }

# App Control, which is also Smart App Control.
$script = @"
`$ErrorActionPreference = 'Stop'
`$path = New-CIPolicyRule -FilePathRule '$folder\claude.exe' -Deny
`$hash = New-CIPolicyRule -DriverFilePath '$folder\hashed.exe' -Level Hash -Deny
Merge-CIPolicy -PolicyPaths '$env:SystemRoot\schemas\CodeIntegrity\ExamplePolicies\AllowAll.xml' -OutputFilePath '$folder\p.xml' -Rules (@(`$path) + @(`$hash)) | Out-Null
Set-CIPolicyIdInfo -FilePath '$folder\p.xml' -PolicyName probe -ResetPolicyID | Out-Null
Set-RuleOption -FilePath '$folder\p.xml' -Option 0
Set-RuleOption -FilePath '$folder\p.xml' -Option 3 -Delete
Set-RuleOption -FilePath '$folder\p.xml' -Option 6
Set-RuleOption -FilePath '$folder\p.xml' -Option 18
`$id = ([xml](Get-Content '$folder\p.xml')).SiPolicy.PolicyID
ConvertFrom-CIPolicy '$folder\p.xml' "$folder\`$id.cip" | Out-Null
CiTool.exe --update-policy "$folder\`$id.cip" -json
"@
Set-Content "$folder\rule.ps1" $script
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$folder\rule.ps1" 2>&1 | Out-String | Write-Output
Start-Sleep 5
$guard = "$folder\guard.json"
foreach ($file in 'claude.exe', 'hashed.exe', 'ruled.exe', 'broken.exe', 'gone.exe') {
  $said = (cmd.exe /d /c "$folder\$file 2>&1") -join ' '
  Write-Output "RESULT cmd, ${file}: exit $LASTEXITCODE said [$said]"
  $said = (& $Helper run -- "$folder\$file" --secret-argument 2>&1) -join ' | '
  Write-Output "RESULT job, ${file}: exit $LASTEXITCODE said [$said]"
  '{"writable":[],"closed":[],"unreadable":[]}' | Set-Content $guard
  $said = (& $Helper run --guard $guard -- "$folder\$file" --secret-argument 2>&1) -join ' | '
  Write-Output "RESULT guard, ${file}: exit $LASTEXITCODE said [$said]"
}
exit 0
