(async () => {
  'use strict';
  const { t, locale, translateShell } = HomeStayLanguage;
  translateShell();
  const C = Settlement; let lastBackup = ''; 
  const $ = id => document.getElementById(id);
  const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const rm = cents => new Intl.NumberFormat('en-MY', { style: 'currency', currency: 'MYR', currencyDisplay: 'code' }).format(cents / 100).replace('MYR', 'RM');
  const decimal = cents => (cents / 100).toFixed(2);
  const dateLabel = value => new Date(`${value}T12:00:00Z`).toLocaleDateString(locale,{day:'2-digit',month:'short',year:'numeric',timeZone:'Asia/Kuala_Lumpur'});
  const timeLabel = value => `<time datetime="${escape(value)}">${escape(dateLabel(value))}</time>`;
  const monthLabel = value => new Date(`${value}-01T12:00:00Z`).toLocaleDateString(locale, { month: 'long', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur' });
  const todayParts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const part = type => todayParts.find(p => p.type === type).value;
  const today = `${part('year')}-${part('month')}-${part('day')}`;
  let editorSession = null, editorBusy = false, listSearch = '', unitFilter = 'active', unitSection = 'units', expenseUnitFilter = '';
  let viewMode = 'month', customRange = null, reuseSource = '', reusePayer = C.PARTIES[0], importPreview = null, importBusy = false;
  let inventorySection = 'stock', inventoryLimit = 50, inventoryImport = [], invoiceWarnings = [];
  let selected = today.slice(0, 7), page = 'overview', data = C.empty(), raw = null, demo = false, loadProblem = '', editing = null, noticeTimer;
  try {
    const stored = await BooksStore.load();
    raw = stored ? JSON.stringify(stored) : null;
    C.configure(BooksStore.info?.household);
    reusePayer = C.PARTIES[0];
    data = stored ? C.validate(stored) : C.empty();
  }
  catch (error) { loadProblem = t("Database records could not be opened: {0} Download a backup of the stored file before restoring a known-good backup.", t(error.message)); }
  function notify(message) { $('notice').textContent = message; $('notice').hidden = false; clearTimeout(noticeTimer); noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 6500); }
  function confirmChange(message) {
    return new Promise(resolve => {
      const dialog = $('confirm-dialog');
      $('confirm-message').textContent = message;
      const finish = result => { dialog.close(); resolve(result); };
      $('confirm-cancel').onclick = () => finish(false);
      $('confirm-continue').onclick = () => finish(true);
      dialog.oncancel = event => { event.preventDefault(); finish(false); };
      dialog.showModal();
    });
  }
  function download(blob, name) {
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  async function save(next, allowRecovery = false) {
    const clean = allowRecovery ? C.validate(next) : C.prepareSave(data, next);
    if (demo) { importPreview = null; data = clean; if (!editorSession) render(); notify(t("Updated sample only. Your books are unchanged.")); return; }
    if (loadProblem && !allowRecovery) throw new Error(t("Resolve the database error before editing."));
    setEditorBusy(true);
    try { await BooksStore.save(clean); } finally { setEditorBusy(false); }
    importPreview = null; raw = JSON.stringify(clean); data = clean; loadProblem = ''; $('fatal').hidden = true;
    if (!editorSession) render(); $('save-status').textContent = t("Saved to database");
  }
  function units() { return [...new Set([...(data.units || C.UNITS), ...data.bookings.map(b => b.unit), ...data.expenses.map(e => e.unit).filter(u => u !== 'Shared')])].sort(); }
  function entryUnits() { return units().filter(name => !(data.inactiveUnits || []).includes(name)); }
  function options(values, value) { return values.map(v => `<option value="${escape(v)}" ${v === value ? 'selected' : ''}>${escape(t(v))}</option>`).join(''); }
  function filterRecords() {
    if (!$('records-table')) return;
    const query = listSearch.toLocaleLowerCase(), summary = C.summary(data, activeRange());
    const rows = (page === 'bookings' ? summary.bookings : summary.expenses).filter(row => (page !== 'expenses' || !expenseUnitFilter || row.unit === expenseUnitFilter) && Object.values(row).some(value => String(value).toLocaleLowerCase().includes(query)));
    $('records-table').innerHTML = page === 'bookings' ? bookingTable(rows) : groupedExpenses(rows);
    if ($('expense-list-total')) $('expense-list-total').textContent = t("{0} records · {1} paid · {2}", rows.length, rm(rows.reduce((n,e) => n + e.amount,0)), expenseUnitFilter || 'All units');
  }
  function editorDirty() {
    const form = $('editor-body').querySelector('form');
    return editorSession && form && JSON.stringify([...new FormData(form)]) !== editorSession.initial;
  }
  function setEditorBusy(busy) {
    if (!editorSession) return;
    editorBusy = busy;
    $('editor-body').inert = busy;
    $('editor-dialog').setAttribute('aria-busy', String(busy));
    $('editor-close').disabled = busy;
    for (const button of $('editor-actions').querySelectorAll('button')) {
      button.disabled = busy;
      if (button.type === 'submit') { button.dataset.label ||= button.textContent; button.textContent = busy ? t("Saving…") : button.dataset.label; }
    }
  }
  function openEditor(kind, id, trigger) {
    if (editorSession) return;
    editing = id || null;
    const stockItem = kind.startsWith('stock-') ? data.inventory?.items.find(item => item.id === id) : null;
    const record = kind === 'booking' ? data.bookings.find(b => b.id === id) : kind === 'expense' ? data.expenses.find(e => e.id === id) : kind === 'mapping' ? data.listingMappings.find(m => m.listing === id) : data.settlementPayments.find(p => p.id === id);
    editorSession = { scroll: window.scrollY, trigger, top: trigger?.closest('tr')?.getBoundingClientRect().top, kind, id, initial: '' };
    $('editor-title').textContent = `${id ? t("Edit") : t("Add")} ${kind === 'payment' ? t("settlement payment") : kind === 'mapping' ? t("listing mapping") : t(kind)}`;
    $('editor-context').textContent = record ? kind === 'mapping' ? record.listing : kind === 'booking' ? `${record.guest} · ${record.unit}` : kind === 'expense' ? `${record.description} · ${record.unit}` : t("{0} to {1} · {2}", record.from, record.to, rm(record.amount)) : kind === 'unit' ? t("Create an active unit for new bookings and expenses.") : t("New entry · {0}", monthLabel(selected));
    if (kind.startsWith('stock-')) {
      $('editor-title').textContent = ({
        'stock-item': id ? t("Edit item") : t("Add inventory item"), 'stock-count': t("Count stock"),
        'stock-purchase': t("Record purchase"), 'stock-activity': t("Record stock activity"),
        'stock-import': t("Review past invoices")
      })[kind];
      $('editor-context').textContent = stockItem ? stockItemLabel(stockItem) : t("Shared inventory");
    }
    $('editor-body').innerHTML = kind.startsWith('stock-') ? stockEditor(kind, stockItem) : ({ booking: bookingEditor, expense: expenseEditor, payment: paymentEditor, unit: unitEditor, mapping: mappingEditor })[kind]();
    $('editor-body').querySelector('.form-panel > h2')?.remove();
    const form = $('editor-body').querySelector('form');
    if (kind === 'expense' && trigger?.dataset.bill) {
      form.elements.category.value = trigger.dataset.bill;
      form.elements.unit.value = trigger.dataset.unit;
    }
    const actions = form.querySelector('.form-actions');
    const submit = actions.querySelector('[type="submit"]');
    submit.setAttribute('form', form.id);
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = t("Cancel"); cancel.addEventListener('click', requestEditorClose);
    $('editor-actions').replaceChildren(cancel, submit);
    actions.remove();
    bindEditorForms();
    editorSession.initial = JSON.stringify([...new FormData(form)]);
    document.body.classList.add('editor-open');
    $('editor-dialog').showModal();
    $('editor-body').scrollTop = 0;
    form.querySelector('input,select,textarea')?.focus({ preventScroll: true });
  }
  function finishEditor() {
    if (!editorSession) return;
    const session = editorSession;
    $('editor-dialog').close(); document.body.classList.remove('editor-open');
    editorSession = null; editing = null; editorBusy = false;
    $('editor-body').replaceChildren(); $('editor-actions').replaceChildren();
    render();
    let trigger = session.trigger;
    if (trigger?.dataset.bill) trigger = document.querySelector(`[data-bill="${CSS.escape(trigger.dataset.bill)}"]`) || $('month-checklist');
    if (session.id) trigger = document.querySelector(`[${session.kind === 'payment' ? 'data-edit-payment' : session.kind === 'mapping' ? 'data-edit-mapping' : 'data-edit'}="${CSS.escape(session.id)}"]`);
    if (session.kind.startsWith('stock-') && session.id) {
      trigger = document.querySelector(`[data-stock-editor="${session.kind}"][data-stock-item="${CSS.escape(session.id)}"]`);
      trigger = trigger?.closest('.inventory-row-more')?.querySelector('summary') || trigger;
    }
    if (!trigger?.isConnected) trigger = document.querySelector(`[data-new="${session.kind}"], [data-stock-editor="${session.kind}"]`) ||
      (session.kind === 'stock-import' ? document.querySelector('[data-stock-section="purchases"]') : null) || $('workspace');
    trigger.focus({ preventScroll: true });
    window.scrollTo({ top: session.scroll, behavior: 'instant' });
    if (session.top !== undefined && trigger.closest('tr')) {
      window.scrollBy({ top: trigger.closest('tr').getBoundingClientRect().top - session.top, behavior: 'instant' });
    }
  }
  async function requestEditorClose() {
    if (editorBusy) return;
    if (editorDirty() && !await confirmChange(t("Discard your unsaved changes? Choose Cancel to keep editing."))) return;
    finishEditor();
  }
  const amount = (value, cls = '') => `<span class="${value < 0 ? 'negative' : cls}">${rm(value)}</span>`;
  function heading(title, sub, action = '') { return `<div class="page-heading"><div><h1>${title}</h1><p class="sub">${sub}</p></div>${action ? `<div class="heading-actions">${action}</div>` : ''}</div>`; }
  function empty(title, message, actions = '') { return `<div class="empty"><h2>${title}</h2><p>${message}</p><div class="empty-actions">${actions}</div></div>`; }
  function transfer(s, link = false) {
    const isMonth = viewMode === 'month';
    const direction = t("Net to {0}", s.remainingTo);
    const pending = isMonth && C.payoutIssues(data).filter(r => r.month === selected).length;
    const title = isMonth ? (s.remaining ? t("{0} pays {1}", s.remainingFrom, s.remainingTo) : pending ? t("Outstanding balance") : t("No transfer needed"))
      : t("Period net balance") + (s.remaining ? ' · ' + direction : '');
    const note = isMonth ? (pending ? t("Provisional balance · {0}", t("Review payouts ({0})",pending)) : t("Remaining after recorded settlement payments."))
      : t("Months can offset each other. Check each month before paying.");
    return `<div class="settlement-strip"><div><h2>${title}</h2><p>${note}</p></div>
      <div class="transfer-amount">${rm(s.remaining)}</div>
      ${link ? `<a href="#settlement">${t("View calculation")}</a>` : isMonth ? `<button type="button" class="primary" data-new="payment">${t("Record payment")}</button>` : ''}</div>`;
  }
  function activeRange() { return viewMode === 'custom' && customRange ? customRange : C.period(selected, viewMode === 'custom' ? 'month' : viewMode); }
  function periodLabel() { const r = activeRange(); return viewMode === 'month' ? monthLabel(selected) : t("{0} to {1}", dateLabel(r.start), dateLabel(r.end)); }
  function basisLabel() { return data.incomeBasis === 'checkout' ? t("check-out") : t("check-in"); }
  function overview(s) {
    let html = heading(t("Your income and earnings."), t("{0} · Payments received, expenses and what’s left.", escape(periodLabel())));
    html += `<dl class="overview-totals"><div class="metric"><dt>${t("Income received")}</dt><dd>${amount(s.income, 'income')}</dd><small>${t("{0} bookings · includes {1} in extras", s.bookings.length, rm(s.extras))}</small></div><div class="metric"><dt>${t("Expenses paid")}</dt><dd>${amount(s.spent, 'expense-color')}</dd><small>${t("{0} expense records", s.expenses.length)}</small></div><div class="metric"><dt>${t("Net profit / loss")}</dt><dd>${amount(s.profit)}</dd><small>${t("Income less all recorded expenses")}</small></div></dl>`;
    if (!s.bookings.length && !s.expenses.length && !s.settlementPayments.length) html += `<section class="panel">${empty(t("Start your monthly books"), t("Add bookings and expenses as you go. Your totals, settlement and Excel statement will update together."), `<button type="button" class="primary" data-new="booking">${t("Add a booking")}</button><button type="button" data-new="expense">${t("Add an expense")}</button>`)}</section>`;
    else html += transfer(s, true);
    const openPayouts = data.review?.payouts.length;
    if (openPayouts) html += `<p class="review-alert"><a href="#imports">${t("Review saved payouts ({0})", openPayouts)}</a> · ${t("All months")}</p>`;
    html += `<div class="split-grid overview-grid"><section class="panel"><div class="panel-title"><h2>${t("Income &amp; bills by unit")}</h2><small>${t("Shared costs kept separate")}</small></div><div class="table-wrap"><table><thead><tr><th scope="col">${t("Unit")}</th><th scope="col" class="num">${t("Bookings")}</th><th scope="col" class="num">${t("Income")}</th><th scope="col" class="num">${t("Unit bills")}</th><th scope="col" class="num">${t("After unit costs")}</th></tr></thead><tbody>${s.units.map(u => `<tr><td>${escape(u.unit)}</td><td class="num">${u.count}</td><td class="num">${rm(u.income)}</td><td class="num">${rm(u.expenses)}</td><td class="num">${amount(u.contribution)}</td></tr>`).join('')}</tbody></table></div><p class="note">${t("Shared costs: {0}. “After unit costs” deducts only bills tagged to that unit. Shared costs are deducted from overall profit.", rm(s.sharedExpenses))}</p></section><section class="panel"><h2>${t("Where the income came from")}</h2>${s.channels.map(c => `<div class="bar-row"><span>${escape(c.channel)}</span><div class="bar-track" aria-hidden="true"><i style="width:${s.income ? (c.income / s.income * 100).toFixed(2) : 0}%"></i></div><strong>${rm(c.income)}</strong></div>`).join('')}<p class="note">${t("Payments actually received. Platform fees are not deducted again.")}</p></section></div>`;
    const year = selected.slice(0, 4);
    const recordedMonths = new Set([...data.bookings.map(b => C.incomeDate(data, b).slice(0, 7)), ...data.expenses.map(e => e.date.slice(0, 7))]);
    html += `<section class="panel"><div class="panel-title"><h2>${t("The year at a glance")}</h2><small>${t("{0} · Recorded months only", year)}</small></div><div class="table-wrap"><table class="trend-table"><thead><tr><th scope="col">${t("Month")}</th><th scope="col" class="num">${t("Income")}</th><th scope="col" class="num">${t("Expenses")}</th><th scope="col" class="num">${t("Net profit / loss")}</th></tr></thead><tbody>${Array.from({ length: 12 }, (_, i) => {
      const key = `${year}-${String(i + 1).padStart(2, '0')}`, v = C.summary(data, key), present = recordedMonths.has(key);
      return `<tr class="${key === selected ? 'trend-current' : ''}"><td><button type="button" class="quiet" data-month="${key}">${new Date(`${key}-01T12:00Z`).toLocaleDateString(locale, { month: 'short' })}</button>${present ? '' : `<span class="minor">${t("No records")}</span>`}</td><td class="num">${present ? rm(v.income) : '—'}</td><td class="num">${present ? rm(v.spent) : '—'}</td><td class="num">${present ? amount(v.profit) : '—'}</td></tr>`;
    }).join('')}</tbody></table></div></section>`;
    return html;
  }
  function field(name, label, input, note = '', cls = '') { return `<div class="field ${cls}"><label for="${name}">${label}</label>${input}${note ? `<small>${note}</small>` : ''}</div>`; }
  function input(name, type, value = '', attrs = '') {
    attrs = attrs.replace(/placeholder="([^"]+)"/g, (_, label) => `placeholder="${escape(t(label))}"`);
    return `<input id="${name}" name="${name}" type="${type}" value="${escape(value)}" ${attrs}>`; }
  function bookingEditor() {
    const b = data.bookings.find(x => x.id === editing);
    const dateValue = selected === today.slice(0, 7) ? today : `${selected}-01`;
    let html = `<section class="form-panel"><h2>${b ? t("Edit booking") : t("Add a booking")}</h2><form id="booking-form"><div class="form-grid">`;
    html += field('unit', t("Unit"), input('unit', 'text', b?.unit || '', 'list="unit-options" maxlength="40" required placeholder="e.g. A-101"'));
    html += field('channel', t("Booking channel"), `<select id="channel" name="channel">${options(C.CHANNELS, b?.channel || 'Airbnb')}</select>`);
    html += field('guest', t("Guest name or booking reference"), input('guest', 'text', b?.guest || '', 'required maxlength="120" placeholder="Name or reference"'));
    html += field('checkin', t('Check-in'), input('checkin', 'date', b?.checkin || dateValue, 'min="2000-01-01" max="2100-12-30" required'));
    html += field('checkout', t('Check-out'), input('checkout', 'date', b?.checkout || nextDay(dateValue), 'min="2000-01-02" max="2100-12-31" required'));
    html += field('receivedBy', t("Payment received by"), `<select id="receivedBy" name="receivedBy">${options(C.PARTIES, b?.receivedBy || C.PARTIES[1])}</select>`);
    html += field('payment', t("Booking payment (RM)"), input('payment', 'number', b ? decimal(b.amount) : '', 'min="0" max="10000000" step="0.01" required placeholder="0.00"'), t("Amount received after platform fees. Exclude extras entered beside it."));
    html += field('extra', t("Extra charges (RM)"), input('extra', 'number', b ? decimal(b.extra) : '0.00', 'min="0" max="10000000" step="0.01" required'), t("Additional payment, received by the same partner."));
    html += field('extraNote', t("Extra-charge description"), input('extraNote', 'text', b?.extraNote || '', 'maxlength="200" placeholder="e.g. Late check-out"'), t("Required when extras are greater than zero."));
    html += field('settlementMonth', t("Income month (optional)"), input('settlementMonth', 'month', b?.settlementMonth || '', `min="${(b?.checkin || dateValue).slice(0, 7)}" max="${(b?.checkout || nextDay(dateValue)).slice(0, 7)}"`), t("Choose a month for this booking, e.g. September or October for a cross-month stay. Leave blank to follow the global date setting. Manual months use day 1 in custom-date reports."));
    html += `</div><datalist id="unit-options">${options(entryUnits(), '')}</datalist><p class="note" id="booking-month-note">${t("Settlement month: {0}. Full payment is counted once.", escape(monthLabel((b ? C.incomeDate(data, b) : dateValue).slice(0, 7))))}</p><p class="form-error" id="form-error" role="alert"></p><div class="form-actions"><button type="submit" class="primary">${b ? t("Save changes") : t("Save booking")}</button>${b ? `<button type="button" id="cancel-edit">${t("Cancel edit")}</button>` : ''}</div></form></section>`;
    return html;
  }
  function bookingPage(s) {
    let html = heading(t("Bookings"), t("Default income follows the {0} date. You can choose an income month for each booking.", basisLabel()), `<button type="button" class="primary" data-new="booking">${t("Add booking")}</button>`);
    html += `<section class="panel records-panel"><div class="ledger-top"><h2>${t("{0} bookings", escape(periodLabel()))} <span class="minor">${t("{0} records · {1} received", s.bookings.length, rm(s.income))}</span></h2><input class="search" type="search" id="record-search" aria-label="${t("Search bookings")}" placeholder="${t("Search unit, guest or platform")}"></div><div id="records-table">${bookingTable(s.bookings)}</div></section>`;
    return html;
  }
  function bookingTable(rows) {
    if (!rows.length) return empty(t("No bookings to show"), t("Add a booking, choose another month, or change your search."));
    return `<div class="table-wrap booking-scroll"><table class="booking-table" role="table" aria-label="${t("Bookings")}"><thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">${t("Guest / unit")}</th><th scope="col" role="columnheader">${t("Stay")}</th><th scope="col" role="columnheader">${t("Channel")}</th><th scope="col" role="columnheader">${t("Received by")}</th><th scope="col" role="columnheader" class="num">${t("Income")}</th><th scope="col" role="columnheader" class="num">${t("Actions")}</th></tr></thead><tbody role="rowgroup">${rows.map(b => `<tr role="row"><td role="cell" class="guest-cell"><strong>${escape(b.guest)}</strong><span class="minor unit-name">${t("Unit {0}", escape(b.unit))}</span></td><td role="cell" class="stay-cell"><div class="stay-dates">${timeLabel(b.checkin)}<span class="date-join">${t("to")}</span>${timeLabel(b.checkout)}</div><div class="stay-details"><span>${t(C.nights(b) === 1 ? '{0} night' : '{0} nights', C.nights(b))}</span><span>${t("Income: {0}{1}", escape(monthLabel(C.incomeDate(data,b).slice(0,7))), b.settlementMonth ? ' ' + t('(chosen)') : '')}</span></div></td><td role="cell" class="channel-cell"><span class="tag">${escape(t(b.channel))}</span></td><td role="cell" class="payer-cell"><span class="compact-label">${t("Received by")} </span>${escape(b.receivedBy)}</td><td role="cell" class="num amount-cell"><strong>${rm(b.amount+b.extra)}</strong>${b.extra ? `<span class="minor">${t("Incl. {0} extra", rm(b.extra))}</span><span class="minor extra-description">${escape(b.extraNote)}</span>` : ''}</td><td role="cell" class="actions-cell"><div class="row-actions"><button class="quiet" type="button" data-edit="${escape(b.id)}" aria-label="${t("Edit booking {0}", escape(b.guest))}">${t("Edit")}</button><button class="quiet danger" type="button" data-delete="${escape(b.id)}" aria-label="${t("Delete booking {0}", escape(b.guest))}">${t("Delete")}</button></div></td></tr>`).join('')}</tbody></table></div>`;
  }
  function expenseEditor() {
    const e = data.expenses.find(x => x.id === editing), dateValue = selected === today.slice(0, 7) ? today : `${selected}-01`;
    let html = `<section class="form-panel"><h2>${e ? t("Edit expense") : t("Add an expense")}</h2><form id="expense-form"><div class="form-grid">`;
    html += field('date', t("Expense date"), input('date', 'date', e?.date || dateValue, 'min="2000-01-01" max="2100-12-31" required'), t("The expense belongs to this date’s month."));
    const availableUnits = [...new Set(['Shared', ...entryUnits(), ...(e ? [e.unit] : [])])];
    html += field('unit', t("Charge to unit"), `<select id="unit" name="unit" required><option value="">${t("Select unit or Shared")}</option>${options(availableUnits,e?.unit || '')}</select>`, t("Tag rent, electricity, Wi-Fi or water to the unit it belongs to. Choose Shared only when the cost covers several units."));
    html += field('category', t("Category"), input('category', 'text', e?.category || '', 'list="category-options" required maxlength="60" placeholder="e.g. Rent"'));
    html += field('description', t("Description"), input('description', 'text', e?.description || '', 'required maxlength="200" placeholder="What was paid for?"'));
    html += field('cost', t("Amount paid (RM)"), input('cost', 'number', e ? decimal(e.amount) : '', 'min="0" max="10000000" step="0.01" required placeholder="0.00"'), t("Enter a positive amount; it is deducted automatically."));
    html += field('paidBy', t("Paid by"), `<select id="paidBy" name="paidBy">${options(C.PARTIES, e?.paidBy || C.PARTIES[0])}</select>`);
    html += `</div><datalist id="unit-options">${options(['Shared', ...entryUnits()], '')}</datalist><datalist id="category-options">${options(['Rent', 'Water', 'Electricity', 'Wi-Fi', 'Indah Water', 'Parking', 'Cleaning', 'Supplies', 'Repairs', 'Other'], '')}</datalist><p class="form-error" id="form-error" role="alert"></p><div class="form-actions"><button type="submit" class="primary">${e ? t("Save changes") : t("Save expense")}</button>${e ? `<button type="button" id="cancel-edit">${t("Cancel edit")}</button>` : ''}</div></form></section>`;
    return html;
  }
  function expensePage(s) {
    let html = heading(t("Expenses"), t("Keep track of the cost and the partner who paid it."), `<button type="button" class="primary" data-new="expense">${t("Add expense")}</button>`);
    html += `<section class="panel records-panel"><div class="ledger-top"><h2>${t("{0} expenses", escape(periodLabel()))} <span class="minor" id="expense-list-total">${t("{0} records · {1} paid", s.expenses.length, rm(s.spent))}</span></h2><div class="list-controls"><label for="expense-unit-filter">${t("Unit")}</label><select id="expense-unit-filter"><option value="">${t("All units")}</option>${options(['Shared',...units()],expenseUnitFilter)}</select><input class="search" type="search" id="record-search" aria-label="${t("Search expenses")}" placeholder="${t("Search expense or unit")}"></div></div><div id="records-table">${groupedExpenses(s.expenses)}</div></section>`;
    return html;
  }
  function groupedExpenses(rows) { return C.PARTIES.map(p => `<section class="payer-section"><h2>${p} <span class="minor">${t("{0} paid", rm(rows.filter(e => e.paidBy === p).reduce((n,e) => n + e.amount, 0)))}</span></h2>${expenseTable(rows.filter(e => e.paidBy === p))}</section>`).join(''); }
  function expenseTable(rows) {
    if (!rows.length) return empty(t("No expenses to show"), t("Add an expense above, choose another month, or change your search."));
    return `<div class="table-wrap" tabindex="0" role="region" aria-label="${t("Expense details")}"><table class="expense-table"><thead><tr><th scope="col">${t("Expense")}</th><th scope="col">${t("Unit")}</th><th scope="col">${t("Date")}</th><th scope="col" class="num">${t("Amount")}</th><th scope="col" class="num">${t("Actions")}</th></tr></thead><tbody>${rows.map(e => `<tr><td>${escape(e.description)}<span class="minor">${escape(t(e.category))}</span></td><td><span class="tag">${escape(e.unit === 'Shared' ? t(e.unit) : e.unit)}</span></td><td class="date-cell">${timeLabel(e.date)}</td><td class="num">${rm(e.amount)}</td><td><div class="row-actions"><button type="button" class="quiet" data-edit="${escape(e.id)}" aria-label="${t("Edit expense {0}", escape(e.description))}">${t("Edit")}</button><button type="button" class="quiet danger" data-delete="${escape(e.id)}" aria-label="${t("Delete expense {0}", escape(e.description))}">${t("Delete")}</button></div></td></tr>`).join('')}</tbody></table></div>`;
  }
  function reuseExpenses() {
    const months = [...new Set(data.expenses.map(e => e.date.slice(0, 7)).filter(m => m < selected))].sort().reverse();
    if (!months.length) return `<section class="panel"><h2>${t("Reuse expenses next month")}</h2><p class="note">${t("Once you have an earlier month of expenses, select the costs to carry forward here. Amounts can change each month. Add repairs and unexpected costs in the form below.")}</p></section>`;
    if (!months.includes(reuseSource)) reuseSource = months[0];
    const rows = data.expenses.filter(e => e.date.startsWith(reuseSource) && e.paidBy === reusePayer);
    return `<section class="panel"><h2>${t("Reuse previous expenses")}</h2><p class="note">${t("Add selected costs to {0}. Review each amount first; earlier records stay unchanged. Repair and unexpected costs are included only when you select them.", escape(monthLabel(selected)))}</p><label for="reuse-source">${t("Copy from")} </label><select id="reuse-source">${months.map(m => `<option value="${m}" ${m === reuseSource ? 'selected' : ''}>${escape(monthLabel(m))}</option>`).join('')}</select><label for="reuse-payer">${t("Paid by")} </label><select id="reuse-payer">${options(C.PARTIES, reusePayer)}</select><form id="reuse-form"><div class="table-wrap"><table><thead><tr><th>${t("Select")}</th><th>${t("Expense / unit / paid by")}</th><th class="num">${t("New amount (RM)")}</th></tr></thead><tbody>${rows.map(e => {
      const unitInactive = (data.inactiveUnits || []).includes(e.unit);
      const copied = unitInactive || data.expenses.some(r => r.date.startsWith(selected) && (r.copiedFrom || r.id) === (e.copiedFrom || e.id));
      return `<tr><td><input type="checkbox" name="reuse" value="${escape(e.id)}" aria-label="${t("Copy {0}", escape(e.description))}" ${copied ? 'disabled' : ''}></td><td>${escape(e.description)}<span class="minor">${escape(e.unit === 'Shared' ? t(e.unit) : e.unit)} · ${escape(e.paidBy)}${unitInactive ? t("· Inactive unit: reactivate first") : copied ? t("· Already copied") : ''}</span></td><td class="num"><input aria-label="${t("New amount for {0}", escape(e.description))}" name="cost-${escape(e.id)}" type="number" min="0" max="10000000" step="0.01" value="${decimal(e.amount)}" ${copied ? 'disabled' : ''}></td></tr>`;
    }).join('')}</tbody></table></div><p class="note">${t("Expense day is carried forward, clamped to the last day of the target month when needed. You can edit the date after copying.")}</p><button type="submit" class="primary">${t("Add selected expenses")}</button><p id="reuse-error" class="form-error" role="alert"></p></form></section>`;
  }
  function unitEditor() { return `<section class="form-panel"><form id="unit-form"><div class="field"><label for="new-unit">${t("Unit name or number")}</label><input id="new-unit" name="unit" maxlength="40" required placeholder="${t('e.g. 18-08')}"></div><div class="form-actions"><button type="submit" class="primary">${t("Add unit")}</button></div><p class="form-error" id="unit-error" role="alert"></p></form></section>`; }
  function unitsPage() {
    const inactive = data.inactiveUnits || [];
    const sections = `<div class="unit-sections" role="group" aria-label="${t("Unit settings")}"><button type="button" data-unit-section="units" aria-pressed="${unitSection === 'units'}">${t("Units")}</button><button type="button" data-unit-section="listings" aria-pressed="${unitSection === 'listings'}">${t("Airbnb listing mappings")}</button><button type="button" data-unit-section="booking" aria-pressed="${unitSection === 'booking'}">${t("Booking.com unit names")}</button></div>`;
    if (unitSection === 'listings') return heading(t("Airbnb listing mappings"),t("Connect listing names to physical units. Changes apply to future imports; saved bookings stay unchanged."),`<button type="button" class="primary" data-new="mapping">${t("Add listing")}</button>`) + sections + listingSettings();
    if (unitSection === 'booking') return heading(t("Booking.com unit names"), t("Names containing the full unit code match automatically when you include the reservation report.")) + sections + bookingNamingSettings();
    const shown = units().filter(name => unitFilter === 'all' || inactive.includes(name) === (unitFilter === 'inactive'));
    return heading(t("Units"), t("Deactivate a unit when it leaves the business. All past bookings, expenses and reports stay intact."), `<button type="button" class="primary" data-new="unit">${t("Add unit")}</button>`) + sections + `<section class="panel"><div class="unit-tabs" role="group" aria-label="${t("Filter units")}">${['active','inactive','all'].map(value => `<button type="button" data-unit-filter="${value}" aria-pressed="${unitFilter === value}">${value === 'all' ? t("All units") : value === 'active' ? t("Active") : t("Inactive")} (${units().filter(name => value === 'all' || inactive.includes(name) === (value === 'inactive')).length})</button>`).join('')}</div><div class="table-wrap" tabindex="0" role="region" aria-label="${t("Unit details")}"><table class="units-table"><thead><tr><th>${t("Unit")}</th><th>${t("Status")}</th><th>${t("History")}</th><th class="num">${t("Actions")}</th></tr></thead><tbody>${shown.map(name => {
      const usage = C.unitUsage(data,name), isInactive = inactive.includes(name), used = usage.bookings + usage.expenses;
      return `<tr><td>${escape(name)}</td><td><span class="tag">${isInactive ? t("Inactive") : t("Active")}</span></td><td>${t("{0} bookings · {1} expenses", usage.bookings, usage.expenses)}</td><td><div class="row-actions"><button type="button" class="quiet" data-unit-toggle="${escape(name)}">${isInactive ? t("Reactivate") : t("Deactivate")}</button>${!used ? `<button type="button" class="quiet danger" data-unit-delete="${escape(name)}">${t("Delete")}</button>` : `<span class="minor">${t("History retained")}</span>`}</div></td></tr>`;
    }).join('') || `<tr><td colspan="4">${t("No units in this view.")}</td></tr>`}</tbody></table></div><p class="note">${t("Delete is available only for units with no bookings or expenses. Inactive units can be reactivated whenever needed.")}</p></section>`;
  }
  function listingSettings() {
    return `<section class="panel"><div class="table-wrap" tabindex="0" role="region" aria-label="${t("Listing mapping details")}"><table class="mapping-table"><thead><tr><th>${t("Airbnb listing name starts with")}</th><th>${t("Physical unit")}</th><th class="num">${t("Actions")}</th></tr></thead><tbody>${data.listingMappings.map(m => `<tr><td>${escape(m.listing)}</td><td>${m.unit ? `${escape(m.unit)}${data.inactiveUnits.includes(m.unit) ? `<span class="minor">${t("Inactive — reactivate before new bookings")}</span>` : ''}` : `<span class="minor">${t("Choose during import")}</span>`}</td><td><div class="row-actions"><button type="button" class="quiet" data-edit-mapping="${escape(m.listing)}">${t("Edit mapping")}</button><button type="button" class="quiet danger" data-delete-mapping="${escape(m.listing)}">${t("Delete mapping")}</button></div></td></tr>`).join('') || `<tr><td colspan="3">${t("No saved mappings. Add one or choose a unit while importing.")}</td></tr>`}</tbody></table></div><p class="note">${t("Matches ignore capitalization, extra spaces and common Pavilion spelling variants. A longer matching name takes priority. Leave backup listings unassigned when their actual unit changes between stays. Exact existing guest-and-date matches can still supply the previously confirmed unit.")}</p></section>`;
  }
  function bookingNamingSettings() {
    return `<section class="panel"><div class="table-wrap" tabindex="0" role="region" aria-label="${t("Booking.com unit name mappings")}"><table class="mapping-table"><thead><tr><th>${t("Physical unit")}</th><th>${t("Booking.com name")}</th><th>${t("Earlier name also accepted")}</th></tr></thead><tbody>${data.units.map(unit => {
      const names = SettlementCSV.bookingNames(unit);
      return `<tr><td>${escape(unit)}${data.inactiveUnits.includes(unit) ? `<span class="minor">${t("Inactive")}</span>` : ''}</td><td>${escape(names.current)}</td><td>${escape(names.previous || '—')}</td></tr>`;
    }).join('')}</tbody></table></div><p class="note">${t("The full unit code is what matters; a number before it is optional. For a new unit, add it under Units and include that exact code in the Booking.com name. Unknown or backup names need the actual unit selected during import. An existing booking keeps its saved unit when the report differs.")}</p></section>`;
  }
  function mappingEditor() {
    const record = data.listingMappings.find(m => m.listing === editing);
    return `<section class="form-panel"><form id="mapping-form"><div class="form-grid">${field('listing-name',t("Airbnb listing name or prefix"),input('listing-name','text',record?.listing || '','required maxlength="160" placeholder="e.g. 2 Sample House"'))}${field('listing-unit',t("Physical unit"),`<select id="listing-unit" name="listing-unit"><option value="">${t("Choose during import")}</option>${units().map(u => `<option value="${escape(u)}" ${record?.unit === u ? 'selected' : ''}>${escape(u)}${data.inactiveUnits.includes(u) ? ' (inactive)' : ''}</option>`).join('')}</select>`,t("Use “Choose during import” for backup listings with changing physical units."))}</div><p class="form-error" id="mapping-error" role="alert"></p><div class="form-actions"><button type="submit" class="primary">${t("Save mapping")}</button></div></form></section>`;
  }
  function stayDetails(row) {
    return `<strong>${escape(row.saved?.guest || row.guest || row.sourceKey)}</strong>
      <span class="minor">${escape(row.sourceKey)} · ${t("{0} to {1}", timeLabel(row.checkin), timeLabel(row.checkout))}</span>`;
  }
  function payoutComparison(saved, reported) {
    return `<dl class="payout-amounts">
      <div><dt>${t("Saved net")}</dt><dd>${rm(saved)}</dd></div>
      <div><dt>${t("Reported net")}</dt><dd>${rm(reported)}</dd></div>
      <div><dt>${t("Difference")}</dt><dd>${reported > saved ? '+' : ''}${rm(reported - saved)}</dd></div>
    </dl>`;
  }
  function payoutReview() {
    const issues = C.payoutIssues(data).sort((a,b) => b.month.localeCompare(a.month) || a.checkin.localeCompare(b.checkin));
    if (!issues.length) return '';
    return `<section class="panel payout-review">
      <div class="panel-title"><h2 id="payout-review-title" tabindex="-1">${t("Saved payout review ({0})", issues.length)}</h2><small>${t("All months")}</small></div>
      <p class="note">${t("Upload a later Booking.com payout CSV to match a missing Net by booking number. A changed net affects income only when you accept it.")}</p>
      ${issues.map(row => {
        const unit = row.saved?.unit || SettlementCSV.bookingUnit(row.listing, data.units) || row.listing;
        return `<article class="payout-row">
          <div><span class="review-status">${row.saved ? t("Changed payout") : t("Missing payout")}</span>
            <span class="review-month">${escape(monthLabel(row.month))}${unit ? ' · ' + escape(unit) : ''}</span>
            <div>${stayDetails(row)}</div></div>
          ${row.saved ? payoutComparison(row.saved.amount, row.amount) : ''}
          <div class="review-actions" data-reference="${escape(row.sourceKey)}">
            ${row.saved ? `<button type="button" data-payout="accept">${t("Use reported net")}</button>
              <button type="button" class="quiet" data-payout="keep">${t("Keep saved net")}</button>` :
              `<button type="button" data-payout="dismiss">${t("Dismiss reminder")}</button>`}
          </div></article>`;
      }).join('')}</section>`;
  }
  function importCandidate(row, i) {
    const matches = data.bookings.filter(b => b.channel === row.channel && b.checkin === row.checkin && b.checkout === row.checkout);
    return `<tr>
      <td><label class="select-payout"><input type="checkbox" name="rows" value="${i}" aria-label="${t("Import row {0}", i + 1)}" ${!row.matchId && row.unit ? 'checked' : ''}><span class="compact-label">${t("Select")}</span></label></td>
      <td>${stayDetails(row)}<span class="minor">${escape(row.listing || t("Booking.com report"))}<br>${escape(t(row.warning))}</span></td>
      <td><label><span class="compact-label">${t("Unit")}</span><input name="unit-${i}" list="import-units" maxlength="40" value="${escape(row.unit)}" aria-label="${t("Unit for row {0}", i + 1)}"></label></td>
      <td><label><span class="compact-label">${t("Match existing")}</span><select name="match-${i}" data-import-match="${i}" aria-label="${t("Existing match for row {0}", i + 1)}"><option value="">${t("Create new booking")}</option>${matches.map(b => `<option value="${escape(b.id)}" ${b.id === row.matchId ? 'selected' : ''}>${escape(b.guest)} · ${escape(b.unit)} · ${rm(b.amount)}</option>`).join('')}</select></label></td>
      <td class="num">${rm(row.amount)}</td></tr>`;
  }
  function importPage() {
    let html = heading(t("Import Airbnb & Booking.com"), t("Review reports before saving. Existing extras, saved units and income-month choices are preserved.")) + `<section class="panel upload-panel">
      <label class="field" for="csv-files">${t("Choose payout CSVs and the Booking.com reservation XLS together")}<input id="csv-files" type="file" accept=".csv,.xls,text/csv,application/vnd.ms-excel" multiple aria-describedby="import-help import-upload-status"></label>
      <p class="note" id="import-help">${t("Only Airbnb reservation Amount and Booking.com payout Net become income. Reservation XLS prices are never used. Payout totals and ineligible rows are excluded. An XLS is read in memory by this app’s server; it is not stored. CSVs are read in your browser.")}</p>
      <details><summary>${t("Report formats and unit names")}</summary><p class="note">${t("Booking.com: include the reservation export for unit names and the payout CSV for Net. Booking numbers link the two reports. Include a later payout CSV when an earlier stay was paid the next month. Airbnb CSVs and payout-only imports still work. Choose up to 6 files, each under 10 MB, 20 MB combined.")}</p>
      <p class="note">${t("Booking.com reservation statements can be uploaded for matching. Add the payout CSV with Net to import Booking.com income.")}</p><p><a href="#booking-units">${t("Booking.com unit names")}</a> · <a href="#unit-mappings">${t("Airbnb listing mappings")}</a></p></details>
      <p id="import-upload-status" role="status" class="note"></p></section>`;
    if (!importPreview) return html + payoutReview();
    const { candidates, pending, errors, sources, skipped } = importPreview;
    const changed = candidates.filter(r => r.changed);
    const unchanged = candidates.filter(r => r.alreadyImported && !r.changed);
    const selectable = candidates.length - unchanged.length - changed.length;
    const reviewCount = pending.length + changed.length;
    html += `<section class="panel import-preview">
      <div class="panel-title"><h2 id="import-review-title" tabindex="-1">${t("Review before saving")}</h2>
      <button type="button" class="quiet" id="cancel-preview">${t("Close preview")}</button></div>
      <p class="minor">${sources.map(escape).join(' · ')}</p>
      <p>${t("Selectable {0} · Missing {1} · Changed {2}", selectable, pending.length, changed.length)}</p>
      <p class="note">${t("{0} unchanged payouts and {1} other rows skipped.", unchanged.length, skipped)}</p>
      ${errors.length ? `<div class="form-error" role="alert">${errors.map(error => escape(t(error))).join('<br>')}</div><p class="note">${t("Resolve these report issues before importing. Your saved books are unchanged.")}</p>` : ''}
      <form id="csv-confirm">
      ${selectable ? `<label class="field import-recipient" for="import-received">${t("New payments received by")}<select id="import-received" name="receivedBy">${options(C.PARTIES, C.PARTIES[1])}</select></label>
      <datalist id="import-units">${options(entryUnits(), '')}</datalist>
      <div class="table-wrap"><table class="import-table"><thead><tr><th>${t("Select")}</th><th>${t("Booking / stay")}</th><th>${t("Unit")}</th><th>${t("Match existing")}</th><th class="num">${t("Net (RM)")}</th></tr></thead>
      <tbody>${candidates.map((r,i) => r.alreadyImported ? '' : importCandidate(r,i)).join('')}</tbody></table></div>` : ''}
      ${reviewCount ? `<h3>${t("Save for review ({0})", reviewCount)}</h3>
        <p class="note">${t("These reminders stay in Import reports after saving. They do not change income.")}</p>
        ${changed.map(row => `<div class="payout-row"><div><span class="review-status">${t("Changed payout")}</span><div>${stayDetails(row)}</div></div>${payoutComparison(row.savedAmount, row.amount)}</div>`).join('')}
        ${pending.map(row => `<div class="payout-row"><div><span class="review-status">${t("Missing payout")}</span> ${escape(row.unit || row.listing || '')}<div>${stayDetails(row)}</div></div></div>`).join('')}` : ''}
      <p class="form-error" id="import-error" role="alert"></p>
      ${reviewCount || selectable ? `<div class="form-actions"><button type="submit" class="primary" ${errors.length ? 'disabled' : ''}>${reviewCount ? t("Save selection and reminders") : t("Import selected reservations")}</button></div>` : ''}
      </form></section>`;
    if (data.review?.payouts.length) html += `<button type="button" id="show-saved-reviews">${t("Close preview and view saved reminders ({0})", data.review.payouts.length)}</button>`;
    return html;
  }
  function monthChecklist(s) {
    const { checks, bills, done } = C.monthReview(data, selected, s);
    return `<section class="panel month-checklist" id="month-checklist" tabindex="-1">
      <div class="panel-title"><h2>${t("Month-end checklist")}</h2><strong>${t("{0} of {1} complete", done, checks.length + bills.length)}</strong></div>
      <p class="note">${t("Compare each net total with your reports and check any extras. Tick each row after reviewing it, including zero amounts.")}</p>
      ${checks.map(row => {
        const extras = row.item === 'Extras';
        return `<div class="check-row">
          <div><strong>${t(row.item)}</strong><span class="minor">${extras ? t("Bookings with extras · {0}", row.count) : t("Bookings · {0}", row.count)}</span></div>
          <strong class="check-amount">${rm(row.amount)}</strong>
          <div class="check-action">${row.pending ? `<a href="#imports" class="review-status">${t("Review payouts ({0})", row.pending)}</a>`
            : `<label><input type="checkbox" data-check="${row.item}" aria-label="${t("Reviewed · {0}", t(row.item))}" ${row.done ? 'checked' : ''}>${t("Reviewed")}</label>`}</div>
        </div>`;
      }).join('')}
      <div class="check-links"><a href="#imports">${t("Import reports")}</a><a href="#bookings">${t("View bookings")}</a></div>
      <h3>${t("Recurring bills")}</h3>
      <p class="note">${t("Checks use active units. A shared Wi-Fi bill covers them all.")}</p>
      ${bills.map(bill => `<div class="check-row">
        <div><strong>${t(bill.item)}</strong>
          <span class="minor">${bill.done ? (bill.expected[0] === 'Shared' ? t("Shared") : t("{0} units covered",bill.expected.length)) :
            t("Missing for {0}", bill.missing.map(unit => `<span class="bill-unit">${escape(unit === 'Shared' ? t("Shared") : unit)}</span>`).join(', '))}</span></div>
        <strong class="check-amount">${rm(bill.amount)}</strong>
        <div class="check-action">${bill.done ? `<span class="review-status done">${t("Recorded")}</span>` :
          `<button type="button" data-new="expense" data-bill="${bill.item}" data-unit="${escape(bill.missing[0])}" aria-label="${t("Add {0} for {1}", t(bill.item), escape(t(bill.missing[0])))}">${t("Add bill")}</button>`}</div>
        </div>`).join('')}
      <div class="check-links"><a href="#reuse">${t("Copy previous expenses")}</a><a href="#expenses">${t("Expenses")}</a></div>
    </section>`;
  }
  function historyAmount(label, value) {
    const direction = t("From {0} to {1}", ...(value > 0 ? [C.PARTIES[1], C.PARTIES[0]] : C.PARTIES));
    return `<td class="num"><span class="compact-label">${label}</span><div>${rm(Math.abs(value))}${value ? `<span class="minor">${direction}</span>` : ''}</div></td>`;
  }
  function historyPanel(rows) {
    const open = rows.filter(row => row.balance !== 0).length;
    return `<section class="panel history-panel"><div class="panel-title">
      <h2>${t("Monthly balances")}</h2><strong>${t("Months with a balance · {0}", open)}</strong></div>
      <p class="note">${t("Open a month to review bills or record transfers. Payments follow the settlement month, even when paid later.")}</p>
      ${rows.length ? `<div class="table-wrap"><table class="history-table"><thead><tr>
        <th scope="col">${t("Month")}</th><th class="num" scope="col">${t("Original settlement")}</th>
        <th class="num" scope="col">${t("Net transfers")}</th><th class="num" scope="col">${t("Outstanding balance")}</th></tr></thead>
        <tbody>${rows.map(row => `<tr><th scope="row">
          <button type="button" data-month="${row.month}" class="quiet">${escape(monthLabel(row.month))}</button>
          <div><span class="review-status ${!row.balance && !row.pending ? 'done' : ''}">${row.pending && !row.balance ? t("Review payouts ({0})", row.pending) : t(row.status)}</span></div>
          ${row.pending && row.balance ? `<span class="minor">${t("Review payouts ({0})", row.pending)}</span>` : ''}
        </th>${historyAmount(t("Original settlement"), row.due)}${historyAmount(t("Net transfers"), row.paid)}${historyAmount(t("Outstanding balance"), row.balance)}</tr>`).join('')}</tbody>
      </table></div>` : `<p>${t("No records")}</p>`}</section>`;
  }
  function historyPage() {
    return heading(t("Settlement history"), t("All recorded months, newest first."), `<a href="#settlement">${t("Partner settlement")}</a>`) + historyPanel(C.monthlyHistory(data));
  }
  function paymentEditor() {
    const record = data.settlementPayments.find(p => p.id === editing);
    const month = C.summary(data, record?.month || selected);
    const from = record?.from || (month.remaining ? month.remainingFrom : C.PARTIES[1]);
    return `<section class="form-panel"><form id="payment-form"><div class="form-grid">${field('paymentMonth',t("Settlement month"),input('paymentMonth','month',record?.month || selected,'required min="2000-01" max="2100-12"'))}${field('paymentDate',t("Bank payment date"),input('paymentDate','date',record?.date || today,'required min="2000-01-01" max="2100-12-31"'))}${field('paymentAmount',t("Amount transferred (RM)"),input('paymentAmount','number',record ? decimal(record.amount) : '','required min="0.01" max="10000000" step="0.01"'))}${field('paymentFrom',t("From"),`<select name="paymentFrom" id="paymentFrom">${options(C.PARTIES,from)}</select>`)}${field('paymentTo',t("To"),`<select name="paymentTo" id="paymentTo">${options(C.PARTIES,from === C.PARTIES[1] ? C.PARTIES[0] : C.PARTIES[1])}</select>`)}${field('paymentRef',t("Bank reference / note"),input('paymentRef','text',record?.reference || '','maxlength="200"'))}</div><p class="form-error" id="payment-error" role="alert"></p><div class="form-actions"><button type="submit" class="primary">${record ? t("Save payment") : t("Record bank payment")}</button></div></form></section>`;
  }
  function paymentPanel(s) {
    const monthly = viewMode === 'month';
    return `<section class="panel payments-panel">
      <div class="panel-title"><h2>${t("Settlement payments")}</h2></div>
      <dl class="summary-list">
        <dt>${t("Original settlement")}</dt><dd>${s.transfer ? t("{0} · {1} to {2}", rm(s.transfer), s.from, s.to) : rm(0)}</dd>
        <dt>${t("Recorded net payments to {0}", C.PARTIES[0])}</dt><dd>${rm(s.paidToFirst)}</dd>
        <dt class="total">${t(monthly ? "Outstanding balance" : "Period net balance")}</dt>
        <dd class="total">${s.remaining ? t("{0} · {1} to {2}", rm(s.remaining), s.remainingFrom, s.remainingTo) : rm(0)}</dd>
      </dl>
      <p class="note">${t("Add each actual bank transaction separately. Settlement month ties it to the month being settled, even when the payment date is later. It does not change income or expenses.")}</p>
      <div class="table-wrap" tabindex="0" role="region" aria-label="${t("Settlement payment details")}"><table class="payments-table"><thead><tr><th>${t("Paid on / settlement month")}</th><th>${t("Direction / reference")}</th><th class="num">${t("Paid (RM)")}</th><th>${t("Action")}</th></tr></thead><tbody>${s.settlementPayments.map(p => `<tr><td class="date-cell">${timeLabel(p.date)}<span class="minor">${escape(monthLabel(p.month))}</span></td><td>${t("{0} paid {1}", p.from, p.to)}<span class="minor">${escape(p.reference)}</span></td><td class="num">${rm(p.amount)}</td><td><button type="button" class="quiet" data-edit-payment="${escape(p.id)}">${t("Edit payment")}</button><button type="button" class="quiet danger" data-delete-payment="${escape(p.id)}">${t("Delete payment")}</button></td></tr>`).join('') || `<tr><td colspan="4">${t("No settlement payments recorded for this period.")}</td></tr>`}</tbody></table></div></section>`;
  }
  function settlement(s) {
    const range = activeRange();
    const review = viewMode === 'month' ? monthChecklist(s) :
      `<p class="note">${t("Each row covers a full month. The period total can differ because of partial dates or rounding.")}</p>` +
      historyPanel(C.monthlyHistory(data).filter(r => r.month >= range.start.slice(0, 7) && r.month <= range.end.slice(0, 7)));
    return heading(t("Partner settlement"), t("{0} · {1} 70% / {2} 30%", escape(periodLabel()), ...C.PARTIES),
      `<a href="#history">${t("Settlement history")}</a>`) + transfer(s) + review + paymentPanel(s) + `<div class="split-grid"><section class="panel"><h2>${t("What the month earned")}</h2><dl class="summary-list"><dt>${t("Booking payments received")}</dt><dd>${rm(s.payments)}</dd><dt>${t("Extra charges received")}</dt><dd>${rm(s.extras)}</dd><dt>${t("Total income")}</dt><dd>${rm(s.income)}</dd><dt>${t("Less expenses")}</dt><dd>${rm(s.spent)}</dd><dt class="total">${t("Net profit / loss")}</dt><dd class="total">${amount(s.profit)}</dd></dl></section><section class="panel"><h2>${t("How the split works")}</h2><p class="note">${t("Profit is income minus expenses. Each partner is reimbursed for expenses they paid and keeps their share of the remaining profit.")}</p><p class="note">${t("The transfer balances what each partner currently holds against what they should keep. A negative profit is shared as a loss.")}</p><p class="note">${t("Rounding: {0}’s 70% share is rounded to the nearest sen. {1} receives the remainder, so the shares always add up exactly.", ...C.PARTIES)}</p></section></div><section class="panel"><h2>${t("Follow the money")}</h2><div class="table-wrap"><table><thead><tr><th scope="col">${t("Partner")}</th><th scope="col" class="num">${t("Income received")}</th><th scope="col" class="num">${t("Expenses paid")}</th><th scope="col" class="num">${t("Cash held")}</th><th scope="col" class="num">${t("Profit share")}</th><th scope="col" class="num">${t("To receive / (pay)")}</th></tr></thead><tbody>${s.partners.map(p => `<tr><td>${p.name}<span class="minor">${p.name === C.PARTIES[0] ? '70%' : '30%'}</span></td><td class="num">${rm(p.received)}</td><td class="num">${rm(p.paid)}</td><td class="num">${amount(p.held)}</td><td class="num">${amount(p.share)}</td><td class="num">${amount(p.due)}</td></tr>`).join('')}</tbody></table></div><p class="note">${t("Cash held = income received − expenses paid. To receive / (pay) = profit share − cash held. The original calculated settlement is shown here. Recorded payments are deducted in the outstanding balance. Payments are allocated to their settlement month, even if paid later; custom ranges use day 1 of that month. No bank transfer is initiated by this app.")}</p></section>`;
  }
  function backups() {
    const storageHelp = BooksStore.info?.shared
      ? t("This shared database is on your NAS. No launcher is needed on your computer. For a full backup, stop only the HomeStay container and copy homestay/data to another drive. To restore a SQLite snapshot, stop that container, preserve the current data folder, copy the snapshot to data/homestay.sqlite3, then start it again. Login settings are in data/access.json; JSON book backups do not include the password.")
      : t("Use Start-Windows.bat on Windows or Start-Mac.command on Mac. Keep the launcher window running. To move the database, stop the launcher first and copy the data folder. To restore a SQLite snapshot, stop the app, keep a copy of the current data folder, then copy the chosen snapshot to local-data/homestay.sqlite3.");
    return heading(t('Storage, backups & help'), t("Records are stored on disk, independently of your browser.")) + `<section class="panel"><h2>${t("Local SQLite database")}</h2><p class="note">${t("Database:")} <strong>${escape(BooksStore.info?.database || t("Start the local launcher to connect."))}</strong></p><p class="note">${t("Automatic backups:")} <strong>${escape(BooksStore.info?.backups || 'local-data/backups')}</strong>${t(". A snapshot is saved before every change; the latest 30 are retained. Copy the data folder to another drive regularly.")}</p><p class="note">${storageHelp}</p><div class="backup-controls"><button type="button" class="primary" id="backup-page-button">${t("Download JSON backup")}</button><label class="field" for="restore-file">${t("Restore a JSON backup")}<input id="restore-file" type="file" accept=".json,application/json" ${demo ? 'disabled' : ''}></label></div><p class="note">${t("Restore replaces all months and settlement payments. Automatic disk snapshots and a safety JSON copy protect the existing records. For old browser versions, open that version, Download backup, then restore the JSON here. Browser data is not automatically transferred.")}</p><h2>${t("Report imports")}</h2><p class="note">${t("Under Import reports, save unpaid stays for later matching. Only a payout can add income. Review changes to saved amounts separately. Book backups include these reviews and your monthly checks.")}</p></section>`;
  }
  const stockName = item => t(item.name);
  const stockNote = item => t(item.note);
  const stockItemLabel = item => item.size ? `${stockName(item)} · ${item.size}` : stockName(item);
  const stockPurchase = row => row.kind === 'purchase' || row.kind === 'history';
  const stockButton = (label, kind, item = null, cls = '') =>
    `<button type="button" class="${cls}" data-stock-editor="${kind}"${item ? ` data-stock-item="${escape(item.id)}" aria-label="${escape(`${label}: ${stockItemLabel(item)}`)}"` : ''}>${label}</button>`;

  function inventoryPage() {
    const inventory = data.inventory;
    const hasItems = Boolean(inventory?.items.length);
    const action = stockButton(t("Add item"), 'stock-item', null, hasItems ? '' : 'primary') +
      (hasItems ? stockButton(t("Record purchase"), 'stock-purchase', null, 'primary') : '');
    const header = heading(t("Inventory"), t("Shared linen stock for your units."), action);
    if (!hasItems) return header + `<section class="panel inventory-start">
      <h2>${t("Set your opening stock")}</h2>
      <p>${openingSummary()}</p>
      <button type="button" class="primary" data-stock-start>${t("Use my opening count")}</button>
    </section>`;

    const levels = C.stockLevels(inventory);
    const count = [...levels.values()].reduce((total, level) => total + level.available, 0);
    const sections = [['stock', t("Stock")], ['purchases', t("Purchases")], ['reconcile', t("Reconcile")], ['activity', t("Activity")]];
    const tabs = `<div class="inventory-tabs" role="group" aria-label="${t("Inventory views")}">${sections.map(([key, label]) =>
      `<button type="button" data-stock-section="${key}" aria-pressed="${inventorySection === key}">${label}</button>`).join('')}</div>`;
    if (inventorySection === 'reconcile') return header + tabs + inventoryReconciliation(inventory, levels);
    if (inventorySection !== 'stock') return header + tabs + inventoryHistory(inventory);

    const columns = [t('New spares'), t('In use'), t('Spare target'), t('To buy')];
    const needsBuying = inventory.items.filter(item =>
      item.minimum !== null && levels.get(item.id).available < item.minimum);
    return header + tabs + `<section class="panel inventory-panel inventory-stock" aria-labelledby="stock-title">
      <div class="inventory-panel-head stock-availability">
        <h2 id="stock-title">${t('Stock on hand')}</h2><p class="note">${t("{0} new pieces available", count)}</p>
      </div>
      ${needsBuying.length ? `<div class="stock-restock">
        <strong>${t('To buy')}</strong>
        <ul>${needsBuying.map(item => `<li>${escape(stockItemLabel(item))} <strong>${item.minimum - levels.get(item.id).available}</strong></li>`).join('')}</ul>
      </div>` : ''}
      <button class="stock-review-link" type="button" data-stock-section="reconcile">
        <span><strong>${t('Review stock counts')}</strong><span class="note">${t('See unaccounted pieces, missing receipt records and retired stock.')}</span></span>
      </button>
      ${canApplyRevisedCount(inventory) ? `<div class="inventory-verified-count"><span>${openingSummary()}</span>
        <button type="button" data-stock-revise>${t("Apply revised count")}</button></div>` : ''}
      <table class="stock-table" role="table" aria-labelledby="stock-title" aria-describedby="stock-scope">
        <thead role="rowgroup"><tr role="row">
          <th role="columnheader" scope="col">${t('Item')}</th>
          ${columns.map(label => `<th role="columnheader" class="stock-number" scope="col">${label}</th>`).join('')}
          <th role="columnheader" class="stock-actions-heading" scope="col">${t('Actions')}</th>
        </tr></thead>
        <tbody role="rowgroup">${inventory.items.map(item => {
          const level = levels.get(item.id);
          const toBuy = item.minimum === null ? null : Math.max(0, item.minimum - level.available);
          const values = [
            `<strong>${level.available}</strong>`, level.inUse ?? t('Uncounted'), item.minimum ?? '—',
            toBuy > 0 ? `<strong class="inventory-low">${toBuy}</strong>` : toBuy ?? '—'
          ];
          return `<tr class="stock-row" role="row">
            <th role="rowheader" scope="row" class="stock-item-name">${escape(stockName(item))}
              ${item.size ? `<span class="minor">${escape(item.size)}</span>` : ''}</th>
            ${values.map((value, index) => `<td role="cell" class="stock-number">
              <span class="stock-inline-label" aria-hidden="true">${columns[index]}</span><span class="stock-value">${value}</span>
            </td>`).join('')}
            <td role="cell" class="stock-actions">
              <details class="inventory-row-more"><summary aria-label="${escape(t('Manage {0}', stockItemLabel(item)))}">${t('Manage')}</summary>
                <div class="stock-action-list">
                  ${item.note ? `<p class="note">${escape(stockNote(item))}</p>` : ''}
                  ${stockButton(t('Count'), 'stock-count', item, 'quiet')}
                  ${stockButton(t('Use or retire'), 'stock-activity', item, 'quiet')}
                  ${stockButton(t('Edit item'), 'stock-item', item, 'quiet')}
                </div>
              </details>
            </td>
          </tr>`;
        }).join('')}</tbody>
      </table>
      <p class="note" id="stock-scope">${t('New spares are unopened. In use includes opened spares and laundry.')}</p>
    </section>`;
  }

  function openingSummary() {
    const { events } = C.starterInventory(today);
    return t("Opening stock · {0} new spares · {1} in use", events.reduce((n,r) => n + r.qty, 0), events.reduce((n,r) => n + r.inUse, 0));
  }

  function canApplyRevisedCount(inventory) {
    return !!BooksStore.info?.household?.stock && inventory.items.length === 7 && inventory.events.filter(row => row.kind === 'count').length === 7 &&
      inventory.events.filter(row => row.kind !== 'history').every(row => row.kind === 'count' && row.id === `opening-${row.item.slice(6)}` && row.inUse === null) &&
      C.starterInventory(today).items.every(item => inventory.items.some(old => old.id === item.id && old.name === item.name));
  }

  function inventoryReconciliation(inventory, levels) {
    const rows = inventory.items.map(item => {
      const level = levels.get(item.id);
      return { item, level, ...C.stockReconciliation(item, level) };
    });
    const unaccounted = rows.reduce((total, row) => total + Math.max(0, row.difference ?? 0), 0);
    const missingReceipts = rows.reduce((total, row) => total + Math.max(0, -(row.difference ?? 0)), 0);
    const uncounted = rows.filter(row => row.difference === null).length;
    const retired = rows.reduce((total, row) => total + row.retiredOnRecord, 0);
    const retiredUnknown = rows.some(row => row.level.retired === null);
    const columns = [t('Recorded receipts'), t('New spares'), t('In use'), t('Retired')];
    const totals = [
      [t('Unaccounted for'), unaccounted],
      [t('No recorded source'), missingReceipts],
      [t('Items needing an in-use count'), uncounted],
      [t('Retired on record'), retired || (retiredUnknown ? '—' : 0)]
    ];
    return `<section class="panel inventory-panel inventory-stock" aria-labelledby="reconcile-title">
      <div class="inventory-panel-head">
        <div><h2 id="reconcile-title">${t('Stock reconciliation')}</h2>
          <p class="note">${t('Check recorded receipts against new, in-use and retired pieces.')}</p></div>
        <button type="button" data-stock-section="purchases">${t('Review purchases')}</button>
      </div>
      <dl class="reconcile-totals">${totals.map(([label, value]) =>
        `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
      <p class="note reconcile-help">${t('A gap needs review before it can be counted as retired. Retired on record includes dated retirements even when older totals are unknown.')}</p>
      <table class="stock-table reconcile-table" role="table" aria-labelledby="reconcile-title">
        <thead role="rowgroup"><tr role="row">
          <th role="columnheader" scope="col">${t('Item')}</th>
          ${columns.map(label => `<th role="columnheader" scope="col" class="stock-number">${label}</th>`).join('')}
          <th role="columnheader" scope="col">${t('Review')}</th>
        </tr></thead>
        <tbody role="rowgroup">${rows.map(({ item, level, received, retiredOnRecord, difference }) => {
          const retiredValue = level.retired !== null ? level.retired : retiredOnRecord
            ? `${retiredOnRecord}<span class="minor">${t('Total uncounted')}</span>`
            : t('Uncounted');
          const status = difference === null ? t('Count needed')
            : difference > 0 ? t('{0} unaccounted for', difference)
            : difference < 0 ? t('{0} pieces have no recorded source', -difference)
            : t('Counts match recorded receipts.');
          const values = [received, level.available, level.inUse ?? t('Uncounted'), retiredValue];
          return `<tr class="stock-row" role="row">
            <th role="rowheader" scope="row" class="stock-item-name">${escape(stockName(item))}
              ${item.size ? `<span class="minor">${escape(item.size)}</span>` : ''}</th>
            ${values.map((value, index) => `<td role="cell" class="stock-number">
              <span class="stock-inline-label" aria-hidden="true">${columns[index]}</span><span class="stock-value">${value}</span>
            </td>`).join('')}
            <td role="cell" class="reconcile-review">
              <span class="reconcile-status${difference !== 0 ? ' reconcile-attention' : ''}">${status}</span>
              ${stockButton(t('Review count'), 'stock-count', item, 'quiet')}
            </td>
          </tr>`;
        }).join('')}</tbody>
      </table>
    </section>`;
  }

  function inventoryHistory(inventory) {
    const purchases = inventorySection === 'purchases';
    const rows = inventory.events.filter(row => stockPurchase(row) === purchases).slice().reverse()
      .sort((a, b) => b.date.localeCompare(a.date));
    const items = new Map(inventory.items.map(item => [item.id, item]));
    const latest = new Map(inventory.events.filter(row => row.kind !== 'history').map(row => [row.item, row.id]));
    const upload = purchases ? `<section class="panel inventory-import">
      <div class="field"><label for="stock-history-file">${t("Import invoices")}</label>
        <input type="file" id="stock-history-file" accept=".pdf,application/pdf,.json,application/json" multiple aria-describedby="invoice-import-help invoice-import-status">
      </div>
      <p class="note" id="invoice-import-help">${t("Choose Laptex invoice PDFs or a prepared HomeStay invoice history JSON. Review the extracted dates, quantities and item matches before saving.")}</p>
      <p id="invoice-import-status" class="note" role="status" hidden></p>
    </section>` : '';
    if (!rows.length) return upload + empty(
      purchases ? t("No purchases recorded") : t("No stock activity yet"),
      purchases ? t("Enter the invoice date, supplier, quantity and total for each line you want to track.") : t("Stock counts, replacements and retirements will appear here."),
      purchases ? stockButton(t("Record purchase"), 'stock-purchase', null, 'primary') : ''
    );
    return upload + `<section class="panel inventory-panel" aria-label="${purchases ? t("Purchase history") : t("Stock activity")}">
      <div class="inventory-panel-head"><div><h2>${purchases ? t("Purchase history") : t("Stock activity")}</h2>
        <p class="note">${purchases ? t("Past invoices can be logged for price history. Received purchases add to new spares.") : t("Counts and changes for the shared stock. A unit marks where a change happened.")}</p></div></div>
      <ul class="inventory-list">${rows.slice(0, inventoryLimit).map(row => {
        const name = stockItemLabel(items.get(row.item));
        const notes = purchases ? [row.supplier, row.reference, row.spec].filter(Boolean).join(' · ') : [row.unit, row.reason].filter(Boolean).join(' · ');
        const canRemove = row.kind === 'history' || latest.get(row.item) === row.id;
        return `<li class="inventory-row inventory-history">
          <div class="inventory-name"><h3>${escape(name)}</h3>${notes ? `<span class="minor">${escape(notes)}</span>` : ''}</div>
          <dl class="inventory-figures">
            <div><dt>${t("Date")}</dt><dd>${timeLabel(row.date)}</dd></div>
            <div><dt>${row.kind === 'count' ? t("New spares counted") : t("Quantity")}</dt><dd>${row.qty}</dd></div>
            ${purchases ? `<div><dt>${t("Line total")}</dt><dd>${rm(row.amount)}</dd></div><div><dt>${t("Per piece")}</dt><dd>${rm(Math.round(row.amount / row.qty))}</dd></div>` : ''}
          </dl>
          <div class="inventory-row-actions"><span class="tag">${t(C.STOCK_ACTIONS[row.kind])}</span>
            ${canRemove ? `<button type="button" class="quiet danger" data-stock-remove="${escape(row.id)}" aria-label="${t("Remove {0} {1} on {2}", escape(name), t(C.STOCK_ACTIONS[row.kind]), escape(dateLabel(row.date)))}">${t("Remove")}</button>` : ''}
          </div>
        </li>`;
      }).join('')}</ul>
      ${rows.length > inventoryLimit ? `<div class="inventory-more"><button type="button" data-stock-more>${t("Show 50 more")}</button></div>` : ''}
    </section>`;
  }

  function stockEditor(kind, item) {
    const quantityInput = (name, label, value, minimum = 0, required = true) =>
      field(name, label, input(name, 'number', value ?? '', `min="${minimum}" max="100000" step="1" ${required ? 'required' : ''}`));
    const dateField = field('stock-date', t("Date"), input('stock-date', 'date', today, 'min="2000-01-01" max="2100-12-31" required'));
    let fields;
    if (kind === 'stock-import') {
      const total = inventoryImport.flatMap(group => group.rows).reduce((sum, row) => sum + row.amount, 0);
      const count = inventoryImport.reduce((sum, group) => sum + group.rows.length, 0);
      fields = `<div class="inventory-span"><p class="note">${t("{0} invoice lines · {1} total", count, rm(total))}</p>
        ${invoiceWarnings.length ? `<ul class="note">${invoiceWarnings.map(warning => `<li>${escape(warning)}</li>`).join('')}</ul>` : ''}</div>` +
        field('stock-import-kind', t("Purchase type"), `<select id="stock-import-kind" name="stock-import-kind"><option value="history">${t("Past invoice · price history only")}</option><option value="purchase">${t("Received now · add to stock")}</option></select>`, '', 'inventory-span') +
        inventoryImport.map((group, index) => {
          const matching = data.inventory.items.filter(row => row.name.toLowerCase() === group.name.toLowerCase());
          const suggested = matching.find(row => row.size.toLowerCase() === group.spec.toLowerCase()) ||
            (matching.length === 1 && (!matching[0].size || matching[0].size.toLowerCase().includes(group.spec.toLowerCase())) ? matching[0] : null);
          const choices = data.inventory.items.map(row =>
            `<option value="${escape(row.id)}"${row.id === suggested?.id ? ' selected' : ''}>${escape(stockItemLabel(row))}</option>`).join('');
          const name = `stock-match-${index}`;
          return field(name, escape([t(group.name), group.spec].filter(Boolean).join(' · ')),
            `<select id="${name}" name="${name}" required><option value="">${t("Choose item")}</option>${choices}</select>`,
            `${group.rows.map(row => `<span class="minor">${escape(row.reference)} · ${timeLabel(row.date)} · ${t('{0} pieces', row.qty)} · ${rm(row.amount)}</span>`).join('')}`, 'inventory-span');
        }).join('');
    } else if (kind === 'stock-item') {
      fields = field('stock-name', t("Item name"), input('stock-name', 'text', item?.name, 'maxlength="80" required')) +
        field('stock-size', t("Size (optional)"), input('stock-size', 'text', item?.size, 'maxlength="60" placeholder="e.g. Queen"')) +
        field('stock-minimum', t("Emergency spare target (optional)"), input('stock-minimum', 'number', item?.minimum ?? '', 'min="0" max="100000" step="1"'), t("Set how many new pieces you want available.")) +
        field('stock-other-received', t("Other known receipts"), input('stock-other-received', 'number', item?.otherReceived ?? 0, 'min="0" max="100000" step="1" required'), t("Include gifts or known receipts without a purchase entry.")) +
        field('stock-note', t("Note (optional)"), input('stock-note', 'text', item?.note, 'maxlength="200"'));
    } else if (kind === 'stock-count') {
      const level = C.stockLevels(data.inventory).get(item.id);
      const { difference: unaccounted, retiredOnRecord } = C.stockReconciliation(item, level);
      const estimate = inventorySection === 'reconcile' && unaccounted > 0 ?
        `<div class="inventory-span"><p class="note">${t('{0} unaccounted for. Add these to the retired count only if you know they left circulation.', unaccounted)}</p>
          <button type="button" id="stock-use-estimate" data-retired="${retiredOnRecord + unaccounted}">${t('Use suggested retired count')}</button></div>` : '';
      fields = dateField + quantityInput('stock-qty', t("New spares counted"), level.available) +
        quantityInput('stock-in-use', t("In use (optional)"), level.inUse, 0, false) +
        quantityInput('stock-retired', t("Retired to date (optional)"), level.retired, 0, false) +
        `<p class="note inventory-span">${t('This sets the current counts. Leave a quantity blank if it is still uncounted.')}</p>` + estimate;
    } else if (kind === 'stock-purchase') {
      const items = data.inventory.items.map(entry =>
        `<option value="${escape(entry.id)}">${escape(stockItemLabel(entry))}</option>`).join('');
      fields = dateField + field('stock-line-item', t("Item"), `<select id="stock-line-item" name="stock-line-item" required><option value="">${t("Choose item")}</option>${items}</select>`) +
        quantityInput('stock-qty', t("Quantity"), 1, 1) +
        field('stock-amount', t("Line total (RM)"), input('stock-amount', 'text', '', 'inputmode="decimal" maxlength="12" required'), t("Enter the total for this item line. Use 0 for a free item.")) +
        field('stock-supplier', t("Supplier"), input('stock-supplier', 'text', '', 'maxlength="100" required')) +
        field('stock-reference', t("Invoice reference (optional)"), input('stock-reference', 'text', '', 'maxlength="120"')) +
        field('stock-purchase-kind', t("Purchase type"), `<select id="stock-purchase-kind" name="stock-purchase-kind"><option value="purchase">${t("Received now · add to stock")}</option><option value="history">${t("Past invoice · price history only")}</option></select>`);
    } else {
      fields = field('stock-kind', t("Action"), `<select id="stock-kind" name="stock-kind"><option value="replace">${t("Replace a used piece")}</option><option value="use">${t("Put a spare into use")}</option><option value="retire">${t("Retire a used piece")}</option></select>`) +
        dateField + quantityInput('stock-qty', t("Quantity"), 1, 1) +
        field('stock-unit', t("Unit (optional)"), `<select id="stock-unit" name="stock-unit"><option value="">${t("Shared or unspecified")}</option>${options(entryUnits(), '')}</select>`) +
        field('stock-reason', t("Reason"), '<input id="stock-reason" name="stock-reason" list="stock-reasons" maxlength="200" required><datalist id="stock-reasons"><option value="Permanent stain"><option value="Yellowing"><option value="Worn or damaged"><option value="Lost"></datalist>') +
        '<p class="note" id="stock-action-note">A replacement uses one new spare for each piece retired.</p>';
    }
    return `<section class="form-panel"><form id="stock-form"><div class="form-grid">${fields}</div>
      <p class="form-error" id="stock-error" role="alert" hidden></p>
      <div class="form-actions"><button type="submit" class="primary">${t("Save")}</button></div>
    </form></section>`;
  }

  function bindStockEditor() {
    const form = $('stock-form');
    if (!form) return;
    $('stock-use-estimate')?.addEventListener('click', event => {
      $('stock-retired').value = event.currentTarget.dataset.retired;
      $('stock-retired').focus();
    });
    $('stock-kind')?.addEventListener('change', event => {
      const kind = event.target.value;
      $('stock-reason').required = kind !== 'use';
      $('stock-action-note').textContent = {
        replace: t("A replacement uses one new spare for each piece retired."),
        use: t("Move new spares into circulation."), retire: t("Record used pieces taken out of circulation.")
      }[kind];
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (editorBusy) return;
      const values = new FormData(form);
      const get = name => values.get(`stock-${name}`);
      const optionalNumber = name => get(name) === '' ? null : Number(get(name));
      const { kind, id } = editorSession;
      const existing = data.inventory || { items: [], events: [] };
      const inventory = { items: [...existing.items], events: [...existing.events] };
      $('stock-error').hidden = true;
      try {
        if (kind === 'stock-import') {
          inventoryImport.forEach((group, index) => {
            const item = get(`match-${index}`);
            for (const { name, ...row } of group.rows) {
              const exists = existing.events.some(saved => saved.id === row.id ||
                (!saved.id.startsWith('invoice:') && stockPurchase(saved) && saved.item === item &&
                saved.date === row.date && saved.qty === row.qty && saved.amount === row.amount &&
                saved.supplier.toLowerCase() === row.supplier.toLowerCase() && saved.reference.toLowerCase() === row.reference.toLowerCase()));
              if (!exists) inventory.events.push({ ...row, item, kind: get('import-kind') });
            }
          });
        } else if (kind === 'stock-item') {
          const item = { id: id || newId(), name: get('name'), size: get('size'), minimum: optionalNumber('minimum'), otherReceived: Number(get('other-received')), note: get('note') };
          if (id) inventory.items = inventory.items.map(row => row.id === id ? item : row);
          else inventory.items.push(item);
        } else {
          const row = { id: newId(), item: id || get('line-item'), date: get('date'), qty: Number(get('qty')) };
          if (kind === 'stock-count') {
            Object.assign(row, { kind: 'count', inUse: optionalNumber('in-use'), retired: optionalNumber('retired') });
          } else if (kind === 'stock-purchase') {
            Object.assign(row, { kind: get('purchase-kind'), amount: C.money(get('amount')), supplier: get('supplier'), reference: get('reference') });
          } else {
            Object.assign(row, { kind: get('kind'), unit: get('unit'), reason: get('reason') });
          }
          inventory.events.push(row);
        }
        await save({ ...data, inventory });
        finishEditor();
        if (!demo) notify(t("Inventory saved to the database."));
      } catch (error) {
        $('stock-error').textContent = t(error.message);
        $('stock-error').hidden = false;
        $('stock-error').scrollIntoView({ block: 'nearest' });
      }
    });
  }

  async function readInventoryHistory(event) {
    const picker = event.target;
    const files = [...picker.files];
    if (!files.length) return;
    picker.value = '';
    const status = $('invoice-import-status');
    if (files.length > 10) { notify(t("Choose up to 10 invoice files.")); return; }
    picker.disabled = true;
    status.hidden = false;
    status.textContent = t("Reading invoices…");
    try {
      const lines = [];
      const warnings = [];
      for (const file of files) {
        if (!picker.isConnected) return;
        try {
          const pdf = /\.pdf$/i.test(file.name);
          if (!file.size || file.size > (pdf ? 10000000 : 500000)) {
            throw new Error(t("Choose PDF invoices under 10 MB and history JSON under 500 KB."));
          }
          const payload = pdf ? await BooksStore.readInvoice(file) : JSON.parse(await file.text());
          lines.push(...C.invoiceLines(payload));
        } catch (error) {
          warnings.push(`${file.name} · ${t(error.message)}`);
        }
      }
      if (!picker.isConnected || editorSession) return;
      const existing = new Set(data.inventory.events.map(row => row.id));
      const groups = new Map();
      for (const row of lines) {
        if (existing.has(row.id)) continue;
        existing.add(row.id);
        const key = JSON.stringify([row.name, row.spec]);
        if (!groups.has(key)) groups.set(key, { name: row.name, spec: row.spec, rows: [] });
        groups.get(key).rows.push(row);
      }
      if (!groups.size) {
        status.textContent = warnings.join(' · ') || t("These invoice lines are already in your inventory.");
        return;
      }
      status.hidden = true;
      invoiceWarnings = warnings;
      inventoryImport = [...groups.values()];
      openEditor('stock-import', null, picker);
    } finally { picker.disabled = false; }
  }

  async function inventoryClick(event) {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    const { stockEditor: editor, stockItem: item, stockSection: section, stockRemove: remove } = button.dataset;
    if (editor) { openEditor(editor, item || null, button); return; }
    if (section) {
      const fromContent = !button.closest('.inventory-tabs');
      inventorySection = section;
      inventoryLimit = 50;
      render();
      const tab = document.querySelector(`.inventory-tabs [data-stock-section="${section}"]`);
      if (fromContent) tab?.parentElement.scrollIntoView({ block: 'start' });
      tab?.focus({ preventScroll: true });
      return;
    }
    if ('stockMore' in button.dataset) {
      inventoryLimit += 50;
      render();
      (document.querySelector('.inventory-history button') || $('workspace')).focus({ preventScroll: true });
      return;
    }
    if ('stockRevise' in button.dataset) {
      const current = data.inventory;
      if (!canApplyRevisedCount(current) || !await confirmChange(t("Apply the revised spare and in-use counts? This keeps recorded invoice history."))) return;
      const revised = C.starterInventory(today);
      const inventory = {
        items: current.items.map(item => {
          const seed = revised.items.find(row => row.id === item.id);
          return { ...item, note: item.note || seed.note,
            minimum: item.minimum ?? seed.minimum, otherReceived: Math.max(item.otherReceived, seed.otherReceived) };
        }),
        events: [...current.events, ...revised.events.map(row => ({ ...row, id: newId() }))]
      };
      button.disabled = true;
      try { await save({ ...data, inventory }); notify(t("Updated stock count saved.")); }
      catch (error) { notify(t(error.message)); }
      finally { button.disabled = false; }
      return;
    }
    if ('stockStart' in button.dataset) {
      if (!await confirmChange(openingSummary() + " " + t("Save these opening counts? Retired counts stay open."))) return;
      if (data.inventory?.items.length) return;
      button.disabled = true;
      try {
        await save({ ...data, inventory: C.starterInventory(today) });
        document.querySelector('[data-stock-section="stock"]')?.focus({ preventScroll: true });
        notify(t("Opening inventory saved."));
      } catch (error) { notify(t(error.message)); }
      finally { button.disabled = false; }
    }
    if (remove) {
      const inventory = data.inventory;
      const row = inventory.events.find(entry => entry.id === remove);
      if (!row || !await confirmChange(t("Remove this entry? The stock balances and last purchase price will be recalculated."))) return;
      button.disabled = true;
      try {
        await save({ ...data, inventory: { ...inventory, events: inventory.events.filter(entry => entry.id !== remove) } });
        (document.querySelector('[data-stock-section][aria-pressed="true"]') || $('workspace')).focus({ preventScroll: true });
        notify(t("Inventory entry removed."));
      } catch (error) { notify(t(error.message)); }
      finally { button.disabled = false; }
    }
  }

  function nextDay(value) { const d = new Date(`${value}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); }
  function render() {
    if (expenseUnitFilter && !['Shared',...units()].includes(expenseUnitFilter)) expenseUnitFilter = '';
    const s = C.summary(data, activeRange());
    $('report-toolbar').hidden = $('report-controls').hidden = page === 'inventory' || page === 'history';
    $('month').value = selected;
    $('view-mode').value = viewMode; $('income-basis').value = data.incomeBasis || 'checkin';
    $('custom-controls').hidden = viewMode !== 'custom';
    $('range-label').textContent = t("{0} · Default: {1} · Manual months take priority", periodLabel(), basisLabel());
    if (!$('range-start').value) $('range-start').value = activeRange().start;
    if (!$('range-end').value) $('range-end').value = activeRange().end;
    document.querySelectorAll('nav a').forEach(a => { if (a.dataset.page === (page === 'history' ? 'settlement' : page)) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    $('booking-count').textContent = s.bookings.length; $('expense-count').textContent = s.expenses.length;
    $('demo-banner').hidden = !demo; $('sample-button').textContent = demo ? t("Return to my books") : t("Explore sample data");
    $('storage-label').textContent = demo ? t("Sample records are not saved.") : t("Records save to the database file.");
    $('save-status').textContent = demo ? t("Sample mode") : loadProblem ? t("Storage needs attention") : t("Saved to database");
    $('fatal').hidden = !loadProblem; $('fatal').textContent = loadProblem;
    $('workspace').setAttribute('data-page', page);
    $('workspace').innerHTML = ({ overview, bookings: bookingPage, expenses: expensePage, reuse: () => heading(t("Copy previous expenses"), t("Select earlier costs and review prices before adding them to the target month.")) + reuseExpenses(), imports: importPage, settlement, history: historyPage, backups, units: unitsPage, inventory: inventoryPage })[page](s);
    bindPage();
    if ($('record-search')) { $('record-search').value = listSearch; filterRecords(); }
    $('backup-status').textContent = lastBackup || t("Automatic disk backup before every save; latest 30 kept.");
    $('quick-backup').disabled = false;
  }
  function bindPage() {
    $('stock-history-file')?.addEventListener('change', readInventoryHistory);
    $('month-checklist')?.addEventListener('change', async event => {
      const input = event.target, key = input.dataset.check;
      if (!key) return;
      const panel = event.currentTarget;
      panel.inert = true;
      try {
        await save(C.setChecked(data, selected, key, input.checked));
        document.querySelector(`[data-check="${key}"]`)?.focus({preventScroll:true});
      } catch (error) { input.checked = !input.checked; notify(t(error.message)); }
      finally { panel.inert = false; }
    });
    document.querySelectorAll('.table-wrap').forEach(wrap => { wrap.tabIndex = 0; wrap.setAttribute('role','region'); if (!wrap.hasAttribute('aria-label')) wrap.setAttribute('aria-label',wrap.querySelector('table')?.getAttribute('aria-label') || t("Scrollable table details")); });
    for (const button of [$('cancel-preview'), $('show-saved-reviews')]) button?.addEventListener('click', () => {
      if (importBusy) return;
      importPreview = null;
      render();
      ($('payout-review-title') || $('csv-files')).focus();
    });
    $('csv-files')?.addEventListener('change', async event => {
      const files = [...event.target.files]; if (!files.length || importBusy) return;
      const currentBooks = data;
      importBusy = true; event.target.disabled = true;
      $('import-upload-status').textContent = t("Reading reports and matching booking numbers…");
      const submit = $('csv-confirm')?.querySelector('button[type="submit"]'); if (submit) submit.disabled = true;
      try {
        if (files.length > 6 || files.some(f => f.size > 10000000) || files.reduce((n, f) => n + f.size, 0) > 20000000) throw new Error(t("Choose up to 6 CSV/XLS files, under 10 MB each and 20 MB combined."));
        const loaded = await Promise.all(files.map(async file => {
          if (/\.xls$/i.test(file.name)) return { kind: 'reservation', preview: SettlementCSV.reservationPreview(await BooksStore.readBookingReport(file)) };
          if (!/\.csv$/i.test(file.name)) throw new Error(t("Choose payout CSVs or the original Booking.com .xls reservation export."));
          const text = await file.text(), rows = SettlementCSV.parse(text);
          return rows[0]?.includes('Book Number') ? { kind: 'reservation', preview: SettlementCSV.reservationPreview(rows) } : { kind: 'payout', preview: SettlementCSV.preview(text, data) };
        }));
        if (data !== currentBooks) return;
        importPreview = SettlementCSV.combine(loaded.filter(p => p.kind === 'payout').map(p => p.preview), loaded.filter(p => p.kind === 'reservation').map(p => p.preview), data);
        importPreview.sources = files.map(f => f.name);
      } catch (error) { if (data === currentBooks) importPreview = { candidates: [], pending: [], errors: [error.message], skipped: 0, sources: files.map(f => f.name) }; }
      finally { importBusy = false; if (page === 'imports') { render(); $('import-review-title')?.focus(); } }
    });
    document.querySelectorAll('[data-import-match]').forEach(select => select.addEventListener('change', event => {
      const existing = data.bookings.find(b => b.id === event.target.value);
      if (existing) document.querySelector(`[name="unit-${event.target.dataset.importMatch}"]`).value = existing.unit;
    }));
    $('csv-confirm')?.addEventListener('submit', async event => {
      event.preventDefault();
      try {
        if (importBusy || importPreview.errors.length) throw new Error(t("Finish reading the reports and resolve the preview errors before saving."));
        const f = new FormData(event.target), rows = f.getAll('rows');
        const selections = rows.map(index => ({ index: Number(index), unit: f.get(`unit-${index}`), matchId: f.get(`match-${index}`), receivedBy: f.get('receivedBy') }));
        const next = SettlementCSV.saveImport(data, importPreview, selections, newId);
        const reminders = importPreview.pending.length + importPreview.candidates.filter(row => row.changed).length;
        const message = t("Save {0} selected reservations? Existing matched records will receive the CSV net amount; new records will be added. Extras and manual income months are retained.", rows.length);
        if (!await confirmChange(reminders ? t("{0} Save {1} payout reminders separately without changing their income?", rows.length ? message : '', reminders).trim() : message)) return;
        importBusy = true;
        event.target.inert = true;
        await save(next);
        ($('payout-review-title') || $('csv-files'))?.focus();
        notify(reminders ? t("{0} imported · {1} saved for review", rows.length, reminders) : t("{0} reservations imported{1}.", rows.length, demo ? ' (sample only)' : ''));
      } catch (error) { if ($('import-error')) $('import-error').textContent = t(error.message); else notify(t(error.message)); }
      finally { importBusy = false; event.target.inert = false; }
    });
    $('reuse-payer')?.addEventListener('change', event => { reusePayer = event.target.value; render(); });
    $('reuse-source')?.addEventListener('change', event => { reuseSource = event.target.value; render(); });
    $('reuse-form')?.addEventListener('submit', async event => {
      event.preventDefault();
      try {
        const fields = new FormData(event.target), ids = fields.getAll('reuse');
        if (!ids.length) throw new Error(t("Select at least one expense to copy."));
        let next = { ...data, expenses: [...data.expenses] };
        for (const id of ids) next.expenses.push(C.copyExpense(next, id, selected, C.money(fields.get(`cost-${id}`)), newId()));
        await save(next); notify(t("{0} expenses added to {1}{2}.", ids.length, monthLabel(selected), demo ? ' (sample only)' : ''));
      } catch (error) { $('reuse-error').textContent = t(error.message); }
    });
    $('expense-unit-filter')?.addEventListener('change', event => { expenseUnitFilter = event.target.value; filterRecords(); });
    $('record-search')?.addEventListener('input', event => { listSearch = event.target.value; filterRecords(); });
    $('backup-page-button')?.addEventListener('click', backup);
    $('restore-file')?.addEventListener('change', restore);
  }
  function bindEditorForms() {
    bindStockEditor();
    $('mapping-form')?.addEventListener('submit', async event => {
      event.preventDefault();
      try {
        const fields = new FormData(event.target), record = { listing:fields.get('listing-name').trim(), unit:fields.get('listing-unit') };
        const mappings = editing ? data.listingMappings.map(m => m.listing === editing ? record : m) : [...data.listingMappings, record];
        await save({...data,listingMappings:mappings}); finishEditor(); notify(t("Listing mapping saved. Future imports will use this setting."));
      } catch (error) { $('mapping-error').textContent = t(error.message); }
    });
    $('payment-form')?.addEventListener('submit', async event => {
      event.preventDefault();
      try {
        const f = new FormData(event.target), record = C.payment({id:editing || newId(),month:f.get('paymentMonth'),date:f.get('paymentDate'),from:f.get('paymentFrom'),to:f.get('paymentTo'),amount:C.money(f.get('paymentAmount')),reference:f.get('paymentRef')});
        if (data.settlementPayments.some(p => p.id !== editing && p.date === record.date && p.month === record.month && p.amount === record.amount && p.from === record.from && p.to === record.to && p.reference === record.reference) && !await confirmChange(t("An identical payment is already recorded. Add another only if this was a separate bank transaction."))) return;
        await save({...data,settlementPayments:editing ? data.settlementPayments.map(p => p.id === editing ? record : p) : [...data.settlementPayments,record]}); finishEditor(); notify(t("Bank payment saved. Outstanding balance updated."));
      } catch (error) { $('payment-error').textContent = t(error.message); }
    });
    $('unit-form')?.addEventListener('submit', async event => {
      event.preventDefault();
      try {
        const name = C.unit(new FormData(event.target).get('unit'));
        if (name.toLowerCase() === 'shared' || units().some(u => u.toLowerCase() === name.toLowerCase())) throw new Error(t("That unit already exists, or the name is reserved for shared expenses."));
        await save({ ...data, units: [...units(), name] }); finishEditor(); notify(t("Unit added."));
      } catch (error) { $('unit-error').textContent = t(error.message); }
    });
    $('cancel-edit')?.addEventListener('click', requestEditorClose);
    $('booking-form')?.addEventListener('submit', async event => {
      event.preventDefault();
      try {
        const f = Object.fromEntries(new FormData(event.target));
        const row = C.booking({ ...data.bookings.find(b => b.id === editing), id: editing || newId(), unit: f.unit, channel: f.channel, guest: f.guest, checkin: f.checkin, checkout: f.checkout, amount: C.money(f.payment), extra: C.money(f.extra), extraNote: f.extraNote, receivedBy: f.receivedBy, settlementMonth: f.settlementMonth });
        C.requireActiveUnit(data,row.unit,data.bookings.find(b => b.id === editing)?.unit);
        const next = { ...data, bookings: editing ? data.bookings.map(b => b.id === editing ? row : b) : [...data.bookings, row] };
        await save(next);
        finishEditor(); notify(t("Booking saved in {0}{1}.", monthLabel(C.incomeDate(data,row).slice(0,7)), demo ? ' (sample only)' : ''));
      } catch (error) { $('form-error').textContent = t(error.message); }
    });
    for (const dateField of ['checkin', 'checkout', 'settlementMonth']) $(dateField)?.addEventListener('change', () => {
      try { C.date($('checkin').value); if ($('checkout').value <= $('checkin').value) $('checkout').value = nextDay($('checkin').value); $('settlementMonth').min = $('checkin').value.slice(0, 7); $('settlementMonth').max = $('checkout').value.slice(0, 7); const record = { checkin: $('checkin').value, checkout: $('checkout').value, settlementMonth: $('settlementMonth').value }; $('booking-month-note').textContent = t("Settlement month: {0}. Full payment is counted once.", monthLabel(C.incomeDate(data, record).slice(0, 7))); } catch { /* Native date validation will guide correction. */ }
    });
    $('expense-form')?.addEventListener('submit', async event => {
      event.preventDefault();
      try {
        const f = Object.fromEntries(new FormData(event.target));
        const row = C.expense({ ...data.expenses.find(e => e.id === editing), ...f, id: editing || newId(), amount: C.money(f.cost) });
        C.requireActiveUnit(data,row.unit,data.expenses.find(e => e.id === editing)?.unit);
        const next = { ...data, expenses: editing ? data.expenses.map(e => e.id === editing ? row : e) : [...data.expenses, row] };
        await save(next);
        finishEditor(); notify(t("Expense saved{0}.", demo ? ' (sample only)' : ''));
      } catch (error) { $('form-error').textContent = t(error.message); }
    });
  }
  function newId() { return globalThis.crypto?.randomUUID ? crypto.randomUUID() : `record-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
  function backup() {
    const contents = loadProblem && !demo ? (raw ?? '') : JSON.stringify(data, null, 2);
    download(new Blob([contents], { type: 'application/json' }), `HomeStay-${demo ? 'SAMPLE-' : ''}backup-${today}.json`);
    if (!demo && !loadProblem) lastBackup = t("JSON backup requested: {0}", new Date().toLocaleString(locale));
    notify(t("Backup download requested. Keep the JSON file in your backup folder.")); render();
  }
  async function restore(event) {
    const file = event.target.files[0]; if (!file) return;
    try {
      if (demo) throw new Error(t("Return to your books before restoring a backup."));
      if (file.size > 10000000) throw new Error(t("Backup is too large. Choose a HomeStay JSON backup under 10 MB."));
      const restored = C.validate(JSON.parse(await file.text()));
      if (!await confirmChange(t("Replace ALL current months with {0} bookings and {1} expenses and {2} inventory items from this backup? A safety copy of current records will download first.", restored.bookings.length, restored.expenses.length, restored.inventory?.items.length || 0))) return;
      const previous = raw ?? JSON.stringify(data);
      download(new Blob([previous], { type: 'application/json' }), `HomeStay-before-restore-${Date.now()}.json`);
      await save(restored, true); editing = null; render(); notify(t("Backup restored. All months are available."));
    } catch (error) { notify(t("Restore failed: {0}", t(error.message))); }
    finally { if ($('restore-file')) $('restore-file').value = ''; }
  }
  $('workspace').addEventListener('click', async event => {
    if (page === 'inventory') { await inventoryClick(event); return; }
    const payout = event.target.closest('[data-payout]');
    if (payout && !importBusy) {
      const key = payout.closest('[data-reference]').dataset.reference;
      const row = C.payoutIssues(data).find(r => r.sourceKey === key);
      if (!row) return;
      const decision = payout.dataset.payout;
      const message = decision === 'accept'
        ? t("Update {0} in {1} from {2} to {3}? Only the net payment changes. The settlement will recalculate.", key, monthLabel(row.month), rm(row.saved.amount), rm(row.amount))
        : decision === 'keep' ? t("Keep {0} for {1} and clear the proposed change? Uploading a different amount again will flag it.", rm(row.saved.amount), key)
          : t("Dismiss {0}? No income will be recorded. Uploading this reservation again can bring the reminder back.", key);
      if (!await confirmChange(message)) return;
      importBusy = true;
      const top = payout.closest('.payout-row').getBoundingClientRect().top;
      const index = [...document.querySelectorAll('.payout-row')].indexOf(payout.closest('.payout-row'));
      try {
        await save(SettlementCSV.resolvePayout(data, key, decision));
        const rows = document.querySelectorAll('.payout-row'), following = rows[Math.min(index, rows.length - 1)];
        if (following) {
          following.querySelector('button').focus({preventScroll:true});
          window.scrollBy({top:following.getBoundingClientRect().top - top, behavior:'instant'});
        } else $('csv-files')?.focus();
        notify(decision === 'accept' ? t("Net payment updated. Check the new settlement balance.") : t("Reminder cleared. Income is unchanged."));
      } catch (error) { notify(t(error.message)); }
      finally { importBusy = false; }
      return;
    }
    const settingsTab = event.target.closest('[data-unit-section]');
    if (settingsTab) { unitSection = settingsTab.dataset.unitSection; render(); }
    const mappingEdit = event.target.closest('[data-edit-mapping]'), mappingDelete = event.target.closest('[data-delete-mapping]');
    if (mappingEdit) openEditor('mapping', mappingEdit.dataset.editMapping, mappingEdit);
    if (mappingDelete && await confirmChange(t("Delete this listing mapping? Saved bookings stay unchanged. Future imports will need a unit selected if no other mapping matches."))) {
      try { await save({...data,listingMappings:data.listingMappings.filter(m => m.listing !== mappingDelete.dataset.deleteMapping)}); notify(t("Listing mapping deleted.")); } catch (error) { notify(t(error.message)); }
    }
    const create = event.target.closest('[data-new]'), paymentEdit = event.target.closest('[data-edit-payment]');
    if (create) openEditor(create.dataset.new, null, create);
    if (paymentEdit) openEditor('payment', paymentEdit.dataset.editPayment, paymentEdit);
    const unitTab = event.target.closest('[data-unit-filter]');
    if (unitTab) { unitFilter = unitTab.dataset.unitFilter; render(); }
    const toggle = event.target.closest('[data-unit-toggle]'), unitDelete = event.target.closest('[data-unit-delete]');
    if (toggle || unitDelete) {
      const name = toggle ? toggle.dataset.unitToggle : unitDelete.dataset.unitDelete;
      const activate = (data.inactiveUnits || []).includes(name);
      const message = unitDelete ? t("Delete unused unit {0}? Units with bookings or expenses cannot be deleted.", name) : activate ? t("Reactivate {0} for new entries?", name) : t("Deactivate {0}? All historical bookings, expenses and reports will be kept.", name);
      if (await confirmChange(message)) {
        try { const y = window.scrollY; await save(unitDelete ? C.removeUnit(data,name) : C.setUnitActive(data,name,activate)); window.scrollTo({top:y,behavior:'instant'}); notify(unitDelete ? t("Unused unit deleted.") : activate ? t("Unit reactivated.") : t("Unit deactivated. History preserved.")); } catch (error) { notify(t(error.message)); }
      }
    }
    const paymentButton = event.target.closest('[data-delete-payment]');
    if (paymentButton && await confirmChange(t("Delete this recorded bank payment? Outstanding settlement will be recalculated."))) {
      try { await save({...data,settlementPayments:data.settlementPayments.filter(p => p.id !== paymentButton.dataset.deletePayment)}); } catch (error) { notify(t(error.message)); }
    }
    const edit = event.target.closest('[data-edit]'), del = event.target.closest('[data-delete]'), month = event.target.closest('[data-month]');
    if (edit) openEditor(page === 'bookings' ? 'booking' : 'expense', edit.dataset.edit, edit);
    if (del && await confirmChange(t("Delete this record? Download a backup first if you may need it later."))) {
      try { const id = del.dataset.delete; await save({ ...data, bookings: data.bookings.filter(b => b.id !== id), expenses: data.expenses.filter(e => e.id !== id) }); render(); notify(t("Record deleted.")); } catch (error) { notify(t(error.message)); }
    }
    if (month) {
      viewMode = 'month'; selected = month.dataset.month; editing = null;
      if (page === 'history') { location.hash = 'settlement'; return; }
      render(); $('workspace').focus({preventScroll:true}); window.scrollTo({ top: 0, behavior: 'auto' });
    }
  });
  $('editor-close').addEventListener('click', requestEditorClose);
  $('editor-dialog').addEventListener('cancel', event => { event.preventDefault(); requestEditorClose(); });
  window.addEventListener('beforeunload', event => { if (editorDirty()) { event.preventDefault(); event.returnValue = ''; } });
  function closeNavigation() { $('app-sidebar').removeAttribute('data-open'); $('nav-toggle').setAttribute('aria-expanded','false'); }
  $('nav-toggle').addEventListener('click', () => {
    const open = $('nav-toggle').getAttribute('aria-expanded') !== 'true';
    $('nav-toggle').setAttribute('aria-expanded',String(open));
    if (open) $('app-sidebar').setAttribute('data-open',''); else closeNavigation();
  });
  $('main-nav').addEventListener('click', event => { if (event.target.closest('a')) closeNavigation(); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && $('app-sidebar').hasAttribute('data-open')) { closeNavigation(); $('nav-toggle').focus(); } });
  document.addEventListener('click', event => { if (event.target.closest('.skip')) { event.preventDefault(); $('workspace').focus(); $('workspace').scrollIntoView({block:'start'}); } if (!event.target.closest('.sidebar')) closeNavigation(); });
  $('month').value = selected;
  $('view-mode').addEventListener('change', () => { viewMode = $('view-mode').value; editing = null; render(); });
  $('apply-range').addEventListener('click', () => {
    try { customRange = C.period(selected, 'custom', $('range-start').value, $('range-end').value); render(); }
    catch (error) { notify(t(error.message)); }
  });
  $('income-basis').addEventListener('change', async event => {
    const basis = event.target.value;
    if (!await confirmChange(t("Change the default income allocation for all reports? Bookings with a manual income month keep that month. Stay dates and amounts remain unchanged. Historical monthly totals are recalculated. Downloaded Excel files are unchanged."))) { render(); return; }
    try { await save({ ...data, incomeBasis: basis }); notify(t("Income allocation updated for all reports.")); }
    catch (error) { render(); notify(t(error.message)); }
  });
  $('month').addEventListener('change', () => { try { C.month($('month').value); selected = $('month').value; editing = null; render(); } catch (error) { notify(t(error.message)); $('month').value = selected; } });
  function changeMonth(delta) { const d = new Date(`${selected}-01T12:00Z`); d.setUTCMonth(d.getUTCMonth() + delta); const value = d.toISOString().slice(0, 7); try { C.month(value); selected = value; editing = null; render(); } catch (error) { notify(t(error.message)); } }
  $('previous-month').addEventListener('click', () => changeMonth(-1));
  $('next-month').addEventListener('click', () => changeMonth(1));
  $('export-button').addEventListener('click', async () => {
    const button = $('export-button'); button.disabled = true; button.textContent = t("Preparing Excel…");
    try { if (loadProblem && !demo) throw new Error(t("Restore your saved books before exporting.")); const blob = await SettlementExcel.exportXlsx(C.validate(data), activeRange()); download(blob, `HomeStay-${demo ? 'SAMPLE-' : ''}${activeRange().start}-to-${activeRange().end}.xlsx`); notify(t("Excel download ready: Summary, Bookings and Expenses.")); }
    catch (error) { notify(t("Excel export failed: {0}", t(error.message))); }
    finally { button.disabled = false; button.textContent = t("Download Excel"); }
  });
  async function toggleSample() {
    closeNavigation();
    if (importBusy) return notify(t('Reading reports and matching booking numbers…'));
    importPreview = null;
    if (!demo) {
      demo = true; data = C.sample(); selected = '2026-10';
      data.inventory = C.starterInventory('2026-10-01');
      data.version = 6;
    }
    else { demo = false; try { const saved = await BooksStore.load(); data = saved ? C.validate(saved) : C.empty(); raw = saved ? JSON.stringify(saved) : null; loadProblem = ''; } catch (error) { data = C.empty(); loadProblem = t(error.message); } selected = today.slice(0, 7); }
    page = 'overview'; editing = null; location.hash = 'overview'; render();
  }
  $('sample-button').addEventListener('click', toggleSample); $('exit-sample').addEventListener('click', toggleSample);
  $('quick-backup').addEventListener('click', backup);
  $('reload-button').addEventListener('click', () => location.reload());
  $('signout-button').hidden = !BooksStore.info?.shared;
  $('signout-button').addEventListener('click', async () => {
    if (editorBusy || editorDirty() && !await confirmChange(t("Discard the unsaved form and sign out?"))) return;
    try { await BooksStore.logout(); } catch (error) { notify(t(error.message)); }
  });

  function navigate() { closeNavigation(); listSearch = ''; let next = location.hash.slice(1); if (next === 'unit-mappings') { next = 'units'; unitSection = 'listings'; } if (next === 'booking-units') { next = 'units'; unitSection = 'booking'; } page = ['overview', 'bookings', 'expenses', 'settlement', 'history', 'backups', 'units', 'reuse', 'imports', 'inventory'].includes(next) ? next : 'overview'; editing = null; render(); $('workspace').focus({preventScroll:true}); window.scrollTo({top:0,behavior:'instant'}); }
  window.addEventListener('hashchange', navigate);
  navigate();
})();
