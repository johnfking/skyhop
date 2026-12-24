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

test('callsigns with a suffix can be searched', () => {
  assert.strictEqual(S.parseSearch('K9TRV-2').type, 'call');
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

test('spot time prefers transmission time', () => {
  const spot = S.parseSpot('{"sq":1,"t":200,"t_tx":100,"sc":"A1A","sl":"IO91","rc":"B1B","rl":"JN58"}');
  assert.strictEqual(spot.time, 100000);
});

test('band from kHz', () => {
  assert.strictEqual(S.bandOf(10121.5), '30m');
  assert.strictEqual(S.bandOf(12345), 'other');
});

test('DX spot needs a position', () => {
  const dx = S.parseDx('{"ts":"2026-12-24T21:57:12Z","source":{"callsign":"KD5UYZ"},"remote":{"callsign":"W1AW/1","lat":41.7,"lon":-71.9},"hz":14243000,"band":"20m","mode":null}');
  assert.deepStrictEqual([dx.call, dx.spotter, dx.khz, dx.mode], ['W1AW/1', 'KD5UYZ', 14243, '']);
  assert.strictEqual(S.parseDx('{"remote":{"callsign":"X1X","lat":null,"lon":null}}'), null);
});

test('POTA spot', () => {
  const p = S.parsePota({ activator: 'KO4YIN', frequency: '18100', mode: 'FT8', reference: 'US-2987', spotter: 'NT6Q-#', spotTime: '2026-12-24T21:48:33', latitude: 26.18, longitude: -98.38 });
  assert.deepStrictEqual([p.band, p.spotter, p.time], ['17m', 'NT6Q', Date.UTC(2026, 11, 24, 21, 48, 33)]);
  assert.strictEqual(S.parsePota({ activator: 'A', invalid: true, latitude: 0, longitude: 0 }), null);
});

test('STOMP frames', () => {
  assert.deepStrictEqual(S.stompFrames('MESSAGE\ndestination:/x\n\n{"a":1}\0'), [{ command: 'MESSAGE', body: '{"a":1}' }]);
  assert.deepStrictEqual(S.stompFrames('\n'), []);
});

test('opacity falls with age', () => {
  assert.strictEqual(S.opacity(0, 100), 1);
  assert.ok(Math.abs(S.opacity(500, 100) - 0.15) < 1e-9);
});

test('direction switches', () => {
  const call = S.parseSearch('A1A');
  const only = (heardBy, hearing) => ({ heardBy, hearing });
  assert.strictEqual(S.directionShown(call, 'A1A', 'IO91', 'B1B', 'JN58', only(true, false)), true);
  assert.strictEqual(S.directionShown(call, 'A1A', 'IO91', 'B1B', 'JN58', only(false, true)), false);
  assert.strictEqual(S.directionShown(call, 'B1B', 'JN58', 'A1A', 'IO91', only(false, true)), true);
  assert.strictEqual(S.directionShown(S.parseSearch('JN58'), 'B1B', 'JN58ab', 'A1A', 'IO91', only(true, false)), true);
  assert.strictEqual(S.directionShown(S.parseSearch(''), 'A1A', '', 'B1B', '', only(false, false)), true);
});
