import fs from 'node:fs/promises';
import { FileBlob, SpreadsheetFile } from '@oai/artifact-tool';
const w = await SpreadsheetFile.importXlsx(await FileBlob.load('outputs/settlement-qa/Quarterly-checkout.xlsx'));
w.recalculate();
const s = w.worksheets.getItem('Summary');
if (s.getRange('B7').values[0][0] !== 3200 || Math.abs(s.getRange('B9').values[0][0] - 1372.95) > 1e-7) throw new Error('Quarterly workbook reconciliation failed');
for (const [name, range] of [['Summary','A1:F32'], ['Bookings','A1:L8'], ['Expenses','A1:F7']]) {
 const png = await w.render({sheetName:name,range,scale:1});
 await fs.writeFile(`outputs/settlement-qa/Period-${name}.png`, new Uint8Array(await png.arrayBuffer()));
}
console.log('Quarterly checkout workbook recalculated and all sheets rendered.');
const manual = await SpreadsheetFile.importXlsx(await FileBlob.load('outputs/settlement-qa/Manual-month.xlsx'));
manual.recalculate();
if (manual.worksheets.getItem('Summary').getRange('B7').values[0][0] !== 4380) throw new Error('Manual-month Excel reconciliation failed');
const png = await manual.render({sheetName:'Bookings',range:'A1:L9',scale:1});
await fs.writeFile('outputs/settlement-qa/Manual-bookings.png',new Uint8Array(await png.arrayBuffer()));
console.log('Manual-month workbook recalculated to RM 4,380 and allocation column rendered.');
const paid = await SpreadsheetFile.importXlsx(await FileBlob.load('outputs/settlement-qa/Paid-settlement.xlsx'));
paid.recalculate();
const summary = paid.worksheets.getItem('Summary');
if (Math.abs(summary.getRange('B16').values[0][0]) > .000001 || summary.getRange('A16').values[0][0] !== 'Fully settled') throw new Error('Payment deduction failed in Excel');
if (paid.worksheets.getItem('Payments').getRange('F6').values[0][0] !== 521.07) throw new Error('Missing second bank payment');
if (summary.getRange('D21').values[0][0] !== 1400 || summary.getRange('E21').values[0][0] !== -600 || summary.getRange('D22').values[0][0] !== 92.05) throw new Error('Unit bill allocation failed in Excel');
for (const [name,range] of [['Summary','A1:F16'],['Payments','A1:F6'],['Expenses','A1:F7']]) {
 const image = await paid.render({sheetName:name,range,scale:1});
 await fs.writeFile(`outputs/settlement-qa/Paid-${name}.png`,new Uint8Array(await image.arrayBuffer()));
}
console.log('Payment ledger and fully-settled Excel balance recalculated and rendered.');
