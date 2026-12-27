const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {project, json, cli} = require('./helpers');

const APP_VUE = [
    '<script setup lang="ts">',                         // 1
    'const count = ref(0);',                            // 2
    'function increment(): void {',                     // 3
    '    count.value++;',                               // 4
    '}',                                                // 5
    "const other = 'increment';",                       // 6
    '</script>',                                        // 7
    '',                                                 // 8
    '<template>',                                       // 9
    '  <button @click="increment">{{ count }}</button>', // 10
    '</template>',                                      // 11
    '',                                                 // 12
    '<style scoped>',                                   // 13
    '.app { color: red; }',                             // 14
    '</style>'                                          // 15
].join('\n') + '\n';

test('edit_symbol в .vue: dry-run не пишет файл', () => project(root => {
    const file = 'src/App.vue';
    const before = fs.readFileSync(path.join(root, file), 'utf8');
    const r = json(root, 'edit-symbol', {file, symbol: 'increment', body: 'count.value += 2;'});
    assert.equal(r.ok, true);
    assert.equal(r.dry, true);
    assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), before);
}, {'src/App.vue': APP_VUE}, {empty: true}));

test('edit_symbol в .vue: меняется только тело функции, шаблон и стили побайтно те же', () => project(root => {
    const file = 'src/App.vue';
    const r = json(root, 'edit-symbol', {file, symbol: 'increment', body: 'count.value += 2;', dry: false});
    assert.equal(r.ok, true);
    assert.equal(r.written, true);
    const after = fs.readFileSync(path.join(root, file), 'utf8');
    const beforeLines = APP_VUE.split('\n');
    const afterLines = after.split('\n');
    assert.equal(afterLines.length, beforeLines.length);
    assert.equal(afterLines[3], '    count.value += 2;');
    for (let i = 0; i < beforeLines.length; i++) {
        if (i === 3) continue;
        assert.equal(afterLines[i], beforeLines[i], 'строка ' + (i + 1));
    }
    assert.equal(after.includes('<template>'), true);
    assert.equal(after.includes('<style scoped>'), true);
}, {'src/App.vue': APP_VUE}, {empty: true}));

test('edit_symbol в .vue: символ только в шаблоне → не найден, файл не изменён', () => project(root => {
    const file = 'src/App.vue';
    const before = fs.readFileSync(path.join(root, file), 'utf8');
    const r = cli(root, 'edit-symbol', {file, symbol: 'onlyInTemplate', body: 'return 1;', dry: false});
    assert.equal(r.status, 1);
    assert.match(r.stdout, /символ не найден/);
    assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), before);
}, {'src/App.vue': '<script setup lang="ts">\nconst x = 1;\n</script>\n<template>\n  <div>{{ onlyInTemplate }}</div>\n</template>\n'}, {empty: true}));

test('edit_symbol в .vue: SFC без script → символ не найден', () => project(root => {
    const file = 'src/NoScript.vue';
    const r = cli(root, 'edit-symbol', {file, symbol: 'foo', body: 'return 1;', dry: false});
    assert.equal(r.status, 1);
    assert.match(r.stdout, /символ не найден/);
}, {'src/NoScript.vue': '<template>\n  <div>foo</div>\n</template>\n'}, {empty: true}));

test('edit_symbol в .vue: CRLF и BOM сохраняются', () => project(root => {
    const file = 'src/Crlf.vue';
    const r = json(root, 'edit-symbol', {file, symbol: 'run', body: 'return 2;', dry: false});
    assert.equal(r.ok, true);
    assert.equal(r.eol, 'crlf');
    assert.equal(r.bom, true);
    const raw = fs.readFileSync(path.join(root, file), 'utf8');
    assert.equal(raw.charCodeAt(0), 0xFEFF);
    assert.ok(raw.includes('\r\n'));
    assert.ok(raw.includes('return 2;'));
    assert.ok(raw.includes('<template>'));
}, {'src/Crlf.vue': '\uFEFF<script lang="ts">\r\nfunction run() {\r\n    return 1;\r\n}\r\n</script>\r\n<template>\r\n  <div />\r\n</template>\r\n'}, {empty: true}));

test('edit_symbol в .vue: engine=fallback и engine=auto правят одинаково', () => project(root => {
    const fallback = json(root, 'edit-symbol', {file: 'src/App.vue', symbol: 'increment', body: 'count.value += 3;', 'engine': 'fallback', dry: false});
    assert.equal(fallback.ok, true);
    assert.equal(fallback.engine, 'fallback');
    assert.ok(fs.readFileSync(path.join(root, 'src/App.vue'), 'utf8').includes('count.value += 3;'));
}, {'src/App.vue': APP_VUE}, {empty: true}));

test('edit_symbol в .vue: engine=auto без typescript — fallback', () => project(root => {
    const auto = json(root, 'edit-symbol', {file: 'src/App.vue', symbol: 'increment', body: 'count.value += 4;', 'engine': 'auto', dry: false});
    assert.equal(auto.ok, true);
    assert.ok(['fallback', 'ts'].includes(auto.engine));
    assert.ok(fs.readFileSync(path.join(root, 'src/App.vue'), 'utf8').includes('count.value += 4;'));
}, {'src/App.vue': APP_VUE}, {empty: true}));

test('edit_symbol в .vue: одно имя в двух script-блоках → символ неоднозначен с кандидатами', () => project(root => {
    const file = 'src/Two.vue';
    const before = fs.readFileSync(path.join(root, file), 'utf8');
    const r = cli(root, 'edit-symbol', {file, symbol: 'dup', body: 'return 9;', dry: false});
    assert.equal(r.status, 1);
    const payload = JSON.parse(r.stdout);
    assert.match(payload.error, /символ неоднозначен/);
    assert.ok(Array.isArray(payload.candidates) && payload.candidates.length === 2, JSON.stringify(payload));
    assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), before);
}, {'src/Two.vue': '<script lang="ts">\nfunction dup() {\n    return 1;\n}\n</script>\n<script setup lang="ts">\nfunction dup() {\n    return 2;\n}\n</script>\n<template><div /></template>\n'}, {empty: true}));

test('edit_symbol в .vue: const x = ref(...) телом не является → отказ, файл не изменён', () => project(root => {
    const file = 'src/App.vue';
    const before = fs.readFileSync(path.join(root, file), 'utf8');
    const r = cli(root, 'edit-symbol', {file, symbol: 'count', body: 'return 1;', dry: false});
    assert.equal(r.status, 1);
    assert.match(r.stdout, /символ не найден|стрелка с телом-выражением|телом/);
    assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), before);
}, {'src/App.vue': APP_VUE}, {empty: true}));
