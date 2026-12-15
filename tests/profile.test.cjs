const assert = require('node:assert/strict');
const C = require('../app/core.js');
const I = require('../app/csv-import.js');
const profile = {
  parties: ['Oak', 'Elm'], units: ['Q-1','Q-2','Q-3','Q-4'],
  aliases: ['1 X','2 Y','3 Z','4 W'],
  listings: ['North','East','South','West','Overflow 1','Overflow 2'],
  stock: Array.from({length:7}, (_, i) => [i + 1, i + 3, 0]),
};
C.configure(profile);
assert.deepEqual(C.PARTIES, profile.parties);
assert.equal(I.bookingUnit('2 Y', C.UNITS), 'Q-2');
assert.equal(I.bookingUnit('2 Q-2', C.UNITS), 'Q-2');
assert.equal(I.listingUnit('North apartment'), 'Q-2');
assert.equal(I.listingUnit('Overflow 1'), '');
const sample = C.validate(C.sample());
assert.equal(sample.bookings[0].receivedBy, 'Elm');
assert.equal(sample.expenses[0].paidBy, 'Oak');
assert.equal(sample.bookings[0].unit, 'Q-1');
const inventory = C.starterInventory('2026-10-01');
assert.equal(inventory.events[2].qty, 3);
assert.equal(inventory.events[2].inUse, 5);
assert.throws(() => C.configure({parties: ['<A>', 'B']}));
console.log('Household profile, default mappings, payments and opening stock passed.');
