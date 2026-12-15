(function (root) {
  'use strict';
  const C = root.Settlement;
  const cell = (v, kind = 'text', f) => ({ v, kind, f });
  const cash = (v, f) => cell(v / 100, 'money', f && !f.startsWith('ROUND(') ? `ROUND(${f},2)` : f);
  const excelDate = d => Math.round((Date.parse(`${d}T00:00Z`) - Date.UTC(1899, 11, 30)) / 86400000);
  const col = n => { let s = ''; for (n++; n; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
  const widths = [[32, 22, 22, 22, 22, 22], [15, 19, 30, 16, 16, 10, 21, 18, 42, 18, 21, 24], [16, 16, 22, 46, 18, 22], [16, 20, 18, 18, 42, 22]];
  function report(data, selected) {
    const s = C.summary(data, selected), bEnd = Math.max(5, 4 + s.bookings.length), eEnd = Math.max(5, 4 + s.expenses.length);
    const label = typeof selected === 'string' ? selected : `${selected.start} to ${selected.end}`;
    const basis = data.incomeBasis === 'checkout' ? 'check-out' : 'check-in';
    const b = [[cell(`Bookings — ${label}`, 'title')], [cell(`RM. Default: ${basis}. Manual income months take priority and use day 1 in custom reports.`, 'note')], [],
      ['Unit', 'Channel', 'Guest / reference', 'Check-in', 'Check-out', 'Nights', 'Payment (RM)', 'Extra (RM)', 'Extra description', 'Received by', 'Total (RM)', 'Income month'].map(x => cell(x, 'header'))];
    for (const [i, r] of s.bookings.entries()) {
      const n = i + 5;
      b.push([cell(r.unit), cell(r.channel), cell(r.guest), cell(excelDate(r.checkin), 'date'), cell(excelDate(r.checkout), 'date'), cell(C.nights(r), 'integer', `E${n}-D${n}`), cash(r.amount), cash(r.extra), cell(r.extraNote), cell(r.receivedBy), cash(r.amount + r.extra, `SUM(G${n}:H${n})`), cell(`${C.incomeDate(data, r).slice(0, 7)}${r.settlementMonth ? ' (manual)' : ''}`)]);
    }
    if (!s.bookings.length) b.push([cell('No bookings')]);
    const e = [[cell(`Expenses — ${label}`, 'title')], [cell('RM. Shared expenses remain shared; no estimated unit allocation.', 'note')], [],
      ['Date', 'Unit / shared', 'Category', 'Description', 'Paid by', 'Amount (RM)'].map(x => cell(x, 'header'))];
    for (const r of [...s.expenses].sort((a,b) => a.paidBy.localeCompare(b.paidBy) || a.date.localeCompare(b.date))) e.push([cell(excelDate(r.date), 'date'), cell(r.unit), cell(r.category), cell(r.description), cell(r.paidBy), cash(r.amount)]);
    if (!s.expenses.length) e.push([cell('No expenses')]);
    const p = [[cell(`Settlement payments — ${label}`, 'title')], [cell('Bank transactions allocated by settlement month, not bank date. They do not change profit.', 'note')], [], ['Bank date','Settlement month','From','To','Reference','Amount (RM)'].map(x => cell(x,'header'))];
    for (const r of s.settlementPayments) p.push([cell(excelDate(r.date),'date'),cell(r.month),cell(r.from),cell(r.to),cell(r.reference),cash(r.amount)]);
    if (!s.settlementPayments.length) p.push([cell('No payments recorded')]);
    const pEnd = Math.max(5,4+s.settlementPayments.length);
    const [first, second] = C.PARTIES;
    const paidFormula = `SUMIF(Payments!D5:D${pEnd},$A$13,Payments!F5:F${pEnd})-SUMIF(Payments!C5:C${pEnd},$A$13,Payments!F5:F${pEnd})`;
    const outstanding = `ROUND(F13-(${paidFormula}),2)`;
    const rows = [[cell(`Settlement — ${label}`, 'title')], [cell(`RM. Default: ${basis}; manual months take priority. ${first} 70%; ${second} 30%. Payments deducted from balance.`, 'note')], [],
      [cell('Period results', 'header'), cell('Amount (RM)', 'header')],
      [cell('Booking payments'), cash(s.payments, `SUM(Bookings!G5:G${bEnd})`)],
      [cell('Extra charges'), cash(s.extras, `SUM(Bookings!H5:H${bEnd})`)],
      [cell('Total income', 'totalText'), { ...cash(s.income, 'SUM(B5:B6)'), kind: 'totalMoney' }],
      [cell('Expenses'), cash(s.spent, `SUM(Expenses!F5:F${eEnd})`)],
      [cell('Net profit / (loss)', 'totalText'), { ...cash(s.profit, 'B7-B8'), kind: 'totalMoney' }], [], [],
      ['Partner', 'Income received (RM)', 'Expenses paid (RM)', 'Cash held (RM)', 'Profit share (RM)', 'To receive / (pay) (RM)'].map(x => cell(x, 'header'))];
    for (const [i, p] of s.partners.entries()) {
      const n = 13 + i;
      rows.push([cell(p.name), cash(p.received, `SUMIF(Bookings!J5:J${bEnd},A${n},Bookings!K5:K${bEnd})`), cash(p.paid, `SUMIF(Expenses!E5:E${eEnd},A${n},Expenses!F5:F${eEnd})`), cash(p.held, `B${n}-C${n}`), cash(p.share, i === 0 ? 'ROUND($B$9*0.7,2)' : '$B$9-E13'), cash(p.due, `E${n}-D${n}`)]);
    }
    const key = typeof selected === 'string' ? selected : selected.start.slice(0, 7);
    const monthly = typeof selected === 'string' || (selected.start === key + '-01' && selected.end === C.period(key).end);
    const pending = monthly && C.payoutIssues(data).some(row => row.month === key);
    const zero = !monthly ? 'Zero period net' : pending ? 'Payouts to review' : 'Fully settled';
    const toFirst = monthly ? `${second} pays ${first}` : `Net to ${first}`, toSecond = monthly ? `${first} pays ${second}` : `Net to ${second}`;
    const note = !monthly ? 'Period net only. Check monthly balances separately before paying.' : pending ?
      'Provisional balance. Review unresolved payouts in Import reports.' : 'Transfer includes reimbursement of expenses paid by each partner.';
    rows.push([], [cell(s.balance ? (s.balance > 0 ? toFirst : toSecond) : zero, 'totalText', `IF(${outstanding}=0,"${zero}",IF(${outstanding}>0,"${toFirst}","${toSecond}"))`), { ...cash(s.remaining, `ABS(${outstanding})`), kind: 'totalMoney' }],
      [cell(note, 'note')],
      [cell('70% share rounded to nearest sen; 30% receives the remainder. Negative shares split a loss.', 'note')], [],
      ['Unit', 'Bookings', 'Income received (RM)', 'Unit bills (RM)', 'After unit costs (RM)'].map(x => cell(x, 'header')));
    for (const u of s.units) {
      const n = rows.length + 1;
      rows.push([cell(u.unit), cell(u.count, 'integer', `COUNTIF(Bookings!A5:A${bEnd},A${n})`), cash(u.income, `SUMIF(Bookings!A5:A${bEnd},A${n},Bookings!K5:K${bEnd})`),cash(u.expenses,`SUMIF(Expenses!B5:B${eEnd},A${n},Expenses!F5:F${eEnd})`),cash(u.contribution,`C${n}-D${n}`)]);
    }
    rows.push([cell('Shared costs (unallocated)'),cash(s.sharedExpenses,`SUMIF(Expenses!B5:B${eEnd},"Shared",Expenses!F5:F${eEnd})`)]);
    rows.push([], ['Channel', 'Bookings', 'Income received (RM)'].map(x => cell(x, 'header')));
    for (const c of s.channels) {
      const n = rows.length + 1;
      rows.push([cell(c.channel), cell(c.count, 'integer', `COUNTIF(Bookings!B5:B${bEnd},A${n})`), cash(c.income, `SUMIF(Bookings!B5:B${bEnd},A${n},Bookings!K5:K${bEnd})`)]);
    }
    rows.push([], [cell('After unit costs excludes shared expenses. Channel figures are income before expenses.', 'note')], [cell('Source: records entered in HomeStay Monthly Settlement.', 'note')]);
    rows.push([], [cell('Original settlement (RM)'),cash(s.transfer,'ABS(F13)')], [cell(`Net payments to ${first} (RM)`),cash(s.paidToFirst,paidFormula)], [cell(`Balance to ${first} / (${second})`),cash(s.balance,outstanding)]);
    return { Summary: rows, Bookings: b, Expenses: e, Payments: p };
  }
  function xml(value) { return String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;'); }
  async function exportXlsx(data, selected, type = 'blob') {
    const template = root.SettlementTemplate;
    if (!root.JSZip || !template) throw new Error('Excel files are missing. Keep the whole app folder together.');
    const zip = await root.JSZip.loadAsync(template.base64, { base64: true });
    let index = 0;
    for (const rows of Object.values(report(data, selected))) {
      const path = `xl/worksheets/sheet${++index}.xml`;
      let original = (await zip.file(path).async('string')).replace(/<(\/?)x:/g, '<$1').replace('xmlns:x=', 'xmlns=');
      const content = rows.map((row, i) => {
        const lines = Math.max(1, ...row.map((c, j) => c && ['text', 'header'].includes(c.kind) ? Math.ceil(String(c.v).length / ((widths[index - 1][j] || 22) * .9)) : 1));
        return `<row r="${i + 1}" ht="${i === 0 ? 32 : Math.max(26, lines * 15 + 8)}" customHeight="1">${row.map((c, j) => {
        if (!c) return '';
        const ref = `${col(j)}${i + 1}`, style = template.styles[c.kind] ?? template.styles.text;
        const formula = c.f ? `<f>${xml(c.f)}</f>` : '';
        if (typeof c.v === 'number') return `<c r="${ref}" s="${style}">${formula}<v>${c.v}</v></c>`;
        if (c.f) return `<c r="${ref}" s="${style}" t="str">${formula}<v>${xml(c.v)}</v></c>`;
        return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(c.v)}</t></is></c>`;
      }).join('')}</row>`;
      }).join('');
      original = original.replace(/<sheetData\b[^>]*>[\s\S]*?<\/sheetData>/, `<sheetData>${content}</sheetData>`).replace(/<dimension\b[^>]*\/>/, `<dimension ref="A1:${col(Math.max(...rows.map(r => r.length)) - 1)}${rows.length}"/>`);
      zip.file(path, original);
    }
    // All cached results come from the same calculation as the screen; Excel may recalculate edits.
    const wb = await zip.file('xl/workbook.xml').async('string');
    zip.file('xl/workbook.xml', wb.replace(/<(x:)?calcPr\b[^>]*\/>/, (_, prefix = '') => `<${prefix}calcPr calcId="191029" fullCalcOnLoad="1"/>`));
    return zip.generateAsync({ type, compression: 'DEFLATE' });
  }
  root.SettlementExcel = { report, exportXlsx };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SettlementExcel;
})(globalThis);
