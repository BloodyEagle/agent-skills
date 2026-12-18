#!/usr/bin/env node
'use strict';

// Восстановление битого HAR. Отдельный вход рядом с har.js: когда строгие
// команды падают с «Битый HAR» (exit 2), salvage.js толерантным сканером
// (lib/recovery.js) собирает записи, пишет валидный HAR (-o) и выгружает
// битые куски отдельно (--dump-dir). Строгий разбор har.js не изменяется.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { formatBytes, formatResult } = require('./lib/format');
const {
    ChunkScanner, completeEntry, recoverChunk, repairTail, resplitChunk,
    tryParse, PREVIEW_CHARS
} = require('./lib/recovery');

const COMMAND = 'salvage';
const DEFAULT_LIMIT = 30;
const MAX_ITEMS = 1000;
const TEMP_RANDOM_BYTES = 8;

function fail(message) {
    const error = new Error(message);
    error.exitCode = 2;
    throw error;
}

function skillVersion() {
    try {
        return fs.readFileSync(path.join(__dirname, 'VERSION'), 'utf8').trim() || '?';
    } catch {
        return '?';
    }
}

function preview(raw) {
    return raw.slice(0, PREVIEW_CHARS).replace(/\s+/g, ' ');
}

// Разобранный документ-кандидат обязан нести объект log (записи мы пишем сами).
function isDocument(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
        && Boolean(value.log) && typeof value.log === 'object' && !Array.isArray(value.log);
}

function parseArgs(argv) {
    const options = { file: null, output: null, dumpDir: null, dryRun: false, json: false, pretty: false, limit: null };
    const booleans = new Set(['json', 'pretty', 'dry-run']);
    const values = new Set(['file', 'output', 'dump-dir', 'limit']);
    const aliases = { '-f': 'file', '-o': 'output' };
    for (let index = 0; index < argv.length; index++) {
        const arg = argv[index];
        let name = null;
        let inline;
        if (arg === '--') fail('Позиционные аргументы не поддерживаются.');
        if (arg.startsWith('--')) {
            const eq = arg.indexOf('=');
            if (eq >= 0) {
                name = arg.slice(2, eq);
                inline = arg.slice(eq + 1);
            } else name = arg.slice(2);
        } else if (arg.startsWith('-') && arg.length > 1) {
            name = aliases[arg];
            if (!name) fail(`Неизвестный флаг: ${arg}.`);
        } else fail(`Неожиданный аргумент: ${arg}. Позиционные аргументы не поддерживаются.`);
        if (!booleans.has(name) && !values.has(name)) fail(`Неизвестный флаг: ${arg}.`);
        if (booleans.has(name)) {
            if (inline !== undefined) fail(`Флаг --${name} не принимает значение.`);
            options[name === 'dry-run' ? 'dryRun' : name] = true;
            continue;
        }
        let value = inline;
        if (value === undefined) {
            index++;
            const next = argv[index];
            if (next === undefined || next === '' || (next.startsWith('-') && next !== '-')) {
                fail(`Флагу --${name} требуется значение.`);
            }
            value = next;
        }
        if (name === 'limit') {
            if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1) {
                fail(`--limit: требуется положительное целое число, получено: ${value}.`);
            }
            options.limit = Number(value);
        } else options[name === 'dump-dir' ? 'dumpDir' : name] = value;
    }
    if (options.dryRun && options.dumpDir) fail('--dry-run не сочетается с --dump-dir: в этом режиме ничего не пишется.');
    return options;
}

async function run(options) {
    const stdin = !options.file || options.file === '-';
    if (!stdin) {
        let details;
        try {
            details = await fs.promises.stat(options.file);
        } catch (error) {
            fail(`Не удалось открыть HAR (${error.code || 'ошибка чтения'}).`);
        }
        if (!details.isFile()) fail('Путь HAR должен указывать на обычный файл.');
    }
    if (options.output) {
        if (fs.existsSync(options.output)) fail('Файл назначения уже существует; исходные файлы не перезаписываются.');
        if (!stdin && path.resolve(options.output) === path.resolve(options.file)) fail('Файл назначения совпадает с источником.');
    }
    if (options.dumpDir && fs.existsSync(options.dumpDir)) fail('Каталог выгрузки уже существует; выберите другой путь.');

    const report = {
        command: COMMAND,
        source: stdin ? 'stdin' : options.file,
        dryRun: options.dryRun,
        needed: false,
        recovered: { entries: 0, asIs: 0, repaired: 0, resplitRecovered: 0, broken: 0 },
        log: { recovered: false, synthesized: false, version: null, creator: null, prefixTruncated: false },
        trailing: null,
        output: null,
        dumpDir: options.dumpDir || null,
        total: 0,
        shown: 0,
        omitted: 0,
        limit: options.limit ?? DEFAULT_LIMIT,
        truncated: false,
        items: [],
        message: ''
    };

    let fd = null;
    let temporary = null;
    let published = false;
    let outputBytes = 0;
    let entriesWritten = 0;
    const items = [];
    const dumpManifest = [];
    let dumpCount = 0;

    const write = text => {
        outputBytes += Buffer.byteLength(text);
        fs.writeSync(fd, text);
    };
    const writeEntryText = text => {
        if (fd !== null) write(`${entriesWritten ? ',' : ''}${text}`);
        entriesWritten++;
        report.recovered.entries++;
    };
    const dumpRaw = (kind, sourceIndex, offset, raw, extra) => {
        if (!options.dumpDir || options.dryRun) return null;
        dumpCount++;
        const name = `${kind}-${String(dumpCount).padStart(4, '0')}.json`;
        fs.writeFileSync(path.join(options.dumpDir, name), raw, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        const record = { file: name, sourceIndex, offset, bytes: Buffer.byteLength(raw), outcome: extra.outcome };
        if (extra.strategy) record.strategy = extra.strategy;
        if (extra.note) record.note = extra.note;
        dumpManifest.push(record);
        return name;
    };
    const recordItem = item => {
        report.total++;
        if (items.length >= MAX_ITEMS) return;
        items.push(item);
    };

    const handleChunk = (chunk, parentOffset = 0) => {
        const result = recoverChunk(chunk);
        if (result.outcome === 'ok') {
            report.recovered.asIs++;
            writeEntryText(chunk.raw);
            return;
        }
        if (result.outcome === 'repaired') {
            report.recovered.repaired++;
            completeEntry(result.entry, {
                strategy: result.strategy,
                sourceIndex: chunk.index,
                sourceOffset: parentOffset + chunk.offset
            });
            writeEntryText(JSON.stringify(result.entry));
            recordItem({
                index: chunk.index,
                offset: parentOffset + chunk.offset,
                bytes: Buffer.byteLength(chunk.raw),
                outcome: 'repaired',
                strategy: result.strategy,
                error: result.error,
                preview: preview(chunk.raw),
                dump: dumpRaw('repaired', chunk.index, parentOffset + chunk.offset, chunk.raw, { outcome: 'repaired', strategy: result.strategy })
            });
            return;
        }
        // broken: пробуем перекройку склеенного куска — и для середины файла,
        // и для обрывка хвоста (слепая перешивка по границам «},{»)
        {
            const parts = resplitChunk(chunk.raw);
            if (parts.recovered.length) {
                for (const part of parts.recovered) {
                    const sub = part.chunk;
                    const subResult = part.result;
                    let text = sub.raw;
                    if (subResult.outcome === 'ok') {
                        report.recovered.asIs++;
                    } else {
                        report.recovered.repaired++;
                        completeEntry(subResult.entry, {
                            strategy: `resplit:${subResult.strategy}`,
                            sourceIndex: chunk.index,
                            sourceOffset: parentOffset + sub.offset
                        });
                        text = JSON.stringify(subResult.entry);
                        dumpRaw('repaired', chunk.index, parentOffset + sub.offset, sub.raw, { outcome: 'repaired', strategy: subResult.strategy, note: 'подкусок перекроенного фрагмента' });
                    }
                    report.recovered.resplitRecovered++;
                    writeEntryText(text);
                }
                report.recovered.repaired++;
                recordItem({
                    index: chunk.index,
                    offset: parentOffset + chunk.offset,
                    bytes: Buffer.byteLength(chunk.raw),
                    outcome: 'repaired',
                    strategy: `resplit:${parts.recovered.length}`,
                    error: result.error,
                    preview: preview(chunk.raw),
                    dump: dumpRaw('repaired', chunk.index, parentOffset + chunk.offset, chunk.raw, { outcome: 'repaired', strategy: `resplit:${parts.recovered.length}`, note: 'склеенный фрагмент целиком' })
                });
            }
            for (const part of parts.broken) {
                const sub = part.chunk;
                report.recovered.broken++;
                recordItem({
                    index: chunk.index,
                    offset: parentOffset + sub.offset,
                    bytes: Buffer.byteLength(sub.raw),
                    outcome: 'broken',
                    strategy: null,
                    error: part.result.error || result.error,
                    preview: preview(sub.raw),
                    dump: dumpRaw('broken', chunk.index, parentOffset + sub.offset, sub.raw, { outcome: 'broken', note: parts.recovered.length ? 'остаток после перекройки' : 'часть склеенного фрагмента' })
                });
            }
            if (!parts.recovered.length && !parts.broken.length) {
                report.recovered.broken++;
                recordItem({
                    index: chunk.index,
                    offset: parentOffset + chunk.offset,
                    bytes: Buffer.byteLength(chunk.raw),
                    outcome: 'broken',
                    strategy: null,
                    error: result.error,
                    preview: preview(chunk.raw),
                    dump: dumpRaw('broken', chunk.index, parentOffset + chunk.offset, chunk.raw, { outcome: 'broken' })
                });
            }
            return;
        }
        report.recovered.broken++;
        recordItem({
            index: chunk.index,
            offset: parentOffset + chunk.offset,
            bytes: Buffer.byteLength(chunk.raw),
            outcome: 'broken',
            strategy: 'tail-close',
            error: result.error,
            preview: preview(chunk.raw),
            dump: dumpRaw('broken', chunk.index, parentOffset + chunk.offset, chunk.raw, { outcome: 'broken' })
        });
    };

    const scanner = new ChunkScanner();
    let source = null;
    try {
        source = stdin ? process.stdin : fs.createReadStream(options.file, { encoding: 'utf8', highWaterMark: 64 * 1024 });
        if (stdin && source.isTTY) fail('HAR в stdin не передан; укажите --file.');
        if (typeof source.setEncoding === 'function') source.setEncoding('utf8');
        if (options.output && !options.dryRun) {
            temporary = `${options.output}.${crypto.randomBytes(TEMP_RANDOM_BYTES).toString('hex')}.tmp`;
            fd = fs.openSync(temporary, 'wx', 0o600);
            write('{"log":{"entries":[');
        }
        if (options.dumpDir && !options.dryRun) fs.mkdirSync(options.dumpDir, { recursive: true });
        let first = true;
        for await (const raw of source) {
            let text = typeof raw === 'string' ? raw : raw.toString('utf8');
            if (first) {
                if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
                first = false;
            }
            for (const chunk of scanner.scan(text)) handleChunk(chunk);
        }
        const finishInfo = scanner.finish();
        for (const chunk of finishInfo.chunks) handleChunk(chunk);

        // Документ целиком: префикс + плейсхолдер записей + суффикс после ].
        // Суффикс как есть → досборка суффикса → досборка только префикса → синтез.
        const suffixTrimmed = finishInfo.trailing.trim();
        const docAsIs = finishInfo.foundEntries && finishInfo.closed
            ? tryParse(finishInfo.prefix + '[0]' + suffixTrimmed)
            : { ok: false };
        let docParsed = docAsIs;
        if (!docParsed.ok && finishInfo.foundEntries) {
            docParsed = tryParse(finishInfo.prefix + '[0]' + repairTail(suffixTrimmed));
        }
        let docExtras = {};
        let logMeta = null;
        if (docParsed.ok && isDocument(docParsed.value)) {
            logMeta = { ...docParsed.value.log };
            delete logMeta.entries;
            docExtras = { ...docParsed.value };
            delete docExtras.log;
            report.log.recovered = true;
        }
        if (!logMeta) {
            const prefixParsed = tryParse(repairTail(finishInfo.prefix));
            if (prefixParsed.ok && isDocument(prefixParsed.value)) {
                logMeta = { ...prefixParsed.value.log };
                delete logMeta.entries;
                docExtras = { ...prefixParsed.value };
                delete docExtras.log;
                report.log.recovered = true;
            }
        }
        if (!logMeta) {
            logMeta = {};
            report.log.synthesized = true;
        }
        if (typeof logMeta.version !== 'string' || !logMeta.version) logMeta.version = '1.2';
        if (!logMeta.creator || typeof logMeta.creator !== 'object' || Array.isArray(logMeta.creator)) {
            logMeta.creator = { name: 'token-economy-har salvage', version: skillVersion() };
        }
        report.log.version = logMeta.version;
        report.log.creator = logMeta.creator;
        report.log.prefixTruncated = finishInfo.prefixTruncated;

        // Мусор после документа: суффикс непуст, но документ с ним не парсится.
        if (finishInfo.closed && suffixTrimmed && !docAsIs.ok) {
            report.trailing = {
                bytes: Buffer.byteLength(finishInfo.trailing),
                preview: preview(finishInfo.trailing),
                truncated: finishInfo.trailingTruncated
            };
        }

        report.needed = Boolean(report.recovered.broken || report.recovered.repaired
            || !finishInfo.foundEntries || !finishInfo.closed || !docAsIs.ok);

        if (fd !== null) {
            write(']');
            logMeta._salvage = {
                tool: 'token-economy-har salvage',
                toolVersion: skillVersion(),
                recoveredEntries: report.recovered.entries,
                repairedEntries: report.recovered.repaired,
                brokenEntries: report.recovered.broken
            };
            for (const [key, value] of Object.entries(logMeta)) {
                write(`,${JSON.stringify(key)}:${JSON.stringify(value)}`);
            }
            write('}');
            for (const [key, value] of Object.entries(docExtras)) {
                write(`,${JSON.stringify(key)}:${JSON.stringify(value)}`);
            }
            write('}\n');
            fs.linkSync(temporary, options.output);
            published = true;
            report.output = { file: options.output, bytes: outputBytes };
        }

        if (options.dumpDir && !options.dryRun) {
            const manifest = {
                source: report.source,
                totals: { ...report.recovered },
                files: dumpManifest
            };
            fs.writeFileSync(path.join(options.dumpDir, 'manifest.json'),
                `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        }

        const limit = Math.min(options.limit ?? DEFAULT_LIMIT, MAX_ITEMS);
        report.items = items.slice(0, limit);
        report.shown = report.items.length;
        report.omitted = report.total - report.shown;

        const summary = [];
        if (!report.needed) summary.push('HAR уже валиден; восстановление не требуется — используйте команды har.js.');
        summary.push(`Восстановлено записей: ${report.recovered.entries} (как есть: ${report.recovered.asIs}, починено: ${report.recovered.repaired}, битых: ${report.recovered.broken}).`);
        if (report.recovered.resplitRecovered) summary.push(`Из них после перекройки склеенных кусков: ${report.recovered.resplitRecovered}.`);
        summary.push(report.log.synthesized ? 'Метаданные log синтезированы.' : 'Метаданные log восстановлены.');
        if (report.output) summary.push(`Файл: ${report.output.file} (${formatBytes(report.output.bytes)}).`);
        if (report.dumpDir && !report.dryRun) summary.push(`Битые куски: ${report.dumpDir}, карта в manifest.json.`);
        if (report.dryRun) summary.push('Режим --dry-run: ничего не записано.');
        report.message = summary.join(' ');

        return { result: report, exitCode: report.needed && report.recovered.entries > 0 ? 0 : 1 };
    } catch (error) {
        if (error.exitCode === 2) throw error;
        throw Object.assign(new Error(`Не удалось прочитать HAR (${error.code || 'ошибка чтения'}).`), { exitCode: 2 });
    } finally {
        if (source) {
            source.destroy();
            if (source.closed === false) await once(source, 'close').catch(() => {});
        }
        if (fd !== null) {
            try {
                fs.closeSync(fd);
            } catch {
                // дескриптор уже закрыт
            }
        }
        if (temporary && !published) {
            try {
                fs.unlinkSync(temporary);
            } catch {
                // временный файл мог не создаться
            }
        }
    }
}

function printError(error, json) {
    let message = 'Не удалось обработать HAR: неизвестная ошибка.';
    if (error instanceof Error && typeof error.message === 'string') {
        message = error.exitCode === 2 ? error.message : `Не удалось обработать HAR: ${error.message}`;
    }
    const payload = json ? { error: message, exitCode: 2 } : { message: `Ошибка: ${message}` };
    process.stderr.write(`${formatResult(payload, { json: Boolean(json) })}\n`);
    process.exitCode = 2;
}

async function main() {
    let options;
    try {
        options = parseArgs(process.argv.slice(2));
    } catch (error) {
        printError(error, process.argv.includes('--json'));
        return;
    }
    try {
        const { result, exitCode } = await run(options);
        // Текстовый режим — только сводка-сообщение: renderText для объекта с
        // непустым items ушёл бы в formatList с чужими колонками.
        const payload = options.json ? result : { command: COMMAND, message: result.message };
        process.stdout.write(`${formatResult(payload, { json: options.json, pretty: options.pretty })}\n`);
        process.exitCode = exitCode;
    } catch (error) {
        printError(error, options.json);
    }
}

module.exports = { parseArgs, run };

if (require.main === module) main();
