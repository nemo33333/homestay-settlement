globalThis.BooksStore = {
  revision: null,
  info: null,
  async load() {
    if (!/^https?:$/.test(location.protocol)) throw new Error('Open the app using Start-Windows.bat or Start-Mac.command. Direct index.html access cannot save to the database.');
    const response = await fetch('/api/state');
    if (response.status === 401) { location.replace('/login'); throw new Error('Sign in to open your books.'); }
    if (!response.ok) throw new Error('Database could not be opened. Check that the app server is running.');
    this.info = await response.json(); this.revision = this.info.revision;
    return this.info.data;
  },
  async save(data) {
    if (this.revision === null) throw new Error('The database has not loaded. Restart the launcher before saving.');
    const response = await fetch('/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-HomeStay-Request': '1' }, body: JSON.stringify({ revision: this.revision, data }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not save. Keep the launcher running and check disk space.');
    this.info = result; this.revision = result.revision;
  },
  async logout() {
    const response = await fetch('/api/logout', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-HomeStay-Request': '1' }, body: '{}' });
    if (!response.ok) throw new Error('Could not sign out. Try again.');
    location.replace('/login');
  },
  async readBookingReport(file) {
    const response = await fetch('/api/booking-reservations', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-HomeStay-Request': '1' }, body: file });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not read the Booking.com reservation report.');
    return result.rows;
  },
  async readInvoice(file) {
    const response = await fetch('/api/inventory-invoice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/pdf', 'X-HomeStay-Request': '1' },
      body: file
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not read this invoice.');
    return result;
  },
};
