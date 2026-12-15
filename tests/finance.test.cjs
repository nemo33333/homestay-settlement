const assert = require('node:assert/strict');
const C = require('../app/core.js');
const clone = value => JSON.parse(JSON.stringify(value));
let tests = 0;
function test(name, fn) { fn(); tests++; console.log(`PASS ${name}`); }
test('RM parsing is exact and rejects blank, fractions of a sen and unsafe values', () => {
  assert.equal(C.money('123.45'), 12345); assert.equal(C.money('0'), 0); assert.equal(C.money('1.5'), 150);
  for (const value of ['', '-1', '1.001', '1e3', '10000001', 'NaN']) assert.throws(() => C.money(value));
});
test('sample independently reconciles extras, shared expenses and settlement', () => {
  const s = C.summary(C.sample(), '2026-10');
  assert.equal(s.payments, 312000); assert.equal(s.extras, 8000); assert.equal(s.income, 320000);
  assert.equal(s.spent, 182705); assert.equal(s.profit, 137295);
  assert.deepEqual(s.partners.map(p => [p.received, p.paid, p.held, p.share, p.due]), [[84000, 140000, -56000, 96107, 152107], [236000, 42705, 193295, 41188, -152107]]);
  assert.equal(s.transfer, 152107); assert.equal(s.from, 'Partner B'); assert.equal(s.to, 'Partner A');
  assert.equal(s.units.reduce((n, u) => n + u.income, 0), s.income);
  assert.equal(s.channels.reduce((n, c) => n + c.income, 0), s.income);
});
test('cross-month stay counts once in check-in month', () => {
  const d = C.sample(); assert.equal(C.summary(d, '2026-11').income, 0);
  assert.equal(C.summary(d, '2026-09').income, 118000);
  assert.equal(C.nights(d.bookings.find(b => b.id === 'sample-4')), 2);
});
test('rounding, losses and transfer direction reconcile to exact cents', () => {
  for (let n = 0; n <= 200; n++) {
    const d = C.empty();
    d.bookings = [{ ...C.sample().bookings[0], amount: n, extra: 0, extraNote: '', receivedBy: 'Partner A' }];
    let s = C.summary(d, '2026-10');
    assert.equal(s.partners[0].share, Number((BigInt(n) * 7n + 5n) / 10n));
    assert.equal(s.partners[0].share + s.partners[1].share, n);
    assert.equal(s.partners[0].due + s.partners[1].due, 0);
    if (s.transfer) assert.equal(s.from, 'Partner A');
    d.bookings = []; d.expenses = [{ ...C.sample().expenses[0], amount: n }];
    s = C.summary(d, '2026-10');
    assert.equal(s.partners[0].share + s.partners[1].share, n === 0 ? 0 : -n);
    assert.equal(s.partners[0].due + s.partners[1].due, 0);
  }
  assert.equal(C.summary(C.empty(), '2026-10').transfer, 0);
});
test('backup validation checks dates, IDs, recipients, money and extra descriptions', () => {
  assert.deepEqual(C.validate(clone(C.sample())), C.sample());
  for (const mutate of [d => d.bookings.push(d.bookings[0]), d => d.version = 6, d => d.bookings[0].checkin = '2026-02-30', d => d.bookings[0].checkout = '2026-01-01', d => d.bookings[0].amount = 1.2, d => d.bookings[0].receivedBy = 'Unknown', d => d.bookings[0].extraNote = '', d => d.bookings[0].unit = '*']) {
    const d = clone(C.sample()); mutate(d); assert.throws(() => C.validate(d));
  }
});
test('independent control totals reconcile a synthetic booking and bills', () => {
  const d = C.empty(), base = C.sample();
  d.bookings = [{ ...base.bookings[0], amount: 28001, extra: 499, receivedBy: 'Partner B' }];
  d.expenses = [{ ...base.expenses[0], id: 'e1', amount: 11112 }, { ...base.expenses[1], id: 'e2', amount: 6223 }];
  const s = C.summary(d, '2026-10');
  assert.equal(s.income, 28500); assert.equal(s.spent, 17335); assert.equal(s.profit, 11165);
  assert.deepEqual(s.partners.map(p => p.share), [7816, 3349]);
  assert.equal(s.transfer, 18928); assert.equal(s.from, 'Partner B'); assert.equal(s.to, 'Partner A');
});
test('v1 backups migrate additively; v2 preserves units, basis and copy history', () => {
  const old = { format: 'homestay-settlement', version: 1, bookings: C.sample().bookings, expenses: C.sample().expenses };
  const migrated = C.validate(old);
  assert.equal(migrated.version, 5); assert.equal(migrated.incomeBasis, 'checkin');
  assert.deepEqual(migrated.bookings, old.bookings); assert.deepEqual(migrated.expenses, old.expenses);
  migrated.units.push('New unit'); migrated.incomeBasis = 'checkout';
  assert.deepEqual(C.validate(clone(migrated)), migrated);
  assert.equal(C.summary(migrated, '2026-10').units.find(u => u.unit === 'New unit').income, 0);
});
test('check-out basis moves income once across month and year boundaries', () => {
  const d = C.sample(); d.incomeBasis = 'checkout';
  assert.equal(C.summary(d, '2026-10').income, 256000);
  assert.equal(C.summary(d, '2026-11').income, 64000);
  d.bookings = [{ ...d.bookings[0], checkin: '2026-12-31', checkout: '2027-01-02', amount: 101, extra: 0 }];
  assert.equal(C.summary(d, C.period('2026-01', 'year')).income, 0);
  assert.equal(C.summary(d, '2027-01').income, 101);
});
test('quarter, year and inclusive custom dates filter income and expenses together', () => {
  const d = C.sample();
  assert.deepEqual(C.period('2026-11', 'quarter'), { start: '2026-10-01', end: '2026-12-31' });
  assert.equal(C.period('2024-02').end, '2024-02-29');
  assert.equal(C.summary(d, C.period('2026-11', 'quarter')).profit, 137295);
  assert.equal(C.summary(d, C.period('2026-01', 'year')).profit, 185295);
  const custom = C.summary(d, C.period('2026-10', 'custom', '2026-10-04', '2026-10-12'));
  assert.equal(custom.income, 172000); assert.equal(custom.spent, 42705);
  assert.throws(() => C.period('2026-10', 'custom', '2026-10-20', '2026-10-01'));
});
test('copied expense keeps details, allows new price, clamps date and prevents duplicates', () => {
  const d = C.empty(); d.expenses = [{ ...C.sample().expenses[0], date: '2026-01-31' }];
  const original = clone(d.expenses[0]);
  const copied = C.copyExpense(d, original.id, '2026-02', 150000, 'copy-1');
  assert.equal(copied.date, '2026-02-28'); assert.equal(copied.amount, 150000);
  assert.equal(copied.paidBy, original.paidBy); assert.equal(copied.unit, original.unit);
  assert.deepEqual(d.expenses[0], original); d.expenses.push(copied);
  assert.throws(() => C.copyExpense(d, original.id, '2026-02', 1, 'dup'));
  assert.throws(() => C.copyExpense(d, original.id, '2026-01', 1, 'same'));
  const third = C.copyExpense(d, copied.id, '2026-03', 0, 'copy-2');
  d.expenses.push(third);
  assert.equal(third.copiedFrom, original.id);
  assert.throws(() => C.copyExpense(d, original.id, '2026-03', 1, 'dup2'));
  assert.deepEqual(C.validate(clone(d)), d);
});
test('manual income month moves a cross-month booking once and survives backup roundtrip', () => {
  const d = C.empty();
  d.bookings = [{ ...C.sample().bookings[0], checkin: '2026-09-30', checkout: '2026-10-04', settlementMonth: '2026-10' }];
  const valid = C.validate(d);
  assert.equal(C.summary(valid, '2026-09').income, 0);
  assert.equal(C.summary(valid, '2026-10').income, 80000);
  valid.incomeBasis = 'checkout'; valid.bookings[0].settlementMonth = '2026-09';
  assert.equal(C.summary(valid, '2026-09').income, 80000);
  assert.equal(C.summary(valid, '2026-10').income, 0);
  assert.equal(C.summary(valid, C.period('2026-01', 'year')).income, 80000);
  assert.deepEqual(C.validate(JSON.parse(JSON.stringify(valid))), valid);
  assert.equal(C.incomeDate(valid, valid.bookings[0]), '2026-09-01');
  delete valid.bookings[0].settlementMonth;
  assert.equal(C.summary(valid, '2026-10').income, 80000);
  assert.equal(valid.bookings[0].checkin, '2026-09-30');
  for (const month of ['2026-08', '2026-11', 'bad']) assert.throws(() => C.booking({ ...valid.bookings[0], settlementMonth: month }));
});
test('unit lifecycle preserves history, blocks new inactive use and deletes only unused units', () => {
  const original = C.sample(), before = C.summary(original,'2026-10');
  const inactive = C.setUnitActive(original,'A-101',false);
  assert.deepEqual(inactive.bookings,original.bookings); assert.deepEqual(inactive.expenses,original.expenses);
  assert.equal(C.summary(inactive,'2026-10').income,before.income);
  assert(C.summary(inactive,'2026-10').units.some(u=>u.unit==='A-101'));
  assert(!C.summary(inactive,'2027-01').units.some(u=>u.unit==='A-101'));
  assert.throws(()=>C.requireActiveUnit(inactive,'A-101'));
  assert.doesNotThrow(()=>C.requireActiveUnit(inactive,'A-101','A-101'));
  assert.throws(()=>C.copyExpense(inactive,'sample-6','2026-11',100,'new-copy'));
  assert.throws(()=>C.removeUnit(inactive,'A-101'));
  inactive.units.push('Unused');
  const deleted = C.removeUnit(inactive,'Unused');
  assert(!deleted.units.includes('Unused'));
  const restored = C.setUnitActive(deleted,'A-101',true);
  assert.doesNotThrow(()=>C.requireActiveUnit(restored,'A-101'));
  assert.deepEqual(C.validate(JSON.parse(JSON.stringify(inactive))),inactive);
});
test('tagged unit bills and shared costs reconcile without allocating shared expenses', () => {
  const d = C.sample(), s=C.summary(d,'2026-10');
  const rental=s.units.find(u=>u.unit==='A-101'), electricity=s.units.find(u=>u.unit==='B-202');
  assert.equal(rental.expenses,140000);assert.equal(rental.contribution,-60000);
  assert.equal(electricity.expenses,9205);assert.equal(electricity.contribution,82795);
  assert.equal(s.sharedExpenses,33500);
  assert.equal(s.units.reduce((n,u)=>n+u.expenses,0)+s.sharedExpenses,s.spent);
  assert.equal(s.units.reduce((n,u)=>n+u.contribution,0)-s.sharedExpenses,s.profit);
  const changed=JSON.parse(JSON.stringify(d));changed.expenses[1].unit='C-303A';
  const tagged=C.summary(changed,'2026-10');assert.equal(tagged.sharedExpenses,0);
  assert.equal(tagged.units.find(u=>u.unit==='C-303A').expenses,33500);
  assert.equal(tagged.profit,s.profit);
});
console.log(`${tests} financial checks passed.`);
