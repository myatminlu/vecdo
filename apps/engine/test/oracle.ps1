param([string]$In, [string]$Out, [string]$HomeFolder, [string]$Task)
# What PowerShell itself reads in each line. ParseInput runs nothing.
# Windows PowerShell gives the whole list as one object, so each of it on its own.
$lines = @((Get-Content -Raw -Encoding UTF8 -LiteralPath $In | ConvertFrom-Json) | ForEach-Object { $_ })
$temp = $env:TEMP
$lang = 'System.Management.Automation.Language'
$free = 'remove-item rm ri del rd rmdir erase get-childitem gci ls dir join-path resolve-path rvpa split-path get-item gi where-object where ? foreach-object % foreach write-output echo set-location cd sl push-location pushd pop-location popd get-location gl pwd test-path get-content cat gc type select-object select sort-object sort set-variable sv set-alias sal new-alias nal out-null tee-object'.Split(' ')
$all = foreach ($line in $lines) {
  $tokens = $null; $errors = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseInput($line, [ref]$tokens, [ref]$errors)
  $commands = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] }, $true))
  $methods = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.InvokeMemberExpressionAst] -or $n -is [System.Management.Automation.Language.TypeExpressionAst] }, $true))
  $names = @($commands | ForEach-Object { $_.GetCommandName() })
  $known = @($commands | ForEach-Object {
    [pscustomobject]@{
      name = $_.GetCommandName()
      words = @($_.CommandElements | Select-Object -Skip 1 | Where-Object { $_ -is [System.Management.Automation.Language.StringConstantExpressionAst] } | ForEach-Object { $_.Value })
    }
  })
  # Only what PowerShell itself runs here and what the stand-in for Remove-Item writes down, never a program or a method.
  $safe = $errors.Count -eq 0 -and $methods.Count -eq 0 -and $commands.Count -gt 0 -and @($names | Where-Object { -not $_ -or $free -notcontains $_.ToLower() }).Count -eq 0
  $seen = $null
  if ($safe) {
    $shell = [powershell]::Create()
    [void]$shell.AddScript({
      param($Line, $HomeFolder, $Task, $Temp)
      $env:USERPROFILE = $HomeFolder; $env:TEMP = $Temp; $env:TMP = $Temp
      $ErrorActionPreference = 'SilentlyContinue'
      Set-Variable -Name HOME -Value $HomeFolder -Force -Scope Global
      (Get-PSProvider FileSystem).Home = $HomeFolder
      Set-Location -LiteralPath $Task
      $global:Seen = New-Object System.Collections.ArrayList
      function global:Remove-Item {
        [CmdletBinding(DefaultParameterSetName = 'Path')] param(
          [Parameter(ParameterSetName = 'Path', Mandatory = $true, Position = 0, ValueFromPipeline = $true, ValueFromPipelineByPropertyName = $true)][string[]]$Path,
          [Parameter(ParameterSetName = 'LiteralPath', Mandatory = $true, ValueFromPipelineByPropertyName = $true)][Alias('PSPath', 'LP')][string[]]$LiteralPath,
          [string]$Filter, [string[]]$Include, [string[]]$Exclude, [switch]$Recurse, [switch]$Force, $Credential, [string[]]$Stream, [switch]$Confirm, [switch]$WhatIf)
        process {
          foreach ($p in @($Path) + @($LiteralPath)) {
            if ($p) { [void]$global:Seen.Add($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($p)) }
          }
        }
      }
      . ([scriptblock]::Create($Line)) | Out-Null
      , @($global:Seen)
    }).AddArgument($line).AddArgument($HomeFolder).AddArgument($Task).AddArgument($temp)
    $run = $shell.BeginInvoke()
    if ($run.AsyncWaitHandle.WaitOne(20000)) { $seen = @($shell.EndInvoke($run) | ForEach-Object { $_ } | ForEach-Object { "$_" }) }
    $shell.Dispose()
  }
  [pscustomobject]@{ errors = @($errors | ForEach-Object { $_.Message }); commands = $known; ran = [bool]$safe; seen = $seen }
}
[IO.File]::WriteAllText($Out, (ConvertTo-Json -Depth 6 -Compress -InputObject @($all)))
