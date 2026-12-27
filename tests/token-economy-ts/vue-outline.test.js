const test = require('node:test');
const assert = require('node:assert/strict');
const {project, json, cli} = require('./helpers');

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

const outline = (root, file, args = {}) => json(root, 'symbol-index', {file, ...args});

test('outline .vue: ответ Приложения Г на фикстуре', () => project(root => {
    const result = outline(root, 'src/App.vue');
    assert.equal(result.file, 'src/App.vue');
    assert.equal(result.lines, 22);
    assert.equal(result.count, 5);
    assert.equal(result.lang, 'ts');
    assert.equal('truncated' in result, false);
    assert.equal(result.outline, [
        '  L   1  [script] <script setup lang="ts">  L1-8',
        '  L   4  [const] count',
        '  L   5  [function] increment',
        '  L  10  [template] <template>  L10-17',
        '  L  19  [style] <style scoped>  L19-21'
    ].join('\n'));
}, {'src/App.vue': APP_VUE}, {empty: true}));

test('outline .vue: compact=1 — блоки L<start>-<end> и объявления без выравнивания', () => project(root => {
    const result = outline(root, 'src/App.vue', {compact: '1'});
    assert.equal(result.lang, 'ts');
    assert.equal(result.count, 5);
    assert.equal(result.outline, [
        'L1-8 [script] <script setup lang="ts">',
        'L4 [const] count',
        'L5-7 [function] increment',
        'L10-17 [template] <template>',
        'L19-21 [style] <style scoped>'
    ].join('\n'));
}, {'src/App.vue': APP_VUE}, {empty: true}));

test('outline .vue: Options API без setup — только объявления parseSymbols, без const', () => project(root => {
    const result = outline(root, 'Counter.vue');
    assert.equal(result.lang, 'ts');
    assert.equal(result.outline, [
        '  L   1  [script] <script lang="ts">  L1-13',
        '  L   4  [function] helper',
        '  L  14  [template] <template>  L14-16'
    ].join('\n'));
}, {'Counter.vue': [
    '<script lang="ts">',
    "import {defineComponent} from 'vue';",
    "const NAME = 'Counter';",
    'function helper(): number {',
    '    return 1;',
    '}',
    'export default defineComponent({',
    '    name: NAME,',
    '    methods: {',
    '        increment() {}',
    '    }',
    '});',
    '</script>',
    '<template>',
    '  <div>{{ NAME }}</div>',
    '</template>'
].join('\n') + '\n'}, {empty: true}));

test('outline .vue: без <template> — только блоки скрипта', () => project(root => {
    const result = outline(root, 'NoTemplate.vue');
    assert.equal(result.lang, 'ts');
    assert.equal(result.outline, [
        '  L   1  [script] <script setup lang="ts">  L1-3',
        '  L   2  [const] x',
        '  L   4  [style] <style>  L4-6'
    ].join('\n'));
}, {'NoTemplate.vue': [
    '<script setup lang="ts">',
    'const x = 1;',
    '</script>',
    '<style>',
    '.x { color: red; }',
    '</style>'
].join('\n') + '\n'}, {empty: true}));

test('outline .vue: без <script> — блоки, lang js, объявлений нет', () => project(root => {
    const result = outline(root, 'OnlyTemplate.vue');
    assert.equal(result.lang, 'js');
    assert.equal(result.count, 1);
    assert.equal(result.outline, '  L   1  [template] <template>  L1-3');
    const empty = outline(root, 'Empty.vue');
    assert.equal(empty.lang, 'js');
    assert.equal(empty.count, 0);
    assert.equal(empty.outline, '(объявления не найдены)');
}, {
    'OnlyTemplate.vue': '<template>\n  <div />\n</template>\n',
    'Empty.vue': '\n'
}, {empty: true}));

test('outline .vue: lang=tsx и макросы define* в <script setup>', () => project(root => {
    const result = outline(root, 'Panel.vue');
    assert.equal(result.lang, 'tsx');
    assert.equal(result.outline, [
        '  L   1  [script] <script setup lang="tsx">  L1-10',
        '  L   2  [macro] defineProps',
        '  L   3  [macro] defineEmits',
        '  L   4  [macro] defineExpose',
        '  L   5  [macro] defineOptions',
        '  L   6  [macro] defineSlots',
        '  L   7  [let] count',
        '  L   8  [var] label',
        '  L   9  [const] view',
        '  L  11  [template] <template>  L11-13'
    ].join('\n'));
}, {'Panel.vue': [
    '<script setup lang="tsx">',
    'defineProps<{ title: string }>();',
    'defineEmits<{(e: "close"): void}>();',
    'defineExpose({open: true});',
    "defineOptions({name: 'Panel'});",
    'defineSlots<{default(): unknown}>();',
    'let count = 0;',
    'var label = "x";',
    'const view = <div>hi</div>;',
    '</script>',
    '<template>',
    '  <div />',
    '</template>'
].join('\n') + '\n'}, {empty: true}));

test('outline .vue: const-стрелка не дублируется и вложенные объявления не добавляются', () => project(root => {
    const result = outline(root, 'Dedup.vue');
    assert.equal(result.outline, [
        '  L   1  [script] <script setup lang="ts">  L1-10',
        '  L   2  [function] arrow()',
        '  L   3  [function] handler(x: number)'
    ].join('\n'));
    assert.doesNotMatch(result.outline, /inner|nested/);
}, {'Dedup.vue': [
    '<script setup lang="ts">',
    'const arrow = () => 1;',
    'const handler = async (x: number) => {',
    '    const inner = x + 1;',
    '    return inner;',
    '};',
    'if (true) {',
    '    const nested = 1;',
    '}',
    '</script>'
].join('\n') + '\n'}, {empty: true}));

test('outline .vue: закомментированный блок в корне не попадает в блоки и объявления', () => project(root => {
    const result = outline(root, 'Commented.vue');
    assert.equal(result.lang, 'ts');
    assert.equal(result.count, 3);
    assert.equal(result.outline, [
        '  L   3  [script] <script setup lang="ts">  L3-5',
        '  L   4  [const] real',
        '  L   6  [template] <template>  L6-8'
    ].join('\n'));
    assert.doesNotMatch(result.outline, /fake/);
}, {'Commented.vue': [
    '<!-- <script>const fake = 1;</script> -->',
    '<!-- <template><i>fake</i></template> -->',
    '<script setup lang="ts">',
    'const real = 1;',
    '</script>',
    '<template>',
    '  <div />',
    '</template>'
].join('\n') + '\n'}, {empty: true}));

test('outline .vue: limit применяется к общему списку строк и даёт truncated', () => project(root => {
    const two = outline(root, 'src/App.vue', {limit: '2'});
    assert.equal(two.count, 5);
    assert.equal(two.truncated, true);
    assert.equal(two.outline, [
        '  L   1  [script] <script setup lang="ts">  L1-8',
        '  L   4  [const] count'
    ].join('\n'));
    const one = outline(root, 'src/App.vue', {limit: '1'});
    assert.equal(one.count, 5);
    assert.equal(one.truncated, true);
    assert.equal(one.outline, '  L   1  [script] <script setup lang="ts">  L1-8');
    const all = outline(root, 'src/App.vue', {limit: '5'});
    assert.equal(all.count, 5);
    assert.equal('truncated' in all, false);
}, {'src/App.vue': APP_VUE}, {empty: true}));

test('outline batch: .vue и .ts вместе, ошибки по отсутствующему файлу', () => project(root => {
    const result = json(root, 'symbol-index', {requests: JSON.stringify([
        {file: 'src/App.vue'},
        {file: 'src/main.ts'},
        {file: 'src/missing.vue'}
    ])});
    assert.equal(result.batch, true);
    assert.equal(result.total, 3);
    assert.equal(result.failed, 1);
    assert.equal(result.results[0].index, 0);
    assert.equal(result.results[0].lang, 'ts');
    assert.match(result.results[0].outline, /\[script\] <script setup lang="ts">/);
    assert.equal(result.results[1].index, 1);
    assert.equal('lang' in result.results[1], false);
    assert.match(result.results[1].outline, /\[function\] main/);
    assert.ok(result.results[2].error);
}, {
    'src/App.vue': APP_VUE,
    'src/main.ts': 'export function main() {}\n'
}, {empty: true}));

test('outline .ts: ответ без поля lang, как раньше', () => project(root => {
    const result = outline(root, 'src/a.ts');
    assert.equal('lang' in result, false);
    assert.deepEqual(result, {
        file: 'src/a.ts',
        lines: 4,
        count: 2,
        outline: '  L   1  [class] A\n  L   2  [method] m()'
    });
}, {'src/a.ts': 'export class A {\n  m() { return 1; }\n}\n'}, {empty: true}));

test('outline .vue: не-исходниковое расширение по-прежнему отклоняется', () => project(root => {
    const result = cli(root, 'symbol-index', {file: 'README.md'});
    assert.equal(result.status, 1);
    assert.match(JSON.parse(result.stdout).error, /Исходный файл не найден/);
}, {'README.md': '# doc\n'}, {empty: true}));
