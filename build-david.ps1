$ErrorActionPreference = 'Stop'

$nodeDirectory = 'C:\Users\wudavi\Applications\node-v24.14.1-win-x64'
$llvmDirectory = 'C:\Users\wudavi\Applications\llvm-22.1.2-arm64\bin'
$node = Join-Path $nodeDirectory 'node.exe'
$npm = Join-Path $nodeDirectory 'npm.cmd'

foreach ($file in @(
    $node,
    $npm,
    (Join-Path $llvmDirectory 'clang++.exe'),
    (Join-Path $llvmDirectory 'llvm-ar.exe')
)) {
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
        throw "Required file not found: $file"
    }
}

$originalPath = $env:Path
$originalCxx = $env:CXX_wasm32_unknown_unknown
Push-Location $PSScriptRoot
try {
    $env:Path = "$nodeDirectory;$llvmDirectory;$originalPath"
    $env:CXX_wasm32_unknown_unknown = Join-Path $llvmDirectory 'clang++.exe'

    $architecture = & $node -p 'process.arch'
    if ($LASTEXITCODE -ne 0 -or $architecture -ne 'x64') {
        throw 'The configured Node.js executable must run as x64.'
    }

    $clangVersion = & (Join-Path $llvmDirectory 'clang++.exe') --version
    if ($LASTEXITCODE -ne 0 -or ($clangVersion -join "`n") -notmatch '\bclang version 22\.1\.2\b') {
        throw 'LLVM 22.1.2 is required for compatibility with the project Rust toolchain.'
    }

    Write-Host 'Installing dependencies...'
    & $npm install
    if ($LASTEXITCODE -ne 0) {
        throw "npm install failed with exit code $LASTEXITCODE."
    }

    Write-Host 'Building all WASM variants...'
    & $npm run build-wasm-all
    if ($LASTEXITCODE -ne 0) {
        throw "WASM build failed with exit code $LASTEXITCODE."
    }

    foreach ($variant in @('sr', 'sd', 'mr', 'md', 'spr', 'spd', 'mpr', 'mpd')) {
        foreach ($name in @('index.d.ts', 'index.js', 'index_bg.wasm')) {
            $artifact = Join-Path $PSScriptRoot "src\Runtime\Optimized\wasm\$variant\$name"
            if (-not (Test-Path -LiteralPath $artifact -PathType Leaf)) {
                throw "Missing WASM output: $artifact. Run the build again without a concurrent WASM build."
            }
        }
    }

    Write-Host 'Building the playground...'
    & $npm run build
    if ($LASTEXITCODE -ne 0) {
        throw "Playground build failed with exit code $LASTEXITCODE."
    }

    Write-Host 'Build complete. Output: test_dist'
}
finally {
    $env:Path = $originalPath
    $env:CXX_wasm32_unknown_unknown = $originalCxx
    Pop-Location
}
