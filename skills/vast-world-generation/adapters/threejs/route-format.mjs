export const routeFormat = 'gam3-ravine-route-v1';
export const routeResultFormat = 'gam3-ravine-route-result-v1';

const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const point = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const milliseconds = value => Number.isFinite(value) && value >= 0;
const count = value => Number.isSafeInteger(value) && value >= 0;

export function readRoute(data) {
  const { format, packSha256, manifestSha256, sampleFrames = 8, stops } = data ?? {};
  if (format !== routeFormat || !hash(packSha256) ||
      (manifestSha256 !== undefined && !hash(manifestSha256)) ||
      !Number.isInteger(sampleFrames) || sampleFrames < 1 || sampleFrames > 120 ||
      !Array.isArray(stops) || !stops.length) throw new Error('Invalid ravine route');
  const ids = new Set();
  for (const stop of stops) {
    const { id, eye, target } = stop ?? {};
    if (typeof id !== 'string' || !id || ids.has(id) || !point(eye) || !point(target) ||
        eye.every((value, index) => value === target[index])) throw new Error(`Invalid ravine route stop ${id}`);
    ids.add(id);
  }
  return { ...data, sampleFrames };
}

export function readRouteResult(result, route) {
  const { format, packSha256, engine, renderer, rendered, stops } = result ?? {};
  if (format !== routeResultFormat || packSha256 !== route.packSha256 ||
      typeof engine !== 'string' || !engine || typeof renderer !== 'string' || !renderer ||
      typeof rendered !== 'boolean' || !Array.isArray(stops) || stops.length !== route.stops.length) {
    throw new Error('Result does not describe the supplied ravine route');
  }
  for (const [index, stop] of stops.entries()) {
    const { id, fine, medium, horizon, close, settleMs, frameMs, updateMs, gpuMs } = stop ?? {};
    if (id !== route.stops[index].id || ![fine, medium, horizon, close].every(count) ||
        !milliseconds(settleMs) || !Array.isArray(frameMs) || frameMs.length !== route.sampleFrames ||
        !frameMs.every(milliseconds) ||
        (updateMs != null && (!Array.isArray(updateMs) || updateMs.length !== frameMs.length ||
          !updateMs.every(milliseconds))) ||
        (gpuMs != null && (!rendered || !Array.isArray(gpuMs) || gpuMs.length !== frameMs.length ||
          !gpuMs.every(milliseconds)))) throw new Error(`Invalid ravine route result at stop ${index + 1}`);
    if (id === 'outside' && fine + medium + horizon + close !== 0) {
      throw new Error('Ravine route did not evict the entire world outside the pack');
    }
  }
  return result;
}
