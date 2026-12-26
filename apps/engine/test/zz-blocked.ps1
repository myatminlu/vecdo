# Probe on a runner of GitHub only: what the helper says of a program that a rule of the computer blocks (AppLocker).
param([string]$Helper)
$folder = 'C:\vecdo-probe-blocked'
New-Item -ItemType Directory $folder -Force | Out-Null
Copy-Item "$env:SystemRoot\System32\whoami.exe" "$folder\claude.exe"
Copy-Item "$env:SystemRoot\System32\whoami.exe" "$folder\broken.exe"
Set-Content "$folder\broken.exe" 'this is no program'
$policy = @"
<AppLockerPolicy Version="1"><RuleCollection Type="Exe" EnforcementMode="Enabled">
<FilePathRule Id="921cc481-6e17-4653-8f75-050b80acca20" Name="all" Description="" UserOrGroupSid="S-1-1-0" Action="Allow"><Conditions><FilePathCondition Path="*" /></Conditions></FilePathRule>
<FilePathRule Id="a61c8b2c-a319-4cd0-9690-d2177cad7b51" Name="blocked" Description="" UserOrGroupSid="S-1-1-0" Action="Deny"><Conditions><FilePathCondition Path="C:\vecdo-probe-blocked\claude.exe" /></Conditions></FilePathRule>
</RuleCollection></AppLockerPolicy>
"@
Set-Content "$folder\policy.xml" $policy
& "$folder\claude.exe" | Out-Null
Write-Output "before the rule: exit $LASTEXITCODE"
powershell.exe -NoProfile -Command "Set-AppLockerPolicy -XmlPolicy $folder\policy.xml"
sc.exe config appidsvc start= demand | Out-Null
sc.exe start appidsvc | Out-Null
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep 2
  $said = (cmd.exe /d /c "$folder\claude.exe 2>&1") -join ' '
  if ($LASTEXITCODE -ne 0) { break }
}
Write-Output "cmd after $($i * 2) s: exit $LASTEXITCODE $said"
$guard = "$folder\guard.json"
foreach ($file in 'claude.exe', 'broken.exe', 'gone.exe') {
  $said = (& $Helper run -- "$folder\$file" --secret-argument 2>&1) -join ' | '
  Write-Output "RESULT job, ${file}: exit $LASTEXITCODE said [$said]"
  '{"writable":[],"closed":[],"unreadable":[]}' | Set-Content $guard
  $said = (& $Helper run --guard $guard -- "$folder\$file" --secret-argument 2>&1) -join ' | '
  Write-Output "RESULT guard, ${file}: exit $LASTEXITCODE said [$said]"
}
