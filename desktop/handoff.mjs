// Files that accompany an IFC so that Autodesk software can write its own formats.
const crlf=s=>'\ufeff'+s.replace(/\r?\n/g,'\r\n');
export const safeName=s=>String(s).replace(/[\\/:*?"<>|\u0000-\u001f]/g,'-').replace(/[. ]+$/,'').trim()||'模型';
export function convertBat(){return '@echo off\r\npowershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0convert.ps1"\r\n';}
// The Navisworks batch utility: FileToolsTaskRunner.exe /i list.txt /of result.nwd /over /log log.txt
export function convertScript(name){
  const target=safeName(name).replace(/'/g,"''");
  return crlf(`$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$target = Join-Path $here '${target}.nwd'
$work = $here
try {
  $roots = @($env:ProgramW6432, $env:ProgramFiles) | Where-Object { $_ } | Select-Object -Unique
  $tool = $roots | ForEach-Object { Get-ChildItem -Path (Join-Path $_ 'Autodesk') -Directory -Filter 'Navisworks*' -ErrorAction SilentlyContinue } |
    Sort-Object { [int]([regex]::Match($_.Name, '\\d{4}').Value + '0') } -Descending |
    ForEach-Object { Join-Path $_.FullName 'FileToolsTaskRunner.exe' } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  if (-not $tool) { throw '没有找到 Navisworks Manage 或 Simulate。免费的 Navisworks Freedom 不能转换。也可以手动打开 IFC 后另存为 NWD。' }
  Write-Host "使用 $tool"
  # The utility reads a plain text list, so work in a folder whose path is ASCII only.
  if ($here -match '[^\\x20-\\x7E]') {
    $work = Join-Path $env:PUBLIC ('AIsysTwin-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -ItemType Directory -Path $work | Out-Null
    Copy-Item -Path (Join-Path $here '*.ifc') -Destination $work
  }
  $list = Join-Path $work 'list.txt'; $log = Join-Path $work 'log.txt'; $made = Join-Path $work 'result.nwd'
  if (Test-Path -LiteralPath $made) { Remove-Item -LiteralPath $made }
  $files = @(Get-ChildItem -Path $work -Filter '*.ifc' | Sort-Object Name | ForEach-Object { $_.FullName })
  if (-not $files.Count) { throw '这个文件夹里没有 IFC 文件，请把整个文件夹一起复制过来。' }
  [IO.File]::WriteAllLines($list, [string[]]$files, [Text.Encoding]::ASCII)
  Write-Host "正在转换 $($files.Count) 个 IFC，模型较大时需要较长时间，请不要关闭窗口…"
  $run = Start-Process -FilePath $tool -ArgumentList ('/i "{0}" /of "{1}" /over /log "{2}"' -f $list, $made, $log) -Wait -PassThru
  if (-not (Test-Path -LiteralPath $made)) {
    if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log | Select-Object -Last 20 | Write-Host }
    throw "Navisworks 没有生成文件（代码 $($run.ExitCode)）。请在 Navisworks 中直接打开 IFC，确认能打开后另存为 NWD。"
  }
  Move-Item -LiteralPath $made -Destination $target -Force
  Write-Host "完成：$target" -ForegroundColor Green
  $code = 0
} catch {
  Write-Host "没有完成：$($_.Exception.Message)" -ForegroundColor Yellow
  $code = 1
} finally {
  if ($work -ne $here -and (Test-Path -LiteralPath $work)) { Remove-Item -LiteralPath $work -Recurse -Force }
  if ($work -eq $here) { foreach ($f in 'list.txt', 'log.txt') { $p = Join-Path $here $f; if ($code -eq 0 -and (Test-Path -LiteralPath $p)) { Remove-Item -LiteralPath $p } } }
}
if (-not $env:AISYSTWIN_QUIET) { Read-Host '按回车键关闭' | Out-Null }
exit $code
`);
}
export function guide(format,name,files){
  const what=`本文件夹由 AIsysTwin 导出，共 ${files} 个 IFC 文件。\n内容只有外形、名称和属性，不含监控页面、实时数据和移动路线。请保留原来的 .aistwin 继续开发。\n`;
  return crlf(format==='nwd'?`转换为 NWD

需要一台装有 Navisworks Manage 或 Simulate 的 Windows 电脑（免费的 Freedom 不行）。

自动转换：
1. 把整个文件夹复制到那台电脑。
2. 双击“转换为NWD.bat”，等待完成。
3. 同一文件夹里会出现“${safeName(name)}.nwd”。

如果没有成功，可手动转换：
1. 打开 Navisworks，点“打开”，文件类型选 IFC，选择本文件夹的 IFC。
2. 有多个 IFC 时，用“附加”把其余文件都加进来，位置会自动对齐。
3. 点“另存为”，类型选 NWD。

${what}`:`转换为 RVT

需要一台装有 Revit 的 Windows 电脑。

1. 把整个文件夹复制到那台电脑。
2. 打开 Revit，点“文件 → 打开 → IFC”，选择本文件夹的 IFC。
3. 点“文件 → 另存为 → 项目”，保存为 RVT。
${files>1?'4. 有多个 IFC 时，建议新建一个项目，用“插入 → 链接 IFC”逐个链接。\n':''}
转换后的构件是固定外形，不能像 Revit 族那样修改参数。

${what}`);
}
