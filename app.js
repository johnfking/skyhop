(function () {
  const BROKER = 'wss://mqtt.pskreporter.info:1886/mqtt';
  const BANDS = {
    '160m': '#8d6e63', '80m': '#ab47bc', '60m': '#7e57c2', '40m': '#5c6bc0', '30m': '#29b6f6',
    '20m': '#26a69a', '17m': '#9ccc65', '15m': '#ffee58', '12m': '#ffa726', '10m': '#ff7043',
    '6m': '#ec407a', '2m': '#ffffff', other: '#90a4ae',
  };
  const DX_URL = 'wss://ws.g7vrd.co.uk/dx/websocket';
  const POTA_URL = 'https://api.pota.app/spot/activator';
  const MINUTE = 60e3;
  const MAX_ARCS = 600;
  const MAX_SPOTS = 20000;
  const MAX_DX = 200;
  const DX_LIFE = 15 * MINUTE;
  const POTA_LIFE = 30 * MINUTE;
  const $ = (id) => document.getElementById(id);

  let search = { type: 'world', value: '' };
  let topics = [];
  // One entry per pair and band (PSK), station and band (DX), activator and park (POTA).
  const spots = new Map();
  const dxSpots = new Map();
  let potaSpots = new Map();
  const layers = { psk: true, dx: true, pota: true };
  const directions = { heardBy: true, hearing: true };
  let paused = false;
  const hiddenBands = new Set();
  const modes = new Set();

  const bandKey = (band) => (band in BANDS ? band : 'other');
  const colorOf = (spot) => BANDS[bandKey(spot.band)];
  // A line is drawn briefly when its report arrives; the station dots stay on
  // longer to show coverage. The busy world view keeps both for less time.
  const lineLife = () => (search.type === 'world' ? 30e3 : 90e3);
  const dotLife = () => (search.type === 'world' ? 5 : 15) * MINUTE;
  // Reports older than this on arrival only get dots. Many arrive minutes late.
  const LINE_MAX_AGE = 5 * MINUTE;
  const statsWindow = 15 * MINUTE;

  const faded = (hex, alpha) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${(Math.round(alpha * 20) / 20).toFixed(2)})`;
  };
  const ago = (time) => {
    const minutes = Math.floor((Date.now() - time) / MINUTE);
    return minutes < 1 ? 'just now' : `${minutes} min ago`;
  };


  // What the hover card shows: a heading and [label, value] rows.
  function cardFor(item) {
    if (item.kind === 'station') {
      return {
        title: item.call,
        color: item.color,
        rows: [
          ['Grid', item.grid],
          ['Hearing', item.hears.size ? [...item.hears].slice(0, 6).join(', ') : ''],
          ['Heard by', item.heardBy.size ? [...item.heardBy].slice(0, 6).join(', ') : ''],
        ],
      };
    }
    if (item.kind === 'dx') {
      return {
        title: `DX  ${item.call}`,
        color: '#ff5ce1',
        rows: [
          ['Frequency', `${item.khz.toFixed(1)} kHz`],
          ['Band', `${item.band} ${item.mode}`],
          ['Spotted by', item.spotter],
          ['Note', item.note],
          ['When', ago(item.time)],
        ],
      };
    }
    if (item.kind === 'pota') {
      return {
        title: `POTA  ${item.call}`,
        color: '#7dff6b',
        rows: [
          ['Park', `${item.reference} ${item.park}`],
          ['Frequency', `${item.khz} kHz`],
          ['Band', `${item.band} ${item.mode}`],
          ['Spotted by', item.spotter],
          ['When', ago(item.time)],
        ],
      };
    }
    return {
      title: `${item.sender} → ${item.receiver}`,
      color: colorOf(item),
      rows: [
        ['Band', `${item.band} ${item.mode}`],
        ['Signal', item.snr === null ? '' : `${item.snr} dB`],
        ['Distance', `${Math.round(Spots.distanceKm(item.from, item.to)).toLocaleString()} km`],
        ['Frequency', item.hz ? `${(item.hz / 1000).toFixed(1)} kHz` : ''],
        ['Grids', `${item.senderGrid} → ${item.receiverGrid}`],
        ['Heard', ago(item.time)],
      ],
    };
  }

  // A marker under the pointer wins over whatever is on the globe beneath it.
  let markerHover = null;
  let globeHover = null;
  const pointer = { x: 0, y: 0 };

  function placeTip() {
    const tip = $('tip');
    const left = Math.min(pointer.x + 14, window.innerWidth - tip.offsetWidth - 8);
    let top = pointer.y + 14;
    if (top + tip.offsetHeight > window.innerHeight - 8) top = pointer.y - tip.offsetHeight - 14;
    tip.style.left = `${Math.max(8, left)}px`;
    tip.style.top = `${Math.max(8, top)}px`;
  }

  function showTip() {
    const item = markerHover || globeHover;
    const tip = $('tip');
    tip.hidden = !item;
    if (!item) return;
    const card = cardFor(item);
    const title = document.createElement('h3');
    title.textContent = card.title;
    const list = document.createElement('dl');
    for (const [label, value] of card.rows) {
      if (!String(value).trim()) continue;
      const term = document.createElement('dt');
      const detail = document.createElement('dd');
      term.textContent = label;
      detail.textContent = value;
      list.append(term, detail);
    }
    tip.style.setProperty('--c', card.color);
    tip.replaceChildren(title, list);
    placeTip();
  }

  for (const type of ['pointermove', 'pointerdown']) {
    window.addEventListener(type, (event) => {
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      if (!$('tip').hidden) placeTip();
    }, true);
  }

  // The DOM element for a DX or POTA marker. Text goes in the title, never as HTML.
  function markerElement(spot) {
    if (!spot.el) {
      spot.el = document.createElement('div');
      spot.el.append(document.createElement('i'));
      spot.el.className = `marker ${spot.kind}`;
      const show = () => {
        markerHover = spot;
        showTip();
      };
      spot.el.addEventListener('pointerenter', show);
      spot.el.addEventListener('click', show);
      spot.el.addEventListener('pointerleave', () => {
        markerHover = null;
        showTip();
      });
    }
    return spot.el;
  }

  function hoverGlobe(item) {
    globeHover = item || null;
    showTip();
  }

  // One dot per station, kept between redraws so hovering stays steady.
  let stations = new Map();
  function stationsFor(covered, now, life) {
    const next = new Map();
    const station = (call, grid, at, spot) => {
      let dot = next.get(call);
      if (!dot) {
        dot = stations.get(call) || { kind: 'station', call };
        Object.assign(dot, { grid, lat: at.lat, lng: at.lng, time: 0, hears: new Set(), heardBy: new Set() });
        next.set(call, dot);
      }
      if (spot.time >= dot.time) {
        dot.time = spot.time;
        dot.color = colorOf(spot);
        dot.shade = faded(dot.color, Spots.opacity(now - spot.time, life));
      }
      return dot;
    };
    for (const s of covered) {
      station(s.sender, s.senderGrid, s.from, s).heardBy.add(s.receiver);
      station(s.receiver, s.receiverGrid, s.to, s).hears.add(s.sender);
    }
    stations = next;
    return [...next.values()];
  }

  let globe = null;
  try {
    globe = Globe()($('globe'))
      .globeImageUrl('https://cdn.jsdelivr.net/npm/three-globe@2.45.7/example/img/earth-night.jpg')
      .backgroundColor('#05070d')
      .atmosphereColor('#4a7bd0')
      .arcStartLat((s) => s.from.lat)
      .arcStartLng((s) => s.from.lng)
      .arcEndLat((s) => s.to.lat)
      .arcEndLng((s) => s.to.lng)
      .arcColor((s) => s.color)
      .arcStroke(0.35)
      .arcAltitudeAutoScale(0.35)
      .arcDashLength(0.5)
      .arcDashGap(0.2)
      .arcDashAnimateTime(2500)
      .arcsTransitionDuration(0)
      .onArcHover(hoverGlobe)
      .onArcClick(hoverGlobe)
      .onPointHover(hoverGlobe)
      .onPointClick(hoverGlobe)
      .onGlobeClick(() => {
        markerHover = null;
        hoverGlobe(null);
      })
      .htmlElement(markerElement)
      .htmlAltitude(0.008)
      .pointLat('lat')
      .pointLng('lng')
      .pointColor('shade')
      .pointAltitude(0.004)
      .pointRadius(0.4)
      .pointsTransitionDuration(0);
    globe.pointOfView({ lat: 30, lng: -40, altitude: 2.2 });
    const resize = () => globe.width(window.innerWidth).height(window.innerHeight);
    window.addEventListener('resize', resize);
    resize();
  } catch (err) {
    $('globe').textContent = '';
    $('note').textContent = 'The globe needs WebGL. The lists still update.';
    console.error(err);
  }

  const bandShown = (spot) => !hiddenBands.has(bandKey(spot.band));
  const modeShown = (spot) => !$('mode').value || spot.mode === $('mode').value;

  const pathDirection = (s) =>
    Spots.directionShown(search, s.sender, s.senderGrid, s.receiver, s.receiverGrid, directions);
  // For a marker, the spotted station is the sender and the spotter the receiver.
  const markerDirection = (s) =>
    Spots.directionShown(search, s.call, s.grid, s.spotter, '', directions);

  function matchesSearch(spot) {
    if (search.type === 'call') return spot.call === search.value || spot.spotter === search.value;
    if (search.type === 'grid') return spot.kind === 'pota' && spot.grid.toUpperCase() === search.value;
    return true;
  }

  function toNode(part) {
    if (typeof part === 'string') return document.createTextNode(part);
    const parsed = Spots.parseSearch(part.call);
    if (!parsed || parsed.type !== 'call') return document.createTextNode(part.call);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'call';
    button.dataset.call = parsed.value;
    button.textContent = part.call;
    return button;
  }

  function fillList(id, rows, isCall) {
    $(id).replaceChildren(
      ...rows.map(([name, count]) => {
        const li = document.createElement('li');
        const left = document.createElement('span');
        const right = document.createElement('span');
        left.append(toNode(isCall ? { call: name } : name));
        right.textContent = count;
        li.append(left, right);
        return li;
      })
    );
  }

  function fillFeed(id, items, parts, color) {
    $(id).replaceChildren(
      ...items.map((s) => {
        const li = document.createElement('li');
        li.style.setProperty('--c', color(s));
        li.append(...[...parts(s), ` · ${ago(s.time)}`].map(toNode));
        return li;
      })
    );
  }

  // Lists are left alone while the pointer is on them, so rows do not move
  // or get replaced in the middle of a click.
  let listsHeld = false;
  const stats = $('stats');
  const hold = () => (listsHeld = true);
  const release = () => (listsHeld = false);
  stats.addEventListener('pointerenter', hold);
  stats.addEventListener('pointerdown', hold);
  stats.addEventListener('pointerleave', release);
  stats.addEventListener('pointercancel', release);
  stats.addEventListener('click', (event) => {
    const button = event.target.closest('button.call');
    if (!button) return;
    release();
    openPanel('');
    watch(button.dataset.call);
  });

  function prune(map, life, now) {
    for (const [key, spot] of map) if (now - spot.time >= life) map.delete(key);
  }

  // Newest first, limited to what the layer toggle, filters and search allow.
  function markersFor(map, on, filter, life, now) {
    if (!on) return [];
    const list = [...map.values()].filter(filter).sort((a, b) => b.time - a.time);
    for (const spot of list) {
      const el = markerElement(spot);
      el.firstChild.style.opacity = Spots.opacity(now - spot.time, life);
    }
    return list;
  }

  function render() {
    const now = Date.now();
    prune(spots, statsWindow, now);
    prune(dxSpots, DX_LIFE, now);
    prune(potaSpots, POTA_LIFE, now);

    const shown = layers.psk
      ? [...spots.values()].filter((s) => bandShown(s) && modeShown(s) && pathDirection(s)).sort((a, b) => a.time - b.time)
      : [];
    const life = dotLife();
    const covered = shown.filter((s) => now - s.time < life).slice(-MAX_ARCS);
    const drawn = lineLife();
    const arcs = covered.filter((s) => now - s.seen < drawn && s.seen - s.time < LINE_MAX_AGE);
    for (const s of arcs) s.color = faded(colorOf(s), Spots.opacity(now - s.seen, drawn));

    const dx = markersFor(dxSpots, layers.dx, (s) => bandShown(s) && matchesSearch(s) && markerDirection(s), DX_LIFE, now);
    const pota = markersFor(potaSpots, layers.pota, (s) => bandShown(s) && modeShown(s) && matchesSearch(s) && markerDirection(s), POTA_LIFE, now);

    if (globe) {
      globe.arcsData(arcs);
      globe.pointsData(stationsFor(covered, now, life));
      globe.htmlElementsData([...dx, ...pota]);
    }

    if (markerHover && !(markerHover.kind === 'dx' ? dx : pota).includes(markerHover)) markerHover = null;
    if (globeHover && !(globeHover.kind === 'station' ? [...stations.values()] : arcs).includes(globeHover)) globeHover = null;
    showTip();

    $('count').textContent = shown.length.toLocaleString();
    $('dxcount').textContent = dx.length;
    $('potacount').textContent = pota.length;
    if (!listsHeld) fillPanel(shown, dx, pota);
  }

  const pathParts = (s) => [
    { call: s.sender },
    ' → ',
    { call: s.receiver },
    ` · ${s.band} ${s.mode}${s.snr === null ? '' : ` ${s.snr} dB`} · ${Math.round(Spots.distanceKm(s.from, s.to))} km`,
  ];

  function fillPanel(shown, dx, pota) {
    let far = null;
    let farKm = 0;
    for (const s of shown) {
      const km = Spots.distanceKm(s.from, s.to);
      if (km > farKm) [far, farKm] = [s, km];
    }
    $('longest').replaceChildren(...(far ? ['Longest: ', ...pathParts(far)].map(toNode) : []));
    fillFeed('dxlist', dx.slice(0, 5), (s) => [{ call: s.call }, ` ${s.khz.toFixed(1)} kHz by `, { call: s.spotter }], () => '#ff5ce1');
    fillFeed('potalist', pota.slice(0, 5), (s) => [{ call: s.call }, ` ${s.reference} ${s.khz} ${s.mode}`], () => '#7dff6b');
    fillList('senders', Spots.top(shown, (s) => s.sender, 6), true);
    fillList('receivers', Spots.top(shown, (s) => s.receiver, 6), true);
    fillList('modes', Spots.top(shown, (s) => s.mode, 5));
    fillFeed('latest', shown.slice(-8).reverse(), pathParts, colorOf);
  }

  for (const [band, color] of Object.entries(BANDS)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = band;
    button.style.setProperty('--c', color);
    button.setAttribute('aria-pressed', 'true');
    button.onclick = () => {
      const off = !hiddenBands.delete(band);
      if (off) hiddenBands.add(band);
      button.classList.toggle('off', off);
      button.setAttribute('aria-pressed', String(!off));
      render();
    };
    $('bands').append(button);
  }
  $('mode').onchange = render;
  $('pause').onclick = () => {
    paused = !paused;
    $('pause').textContent = paused ? 'Resume' : 'Pause';
  };

  function addMode(mode) {
    if (mode && !modes.has(mode)) {
      modes.add(mode);
      $('mode').append(new Option(mode));
    }
  }

  // PSK Reporter over MQTT.
  const client = mqtt.connect(BROKER, {
    clientId: `skyking-web-${Math.random().toString(16).slice(2, 10)}`,
    keepalive: 60,
    reconnectPeriod: 3000,
    resubscribe: false,
  });

  function subscribe() {
    const next = Spots.topicsFor(search);
    if (topics.length) client.unsubscribe(topics);
    topics = next;
    client.subscribe(topics);
  }

  client.on('connect', () => {
    client.options.reconnectPeriod = 3000;
    $('status').textContent = 'Live';
    topics = [];
    subscribe();
  });
  client.on('reconnect', () => {
    // Back off so a struggling broker is not hammered.
    client.options.reconnectPeriod = Math.min(client.options.reconnectPeriod * 2, 120000);
  });
  client.on('close', () => ($('status').textContent = 'Disconnected, retrying…'));
  client.on('error', (err) => console.error(err));
  client.on('message', (topic, payload) => {
    if (paused) return;
    const spot = Spots.parseSpot(payload.toString());
    if (!spot) return;
    // Drop anything still arriving from the previous search.
    if (search.type === 'call' && spot.sender !== search.value && spot.receiver !== search.value) return;
    if (search.type === 'grid' && ![spot.senderGrid, spot.receiverGrid].some((g) => g.toUpperCase().startsWith(search.value))) return;
    const now = Date.now();
    spot.time = Math.min(spot.time || now, now);
    if (now - spot.time >= statsWindow) return;
    spot.seen = now;
    const key = `${spot.sender}|${spot.receiver}|${spot.band}`;
    const old = spots.get(key);
    if (!old) spots.set(key, spot);
    else if (spot.time > old.time) Object.assign(old, spot);
    if (spots.size > MAX_SPOTS) spots.delete(spots.keys().next().value);
    addMode(spot.mode);
  });

  // DX cluster spots: STOMP over a WebSocket.
  let dxSocket = null;
  let dxTimer = null;
  let dxWait = 5000;

  function openDx() {
    clearTimeout(dxTimer);
    const socket = new WebSocket(DX_URL);
    dxSocket = socket;
    socket.onopen = () => socket.send('CONNECT\naccept-version:1.2\nhost:ws.g7vrd.co.uk\nheart-beat:0,0\n\n\0');
    socket.onmessage = (event) => {
      for (const frame of Spots.stompFrames(event.data)) {
        if (frame.command === 'CONNECTED') {
          dxWait = 5000;
          socket.send('SUBSCRIBE\nid:0\ndestination:/topic/spots/v1\n\n\0');
        } else if (frame.command === 'MESSAGE' && !paused) {
          const spot = Spots.parseDx(frame.body);
          if (!spot) continue;
          spot.time = Math.min(spot.time || Date.now(), Date.now());
          const key = `${spot.call}|${spot.band}`;
          if (dxSpots.has(key)) Object.assign(dxSpots.get(key), spot);
          else dxSpots.set(key, spot);
          if (dxSpots.size > MAX_DX) dxSpots.delete(dxSpots.keys().next().value);
        }
      }
    };
    socket.onclose = () => {
      if (dxSocket !== socket || !layers.dx) return;
      dxTimer = setTimeout(openDx, dxWait);
      dxWait = Math.min(dxWait * 2, 120000);
    };
  }

  function closeDx() {
    clearTimeout(dxTimer);
    const socket = dxSocket;
    dxSocket = null;
    if (socket) socket.close();
  }

  // POTA activators: polled once a minute while the tab is visible.
  let potaFetched = 0;

  async function loadPota() {
    if (!layers.pota || paused || document.hidden || Date.now() - potaFetched < MINUTE) return;
    potaFetched = Date.now();
    try {
      const response = await fetch(POTA_URL);
      if (!response.ok) throw new Error(`POTA replied ${response.status}`);
      const next = new Map();
      for (const item of await response.json()) {
        const spot = Spots.parsePota(item);
        if (!spot) continue;
        const key = `${spot.call}|${spot.reference}`;
        next.set(key, potaSpots.has(key) ? Object.assign(potaSpots.get(key), spot) : spot);
        addMode(spot.mode);
      }
      potaSpots = next;
    } catch (err) {
      console.error(err);
    }
  }

  for (const name of Object.keys(layers)) {
    $(`layer-${name}`).onchange = (event) => {
      layers[name] = event.target.checked;
      if (name === 'dx') layers.dx ? openDx() : closeDx();
      if (name === 'pota') loadPota();
      render();
    };
    layers[name] = $(`layer-${name}`).checked;
  }

  // Phone layout: one menu open at a time, or none.
  const tabs = [...document.querySelectorAll('#tabs button')];
  function openPanel(name) {
    for (const tab of tabs) {
      const open = tab.dataset.panel === name;
      tab.setAttribute('aria-expanded', String(open));
      document.body.classList.toggle(`show-${tab.dataset.panel}`, open);
    }
  }
  for (const tab of tabs) {
    tab.onclick = () => openPanel(tab.getAttribute('aria-expanded') === 'true' ? '' : tab.dataset.panel);
  }
  // Touching the globe closes the menu.
  $('globe').addEventListener('pointerdown', () => openPanel(''));

  for (const [name, id] of [['heardBy', 'dir-heardby'], ['hearing', 'dir-hearing']]) {
    $(id).onchange = () => {
      directions[name] = $(id).checked;
      render();
    };
    directions[name] = $(id).checked;
  }

  function watch(text) {
    const parsed = Spots.parseSearch(text);
    $('query').classList.toggle('bad', !parsed);
    if (!parsed) return;
    search = parsed;
    for (const [key, spot] of spots) {
      const match =
        (parsed.type === 'call' && (spot.sender === parsed.value || spot.receiver === parsed.value)) ||
        (parsed.type === 'grid' && [spot.senderGrid, spot.receiverGrid].some((g) => g.toUpperCase().startsWith(parsed.value)));
      if (!match) spots.delete(key);
    }
    $('query').value = parsed.value;
    $('clear').hidden = !parsed.value;
    $('direction').hidden = parsed.type === 'world';
    $('note').textContent =
      parsed.type === 'world'
        ? 'World view shows a random 1% of all PSK spots.'
        : parsed.type === 'call'
          ? `Every new spot for ${parsed.value}. It can take a few minutes to fill.`
          : `PSK and POTA spots in ${parsed.value}. DX spots have no grid, so they are hidden.`;
    history.replaceState(null, '', parsed.value ? `#${encodeURIComponent(parsed.value)}` : location.pathname);
    if (client.connected) subscribe();
    render();
  }

  $('query').oninput = () => {
    $('clear').hidden = !$('query').value;
    $('query').classList.remove('bad');
  };

  // Empties the box, and leaves a callsign or grid search for the world view.
  $('clear').onclick = () => {
    if (search.type !== 'world') watch('');
    $('query').value = '';
    $('query').oninput();
    $('query').focus();
  };

  $('search').onsubmit = (e) => {
    e.preventDefault();
    watch($('query').value);
  };

  let start = '';
  try {
    start = decodeURIComponent(location.hash.slice(1));
  } catch {
    // A malformed link just shows the world view.
  }
  watch(start);
  if (!Spots.parseSearch(start)) watch('');
  if (layers.dx) openDx();
  loadPota();

  // Redraw once a second; also dims and expires old lines.
  setInterval(() => {
    loadPota();
    if (!paused) render();
  }, 1000);
})();
