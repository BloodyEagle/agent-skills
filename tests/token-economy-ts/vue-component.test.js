const test = require('node:test');
const assert = require('node:assert/strict');
const {project, json} = require('./helpers');

const VUE_PKG = JSON.stringify({dependencies: {vue: '^3.5.13'}});
const REACT_PKG = JSON.stringify({dependencies: {react: '^18.2.0', 'react-dom': '^18.2.0'}});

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
    'src/main.ts': "import App from './App.vue';\n",
    'src/App.vue': APP_VUE,
    'src/components/UserCard.vue': USER_CARD_VUE
};

const component = (root, name, extra = {}) => json(root, 'graph-tool', {op: 'component', name, ...extra});

test('op=component: контракт ответа на Vue-фикстуре', () => project(root => {
    const r = component(root, 'user-card');
    assert.equal(r.name, 'user-card');
    assert.equal(r.found, true);
    assert.deepEqual(r.definedIn, [{
        file: 'src/components/UserCard.vue', kind: 'sfc', line: 1, startLine: 1, endLine: 9
    }]);
    assert.deepEqual(r.usedIn, [
        {file: 'src/App.vue', line: 12, tag: 'UserCard'},
        {file: 'src/App.vue', line: 13, tag: 'user-card'},
        {file: 'src/App.vue', line: 15, tag: 'UserCard'}
    ]);
    assert.equal(r.usedTotal, 3);
    assert.equal(r.scope.scanRoot, 'src');
    assert.equal(r.completeness.complete, true);
}, VUE_FILES, {empty: true}));

test('name=UserCard, user-card и UserCard.vue дают один результат', () => project(root => {
    const a = component(root, 'UserCard');
    const b = component(root, 'user-card');
    const c = component(root, 'UserCard.vue');
    for (const r of [a, b, c]) {
        assert.equal(r.found, true);
        assert.equal(r.usedTotal, 3);
        assert.deepEqual(r.definedIn, a.definedIn);
        assert.deepEqual(r.usedIn, a.usedIn);
    }
}, VUE_FILES, {empty: true}));

test('тег userCard (camelCase) находится и сводится к компоненту', () => project(root => {
    const r = component(root, 'UserCard');
    assert.equal(r.found, true);
    assert.equal(r.usedTotal, 1);
    assert.deepEqual(r.usedIn, [{file: 'src/App.vue', line: 5, tag: 'userCard'}]);
}, {
    'package.json': VUE_PKG,
    'src/App.vue': [
        '<script setup lang="ts">',
        "import UserCard from './components/UserCard.vue';",
        '</script>',
        '<template>',
        '  <userCard />',
        '</template>'
    ].join('\n') + '\n',
    'src/components/UserCard.vue': USER_CARD_VUE
}, {empty: true}));

test('определение UserCard/index.vue находится по каталогу', () => project(root => {
    const r = component(root, 'UserCard');
    assert.equal(r.found, true);
    assert.deepEqual(r.definedIn, [{
        file: 'src/components/UserCard/index.vue', kind: 'sfc', line: 1, startLine: 1, endLine: 4
    }]);
}, {
    'package.json': VUE_PKG,
    'src/components/UserCard/index.vue': '<template>\n  <div>card</div>\n</template>\n'
}, {empty: true}));

test('использование в собственном шаблоне входит в usedIn', () => project(root => {
    const r = component(root, 'Tree');
    assert.equal(r.found, true);
    assert.equal(r.usedTotal, 1);
    assert.deepEqual(r.usedIn, [{file: 'src/Tree.vue', line: 3, tag: 'Tree'}]);
}, {
    'package.json': VUE_PKG,
    'src/Tree.vue': [
        '<template>',
        '  <div>',
        '    <Tree />',
        '  </div>',
        '</template>'
    ].join('\n') + '\n'
}, {empty: true}));

test('незнакомое имя — found:false, пустые списки, exit 0', () => project(root => {
    const r = component(root, 'Missing');
    assert.equal(r.found, false);
    assert.deepEqual(r.definedIn, []);
    assert.deepEqual(r.usedIn, []);
    assert.equal(r.usedTotal, 0);
}, VUE_FILES, {empty: true}));

test('batch op=component compact=1: путь интернирован, tag сохранён', () => project(root => {
    const r = json(root, 'graph-tool', {compact: '1', requests: JSON.stringify([
        {op: 'component', name: 'UserCard'}
    ])});
    const res = r.results[0];
    assert.ok(Array.isArray(r.paths));
    assert.equal(typeof res.usedIn[0].file, 'number');
    assert.equal(typeof res.definedIn[0].file, 'number');
    assert.equal(r.paths[res.usedIn[0].file], 'src/App.vue');
    assert.equal(r.paths[res.definedIn[0].file], 'src/components/UserCard.vue');
    assert.equal(res.usedIn[0].tag, 'UserCard');
    assert.equal(res.usedIn[1].tag, 'user-card');
    assert.equal(res.usedIn[2].tag, 'UserCard');
}, VUE_FILES, {empty: true}));

test('React-фикстура без vue: usedIn без поля tag, ответ как раньше', () => project(root => {
    const r = component(root, 'UserCard');
    assert.equal(r.found, true);
    assert.equal(r.definedIn.length, 1);
    assert.equal(r.definedIn[0].file, 'src/UserCard.tsx');
    assert.equal(r.definedIn[0].kind, 'function');
    assert.equal(r.usedTotal, 2);
    assert.deepEqual(r.usedIn, [
        {file: 'src/App.tsx', line: 6},
        {file: 'src/App.tsx', line: 7}
    ]);
    for (const u of r.usedIn) assert.equal('tag' in u, false);
}, {
    'package.json': REACT_PKG,
    'src/UserCard.tsx': 'export function UserCard() {\n    return <section>card</section>;\n}\n',
    'src/App.tsx': "import {UserCard} from './UserCard';\n\nexport default function App() {\n    return (\n        <div>\n            <UserCard id={1} />\n            <UserCard id={2} />\n        </div>\n    );\n}\n"
}, {empty: true}));

test('гейт component не зависит от projectType: vue + express проходит', () => project(root => {
    const r = component(root, 'UserCard');
    assert.equal(r.found, true);
    assert.equal(r.usedTotal, 3);
}, {
    'package.json': JSON.stringify({dependencies: {vue: '^3.5.13', express: '^4.19.0'}}),
    'src/App.vue': APP_VUE,
    'src/components/UserCard.vue': USER_CARD_VUE
}, {empty: true}));
