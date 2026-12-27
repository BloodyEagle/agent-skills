const test = require('node:test');
const assert = require('node:assert/strict');
const {project, json} = require('./helpers');

const VUE_PKG = JSON.stringify({dependencies: {vue: '^3.5.13'}});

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

const USER_CARD_VUE = [
    '<script setup lang="ts">',                       // 1
    "import {ref} from 'vue';",                       // 2
    'defineProps<{ title: number }>();',              // 3
    "const label = ref('x');",                        // 4
    '</script>',                                      // 5
    '<template>',                                     // 6
    '  <button>{{ label }}</button>',                 // 7
    '</template>'                                     // 8
].join('\n') + '\n';

const VUE_FILES = {
    'package.json': VUE_PKG,
    'src/main.ts': "import App from './App.vue';\nconsole.log(App);\n",
    'src/App.vue': APP_VUE,
    'src/components/UserCard.vue': USER_CARD_VUE
};

test('.vue — узел sfc; импорт ./App.vue резолвится без unresolved', () => project(root => {
    const app = json(root, 'graph-tool', {op: 'node', file: 'src/App.vue'});
    assert.equal(app.kind, 'sfc');
    assert.equal(app.loc, 22);
    const main = json(root, 'graph-tool', {op: 'node', file: 'src/main.ts'});
    assert.ok(main.imports.some(item => item.file === 'src/App.vue'), JSON.stringify(main.imports));
    assert.equal(main.unresolved, 0);
    assert.equal(main.completeness.complete, true);
    const stats = json(root, 'graph-tool', {op: 'stats'});
    assert.equal(stats.byKind.sfc, 2);
}, VUE_FILES, {empty: true}));

test('rdeps SFC-компонента ведёт к src/App.vue с полной полнотой', () => project(root => {
    const result = json(root, 'graph-tool', {op: 'rdeps', file: 'src/components/UserCard.vue'});
    assert.ok(result.importedBy.some(item => item.file === 'src/App.vue'), JSON.stringify(result.importedBy));
    assert.equal(result.completeness.complete, true);
}, VUE_FILES, {empty: true}));

test('deps .vue — импорт компонента и external vue', () => project(root => {
    const app = json(root, 'graph-tool', {op: 'deps', file: 'src/App.vue'});
    assert.ok(app.imports.some(item => item.file === 'src/components/UserCard.vue'), JSON.stringify(app.imports));
    assert.ok(app.external.includes('vue'), JSON.stringify(app.external));
    assert.equal(app.unresolved, 0);
    assert.equal(app.completeness.complete, true);
    const card = json(root, 'graph-tool', {op: 'deps', file: 'src/components/UserCard.vue'});
    assert.ok(card.external.includes('vue'), JSON.stringify(card.external));
}, VUE_FILES, {empty: true}));

test('symbol в SFC находит функцию скрипта с номерами строк файла', () => project(root => {
    const result = json(root, 'graph-tool', {op: 'symbol', name: 'increment'});
    assert.equal(result.definedIn.length, 1);
    const d = result.definedIn[0];
    assert.equal(d.file, 'src/App.vue');
    assert.equal(d.kind, 'function');
    assert.equal(d.line, 5);
    assert.equal(d.startLine, 5);
    assert.equal(d.endLine, 7);
}, VUE_FILES, {empty: true}));

test('динамический import() и defineAsyncComponent дают ребро графа', () => project(root => {
    const result = json(root, 'graph-tool', {op: 'deps', file: 'src/App.vue'});
    assert.ok(result.imports.some(item => item.file === 'src/components/Panel.vue'), JSON.stringify(result.imports));
    assert.ok(result.imports.some(item => item.file === 'src/lazy.ts'), JSON.stringify(result.imports));
    assert.equal(result.unresolved, 0);
    assert.equal(result.completeness.complete, true);
}, {
    'package.json': VUE_PKG,
    'src/App.vue': [
        '<script setup lang="ts">',
        "import {defineAsyncComponent} from 'vue';",
        "const AsyncPanel = defineAsyncComponent(() => import('./components/Panel.vue'));",
        "const load = () => import('./lazy');",
        '</script>',
        '<template>',
        '  <AsyncPanel />',
        '</template>'
    ].join('\n') + '\n',
    'src/components/Panel.vue': '<template>\n  <div>panel</div>\n</template>\n',
    'src/lazy.ts': 'export const lazy = 1;\n'
}, {empty: true}));

test('имя только из шаблона не становится объявлением (definedIn пуст)', () => project(root => {
    const result = json(root, 'graph-tool', {op: 'symbol', name: 'GhostTag'});
    assert.deepEqual(result.definedIn, []);
}, {
    'package.json': VUE_PKG,
    'src/App.vue': '<template>\n  <GhostTag />\n</template>\n'
}, {empty: true}));

test('SFC без скрипта и Options API разбираются без ошибок', () => project(root => {
    const empty = json(root, 'graph-tool', {op: 'node', file: 'src/Empty.vue'});
    assert.equal(empty.kind, 'sfc');
    assert.equal(empty.loc, 4);
    assert.equal(empty.unresolved, 0);
    const option = json(root, 'graph-tool', {op: 'node', file: 'src/Option.vue'});
    assert.equal(option.kind, 'sfc');
    assert.equal(option.unresolved, 0);
    assert.equal(option.completeness.complete, true);
    assert.ok(option.external.includes('vue'), JSON.stringify(option.external));
    const stats = json(root, 'graph-tool', {op: 'stats'});
    assert.equal(stats.byKind.sfc, 2);
}, {
    'package.json': VUE_PKG,
    'src/Empty.vue': '<template>\n  <div>hi</div>\n</template>\n',
    'src/Option.vue': [
        '<script lang="ts">',
        "import {defineComponent} from 'vue';",
        'export default defineComponent({',
        "    name: 'OptionCard',",
        '    data() { return {n: 1}; }',
        '});',
        '</script>',
        '<template>',
        '  <div>{{ n }}</div>',
        '</template>'
    ].join('\n') + '\n'
}, {empty: true}));

test('два script-блока в одном SFC: импорт и объявления обоих', () => project(root => {
    const multi = json(root, 'graph-tool', {op: 'node', file: 'src/Multi.vue'});
    assert.equal(multi.kind, 'sfc');
    assert.equal(multi.unresolved, 0);
    assert.ok(multi.external.includes('vue'), JSON.stringify(multi.external));
    const fn = json(root, 'graph-tool', {op: 'symbol', name: 'secondBlock'});
    assert.equal(fn.definedIn.length, 1);
    assert.equal(fn.definedIn[0].file, 'src/Multi.vue');
    assert.equal(fn.definedIn[0].line, 6);
}, {
    'package.json': VUE_PKG,
    'src/Multi.vue': [
        '<script lang="ts">',
        "import {defineComponent} from 'vue';",
        "export default defineComponent({name: 'Multi'});",
        '</script>',
        '<script setup lang="ts">',
        'function secondBlock(): void {}',
        '</script>',
        '<template>',
        '  <div>multi</div>',
        '</template>'
    ].join('\n') + '\n'
}, {empty: true}));

test('проект без .vue: op=stats не содержит ключа sfc', () => project(root => {
    const stats = json(root, 'graph-tool', {op: 'stats'});
    assert.equal(Object.prototype.hasOwnProperty.call(stats.byKind, 'sfc'), false);
}, {'package.json': VUE_PKG, 'src/index.ts': 'export const index = 1;\n'}, {empty: true}));
