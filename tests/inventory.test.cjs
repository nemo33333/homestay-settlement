const assert = require('node:assert/strict');
const stock = require('../app/core.js');

const day = '2026-09-01';
const inventory = stock.starterInventory(day);
const original = stock.stockLevels(inventory);
assert.deepEqual(inventory.items.map(item => item.minimum), [null, 8, null, 8, 4, 4, null]);
for (const item of inventory.items) {
  const level = original.get(item.id);
  assert.deepEqual([level.available, level.inUse, item.otherReceived, item.note], [0, 0, 0, '']);
}

const towel = inventory.items.find(item => item.name === 'Towel');
towel.otherReceived = 3;
const opening = inventory.events.find(event => event.item === towel.id);
Object.assign(opening, { qty: 2, inUse: 6 });
const copied = JSON.parse(JSON.stringify({ ...stock.empty(), version: 6, inventory }));
const history = { id: 'invoice:synthetic:1', item: towel.id, kind: 'history', date: day, qty: 17, amount: 42500, supplier: 'Synthetic supplier', reference: 'EXAMPLE' };
copied.inventory.events.push(history);
const restored = stock.validate(copied).inventory;
const level = stock.stockLevels(restored).get(towel.id);
assert.equal(level.available, 2);
assert.equal(towel.minimum - level.available, 6);
assert.deepEqual(stock.stockReconciliation(towel, level), {
  received: 20, retiredOnRecord: 0, difference: 12
});
assert.equal(level.retired, null);
const retirement = {
  id: 'retirement-test', item: towel.id, kind: 'retire', date: day, qty: 2,
  reason: 'Worn', unit: ''
};
restored.events.push(retirement);
const logged = stock.stockLevels(restored).get(towel.id);
assert.equal(logged.retired, null);
assert.deepEqual(stock.stockReconciliation(towel, logged), {
  received: 20, retiredOnRecord: 2, difference: 12
});
restored.events.push({
  id: 'confirm-test', item: towel.id, kind: 'count', date: day, qty: 2,
  inUse: 4, retired: 14
});
assert.deepEqual(stock.stockReconciliation(towel, stock.stockLevels(restored).get(towel.id)), {
  received: 20, retiredOnRecord: 14, difference: 0
});
assert.equal(stock.stockReconciliation(towel, { ...logged, inUse: null }).difference, null);
copied.inventory.events.push({ ...history, id: 'invoice:synthetic:2', kind: 'purchase', qty: 4, amount: 10000 });
assert.equal(stock.stockLevels(stock.validate(copied).inventory).get(towel.id).available, 6);
delete copied.inventory.items[0].otherReceived;
assert.equal(stock.validate(copied).inventory.items[0].otherReceived, 0);
console.log('Inventory openings, target, history vs receipts, retirement estimate and older inventory backup verified.');
