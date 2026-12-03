import { FighterBase } from "../FighterBase.js";
import { Projectile } from "../Projectile.js";
import { EffectSystem } from "../../systems/EffectSystem.js";
import { DamageSystem } from "../../systems/DamageSystem.js";
import { audioManager } from "../../audio/AudioManager.js";
import { notifyStatusEvent } from "../../systems/StatusVisuals.js";

const DIE_SIZE = 44;
const DIE_RADIUS = DIE_SIZE / 2;
// Projectile.update scales velocity by 100, giving 8.75 px per frame at 60 fps.
const DIE_SPEED = 5.25;
const DIE_DAMAGE = 15;
const STUN_DURATION = 2;
const BURN_DURATION = 5;
const BURN_TICK_INTERVAL = 1;
const BURN_TICK_DAMAGE = 1;
const SELF_BURN_TICK_DAMAGE = 3;
const MAX_BURNS = 5;
const PERCENT_DAMAGE = 0.15;
const HEAL_AMOUNT = 15;
const SHIELD_HITS = 3;
const VULNERABLE_HITS = 3;
const VULNERABLE_MULTIPLIER = 2;

// One entry per face of the die. Each face is rolled with equal chance.
const FACES = [
    { id: "stun", good: true },
    { id: "burn", good: true },
    { id: "percent", good: true },
    { id: "heal", good: false },
    { id: "selfPercent", good: false },
    { id: "selfBurn", good: false },
    { id: "shield", good: true },
    { id: "vulnerable", good: false }
];

let burnSerial = 0;

class Die extends Projectile {
    constructor(x, y, vx, vy, owner) {
        super(x, y, vx, vy, DIE_DAMAGE, owner);
        this.spin = 0;
    }
}

export class Gambler extends FighterBase {
    constructor(data, x, y) {
        super(data, x, y);
        this.dice = [];
        this.cooldownTimer = 0;
        this.shieldHits = 0;
        this.vulnerableHits = 0;
        // Face id (from FACES) every landed die shows, or null for a random roll.
        this.fixedFace = null;
    }

    setFixedFace(id) {
        this.fixedFace = id;
    }

    update(dt, opponent) {
        super.update(dt, opponent);
        this.trackChargeUpSfx("Gambler");

        if (this.cooldownTimer <= 0 && opponent) {
            this.throwDie(opponent);
            this.cooldownTimer = this.cooldown;
        }

        this.dice.forEach(die => {
            die.update(dt);
            if (!die.active) return;
            die.spin += dt * 8;
            // A die is a travelling hitbox: it resolves on the first fighter it reaches.
            // A reflected die only ever comes back at its thrower.
            const candidates = die.isReflected(this) ? [this]
                : this.victims?.length ? this.victims : (opponent ? [opponent] : []);
            const struck = candidates.find(f => f && !f.isDead && !die.dodgedVictims?.has(f)
                && DamageSystem.checkHitbox({ x: die.x, y: die.y, radius: DIE_RADIUS }, f, "Body")) || null;
            if (!struck) return;

            this.resolveImpact(die, struck);
        });
        this.dice = this.dice.filter(die => die.active);
    }

    throwDie(opponent) {
        const angle = Math.atan2(opponent.y - this.y, opponent.x - this.x);
        this.dice.push(new Die(this.x, this.y, Math.cos(angle) * DIE_SPEED, Math.sin(angle) * DIE_SPEED, this));
        audioManager.playShotSfx("Gambler");
    }

    // A parried or dodged die deals nothing and does not roll, so the gamble only
    // happens when the die actually lands. A parried die is turned back toward its
    // thrower and keeps flying.
    resolveImpact(die, struck) {
        const landed = DamageSystem.applyDamage(die.owner, struck, die.damage, "Projectile", { projectile: die, ignoreCooldown: true });
        if (!landed) {
            die.active = die.keepsFlying(this, struck);
            return;
        }
        die.active = false;

        // A die that lands after being turned back only deals damage; the face roll
        // belongs to the thrower's own gamble.
        if (die.isReflected(this)) return;
        const face = FACES.find(f => f.id === this.fixedFace) ?? FACES[Math.floor(Math.random() * FACES.length)];
        this.particleSystem?.emit(die.x, die.y, face.good ? "#f2c94c" : "#8a8f98", 16, { speed: 300, size: 3 });
        this.applyFace(face.id, struck);
    }

    applyFace(faceId, victim) {
        switch (faceId) {
            case "stun":
                if (!victim.isDead) this.stunVictim(victim);
                break;
            case "burn":
                if (!victim.isDead) this.applyBurn(victim, this);
                break;
            case "percent":
                if (DamageSystem.applyDamage(this, victim, victim.maxHealth * PERCENT_DAMAGE, "AOE", { ignoreCooldown: true })) {
                    notifyStatusEvent(victim, "percent");
                }
                break;
            case "heal":
                if (!victim.isDead) {
                    victim.health = Math.min(victim.maxHealth, victim.health + HEAL_AMOUNT);
                    victim.triggerHealFlash?.();
                    notifyStatusEvent(victim, "heal");
                }
                break;
            case "selfPercent":
                // The Gambler is both attacker and victim here, so it has no attacker to pass in.
                if (DamageSystem.applyDamage(null, this, this.maxHealth * PERCENT_DAMAGE, "AOE", { ignoreCooldown: true })) {
                    notifyStatusEvent(this, "percent");
                }
                break;
            case "selfBurn":
                this.applyBurn(this, null, SELF_BURN_TICK_DAMAGE);
                break;
            case "shield":
                this.shieldHits = SHIELD_HITS;
                break;
            case "vulnerable":
                this.vulnerableHits = VULNERABLE_HITS;
                break;
        }
    }

    // Sudden death is the arena forcing a finish, so it neither uses up a shield or
    // vulnerability charge nor is blocked or doubled by one.
    onHitTaken(category, damage, options = {}) {
        if (options.suddenDeath) return true;
        if (this.shieldHits > 0) {
            this.shieldHits -= 1;
            return false;
        }
        if (this.vulnerableHits > 0) {
            this.vulnerableHits -= 1;
            return damage * VULNERABLE_MULTIPLIER;
        }
        return true;
    }

    stunVictim(victim) {
        EffectSystem.addEffect(victim, {
            name: "stun",
            duration: STUN_DURATION,
            onUpdate: (fighter) => { fighter.isStuck = true; },
            onEnd: (fighter) => { fighter.isStuck = false; }
        });
        victim.isStuck = true;
        this.cooldownTimer = Math.min(this.cooldownTimer, this.cooldown / 2);
    }

    // Same burn as the Fireball: a damage tick every second for 5 seconds, capped at 5 stacks.
    // `source` is the attacker for the ticks, or null for self-burn (a self-hit needs no attacker).
    // `tickDamage` lets self-burn hit harder than the good burn face.
    applyBurn(victim, source, tickDamage = BURN_TICK_DAMAGE) {
        const burns = victim.statusEffects.filter(e => e.name.startsWith("burn-"));
        const name = burns.length >= MAX_BURNS ? burns[0].name : `burn-${burnSerial++}`;
        EffectSystem.addEffect(victim, {
            name,
            duration: BURN_DURATION,
            tickTimer: 0,
            onUpdate: (fighter, effect, elapsed) => {
                effect.tickTimer += elapsed;
                if (effect.tickTimer >= BURN_TICK_INTERVAL) {
                    DamageSystem.applyDamage(source, fighter, tickDamage, "AOE", { ignoreCooldown: true });
                    effect.tickTimer = 0;
                }
            }
        });
    }

    // Gold coins orbit on a tilted ring and flip edge-on as they turn, like a bet being
    // tossed over and over. More coins join as the reload fills.
    paintChargeUp(ctx, t, time) {
        const coins = 2 + Math.floor(t * 3);
        const orbit = this.radius + 14;
        ctx.save();
        ctx.fillStyle = "#F7D982";
        ctx.strokeStyle = "#8a6a1f";
        ctx.lineWidth = 1;
        for (let i = 0; i < coins; i++) {
            const a = time * (1.4 + 0.3 * t) + (i / coins) * Math.PI * 2;
            const flip = Math.cos(time * 9 + i * 1.7);
            ctx.save();
            ctx.translate(this.x + Math.cos(a) * orbit, this.y + Math.sin(a) * orbit * 0.45);
            ctx.scale(Math.max(0.15, Math.abs(flip)), 1);
            ctx.globalAlpha = 0.4 + 0.5 * t;
            ctx.beginPath();
            ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
        }
        ctx.restore();
    }

    draw(ctx) {
        super.draw(ctx);
        this.drawChargeUp(ctx);
        if (!this.isDead && this.health > 0) {
            if (this.shieldHits > 0) this.drawShield(ctx);
            if (this.vulnerableHits > 0) this.drawVulnerableMark(ctx);
        }
        this.dice.forEach(die => this.drawDie(ctx, die));
    }

    drawShield(ctx) {
        const radius = this.radius + 10;
        ctx.save();
        ctx.translate(this.x, this.y);
        const dome = ctx.createRadialGradient(0, 0, this.radius * 0.6, 0, 0, radius);
        dome.addColorStop(0, "rgba(179, 136, 255, 0)");
        dome.addColorStop(1, "rgba(179, 136, 255, 0.4)");
        ctx.fillStyle = dome;
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#d1b3ff";
        ctx.lineWidth = 3;
        ctx.shadowBlur = 14;
        ctx.shadowColor = "#b388ff";
        ctx.beginPath();
        ctx.arc(0, 0, radius - 2, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
    }

    drawVulnerableMark(ctx) {
        const reach = this.radius * 0.8;
        ctx.save();
        ctx.translate(this.x, this.y);
        ctx.strokeStyle = "#e53935";
        ctx.lineWidth = 4;
        ctx.lineCap = "round";
        ctx.shadowBlur = 8;
        ctx.shadowColor = "#ff1744";
        ctx.beginPath();
        ctx.moveTo(-reach, -reach);
        ctx.lineTo(reach, reach);
        ctx.moveTo(reach, -reach);
        ctx.lineTo(-reach, reach);
        ctx.stroke();
        ctx.restore();
    }

    drawDie(ctx, die) {
        const half = DIE_SIZE / 2;
        const pip = (px, py) => {
            ctx.beginPath();
            ctx.arc(px, py, 3, 0, Math.PI * 2);
            ctx.fill();
        };
        ctx.save();
        ctx.translate(die.x, die.y);
        ctx.rotate(die.spin);
        ctx.fillStyle = "#fff8e7";
        ctx.strokeStyle = "#1b1b1b";
        ctx.lineWidth = 2;
        ctx.fillRect(-half, -half, DIE_SIZE, DIE_SIZE);
        ctx.strokeRect(-half, -half, DIE_SIZE, DIE_SIZE);
        ctx.fillStyle = "#c62828";
        const edge = half * 0.55;
        [[-edge, -edge], [edge, -edge], [0, 0], [-edge, edge], [edge, edge]].forEach(([px, py]) => pip(px, py));
        ctx.restore();
    }
}
