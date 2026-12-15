import fs from 'node:fs/promises';
import { FileBlob, SpreadsheetFile } from '@oai/artifact-tool';
const wb = await SpreadsheetFile.importXlsx(await FileBlob.load('outputs/settlement-qa/Sample-October-2026.xlsx'));
const bookings = wb.worksheets.getItem('Bookings'), summary = wb.worksheets.getItem('Summary');
bookings.getRange('G5').values = [[751]];
wb.recalculate();
if (Math.abs(summary.getRange('B9').values[0][0] - 1373.95) > .000001 || Math.abs(summary.getRange('B16').values[0][0] - 1521.77) > .000001) throw new Error('Excel input-change recalculation failed');
bookings.getRange('G5').values = [[750]];
wb.recalculate();
console.log((await wb.inspect({ kind: 'table', range: 'Summary!A4:F16', include: 'values,formulas', tableMaxRows: 13, tableMaxCols: 6, maxChars: 2500 })).ndjson);
console.log((await wb.inspect({ kind: 'match', searchTerm: '#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!', options: { useRegex: true, maxResults: 20 }, maxChars: 1000 })).ndjson);
for (const [name, range] of [['Summary', 'A1:F30'], ['Bookings', 'A1:K8'], ['Expenses', 'A1:F7']]) {
  const image = await wb.render({ sheetName: name, range, scale: 1.5 });
  await fs.writeFile(`outputs/settlement-qa/${name}.png`, new Uint8Array(await image.arrayBuffer()));
}
console.log('All three exported sheets rendered after recalculation.');
