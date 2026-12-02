#requires -Version 5.1
<#
.SYNOPSIS
  Переключение LLM-провайдеров ZCode через локальный guardrails-прокси.

.USAGE
  zcode-route.ps1 -Status              # текущее состояние
  zcode-route.ps1 -On [-IncludeZai]    # включить роутинг через прокси
  zcode-route.ps1 -Off                 # выключить (восстановить оригинальные URL)

.NOTES
  - Правит только baseUrl в ~/.zcode/v2/provider_config.json; перед каждой записью — бэкап.
  - Оригинальные URL сохраняются в снапшот (zcode-route-state.json) при -On.
  - Если прокси провайдера не отвечает, -On его пропускает с предупреждением, остальных переключает.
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
    [switch]$IncludeZai,
    [switch]$Force
)

$ErrorActionPreference = 'Stop'

$cfgPath   = Join-Path $env:USERPROFILE '.zcode\v2\provider_config.json'
$statePath = Join-Path $PSScriptRoot 'zcode-route-state.json'

# providerId -> имя / URL прокси / порт данных / тип API (injectType — для шаблонных без api в конфиге)
$targets = [ordered]@{
    'new-provider'   = @{ name = 'OpenRouter';  proxy = 'http://127.0.0.1:8081/api/v1/chat/completions'; port = 8081 }
    'new-provider-2' = @{ name = 'AgentRouter'; proxy = 'http://127.0.0.1:8082/v1';                  port = 8082 }
    'new-provider-3' = @{ name = 'BlueMinds';   proxy = 'http://127.0.0.1:8083/v1';                  port = 8083 }
    'new-provider-4' = @{ name = 'PlusVibeApi'; proxy = 'http://127.0.0.1:8084/v1';                  port = 8084 }
    'new-provider-5' = @{ name = 'CloseRouter'; proxy = 'http://127.0.0.1:8085/v1';                  port = 8085 }
    'new-provider-6' = @{ name = 'GigaChat';    proxy = 'http://127.0.0.1:8086/v1';                  port = 8086 }
    'new-provider-7' = @{ name = 'LongCat';     proxy = 'http://127.0.0.1:8087/openai/v1';           port = 8087 }
    # deepseek: шаблонный провайдер (api.type=anthropic-messages, https://api.deepseek.com/anthropic);
    # переключается инжектом api-блока поверх шаблона, -Off удаляет блок и возвращает шаблон
    'deepseek'       = @{ name = 'DeepSeek';    proxy = 'http://127.0.0.1:8088/anthropic';           port = 8088; injectType = 'anthropic-messages' }
}
$zaiTarget = @{
    name  = 'Z.ai Coding Plan (individual)'
    proxy = 'http://127.0.0.1:8089/api/anthropic'
    port  = 8089
    id    = 'account:zai-individual-coding-plan'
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

function Show-Status {
    $cfg = Load-Config
    $rules = Get-ProviderRules $cfg
    Write-Host "Состояние роутинга ZCode -> guardrails (конфиг: $cfgPath)" -ForegroundColor Cyan
    $routed = 0
    foreach ($id in $targets.Keys) {
        $t = $targets[$id]
        $rule = Find-Rule $rules $id
        if (-not $rule) { Write-Host ("  {0,-12} провайдер не найден в конфиге" -f $t.name) -ForegroundColor Yellow; continue }
        $cur = $null
        if ($rule.config -and $rule.config.api) { $cur = $rule.config.api.baseUrl }
        if (-not $cur) {
            if ($t.injectType) {
                Write-Host ("  {0,-12} {1,-50} {2}" -f $t.name, 'шаблон провайдера', 'включается при -On (инжект api)') -ForegroundColor DarkGray
            } else {
                Write-Host ("  {0,-12} baseUrl не задан" -f $t.name) -ForegroundColor Yellow
            }
        } elseif ($cur -like 'http://127.0.0.1:808*') {
            $routed++
            Write-Host ("  {0,-12} {1,-50} ЧЕРЕЗ ПРОКСИ" -f $t.name, $cur) -ForegroundColor Green
        } else {
            Write-Host ("  {0,-12} {1,-50} напрямую" -f $t.name, $cur)
        }
    }
    $zrule = Find-Rule $rules $zaiTarget.id
    $zcur = $null
    if ($zrule -and $zrule.config -and $zrule.config.api) { $zcur = $zrule.config.api.baseUrl }
    if ($zcur -like 'http://127.0.0.1:808*') {
        $routed++
        Write-Host ("  {0,-12} {1,-50} ЧЕРЕЗ ПРОКСИ (эксперимент)" -f $zaiTarget.name, $zcur) -ForegroundColor Green
    } else {
        Write-Host ("  {0,-12} {1,-50} {2}" -f $zaiTarget.name, 'api.z.ai (шаблон)', 'напрямую; override: -IncludeZai') -ForegroundColor DarkGray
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

if ($Status -or ($PSCmdlet.ParameterSetName -eq 'status')) { Show-Status; exit 0 }

if ($On) {
    Assert-ZcodeClosed

    # Живость прокси: провайдеры с недоступным прокси пропускаем, а не роняем переключение.
    $alive = @{}
    $checkPorts = @($targets.Values | ForEach-Object { $_.port })
    if ($IncludeZai) { $checkPorts += $zaiTarget.port }
    foreach ($p in ($checkPorts | Select-Object -Unique)) { $alive[$p] = (Test-ProxyAlive $p) }
    $dead = @($checkPorts | Select-Object -Unique | Where-Object { -not $alive[$_] })
    if ($dead.Count -gt 0) {
        Write-Host ("Прокси не отвечает на портах: {0}. Эти провайдеры пропущены." -f ($dead -join ', ')) -ForegroundColor Yellow
    }

    $cfg = Load-Config
    $rules = Get-ProviderRules $cfg

    # снапшот оригиналов: сохраняем накопленный, если был
    $originals = [ordered]@{}
    if (Test-Path $statePath) {
        $prev = Get-Content -LiteralPath $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($prev.originals) { foreach ($p in $prev.originals.PSObject.Properties) { $originals[$p.Name] = $p.Value } }
    }

    $applied = 0
    foreach ($id in $targets.Keys) {
        $t = $targets[$id]
        if (-not $alive[$t.port]) {
            Write-Host ("  пропущен {0}: прокси на порту {1} не отвечает" -f $t.name, $t.port) -ForegroundColor Yellow
            continue
        }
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
            Write-Host ("  {0,-12} -> {1}  (инжект api поверх шаблона)" -f $t.name, $t.proxy)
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
                Write-Host ("  {0,-12} уже через прокси; оригинал для -Off найден в бэкапах: {1}" -f $t.name, $rec) -ForegroundColor DarkGray
            } else {
                Write-Host ("  {0,-12} уже через прокси; оригинал не найден в бэкапах — -Off его не вернёт" -f $t.name) -ForegroundColor Yellow
            }
        }
        Write-Host ("  {0,-12} -> {1}" -f $t.name, $t.proxy)
    }

    if ($IncludeZai) {
        if (-not $alive[$zaiTarget.port]) {
            Write-Host ("  z.ai: пропущен, прокси на порту {0} не отвечает" -f $zaiTarget.port) -ForegroundColor Yellow
        } else {
            $zrule = Find-Rule $rules $zaiTarget.id
            if ($zrule) {
                $hasApi = $zrule.config -and $zrule.config.PSObject.Properties['api']
                if ($hasApi) {
                    $cur = $zrule.config.api.baseUrl
                    if ($cur -and $cur -ne $zaiTarget.proxy) { $originals[$zaiTarget.id] = $cur }
                    $zrule.config.api.baseUrl = $zaiTarget.proxy
                } else {
                    $originals[$zaiTarget.id] = $null   # маркер: на OFF удалить блок api целиком
                    $api = [pscustomobject]@{ type = 'anthropic-messages'; baseUrl = $zaiTarget.proxy }
                    $zrule.config | Add-Member -MemberType NoteProperty -Name 'api' -Value $api -Force
                }
                $applied++
                Write-Host ("  {0} -> {1}  (эксперимент: недокументированный override)" -f $zaiTarget.name, $zaiTarget.proxy)
            } else {
                Write-Host "  z.ai: account-провайдер не найден в конфиге" -ForegroundColor Yellow
            }
        }
    } else {
        Write-Host "  z.ai: не тронут (решение владельца; для эксперимента -IncludeZai)" -ForegroundColor DarkGray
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
