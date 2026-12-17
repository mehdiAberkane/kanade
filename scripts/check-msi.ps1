# Checks the MSI that was built (KAN-133): it asks Windows for no restore
# point (MSIFASTINSTALL=1), which froze the update when the service that makes
# them was stuck. Run by ci.yml and release.yml on the MSI they build.
#
#   scripts/check-msi.ps1 <folder of the MSI>
param([Parameter(Mandatory)][string]$Folder)
$ErrorActionPreference = 'Stop'

$msis = @(Get-ChildItem -LiteralPath $Folder -Filter *.msi)
if ($msis.Count -ne 1) {
  Write-Output "::error::One MSI expected in $Folder, found $($msis.Count)"
  exit 1
}

# Windows Installer's objects tell PowerShell nothing of their members.
function Invoke-Msi($Object, [string]$Kind, [string]$Name, [object[]]$With) {
  $Object.GetType().InvokeMember($Name, $Kind, $null, $Object, $With)
}

$installer = New-Object -ComObject WindowsInstaller.Installer
$database = Invoke-Msi $installer InvokeMethod OpenDatabase @($msis[0].FullName, 0)
$query = "SELECT ``Value`` FROM ``Property`` WHERE ``Property`` = 'MSIFASTINSTALL'"
$view = Invoke-Msi $database InvokeMethod OpenView @($query)
[void](Invoke-Msi $view InvokeMethod Execute @())
$row = Invoke-Msi $view InvokeMethod Fetch @()
$value = if ($row) { Invoke-Msi $row GetProperty StringData @(1) } else { '' }
[void](Invoke-Msi $view InvokeMethod Close @())

if ($value -ne '1') {
  Write-Output "::error::$($msis[0].Name) asks Windows for a restore point (MSIFASTINSTALL: '$value')"
  exit 1
}
Write-Output "$($msis[0].Name) asks for no restore point (MSIFASTINSTALL=1)."
