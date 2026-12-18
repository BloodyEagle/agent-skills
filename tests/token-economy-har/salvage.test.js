'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SKILL = path.join(__dirname, '..', '..', 'skills', 'token-economy-har');
const CLI = path.join(SKILL, 'salvage.js');
const HAR_CLI = path.join(SKILL, 'har.js');

function cli(args, expected = 0, input) {
    const result = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', input, maxBuffer: 1024 * 1024, timeout: 15000 });
    assert.ifError(result.error);
    assert.equal(result.status, expected, result.stderr);
    return result;
}

function json(args, expected = 0, input) {
    return JSON.parse(cli([...args, '--json'], expected, input).stdout);
}

// Временный каталог с заранее записанными файлами; удаляется в любом исходе.
function withFiles(files, run) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'har-salvage-test-'));
    const names = {};
    try {
        for (const [name, content] of Object.entries(files)) {
            const full = path.join(directory, name);
            fs.writeFileSync(full, content);
            names[name] = full;
        }
        return run(directory, names);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
}

function harInfo(file) {
    return spawnSync(process.execPath, [HAR_CLI, 'info', '-f', file], { encoding: 'utf8', maxBuffer: 1024 * 1024, timeout: 15000 });
}

function entry(url) {
    return JSON.stringify({
        startedDateTime: '2026-01-01T00:00:00Z', time: 10,
        request: { method: 'GET', url, headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: -1 },
        response: { status: 200, statusText: 'OK', httpVersion: 'http/1.1', redirectURL: '', headersSize: -1, bodySize: -1, headers: [], cookies: [], content: { size: 5, mimeType: 'text/plain', text: 'HAR_1' } },
        cache: {}, timings: { send: 0, wait: 10, receive: 0 }
    });
}

const CREATOR = '{"name":"smoke","version":"1"}';
const prefix = `{"log":{"version":"1.2","creator":${CREATOR},"entries":[`;
const GOOD = entry('https://a.test/1');
const GOOD2 = entry('https://a.test/2');

function strictValid(file) {
    const result = harInfo(file);
    assert.notEqual(result.status, 2, `строгий разбор должен принимать починенный файл: ${result.stderr}`);
    return result;
}

test('salvage: обрыв хвоста внутри строки — сосед цел, хвост починен, файл проходит строгий разбор', () => {
    const tail = GOOD2.slice(0, GOOD2.length - 60) + '"partial text ope';
    const source = prefix + GOOD + ',' + tail;
    withFiles({ 'broken.har': source }, (directory, files) => {
        const fixed = path.join(directory, 'fixed.har');
        const dump = path.join(directory, 'dump');
        const report = json(['-f', files['broken.har'], '-o', fixed, '--dump-dir', dump]);
        assert.equal(report.needed, true);
        assert.equal(report.recovered.entries, 2);
        assert.equal(report.recovered.asIs, 1);
        assert.equal(report.recovered.repaired, 1);
        assert.equal(report.recovered.broken, 0);
        assert.equal(report.log.recovered, true);
        assert.match(report.items[0].strategy, /tail-close/);
        assert.ok(fs.existsSync(fixed));
        strictValid(fixed);
        const document = JSON.parse(fs.readFileSync(fixed, 'utf8'));
        assert.equal(document.log.entries.length, 2);
        assert.deepEqual(document.log.entries[0], JSON.parse(GOOD)); // целая запись байт-в-байт
        assert.equal(document.log.entries[1]._salvage.repaired, true);
        assert.equal(document.log.entries[1]._salvage.sourceIndex, 1);
        assert.equal(document.log._salvage.recoveredEntries, 2);
        assert.equal(document.log.creator.name, 'smoke');
    });
});

test('salvage: обрыв после массива entries — документ достраивается закрывающими скобками', () => {
    withFiles({ 'broken.har': prefix + GOOD + ',' + GOOD2 + ']' }, (directory, files) => {
        const fixed = path.join(directory, 'fixed.har');
        const report = json(['-f', files['broken.har'], '-o', fixed]);
        assert.equal(report.needed, true);
        assert.equal(report.recovered.entries, 2);
        assert.equal(report.recovered.broken, 0);
        strictValid(fixed);
    });
});

test('salvage: NaN и undefined чинятся заменой литералов', () => {
    const broken = entry('https://a.test/2').replace('"time":10', '"time":NaN').replace('"headersSize":-1', '"headersSize":undefined');
    withFiles({ 'broken.har': prefix + GOOD + ',' + broken + ',' + GOOD2 + ']}}' }, (directory, files) => {
        const fixed = path.join(directory, 'fixed.har');
        const report = json(['-f', files['broken.har'], '-o', fixed]);
        assert.equal(report.recovered.entries, 3);
        assert.equal(report.recovered.asIs, 2);
        assert.equal(report.recovered.repaired, 1);
        assert.equal(report.items[0].strategy, 'literals(2)');
        strictValid(fixed);
        const document = JSON.parse(fs.readFileSync(fixed, 'utf8'));
        assert.equal(document.log.entries[1].time, null);
        assert.equal(document.log.entries[1].request.headersSize, null);
        assert.equal(document.log.entries[1]._salvage.repaired, true);
        assert.deepEqual(document.log.entries[2], JSON.parse(GOOD2));
    });
});

test('salvage: запись с нечётной кавычкой не теряет соседа — слепая перешивка по «},{»', () => {
    const corrupted = entry('https://a.test/2');
    const cut = corrupted.indexOf('"HAR_1"') + 6;
    const broken = corrupted.slice(0, cut) + corrupted.slice(cut + 1); // нечётное число кавычек
    const third = entry('https://a.test/3');
    withFiles({ 'broken.har': prefix + GOOD + ',' + broken + ',' + third + ']}}' }, (directory, files) => {
        const fixed = path.join(directory, 'fixed.har');
        const report = json(['-f', files['broken.har'], '-o', fixed, '--dump-dir', path.join(directory, 'dump')]);
        assert.equal(report.recovered.entries, 2);
        assert.equal(report.recovered.resplitRecovered, 1);
        assert.equal(report.recovered.broken, 1);
        assert.ok(report.items.some(item => item.outcome === 'broken'));
        strictValid(fixed);
        const document = JSON.parse(fs.readFileSync(fixed, 'utf8'));
        assert.equal(document.log.entries.length, 2);
        assert.deepEqual(document.log.entries[1], JSON.parse(third)); // сосед спасён байт-в-байт
    });
});

test('salvage: починка дополняет недостающие обязательные поля HAR', () => {
    // хвост обрезан до начала response: ответ синтезируется честным нулём
    const cutAt = GOOD2.indexOf('"response"');
    const tail = GOOD2.slice(0, cutAt) + '"request":{"meth';
    withFiles({ 'broken.har': prefix + GOOD + ',' + tail }, (directory, files) => {
        const fixed = path.join(directory, 'fixed.har');
        const report = json(['-f', files['broken.har'], '-o', fixed]);
        assert.equal(report.recovered.repaired, 1);
        strictValid(fixed);
        const document = JSON.parse(fs.readFileSync(fixed, 'utf8'));
        const repaired = document.log.entries[1];
        assert.equal(repaired.response.status, 0);
        assert.ok(repaired._salvage.completedFields.includes('response'));
        assert.ok(repaired._salvage.completedFields.includes('response.status'));
    });
});

test('salvage: валидный файл — изменений не требуется и ничего не пишется', () => {
    withFiles({ 'ok.har': prefix + GOOD + ',' + GOOD2 + ']}}' }, (directory, files) => {
        const report = json(['-f', files['ok.har']], 1);
        assert.equal(report.needed, false);
        assert.match(report.message, /уже валиден/);
        const listing = fs.readdirSync(directory);
        assert.deepEqual(listing.filter(name => name !== 'ok.har'), []);
    });
});

test('salvage: мусор без log.entries — синтез метаданных и пустой валидный скелет', () => {
    withFiles({ 'garbage.har': '<html><body>502 Bad Gateway</body></html>' }, (directory, files) => {
        const fixed = path.join(directory, 'fixed.har');
        const report = json(['-f', files['garbage.har'], '-o', fixed], 1);
        assert.equal(report.log.synthesized, true);
        assert.equal(report.recovered.entries, 0);
        const document = JSON.parse(fs.readFileSync(fixed, 'utf8'));
        assert.equal(document.log.version, '1.2');
        assert.equal(document.log.entries.length, 0);
        assert.match(document.log.creator.name, /salvage/);
        strictValid(fixed);
    });
});

test('salvage: dump-dir хранит сырые куски и manifest', () => {
    const tail = GOOD2.slice(0, GOOD2.length - 60) + '"partial text ope';
    const source = prefix + GOOD + ',' + tail;
    withFiles({ 'broken.har': source }, (directory, files) => {
        const dump = path.join(directory, 'dump');
        json(['-f', files['broken.har'], '-o', path.join(directory, 'fixed.har'), '--dump-dir', dump]);
        const names = fs.readdirSync(dump).sort();
        assert.deepEqual(names, ['manifest.json', 'repaired-0001.json']);
        // сырой кусок — точный фрагмент исходника
        const raw = fs.readFileSync(path.join(dump, 'repaired-0001.json'), 'utf8');
        assert.ok(source.includes(raw));
        assert.equal(raw, tail);
        const manifest = JSON.parse(fs.readFileSync(path.join(dump, 'manifest.json'), 'utf8'));
        assert.equal(manifest.files.length, 1);
        assert.equal(manifest.files[0].sourceIndex, 1);
        assert.equal(manifest.files[0].bytes, Buffer.byteLength(tail));
        assert.equal(manifest.totals.entries, 2);
    });
});

test('salvage: --dry-run анализирует, но ничего не пишет', () => {
    const tail = GOOD2.slice(0, GOOD2.length - 60) + '"partial';
    withFiles({ 'broken.har': prefix + GOOD + ',' + tail }, (directory, files) => {
        const fixed = path.join(directory, 'fixed.har');
        const report = json(['-f', files['broken.har'], '--dry-run']);
        assert.equal(report.needed, true);
        assert.equal(report.dryRun, true);
        assert.equal(report.output, null);
        assert.equal(fs.existsSync(fixed), false);
        assert.deepEqual(fs.readdirSync(directory).filter(name => name !== 'broken.har'), []);
    });
});

test('salvage: код 2 — существующее назначение, неизвестный флаг, сухой прогон с выгрузкой', () => {
    withFiles({ 'broken.har': prefix + GOOD, 'out.har': 'x' }, (directory, files) => {
        const result = cli(['-f', files['broken.har'], '-o', files['out.har'], '--json'], 2);
        const diagnostic = JSON.parse(result.stderr); // диагностика — в stderr
        assert.equal(diagnostic.exitCode, 2);
        assert.match(diagnostic.error, /уже существует/);
        cli(['-f', files['broken.har'], '--no-such-flag'], 2);
        cli(['-f', files['broken.har'], '--dry-run', '--dump-dir', path.join(directory, 'dump')], 2);
        cli(['-f', files['broken.har'], 'positional'], 2);
        cli(['-f', path.join(directory, 'missing.har')], 2);
    });
});

test('salvage: stdin читается без --file', () => {
    withFiles({ 'broken.har': prefix + GOOD + ',' + GOOD2.slice(0, 40) + '"cut' }, (directory, files) => {
        const fixed = path.join(directory, 'fixed.har');
        const source = fs.readFileSync(files['broken.har'], 'utf8');
        const report = json(['-o', fixed], 0, source);
        assert.equal(report.source, 'stdin');
        assert.equal(report.recovered.entries, 2);
        strictValid(fixed);
    });
});

test('salvage: бюджет вывода — JSON со многими битыми записями укладывается в 8 KiB', () => {
    // {:} — нечинимый мусор: нет запятых для trim-tail и литералов для literals
    const pieces = [];
    for (let index = 0; index < 60; index++) pieces.push('{:}');
    withFiles({ 'broken.har': prefix + pieces.join(',') + ']}}' }, (directory, files) => {
        const stdout = cli(['-f', files['broken.har'], '--limit', '100', '--json'], 1).stdout;
        assert.ok(Buffer.byteLength(stdout) <= 8 * 1024, `вывод ${Buffer.byteLength(stdout)} байт превышает бюджет`);
        const report = JSON.parse(stdout);
        assert.equal(report.total, 60);
        assert.equal(report.truncated, true);
        assert.ok(report.shown < report.total);
        assert.equal(report.omitted, report.total - report.shown);
    });
});

test('salvage: текстовый режим печатает сводку, а не табличный формат har.js', () => {
    const tail = GOOD2.slice(0, GOOD2.length - 60) + '"partial';
    withFiles({ 'broken.har': prefix + GOOD + ',' + tail }, (directory, files) => {
        const stdout = cli(['-f', files['broken.har']], 0).stdout;
        assert.match(stdout, /Восстановлено записей/);
        assert.doesNotMatch(stdout, /Совпадений:/);
    });
});

test('salvage: --pretty форматирует JSON отступами', () => {
    withFiles({ 'broken.har': prefix + GOOD }, (directory, files) => {
        const stdout = cli(['-f', files['broken.har'], '--pretty', '--json'], 0).stdout;
        assert.match(stdout, /\n\s+"/);
    });
});
