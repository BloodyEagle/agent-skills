const test = require('node:test');
const assert = require('node:assert/strict');
const {project, json} = require('./helpers');

test('search без ext находит подстроку в .vue', () => project(root => {
    const r = json(root, 'code-searcher', {query: 'vueDefaultNeedle'});
    assert.equal(r.count, 1);
    assert.ok(r.matches[0].file.replace(/\\/g, '/').endsWith('src/App.vue'));
}, {'src/App.vue': '<template>\n  <div>vueDefaultNeedle</div>\n</template>\n'}, {empty: true}));

test('search с явным ext=.ts не ищет .vue', () => project(root => {
    const r = json(root, 'code-searcher', {query: 'vueExplicitNeedle', ext: '.ts'});
    assert.equal(r.count, 0);
}, {'src/App.vue': '<template>vueExplicitNeedle</template>\n', 'src/main.ts': 'export const main = 1;\n'}, {empty: true}));

test('search batch с .vue не меняет поведение остальных запросов', () => project(root => {
    const r = json(root, 'code-searcher', {requests: JSON.stringify([
        {query: 'batchVueNeedle'},
        {query: 'batchTsNeedle'},
        {query: 'absent'}
    ])});
    assert.equal(r.batch, true);
    assert.equal(r.total, 3);
    assert.equal(r.failed, 0);
    assert.ok(r.results[0].matches.some(m => m.file.replace(/\\/g, '/').endsWith('App.vue')));
    assert.ok(r.results[1].matches.some(m => m.file.replace(/\\/g, '/').endsWith('main.ts')));
    assert.equal(r.results[2].count, 0);
}, {
    'src/App.vue': '<template>batchVueNeedle</template>\n',
    'src/main.ts': 'export const batchTsNeedle = 1;\n'
}, {empty: true}));
