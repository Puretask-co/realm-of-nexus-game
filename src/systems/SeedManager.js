import { EventBus } from '../core/EventBus.js';
import { DSPSystem } from './DSPSystem.js';
import SapCycleManager from './SapCycleManager.js';

/**
 * SeedManager — Sap-Cycle seed planting system.
 *
 * During the Crimson phase, the player can plant seeds at DSP cost.
 * Seeds grow over time and unbind during the Silver phase, spawning
 * ally entities that can join tactical combat.
 *
 * 4 seed types:
 *   Warrior  — melee damage dealer (5 DSP)
 *   Guardian — tank with high Guard (7 DSP)
 *   Archer   — ranged attacker (5 DSP)
 *   Healer   — support / healing (8 DSP)
 *
 * Flow: Plant (Crimson) → Grow (days pass) → Unbind (Silver) → Ally joins party
 */
export class SeedManager {
    static instance = null;

    static getInstance() {
        if (!SeedManager.instance) new SeedManager();
        return SeedManager.instance;
    }

    constructor() {
        if (SeedManager.instance) return SeedManager.instance;
        this.eventBus = EventBus.getInstance();

        this.seedTypes = {
            warrior: {
                id: 'warrior', name: 'Warrior Seed', dspCost: 5,
                description: 'Grows into a melee fighter with strong attacks.',
                growthDays: 3,
                allyStats: { hp: 35, maxHp: 35, guard: 4, maxGuard: 4, might: 3, agility: 2, resilience: 2, insight: 1, speed: 4, ap: 2, maxAP: 2 },
                allyName: 'Seedling Warrior',
                color: 0xcc6644
            },
            guardian: {
                id: 'guardian', name: 'Guardian Seed', dspCost: 7,
                description: 'Grows into a sturdy defender with high Guard.',
                growthDays: 4,
                allyStats: { hp: 45, maxHp: 45, guard: 10, maxGuard: 10, might: 2, agility: 1, resilience: 4, insight: 1, speed: 3, ap: 2, maxAP: 2 },
                allyName: 'Seedling Guardian',
                color: 0x4488aa
            },
            archer: {
                id: 'archer', name: 'Archer Seed', dspCost: 5,
                description: 'Grows into a ranged attacker that strikes from afar.',
                growthDays: 3,
                allyStats: { hp: 28, maxHp: 28, guard: 2, maxGuard: 2, might: 1, agility: 4, resilience: 1, insight: 2, speed: 5, ap: 2, maxAP: 2 },
                allyName: 'Seedling Archer',
                color: 0x88aa44
            },
            healer: {
                id: 'healer', name: 'Healer Seed', dspCost: 8,
                description: 'Grows into a support ally that can restore HP.',
                growthDays: 5,
                allyStats: { hp: 25, maxHp: 25, guard: 3, maxGuard: 3, might: 0, agility: 1, resilience: 2, insight: 4, speed: 3, ap: 2, maxAP: 2 },
                allyName: 'Seedling Healer',
                color: 0x44aa66
            }
        };

        this.plantedSeeds = [];
        this.maxPlantedSeeds = 6;

        this._unsubs = [
            this.eventBus.on('sap-day-passed', (data) => this._onDayPassed(data)),
            this.eventBus.on('phase-changed', (newPhase) => this._onPhaseChanged(newPhase)),
        ];

        SeedManager.instance = this;
    }

    canPlantSeeds() {
        const sapCycle = SapCycleManager.getInstance();
        return sapCycle?.currentPhase === 'crimson';
    }

    canPlant(seedTypeId) {
        if (!this.canPlantSeeds()) return { ok: false, reason: 'wrong_phase' };
        if (this.plantedSeeds.length >= this.maxPlantedSeeds) return { ok: false, reason: 'max_seeds' };
        const seedType = this.seedTypes[seedTypeId];
        if (!seedType) return { ok: false, reason: 'invalid_type' };
        const dsp = DSPSystem.getInstance();
        if (!dsp?.canAfford(seedType.dspCost)) return { ok: false, reason: 'insufficient_dsp' };
        return { ok: true };
    }

    /**
     * Plant a seed of the given type.
     * @param {string} seedTypeId - 'warrior' | 'guardian' | 'archer' | 'healer'
     * @param {number} [worldX] - Optional world position for visual placement
     * @param {number} [worldY]
     * @returns {{ success: boolean, seed?: object, reason?: string }}
     */
    plantSeed(seedTypeId, worldX, worldY) {
        const check = this.canPlant(seedTypeId);
        if (!check.ok) return { success: false, reason: check.reason };

        const seedType = this.seedTypes[seedTypeId];
        const dsp = DSPSystem.getInstance();
        dsp.spend(seedType.dspCost);

        const sapCycle = SapCycleManager.getInstance();
        const seed = {
            id: `seed_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
            type: seedTypeId,
            plantedDay: sapCycle?.currentDay ?? 1,
            plantedPhase: sapCycle?.currentPhase ?? 'crimson',
            daysGrown: 0,
            growthRequired: seedType.growthDays,
            mature: false,
            unbound: false,
            worldX: worldX ?? 0,
            worldY: worldY ?? 0
        };

        this.plantedSeeds.push(seed);

        this.eventBus.emit('seed:planted', {
            seed,
            seedType,
            remaining: this.maxPlantedSeeds - this.plantedSeeds.length
        });

        return { success: true, seed };
    }

    _onDayPassed(data) {
        for (const seed of this.plantedSeeds) {
            if (seed.unbound) continue;
            seed.daysGrown++;
            if (seed.daysGrown >= seed.growthRequired && !seed.mature) {
                seed.mature = true;
                this.eventBus.emit('seed:matured', { seed, seedType: this.seedTypes[seed.type] });
            }
        }
        this.eventBus.emit('seed:countersUpdated', { seeds: this.plantedSeeds });
    }

    _onPhaseChanged(newPhase) {
        if (newPhase === 'silver') {
            this.unbindAllSeeds();
        }
    }

    /**
     * Unbind all mature seeds, spawning ally entities.
     * @returns {object[]} Array of ally data objects spawned
     */
    unbindAllSeeds() {
        const spawned = [];
        const toUnbind = this.plantedSeeds.filter(s => s.mature && !s.unbound);

        for (const seed of toUnbind) {
            const ally = this._unbindSeed(seed);
            if (ally) spawned.push(ally);
        }

        if (spawned.length > 0) {
            const dsp = DSPSystem.getInstance();
            const dspBonus = spawned.length * 5;
            dsp?.recover(dspBonus, 'silver_unbinding');

            this.eventBus.emit('seed:unbindingComplete', {
                alliesSpawned: spawned,
                dspRecovered: dspBonus
            });
        }

        this.plantedSeeds = this.plantedSeeds.filter(s => !s.unbound);
        return spawned;
    }

    _unbindSeed(seed) {
        const seedType = this.seedTypes[seed.type];
        if (!seedType) return null;

        seed.unbound = true;

        const ally = {
            id: `ally_${seed.type}_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
            name: seedType.allyName,
            type: seed.type,
            fromSeed: seed.id,
            stats: { ...seedType.allyStats },
            spells: [],
            aiPattern: seed.type === 'healer' ? 'support' : (seed.type === 'guardian' ? 'defensive' : 'aggressive'),
            color: seedType.color
        };

        this.eventBus.emit('seed:unbound', { seed, ally });
        return ally;
    }

    getPlantedSeeds() {
        return this.plantedSeeds.filter(s => !s.unbound);
    }

    getMatureSeeds() {
        return this.plantedSeeds.filter(s => s.mature && !s.unbound);
    }

    getSeedTypes() {
        return Object.values(this.seedTypes);
    }

    serialize() {
        return {
            plantedSeeds: this.plantedSeeds.map(s => ({ ...s }))
        };
    }

    deserialize(data) {
        if (!data) return;
        this.plantedSeeds = (data.plantedSeeds || []).map(s => ({ ...s }));
    }

    reset() {
        this.plantedSeeds = [];
    }

    destroy() {
        this._unsubs.forEach(fn => fn?.());
        this._unsubs = [];
    }
}

export default SeedManager;
