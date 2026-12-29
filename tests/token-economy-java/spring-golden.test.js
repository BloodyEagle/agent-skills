'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { springProject, GOLDEN_OPS, GOLDEN_HEADER } = require('./spring-fixture');

// Эталон «без потерь»: вывод Spring Boot-проекта (фикстура spring-fixture.js) побайтно совпадает с token-economy-java 1.3.3
// (коммит bd95518 — до профиля Quarkus). В фикстуре нет задекларированных исключений, поэтому исключений из сравнения нет.
// Ожидаемый файл снят именно с bd95518; перегенерировать его текущей версией нельзя — расхождение это регрессия.
// Строка integrations: убирается: в ней путь к codegraph, он зависит от машины.
const normalize = (text) => text.replace(/\r\n/g, '\n').split('\n').filter((l) => !l.startsWith('integrations:')).join('\n');

test('spring: эталон «без потерь» — 20 операций совпадают с выводом 1.3.3 побайтно', (t) => {
  const p = springProject(t);
  const actual = GOLDEN_OPS.map((op) => '## ' + op + '\n' + normalize(p.query(...op.split(' ')))).join('\n') + '\n';
  const expected = normalize(fs.readFileSync(path.join(__dirname, 'spring-golden.expected.txt'), 'utf8'));
  assert.equal(GOLDEN_HEADER + actual, expected);
});
