// Spherical spatial hash over unit directions, built for a globe:
// lat/lon bins with linked-list buckets in preallocated Int32Arrays, so
// rebuild + query allocate nothing. Queries test an angular bounding cap
// (a superset of the true cap) and let the caller apply an exact test.
export function createSphericalGrid({ latBins = 36, lonBins = 72, capacity = 256 } = {}) {
  const heads = new Int32Array(latBins * lonBins).fill(-1); // -1 = empty bin
  const next = new Int32Array(capacity);
  const cellLat = Math.PI / latBins;
  const cellLon = (Math.PI * 2) / lonBins;

  function binOf(x, y, z) {
    const lat = Math.asin(Math.max(-1, Math.min(1, y)));
    let lon = Math.atan2(z, x);
    if (lon < 0) lon += Math.PI * 2;
    let iy = Math.floor((lat + Math.PI / 2) / cellLat);
    if (iy < 0) iy = 0; else if (iy >= latBins) iy = latBins - 1;
    let ix = Math.floor(lon / cellLon);
    if (ix >= lonBins) ix = lonBins - 1;
    return iy * lonBins + ix;
  }

  // positions: Float32Array of unit directions, 3 per entity, count entities.
  function rebuild(positions, count) {
    heads.fill(-1);
    const n = Math.min(count, capacity);
    for (let i = 0; i < n; i++) {
      const b = binOf(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
      next[i] = heads[b];
      heads[b] = i;
    }
  }

  // Visit every entity in bins overlapping the cap of `angleRad` around unit
  // vector (x, y, z). Includes possible false positives near the cap edge;
  // the callback must apply its exact test. Radius must be < ~1.2 rad.
  function queryRadius(x, y, z, angleRad, callback) {
    const lat = Math.asin(Math.max(-1, Math.min(1, y)));
    const lon = Math.atan2(z, x);
    const latStep = cellLat;
    const iy0 = Math.max(0, Math.floor((lat - angleRad + Math.PI / 2) / latStep));
    const iy1 = Math.min(latBins - 1, Math.floor((lat + angleRad + Math.PI / 2) / latStep));
    const cosLat = Math.cos(lat);
    // Superset lon bound; full circle near the poles.
    let lonSpan;
    if (Math.abs(cosLat) < 1e-3) lonSpan = Math.PI * 2;
    else lonSpan = Math.asin(Math.min(1, Math.sin(angleRad) / Math.abs(cosLat))) + cellLon;
    const ixCount = lonSpan >= Math.PI ? lonBins : Math.max(1, Math.ceil((lonSpan * 2) / cellLon));
    const ixStart = Math.floor((lon - lonSpan + Math.PI * 2) / cellLon);
    for (let iy = iy0; iy <= iy1; iy++) {
      for (let k = 0; k < ixCount; k++) {
        let ix = (ixStart + k) % lonBins;
        if (ix < 0) ix += lonBins;
        let i = heads[iy * lonBins + ix];
        while (i !== -1) {
          callback(i);
          i = next[i];
        }
      }
    }
  }

  return { rebuild, queryRadius, binOf };
}
