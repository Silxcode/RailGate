RailGate data notes
===================

services.bin and alignments.bin are gzip-compressed JSON bundles adapted from
TrainRadar's public snapshot (20 December 2026):
- 12,352 train services and 8,411 stations in services.bin
- mapped railway track geometry in alignments.bin
- snapshot.json records the bundle version and dates

gates/manifest.json and gates/<state>.json are RailGate's generated nationwide
gate index: curated gates plus OpenStreetMap railway=level_crossing nodes
fetched at build time via Overpass, mapped to the nearest timetable station and
pre-mapped track legs. There are 29,853 gates across 30 states/UTs. The browser
loads the manifest and only the selected state's shard; it does not call
Overpass at runtime.

Sources and licences:
- Timetables and historical running-time summaries are derived from
  pjay-in/indian-railways-delays (Hugging Face), CC BY 4.0.
  https://huggingface.co/datasets/pjay-in/indian-railways-delays
- Railway tracks and station coordinates use OpenStreetMap data © OpenStreetMap
  contributors, available under the Open Database License (ODbL) 1.0.
  https://www.openstreetmap.org/copyright
- Base map tiles are served by OpenStreetMap.

Gate status shown in RailGate is an estimate from scheduled passages and local
reports, not an official railway signal. Always obey the warning signal and
gate keeper.
