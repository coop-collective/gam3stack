import { readRouteResult, routeResultFormat } from './route-format.mjs';

function nextFrame() {
  return new Promise((resolve, reject) => {
    const deadline = setTimeout(() => {
      cancelAnimationFrame(frame);
      reject(new Error('The browser stopped scheduling route frames'));
    }, 45_000);
    const frame = requestAnimationFrame(time => {
      clearTimeout(deadline);
      resolve(time);
    });
  });
}

export async function runRoute(route, { renderer, scene, camera, updateStream, observeTerrain, placeCamera, status, settings }) {
  const gl = renderer?.getContext();
  const debug = gl?.getExtension('WEBGL_debug_renderer_info');
  const device = gl ? gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) || 'WebGL 2' : 'headless';
  const software = /swiftshader|llvmpipe|lavapipe|softpipe|software rasterizer/i.test(device);
  const timer = software ? null : gl?.getExtension('EXT_disjoint_timer_query_webgl2');
  const queries = [];
  const stops = [];
  const render = () => renderer?.render(scene, camera);
  function update() {
    if (gl?.isContextLost()) throw new Error('The WebGL context was lost during the route');
    const state = updateStream();
    if (state.problems.length) throw new Error(state.problems.join(' | '));
    return state;
  }

  async function travelBetween(from, to, previousTime) {
    const frameMs = [];
    const observerTerrain = observeTerrain && { checked: 0, missing: 0 };
    const direction = to.target.map((value, axis) => value - to.eye[axis]);
    let minTerrain = Infinity, maxTerrain = 0, pendingFrames = 0;
    status.textContent = `Flying · ${to.id}`;
    for (let frame = 1; frame <= to.travelFrames; frame++) {
      const time = await nextFrame();
      const eye = frame === to.travelFrames ? to.eye :
        from.eye.map((value, axis) => value + (to.eye[axis] - value) * frame / to.travelFrames);
      placeCamera({ id: to.id, eye, target: eye.map((value, axis) => value + direction[axis]) });
      const state = update();
      if (observerTerrain) {
        const { checked, missing } = observeTerrain();
        observerTerrain.checked += checked;
        observerTerrain.missing += missing;
      }
      const terrain = state.fine + state.coarse + (state.horizonCells ?? 0);
      minTerrain = Math.min(minTerrain, terrain);
      maxTerrain = Math.max(maxTerrain, terrain);
      if (state.pending || state.prepared) pendingFrames++;
      frameMs.push(time - previousTime);
      previousTime = time;
      render();
    }
    return { frameMs, minTerrain, maxTerrain, pendingFrames, ...(observerTerrain && { observerTerrain }) };
  }

  try {
    let time;
    for (const [index, stop] of route.stops.entries()) {
      const travel = stop.travelFrames ? await travelBetween(route.stops[index - 1], stop, time) : undefined;
      placeCamera(stop);
      status.textContent = `Route · ${stop.id}`;
      const started = performance.now();
      let state;
      for (;;) {
        time = await nextFrame();
        state = update();
        const outsideReady = stop.id !== 'outside' ||
          state.fine + state.coarse + (state.horizonPages ?? 0) + (state.closeFoliage ?? 0) === 0;
        if (!state.pending && !state.prepared && outsideReady) break;
        if (performance.now() - started >= 90_000) throw new Error(`Ravine route did not settle at ${stop.id}`);
        if (settings.drawWhileLoading) render();
      }
      const settleMs = performance.now() - started;
      render();
      const frameMs = [];
      const updateMs = [];
      let previous = time;
      for (let index = 0; index < route.sampleFrames; index++) {
        time = await nextFrame();
        const updateStarted = performance.now();
        state = update();
        updateMs.push(performance.now() - updateStarted);
        if (state.pending || state.prepared) throw new Error(`Ravine streaming resumed at settled stop ${stop.id}`);
        frameMs.push(time - previous);
        previous = time;
        const query = timer && gl.createQuery();
        if (query) {
          queries.push({ query, stop: stops.length });
          gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
        }
        try { render(); }
        finally { if (query) gl.endQuery(timer.TIME_ELAPSED_EXT); }
      }
      stops.push({
        id: stop.id, fine: state.fine, medium: state.coarse, horizon: state.horizonCells ?? 0,
        close: state.closeFoliage ?? 0, settleMs, frameMs, updateMs, gpuMs: null,
        horizonPages: state.horizonPages ?? 0,
        horizonInstances: state.horizonCrowns ?? 0,
        horizonDrawCells: state.horizonDrawCells ?? 0,
        horizonDrawCrowns: state.horizonDrawCrowns ?? 0,
        ...(state.skylinePages !== undefined && { skylinePages: state.skylinePages }),
        ...(state.skylineDrawPages !== undefined && { skylineDrawPages: state.skylineDrawPages }),
        ...(state.skylineStands !== undefined && { skylineStands: state.skylineStands }),
        ...(state.skylineDrawStands !== undefined && { skylineDrawStands: state.skylineDrawStands }),
        drawCalls: renderer?.info.render.calls ?? null, triangles: renderer?.info.render.triangles ?? null,
        ...(observeTerrain && { observerTerrain: observeTerrain() }),
        ...(travel && { travel }),
      });
    }

    if (timer && queries.length === stops.length * route.sampleFrames) {
      const deadline = performance.now() + 2000;
      while (!gl.getParameter(timer.GPU_DISJOINT_EXT)) {
        if (queries.every(({ query }) => gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE))) {
          for (const stop of stops) stop.gpuMs = [];
          for (const { query, stop } of queries) {
            stops[stop].gpuMs.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
          }
          break;
        }
        if (performance.now() > deadline) break;
        await nextFrame();
      }
    }
  } finally {
    for (const { query } of queries) gl.deleteQuery(query);
  }

  return readRouteResult({
    format: routeResultFormat, engine: 'threejs', renderer: device, rendered: Boolean(renderer),
    packSha256: route.packSha256,
    viewport: gl ? [gl.drawingBufferWidth, gl.drawingBufferHeight] : null,
    settings: { ...settings, software, antialias: Boolean(gl?.getContextAttributes()?.antialias) },
    stops,
  }, route);
}
