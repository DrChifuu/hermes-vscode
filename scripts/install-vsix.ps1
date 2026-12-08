$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$Vsix = Get-ChildItem -Path (Join-Path $RootDir "extension") -Filter "hermes-vscode-*.vsix" |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1

if (-not $Vsix) {
    Write-Host "No .vsix found; building extension..."
    Push-Location (Join-Path $RootDir "extension")
    npm install
    npm run typecheck
    npm run build
    npx vsce package --no-dependencies
    Pop-Location
    $Vsix = Get-ChildItem -Path (Join-Path $RootDir "extension") -Filter "hermes-vscode-*.vsix" |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1
}

Write-Host "Installing $($Vsix.FullName) into VS Code..."
code --install-extension $Vsix.FullName --force
Write-Host "Done! Open VS Code and run: 'Hermes: Asistente de Conexión (PC / Notebook)'"
