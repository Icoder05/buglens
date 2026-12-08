# Open the report in Microsoft Word, refresh the contents, list of figures/tables and fields,
# bold the "Table N." / "Figure N." caption labels, save, export PDF.
param([Parameter(Mandatory = $true)][string]$Path)
$full = (Resolve-Path $Path).Path
$pdf = [System.IO.Path]::ChangeExtension($full, ".pdf")
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
try {
    $doc = $word.Documents.Open($full)
    $doc.Fields.Update() | Out-Null               # SEQ caption numbers first
    # bold the caption label ("Table 3." / "Figure 12.") in every caption paragraph
    $bolded = 0
    foreach ($p in $doc.Paragraphs) {
        if ($p.Style.NameLocal -ne "Caption" -and $p.Style.NameLocal -ne "caption") { continue }
        $r = $p.Range
        $idx = $r.Text.IndexOf(". ")
        if ($idx -gt 0 -and $idx -lt 14) {
            $lab = $doc.Range($r.Start, $r.Start + $idx + 1)
            $lab.Font.Bold = $true
            $bolded++
        }
    }
    foreach ($toc in $doc.TablesOfContents) { $toc.Update() }
    foreach ($tof in $doc.TablesOfFigures) { $tof.Update() }
    $doc.Save()
    $doc.ExportAsFixedFormat($pdf, 17)   # 17 = wdExportFormatPDF
    "captions bolded: $bolded"
    "lists of figures/tables: " + $doc.TablesOfFigures.Count
    "pages: " + $doc.ComputeStatistics(2)  # 2 = wdStatisticPages
    $doc.Close($false)
    "saved: $full"
    "pdf:   $pdf"
} finally {
    $word.Quit()
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null
}
