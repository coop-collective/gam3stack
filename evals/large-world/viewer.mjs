import { ROUTE_STOPS, makeWorld, routePose } from './world.mjs';
import { createRenderer } from './render.mjs';

const get = (id) => document.getElementById(id);
const canvas = get('landscape');
const flight = get('flight');
const stop = get('stop');
const treeSelect = get('trees');
const grassSelect = get('grass');
const density = get('density');
const benchmark = get('benchmark');
const status = get('status');
const number = new Intl.NumberFormat('en-US');
const textNumber = (value, decimals) => value == null ? 'Unavailable' : value.toFixed(decimals);
const routeSeconds = 32;
const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
const query = new URLSearchParams(location.search);

for (const [index, stage] of ROUTE_STOPS.entries()) stop.add(new Option(stage.name, String(index)));
stop.value = ['0', '1', '2', '3'].includes(query.get('view')) ? query.get('view') : '2';
for (const [key, select] of [['trees', treeSelect], ['grass', grassSelect], ['density', density]]) {
  if ([...select.options].some(option => option.value === query.get(key))) select.value = query.get(key);
}
const resolution = query.get('size')?.match(/^(\d{3,4})x(\d{3,4})$/);
if (resolution) {
  const [, width, height] = resolution.map(Number);
  if (width <= 3840 && height <= 2160) {
    canvas.width = width;
    canvas.height = height;
    canvas.style.aspectRatio = `${width} / ${height}`;
  }
}

function currentSettings() {
  return { trees: treeSelect.value, grass: grassSelect.value };
}

function quantile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

function showCounts(plan, counters) {
  const keys = {
    cells: plan.counts.visibleCells,
    'mesh-count': plan.counts.treeMeshes,
    'card-count': plan.counts.treeCards,
    'blades-count': plan.counts.grassBlades,
    'draw-count': counters.drawCalls,
  };
  for (const [id, count] of Object.entries(keys)) get(id).textContent = number.format(count);
}

function showWorld(world) {
  get('world').textContent = `8.2 × 8.2 km · ${number.format(world.counts.trees)} trees`;
}

const controls = [flight, stop, treeSelect, grassSelect, density, benchmark];

try {
  const renderer = createRenderer(canvas);
  const software = /SwiftShader|llvmpipe|software|lavapipe/i.test(renderer.driver);
  const driverText = software ? 'WebGL 2 software renderer' : 'WebGL 2';
  const aspect = canvas.width / canvas.height;
  let world = makeWorld(42, Number(density.value));
  let progress = ROUTE_STOPS[Number(stop.value)].progress;
  let flying = false;
  let paused = false;
  let comparing = false;
  let previous = null;
  let nextPlanAt = 0;
  let request = 0;
  let plan;
  const options = () => currentSettings();
  const displayInfo = () => {
    status.textContent = `${driverText} · ${canvas.width} × ${canvas.height}${software ? ' · hardware timing unavailable' : ''}`;
  };
  showWorld(world);

  const schedule = () => {
    if (!request && !comparing) request = requestAnimationFrame(draw);
  };

  function draw(now) {
    request = 0;
    if (comparing) return;
    if (flying) {
      if (previous !== null) progress = Math.min(1, progress + Math.min(100, now - previous) / (routeSeconds * 1000));
      previous = now;
      if (progress === 1) stopFlight();
    }
    const pose = routePose(progress);
    if (!plan || now >= nextPlanAt) {
      plan = world.plan(pose.eye, pose.target, aspect, options());
      nextPlanAt = now + 180;
    }
    showCounts(plan, renderer.render(plan, pose, options(), flying ? now / 1000 : 0));
    if (flying) {
      const stage = ROUTE_STOPS.findLastIndex(entry => entry.progress <= progress);
      stop.value = String(stage);
      get('location').textContent = ROUTE_STOPS[stage].name;
      schedule();
    }
  }

  function stopFlight() {
    flying = false;
    paused = false;
    previous = null;
    flight.textContent = 'Fly route';
    if (progress === 1) {
      stop.value = String(ROUTE_STOPS.length - 1);
      get('location').textContent = ROUTE_STOPS.at(-1).name;
    }
  }

  flight.addEventListener('click', () => {
    if (flying) {
      stopFlight();
      paused = true;
      flight.textContent = 'Resume fly-by';
    } else {
      if (!paused) progress = 0;
      paused = false;
      flying = true;
      flight.textContent = 'Pause fly-by';
    }
    plan = undefined;
    schedule();
  });

  stop.addEventListener('change', () => {
    stopFlight();
    const stage = ROUTE_STOPS[Number(stop.value)];
    progress = stage.progress;
    get('location').textContent = stage.name;
    plan = undefined;
    schedule();
  });

  for (const select of [treeSelect, grassSelect, density]) {
    select.addEventListener('change', () => {
      if (select === density) {
        world = makeWorld(42, Number(density.value));
        showWorld(world);
      }
      plan = undefined;
      schedule();
    });
  }

  benchmark.addEventListener('click', async () => {
    stopFlight();
    comparing = true;
    for (const control of controls) control.disabled = true;
    try {
      const pose = routePose(progress);
      const candidates = [
        { trees: 'card', grass: 'dense' }, { trees: 'fitted', grass: 'dense' },
        { trees: 'card', grass: 'tiered' }, { trees: 'fitted', grass: 'tiered' },
      ].map(settings => ({
        settings, tag: `${settings.trees}/${settings.grass}`,
        plan: world.plan(pose.eye, pose.target, aspect, settings),
        frameTimes: [], gpuTimes: [], submitted: null,
      }));
      const collect = () => {
        for (const { tag, ms } of renderer.collect()) candidates.find(entry => entry.tag === tag)?.gpuTimes.push(ms);
      };

      // Reverse the second trial to spread out warmup and temperature effects.
      const passes = [...candidates, ...candidates.slice().reverse()];
      for (const [index, entry] of passes.entries()) {
        status.textContent = `Comparison ${index + 1} of ${passes.length} · ${entry.tag}`;
        let last = null;
        for (let frame = 0; frame <= 36; frame++) {
          const now = await nextFrame();
          if (frame >= 7 && last !== null) entry.frameTimes.push(now - last);
          last = now;
          collect();
          if (frame < 36) {
            const gpuTag = frame >= 6 && !software ? entry.tag : null;
            entry.submitted = renderer.render(entry.plan, pose, entry.settings, 0, gpuTag);
          }
        }
      }
      for (let i = 0; i < 4; i++) {
        await nextFrame();
        collect();
      }

      const tbody = get('results');
      tbody.replaceChildren();
      for (const entry of candidates) {
        const row = tbody.insertRow();
        const fields = [entry.settings.trees === 'fitted' ? 'Fitted strips' : 'Full cards',
          entry.settings.grass === 'tiered' ? 'Distance tiers' : 'Dense reference',
          number.format(entry.plan.counts.grassBlades), number.format(entry.submitted.cardTriangles),
          textNumber(quantile(entry.frameTimes, 0.99), 1), textNumber(quantile(entry.gpuTimes, 0.5), 2)];
        for (const field of fields) row.insertCell().textContent = field;
      }
      const gpuNote = !software && renderer.gpuTiming ? 'GPU results shown where timer samples were returned.' : 'GPU timers unavailable.';
      const position = `${get('location').textContent}, ${Math.round(progress * 100)}% of route`;
      get('report-context').textContent = `${position} · ${density.value}× trees · ${canvas.width} × ${canvas.height} · 60 frame intervals per variant · ${driverText}. Frame intervals can be display-capped. ${gpuNote}`;
      get('report').hidden = false;
      displayInfo();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      comparing = false;
      for (const control of controls) control.disabled = false;
      plan = undefined;
      schedule();
    }
  });

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    stopFlight();
    status.textContent = 'WebGL context lost. Reload the viewer to rebuild the scene.';
  });

  const pose = routePose(progress);
  plan = world.plan(pose.eye, pose.target, aspect, options());
  showCounts(plan, renderer.render(plan, pose, options(), 0));
  const error = renderer.error();
  if (error) throw new Error(`Initial WebGL draw failed (${error}).`);
  get('location').textContent = ROUTE_STOPS[Number(stop.value)].name;
  displayInfo();
  document.body.dataset.ready = 'true';
} catch (error) {
  for (const control of controls) control.disabled = true;
  status.textContent = error.message;
  document.body.dataset.ready = 'false';
  console.error(error);
}
