#requires -Version 5.1
<#
.SYNOPSIS
  Переключение LLM-провайдеров ZCode через локальный guardrails-прокси.

.USAGE
  zcode-route.ps1 -Preview             # предпросмотр: кого найдёт и куда переключит
  zcode-route.ps1 -Status              # текущее состояние
  zcode-route.ps1 -On [-IncludeZai]    # включить роутинг через прокси
  zcode-route.ps1 -Off                 # выключить (восстановить оригинальные URL)

.NOTES
  - Правит только baseUrl в ~/.zcode/v2/provider_config.json; перед каждой записью — бэкап.
  - Оригинальные URL сохраняются в снапшот (zcode-route-state.json) при -On.
  - Список провайдеров и порты берутся из docker-compose.yml рядом со скриптом; провайдеры ищутся
    в provider_config.json по baseUrl, templateId или providerName. Порядок — из providerOrder.
    Если прокси провайдера не отвечает, -On его пропускает с предупреждением, остальных переключает.
  - После переключения перезапустите ZCode: конфиг читается при старте.
  - DeepSeek (шаблонный, anthropic-messages на api.deepseek.com/anthropic) переключается инжектом
    api-блока поверх шаблона; -Off удаляет блок и возвращает шаблон. Override шаблона —
    недокументированный механизм: после -On проверьте фактический трафик.
  - z.ai account-провайдеры: override api.baseUrl — эксперимент (недокументированный механизм),
    включается только явно ключом -IncludeZai.
#>
[CmdletBinding(DefaultParameterSetName = 'status')]
param(
    [Parameter(ParameterSetName = 'on')]  [switch]$On,
    [Parameter(ParameterSetName = 'off')] [switch]$Off,
    [Parameter(ParameterSetName = 'status')] [switch]$Status,
    [Parameter(ParameterSetName = 'preview')] [switch]$Preview,
    [switch]$IncludeZai,
    [switch]$Force
)

$ErrorActionPreference = 'Stop'

$cfgPath     = Join-Path $env:USERPROFILE '.zcode\v2\provider_config.json'
$statePath   = Join-Path $PSScriptRoot 'zcode-route-state.json'
$composePath = Join-Path $PSScriptRoot 'docker-compose.yml'
$envPath     = Join-Path $PSScriptRoot '.env'

# Сервисы-шаблоны: путь клиента и тип API, если в конфиге нет api (переключаются инжектом api-блока).
$TemplateInfo = @{
    'deepseek' = @{ Path = '/anthropic';     InjectType = 'anthropic-messages' }
    'zai'      = @{ Path = '/api/anthropic'; InjectType = 'anthropic-messages' }
}
# Опечатки в клиентских URL: прокси их принимает, но лучше исправить сразу.
$PathOverrides = @{
    'openrouter' = @{ '/chat/completion' = '/chat/completions' }
}
# Красивые имена для статуса, если в конфиге providerName пустой.
$DisplayNames = @{
    'zai' = 'Z.ai Coding Plan (individual)'
}

function Get-ZcodeRunning {
    Get-Process | Where-Object { $_.ProcessName -match '(?i)zcode' } | Select-Object -First 1
}

function Assert-ZcodeClosed {
    $p = Get-ZcodeRunning
    if ($p -and -not $Force) {
        Write-Host "Найден запущенный ZCode (PID $($p.Id))." -ForegroundColor Yellow
        Write-Host "Правка конфига при работающем приложении может быть перезаписана при его выходе." -ForegroundColor Yellow
        Write-Host "Закройте ZCode и повторите, либо запустите с -Force (потом всё равно перезапустите ZCode)." -ForegroundColor Yellow
        exit 1
    }
}

function Save-Backup {
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $bak = "$cfgPath.bak-route-$stamp"
    Copy-Item -LiteralPath $cfgPath -Destination $bak
    Write-Host "Бэкап: $bak" -ForegroundColor DarkGray
}

function Load-Config {
    Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
}

function Save-Config($cfg) {
    $json = $cfg | ConvertTo-Json -Depth 64
    [System.IO.File]::WriteAllText($cfgPath, $json, (New-Object System.Text.UTF8Encoding($false)))
}

function Get-ProviderRules($cfg) { @($cfg.config.providerConfigRules.providerRules) }

function Find-Rule($rules, [string]$id) {
    foreach ($r in $rules) { if ($r.providerId -eq $id) { return $r } }
    $null
}

function Test-ProxyAlive([int]$port) {
    try {
        $resp = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 -Uri "http://127.0.0.1:$port/healthz"
        return ($resp.StatusCode -eq 200)
    } catch { return $false }
}

# Оригинальный (не-прокси) baseUrl провайдера из бэкапов конфига: свежайший сверху.
# Нужно, когда провайдер уже переключён вручную и в снапшоте скрипта его нет.
function Get-OriginalFromBackups($rules, [string]$id) {
    $baks = Get-ChildItem -Path "$cfgPath.bak-*" -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending
    foreach ($b in $baks) {
        try {
            $cfg = Get-Content -LiteralPath $b.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
            $r = Find-Rule @($cfg.config.providerConfigRules.providerRules) $id
            if ($r -and $r.config -and $r.config.api) {
                $u = $r.config.api.baseUrl
                if ($u -and ($u -notlike 'http://127.0.0.1:808*')) { return $u }
            }
        } catch { continue }
    }
    return $null
}

function Load-DotEnv {
    $map = @{}
    if (-not (Test-Path -LiteralPath $envPath)) { return $map }
    foreach ($line in Get-Content -LiteralPath $envPath) {
        $s = $line.Trim()
        if (-not $s -or $s.StartsWith('#')) { continue }
        if ($s -match '^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
            $k = $Matches[1]
            $v = $Matches[2].Trim()
            if ($v.Length -ge 2 -and (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'")))) {
                $v = $v.Substring(1, $v.Length - 2)
            }
            $map[$k] = $v
        }
    }
    return $map
}

function Get-ComposeServices {
    param([string]$Path, [hashtable]$EnvMap)
    if (-not (Test-Path -LiteralPath $Path)) { throw "docker-compose.yml не найден: $Path" }
    $services = [ordered]@{}
    $current = $null
    $inServices = $false
    foreach ($line in Get-Content -LiteralPath $Path) {
        if ($line -match '^\s*#' -or $line -match '^\s*$') { continue }
        if ($line -match '^[A-Za-z_][A-Za-z0-9_]*:') {
            $inServices = ($line -match '^services\s*:\s*$')
            continue
        }
        if (-not $inServices) { continue }
        if ($line -match '^  ([A-Za-z0-9_.-]+)\s*:\s*$') {
            $current = $Matches[1]
            $services[$current] = [pscustomobject]@{
                Name     = $current
                Upstream = $null
                Port     = $null
                Paths    = $null
            }
            continue
        }
        if (-not $current) { continue }
        if ($line -match 'GUARDRAILS_UPSTREAM_BASE_URL\s*:\s*"?([^"\s]+)"?') {
            $raw = $Matches[1]
            if ($raw -match '^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$') {
                $var = $Matches[1]
                if ($EnvMap.ContainsKey($var)) { $services[$current].Upstream = $EnvMap[$var] }
                elseif (Test-Path "env:$var") { $services[$current].Upstream = (Get-Item "env:$var").Value }
            } else {
                $services[$current].Upstream = $raw
            }
        } elseif ($line -match '(\d+):8080') {
            if (-not $services[$current].Port) { $services[$current].Port = [int]$Matches[1] }
        } elseif ($line -match 'GUARDRAILS_PATHS\s*:\s*"?([^"]+)"?') {
            $services[$current].Paths = $Matches[1]
        }
    }
    return $services
}

function Normalize-Name([string]$s) {
    if (-not $s) { return '' }
    return ($s -replace '[^\p{L}\p{N}]', '').ToLowerInvariant()
}

function Test-UrlMatch([string]$url, [string]$upstream) {
    if (-not $url -or -not $upstream) { return $false }
    try { $u = [uri]$url } catch { return $false }
    try { $up = [uri]$upstream } catch { return $false }
    if ($u.Host -ine $up.Host) { return $false }
    $upPath = $up.AbsolutePath; if (-not $upPath) { $upPath = '/' }
    $uPath  = $u.AbsolutePath;  if (-not $uPath)  { $uPath = '/' }
    if ($upPath -eq '/') { return $true }
    if (-not $uPath.StartsWith($upPath, [System.StringComparison]::Ordinal)) { return $false }
    if ($uPath.Length -eq $upPath.Length) { return $true }
    return ($uPath[$upPath.Length] -eq '/')
}

function Find-MatchService {
    param($Rule, $Services)

    # z.ai account-провайдеры: ни baseUrl, ни templateId, только id и сервис zai
    if ($Rule.providerId -like 'account:zai-*' -and $Rule.providerId -notlike '*start-plan*') {
        foreach ($s in $Services.Values) { if ($s.Name -ieq 'zai') { return $s } }
        return $null
    }

    $providerUrl = $null
    if ($Rule.config -and $Rule.config.api -and $Rule.config.api.baseUrl) { $providerUrl = $Rule.config.api.baseUrl }

    if ($providerUrl) {
        if ($providerUrl -like 'http://127.0.0.1:*') {
            try { $port = ([uri]$providerUrl).Port } catch { $port = 0 }
            foreach ($s in $Services.Values) { if ($s.Port -eq $port) { return $s } }
            return $null
        }
        $best = $null; $bestLen = -1
        foreach ($s in $Services.Values) {
            if (-not $s.Upstream) { continue }
            if (Test-UrlMatch $providerUrl $s.Upstream) {
                try { $len = ([uri]$s.Upstream).AbsolutePath.Length } catch { $len = 0 }
                if ($len -gt $bestLen) { $best = $s; $bestLen = $len }
            }
        }
        if ($best) { return $best }
    }

    if ($Rule.templateId) {
        foreach ($s in $Services.Values) { if ($s.Name -ieq $Rule.templateId) { return $s } }
    }
    if ($Rule.providerName) {
        $norm = Normalize-Name $Rule.providerName
        foreach ($s in $Services.Values) { if ((Normalize-Name $s.Name) -eq $norm) { return $s } }
    }
    return $null
}

function Get-ProxyUrl {
    param($Rule, $Service, [string]$ProviderUrl)
    if ($ProviderUrl -and $ProviderUrl -like 'http://127.0.0.1:*') {
        # уже через прокси: оставляем как есть, чтобы цикл увидел равенство и не сломал ручной override
        return $ProviderUrl
    }
    if ($ProviderUrl) {
        try { $u = [uri]$ProviderUrl } catch { return $null }
        $path = $u.AbsolutePath
        if (-not $path) { $path = '' }
        $path = $path.TrimEnd('/')
        if ($PathOverrides.ContainsKey($Service.Name)) {
            foreach ($k in $PathOverrides[$Service.Name].Keys) { $path = $path.Replace($k, $PathOverrides[$Service.Name][$k]) }
        }
        return "http://127.0.0.1:$($Service.Port)$path"
    }
    if ($TemplateInfo.ContainsKey($Service.Name)) {
        return "http://127.0.0.1:$($Service.Port)$($TemplateInfo[$Service.Name].Path)"
    }
    return $null
}

function Get-RouteTargets {
    param($Cfg, $Services, [bool]$IncludeZai)
    $rules = @(Get-ProviderRules $Cfg)
    $byId = @{}
    foreach ($r in $rules) { $byId[$r.providerId] = $r }

    $orderedIds = @()
    if ($Cfg.config.providerOrder) { $orderedIds += @($Cfg.config.providerOrder) }
    foreach ($r in $rules) { if ($orderedIds -notcontains $r.providerId) { $orderedIds += $r.providerId } }

    $targets = @()
    foreach ($id in $orderedIds) {
        $rule = $byId[$id]
        if (-not $rule) { continue }

        if ($id -like 'account:zai-*') {
            if (-not $IncludeZai) { continue }
            if ($id -like '*start-plan*') { continue }
        }

        $service = Find-MatchService $rule $Services
        if (-not $service) { continue }
        if (-not $service.Port) { continue }
        if (-not $service.Upstream -and -not $TemplateInfo.ContainsKey($service.Name)) { continue }

        $providerUrl = $null
        if ($rule.config -and $rule.config.api -and $rule.config.api.baseUrl) { $providerUrl = $rule.config.api.baseUrl }

        $proxy = Get-ProxyUrl -Rule $rule -Service $service -ProviderUrl $providerUrl
        if (-not $proxy) { continue }

        $injectType = $null
        if ($TemplateInfo.ContainsKey($service.Name)) { $injectType = $TemplateInfo[$service.Name].InjectType }

        $name = $rule.providerName
        if (-not $name -and $DisplayNames.ContainsKey($service.Name)) { $name = $DisplayNames[$service.Name] }
        if (-not $name) { $name = $service.Name }

        $targets += [pscustomobject]@{
            providerId = $id
            name       = $name
            proxy      = $proxy
            port       = $service.Port
            injectType = $injectType
            isTemplate = ($null -eq $providerUrl)
        }
    }
    return $targets
}

function Show-Status {
    $cfg = Load-Config
    $envMap = Load-DotEnv
    $services = Get-ComposeServices -Path $composePath -EnvMap $envMap
    $targets = Get-RouteTargets -Cfg $cfg -Services $services -IncludeZai $IncludeZai
    $rules = Get-ProviderRules $cfg

    Write-Host "Состояние роутинга ZCode -> guardrails (конфиг: $cfgPath)" -ForegroundColor Cyan
    $routed = 0
    foreach ($t in $targets) {
        $rule = Find-Rule $rules $t.providerId
        $cur = $null
        if ($rule.config -and $rule.config.api) { $cur = $rule.config.api.baseUrl }
        if (-not $cur) {
            if ($t.injectType) {
                Write-Host ("  {0,-16} {1,-46} {2}" -f $t.name, 'шаблон провайдера', 'включается при -On (инжект api)') -ForegroundColor DarkGray
            } else {
                Write-Host ("  {0,-16} baseUrl не задан" -f $t.name) -ForegroundColor Yellow
            }
        } elseif ($cur -like 'http://127.0.0.1:808*') {
            $routed++
            Write-Host ("  {0,-16} {1,-46} ЧЕРЕЗ ПРОКСИ" -f $t.name, $cur) -ForegroundColor Green
        } else {
            Write-Host ("  {0,-16} {1,-46} напрямую" -f $t.name, $cur)
        }
    }
    Write-Host ""
    Write-Host "Через прокси: $routed провайдеров. Консоли аудита: 127.0.0.1:9181..9189" -ForegroundColor Cyan
    if (Test-Path $statePath) {
        $st = Get-Content -LiteralPath $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
        Write-Host "Снапшот оригинальных URL от $($st.routedOn)" -ForegroundColor DarkGray
    } else {
        Write-Host "Снапшота нет: -On ни разу не выполнялся этим скриптом." -ForegroundColor DarkGray
    }
}

function Show-Preview {
    $cfg = Load-Config
    $envMap = Load-DotEnv
    if (-not (Test-Path -LiteralPath $envPath)) { Write-Host "Внимание: нет .env ($envPath) — upstream может быть пустым." -ForegroundColor Yellow }
    $services = Get-ComposeServices -Path $composePath -EnvMap $envMap
    $targets = Get-RouteTargets -Cfg $cfg -Services $services -IncludeZai $IncludeZai

    Write-Host "Сервисы в compose ($composePath):" -ForegroundColor Cyan
    foreach ($s in $services.Values) {
        Write-Host ("  {0,-14} upstream={1,-42} port={2}" -f $s.Name, $s.Upstream, $s.Port)
    }
    Write-Host ""
    Write-Host "Будут переключены:" -ForegroundColor Cyan
    if ($targets.Count -eq 0) { Write-Host "  (ничего не найдено)" -ForegroundColor Yellow }
    foreach ($t in $targets) {
        Write-Host ("  {0,-26} {1,-24} -> {2}" -f $t.providerId, $t.name, $t.proxy)
    }

    $matchedIds = @($targets | ForEach-Object { $_.providerId })
    $unmatched = @(Get-ProviderRules $cfg | Where-Object {
        $matchedIds -notcontains $_.providerId -and $_.providerId -notlike 'account:zai-*'
    })
    if ($unmatched.Count -gt 0) {
        Write-Host ""
        Write-Host "Нет подходящего сервиса в compose (пропущены):" -ForegroundColor Yellow
        foreach ($r in $unmatched) {
            $u = if ($r.config -and $r.config.api) { $r.config.api.baseUrl } else { '' }
            Write-Host ("  {0,-26} {1,-24} {2}" -f $r.providerId, $r.providerName, $u)
        }
    }
}

if ($Preview) { Show-Preview; exit 0 }
if ($Status -or ($PSCmdlet.ParameterSetName -eq 'status')) { Show-Status; exit 0 }

if ($On) {
    Assert-ZcodeClosed

    $cfg = Load-Config
    $envMap = Load-DotEnv
    if (-not (Test-Path -LiteralPath $envPath)) {
        Write-Host "Внимание: нет файла .env ($envPath). Upstream-адреса в compose могут остаться пустыми — прокси не заработает. Скопируйте .env.example в .env." -ForegroundColor Yellow
    }
    $services = Get-ComposeServices -Path $composePath -EnvMap $envMap
    $targets = Get-RouteTargets -Cfg $cfg -Services $services -IncludeZai $IncludeZai
    $rules = Get-ProviderRules $cfg

    if (@($targets).Count -eq 0) {
        Write-Host "Не найдено ни одного провайдера, который есть и в конфиге, и в compose." -ForegroundColor Yellow
        Write-Host "Проверьте docker-compose.yml и .env. Предпросмотр: .\zcode-route.ps1 -Preview" -ForegroundColor Yellow
        exit 1
    }

    # Живость прокси: провайдеры с недоступным прокси пропускаем, а не роняем переключение.
    $alive = @{}
    $checkPorts = @($targets | ForEach-Object { $_.port })
    foreach ($p in ($checkPorts | Select-Object -Unique)) { $alive[$p] = (Test-ProxyAlive $p) }
    $dead = @($checkPorts | Select-Object -Unique | Where-Object { -not $alive[$_] })
    if ($dead.Count -gt 0) {
        Write-Host ("Прокси не отвечает на портах: {0}. Эти провайдеры пропущены." -f ($dead -join ', ')) -ForegroundColor Yellow
    }

    # снапшот оригиналов: сохраняем накопленный, если был
    $originals = [ordered]@{}
    if (Test-Path $statePath) {
        $prev = Get-Content -LiteralPath $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($prev.originals) { foreach ($p in $prev.originals.PSObject.Properties) { $originals[$p.Name] = $p.Value } }
    }

    $applied = 0
    foreach ($t in $targets) {
        if (-not $alive[$t.port]) {
            Write-Host ("  пропущен {0}: прокси на порту {1} не отвечает" -f $t.name, $t.port) -ForegroundColor Yellow
            continue
        }
        $id = $t.providerId
        $rule = Find-Rule $rules $id
        if (-not $rule) { Write-Host ("  пропущен {0}: провайдер не найден" -f $t.name) -ForegroundColor Yellow; continue }
        $hasApi = $rule.config -and $rule.config.PSObject.Properties['api']
        if (-not $hasApi -and -not $t.injectType) { Write-Host ("  пропущен {0}: в конфиге нет api" -f $t.name) -ForegroundColor Yellow; continue }
        if (-not $hasApi) {
            # шаблонный провайдер: инжект api-блока поверх шаблона (-Off удалит блок, вернув шаблон)
            $originals[$id] = $null
            $api = [pscustomobject]@{ type = $t.injectType; baseUrl = $t.proxy }
            $rule.config | Add-Member -MemberType NoteProperty -Name 'api' -Value $api -Force
            $applied++
            Write-Host ("  {0,-16} -> {1}  (инжект api поверх шаблона)" -f $t.name, $t.proxy)
            continue
        }
        $cur = $rule.config.api.baseUrl
        if (-not $cur) { Write-Host ("  пропущен {0}: baseUrl пуст" -f $t.name) -ForegroundColor Yellow; continue }
        if ($cur -ne $t.proxy) {
            $originals[$id] = $cur
            $rule.config.api.baseUrl = $t.proxy
            $applied++
        } elseif (-not $originals.Contains($id)) {
            # уже через прокси (например, переключён вручную): достаём оригинал из бэкапов,
            # иначе -Off этот провайдер не вернёт
            $rec = Get-OriginalFromBackups $rules $id
            if ($rec) {
                $originals[$id] = $rec
                Write-Host ("  {0,-16} уже через прокси; оригинал для -Off найден в бэкапах: {1}" -f $t.name, $rec) -ForegroundColor DarkGray
            } else {
                Write-Host ("  {0,-16} уже через прокси; оригинал не найден в бэкапах — -Off его не вернёт" -f $t.name) -ForegroundColor Yellow
            }
        }
        Write-Host ("  {0,-16} -> {1}" -f $t.name, $t.proxy)
    }

    Save-Backup
    Save-Config $cfg
    [pscustomobject]@{ routedOn = (Get-Date -Format 'o'); originals = $originals } |
        ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $statePath -Encoding UTF8

    Write-Host ""
    Write-Host "Готово: переключено провайдеров: $applied. Перезапустите ZCode." -ForegroundColor Green
    Write-Host "Откат: .\zcode-route.ps1 -Off" -ForegroundColor Green
    exit 0
}

if ($Off) {
    Assert-ZcodeClosed
    if (-not (Test-Path $statePath)) {
        Write-Host "Снапшот не найден ($statePath): -On этим скриптом не выполнялся, восстанавливать нечего." -ForegroundColor Yellow
        exit 1
    }
    $state = Get-Content -LiteralPath $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
    $cfg = Load-Config
    $rules = Get-ProviderRules $cfg
    $restored = 0
    foreach ($prop in $state.originals.PSObject.Properties) {
        $id = $prop.Name
        $orig = $prop.Value
        $rule = Find-Rule $rules $id
        if (-not $rule) { Write-Host ("  пропущен {0}: провайдер не найден" -f $id) -ForegroundColor Yellow; continue }
        if ($null -eq $orig) {
            if ($rule.config -and $rule.config.PSObject.Properties['api']) {
                $rule.config.PSObject.Properties.Remove('api')
                $restored++
                Write-Host ("  {0}: api override удалён" -f $id)
            }
        } else {
            if ($rule.config -and $rule.config.api -and $rule.config.api.baseUrl -ne $orig) {
                $rule.config.api.baseUrl = $orig
                $restored++
                Write-Host ("  {0}: baseUrl восстановлен -> {1}" -f $id, $orig)
            }
        }
    }
    Save-Backup
    Save-Config $cfg
    Remove-Item -LiteralPath $statePath
    Write-Host ""
    Write-Host "Готово: восстановлено провайдеров: $restored. Перезапустите ZCode." -ForegroundColor Green
    exit 0
}
