# RailGate notices

RailGate is an independent project for checking railway gate status and upcoming
trains at level crossings in India.

## Open-source code

- The local timetable and track matching core in `js/core/` and the schedule
  service in `js/services/scheduleService.js` are adapted from
  [TrainRadar](https://github.com/CodeSarthak/trainradar), used under the MIT
  License. Copyright belongs to the TrainRadar author, Sarthak Aggarwal.
- RailGate's own application code is released under the ISC License.

## Data and map sources

- Train timetables and historical running-time summaries are derived from
  [pjay-in/indian-railways-delays](https://huggingface.co/datasets/pjay-in/indian-railways-delays),
  licensed under CC BY 4.0.
- Railway track geometry, station locations, OpenStreetMap level-crossing data
  (fetched at build time into `public/data/gates/`) and base map tiles are
  © OpenStreetMap contributors, available under the Open Database License
  (ODbL). Gate index data is refreshed from the public Overpass API.
- Map tiles are rendered by OpenStreetMap. See
  https://www.openstreetmap.org/copyright.

## Estimates, not official signals

Gate status is estimated from scheduled train passages and local user reports.
It is not an official railway signal, gate-keeper feed, or guaranteed live
status. Always obey the railway warning signal and gate keeper.
