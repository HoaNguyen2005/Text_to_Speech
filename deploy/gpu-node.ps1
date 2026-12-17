param(
    [ValidateSet('all', 'prepare', 'build', 'up', 'tunnel', 'register', 'status', 'logs', 'stop')]
    [string]$Action = 'status',
    [ValidateSet('engine', 'vieneu', 'tunnel', 'worker', 'worker-main')]
    [string]$Service,
    [string]$Secret = '',
    [string]$BackendUrl = 'https://text2speech-main-backend.onrender.com'
)
$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path $PSScriptRoot -Parent
$envFile = Join-Path $PSScriptRoot 'engine.gpu.env'
$composeFile = Join-Path $PSScriptRoot 'compose.gpu-node.yaml'
$cloudBackends = if ($PSBoundParameters.ContainsKey('BackendUrl')) {
    $BackendUrl.TrimEnd('/')
} else {
    "$BackendUrl,https://text2speech-backend.onrender.com"
}
$runtimeDir = Join-Path $taskRoot 'backend/data/gpu-node'
New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null

function Get-EngineSecret {
    if (Test-Path -LiteralPath $envFile) {
        $line = Get-Content -LiteralPath $envFile | Where-Object { $_ -match '^BOOK_ENGINE_SECRET=(.+)$' } | Select-Object -First 1
        if ($line -match '^BOOK_ENGINE_SECRET=(.+)$') { return $Matches[1].Trim() }
    }
    return $null
}

function Get-ConfiguredDatabaseUrl {
    if ($env:DATABASE_URL) { return $env:DATABASE_URL.Trim() }
    $candidates = @(
        (Join-Path $taskRoot '.env.local'),
        (Join-Path $taskRoot '.env'),
        (Join-Path $taskRoot 'backend/.env'),
        $envFile
    )
    foreach ($f in $candidates) {
        if (Test-Path -LiteralPath $f) {
            $line = Get-Content -LiteralPath $f -ErrorAction SilentlyContinue | Where-Object { $_ -match '^DATABASE_URL=(.+)$' } | Select-Object -First 1
            if ($line -match '^DATABASE_URL=(.+)$') {
                $val = $Matches[1].Trim().Trim('"').Trim("'")
                if ($val) { return $val }
            }
        }
    }
    return $null
}

function Ensure-EnvFile {
    param([string]$ProvidedSecret)
    $currentSecret = Get-EngineSecret
    if (-not $currentSecret -or $ProvidedSecret) {
        if ($ProvidedSecret) {
            $currentSecret = $ProvidedSecret.Trim()
        } else {
            $localBooksEnv = Join-Path $taskRoot 'backend/.env'
            if (Test-Path -LiteralPath $localBooksEnv) {
                $line = Get-Content -LiteralPath $localBooksEnv | Where-Object { $_ -match '^BOOK_ENGINE_SECRET=(.+)$' } | Select-Object -First 1
                if ($line -match '^BOOK_ENGINE_SECRET=(.+)$') { $currentSecret = $Matches[1].Trim() }
            }
            if (-not $currentSecret) {
                $bytes = New-Object byte[] 32
                [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
                $currentSecret = -join ($bytes | ForEach-Object { $_.ToString('x2') })
            }
        }
        $content = @(
            '# Cau hinh tram tinh toan GPU (RTX 4060) - Khong commit file nay',
            'ENGINE_HOST=0.0.0.0',
            "BOOK_ENGINE_SECRET=$currentSecret",
            'BOOK_ARTIFACT_ROOT=/app/backend/data/book-audio',
            'AUDIO_ROOT=/app/backend/public/audio',
            'HF_HOME=/home/tts/.cache/huggingface',
            'TORCH_HOME=/home/tts/.cache/torch',
            'XDG_CACHE_HOME=/home/tts/.cache',
            'VIENEU_URL=http://vieneu:8001'
        ) -join "`n"
        [System.IO.File]::WriteAllText($envFile, $content + "`n")
        Write-Host "[GPU NODE] Da tao/cap nhat file cau hinh: $envFile" -ForegroundColor Green
    } else {
        Write-Host "[GPU NODE] Giu nguyen file cau hinh da co: $envFile" -ForegroundColor Cyan
    }
    return $currentSecret
}

# Ten mien trycloudflare moi can vai giay moi co ban ghi DNS. Neu Render tra DNS
# qua som, ket qua "khong ton tai" bi luu dem ~60 giay (TTL am cua trycloudflare.com)
# va moi lan dang ky trong khoang do deu that bai. Vi vay hoi thang may chu DNS goc
# cua Cloudflare (khong qua bo dem) cho toi khi ten mien da co roi moi dang ky.
function Wait-TunnelDns {
    param([string]$TunnelUrl, [int]$TimeoutSeconds = 90)
    $hostName = ([Uri]$TunnelUrl).Host
    $zone = ($hostName.Split('.') | Select-Object -Last 2) -join '.'
    $servers = @()
    try {
        $servers = @(Resolve-DnsName -Name $zone -Type NS -Server '1.1.1.1' -ErrorAction Stop |
            Where-Object { $_.NameHost } | ForEach-Object { $_.NameHost })
    } catch {}
    if (-not $servers) { $servers = @('1.1.1.1') }
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        foreach ($server in $servers) {
            try {
                $answer = Resolve-DnsName -Name $hostName -Type A -Server $server -DnsOnly -ErrorAction Stop |
                    Where-Object { $_.IPAddress }
                if ($answer) {
                    Write-Host "[AUTO-REGISTER] DNS cua tunnel da san sang ($hostName)." -ForegroundColor DarkGray
                    Start-Sleep -Seconds 3
                    return $true
                }
            } catch {}
        }
        Start-Sleep -Seconds 3
    }
    Write-Host "[AUTO-REGISTER] Chua thay DNS cua $hostName sau $TimeoutSeconds giay, van thu dang ky." -ForegroundColor DarkGray
    return $false
}

function Register-EngineNode {
    param([string]$TunnelUrl, [string]$EngineSecret)
    $targets = @($BackendUrl.TrimEnd('/'), 'http://127.0.0.1:3000') | Select-Object -Unique
    Wait-TunnelDns -TunnelUrl $TunnelUrl | Out-Null
    $body = @{
        role       = 'gpu'
        engine_url = $TunnelUrl
        label      = "PC-GPU-$($env:COMPUTERNAME)"
    } | ConvertTo-Json -Compress

    foreach ($target in $targets) {
        $isLocal = $target -match '127\.0\.0\.1'
        # Thu lai trong khoang 2 phut, lau hon TTL am 60 giay cua DNS phia Render.
        $maxAttempts = if ($isLocal) { 1 } else { 12 }
        $lastError = $null
        for ($attempt = 1; $attempt -le $maxAttempts; $attempt++) {
            try {
                $resp = Invoke-RestMethod -Uri "$target/api/speech/engine-register" -Method Post `
                    -Headers @{ 'X-Book-Engine-Secret' = $EngineSecret; 'Content-Type' = 'application/json' } `
                    -Body $body -TimeoutSec 25
                if ($resp.online -ne $true) { throw 'Backend chưa kết nối được với tunnel Engine.' }
                Write-Host "[AUTO-REGISTER] Da dang ky node GPU voi $target -> $($resp.engine_url) (device=$($resp.device))" -ForegroundColor Green
                $lastError = $null
                break
            } catch {
                $lastError = $_.Exception.Message
                if ($attempt -lt $maxAttempts) {
                    Write-Host "[AUTO-REGISTER] $target chua thay tunnel (lan $attempt/$maxAttempts), thu lai sau 10 giay..." -ForegroundColor DarkGray
                    Start-Sleep -Seconds 10
                }
            }
        }
        if ($lastError -and -not $isLocal) {
            Write-Warning "[AUTO-REGISTER] Chua dang ky duoc voi $target : $lastError (Engine van tu dang ky lai moi 2 phut.)"
        }
    }
}

function Unregister-EngineNode {
    param([string]$EngineSecret)
    $targets = @($BackendUrl.TrimEnd('/'), 'http://127.0.0.1:3000') | Select-Object -Unique
    foreach ($target in $targets) {
        try {
            Invoke-RestMethod -Uri "$target/api/speech/engine-register/gpu" -Method Delete `
                -Headers @{ 'X-Book-Engine-Secret' = $EngineSecret } -TimeoutSec 10 | Out-Null
            Write-Host "[AUTO-UNREGISTER] Da bao tat node GPU voi $target (he thong tu chuyen ve CPU)" -ForegroundColor Yellow
        } catch {}
    }
}

Ensure-EnvFile -ProvidedSecret $Secret | Out-Null

if ($Action -eq 'prepare') {
    Write-Host ""
    Write-Host "=== CAU HINH KET NOI TREN RENDER.COM / LAPTOP ===" -ForegroundColor Yellow
    Write-Host "ENGINE_URL=https://<ten-mien-tunnel>"
    Write-Host "BOOK_ENGINE_URL=https://<ten-mien-tunnel>"
    exit 0
}

function Test-DockerAvailable {
    if (-not (Get-Process -Name 'vmmem*' -ErrorAction SilentlyContinue)) { return $false }
    $taskDocker = Get-Command docker -ErrorAction SilentlyContinue
    if (-not $taskDocker) { return $false }
    try {
        $ver = & $taskDocker.Source info --format "{{.ServerVersion}}" 2>$null
        if ($LASTEXITCODE -eq 0 -and $ver) { return $true }
    } catch {}
    return $false
}

function Get-ListenerPid {
    param([int]$Port)
    try {
        $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($conn) { return [int]$conn.OwningProcess }
    } catch {}
    return $null
}

function Get-WorkerPid {
    $pidFile = Join-Path $runtimeDir 'worker.pid'
    if (Test-Path -LiteralPath $pidFile) {
        $savedPid = (Get-Content -LiteralPath $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
        if ($savedPid -match '^\d+$') {
            $p = Get-Process -Id ([int]$savedPid) -ErrorAction SilentlyContinue
            if ($p) { return [int]$p.Id }
        }
    }
    try {
        $procs = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue
        foreach ($pr in $procs) {
            if ($pr.CommandLine -match 'book\.worker\.js') {
                return [int]$pr.ProcessId
            }
        }
    } catch {}
    return $null
}

# Worker cho hang doi main (BOOK_QUEUE=main) cua text2speech-main; chay bang
# workers/main-queue.js nen khong bi Get-WorkerPid (book.worker.js) nham lan.
function Get-MainWorkerPid {
    try {
        $procs = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue
        foreach ($pr in $procs) {
            if ($pr.CommandLine -match 'main-queue\.js') {
                return [int]$pr.ProcessId
            }
        }
    } catch {}
    return $null
}

function Test-NativeServiceAlive {
    param([string]$Name)
    $pidFile = Join-Path $runtimeDir "$Name.pid"
    if (-not (Test-Path -LiteralPath $pidFile)) { return $false }
    $savedPid = (Get-Content -LiteralPath $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
    if ($savedPid -notmatch '^\d+$') { return $false }
    return [bool](Get-Process -Id ([int]$savedPid) -ErrorAction SilentlyContinue)
}

function Show-ServiceLogTail {
    param([string]$Name, [int]$Lines = 25)
    $errLog = Join-Path $runtimeDir "$Name.err.log"
    if (Test-Path -LiteralPath $errLog) {
        Write-Host "----- $Name.err.log ($Lines dong cuoi) -----" -ForegroundColor Yellow
        Get-Content -LiteralPath $errLog -Tail $Lines -ErrorAction SilentlyContinue | ForEach-Object { Write-Host $_ }
        Write-Host "----- het $Name.err.log -----" -ForegroundColor Yellow
    }
}

function Start-DetachedService {
    param(
        [string]$Name,
        [string]$WorkingDir,
        [hashtable]$EnvVars,
        [string]$CommandLine
    )
    $cmdPath = Join-Path $runtimeDir "run-$Name.cmd"
    $outLog = Join-Path $runtimeDir "$Name.log"
    $errLog = Join-Path $runtimeDir "$Name.err.log"
    $lines = @('@echo off')
    foreach ($k in $EnvVars.Keys) {
        $lines += "set `"$k=$($EnvVars[$k])`""
    }
    $lines += "cd /d `"$WorkingDir`""
    $lines += "$CommandLine 1>>`"$outLog`" 2>>`"$errLog`""
    [System.IO.File]::WriteAllText($cmdPath, ($lines -join "`r`n") + "`r`n", [System.Text.Encoding]::ASCII)

    $startup = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly
    $res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
        CommandLine               = "cmd.exe /c `"$cmdPath`""
        CurrentDirectory          = $WorkingDir
        ProcessStartupInformation = $startup
    }
    if ($res.ReturnValue -ne 0) {
        throw "Khong the khoi chay dich vu $Name (Win32_Process ReturnValue=$($res.ReturnValue))"
    }
    Set-Content -Path (Join-Path $runtimeDir "$Name.pid") -Value $res.ProcessId -Encoding Ascii
}

function Stop-NativeService {
    param([string]$Name)
    $pidFile = Join-Path $runtimeDir "$Name.pid"
    if (Test-Path -LiteralPath $pidFile) {
        $savedPid = (Get-Content -LiteralPath $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
        if ($savedPid -match '^\d+$') {
            Stop-Process -Id ([int]$savedPid) -Force -ErrorAction SilentlyContinue
        }
        Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
    }
    if ($Name -eq 'engine') {
        $p = Get-ListenerPid -Port 8000
        if ($p) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue }
    } elseif ($Name -eq 'vieneu') {
        $p = Get-ListenerPid -Port 8001
        if ($p) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue }
    } elseif ($Name -eq 'tunnel') {
        $p = Get-ListenerPid -Port 2000
        if ($p) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue }
        Get-Process -Name 'cloudflared' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    } elseif ($Name -eq 'worker') {
        $wp = Get-WorkerPid
        if ($wp) { Stop-Process -Id $wp -Force -ErrorAction SilentlyContinue }
    } elseif ($Name -eq 'worker-main') {
        $mp = Get-MainWorkerPid
        if ($mp) { Stop-Process -Id $mp -Force -ErrorAction SilentlyContinue }
    }
}

# Kiem tra dia chi tunnel tu Internet. Tunnel con song neu Cloudflare chuyen duoc
# yeu cau toi Engine (ke ca khi Engine tra 503 vi chua san sang). Ten mien khong
# con (DNS loi) hoac Cloudflare tra 502/504/530 nghia la tunnel da chet.
function Test-PublicTunnel {
    param([string]$Url, [int]$Attempts = 3)
    for ($i = 1; $i -le $Attempts; $i++) {
        try {
            Invoke-WebRequest -Uri "$Url/health/ready" -UseBasicParsing -TimeoutSec 10 | Out-Null
            return $true
        } catch {
            $code = $null
            if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode }
            if ($code -and $code -notin @(502, 504, 530)) { return $true }
        }
        if ($i -lt $Attempts) { Start-Sleep -Seconds 3 }
    }
    return $false
}

function Get-NativeTunnelUrl {
    for ($i = 0; $i -lt 20; $i++) {
        foreach ($f in @((Join-Path $runtimeDir 'tunnel.err.log'), (Join-Path $runtimeDir 'tunnel.log'))) {
            if (Test-Path -LiteralPath $f) {
                $content = Get-Content -LiteralPath $f -Raw -ErrorAction SilentlyContinue
                if ($content) {
                    $matchesList = [regex]::Matches($content, 'https://[a-z0-9-]+\.trycloudflare\.com')
                    if ($matchesList.Count -gt 0) {
                        return $matchesList[$matchesList.Count - 1].Value
                    }
                }
            }
        }
        try {
            $metrics = Invoke-WebRequest -Uri 'http://127.0.0.1:2000/metrics' -UseBasicParsing -TimeoutSec 3 -ErrorAction SilentlyContinue
            if ($metrics -and $metrics.Content) {
                $matchesList = [regex]::Matches($metrics.Content, 'https://[a-z0-9-]+\.trycloudflare\.com')
                if ($matchesList.Count -gt 0) {
                    return $matchesList[$matchesList.Count - 1].Value
                }
            }
        } catch {}
        Start-Sleep -Seconds 2
    }
    return $null
}

function Invoke-NativeGpuNode {
    $resolvedSecret = Get-EngineSecret
    $engineDir = Join-Path $taskRoot 'engine'
    $vieneuDir = Join-Path $engineDir 'vieneu_service'
    $backendDir = Join-Path $taskRoot 'backend'
    $enginePy = Join-Path $engineDir 'venv/Scripts/python.exe'
    $vieneuPy = Join-Path $vieneuDir '.venv/Scripts/python.exe'
    $cloudflaredExe = Join-Path $runtimeDir 'cloudflared.exe'
    $bookAudioDir = Join-Path $taskRoot 'backend/data/book-audio'
    $publicAudioDir = Join-Path $taskRoot 'backend/public/audio'

    New-Item -ItemType Directory -Force -Path $bookAudioDir, (Join-Path $publicAudioDir 'samples'), (Join-Path $publicAudioDir 'generated') | Out-Null

    switch ($Action) {
        'build' {
            Write-Host "[GPU NODE - NATIVE CUDA] Kiem tra moi truong Python CUDA (RTX 4060), Node Worker & Cloudflared..." -ForegroundColor Cyan
            if (-not (Test-Path -LiteralPath (Join-Path $backendDir 'node_modules/pg'))) {
                npm --prefix $backendDir install
            }
            if (-not (Test-Path -LiteralPath $enginePy)) { python -m venv (Join-Path $engineDir 'venv') }
            & $enginePy -m pip install -r (Join-Path $engineDir 'requirements.txt')
            if ($LASTEXITCODE -ne 0) { throw 'Khong cai duoc Engine.' }
            if (-not (Test-Path -LiteralPath $vieneuPy)) { python -m venv (Join-Path $vieneuDir '.venv') }
            & $vieneuPy -m pip install -r (Join-Path $vieneuDir 'requirements.txt') 'vieneu[cuda]==3.8.3'
            if ($LASTEXITCODE -ne 0) { throw 'Khong cai duoc VieNeu CUDA.' }
            # PyPI chi co torch ban CPU cho Windows; ban CUDA phai lay tu chi muc rieng cua PyTorch.
            # --no-cache-dir: wheel ~3.5 GB lam pip 23 bi MemoryError khi ghi/doc cache.
            $torchVersion = (& $vieneuPy -c "import torch; print(torch.__version__)" | Select-Object -Last 1)
            if ($torchVersion -notmatch '\+cu\d+') {
                Write-Host "[GPU NODE] torch trong .venv VieNeu la '$torchVersion' (khong co CUDA). Dang cai torch 2.8.0 ban CUDA 12.8..." -ForegroundColor Yellow
                & $vieneuPy -m pip install --no-cache-dir --force-reinstall --no-deps 'torch==2.8.0' 'torchaudio==2.8.0' --index-url 'https://download.pytorch.org/whl/cu128'
                if ($LASTEXITCODE -ne 0) { throw 'Khong cai duoc torch CUDA (cu128) cho VieNeu.' }
            }
            & $vieneuPy -c "import sys, torch; ok = torch.cuda.is_available(); print('[GPU NODE] torch', torch.__version__, 'CUDA:', ok, torch.cuda.get_device_name(0) if ok else ''); sys.exit(0 if ok else 1)"
            if ($LASTEXITCODE -ne 0) { throw 'torch trong .venv VieNeu khong dung duoc CUDA. Kiem tra driver NVIDIA (can ban ho tro CUDA 12.8, tu 570 tro len).' }
            if (-not (Test-Path -LiteralPath $cloudflaredExe)) {
                Invoke-WebRequest -Uri 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' -OutFile $cloudflaredExe -UseBasicParsing
            }
            Write-Host "[GPU NODE - NATIVE CUDA] Moi truong Engine, VieNeu, Worker va Cloudflared da san sang." -ForegroundColor Green
            exit 0
        }
        { $_ -in @('all', 'up') } {
            if ($Action -eq 'all') {
                & $PSCommandPath -Action build -BackendUrl $BackendUrl
                if ($LASTEXITCODE -ne 0) { throw 'Chuan bi tram GPU Windows that bai.' }
            }
            $missingTools = @('ffmpeg', 'ffprobe') | Where-Object { -not (Get-Command $_ -ErrorAction SilentlyContinue) }
            if ($missingTools) {
                throw "Khong tim thay $($missingTools -join ', ') trong PATH. Engine can FFmpeg moi bao san sang. Cai bang lenh: winget install Gyan.FFmpeg, roi mo lai PowerShell va chay lai."
            }
            $commonEnv = @{
                PYTHONUTF8               = '1'
                PYTHONIOENCODING         = 'utf-8'
                BOOK_ENGINE_SECRET       = $resolvedSecret
                BOOK_ARTIFACT_ROOT       = $bookAudioDir
                AUDIO_ROOT               = $publicAudioDir
                VIENEU_URL               = 'http://127.0.0.1:8001'
                VIENEU_DEVICE            = 'cuda'
                ENGINE_HOST              = '0.0.0.0'
                ENGINE_NODE_ROLE         = 'gpu'
                TUNNEL_METRICS_URL       = 'http://127.0.0.1:2000/metrics'
                TUNNEL_LOG_FILE          = (Join-Path $runtimeDir 'tunnel.err.log')
                REMOTE_BACKEND_URLS      = $cloudBackends
            }

            if (-not (Get-ListenerPid -Port 8001)) {
                Write-Host "[GPU NODE] Dang khoi chay dich vu VieNeu-TTS tren GPU RTX 4060 (cong 8001)..." -ForegroundColor Cyan
                Start-DetachedService -Name 'vieneu' -WorkingDir $vieneuDir -EnvVars $commonEnv `
                    -CommandLine "`"$vieneuPy`" -X utf8 -m uvicorn app:app --host 127.0.0.1 --port 8001"
            }

            $engineHealthy = $false
            try {
                $eh = Invoke-RestMethod -Uri 'http://127.0.0.1:8000/health/ready' -TimeoutSec 3
                if ($eh.status -eq 'ok') { $engineHealthy = $true }
            } catch {}

            if (-not $engineHealthy) {
                Stop-NativeService -Name 'engine'
                Write-Host "[GPU NODE] Dang khoi chay Engine VieNeu-TTS tren GPU RTX 4060 (cong 8000)..." -ForegroundColor Cyan
                Start-DetachedService -Name 'engine' -WorkingDir $engineDir -EnvVars $commonEnv `
                    -CommandLine "`"$enginePy`" -X utf8 -u main.py"

                $waitStart = Get-Date
                $lastReport = $waitStart
                for ($i = 0; $i -lt 450; $i++) {
                    Start-Sleep -Seconds 2
                    try {
                        $eh = Invoke-RestMethod -Uri 'http://127.0.0.1:8000/health/ready' -TimeoutSec 5
                        if ($eh.status -eq 'ok') {
                            $engineHealthy = $true
                            Write-Host "[GPU HEALTH] $($eh | ConvertTo-Json -Compress)" -ForegroundColor Green
                            break
                        }
                    } catch {}
                    # Bao loi ngay neu mot dich vu da thoat, thay vi cho im lang het 15 phut.
                    $vieneuUp = [bool](Get-ListenerPid -Port 8001)
                    if (-not $vieneuUp -and -not (Test-NativeServiceAlive -Name 'vieneu')) {
                        Show-ServiceLogTail -Name 'vieneu'
                        throw "VieNeu (cong 8001) da dung khi dang khoi dong. Xem log o tren hoac: .\deploy\gpu-node.ps1 -Action logs -Service vieneu"
                    }
                    if (-not (Get-ListenerPid -Port 8000) -and -not (Test-NativeServiceAlive -Name 'engine')) {
                        Show-ServiceLogTail -Name 'engine'
                        throw "Engine (cong 8000) da dung khi dang khoi dong. Xem log o tren hoac: .\deploy\gpu-node.ps1 -Action logs -Service engine"
                    }
                    if (((Get-Date) - $lastReport).TotalSeconds -ge 30) {
                        $lastReport = Get-Date
                        $elapsed = [int]((Get-Date) - $waitStart).TotalSeconds
                        $state = if ($vieneuUp) { 'VieNeu da mo cong 8001, dang cho Engine bao san sang' } else { 'VieNeu dang tai/nap model (lan dau co the mat vai phut)' }
                        Write-Host "[GPU NODE] Dang cho... ${elapsed}s - $state" -ForegroundColor DarkGray
                    }
                }
                if (-not $engineHealthy) {
                    Show-ServiceLogTail -Name 'vieneu'
                    Show-ServiceLogTail -Name 'engine'
                    throw "Engine GPU chua san sang tren cong 8000 sau 15 phut. Xem log o tren hoac: .\deploy\gpu-node.ps1 -Action logs -Service engine"
                }
            } else {
                $eh = Invoke-RestMethod -Uri 'http://127.0.0.1:8000/health/ready' -TimeoutSec 5
                Write-Host "[GPU HEALTH] $($eh | ConvertTo-Json -Compress)" -ForegroundColor Green
            }

            $dbUrl = Get-ConfiguredDatabaseUrl
            if ($dbUrl) {
                if (-not (Get-WorkerPid)) {
                    Write-Host "[GPU NODE] Dang khoi chay Book Worker (node workers/book.worker.js) tren PC..." -ForegroundColor Cyan
                    $nodeExe = (Get-Command node).Source
                    $workerEnv = @{
                        BOOK_ENGINE_SECRET  = $resolvedSecret
                        ENGINE_URL          = 'http://127.0.0.1:8000'
                        BOOK_ENGINE_URL     = 'http://127.0.0.1:8000'
                        BOOK_ARTIFACT_ROOT  = $bookAudioDir
                        BOOK_WORKER_ID_FILE = (Join-Path $runtimeDir 'worker.id')
                        DATABASE_URL        = $dbUrl
                    }
                    Start-DetachedService -Name 'worker' -WorkingDir $backendDir -EnvVars $workerEnv `
                        -CommandLine "`"$nodeExe`" workers/book.worker.js"
                    Start-Sleep -Seconds 2
                }
                $wp = Get-WorkerPid
                if ($wp) {
                    Write-Host "[GPU WORKER] Book Worker dang chay tren PC (PID=$wp, ket noi truc tiep Engine GPU 127.0.0.1:8000)." -ForegroundColor Green
                } else {
                    Write-Warning "[GPU WORKER] Book Worker chua khoi dong duoc. Xem log: .\deploy\gpu-node.ps1 -Action logs -Service worker"
                }
            } else {
                Write-Warning "[GPU WORKER] Chua tim thay DATABASE_URL (Supabase PostgreSQL) trong .env.local / deploy/engine.gpu.env de chay Worker tren PC."
            }

            # Worker hang doi main: web text2speech-main chi thay worker nay (main_worker_leases).
            $mainWorkerEnvFile = Join-Path $PSScriptRoot 'main-worker.env'
            if (Test-Path -LiteralPath $mainWorkerEnvFile) {
                if (-not (Get-MainWorkerPid)) {
                    Write-Host "[GPU NODE] Dang khoi chay Book Worker hang doi main (workers/main-queue.js)..." -ForegroundColor Cyan
                    $nodeExe = (Get-Command node).Source
                    # Bien dat o day duoc uu tien hon gia tri trong main-worker.env.
                    $mainWorkerEnv = @{
                        BOOK_QUEUE          = 'main'
                        BOOK_ENGINE_SECRET  = $resolvedSecret
                        ENGINE_URL          = 'http://127.0.0.1:8000'
                        BOOK_ENGINE_URL     = 'http://127.0.0.1:8000'
                        BOOK_ARTIFACT_ROOT  = $bookAudioDir
                        BOOK_WORKER_ID_FILE = (Join-Path $runtimeDir 'worker-main.id')
                    }
                    Start-DetachedService -Name 'worker-main' -WorkingDir $backendDir -EnvVars $mainWorkerEnv `
                        -CommandLine "`"$nodeExe`" --env-file=`"$mainWorkerEnvFile`" workers/main-queue.js"
                    Start-Sleep -Seconds 3
                }
                $mp = Get-MainWorkerPid
                if ($mp) {
                    Write-Host "[GPU WORKER] Book Worker main dang chay (PID=$mp, Engine GPU 127.0.0.1:8000)." -ForegroundColor Green
                } else {
                    Show-ServiceLogTail -Name 'worker-main' -Lines 15
                    Write-Warning "[GPU WORKER] Book Worker main chua khoi dong duoc. Xem log: .\deploy\gpu-node.ps1 -Action logs -Service worker-main"
                }
            } else {
                Write-Warning "[GPU WORKER] Khong co deploy\main-worker.env nen chua chay worker cho web main (text2speech-main). Chep file nay tu may da cau hinh roi chay lai."
            }

            & $PSCommandPath -Action tunnel -BackendUrl $BackendUrl
            exit 0
        }
        { $_ -in @('tunnel', 'register') } {
            $tunnelPid = Get-ListenerPid -Port 2000
            if ($tunnelPid) {
                # cloudflared van chay chua chac dia chi cu con dung (quick tunnel co the
                # bi Cloudflare thu hoi), nen thu goi tu Internet truoc khi dung lai.
                $existingUrl = Get-NativeTunnelUrl
                if (-not $existingUrl -or -not (Test-PublicTunnel -Url $existingUrl)) {
                    Write-Warning "[GPU NODE] Tunnel cu ($existingUrl) khong con truy cap duoc tu Internet. Dang mo tunnel moi..."
                    Stop-NativeService -Name 'tunnel'
                    Start-Sleep -Seconds 2
                    $tunnelPid = $null
                }
            }
            if (-not $tunnelPid) {
                Stop-NativeService -Name 'tunnel'
                Write-Host "[GPU NODE] Dang mo Cloudflare Tunnel cho http://127.0.0.1:8000 ..." -ForegroundColor Cyan
                Remove-Item -LiteralPath (Join-Path $runtimeDir 'tunnel.log'), (Join-Path $runtimeDir 'tunnel.err.log') -Force -ErrorAction SilentlyContinue
                Start-DetachedService -Name 'tunnel' -WorkingDir $runtimeDir -EnvVars @{} `
                    -CommandLine "`"$cloudflaredExe`" tunnel --no-autoupdate --metrics 127.0.0.1:2000 --url http://127.0.0.1:8000"
            }
            $tunnelUrl = Get-NativeTunnelUrl
            if ($tunnelUrl) {
                Write-Host ""
                Write-Host "==================================================================" -ForegroundColor Green
                Write-Host "  CLOUDFLARE TUNNEL CHO ENGINE GPU (RTX 4060) DA SAN SANG!        " -ForegroundColor Green
                Write-Host "==================================================================" -ForegroundColor Green
                Write-Host "ENGINE_URL=$tunnelUrl" -ForegroundColor Cyan
                Write-Host "==================================================================" -ForegroundColor Green
                Register-EngineNode -TunnelUrl $tunnelUrl -EngineSecret $resolvedSecret
            } else {
                Write-Warning "[GPU NODE] Chua lay duoc URL Cloudflare Tunnel. Xem log: .\deploy\gpu-node.ps1 -Action logs -Service tunnel"
            }
            exit 0
        }
        'status' {
            $ePid = Get-ListenerPid -Port 8000
            $vPid = Get-ListenerPid -Port 8001
            $tPid = Get-ListenerPid -Port 2000
            $wPid = Get-WorkerPid
            $eHealth = 'stopped'
            $vHealth = 'stopped'
            if ($ePid) {
                try {
                    $r = Invoke-RestMethod -Uri 'http://127.0.0.1:8000/health/ready' -TimeoutSec 3
                    $eHealth = "healthy ($($r.device) - $($r.gpu_name))"
                } catch { $eHealth = 'starting/unhealthy' }
            }
            if ($vPid) {
                try {
                    $r = Invoke-RestMethod -Uri 'http://127.0.0.1:8001/health/ready' -TimeoutSec 3
                    $vHealth = "healthy ($($r.device))"
                } catch { $vHealth = 'starting/loading-model' }
            }
            $tUrl = if ($tPid) { Get-NativeTunnelUrl } else { $null }
            $tAlive = if ($tUrl) { Test-PublicTunnel -Url $tUrl -Attempts 1 } else { $false }
            $wStatus = if ($wPid) { 'running (local-ssd + gpu)' } elseif (Get-ConfiguredDatabaseUrl) { 'stopped' } else { 'missing DATABASE_URL' }
            $mPid = Get-MainWorkerPid
            $mStatus = if ($mPid) { 'running (queue main)' } elseif (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'main-worker.env')) { 'stopped' } else { 'missing deploy\main-worker.env' }
            [PSCustomObject]@{ Service = 'engine'; Mode = 'native-cuda'; Port = 8000; PID = $ePid; Status = $eHealth }
            [PSCustomObject]@{ Service = 'vieneu'; Mode = 'native-cuda'; Port = 8001; PID = $vPid; Status = $vHealth }
            [PSCustomObject]@{ Service = 'worker'; Mode = 'native-node'; Port = '-';  PID = $wPid; Status = $wStatus }
            [PSCustomObject]@{ Service = 'worker-main'; Mode = 'native-node'; Port = '-';  PID = $mPid; Status = $mStatus }
            [PSCustomObject]@{ Service = 'tunnel'; Mode = 'cloudflared'; Port = 2000; PID = $tPid; Status = $(if ($tUrl -and $tAlive) { "online ($tUrl)" } elseif ($tUrl) { "DEAD ($tUrl) - chay: -Action tunnel" } elseif ($tPid) { 'running' } else { 'stopped' }) }
            exit 0
        }
        'logs' {
            $targets = if ($Service) { @($Service) } else { @('engine', 'vieneu', 'worker', 'worker-main', 'tunnel') }
            foreach ($svc in $targets) {
                Write-Host "=== LOGS: $svc ===" -ForegroundColor Cyan
                foreach ($suffix in @('log', 'err.log')) {
                    $lf = Join-Path $runtimeDir "$svc.$suffix"
                    if (Test-Path -LiteralPath $lf) {
                        Get-Content -LiteralPath $lf -Tail 50
                    }
                }
            }
            exit 0
        }
        'stop' {
            if ($resolvedSecret -and $Service -notin @('vieneu', 'worker', 'worker-main')) {
                Unregister-EngineNode -EngineSecret $resolvedSecret
            }
            $targets = if ($Service) { @($Service) } else { @('worker', 'worker-main', 'tunnel', 'engine', 'vieneu') }
            foreach ($svc in $targets) {
                Stop-NativeService -Name $svc
                Write-Host "[GPU NODE] Da dung dich vu: $svc" -ForegroundColor Yellow
            }
            exit 0
        }
    }
}

if (-not (Test-DockerAvailable)) {
    Invoke-NativeGpuNode
    exit 0
}

$taskDockerPath = (Get-Command docker).Source
$env:TTS_GPU_BACKEND_URLS = $cloudBackends
$baseCompose = @('compose', '-f', $composeFile)

function Start-TunnelAndPrint {
    $argsList = $baseCompose + @('up', '-d', 'tunnel')
    & $taskDockerPath @argsList
    if ($LASTEXITCODE -ne 0) { throw "Khong bat duoc container Cloudflare Tunnel." }

    $tunnelUrl = $null
    for ($i = 0; $i -lt 15; $i++) {
        Start-Sleep -Seconds 2
        $logs = & $taskDockerPath @baseCompose logs --tail 100 tunnel 2>&1 | Out-String
        $urls = [regex]::Matches($logs, 'https://[a-z0-9-]+\.trycloudflare\.com')
        if ($urls.Count -gt 0) {
            $tunnelUrl = $urls[$urls.Count - 1].Value
            break
        }
    }
    $resolvedSecret = Get-EngineSecret
    if ($tunnelUrl) {
        Write-Host ""
        Write-Host "==================================================================" -ForegroundColor Green
        Write-Host "  CLOUDFLARE TUNNEL CHO ENGINE GPU (RTX 4060) DA SAN SANG!        " -ForegroundColor Green
        Write-Host "==================================================================" -ForegroundColor Green
        Write-Host "ENGINE_URL=$tunnelUrl" -ForegroundColor Cyan
        Write-Host "==================================================================" -ForegroundColor Green
        Register-EngineNode -TunnelUrl $tunnelUrl -EngineSecret $resolvedSecret
    } else {
        Write-Host "[GPU NODE] Dang khoi tao lien ket Cloudflare Tunnel. Xem lai bang: .\deploy\gpu-node.ps1 -Action logs -Service tunnel" -ForegroundColor Yellow
    }
}

switch ($Action) {
    'all' {
        Write-Host "[1/3] Dang build Docker image CUDA cho Engine va VieNeu..." -ForegroundColor Cyan
        $buildArgs = $baseCompose + @('build')
        & $taskDockerPath @buildArgs
        if ($LASTEXITCODE -ne 0) { throw "Build image GPU that bai." }

        Write-Host "[2/3] Dang khoi chay Engine va VieNeu tren GPU..." -ForegroundColor Cyan
        $upArgs = $baseCompose + @('up', '-d', '--wait', '--wait-timeout', '1800', 'engine', 'vieneu')
        & $taskDockerPath @upArgs
        if ($LASTEXITCODE -ne 0) { throw "Khoi chay Engine/VieNeu GPU that bai." }

        try {
            $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8000/health/ready' -TimeoutSec 10
            Write-Host "[GPU HEALTH] $($health | ConvertTo-Json -Compress)" -ForegroundColor Green
        } catch {
            Write-Warning "Engine dang khoi dong them: $($_.Exception.Message)"
        }

        Write-Host "[3/3] Dang mo Cloudflare Tunnel va tu dong dang ky voi Backend..." -ForegroundColor Cyan
        Start-TunnelAndPrint
        exit 0
    }
    'build' {
        $argsList = $baseCompose + @('build')
        if ($Service) { $argsList += $Service }
        & $taskDockerPath @argsList
    }
    'up' {
        $argsList = $baseCompose + @('up', '-d', '--wait', '--wait-timeout', '1800', 'engine', 'vieneu')
        & $taskDockerPath @argsList
        if ($LASTEXITCODE -eq 0) {
            Write-Host "[GPU NODE] Kiem tra trang thái GPU tai http://127.0.0.1:8000/health/ready ..." -ForegroundColor Cyan
            try {
                $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8000/health/ready' -TimeoutSec 10
                Write-Host ($health | ConvertTo-Json -Depth 4) -ForegroundColor Green
            } catch {
                Write-Warning "Engine dang khoi dong them: $($_.Exception.Message)"
            }
            Start-TunnelAndPrint
            exit 0
        }
    }
    'tunnel' {
        Start-TunnelAndPrint
        exit 0
    }
    'register' {
        Start-TunnelAndPrint
        exit 0
    }
    'status' {
        & $taskDockerPath @baseCompose ps
    }
    'logs' {
        $argsList = $baseCompose + @('logs', '--tail', '80')
        if ($Service) { $argsList += $Service }
        & $taskDockerPath @argsList
    }
    'stop' {
        $resolvedSecret = Get-EngineSecret
        if ($resolvedSecret -and $Service -notin @('vieneu')) {
            Unregister-EngineNode -EngineSecret $resolvedSecret
        }
        $argsList = $baseCompose + @('stop')
        if ($Service) { $argsList += $Service }
        & $taskDockerPath @argsList
    }
}
if ($LASTEXITCODE -ne 0) { throw "Lenh Docker Compose tren GPU Node chua hoan tat." }
