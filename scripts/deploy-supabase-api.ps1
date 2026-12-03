$ErrorActionPreference = 'Stop'
$projectRef = 'jnakhctoigbepxwbaygk'
$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$repositoryRoot = Split-Path -Parent $scriptRoot
Push-Location $repositoryRoot

function Read-SupabaseAccessToken {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing

  $form = New-Object System.Windows.Forms.Form
  $form.Text = 'Publicar Fresa Master no Supabase'
  $form.StartPosition = 'CenterScreen'
  $form.FormBorderStyle = 'FixedDialog'
  $form.ClientSize = New-Object System.Drawing.Size(500, 145)
  $form.MaximizeBox = $false
  $form.MinimizeBox = $false
  $form.TopMost = $true

  $label = New-Object System.Windows.Forms.Label
  $label.Text = 'Cole o Personal Access Token do Supabase. O valor fica oculto e nao sera salvo.'
  $label.Location = New-Object System.Drawing.Point(15, 15)
  $label.Size = New-Object System.Drawing.Size(470, 35)

  $input = New-Object System.Windows.Forms.TextBox
  $input.Location = New-Object System.Drawing.Point(15, 55)
  $input.Size = New-Object System.Drawing.Size(470, 25)
  $input.UseSystemPasswordChar = $true

  $confirm = New-Object System.Windows.Forms.Button
  $confirm.Text = 'Continuar'
  $confirm.Location = New-Object System.Drawing.Point(300, 100)
  $confirm.Size = New-Object System.Drawing.Size(90, 30)
  $confirm.DialogResult = [System.Windows.Forms.DialogResult]::OK

  $cancel = New-Object System.Windows.Forms.Button
  $cancel.Text = 'Cancelar'
  $cancel.Location = New-Object System.Drawing.Point(395, 100)
  $cancel.Size = New-Object System.Drawing.Size(90, 30)
  $cancel.DialogResult = [System.Windows.Forms.DialogResult]::Cancel

  $form.Controls.AddRange(@($label, $input, $confirm, $cancel))
  $form.AcceptButton = $confirm
  $form.CancelButton = $cancel
  $dialogResult = $form.ShowDialog()
  $value = $input.Text
  $input.Clear()
  $form.Dispose()

  if ($dialogResult -ne [System.Windows.Forms.DialogResult]::OK -or [string]::IsNullOrWhiteSpace($value)) {
    throw 'Nenhum token informado; a publicacao foi cancelada.'
  }
  return ConvertTo-SecureString $value -AsPlainText -Force
}

try {
  Write-Host 'Validando o projeto antes da publicação...'
  & npm run lint
  if ($LASTEXITCODE -ne 0) { throw 'A validação TypeScript falhou; a publicação foi cancelada.' }

  $testDirectories = @(
    'src',
    'src/components',
    'supabase/functions/_shared',
    'supabase/functions/api'
  )
  $testFiles = @(
    foreach ($directory in $testDirectories) {
      Get-ChildItem -Path $directory -File |
        Where-Object { $_.Name -match '\.test\.tsx?$' } |
        ForEach-Object { $_.FullName }
    }
  )
  if ($testFiles.Count -eq 0) { throw 'Nenhum teste foi encontrado; a publicação foi cancelada.' }

  & node --import tsx --test $testFiles
  if ($LASTEXITCODE -ne 0) { throw 'Os testes falharam; a publicação foi cancelada.' }

  $secureToken = Read-SupabaseAccessToken
  if ($secureToken.Length -eq 0) { throw 'Nenhum token informado; a publicação foi cancelada.' }

  $tokenPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
  try {
    $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenPointer)
  }
  finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPointer)
    $secureToken.Dispose()
  }

  $previousToken = [Environment]::GetEnvironmentVariable('SUPABASE_ACCESS_TOKEN', 'Process')
  try {
    [Environment]::SetEnvironmentVariable('SUPABASE_ACCESS_TOKEN', $token, 'Process')
    $token = $null
    Write-Host 'Publicando a Edge Function api no Supabase...'
    & npx --yes supabase@2.120.0 functions deploy api --project-ref $projectRef --use-api
    if ($LASTEXITCODE -ne 0) { throw 'O deploy da função api falhou. Consulte a mensagem do Supabase CLI acima.' }
    Write-Host 'Publicação concluída.'
  }
  finally {
    [Environment]::SetEnvironmentVariable('SUPABASE_ACCESS_TOKEN', $previousToken, 'Process')
    $token = $null
  }
}
finally {
  Pop-Location
}
