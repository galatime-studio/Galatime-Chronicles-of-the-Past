#!/usr/bin/env node
/**
 * Rebalances skill learning costs (SKP) to a 1-4 quality scale.
 *
 * Quality bands:
 *   1 SP  - base / basic skills (no prerequisites, or authored tier 1)
 *   2 SP  - mediocre / intermediate skills (authored tiers 2-3)
 *   3 SP  - good skills (authored tiers 4-5)
 *   4 SP  - extremely good skills (authored tiers 6+, including capstones)
 *
 * The evaluation reads each skill's authored `learning_cost.experience_points`
 * quality ladder as the quality signal, with the prerequisite-free roots forced
 * into the base band. It preserves every file's formatting, comments and line
 * endings, changing only the `experience_points` number.
 *
 * Usage:
 *   node apps/desktop/tools/rebalance-skill-sp.mjs [--dry-run] [--verbose]
 *
 * Safe to re-run: if every skill is already on the 1-4 scale, nothing is written.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SKILLS_DIR = path.resolve(__dirname, '../src/data/combat/skills');

const QUALITY_LABELS = {
    1: 'base/basic',
    2: 'mediocre/intermediate',
    3: 'good',
    4: 'extremely good',
};

const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has('--dry-run');
const VERBOSE = args.has('--verbose');

/**
 * Evaluates a skill's quality band (1-4) from its place in the tree and its
 * authored XP ladder: 1 = basic, 2-3 = mediocre/intermediate, 4-5 = good,
 * 6+ = extremely good. Skills without prerequisites are always base (1).
 */
function evaluateSkillQuality(skill) {
    const prerequisites = skill.learning_requirements?.required_attack_ids ?? [];
    if (prerequisites.length === 0) return 1;

    const authored = Number(skill.learning_cost?.experience_points) || 1;
    if (authored <= 1) return 1;
    if (authored <= 3) return 2;
    if (authored <= 5) return 3;
    return 4;
}

function splitLines(text) {
    return text.split(/(\r\n|\n)/); // keep line endings in the array
}

function rebalanceFile(filePath) {
    const raw = fs.readFileSync(filePath, 'utf8');
    const doc = yaml.load(raw);
    const skills = doc?.skills ?? [];
    if (!skills.length) return { file: path.basename(filePath), skipped: true };

    const alreadyMigrated = skills.every((skill) => {
        const cost = Number(skill.learning_cost?.experience_points) || 0;
        return cost >= 1 && cost <= 4;
    });
    if (alreadyMigrated) {
        return { file: path.basename(filePath), skipped: true, reason: 'already on 1-4 scale', skills };
    }

    const parts = splitLines(raw);
    // Keep track of line start indices in the parts array (content lines are at even indices).
    const lineStartParts = [];
    for (let i = 0; i < parts.length; i += 2) {
        lineStartParts.push({ partIndex: i, text: parts[i] });
    }

    const skillStarts = [];
    for (let i = 0; i < lineStartParts.length; i++) {
        const match = /^  - id:\s*(\S+)\s*$/.exec(lineStartParts[i].text);
        if (match) skillStarts.push({ id: match[1], lineIndex: i });
    }

    if (skillStarts.length !== skills.length) {
        throw new Error(`${filePath}: expected ${skills.length} skills, found ${skillStarts.length} id blocks`);
    }

    const changes = [];
    const tiers = { 1: [], 2: [], 3: [], 4: [] };

    for (let s = 0; s < skillStarts.length; s++) {
        const start = skillStarts[s].lineIndex;
        const end = s + 1 < skillStarts.length ? skillStarts[s + 1].lineIndex : lineStartParts.length;
        const skillId = skillStarts[s].id;
        const skill = skills.find((entry) => entry.id === skillId);
        if (!skill) throw new Error(`${filePath}: skill block '${skillId}' missing from parsed YAML`);

        const oldCost = Number(skill.learning_cost?.experience_points) || 1;
        const newCost = evaluateSkillQuality(skill);
        tiers[newCost].push(skillId);
        changes.push({ id: skillId, name: skill.name, oldCost, newCost });
        if (oldCost === newCost) continue;

        let replaced = false;
        for (let line = start; line < end; line++) {
            const partIndex = lineStartParts[line].partIndex;
            const next = parts[partIndex].replace(
                /(experience_points:\s*)(\d+)/,
                (match, prefix) => {
                    if (replaced) return match;
                    replaced = true;
                    return `${prefix}${newCost}`;
                },
            );
            parts[partIndex] = next;
        }
        if (!replaced) {
            throw new Error(`${filePath}: could not find experience_points for '${skillId}'`);
        }
    }

    const output = parts.join('');
    // Validate the rewritten YAML before writing anything.
    const reparsed = yaml.load(output);
    for (let i = 0; i < skills.length; i++) {
        const expected = changes.find((change) => change.id === reparsed.skills[i].id);
        const actual = Number(reparsed.skills[i].learning_cost?.experience_points);
        if (!expected || actual !== expected.newCost) {
            throw new Error(`${filePath}: validation failed for '${reparsed.skills[i].id}' (got ${actual})`);
        }
    }

    if (!DRY_RUN) fs.writeFileSync(filePath, output, 'utf8');

    return {
        file: path.basename(filePath),
        skipped: false,
        skills,
        changes,
        tiers,
    };
}

function main() {
    const files = fs
        .readdirSync(SKILLS_DIR)
        .filter((name) => name.endsWith('.yaml'))
        .sort();
    if (!files.length) {
        console.error(`No skill YAML files found in ${SKILLS_DIR}`);
        process.exit(1);
    }

    const totals = { 1: 0, 2: 0, 3: 0, 4: 0 };
    const oldTotals = new Map();
    let changedCount = 0;
    let totalSkills = 0;

    for (const file of files) {
        const result = rebalanceFile(path.join(SKILLS_DIR, file));
        if (result.skipped) {
            console.log(`${result.file}: skipped (${result.reason})`);
            continue;
        }
        totalSkills += result.skills.length;
        for (const change of result.changes) {
            oldTotals.set(change.oldCost, (oldTotals.get(change.oldCost) ?? 0) + 1);
            if (change.oldCost !== change.newCost) changedCount++;
            totals[change.newCost]++;
        }

        const tierSummary = [1, 2, 3, 4]
            .map((tier) => `${tier}SP=${result.tiers[tier].length}`)
            .join(', ');
        console.log(`${result.file}: ${result.skills.length} skills -> ${tierSummary}`);

        if (VERBOSE) {
            for (const change of result.changes) {
                console.log(
                    `  ${change.id}: ${change.oldCost} -> ${change.newCost} (${QUALITY_LABELS[change.newCost]})`,
                );
            }
        }
    }

    if (totalSkills === 0) {
        console.log('All skill files are already on the 1-4 SKP scale; nothing to do.');
        return;
    }

    console.log('---');
    console.log(`Mode: ${DRY_RUN ? 'DRY RUN (no files written)' : 'WRITE'}`);
    console.log(`Skills evaluated: ${totalSkills}, changed: ${changedCount}`);
    console.log(
        'Old cost distribution: ' +
            [...oldTotals.entries()]
                .sort((a, b) => a[0] - b[0])
                .map(([cost, count]) => `${cost}x${count}`)
                .join(', '),
    );
    console.log(
        'New quality distribution: ' +
            [1, 2, 3, 4].map((tier) => `${tier}SP(${QUALITY_LABELS[tier]})=${totals[tier]}`).join(', '),
    );
}

main();
