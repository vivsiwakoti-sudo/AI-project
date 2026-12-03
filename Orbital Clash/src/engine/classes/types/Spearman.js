import { FighterBase } from "../FighterBase.js";
import { Projectile } from "../Projectile.js";
import { DamageSystem } from "../../systems/DamageSystem.js";
import { audioManager } from "../../audio/AudioManager.js";
import { drawSpear } from "../../systems/Weapons.js";
import { CollisionSystem } from "../../systems/CollisionSystem.js";

// Spears are drawn 15% thicker and the thrown spear 50% longer than their base art.
const SPEAR_WIDTH_SCALE = 1.15;
const SPEAR_LAUNCH_LENGTH_SCALE = 1.5;

class Spear extends Projectile {
    constructor(x, y, vx, vy, owner) {
        super(x, y, vx, vy, 8, owner);
        this.stuckTarget = null;
        this.stuckTime = 0;
        this.stuckDuration = 2.5 + Math.random() * 0.5; // 2-3 seconds
        this.isStuck = false;
        this.wallTarget = null; // {x, y} - which wall coordinate to pull to
        this.pullSpeed = 7; // pixels per frame (60fps ~= 420px/s)
        this.damageTimer = 0; // Timer for damage per second while stuck
        this.savedVx = 0; // Store original velocity
        this.savedVy = 0; // Store original velocity
    }

    setWallTarget(arenaSize) {
        const target = this.stuckTarget;
        const innerBoundary = 20;
        const wallInset = target.radius + CollisionSystem.visualMargin(target);
        const minX = innerBoundary + wallInset;
        const maxX = arenaSize - innerBoundary - wallInset;
        const minY = innerBoundary + wallInset;
        const maxY = arenaSize - innerBoundary - wallInset;
        const directionX = this.vx / Math.hypot(this.vx, this.vy);
        const directionY = this.vy / Math.hypot(this.vx, this.vy);
        const intersections = [];

        if (directionX > 0) {
            intersections.push((maxX - target.x) / directionX);
        } else if (directionX < 0) {
            intersections.push((minX - target.x) / directionX);
        }

        if (directionY > 0) {
            intersections.push((maxY - target.y) / directionY);
        } else if (directionY < 0) {
            intersections.push((minY - target.y) / directionY);
        }

        const distance = Math.min(...intersections.filter(value => value > 0));
        this.wallTarget = {
            x: target.x + directionX * distance,
            y: target.y + directionY * distance
        };
    }

    update(dt, opponent) {
        if (this.isStuck && this.stuckTarget?.isDead) {
            // The impaled fighter died mid-stun: free the spear rather than dragging the corpse.
            this.isStuck = false;
            this.stuckTarget = null;
            this.active = false;
            return;
        }
        if (this.isStuck && this.stuckTarget) {
            const arenaSize = this.owner?.arenaSize ?? 800;
            
            // Use the impact trajectory to choose the wall, with a safe fallback.
            if (!this.wallTarget) {
                this.setWallTarget(arenaSize);
            }
            
            // Slowly pull opponent along the spear's impact angle toward the wall.
            const dx = this.wallTarget.x - this.stuckTarget.x;
            const dy = this.wallTarget.y - this.stuckTarget.y;
            const distance = Math.sqrt(dx * dx + dy * dy);
            
            if (distance > 0.1) {
                const moveDistance = Math.min(this.pullSpeed, distance);
                const moveX = (dx / distance) * moveDistance;
                const moveY = (dy / distance) * moveDistance;
                
                this.stuckTarget.x += moveX;
                this.stuckTarget.y += moveY;
            }

            const reachedWall = Math.hypot(
                this.wallTarget.x - this.stuckTarget.x,
                this.wallTarget.y - this.stuckTarget.y
            ) <= 0.1;
            
            // Keep opponent immobilized (stun)
            this.stuckTarget.vx = 0;
            this.stuckTarget.vy = 0;
            this.stuckTarget.isStunned = true;
            
            // Spear stays with opponent
            this.x = this.stuckTarget.x;
            this.y = this.stuckTarget.y;
            
            // Apply bonus damage only after the target reaches the wall.
            if (reachedWall) {
                this.damageTimer -= dt;
                if (this.damageTimer <= 0) {
                    // Impale ticks are a lingering effect; ignore the attack
                    // cooldown so they never block the Spearman's next throw.
                    DamageSystem.applyDamage(this.owner, this.stuckTarget, 3, "Body", { ignoreCooldown: true });
                    this.damageTimer = 1; // Damage every 1 second
                }
            }
            
            this.stuckTime -= dt;
            if (this.stuckTime <= 0) {
                // Restore opponent's original velocity and free them
                this.stuckTarget.vx = this.savedVx;
                this.stuckTarget.vy = this.savedVy;
                this.stuckTarget.isStunned = false;
                this.active = false;
            }
            return;
        }
        super.update(dt);
    }
    
    draw(ctx) {
        ctx.save();
        ctx.translate(this.x, this.y);
        
        const shaftLength = 32;

        if (!this.isStuck) {
            // Angle the spear in direction of travel
            ctx.rotate(Math.atan2(this.vy, this.vx));
            ctx.scale(1, SPEAR_WIDTH_SCALE);
            drawSpear(ctx, { length: shaftLength * SPEAR_LAUNCH_LENGTH_SCALE, head: 14, moss: true });
        } else {
            // Spear stuck in opponent - render perpendicular and larger
            ctx.rotate(Math.PI / 4);
            drawSpear(ctx, { length: shaftLength + 8, head: 16, glow: "#ffffff", moss: true });

            // Energy pulse around stuck spear
            const pulse = Math.sin(Date.now() / 100) * 0.5 + 0.5;
            ctx.strokeStyle = `rgba(220, 235, 255, ${pulse * 0.6})`;
            ctx.lineWidth = 2;
            ctx.shadowBlur = 10;
            ctx.shadowColor = "#dfe8ff";
            ctx.beginPath();
            ctx.arc(12, 0, 10 + pulse * 4, 0, Math.PI * 2);
            ctx.stroke();
        }
        
        ctx.restore();
    }
}

const SPEAR_INTERVAL = 3.5;

export class Spearman extends FighterBase {
    constructor(data, x, y) {
        super(data, x, y);
        this.projectiles = [];
        this.spearCooldown = 0;
        this.spearAngle = 0;
    }

    chargeUpReload() {
        return { remaining: this.spearCooldown, total: SPEAR_INTERVAL };
    }

    update(dt, opponent) {
        super.update(dt, opponent);
        this.trackChargeUpSfx("Spearman");
        this.spearCooldown -= dt;
        
        // The thrown spear is an actual missile that can miss (and lodge in the
        // wall), so it flies at the SKINNY fighter - the one this class is aimed
        // at - rather than homing onto whoever is nearest. This is deliberately
        // NOT "nearest": locking the flight onto the closest body made the spear
        // swerve mid-air, so it never missed and the whole dodge/miss mechanic
        // evaporated.
        if (opponent) {
            this.spearAngle = Math.atan2(opponent.y - this.y, opponent.x - this.x);
        }

        // Update spears
        this.projectiles.forEach(spear => {
            spear.update(dt, opponent);

            // Hit detection (only if not already stuck). A thrown spear is a
            // travelling hitbox: it has to be able to impale ANY fighter it
            // crosses, not only the one opponent this class happens to be aiming
            // at, or the other two fighters of a four-way brawl could walk through
            // it unharmed.
            if (!spear.isStuck && !spear.active) return;
            if (!spear.isStuck) {
                // A reflected spear only ever comes back at its thrower.
                const candidates = spear.isReflected(this) ? [this]
                    : this.victims?.length ? this.victims : (opponent ? [opponent] : []);
                const struck = candidates.find(f => f && !f.isDead && !spear.dodgedVictims?.has(f)
                    && DamageSystem.checkHitbox({x: spear.x, y: spear.y, radius: 5}, f, "Body"));
                if (struck) {
                    // Apply initial impact damage. The spear is handed over so a parry
                    // can knock it aside instead of letting it pin the target.
                    // A parried spear is turned back toward the Spearman and keeps
                    // flying; one that is dodged or otherwise fails to connect is spent.
                    if (!DamageSystem.applyDamage(spear.owner, struck, 5, "Projectile", { projectile: spear })) {
                        spear.active = spear.keepsFlying(this, struck);
                        return;
                    }

                    // Save opponent's current velocity to restore later
                    spear.savedVx = struck.vx;
                    spear.savedVy = struck.vy;

                    // Pin opponent to wall and stun
                    spear.isStuck = true;
                    spear.stuckTarget = struck;
                    spear.stuckTime = spear.stuckDuration;
                    spear.setWallTarget(this.arenaSize ?? 800);
                    struck.isStunned = true;
                    struck.vx = 0;
                    struck.vy = 0;
                }
            }
        });
        this.projectiles = this.projectiles.filter(s => s.active);

        // Throw spear
        if (this.spearCooldown <= 0 && opponent) {
            const angle = Math.atan2(opponent.y - this.y, opponent.x - this.x);
            // 50% faster than the original 8 px/frame.
            const vx = Math.cos(angle) * 12;
            const vy = Math.sin(angle) * 12;
            this.projectiles.push(new Spear(this.x, this.y, vx, vy, this));
            audioManager.playShotSfx("Spearman");
            this.spearCooldown = SPEAR_INTERVAL;
        }
    }

    // Thrust streaks run along the spear's aim line, gathering toward the tip as the
    // reload fills, with a glint building at the point.
    paintChargeUp(ctx, t, time) {
        const tipX = this.radius + 34;
        ctx.save();
        ctx.translate(this.x, this.y);
        ctx.rotate(this.spearAngle);
        ctx.lineCap = "round";
        ctx.strokeStyle = "#dfe9f5";
        for (let i = 0; i < 5; i++) {
            const phase = (time * 2 + i / 5) % 1;
            const lateral = (i - 2) * (4 + 3 * t);
            const start = this.radius + 6 + phase * (tipX - this.radius);
            ctx.globalAlpha = t * Math.sin(phase * Math.PI);
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(start, lateral);
            ctx.lineTo(start + 10 + 14 * t, lateral);
            ctx.stroke();
        }
        ctx.globalAlpha = 0.4 + 0.5 * t;
        ctx.fillStyle = "#ffffff";
        ctx.shadowBlur = 8 + 10 * t;
        ctx.shadowColor = this.color;
        ctx.beginPath();
        ctx.arc(tipX, 0, 2 + 2.5 * t, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }

    draw(ctx) {
        super.draw(ctx);
        if (this.isDead || this.health <= 0) return;
        this.drawChargeUp(ctx);
        
        this.projectiles.forEach(spear => {
            spear.draw(ctx);
        });
        
        const attachedOffset = this.radius + 10;
        const spearLength = this.radius + 34;

        ctx.save();
        ctx.translate(this.x, this.y);
        ctx.rotate(this.spearAngle);

        // Mount the spear from the side of the body, pointing straight forward.
        const mountX = attachedOffset;

        ctx.translate(mountX, 0);
        ctx.scale(1, SPEAR_WIDTH_SCALE);

        // Spear: turned shaft, bound collar and leaf-shaped blade.
        drawSpear(ctx, { length: spearLength, head: 18, moss: true });

        // Cooldown indicator glow (shows charge)
        const chargeProgress = 1 - (this.spearCooldown / 3.5);
        if (chargeProgress > 0.3) {
            const charge = ctx.createRadialGradient(spearLength, 0, 0, spearLength, 0, 16);
            charge.addColorStop(0, `rgba(255, 255, 255, ${chargeProgress * 0.8})`);
            charge.addColorStop(1, "rgba(200, 220, 255, 0)");
            ctx.fillStyle = charge;
            ctx.beginPath();
            ctx.arc(spearLength, 0, 16, 0, Math.PI * 2);
            ctx.fill();
        }

        ctx.restore();
    }
}
