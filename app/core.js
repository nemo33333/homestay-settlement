/* Shared financial rules for the dashboard, settlement and Excel export. */
(function (root) {
  'use strict';
  const PARTIES = ['Partner A', 'Partner B'];
  const UNITS = ['A-101', 'B-202', 'C-303A', 'D-404B'];
  const BOOKING_ALIASES = ['1 A', '2 B', '3 C', '4 D'];
  let listings = ['2 Sample House', '33 Sample House', '4 Sample House', 'Sample House', '3T Sample House', '3 Sample House'];
  let openingStock = [];
  const PLATFORMS = ['Airbnb', 'Booking.com'];
  const CHANNELS = [...PLATFORMS, 'Direct', 'Other'];
  const MAX_CENTS = 1000000000;
  const t = (message, ...values) => root.HomeStayLanguage
    ? root.HomeStayLanguage.t(message, ...values)
    : message.replace(/\{(\d+)\}/g, (token, index) => values[index] ?? token);
  function assert(ok, message) { if (!ok) throw new Error(t(message)); }
  function money(value) {
    const s = String(value).trim();
    assert(/^\d+(\.\d{1,2})?$/.test(s), 'Enter an amount in RM, with no more than two decimal places.');
    const [whole, fraction = ''] = s.split('.');
    const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    assert(Number.isSafeInteger(cents) && cents <= MAX_CENTS, 'Amount must be between RM 0 and RM 10,000,000.');
    return cents;
  }
  function cents(value) { assert(Number.isInteger(value) && value >= 0 && value <= MAX_CENTS, 'Invalid stored amount.'); return value; }
  function text(value, label, limit = 200, optional = false) {
    assert(typeof value === 'string' && value.length <= limit && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(value), t('Invalid {0}.', t(label)));
    const trimmed = value.trim();
    assert(optional || trimmed.length > 0, t('{0} is required.', t(label)));
    return trimmed;
  }
  function date(value) {
    assert(typeof value === 'string' && /^(20\d\d|2100)-\d{2}-\d{2}$/.test(value), 'Use a valid date between 2000 and 2100.');
    const d = new Date(`${value}T00:00:00Z`);
    assert(!Number.isNaN(+d) && d.toISOString().slice(0, 10) === value, 'Use a valid calendar date.');
    return value;
  }
  function month(value) { assert(typeof value === 'string' && /^(20\d\d|2100)-(0[1-9]|1[0-2])$/.test(value), 'Choose a valid month.'); return value; }
  function party(value) { if (value === 'Her') value = PARTIES[1]; assert(PARTIES.includes(value), 'Choose who received or paid the amount.'); return value; }
  function unit(value) { const name = text(value, 'Unit', 40); assert(!/[~*?=<>]/.test(name), 'Unit names cannot contain ~, *, ?, =, < or > because Excel treats them as matching criteria.'); return name; }
  function listingKey(value) { return String(value).normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ').replace(/pavill?i(?:l)?on/g,'pavilion'); }
  // The server supplies household defaults only after authentication. Existing ledger settings take priority.
  function configure(profile) {
    if (!profile) return;
    assert(profile.parties?.length === 2 && profile.parties.every(p => /^[\p{L}\p{N} ._-]{1,40}$/u.test(p)) &&
      profile.parties[0] !== profile.parties[1], 'Invalid settings.');
    PARTIES.splice(0, 2, ...profile.parties);
    if (profile.units) UNITS.splice(0, 4, ...profile.units.map(unit));
    if (profile.aliases) BOOKING_ALIASES.splice(0, 4, ...profile.aliases);
    if (profile.listings) listings = profile.listings;
    if (profile.stock) openingStock = profile.stock;
  }
  function defaultListingMappings() {
    return listings.map((listing, index) => ({ listing, unit: UNITS[[1, 2, 3, 0][index]] || '' }));
  }
  function booking(b) {
    assert(b && typeof b === 'object', 'Invalid booking.');
    const result = { id: text(b.id, 'record ID', 80), unit: unit(b.unit), channel: text(b.channel, 'Channel', 40), guest: text(b.guest, 'Guest or reference', 120), checkin: date(b.checkin), checkout: date(b.checkout), amount: cents(b.amount), extra: cents(b.extra), extraNote: text(b.extraNote, 'Extra-charge description', 200, true), receivedBy: party(b.receivedBy) };
    assert(CHANNELS.includes(result.channel), 'Choose a supported booking channel.');
    assert(result.checkout > result.checkin, 'Check-out must be after check-in.');
    if (b.settlementMonth) {
      result.settlementMonth = month(b.settlementMonth);
      assert(result.settlementMonth >= result.checkin.slice(0, 7) && result.settlementMonth <= result.checkout.slice(0, 7), 'Choose an income month within the stay’s check-in and check-out months.');
    }
    assert(result.extra === 0 || result.extraNote, 'Describe the extra charge.');
    if (b.sourceKey) result.sourceKey = text(b.sourceKey, 'import reference', 120);
    return result;
  }
  function expense(e) {
    assert(e && typeof e === 'object', 'Invalid expense.');
    return { id: text(e.id, 'record ID', 80), date: date(e.date), unit: unit(e.unit), category: text(e.category, 'Category', 60), description: text(e.description, 'Description', 200), amount: cents(e.amount), paidBy: party(e.paidBy), ...(e.copiedFrom ? { copiedFrom: text(e.copiedFrom, 'source expense ID', 80) } : {}) };
  }
  function payment(p) {
    assert(p && typeof p === 'object', 'Invalid settlement payment.');
    const result = { id: text(p.id, 'payment ID', 80), month: month(p.month), date: date(p.date), from: party(p.from), to: party(p.to), amount: cents(p.amount), reference: text(p.reference, 'bank reference', 200, true) };
    assert(result.from !== result.to && result.amount > 0, 'Payment must be positive and between different partners.');
    return result;
  }
  const STOCK_ACTIONS = {
    count: 'Stock count', purchase: 'Purchase received', history: 'Past purchase',
    use: 'Put into use', replace: 'Replacement', retire: 'Retired'
  };
  function quantity(value, minimum = 0) {
    assert(Number.isInteger(value) && value >= minimum && value <= 100000, t('Enter a whole quantity from {0} to 100,000.', minimum));
    return value;
  }
  function inventoryItem(item) {
    return {
      id: text(item.id, 'item ID', 80), name: text(item.name, 'Item name', 80),
      size: text(item.size, 'Size', 60, true), note: text(item.note, 'Item note', 200, true),
      minimum: item.minimum === null ? null : quantity(item.minimum),
      otherReceived: item.otherReceived == null ? 0 : quantity(item.otherReceived)
    };
  }
  function stockEvent(row) {
    const kind = row.kind;
    assert(Object.hasOwn(STOCK_ACTIONS, kind), 'Choose a stock action.');
    const result = {
      id: text(row.id, 'stock record ID', 80), item: text(row.item, 'item ID', 80),
      kind, date: date(row.date)
    };
    if (kind === 'count') {
      return { ...result, qty: quantity(row.qty), inUse: row.inUse === null ? null : quantity(row.inUse), retired: row.retired === null ? null : quantity(row.retired) };
    }
    result.qty = quantity(row.qty, 1);
    if (kind === 'purchase' || kind === 'history') {
      return {
        ...result, amount: cents(row.amount), supplier: text(row.supplier, 'Supplier', 100),
        reference: text(row.reference, 'Invoice reference', 120, true),
        spec: text(row.spec ?? '', 'Invoice size or specification', 120, true)
      };
    }
    return { ...result, unit: text(row.unit, 'Unit', 40, true), reason: text(row.reason, 'Reason', 200, kind === 'use') };
  }
  function stockLevels(inventory) {
    const stock = new Map(inventory.items.map(item => [item.id, {
      available: 0, inUse: null, retired: null, retiredLogged: 0, purchased: 0, lastPaid: null
    }]));
    for (const row of inventory.events) {
      const level = stock.get(row.item);
      assert(level, 'A stock record points to a missing item.');
      const { kind, qty } = row;
      if (kind === 'count') {
        Object.assign(level, { available: qty, inUse: row.inUse, retired: row.retired });
      }
      if (kind === 'purchase' || kind === 'history') {
        level.purchased += qty;
        if (kind === 'purchase') level.available += qty;
        if (row.amount > 0 && (!level.lastPaid || row.date >= level.lastPaid.date)) level.lastPaid = row;
      }
      if (kind === 'use' || kind === 'replace') level.available -= qty;
      if (kind === 'use' && level.inUse !== null) level.inUse += qty;
      if (kind === 'replace' || kind === 'retire') {
        assert(level.inUse === null || level.inUse >= qty, 'There are fewer pieces in use than you entered.');
        if (kind === 'retire' && level.inUse !== null) level.inUse -= qty;
        level.retiredLogged += qty;
        if (level.retired !== null) level.retired += qty;
      }
      assert(level.available >= 0, 'There are fewer new spares than you entered.');
    }
    return stock;
  }
  function stockReconciliation(item, level) {
    const received = level.purchased + item.otherReceived;
    const retiredOnRecord = level.retired ?? level.retiredLogged;
    const difference = level.inUse === null
      ? null
      : received - level.available - level.inUse - retiredOnRecord;
    return { received, retiredOnRecord, difference };
  }
  function starterInventory(day) {
    const names = ['Pillow', 'Towel', 'Protector', 'Pillowcase', 'Fitted sheet', 'Duvet cover', 'Duvet'];
    const targets = [null, 8, null, 8, 4, 4, null];
    const opening = names.map((name, i) => {
      const [available, inUse, otherReceived, note = ''] = openingStock[i] || [0, 0, 0];
      return [name, available, inUse, targets[i], otherReceived, note];
    });
    return {
      items: opening.map(([name, , , minimum, otherReceived, note], i) =>
        ({ id: `linen-${i}`, name, size: '', minimum, otherReceived, note })),
      events: opening.map(([, qty, inUse], i) =>
        ({ id: `opening-${i}`, item: `linen-${i}`, kind: 'count', date: date(day), qty, inUse, retired: null }))
    };
  }
  function invoiceLines(file) {
    assert(file?.format === 'homestay-inventory-invoices' && file.version === 1 &&
      Array.isArray(file.lines) && file.lines.length > 0 && file.lines.length <= 500,
    'Choose a HomeStay inventory history JSON file with up to 500 invoice lines.');
    const lines = file.lines.map(line => {
      const name = text(line.name, 'Invoice item', 80);
      const reference = text(line.reference, 'Invoice reference', 120);
      const row = stockEvent({ ...line, item: name, reference, kind: 'history' });
      assert(/^invoice:[a-zA-Z0-9._:-]+$/.test(row.id), 'Invalid invoice line ID.');
      return { ...row, name };
    });
    assert(new Set(lines.map(row => row.id)).size === lines.length, 'The history file repeats an invoice line.');
    return lines;
  }
  function validateInventory(inventory) {
    assert(inventory && Array.isArray(inventory.items) && inventory.items.length <= 500 &&
      Array.isArray(inventory.events) && inventory.events.length <= 20000, 'Invalid inventory list.');
    const clean = { items: inventory.items.map(inventoryItem), events: inventory.events.map(stockEvent) };
    assert(new Set(clean.items.map(item => item.id)).size === clean.items.length &&
      new Set(clean.events.map(event => event.id)).size === clean.events.length, 'Duplicate inventory record ID.');
    assert(new Set(clean.items.map(item => JSON.stringify([item.name.toLowerCase(), item.size.toLowerCase()]))).size === clean.items.length,
      'An item with that name and size already exists.');
    stockLevels(clean);
    return clean;
  }
  function empty() { return { format: 'homestay-settlement', version: 5, units: [...UNITS], inactiveUnits: [], listingMappings: defaultListingMappings(), incomeBasis: 'checkin', bookings: [], expenses: [], settlementPayments: [] }; }
  const REVIEW_ITEMS = [...PLATFORMS, 'Extras'];
  function validateReview(review, bookings) {
    assert(Array.isArray(review?.payouts) && review.payouts.length <= 20000 &&
      Array.isArray(review.checks) && review.checks.length <= 101 * 12 * REVIEW_ITEMS.length, 'Invalid month-end review.');
    const saved = new Map(bookings.filter(b => b.sourceKey).map(b => [b.sourceKey, b]));
    const payouts = review.payouts.map(row => {
      const sourceKey = text(row?.sourceKey, 'import reference', 120);
      assert(/^(Airbnb|Booking\.com):\S.*$/u.test(sourceKey), 'Invalid or duplicate payout reference.');
      const checkin = date(row.checkin), checkout = date(row.checkout);
      assert(checkout > checkin, 'Check-out must be after check-in.');
      const booking = saved.get(sourceKey);
      if (Object.hasOwn(row, 'amount')) {
        assert(booking && PLATFORMS.includes(booking.channel) && sourceKey.startsWith(booking.channel + ':') &&
          booking.checkin === checkin && booking.checkout === checkout && booking.amount !== row.amount,
        'Resolve the changed payout before changing or deleting this stay.');
        return { sourceKey, checkin, checkout, amount: cents(row.amount) };
      }
      assert(!booking && sourceKey.startsWith('Booking.com:'), 'Invalid missing payout reference.');
      return { sourceKey, checkin, checkout, guest: text(row.guest, 'Guest or reference', 1000, true), listing: text(row.listing, 'Unit', 160, true) };
    });
    const checks = review.checks.map(row => {
      assert(REVIEW_ITEMS.includes(row?.item), 'Invalid month-end review.');
      return { month: month(row.month), item: row.item };
    });
    assert(new Set(payouts.map(p => p.sourceKey)).size === payouts.length &&
      new Set(checks.map(c => c.month + c.item)).size === checks.length, 'Duplicate month-end review entry.');
    return { payouts, checks };
  }
  function validate(data) {
    assert(data && data.format === 'homestay-settlement' && [1, 2, 3, 4, 5, 6, 7].includes(data.version), 'This is not a supported HomeStay backup.');
    assert(Array.isArray(data.bookings) && Array.isArray(data.expenses) && data.bookings.length + data.expenses.length <= 20000, 'Backup must contain at most 20,000 records.');
    const result = { ...empty(), bookings: data.bookings.map(booking), expenses: data.expenses.map(expense) };
    if (data.version >= 4) { assert(Array.isArray(data.settlementPayments) && data.settlementPayments.length <= 20000, 'Invalid settlement payment list.'); result.settlementPayments = data.settlementPayments.map(payment); }
    if (data.version >= 2) {
      assert(Array.isArray(data.units) && data.units.length <= 500, 'Backup must contain at most 500 units.');
      assert(['checkin', 'checkout'].includes(data.incomeBasis), 'Choose check-in or check-out income allocation.');
      result.units = [...new Set(data.units.map(unit))]; result.incomeBasis = data.incomeBasis;
    }
    result.units = [...new Set([...result.units, ...result.bookings.map(b => b.unit), ...result.expenses.map(e => e.unit).filter(u => u !== 'Shared')])];
    if (data.version >= 5) {
      assert(Array.isArray(data.inactiveUnits) && data.inactiveUnits.length <= 500, 'Invalid inactive unit list.');
      result.inactiveUnits = [...new Set(data.inactiveUnits.map(unit))];
      assert(result.inactiveUnits.every(u => result.units.includes(u)), 'An inactive unit is missing from the unit list.');
    }
    const mappings = data.listingMappings === undefined ? defaultListingMappings().map(m => ({...m,unit:result.units.includes(m.unit) ? m.unit : ''})) : data.listingMappings;
    assert(Array.isArray(mappings) && mappings.length <= 200, 'Use at most 200 listing mappings.');
    result.listingMappings = mappings.map(m => ({ listing:text(m.listing,'Airbnb listing name',160), unit:m.unit === '' ? '' : unit(m.unit) }));
    assert(result.listingMappings.every(m => !m.unit || result.units.includes(m.unit)), 'A listing mapping points to a missing unit.');
    assert(new Set(result.listingMappings.map(m => listingKey(m.listing))).size === result.listingMappings.length, 'Duplicate Airbnb listing mapping.');
    const ids = [...result.bookings, ...result.expenses, ...result.settlementPayments].map(x => x.id);
    assert(new Set(ids).size === ids.length, 'Backup contains duplicate record IDs.');
    const imported = result.bookings.filter(b => b.sourceKey).map(b => b.sourceKey);
    assert(new Set(imported).size === imported.length, 'Backup contains duplicate imported reservations.');
    if (data.version === 6 || data.inventory !== undefined) {
      result.inventory = validateInventory(data.inventory);
      result.version = 6;
    }
    if (data.version === 7 || data.review !== undefined) {
      result.review = validateReview(data.review, result.bookings);
      result.version = 7;
    }
    return result;
  }
  const sum = (rows, fn) => rows.reduce((n, row) => n + fn(row), 0);
  function period(selected, mode = 'month', start, end) {
    month(selected);
    const year = selected.slice(0, 4), m = Number(selected.slice(5));
    if (mode === 'custom') { date(start); date(end); assert(start <= end, 'End date must be on or after start date.'); return { start, end }; }
    assert(['month', 'quarter', 'year'].includes(mode), 'Choose a supported reporting period.');
    const first = mode === 'year' ? 1 : mode === 'quarter' ? Math.floor((m - 1) / 3) * 3 + 1 : m;
    const last = mode === 'year' ? 12 : mode === 'quarter' ? first + 2 : m;
    return { start: `${year}-${String(first).padStart(2, '0')}-01`, end: new Date(Date.UTC(Number(year), last, 0)).toISOString().slice(0, 10) };
  }
  function incomeDate(data, b) { return b.settlementMonth ? `${b.settlementMonth}-01` : b[data.incomeBasis === 'checkout' ? 'checkout' : 'checkin']; }
  function payoutIssues(data) {
    if (!data.review?.payouts.length) return [];
    const bySource = new Map(data.bookings.filter(b => b.sourceKey).map(b => [b.sourceKey, b]));
    return data.review.payouts.map(row => {
      const saved = bySource.get(row.sourceKey);
      return { ...row, saved, channel: saved?.channel || 'Booking.com', month: incomeDate(data, saved || row).slice(0, 7) };
    });
  }
  // A check is a human confirmation. Reopen only the affected checks when the underlying rows change.
  function prepareSave(previous, next) {
    const clean = validate(next);
    if (!clean.review?.checks.length) return clean;
    const reopen = new Set();
    const old = new Map(previous.bookings.map(b => [b.id, b]));
    function changed(books, b) {
      const key = incomeDate(books, b).slice(0, 7);
      reopen.add(key + b.channel);
      reopen.add(key + 'Extras');
    }
    for (const b of clean.bookings) {
      const before = old.get(b.id);
      if (!before || incomeDate(previous, before) !== incomeDate(clean, b) || JSON.stringify(before) !== JSON.stringify(b)) {
        if (before) changed(previous, before);
        changed(clean, b);
      }
      old.delete(b.id);
    }
    for (const b of old.values()) changed(previous, b);
    for (const row of payoutIssues(clean)) reopen.add(row.month + row.channel);
    clean.review.checks = clean.review.checks.filter(c => !reopen.has(c.month + c.item));
    return clean;
  }
  function setChecked(data, selected, item, checked) {
    month(selected);
    assert(REVIEW_ITEMS.includes(item), 'Invalid month-end review.');
    const { payouts = [], checks = [] } = data.review || {};
    const updated = checks.filter(c => c.month !== selected || c.item !== item);
    if (checked) {
      assert(!payoutIssues(data).some(r => r.month === selected && r.channel === item), 'Review the outstanding payouts first.');
      updated.push({ month: selected, item });
    }
    return validate({ ...data, review: { payouts, checks: updated } });
  }
  function monthReview(data, selected, s = summary(data, selected)) {
    const issues = payoutIssues(data).filter(r => r.month === selected);
    const checks = REVIEW_ITEMS.map(item => {
      const extras = item === 'Extras';
      const rows = s.bookings.filter(b => extras ? b.extra > 0 : b.channel === item);
      const pending = issues.filter(r => r.channel === item).length;
      return { item, count: rows.length, amount: extras ? s.extras : sum(rows, b => b.amount), pending,
        done: !pending && !!data.review?.checks.some(c => c.month === selected && c.item === item) };
    });
    const active = data.units.filter(u => !data.inactiveUnits.includes(u));
    // Exact category aliases only. For instance, Indah Water does not cover a water bill.
    const categories = {
      Rent: ['rent', 'rental', '租金', 'sewa'], Electricity: ['electricity', 'electric', 'tnb', '电费', 'elektrik'],
      Water: ['water', '水费', 'air'], 'Wi-Fi': ['wifi', 'wi-fi', 'internet', '网费', '宽带']
    };
    const bills = Object.entries(categories).map(([item, names]) => {
      const entries = s.expenses.filter(e => names.includes(e.category.trim().toLowerCase()));
      const covered = new Set(entries.map(e => e.unit));
      const expected = item === 'Wi-Fi' && (covered.has('Shared') || !active.some(u => covered.has(u))) ? ['Shared'] : active;
      const missing = expected.filter(u => !covered.has(u));
      return { item, expected, missing, done: missing.length === 0, amount: sum(entries, e => e.amount) };
    });
    return { checks, bills, done: [...checks, ...bills].filter(row => row.done).length };
  }
  function unitUsage(data, name) { return { bookings: data.bookings.filter(b => b.unit === name).length, expenses: data.expenses.filter(e => e.unit === name).length }; }
  function requireActiveUnit(data, name, previousUnit) { const target = unit(name); assert(target === previousUnit || !(data.inactiveUnits || []).some(u => u.toLowerCase() === target.toLowerCase()), 'This unit is inactive. Reactivate it in Units before adding new records.'); }
  function setUnitActive(data, name, active) {
    assert(data.units.includes(name), 'Unit not found.');
    return validate({ ...data, inactiveUnits: active ? (data.inactiveUnits || []).filter(u => u !== name) : [...new Set([...(data.inactiveUnits || []), name])] });
  }
  function removeUnit(data, name) {
    assert(data.units.includes(name), 'Unit not found.');
    const usage = unitUsage(data, name);
    assert(!usage.bookings && !usage.expenses, 'This unit has historical records. Deactivate it instead to preserve your books.');
    return validate({ ...data, units: data.units.filter(u => u !== name), inactiveUnits: (data.inactiveUnits || []).filter(u => u !== name), listingMappings:(data.listingMappings || defaultListingMappings()).map(m => m.unit === name ? {...m,unit:''} : m) });
  }
  function copyExpense(data, source, target, amount, id) {
    month(target); cents(amount);
    const original = data.expenses.find(e => e.id === source);
    assert(original, 'Source expense was not found.');
    requireActiveUnit(data, original.unit);
    const copiedFrom = original.copiedFrom || original.id;
    assert(original.date.slice(0, 7) < target, 'Choose expenses from an earlier month.');
    assert(!data.expenses.some(e => e.date.slice(0, 7) === target && (e.copiedFrom || e.id) === copiedFrom), 'This expense has already been copied into the target month. Edit its existing amount instead.');
    const lastDay = Number(period(target).end.slice(8));
    return expense({ ...original, id, copiedFrom, date: `${target}-${String(Math.min(Number(original.date.slice(8)), lastDay)).padStart(2, '0')}`, amount });
  }
  function summary(data, selected) {
    const range = typeof selected === 'string' ? period(selected) : { start: date(selected.start), end: date(selected.end) };
    assert(range.start <= range.end, 'End date must be on or after start date.');
    const bookings = data.bookings.filter(b => incomeDate(data, b) >= range.start && incomeDate(data, b) <= range.end).sort((a, b) => a.checkin.localeCompare(b.checkin) || a.unit.localeCompare(b.unit));
    const expenses = data.expenses.filter(e => e.date >= range.start && e.date <= range.end).sort((a, b) => a.date.localeCompare(b.date));
    const payments = sum(bookings, b => b.amount), extras = sum(bookings, b => b.extra);
    const income = payments + extras, spent = sum(expenses, e => e.amount), profit = income - spent;
    // Round halves away from zero; the second share keeps the exact remaining sen.
    const firstShare = Math.sign(profit) * Math.floor((Math.abs(profit) * 70 + 50) / 100);
    const shares = [firstShare, profit - firstShare];
    const partners = PARTIES.map((name, i) => {
      const received = sum(bookings.filter(b => party(b.receivedBy) === name), b => b.amount + b.extra);
      const paid = sum(expenses.filter(e => party(e.paidBy) === name), e => e.amount);
      return { name, received, paid, held: received - paid, share: shares[i], due: shares[i] - (received - paid) };
    });
    const units = [...new Set([...(data.units || UNITS).filter(u => !(data.inactiveUnits || []).includes(u)), ...bookings.map(b => b.unit), ...expenses.map(e => e.unit).filter(u => u !== 'Shared')])].sort().map(unit => {
      const rows = bookings.filter(b => b.unit === unit);
      const income = sum(rows, b => b.amount + b.extra), unitExpenses = sum(expenses.filter(e => e.unit === unit),e => e.amount);
      return { unit, count: rows.length, income, expenses:unitExpenses, contribution:income-unitExpenses };
    });
    const sharedExpenses = sum(expenses.filter(e => e.unit === 'Shared'),e => e.amount);
    const channels = CHANNELS.map(channel => ({ channel, count: bookings.filter(b => b.channel === channel).length, income: sum(bookings.filter(b => b.channel === channel), b => b.amount + b.extra) }));
    const settlementPayments = (data.settlementPayments || []).filter(p => `${p.month}-01` >= range.start && `${p.month}-01` <= range.end);
    const paidToFirst = sum(settlementPayments, p => p.to === PARTIES[0] ? p.amount : -p.amount);
    const balance = partners[0].due - paidToFirst;
    return { selected, bookings, expenses, payments, extras, income, spent, profit, partners, units, channels, sharedExpenses, settlementPayments, paidToFirst, balance, transfer: Math.abs(partners[0].due), from: partners[0].due > 0 ? PARTIES[1] : PARTIES[0], to: partners[0].due > 0 ? PARTIES[0] : PARTIES[1], remaining: Math.abs(balance), remainingFrom: balance > 0 ? PARTIES[1] : PARTIES[0], remainingTo: balance > 0 ? PARTIES[0] : PARTIES[1] };
  }
  function settlementStatus(s) {
    if (!s.bookings.length && !s.expenses.length && !s.settlementPayments.length) return 'No records';
    if (!s.balance) return 'Settled';
    if (!s.paidToFirst) return 'Outstanding';
    if (!s.transfer || Math.sign(s.paidToFirst) !== Math.sign(s.partners[0].due)) return 'Check payment';
    return Math.abs(s.paidToFirst) > s.transfer ? 'Overpaid' : 'Partly paid';
  }
  function monthlyHistory(data) {
    const months = new Map();
    function group(key) {
      if (!months.has(key)) months.set(key, { ...data, bookings: [], expenses: [], settlementPayments: [], pending: 0 });
      return months.get(key);
    }
    for (const b of data.bookings) group(incomeDate(data, b).slice(0, 7)).bookings.push(b);
    for (const e of data.expenses) group(e.date.slice(0, 7)).expenses.push(e);
    for (const p of data.settlementPayments) group(p.month).settlementPayments.push(p);
    for (const issue of payoutIssues(data)) group(issue.month).pending++;
    return [...months.keys()].sort().reverse().map(key => {
      const entries = months.get(key), s = summary(entries, key);
      return { month: key, due: s.partners[0].due, paid: s.paidToFirst, balance: s.balance,
        payments: s.settlementPayments.length, pending: entries.pending, status: settlementStatus(s) };
    });
  }
  function nights(b) { return Math.round((Date.parse(`${b.checkout}T00:00Z`) - Date.parse(`${b.checkin}T00:00Z`)) / 86400000); }
  function sample() {
    const d = empty();
    d.bookings = [
      { id: 'sample-1', unit: UNITS[0], channel: 'Airbnb', guest: 'Sample guest A', checkin: '2026-10-04', checkout: '2026-10-07', amount: 75000, extra: 5000, extraNote: 'Late check-out', receivedBy: PARTIES[1] },
      { id: 'sample-2', unit: UNITS[1], channel: 'Booking.com', guest: 'Sample guest B', checkin: '2026-10-12', checkout: '2026-10-15', amount: 92000, extra: 0, extraNote: '', receivedBy: PARTIES[1] },
      { id: 'sample-3', unit: UNITS[2], channel: 'Airbnb', guest: 'Sample guest C', checkin: '2026-10-21', checkout: '2026-10-24', amount: 84000, extra: 0, extraNote: '', receivedBy: PARTIES[0] },
      { id: 'sample-4', unit: UNITS[3], channel: 'Direct', guest: 'Sample guest D', checkin: '2026-10-31', checkout: '2026-11-02', amount: 61000, extra: 3000, extraNote: 'Early check-in', receivedBy: PARTIES[1] },
      { id: 'sample-5', unit: UNITS[0], channel: 'Airbnb', guest: 'Sample guest E', checkin: '2026-09-12', checkout: '2026-09-16', amount: 118000, extra: 0, extraNote: '', receivedBy: PARTIES[1] },
    ];
    d.expenses = [
      { id: 'sample-6', date: '2026-10-01', unit: UNITS[0], category: 'Rent', description: 'Sample monthly rent', amount: 140000, paidBy: PARTIES[0] },
      { id: 'sample-7', date: '2026-10-05', unit: 'Shared', category: 'Wi-Fi', description: 'Sample shared internet', amount: 33500, paidBy: PARTIES[1] },
      { id: 'sample-8', date: '2026-10-10', unit: UNITS[1], category: 'Electricity', description: 'Sample electricity bill', amount: 9205, paidBy: PARTIES[1] },
      { id: 'sample-9', date: '2026-09-01', unit: UNITS[0], category: 'Rent', description: 'Sample monthly rent', amount: 70000, paidBy: PARTIES[0] },
    ];
    return validate(d);
  }
  const api = { PARTIES, UNITS, BOOKING_ALIASES, configure, CHANNELS, money, month, date, unit, listingKey, defaultListingMappings, booking, expense, payment, empty, validate, summary, period, incomeDate, unitUsage, requireActiveUnit, setUnitActive, removeUnit, copyExpense, nights, sample, STOCK_ACTIONS, stockLevels, stockReconciliation, starterInventory, invoiceLines,
    prepareSave, payoutIssues, setChecked, monthReview, settlementStatus, monthlyHistory };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Settlement = api;
})(globalThis);
