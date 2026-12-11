import { paletteHeights } from './format.mjs';

export function pickCloseTrees(position, tiles, { cellSizeM, enterM, exitM, limit }) {
  const candidates = [];
  for (const tile of tiles) {
    const x = tile.x * cellSizeM;
    const z = tile.z * cellSizeM;
    if (position.x < x - exitM || position.x > x + cellSizeM + exitM ||
        position.z < z - exitM || position.z > z + cellSizeM + exitM) continue;
    for (const [slot, layer] of tile.layers) {
      const { poses, shown } = layer;
      for (let at = 0; at < poses.length; at += 5) {
        const index = at / 5;
        const range = shown.has(index) ? exitM : enterM;
        const bottom = poses[at + 1];
        const top = bottom + poses[at + 4] * paletteHeights[slot];
        const dy = Math.max(bottom - position.y, 0, position.y - top);
        const distance = (x + poses[at] - position.x) ** 2 + dy ** 2 + (z + poses[at + 2] - position.z) ** 2;
        if (distance <= range * range) candidates.push({ tile, slot, index, distance });
      }
    }
  }
  candidates.sort((a, b) => a.distance - b.distance || a.tile.x - b.tile.x || a.tile.z - b.tile.z ||
    a.slot - b.slot || a.index - b.index);
  return candidates.slice(0, limit);
}

// Keep the cards for all unselected trees in a contiguous draw range in their original order.
export function keepCardMatrices(original, target, removed) {
  let write = 0;
  let read = 0;
  for (const index of removed) {
    const end = index * 16;
    target.set(original.subarray(read, end), write);
    write += end - read;
    read = end + 16;
  }
  target.set(original.subarray(read), write);
  return (write + original.length - read) / 16;
}

export function createCloseFoliage(palette, options, { buildBatches, dropBatches }) {
  const active = new Map();
  let lastPosition;
  let dirty = true;
  let count = 0;

  return {
    attach(tile, poses, cards) {
      const layers = new Map();
      for (const [slot, parts] of palette.entries()) {
        if (!parts || !poses[slot].length) continue;
        const batches = cards.children.filter(mesh => mesh.userData.paletteIndex === slot)
          .map(mesh => ({ mesh, matrices: mesh.instanceMatrix.array.slice() }));
        layers.set(slot, { poses: poses[slot], shown: new Set(), batches });
      }
      if (layers.size) active.set(tile, { x: tile.cell.x, z: tile.cell.z, root: tile.root, layers });
      dirty = true;
    },
    detach(tile) {
      const entry = active.get(tile);
      if (!entry) return;
      dropBatches(entry.meshes);
      active.delete(tile);
      dirty = true;
    },
    update(position) {
      if (!dirty && lastPosition && lastPosition.x === position.x && lastPosition.y === position.y &&
          lastPosition.z === position.z) return count;
      lastPosition = { x: position.x, y: position.y, z: position.z };
      dirty = false;

      const picked = pickCloseTrees(position, active.values(), options);
      const selected = new Map();
      for (const { tile, slot, index } of picked) {
        if (!selected.has(tile)) selected.set(tile, new Map());
        const indices = selected.get(tile);
        if (!indices.has(slot)) indices.set(slot, []);
        indices.get(slot).push(index);
      }
      for (const entry of active.values()) {
        const byLayer = selected.get(entry);
        let changed = false;
        for (const [slot, layer] of entry.layers) {
          const indices = byLayer?.get(slot) ?? [];
          if (indices.length === layer.shown.size && indices.every(i => layer.shown.has(i))) continue;
          indices.sort((a, b) => a - b);
          for (const { mesh, matrices } of layer.batches) {
            mesh.count = keepCardMatrices(matrices, mesh.instanceMatrix.array, indices);
            mesh.instanceMatrix.clearUpdateRanges();
            if (mesh.count) {
              mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16);
              mesh.instanceMatrix.needsUpdate = true;
            }
          }
          layer.shown = new Set(indices);
          changed = true;
        }
        if (!changed) continue;
        const poses = palette.map(() => []);
        for (const [slot, layer] of entry.layers) {
          for (const index of layer.shown) poses[slot].push(...layer.poses.subarray(5 * index, 5 * index + 5));
        }
        dropBatches(entry.meshes);
        entry.meshes = buildBatches(poses, palette);
        entry.meshes.name = 'Ravine close foliage';
        entry.root.add(entry.meshes);
      }
      count = picked.length;
      return count;
    },
  };
}
