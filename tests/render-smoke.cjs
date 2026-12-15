/* Render actual page builders without a browser or network; interaction/visual QA is separate. */
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const C = require('../app/core.js');
const staticHtml = fs.readFileSync('app/index.html','utf8');
const nodes = new Map(), listeners = {};
function node(id) {
  if (!nodes.has(id)) nodes.set(id,{id,value:'',innerHTML:'',textContent:'',hidden:false,focus(){},addEventListener(){},setAttribute(){},removeAttribute(){},querySelectorAll(){return [];}});
  return nodes.get(id);
}
const data = C.sample();
data.bookings = Array.from({length:40},(_,i)=>({...data.bookings[0],id:`synthetic-${i}`,guest:`Synthetic ${i}`,checkin:'2026-11-01',checkout:'2026-11-03'}));
class FixtureDate extends Date {
  constructor(...args) { super(...(args.length ? args : ['2026-11-15T12:00:00Z'])); }
}
const context = vm.createContext({
  HomeStayLanguage: { ...require('../app/i18n.js'), translateShell() {} },
  Settlement:C, SettlementCSV:require('../app/csv-import.js'), BooksStore:{load:async()=>data,info:{database:'synthetic.sqlite3',backups:'synthetic backups'}},
  document:{addEventListener(){},getElementById(id){return staticHtml.includes(`id="${id}"`) || node('workspace').innerHTML.includes(`id="${id}"`) ? node(id) : null;},querySelectorAll(){return [];}},
  location:{hash:'#bookings'},window:{scrollTo(){},addEventListener(event,fn){listeners[event]=fn;}},Intl,Date:FixtureDate,JSON,Set,Map,String,Number,console,setTimeout,clearTimeout,
});
(async()=>{
  await vm.runInContext(fs.readFileSync('app/app.js','utf8'),context);
  assert(node('workspace').innerHTML.includes('data-new="booking"'));
  assert.equal((node('workspace').innerHTML.match(/data-edit="/g)||[]).length,40);
  assert(!node('workspace').innerHTML.includes('<form'));
  assert(node('workspace').innerHTML.includes('class="booking-table"'));
  assert(node('workspace').innerHTML.includes('<time datetime="2026-11-01">01 Nov 2026</time>'));
  assert(node('workspace').innerHTML.includes('class="stay-dates"'));
  assert(node('workspace').innerHTML.includes('role="table" aria-label="Bookings"'));
  assert(staticHtml.includes('id="nav-toggle" aria-controls="main-nav" aria-expanded="false"'));
  for (const hash of ['expenses','settlement','units','unit-mappings']) {
    context.location.hash=`#${hash}`; listeners.hashchange();
    assert(!node('workspace').innerHTML.includes('<form'),`${hash} unexpectedly renders a permanent entry form`);
  }
  assert(node('workspace').innerHTML.includes('2 Sample House'));
  assert(node('workspace').innerHTML.includes('B-202'));
  assert(node('workspace').innerHTML.includes('Choose during import'));
  assert(node('workspace').innerHTML.includes('data-edit-mapping'));
  context.location.hash='#expenses';listeners.hashchange();
  assert(node('workspace').innerHTML.includes('expense-unit-filter'));
  context.location.hash='#overview';listeners.hashchange();
  assert(node('workspace').innerHTML.includes('Income &amp; bills by unit'));
  assert(node('workspace').innerHTML.includes('After unit costs'));
  context.location.hash='#booking-units';listeners.hashchange();
  assert(node('workspace').innerHTML.includes('2 B-202'));
  assert(node('workspace').innerHTML.includes('3 C-303A'));
  context.location.hash='#imports';listeners.hashchange();
  assert(node('workspace').innerHTML.includes('accept=".csv,.xls,text/csv,application/vnd.ms-excel"'));
  assert(node('workspace').innerHTML.includes('Reservation XLS prices are never used'));
  context.location.hash='#settlement';listeners.hashchange();
  assert(node('workspace').innerHTML.includes('data-check="Airbnb"'));
  assert(node('workspace').innerHTML.includes('data-bill="Rent"'));
  assert(node('workspace').innerHTML.includes('href="#history"'));
  context.location.hash='#history';listeners.hashchange();
  assert(node('workspace').innerHTML.includes('data-month="2026-11"'));
  assert(node('workspace').innerHTML.includes('Monthly balances'));
  console.log('Actual list/page builders rendered: 40 rows, compact entry actions, payment/unit views and visible editable listing mappings. No browser/network used.');
})().catch(error=>{console.error(error);process.exitCode=1;});
