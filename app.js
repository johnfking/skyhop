(function () {
  const BROKER = 'wss://mqtt.pskreporter.info:1886/mqtt';
  const BANDS = {
    '160m': '#8d6e63', '80m': '#ab47bc', '60m': '#7e57c2', '40m': '#5c6bc0', '30m': '#29b6f6',
    '20m': '#26a69a', '17m': '#9ccc65', '15m': '#ffee58', '12m': '#ffa726', '10m': '#ff7043',
    '6m': '#ec407a', '2m': '#ffffff', other: '#90a4ae',
  };
  const MAX_ARCS = 300;
  const MAX_SPOTS = 20000;
  const $ = (id) => document.getElementById(id);

  let search = { type: 'world', value: '' };
  let topics = [];
  let spots = [];
  let seen = new Set();
  let paused = false;
  let dirty = true;
  const hiddenBands = new Set();
  const modes = new Set();

  const bandKey = (band) => (band in BANDS ? band : 'other');
  const colorOf = (spot) => BANDS[bandKey(spot.band)];
  // World paths fade quickly; a single station's paths are kept longer.
  const arcLife = () => (search.type === 'world' ? 60e3 : 15 * 60e3);
  const statsWindow = () => 15 * 60e3;

  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const describe = (s) =>
    `${s.sender} → ${s.receiver} · ${s.band} ${s.mode}${s.snr === null ? '' : ` ${s.snr} dB`} · ` +
    `${Math.round(Spots.distanceKm(s.from, s.to))} km`;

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
      .arcColor(colorOf)
      .arcStroke(0.25)
      .arcAltitudeAutoScale(0.35)
      .arcDashLength(0.5)
      .arcDashGap(0.2)
      .arcDashAnimateTime(2500)
      .arcsTransitionDuration(0)
      .arcLabel((s) => escapeHtml(describe(s)))
      .pointLat('lat')
      .pointLng('lng')
      .pointColor('color')
      .pointAltitude(0.004)
      .pointRadius(0.25)
      .pointsMerge(true)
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

  function visible(spot) {
    const mode = $('mode').value;
    return !hiddenBands.has(bandKey(spot.band)) && (!mode || spot.mode === mode);
  }

  function fillList(id, rows) {
    $(id).replaceChildren(
      ...rows.map(([name, count]) => {
        const li = document.createElement('li');
        const left = document.createElement('span');
        const right = document.createElement('span');
        left.textContent = name;
        right.textContent = count;
        li.append(left, right);
        return li;
      })
    );
  }

  function render() {
    const now = Date.now();
    const before = spots.length;
    spots = spots.filter((s) => now - s.seenAt < statsWindow()).slice(-MAX_SPOTS);
    if (spots.length !== before) seen = new Set(spots.map((s) => s.id));

    const shown = spots.filter(visible);
    const arcs = shown.filter((s) => now - s.seenAt < arcLife()).slice(-MAX_ARCS);
    if (globe) {
      globe.arcsData(arcs);
      globe.pointsData(arcs.flatMap((s) => [
        { ...s.from, color: colorOf(s) },
        { ...s.to, color: colorOf(s) },
      ]));
    }

    $('count').textContent = shown.length.toLocaleString();
    let far = null;
    let farKm = 0;
    for (const s of shown) {
      const km = Spots.distanceKm(s.from, s.to);
      if (km > farKm) [far, farKm] = [s, km];
    }
    $('longest').textContent = far ? `Longest: ${describe(far)}` : '';
    fillList('senders', Spots.top(shown, (s) => s.sender, 6));
    fillList('receivers', Spots.top(shown, (s) => s.receiver, 6));
    fillList('modes', Spots.top(shown, (s) => s.mode, 5));
    $('latest').replaceChildren(
      ...shown.slice(-8).reverse().map((s) => {
        const li = document.createElement('li');
        li.style.setProperty('--c', colorOf(s));
        li.textContent = describe(s);
        return li;
      })
    );
    dirty = false;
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

  const client = mqtt.connect(BROKER, {
    clientId: `skyhop-web-${Math.random().toString(16).slice(2, 10)}`,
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
    if (!spot || seen.has(spot.id)) return;
    // Drop anything still arriving from the previous search.
    if (search.type === 'call' && spot.sender !== search.value && spot.receiver !== search.value) return;
    if (search.type === 'grid' && ![spot.senderGrid, spot.receiverGrid].some((g) => g.toUpperCase().startsWith(search.value))) return;
    seen.add(spot.id);
    spot.seenAt = Date.now();
    spots.push(spot);
    if (!modes.has(spot.mode)) {
      modes.add(spot.mode);
      $('mode').append(new Option(spot.mode));
    }
    dirty = true;
  });

  function watch(text) {
    const parsed = Spots.parseSearch(text);
    $('query').classList.toggle('bad', !parsed);
    if (!parsed) return;
    search = parsed;
    spots = [];
    seen = new Set();
    $('query').value = parsed.value;
    $('note').textContent =
      parsed.type === 'world'
        ? 'World view shows a random 1% of all spots.'
        : `Every new spot for ${parsed.value}. It can take a few minutes to fill.`;
    history.replaceState(null, '', parsed.value ? `#${encodeURIComponent(parsed.value)}` : location.pathname);
    if (client.connected) subscribe();
    render();
  }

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

  // Redraw at most once a second; also lets old paths expire.
  setInterval(() => {
    if (!paused) render();
  }, 1000);
})();
