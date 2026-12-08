export type CsvCellValue = string | number | boolean | null | undefined;

function escapeCsvCell(value: CsvCellValue): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  // Escape quotes and wrap if contains comma, newline, carriage return, or quote
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function downloadCsvContent(filename: string, csvContent: string): void {
  const BOM = '\uFEFF';
  const blob = new Blob([BOM + csvContent], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.setAttribute('href', url);
  link.setAttribute('download', filename.endsWith('.csv') ? filename : `${filename}.csv`);
  link.style.visibility = 'hidden';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportCSV(filename: string, data: Record<string, CsvCellValue>[], headers: string[]) {
  if (data.length === 0) {
    alert('لا توجد بيانات للتصدير');
    return;
  }

  const csvContent = [
    headers.map(escapeCsvCell).join(','),
    ...data.map((row) => headers.map((header) => escapeCsvCell(row[header])).join(',')),
  ].join('\r\n');

  downloadCsvContent(filename, csvContent);
}

/** Exports pre-formatted rows (such as sectioned headers, tables, and totals) as a CSV file. */
export function exportStructuredCSV(filename: string, rows: CsvCellValue[][]): void {
  if (rows.length === 0) {
    alert('لا توجد بيانات للتصدير');
    return;
  }

  const csvContent = rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
  downloadCsvContent(filename, csvContent);
}
