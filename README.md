# Skyking

Live amateur radio spots on a 3D globe: <https://johnfking.github.io/skyking/>

- World view: a random 1% sample of all PSK Reporter spots.
- Search a callsign or four-character grid to see every new spot for it.
- Filter by band and mode.
- Layers for DX cluster spots and Parks on the Air activators, each with a toggle.
- A PSK line shows briefly when its report arrives (30 s in the world view, 90 s for a callsign or grid).
  Station dots stay longer to show coverage (5 min, or 15 min for a search).
- Lines, dots and markers dim as they age.

Static page, no server, no build step. Test with `node --test`; serve locally with `python -m http.server`.

## Data and credit

Data from [PSK Reporter](https://pskreporter.info) by Philip Gladstone. Live spots from
[mqtt.pskreporter.info](https://mqtt.pskreporter.info) by Tom Fanning M0LTE.
DX spots from [ws.g7vrd.co.uk](https://ws.g7vrd.co.uk); park spots from [POTA](https://pota.app).
Please read the feed's [terms of use](https://mqtt.pskreporter.info/#terms) before changing what the page subscribes to.
