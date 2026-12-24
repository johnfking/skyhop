# Skyhop

Live amateur radio spots on a 3D globe: <https://johnfking.github.io/skyhop/>

- World view: a random 1% sample of all PSK Reporter spots.
- Search a callsign or four-character grid to see every new spot for it.
- Filter by band and mode.

Static page, no server, no build step. Test with `node --test`; serve locally with `python -m http.server`.

## Data and credit

Data from [PSK Reporter](https://pskreporter.info) by Philip Gladstone. Live spots from
[mqtt.pskreporter.info](https://mqtt.pskreporter.info) by Tom Fanning M0LTE.
Please read the feed's [terms of use](https://mqtt.pskreporter.info/#terms) before changing what the page subscribes to.
