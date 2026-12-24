// Pure helpers for PSK Reporter MQTT spots. Works in the browser and in Node tests.
(function (root) {
  const FEED = 'pskr/filter';

  // Centre of a Maidenhead locator (4, 6 or more characters), or null.
  function gridToLatLng(grid) {
    const m = /^([A-R]{2})(\d{2})([A-X]{2})?/i.exec(grid || '');
    if (!m) return null;
    const field = m[1].toUpperCase();
    let lng = (field.charCodeAt(0) - 65) * 20 - 180 + Number(m[2][0]) * 2;
    let lat = (field.charCodeAt(1) - 65) * 10 - 90 + Number(m[2][1]);
    if (m[3]) {
      const sub = m[3].toUpperCase();
      lng += (sub.charCodeAt(0) - 65) / 12 + 1 / 24;
      lat += (sub.charCodeAt(1) - 65) / 24 + 1 / 48;
    } else {
      lng += 1;
      lat += 0.5;
    }
    return { lat, lng };
  }

  // What the user typed -> {type, value}. Empty means the world sample;
  // null means it is neither a callsign nor a grid.
  function parseSearch(text) {
    const value = String(text || '').trim().toUpperCase();
    if (!value) return { type: 'world', value: '' };
    if (/^[A-R]{2}\d{2}$/.test(value)) return { type: 'grid', value };
    if (/^[A-Z0-9/]{3,15}$/.test(value) && /\d/.test(value) && /[A-Z]/.test(value)) {
      return { type: 'call', value };
    }
    return null;
  }

  // Topic order: band/mode/sender/receiver/sender grid/receiver grid/...
  function topicsFor(search) {
    if (search.type === 'call') {
      const call = search.value.replace(/\//g, '.');
      return [`${FEED}/v2/+/+/${call}/#`, `${FEED}/v2/+/+/+/${call}/#`];
    }
    if (search.type === 'grid') {
      return [`${FEED}/v2/+/+/+/+/${search.value}/#`, `${FEED}/v2/+/+/+/+/+/${search.value}/#`];
    }
    return [`${FEED}/v2raw_1pc/#`];
  }

  // One MQTT payload -> spot, or null if it cannot be drawn.
  function parseSpot(payload) {
    let raw;
    try {
      raw = JSON.parse(payload);
    } catch {
      return null;
    }
    if (!raw || !raw.sc || !raw.rc) return null;
    const from = gridToLatLng(raw.sl);
    const to = gridToLatLng(raw.rl);
    if (!from || !to) return null;
    return {
      id: raw.sq,
      sender: String(raw.sc),
      receiver: String(raw.rc),
      senderGrid: String(raw.sl),
      receiverGrid: String(raw.rl),
      band: String(raw.b || '?'),
      mode: String(raw.md || '?'),
      snr: Number.isFinite(raw.rp) ? raw.rp : null,
      hz: Number(raw.f) || 0,
      from,
      to,
    };
  }

  // Great-circle distance in km.
  function distanceKm(a, b) {
    const rad = Math.PI / 180;
    const h =
      Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  // [[key, count], ...] for the most common keys.
  function top(items, keyOf, limit) {
    const counts = new Map();
    for (const item of items) {
      const key = keyOf(item);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, limit);
  }

  const api = { gridToLatLng, parseSearch, topicsFor, parseSpot, distanceKm, top };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Spots = api;
})(this);
