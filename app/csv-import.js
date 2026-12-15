(function (root) {
  'use strict';
  const C = root.Settlement;
  const norm = v => String(v || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
  const t = (message, ...values) => root.HomeStayLanguage
    ? root.HomeStayLanguage.t(message, ...values)
    : message.replace(/\{(\d+)\}/g, (token, index) => values[index] ?? token);
  function parse(text) {
    if (text.length > 10000000) throw new Error('CSV must be under 10 MB.');
    const rows = []; let row = [], value = '', quoted = false;
    text = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '"') { if (quoted && text[i + 1] === '"') { value += '"'; i++; } else if (quoted || !value) quoted = !quoted; else throw new Error('Invalid CSV quote.'); }
      else if (!quoted && c === ',') { row.push(value); value = ''; }
      else if (!quoted && (c === '\n' || c === '\r')) { if (c === '\r' && text[i + 1] === '\n') i++; row.push(value); rows.push(row); row = []; value = ''; }
      else value += c;
    }
    if (quoted) throw new Error('CSV has an unclosed quoted field.');
    if (value || row.length) { row.push(value); rows.push(row); }
    if (rows.length > 20000) throw new Error('CSV contains too many rows.');
    return rows;
  }
  function day(value, channel) {
    if (channel === 'Airbnb') {
      const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
      if (!m) throw new Error('Airbnb date must be MM/DD/YYYY.');
      return C.date(`${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`);
    }
    const date = value.replace(/^([A-Za-z]{3}) (\d{1,2}), (\d{4})$/, '$2-$1-$3');
    const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{2}|\d{4})$/.exec(date);
    if (!m) throw new Error('Booking.com date must be D-Mon-YY or Mon D, YYYY.');
    const index = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(m[2].toLowerCase());
    if (index < 0) throw new Error('Unrecognized date month.');
    return C.date(`${m[3].length === 2 ? '20' : ''}${m[3]}-${String(index + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`);
  }
  function listingUnit(listing, mappings = C.defaultListingMappings()) {
    const v = C.listingKey(listing);
    return [...mappings].sort((a,b) => b.listing.length-a.listing.length).find(m => v.startsWith(C.listingKey(m.listing)))?.unit || '';
  }
  function bookingUnit(label, units) {
    const value = norm(label), code = value.replace(/^\d+\s+/, '');
    const alias = C.UNITS[C.BOOKING_ALIASES.findIndex(name => norm(name) === value)];
    return units.find(unit => norm(unit) === value || norm(unit) === code || unit === alias) || '';
  }
  function bookingNames(unit) {
    const old = C.BOOKING_ALIASES[C.UNITS.indexOf(unit)];
    return { current: old ? `${old.split(' ')[0]} ${unit}` : unit, previous: old || '' };
  }
  function reservationPreview(rows) {
    const reservations = [], errors = []; let skipped = 0;
    if (!Array.isArray(rows) || !rows.length || rows.length > 20001) return { reservations, errors: ['Invalid or empty reservation report.'], skipped };
    const headers = rows[0].map(value => String(value).trim());
    const required = ['Book Number', 'Guest Name(s)', 'Check-in', 'Check-out', 'Status', 'Rooms', 'Unit type'];
    if (required.some(name => headers.filter(h => h === name).length !== 1)) return { reservations, errors: ['Use the Booking.com reservation export with Book Number, stay dates, Rooms and Unit type.'], skipped };
    const seen = new Set();
    for (const [index, row] of rows.entries()) {
      if (!index || row.every(value => !String(value).trim())) continue;
      const get = name => String(row[headers.indexOf(name)] ?? '').trim();
      try {
        const reference = get('Book Number');
        if (!reference || reference.length > 80) throw new Error('Missing or invalid booking number.');
        if (seen.has(reference)) throw new Error('Duplicate booking number; review multi-room reservations.');
        seen.add(reference);
        const checkin = C.date(get('Check-in')), checkout = C.date(get('Check-out'));
        if (checkout <= checkin) throw new Error('Check-out must be after check-in.');
        if (get('Rooms') !== '1') throw new Error('Multi-room reservations need review; do not assign their full payout to one unit.');
        const status = get('Status'), guest = get('Guest Name(s)'), listing = get('Unit type');
        if (!status || guest.length > 1000 || listing.length > 160) throw new Error('Invalid reservation status or unit label.');
        if (status !== 'ok') skipped++;
        reservations.push({ sourceKey: `Booking.com:${reference}`, guest, checkin, checkout, status, listing, row: index + 1 });
      } catch (error) { errors.push(t('Reservation row {0}: {1}', index + 1, t(error.message))); }
    }
    return { reservations, errors, skipped };
  }
  function preview(text, data) {
    const rows = parse(text), candidates = [], errors = []; let headers = null, channel = '', skipped = 0;
    const first = rows.findIndex(row => row.some(value => value.trim()));
    const statementHeaders = rows[first]?.map(norm) || [];
    if (['booking number', 'invoice number', 'final amount'].every(name => statementHeaders.includes(name)) && !statementHeaders.includes('net')) {
      const statementFields = ['booking number', 'guest name', 'check-in', 'check-out', 'status', 'rooms'];
      const columns = statementFields.map(name => statementHeaders.indexOf(name));
      if (statementFields.some(name => statementHeaders.filter(header => header === name).length !== 1)) {
        return { candidates, errors: [t('Booking.com statement is missing required reservation columns or has duplicates.')], skipped };
      }
      const reservationRows = rows.slice(first + 1).map(row => columns.map(column => row[column] ?? '').concat(''));
      for (const row of reservationRows) row[4] = norm(row[4]);
      return { candidates, ...reservationPreview([
        ['Book Number', 'Guest Name(s)', 'Check-in', 'Check-out', 'Status', 'Rooms', 'Unit type'],
        ...reservationRows
      ]) };
    }
    for (const [index, row] of rows.entries()) {
      if (row.every(v => !v.trim())) continue;
      const normalized = row.map(norm);
      if (normalized.includes('confirmation code') && normalized.includes('listing')) { headers = normalized; channel = 'Airbnb'; continue; }
      if (normalized.includes('booking number') && normalized.includes('net')) { headers = normalized; channel = 'Booking.com'; continue; }
      if (!headers) { errors.push(t('Row {0}: unsupported CSV header.', index + 1)); continue; }
      const tax = headers.indexOf('tourism tax');
      // Some Booking.com payout rows drop the empty tax cell before the payment status.
      const values = channel === 'Booking.com' && tax >= 0 && headers[tax + 1] === 'payment status' &&
        row.length === headers.length - 1 && normalized[tax] === 'by_booking'
        ? [...row.slice(0, tax), '', ...row.slice(tax)] : row;
      const get = name => { const i = headers.indexOf(norm(name)); if (i < 0) throw new Error(t('Missing {0} column.', name)); return (values[i] || '').trim(); };
      try {
        if (get('Type') !== 'Reservation') { skipped++; continue; }
        if (get('Currency') !== 'MYR') throw new Error('Only MYR amounts can be imported.');
        if (channel === 'Booking.com' && get('Reservation status') !== 'ok') { skipped++; continue; }
        const ref = get(channel === 'Airbnb' ? 'Confirmation Code' : 'Booking number');
        if (!ref || /[\r\n]/.test(ref) || ref.length + channel.length + 1 > 120) throw new Error('Missing reservation reference.');
        const sourceKey = `${channel}:${ref}`;
        const checkin = day(get(channel === 'Airbnb' ? 'Start date' : 'Check-in'), channel);
        const checkout = day(get(channel === 'Airbnb' ? 'End date' : 'Checkout'), channel);
        const guest = get(channel === 'Airbnb' ? 'Guest' : 'Guest name');
        const amount = C.money(get(channel === 'Airbnb' ? 'Amount' : 'Net').replace(/,/g, ''));
        const listing = channel === 'Airbnb' ? get('Listing') : '';
        const mappedUnit = listingUnit(listing,data.listingMappings);
        const imported = data.bookings.find(b => b.sourceKey === sourceKey);
        const matches = data.bookings.filter(b => b.channel === channel && norm(b.guest) === norm(guest) && b.checkin === checkin && b.checkout === checkout);
        const existing = imported || (matches.length === 1 ? matches[0] : null);
        if (imported && (imported.channel !== channel || imported.checkin !== checkin || imported.checkout !== checkout)) throw new Error('Imported reference has different stay dates. Review the saved booking before reimporting.');
        const duplicateInFile = candidates.some(c => c.sourceKey === sourceKey);
        if (duplicateInFile) throw new Error('Duplicate reservation reference in this upload.');
        // Validate the whole booking now; an unknown physical unit is deliberately left for review.
        C.booking({ id: 'preview', unit: existing?.unit || mappedUnit || 'Pending', channel, guest, checkin, checkout, amount, extra: 0, extraNote: '', receivedBy: C.PARTIES[1] });
        const changed = !!imported && imported.amount !== amount;
        candidates.push({ sourceKey, channel, guest, checkin, checkout, amount, listing, unit: existing?.unit || mappedUnit,
          matchId: existing?.id || '', alreadyImported: !!imported, changed, savedAmount: imported?.amount, row: index + 1,
          warning: changed ? 'Changed payout' : imported ? 'Already imported — skipped' : existing ? 'Matches existing booking — select only to update net payment; extras and month retained' : listing && !mappedUnit ? 'Backup or unknown listing — confirm the actual unit' : !listing ? 'No unit column — select unit or match an existing booking' : 'New booking' });
      } catch (error) { errors.push(t('Row {0}: {1}', index + 1, t(error.message))); }
    }
    return { candidates, errors, skipped };
  }
  function combine(previews, reports, data) {
    const result = { candidates: previews.flatMap(p => p.candidates), errors: [...previews, ...reports].flatMap(p => p.errors), skipped: [...previews, ...reports].reduce((n, p) => n + p.skipped, 0), pending: [] };
    const reservationReports = [...previews.filter(p => p.reservations), ...reports];
    if (result.candidates.length > 20000 || reservationReports.reduce((n, p) => n + p.reservations.length, 0) > 20000) throw new Error('Choose a smaller reporting period: up to 20,000 payout and reservation rows per preview.');
    const metadata = new Map(), seen = new Set();
    for (const report of reservationReports) for (const reservation of report.reservations) {
      const previous = metadata.get(reservation.sourceKey);
      const unitConflict = previous?.listing && reservation.listing && previous.listing !== reservation.listing;
      if (previous && (unitConflict || ['checkin', 'checkout', 'status'].some(key => previous[key] !== reservation[key]))) result.errors.push('Conflicting reservation details across uploaded reports. Choose one current report for each stay.');
      else if (!previous?.listing || reservation.listing) metadata.set(reservation.sourceKey, reservation);
    }
    // Earlier reservation reports can supply a unit for a late payout. Never use their prices.
    const previousIssues = new Map((data.review?.payouts || []).map(row => [row.sourceKey, row]));
    for (const [key, reservation] of metadata) {
      const old = previousIssues.get(key);
      if (!old || reservation.status !== 'ok') continue;
      if (old.checkin !== reservation.checkin || old.checkout !== reservation.checkout ||
          (old.listing && reservation.listing && bookingUnit(old.listing, data.units) !== bookingUnit(reservation.listing, data.units))) {
        result.errors.push('The report conflicts with a saved payout review. Check the reference, dates and unit first.');
      } else if (old.listing && !reservation.listing) metadata.set(key, { ...reservation, listing: old.listing });
    }
    for (const row of result.candidates) {
      if (seen.has(row.sourceKey)) result.errors.push('Duplicate reservation reference across payout files. Keep one payout entry per reservation; split/adjusted payouts need review.');
      seen.add(row.sourceKey);
      const old = previousIssues.get(row.sourceKey);
      if (old && (old.checkin !== row.checkin || old.checkout !== row.checkout ||
          (row.changed && old.amount !== row.amount))) {
        result.errors.push('The report conflicts with a saved payout review. Check the reference, dates and unit first.');
        continue;
      }
      const reservation = metadata.get(row.sourceKey) || (old && !row.alreadyImported ? { ...old, status: 'ok' } : null);
      if (!reservation) continue;
      if (reservation.status !== 'ok') { result.errors.push(t('Reservation row {0}: the reservation is cancelled or ineligible but has a payout row. Review before importing.', reservation.row)); continue; }
      if (row.checkin !== reservation.checkin || row.checkout !== reservation.checkout) { result.errors.push(t('Reservation row {0}: stay dates differ from the payout CSV. Review before importing.', reservation.row)); continue; }
      if (!reservation.listing) continue;
      const saved = data.bookings.find(b => b.id === row.matchId);
      const mapped = bookingUnit(reservation.listing, data.units);
      row.listing = reservation.listing;
      if (saved) {
        row.unit = saved.unit;
        if (mapped && saved.unit !== mapped) row.warning = t(row.warning) + ' · ' + t('Report maps to {0}; saved unit {1} retained. Review the physical unit.', mapped, saved.unit);
      } else {
        row.unit = mapped;
        row.warning = mapped ? 'Unit matched by booking number; amount from payout CSV Net' : 'Unknown or backup unit label — choose the actual unit';
        if (mapped && data.inactiveUnits.includes(mapped)) { row.unit = ''; row.warning = t('Report maps to inactive unit {0}; reactivate it or review the actual unit.', mapped); }
      }
    }
    for (const reservation of metadata.values()) {
      if (reservation.status === 'ok' && !seen.has(reservation.sourceKey) && !data.bookings.some(b => b.sourceKey === reservation.sourceKey)) result.pending.push({ ...reservation, unit: bookingUnit(reservation.listing, data.units) });
    }
    return result;
  }
  function apply(data, candidates, selections, newId) {
    const next = C.validate(data), seen = new Set();
    for (const choice of selections) {
      const row = candidates[choice.index];
      if (!row || row.alreadyImported || seen.has(row.sourceKey) || !Number.isSafeInteger(row.amount)) throw new Error('Invalid or duplicate import selection, or missing payout amount.');
      seen.add(row.sourceKey);
      if (next.bookings.some(b => b.sourceKey === row.sourceKey)) throw new Error('This reservation has already been imported.');
      const existing = choice.matchId ? next.bookings.find(b => b.id === choice.matchId) : null;
      if (choice.matchId && !existing) throw new Error('Matched booking no longer exists.');
      if (existing && (existing.channel !== row.channel || existing.checkin !== row.checkin || existing.checkout !== row.checkout)) throw new Error('Matched booking must have the same channel and stay dates.');
      if (existing?.sourceKey && existing.sourceKey !== row.sourceKey) throw new Error('Existing booking already has another import reference.');
      C.requireActiveUnit(next, choice.unit, existing?.unit);
      const booking = C.booking({ ...(existing || {}), id: existing?.id || newId(), sourceKey: row.sourceKey, channel: row.channel, unit: choice.unit, guest: row.guest, checkin: row.checkin, checkout: row.checkout, amount: row.amount, extra: existing?.extra || 0, extraNote: existing?.extraNote || '', receivedBy: existing?.receivedBy || choice.receivedBy });
      if (existing) next.bookings = next.bookings.map(b => b.id === existing.id ? booking : b);
      else next.bookings.push(booking);
    }
    if (next.review) next.review.payouts = next.review.payouts.filter(row => !seen.has(row.sourceKey));
    return C.prepareSave(data, next);
  }
  function saveImport(data, report, selections, newId) {
    if (report.errors.length) throw new Error('Finish reading the reports and resolve the preview errors before saving.');
    const next = apply(data, report.candidates, selections, newId);
    const changes = report.candidates.filter(row => row.changed);
    if (!changes.length && !report.pending.length) {
      if (!selections.length) throw new Error('Select at least one reservation.');
      return next;
    }
    next.review ||= { payouts: [], checks: [] };
    const issues = new Map(next.review.payouts.map(row => [row.sourceKey, row]));
    for (const { sourceKey, checkin, checkout, guest, listing } of report.pending) {
      issues.set(sourceKey, { sourceKey, checkin, checkout, guest, listing });
    }
    for (const { sourceKey, checkin, checkout, amount } of changes) {
      issues.set(sourceKey, { sourceKey, checkin, checkout, amount });
    }
    next.review.payouts = [...issues.values()];
    return C.prepareSave(data, next);
  }
  function resolvePayout(data, sourceKey, decision) {
    const next = C.validate(data);
    const row = next.review?.payouts.find(r => r.sourceKey === sourceKey);
    if (!row || !(Object.hasOwn(row, 'amount') ? ['accept', 'keep'] : ['dismiss']).includes(decision)) {
      throw new Error('Review the outstanding payouts first.');
    }
    if (decision === 'accept') next.bookings.find(b => b.sourceKey === sourceKey).amount = row.amount;
    next.review.payouts = next.review.payouts.filter(r => r !== row);
    return C.prepareSave(data, next);
  }
  root.SettlementCSV = { parse, preview, apply, listingUnit, bookingUnit, bookingNames, reservationPreview, combine, saveImport, resolvePayout };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SettlementCSV;
})(globalThis);
