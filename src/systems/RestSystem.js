import { EventBus } from '../core/EventBus.js';
import { DSPSystem } from './DSPSystem.js';
import SapCycleManager from './SapCycleManager.js';

/**
 * RestSystem — Handles resting at inns and campsites.
 *
 * Three rest tiers:
 *   Short Rest  (1 day) — 25% HP restore, 50% DSP
 *   Long Rest   (3 days) — 75% HP, 100% DSP, cures minor ailments
 *   Full Rest   (7 days) — 100% HP/DSP, cures all ailments, bond XP
 *
 * Resting advances the Sap Cycle by the appropriate number of days,
 * which may trigger phase transitions and random events.
 */
export class RestSystem {
    static instance = null;

    static getInstance() {
        if (!RestSystem.instance) new RestSystem();
        return RestSystem.instance;
    }

    constructor() {
        if (RestSystem.instance) return RestSystem.instance;
        this.eventBus = EventBus.getInstance();

        this.restTiers = {
            short: { days: 1, hpPercent: 0.25, dspRestore: 5, cost: 10, label: 'Short Rest', cureAilments: false },
            long:  { days: 3, hpPercent: 0.75, dspRestore: 10, cost: 30, label: 'Long Rest', cureAilments: true },
            full:  { days: 7, hpPercent: 1.0, dspRestore: 20, cost: 75, label: 'Full Rest', cureAilments: true }
        };

        this.lastRestDay = -1;
        this.totalRestsUsed = 0;

        this._unsubs = [
            this.eventBus.on('rest-open', (data) => this._onRestRequested(data)),
        ];

        RestSystem.instance = this;
    }

    _onRestRequested(data) {
        this.eventBus.emit('rest:showOptions', {
            tiers: this.restTiers,
            stationId: data?.stationId,
            cost: data?.cost
        });
    }

    /**
     * Execute a rest of the given tier.
     * @param {object} params
     * @param {string} params.tier - 'short' | 'long' | 'full'
     * @param {object} params.playerStats - Reference to player stats for HP restoration
     * @param {number} [params.goldAvailable] - Current gold (skip cost check if undefined)
     */
    executeRest({ tier = 'short', playerStats, goldAvailable } = {}) {
        const config = this.restTiers[tier];
        if (!config) return { success: false, reason: 'invalid_tier' };

        if (goldAvailable !== undefined && goldAvailable < config.cost) {
            this.eventBus.emit('rest:failed', { reason: 'insufficient_gold', cost: config.cost });
            return { success: false, reason: 'insufficient_gold' };
        }

        const sapCycle = SapCycleManager.getInstance();
        const dsp = DSPSystem.getInstance();
        const phaseBefore = sapCycle?.currentPhase;

        const hpRestored = playerStats
            ? Math.floor((playerStats.maxHp || 30) * config.hpPercent) - (playerStats.hp || 0)
            : 0;

        if (playerStats) {
            playerStats.hp = Math.min(
                playerStats.maxHp || 30,
                (playerStats.hp || 0) + Math.floor((playerStats.maxHp || 30) * config.hpPercent)
            );
        }

        if (dsp) {
            dsp.recover(config.dspRestore, 'rest');
        }

        for (let d = 0; d < config.days; d++) {
            sapCycle?.advanceDay?.();
        }

        const phaseAfter = sapCycle?.currentPhase;
        this.totalRestsUsed++;
        this.lastRestDay = sapCycle?.currentDay ?? -1;

        const result = {
            success: true,
            tier,
            daysAdvanced: config.days,
            hpRestored: Math.max(0, hpRestored),
            dspRestored: config.dspRestore,
            cost: config.cost,
            phaseChanged: phaseBefore !== phaseAfter,
            phaseBefore,
            phaseAfter,
            curedAilments: config.cureAilments
        };

        this.eventBus.emit('rest:completed', result);
        this.eventBus.emit('companion:playerRested');
        this.eventBus.emit('player-stats-updated', playerStats);

        return result;
    }

    serialize() {
        return {
            lastRestDay: this.lastRestDay,
            totalRestsUsed: this.totalRestsUsed
        };
    }

    deserialize(data) {
        if (!data) return;
        this.lastRestDay = data.lastRestDay ?? -1;
        this.totalRestsUsed = data.totalRestsUsed ?? 0;
    }

    reset() {
        this.lastRestDay = -1;
        this.totalRestsUsed = 0;
    }

    destroy() {
        this._unsubs.forEach(fn => fn?.());
        this._unsubs = [];
    }
}

export default RestSystem;
