// Run with: node --test
const test = require('node:test');
const assert = require('node:assert');
const S = require('./spots.js');

test('grid centres', () => {
  assert.deepStrictEqual(S.gridToLatLng('IO91'), { lat: 51.5, lng: -1 });
  const fine = S.gridToLatLng('FN31pr');
  assert.ok(Math.abs(fine.lat - 41.729) < 0.01 && Math.abs(fine.lng + 72.708) < 0.01);
  assert.strictEqual(S.gridToLatLng('UNKNOWN'), null);
});

test('search parsing rejects wildcards', () => {
  assert.strictEqual(S.parseSearch('').type, 'world');
  assert.strictEqual(S.parseSearch('em12').type, 'grid');
  assert.deepStrictEqual(S.parseSearch(' f/m0lte '), { type: 'call', value: 'F/M0LTE' });
  for (const bad of ['#', '+', 'AB#1', 'HELLO', '12345']) assert.strictEqual(S.parseSearch(bad), null);
});

test('topics', () => {
  assert.deepStrictEqual(S.topicsFor(S.parseSearch('F/M0LTE')), [
    'pskr/filter/v2/+/+/F.M0LTE/#',
    'pskr/filter/v2/+/+/+/F.M0LTE/#',
  ]);
  assert.strictEqual(S.topicsFor(S.parseSearch('IO91'))[1], 'pskr/filter/v2/+/+/+/+/+/IO91/#');
});

test('spot parsing', () => {
  const spot = S.parseSpot('{"sq":1,"f":14075528,"md":"FT8","rp":4,"sc":"PP2CS","sl":"GH53nw76","rc":"N9EAT","rl":"EN41WT","b":"20m"}');
  assert.strictEqual(spot.band, '20m');
  assert.ok(S.distanceKm(spot.from, spot.to) > 6000);
  assert.strictEqual(S.parseSpot('not json'), null);
  assert.strictEqual(S.parseSpot('{"sc":"A1A","rc":"B1B","sl":"UNKNOWN","rl":"IO91"}'), null);
});

test('top counts', () => {
  assert.deepStrictEqual(S.top(['a', 'b', 'b'], (x) => x, 1), [['b', 2]]);
});
