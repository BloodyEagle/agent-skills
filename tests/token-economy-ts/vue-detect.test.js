const test = require('node:test');
const assert = require('node:assert/strict');
const {project, json} = require('./helpers');

const pkgFile = (pkg, extra = {}) => ({
    ...extra,
    'package.json': JSON.stringify({name: 'vue-app', ...pkg}),
    'src/index.ts': 'export const index = 1;'
});
const info = (root) => json(root, 'graph-tool', {op: 'info'});
const hasVueWarning = (result) => (result.warnings || []).some(warning => /vue/i.test(warning));

for (const spec of ['^3.5.13', '3.4.21', '~2.7.16', '2.6.14']) {
    test('vue ' + spec + ' в dependencies → projectType=vue', () => project(root => {
        const result = info(root);
        assert.equal(result.projectType, 'vue');
        assert.equal(result.keyDeps.vue, spec);
    }, pkgFile({dependencies: {vue: spec}}), {empty: true}));
}

test('vue в devDependencies и peerDependencies → projectType=vue', () => {
    project(root => assert.equal(info(root).projectType, 'vue'),
        pkgFile({devDependencies: {vue: '^3.5.13'}}), {empty: true});
    project(root => assert.equal(info(root).projectType, 'vue'),
        pkgFile({peerDependencies: {vue: '^3.4.0'}}), {empty: true});
});

test('vue 2.6 → projectType=vue и warning про Vue 2', () => project(root => {
    const result = info(root);
    assert.equal(result.projectType, 'vue');
    assert.ok(result.warnings.some(warning => warning.includes('Vue 2')), JSON.stringify(result.warnings));
    assert.ok(result.warnings.some(warning => warning.includes('vue 2.6.14')), JSON.stringify(result.warnings));
}, pkgFile({dependencies: {vue: '2.6.14'}}), {empty: true}));

test('нераспознанная версия latest → projectType=vue + warning', () => project(root => {
    const result = info(root);
    assert.equal(result.projectType, 'vue');
    assert.ok(result.warnings.some(warning => warning.includes('latest') && warning.includes('не распознана')),
        JSON.stringify(result.warnings));
}, pkgFile({dependencies: {vue: 'latest'}}), {empty: true}));

for (const deps of [
    {'@vue/cli-service': '^5.0.8'},
    {'vue-router': '^4.4.0'},
    {pinia: '^2.1.7'},
    {nuxt: '^3.12.0'},
    {'vue-router': '^4.4.0', pinia: '^2.1.7', nuxt: '^3.12.0'}
]) {
    test('без пакета vue (' + Object.keys(deps).join(', ') + ') → не vue', () => project(root => {
        const result = info(root);
        assert.notEqual(result.projectType, 'vue');
        assert.ok(!hasVueWarning(result), JSON.stringify(result.warnings));
    }, pkgFile({dependencies: deps}), {empty: true}));
}

test('angular.json имеет приоритет над vue', () => project(root => {
    const result = info(root);
    assert.equal(result.projectType, 'angular');
    assert.equal(result.angularJson, true);
}, pkgFile({dependencies: {vue: '^3.5.13'}}, {'angular.json': '{}'}), {empty: true}));

test('react + vue → projectType=react и warning про vue', () => project(root => {
    const result = info(root);
    assert.equal(result.projectType, 'react');
    assert.ok(result.warnings.some(warning => warning.includes('react и vue')), JSON.stringify(result.warnings));
}, pkgFile({dependencies: {react: '^18.0.0', vue: '^3.5.13'}}), {empty: true}));

test('vue с express → projectType=vue, а не node', () => project(root => {
    const result = info(root);
    assert.equal(result.projectType, 'vue');
    assert.equal(result.server, undefined);
}, pkgFile({dependencies: {vue: '^3.5.13', express: '^4.19.0'}}), {empty: true}));

test('keyDeps содержит vue, vue-router, pinia', () => project(root => {
    const result = info(root);
    assert.equal(result.projectType, 'vue');
    assert.equal(result.keyDeps.vue, '^3.5.13');
    assert.equal(result.keyDeps['vue-router'], '^4.4.0');
    assert.equal(result.keyDeps.pinia, '^2.1.7');
}, pkgFile({dependencies: {vue: '^3.5.13', 'vue-router': '^4.4.0', pinia: '^2.1.7'}}), {empty: true}));

test('существующие типы проектов не изменились', () => {
    project(root => {
        const result = info(root);
        assert.equal(result.projectType, 'node');
        assert.equal(result.server, 'express');
    }, pkgFile({dependencies: {express: '^4.19.0'}}), {empty: true});
    project(root => assert.equal(info(root).projectType, 'nest'),
        pkgFile({dependencies: {'@nestjs/core': '^10.0.0'}}), {empty: true});
    project(root => assert.equal(info(root).projectType, 'ts'),
        pkgFile({dependencies: {'fake-lib': '^1.0.0'}}), {empty: true});
    project(root => assert.equal(info(root).projectType, 'react'),
        pkgFile({dependencies: {react: '^18.3.1'}}), {empty: true});
});
