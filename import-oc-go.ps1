param(
  [Parameter(Position = 0)]
  [string]$JsonPath,

  [string]$ConfigPath,

  [switch]$DryRun,

  [switch]$MigrateOnly
)

$ErrorActionPreference = 'Stop'

function Resolve-ZCodeConfigPath {
  param([string]$ExplicitPath)

  if ($ExplicitPath) {
    return [System.IO.Path]::GetFullPath($ExplicitPath)
  }

  $fromEnvironment = $env:ZCODE_PERSONAL_PROVIDER_CONFIG_FILE
  if ($fromEnvironment) {
    return [System.IO.Path]::GetFullPath($fromEnvironment)
  }

  return (Join-Path $HOME '.zcode\v2\provider_config.json')
}

function Select-JsonFile {
  Add-Type -AssemblyName System.Windows.Forms
  $dialog = New-Object System.Windows.Forms.OpenFileDialog
  $dialog.Title = '选择 OC Go 模型配置 JSON'
  $dialog.Filter = 'JSON 文件 (*.json)|*.json|所有文件 (*.*)|*.*'
  $dialog.InitialDirectory = [Environment]::GetFolderPath('Desktop')
  $dialog.Multiselect = $false

  if ($dialog.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) {
    return $null
  }
  return $dialog.FileName
}

function ConvertTo-Hashtable {
  param([object]$Value)

  if ($null -eq $Value) {
    return $null
  }
  if ($Value -is [hashtable]) {
    $result = @{}
    foreach ($key in $Value.Keys) {
      $result[$key] = ConvertTo-Hashtable -Value $Value[$key]
    }
    return $result
  }
  if ($Value -is [pscustomobject]) {
    $result = @{}
    foreach ($property in $Value.PSObject.Properties) {
      $result[$property.Name] = ConvertTo-Hashtable -Value $property.Value
    }
    return $result
  }
  if ($Value -is [array]) {
    return @($Value | ForEach-Object { ConvertTo-Hashtable -Value $_ })
  }
  return $Value
}

function Merge-Hashtable {
  param(
    [hashtable]$Target,
    [hashtable]$Source
  )

  foreach ($key in $Source.Keys) {
    $sourceValue = $Source[$key]
    if ($null -eq $sourceValue) {
      continue
    }

    $targetValue = $Target[$key]
    if ($sourceValue -is [hashtable]) {
      if (-not ($targetValue -is [hashtable])) {
        $targetValue = @{}
        $Target[$key] = $targetValue
      }
      Merge-Hashtable -Target $targetValue -Source $sourceValue
    }
    elseif ($sourceValue -is [array]) {
      $Target[$key] = @($sourceValue)
    }
    else {
      $Target[$key] = $sourceValue
    }
  }
}

function Add-UniqueItem {
  param(
    [object[]]$Collection,
    [object]$Value
  )

  $items = @($Collection)
  if ($items -notcontains $Value) {
    $items += $Value
  }
  return $items
}

function Write-AtomicJson {
  param(
    [string]$Path,
    [object]$Data
  )

  $directory = Split-Path -Parent $Path
  if (-not (Test-Path -LiteralPath $directory)) {
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
  }

  $json = $Data | ConvertTo-Json -Depth 100
  $temporary = Join-Path $directory ('.provider_config.' + [guid]::NewGuid().ToString('N') + '.tmp')
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($temporary, $json, $utf8NoBom)

  try {
    # 临时文件与目标同目录；Windows 上同卷 Move-Item -Force 是原子替换，
    # 避免 .NET File.Replace 对部分路径格式的兼容问题。
    Move-Item -LiteralPath $temporary -Destination $Path -Force
  }
  finally {
    if (Test-Path -LiteralPath $temporary) {
      Remove-Item -LiteralPath $temporary -Force
    }
  }
}

if (-not $JsonPath) {
  $JsonPath = Select-JsonFile
  if (-not $JsonPath) {
    Write-Host '已取消。'
    exit 0
  }
}

$ConfigPath = Resolve-ZCodeConfigPath -ExplicitPath $ConfigPath

if (-not (Test-Path -LiteralPath $JsonPath)) {
  throw "找不到导出文件：$JsonPath"
}

$export = Get-Content -LiteralPath $JsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ($export.schemaVersion -ne 1) {
  throw '不支持的导出 schemaVersion。请重新从 OC Go 面板导出。'
}
if (-not $export.provider -or $export.provider.providerId -ne 'oc-go') {
  throw '导出文件不是 OC Go（providerId 必须为 oc-go）。'
}
if (-not $MigrateOnly -and (-not $export.models -or @($export.models).Count -eq 0)) {
  throw '导出文件没有模型。'
}

$targetProviderId = 'oc-go'
$legacyProviderId = 'opencode-go-chat'
$targetProviderName = 'OC Go'
$templateId = 'opencode-go-chat'

$originalHash = $null
if (Test-Path -LiteralPath $ConfigPath) {
  $originalHash = (Get-FileHash -LiteralPath $ConfigPath -Algorithm SHA256).Hash
  $config = Get-Content -LiteralPath $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($config.schemaVersion -ne 1) {
    throw "不支持的 ZCode 配置 schemaVersion：$($config.schemaVersion)"
  }
}
else {
  $config = [pscustomobject]@{
    schemaVersion = 1
    config = [pscustomobject]@{
      providerOrder = @()
      providerConfigRules = [pscustomobject]@{ providerRules = @() }
      modelConfigRules = [pscustomobject]@{
        providerModelRules = @()
        manualProviderModelRules = @()
      }
    }
  }
}

$providerRules = @($config.config.providerConfigRules.providerRules)
$modelRules = @($config.config.modelConfigRules.providerModelRules)
$manualRules = @($config.config.modelConfigRules.manualProviderModelRules)
$providerOrder = @($config.config.providerOrder)

$provider = $providerRules | Where-Object { $_.providerId -eq $targetProviderId } | Select-Object -First 1
$migrated = $false

if (-not $provider -and ($providerRules | Where-Object { $_.providerId -eq $legacyProviderId })) {
  $provider = $providerRules | Where-Object { $_.providerId -eq $legacyProviderId } | Select-Object -First 1
  $provider.providerId = $targetProviderId
  $provider.providerName = $targetProviderName
  foreach ($rule in $modelRules) {
    if ($rule.providerId -eq $legacyProviderId) {
      $rule.providerId = $targetProviderId
    }
  }
  foreach ($rule in $manualRules) {
    if ($rule.providerId -eq $legacyProviderId) {
      $rule.providerId = $targetProviderId
    }
  }
  $providerOrder = @($providerOrder | ForEach-Object {
    if ($_ -eq $legacyProviderId) { $targetProviderId } else { $_ }
  })
  $migrated = $true
}

if (-not $provider) {
  $provider = [pscustomobject]@{
    providerId = $targetProviderId
    templateId = $templateId
    providerName = $targetProviderName
    config = [pscustomobject]@{
      group = 'standard-personal'
      access = [pscustomobject]@{ type = 'api-key'; apiKey = $null }
      api = $export.provider.api
      personalModelIds = @()
      modelOrder = @()
    }
  }
  $providerRules += $provider
}
else {
  $provider.providerName = $targetProviderName
  if (-not $provider.templateId) {
    $provider.templateId = $templateId
  }
  if (-not $provider.config) {
    $provider.config = [pscustomobject]@{}
  }
  if (-not $provider.config.access) {
    $provider.config.access = [pscustomobject]@{ type = 'api-key'; apiKey = $null }
  }
  if (-not $provider.config.api) {
    $provider.config.api = $export.provider.api
  }
}

if (-not $provider.config.personalModelIds) {
  $provider.config.personalModelIds = @()
}
if (-not $provider.config.modelOrder) {
  $provider.config.modelOrder = @()
}

$added = 0
$updated = 0
foreach ($model in @($export.models)) {
  if (-not $model.modelId) {
    throw '导出文件包含空 modelId。'
  }

  $provider.config.personalModelIds = @(Add-UniqueItem -Collection $provider.config.personalModelIds -Value $model.modelId)
  $provider.config.modelOrder = @(Add-UniqueItem -Collection $provider.config.modelOrder -Value $model.modelId)

  $rule = $modelRules | Where-Object {
    $_.providerId -eq $targetProviderId -and $_.modelId -eq $model.modelId
  } | Select-Object -First 1

  if ($rule) {
    $updated++
  }
  else {
    $manual = $manualRules | Where-Object {
      $_.providerId -eq $targetProviderId -and $_.modelId -eq $model.modelId
    } | Select-Object -First 1
    if ($manual) {
      $rule = $manual
    }
    else {
      $rule = [pscustomobject]@{
        providerId = $targetProviderId
        modelId = $model.modelId
        config = [pscustomobject]@{}
      }
      $modelRules += $rule
    }
    $added++
  }

  $sourceConfig = ConvertTo-Hashtable -Value $model.config
  if ($null -eq $sourceConfig) { $sourceConfig = @{} }
  $targetConfig = ConvertTo-Hashtable -Value $rule.config
  if ($null -eq $targetConfig) { $targetConfig = @{} }
  Merge-Hashtable -Target $targetConfig -Source $sourceConfig
  $rule.config = [pscustomobject]$targetConfig
}

$providerOrder = @(Add-UniqueItem -Collection $providerOrder -Value $targetProviderId)
$config.config.providerOrder = @($providerOrder)
$config.config.providerConfigRules.providerRules = @($providerRules)
$config.config.modelConfigRules.providerModelRules = @($modelRules)
$config.config.modelConfigRules.manualProviderModelRules = @($manualRules)

# 子代理模型选择也引用 providerId；同步迁移，避免 Explore 等角色仍指向旧供应商。
$agentsStatePath = Join-Path (Split-Path -Parent $ConfigPath) 'agents-state.json'
$agentsState = $null
$agentsStateBackup = $null
if (Test-Path -LiteralPath $agentsStatePath) {
  $agentsState = Get-Content -LiteralPath $agentsStatePath -Raw -Encoding UTF8 | ConvertFrom-Json
  $agentsStateHash = (Get-FileHash -LiteralPath $agentsStatePath -Algorithm SHA256).Hash
  foreach ($selectionName in @('builtInModelSelectionOverrides', 'pluginAgentModelSelectionOverrides')) {
    $selections = $agentsState.$selectionName
    if ($null -eq $selections) { continue }
    foreach ($property in $selections.PSObject.Properties) {
      if ($property.Value.providerId -eq $legacyProviderId) {
        $property.Value.providerId = $targetProviderId
      }
    }
  }
}

if ($DryRun) {
  Write-Host '[DryRun] 不写入文件。'
}
else {
  if ($originalHash -and (Get-FileHash -LiteralPath $ConfigPath -Algorithm SHA256).Hash -ne $originalHash) {
    throw 'ZCode 配置在导入过程中被其他程序修改，已取消写入。请重试。'
  }
  $backup = $null
  if (Test-Path -LiteralPath $ConfigPath) {
    $timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $backup = "$ConfigPath.bak-$timestamp"
    Copy-Item -LiteralPath $ConfigPath -Destination $backup
  }
  Write-AtomicJson -Path $ConfigPath -Data $config
  if ($backup) {
    Write-Host "备份：$backup"
  }
  if ($agentsState) {
    if ((Get-FileHash -LiteralPath $agentsStatePath -Algorithm SHA256).Hash -ne $agentsStateHash) {
      throw '子代理配置在导入过程中被其他程序修改，供应商配置已写入但子代理迁移未完成。请重试。'
    }
    $agentsTimestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $agentsStateBackup = "$agentsStatePath.bak-$agentsTimestamp"
    Copy-Item -LiteralPath $agentsStatePath -Destination $agentsStateBackup
    Write-AtomicJson -Path $agentsStatePath -Data $agentsState
    Write-Host "子代理配置备份：$agentsStateBackup"
  }
}

Write-Host ('供应商：{0}（{1}）' -f $targetProviderName, $targetProviderId)
Write-Host ('新增模型规则：{0}；更新模型规则：{1}' -f $added, $updated)
Write-Host ('供应商模型总数：{0}' -f @($provider.config.personalModelIds).Count)
Write-Host "配置：$ConfigPath"
if ($migrated) {
  Write-Host '已从旧供应商 opencode-go-chat 迁移为 oc-go，并保留原 API Key。'
}
if (-not $DryRun) {
  Write-Host '完成。请重启 ZCode 或新建会话，使供应商与模型配置生效。'
}
