import test from 'node:test';
import assert from 'node:assert/strict';
import { installTestAudio } from '../../audio/testAudioStub.js';

installTestAudio();

const { FighterFactory } = await import('../../FighterFactory.js');
const { MIMIC_CLASSES } = await import('./Mimic.js');
const { stepBattle } = await import('../../systems/BattleSimulation.js');
const { hasShape } = await import('../../systems/Shapes.js');

const makeMimic = () => FighterFactory.createFighter('Mimic', 200, 200);
const makeContext = () => {
  const gradient = { addColorStop() {} };
  return new Proxy({ globalAlpha: 1 }, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => gradient;
      return () => {};
    }
  });
};

test('Mimic keeps its distinct appearance when copying Knight', () => {
  const mimic = makeMimic();
  const knight = FighterFactory.createFighter('Knight', 300, 200);
  const context = makeContext();
  const { color, shape } = mimic;
  assert.notEqual(color, knight.color);
  assert.notEqual(shape, knight.shape);
  assert.equal(hasShape(shape), true);

  mimic.draw(context);
  mimic.startCopiedForm('Knight');
  assert.equal(mimic.color, color);
  assert.equal(mimic.shape, shape);
  mimic.draw(context);
});

test('Mimic repeats five seconds in base form and eleven in a copied form', () => {
  const mimic = makeMimic();
  const random = Math.random;
  Math.random = () => 0;
  try {
    mimic.update(4.99, null);
    assert.equal(mimic.mimicForm, null);
    mimic.update(0.01, null);
    assert.equal(mimic.mimicForm, MIMIC_CLASSES[0]);
    mimic.update(11, null);
    assert.equal(mimic.mimicForm, null);
    mimic.update(5, null);
    assert.equal(mimic.mimicForm, MIMIC_CLASSES[0]);
  } finally {
    Math.random = random;
  }
});

test('Mimic finishes a Solar Beam already in progress before changing form', () => {
  const mimic = makeMimic();
  const opponent = FighterFactory.createFighter('Gunner', 600, 200);
  mimic.victims = [opponent];
  mimic.startCopiedForm('Solar Beam');
  mimic.mimicTimer = 0.5;
  mimic.isCharging = true;
  mimic.chargeTimer = 1.5;

  mimic.update(0.6, opponent);
  assert.equal(mimic.mimicForm, 'Solar Beam', 'the released beam must keep the form active');
  assert.equal(mimic.beamActive, true, 'the beam was not cancelled at the timer boundary');

  mimic.update(1, opponent);
  assert.equal(mimic.mimicForm, null, 'the form switches after the beam finishes');
  assert.equal(mimic.beamActive, undefined, 'solar-beam state was cleaned up');
});

test('Mimic finishes a Meteor strike after its copy timer expires', () => {
  const mimic = makeMimic();
  const opponent = FighterFactory.createFighter('Gunner', 200, 200);
  mimic.victims = [opponent];
  mimic.startCopiedForm('Meteor');
  mimic.mimicTimer = 0.5;
  mimic.startStrike();
  mimic.warningTimer = 0.25;
  mimic.targetZone = { x: 0, y: 0, width: 400, height: 400 };

  mimic.update(0.3, opponent);
  assert.equal(mimic.mimicForm, 'Meteor', 'the meteor telegraph is still active');

  mimic.update(0.3, opponent);
  assert.equal(mimic.mimicForm, null, 'the form switches after the meteor lands');
  assert.ok(opponent.health < opponent.maxHealth, 'the meteor impact still dealt damage');
});

test('copying preserves Mimic stats and gives the copied weapon and defense', () => {
  const mimic = makeMimic();
  mimic.health = 90;
  mimic.startCopiedForm('Knight');
  assert.equal(mimic.health, 90);
  assert.equal(mimic.maxHealth, 125);
  assert.equal(mimic.damage, 5);
  assert.equal(mimic.speed, 5);
  assert.equal(mimic.getParryChance('Projectile'), 0.35);
  assert.ok(mimic.swordLength > 0);
  mimic.endCopiedForm();
  assert.equal(mimic.getParryChance, undefined);
  assert.equal(mimic.health, 90);
  assert.equal(mimic.damage, 5);
  assert.equal(mimic.speed, 5);
});

test('Mimic cannot copy itself, Mahoraga, Mutant, or Summoner', () => {
  const mimic = makeMimic();
  for (const name of ['Mimic', 'Mahoraga', 'Mutant', 'Summoner']) {
    assert.ok(!MIMIC_CLASSES.includes(name));
    assert.throws(() => mimic.startCopiedForm(name));
  }
});

test('copied temporary stat boosts and dodge do not persist in base form', () => {
  const mimic = makeMimic();
  mimic.startCopiedForm('Vampire');
  mimic.evolve();
  assert.equal(mimic.dodgeChance, 0.25);
  mimic.endCopiedForm();
  assert.equal(mimic.speed, 5);
  assert.equal(mimic.damage, 5);
  assert.equal(mimic.dodgeChance, undefined);
});

test('ending a Black Hole copy stops its sound and releases pulled fighters', () => {
  const mimic = makeMimic();
  const victim = FighterFactory.createFighter('Knight', 250, 200);
  mimic.victims = [victim];
  mimic.startCopiedForm('Black Hole');
  let stopped = false;
  mimic.holeLoopStop = () => { stopped = true; };
  mimic.activeHole = {};
  victim.isPulledIn = true;
  mimic.endCopiedForm();
  assert.equal(stopped, true);
  assert.equal(victim.isPulledIn, false);
});

test('Duplicator clones remain ordinary clones after Mimic changes form', () => {
  const mimic = makeMimic();
  const opponent = FighterFactory.createFighter('Knight', 200, 200);
  mimic.startCopiedForm('Duplicator');
  mimic.touchVictims = [opponent];
  mimic.checkTouchDamage(opponent);
  const clone = mimic.clones[0];
  assert.ok(clone);
  assert.equal(clone.name, 'Duplicator');
  assert.equal(clone.mimicForm, undefined);
  mimic.endCopiedForm();
  mimic.update(0.1, null);
  assert.equal(mimic.clones[0], clone);
  clone.x = opponent.x;
  clone.y = opponent.y;
  clone.touchVictims = [opponent];
  clone.checkTouchDamage(opponent);
  assert.equal(mimic.clones.length, 2);
  assert.equal(mimic.clones[1].name, 'Duplicator');
  mimic.die();
  assert.equal(clone.isDead, true);
});

test('copied mines persist through form changes until a victim touches them', () => {
  const mimic = makeMimic();
  mimic.startCopiedForm('Mine Layer');
  mimic.mines.push({ x: 400, y: 400, age: 0 });
  mimic.endCopiedForm();
  mimic.mimicTimer = 1000;
  mimic.update(40, null);
  assert.equal(mimic.placedAttacks[0].owner.mines.length, 1);
  mimic.startCopiedForm('Knight');
  const victim = FighterFactory.createFighter('Gunner', 400, 400);
  mimic.update(0.01, victim);
  assert.equal(victim.health, victim.maxHealth - 5);
  assert.equal(mimic.placedAttacks.length, 0);
});

test('copied webs and snake trails keep their original remaining lifetimes', () => {
  for (const [form, field, lifetime] of [['Spider', 'webs', 30], ['Snake', 'trail', 30]]) {
    const mimic = makeMimic();
    mimic.startCopiedForm(form);
    if (form === 'Spider') mimic.createWeb(400, 400);
    else mimic.trail.push({ x: 400, y: 400, age: 0 });
    mimic.endCopiedForm();
    mimic.mimicTimer = 1000;
    mimic.update(lifetime - 1, null);
    assert.equal(mimic.placedAttacks[0].owner[field].length, 1, form);
    mimic.update(2, null);
    assert.equal(mimic.placedAttacks.length, 0, form);
  }
});

test('copied laser stops drawing at the form change, damages and fades normally', () => {
  const mimic = makeMimic();
  const victim = FighterFactory.createFighter('Gunner', 400, 400);
  mimic.startCopiedForm('Laser Beam');
  mimic.lasers.push({
    points: [{ x: 390, y: 400 }, { x: 410, y: 400 }],
    fixed: false, wallHits: 0, fixedTimer: 5, touching: new Map()
  });
  mimic.endCopiedForm();
  mimic.mimicTimer = 1000;
  mimic.update(0.1, victim);
  assert.equal(victim.health, victim.maxHealth - 3);
  mimic.update(0.5, victim);
  assert.equal(victim.health, victim.maxHealth - 6);
  mimic.update(4.5, null);
  assert.equal(mimic.placedAttacks.length, 0);
});

test('copied dragon fire remains active until its normal expiry', () => {
  const mimic = makeMimic();
  const victim = FighterFactory.createFighter('Gunner', 400, 400);
  mimic.startCopiedForm('Dragon');
  mimic.explode(400, 400);
  mimic.endCopiedForm();
  mimic.mimicTimer = 1000;
  mimic.update(1, victim);
  assert.equal(victim.health, victim.maxHealth - 5);
  mimic.update(4.1, null);
  assert.equal(mimic.placedAttacks.length, 0);
});

test('each eligible copied form runs in the battle loop with Mimic stats', () => {
  const random = Math.random;
  // Seeded so the Tunneler's random underground/teleport path is reproducible
  // regardless of how many particles other effects consume.
  let seed = 7;
  Math.random = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  try {
    const context = makeContext();
    for (const name of MIMIC_CLASSES) {
      const mimic = makeMimic();
      const opponent = FighterFactory.createFighter('Knight', 450, 450);
      opponent.damage = 0;
      opponent.health = 1000000000;
      opponent.maxHealth = 1000000000;
      mimic.startCopiedForm(name);
      assert.equal(mimic.maxHealth, 125, name);
      assert.equal(mimic.damage, 5, name);
      assert.equal(mimic.speed, 5, name);
      for (let frame = 0; frame < 660 && !mimic.isDead && !opponent.isDead; frame++) {
        stepBattle([mimic, opponent], { dt: 1 / 60, arenaSize: 800 });
        if (frame % 120 === 0) mimic.draw(context);
      }
      // A move started on the final copy frame may need travel/impact time before
      // the transformation is allowed to finish (Solar Beam is the main example).
      for (let frame = 0; frame < 300 && mimic.mimicForm; frame++) {
        stepBattle([mimic, opponent], { dt: 1 / 60, arenaSize: 800 });
      }
      assert.equal(mimic.mimicForm, null, name);
    }
  } finally {
    Math.random = random;
  }
});
