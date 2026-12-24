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
    if (/^[A-Z0-9/-]{3,15}$/.test(value) && /\d/.test(value) && /[A-Z]/.test(value)) {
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
      // When the signal was sent, or failing that when the receiver reported it.
      time: (Number(raw.t_tx || raw.t) || 0) * 1000,
      from,
      to,
    };
  }

  const BAND_EDGES = [
    ['160m', 1800, 2000], ['80m', 3500, 4000], ['60m', 5250, 5450], ['40m', 7000, 7300],
    ['30m', 10100, 10150], ['20m', 14000, 14350], ['17m', 18068, 18168], ['15m', 21000, 21450],
    ['12m', 24890, 24990], ['10m', 28000, 29700], ['6m', 50000, 54000], ['2m', 144000, 148000],
  ];

  function bandOf(khz) {
    const hit = BAND_EDGES.find(([, low, high]) => khz >= low && khz <= high);
    return hit ? hit[0] : 'other';
  }

  const isPlace = (lat, lng) =>
    Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

  // One G7VRD DX cluster message -> marker on the spotted station, or null.
  function parseDx(body) {
    let raw;
    try {
      raw = JSON.parse(body);
    } catch {
      return null;
    }
    const dx = raw && raw.remote;
    if (!dx || !dx.callsign || !isPlace(dx.lat, dx.lon)) return null;
    return {
      kind: 'dx',
      call: String(dx.callsign),
      spotter: String((raw.source && raw.source.callsign) || '?'),
      khz: (Number(raw.hz) || 0) / 1000,
      band: String(raw.band || bandOf((Number(raw.hz) || 0) / 1000)),
      mode: raw.mode ? String(raw.mode) : '',
      note: String(raw.note || ''),
      time: Date.parse(raw.ts) || 0,
      lat: dx.lat,
      lng: dx.lon,
    };
  }

  // One entry of the POTA activator list -> marker on the park, or null.
  function parsePota(raw) {
    if (!raw || !raw.activator || raw.invalid || !isPlace(raw.latitude, raw.longitude)) return null;
    const khz = Number(raw.frequency) || 0;
    return {
      kind: 'pota',
      call: String(raw.activator),
      spotter: String(raw.spotter || '?').replace(/-#$/, ''),
      reference: String(raw.reference || ''),
      park: String(raw.name || raw.parkName || ''),
      grid: String(raw.grid4 || ''),
      khz,
      band: bandOf(khz),
      mode: String(raw.mode || ''),
      // The API gives UTC without a zone suffix.
      time: Date.parse(`${raw.spotTime}Z`) || 0,
      lat: raw.latitude,
      lng: raw.longitude,
    };
  }

  // Whether a report passes the direction switches. "heardBy" is the watched
  // station or grid being received; "hearing" is it doing the receiving.
  // The world view has no watched station, so everything passes.
  function directionShown(search, sender, senderGrid, receiver, receiverGrid, show) {
    if (search.type === 'world') return true;
    const matches = (call, grid) =>
      search.type === 'call'
        ? String(call || '').toUpperCase() === search.value
        : String(grid || '').toUpperCase().startsWith(search.value);
    return (show.heardBy && matches(sender, senderGrid)) || (show.hearing && matches(receiver, receiverGrid));
  }

  // Complete STOMP frames in one WebSocket message.
  function stompFrames(data) {
    return String(data)
      .split('\0')
      .map((part) => part.replace(/^[\r\n]+/, ''))
      .filter(Boolean)
      .map((part) => {
        const gap = part.indexOf('\n\n');
        return {
          command: part.split('\n', 1)[0].trim(),
          body: gap < 0 ? '' : part.slice(gap + 2),
        };
      });
  }

  // 1 when new, falling to 0.15 at the end of its life.
  function opacity(age, life) {
    const used = Math.min(1, Math.max(0, age / life));
    return 1 - 0.85 * used;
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

  const api = { gridToLatLng, parseSearch, topicsFor, parseSpot, bandOf, parseDx, parsePota, stompFrames, directionShown, opacity, distanceKm, top };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Spots = api;
})(this);
