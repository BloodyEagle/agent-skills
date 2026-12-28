'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

// Семь новых тестов профиля Quarkus; фикстура quarkus-fixture.js — не *.test.js и в список не входит.
const QUARKUS_TESTS = [
    'quarkus-build.test.js',
    'quarkus-endpoints.test.js',
    'quarkus-beans.test.js',
    'quarkus-entities.test.js',
    'quarkus-listeners.test.js',
    'quarkus-config.test.js',
    'quarkus-docs.test.js',
].sort();

function quarkusTestNames(text) {
    return [...new Set(text.match(/quarkus-[a-z-]+\.test\.js/g) || [])].sort();
}

test('quarkus-docs: SKILL.md указывает профиль Quarkus', () => {
    const skill = read('skills/token-economy-java/SKILL.md');
    assert.ok(skill.includes('references/quarkus.md'), 'SKILL.md должен упоминать references/quarkus.md');
});

test('quarkus-docs: description SKILL.md содержит Quarkus и сохраняет триггеры Java, jv.js, Spring', () => {
    const skill = read('skills/token-economy-java/SKILL.md');
    const line = skill.split('\n').find((l) => l.startsWith('description:'));
    assert.ok(line, 'в SKILL.md нет строки description:');
    for (const trigger of ['Java', 'jv.js', 'Spring', 'Quarkus']) {
        assert.ok(line.includes(trigger), `description должен сохранять триггер "${trigger}"`);
    }
});

test('quarkus-docs: строка Java в таблице стека rules/RULES.md содержит references/quarkus.md', () => {
    const rules = read('rules/RULES.md');
    const row = rules.split('\n').find((l) => l.includes('| Java') && l.includes('token-economy-java'));
    assert.ok(row, 'в rules/RULES.md нет строки Java таблицы стека');
    assert.ok(row.includes('references/quarkus.md'), 'строка Java должна содержать references/quarkus.md');
});

test('quarkus-docs: README скилла перечисляет все семь Quarkus-тестов, EN и RU совпадают', () => {
    const en = quarkusTestNames(read('skills/token-economy-java/README.md'));
    const ru = quarkusTestNames(read('skills/token-economy-java/README.ru.md'));
    assert.deepStrictEqual(en, QUARKUS_TESTS, 'README.md: набор Quarkus-тестов не совпадает с ожидаемым');
    assert.deepStrictEqual(ru, QUARKUS_TESTS, 'README.ru.md: набор Quarkus-тестов не совпадает с ожидаемым');
    assert.deepStrictEqual(ru, en, 'списки тестов в README.md и README.ru.md должны совпадать');
    assert.ok(!en.includes('quarkus-fixture.js'), 'quarkus-fixture.js не должен попадать в список тестов');
});

test('quarkus-docs: references/quarkus.md существует и содержит заголовок профиля', () => {
    const file = path.join(ROOT, 'skills', 'token-economy-java', 'references', 'quarkus.md');
    assert.ok(fs.existsSync(file), 'нет файла references/quarkus.md');
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(text.includes('# token-economy-java: профиль Quarkus'), 'в references/quarkus.md нет заголовка профиля Quarkus');
});
