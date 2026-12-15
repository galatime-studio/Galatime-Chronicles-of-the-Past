(function (root) {
    'use strict';

    var KEY = 'galatime.skill-forger.draft.v2';
    var ELEMENTS = [
        'aqua', 'caeli', 'chaos', 'corporis', 'florere', 'inanus', 'ignis', 'lapis', 'lux',
        'spatium', 'umbra', 'vetus', 'vis',
    ];

    /* Vocabulário do motor: polaridade de efeito, tipos de skill, ações
       proibíveis e atributos que um buff/debuff pode mexer. */    var POLARITIES = ['positive', 'negative', 'neutral'];
    var SKILL_KINDS = ['Attack', 'Heal', 'Buff', 'Debuff', 'Control', 'Utility'];
    var PREVENT_ACTIONS = ['attack', 'skill', 'weapon', 'defend', 'rest', 'inventory', 'switch_line'];

    /* Atributos que um buff/debuff pode mexer. */
    var STAT_NAMES = [
        'hp', 'mana', 'stamina', 'max_hp', 'max_mana', 'max_stamina',
        'physical_attack', 'magical_attack', 'attack',
        'physical_defense', 'magical_defense', 'defense',
        'speed', 'accuracy', 'evasion', 'crit_chance',
    ];

    /* Atributos que um debuff aleatório pode escolher. */
    var RANDOM_DEBUFF_STATS = [
        'physical_attack', 'magical_attack', 'physical_defense', 'magical_defense',
        'speed', 'accuracy', 'evasion', 'crit_chance',
    ];

    var STAT_LABELS = {
        hp: 'hp — vida máxima',
        mana: 'mana — mana máxima',
        stamina: 'stamina — stamina máxima',
        max_hp: 'max_hp — vida máxima',
        max_mana: 'max_mana — mana máxima',
        max_stamina: 'max_stamina — stamina máxima',
        physical_attack: 'physical_attack — ataque físico',
        magical_attack: 'magical_attack — ataque mágico',
        attack: 'attack — os dois canais de ataque',
        physical_defense: 'physical_defense — defesa física',
        magical_defense: 'magical_defense — defesa mágica',
        defense: 'defense — as duas defesas',
        speed: 'speed — agilidade (turnos por ronda)',
        accuracy: 'accuracy — precisão dos próprios ataques',
        evasion: 'evasion — esquiva do próprio corpo (dificulta ser atingido)',
        crit_chance: 'crit_chance — chance de crítico dos próprios ataques',
    };

    function clone(value) { return JSON.parse(JSON.stringify(value)); }
    function slug(value) {
        return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'skill';
    }
    function emptyProject() { return { skills: [], trees: {} }; }
    function elementLabel(elementId) { return elementId || ''; }

    function ensureTree(project, elementId) {
        // A árvore guarda apenas posições: nome, membros e arestas derivam-se
        // do catálogo de skills (element_id + learning_requirements).
        if (!project.trees[elementId]) project.trees[elementId] = { positions: {} };
        return project.trees[elementId];
    }

    function setPosition(project, skill, x, y) {
        ensureTree(project, skill.element_id).positions[skill.id] = {
            x: Math.max(24, Math.round(Number(x) || 0)),
            y: Math.max(24, Math.round(Number(y) || 0)),
        };
    }

    // Coordinates are a view of the dependency graph, never user-authored state.
    // A tidy spanning forest gives every skill its own horizontal lane while
    // centering each parent over the branch it owns. Extra prerequisites remain
    // visible as cross-links without duplicating their dependent node.
    function layout(project, elementId) {
        var tree = ensureTree(project, elementId);
        var skills = project.skills.filter(function (skill) { return skill.element_id === elementId; })
            .slice().sort(function (a, b) { return a.id.localeCompare(b.id); });
        var byId = new Map(skills.map(function (skill) { return [skill.id, skill]; }));
        var parents = new Map();
        var children = new Map(skills.map(function (skill) { return [skill.id, []]; }));
        skills.forEach(function (skill) {
            var sameTreeParents = Array.from(new Set(skill.learning_requirements?.required_attack_ids || []))
                .filter(function (id) { return byId.has(id) && id !== skill.id; });
            parents.set(skill.id, sameTreeParents);
            sameTreeParents.forEach(function (parentId) { children.get(parentId).push(skill.id); });
        });
        children.forEach(function (ids) { ids.sort(function (a, b) { return a.localeCompare(b); }); });

        var rankMemo = new Map();
        function rank(id, active) {
            if (rankMemo.has(id)) return rankMemo.get(id);
            if (active.has(id)) return 0; // Break malformed cycles for layout; validation still reports them.
            active.add(id);
            var result = 0;
            (parents.get(id) || []).forEach(function (parentId) {
                result = Math.max(result, rank(parentId, active) + 1);
            });
            active.delete(id);
            rankMemo.set(id, result);
            return result;
        }
        skills.forEach(function (skill) { rank(skill.id, new Set()); });

        var ownedChildren = new Map();
        var assigned = new Set();
        function claimBranch(id) {
            if (assigned.has(id)) return;
            assigned.add(id);
            var branch = (children.get(id) || []).filter(function (childId) { return !assigned.has(childId); });
            ownedChildren.set(id, branch);
            branch.forEach(claimBranch);
        }
        var roots = skills.filter(function (skill) { return parents.get(skill.id).length === 0; });
        roots.forEach(function (skill) { claimBranch(skill.id); });
        // A cyclic component has no root; anchor each still-unassigned component
        // deterministically so it also receives unique, non-overlapping slots.
        skills.forEach(function (skill) { claimBranch(skill.id); });

        var widths = new Map();
        function branchWidth(id) {
            if (widths.has(id)) return widths.get(id);
            var branch = ownedChildren.get(id) || [];
            var width = branch.length ? branch.reduce(function (sum, childId) { return sum + branchWidth(childId); }, 0) : 1;
            widths.set(id, width);
            return width;
        }
        var slots = new Map();
        function assignSlots(id, firstSlot) {
            var width = branchWidth(id);
            slots.set(id, firstSlot + (width - 1) / 2);
            var childSlot = firstSlot;
            (ownedChildren.get(id) || []).forEach(function (childId) {
                assignSlots(childId, childSlot);
                childSlot += branchWidth(childId);
            });
        }
        var nextSlot = 0;
        roots.concat(skills.filter(function (skill) { return !roots.includes(skill); })).forEach(function (skill) {
            if (slots.has(skill.id)) return;
            assignSlots(skill.id, nextSlot);
            nextSlot += branchWidth(skill.id);
        });

        var positions = new Map();
        var cardWidth = 205;
        var horizontalStep = 270;
        var verticalStep = 180;
        var leftInset = 72;
        var topInset = 58;
        skills.forEach(function (skill) {
            var x = leftInset + slots.get(skill.id) * horizontalStep;
            var y = topInset + rankMemo.get(skill.id) * verticalStep;
            var point = { x: Math.round(x), y: Math.round(y) };
            positions.set(skill.id, point);
            tree.positions[skill.id] = point;
        });
        // Drop coordinates for removed/moved skills from this tree.
        Object.keys(tree.positions).forEach(function (id) { if (!byId.has(id)) delete tree.positions[id]; });
        return {
            positions: positions,
            width: Math.max(360, nextSlot * horizontalStep + leftInset * 2),
            height: Math.max(480, topInset * 2 + (Math.max(0, ...Array.from(rankMemo.values())) + 1) * verticalStep),
        };
    }

    function position(project, skill) {
        return layout(project, skill.element_id).positions.get(skill.id) || { x: 72, y: 58 };
    }

    function ensurePositions(project) {
        var elements = new Set(project.skills.map(function (skill) { return skill.element_id; }));
        elements.forEach(function (elementId) { layout(project, elementId); });
    }

    /* Nome por omissão de cada padrão de efeito. */
    var PATTERN_STATUS_NAMES = {
        regen: 'Regeneração',
        regen_turn: 'Regeneração contínua',
        regen_max: 'Regeneração %',
        regen_max_once: 'Fonte de recurso',
        random_regen: 'Água clara',
        heal_max: 'Réstia',
        spend_trigger: 'Sobriedade',
        modulate: 'Wet',
        shield_effect: 'Escudo',
        charges: 'Carga de gelo',
        upgrade_status: 'Reforço',
        trip: 'Armadilha',
        cleanse_turn: 'Chuva',
        buff: 'Aumento de atributos',
        debuff: 'Redução de atributos',
        damage: 'Dano contínuo',
        drain: 'Drenagem',
        transfer: 'Transferência',
        cleanse: 'Purificação',
        dispel: 'Dissipação',
        deferred: 'Golpe atrasado',
        echo: 'Repetição',
        move: 'Deslocação',
        upkeep: 'Manutenção',
        rewind: 'Retroceder tempo',
        // Vento (caeli): atraso de turno e reação a golpes falhados.
        stall: 'Atraso',
        react_move: 'Véu',
        // Céu (caeli): clima, mira de projéteis e véu anti-atiradores.
        weather: 'Clima',
        sight: 'Mira firme',
        mark: 'Marca cruzada',
        veil: 'Véu antiaéreo',
        reroll: 'Segunda chance',
        // Chaos: marcas, condutores e roubo de gasto.
        detonate: 'Marca explosiva',
        chain_detonation: 'Marca em cadeia',
        conductor: 'Condutor',
        interrupt: 'Interrupção',
        reflect: 'Reflexo fixo',
        spend_steal: 'Roubo de recurso',
        // Corporis: esquiva/riposta, cobertura e economia de stamina.
        evade_next: 'Esquiva e riposta',
        damage_redirect: 'Cobertura',
        cost_multiplier: 'Desconto de custo',
        end_cost: 'Custo final',
        on_death_blast: 'Último golpe',
        // Ignis: stacks, muros, dano elemental e ignição.
        stack_dot: 'Queimadura em stacks',
        burst_stacks: 'Sobreaquecimento',
        fire_wall: 'Muro de fogo',
        element_damage: 'Dano elemental',
        projectile_element: 'Projétil elemental',
        ignite_attacker: 'Atacante em chamas',
        cleanse_dot: 'Limpeza de DoT',
        regen_bonus: 'Bónus de regeneração',
        regen_lowest: 'Sap do recurso baixo',
        refund_spent: 'Devolução de gasto',
        cleanse_on_heal: 'Limpeza ao curar',
        damage_reduction: 'Redução de dano',
        drain_max: 'Dreno do máximo',
        drain_turn: 'Dreno por turno',
        movement_immune: 'Raiz imóvel',
        stat_multipliers: 'Multiplicadores',
        status_resist: 'Pele de lama',
        effect_magnitude: 'Erosão',
        intercept: 'Boneco de barro',
        barrier: 'Muro de pedra',
        taunt: 'Postura de desafiante',
        untargetable_ranges: 'Enterrado',
        shatter: 'Cristal estilhaçado',
        fossilize: 'Fóssil',
        on_expiry: 'Desmoronamento',
        // Spatium: tempo e espaço.
        shift_effects: 'Ritmo temporal',
        fatigue_delay: 'Fadiga atrasada',
        suspend: 'Suspensão',
        anchor: 'Âncora',
        echo_mark: 'Eco',
        impulse: 'Impulso',
        gravity_zone: 'Zona de gravidade',
        rift_mark: 'Marca de fenda',
        // Vetus: runas, cânticos e juramentos.
        rescue_rune: 'Runa de resgate',
        rune_store: 'Runa de memória',
        rune_return: 'Runa de retorno',
        chant: 'Cântico',
        fate_link: 'Elo do destino',
    };

    function patternStatusName(pattern) { return PATTERN_STATUS_NAMES[pattern] || 'Efeito'; }

    function makeEffect(skillId, pattern, applyTo, index, properties) {
        var effect = Object.assign({
            effect_id: skillId + '_effect_' + (index + 1),
            status_effect: patternStatusName(pattern),
            apply_to: applyTo,
            turns: 3,
        }, properties || {});
        return effect;
    }

    var TEMPLATES = [
        {
            id: 'physical_strike', title: 'Ataque físico', category: 'Ataques', description: 'Dano físico a um inimigo.',
            build: function () { return { targeting: 'any_one', damage: { kind: 'physical', power: { kind: 'fixed', value: 24 } }, accuracy: 95, hit_count: 1 }; },
        },
        {
            id: 'magic_bolt', title: 'Ataque mágico', category: 'Ataques', description: 'Projétil mágico de alvo único.',
            build: function () { return { targeting: 'any_one', damage: { kind: 'magical', power: { kind: 'fixed', value: 32 } }, accuracy: 100, hit_count: 1, costs: { mana: 8, stamina: 0, cooldown: 0 } }; },
        },
        {
            id: 'multi_strike', title: 'Rajada de golpes', category: 'Ataques', description: 'Vários golpes físicos ao mesmo alvo.',
            build: function () { return { targeting: 'any_one', damage: { kind: 'physical', power: { kind: 'fixed', value: 13 } }, accuracy: 88, hit_count: 4, costs: { mana: 0, stamina: 7, cooldown: 0 } }; },
        },
        {
            id: 'attack_rain', title: 'Chuva de ataques', category: 'Ataques', description: 'Golpes mágicos repetidos contra todos os inimigos.',
            build: function () { return { targeting: 'enemies_all', damage: { kind: 'magical', power: { kind: 'fixed', value: 16 } }, accuracy: 90, hit_count: 3, costs: { mana: 18, stamina: 0, cooldown: 1 } }; },
        },
        {
            id: 'self_buff', title: 'Buff próprio', category: 'Buffs', description: 'Aumenta atributos do atacante.',
            build: function (skillId) { return { targeting: 'self', effects: [makeEffect(skillId, 'buff', 'self', 0, { buff: { physical_attack: 10, speed: 5 } })] }; },
        },
        {
            id: 'team_buff', title: 'Buff de equipa', category: 'Buffs', description: 'Melhora a defesa de toda a equipa aliada.',
            build: function (skillId) { return { targeting: 'allies_all', effects: [makeEffect(skillId, 'buff', 'allies_all', 0, { buff: { physical_defense: 12, magical_defense: 12 } })], costs: { mana: 14, stamina: 0, cooldown: 0 } }; },
        },
        {
            id: 'target_debuff', title: 'Debuff individual', category: 'Debuffs', description: 'Reduz um atributo de um inimigo.',
            build: function (skillId) { return { targeting: 'any_one', effects: [makeEffect(skillId, 'debuff', 'target', 0, { debuff: { magical_defense: 12 }, effect_hit_chance: 0.85 })], costs: { mana: 7, stamina: 0, cooldown: 0 } }; },
        },
        {
            id: 'area_debuff', title: 'Debuff em área', category: 'Debuffs', description: 'Reduz a velocidade de todos os inimigos.',
            build: function (skillId) { return { targeting: 'enemies_all', effects: [makeEffect(skillId, 'debuff', 'enemies_all', 0, { debuff: { speed: 8 }, effect_hit_chance: 0.8 })], costs: { mana: 16, stamina: 0, cooldown: 1 } }; },
        },
        {
            id: 'self_regen', title: 'Regeneração própria', category: 'Recuperação', description: 'Recupera vida do atacante.',
            build: function (skillId) { return { targeting: 'self', effects: [makeEffect(skillId, 'regen', 'self', 0, { resource_regen: { hp: 24 } })], costs: { mana: 6, stamina: 0, cooldown: 0 } }; },
        },
        {
            id: 'ally_heal', title: 'Curar um aliado', category: 'Recuperação', description: 'Recupera vida de um aliado escolhido.',
            build: function (skillId) { return { targeting: 'any_one', effects: [makeEffect(skillId, 'regen', 'target', 0, { resource_regen: { hp: 30 } })], costs: { mana: 9, stamina: 0, cooldown: 0 } }; },
        },
        {
            id: 'team_heal', title: 'Curar toda a equipa', category: 'Recuperação', description: 'Recupera vida de todos os aliados.',
            build: function (skillId) { return { targeting: 'allies_all', effects: [makeEffect(skillId, 'regen', 'allies_all', 0, { resource_regen: { hp: 16 } })], costs: { mana: 22, stamina: 0, cooldown: 1 } }; },
        },
        {
            id: 'mana_restore', title: 'Recuperar mana', category: 'Recuperação', description: 'O atacante recupera mana.',
            build: function (skillId) { return { targeting: 'self', effects: [makeEffect(skillId, 'regen', 'self', 0, { resource_regen: { mana: 18 } })], costs: { mana: 0, stamina: 0, cooldown: 1 } }; },
        },
        {
            id: 'mana_transfer', title: 'Transferir mana', category: 'Mana (vis)', description: 'Gasta mana própria e entrega-a a um aliado.',
            build: function (skillId) { return { targeting: 'any_one', effects: [makeEffect(skillId, 'transfer', 'target', 0, { resource_transfer: { resource: 'mana', amount: 10 } })], costs: { mana: 4, stamina: 0, cooldown: 0 } }; },
        },
        {
            id: 'damage_sequence', title: 'Dano por turno', category: 'Efeitos contínuos', description: 'Aplica dano ao longo de vários turnos.',
            build: function (skillId) { return { targeting: 'any_one', effects: [makeEffect(skillId, 'damage', 'target', 0, { damage_per_turn: 6, turns: 3, effect_hit_chance: 0.9 })], costs: { mana: 10, stamina: 0, cooldown: 0 } }; },
        },
        {
            id: 'life_drain', title: 'Drenar vida', category: 'Efeitos contínuos', description: 'Fere um inimigo e recupera vida do atacante.',
            build: function (skillId) { return { targeting: 'any_one', damage: { kind: 'magical', power: { kind: 'fixed', value: 20 } }, accuracy: 90, hit_count: 1, effects: [makeEffect(skillId, 'regen', 'self', 0, { resource_regen: { hp: 12 } })], costs: { mana: 12, stamina: 0, cooldown: 0 } }; },
        },
        {
            id: 'solar_beam', title: 'Raio solar', category: 'Traços', description: 'Dano magical que só existe à luz do sol e fere Umbra ainda mais.',
            build: function () { return { targeting: 'any_one', damage: { kind: 'magical', power: { kind: 'fixed', value: 18 } }, accuracy: 100, hit_count: 1, solar: true, bonus_vs_elements: { umbra: 1.5 }, costs: { mana: 8, stamina: 0, cooldown: 0 } }; },
        },
        {
            id: 'blind', title: 'Cegar', category: 'Controle', description: 'Reduz a precisão dos ataques do inimigo.',
            build: function (skillId) { return { targeting: 'any_one', effects: [makeEffect(skillId, 'debuff', 'target', 0, { debuff: { accuracy: 20 }, effect_hit_chance: 0.9 })], costs: { mana: 6, stamina: 0, cooldown: 1 } }; },
        },
        {
            id: 'purify', title: 'Purificar', category: 'Controle', description: 'Remove estados negativos de um aliado.',
            build: function (skillId) { return { targeting: 'any_one', effects: [makeEffect(skillId, 'cleanse', 'target', 0, { cleanse: 2 })], costs: { mana: 10, stamina: 0, cooldown: 1 } }; },
        },
        {
            id: 'dispel', title: 'Dissipar', category: 'Controle', description: 'Remove um estado positivo do inimigo.',
            build: function (skillId) { return { targeting: 'any_one', effects: [makeEffect(skillId, 'dispel', 'target', 0, { dispel: 1 })], costs: { mana: 10, stamina: 0, cooldown: 1 } }; },
        },
        {
            id: 'mending_light', title: 'Luz reparadora', category: 'Recuperação', description: 'Regenera vida ao longo de vários turnos.',
            build: function (skillId) { return { targeting: 'any_one', effects: [makeEffect(skillId, 'regen_turn', 'target', 0, { regen_per_turn: { hp: 10 }, turns: 4 })], costs: { mana: 12, stamina: 0, cooldown: 2 } }; },
        },
        {
            id: 'night_ambush', title: 'Emboscada noturna', category: 'Golpes críticos', description: 'Golpe noturno com chance de crítico.',
            build: function () { return { targeting: 'any_one', damage: { kind: 'physical', power: { kind: 'fixed', value: 22 } }, accuracy: 90, hit_count: 1, lunar: true, crit_chance: 30, costs: { mana: 0, stamina: 8, cooldown: 1 } }; },
        },
        {
            id: 'veil', title: 'Manto de sombras', category: 'Esquiva', description: 'Aumenta a esquiva de quem o recebe.',
            build: function (skillId) { return { targeting: 'self', effects: [makeEffect(skillId, 'buff', 'self', 0, { buff: { evasion: 15 } })], costs: { mana: 8, stamina: 0, cooldown: 1 } }; },
        },
        {
            id: 'time_lock', title: 'Fecho do tempo', category: 'Controlo', description: 'Impede o alvo de usar skills e de ser escolhido.',
            build: function (skillId) { return { targeting: 'any_one', effects: [makeEffect(skillId, 'debuff', 'target', 0, { prevent_skills: true, untargetable: true, turns: 1 })], costs: { mana: 14, stamina: 0, cooldown: 2 } }; },
        },
        {
            id: 'blink', title: 'Arranque', category: 'Posição', description: 'Move o alvo para a outra linha.',
            build: function (skillId) { return { targeting: 'any_one', effects: [makeEffect(skillId, 'move', 'target', 0, { move: { who: 'target', to_line: 'other' } })], costs: { mana: 10, stamina: 0, cooldown: 1 } }; },
        },
        {
            id: 'oath', title: 'Juramento de sangue', category: 'Preço em vida', description: 'Custa vida agora e paga o resto no turno seguinte.',
            build: function (skillId) { return { targeting: 'any_one', damage: { kind: 'physical', power: { kind: 'fixed', value: 26 } }, accuracy: 100, hit_count: 1, effects: [makeEffect(skillId, 'debuff', 'target', 0, { deferred_cost: { hp: 12 } })], costs: { mana: 0, stamina: 0, hp: 10, cooldown: 1 } }; },
        },
        // Vento (caeli): tempo, posição livre e reação a golpes falhados.
        {
            id: 'stall_gust', title: 'Atolamento', category: 'Vento (caeli)', description: 'Atrasa o próximo turno de um inimigo que ainda não agiu.',
            build: function (skillId) { return { targeting: 'any_one', effects: [makeEffect(skillId, 'stall', 'target', 0, { turn_postpone: { slots: 1, condition: { requires_pending: true } } })], costs: { mana: 5, stamina: 0, cooldown: 1 } }; },
        },
        {
            id: 'free_lane', title: 'Travessia', category: 'Vento (caeli)', description: 'O portador troca de linha sem gastar o turno.',
            build: function (skillId) { return { targeting: 'any_one', effects: [makeEffect(skillId, 'buff', 'target', 0, { buff: { speed: 6 }, lane_change_free: true, turns: 2 })], costs: { mana: 9, stamina: 0, cooldown: 1 } }; },
        },
        {
            id: 'miss_veil', title: 'Véu reativo', category: 'Vento (caeli)', description: 'Quando um ataque falha o portador, ele escapa para a outra linha.',
            build: function (skillId) { return { targeting: 'any_one', effects: [makeEffect(skillId, 'react_move', 'target', 0, { buff: { evasion: 10 }, on_miss_move: { who: 'self', to_line: 'other', break_after: true }, turns: 2 })], costs: { mana: 10, stamina: 0, cooldown: 1 } }; },
        },
        // Céu (caeli): clima, mira de projéteis e véu anti-atiradores.
        {
            id: 'rain_field', title: 'Chuva', category: 'Céu (caeli)', description: 'Instala a chuva sobre o campo por 3 rodadas: Aqua mais forte, Ignis mais fraco.',
            build: function (skillId) { return { targeting: 'self', effects: [makeEffect(skillId, 'weather', 'self', 0, { weather: { rounds: 3, element_effect_multipliers: { aqua: 1.1, ignis: 0.9 } } })], costs: { mana: 14, stamina: 0, cooldown: 1 } }; },
        },
        {
            id: 'shooting_sight', title: 'Mira da linha do céu', category: 'Céu (caeli)', description: 'Arremessos e ataques de longo alcance do portador ganham precisão.',
            build: function (skillId) { return { targeting: 'any_one', effects: [makeEffect(skillId, 'sight', 'target', 0, { projectile_accuracy: { amount: 12 }, turns: 3 })], costs: { mana: 8, stamina: 0, cooldown: 0 } }; },
        },
        {
            id: 'sky_veil', title: 'Véu anti-atiradores', category: 'Céu (caeli)', description: 'Ataques à distância findam o portador mais difícil de acertar até este agir.',
            build: function (skillId) { return { targeting: 'any_one', effects: [makeEffect(skillId, 'veil', 'target', 0, { ranged_evasion: 15, turns: 2, expires: 'turn_end' })], costs: { mana: 10, stamina: 0, cooldown: 1 } }; },
        },
    ];

    function makeSkill(project, name, elementId, requirements, template) {
        var baseId = slug(name);
        var id = baseId;
        var suffix = 2;
        while (project.skills.some(function (skill) { return skill.id === id; })) id = baseId + '_' + suffix++;
        var skill = {
            id: id,
            name: name || 'Nova skill',
            description: template?.description || '',
            element_id: elementId || 'aqua',
            learning_cost: { experience_points: 1 },
            learning_requirements: { required_attack_ids: (requirements || []).slice() },
            targeting: 'any_one',
            costs: { mana: 0, stamina: 0, cooldown: 0 },
            effects: [],
        };
        if (template) Object.assign(skill, template.build(id));
        return skill;
    }

    /* Alvo em linguagem natural, para a descrição automática. */
    var TARGET_PHRASES = {
        any_one: 'a qualquer personagem', enemies_all: 'a todos os inimigos',
        allies_all: 'a todos os aliados',
        self: 'a si próprio', both_teams: 'a ambas as equipas',
    };

    var RESOURCE_NAMES = { hp: 'vida', mana: 'mana', stamina: 'stamina' };

    /** Lê o poder autorado (número, `{ value }` ou `{ min, max }`). */
    function readPowerValue(spec) {
        if (typeof spec === 'number' && Number.isFinite(spec)) return spec;
        if (!spec || typeof spec !== 'object') return 0;
        if (Number.isFinite(Number(spec.value))) return Number(spec.value);
        if (Number.isFinite(Number(spec.min)) && Number.isFinite(Number(spec.max))) {
            return (Number(spec.min) + Number(spec.max)) / 2;
        }
        if (Number.isFinite(Number(spec.multiplier))) return Number(spec.multiplier);
        return 0;
    }

    /**
     * Escreve a descrição da skill a partir do que foi escolhido.
     *
     * Serve de ponto de partida: o autor escreve por cima do que o Forger
     * sugere, mas nunca parte de uma caixa vazia.
     */
    function describeSkill(skill) {
        var sentences = [];
        var target = TARGET_PHRASES[skill.targeting] || 'ao alvo';
        var damage = skill.damage;
        if (damage) {
            var kind = damage.kind === 'physical' ? 'físico' : 'mágico';
            var power = Math.round(readPowerValue(damage.power));
            var hits = Math.max(1, Number(skill.hit_count) || 1);
            var accuracy = skill.accuracy === undefined ? 100 : Math.round(Number(skill.accuracy));
            var headline = 'Inflige ' + power + ' de dano ' + kind + ' ' + target;
            var details = [];
            if (hits > 1) details.push(hits + ' golpes');
            if (accuracy !== 100) details.push(accuracy + '% de precisão');
            sentences.push(headline + (details.length ? ' (' + details.join(', ') + ')' : '') + '.');
        }
        if (skill.power_scaling && typeof skill.power_scaling === 'object') {
            sentences.push('Cada golpe soma ' + skill.power_scaling.per_point
                + ' de poder por ponto de ' + (STAT_LABELS[skill.power_scaling.stat]
                    ? String(skill.power_scaling.stat) : skill.power_scaling.stat) + '.');
        }
        if (skill.solar) sentences.push('Dano solar: ×1.5 de dia, ×0.5 de noite.');
        if (skill.lunar) sentences.push('Dano noturno: ×1.5 de noite, ×0.5 de dia.');
        if (skill.only_during_day) sentences.push('Só funciona de dia.');
        if (skill.only_during_night) sentences.push('Só funciona de noite.');
        if (skill.crit_chance) sentences.push(skill.crit_chance + '% de chance de crítico (×1.75).');
        if (skill.crit_multiplier && skill.crit_multiplier > 0) {
            sentences.push('Críticos valem ×' + skill.crit_multiplier + ' de dano.');
        }
        if (skill.ignore_accuracy) sentences.push('Acerta sempre, sem tirada de precisão.');
        if (skill.defense_pierce) sentences.push('Ignora ' + Math.round(skill.defense_pierce * 100) + '% da defesa do alvo.');
        if (skill.ignore_element_immunity) sentences.push('Ignora a imunidade elemental: contra um alvo imune ao elemento, o golpe cai em ×1.');
        if (skill.guaranteed_crit_vs_status) sentences.push('Crítico garantido contra “' + skill.guaranteed_crit_vs_status + '”.');
        if (skill.bonus_vs_hp_below && typeof skill.bonus_vs_hp_below === 'object') {
            sentences.push('×' + skill.bonus_vs_hp_below.multiplier + ' contra alvos abaixo de '
                + Math.round(skill.bonus_vs_hp_below.threshold * 100) + '% de vida.');
        }
        if (skill.flee_below_hp !== undefined && skill.flee_below_hp !== null) {
            sentences.push('O alvo foge em pânico abaixo de ' + Math.round(skill.flee_below_hp * 100) + '% de vida.');
        }
        if (skill.costs?.hp) sentences.push('Custa ' + skill.costs.hp + ' de vida a quem a usa.');
        if (skill.bonus_vs_elements && typeof skill.bonus_vs_elements === 'object') {
            Object.keys(skill.bonus_vs_elements).forEach(function (elementId) {
                sentences.push('Fere ' + elementId + ' com ×' + skill.bonus_vs_elements[elementId] + '.');
            });
        }
        (skill.effects || []).forEach(function (effect) {
            sentences.push(describeEffect(effect, target));
        });
        if (!sentences.length) sentences.push('Uma skill do elemento ' + (skill.element_id || 'sem elemento') + '.');
        return sentences.join(' ');
    }

    /** Uma frase por efeito. */
    function describeEffect(effect, target) {
        var where = effect.apply_to === 'self' ? 'a si próprio'
            : effect.apply_to === 'allies_all' ? 'a todos os aliados'
                : effect.apply_to === 'enemies_all' ? 'a todos os inimigos'
                    : effect.apply_to === 'both_teams' ? 'a ambas as equipas' : target;
        var turns = effect.turns ? ' durante ' + effect.turns + ' turnos' : '';
        var fragments = [];
        if (effect.cleanse_all) fragments.push('Remove todos os estados negativos ' + where + '.');
        else if (effect.cleanse) fragments.push('Remove até ' + effect.cleanse + ' estado(s) negativo(s) ' + where + '.');
        if (effect.dispel_all) fragments.push('Remove todos os estados positivos ' + where + '.');
        else if (effect.dispel) fragments.push('Remove ' + effect.dispel + ' estado(s) positivo(s) ' + where + '.');
        if (effect.dispel_status) fragments.push('Remove o estado “' + effect.dispel_status + '” ' + where + '.');
        if (effect.resource_regen && typeof effect.resource_regen === 'object') {
            Object.keys(effect.resource_regen).forEach(function (resource) {
                fragments.push('Recupera ' + effect.resource_regen[resource] + ' de ' + (RESOURCE_NAMES[resource] || resource) + ' ' + where + '.');
            });
        }
        if (effect.resource_transfer && typeof effect.resource_transfer === 'object') {
            fragments.push('Gasta ' + effect.resource_transfer.amount + ' de ' + (RESOURCE_NAMES[effect.resource_transfer.resource] || effect.resource_transfer.resource) + ' própria e entrega-a ' + where + '.');
        }
        if (effect.regen_per_turn && typeof effect.regen_per_turn === 'object') {
            Object.keys(effect.regen_per_turn).forEach(function (resource) {
                fragments.push('Regenera ' + effect.regen_per_turn[resource] + ' de ' + (RESOURCE_NAMES[resource] || resource) + ' por turno' + turns + ' ' + where + '.');
            });
        }
        if (effect.heal) fragments.push('Cura ' + effect.heal + ' de vida ' + where + '.');
        if (effect.damage_per_turn) fragments.push('Inflige ' + effect.damage_per_turn + ' de dano por turno' + turns + ' ' + where + '.');
        if (effect.damage) fragments.push('Inflige ' + effect.damage + ' de dano ' + where + '.');
        ['buff', 'debuff'].forEach(function (key) {
            var stats = effect[key];
            if (!stats || typeof stats !== 'object') return;
            Object.keys(stats).forEach(function (statName) {
                var amount = Number(stats[statName]);
                var verb = key === 'buff' ? 'Aumenta' : 'Reduz';
                fragments.push(verb + ' ' + statName + ' em ' + Math.abs(amount) + turns + ' ' + where + '.');
            });
        });
        if (effect.status_immunities && effect.status_immunities.length) {
            fragments.push('Concede imunidade a: ' + effect.status_immunities.join(', ') + '.');
        }
        if (effect.prevent_actions && effect.prevent_actions.length) {
            fragments.push('Impede ' + effect.prevent_actions.join(', ') + ' ' + where + '.');
        }
        if (effect.prevent_skills) fragments.push('O alvo não pode usar skills.');
        if (effect.untargetable) fragments.push('O alvo não pode ser escolhido.');
        if (effect.heal_block) fragments.push('O alvo não pode ser curado por outros.');
        if (effect.counter) fragments.push('Reflete o próximo golpe recebido.');
        if (effect.turn_offset !== undefined && effect.turn_offset !== null) {
            fragments.push(effect.turn_offset >= 0
                ? 'Adianta ' + effect.turn_offset + ' turno(s) na ordem.'
                : 'Atrasa ' + Math.abs(effect.turn_offset) + ' turno(s) na ordem.');
        }
        if (effect.cooldown_tick) fragments.push('Reduz ' + effect.cooldown_tick + ' turno(s) de cooldown.');
        if (effect.deferred_damage && typeof effect.deferred_damage === 'object') {
            fragments.push('Golpe de ' + effect.deferred_damage.amount + ' que cai daqui a ' + effect.deferred_damage.after_turns + ' turno(s).');
        }
        if (effect.echo && typeof effect.echo === 'object') {
            fragments.push('Repete a última ação de quem a usa (×' + effect.echo.multiplier + ').');
        }
        if (effect.move && typeof effect.move === 'object') {
            fragments.push('Move ' + (effect.move.who === 'self' ? 'quem a usa' : 'o alvo')
                + ' para a linha ' + (effect.move.to_line === 'front' ? 'frente' : effect.move.to_line === 'rear' ? 'trás' : 'oposta')
                + (effect.move.swap_with_caster ? ', trocando de posição' : '') + '.');
        }
        if (effect.deferred_cost && typeof effect.deferred_cost === 'object' && effect.deferred_cost.hp) {
            fragments.push('Custa ' + effect.deferred_cost.hp + ' de vida no turno seguinte.');
        }
        if (effect.self_upkeep && typeof effect.self_upkeep === 'object') {
            Object.keys(effect.self_upkeep).forEach(function (resource) {
                fragments.push('Paga ' + effect.self_upkeep[resource] + ' de ' + (RESOURCE_NAMES[resource] || resource) + ' por turno.');
            });
        }
        if (effect.self_damage_per_target) {
            fragments.push('Perde ' + effect.self_damage_per_target + ' de vida por alvo alcançado.');
        }
        if (effect.drain_to === 'caster') {
            fragments.push('O recurso drenado vai para quem usa a skill.');
        }
        if (effect.rewind && typeof effect.rewind === 'object') {
            var rewindTurns = effect.rewind.turns;
            var rewindScope = rewindTurns === undefined || rewindTurns === null
                ? 'até ao início da luta'
                : 'nos últimos ' + rewindTurns + ' turno(s)';
            var rewindResources = Array.isArray(effect.rewind.resources) && effect.rewind.resources.length
                ? effect.rewind.resources.join(', ')
                : 'todos os recursos';
            fragments.push('Retrocede ' + where + ' ' + rewindScope + ': recupera ' + rewindResources + '.');
            if (effect.rewind.cleanse !== false) {
                fragments.push('Remove os estados que apareceram nesses turnos.');
            }
        }
        if (effect.drain_percent_of_damage !== undefined && effect.drain_percent_of_damage !== null) {
            fragments.push('Drena ' + Math.round(Number(effect.drain_percent_of_damage) * 100) + '% do dano causado para quem a usa.');
        }
        if (effect.confuse) {
            var confusionChance = effect.confusion_chance === undefined || effect.confusion_chance === null
                ? 0.5 : Number(effect.confusion_chance);
            fragments.push('Com chance de ' + Math.round(confusionChance * 100) + '%, a ação do alvo volta-se contra aliados.');
        }
        if (effect.set_phase) {
            var phaseRounds = effect.phase_rounds === undefined || effect.phase_rounds === null
                ? 5 : Number(effect.phase_rounds);
            fragments.push('Força a fase ' + (effect.set_phase === 'night' ? 'noite' : 'dia') + ' por ' + phaseRounds + ' ronda(s).');
        }
        if (effect.removable_by_lux) fragments.push('O estado é levantado por qualquer ataque de Lux.');
        if (effect.random_debuff && typeof effect.random_debuff === 'object') {
            var randomCount = Number(effect.random_debuff.count) || 1;
            var randomAmount = effect.random_debuff.amount;
            fragments.push('Reduz ' + randomCount + ' atributo(s) aleatório(s) em ' + randomAmount + ' por ' + (effect.turns || 1) + ' turno(s).');
        }
        if (effect.random_buff && typeof effect.random_buff === 'object') {
            var buffCount = Number(effect.random_buff.count) || 1;
            var buffAmount = effect.random_buff.amount;
            fragments.push('Levanta ' + buffCount + ' atributo(s) aleatório(s) em ' + buffAmount + ' por ' + (effect.turns || 1) + ' turno(s) ' + where + '.');
        }
        if (effect.heal_on_kill !== undefined && effect.heal_on_kill !== null) {
            var killHeal = 'Cura ' + effect.heal_on_kill;
            if (effect.heal_on_kill_percent !== undefined && effect.heal_on_kill_percent !== null) {
                killHeal += ' (e ' + Math.round(Number(effect.heal_on_kill_percent) * 100) + '% da vida máxima)';
            }
            fragments.push(killHeal + ' ao portador por cada morte no campo.');
        } else if (effect.heal_on_kill_percent !== undefined && effect.heal_on_kill_percent !== null) {
            fragments.push('Cura ' + Math.round(Number(effect.heal_on_kill_percent) * 100) + '% da vida máxima ao portador por cada morte no campo.');
        }
        if (effect.random_targets && typeof effect.random_targets === 'object') {
            var targetMin = Number(effect.random_targets.min) || 1;
            var targetMax = effect.random_targets.max === undefined || effect.random_targets.max === null
                ? null : Number(effect.random_targets.max);
            fragments.push(targetMax === null
                ? 'Atinge até ' + targetMin + ' unidade(s) escolhida(s) ao acaso.'
                : 'Atinge entre ' + targetMin + ' e ' + targetMax + ' unidades escolhidas ao acaso.');
        }
        if (effect.locks_target) fragments.push('O utilizador não pode trocar de alvo durante o efeito.');
        if (effect.invert_buffs) fragments.push('Inverte os buffs ativos do alvo (passam a debuffs).');
        if (Array.isArray(effect.damage_immunities) && effect.damage_immunities.length) {
            var channels = effect.damage_immunities.map(function (channel) {
                return channel === 'physical' ? 'físico' : channel === 'magical' ? 'mágico' : channel;
            });
            fragments.push('O portador está imune a dano ' + channels.join(' e ') + '.');
        }
        // Mecânicas de água e gelo.
        if (Array.isArray(effect.expire_on_elements) && effect.expire_on_elements.length) {
            fragments.push('O estado termina quando um ataque de ' + effect.expire_on_elements.join(' ou ') + ' acerta o portador.');
        }
        if (effect.element_modulation && typeof effect.element_modulation === 'object') {
            var modulationParts = Object.keys(effect.element_modulation).map(function (element) {
                return element + ' ×' + effect.element_modulation[element];
            });
            fragments.push('Efeitos de ' + modulationParts.join(', ') + ' valem ' + where + '.');
        }
        if (effect.element_score_shift && typeof effect.element_score_shift === 'object') {
            var shiftParts = Object.keys(effect.element_score_shift).map(function (element) {
                var shift = Number(effect.element_score_shift[element]);
                return element + ' ' + (shift > 0 ? '+' : '') + shift;
            });
            fragments.push('Eficácia elemental ' + shiftParts.join(', ') + ' ponto(s) ' + where + '.');
        }
        if (effect.shield && typeof effect.shield === 'object') {
            var shieldText = 'Absorve dano com um escudo de ' + effect.shield.percent_of_max_hp + '% da vida máxima';
            if (effect.shield.hit_chance !== undefined && effect.shield.hit_chance < 1) {
                shieldText += ' (golpes com ' + Math.round(Number(effect.shield.hit_chance) * 100) + '% de chance de acertar o escudo)';
            }
            if (effect.shield.max_hits) shieldText += ', até ' + effect.shield.max_hits + ' golpe(s)';
            fragments.push(shieldText + '.');
        }
        if (effect.cleanse_per_turn && typeof effect.cleanse_per_turn === 'object') {
            var polarityText = effect.cleanse_per_turn.polarity === 'any' ? 'qualquer estado'
                : effect.cleanse_per_turn.polarity === 'positive' ? 'estados positivos' : 'estados negativos';
            fragments.push('Remove ' + effect.cleanse_per_turn.count + ' ' + polarityText + ' por turno' + turns + ' ' + where + '.');
        }
        if (effect.regen_per_turn_percent && typeof effect.regen_per_turn_percent === 'object') {
            Object.keys(effect.regen_per_turn_percent).forEach(function (resource) {
                fragments.push('Regenera ' + effect.regen_per_turn_percent[resource] + '% do ' + (RESOURCE_NAMES[resource] || resource) + ' máximo por turno' + turns + ' ' + where + '.');
            });
        }
        if (effect.heal_percent_of_max) fragments.push('Cura ' + effect.heal_percent_of_max + '% da vida máxima ' + where + '.');
        if (effect.resource_regen_percent_of_max && typeof effect.resource_regen_percent_of_max === 'object') {
            Object.keys(effect.resource_regen_percent_of_max).forEach(function (resource) {
                fragments.push('Restaura ' + effect.resource_regen_percent_of_max[resource] + '% do ' + (RESOURCE_NAMES[resource] || resource) + ' máximo ' + where + '.');
            });
        }
        if (effect.random_resource_regen && typeof effect.random_resource_regen === 'object') {
            fragments.push('Restaura ' + effect.random_resource_regen.percent + '% do máximo de um recurso ao acaso ' + where + '.');
        }
        if (effect.random_resource_regen_per_turn && typeof effect.random_resource_regen_per_turn === 'object') {
            fragments.push('Restaura ' + effect.random_resource_regen_per_turn.percent + '% do máximo de um recurso ao acaso por turno' + turns + ' ' + where + '.');
        }
        if (effect.spend_trigger && typeof effect.spend_trigger === 'object') {
            var spendText = 'Gasta mana ou stamina custa ' + effect.spend_trigger.damage + ' de vida ao portador';
            if (effect.spend_trigger.heal_to_source) {
                spendText += ' e cura ' + effect.spend_trigger.heal_to_source + ' a quem aplicou o estado';
            }
            fragments.push(spendText + '.');
        }
        if (effect.upgrade_vs_status && typeof effect.upgrade_vs_status === 'object' && effect.upgrade_vs_status.status) {
            var upgradeParts = [];
            if (effect.upgrade_vs_status.extra_turns) upgradeParts.push('+' + effect.upgrade_vs_status.extra_turns + ' turno(s)');
            if (effect.upgrade_vs_status.extra_heal_percent_of_max) upgradeParts.push('+' + effect.upgrade_vs_status.extra_heal_percent_of_max + '% de cura');
            fragments.push((upgradeParts.join(' e ') || 'Reforço') + ', só se o alvo já carregar “' + effect.upgrade_vs_status.status + '”.');
        }
        if (Array.isArray(effect.also_remove_status) && effect.also_remove_status.length) {
            fragments.push('Lava os estados ' + effect.also_remove_status.join(', ') + ' ao aterrissar.');
        }
        if (effect.refresh_status) fragments.push('Substitui estados anteriores com o mesmo rótulo.');
        if (Array.isArray(effect.block_stat_buffs) && effect.block_stat_buffs.length) {
            fragments.push('O portador não recebe buffs de ' + effect.block_stat_buffs.join(', ') + '.');
        }
        if (effect.damage_channel_modulation && typeof effect.damage_channel_modulation === 'object') {
            var channelParts = Object.keys(effect.damage_channel_modulation).map(function (channel) {
                return channel + ' ×' + effect.damage_channel_modulation[channel];
            });
            fragments.push('Dano ' + channelParts.join(', ') + ' contra o portador.');
        }
        if (Array.isArray(effect.prevent_damage_channels) && effect.prevent_damage_channels.length) {
            fragments.push('O portador não pode usar ataques ' + effect.prevent_damage_channels.map(function (channel) {
                return channel === 'physical' ? 'físicos' : channel === 'magical' ? 'mágicos' : channel;
            }).join(' ou ') + '.');
        }
        if (effect.counter_chance !== undefined && effect.counter_chance !== null) {
            fragments.push('Reflete golpes com ' + Math.round(Number(effect.counter_chance) * 100) + '% de chance.');
        }
        if (Array.isArray(effect.counter_except_elements) && effect.counter_except_elements.length) {
            fragments.push('Reflexão não vinga contra ' + effect.counter_except_elements.join(', ') + '.');
        }
        if (effect.charges && typeof effect.charges === 'object') {
            var release = effect.charges.release || {};
            fragments.push('Acumula até ' + (effect.charges.max ?? 3) + ' carga(s): os atributos escalam por carga'
                + (release.status_effect ? ', e ao esgotar sofre “' + release.status_effect + '” por ' + (release.turns ?? 1) + ' turno(s)' : '') + '.');
        }
        if (effect.trip_on_action && typeof effect.trip_on_action === 'object') {
            var tripActions = Array.isArray(effect.trip_on_action.actions) ? effect.trip_on_action.actions.join(', ') : '';
            fragments.push('Armadilha: quem usa ' + (tripActions || 'uma ação') + ' desliza com '
                + Math.round(Number(effect.trip_on_action.chance ?? 0.5) * 100) + '% de chance, tomando '
                + (effect.trip_on_action.damage ?? 0) + ' de dano.');
        }
        if (effect.require_all_hits) fragments.push('Só aplica quando todos os golpes da skill acertam.');
        // Mecânicas de vento (caeli).
        var condition = effect.condition && typeof effect.condition === 'object' ? effect.condition : null;
        if (condition) {
            var conditionParts = [];
            if (condition.requires_pending) conditionParts.push('só se o alvo ainda não agiu nesta ronda');
            if (condition.requires_acted) conditionParts.push('só se o alvo já agiu nesta ronda');
            if (condition.target_line) conditionParts.push('só contra ' + (condition.target_line === 'front' ? 'a linha da frente' : 'a linha de trás'));
            if (conditionParts.length) fragments.push('Aplica-se ' + conditionParts.join(' e ') + '.');
        }
        if (effect.turn_postpone && typeof effect.turn_postpone === 'object') {
            var postponeText = 'Atrasa o próximo turno do alvo em ' + (effect.turn_postpone.slots ?? 1) + ' espaço(s)';
            if (effect.turn_postpone.per_speed_advantage) {
                postponeText += ', mais um espaço por cada ' + effect.turn_postpone.per_speed_advantage
                    + ' ponto(s) de vantagem de velocidade';
            }
            fragments.push(postponeText + '.');
        }
        if (effect.lane_change_free) fragments.push('O portador pode trocar de linha sem gastar o turno.');
        if (effect.on_miss_move && typeof effect.on_miss_move === 'object') {
            fragments.push('Quando um ataque falha o portador, ele muda para a linha '
                + (effect.on_miss_move.to_line === 'front' ? 'da frente' : effect.on_miss_move.to_line === 'rear' ? 'de trás' : 'oposta')
                + (effect.on_miss_move.swap_with_caster ? ', trocando de posição com quem atacou' : '')
                + ' sem gastar o turno'
                + (effect.on_miss_move.break_after === false ? '' : ', e o estado acaba') + '.');
        }
        if (effect.expires === 'turn_start') fragments.push('O efeito termina assim que o portador começar o próximo turno.');
        if (effect.expires === 'turn_end') fragments.push('O efeito termina assim que o portador terminar o turno em curso.');
        if (effect.expires === 'round_end') fragments.push('O efeito termina no fim da ronda.');
        // Mecânicas de céu (caeli Sky): clima, projéteis e véu.
        if (effect.weather && typeof effect.weather === 'object') {
            var weatherParts = [];
            if (effect.weather.element_effect_multipliers && typeof effect.weather.element_effect_multipliers === 'object') {
                Object.keys(effect.weather.element_effect_multipliers).forEach(function (element) {
                    weatherParts.push('efeitos e dano de ' + element + ' ×' + effect.weather.element_effect_multipliers[element]);
                });
            }
            if (effect.weather.chip_damage) weatherParts.push('dano de ' + effect.weather.chip_damage + ' ao lado adversário por ronda');
            fragments.push('Instala um clima durante ' + (effect.weather.rounds ?? 3) + ' ronda(s)'
                + (weatherParts.length ? ': ' + weatherParts.join(', ') : '') + '.');
        }
        if (effect.element_power && typeof effect.element_power === 'object') {
            Object.keys(effect.element_power).forEach(function (element) {
                fragments.push('Skills de ' + element + ' de quem usa valem ×' + effect.element_power[element] + '.');
            });
        }
        if (effect.projectile_accuracy && typeof effect.projectile_accuracy === 'object') {
            fragments.push('Lançamentos e ataques de longo alcance ganham +' + effect.projectile_accuracy.amount
                + ' de precisão'
                + (effect.projectile_accuracy.vs_lane === 'front' ? ' contra a linha da frente'
                    : effect.projectile_accuracy.vs_lane === 'rear' ? ' contra a linha de trás' : '') + '.');
        }
        if (effect.projectile_mark && typeof effect.projectile_mark === 'object') {
            fragments.push('Lançamentos e ataques de longo alcance contra o portador ganham +'
                + effect.projectile_mark.accuracy + ' de precisão para quem atira.');
        }
        if (effect.ranged_evasion) fragments.push('O portador ganha +' + effect.ranged_evasion
            + ' de esquiva contra projéteis e feitiços.');
        if (effect.projectile_reroll && typeof effect.projectile_reroll === 'object') {
            fragments.push('Até ' + (effect.projectile_reroll.per_turn ?? 1)
                + ' vez(es) por ronda, o portador repete o primeiro disparo que falhou.');
        }
        if (effect.cleanse_dot) fragments.push('Remove até ' + effect.cleanse_dot + ' efeito(s) de dano contínuo.');
        if (effect.regen_bonus_per_negative) fragments.push('A regeneração ganha +' + effect.regen_bonus_per_negative + '% por estado negativo no portador.');
        if (effect.regen_bonus_per_dot_percent) fragments.push('A regeneração ganha +' + effect.regen_bonus_per_dot_percent + '% por cada 10% de vida drenada por DoTs.');
        if (effect.regen_lowest_percent) fragments.push('Restaura ' + effect.regen_lowest_percent + '% do máximo do menor recurso entre MN e SN.');
        if (effect.refund_spent) fragments.push('Ao terminar, devolve ' + Math.round((effect.refund_spent.percent || 0) * 100) + '% do MN/SN gasto entretanto.');
        if (effect.cleanse_on_heal) fragments.push('Limpa ' + (effect.cleanse_on_heal.count || 1) + ' estado(s) ao receber cura de ' + (effect.cleanse_on_heal.element || 'florere') + '.');
        if (effect.damage_reduction) fragments.push('Reduz ' + Math.round((effect.damage_reduction.percent || 0) * 100) + '% do dano em ' + (effect.damage_reduction.charges || 1) + ' carga(s).');
        if (effect.drain_percent_of_max_hp) fragments.push('Drena ' + effect.drain_percent_of_max_hp.percent + '% do máximo de ' + (effect.drain_percent_of_max_hp.resource === 'mana' ? 'mana' : 'vida') + '.');
        if (effect.drain_per_turn) fragments.push('No início do turno, ' + Math.round((effect.drain_per_turn.chance ?? 1) * 100) + '% de drenar ' + effect.drain_per_turn.percent_of_max + '% do máximo de ' + (effect.drain_per_turn.resource === 'mana' ? 'mana' : 'vida') + '.');
        if (effect.movement_immunity) fragments.push('Não pode ser movido por efeitos.');
        if (effect.stat_multipliers) {
            Object.keys(effect.stat_multipliers).forEach(function (statName) {
                fragments.push('Multiplica ' + statName + ' por ' + effect.stat_multipliers[statName] + '.');
            });
        }
        if (effect.detonate_on_turn && typeof effect.detonate_on_turn === 'object') {
            var detonate = effect.detonate_on_turn;
            fragments.push('Detona no início do turno do portador com ' + detonate.power + ' de poder'
                + (detonate.include_line ? ' na linha inteira' : '')
                + (detonate.turn_skip_chance ? ', com ' + Math.round(detonate.turn_skip_chance * 100) + '% de o fazer perder o turno' : '') + '.');
        }
        if (effect.chain_detonation && typeof effect.chain_detonation === 'object') {
            fragments.push('Quando outro golpe de Chaos acerta o portador, sofre +' + effect.chain_detonation.power
                + ' de dano e pode detonar marcas vizinhas.');
        }
        if (effect.conductor && typeof effect.conductor === 'object') {
            fragments.push('Conduz golpes elétricos para o inimigo mais próximo (' + effect.conductor.jump_power + ' de dano)'
                + (effect.conductor.grounded_by_elements?.length ? '; ' + effect.conductor.grounded_by_elements.join('/') + ' aterra o condutor' : '') + '.');
        }
        if (effect.interrupt && typeof effect.interrupt === 'object') {
            fragments.push('Tem ' + Math.round((effect.interrupt.chance || 0) * 100)
                + '% de interromper a próxima ação vigiada do portador (os custos são pagos).');
        }
        if (effect.reflect && typeof effect.reflect === 'object') {
            fragments.push('Reflete ' + effect.reflect.power + ' de dano fixo a quem o acerta'
                + (effect.reflect.consume ? ' e consome o estado' : '') + '.');
        }
        if (effect.spend_steal && typeof effect.spend_steal === 'object') {
            fragments.push('Rouba ' + (effect.spend_steal.amount
                ? effect.spend_steal.amount + ' de '
                : Math.round((effect.spend_steal.percent || 0) * 100) + '% do ')
                + (effect.spend_steal.resource === 'stamina' ? 'stamina' : 'mana')
                + ' do próximo gasto do portador para quem aplicou o estado.');
        }
        if (effect.evade_next && typeof effect.evade_next === 'object') {
            fragments.push('Esquiva o próximo golpe'
                + (effect.evade_next.damage_types?.length ? ' de ' + effect.evade_next.damage_types.join('/') : '')
                + (effect.evade_next.power ? ' e responde com ' + effect.evade_next.power + ' PWR' : '') + '.');
        }
        if (effect.damage_redirect && typeof effect.damage_redirect === 'object') {
            fragments.push(effect.damage_redirect.scope === 'allies_lane'
                ? 'Recebe o dano destinado aos aliados da sua linha.'
                : 'Recebe o dano destinado a qualquer aliado.');
        }
        if (effect.cost_multiplier && typeof effect.cost_multiplier === 'object') {
            fragments.push('Multiplica os custos de mana/stamina por '
                + (effect.cost_multiplier.mana ?? 1) + '/' + (effect.cost_multiplier.stamina ?? 1) + '.');
        }
        if (effect.end_cost && typeof effect.end_cost === 'object') {
            fragments.push('Ao terminar, perde ' + effect.end_cost.percent_of_max + '% do '
                + (effect.end_cost.resource === 'mana' ? 'mana' : 'stamina') + ' máximo (o que faltar sai da vida).');
        }
        if (effect.on_death_blast && typeof effect.on_death_blast === 'object') {
            fragments.push('Ao cair por dano direto, devolve ' + effect.on_death_blast.power + ' PWR a quem o derrubou.');
        }
        if (effect.shift_other_effects) {
            fragments.push((effect.shift_other_effects.direction === 'extend' ? 'Alonga' : 'Encurta')
                + ' os outros estados do portador em ' + (effect.shift_other_effects.turns || 1) + ' turno(s).');
        }
        if (effect.fatigue_recovery_delay) {
            fragments.push('Atrasa a recuperação de stamina em ' + effect.fatigue_recovery_delay + ' turno(s).');
        }
        if (effect.suspend) {
            fragments.push('Suspende o portador: salta turnos'
                + (effect.suspend.invulnerable ? ', fica invulnerável' : '')
                + (effect.suspend.defer_damage ? ', adia o dano' : '')
                + (effect.suspend.defer_statuses ? ' e os novos estados' : '') + '.');
        }
        if (effect.anchor) fragments.push('Cancela a próxima skill, arma ou troca de linha do portador.');
        if (effect.echo_mark) {
            fragments.push('Registra ' + effect.echo_mark.percent + '% do dano recebido e devolve-o '
                + (effect.echo_mark.resolve === 'caster_next_turn' ? 'no início do próximo turno do lançador'
                    : effect.echo_mark.resolve === 'deferred' ? 'após ' + (effect.echo_mark.delay_turns || 0) + ' turno(s)'
                        : 'no fim do turno') + '.');
        }
        if (effect.next_action_bonus) {
            fragments.push('A próxima ação de ' + (effect.next_action_bonus.element || 'qualquer elemento')
                + ' ganha +' + (effect.next_action_bonus.accuracy || 0) + ' ACC e -'
                + (effect.next_action_bonus.cooldown || 0) + ' cooldown.');
        }
        if (effect.gravity_zone) {
            fragments.push('Zona de gravidade: -' + (effect.gravity_zone.speed_per_turn || 0) + ' SPD por turno'
                + (effect.gravity_zone.prevent_exit ? ', impede sair' : '')
                + (effect.gravity_zone.ignore_evasion ? ', ignora Evasão' : '') + '.');
        }
        if (effect.rift_mark) {
            fragments.push('Marca a lane: ' + effect.rift_mark.power + ' de poder no primeiro alvo e '
                + Math.round((effect.rift_mark.cascade ?? 0.6) * 100) + '% nos seguintes.');
        }
        if (effect.stacking) {
            fragments.push('Empilha ' + (effect.stacking.initial ?? 1) + ' stack(s) e estende a duração em '
                + (effect.stacking.extend_turns ?? 0) + ' turno(s) quando reaplicado.');
        }
        if (effect.damage_timing === 'turn_end' && effect.damage_per_turn) {
            fragments.push('Paga ' + effect.damage_per_turn + ' de dano por stack no fim do turno.');
        }
        if (effect.decay_per_turn) fragments.push('Perde ' + effect.decay_per_turn + ' stack(s) no início do turno.');
        if (effect.turn_end_stacks) fragments.push('Ganha ' + effect.turn_end_stacks + ' stack(s) no fim do turno.');
        if (effect.turn_end_burn) {
            fragments.push('No fim do turno, ' + Math.round((effect.turn_end_burn.chance || 0) * 100)
                + '% de chance de apanhar ' + (effect.turn_end_burn.burn_stacks || 1) + ' stack(s) de Burn.');
        }
        if (effect.fire_wall) {
            fragments.push('Muro de fogo: reduz dano à distância/projétil/físico para '
                + (effect.fire_wall.ranged_weapon ?? 1) + '/'
                + (effect.fire_wall.projectile ?? 1) + '/'
                + (effect.fire_wall.physical ?? 1) + '×.');
        }
        if (effect.element_damage) {
            fragments.push('Multiplica dano dos elementos indicados (' + JSON.stringify(effect.element_damage) + ').');
        }
        if (effect.projectile_element) fragments.push('Projéteis contam como ' + effect.projectile_element + '.');
        if (effect.ignite_on_hit) {
            fragments.push('Ataques de ' + effect.ignite_on_hit.elements.join('/') + ' também acendem Burn.');
        }
        if (effect.ignite_attacker_on_hit) {
            fragments.push('Atacantes têm ' + Math.round((effect.ignite_attacker_on_hit.chance || 0) * 100) + '% de apanhar Burn.');
        }
        if (effect.status_resist_chance !== undefined) {
            fragments.push('Tem ' + Math.round(Number(effect.status_resist_chance) * 100) + '% de recusar novos estados.');
        }
        if (effect.effect_magnitude_multiplier !== undefined) {
            fragments.push('Buffs e debuffs recebidos valem ×' + effect.effect_magnitude_multiplier + '.');
        }
        if (effect.intercept && typeof effect.intercept === 'object') {
            fragments.push('Interceta ' + (effect.intercept.hits ?? 1) + ' golpe(s); em ' + Math.round((effect.intercept.break_chance ?? 0) * 100) + '% o golpe passa ao portador.');
        }
        if (effect.barrier) fragments.push('Só cai por crítico, acerto supereficaz ou duração.');
        if (effect.taunt) fragments.push('Provoca ataques de alvo único contra o portador.');
        if (effect.untargetable_ranges?.length || effect.untargetable_elements?.length) {
            fragments.push('Não pode ser alvo de: ' + (effect.untargetable_ranges || []).concat(effect.untargetable_elements || []).join(', ') + '.');
        }
        if (effect.shatter_on_damage_type && typeof effect.shatter_on_damage_type === 'object') {
            fragments.push('Estilhaça quando atinge por ' + effect.shatter_on_damage_type.damage_type + ', deixando ' + effect.shatter_on_damage_type.status_effect + '.');
        }
        if (effect.fossilize_on_expiry) fragments.push('Ao terminar, endurece em ' + (effect.fossilize_on_expiry.status_effect || 'Fossil') + '.');
        if (effect.on_expiry_damage) fragments.push('Ao expirar, causa ' + effect.on_expiry_damage.power + ' PWR ' + (effect.on_expiry_damage.scope === 'all' ? 'a todo o campo' : 'ao portador') + '.');
        if (condition && condition.requires_no_space) {
            fragments.push('Só aplica se a linha ' + (condition.requires_no_space === 'front' ? 'da frente' : 'de trás')
                + ' estiver cheia.');
        }
        if (effect.rescue_rune && typeof effect.rescue_rune === 'object') {
            fragments.push('Runa de resgate: a primeira derrota deixa o portador a 1 de vida e restaura '
                + (effect.rescue_rune.mana_percent ?? 8) + '% de mana e ' + (effect.rescue_rune.stamina_percent ?? 8)
                + '% de stamina.');
        }
        if (effect.rune_store && typeof effect.rune_store === 'object') {
            var runeStoreMode = effect.rune_store.mode === 'convert' ? 'converte o dano guardado' : 'guarda o dano recebido';
            fragments.push('Runa de memória: ' + runeStoreMode + ' até ' + (effect.rune_store.cap_percent ?? 10)
                + '% da vida máxima' + (effect.rune_store.mode === 'convert'
                    ? ' e liberta-o a ' + (effect.rune_store.conversion_percent ?? 100) + '%.' : '.'));
        }
        if (effect.rune_return && typeof effect.rune_return === 'object') {
            fragments.push('Runa de retorno: guarda o primeiro golpe e devolve-o a '
                + (effect.rune_return.percent ?? 100) + '% por ' + (effect.rune_return.mana_payment ?? 0)
                + ' mana e ' + (effect.rune_return.stamina_payment ?? 0) + ' stamina.');
        }
        if (effect.chant && typeof effect.chant === 'object') {
            fragments.push('Cântico: até ' + (effect.chant.max_charges ?? 1) + ' carga(s), ' + (effect.chant.damage_per_charge ?? 0)
                + ' de dano por carga; ' + Math.round(Number(effect.chant.interrupt_chance ?? 0) * 100)
                + '% de interrupção por golpe recebido.');
        }
        if (effect.fate_link) fragments.push('Elo do destino: se o lançador cair, o portador cai também.');
        return fragments.join(' ');
    }

    function demoProject() {
        var project = emptyProject();
        var water = makeSkill(project, 'Jato de Aqua', 'aqua', [], TEMPLATES[1]);
        water.description = 'Um projétil de água concentrada.';
        water.damage.power.value = 18;
        setPosition(project, water, 90, 100);
        project.skills.push(water);

        var flame = makeSkill(project, 'Brasa Viva', 'ignis', [], TEMPLATES[0]);
        flame.description = 'Uma chama rápida e precisa.';
        flame.damage.power.value = 16;
        setPosition(project, flame, 90, 100);
        project.skills.push(flame);

        var smoke = makeSkill(project, 'Fumo', 'ignis', [water.id, flame.id], null);
        smoke.description = 'Uma nuvem que reduz a precisão dos ataques do inimigo.';
        smoke.targeting = 'any_one';
        smoke.effects = [makeEffect(smoke.id, 'debuff', 'target', 0, { debuff: { accuracy: 20 }, effect_hit_chance: 0.9 })];
        setPosition(project, smoke, 370, 170);
        project.skills.push(smoke);
        return project;
    }

    function cleanEffect(effect) {
        if (!effect || typeof effect !== 'object') return null;
        // `damage_per_turn`, `cleanse*`, `dispel*`, `regen_per_turn`, `polarity`
        // e `status_immunities` são os campos que o motor precisa; os restantes
        // cobrem turno, posição, custos e manutenção.
        var allowed = [
            'effect_id', 'element_id', 'status_effect', 'apply_to', 'turns', 'effect_hit_chance',
            'apply_chance', 'lower_accuracy', 'buff', 'debuff', 'resource_regen', 'resource_drain',
            'resource_transfer',
            'damage', 'damage_per_turn', 'damage_variance', 'can_stack', 'regen_variance', 'heal', 'drain',
            'polarity', 'cleanse', 'cleanse_all', 'dispel', 'dispel_all', 'dispel_status',
            'regen_per_turn', 'status_immunities', 'prevent_actions',
            'deferred_damage', 'echo', 'move', 'turn_offset', 'cooldown_tick', 'untargetable',
            'heal_block', 'counter', 'prevent_skills', 'deferred_cost', 'self_upkeep',
            'self_damage_per_target', 'drain_to', 'rewind',
            // Mecânica nova que o motor já lê.
            'drain_percent_of_damage', 'confuse', 'confusion_chance', 'set_phase', 'phase_rounds',
            'removable_by_lux', 'random_debuff', 'heal_on_kill', 'heal_on_kill_percent',
            'random_targets', 'locks_target', 'invert_buffs', 'damage_immunities',
            'random_buff',
            // Água: modulação elemental, escudo, renovações e gatilhos.
            'element_modulation', 'element_score_shift', 'expire_on_elements', 'shield', 'cleanse_per_turn',
            'regen_per_turn_percent', 'random_resource_regen', 'random_resource_regen_per_turn',
            'resource_regen_percent_of_max', 'heal_percent_of_max', 'spend_trigger',
            'upgrade_vs_status', 'refresh_status', 'also_remove_status',
            // Gelo: cargas, armadilhas, bloqueios e reflexos parciais.
            'charges', 'trip_on_action', 'block_stat_buffs', 'damage_channel_modulation',
            'counter_chance', 'counter_except_elements', 'prevent_damage_channels',
            'require_all_hits',
            // Vento (caeli): condições de aplicação, tempo e posição reativas.
            'condition', 'turn_postpone', 'lane_change_free', 'on_miss_move', 'expires',
            // Céu (caeli Sky): clima, projéteis e véu antiaéreo.
            'weather', 'element_power', 'projectile_accuracy', 'projectile_mark',
            'ranged_evasion', 'projectile_reroll',
            // Chaos: marcas, cadeias, condutores, interrupção, reflexo e roubo.
            'detonate_on_turn', 'chain_detonation', 'conductor', 'interrupt', 'reflect', 'spend_steal',
            // Corporis: esquiva/riposta, cobertura, custos, custo final e último golpe.
            'evade_next', 'damage_redirect', 'cost_multiplier', 'end_cost', 'on_death_blast',
            // Ignis: stacks, muros de fogo e ignição.
            'stacking', 'damage_timing', 'decay_per_turn', 'turn_end_stacks', 'turn_end_burn',
            'burst_threshold_down', 'per_stack_cost', 'per_stack_regen_reduction', 'burst_at',
            'burst', 'wash_on_elements', 'ignite_on_hit', 'ignite_attacker_on_hit', 'fire_wall',
            'element_damage', 'projectile_element',
            // Florere: HoTs condicionais, sap, refunds, escudos e drenos.
            'stat_multipliers', 'cleanse_dot', 'regen_bonus_per_negative', 'regen_bonus_per_dot_percent',
            'regen_lowest_percent', 'refund_spent', 'cleanse_on_heal', 'damage_reduction',
            'drain_percent_of_max_hp', 'drain_per_turn', 'movement_immunity',
            // Lapis: selos de lama, interceptação, muros, taunt, enterramento,
            // estilhaço de cristal, fossilização e dano ao expirar.
            'status_resist_chance', 'effect_magnitude_multiplier', 'prevent_ranges', 'prevent_elements',
            'untargetable_ranges', 'untargetable_elements', 'barrier', 'taunt', 'crit_damage_taken',
            'intercept', 'shatter_on_damage_type', 'petrify_class', 'fossilize_on_expiry', 'on_expiry_damage',
            // Spatium: duração, fadiga, suspensão, âncora, ecos, impulso e zonas.
            'rewind_each_turn', 'shift_other_effects', 'fatigue_recovery_delay', 'suspend', 'anchor',
            'echo_mark', 'next_action_bonus', 'gravity_zone', 'rift_mark',
            // Vetus: runas de resgate/memória/retorno, cânticos e elo do destino.
            'rescue_rune', 'rune_store', 'rune_return', 'chant', 'fate_link',
        ];
        var cleaned = {};
        allowed.forEach(function (key) {
            if (effect[key] !== undefined && effect[key] !== '') cleaned[key] = clone(effect[key]);
        });
        if (!cleaned.element_id) delete cleaned.element_id;
        // Um retrocesso sem campos não é um retrocesso: some com ele.
        if (cleaned.rewind && typeof cleaned.rewind === 'object' && !Object.keys(cleaned.rewind).length) {
            delete cleaned.rewind;
        }
        // O mesmo vale para os objetos novos: uma casca vazia não é mecânica.
        if (cleaned.random_debuff && typeof cleaned.random_debuff === 'object' && !Object.keys(cleaned.random_debuff).length) {
            delete cleaned.random_debuff;
        }
        if (cleaned.random_buff && typeof cleaned.random_buff === 'object' && !Object.keys(cleaned.random_buff).length) {
            delete cleaned.random_buff;
        }
        if (cleaned.random_targets && typeof cleaned.random_targets === 'object' && !Object.keys(cleaned.random_targets).length) {
            delete cleaned.random_targets;
        }
        // Casca vazia das novas mecânicas: some.
        ['shield', 'cleanse_per_turn', 'spend_trigger', 'upgrade_vs_status', 'charges', 'trip_on_action', 'element_modulation', 'element_score_shift',
            'condition', 'turn_postpone', 'on_miss_move', 'element_power', 'projectile_accuracy', 'projectile_mark',
            'resource_transfer', 'detonate_on_turn', 'chain_detonation', 'conductor', 'interrupt', 'reflect',
            'spend_steal', 'evade_next', 'damage_redirect', 'cost_multiplier', 'end_cost', 'on_death_blast',
            'stat_multipliers', 'cleanse_dot', 'regen_bonus_per_negative', 'regen_bonus_per_dot_percent',
            'regen_lowest_percent', 'refund_spent', 'cleanse_on_heal', 'damage_reduction',
            'drain_percent_of_max_hp', 'drain_per_turn', 'barrier', 'intercept', 'shatter_on_damage_type',
            'fossilize_on_expiry', 'on_expiry_damage', 'rewind_each_turn', 'shift_other_effects',
            'suspend', 'anchor', 'echo_mark', 'next_action_bonus', 'gravity_zone', 'rift_mark',
            'rescue_rune', 'rune_store', 'rune_return', 'chant', 'fate_link'].forEach(function (key) {
            if (cleaned[key] && typeof cleaned[key] === 'object' && !Object.keys(cleaned[key]).length) {
                delete cleaned[key];
            }
        });
        return cleaned;
    }

    function normalizeSkill(source) {
        if (!source || typeof source.id !== 'string' || typeof source.name !== 'string') return null;
        var skill = {
            id: source.id,
            name: source.name,
            element_id: source.element_id || source.element || 'aqua',
            learning_cost: { experience_points: Number(source.learning_cost?.experience_points ?? 1) },
            learning_requirements: {
                required_attack_ids: Array.isArray(source.learning_requirements?.required_attack_ids)
                    ? source.learning_requirements.required_attack_ids.slice() : [],
            },
            targeting: source.targeting || source.target || 'any_one',
            costs: {
                mana: Number(source.costs?.mana ?? source.mana_cost ?? 0),
                stamina: Number(source.costs?.stamina ?? source.stamina_cost ?? 0),
                cooldown: Number(source.costs?.cooldown ?? source.cooldown ?? 0),
                hp: Number(source.costs?.hp ?? source.hp_cost ?? 0),
                hp_percent_max: Number(source.costs?.hp_percent_max ?? 0),
            },
            effects: Array.isArray(source.effects) ? source.effects.map(cleanEffect).filter(Boolean) : [],
        };
        var usedEffectIds = new Set();
        skill.effects.forEach(function (effect, index) {
            var baseId = effect.effect_id || (skill.id + '_effect_' + (index + 1));
            var effectId = baseId;
            var suffix = 2;
            while (usedEffectIds.has(effectId)) effectId = baseId + '_' + suffix++;
            effect.effect_id = effectId;
            usedEffectIds.add(effectId);
        });
        if (source.description) skill.description = source.description;
        if (source.solar === true || source.solar === 'true') skill.solar = true;
        if (source.lunar === true || source.lunar === 'true') skill.lunar = true;
        if (source.only_during_day === true || source.only_during_day === 'true') skill.only_during_day = true;
        if (source.only_during_night === true || source.only_during_night === 'true') skill.only_during_night = true;
        if (source.ignore_accuracy === true || source.ignore_accuracy === 'true') skill.ignore_accuracy = true;
        if (source.kind && typeof source.kind === 'string') skill.kind = source.kind.trim().toLowerCase();
        if (source.power_scaling && typeof source.power_scaling === 'object'
            && source.power_scaling.stat && Number.isFinite(Number(source.power_scaling.per_point))) {
            skill.power_scaling = { stat: String(source.power_scaling.stat), per_point: Number(source.power_scaling.per_point) };
        }
        ['crit_chance', 'flee_below_hp', 'defense_pierce', 'crit_multiplier'].forEach(function (key) {
            if (source[key] === undefined || source[key] === null) return;
            var value = Number(source[key]);
            if (Number.isFinite(value)) skill[key] = value;
        });
        if (source.guaranteed_crit_vs_status && typeof source.guaranteed_crit_vs_status === 'string') {
            skill.guaranteed_crit_vs_status = source.guaranteed_crit_vs_status.trim();
        }
        if (source.bonus_vs_hp_below && typeof source.bonus_vs_hp_below === 'object') {
            var threshold = Number(source.bonus_vs_hp_below.threshold);
            var multiplier = Number(source.bonus_vs_hp_below.multiplier);
            if (Number.isFinite(threshold) && Number.isFinite(multiplier)) {
                skill.bonus_vs_hp_below = { threshold: threshold, multiplier: multiplier };
            }
        }
        if (source.bonus_vs_elements && typeof source.bonus_vs_elements === 'object') {
            var bonus = {};
            Object.keys(source.bonus_vs_elements).forEach(function (elementId) {
                var multiplier = Number(source.bonus_vs_elements[elementId]);
                if (Number.isFinite(multiplier)) bonus[elementId] = multiplier;
            });
            if (Object.keys(bonus).length) skill.bonus_vs_elements = bonus;
        }

        if (source.damage && typeof source.damage === 'object') {
            skill.damage = clone(source.damage);
        } else if (source.damage_type && source.damage_type !== 'status' && source.damage_type !== 'none') {
            skill.damage = {
                kind: source.damage_type,
                power: typeof source.power === 'object' ? clone(source.power) : { kind: 'fixed', value: Number(source.power) || 0 },
            };
        }
        if (skill.damage) {
            var accuracy = Number(source.accuracy ?? source.hit_chance ?? skill.damage.accuracy ?? 100);
            skill.accuracy = accuracy >= 0 && accuracy <= 1 ? accuracy * 100 : accuracy;
            skill.hit_count = Number(source.hit_count ?? source.hits ?? skill.damage.hit_count ?? 1);
        }
        if (source.targeting && typeof source.targeting === 'object') {
            skill.targeting = source.targeting.area || source.targeting.target || 'any_one';
        }
        ['recoil', 'friendly_fire', 'backlane_splash', 'no_space_recoil', 'chain', 'shrapnel',
            'instability', 'on_kill_detonation', 'cooldown_reset', 'damage_taken_scaling',
            'element_effectiveness', 'consume_stacks', 'aftershock', 'shuffle_positions',
            'distance_scaling', 'lane_cascade', 'echo_burst', 'resurrect'].forEach(function (key) {
            if (source[key] && typeof source[key] === 'object') skill[key] = clone(source[key]);
        });
        ['ignore_evasion', 'cannot_crit', 'fail_if_target_moves', 'ignore_rescue', 'rune_fate',
            'ignore_element_immunity'].forEach(function (key) {
            if (source[key] === true || source[key] === 'true') skill[key] = true;
        });
        ['fail_cost_fraction', 'front_lane_bonus', 'bonus_vs_immobile'].forEach(function (key) {
            var value = Number(source[key]);
            if (Number.isFinite(value)) skill[key] = value;
        });
        if (Number(source.control_immune_damage) > 0) skill.control_immune_damage = Number(source.control_immune_damage);
        if (typeof source.sfx === 'string' && source.sfx.trim()) skill.sfx = source.sfx.trim();
        if (source.collateral && typeof source.collateral === 'object') skill.collateral = clone(source.collateral);
        return skill;
    }

    function normalize(project) {
        if (!project || typeof project !== 'object') return demoProject();
        if (Array.isArray(project)) project = { skills: project };
        var normalized = {
            skills: (Array.isArray(project.skills) ? project.skills : []).map(normalizeSkill).filter(Boolean),
            trees: {},
        };
        Object.keys(project.trees || {}).forEach(function (elementId) {
            var tree = project.trees[elementId] || {};
            // Rascunhos antigos tinham `name` aqui; ignora-o — o nome deriva do elemento.
            normalized.trees[elementId] = {
                positions: tree.positions && typeof tree.positions === 'object' ? clone(tree.positions) : {},
            };
        });
        // Rebuild even when a draft already has coordinates: saved positions came
        // from the former manual/left-to-right canvas and are not layout input.
        ensurePositions(normalized);
        return normalized;
    }

    function calculatePath(skillId, project) {
        var byId = new Map(project.skills.map(function (skill) { return [skill.id, skill]; }));
        var visited = new Set();
        var active = new Set();
        var path = [];
        function visit(id) {
            if (visited.has(id) || active.has(id)) return;
            var skill = byId.get(id);
            if (!skill) return;
            active.add(id);
            (skill.learning_requirements?.required_attack_ids || []).forEach(visit);
            active.delete(id);
            visited.add(id);
            path.push(skill);
        }
        visit(skillId);
        return path;
    }

    function validate(project) {
        var errors = [];
        var warnings = [];
        var byId = new Map();
        project.skills.forEach(function (skill) {
            var path = 'skills.' + skill.id;
            if (byId.has(skill.id)) errors.push({ path: path + '.id', message: 'ID duplicado: ' + skill.id });
            byId.set(skill.id, skill);
            if (!skill.name || !skill.name.trim()) errors.push({ path: path + '.name', message: 'A skill precisa de um nome.' });
            if (!/^[a-z0-9]+(_[a-z0-9]+)*$/.test(skill.id || '')) {
                errors.push({ path: path + '.id', message: 'O ID tem de estar em snake_case (ex.: sunray, holy_nova).' });
            }
            if (!skill.description || !skill.description.trim()) {
                warnings.push({ path: path + '.description', message: 'A skill não tem descrição — o jogo mostra-a ao jogador.' });
            }
            if (!ELEMENTS.includes(skill.element_id)) errors.push({ path: path + '.element_id', message: 'Elemento não reconhecido: ' + skill.element_id });
            else if (skill.element_id === 'inanus') {
                warnings.push({ path: path + '.element_id', message: '“inanus” não tem relações de elemento: o dano nunca é alterado por tabela.' });
            }
            if (skill.kind && SKILL_KINDS.indexOf(String(skill.kind).toLowerCase()) === -1) {
                errors.push({ path: path + '.kind', message: '“kind” tem de ser um de: ' + SKILL_KINDS.join(', ') + '.' });
            }
            if (skill.damage) {
                var damageKind = skill.damage.kind || skill.damage.damage_type;
                if (damageKind === 'pure') {
                    warnings.push({ path: path + '.damage.kind', message: '“pure” esconde a skill do catálogo de jogo.' });
                } else if (!['physical', 'magical'].includes(damageKind)) {
                    errors.push({ path: path + '.damage.kind', message: 'O dano direto só pode ser físico ou mágico.' });
                }
            }
            if (skill.damage && skill.damage.power && typeof skill.damage.power === 'object' && skill.damage.power.kind === 'scaling') {
                warnings.push({ path: path + '.damage.power', message: 'O motor não lê “power.kind: scaling” dentro do dano — autoriza a escala no nível da skill via “power_scaling”.' });
            }
            if (skill.power_scaling !== undefined) {
                if (!skill.power_scaling || typeof skill.power_scaling !== 'object' || !String(skill.power_scaling.stat || '').trim()) {
                    errors.push({ path: path + '.power_scaling', message: 'power_scaling precisa de um atributo (ex.: speed, magical_attack).' });
                } else if (!Number.isFinite(Number(skill.power_scaling.per_point)) || Number(skill.power_scaling.per_point) <= 0) {
                    errors.push({ path: path + '.power_scaling.per_point', message: 'O ganho por ponto de atributo tem de ser positivo.' });
                }
            }
            if (skill.crit_multiplier !== undefined && skill.crit_multiplier !== null) {
                var critMultiplier = Number(skill.crit_multiplier);
                if (!Number.isFinite(critMultiplier) || critMultiplier < 1) {
                    errors.push({ path: path + '.crit_multiplier', message: 'O multiplicador de crítico tem de ser 1 ou mais (omito-o para ficar com o ×1.75 base).' });
                }
            }
            if (skill.accuracy !== undefined && skill.accuracy !== null) {
                var accuracy = Number(skill.accuracy);
                if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100) {
                    errors.push({ path: path + '.accuracy', message: 'A precisão tem de estar entre 0 e 100.' });
                }
            }
            if (skill.hit_count !== undefined && skill.hit_count !== null) {
                var hitCount = Number(skill.hit_count);
                if (!Number.isFinite(hitCount) || hitCount < 1) {
                    errors.push({ path: path + '.hit_count', message: 'O número de golpes tem de ser 1 ou mais.' });
                }
            }
            if (skill.solar !== undefined && typeof skill.solar !== 'boolean') {
                errors.push({ path: path + '.solar', message: '“solar” tem de ser verdadeiro ou falso.' });
            }
            if (skill.lunar !== undefined && typeof skill.lunar !== 'boolean') {
                errors.push({ path: path + '.lunar', message: '“lunar” tem de ser verdadeiro ou falso.' });
            }
            if (skill.solar === true && skill.lunar === true) {
                warnings.push({ path: path + '.lunar', message: 'Uma skill não pode ser solar e noturna ao mesmo tempo — os dois traços se cancelam.' });
            }
            if (skill.only_during_day !== undefined && typeof skill.only_during_day !== 'boolean') {
                errors.push({ path: path + '.only_during_day', message: '“only_during_day” tem de ser verdadeiro ou falso.' });
            }
            if (skill.only_during_night !== undefined && typeof skill.only_during_night !== 'boolean') {
                errors.push({ path: path + '.only_during_night', message: '“only_during_night” tem de ser verdadeiro ou falso.' });
            }
            if (skill.only_during_day === true && skill.only_during_night === true) {
                warnings.push({ path: path + '.only_during_night', message: 'A skill não pode ser só de dia e só de noite ao mesmo tempo.' });
            }
            if (skill.ignore_accuracy !== undefined && typeof skill.ignore_accuracy !== 'boolean') {
                errors.push({ path: path + '.ignore_accuracy', message: '“ignore_accuracy” tem de ser verdadeiro ou falso.' });
            }
            if (skill.ignore_element_immunity !== undefined && typeof skill.ignore_element_immunity !== 'boolean') {
                errors.push({ path: path + '.ignore_element_immunity', message: '“ignore_element_immunity” tem de ser verdadeiro ou falso.' });
            }
            if (skill.crit_chance !== undefined && skill.crit_chance !== null) {
                var crit = Number(skill.crit_chance);
                if (!Number.isFinite(crit) || crit < 0 || crit > 100) {
                    errors.push({ path: path + '.crit_chance', message: 'A chance de crítico tem de estar entre 0 e 100.' });
                }
            }
            if (skill.flee_below_hp !== undefined && skill.flee_below_hp !== null) {
                var flee = Number(skill.flee_below_hp);
                if (!Number.isFinite(flee) || flee < 0 || flee > 1) {
                    errors.push({ path: path + '.flee_below_hp', message: 'O limite de fuga tem de ser uma fração entre 0 e 1 (0.4 = 40% de vida).' });
                }
            }
            if (skill.defense_pierce !== undefined && skill.defense_pierce !== null) {
                var pierce = Number(skill.defense_pierce);
                if (!Number.isFinite(pierce) || pierce < 0 || pierce > 1) {
                    errors.push({ path: path + '.defense_pierce', message: 'A percentagem de defesa ignorada tem de estar entre 0 e 1 (0.5 = metade da defesa).' });
                }
            }
            if (skill.guaranteed_crit_vs_status !== undefined && !String(skill.guaranteed_crit_vs_status).trim()) {
                errors.push({ path: path + '.guaranteed_crit_vs_status', message: 'O ID do status não pode estar vazio.' });
            }
            if (skill.bonus_vs_hp_below && typeof skill.bonus_vs_hp_below === 'object') {
                var hpThreshold = Number(skill.bonus_vs_hp_below.threshold);
                var hpMultiplier = Number(skill.bonus_vs_hp_below.multiplier);
                if (!Number.isFinite(hpThreshold) || hpThreshold <= 0 || hpThreshold > 1) {
                    errors.push({ path: path + '.bonus_vs_hp_below.threshold', message: 'O limiar de vida tem de ser uma fração entre 0 e 1.' });
                }
                if (!Number.isFinite(hpMultiplier) || hpMultiplier <= 0) {
                    errors.push({ path: path + '.bonus_vs_hp_below.multiplier', message: 'O multiplicador tem de ser positivo.' });
                }
            }
            if (skill.bonus_vs_elements && typeof skill.bonus_vs_elements === 'object') {
                Object.keys(skill.bonus_vs_elements).forEach(function (elementId) {
                    var multiplier = Number(skill.bonus_vs_elements[elementId]);
                    if (!ELEMENTS.includes(elementId)) {
                        errors.push({ path: path + '.bonus_vs_elements.' + elementId, message: 'Elemento não reconhecido no bónus: ' + elementId });
                    }
                    if (!Number.isFinite(multiplier) || multiplier <= 0) {
                        errors.push({ path: path + '.bonus_vs_elements.' + elementId, message: 'O bónus tem de ser um multiplicador positivo.' });
                    }
                });
            }
            var cost = Number(skill.learning_cost?.experience_points);
            if (!Number.isFinite(cost) || cost < 0) errors.push({ path: path + '.learning_cost.experience_points', message: 'O custo tem de ser zero ou positivo.' });
            ['mana', 'stamina', 'cooldown', 'hp'].forEach(function (key) {
                var value = Number(skill.costs?.[key] ?? 0);
                if (!Number.isFinite(value) || value < 0) {
                    errors.push({ path: path + '.costs.' + key, message: 'O custo de ' + key + ' tem de ser zero ou positivo.' });
                }
            });
            var requirements = skill.learning_requirements?.required_attack_ids || [];
            if (requirements.includes(skill.id)) errors.push({ path: path + '.learning_requirements.required_attack_ids', message: 'Uma skill não pode ser pré-requisito de si própria.' });
            requirements.forEach(function (id) {
                if (!project.skills.some(function (candidate) { return candidate.id === id; })) {
                    errors.push({ path: path + '.learning_requirements.required_attack_ids', message: 'Pré-requisito não encontrado: ' + id });
                }
            });
            var effectIds = new Set();
            (skill.effects || []).forEach(function (effect, index) {
                var effectPath = path + '.effects[' + index + ']';
                if (!effect.effect_id || !effect.effect_id.trim()) errors.push({ path: effectPath + '.effect_id', message: 'Cada efeito precisa de um ID.' });
                else if (effectIds.has(effect.effect_id)) errors.push({ path: effectPath + '.effect_id', message: 'ID de efeito duplicado: ' + effect.effect_id });
                effectIds.add(effect.effect_id);
                if (effect.element_id && !ELEMENTS.includes(effect.element_id)) errors.push({ path: effectPath + '.element_id', message: 'Elemento de efeito não reconhecido: ' + effect.element_id });
                if (effect.polarity && POLARITIES.indexOf(effect.polarity) === -1) {
                    errors.push({ path: effectPath + '.polarity', message: 'A polaridade tem de ser positive, negative ou neutral.' });
                }
                if (effect.turns !== undefined && Number(effect.turns) < 0) {
                    errors.push({ path: effectPath + '.turns', message: 'A duração não pode ser negativa.' });
                }
                if (effect.effect_hit_chance !== undefined) {
                    var chance = Number(effect.effect_hit_chance);
                    if (!Number.isFinite(chance) || chance < 0 || chance > 1) {
                        errors.push({ path: effectPath + '.effect_hit_chance', message: 'A precisão do efeito tem de estar entre 0 e 1.' });
                    }
                }
                ['cleanse', 'dispel'].forEach(function (key) {
                    if (effect[key] === undefined) return;
                    var amount = Number(effect[key]);
                    if (!Number.isFinite(amount) || amount < 0) {
                        errors.push({ path: effectPath + '.' + key, message: '“' + key + '” tem de ser zero ou mais.' });
                    }
                });
                ['cleanse_all', 'dispel_all'].forEach(function (key) {
                    if (effect[key] !== undefined && typeof effect[key] !== 'boolean') {
                        errors.push({ path: effectPath + '.' + key, message: '“' + key + '” tem de ser verdadeiro ou falso.' });
                    }
                });
                if (effect.dispel_status !== undefined && !String(effect.dispel_status).trim()) {
                    errors.push({ path: effectPath + '.dispel_status', message: 'O ID do status a dissipar não pode estar vazio.' });
                }
                if (effect.regen_per_turn && typeof effect.regen_per_turn === 'object') {
                    Object.keys(effect.regen_per_turn).forEach(function (resource) {
                        if (['hp', 'mana', 'stamina'].indexOf(resource) === -1) {
                            errors.push({ path: effectPath + '.regen_per_turn.' + resource, message: 'Recurso desconhecido: ' + resource });
                        }
                        if (Number(effect.regen_per_turn[resource]) < 0) {
                            errors.push({ path: effectPath + '.regen_per_turn.' + resource, message: 'A regeneração por turno não pode ser negativa.' });
                        }
                    });
                }
                if (effect.damage_per_turn !== undefined && Number(effect.damage_per_turn) < 0) {
                    errors.push({ path: effectPath + '.damage_per_turn', message: 'O dano por turno não pode ser negativo.' });
                }
                // Mecânicas de água e gelo: saneamento básico.
                var percentBands = [
                    ['shield.percent_of_max_hp', 0, 100],
                    ['resource_transfer.amount', 1, 999],
                    ['shield.hit_chance', 0, 1],
                    ['cleanse_per_turn.count', 1, 99],
                    ['heal_percent_of_max', 0, 100],
                    ['random_resource_regen.percent', 0, 100],
                    ['random_resource_regen_per_turn.percent', 0, 100],
                    ['spend_trigger.damage', 0, 999],
                    ['spend_trigger.heal_to_source', 0, 999],
                    ['charges.max', 1, 9],
                    ['charges.initial', 1, 9],
                    ['trip_on_action.chance', 0, 1],
                    ['upgrade_vs_status.extra_turns', 0, 9],
                    ['upgrade_vs_status.extra_turns_chance', 0, 1],
                    ['upgrade_vs_status.extra_heal_percent_of_max', 0, 100],
                    ['counter_chance', 0, 1],
                ];
                percentBands.forEach(function (band) {
                    var value = band[0].split('.').reduce(function (node, part) {
                        return node && typeof node === 'object' ? node[part] : undefined;
                    }, effect);
                    if (value === undefined || value === null || value === '') return;
                    var parsed = Number(value);
                    if (!Number.isFinite(parsed) || parsed < band[1] || parsed > band[2]) {
                        errors.push({ path: effectPath + '.' + band[0], message: 'O valor tem de estar entre ' + band[1] + ' e ' + band[2] + '.' });
                    }
                });
                if (effect.element_modulation && typeof effect.element_modulation === 'object') {
                    Object.keys(effect.element_modulation).forEach(function (element) {
                        if (!ELEMENTS.some(function (id) { return id.toLowerCase() === String(element).toLowerCase(); })) {
                            errors.push({ path: effectPath + '.element_modulation.' + element, message: 'Elemento desconhecido: ' + element });
                        }
                        if (!Number.isFinite(Number(effect.element_modulation[element]))) {
                            errors.push({ path: effectPath + '.element_modulation.' + element, message: 'O multiplicador tem de ser um número.' });
                        }
                    });
                }
                if (effect.element_score_shift && typeof effect.element_score_shift === 'object') {
                    Object.keys(effect.element_score_shift).forEach(function (element) {
                        if (!ELEMENTS.some(function (id) { return id.toLowerCase() === String(element).toLowerCase(); })) {
                            errors.push({ path: effectPath + '.element_score_shift.' + element, message: 'Elemento desconhecido: ' + element });
                        }
                        if (!Number.isFinite(Number(effect.element_score_shift[element]))) {
                            errors.push({ path: effectPath + '.element_score_shift.' + element, message: 'O desvio tem de ser um número.' });
                        }
                    });
                }
                if (effect.trip_on_action && typeof effect.trip_on_action === 'object') {
                    ((effect.trip_on_action.actions) || []).forEach(function (kind) {
                        if (PREVENT_ACTIONS.indexOf(kind) === -1) {
                            errors.push({ path: effectPath + '.trip_on_action.actions', message: 'Ação desconhecida: ' + kind });
                        }
                    });
                }
                if (effect.charges && Number(effect.charges.max) < Number(effect.charges.initial || 1)) {
                    errors.push({ path: effectPath + '.charges.max', message: 'As cargas máximas têm de ser pelo menos as iniciais.' });
                }
                if (effect.status_immunities !== undefined) {
                    if (!Array.isArray(effect.status_immunities) || !effect.status_immunities.length) {
                        errors.push({ path: effectPath + '.status_immunities', message: 'A lista de imunidades tem de ter pelo menos um status.' });
                    } else {
                        effect.status_immunities.forEach(function (statusId) {
                            if (!String(statusId).trim()) {
                                errors.push({ path: effectPath + '.status_immunities', message: 'Um ID de status está vazio.' });
                            }
                        });
                    }
                }
                if (effect.prevent_actions !== undefined) {
                    if (!Array.isArray(effect.prevent_actions) || !effect.prevent_actions.length) {
                        errors.push({ path: effectPath + '.prevent_actions', message: 'A lista de ações proibidas tem de ter pelo menos uma entrada.' });
                    } else {
                        effect.prevent_actions.forEach(function (kind) {
                            if (PREVENT_ACTIONS.indexOf(kind) === -1) {
                                warnings.push({ path: effectPath + '.prevent_actions', message: '“' + kind + '” não é um tipo de ação conhecido (' + PREVENT_ACTIONS.join(', ') + ').' });
                            }
                        });
                    }
                }
                ['untargetable', 'heal_block', 'counter', 'prevent_skills'].forEach(function (key) {
                    if (effect[key] !== undefined && typeof effect[key] !== 'boolean') {
                        errors.push({ path: effectPath + '.' + key, message: '“' + key + '” tem de ser verdadeiro ou falso.' });
                    }
                });
                ['confuse', 'removable_by_lux', 'locks_target', 'invert_buffs'].forEach(function (key) {
                    if (effect[key] !== undefined && typeof effect[key] !== 'boolean') {
                        errors.push({ path: effectPath + '.' + key, message: '“' + key + '” tem de ser verdadeiro ou falso.' });
                    }
                });
                ['drain_percent_of_damage', 'confusion_chance', 'heal_on_kill_percent'].forEach(function (key) {
                    if (effect[key] === undefined || effect[key] === null) return;
                    var fraction = Number(effect[key]);
                    if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) {
                        errors.push({ path: effectPath + '.' + key, message: '“' + key + '” tem de ser uma fração entre 0 e 1.' });
                    }
                });
                if (effect.set_phase !== undefined && effect.set_phase !== '' && ['day', 'night'].indexOf(effect.set_phase) === -1) {
                    errors.push({ path: effectPath + '.set_phase', message: 'A fase forçada tem de ser day ou night.' });
                }
                if (effect.phase_rounds !== undefined && effect.phase_rounds !== null) {
                    var forcedRounds = Number(effect.phase_rounds);
                    if (!Number.isInteger(forcedRounds) || forcedRounds < 1) {
                        errors.push({ path: effectPath + '.phase_rounds', message: 'As rondas de fase têm de ser um inteiro de 1 ou mais.' });
                    }
                }
                if (effect.heal_on_kill !== undefined && effect.heal_on_kill !== null) {
                    var killHeal = Number(effect.heal_on_kill);
                    if (!Number.isFinite(killHeal) || killHeal < 0) {
                        errors.push({ path: effectPath + '.heal_on_kill', message: 'A cura por morte tem de ser zero ou mais.' });
                    }
                }
                if (effect.random_debuff !== undefined) {
                    if (!effect.random_debuff || typeof effect.random_debuff !== 'object' || Array.isArray(effect.random_debuff)) {
                        errors.push({ path: effectPath + '.random_debuff', message: 'O debuff aleatório tem de ser um objeto.' });
                    } else {
                        if (effect.random_debuff.count !== undefined && effect.random_debuff.count !== null) {
                            var debuffCount = Number(effect.random_debuff.count);
                            if (!Number.isInteger(debuffCount) || debuffCount < 1) {
                                errors.push({ path: effectPath + '.random_debuff.count', message: 'O número de atributos tem de ser um inteiro de 1 ou mais.' });
                            }
                        }
                        if (effect.random_debuff.amount !== undefined && effect.random_debuff.amount !== null) {
                            var debuffAmount = Number(effect.random_debuff.amount);
                            if (!Number.isFinite(debuffAmount) || debuffAmount <= 0) {
                                errors.push({ path: effectPath + '.random_debuff.amount', message: 'A redução tem de ser maior que zero.' });
                            }
                        }
                        (Array.isArray(effect.random_debuff.stats) ? effect.random_debuff.stats : []).forEach(function (statName) {
                            if (RANDOM_DEBUFF_STATS.indexOf(statName) === -1) {
                                errors.push({ path: effectPath + '.random_debuff.stats', message: 'Atributo desconhecido: ' + statName + ' (' + RANDOM_DEBUFF_STATS.join(', ') + ').' });
                            }
                        });
                    }
                }
                if (effect.random_buff !== undefined) {
                    if (!effect.random_buff || typeof effect.random_buff !== 'object' || Array.isArray(effect.random_buff)) {
                        errors.push({ path: effectPath + '.random_buff', message: 'O buff aleatório tem de ser um objeto.' });
                    } else {
                        if (effect.random_buff.count !== undefined && effect.random_buff.count !== null) {
                            var buffRandomCount = Number(effect.random_buff.count);
                            if (!Number.isInteger(buffRandomCount) || buffRandomCount < 1) {
                                errors.push({ path: effectPath + '.random_buff.count', message: 'O número de atributos tem de ser um inteiro de 1 ou mais.' });
                            }
                        }
                        if (effect.random_buff.amount !== undefined && effect.random_buff.amount !== null) {
                            var buffRandomAmount = Number(effect.random_buff.amount);
                            if (!Number.isFinite(buffRandomAmount) || buffRandomAmount <= 0) {
                                errors.push({ path: effectPath + '.random_buff.amount', message: 'O aumento tem de ser maior que zero.' });
                            }
                        }
                        (Array.isArray(effect.random_buff.stats) ? effect.random_buff.stats : []).forEach(function (statName) {
                            if (RANDOM_DEBUFF_STATS.indexOf(statName) === -1) {
                                errors.push({ path: effectPath + '.random_buff.stats', message: 'Atributo desconhecido: ' + statName + ' (' + RANDOM_DEBUFF_STATS.join(', ') + ').' });
                            }
                        });
                    }
                }
                if (effect.random_targets !== undefined) {
                    if (!effect.random_targets || typeof effect.random_targets !== 'object' || Array.isArray(effect.random_targets)) {
                        errors.push({ path: effectPath + '.random_targets', message: 'O alcance aleatório tem de ser um objeto.' });
                    } else {
                        var randomMin = effect.random_targets.min === undefined || effect.random_targets.min === null
                            ? null : Number(effect.random_targets.min);
                        var randomMax = effect.random_targets.max === undefined || effect.random_targets.max === null
                            ? null : Number(effect.random_targets.max);
                        if (randomMin !== null && (!Number.isInteger(randomMin) || randomMin < 1)) {
                            errors.push({ path: effectPath + '.random_targets.min', message: 'O mínimo tem de ser um inteiro de 1 ou mais.' });
                        }
                        if (randomMax !== null && (!Number.isInteger(randomMax) || randomMax < Math.max(1, randomMin === null ? 1 : randomMin))) {
                            errors.push({ path: effectPath + '.random_targets.max', message: 'O máximo tem de ser um inteiro igual ou acima do mínimo.' });
                        }
                    }
                }
                if (effect.damage_immunities !== undefined) {
                    if (!Array.isArray(effect.damage_immunities)) {
                        errors.push({ path: effectPath + '.damage_immunities', message: 'As imunidades de dano têm de ser uma lista.' });
                    } else {
                        effect.damage_immunities.forEach(function (channel) {
                            if (['physical', 'magical'].indexOf(channel) === -1) {
                                errors.push({ path: effectPath + '.damage_immunities', message: 'Canal de dano desconhecido: ' + channel + ' (só physical ou magical).' });
                            }
                        });
                    }
                }
                if (effect.turn_offset !== undefined && !Number.isFinite(Number(effect.turn_offset))) {
                    errors.push({ path: effectPath + '.turn_offset', message: 'O deslocamento da ordem de turno tem de ser um número.' });
                }
                if (effect.cooldown_tick !== undefined && Number(effect.cooldown_tick) < 0) {
                    errors.push({ path: effectPath + '.cooldown_tick', message: 'A redução de cooldown não pode ser negativa.' });
                }
                if (effect.self_damage_per_target !== undefined && Number(effect.self_damage_per_target) < 0) {
                    errors.push({ path: effectPath + '.self_damage_per_target', message: 'O custo por alvo não pode ser negativo.' });
                }
                if (effect.drain_to !== undefined && ['target', 'caster'].indexOf(effect.drain_to) === -1) {
                    errors.push({ path: effectPath + '.drain_to', message: 'O destino do dreno tem de ser “target” ou “caster”.' });
                }
                if (effect.deferred_damage && typeof effect.deferred_damage === 'object') {
                    var deferredAmount = Number(effect.deferred_damage.amount);
                    var deferredTurns = Number(effect.deferred_damage.after_turns);
                    if (!Number.isFinite(deferredAmount) || deferredAmount < 0) {
                        errors.push({ path: effectPath + '.deferred_damage.amount', message: 'O dano atrasado tem de ter um valor.' });
                    }
                    if (!Number.isFinite(deferredTurns) || deferredTurns < 1) {
                        errors.push({ path: effectPath + '.deferred_damage.after_turns', message: 'O dano atrasado tem de dizer em quantos turnos cai.' });
                    }
                }
                if (effect.echo && typeof effect.echo === 'object') {
                    var echoMultiplier = Number(effect.echo.multiplier);
                    if (!Number.isFinite(echoMultiplier) || echoMultiplier <= 0) {
                        errors.push({ path: effectPath + '.echo.multiplier', message: 'O multiplicador da repetição tem de ser positivo.' });
                    }
                }
                if (effect.move && typeof effect.move === 'object') {
                    if (['target', 'self'].indexOf(effect.move.who) === -1) {
                        errors.push({ path: effectPath + '.move.who', message: 'A posição tem de dizer quem se move: “target” ou “self”.' });
                    }
                    if (['front', 'rear', 'other'].indexOf(effect.move.to_line) === -1) {
                        errors.push({ path: effectPath + '.move.to_line', message: 'A linha de destino tem de ser front, rear ou other.' });
                    }
                }
                if (effect.deferred_cost && typeof effect.deferred_cost === 'object') {
                    var deferredCost = Number(effect.deferred_cost.hp);
                    if (!Number.isFinite(deferredCost) || deferredCost < 0) {
                        errors.push({ path: effectPath + '.deferred_cost.hp', message: 'O custo diferido tem de ter um valor.' });
                    }
                }
                if (effect.self_upkeep && typeof effect.self_upkeep === 'object') {
                    Object.keys(effect.self_upkeep).forEach(function (resource) {
                        if (['hp', 'mana', 'stamina'].indexOf(resource) === -1) {
                            errors.push({ path: effectPath + '.self_upkeep.' + resource, message: 'Recurso desconhecido: ' + resource });
                        }
                        if (Number(effect.self_upkeep[resource]) < 0) {
                            errors.push({ path: effectPath + '.self_upkeep.' + resource, message: 'A manutenção não pode ser negativa.' });
                        }
                    });
                }
                if (effect.rewind !== undefined) {
                    if (!effect.rewind || typeof effect.rewind !== 'object' || Array.isArray(effect.rewind)) {
                        errors.push({ path: effectPath + '.rewind', message: 'O retrocesso tem de ser um objeto.' });
                    } else {
                        if (effect.rewind.turns !== undefined && effect.rewind.turns !== null) {
                            var rewindTurns = Number(effect.rewind.turns);
                            if (!Number.isFinite(rewindTurns) || rewindTurns < 0) {
                                errors.push({ path: effectPath + '.rewind.turns', message: 'O retrocesso tem de ser de 0 (até ao início da luta) ou mais turnos.' });
                            }
                        }
                        if (effect.rewind.resources !== undefined) {
                            if (!Array.isArray(effect.rewind.resources)) {
                                errors.push({ path: effectPath + '.rewind.resources', message: 'Os recursos têm de ser uma lista.' });
                            } else {
                                effect.rewind.resources.forEach(function (resource) {
                                    if (['hp', 'mana', 'stamina'].indexOf(resource) === -1) {
                                        errors.push({ path: effectPath + '.rewind.resources', message: 'Recurso desconhecido: ' + resource });
                                    }
                                });
                            }
                        }
                        if (effect.rewind.cleanse !== undefined && typeof effect.rewind.cleanse !== 'boolean') {
                            errors.push({ path: effectPath + '.rewind.cleanse', message: '“cleanse” tem de ser verdadeiro ou falso.' });
                        }
                    }
                }
                ['buff', 'debuff'].forEach(function (key) {
                    var stats = effect[key];
                    if (!stats || typeof stats !== 'object') return;
                    Object.keys(stats).forEach(function (statName) {
                        if (STAT_NAMES.indexOf(statName) === -1) {
                            warnings.push({ path: effectPath + '.' + key + '.' + statName, message: 'Atributo desconhecido: ' + statName });
                        }
                        if (!Number.isFinite(Number(stats[statName]))) {
                            errors.push({ path: effectPath + '.' + key + '.' + statName, message: 'O valor do atributo tem de ser numérico.' });
                        }
                    });
                });
                // Vento (caeli): condições, atraso de turno, movimentos reativos.
                if (effect.condition !== undefined) {
                    if (!effect.condition || typeof effect.condition !== 'object' || Array.isArray(effect.condition)) {
                        errors.push({ path: effectPath + '.condition', message: 'A condição tem de ser um objeto.' });
                    } else {
                        ['requires_pending', 'requires_acted'].forEach(function (flag) {
                            if (effect.condition[flag] !== undefined && typeof effect.condition[flag] !== 'boolean') {
                                errors.push({ path: effectPath + '.condition.' + flag, message: '“' + flag + '” tem de ser verdadeiro ou falso.' });
                            }
                        });
                        if (effect.condition.target_line !== undefined && effect.condition.target_line !== ''
                            && ['front', 'rear'].indexOf(effect.condition.target_line) === -1) {
                            errors.push({ path: effectPath + '.condition.target_line', message: 'A linha da condição tem de ser front ou rear.' });
                        }
                        if (effect.condition.requires_no_space !== undefined && effect.condition.requires_no_space !== ''
                            && ['front', 'rear'].indexOf(effect.condition.requires_no_space) === -1) {
                            errors.push({ path: effectPath + '.condition.requires_no_space', message: 'A linha cheia da condição tem de ser front ou rear.' });
                        }
                        if (!effect.condition.requires_pending && !effect.condition.requires_acted
                            && !String(effect.condition.target_line || '').trim()
                            && !String(effect.condition.requires_no_space || '').trim()) {
                            warnings.push({ path: effectPath + '.condition', message: 'Condição sem cláusulas — o motor ignora-a. Apaga-a.' });
                        }
                    }
                }
                if (effect.turn_postpone !== undefined) {
                    if (!effect.turn_postpone || typeof effect.turn_postpone !== 'object' || Array.isArray(effect.turn_postpone)) {
                        errors.push({ path: effectPath + '.turn_postpone', message: 'O atraso de turno tem de ser um objeto.' });
                    } else {
                        if (effect.turn_postpone.slots !== undefined && effect.turn_postpone.slots !== null) {
                            var postponeSlots = Number(effect.turn_postpone.slots);
                            if (!Number.isInteger(postponeSlots) || postponeSlots < 1) {
                                errors.push({ path: effectPath + '.turn_postpone.slots', message: 'Os espaços de atraso têm de ser um inteiro de 1 ou mais.' });
                            }
                        }
                        if (effect.turn_postpone.per_speed_advantage !== undefined && effect.turn_postpone.per_speed_advantage !== null) {
                            var postponeAdvantage = Number(effect.turn_postpone.per_speed_advantage);
                            if (!Number.isInteger(postponeAdvantage) || postponeAdvantage < 1) {
                                errors.push({ path: effectPath + '.turn_postpone.per_speed_advantage', message: 'A vantagem de velocidade tem de ser um inteiro de 1 ou mais.' });
                            }
                        }
                        if (effect.turn_postpone.condition !== undefined
                            && (!effect.turn_postpone.condition || typeof effect.turn_postpone.condition !== 'object')) {
                            errors.push({ path: effectPath + '.turn_postpone.condition', message: 'A condição do atraso tem de ser um objeto.' });
                        }
                    }
                }
                if (effect.lane_change_free !== undefined && typeof effect.lane_change_free !== 'boolean') {
                    errors.push({ path: effectPath + '.lane_change_free', message: '“lane_change_free” tem de ser verdadeiro ou falso.' });
                }
                if (effect.on_miss_move !== undefined) {
                    if (!effect.on_miss_move || typeof effect.on_miss_move !== 'object' || Array.isArray(effect.on_miss_move)) {
                        errors.push({ path: effectPath + '.on_miss_move', message: 'O movimento ao falhar tem de ser um objeto.' });
                    } else {
                        if (effect.on_miss_move.who !== undefined && ['target', 'self'].indexOf(effect.on_miss_move.who) === -1) {
                            errors.push({ path: effectPath + '.on_miss_move.who', message: 'A reação tem de dizer quem se move: “target” ou “self”.' });
                        }
                        if (effect.on_miss_move.to_line !== undefined && ['front', 'rear', 'other'].indexOf(effect.on_miss_move.to_line) === -1) {
                            errors.push({ path: effectPath + '.on_miss_move.to_line', message: 'A linha de destino tem de ser front, rear ou other.' });
                        }
                        if (effect.on_miss_move.break_after !== undefined && typeof effect.on_miss_move.break_after !== 'boolean') {
                            errors.push({ path: effectPath + '.on_miss_move.break_after', message: '“break_after” tem de ser verdadeiro ou falso.' });
                        }
                    }
                }
                if (effect.expires !== undefined && effect.expires !== ''
                    && ['turn_start', 'turn_end', 'round_end'].indexOf(effect.expires) === -1) {
                    errors.push({ path: effectPath + '.expires', message: 'O modo de expiração tem de ser turn_start, turn_end ou round_end.' });
                }
                // Céu (caeli Sky): clima, projéteis e véu.
                if (effect.weather !== undefined) {
                    if (!effect.weather || typeof effect.weather !== 'object' || Array.isArray(effect.weather)) {
                        errors.push({ path: effectPath + '.weather', message: 'O clima tem de ser um objeto.' });
                    } else {
                        if (effect.weather.rounds !== undefined && effect.weather.rounds !== null) {
                            var weatherRounds = Number(effect.weather.rounds);
                            if (!Number.isInteger(weatherRounds) || weatherRounds < 0) {
                                errors.push({ path: effectPath + '.weather.rounds', message: 'As rondas de clima têm de ser um inteiro de zero ou mais.' });
                            }
                        }
                        if (effect.weather.chip_damage !== undefined && Number(effect.weather.chip_damage) < 0) {
                            errors.push({ path: effectPath + '.weather.chip_damage', message: 'O dano por ronda do clima não pode ser negativo.' });
                        }
                        if (effect.weather.element_effect_multipliers !== undefined) {
                            if (!effect.weather.element_effect_multipliers || typeof effect.weather.element_effect_multipliers !== 'object') {
                                errors.push({ path: effectPath + '.weather.element_effect_multipliers', message: 'The multipliers must be an object.' });
                            } else {
                                Object.keys(effect.weather.element_effect_multipliers).forEach(function (element) {
                                    if (!ELEMENTS.includes(element)) {
                                        errors.push({ path: effectPath + '.weather.element_effect_multipliers.' + element, message: 'Elemento desconhecido: ' + element });
                                    }
                                    if (!Number.isFinite(Number(effect.weather.element_effect_multipliers[element]))) {
                                        errors.push({ path: effectPath + '.weather.element_effect_multipliers.' + element, message: 'O multiplicador tem de ser um número.' });
                                    }
                                });
                            }
                        }
                    }
                }
                if (effect.element_power !== undefined) {
                    if (!effect.element_power || typeof effect.element_power !== 'object' || Array.isArray(effect.element_power)) {
                        errors.push({ path: effectPath + '.element_power', message: 'O reforço por elemento tem de ser um objeto elemento → multiplicador.' });
                    } else {
                        Object.keys(effect.element_power).forEach(function (element) {
                            if (!ELEMENTS.includes(element)) {
                                errors.push({ path: effectPath + '.element_power.' + element, message: 'Elemento desconhecido: ' + element });
                            }
                            if (!Number.isFinite(Number(effect.element_power[element]))) {
                                errors.push({ path: effectPath + '.element_power.' + element, message: 'O multiplicador tem de ser um número.' });
                            }
                        });
                    }
                }
                if (effect.projectile_accuracy !== undefined) {
                    if (!effect.projectile_accuracy || typeof effect.projectile_accuracy !== 'object' || Array.isArray(effect.projectile_accuracy)) {
                        errors.push({ path: effectPath + '.projectile_accuracy', message: 'A mira de projéteis tem de ser um objeto.' });
                    } else {
                        var sightAmount = Number(effect.projectile_accuracy.amount);
                        if (!Number.isFinite(sightAmount) || sightAmount <= 0) {
                            errors.push({ path: effectPath + '.projectile_accuracy.amount', message: 'O ganho de precisão tem de ser maior que zero.' });
                        }
                        if (effect.projectile_accuracy.vs_lane !== undefined && effect.projectile_accuracy.vs_lane !== ''
                            && ['front', 'rear'].indexOf(effect.projectile_accuracy.vs_lane) === -1) {
                            errors.push({ path: effectPath + '.projectile_accuracy.vs_lane', message: 'A linha alvo da mira tem de ser front ou rear.' });
                        }
                    }
                }
                if (effect.projectile_mark !== undefined) {
                    if (!effect.projectile_mark || typeof effect.projectile_mark !== 'object' || Array.isArray(effect.projectile_mark)) {
                        errors.push({ path: effectPath + '.projectile_mark', message: 'A marca de projéteis tem de ser um objeto.' });
                    } else if (!Number.isFinite(Number(effect.projectile_mark.accuracy)) || Number(effect.projectile_mark.accuracy) <= 0) {
                        errors.push({ path: effectPath + '.projectile_mark.accuracy', message: 'O ganho de precisão contra o portador tem de ser maior que zero.' });
                    }
                }
                if (effect.ranged_evasion !== undefined && effect.ranged_evasion !== null) {
                    var veilAmount = Number(effect.ranged_evasion);
                    if (!Number.isFinite(veilAmount) || veilAmount <= 0) {
                        errors.push({ path: effectPath + '.ranged_evasion', message: 'A esquiva contra projéteis tem de ser maior que zero.' });
                    }
                }
                if (effect.projectile_reroll !== undefined) {
                    if (!effect.projectile_reroll || typeof effect.projectile_reroll !== 'object' || Array.isArray(effect.projectile_reroll)) {
                        errors.push({ path: effectPath + '.projectile_reroll', message: 'A segunda chance tem de ser um objeto.' });
                    } else {
                        var rerollPerTurn = Number(effect.projectile_reroll.per_turn ?? 1);
                        if (!Number.isInteger(rerollPerTurn) || rerollPerTurn < 1 || rerollPerTurn > 3) {
                            errors.push({ path: effectPath + '.projectile_reroll.per_turn', message: 'As repetições por ronda têm de ser um inteiro entre 1 e 3.' });
                        }
                    }
                }
            });
        });

        var visiting = new Set();
        var visited = new Set();
        var cycles = new Set();
        function visit(id, chain) {
            if (visiting.has(id)) {
                chain.slice(chain.indexOf(id)).forEach(function (cycleId) { cycles.add(cycleId); });
                return;
            }
            if (visited.has(id)) return;
            var skill = byId.get(id);
            if (!skill) return;
            visiting.add(id);
            (skill.learning_requirements?.required_attack_ids || []).forEach(function (requiredId) { visit(requiredId, chain.concat(id)); });
            visiting.delete(id);
            visited.add(id);
        }
        project.skills.forEach(function (skill) { visit(skill.id, []); });
        cycles.forEach(function (id) { errors.push({ path: 'skills.' + id + '.learning_requirements.required_attack_ids', message: 'Esta dependência faz parte de um ciclo global.' }); });
        return { errors: errors, warnings: warnings };
    }

    function load() {
        try {
            var raw = localStorage.getItem(KEY);
            if (raw) return normalize(JSON.parse(raw));
            // Migrate the first mockup's local-only draft once, stripping editor fields.
            var legacy = localStorage.getItem('galatime.skill-forger.draft.v1');
            return legacy ? normalize(JSON.parse(legacy)) : demoProject();
        } catch (error) { return demoProject(); }
    }

    function save(project) {
        try { localStorage.setItem(KEY, JSON.stringify(normalize(project))); return true; }
        catch (error) { return false; }
    }

    root.SkillForgerModel = {
        KEY: KEY,
        ELEMENTS: ELEMENTS,
        POLARITIES: POLARITIES,
        SKILL_KINDS: SKILL_KINDS,
        PREVENT_ACTIONS: PREVENT_ACTIONS,
        STAT_NAMES: STAT_NAMES,
        STAT_LABELS: STAT_LABELS,
        RANDOM_DEBUFF_STATS: RANDOM_DEBUFF_STATS,
        PATTERN_STATUS_NAMES: PATTERN_STATUS_NAMES,
        TEMPLATES: TEMPLATES,
        clone: clone,
        slug: slug,
        emptyProject: emptyProject,
        demoProject: demoProject,
        makeSkill: makeSkill,
        makeEffect: makeEffect,
        patternStatusName: patternStatusName,
        describeSkill: describeSkill,
        readPowerValue: readPowerValue,
        elementLabel: elementLabel,
        ensureTree: ensureTree,
        layout: layout,
        setPosition: setPosition,
        position: position,
        ensurePositions: ensurePositions,
        normalize: normalize,
        normalizeSkill: normalizeSkill,
        cleanEffect: cleanEffect,
        calculatePath: calculatePath,
        validate: validate,
        load: load,
        save: save,
    };
})(window);
