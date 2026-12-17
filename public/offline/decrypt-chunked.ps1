# DropVault offline decryptor (format cbc-hmac-v1). Works in Windows
# PowerShell 5.1 and PowerShell 7. Every chunk's HMAC is verified before it
# is decrypted, so a wrong password or a modified file is detected.
#
# Usage:  powershell -ExecutionPolicy Bypass -File decrypt.ps1 -Password "..."
param(
    [string]$InFile,
    [string]$OutFile,
    [Parameter(Mandatory = $true)][string]$Password
)
$ErrorActionPreference = 'Stop'
# $PSScriptRoot is empty inside param() defaults on Windows PowerShell 5.1.
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $InFile) { $InFile = Join-Path $here 'payload.enc' }
if (-not $OutFile) { $OutFile = Join-Path $here '__OUT_NAME__' }

$Salt       = [Convert]::FromBase64String('__SALT__')
$Iterations = __ITERATIONS__
$ChunkSize  = [long]__CHUNK_SIZE__
$Size       = [long]__SIZE__
$Check      = '__CHECK__'

if (-not [System.IO.Path]::IsPathRooted($InFile)) { $InFile = Join-Path (Get-Location).Path $InFile }
if (-not [System.IO.Path]::IsPathRooted($OutFile)) { $OutFile = Join-Path (Get-Location).Path $OutFile }
if (-not (Test-Path $InFile)) { Write-Error "Could not find input file: $InFile"; exit 1 }

$kdf = New-Object System.Security.Cryptography.Rfc2898DeriveBytes($Password, $Salt, $Iterations, [System.Security.Cryptography.HashAlgorithmName]::SHA256)
$keyBytes = $kdf.GetBytes(64)
$encKey = [byte[]]$keyBytes[0..31]
$macKey = [byte[]]$keyBytes[32..63]
$hmac = New-Object System.Security.Cryptography.HMACSHA256 -ArgumentList (, $macKey)

$checkCalc = [Convert]::ToBase64String($hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes('dropvault-file-check-v1')))
if ($checkCalc -ne $Check) { Write-Error 'Wrong password.'; exit 1 }

$aes = [System.Security.Cryptography.Aes]::Create()
$aes.Mode = [System.Security.Cryptography.CipherMode]::CBC
$aes.Padding = [System.Security.Cryptography.PaddingMode]::PKCS7
$aes.Key = $encKey

$parts = [long][Math]::Max(1, [Math]::Ceiling($Size / $ChunkSize))
$reader = New-Object System.IO.BinaryReader([System.IO.File]::OpenRead($InFile))
$tmpOut = "$OutFile.partial"
$out = [System.IO.File]::Create($tmpOut)
try {
    for ($i = [long]0; $i -lt $parts; $i++) {
        $last = ($i -eq $parts - 1)
        $plainLen = if ($last) { $Size - ($parts - 1) * $ChunkSize } else { $ChunkSize }
        $ctLen = [int](([Math]::Floor($plainLen / 16) + 1) * 16)
        $iv = $reader.ReadBytes(16)
        $ct = $reader.ReadBytes($ctLen)
        $mac = $reader.ReadBytes(32)
        if ($iv.Length -ne 16 -or $ct.Length -ne $ctLen -or $mac.Length -ne 32) { throw 'File is truncated.' }

        $hdr = New-Object byte[] 5
        $hdr[0] = [byte](($i -shr 24) -band 0xFF); $hdr[1] = [byte](($i -shr 16) -band 0xFF)
        $hdr[2] = [byte](($i -shr 8) -band 0xFF);  $hdr[3] = [byte]($i -band 0xFF)
        $hdr[4] = [byte]$(if ($last) { 1 } else { 0 })
        $hmac.Initialize()
        [void]$hmac.TransformBlock($hdr, 0, 5, $null, 0)
        [void]$hmac.TransformBlock($iv, 0, 16, $null, 0)
        [void]$hmac.TransformFinalBlock($ct, 0, $ct.Length)
        if ([Convert]::ToBase64String($hmac.Hash) -ne [Convert]::ToBase64String($mac)) { throw "Integrity check failed at chunk $i (file modified or corrupted)." }

        $dec = $aes.CreateDecryptor($encKey, $iv)
        $pt = $dec.TransformFinalBlock($ct, 0, $ct.Length)
        $dec.Dispose()
        $out.Write($pt, 0, $pt.Length)
    }
    if ($reader.BaseStream.Position -ne $reader.BaseStream.Length) { throw 'Unexpected trailing data.' }
} catch {
    $out.Close(); $reader.Close()
    Remove-Item $tmpOut -ErrorAction SilentlyContinue
    Write-Error $_; exit 1
}
$out.Close(); $reader.Close()
Move-Item -Force $tmpOut $OutFile
Write-Host "Decrypted successfully to $OutFile"
