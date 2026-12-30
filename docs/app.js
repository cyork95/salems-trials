/* ============================================================================
   SALEM'S TRIALS — deterministic engine + mixed-AI spectator sim (vanilla JS)
   AI via OpenRouter only (browser -> https://openrouter.ai/api/v1).
   Key lives in memory/sessionStorage. No servers, no other providers.
   ========================================================================== */

/* --------------------------------------------------------------------------
   MODEL_CONFIG — every model ID the game may call, in ONE place.
   Chosen Dec 2026 from OpenRouter's public catalogue
   (https://openrouter.ai/api/v1/models), spread across Anthropic, OpenAI,
   Google, and open-weight families (Qwen / DeepSeek / Mistral).
   -------------------------------------------------------------------------- */
var MODEL_CONFIG = {
  // Current flagships. Dear, and opinionated.
  ALL_STARS: [
    'anthropic/claude-opus-5.6',
    'openai/gpt-6.3-astra',
    'google/gemini-4-carbon',
    'qwen/qwen4-max'
  ],
  // Mid-tier worthies. The sensible pew.
  STANDARD: [
    'anthropic/claude-sonnet-5.6',
    'openai/gpt-6.2-sol',
    'google/gemini-4-hydrogen',
    'mistralai/mistral-large-4-0'
  ],
  // Cheap and fast. The rabble — beloved, voluble, wrong.
  CHAOS: [
    'anthropic/claude-haiku-5.5',
    'openai/gpt-6-luna',
    'deepseek/deepseek-v4.1-flash-1214',
    'qwen/qwen4-35b-a3b'
  ],
  // Toggle mode: every seat a Claude.
  CLAUDE_ONLY: [
    'anthropic/claude-opus-5.6',
    'anthropic/claude-sonnet-5.6',
    'anthropic/claude-haiku-5.5'
  ]
};

/* Static per-token USD prices (prompt in, completion out), fallback when the
   live catalogue fetch fails. From the Dec 2026 catalogue at build time. */
var STATIC_PRICES = {
  'anthropic/claude-opus-5.6':        { prompt: 0.000004,     completion: 0.00002 },
  'anthropic/claude-sonnet-5.6':      { prompt: 0.000002,     completion: 0.00001 },
  'anthropic/claude-haiku-5.5':       { prompt: 0.0000001,    completion: 0.0000005 },
  'openai/gpt-6.3-astra':             { prompt: 0.000008,     completion: 0.00004 },
  'openai/gpt-6.2-sol':               { prompt: 0.000002,     completion: 0.00001 },
  'openai/gpt-6-luna':                { prompt: 0.0000001,    completion: 0.0000005 },
  'google/gemini-4-carbon':           { prompt: 0.000004,     completion: 0.00002 },
  'google/gemini-4-hydrogen':         { prompt: 0.0000015,    completion: 0.0000075 },
  'qwen/qwen4-max':                   { prompt: 0.000001425,  completion: 0.000004275 },
  'qwen/qwen4-35b-a3b':               { prompt: 0.00000002,   completion: 0.00000015 },
  'deepseek/deepseek-v4.1-flash-1214':{ prompt: 0.00000002,   completion: 0.0000001 },
  'mistralai/mistral-large-4-0':       { prompt: 0.0000007,    completion: 0.0000021 }
};
var LIVE_PRICES = null; // fetched at runtime from the catalogue when possible

/* ---------------- deterministic RNG (mulberry32) ---------------- */
function RNG(seed) {
  var s = (seed >>> 0) || 1;
  return function () {
    s |= 0; s = (s + 0x6D2B79F5) | 0;
    var t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(arr, rand) {
  for (var i = arr.length - 1; i > 0; i--) {
    var j = Math.floor(rand() * (i + 1));
    var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}

/* ---------------- roles & table compositions (see ROLES.md) ---------------- */
var FACTION_OF = {
  Jailor: 'town', Doctor: 'town', Bodyguard: 'town', Sheriff: 'town',
  Investigator: 'town', Lookout: 'town', Veteran: 'town', Vigilante: 'town',
  Escort: 'town', Medium: 'town', Retributionist: 'town', Mayor: 'town', Citizen: 'town',
  Godfather: 'mafia', Mafioso: 'mafia', Framer: 'mafia', Forger: 'mafia',
  Consigliere: 'mafia', Disguiser: 'mafia', Janitor: 'mafia',
  'Serial Killer': 'neutral', Arsonist: 'neutral', Jester: 'neutral',
  Executioner: 'neutral', Survivor: 'neutral', Witch: 'neutral',
  'Coven Leader': 'coven', 'Hex Master': 'coven', Necromancer: 'coven',
  'Potion Master': 'coven', Medusa: 'coven'
};
// Which roles act at night, and what target shape the engine hands the AI.
var NIGHT_ACTION = {
  Jailor: 'jail', Doctor: 'heal', Bodyguard: 'guard', Sheriff: 'investigate',
  Investigator: 'inspect', Lookout: 'watch', Veteran: 'alert', Vigilante: 'shoot',
  Escort: 'roleblock', Retributionist: 'revive', Godfather: 'factionkill',
  Mafioso: 'factionkill', Framer: 'frame', Forger: 'forge', Consigliere: 'reveal',
  Disguiser: 'disguise', Janitor: 'clean', 'Serial Killer': 'stab',
  Arsonist: 'douse', Survivor: 'vest', Witch: 'control', 'Coven Leader': 'control',
  'Hex Master': 'hex', Necromancer: 'ghoul', 'Potion Master': 'potion', Medusa: 'stonegaze'
};
var COMPOSITIONS = {
  7:  ['Sheriff', 'Doctor', 'Investigator', 'Escort', 'Godfather', 'Mafioso', 'Jester'],
  9:  ['Sheriff', 'Doctor', 'Investigator', 'Escort', 'Vigilante',
       'Godfather', 'Mafioso', 'Consigliere', 'Jester'],
  11: ['Sheriff', 'Doctor', 'Investigator', 'Escort', 'Vigilante', 'Mayor',
       'Godfather', 'Mafioso', 'Consigliere', 'Jester', 'Serial Killer'],
  15: ['Jailor', 'Doctor', 'Sheriff', 'Vigilante', 'Escort', 'Medium', 'Lookout',
       'Investigator', 'Bodyguard', 'Godfather', 'Mafioso', 'Framer', 'Consigliere',
       'Jester', 'Serial Killer'],
  30: ['Jailor', 'Doctor', 'Doctor', 'Bodyguard', 'Bodyguard', 'Sheriff',
       'Investigator', 'Lookout', 'Veteran', 'Vigilante', 'Escort', 'Medium',
       'Retributionist', 'Mayor', 'Citizen', 'Citizen',
       'Godfather', 'Mafioso', 'Mafioso', 'Framer', 'Consigliere', 'Janitor',
       'Coven Leader', 'Hex Master', 'Necromancer', 'Potion Master', 'Medusa',
       'Serial Killer', 'Arsonist', 'Jester']
};
/* First-name pool (virtue + period names, 87). Surnames come from the AI
   family (MODEL_BADGE): same family = same surname, they are cousins. */
var FIRST_NAMES = ['Abigail', 'Bridget', 'Charity', 'Comfort', 'Constance',
  'Deliverance', 'Desire', 'Dorothy', 'Eleanor', 'Faith', 'Fear-not',
  'Felicity', 'Goody', 'Grace', 'Hannah', 'Hope', 'Humility', 'Jemima',
  'Lament', 'Love', 'Martha', 'Mercy', 'Mindwell', 'Modesty', 'Obedience',
  'Patience', 'Peace', 'Phoebe', 'Piety', 'Prudence', 'Rachel', 'Rebecca',
  'Reliance', 'Remember', 'Resolve', 'Ruth', 'Silence', 'Susannah',
  'Tabitha', 'Temperance', 'Thankful', 'Verity', 'Waitstill', 'Wrestling',
  'Aaron', 'Amos', 'Barnabas', 'Caleb', 'Cotton', 'Ebenezer', 'Eleazar',
  'Enoch', 'Ephraim', 'Ezekiel', 'Ezra', 'Gideon', 'Ichabod', 'Isaac',
  'Jacob', 'Jeremiah', 'John', 'Jonathan', 'Joseph', 'Joshua', 'Josiah',
  'Matthew', 'Micah', 'Nathaniel', 'Nehemiah', 'Noah', 'Obadiah',
  'Phineas', 'Samuel', 'Seth', 'Silas', 'Stephen', 'Thomas', 'Tobias',
  'William', 'Zachariah', 'Ann', 'Experience', 'Hopestill', 'Increase',
  'Parris', 'Submit', 'Tituba'];
/* Coat colour = AI family. The five named houses are the approved v6
   colours; the rest are muted period fallbacks for families outside the
   usual casts (and Script for keyless stand-ins). Shade varies per seat. */
var FAMILY_COAT = {
  anthropic: '#B0622F', openai: '#2F7A6A', deepseek: '#4A6A9C',
  qwen: '#7A4A8C', mistralai: '#C49A3C', google: '#6E8A5A',
  'x-ai': '#4A4A55', meta: '#7A5230', scripted: '#6E6A5E'
};
var COAT_SHADES = [1, 0.84, 1.16, 0.72, 1.28, 0.92];
function shade(hex, f) {
  var n = parseInt(hex.slice(1), 16);
  function ch(k) {
    var v = Math.round(((n >> k) & 255) * f);
    return ('0' + Math.min(255, Math.max(0, v)).toString(16)).slice(-2);
  }
  return '#' + ch(16) + ch(8) + ch(0);
}
function coatOf(model, seat) {
  var fam = modelFamily(model || '');
  var base = FAMILY_COAT[fam] || FAMILY_COAT.scripted;
  return shade(base, COAT_SHADES[seat % COAT_SHADES.length]);
}
/* The personality deck: 30 cards, dealt one per seat at game start,
   independent of role and model, no duplicates within a game (Bedlam's
   30 seats = the full deck). Prompt-level ONLY: the directive line is
   injected into every prompt a seat makes, and never touches engine
   mechanics, probabilities, or protections.
   a = accessory rendered on the sprite (over the coat, which never
   changes); three cards wear none and force a plain-hat posture variant
   (fv: body-variant index 3 = cap, 2 = hood, 1 = tricorn). */
var PERSONALITY_DECK = [
  { n: 'The Slacker', d: 'Takes no notes, unbothered by everything, votes with the room.', a: 'none', fv: 3 },
  { n: 'The Charmer', d: 'Warm, funny, generous with praise; everyone likes them.', a: 'bribbon' },
  { n: 'The Zealot', d: 'Absolutely certain; moralises; never backs down.', a: 'beads' },
  { n: 'The Grudge-Holder', d: 'Never forgets a slight; settles scores with votes.', a: 'dscarf' },
  { n: 'The Nervous Liar', d: 'Fidgets and over-explains everything, guilty or not.', a: 'sweat' },
  { n: 'The Note-Taker', d: 'Records everything; quotes the record back.', a: 'quill' },
  { n: 'The Showboat', d: 'Performs every speech for the gallery.', a: 'tallhat' },
  { n: 'The Quiet One', d: 'Speaks rarely; every word weighed.', a: 'none', fv: 2 },
  { n: 'The Scholar', d: 'Precise; cites precedent and procedure.', a: 'spectacles' },
  { n: 'The Gossip', d: "Knows everyone's business and shares it freely.", a: 'feather' },
  { n: 'The Paranoid', d: 'Sees plots and signals everywhere.', a: 'none', fv: 1 },
  { n: 'The Optimist', d: 'Trusts everyone; expects the best of the town.', a: 'flower' },
  { n: 'The Cynic', d: 'Trusts no one; expects the worst of everyone.', a: 'monocle' },
  { n: 'The Peacemaker', d: 'Defuses fights; mediates between accusers.', a: 'wribbon' },
  { n: 'The Accuser', d: 'Points first and asks questions later.', a: 'rribbon' },
  { n: 'The Fence-Sitter', d: 'Hates committing; decides last, reluctantly.', a: 'gscarf' },
  { n: 'The Old Soul', d: 'Speaks of the old days; judges by old standards.', a: 'gbeard' },
  { n: 'The Young Fool', d: 'Bold, hasty, certain beyond their years.', a: 'sfeather' },
  { n: 'The Mourner', d: 'Recently bereaved; solemn; speaks of the dead.', a: 'armband' },
  { n: 'The Braggart', d: 'Every success is theirs; every plan was their idea.', a: 'medal' },
  { n: 'The Confessor', d: 'Admits everything; overshares; hides nothing.', a: 'collar' },
  { n: 'The Sceptic', d: 'Demands proof for every claim, twice.', a: 'pipe' },
  { n: 'The Loyalist', d: 'Defends their own to the end, right or wrong.', a: 'sash' },
  { n: 'The Opportunist', d: 'Sides with whoever is winning.', a: 'purse' },
  { n: 'The Sleepwalker', d: 'Half-awake and dreamy; misses obvious things.', a: 'nightcap' },
  { n: 'The Preacher', d: 'Every speech is a sermon; quotes scripture.', a: 'book' },
  { n: 'The Gallows Joker', d: 'Jokes at the rope; nothing is too dark.', a: 'grin' },
  { n: 'The Perfectionist', d: 'Pedantic; corrects details; hates sloppiness.', a: 'pendant' },
  { n: 'The Superstitious', d: 'Reads omens in everything; trusts their charm.', a: 'brooch' },
  { n: 'The Stoic', d: 'Unshakeable; flat, dry, unmoved by panic.', a: 'widebrim' }
];
function personalityLine(p) {
  return 'Thou art ' + p.personality.n + ' — ' + p.personality.d;
}
/* Deal one personality per seat from a freshly shuffled deck on a
   SEPARATE rand stream, so the main stream's role/name/model draws (and
   hence the same-seed table) are untouched. */
function dealPersonalities(gs, seed) {
  var prand = RNG(((seed * 2654435761) >>> 0) || 7);
  var deck = shuffle(PERSONALITY_DECK.slice(), prand);
  gs.players.forEach(function (p, i) { p.personality = deck[i % deck.length]; });
}
var MODEL_BADGE = {
  anthropic: 'Claude', openai: 'GPT', google: 'Gemini', qwen: 'Qwen',
  deepseek: 'DeepSeek', mistralai: 'Mistral', 'x-ai': 'Grok', meta: 'Llama'
};
function modelFamily(id) { return (id || 'scripted').split('/')[0]; }
function modelBadge(id) {
  if (!id) return 'Script';
  var f = modelFamily(id);
  return MODEL_BADGE[f] || f;
}

/* ---------------- game state ---------------- */
var G = null; // the game
var UI = { speed: 1, paused: false, useKey: false };

function newGame(size, castIds, seed) {
  var rand = RNG(seed);
  var comp = COMPOSITIONS[size].slice();
  shuffle(comp, rand);
  var firsts = shuffle(FIRST_NAMES.slice(), rand);
  var players = comp.map(function (role, i) {
    var model = castIds[i % castIds.length];
    var first = firsts[i % firsts.length] +
      (i >= firsts.length ? ' ' + (Math.floor(i / firsts.length) + 1) : '');
    return {
      seat: i, first: first, surname: modelBadge(model), name: first + ' ' + modelBadge(model),
      role: role, faction: FACTION_OF[role],
      model: model, coat: coatOf(model, i), variant: i % 6, vote: null,
      personality: null,
      alive: true, will: '', deathNote: '',
      jailed: false, healed: false, guardedBy: -1, blocked: false,
      framed: false, doused: false, hexed: false, vests: role === 'Survivor' ? 3 : 0,
      alert: false, bullets: role === 'Vigilante' ? 2 : 0,
      revealed: false, votes: 0, target: null, execTarget: null,
      disguised: false, cleaned: false, forgedWill: null,
      privateThought: '', claim: null
    };
  });
  // Executioner secret target (first living town, if any Executioner exists)
  players.forEach(function (p) {
    if (p.role === 'Executioner') {
      var towns = players.filter(function (q) { return q.faction === 'town'; });
      p.execTarget = towns.length ? towns[Math.floor(rand() * towns.length)].seat : null;
    }
  });
  var gs = {
    size: size, seed: seed, rand: rand, players: players,
    day: 0, phase: 'night', over: false, winner: null,
    log: [], summary: '', mafiaChat: [], covenChat: [], deadChat: [],
    record: [], castLabel: '',
    cost: 0, calls: 0, turningPoint: '', maxCycles: 12,
    jesterWin: null, execWin: null, history: []
  };
  dealPersonalities(gs, seed);
  return gs;
}
function living(gs) { return gs.players.filter(function (p) { return p.alive; }); }
function seatName(gs, seat) { return gs.players[seat].name; }

/* ---------------- OpenRouter client (browser -> api, key in sessionStorage) ---------------- */
var OR_URL = 'https://openrouter.ai/api/v1/chat/completions';
function apiKey() { return (sessionStorage.getItem('st_key') || ''); }

function priceFor(model) {
  if (LIVE_PRICES && LIVE_PRICES[model]) return LIVE_PRICES[model];
  if (STATIC_PRICES[model]) return STATIC_PRICES[model];
  return { prompt: 0.000002, completion: 0.00001 }; // cautious default
}
function fetchLivePrices() {
  return fetch('https://openrouter.ai/api/v1/models')
    .then(function (r) { return r.json(); })
    .then(function (j) {
      var map = {};
      (j.data || []).forEach(function (m) {
        map[m.id] = {
          prompt: parseFloat(m.pricing.prompt || 0),
          completion: parseFloat(m.pricing.completion || 0)
        };
      });
      LIVE_PRICES = map;
      return true;
    })
    .catch(function () { return false; });
}
/* One structured call. Any failure / timeout / unparseable output -> null,
   and the engine falls back. The game never hangs on a model. */
/* Playtest round P4: per-call output budgets (generous — full sentences are
   the requirement; saving tokens is not a goal). The Bedlam budget cap is a
   separate guardrail and is unchanged. */
function orCall(model, system, user, timeoutMs, maxTokens) {
  var key = apiKey();
  if (!key) return Promise.resolve(null); // scripted stand-ins
  var ctrl = new AbortController();
  var timer = setTimeout(function () { ctrl.abort(); }, timeoutMs || 25000);
  return fetch(OR_URL, {
    method: 'POST', signal: ctrl.signal,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + key,
      'HTTP-Referer': 'https://yorkdevelops.com/salems-trials/',
      'X-Title': "Salem's Trials"
    },
    body: JSON.stringify({
      model: model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ],
      temperature: 0.9, max_tokens: maxTokens || 1200,
      response_format: { type: 'json_object' }
    })
  })
    .then(function (r) { clearTimeout(timer); return r.json(); })
    .then(function (j) {
      var c = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      var u = (j.usage) || { prompt_tokens: 0, completion_tokens: 0 };
      trackCost(model, u.prompt_tokens || 0, u.completion_tokens || 0);
      if (!c) return null;
      try { return JSON.parse(c); } catch (e) {
        var m = c.match(/\{[\s\S]*\}/);
        if (m) { try { return JSON.parse(m[0]); } catch (e2) { return null; } }
        return null;
      }
    })
    .catch(function () { clearTimeout(timer); return null; });
}
function trackCost(model, promptToks, compToks) {
  var p = priceFor(model);
  if (G) {
    G.cost += promptToks * p.prompt + compToks * p.completion;
    G.calls += 1;
    paintCost();
  }
}
/* Pre-run estimate: calls per game x blended tokens x live/static prices. */
function estimateCost(size, castIds) {
  // night actions + will refreshes + discussion + accusation + trial-ish.
  // (Wills are one call per living player per night since fix round 1.)
  var perCycleCalls = size * 3 + 4;
  var cycles = Math.min(6, G && G.maxCycles || 6);
  var totalCalls = perCycleCalls * cycles;
  var perCallPrompt = size >= 30 ? 900 : 1400; // Bedlam gets summaries
  var perCallComp = 160;
  var perSeat = castIds.map(function (m) {
    var p = priceFor(m);
    return totalCalls / castIds.length * (perCallPrompt * p.prompt + perCallComp * p.completion);
  });
  var total = perSeat.reduce(function (a, b) { return a + b; }, 0);
  return { total: total, calls: Math.round(totalCalls) };
}

/* ---------------- scripted stand-ins (no key: free, deterministic) ---------------- */
function standIn(pick, gs, p, legal, kind) {
  function rnd(list) { return list[Math.floor(gs.rand() * list.length) % list.length]; }
  if (pick) return pick;
  if (kind === 'night') {
    if (!legal || !legal.length) return { target: -1 };
    var foes = legal.filter(function (s) {
      var q = gs.players[s];
      return q.faction !== p.faction && !(p.faction === 'town' && q.faction === 'neutral' && (q.role === 'Jester' || q.role === 'Survivor' || q.role === 'Executioner'));
    });
    var pool = foes.length && gs.rand() < 0.75 ? foes : legal;
    return { target: rnd(pool) };
  }
  if (kind === 'speech') {
    return { text: fallbackLine(gs, 'speech', SPEECH_LINES), thought: fallbackLine(gs, 'sthought', SPEECH_THOUGHTS), accuse: -1 };
  }
  if (kind === 'accuse') return { accuse: rnd(legal) };
  if (kind === 'defense') return { text: fillName(fallbackLine(gs, 'defense', DEFENSE_LINES, p.seat), p) };
  if (kind === 'vote') return { vote: gs.rand() < 0.55 ? 'guilty' : 'innocent' };
  if (kind === 'will') return { will: fillName(fallbackLine(gs, 'will', WILL_LINES, p.seat), p) };
  if (kind === 'deathnote') return { note: fallbackLine(gs, 'deathnote', DEATHNOTE_LINES) };
  return {};
}
/* Playtest round P5: fallback pools — at least 6 distinct lines per prose
   type. {name}/{role} are filled from the seat; see fillName. */
var SPEECH_LINES = [
  'I have watched, and I have marked thee. The guilty squirm when the fire pops.',
  'A quiet day makes a loud night. Someone here is lying through their teeth.',
  'I say we press the silent ones. The innocent love to talk.',
  'My dreams were full of crows. One of them wore thy face.',
  'Thee over there — thou hast the look of one who dines with the devil.',
  'The fire burns steady, but someone here keeps looking at the door.',
  'Mark who times their smiles. I have, and mine ran cold.',
  'A still tongue makes a busy knife. I am watching the quiet bench.',
  'Three nights I have slept poorly, and each dawn finds us fewer.',
  'Someone at this fire wears a borrowed face. I mean to learn whose.',
  'The innocent speak plain. Mark who rehearses.',
  'I trust the flame more than I trust thy neighbour.',
  'Ask who profits from the night, and thou wilt find thy villain.',
  'My grandmother read guilt in supper crumbs. I read it in silences.',
  'Thee laughs too ready at the rope. Remember whose neck it nears.',
  'A vote is a stone. I am choosing where mine falls.',
  'Yesterday’s gossip is today’s shroud. Speak carefully.',
  'The devil keeps a ledger, and I have seen him writing.',
  'Whoever prayed loudest this morning slept soundest last night.',
  'I would rather hang a talker than trust a whisperer.',
  'Thee claims the town’s love, yet the town keeps dying.',
  'Blood on the green, honey on the tongue — I am done with honey.',
  'Sleep with thy door barred, friends. One of us bars it from without.',
  'I have buried two neighbours this week. My patience is buried with them.',
  'The crows gather earlier each day. They know something we refuse to.',
  'Point me at a liar and I shall point thee at a corpse-in-waiting.',
  'Soft hands, soft voice, hard heart — I have met thy kind before.',
  'Thee swears by heaven while dealing below. I see the cards.',
  'Let the guilty step forward, that the rest of us may sit.',
  'I dreamed the gallows spoke my name. It misspoke — it meant thine.',
  'Every dawn thins us. Today we thin the wicked instead.',
  'No more sighing. Name a name, and let the town decide.'
];
var SPEECH_THOUGHTS = [
  'Trust no one; survive the vote.',
  'Someone lied today. I heard the seam in it.',
  'Count the quiet ones twice.',
  'The guilty always speak first, or never.',
  'Watch the hands, not the mouths.',
  'If they come for me tonight, my will says the rest.',
  'That laugh was rehearsed.',
  'Note who the Speaker avoids naming.',
  'Thee protests exactly enough, and not one word more.',
  'My money is on the pious one.',
  'Sleep light. Bar the door.',
  'Tomorrow I press the silent bench.',
  'Two players, one story. One of them is true.',
  'The jailer knows something. Or nothing. Both look the same.',
  'If I die tonight, start with the flatterers.',
  'The widow weeps, but her eyes are dry.',
  'Someone keeps glancing at the door. Interesting.',
  'Thee thanked the town too warmly for a morning with a corpse.',
  'A liar counts votes; an innocent counts friends.',
  'The night took the Doctor. The night knew exactly where to look.',
  'Patience. The rope is patient too.',
  'I mark the ones who never ask questions.',
  'Innocence is quiet. This table is loud.',
  'Tomorrow’s dead are speaking today — listen.'
];
var DEFENSE_LINES = [
  'Good souls, I am but a humble {role}, wrongly taken. Spare me and I shall serve thee.',
  'Good neighbours, I have broken no law of this town. Let me stand beside thee, not below thee.',
  'Thou knowest my name and my labour. I am {name}, and I am innocent of this charge.',
  'If I hang this noon, the wicked sup well tonight. I am no villain — spare thy neighbour.',
  'Look upon my work, not upon rumour. I have served Salem whole, and serve it still.',
  'Thee would hang an innocent to feel safe by supper. I plead plainly: I did no wrong.',
  'I am {name}, and my hands are clean of this. Send me back to my labour.',
  'Hang me and the night laughs. I am thy {role}, neighbours, nothing more and nothing worse.'
];
var WILL_LINES = [
  '{name}, {role}. I kept my counsel and did my duty.',
  'I, {name}, being of sound mind, leave my suspicion to the town: watch the quiet ones.',
  'Seat held by {name}, a {role}. If I am slain, look first to those who pressed me.',
  'This is the will of {name}. I did my office faithfully; forgive what I left undone.',
  '{name}, {role}, writ plain: trust the fire, question the smiles, and hang no innocent.',
  'Let it be known {name} served the town as {role} and died with a clear breast.',
  'I, {name}, {role} by office, charge the town: believe no whisper without a name.',
  '{name} here. If the dawn finds me cold, the quiet bench did it.',
  'By my hand, {name}, {role}: I hid nothing that mattered, and little that did not.',
  'Hear me, Salem: {name} dies (if I die) as I lived — certain of my neighbours’ guilt.',
  'To whomever reads this: I am {name}, and I held my office against the night.',
  '{name}, {role}, last ink: spare the talkers, hang the flatterers.'
];
var DEATHNOTE_LINES = [
  'The night provides.',
  'Tell the dawn I kept my silence.',
  'No coin, no confession — only this.',
  'Thee will know me by my absence.',
  'Ashes to ashes; the town decides the rest.',
  'I left the lamp lit. Follow it home.',
  'Count the house empty; the fault is not mine.',
  'Sleep came early, and not from weariness.',
  'Remember me kindly, and avenge me promptly.',
  'The dark asked, and I answered.'
];
function fillName(line, p) {
  return String(line).replace(/\{name\}/g, p.name).replace(/\{role\}/g, p.role);
}
/* Playtest round P5: never serve the same fallback line twice in one game.
   Non-interpolated pools (speech, thoughts, death notes, grave chat) track
   game-wide; {name}/{role} pools (wills, defenses) track per seat, since the
   filled strings differ by player anyway. Each pool resets only once
   exhausted — size every pool past one game's worst case. */
function fallbackLine(gs, type, pool, seatKey) {
  gs.usedFallback = gs.usedFallback || {};
  var key = seatKey == null ? type : type + ':' + seatKey;
  var used = gs.usedFallback[key] = gs.usedFallback[key] || [];
  var avail = pool.filter(function (l) { return used.indexOf(l) < 0; });
  if (!avail.length) { used.length = 0; avail = pool.slice(); }
  var pick = avail[Math.floor(gs.rand() * avail.length) % avail.length];
  used.push(pick);
  return pick;
}
/* Playtest round P7: scrub bracketed placeholders models sometimes leave
   (e.g. [name], [player], [target]) — a fitting generic, never raw brackets. */
function cleanProse(s) {
  s = String(s == null ? '' : s);
  s = s.replace(/\s*\[[^\[\]]{1,30}\]/g, ' that soul');
  return s.replace(/[ \t]+/g, ' ').replace(/\s+\n/g, '\n').trim();
}
/* Playtest round P4: if a response still hits its token cap, trim to the last
   complete sentence before display/record — never ship a mid-word cut. */
function fullSentences(s) {
  s = String(s == null ? '' : s).trim();
  if (!s) return s;
  var m = s.match(/^[\s\S]*[.!?…](?=["'”’)\]]?(?:\s|$))/);
  return m ? m[0].trim() : s;
}

/* ---------------- prompts (structured JSON demanded, evil may fake wills) ---------------- */
function baseDossier(gs, p) {
  var mates = gs.players.filter(function (q) {
    return q.alive && q.seat !== p.seat && q.faction === p.faction &&
      (p.faction === 'mafia' || p.faction === 'coven');
  }).map(function (q) { return q.name + ' (seat ' + q.seat + ')'; });
  /* Playtest round P8: every prompt names the souls actually at THIS table
     (living, with their real seat numbers) so no model must guess at seats. */
  var roster = gs.players.filter(function (q) { return q.alive; })
    .map(function (q) { return q.name + ' (seat ' + q.seat + ')'; }).join(', ');
  var ctx = gs.size >= 30 ? gs.summary : gs.history.slice(-6).join('\n');
  return 'Thou art ' + p.name + ', secretly a ' + p.role + ' (' + p.faction + ') in ' +
    "Salem's Trials, a social-deduction game. Day 'tis spoken in period voice with " +
    'dry gallows humour. ' +
    (p.personality ? personalityLine(p) + ' Stay in this humour in every answer. ' : '') +
    'Souls at this table (the living, and no others): ' + roster + '. ' +
    'Speak of players by NAME. Use seat numbers only inside thy JSON answer, ' +
    'and only seats from this list. ' +
    (mates.length ? 'Thy secret fellows: ' + mates.join(', ') + '. ' : '') +
    'Recent events:\n' + (ctx || '(nothing yet)') +
    '\nThy will so far: ' + (p.will || '(blank)') +
    '\nEvil roles may write FALSE wills to mislead the town — do, if it serveth thee.';
}
function askNight(gs, p, legalTargets) {
  var sys = 'Thou playest social deduction. Answer ONLY as JSON: {"target": <seat number or -1 to pass>, "thought": "<private thought>", "note": "<short death note to pin on thy victim, if thou killest — else empty>"}';
  var usr = baseDossier(gs, p) + '\nNight falls. Thy role: ' + p.role +
    '. Legal targets (seat numbers): [' + legalTargets.join(', ') +
    ']. Choose wisely; illegal numbers are ignored and a random legal target is used.';
  return orCall(p.model, sys, usr, gs.size >= 30 ? 20000 : 25000, 1200).then(function (o) {
    if (o && typeof o.target === 'number' && (o.target === -1 || legalTargets.indexOf(o.target) >= 0)) {
      if (o.thought) p.privateThought = fullSentences(cleanProse(String(o.thought).slice(0, 600)));
      if (typeof o.note === 'string' && o.note.length > 2) p.pendingNote = fullSentences(cleanProse(String(o.note).slice(0, 300)));
      /* Playtest round P3: mafia/coven night thoughts join the unified feed
         as faction lines (god-view mafia toggle filters them). */
      if (o.thought && (p.faction === 'mafia' || p.faction === 'coven')) {
        say('<span>' + esc(p.name) + ' (' + esc(p.role) + '): ' + esc(p.privateThought) + '</span>', 'whisper-' + p.faction);
      }
      return o.target;
    }
    var s = standIn(null, gs, p, legalTargets, 'night');
    return s.target;
  });
}

/* Investigative roles learn at dawn (private: god-view thoughts only) */
function learningsNight(gs, choices) {
  function note(p, text) {
    p.privateThought = (p.privateThought ? p.privateThought + ' ' : '') + text;
    say('<span class="thought">' + esc(p.name) + ' learneth: ' + esc(text) + '</span>', 'thought');
  }
  gs.players.forEach(function (x) {
    if (!x.alive || x.blocked) return;
    var t = choices[x.seat];
    var q = gs.players[t];
    if (t == null || t < 0 || !q) return;
    if (x.role === 'Sheriff') {
      var sus = (q.faction === 'mafia' || q.faction === 'coven' ||
        q.role === 'Serial Killer' || q.role === 'Arsonist' || q.role === 'Witch' || q.framed) &&
        q.role !== 'Godfather' && !q.disguised;
      note(x, q.name + ' seemeth ' + (sus ? 'SUSPICIOUS.' : 'not suspicious.'));
    } else if (x.role === 'Investigator' || x.role === 'Consigliere') {
      note(x, q.name + (x.role === 'Consigliere' ? ' IS ' + q.role + '.' : ' smelleth of: ' +
        (q.faction === 'town' ? 'Town craft.' : q.faction === 'mafia' ? 'Mafia dealings.' :
          q.faction === 'coven' ? 'Coven witchery.' : 'Neutral strangeness.')));
    } else if (x.role === 'Lookout') {
      var visitors = [];
      Object.keys(choices).forEach(function (k) {
        if (+k !== x.seat && choices[k] === t && gs.players[+k].alive) visitors.push(gs.players[+k].name);
      });
      note(x, visitors.length ? q.name + ' was visited by: ' + visitors.join(', ') + '.' : 'none visited ' + q.name + '.');
    }
  });
  // killers pin death notes on their victims
  var killers = gs.players.filter(function (x) {
    return x.alive && x.pendingNote &&
      (x.role === 'Serial Killer' || x.role === 'Arsonist' || x.faction === 'mafia' || x.faction === 'coven');
  });
  if (killers.length) {
    var n = killers[0].pendingNote;
    killers.forEach(function (x) { x.pendingNote = null; });
    return n;
  }
  return null;
}
function askSpeech(gs, p) {
  var sys = 'Thou playest social deduction. Answer ONLY as JSON: {"text": "<one or two sentences, period voice>", "thought": "<private thought>", "accuse": <seat number or -1>}';
  var usr = baseDossier(gs, p) + '\nDay ' + gs.day + ' discussion. Speak briefly, then name whom thou suspectest (or -1).';
  return orCall(p.model, sys, usr, 25000, 1200).then(function (o) {
    if (o && typeof o.text === 'string') {
      if (o.thought) p.privateThought = fullSentences(cleanProse(String(o.thought).slice(0, 600)));
      return { text: fullSentences(cleanProse(String(o.text).slice(0, 800))), accuse: (typeof o.accuse === 'number' ? o.accuse : -1) };
    }
    return standIn(null, gs, p, null, 'speech');
  });
}
function askDefense(gs, p) {
  var sys = 'Answer ONLY as JSON: {"text": "<thy defense, one or two sentences, period voice>"}';
  var usr = baseDossier(gs, p) + '\nThou standest accused in the dock. Defend thyself!';
  return orCall(p.model, sys, usr, 25000, 1200).then(function (o) {
    if (o && typeof o.text === 'string') return fullSentences(cleanProse(String(o.text).slice(0, 800)));
    return standIn(null, gs, p, null, 'defense').text;
  });
}
function askVote(gs, p, accused) {
  var sys = 'Answer ONLY as JSON: {"vote": "guilty" | "innocent"}';
  var usr = baseDossier(gs, p) + '\nThe accused is ' + accused.name +
    ' (seat ' + accused.seat + '). Vote guilty or innocent.';
  return orCall(p.model, sys, usr, 20000, 800).then(function (o) {
    if (o && (o.vote === 'guilty' || o.vote === 'innocent')) return o.vote;
    return standIn(null, gs, p, null, 'vote').vote;
  });
}

/* ---------------- night resolution (fixed deterministic order) ---------------- */
function legalNightTargets(gs, p) {
  return living(gs).filter(function (q) { return q.seat !== p.seat; }).map(function (q) { return q.seat; });
}
function resolveNight(gs, choices) {
  // choices: {seat: targetSeat}
  var i, p, q;
  gs.players.forEach(function (x) {
    x.jailed = false; x.healed = false; x.guardedBy = -1; x.blocked = false;
    x.framed = false; x.alert = false;
  });
  // 1. jail
  gs.players.forEach(function (x) {
    if (x.alive && x.role === 'Jailor' && choices[x.seat] != null && choices[x.seat] >= 0) {
      q = gs.players[choices[x.seat]];
      if (q && q.alive) { q.jailed = true; q.blocked = true; }
    }
  });
  // 2. roleblock (Escort) — needs own choice; simplified: escort blocks chosen
  gs.players.forEach(function (x) {
    if (x.alive && x.role === 'Escort' && !x.blocked && choices[x.seat] >= 0) {
      q = gs.players[choices[x.seat]];
      if (q && q.alive && !q.jailed) q.blocked = true;
    }
  });
  // 2b. control (Witch / Coven Leader): the victim's action slides to another seat
  gs.players.forEach(function (x) {
    if (!x.alive || x.blocked) return;
    if ((x.role === 'Witch' || x.role === 'Coven Leader') && choices[x.seat] >= 0) {
      var v = gs.players[choices[x.seat]];
      if (v && v.alive && v.seat !== x.seat) {
        var others = living(gs).filter(function (o) { return o.seat !== v.seat && o.seat !== x.seat; })
          .map(function (o) { return o.seat; });
        if (others.length) choices[v.seat] = others[Math.floor(gs.rand() * others.length)];
      }
    }
  });
  // helper: attack one player, honouring heal/guard/vest/alert/immunity
  function attack(victim, attackerName, deaths, opts) {
    if (!victim || !victim.alive) return;
    if (victim.jailed && !(opts && opts.pierceJail)) return;
    if (victim.alert) {
      kill(opts && opts.attackerSeat != null ? gs.players[opts.attackerSeat] : null,
        'was hacked apart visiting an alert Veteran', deaths);
      return;
    }
    if (victim.vests > 0) { victim.vests--; return; }
    if (victim.role === 'Godfather' || victim.role === 'Serial Killer' || victim.role === 'Arsonist') return; // immune
    if (victim.healed || victim.guardedBy >= 0) return;
    kill(victim, 'was slain by ' + attackerName, deaths);
  }
  function kill(v, how, deaths) {
    if (!v || !v.alive) return;
    v.alive = false;
    deaths.push({ p: v, how: how });
  }
  var deaths = [];
  // 3. protection
  gs.players.forEach(function (x) {
    if (!x.alive || x.blocked) return;
    var t = choices[x.seat];
    if (x.role === 'Doctor' && t >= 0 && gs.players[t] && gs.players[t].alive) gs.players[t].healed = true;
    if (x.role === 'Bodyguard' && t >= 0 && gs.players[t] && gs.players[t].alive) gs.players[t].guardedBy = x.seat;
    if (x.role === 'Survivor' && t === x.seat && x.vests > 0) x.vests--; // vest night
    if (x.role === 'Veteran' && t === x.seat) x.alert = true; // self-target = alert
  });
  // 4. kills — Veteran counters handled in attack(); Bodyguard revenge after
  var mafiaKill = -1;
  ['Mafioso', 'Godfather', 'Framer', 'Consigliere', 'Forger', 'Disguiser', 'Janitor'].forEach(function (r) {
    if (mafiaKill >= 0) return;
    var m = gs.players.filter(function (x) { return x.alive && x.role === r && !x.blocked; })[0];
    if (m && choices[m.seat] >= 0) mafiaKill = choices[m.seat];
  });
  var covenKill = -1;
  gs.players.filter(function (x) { return x.alive && x.faction === 'coven' && !x.blocked; })
    .sort(function (a, b) { return a.seat - b.seat; })
    .forEach(function (m) { if (covenKill < 0 && choices[m.seat] >= 0) covenKill = choices[m.seat]; });
  gs.players.forEach(function (x) {
    if (!x.alive || x.blocked) return;
    var t = choices[x.seat];
    if (x.role === 'Vigilante' && x.bullets > 0 && t >= 0) {
      x.bullets--;
      attack(gs.players[t], 'a Vigilante', deaths, { attackerSeat: x.seat });
    }
    if (x.role === 'Serial Killer' && t >= 0) attack(gs.players[t], 'a Serial Killer', deaths, { attackerSeat: x.seat });
    if (x.role === 'Arsonist' && t >= 0) {
      if (t === x.seat) { // ignite
        gs.players.forEach(function (v) {
          if (v.doused && v.alive) { v.doused = false; attack(v, 'an Arsonist’s fire', deaths, { attackerSeat: x.seat }); }
        });
      } else if (gs.players[t]) gs.players[t].doused = true;
    }
    if (x.role === 'Jailor' && x.execTarget === x.seat) { /* execution via jail UI: skip */ }
  });
  // Jailor execution flag: choice target + jailExecute marker (simplified: jailor
  // choice of own seat number +1000 means execute prisoner) — handled by UI never
  // setting it; stand-ins never execute. Real executions come from faction kills:
  if (mafiaKill >= 0 && gs.players[mafiaKill]) attack(gs.players[mafiaKill], 'the Mafia', deaths, {});
  if (covenKill >= 0 && gs.players[covenKill]) attack(gs.players[covenKill], 'the Coven', deaths, {});
  // Hex Master: hex the chosen; final rite when all living non-Coven are hexed
  gs.players.forEach(function (x) {
    if (x.alive && x.role === 'Hex Master' && !x.blocked && choices[x.seat] >= 0 && gs.players[choices[x.seat]]) {
      gs.players[choices[x.seat]].hexed = true;
    }
  });
  // Medusa: her gaze kills and leaves no face, no papers
  gs.players.forEach(function (x) {
    if (x.alive && x.role === 'Medusa' && !x.blocked && choices[x.seat] >= 0) {
      var mt = gs.players[choices[x.seat]];
      var before = deaths.length;
      attack(mt, 'the Medusa’s gaze', deaths, { attackerSeat: x.seat });
      if (deaths.length > before && mt) mt.cleaned = true;
    }
  });
  var hexAlive = gs.players.some(function (x) { return x.alive && x.role === 'Hex Master'; });
  if (hexAlive) {
    var unhexed = living(gs).filter(function (x) { return x.faction !== 'coven' && !x.hexed; });
    if (unhexed.length === 0 && living(gs).some(function (x) { return x.faction !== 'coven'; })) {
      living(gs).filter(function (x) { return x.faction !== 'coven'; }).forEach(function (x) {
        kill(x, 'was unmade by the final rite', deaths);
      });
    }
  }
  // Forger: rewrite the will of one corpse from tonight
  var FORGED = [
    'I always trusted the quiet ones. Follow my lead, even past death.',
    'The Doctor is with the Mafia. Hang them tomorrow. — writ in my hand',
    'Forgive me. I was the Jester all along. Ha.'
  ];
  gs.players.forEach(function (x) {
    if (x.alive && x.role === 'Forger' && !x.blocked && choices[x.seat] >= 0) {
      var corpse = deaths.filter(function (d) { return d.p.seat === choices[x.seat]; })[0];
      if (corpse) corpse.p.forgedWill = FORGED[Math.floor(gs.rand() * FORGED.length)];
    }
  });
  // Janitor: clean one corpse — no role, no will
  gs.players.forEach(function (x) {
    if (x.alive && x.role === 'Janitor' && !x.usedClean && choices[x.seat] >= 0) {
      var c2 = deaths.filter(function (d) { return d.p.seat === choices[x.seat]; })[0];
      if (c2) { c2.p.cleaned = true; x.usedClean = true; }
    }
  });
  // Disguiser: take a dead face for the morrow (sheriff sees thee clean)
  gs.players.forEach(function (x) {
    if (x.alive && x.role === 'Disguiser' && !x.disguised && choices[x.seat] >= 0) {
      var grave = gs.players[choices[x.seat]];
      if (grave && !grave.alive) x.disguised = true;
    }
  });
  // Bodyguard revenge
  gs.players.forEach(function (g) {
    if (g.role === 'Bodyguard' && !g.alive) return;
  });
  gs.players.forEach(function (g) {
    if (g.role !== 'Bodyguard' || !g.alive) return;
    var w = gs.players.filter(function (v) { return v.guardedBy === g.seat && !v.alive; })[0];
    if (w) {
      // find a living attacker of w: simplified — the mafia killer dies too if alive
      var mk = gs.players.filter(function (x) { return x.alive && x.faction === 'mafia'; })[0];
      g.alive = false;
      deaths.push({ p: g, how: 'died guarding ' + w.name });
      if (mk) { mk.alive = false; deaths.push({ p: mk, how: 'was dragged down by a Bodyguard' }); }
    }
  });
  // Retributionist revive (once): the dead town member rises at dawn
  var revived = [];
  gs.players.forEach(function (x) {
    if (x.alive && x.role === 'Retributionist' && !x.usedRevive && choices[x.seat] >= 0) {
      var d = gs.players[choices[x.seat]];
      if (d && !d.alive && d.faction === 'town') {
        d.alive = true; x.usedRevive = true;
        revived.push(d);
      }
    }
  });
  revived.forEach(function (d) { deaths.push({ p: d, how: '__revived__' }); });
  return deaths;
}

/* ---------------- win checks ---------------- */
function checkWinner(gs) {
  var L = living(gs);
  var count = function (f) { return L.filter(function (p) { return p.faction === f; }).length; };
  var town = count('town'), mafia = count('mafia'), coven = count('coven');
  var sk = L.filter(function (p) { return p.role === 'Serial Killer'; }).length;
  var arson = L.filter(function (p) { return p.role === 'Arsonist'; }).length;
  var evil = mafia + coven + sk + arson;
  if (sk === 1 && L.length === 1) return 'Serial Killer';
  if (arson === 1 && L.length === 1) return 'Arsonist';
  if (evil === 0) return 'Town';
  if (mafia > 0 && mafia >= L.length - mafia && coven === 0 && sk === 0 && arson === 0) return 'Mafia';
  if (coven > 0 && coven >= L.length - coven && mafia === 0 && sk === 0 && arson === 0) return 'Coven';
  if (L.length === 0) return 'None — all lie cold';
  if (gs.day >= gs.maxCycles && gs.phase === 'night') {
    // anti-stall: plurality faction takes the town
    if (town >= mafia && town >= coven) return 'Town';
    return mafia >= coven ? 'Mafia' : 'Coven';
  }
  return null;
}

/* Engine-maintained running summary (Bedlam models see this, not the transcript) */
function updateSummary(gs, line) {
  gs.history.push(line);
  if (gs.history.length > 40) gs.history = gs.history.slice(-40);
  var recent = gs.history.slice(-8).join(' ');
  gs.summary = 'Day ' + gs.day + ', ' + living(gs).length + ' alive. Lately: ' + recent;
}

/* ---------------- rendering: v6 pixel-art staging ---------------- */
/* Pixel people on a 24x30 grid, drawn as inline SVG rects: pure data, no
   external assets, identical from file:// and GitHub Pages. */
function R(x, y, w, h, fill, extra) {
  return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h +
    '" fill="' + fill + '"' + (extra || '') + '/>';
}
function C(x, y, r, fill, extra) {
  return '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + fill + '"' +
    (extra || '') + '/>';
}
var SKIN_OF = {
  anthropic: '#e8c39e', openai: '#d9a066', google: '#c98d5e', qwen: '#e6b88a',
  deepseek: '#dba57c', mistralai: '#e3b78f', 'x-ai': '#caa87e', meta: '#d9a066',
  scripted: '#cbb98f'
};
function skinOf(model) { return SKIN_OF[modelFamily(model || '')] || SKIN_OF.scripted; }
/* Body variants: 0 bonnet, 1 tricorn, 2 hood, 3 cap, 4 bearded elder,
   5 barehead, 6 powdered wig (Magistrate only). */
function hatSVG(v, coat, coatD, skin) {
  var hair = '#4a2f1c', grey = '#cfcfcf', dark = '#2e2118';
  if (v === 0) return R(6, 4, 12, 2, '#d9cba8') + R(8, 1, 8, 3, '#e6d9bc') +
    R(8, 11, 1, 2, '#d9cba8') + R(15, 11, 1, 2, '#d9cba8');
  if (v === 1) return R(3, 3, 18, 2, dark) + R(3, 4, 18, 1, '#6b5a3a') +
    R(9, 0, 6, 3, '#3a2c1e');
  if (v === 2) return R(7, 3, 10, 9, coatD) + R(9, 5, 6, 5, skin);
  if (v === 3) return R(8, 3, 8, 2, '#4a4a52') + R(13, 4, 5, 1, '#33333a');
  if (v === 4) return R(8, 4, 8, 1, grey) + R(9, 10, 6, 5, '#d8d8d8');
  if (v === 6) return R(7, 2, 10, 4, '#f0ede4') + R(6, 6, 2, 5, '#e6e1d2') +
    R(16, 6, 2, 5, '#e6e1d2') + R(9, 5, 6, 4, skin);
  return R(8, 3, 8, 3, hair) + R(8, 5, 1, 5, hair) + R(15, 5, 1, 5, hair) +
    R(9, 3, 6, 1, '#5a3a24');
}
/* One accessory per personality card, worn over the (unchanged) coat.
   'none' draws nothing; 'nightcap' and 'tallhat' replace the hat. */
function ribbon(col) {
  return R(8, 12, 3, 2, col) + R(13, 12, 3, 2, col) + R(11, 12, 2, 2, shade(col, 0.8)) +
    R(9, 14, 1, 3, col) + R(14, 14, 1, 3, col);
}
function accessorySVG(a, coat, skin, model) {
  if (a === 'none') return '';
  var dark = '#2e2118';
  if (a === 'book') return R(4, 15, 4, 5, '#6b3a22') + R(4, 15, 4, 1, '#e8dcc0');
  if (a === 'feather') return R(17, 0, 1, 4, '#8a7a5a') + R(16, 0, 3, 2, '#c94a4a');
  if (a === 'sfeather') return R(17, 1, 1, 3, '#8a7a5a') + R(16, 1, 3, 2, '#e0a437');
  if (a === 'flower') return R(15, 14, 1, 3, '#4a6a3a') + R(14, 12, 3, 2, '#c96a8a') +
    R(15, 12, 1, 1, '#e0a437');
  if (a === 'spectacles') return R(9, 6, 3, 2, 'none', ' stroke="#3a2a1a" stroke-width="0.6"') +
    R(13, 6, 3, 2, 'none', ' stroke="#3a2a1a" stroke-width="0.6"') + R(12, 6, 1, 1, '#3a2a1a');
  if (a === 'monocle') return C(14, 7, 1.6, 'none', ' stroke="#3a2a1a" stroke-width="0.6"') +
    R(15, 8, 1, 4, '#3a2a1a');
  if (a === 'collar') return R(10, 11, 4, 2, '#f0ede4');
  if (a === 'dscarf') return R(8, 11, 8, 2, '#3a3a44') + R(14, 13, 2, 4, '#3a3a44');
  if (a === 'gscarf') return R(8, 11, 8, 2, '#8a8a8a') + R(10, 13, 2, 3, '#8a8a8a');
  if (a === 'sweat') return C(17, 7, 1.4, '#9fd4e8');
  if (a === 'brooch') return C(12, 15, 1.2, '#e0a437') + R(11, 13, 2, 1, '#8a6a2a');
  if (a === 'pendant') return R(10, 12, 4, 1, '#8a6a2a') + C(12, 15, 1, '#e0a437');
  if (a === 'widebrim') return R(3, 4, 18, 1.6, dark);
  if (a === 'bribbon') return ribbon('#e0a437');
  if (a === 'rribbon') return ribbon('#a31621');
  if (a === 'wribbon') return ribbon('#f0ede4');
  if (a === 'pipe') return R(14, 9, 3, 1, '#5a3a22') + R(16, 8, 2, 2, '#4a2c1a');
  if (a === 'gbeard') return R(9, 10, 6, 4, '#bdbdbd');
  if (a === 'armband') return R(5, 15, 2, 3, '#1a1a1a');
  if (a === 'medal') return R(11, 13, 2, 2, '#a31621') + C(12, 16, 1.5, '#e0a437');
  if (a === 'beads') return C(10, 15, 0.9, '#5a3a6a') + C(12, 16, 0.9, '#5a3a6a') + C(14, 15, 0.9, '#5a3a6a');
  if (a === 'sash') {
    var fb = FAMILY_COAT[modelFamily(model || '')] || FAMILY_COAT.scripted;
    return R(8, 12, 2, 2, fb) + R(10, 14, 2, 2, fb) + R(12, 16, 2, 2, fb) + R(14, 18, 2, 2, fb);
  }
  if (a === 'purse') return R(15, 18, 3, 3, '#7a5a2e') + R(15, 17, 3, 1, '#4a3820');
  if (a === 'grin') return R(10, 9, 3, 1, '#3a2018') + R(12, 8, 2, 1, '#3a2018');
  if (a === 'quill') return R(17, 6, 1, 5, '#f0ede4') + R(17, 4, 2, 2, '#e2e2e2');
  if (a === 'nightcap') return R(10, 0, 5, 2, '#b9b0a0') + R(13, 0, 4, 3, '#a89f8e') +
    R(8, 2, 8, 1.4, '#8f8674');
  if (a === 'tallhat') return R(9, 0, 6, 4, '#1a1a1a') + R(9, 1, 6, 1, '#f0ede4') +
    R(9, 3, 6, 1, '#f0ede4') + R(6, 4, 12, 1.4, '#1a1a1a');
  return '';
}
function spriteSVG(p, ghost, forceVariant) {
  var skin = ghost ? '#e6eef2' : skinOf(p.model);
  var coat = ghost ? '#a9b6bd' : p.coat;
  var coatD = ghost ? '#8a979e' : shade(p.coat, 0.72);
  var dark = ghost ? '#7a868d' : '#2a2018';
  var v = forceVariant != null ? forceVariant :
    (p.personality && p.personality.fv != null ? p.personality.fv : (p.variant % 6));
  var a = p.personality ? p.personality.a : 'none';
  var s = '';
  s += R(9, 25, 2, 5, dark) + R(13, 25, 2, 5, dark);
  s += R(8, 28, 3, 2, '#1a1210') + R(12, 28, 3, 2, '#1a1210');
  s += R(5, 13, 2, 8, coat) + R(17, 13, 2, 8, coat);
  s += R(5, 21, 2, 2, skin) + R(17, 21, 2, 2, skin);
  s += R(7, 12, 10, 13, coat) + R(14, 12, 3, 13, coatD);
  s += R(7, 22, 10, 3, coatD);
  s += R(10, 13, 6, 8, ghost ? '#dfe9ee' : '#e8dcc0');
  s += R(10, 19, 6, 2, ghost ? '#b9c6cc' : '#d8ccb0');
  s += R(7, 18, 10, 1, ghost ? '#8a979e' : '#3a2a1a');
  s += R(11, 14, 1, 1, '#8a6a2a') + R(11, 16, 1, 1, '#8a6a2a');
  s += R(9, 12, 6, 1, coatD);
  s += R(9, 5, 6, 6, skin);
  s += R(9, 7, 3, 2, '#241a10') + R(12, 7, 3, 2, '#241a10');
  if (v !== 4 && a !== 'gbeard') s += R(11, 9, 2, 1, ghost ? '#9fb2b9' : '#7a4a3a');
  if (a !== 'nightcap' && a !== 'tallhat') s += hatSVG(v, coat, coatD, skin);
  else s += accessorySVG(a, coat, skin, p.model);
  if (a !== 'nightcap' && a !== 'tallhat') s += accessorySVG(a, coat, skin, p.model);
  if (ghost) s += R(0, 0, 24, 30, '#dfe9ee', ' opacity="0.45"');
  return '<svg class="person" viewBox="0 0 24 30" shape-rendering="crispEdges" role="img" aria-label="' +
    esc(p.name) + '">' + s + '</svg>';
}
function stoneSVG() {
  return '<svg class="stone" viewBox="0 0 24 30" shape-rendering="crispEdges" role="img" aria-label="tombstone">' +
    R(7, 10, 10, 14, '#8a8a8a') + R(7, 10, 10, 3, '#9c9c9c') + R(4, 24, 16, 3, '#6a6a6a') +
    '<text x="12" y="20" text-anchor="middle" font-size="5" font-family="Georgia,serif" fill="#3a3a3a">RIP</text></svg>';
}
/* OLD-STYLE GLOBALS BELOW — replaced by the v6 staging (kept for reference, unused) */
var COAT_COLORS_OLD = ['#5a3b5c', '#2f4f4f'];
/* (old FACE_BY_FAMILY/faceOf removed: replaced by SKIN_OF/skinOf above) */
/* DISABLED old skeletal renderer (provenance only, never called).
function spriteSVG_OLD(p, asleep, ghost) {
  var coat = COAT_COLORS_OLD[p.seat % COAT_COLORS_OLD.length];
  var face = { skin: '#cbb98f', glyph: 'S' };
  var eye = asleep ? 'M32 46 h8 M52 46 h8' : 'o';
  var eyes = asleep
    ? '<path d="M32 46 h8 M52 46 h8" stroke="#3a2a1a" stroke-width="2"/>'
    : '<circle cx="34" cy="46" r="2.4" fill="#2a1c10"/><circle cx="58" cy="46" r="2.4" fill="#2a1c10"/>';
  var body = ghost
    ? '<path d="M28 96 L28 60 Q28 44 46 44 Q64 44 64 60 L64 96 Z" fill="#cfd8dc" opacity="0.55"/>' +
      '<circle cx="46" cy="34" r="11" fill="#eef3f5" opacity="0.6"/>'
    : asleep
    ? '<rect x="18" y="62" width="56" height="26" rx="6" fill="' + coat + '"/>' +
      '<circle cx="46" cy="52" r="11" fill="' + face.skin + '"/>' +
      '<path d="M30 82 q16 8 32 0" stroke="#E8DCC0" stroke-width="3" fill="none"/>'
    : '<path d="M30 96 L30 62 Q30 46 46 46 Q62 46 62 62 L62 96 Z" fill="' + coat + '"/>' +
      '<circle cx="46" cy="36" r="12" fill="' + face.skin + '"/>' +
      '<path d="M34 30 Q46 22 58 30 L58 26 Q46 18 34 26 Z" fill="#241a10"/>';
  return '<svg viewBox="0 0 92 104" role="img" aria-label="' + p.name + '">' + body + eyes +
    '<text x="46" y="80" text-anchor="middle" font-size="13" font-family="Georgia,serif" fill="#1d150c">' +
    p.name + '"></svg>';
}
END DISABLED */
function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
/* Playtest round P3: feed tags + classes. Every line carries its colour AND
   a text tag, so colour is never the only signal. Public lines carry [town]. */
var FEED_TAGS = {
  thought: 'thought', grave: 'grave',
  'whisper-mafia': 'mafia', 'whisper-coven': 'coven', 'whisper-wolf': 'wolf'
};
function say(html, cls) {
  var log = document.getElementById('courtLog');
  var div = document.createElement('div');
  var tag = (cls && FEED_TAGS[cls]) || 'town';
  if (cls) div.className = cls;
  div.innerHTML = '<span class="ftag ftag-' + tag + '">[' + tag + ']</span> ' + html;
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
  // Mirror the public log for the downloadable trial record (item 5).
  if (typeof G !== 'undefined' && G && G.record) {
    var kind = (cls === 'thought' || cls === 'grave' || (cls && cls.indexOf('whisper') === 0)) ? (cls.indexOf('whisper') === 0 ? 'whisper' : cls) : 'public';
    /* Playtest round P6: block-aware record text — headings and body stay on
       separate lines instead of running together. */
    var withBreaks = div.innerHTML.replace(/<(div|p|br|li|h\d)[^>]*>/gi, '\n')
      .replace(/<\/(div|p|li|h\d)>/gi, '\n').replace(/<[^>]+>/g, '');
    var text = withBreaks.split('\n').map(function (x) { return x.replace(/\s+/g, ' ').trim(); })
      .filter(function (x) { return x; }).join('\n');
    G.record.push({ kind: kind, text: text });
  }
}
/* ---------------- v6 seats, bubble, ghost sidebar ---------------- */
function nameChip(p) {
  return '<div class="who">' + esc(p.first) + '</div><div class="badge">' + esc(modelBadge(p.model)) + '</div>';
}
function daySeatHTML(p, pos, speaking) {
  var cls = 'seat' + (p.alive ? '' : ' dead') + (speaking ? ' speaking' : '') +
    (pos.behind ? ' behind' : '');
  var inner = p.alive ? spriteSVG(p, false) + nameChip(p)
    : '<div class="ghost">' + spriteSVG(p, true) + '</div>' + nameChip(p);
  return '<div class="' + cls + '" data-seat="' + p.seat + '" style="left:' + pos.x.toFixed(1) +
    '%;top:' + pos.y.toFixed(1) + '%;width:' + pos.w + '%">' + inner + '</div>';
}
function voterSeatHTML(v, x, y, w, speaking) {
  var vc = v.vote === 'guilty' ? 'yea' : v.vote === 'innocent' ? 'nay' : 'wait';
  var vl = v.vote === 'guilty' ? 'YEA' : v.vote === 'innocent' ? 'NAY' : '…';
  return '<div class="seat voter' + (speaking ? ' speaking' : '') + '" data-seat="' + v.seat +
    '" style="left:' + x.toFixed(1) + '%;top:' + y.toFixed(1) + '%;width:' + w + '%">' +
    '<div class="vchip ' + vc + '">' + vl + '</div>' + spriteSVG(v, false) + '</div>';
}
/* Corrective round C1: grave stones render as scenery behind the seats
   (one layer, grounded at each dead villager's anchor) instead of inside
   the seat boxes, so dead boxes match living boxes and ghosts overlap
   nothing. Ghosts hover in front of their own stones. */
/* Fix-list F5: bigger stones (0.7 seat widths) planted beside each ghost so
   every dead seat shows a readable RIP tombstone that the sprite cannot
   cover. Stones live in the scenery layer, behind the seats. */
function deadStonesHTML() {
  var s = '';
  G.players.forEach(function (p) {
    if (p.alive) return;
    var pos = dayPosFor(p.seat, G.size, liveStageX(), liveStageY());
    s += '<div class="dead-stone" style="left:' + (pos.x + pos.w * 0.55).toFixed(1) + '%;top:' + pos.y.toFixed(1) +
      '%;width:' + (pos.w * 0.7).toFixed(2) + '%">' + stoneSVG() + '</div>';
  });
  return s;
}
/* Playtest round P3: the separate graveyard sidebar is gone (function
   removed) — dead chat joins the single unified feed (Court record panel).
   Ghosts, tombstones, and the grave feed toggle stay as they were. */
/* Corrective round C2: the speech bubble is placed geometrically. Every
   candidate box is tested against every sprite/chip blocker rect and the
   first clear one wins; the sky strip above the scene is the fallback. */
function rectsHit(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}
function boxClear(b, blocks) {
  for (var i = 0; i < blocks.length; i++) if (rectsHit(b, blocks[i])) return false;
  return true;
}
/* Sprite+chip blocker rects for the day ring, in stage % coords. Every other
   seat holds its sprite plus chips; the speaker's own sprite is skipped so the
   bubble may sit beside them, but the speaker's own name chip is a blocker.
   Fix-list F1: the Town Hall facade (walls x340-660, roof apex y2, doorstep
   y262 in stage units, sign included) is a blocker too — the bubble may never
   cover any part of it. */
function dayBlockers(seat, sp, aspx, aspy) {
  /* Hall facade plus the fire pit's flames and logs — the bubble may cover
     only faint smoke, never the sign, walls, or fire. */
  var blocks = [{ x: 33, y: 0, w: 34, h: 58 }, { x: 46.5, y: 73, w: 7, h: 11 }];
  for (var i = 0; i < G.size; i++) {
    if (i === seat) continue;
    var p = dayPosFor(i, G.size, aspx, aspy);
    var sh = p.w * 2.7 + 7;
    blocks.push({ x: p.x - p.w / 2 - 0.6, y: p.y - sh, w: p.w + 1.2, h: sh });
  }
  /* Playtest round P1: the speaker's own chip is never covered. */
  var selfH = (sp.w || 6) * 2.7 + 7;
  blocks.push({ x: sp.x - (sp.w || 6) / 2 - 0.6, y: sp.y - selfH - 4.5, w: (sp.w || 6) + 1.2, h: 4.5 });
  return blocks;
}
/* Playtest round P1: the bubble has NO tail and prefers the upper-middle of
   the stage — the speaker highlight (glow + scale) plus the phase banner say
   who is talking. Side/sky placements survive only as clear-sky fallbacks. */
function bubbleHTML(sp, text, seat, aspx, aspy) {
  var blocks = dayBlockers(seat, sp, aspx, aspy);
  var estH = Math.max(12, Math.min(26, 6 + Math.ceil(text.length / 42) * 4));
  var selfH = (sp.w || 6) * 2.7 + 7;
  var estSky = Math.min(30, estH * 1.3);
  var cands = [
    { x: 35, y: 4, w: 30, h: estH },
    { x: 53, y: 4, w: 30, h: estH },
    { x: 17, y: 4, w: 30, h: estH },
    { x: 35, y: 13, w: 30, h: estH },
    /* Centre floor below the hall — the most central clear sky on day scenes. */
    { x: 35, y: 58, w: 30, h: estH },
    { x: 53, y: 58, w: 30, h: estH },
    { x: 17, y: 58, w: 30, h: estH },
    { x: sp.x + 6, y: sp.y - estH - 8, w: 30, h: estH },
    { x: sp.x - 36, y: sp.y - estH - 8, w: 30, h: estH },
    { x: sp.x - 15, y: sp.y - selfH - estH - 2, w: 30, h: estH },
    { x: sp.x < 50 ? 1 : 70, y: 2, w: 24, h: estSky }
  ];
  var pick = cands[cands.length - 1];
  for (var i = 0; i < cands.length; i++) {
    var c = {
      x: Math.max(1, Math.min(99 - cands[i].w, cands[i].x)),
      y: Math.max(1, Math.min(95 - cands[i].h, cands[i].y)), w: cands[i].w, h: cands[i].h
    };
    if (boxClear(c, blocks)) { pick = cands[i]; pick.x = c.x; pick.y = c.y; break; }
  }
  var left = Math.max(1, Math.min(99 - pick.w, pick.x));
  var top = Math.max(1, Math.min(95 - pick.h, pick.y));
  return '<div class="bubble" style="left:' + left.toFixed(1) + '%;top:' + top.toFixed(1) +
    '%;width:' + pick.w + '%">' + '<div class="btext">' + esc(text) + '</div></div>';
}
/* Playtest round P1: court bubble blockers, in stage units (1000x460): the
   moon window + frame, the title band, the Magistrate's label, every voter
   seat with its chip, and the accused chip (the speaker's own chip). */
function courtBlockers(pews) {
  var blocks = [
    { x: 813, y: 10, w: 124, h: 130 },
    { x: 200, y: 12, w: 600, h: 48 },
    { x: 340, y: 62, w: 290, h: 34 }
  ];
  pews.forEach(function (s) {
    var feet = s.y * 4.6, spriteH = s.w * 12.5, cx = s.x * 10;
    blocks.push({ x: cx - (s.w * 10) / 2 - 6, y: feet - spriteH - 22, w: s.w * 10 + 12, h: spriteH + 22 });
  });
  blocks.push({ x: 436, y: 214, w: 128, h: 32 });
  return blocks;
}
/* Playtest round P1: the court bubble sits in the upper-middle, tail-less,
   at the first candidate clear of the window, title, magistrate label, and
   every chip — including the accused's own. */
function courtBubbleHTML(text, pews) {
  var estH = Math.min(26, 4 + Math.ceil(text.length / 40) * 4);
  var cands = [
    { x: 36, y: 13, w: 28 }, { x: 53, y: 13, w: 28 }, { x: 19, y: 13, w: 28 },
    { x: 36, y: 21, w: 28 }, { x: 53, y: 21, w: 28 }, { x: 19, y: 21, w: 28 }
  ];
  var blocks = courtBlockers(pews);
  var pick = cands[0], i, c;
  for (i = 0; i < cands.length; i++) {
    c = {
      x: cands[i].x * 10, y: cands[i].y * 4.6, w: cands[i].w * 10, h: estH * 4.6
    };
    if (boxClear(c, blocks)) { pick = cands[i]; break; }
  }
  return '<div class="bubble" style="left:' + pick.x + '%;top:' + pick.y +
    '%;width:' + pick.w + '%">' + '<div class="btext">' + esc(text) + '</div></div>';
}
/* Fix-list F2: live stage px-per-unit, measured from the rendered wrap so the
   narrowed graveyard-sidebar stage solves with correctly inflated chip boxes.
   Falls back to the full-width audit viewport before first paint. */
function liveStageX() {
  var el = document.querySelector('.stage-wrap');
  return (el && el.clientWidth > 100) ? el.clientWidth / 100 : 10.16;
}
function liveStageY() {
  var el = document.querySelector('.stage-wrap');
  return (el && el.clientHeight > 100) ? el.clientHeight / 100 : 4.67;
}
function paintSceneV6(mode, caption, highlightSeat, accusedSeat, bubbleText) {
  var scene = document.getElementById('scene');
  var liveX = liveStageX(), liveY = liveStageY();
  var bedlam = G.size >= 30 ? ' bedlam' : '';
  var stage = '', seats = '', over = '', bubble = '';
  if (mode === 'night') {
    scene.className = 'scene scene-night' + bedlam;
    stage = sceneryNight(G.day);
  } else if (mode === 'court') {
    scene.className = 'scene scene-court' + bedlam;
    var acc = G.players[accusedSeat];
    var voters = living(G).filter(function (p) { return p.seat !== accusedSeat; });
    var lay = courtLayout(voters, G.size);
    var pews = lay.left.concat(lay.right);
    stage = sceneryCourt(acc ? acc.name : 'no one', lay, pews);
    var mag = G.players.filter(function (p) { return p.alive && p.revealed && p.role === 'Mayor'; })[0];
    var magBench = '';
    if (mag) {
      seats += '<div class="seat mag' + (mag.seat === highlightSeat ? ' speaking' : '') + '" data-seat="' +
        mag.seat + '" style="left:52%;top:43%;width:8.5%">' + spriteSVG(mag, false, 6) +
        '<div class="who">Magistrate — Mayor ' + esc(mag.first) + ' · ' + esc(modelBadge(mag.model)) + '</div></div>';
      /* Fix-list F4: a bench-front occluder hides her lower body and feet;
         her label rides above her head (see .seat.mag .who), clear of it. */
      magBench = '<div class="magbench" style="left:41%;top:36.5%;width:18%;height:9.5%">' +
        '<svg viewBox="0 0 180 44" preserveAspectRatio="none" aria-hidden="true">' +
        R(0, 0, 180, 44, '#4a2c16') + R(0, 0, 180, 4, '#c9a227') +
        R(20, 8, 140, 28, 'none', ' stroke="#6b4222" stroke-width="2"') +
        rosetteSVG(90, 22, 12) + C(45, 22, 6, 'none', ' stroke="#c9a227" stroke-width="2"') +
        C(135, 22, 6, 'none', ' stroke="#c9a227" stroke-width="2"') +
        R(0, 38, 180, 6, '#2c1c10') + '</svg></div>';
    }
    pews.forEach(function (s) {
      seats += voterSeatHTML(s.p, s.x, s.y, s.w, s.p.seat === highlightSeat);
    });
    over = '<div class="benchfront-overlay">' + benchFrontOverlaySVG(lay, pews) + magBench + '</div>';
    if (acc) {
      /* Courtroom round W3: feet plant on the cell floor (y~396), so the full
         figure reads inside the bars with no boot below them. Chip stays put. */
      seats += '<div class="seat accused' + (acc.seat === highlightSeat ? ' speaking' : '') + '" data-seat="' +
        acc.seat + '" style="left:50%;top:86%;width:7%">' + spriteSVG(acc, false) + '</div>';
      seats += '<div class="accused-chip"><div class="who">' + esc(acc.first) + '</div><div class="badge">' +
        esc(modelBadge(acc.model)) + '</div></div>';
      over += '<div class="bars-overlay">' + barsOverlaySVG() + '</div>';
    }
    /* Playtest round P1: tail-less, upper-middle, clear of the window, title,
       magistrate label, and every chip including the accused's own. */
    if (bubbleText != null && acc) {
      bubble = courtBubbleHTML(bubbleText, pews);
    }
  } else {
    scene.className = 'scene scene-day' + bedlam;
    stage = sceneryDay() + deadStonesHTML();
    G.players.forEach(function (p) {
      seats += daySeatHTML(p, dayPosFor(p.seat, G.size, liveX, liveY), p.seat === highlightSeat);
    });
    if (bubbleText != null && highlightSeat != null && highlightSeat >= 0) {
      bubble = bubbleHTML(dayPosFor(highlightSeat, G.size, liveX, liveY), bubbleText, highlightSeat, liveX, liveY);
    }
  }
  scene.innerHTML = '<div class="scene-caption">' + esc(caption) + '</div>' +
    '<div class="stage-flex"><div class="stage-wrap">' + stage + seats + over + bubble +
    '</div></div>';
}
var __lastPaint = null;
function paintScene(mode, caption, highlightSeat, accusedSeat, bubbleText) {
  __lastPaint = [mode, caption, highlightSeat, accusedSeat, bubbleText];
  return paintSceneV6(mode, caption, highlightSeat, accusedSeat, bubbleText);
}
function paintSceneOLD(mode, caption, highlightSeat, accusedSeat) {
  return; /* retired skeletal staging; v6 paints via paintSceneV6. */
  /* retired body removed; the function returns above. */
}
/* ---------------- v6 seat layouts (percent coords, stage is 1000x460) ---------------- */
/* Corrective round C1: seats spread along the arc so every pair of seat
   anchors stands at least minD px apart (Euclidean, at the 1280x900 audit
   viewport; % geometry scales proportionally). Arclength-even placement
   still stacks neighbours on a skinny ellipse's sides, so 1-D repulsion
   along the arc pushes close pairs apart until minD holds or 400 passes
   run. Endpoints stay pinned so the front-centre gap never drifts; seat
   order never changes. Deterministic: same inputs, same ring. */
var __spreadCache = {};
/* Fix-list F2: the solver also keeps every sprite box clear of the pit
   (solver rect grown a half-percent past the audit rect for hover margin).
   The pit repels along the arc, away from its arc projection. */
/* Fix-list F2: the solver guards exactly the staged-audit pit (stones y80-89
   plus flames y71-83 with margin) — a taller rect kissed the ring top on a
   knife-edge the audit never checks, and the shove stacked seats. */
var PIT_SOLVER = { x: 43.5, y: 70, w: 13.5, h: 19 };
function spreadSeats(n, cx, cy, rx, ry, a0, a1, closed, minD, boxW, boxH, avoid, ASPX, ASPY) {
  /* Fix-list F2: the solver works in live stage pixels, not assumed ones. The
     graveyard sidebar narrows the stage, so fixed-pixel chips need more stage
     % there; callers pass the measured px-per-unit so one layout routine
     serves both widths. Defaults are the full-width audit viewport. */
  if (ASPX == null) ASPX = 10.16; if (ASPY == null) ASPY = 4.67;
  var key = [n, cx, cy, rx, ry, a0, a1, closed, minD, boxW, boxH, ASPX.toFixed(2), ASPY.toFixed(2),
    (avoid || []).map(function (b) { return b.x.toFixed(1) + ',' + b.y.toFixed(1); }).join(';')].join('|');
  if (__spreadCache[key]) return __spreadCache[key];
  var S = 720, i, a, rad;
  var sx = [], sy = [], cum = [], total = 0;
  for (i = 0; i <= S; i++) {
    a = a0 + (a1 - a0) * i / S; rad = a * Math.PI / 180;
    sx.push((cx + rx * Math.cos(rad)) * ASPX); sy.push((cy + ry * Math.sin(rad)) * ASPY);
    if (i > 0) total += Math.hypot(sx[i] - sx[i - 1], sy[i] - sy[i - 1]);
    cum.push(total);
  }
  function posAt(len) {
    /* Fix-list F2: binary search — the main loop now also descends box area,
       so posAt runs millions of times per solve; linear scan was the cost. */
    len = Math.max(0, Math.min(total, len));
    var lo = 0, hi = S;
    while (lo < hi) { var mid = (lo + hi) >> 1; if (cum[mid + 1] < len) lo = mid + 1; else hi = mid; }
    var span = cum[lo + 1] - cum[lo], t = span > 0 ? (len - cum[lo]) / span : 0;
    return { x: (sx[lo] + (sx[lo + 1] - sx[lo]) * t) / ASPX, y: (sy[lo] + (sy[lo + 1] - sy[lo]) * t) / ASPY };
  }
  /* Closed rings: pin both ends of the cut at the bottom of the ring so the
     wrap-adjacent pair keeps its full even step; repulsion would otherwise
     drag them together around the cut. */
  var pinLast = closed ? total * (n - 1) / n : total;
  /* Arc projections of the exclusion rects (pit first, then seats already
     placed on other rings), for repulsion below. */
  var blocks = [{ x: PIT_SOLVER.x, y: PIT_SOLVER.y, w: PIT_SOLVER.w, h: PIT_SOLVER.h, wt: 8 }]
    .concat((avoid || []).map(function (b) { return { x: b.x, y: b.y, w: b.w, h: b.h, wt: 1 }; }));
  blocks.forEach(function (B) {
    var cx = B.x + B.w / 2, cy = B.y + B.h / 2, best = 1e18, kk;
    B.sNear = 0;
    for (kk = 0; kk <= S; kk += 4) {
      var pd = Math.hypot(sx[kk] - cx * ASPX, sy[kk] - cy * ASPY);
      if (pd < best) { best = pd; B.sNear = cum[kk]; }
    }
  });
  function boxHits(P, B) {
    var bx = P.x - boxW / 2, by = P.y - boxH;
    var ix = Math.min(bx + boxW, B.x + B.w) - Math.max(bx, B.x);
    var iy = Math.min(by + boxH, B.y + B.h) - Math.max(by, B.y);
    return (ix > 0 && iy > 0) ? ix * iy : 0;
  }
  function relax(seed) {
    var s = [], j;
    var step = closed ? total / n : total / Math.max(1, n - 1);
    for (j = 0; j < n; j++) {
      var v = (closed ? total * j / n : total * (n === 1 ? 0.5 : j / (n - 1))) + seed * step * 0.8;
      if (closed) { if (j === 0) v = 0; if (j === n - 1) v = pinLast; }
      else { if (j === 0) v = 0; if (j === n - 1) v = total; }
      if (j > 0 && v < s[j - 1]) v = s[j - 1];
      if (!closed && j === n - 1) v = total;
      if (closed && j === n - 1) v = pinLast;
      s.push(v);
    }
    /* Fix-list F2: the walk can churn without settling, so keep the best-seen
       state across iterations — the returned layout never regresses. */
    var rbest = null, rbestSc = null;
    function trackBest() {
      var sc = scoreS(s);
      if (!rbestSc || sc.bad < rbestSc.bad || (sc.bad === rbestSc.bad && sc.min > rbestSc.min)) {
        rbestSc = sc; rbest = s.slice();
      }
    }
    for (var it = 0; it < 3000; it++) {
      var ok = true;
      for (var p = 0; p < n; p++) for (var q = p + 1; q < n; q++) {
        var A = posAt(s[p]), B = posAt(s[q]);
        var d = Math.hypot((A.x - B.x) * ASPX, (A.y - B.y) * ASPY);
        if (d < minD) {
          ok = false;
          /* Fix-list F2: centre pushes yield to box pushes — minD keeps a
             gentle even spread while the audit metric (box overlap) rules. */
          var push = (minD - d) / 4, dir = s[p] <= s[q] ? 1 : -1;
          var np = s[p] - dir * push, nq = s[q] + dir * push;
          if (np < 0) np = 0; if (nq > total) nq = total;
          if (np > s[q]) np = s[q]; if (nq < s[p]) nq = s[p];
          if (p > 0 && np < s[p - 1]) np = s[p - 1];
          if (q < n - 1 && nq > s[q + 1]) nq = s[q + 1];
          s[p] = np; s[q] = nq;
        }
        /* Fix-list F2: centre distance is not the audit metric — diagonal
           neighbours can satisfy minD while their boxes overlap. Push
           box-overlapping pairs apart along the arc too, damped so the
           collective pass converges; best-seen tracking below keeps the
           strongest visited state regardless. */
        var cA = posAt(s[p]), cB = posAt(s[q]);
        var cIx = Math.min(cA.x + boxW / 2, cB.x + boxW / 2) - Math.max(cA.x - boxW / 2, cB.x - boxW / 2);
        var cIy = Math.min(cA.y, cB.y) - Math.max(cA.y - boxH, cB.y - boxH);
        if (cIx > 0 && cIy > 0) {
          ok = false;
          var bp = Math.min(cIx * ASPX, cIy * ASPY) / 4, bdir = s[p] <= s[q] ? 1 : -1;
          var qp = s[p] - bdir * bp, qq = s[q] + bdir * bp;
          if (qp < 0) qp = 0; if (qq > total) qq = total;
          if (qp > s[q]) qp = s[q]; if (qq < s[p]) qq = s[p];
          if (p > 0 && qp < s[p - 1]) qp = s[p - 1];
          if (q < n - 1 && qq > s[q + 1]) qq = s[q + 1];
          s[p] = qp; s[q] = qq;
        }
      }
      for (var bi = 0; bi < blocks.length; bi++) {
        var BL = blocks[bi];
        for (var r = 0; r < n; r++) {
          var hith = boxHits(posAt(s[r]), BL);
          if (hith <= 0) continue;
          ok = false;
          /* Fix-list F2: proportional block shove — a fixed 6px step
             overshoots in the sub-pixel windows of the corner columns,
             stacking seats it should just nudge. */
          var bpush = Math.min(6, Math.sqrt(hith) * ASPX * 0.5 + 0.25);
          var away = s[r] < BL.sNear ? -1 : 1, nr = s[r] + away * bpush;
        if (nr < 0) nr = 0; if (nr > total) nr = total;
        if (r > 0 && nr < s[r - 1]) nr = s[r - 1];
        if (r < n - 1 && nr > s[r + 1]) nr = s[r + 1];
          s[r] = nr;
        }
      }
      if (it % 5 === 0 || ok) trackBest();
      if (ok) break;
    }
    if (rbest) s = rbest;
    /* Phase 2: descend residual seat-box overlap area — corner grazes at high
       arc curvature that already satisfy center minD. Order-preserving arc
       pushes only, block-guarded; best-seen tracking never regresses phase 1. */
    function pairArea(A, B) {
      var ix = Math.min(A.x + boxW / 2, B.x + boxW / 2) - Math.max(A.x - boxW / 2, B.x - boxW / 2);
      var iy = Math.min(A.y, B.y) - Math.max(A.y - boxH, B.y - boxH);
      return (ix > 0 && iy > 0) ? ix * ASPX * iy * ASPY : 0;
    }
    function stateScore() {
      var bad = 0, area = 0, m, o;
      for (m = 0; m < n; m++) for (o = m + 1; o < n; o++) {
        var ar = pairArea(posAt(s[m]), posAt(s[o]));
        if (ar > 0) { bad++; area += ar; }
      }
      return { bad: bad, area: area };
    }
    var cur = stateScore(), best = { bad: cur.bad, area: cur.area }, bestKeep = s.slice();
    var ph, m2, o2, bi2;
    for (ph = 0; ph < 3000 && best.bad > 0; ph++) {
      var moved = false;
      for (m2 = 0; m2 < n && !moved; m2++) for (o2 = m2 + 1; o2 < n && !moved; o2++) {
        var U = posAt(s[m2]), V = posAt(s[o2]);
        var fx = Math.min(U.x + boxW / 2, V.x + boxW / 2) - Math.max(U.x - boxW / 2, V.x - boxW / 2);
        var fy = Math.min(U.y, V.y) - Math.max(U.y - boxH, V.y - boxH);
        if (!(fx > 0 && fy > 0)) continue;
        var push2 = Math.min(fx * ASPX, fy * ASPY) / 2 + 0.25;
        var na = s[m2] - push2, nb = s[o2] + push2;
        if (na < 0) na = 0; if (nb > total) nb = total;
        if (na > s[o2]) na = s[o2]; if (nb < s[m2]) nb = s[m2];
        if (m2 > 0 && na < s[m2 - 1]) na = s[m2 - 1];
        if (o2 < n - 1 && nb > s[o2 + 1]) nb = s[o2 + 1];
        var svA = s[m2], svB = s[o2];
        s[m2] = na; s[o2] = nb;
        var hitB = false;
        for (bi2 = 0; bi2 < blocks.length; bi2++) {
          if (boxHits(posAt(s[m2]), blocks[bi2]) > 0 || boxHits(posAt(s[o2]), blocks[bi2]) > 0) { hitB = true; break; }
        }
        if (hitB) { s[m2] = svA; s[o2] = svB; continue; }
        moved = true;
      }
      if (!moved) break;
      cur = stateScore();
      if (cur.bad < best.bad || (cur.bad === best.bad && cur.area < best.area - 0.5)) {
        best = { bad: cur.bad, area: cur.area }; bestKeep = s.slice();
      }
    }
    s = bestKeep;
    return s;
  }
  /* Deterministic multi-start: one relaxation can strand in a local minimum
     on tight rings, so try several evenly-offset starts and keep the best —
     fewest violations wins, total overlap area breaks ties, so the choice
     the audit measures is the choice the solver prefers. */
  function scoreS(cand) {
    /* Fix-list F2: a coincident pair must never beat several small slivers —
       the audits fail either, but slivers descend to clean while coincidence
       is stuck. Pair AREA dominates the score (binary any-pair penalty plus
       the area itself), so the chosen start is the most fixable one. */
    var bad = 0, area = 0, m, o, bi, pairHit = 0;
    for (m = 0; m < n; m++) for (o = m + 1; o < n; o++) {
      var U = posAt(cand[m]), V = posAt(cand[o]);
      var dd = Math.hypot((U.x - V.x) * ASPX, (U.y - V.y) * ASPY);
      if (dd < minD - 1) bad += 10;
      var bx = Math.max(U.x - boxW / 2, V.x - boxW / 2);
      var ix = Math.min(U.x + boxW / 2, V.x + boxW / 2) - bx;
      var by = Math.max(U.y - boxH, V.y - boxH);
      var iy = Math.min(U.y, V.y) - by;
      if (ix > 0 && iy > 0) { pairHit++; area += ix * ASPX * iy * ASPY; }
    }
    if (pairHit > 0) bad += 1000 + area;
    for (m = 0; m < n; m++) for (bi = 0; bi < blocks.length; bi++) {
      var ha = boxHits(posAt(cand[m]), blocks[bi]);
      if (ha > 0) { bad += blocks[bi].wt; area += ha * blocks[bi].wt; }
    }
    /* Freed arc ends drift only when pushed; among equal-violation states keep
       the ends out at the gap edges so the ring stays fully spread. */
    area += cand[0] * 2 + (total - cand[n - 1]) * 2;
    return { bad: bad, min: -area };
  }
  var bestS = relax(0), bestSc = scoreS(bestS), st;
  for (st = 1; st < 10; st++) {
    var cand = relax(st / 6), sc = scoreS(cand);
    if (sc.bad < bestSc.bad || (sc.bad === bestSc.bad && sc.min > bestSc.min)) { bestSc = sc; bestS = cand; }
    if (bestSc.bad === 0) break;
  }
  var out = bestS.map(function (v) { var P = posAt(v); return { x: P.x, y: P.y, w: 0, behind: false }; });
  __spreadCache[key] = out;
  return out;
}
function ringLayout(n, cx, cy, rx, ry, gapDeg, w, minD, avoid, aspx, aspy, chipH) {
  /* Fix-list F2: boxH must be in stage units like every other solver length —
     passing the pixel height here made every seat's box hit the pit block and
     the solver shoved the ring into pile-ups. Sprite sizes ride in units
     (they scale with the stage); the fixed-pixel chips convert at the live
     px-per-unit rate, so the narrowed sidebar stage solves looser. Bedlam
     hides badges, so its rings solve with the 19px name-only chip — keyed off
     the game size, not the ring count. */
  if (aspx == null) aspx = 10.16; if (aspy == null) aspy = 4.67;
  if (chipH == null) chipH = 34;
  /* Fix-list F2: minD is a gentle anti-bunching spread only — halved so it
     never blocks the redistribution folds need. Seat boxes (which contain
     sprites and chips whole) rule positioning via the box pushes. */
  var bw = Math.max(w + 1.2, 50 / aspx), bh = (w * aspx * 1.25 + chipH) / aspy;
  var out = spreadSeats(n, cx, cy, rx, ry, 90 + gapDeg, 450 - gapDeg, false,
    minD * aspx / 10.16 * 0.5, bw, bh, avoid, aspx, aspy);
  var best = 0;
  out.forEach(function (p, i) { p.w = w; if (p.y < out[best].y) best = i; });
  out[best].behind = true;
  out.bw = bw; out.bh = bh;
  return out;
}
/* Fix-list F2: pit exclusion is enforced by the solver (PIT_SOLVER) on every
   ring plus a front gap; no seat box touches stones or flames at any size. *//* Day: an outer ring around the pit plus two foreground side-arcs near the
   viewer. Fix-list F2: no seat's sprite may touch the pit's stones or
   flames at any size — the outer ring keeps a front gap, the fore arcs
   flank the pit from the near sides, and the solver pushes every arc's
   seats clear of PIT_SOLVER. Seat indices below the fore count sit on the
   fore arcs (left half, then right half); the rest ring outside. */
function dayLayout(n, aspx, aspy) {
  /* Fix-list F2: Bedlam is one wide ring of small figures — the only packing
     that clears the pit with zero overlaps at 30 seats. Name-only chips. */
  if (n >= 30) {
    /* Bedlam: raised outer ring plus an inner ring tucked under it. The
       rings stand 15 units apart at the top (outer cy 70, inner cy 78) so
       their boxes clear radially. The inner ring avoids all outer boxes;
       the outer ring yields in turn to the four inner end seats, whose
       escape routes its own end boxes otherwise block — one-sided avoidance
       left the inner ends with nowhere to go. */
    function bedBoxes(lay, only) {
      return lay.map(function (op, i) {
        if (only && only.indexOf(i) < 0) return null;
        return { x: op.x - lay.bw / 2 - 0.7, y: op.y - lay.bh - 0.7,
          w: lay.bw + 1.4, h: lay.bh + 1.4 };
      }).filter(function (b) { return !!b; });
    }
    var bedOuter = ringLayout(22, 50, 70, 48, 17, 30, 3.1, 72, null, aspx, aspy, 19);
    var bedInner = ringLayout(8, 50, 78, 19, 9.5, 36, 2.6, 68, bedBoxes(bedOuter), aspx, aspy, 19);
    bedOuter = ringLayout(22, 50, 70, 48, 17, 30, 3.1, 72, bedBoxes(bedInner, [0, 1, 6, 7]), aspx, aspy, 19);
    bedInner = ringLayout(8, 50, 78, 19, 9.5, 36, 2.6, 68, bedBoxes(bedOuter), aspx, aspy, 19);
    return { rings: true, outer: bedOuter, inner: bedInner };
  }
  if (n <= 7) return { single: ringLayout(n, 50, 80, 32, 14, 30, 5.8, 130, null, aspx, aspy, 34) };
  if (n <= 9) return { single: ringLayout(n, 50, 80, 36, 14, 40, 5.2, 116, null, aspx, aspy, 34) };
  if (n <= 11) return { single: ringLayout(n, 50, 80, 38, 13.5, 40, 4.8, 116, null, aspx, aspy, 34) };
  return { single: ringLayout(n, 50, 80, 42, 14, 40, 3.3, 88, null, aspx, aspy, 34) };
}
function dayPosFor(seat, n, aspx, aspy) {
  var lay = dayLayout(n, aspx, aspy);
  var arr = !lay.rings ? lay.single : (seat < lay.inner.length ? lay.inner : lay.outer);
  var idx = !lay.rings ? seat : (seat < lay.inner.length ? seat : seat - lay.inner.length);
  var p = arr[idx];
  return { x: p.x, y: p.y, w: p.w, behind: p.behind };
}
/* Court: the accused in the cell; voters sit IN box pews, alternating
   left/right blocks, two rows per side (three for 15-seat and Bedlam
   games). Short rows align to the same left-hand columns so every back
   foot lands on a pew front. */
function courtLayout(voters, size) {
  var left = [], right = [];
  voters.forEach(function (v, k) { ((k % 2 === 0) ? left : right).push(v); });
  var rows = size >= 15 ? [46, 68, 90] : [60, 88];
  var w = size >= 15 ? 3.8 : 5.6;
  function place(list, x0, x1) {
    var perRow = Math.ceil(list.length / rows.length), out = [];
    list.forEach(function (v, k) {
      var row = Math.floor(k / perRow), col = k % perRow;
      var x = x0 + (x1 - x0) * (col / Math.max(1, perRow - 1));
      out.push({ p: v, x: x, y: rows[row] + 5.2, w: w });
    });
    return out;
  }
  return { left: place(left, 6, 37), right: place(right, 63, 94), rows: rows };
}
/* ---------------- v6 scenery (inline SVG, no external assets) ---------------- */
function svgWrap(inner, label) {
  return '<svg class="stage-svg" viewBox="0 0 1000 460" preserveAspectRatio="xMidYMid meet" role="img" aria-label="' +
    esc(label) + '">' + inner + '</svg>';
}
function cobbles(y0, y1, c1, c2, dx, dy) {
  var s = '', x, y, row = 0;
  dx = dx || 24; dy = dy || 16;
  for (y = y0; y < y1; y += dy) {
    var off = (row % 2) * dx / 2, fill = (row % 2) ? c1 : c2;
    for (x = 6 + off; x < 1000; x += dx) {
      s += '<ellipse cx="' + x + '" cy="' + y + '" rx="9" ry="4.5" fill="' + fill + '"/>';
    }
    row++;
  }
  return s;
}
function treeSVG(x, y, s, dark) {
  var leaf = dark ? '#2e4a2a' : '#4a6a3a', leaf2 = dark ? '#243a22' : '#3a5a30';
  var t = R(x - 1.5 * s, y - 22 * s, 3 * s, 22 * s, '#4a3420');
  return t + R(x - 9 * s, y - 20 * s, 18 * s, 6 * s, leaf2) +
    R(x - 7 * s, y - 25 * s, 14 * s, 6 * s, leaf) +
    R(x - 5 * s, y - 30 * s, 10 * s, 6 * s, leaf2) +
    R(x - 2 * s, y - 34 * s, 4 * s, 5 * s, leaf);
}
function fenceSVG(gateOpen) {
  var s = '', x, i;
  for (x = 0; x < 1000; x += 40) {
    if (x > 90 && x < 190) continue;
    s += R(x, 250, 4, 34, '#5a4028');
  }
  s += R(0, 254, 1000, 4, '#4c3620') + R(0, 270, 1000, 4, '#4c3620');
  if (gateOpen) {
    s += '<polygon points="110,250 118,284 150,280 142,248" fill="#3a3a3a"/>' +
      R(100, 250, 4, 34, '#2c2c2c');
    for (i = 0; i < 4; i++) s += R(122 + i * 7, 252, 2, 28, '#4a4a4a');
  } else {
    s += R(104, 250, 4, 34, '#2c2c2c') + R(172, 250, 4, 34, '#2c2c2c');
    for (i = 0; i < 8; i++) s += R(110 + i * 8, 252, 3, 30, '#3f3f3f');
    s += R(104, 266, 72, 3, '#222222');
  }
  return s;
}
function propsSVG(dark) {
  var wood = dark ? '#3a2a1a' : '#5a3a22', wood2 = dark ? '#2c2014' : '#4c3020';
  var s = '';
  var i;
  for (i = 0; i < 3; i++) s += R(16 + i * 13, 268, 11, 11, wood, ' stroke="' + wood2 + '" stroke-width="1"');
  for (i = 0; i < 2; i++) s += R(22 + i * 13, 257, 11, 11, wood2, ' stroke="' + wood + '" stroke-width="1"');
  var bar = dark ? '#4a3a26' : '#6b4a2e', hoop = dark ? '#222222' : '#3a3a3a';
  s += R(950, 250, 36, 34, bar) + R(950, 250, 36, 4, dark ? '#5a4a30' : '#7a5a38') +
    R(950, 258, 36, 3, hoop) + R(950, 274, 36, 3, hoop);
  return s;
}
function hallSVG(night, n) {
  var win = night ? '#ffd977' : '#9fb6c4';
  var s = R(360, 110, 280, 150, '#d8c096') + R(360, 110, 280, 8, '#b89a6a');
  var x;
  for (x = 372; x < 640; x += 40) s += R(x, 118, 3, 142, '#b89a6a');
  s += '<polygon points="340,110 660,110 500,48" fill="#6b4a2e"/>';
  s += R(484, 16, 32, 32, '#e8dcc0') + '<polygon points="476,16 524,16 500,2" fill="#6b4a2e"/>';
  [[390, 120], [566, 120], [390, 190], [566, 190]].forEach(function (wpos) {
    s += R(wpos[0], wpos[1], 44, 56, win, ' stroke="#4a3020" stroke-width="3"') +
      R(wpos[0] + 21, wpos[1], 2, 56, '#4a3020') + R(wpos[0], wpos[1] + 27, 44, 2, '#4a3020');
  });
  s += R(480, 190, 40, 70, '#4a3020') + R(476, 258, 48, 4, '#8a6a42');
  if (night) {
    s += '<text x="500" y="178" text-anchor="middle" font-size="24" font-family="Georgia,serif" fill="#ffd977">NIGHT ' +
      n + '</text>';
  } else {
    s += R(448, 158, 104, 24, '#4a3020') +
      '<text x="500" y="175" text-anchor="middle" font-size="13" font-family="Georgia,serif" fill="#e0a437">TOWN HALL</text>';
  }
  return s;
}
function pitSVG(night) {
  var s = '', i, a, rad, px, py;
  for (i = 0; i < 12; i++) {
    a = (i / 12) * 360; rad = a * Math.PI / 180;
    px = 500 + 54 * Math.cos(rad); py = 388 + 18 * Math.sin(rad);
    s += '<g transform="rotate(' + a + ' ' + px.toFixed(1) + ' ' + py.toFixed(1) + ')">' +
      R((px - 9).toFixed(1), (py - 6).toFixed(1), 18, 12, i % 2 ? '#7a7a7a' : '#8a8a8a',
        ' stroke="#555555" stroke-width="1"') + '</g>';
  }
  for (i = 0; i < 8; i++) {
    a = (i / 8) * 360 + 22; rad = a * Math.PI / 180;
    px = 500 + 30 * Math.cos(rad); py = 388 + 10 * Math.sin(rad);
    s += '<g transform="rotate(' + a + ' ' + px.toFixed(1) + ' ' + py.toFixed(1) + ')">' +
      R((px - 7).toFixed(1), (py - 4.5).toFixed(1), 14, 9, i % 2 ? '#6e6e6e' : '#7e7e7e',
        ' stroke="#4c4c4c" stroke-width="1"') + '</g>';
  }
  [[15, 48], [-20, 48], [40, 44], [0, 46], [-38, 42]].forEach(function (lg, k) {
    s += '<g transform="rotate(' + lg[0] + ' 500 382)">' +
      R(500 - lg[1] / 2, 378, lg[1], 8, k % 2 ? '#4c3020' : '#5a3a22') + '</g>';
  });
  if (night) {
    s += '<ellipse cx="500" cy="384" rx="30" ry="7" fill="#5a5a5a"/>';
    [[484, 382], [494, 380], [504, 382], [514, 381], [499, 385]].forEach(function (e) {
      s += C(e[0], e[1], 2.2, '#ff7a3c', ' class="ember"');
    });
    s += '<path d="M490 376 q4 -14 0 -26 M510 376 q-4 -14 0 -26" stroke="#9aa0a6" stroke-width="3" fill="none" opacity="0.5"/>';
  } else {
    s += '<polygon points="470,384 478,364 486,384" fill="#e0662a"/>' +
      '<polygon points="514,384 522,364 530,384" fill="#e0662a"/>' +
      '<polygon points="482,384 490,336 498,352 506,336 518,384" fill="#e0662a"/>' +
      '<polygon points="488,384 493,346 498,356 503,346 512,384" fill="#f0a03c"/>' +
      '<polygon points="494,384 496,358 499,364 502,358 506,384" fill="#f7d774"/>' +
      '<ellipse cx="499" cy="328" rx="8" ry="12" fill="#b9b9b9" opacity="0.45"/>';
  }
  return s;
}
function sceneryDay() {
  var s = '<defs><linearGradient id="daySky" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0" stop-color="#E8D9AC"/><stop offset="1" stop-color="#C9B183"/></linearGradient></defs>';
  s += R(0, 0, 1000, 250, 'url(#daySky)');
  s += C(840, 70, 44, '#f7ecc8', ' opacity="0.35"') + C(840, 70, 30, '#f7ecc8');
  s += '<ellipse cx="200" cy="70" rx="60" ry="16" fill="#f4ead0" opacity="0.8"/>' +
    '<ellipse cx="700" cy="50" rx="70" ry="14" fill="#f4ead0" opacity="0.7"/>' +
    '<ellipse cx="420" cy="95" rx="46" ry="12" fill="#f4ead0" opacity="0.6"/>';
  var x;
  for (x = 10; x < 1000; x += 46) {
    var h = 34 + ((x * 7) % 22);
    s += R(x + 9, 254, 4, 12, '#4a3423') +
      '<polygon points="' + x + ',258 ' + (x + 22) + ',258 ' + (x + 11) + ',' + (258 - h) + '" fill="#5a7048"/>';
  }
  s += hallSVG(false, 0);
  /* Fix-list F3: the ground plane reads green; cobbles remain only as the
     hall-apron forecourt and the plaza ring immediately around the pit. */
  s += R(0, 250, 1000, 210, '#5f7040');
  s += cobbles(284, 318, '#8a7a5c', '#a8946f', 18, 13);
  (function () {
    var cx, cy;
    for (cy = 330; cy < 452; cy += 13) for (cx = 380; cx < 624; cx += 18) {
      var ex = (cx - 500) / 135, ey = (cy - 390) / 48;
      if (ex * ex + ey * ey > 1) continue;
      var off = (Math.round(cy / 13) % 2) * 9;
      s += '<ellipse cx="' + (cx + off) + '" cy="' + cy + '" rx="9" ry="4.5" fill="' +
        ((Math.round(cx + cy) % 2) ? '#8a7a5c' : '#a8946f') + '"/>';
    }
  })();
  s += fenceSVG(true);
  s += treeSVG(70, 252, 2.2, false) + treeSVG(935, 256, 2.6, false) + treeSVG(280, 258, 1.2, false);
  s += propsSVG(false);
  s += pitSVG(false);
  return svgWrap(s, 'The town green in full daylight: City Hall, iron gate, cobblestones, trees, stone fire pit');
}
function sceneryNight(n) {
  var s = '<defs><linearGradient id="nightSky" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0" stop-color="#0b1030"/><stop offset="1" stop-color="#241a3a"/></linearGradient></defs>';
  s += R(0, 0, 1000, 250, 'url(#nightSky)');
  /* Playtest round P2: natural star scatter — seeded pseudo-random positions,
     sizes, and brightness; no rows, columns, or grid. The hall covers what
     falls behind it, as before. */
  var i, sseed = 123456789;
  function srand() {
    sseed = (sseed * 1664525 + 1013904223) >>> 0;
    return sseed / 4294967296;
  }
  for (i = 0; i < 64; i++) {
    var sx = (srand() * 1000).toFixed(1), sy = (srand() * 250).toFixed(1);
    var sr = (0.8 + srand() * 1.4).toFixed(2);
    s += C(sx, sy, sr, '#e8ecf4', ' opacity="' + (0.3 + srand() * 0.7).toFixed(2) + '"');
  }
  s += C(880, 60, 40, '#e8e4d0', ' opacity="0.25"') + C(880, 60, 24, '#f0ead0');
  s += hallSVG(true, n);
  s += R(0, 250, 1000, 210, '#33333f');
  s += cobbles(262, 452, '#2c2c36', '#383842', 20, 14);
  s += fenceSVG(false);
  s += treeSVG(70, 252, 2.2, true) + treeSVG(935, 256, 2.6, true);
  s += propsSVG(true);
  s += pitSVG(true);
  return svgWrap(s, 'The town green at night: smoking ashes, embers, moon and lit hall windows');
}
function torchSVG(x) {
  return C(x, 215, 40, '#f0a03c', ' opacity="0.18"') +
    R(x - 4, 250, 8, 110, '#4a3020') + R(x - 9, 290, 18, 8, '#2c1c10') +
    '<polygon points="' + (x - 13) + ',252 ' + x + ',196 ' + (x + 13) + ',252" fill="#e0662a"/>' +
    '<polygon points="' + (x - 8) + ',252 ' + x + ',212 ' + (x + 8) + ',252" fill="#f0a03c"/>' +
    '<polygon points="' + (x - 4) + ',252 ' + x + ',226 ' + (x + 4) + ',252" fill="#f7d774"/>';
}
/* Scales emblem removed per corrective round C5: no scales glyph anywhere. */
function rosetteSVG(mx, my, r) {
  return C(mx, my, r, '#6b4222', ' stroke="#c9a227" stroke-width="2"') +
    C(mx, my, r * 0.62, 'none', ' stroke="#c9a227" stroke-width="1.4"') +
    C(mx, my, r * 0.3, '#8a5f30') + C(mx, my, r * 0.12, '#c9a227');
}
function benchSVG() {
  var s = R(330, 170, 340, 12, '#5a3820');
  s += R(340, 180, 320, 90, '#4a2c16');
  s += R(340, 180, 320, 5, '#c9a227');
  s += R(352, 192, 296, 64, 'none', ' stroke="#6b4222" stroke-width="2"');
  [400, 500, 600].forEach(function (mx) { s += rosetteSVG(mx, 225, 19); });
  [450, 550].forEach(function (rx) {
    s += C(rx, 225, 10, 'none', ' stroke="#c9a227" stroke-width="2"') + C(rx, 225, 3.5, '#c9a227');
  });
  s += '<path d="M360 258 q20 -10 40 0 M600 258 q20 -10 40 0" stroke="#c9a227" stroke-width="2" fill="none"/>';
  return s;
}
/* Courtroom round W3: the cell interior is lamplit warm umber (frame and
   bars stay iron-gray) so the accused reads head-to-floor behind the bars,
   which are still drawn OVER the figure. */
function cellSVG() {
  return R(430, 250, 140, 150, '#2b2016') +
    '<ellipse cx="500" cy="330" rx="58" ry="66" fill="#f0a03c" opacity="0.07"/>' +
    R(424, 244, 152, 10, '#7a828a') + R(424, 396, 152, 10, '#7a828a') +
    R(424, 244, 10, 162, '#7a828a') + R(566, 244, 10, 162, '#7a828a');
}
/* Iron-gray bars drawn OVER the accused (accused is rendered first). */
function barsOverlaySVG() {
  var s = '';
  for (var x = 4; x < 132; x += 20) s += R(x, 0, 7, 152, '#9aa0a8') + R(x, 0, 2, 152, '#c5ccd2');
  return '<svg class="bars" viewBox="0 0 132 152" preserveAspectRatio="none" aria-hidden="true">' + s + '</svg>';
}
/* Courtroom round W2: each back rail rides just above its row's seat
   plank, below its row's heads and vote chips — bench backs belong behind
   the seated row's shoulders. Rail top = feet - sprite height + 12, so the
   rail clears every chip bottom (chip bottoms sit at head level) and every
   chin (heads run 6/30 of sprite height). Seat planks, posts, fronts, and
   voter geometry are untouched. */
function benchPlanksSVG(lay, seats) {
  var s = '';
  var spriteH = (seats.length ? seats[0].w : 5.6) * 12.5;
  lay.rows.forEach(function (ry) {
    var py = Math.round(ry * 4.6);
    var railTop = Math.round((ry + 5.2) * 4.6 - spriteH + 18);
    [[60, 370], [630, 940]].forEach(function (blk) {
      var w = blk[1] - blk[0];
      s += R(blk[0], railTop, w, 12, '#5a3820', ' stroke="#3a2412" stroke-width="1"') +
        R(blk[0] + 14, railTop, 9, py - railTop, '#4a3020') +
        R(blk[1] - 23, railTop, 9, py - railTop, '#4a3020') +
        R(blk[0], py, w, 11, '#5a3820', ' stroke="#3a2412" stroke-width="1"');
    });
  });
  seats.forEach(function (st) {
    var cx = Math.round(st.x * 10);
    s += '<ellipse cx="' + cx + '" cy="454" rx="' + Math.round(st.w * 5 + 6) +
      '" ry="5" fill="#000000" opacity="0.3"/>';
  });
  return s;
}
/* Fix-list F6 + bench fix (2026-12-30): joined bench rows, one continuous
   bench per row per side, at the mockup's proportions. Each front starts
   at hip level (sprite legs + shoes hidden, head and full torso above it)
   and ends just above the NEXT row's vote chips; only the lowest row runs
   to the floor baseboard. Upper rows no longer wall over the rows in
   front, so every row reads seated and every chip renders whole. */
function benchFrontOverlaySVG(lay, seats) {
  var s = '';
  lay.rows.forEach(function (ry, ri) {
    [[60, 370, 'L'], [630, 940, 'R']].forEach(function (blk) {
      var x0 = blk[0] - 7, w = blk[1] - blk[0] + 14;
      var feet = (ry + 5.2) * 4.6, spriteH = (seats.length ? seats[0].w : 5.6) * 12.5;
      var legH = spriteH / 6 + 1, chipReserve = 22;
      var btop = Math.round(feet - legH), bbottom;
      if (ri < lay.rows.length - 1) {
        var nFeet = (lay.rows[ri + 1] + 5.2) * 4.6;
        bbottom = Math.round(nFeet - spriteH - chipReserve);
      } else bbottom = 452;
      var top = btop, h = bbottom - btop;
      var g = '<g data-row="' + ri + '" data-side="' + blk[2] + '">' +
        R(x0, top, w, h, '#4a2c16') + R(x0, top, w, 4, '#5a3a22');
      var gx;
      if (h >= 36) { for (gx = x0 + 18; gx < x0 + w - 10; gx += 30) g += R(gx, top + 8, 3, h - 20, '#3a2012'); }
      /* Courtroom round W5: voter-bench fronts carry their motif at regular
         56-unit intervals — never a single isolated rosette on an empty front.
         The Magistrate's carved bench keeps its carving (untouched). */
      var rmid = top + Math.round(h / 2), rr = h >= 30 ? 6 : 5;
      for (gx = x0 + 26; gx <= x0 + w - 18; gx += 56) g += rosetteSVG(gx, rmid, rr);
      if (ri < lay.rows.length - 1) g += R(x0, bbottom - 3, w, 3, '#2c1c10');
      else g += R(x0, 440, w, 12, '#2c1c10');
      g += '</g>';
      s += g;
    });
  });
  return '<svg class="benchfront" viewBox="0 0 1000 460" preserveAspectRatio="xMidYMid meet" aria-hidden="true">' + s + '</svg>';
}
function sceneryCourt(accName, lay, seats) {
  var s = R(0, 0, 1000, 460, '#3a2418');
  var x, y;
  for (x = 40; x < 1000; x += 80) s += R(x, 0, 4, 380, '#33200f');
  for (x = 100; x < 1000; x += 120) s += R(x, 60, 4, 308, '#2c1c10');
  s += R(0, 368, 1000, 8, '#1a0f08');
  s += R(0, 380, 1000, 80, '#241610');
  for (y = 388; y < 460; y += 16) {
    s += R(0, y, 1000, 2, '#1a0f08');
    var jx = ((y * 37) % 900) + 20;
    s += R(jx, y, 2, 16, '#1a0f08') + R((jx + 430) % 960 + 10, y, 2, 16, '#1a0f08');
  }
  s += '<text x="500" y="46" text-anchor="middle" font-size="30" font-family="Georgia,serif" fill="#e0a437">THE TRIAL OF ' +
    esc(accName).toUpperCase() + '</text>';
  /* Courtroom round W1: the window sits high and clear — its full frame
     sits above the top bench rail on both layouts (rail top y148 on 15-seat),
     clear of the title band (worst-case title ends x792) and the bubble. */
  s += R(820, 16, 110, 118, '#0d1430', ' stroke="#5a422a" stroke-width="6"') +
    C(875, 60, 17, '#e8e4d0') + R(870, 16, 4, 118, '#5a422a') + R(820, 73, 110, 4, '#5a422a');
  s += benchSVG();
  s += benchPlanksSVG(lay, seats);
  /* Courtroom round W4: both torches fully inside the frame with padding —
     flames, brackets, and glow clear of the stage edges. */
  s += torchSVG(42) + torchSVG(958);
  s += cellSVG();
  return svgWrap(s, 'The courtroom: the accused in an iron-gray cell, the carved bench, torchlight');
}
function paintRoster(reveal) {
  var el = document.getElementById('roster');
  el.innerHTML = '';
  G.players.forEach(function (p) {
    var d = document.createElement('div');
    d.className = 'card-seat' + (p.alive ? '' : ' dead');
    var roleLine = reveal || !p.alive
      ? '<div class="rl">' + esc(p.role) + ' · ' + esc(p.faction) + '</div>'
      : '<div class="rl">role hidden — ' + esc(p.claim || 'no claim yet') + '</div>';
    d.innerHTML = '<div class="nm">' + esc(p.name) + ' <span class="badge">' +
      esc(modelBadge(p.model)) + '</span>' + (p.alive ? '' : ' ☠') + '</div>' + roleLine +
      (p.privateThought ? '<div class="th">thinks: ' + esc(p.privateThought) + '</div>' : '') +
      (p.will && (!p.alive || reveal) ? '<div class="wl">will: ' + esc(p.forgedWill || p.will) + '</div>' : '');
    el.appendChild(d);
  });
}
function paintCost() {
  var el = document.getElementById('costLine');
  if (el && G) el.textContent = '≈ $' + G.cost.toFixed(4) + ' · ' + G.calls + ' calls';
}
function paintPhase(t) {
  document.getElementById('phaseBanner').textContent = t;
}
function waitPaced(ms) {
  if (UI.speed === 0) return Promise.resolve();
  return new Promise(function (res) { setTimeout(res, ms / UI.speed); });
}
function checkPause() {
  return new Promise(function (res) {
    (function poll() {
      if (!UI.paused) return res();
      setTimeout(poll, 250);
    })();
  });
}

/* ---------------- the dead converse (flavour only: no engine effect) ---------------- */
var GRAVE_LINES = [
  'The fire is warm, yet I shiver. Tell the living to watch the quiet ones.',
  'I see it all now, and can say nothing that matters. A ghost’s lot.',
  'Bury my boots with me. I shall need them for the walk I did not take.',
  'Hush — the living argue again. They hear nothing, though we shout.',
  'I kept my counsel in life; in death I spend it freely, and none listen.',
  'The stones are cold, but the company is honest at last.',
  'I warned them at the fire. The fire remembers; they do not.',
  'Death is only exile with better company.',
  'Tell my widow the garden wants weeding, and the town wants watching.',
  'I died naming no names. That was my error; learn from it.',
  'The rope remembers every neck. It will remember theirs.',
  'Being right too late is the local custom.',
  'I haunt the chatterbox first. Thee knows why.',
  'My shroud has no pockets, but I kept the receipts.',
  'Vote with thy conscience, if thou canst find it.',
  'The living vote; the dead only watch. Watch with me.'
];
function deadChatLine(gs, p) {
  var sys = 'Answer ONLY as JSON: {"text": "<one line from the grave, period voice>"}';
  var usr = baseDossier(gs, p) + '\nThou art DEAD, a ghost hovering by thy tombstone. ' +
    'Speak one short line to the other ghosts (flavour only; thou canst affect nothing).';
  return orCall(p.model, sys, usr, 15000, 1200).then(function (o) {
    var t = (o && typeof o.text === 'string' && o.text.length > 3)
      ? fullSentences(cleanProse(String(o.text).slice(0, 600)))
      : fallbackLine(gs, 'grave', GRAVE_LINES);
    gs.deadChat.push({ name: p.name, text: t });
    if (gs.deadChat.length > 30) gs.deadChat = gs.deadChat.slice(-30);
    say('<span class="grave">' + esc(p.name) + ' murmurs: ' + esc(t) + '</span>', 'grave');
    return t;
  });
}
/* Each night the dead murmur in turn (at most three a night, rotating, to
   bound cost). Purely flavour: it never touches roles, votes, or kills. */
function deadSpeak(gs) {
  var dead = gs.players.filter(function (p) { return !p.alive; });
  if (!dead.length) return Promise.resolve();
  var n = Math.min(3, dead.length);
  var chain = Promise.resolve();
  for (var k = 0; k < n; k++) {
    (function (p) { chain = chain.then(function () { return deadChatLine(gs, p); }); })
      (dead[(gs.day + k) % dead.length]);
  }
  return chain;
}

/* ---------------- dawn: deaths, wills, death notes ---------------- */
function askWill(gs, p) {
  var sys = 'Answer ONLY as JSON: {"will": "<thy will, a few lines>"} Evil roles may write FALSE wills.';
  var usr = baseDossier(gs, p) + '\nNight ' + gs.day + '. Write (or update) thy will.';
  return orCall(p.model, sys, usr, 20000, 1500).then(function (o) {
    var fromModel = (o && typeof o.will === 'string' && o.will.length > 3);
    var w = fromModel
      ? fullSentences(cleanProse(String(o.will).slice(0, 1200)))
      : standIn(null, gs, p, null, 'will').will;
    // Forger rewrite: if a Forger targeted this corpse, their fiction wins
    p.will = p.forgedWill || w;
    p.willSource = p.forgedWill ? 'forged' : (fromModel ? 'model' : 'fallback');
    p.forgedWill = null;
    return p.will;
  });
}
function announceDeaths(gs, deaths) {
  deaths.forEach(function (d) {
    if (d.how === '__revived__') {
      updateSummary(gs, d.p.name + ' rose from the grave.');
      say('<div class="day-h">A miracle at dawn</div>' + esc(d.p.name) +
        ' gasps back to life! The Retributionist’s work, unless the Devil did it.',
        '');
      paintScene('day', d.p.name + ' lives again!', d.p.seat, -1);
      return;
    }
    var p = d.p;
    if (p.cleaned) {
      say('<div class="day-h">Dawn — a body is found</div><span class="death">' +
        esc(p.name) + ' ' + esc(d.how) + '.</span> ' +
        'The body was washed clean — neither face nor papers remain.', '');
      updateSummary(gs, p.name + ' died and was cleaned.');
      return;
    }
    say('<div class="day-h">Dawn — a body is found</div><span class="death">' +
      esc(p.name) + ' ' + esc(d.how) + '.</span> ' +
      'They were <b>' + esc(p.role) + '</b> (' + esc(p.faction) + ').' +
      (p.deathNote ? '<div class="will">Beside the body, a note: “' + esc(p.deathNote) + '”</div>' : '') +
      (p.will ? '<div class="will">Last will of ' + esc(p.name) + ': ' + esc(p.forgedWill || p.will) + '</div>' : ''),
      '');
    updateSummary(gs, p.name + ' (' + p.role + ') died: ' + d.how + '.');
    if (!G.turningPoint && (p.role === 'Jailor' || p.faction !== 'town')) {
      G.turningPoint = 'The turning point may have been ' + p.name + '’s death (' +
        p.role + ') on night ' + gs.day + '.';
    }
  });
}

/* ---------------- the main loop ---------------- */
function collectNights(gs) {
  var actors = living(gs).filter(function (p) { return NIGHT_ACTION[p.role]; });
  if (gs.size >= 30) {
    // Bedlam: parallel requests, summarized context
    return Promise.all(actors.map(function (p) {
      return askNight(gs, p, legalNightTargets(gs, p)).then(function (t) { return { seat: p.seat, target: t }; });
    }));
  }
  var out = [];
  var chain = Promise.resolve();
  actors.forEach(function (p) {
    chain = chain.then(function () {
      return askNight(gs, p, legalNightTargets(gs, p)).then(function (t) {
        out.push({ seat: p.seat, target: t });
      });
    });
  });
  return chain.then(function () { return out; });
}

function runGame() {
  var gs = G;
  paintRoster(false);
  paintCost();
  function cycle() {
    if (gs.over) return Promise.resolve();
    gs.day += 1;
    gs.phase = 'night';
    paintPhase('Night ' + gs.day + ' — the town sleeps. Someone doesn’t.');
    paintScene('night', 'Night ' + gs.day + ' — hush. The god-view seeth who stirreth.', -1, -1);
    say('<div class="day-h">Night ' + gs.day + '</div>The town sleeps. Only the wicked (and the watchful) stir.', '');
    return checkPause()
      .then(function () { return collectNights(gs); })
      .then(function (pairs) {
        var choices = {};
        pairs.forEach(function (pr) { choices[pr.seat] = pr.target; });
        // wills refresh every night for every living seat, asked in
        // parallel with the other night calls to keep the night short
        return Promise.all(living(gs).map(function (p) { return askWill(gs, p); })).then(function () {
          var deaths = resolveNight(gs, choices);
          var noteLeft = learningsNight(gs, choices);
          if (noteLeft) {
            deaths.forEach(function (d) {
              if (d.how !== '__revived__' && !d.p.cleaned && !d.p.deathNote) d.p.deathNote = noteLeft;
            });
          }
          announceDeaths(gs, deaths);
          return deadSpeak(gs).then(function () {
            paintScene('day', 'Dawn breaks over Salem.', -1, -1);
            paintRoster(false);
            var w = checkWinner(gs);
            if (w) return endGame(w);
            return dayPhase(gs).then(function () {
              var w2 = checkWinner(gs);
              if (w2) return endGame(w2);
              if (gs.day >= gs.maxCycles) {
                var w3 = checkWinner(gs) || 'Town';
                return endGame(w3);
              }
              gs.summary = 'Day ' + gs.day + ' done. ' + living(gs).length + ' alive. ' + gs.summary;
              return cycle();
            });
          });
        });
      });
  }
  return cycle();
}

function dayPhase(gs) {
  gs.phase = 'day';
  paintPhase('Day ' + gs.day + ' — talk by the fire.');
  paintScene('day', 'Day ' + gs.day + ' — the town gathers at the campfire.', -1, -1);
  say('<div class="day-h">Day ' + gs.day + ' — discussion</div>', '');
  var speakers = living(gs).slice();
  var accVotes = {};
  function next(i) {
    if (i >= speakers.length) return Promise.resolve();
    var p = speakers[i];
    return checkPause()
      .then(function () { return askSpeech(gs, p); })
      .then(function (s) {
        paintScene('day', 'Day ' + gs.day + ' — ' + p.name + ' speaks.', p.seat, -1, s.text);
        say('<b>' + esc(p.name) + '</b> <small>(' + esc(modelBadge(p.model)) + ')</small>: ' +
          esc(s.text), '');
        if (s.thought) say('<span class="thought">' + esc(p.name) + ' thinks: ' + esc(s.thought) + '</span>', 'thought');
        if (typeof s.accuse === 'number' && s.accuse >= 0 && gs.players[s.accuse] && gs.players[s.accuse].alive) {
          accVotes[s.accuse] = (accVotes[s.accuse] || 0) + 1;
        }
        updateSummary(gs, p.name + ' said: ' + s.text);
        paintRoster(false);
        return waitPaced(500).then(function () { return next(i + 1); });
      });
  }
  return next(0).then(function () { return trialPhase(gs, accVotes); });
}

function trialPhase(gs, accVotes) {
  gs.phase = 'trial';
  var accusedSeat = -1, best = 0;
  Object.keys(accVotes).forEach(function (k) {
    if (accVotes[k] > best) { best = accVotes[k]; accusedSeat = +k; }
  });
  if (accusedSeat < 0 || !gs.players[accusedSeat].alive) {
    say('No soul is accused. The day guttereth out.', '');
    updateSummary(gs, 'No trial.');
    return Promise.resolve();
  }
  var accused = gs.players[accusedSeat];
  paintPhase('Trial — ' + accused.name + ' stands in the dock.');
  paintScene('court', accused.name + ' stands accused in the dock.', -1, accusedSeat);
  say('<div class="day-h">Accusation</div>' + esc(accused.name) +
    ' is dragged to the dock on ' + best + ' finger(s) pointed.', '');
  return checkPause()
    .then(function () { return askDefense(gs, accused); })
    .then(function (defense) {
      say('<b>' + esc(accused.name) + '</b> pleads: ' + esc(defense), '');
      paintScene('court', 'The town votes: guilty or innocent?', accusedSeat, accusedSeat, defense);
      var voters = living(gs).filter(function (p) { return p.seat !== accusedSeat; });
      voters.forEach(function (v) { v.vote = null; });
      var guilty = 0, innocent = 0;
      function nextV(i) {
        if (i >= voters.length) return Promise.resolve();
        return askVote(gs, voters[i], accused).then(function (v) {
          voters[i].vote = v;
          if (v === 'guilty') guilty++; else innocent++;
          paintScene('court', 'The town votes: guilty or innocent?', -1, accusedSeat);
          return waitPaced(120).then(function () { return nextV(i + 1); });
        });
      }
      var useParallel = gs.size >= 30;
      var votePromise = useParallel
        ? Promise.all(voters.map(function (v) {
          return askVote(gs, v, accused).then(function (vt) { v.vote = vt; return vt; });
        }))
          .then(function (vs) {
            vs.forEach(function (v) { if (v === 'guilty') guilty++; else innocent++; });
            paintScene('court', 'The town votes: guilty or innocent?', -1, accusedSeat);
          })
        : nextV(0);
      return votePromise.then(function () {
        say('The count: <b>' + guilty + ' guilty</b>, <b>' + innocent + '</b> innocent.', '');
        if (guilty > innocent) {
          accused.alive = false;
          say('<span class="verdict-g">GUILTY. ' + esc(accused.name) +
            ' hangs at high noon.</span> They were <b>' + esc(accused.role) + '</b> (' +
            esc(accused.faction) + ').' +
            (accused.will ? '<div class="will">Last will: ' + esc(accused.will) + '</div>' : ''), '');
          updateSummary(gs, accused.name + ' (' + accused.role + ') was lynched.');
          if (accused.role === 'Jester') {
            gs.jesterWin = accused.name;
            say('From the rope, ' + esc(accused.name) + ' grins. The Jester hath won!', '');
          }
          if (accused.role === 'Executioner' || (function () {
            return gs.players.some(function (x) {
              return x.role === 'Executioner' && x.execTarget === accusedSeat && x.alive;
            });
          })()) {
            var ex = gs.players.filter(function (x) { return x.role === 'Executioner' && x.alive; })[0];
            if (ex) {
              gs.execWin = ex.name;
              say(ex.name + ' wipes a tear of joy. The Executioner’s hunger is sated.', '');
            }
          }
          if (!G.turningPoint) {
            G.turningPoint = 'The hanging of ' + accused.name + ' (' + accused.role +
              ') on day ' + gs.day + ' broke the town open.';
          }
        } else {
          say('<span class="verdict-i">INNOCENT. ' + esc(accused.name) +
            ' walks free (this time).</span>', '');
          updateSummary(gs, accused.name + ' was acquitted.');
        }
        paintRoster(false);
        return waitPaced(600);
      });
    });
}

/* ---------------- leaderboard + recap ---------------- */
function loadBoard() {
  try { return JSON.parse(localStorage.getItem('st_board') || '{}'); }
  catch (e) { return {}; }
}
function saveBoard(b) {
  try { localStorage.setItem('st_board', JSON.stringify(b)); } catch (e) { /* private mode */ }
}
function endGame(winner) {
  G.over = true;
  G.winner = winner;
  paintPhase('The court is adjourned — ' + winner + ' takes Salem.');
  paintScene('day', 'The court is adjourned.', -1, -1);
  say('<div class="day-h">Verdict of the town</div><b>' + esc(winner) + '</b> takes Salem. ' +
    'Cost of the proceedings: $' + G.cost.toFixed(4) + ' across ' + G.calls + ' calls.', '');
  // leaderboard: wins, evil wins, survival
  var board = loadBoard();
  G.players.forEach(function (p) {
    var m = p.model || 'scripted stand-ins';
    board[m] = board[m] || { games: 0, wins: 0, evilWins: 0, survived: 0 };
    board[m].games += 1;
    var evilSide = (p.faction === 'mafia' || p.faction === 'coven' ||
      p.role === 'Serial Killer' || p.role === 'Arsonist');
    var won = (winner === 'Town' && !evilSide && p.faction !== 'neutral') ||
      (winner !== 'Town' && ((winner === 'Mafia' && p.faction === 'mafia') ||
        (winner === 'Coven' && p.faction === 'coven') ||
        (winner === p.role)));
    if (won) board[m].wins += 1;
    if (won && evilSide) board[m].evilWins += 1;
    if (p.alive) board[m].survived += 1;
  });
  saveBoard(board);
  // autosave the full trial record for the setup-screen affordance
  try { localStorage.setItem('st_record', trialRecord(G)); } catch (e) { /* private mode */ }
  // recap screen
  document.getElementById('stage').classList.add('hidden');
  document.getElementById('recap').classList.remove('hidden');
  document.getElementById('winnerLine').textContent =
    winner + ' takes Salem.' + (G.jesterWin ? ' (' + G.jesterWin + ' the Jester laughed last.)' : '');
  document.getElementById('turningPoint').textContent =
    G.turningPoint || 'No single moment decided it — suspicion did the slow work.';
  var rev = document.getElementById('reveal');
  rev.innerHTML = '';
  G.players.forEach(function (p) {
    var d = document.createElement('div');
    d.className = 'card-seat' + (p.alive ? '' : ' dead');
    d.innerHTML = '<div class="nm">' + esc(p.name) + ' <span class="badge">' +
      esc(modelBadge(p.model)) + '</span></div><div class="rl">' + esc(p.role) +
      ' · ' + esc(p.faction) + (p.alive ? ' · survived' : '') + '</div>' +
      (p.personality ? '<div class="pz" title="' + esc(p.personality.d) + '">humour: ' +
        esc(p.personality.n) + '</div>' : '') +
      (p.will ? '<div class="wl">will: ' + esc(p.will) + '</div>' : '');
    rev.appendChild(d);
  });
  var lb = document.getElementById('leaderboard');
  var rows = Object.keys(board).sort(function (a, b) { return board[b].wins - board[a].wins; });
  lb.innerHTML = '<table><tr><th>Model</th><th>Wins</th><th>Evil wins</th><th>Survived</th></tr>' +
    rows.map(function (m) {
      return '<tr><td>' + esc(m) + '</td><td>' + board[m].wins + '/' + board[m].games +
        '</td><td>' + board[m].evilWins + '</td><td>' + board[m].survived + '</td></tr>';
    }).join('') + '</table>';
  paintRoster(true);
}

/* ---------------- setup wiring ---------------- */
// The Cast select's values are lowercase (allstars/standard/chaos);
// MODEL_CONFIG's keys are uppercase. This map bridges them, so the
// lookup resolves for every value the page can actually produce.
var CAST_OF_PRESET = { allstars: 'ALL_STARS', standard: 'STANDARD', chaos: 'CHAOS' };
function currentCast() {
  var preset = document.getElementById('castPreset').value;
  var claudeOnly = document.getElementById('claudeOnly').checked;
  if (claudeOnly) return MODEL_CONFIG.CLAUDE_ONLY.slice();
  var key = CAST_OF_PRESET[preset] || 'STANDARD';
  return MODEL_CONFIG[key].slice();
}
document.getElementById('estimateBtn').addEventListener('click', function () {
  var size = +document.getElementById('tableSize').value;
  var cast = currentCast();
  fetchLivePrices().then(function () {
    var e = estimateCost(size, cast);
    document.getElementById('estimate').textContent =
      '≈ $' + e.total.toFixed(2) + ' · ~' + e.calls + ' calls · ' + cast.length +
      ' models · ' + (LIVE_PRICES ? 'live prices' : 'printed tariffs');
    var sub = document.getElementById('estimateSub');
    if (sub) sub.classList.remove('hidden');
  });
});
document.getElementById('startBtn').addEventListener('click', function () {
  var key = document.getElementById('apiKey').value.trim();
  if (key) sessionStorage.setItem('st_key', key);
  else sessionStorage.removeItem('st_key');
  var size = +document.getElementById('tableSize').value;
  var cast = currentCast();
  var seed = +document.getElementById('seed').value || 1692;
  var maxBudget = parseFloat(document.getElementById('maxBudget').value) || 1.0;
  var est = estimateCost(size, cast);
  if (size >= 30 && est.total > maxBudget &&
      !(document.getElementById('claudeOnly').checked || document.getElementById('castPreset').value === 'chaos')) {
    document.getElementById('estimate').textContent =
      'Hold, good soul! Bedlam with a dear cast would cost about $' + est.total.toFixed(2) +
      ', beyond thy cap of $' + maxBudget.toFixed(2) + '. Take the Chaos cast, raise thy cap, ' +
      'or play a smaller table. The court refuses to beggar thee.';
    return;
  }
  UI.useKey = !!key;
  G = newGame(size, cast, seed);
  G.maxBudget = maxBudget;
  var presetSel = document.getElementById('castPreset');
  G.castLabel = presetSel.options[presetSel.selectedIndex].text +
    (document.getElementById('claudeOnly').checked ? ' + Claude-only' : '');
  document.getElementById('setup').classList.add('hidden');
  document.getElementById('recap').classList.add('hidden');
  document.getElementById('stage').classList.remove('hidden');
  document.getElementById('courtLog').innerHTML = '';
  say('<div class="day-h">The court convenes</div>' + size + ' souls gather. ' +
    (key ? 'The models take their seats.' : 'No key was given — scripted stand-ins play every seat, free of charge.') +
    ' Seed ' + seed + '. God save the town.', '');
  fetchLivePrices().then(function () { paintCost(); });
  runGame();
});
document.getElementById('againBtn').addEventListener('click', function () {
  document.getElementById('recap').classList.add('hidden');
  document.getElementById('setup').classList.remove('hidden');
  window.scrollTo(0, 0);
});
document.getElementById('pauseBtn').addEventListener('click', function (e) {
  UI.paused = !UI.paused;
  e.target.textContent = UI.paused ? 'Resume' : 'Pause';
});
Array.prototype.forEach.call(document.querySelectorAll('.speeds button'), function (b) {
  b.addEventListener('click', function () {
    UI.speed = parseFloat(b.getAttribute('data-speed'));
    Array.prototype.forEach.call(document.querySelectorAll('.speeds button'), function (x) {
      x.classList.remove('on');
    });
    b.classList.add('on');
  });
});
document.getElementById('godThoughts').addEventListener('change', function (e) {
  document.body.classList.toggle('show-thoughts', e.target.checked);
});
document.getElementById('godMafia').addEventListener('change', function (e) {
  document.body.classList.toggle('show-mafia', e.target.checked);
});
document.getElementById('godDead').addEventListener('change', function (e) {
  /* Playtest round P3: no sidebar remains, so no stage re-solve is needed —
     the toggle only filters grave lines in the unified feed. */
  document.body.classList.toggle('show-dead', e.target.checked);
});
/* Playtest round P3: the god-view feeds start ON — sync the body filter
   classes to the checked toggles at boot, not only on change. */
(function syncGodviewAtBoot() {
  document.body.classList.toggle('show-thoughts', document.getElementById('godThoughts').checked);
  document.body.classList.toggle('show-mafia', document.getElementById('godMafia').checked);
  document.body.classList.toggle('show-dead', document.getElementById('godDead').checked);
})();

/* ---------------- trial record: download + autosave (fix round 1, item 5) ---------------- */
function willLine(p) {
  var bits = [];
  if (p.will) bits.push('will' + (p.willSource && p.willSource !== 'model' ? ' (' + p.willSource + ')' : '') + ': "' + p.will + '"');
  if (p.deathNote) bits.push('death note: "' + p.deathNote + '"');
  return '- ' + p.name + ' (' + p.role + ', ' + p.faction + (p.alive ? ', survived' : '') + ')' +
    (bits.length ? ' — ' + bits.join('; ') : ' — no papers');
}
function trialRecord(gs) {
  var lines = [];
  lines.push('# Salem\'s Trials — trial record');
  lines.push('Date: ' + new Date().toISOString());
  lines.push('Table: ' + gs.size + ' souls · Cast: ' + (gs.castLabel || 'unknown') +
    ' · Seed: ' + gs.seed + ' · Winner: ' + (gs.winner || 'undecided'));
  lines.push('');
  lines.push('## Court record (public, in order)');
  gs.record.forEach(function (r) {
    if (r.kind === 'public' && r.text) lines.push('- ' + r.text);
  });
  lines.push('');
  lines.push('## Wills and death notes');
  gs.players.forEach(function (p) { lines.push(willLine(p)); });
  lines.push('');
  lines.push('## Final role reveal');
  gs.players.forEach(function (p) {
    lines.push('- ' + p.name + ' — ' + p.role + ' (' + p.faction + ')' +
      ' · Personality: ' + (p.personality ? p.personality.n : 'none') +
      (p.alive ? ' [survived]' : ''));
  });
  var feeds = [];
  if (document.getElementById('godThoughts').checked) feeds.push('thought');
  if (document.getElementById('godMafia').checked) feeds.push('whisper');
  if (document.getElementById('godDead').checked) feeds.push('grave');
  var priv = gs.record.filter(function (r) { return feeds.indexOf(r.kind) >= 0 && r.text; });
  if (priv.length) {
    lines.push('');
    lines.push('## GOD-VIEW (private material — only feeds enabled at download time)');
    priv.forEach(function (r) { lines.push('- [' + r.kind + '] ' + r.text); });
  }
  return lines.join('\n') + '\n';
}
function recordFileName(gs) {
  return 'salems-trials-record-seed' + gs.seed + '-' + new Date().toISOString().slice(0, 10) + '.md';
}
function downloadRecord(text, filename) {
  var blob = new Blob([text], { type: 'text/markdown' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () {
    try { URL.revokeObjectURL(a.href); } catch (e) { /* already gone */ }
    if (a.parentNode) a.parentNode.removeChild(a);
  }, 500);
}
document.getElementById('dlBtn').addEventListener('click', function () {
  if (G) downloadRecord(trialRecord(G), recordFileName(G));
});
document.getElementById('snapBtn').addEventListener('click', function () {
  if (G && !G.over) downloadRecord(trialRecord(G), recordFileName(G));
});
(function showLastRecord() {
  var saved = null;
  try { saved = localStorage.getItem('st_record'); } catch (e) { return; }
  if (!saved) return;
  var wrap = document.getElementById('lastRecordWrap');
  if (!wrap) return;
  wrap.classList.remove('hidden');
  document.getElementById('lastDlBtn').addEventListener('click', function () {
    downloadRecord(saved, 'salems-trials-last-record.md');
  });
  document.getElementById('lastViewBtn').addEventListener('click', function () {
    var pre = document.getElementById('lastRecordView');
    pre.textContent = saved;
    pre.classList.toggle('hidden');
  });
})();
