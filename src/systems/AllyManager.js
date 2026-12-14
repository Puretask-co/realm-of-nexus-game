import { EventBus } from '../core/EventBus.js';

/**
 * AllyManager — Manages seed-spawned allies that join tactical combat.
 *
 * Allies are distinct from Companions (CompanionSystem). Companions are
 * story-driven characters with bond mechanics. Allies are spawned from
 * seeds via SeedManager and are expendable combat units.
 *
 * Max 10 allies in the party, up to 5 can join a single combat encounter.
 */
export class AllyManager {
    static instance = null;

    static getInstance() {
        if (!AllyManager.instance) new AllyManager();
        return AllyManager.instance;
    }

    constructor() {
        if (AllyManager.instance) return AllyManager.instance;
        this.eventBus = EventBus.getInstance();

        this.allies = [];
        this.maxAllies = 10;
        this.maxCombatAllies = 5;

        this._unsubs = [
            this.eventBus.on('seed:unbindingComplete', (data) => this._onUnbinding(data)),
        ];

        AllyManager.instance = this;
    }

    _onUnbinding({ alliesSpawned }) {
        for (const ally of alliesSpawned) {
            this.addAlly(ally);
        }
    }

    /**
     * Add an ally to the party.
     * @param {object} allyData - { id, name, type, stats, spells, aiPattern, color }
     * @returns {boolean}
     */
    addAlly(allyData) {
        if (this.allies.length >= this.maxAllies) {
            this.eventBus.emit('ally:partyFull', { rejected: allyData });
            return false;
        }

        const ally = {
            id: allyData.id,
            name: allyData.name,
            type: allyData.type || 'warrior',
            fromSeed: allyData.fromSeed || null,
            stats: { ...allyData.stats },
            currentHp: allyData.stats.hp,
            maxHp: allyData.stats.maxHp || allyData.stats.hp,
            spells: allyData.spells || [],
            aiPattern: allyData.aiPattern || 'aggressive',
            color: allyData.color || 0xaaaaaa,
            isAlive: true,
            combatsWon: 0
        };

        this.allies.push(ally);
        this.eventBus.emit('ally:added', { ally });
        return true;
    }

    removeAlly(allyId) {
        const idx = this.allies.findIndex(a => a.id === allyId);
        if (idx === -1) return false;
        const removed = this.allies.splice(idx, 1)[0];
        this.eventBus.emit('ally:removed', { ally: removed });
        return true;
    }

    getAlly(allyId) {
        return this.allies.find(a => a.id === allyId) || null;
    }

    getAllAllies() {
        return this.allies;
    }

    getAliveAllies() {
        return this.allies.filter(a => a.isAlive);
    }

    /**
     * Get allies ready for combat (alive, up to maxCombatAllies).
     * Returns data shaped for TacticalCombatSystem's ally config.
     */
    getCombatAllies() {
        return this.getAliveAllies()
            .slice(0, this.maxCombatAllies)
            .map(a => ({
                id: a.id,
                name: a.name,
                isAlly: true,
                isSeedAlly: true,
                stats: { ...a.stats, hp: a.currentHp, maxHp: a.maxHp },
                spells: a.spells,
                aiPattern: a.aiPattern,
                color: a.color,
                type: a.type
            }));
    }

    /**
     * Sync HP back from combat results.
     * @param {object[]} combatAllies - [{ id, hp, isAlive }]
     */
    syncFromCombat(combatAllies) {
        if (!combatAllies) return;
        for (const ca of combatAllies) {
            const ally = this.getAlly(ca.id);
            if (!ally) continue;
            ally.currentHp = Math.max(0, ca.hp ?? 0);
            ally.isAlive = ca.isAlive !== false && ally.currentHp > 0;
            if (ally.isAlive) ally.combatsWon++;
        }
        this.allies = this.allies.filter(a => a.isAlive);
        this.eventBus.emit('ally:syncedFromCombat');
    }

    healAlly(allyId, amount) {
        const ally = this.getAlly(allyId);
        if (!ally || !ally.isAlive) return 0;
        const prev = ally.currentHp;
        ally.currentHp = Math.min(ally.maxHp, ally.currentHp + amount);
        return ally.currentHp - prev;
    }

    healAllAllies(percent = 0.25) {
        let total = 0;
        for (const ally of this.getAliveAllies()) {
            const amount = Math.floor(ally.maxHp * percent);
            total += this.healAlly(ally.id, amount);
        }
        return total;
    }

    serialize() {
        return {
            allies: this.allies.map(a => ({
                id: a.id,
                name: a.name,
                type: a.type,
                fromSeed: a.fromSeed,
                stats: { ...a.stats },
                currentHp: a.currentHp,
                maxHp: a.maxHp,
                spells: a.spells,
                aiPattern: a.aiPattern,
                color: a.color,
                isAlive: a.isAlive,
                combatsWon: a.combatsWon
            }))
        };
    }

    deserialize(data) {
        if (!data?.allies) return;
        this.allies = data.allies.map(a => ({
            ...a,
            stats: { ...a.stats },
            isAlive: a.isAlive !== false
        }));
    }

    reset() {
        this.allies = [];
    }

    destroy() {
        this._unsubs.forEach(fn => fn?.());
        this._unsubs = [];
    }
}

export default AllyManager;
