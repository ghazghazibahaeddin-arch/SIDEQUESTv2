$ErrorActionPreference = "Stop"

Write-Host "=== SIDEQUEST OBS Bridge Windows Installer Helper ===" -ForegroundColor Cyan

# Check if Node.js is installed; if not, offer/run winget install (Windows 10/11 built-in)
if (-not (Get-Command "npm" -ErrorAction SilentlyContinue)) {
    Write-Host "Node.js is not installed on this Windows PC." -ForegroundColor Yellow
    if (Get-Command "winget" -ErrorAction SilentlyContinue) {
        Write-Host "Installing Node.js LTS automatically via winget..."
        winget install OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
        $env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
    } else {
        Write-Host "Please install Node.js 20+ from https://nodejs.org/ and re-run install-windows.ps1" -ForegroundColor Red
        exit 1
    }
}

Write-Host "Installing Electron runtime dependencies..."
npm install --no-audit --no-fund

if ($args -contains "--build-exe") {
    Write-Host "Building standalone Windows .exe installer & portable app in dist\..."
    npm run build:win
} else {
    Write-Host "Ready! Double-click run-bridge.bat (or run 'npm start') to launch SIDEQUEST OBS Bridge."
    Write-Host "Tip: Run '.\install-windows.ps1 --build-exe' to compile a standalone .exe installer."
}
