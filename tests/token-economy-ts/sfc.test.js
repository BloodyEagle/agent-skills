const test = require('node:test');
const assert = require('node:assert/strict');
const {parseSfc, foldName} = require('../../skills/token-economy-ts/scripts/lib/sfc');

const APP_VUE = [
    '<script setup lang="ts">',                       // 1
    "import UserCard from './components/UserCard.vue';", // 2
    "import {ref} from 'vue';",                       // 3
    'const count = ref(0);',                          // 4
    'function increment(): void {',                   // 5
    '    count.value++;',                             // 6
    '}',                                              // 7
    '</script>',                                      // 8
    '',                                               // 9
    '<template>',                                     // 10
    '  <!-- <UserCard /> закомментирован -->',        // 11
    '  <UserCard :title="count" />',                  // 12
    '  <user-card />',                                // 13
    '  <template v-if="count > 0">',                  // 14
    '    <UserCard/>',                                // 15
    '  </template>',                                  // 16
    '</template>',                                    // 17
    '',                                               // 18
    '<style scoped>',                                 // 19
    '.app { color: red; }',                           // 20
    '</style>'                                        // 21
].join('\n') + '\n';

test('parseSfc: фикстура — блоки, lang, проекция и шаблон', () => {
    const sfc = parseSfc(APP_VUE);
    assert.equal(sfc.lang, 'ts');
    assert.deepEqual(sfc.blocks.map(b => [b.type, b.startLine, b.endLine]), [
        ['script', 1, 8], ['template', 10, 17], ['style', 19, 21]
    ]);
    assert.equal(sfc.blocks[0].open, '<script setup lang="ts">');
    assert.equal(sfc.blocks[2].open, '<style scoped>');
    assert.equal(sfc.scriptText.length, APP_VUE.length);
    assert.equal(sfc.scriptText.slice(0, 'const count = ref(0);'.length + 255).includes('const count = ref(0);'), true);
    assert.equal(sfc.scriptText.includes('<template>'), false);
    assert.equal(sfc.scriptText.includes('color: red'), false);
    assert.equal(sfc.scriptText.split('\n').length, APP_VUE.split('\n').length);
    assert.equal(sfc.template.startLine, 10);
    assert.equal(sfc.template.endLine, 17);
    assert.equal(sfc.template.contentStartLine, 10);
    assert.equal(sfc.template.text.includes('UserCard /> закомментирован'), false);
    assert.equal(sfc.template.text.includes('<UserCard :title="count" />'), true);
});

test('parseSfc: вложенные template и закомментированный </template> не обрывают блок', () => {
    const text = [
        '<template>',
        '  <!-- </template> -->',
        '  <template v-if="ok">',
        '    <span>a</span>',
        '  </template>',
        '  <template #slot>',
        '    <b>b</b>',
        '  </template>',
        '</template>',
        '<script>const x = 1;</script>'
    ].join('\n');
    const sfc = parseSfc(text);
    assert.deepEqual(sfc.blocks.map(b => [b.type, b.startLine, b.endLine]), [
        ['template', 1, 9], ['script', 10, 10]
    ]);
    assert.equal(sfc.scriptText.includes('const x = 1;'), true);
    assert.equal(sfc.template.text.includes('<span>a</span>'), true);
    assert.equal(sfc.template.text.includes('<b>b</b>'), true);
});

test('parseSfc: комментарий с тегами и закомментированный блок в корне', () => {
    const text = [
        '<!-- <script>const fake = 1;</script> -->',
        '<!-- <template><i>fake</i></template> -->',
        '<script setup lang="ts">',
        '<!-- <div>keep</div> -->',
        'const ok = 1;',
        '</script>',
        '<template>',
        '  <!-- <UserCard /> -->',
        '  <div>real</div>',
        '</template>'
    ].join('\n');
    const sfc = parseSfc(text);
    assert.equal(sfc.blocks.length, 2);
    assert.equal(sfc.blocks[0].type, 'script');
    assert.equal(sfc.blocks[1].type, 'template');
    assert.equal(sfc.scriptText.includes('const fake'), false);
    assert.equal(sfc.scriptText.includes('const ok = 1;'), true);
    assert.equal(sfc.template.text.includes('UserCard'), false);
    assert.equal(sfc.template.text.includes('<div>real</div>'), true);
});

test('parseSfc: script + script setup — обе части в проекции, lang из первого с содержимым', () => {
    const text = [
        '<script lang="ts">',
        'export default {name: "X"};',
        '</script>',
        '<script setup lang="ts">',
        'const y = 2;',
        '</script>'
    ].join('\n');
    const sfc = parseSfc(text);
    assert.equal(sfc.lang, 'ts');
    assert.equal(sfc.blocks.length, 2);
    assert.equal(sfc.scriptText.includes('export default {name: "X"};'), true);
    assert.equal(sfc.scriptText.includes('const y = 2;'), true);
    assert.deepEqual(sfc.scriptLines, [[1, 2], [4, 5]]);
});

test('parseSfc: BOM и CRLF сохраняют длину и номера строк', () => {
    const text = '\uFEFF<script setup lang="ts">\r\nconst a = 1;\r\n</script>\r\n<template>\r\n  <div />\r\n</template>\r\n';
    const sfc = parseSfc(text);
    assert.equal(sfc.scriptText.length, text.slice(1).length);
    assert.equal(sfc.blocks[0].startLine, 1);
    assert.equal(sfc.blocks[0].endLine, 3);
    assert.equal(sfc.blocks[1].startLine, 4);
    assert.equal(sfc.blocks[1].endLine, 6);
    assert.equal(sfc.scriptText.includes('const a = 1;'), true);
});

test('parseSfc: без script, без template, пустой файл', () => {
    const noScript = parseSfc('<template>\n  <div />\n</template>\n');
    assert.equal(noScript.lang, 'js');
    assert.equal(noScript.scriptText.trim(), '');
    assert.equal(noScript.scriptText.length, '<template>\n  <div />\n</template>\n'.length);
    const noTemplate = parseSfc('<script>const x = 1;</script>\n');
    assert.equal(noTemplate.template, null);
    const empty = parseSfc('');
    assert.deepEqual(empty.blocks, []);
    assert.equal(empty.template, null);
});

test('parseSfc: самозакрывающийся блок, незакрытый template, lang без кавычек, tsx', () => {
    const self = parseSfc('<i18n src="./x.json" />\n<script>const x = 1;</script>\n');
    assert.equal(self.blocks[0].type, 'i18n');
    assert.equal(self.blocks[0].startLine, 1);
    assert.equal(self.blocks[0].endLine, 1);
    assert.equal(self.blocks[1].startLine, 2);
    const broken = parseSfc('<template>\n  <div>\n');
    assert.equal(broken.blocks.length, 1);
    assert.equal(broken.blocks[0].endLine, 2);
    const unquoted = parseSfc('<script lang=ts>const x: number = 1;</script>');
    assert.equal(unquoted.lang, 'ts');
    const tsx = parseSfc('<script lang="tsx">const x = <div />;</script>');
    assert.equal(tsx.lang, 'tsx');
});

test('foldName: PascalCase, kebab-case и camelCase сводятся к одному имени', () => {
    assert.equal(foldName('UserCard'), 'usercard');
    assert.equal(foldName('user-card'), 'usercard');
    assert.equal(foldName('userCard'), 'usercard');
});
