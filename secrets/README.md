# Tile worker (Cloudflare)

Configuration of the `osm-pmtiles` worker, which serves the PMTiles archive in the R2 bucket `pmtiles` on `tiles.geojson.app`. There are no secrets here, and not the worker's code either: it is Protomaps' own. It is deployed by hand.

How to deploy it, update the tiles and roll back: [docs/deployment.md](../docs/deployment.md#tiles-worker--r2). Also available as the `update-tiles` Claude Code skill.
