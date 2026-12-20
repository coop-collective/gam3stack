// Shared by the desktop composer and the two gam3stack plugins. No I/O here.
export const workflows = [
  { id: 'concept', title: 'Concept art', steps: ['Brief', '2D concept'], image: true },
  { id: 'styles', title: 'Explore styles', steps: ['Brief', '3 art directions'], image: true },
  { id: 'model', title: '3D model', steps: ['Brief', 'Bob', 'GLB'], bob: true },
  { id: 'concept-to-3d', title: 'Concept to 3D', steps: ['2D concept', 'Bob', 'GLB'], image: true, bob: true },
  { id: 'world', title: 'Build a world', world: true, steps: ['Layout', 'Agent review', 'Playtest'] },
  { id: 'rig', title: 'Rig a prop', steps: ['Bob', 'Three.js bones', 'Looping GLB'], bob: true },
  { id: 'motion', title: 'Motion study', steps: ['Brief', 'Video reference'], video: true },
  { id: 'animate', title: 'Animate in 3D', steps: ['Video', 'Key poses', 'Animated GLB'], video: true, bob: true },
];
export const tiers = [
  { id: 'cheapest', name: 'Cheapest', detail: 'FLUX.1 Schnell', models: ['@cf/black-forest-labs/flux-1-schnell'] },
  { id: 'seedream', name: 'Seedream', detail: 'Seedream 5.5 · 1K', models: ['bytedance/seedream-5.5'] },
  { id: 'nano-banana', name: 'Nano Banana', detail: 'Google · token billing', models: ['google/nano-banana'] },
];
export const directions = [
  ['Faceted', 'Low-poly facets, bold color blocking, graphic silhouette'],
  ['Painterly', 'Painterly gouache, soft edges, muted pigment and visible brushwork'],
  ['Realistic', 'Realistic surface wear and materials, cinematic physical lighting'],
];

// Only command-prefix flags have syntax. Keep quotes, paths and newlines in the actual brief intact.
export function parseAsset(text, defaultTier = 'cheapest') {
  const match = text.trim().match(/^\/(?:unity:|unreal:)?([\w-]+)(?:\s+|$)/i);
  const flow = match && workflows.find(w => w.id === match[1].toLowerCase());
  if (!flow) return null;
  let brief = text.trim().slice(match[0].length), tier, from, resolution;
  while (brief.startsWith('--')) {
    if (/^--(?:\s|$)/.test(brief)) { brief = brief.slice(2).trimStart(); break; }
    const flag = brief.match(/^--(tier|from|resolution)\s+(\S+)(?:\s+|$)/);
    if (!flag) throw Error('Check the workflow options. Use -- before a brief starting with --.');
    if (flag[1] === 'tier') tier = flag[2];
    if (flag[1] === 'resolution') resolution = flag[2];
    if (flag[1] === 'from') from = flag[2];
    brief = brief.slice(flag[0].length);
  }
  if (from && (!['model', 'animate'].includes(flow.id) || !/^[1-9]\d*\.[1-3]$/.test(from))) throw Error('Choose an earlier concept or video in this thread.');
  if (tier && !flow.image) throw Error('Image tiers only apply to concepts and styles.');
  if (resolution && (!flow.video || from || !['480p', '720p'].includes(resolution))) throw Error('Choose 480p or 720p for a new video.');
  if (!tiers.some(t => t.id === (tier || defaultTier))) throw Error('Choose cheapest, seedream or nano-banana.');
  return { ...flow, brief, from, tier: flow.image ? tier || defaultTier : undefined,
    resolution: flow.video && !from ? resolution || (defaultTier === 'cheapest' ? '480p' : '720p') : undefined };
}

export function assetCommand(plan) {
  return [`/${plan.id}`, plan.tier && `--tier ${plan.tier}`, plan.resolution && `--resolution ${plan.resolution}`,
    plan.from && `--from ${plan.from}`, plan.brief.startsWith('--') && '--', plan.brief].filter(Boolean).join(' ');
}

const declinesStudy = text =>
  /\b(?:no|skip|avoid|without|don['’]t|do not|stop)\b.{0,40}\b(?:concepts?|concepting|art|generation|images?|studies|suggestions?|references?|video|ai)\b/is.test(text) ||
  /\b(?:use|reuse|match|follow) (?:this|the|my|our|an?) (?:existing |approved |attached )?(?:reference|concept|screenshot|image|mockup)|\badd (?:the |an? )?existing\b/i.test(text);

// A hint, never authorization to buy media. Leave ambiguous requests to the agent.
export function suggestAsset(text) {
  if (/^(?:please )?rig (?:a |an |the )?(?:new )?(?:flag|pennant|banner|ribbon|tail|vine)\b/i.test(text)) return 'rig';
  if (!/^(?:(?:can|could|would) you |please )*(?:generate|create|make|build|design|model|animate|explore|draw)\b/i.test(text)) return null;
  if (/\b(?:language models?|data models?|view models?|model (?:picker|viewer|loader|settings)|test|script|tooling|button|menu|workflow|API)\b/i.test(text)) return null;
  const model = /\b(?:3d (?:asset|prop|model|mesh|character)s?|models?(?= (?:of|for|from|with)\b|[.!?]?$)|glb)\b/i.test(text);
  if (declinesStudy(text)) return model ? 'model' : null;
  const concept = /\b(?:concepts?|concept art|2d art)\b/i.test(text);
  if (model || /^model\s/i.test(text)) return concept ? 'concept-to-3d' : 'model';
  if (/\b(?:art styles?|style (?:studies|exploration|variations|options))\b/i.test(text)) return 'styles';
  if (/\b(?:animate|3d animation)\b/i.test(text)) return 'animate';
  if (/\b(?:motion study|video (?:concept|reference))\b/i.test(text)) return 'motion';
  return concept ? 'concept' : null;
}

// The composer can offer a study while the person types. The original request
// stays an ordinary task unless they choose the suggestion and approve a quote.
const screen = /\b(?:ui|ux|hud|menus?|screens?|interface|dashboard|skill tree|inventory (?:layout|panel)|character select|onboarding|mini-?map|loading screen)\b/i;
const movement = /\b(?:animations?|motion|gestures?|emotes?|cutscenes?|finishers?|(?:walk|run|idle|swim|attack|jump|dance) (?:cycles?|loops?|sequences?))\b/i;
const environment = /\b(?:worlds?|maps?|levels?|biomes?|environments?|landscapes?|regions?|zones?|terrains?|hubs?|arenas?|cities|city|villages?|towns?|islands?|dungeons?|castles?|forests?|deserts?|caves?|planets?|racetracks?|outposts?|scenes?)\b/i;
const gameplay = /\b(?:gameplay|mechanics?|features?|game modes?|combat|crafting|fishing|farming|trading|skills?|abilities|ability|attacks?|spells?|power[- ]?ups?|quests?|boss fights?|player progression|tutorial|inventory|double[- ]jump|grappling hook|wall[- ]run|dash|stealth|multiplayer|achievements?|players? (?:can|should be able to)|games?(?=[.!?]?$| where | about | with ))\b/i;
const subject = /\b(?:characters?|heroes|hero|villains?|boss(?:es)?|enemies|enemy|monsters?|creatures?|npcs?|companions?|players?|outfits?|skins?|armor|armour|props?|assets?|buildings?|vehicles?|ships?|weapons?|swords?|shields?|chests?|lanterns?|banners?|trees?|rocks?|bridges?|towers?|houses?|furniture|dragons?|robots?)\b/i;

// Direct requests to make a playable 3D space, including a chosen study.
export function wantsWorld(text) {
  const request = text.trim().replace(/’/g, "'").replace(/\s+/g, ' ').toLowerCase();
  if (request.startsWith('/') || /\b(?:don't|do not|never|no need to) (?:build|add|create|make|generate)|\b(?:2d|tilemap|map editor|level editor|world editor|map generator|level select|world map (?:ui|screen)|level up|map key|map legend|map marker|map pin|map overlay|world clock|world settings|map settings|level settings|level cap|test environment|development environment|mini-?map|input map|roadmap|data map|api|debug|bug|fix|crash|refactor|performance|unit test|tutorial on|how (?:to|do|can|would)|just (?:plan|sketch)|existing assets only|without bob)\b/.test(request)) return false;
  if (/\b(?:concept(?:s| art)?|moodboard|illustration|mockup|sketch|ideas?|suggestions?|plan only|image|thumbnail|model of)\b/.test(request) && !declinesStudy(request)) return false;
  return /\b(?:build|create|make|generate|implement|construct|rebuild|add) (?:me |us )?(?:(?!(?:to|into|for|in|on|of|at|from|with|inside|our existing|existing|over|near|across) )[\w-]+ ){0,6}(?:world|map|level|biome|arena|island|village|city|dungeon|environment)\b(?! (?:editor|generator|selection|loading|menu|screen|button|ui|data|icons?|manager|system|loader|shader|list|file|view|picker|selector|design document))/.test(request);
}

export function suggestConcept(text) {
  const brief = text.trim();
  if (!brief || brief.startsWith('/') || suggestAsset(brief)) return null;
  const request = brief.toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ');
  // A creative noun alone is weak evidence. Screen out maintenance and
  // explicit opt-outs before looking for the feature being requested.
  if (/\b(?:fix(?:es|ing)?|bugs?|bugfix|broken|crash(?:es|ing)?|debug|errors?|glitch|regression|flicker(?:ing)?|stuck|typos?|not working|doesn't work|wrong|misaligned|clipping|missing|fails?|failed)\b/.test(request)) return null;
  if (/\b(?:refactor|optimi[sz]e|performance|tests?|docs?|api|backend|database|server|migration|scripts?|shader|code only|key bindings?|loading time|map editor|level editor|input map|data model|language model)\b/.test(request)) return null;
  if (declinesStudy(request)) return null;
  if (/\b(?:don't|do not|never) (?:build|add|create|make|design)|\b(?:just|only) (?:implement|build|code)\b/.test(request)) return null;
  if (/\b(?:minor|slightly|a bit|a little|(?:small|quick|tiny) (?:change|improvement|update|edit)|polish|tweak|adjust|resize|rename|recolou?r|nudge)\b/.test(request)) return null;
  const redesign = /\b(?:redesign|reimagine|overhaul|rework|revamp|rebuild|transform|rethink|replace the entire|completely change)\b/.test(request);
  const explore = /\b(?:(?:alternative|different|new|other|multiple|compare|explore) (?:art |visual )?(?:directions?|styles?|looks?|themes?)|art direction|visual identity|change the (?:look|theme)|restyle)\b/.test(request);
  const create = /\b(?:build(?:ing)?|creat(?:e|ing)|add(?:ing)?|design(?:ing)?|invent|implement|introduce|plan|prototype|develop|generate|sketch|make|making|want|need|players? (?:can|should be able to))\b/.test(request) ||
    /^(?:(?:an?|the) )?new\b/.test(request);
  if (!redesign && !explore) {
    if (!create || /\b(?:buttons?|labels?|tooltips?|icons?|padding|spacing|offset|colou?r|font|brightness|volume|cooldown)\b/.test(request)) return null;
    if (/\b(?:wider|larger|smaller|bigger|narrower|taller|shorter|brighter|darker|faster|slower|louder|quieter|longer)\b/.test(request)) return null;
  }
  if (explore) return { id: 'styles', title: 'Compare art directions', reason: 'Explore three looks before committing to one.', brief };
  if (movement.test(request)) return { id: 'motion', title: 'Preview the motion', reason: 'Check poses and timing before keyframing.', brief };
  if (screen.test(request)) return { id: 'concept', title: 'Sketch the interface', reason: 'Check layout and visual hierarchy before implementation.', brief };
  if (gameplay.test(request)) return { id: 'concept', title: 'Preview the feature', reason: 'Show the player action and its result in one frame.', brief };
  if (environment.test(request)) return { id: 'concept', title: 'Sketch the world', reason: 'Check paths, landmarks and scale before building.', brief };
  if (subject.test(request)) return { id: 'concept', title: 'Sketch the design', reason: 'Check silhouette and materials before modeling.', brief };
  return null;
}

// A level or menu needs the whole composition. Keep the isolated model
// reference for props and for concepts that will go directly to Bob.
function framing(plan) {
  if (!plan.bob) {
    if (screen.test(plan.brief)) return 'Full game interface mockup, clear visual hierarchy and interaction states, straight-on view.';
    if (gameplay.test(plan.brief)) return 'In-game view showing the player action, its target and readable visual feedback.';
    if (environment.test(plan.brief)) return 'Wide environment study, clear paths and landmarks, readable scale, depth and lighting.';
  }
  return 'Single game asset, full subject centered, three-quarter view, neutral background, no labels or text.';
}

export function mediaRequests(plan, catalog) {
  if (!plan.brief) throw Error('Describe what to make.');
  if (plan.from || (!plan.image && !plan.video)) return [];
  const video = plan.video;
  const choices = video ? ['bytedance/seedance-1-pro-fast'] : tiers.find(t => t.id === plan.tier).models;
  const modelInfo = catalog.find(m => choices.includes(m.id) && m.type === (video ? 'video' : 'image')
    && m.resolution === plan.resolution);
  const estimate = modelInfo?.estimate;
  if (!modelInfo || !(Number.isFinite(estimate) && estimate >= 0 || plan.tier === 'nano-banana' && estimate === null))
    throw Error('No compatible model in this tier is available. Choose a different tier.');
  const model = modelInfo.id;
  if (video) {
    const prompt = `${plan.brief}\nSingle uncut shot, fixed camera, full subject visible throughout. Clear poses, anticipation, action, settle, seamless return to the first pose. No titles.`;
    return [{ label: 'Motion reference', estimate, body: { model, prompt, resolution: plan.resolution, estimate } }];
  }
  const variants = plan.id === 'styles' ? directions : [['Concept', 'Production concept art, readable silhouette and materials']];
  return variants.map(([label, style]) => ({
    label, estimate,
    body: { model, estimate, prompt: `${plan.brief}\n${style}. ${framing(plan)}` },
  }));
}

// Recheck these fields against a fresh catalog at execution, including queued tasks.
export function mediaQuote(requests) {
  if (!requests.length) return null;
  const first = requests[0];
  return { model: first.body.model, count: requests.length, estimate: first.estimate == null ? null : first.estimate * requests.length };
}
