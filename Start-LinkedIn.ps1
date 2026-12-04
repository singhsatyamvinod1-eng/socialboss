# Launch the project environment, or the original prepared workspace environment.
param(
    [ValidateSet('start-post', 'login')]
    [string]$Command = 'start-post',
    [switch]$CloseOnSuccess
)

$ErrorActionPreference = 'Stop'
$projectDirectory = Join-Path $PSScriptRoot 'linkedin-automation'
$pythonExecutable = Join-Path $projectDirectory '.venv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $pythonExecutable)) {
    $pythonExecutable = Join-Path $PSScriptRoot '..\work\.venv\Scripts\python.exe'
}

if (-not (Test-Path -LiteralPath $pythonExecutable)) {
    throw 'The prepared Python environment is missing. Follow linkedin-automation/README.md to install.'
}

Push-Location -LiteralPath $projectDirectory
try {
    $extraArguments = @()
    if ($Command -eq 'start-post') {
        $postFile = Join-Path $PSScriptRoot 'posts\post.json'
        if (-not (Test-Path -LiteralPath $postFile)) {
            throw 'Prepared post missing. Create posts\post.json with image and caption_file paths.'
        }
        $extraArguments += @('--post-file', $postFile, '--publish')
    }
    if ($CloseOnSuccess) { $extraArguments += '--close-on-success' }
    & $pythonExecutable -m linkedin_automation $Command --browser chrome @extraArguments
    $resultCode = $LASTEXITCODE
}
finally {
    Pop-Location
}
exit $resultCode
