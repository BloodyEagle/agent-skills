const fs = require('fs');
const path = require('path');
const {SOURCE_EXT} = require('./lib/files');
const {parseSymbols, sourceCodeMask} = require('./lib/symbols');
const {parseSfc} = require('./lib/sfc');
const {readRequestsFile} = require('./lib/requests-file');

let args = {};
// Порядок разбора: argv-JSON (pwsh 7.3+/bash/cmd) → argv key=value → stdin (обратная совместимость).
const first = process.argv[2];
if (first && first.startsWith('{')) {
    try {
        Object.assign(args, JSON.parse(first));
    } catch (e) {
        // невалидный JSON — продолжаем со следующими источниками
    }
}
for (const a of process.argv.slice(2)) {
    if (a.startsWith('{')) continue; // argv-JSON уже разобран выше — не интерпретировать как ключ=значение
    const i = a.indexOf('=');
    if (i !== -1 && a.slice(0, i)) args[a.slice(0, i)] = a.slice(i + 1);
}
if (!Object.keys(args).length && process.stdin.isTTY !== true) {
    try {
        Object.assign(args, JSON.parse(fs.readFileSync(0, 'utf-8').trim() || '{}'));
    } catch (e) {
        // невалидный stdin — работаем с пустыми аргументами
    }
}

const cwd = process.cwd();

const VUE_DECL = /^(const|let|var)\s+([$_\p{ID_Start}][$\u200C\u200D\p{ID_Continue}]*)/u;
const VUE_MACRO = /^(defineProps|defineEmits|defineExpose|defineOptions|defineSlots)\b/;

function formatSymbolLine(symbol, compact) {
    return compact
        ? (symbol.endLine != null ? `L${symbol.line}-${symbol.endLine}` : `L${symbol.line}`) + ` [${symbol.kind}] ${symbol.name}`
        : `  L${String(symbol.line).padStart(4)}  [${symbol.kind}] ${symbol.name}`;
}

function formatBlockLine(block, compact) {
    return compact
        ? `L${block.startLine}-${block.endLine} [${block.type}] ${block.open}`
        : `  L${String(block.startLine).padStart(4)}  [${block.type}] ${block.open}  L${block.startLine}-${block.endLine}`;
}

/**
 * Дополнительные объявления `<script setup>`: верхнеуровневые const/let/var и макросы
 * defineProps/defineEmits/defineExpose/defineOptions/defineSlots. Строки — по маске кода
 * проекции скрипта (комментарии и строки не дают ложных объявлений), глубина скобок — от
 * начала файла. Имена, уже попавшие в parseSymbols (без списка параметров), не дублируются.
 * @param {object} sfc Результат parseSfc.
 * @param {{name: string}[]} symbols Объявления parseSymbols(scriptText).
 * @returns {{kind: string, name: string, line: number}[]} Дополнительные объявления.
 */
function vueExtraDeclarations(sfc, symbols) {
    const extra = [];
    const seen = new Set(symbols.map(s => s.name.split('(')[0]));
    const maskLines = sourceCodeMask(sfc.scriptText).split('\n');
    const inSetup = new Array(maskLines.length + 1).fill(false);
    for (const block of sfc.blocks) {
        if (block.type !== 'script' || !Object.prototype.hasOwnProperty.call(block.attrs, 'setup')) continue;
        for (let line = block.startLine; line <= block.endLine && line <= maskLines.length; line++) inSetup[line] = true;
    }
    let depth = 0;
    for (let i = 0; i < maskLines.length; i++) {
        const code = maskLines[i];
        if (inSetup[i + 1] && depth === 0) {
            const text = code.trim();
            let m;
            if ((m = VUE_DECL.exec(text))) {
                const [, kind, name] = m;
                if (!seen.has(name)) {
                    seen.add(name);
                    extra.push({kind, name, line: i + 1});
                }
            } else if ((m = VUE_MACRO.exec(text))) {
                const name = m[1];
                if (!seen.has(name)) {
                    seen.add(name);
                    extra.push({kind: 'macro', name, line: i + 1});
                }
            }
        }
        for (const ch of code) {
            if (ch === '{') depth++;
            else if (ch === '}' && depth > 0) depth--;
        }
    }
    return extra;
}

/**
 * Собирает строки outline для Vue SFC: блоки, объявления скрипта и дополнительные
 * объявления, по номеру строки; при совпадении строки блок идёт раньше объявлений.
 * @param {object} sfc Результат parseSfc.
 * @param {object[]} symbols Результат parseSymbols(scriptText).
 * @param {boolean} compact Компактный формат строк.
 * @returns {string[]} Строки outline в порядке вывода.
 */
function vueOutlineLines(sfc, symbols, compact) {
    const entries = [];
    sfc.blocks.forEach((block, index) => entries.push({
        line: block.startLine, order: 0, seq: index, text: formatBlockLine(block, compact)
    }));
    symbols.forEach((symbol, index) => entries.push({
        line: symbol.line, order: 1, seq: index, text: formatSymbolLine(symbol, compact)
    }));
    vueExtraDeclarations(sfc, symbols).forEach((decl, index) => entries.push({
        line: decl.line, order: 2, seq: index, text: formatSymbolLine(decl, compact)
    }));
    entries.sort((a, b) => a.line - b.line || a.order - b.order || a.seq - b.seq);
    return entries.map(entry => entry.text);
}

/**
 * Один outline-запрос: payload либо {error}. Явный batch выполняет несколько файлов
 * одним вызовом без повторной обвязки tool-call.
 */
function runOutline(params) {
    const fileArg = String(params.file || '');
    const file = path.resolve(cwd, fileArg);
    // Правило 11 скилла: пути вне рабочей директории отклоняются
    const relFile = path.relative(cwd, file);
    if (relFile === '..' || relFile.startsWith('..' + path.sep) || path.isAbsolute(relFile))
        return {error: 'Путь вне рабочей директории запрещён: ' + fileArg};
    const sourceExt = process.platform === 'win32' ? path.extname(file).toLowerCase() : path.extname(file);
    const vueFile = sourceExt === '.vue';
    if (!fileArg || (!SOURCE_EXT.includes(sourceExt) && !vueFile) || !fs.existsSync(file) || !fs.statSync(file).isFile())
        return {error: 'Исходный файл не найден: ' + fileArg};

    const text = fs.readFileSync(file, 'utf8');
    const limit = Math.max(1, Number(params.limit) || 60);
    // compact=1 (opt-in): без декоративного выравнивания; для объявлений с известным концом
    // диапазон L<start>-<end> — полный span объявления (как endLine в graph), поэтому
    // точечное чтение считается как limit = end - start + 1. Legacy-формат не изменён:
    // те же номера, kind, name и порядок.
    const compact = params.compact === true || params.compact === '1' || params.compact === 'true';
    // Для .vue строки — блоки SFC, объявления скрипта (по проекции scriptText) и
    // дополнительные объявления <script setup>, общий список по номеру строки; для остальных
    // расширений формат и ответ побайтно прежние.
    let entries;
    let lang;
    if (vueFile) {
        const sfc = parseSfc(text);
        const symbols = parseSymbols(sfc.scriptText);
        entries = vueOutlineLines(sfc, symbols, compact);
        lang = sfc.lang;
    } else {
        entries = parseSymbols(text).map(s => formatSymbolLine(s, compact));
    }
    const outline = entries.slice(0, limit).join('\n');

    // Массив symbols в вывод не включаем: он дублирует outline и удваивает расход токенов.
    return {
        file: fileArg,
        lines: text.replace(/\r\n?/g, '\n').split('\n').length,
        count: entries.length,
        ...(lang !== undefined ? {lang} : {}),
        ...(entries.length > limit ? {truncated: true} : {}),
        outline: outline || '(объявления не найдены)'
    };
}

/**
 * Batch outline: requests=[{"file": ...}] либо requests_file (UTF-8 JSON внутри проекта).
 * Каждый элемент получает свой ответ либо {index, error}. Exit 0 при хотя бы одном
 * выполненном запросе, 1 — при полном провале.
 */
function runOutlineBatch() {
    let requests = args.requests;
    if (typeof requests === 'string') {
        try {
            requests = JSON.parse(requests);
        } catch (e) {
            fail('Некорректный JSON в requests: ' + e.message);
        }
    }
    if (args.requests_file !== undefined && args.requests_file !== null && args.requests_file !== '') {
        try {
            requests = readRequestsFile(String(args.requests_file), cwd);
        } catch (e) {
            fail('Не удалось прочитать requests_file: ' + e.message);
        }
    }
    if (!Array.isArray(requests) || !requests.length)
        fail('requests должен быть непустым JSON-массивом запросов {"file": "src/a.ts"}');
    for (let i = 0; i < requests.length; i++) {
        const r = requests[i];
        if (!r || typeof r !== 'object' || Array.isArray(r)) fail('requests[' + i + ']: элемент должен быть объектом');
    }
    const results = new Array(requests.length);
    let failed = 0;
    requests.forEach((r, i) => {
        const payload = runOutline(r);
        if (payload.error) {
            results[i] = {index: i, error: payload.error};
            failed++;
        } else {
            results[i] = {index: i, ...payload};
        }
    });
    emit({batch: true, total: requests.length, failed, results});
    process.exit(failed === requests.length ? 1 : 0);
}

const emit = (obj) => console.log(JSON.stringify(obj));
const fail = (msg) => {
    emit({error: msg});
    process.exit(1);
};

if (args.requests !== undefined && args.requests !== null || args.requests_file !== undefined && args.requests_file !== null && args.requests_file !== '') {
    runOutlineBatch();
} else {
    const payload = runOutline(args);
    if (payload.error) fail(payload.error);
    emit(payload);
}
