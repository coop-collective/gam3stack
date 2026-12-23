import assert from 'node:assert/strict';
import test from 'node:test';
import { assetCommand, mediaRequests, parseAsset, suggestAsset, suggestConcept } from '../core/asset-plan.mjs';

test('creative feature suggestions preserve the brief and use the existing command protocol', () => {
  for (const [text, id, reason] of [
    ['We are building a world on the backs of giant turtles', 'concept', /landmarks/],
    ['Can you create a new map with a bridge and a forge?', 'concept', /paths/],
    ['New character with an antler crown', 'concept', /silhouette/],
    ['Design a prop kit for a campsite', 'concept', /materials/],
    ['Players should be able to tame wild birds', 'concept', /player action/],
    ['Build a new racing game', 'concept', /player action/],
    ['I want a crafting system with timed strikes', 'concept', /player action/],
    ['Add a grappling hook mechanic to the city', 'concept', /player action/],
    ['Redesign the inventory screen around a radial menu', 'concept', /layout/],
    ['Reimagine the village as a floating city', 'concept', /landmarks/],
    ['Give the hub a different art direction', 'styles', /three looks/],
    ['Rework the jump animation to exaggerate the landing', 'motion', /timing/],
  ]) {
    const suggestion = suggestConcept('  ' + text + '\n');
    assert.equal(suggestion?.id, id, text);
    assert.ok(suggestion.title);
    assert.match(suggestion.reason, reason);
    assert.equal(suggestion.brief, text);
    const plan = parseAsset('/' + id + ' -- ' + suggestion.brief, 'seedream');
    assert.equal(parseAsset(assetCommand(plan)).brief, text);
    assert.equal(plan.image ? plan.tier : plan.resolution, plan.image ? 'seedream' : '720p');
  }
});

test('existing commands, maintenance, small edits, technical requests and opt-outs remain quiet', () => {
  for (const text of [
    '', '/unity:concept Build a world', '/styles New character', '/other Design a new menu',
    'Generate a 3D model of a lantern', 'What is on the current map?', 'Check the ability cooldown',
    'Fix the new map crashing', 'Create a regression test for the main menu', 'Build a map editor',
    'Add a unit test for the next level', 'Create a data model for the inventory', 'Implement a backend API for quests',
    'Make the player a little faster', 'Add a small improvement to the movement animation',
    'Make the menu button wider', 'Make the existing map brighter', 'Add a label to the map',
    'Design a world without concepts', 'Build a new map, don’t suggest art', 'No concepts. Create a player.',
    'Please just implement the inventory', 'Design a city and use the approved reference',
    'Do not build another world', 'Redesign the map, skip concepting', 'Add the existing asset to the level',
  ]) assert.equal(suggestConcept(text), null, text);
});

test('a decline in plain language also keeps the paid picker closed on Send', () => {
  for (const text of ['Build a new map without concepts', 'Create a level and use the approved concept', 'Design a city. Don’t generate concept art.']) {
    assert.equal(suggestConcept(text), null);
    assert.equal(suggestAsset(text), null);
  }
  assert.equal(suggestAsset('Build a 3D model of a lantern, skip concepts'), 'model');
});

test('concept prompts frame the level, interface, gameplay or isolated asset appropriately', () => {
  const catalog = [{ id: '@cf/black-forest-labs/flux-1-schnell', type: 'image', estimate: 0.0006336 }];
  for (const [command, match] of [
    ['/concept Build a new hub with a forge', /Wide environment/],
    ['/styles Redesign the inventory screen', /Full game interface/],
    ['/concept Add a grappling hook mechanic', /player action/],
    ['/concept Design a prop kit', /Single game asset/],
    ['/concept-to-3d A lantern for a desert map', /Single game asset/],
  ]) {
    const requests = mediaRequests(parseAsset(command), catalog);
    assert.equal(requests.length, command.startsWith('/styles') ? 3 : 1);
    for (const { body } of requests) assert.match(body.prompt, match);
  }
});
