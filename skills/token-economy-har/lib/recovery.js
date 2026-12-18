'use strict';

// Толерантное восстановление битых HAR для salvage.js. В отличие от строгого
// lib/parse.js сканер не отвергает документ: он собирает сырые куски записей
// log.entries с байтовыми оффсетами, а стратегии починки (замена литералов,
// досборка обрезанного хвоста, перекройка склеенных записей) дают максимум
// данных. Гарантий полноты нет: повреждённая кавычка может склеить соседние
// записи в один кусок — такой кусок перекраивается, остаток выгружается как
// битый.

const PREFIX_LIMIT = 1024 * 1024; // максимум метаданных до массива entries
const TRAILING_LIMIT = 4096; // максимум сохраняемого мусора после документа
const PREVIEW_CHARS = 120;

const SPECIAL = /["\\\u0000-\u001f]/g;
const PROBE_LIMIT = 16; // строка длиннее заведомо не равна "entries"

function whitespace(character) {
    return character === ' ' || character === '\n' || character === '\r' || character === '\t';
}

function tryParse(text) {
    try {
        return { ok: true, value: JSON.parse(text) };
    } catch (error) {
        return { ok: false, error };
    }
}

// Сообщение Node вида «Unexpected token N, ..."NaN"... is not valid JSON»
// содержит фрагмент тела — в диагностику попадать не должно.
function sanitizeJsonError(error) {
    const message = error && typeof error.message === 'string' ? error.message : '';
    const position = /position (\d+)/.exec(message);
    return position ? `Некорректный JSON около позиции ${position[1]}.` : 'Некорректный JSON.';
}

function isEntryObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// Толерантный строка-осведомлённый сканер. Режимы: seek (ищем ключ "entries"
// и его массив), entries (между записями), entry (внутри куска записи),
// done (после закрытия массива — всё уходит в trailing). Никогда не бросает
// исключений по структуре документа.
class ChunkScanner {
    constructor({ startInEntries = false } = {}) {
        this.mode = startInEntries ? 'entries' : 'seek';
        this.expectEntry = true;
        this.inString = false;
        this.escaped = false;
        this.stack = []; // открытые скобки текущей записи
        this.seekState = 'any'; // any | wantColon | wantBracket
        this.lastSig = ''; // последний значимый символ вне строк
        this.strProbe = '';
        this.strTooLong = false;
        this.strFromKey = false;
        this.prefix = '';
        this.prefixTruncated = false;
        this.foundEntries = false;
        this.closed = false;
        this.index = 0;
        this.bytesDone = 0;
        this.entryParts = [];
        this.entryStart = -1;
        this.entryOffset = -1;
        this.trailing = '';
        this.trailingTruncated = false;
    }

    appendTrailing(text) {
        const room = TRAILING_LIMIT - this.trailing.length;
        if (room <= 0) {
            this.trailingTruncated = true;
            return;
        }
        if (text.length > room) {
            this.trailing += text.slice(0, room);
            this.trailingTruncated = true;
            return;
        }
        this.trailing += text;
    }

    // Возвращает куски записей, завершённые в этом фрагменте текста.
    scan(text) {
        if (this.mode === 'done') {
            this.appendTrailing(text);
            return [];
        }
        const baseBytes = this.bytesDone;
        this.bytesDone += Buffer.byteLength(text);
        const out = [];
        const n = text.length;
        let i = 0;
        if (this.mode === 'entry' && this.entryStart < 0) this.entryStart = 0;
        while (i < n) {
            if (this.inString) {
                SPECIAL.lastIndex = i;
                const match = SPECIAL.exec(text);
                if (!match) {
                    // строка продолжается за пределами фрагмента
                    if (this.mode === 'entry') {
                        this.entryParts.push(text.slice(this.entryStart));
                        this.entryStart = 0;
                    } else if (this.mode === 'seek' && !this.strTooLong) {
                        this.strProbe += text.slice(i);
                        if (this.strProbe.length > PROBE_LIMIT) {
                            this.strTooLong = true;
                            this.strProbe = '';
                        }
                    }
                    break;
                }
                const j = match.index;
                if (this.mode === 'entry') {
                    this.entryParts.push(text.slice(this.entryStart, j));
                    this.entryStart = j;
                } else if (this.mode === 'seek' && !this.strTooLong) {
                    this.strProbe += text.slice(i, j);
                    if (this.strProbe.length > PROBE_LIMIT) {
                        this.strTooLong = true;
                        this.strProbe = '';
                    }
                }
                i = j;
                const character = text[i];
                if (this.escaped) {
                    this.escaped = false;
                    i++;
                    continue;
                }
                if (character === '\\') {
                    this.escaped = true;
                    i++;
                    continue;
                }
                if (character !== '"') {
                    // управляющий символ внутри строки — содержимое, а не закрытие
                    if (this.mode === 'seek' && !this.strTooLong) {
                        this.strProbe += character;
                        if (this.strProbe.length > PROBE_LIMIT) {
                            this.strTooLong = true;
                            this.strProbe = '';
                        }
                    }
                    if (this.mode === 'entry') {
                        this.entryParts.push(character);
                        this.entryStart = i + 1;
                    }
                    i++;
                    continue;
                }
                this.inString = false;
                if (this.mode === 'seek') {
                    if (!this.strTooLong && this.strFromKey && this.strProbe === 'entries'
                        && (this.lastSig === '{' || this.lastSig === ',')) {
                        this.seekState = 'wantColon';
                    }
                    this.strProbe = '';
                    this.strTooLong = false;
                }
                if (this.mode === 'entry') {
                    this.entryParts.push(text.slice(this.entryStart, i + 1));
                    this.entryStart = i + 1;
                }
                i++;
                continue;
            }

            if (this.mode === 'entry') {
                const character = text[i];
                if (character === '"') {
                    this.inString = true;
                    this.escaped = false;
                    i++;
                    continue;
                }
                if (character === '{' || character === '[') {
                    this.stack.push(character);
                    i++;
                    continue;
                }
                if (character === '}' || character === ']') {
                    const top = this.stack.pop();
                    if (top) {
                        i++;
                        continue;
                    }
                    if (character === ']') {
                        // скобки записи не закрыты — отдаём накопленное как обрывок
                        const raw = this.entryParts.join('') + text.slice(this.entryStart, i);
                        out.push({ index: this.index++, offset: this.entryOffset, raw, truncated: true });
                        this.entryParts = [];
                        this.entryStart = -1;
                        this.mode = 'done';
                        this.closed = true;
                        this.appendTrailing(text.slice(i + 1));
                        i = text.length;
                        continue;
                    }
                    // лишний '}' между записями — мусор
                    i++;
                    continue;
                }
                if (character === ',' && this.stack.length === 0) {
                    const raw = this.entryParts.join('') + text.slice(this.entryStart, i);
                    out.push({ index: this.index++, offset: this.entryOffset, raw, truncated: false });
                    this.entryParts = [];
                    this.entryStart = -1;
                    this.mode = 'entries';
                    this.expectEntry = true;
                    i++;
                    continue;
                }
                i++;
                continue;
            }

            if (this.mode === 'entries') {
                const character = text[i];
                if (whitespace(character)) {
                    i++;
                    continue;
                }
                if (character === '"') {
                    this.inString = true;
                    this.escaped = false;
                    i++;
                    continue;
                }
                if (character === '{') {
                    this.mode = 'entry';
                    this.stack = ['{']; // собственная скобка записи — часть стека
                    this.entryParts = [];
                    this.entryStart = i;
                    this.entryOffset = baseBytes + Buffer.byteLength(text.slice(0, i));
                    this.expectEntry = false;
                    i++;
                    continue;
                }
                if (character === ']') {
                    this.mode = 'done';
                    this.closed = true;
                    this.appendTrailing(text.slice(i + 1));
                    i = text.length;
                    continue;
                }
                if (character === ',') {
                    this.expectEntry = true;
                    i++;
                    continue;
                }
                // прочий мусор между записями — пропускаем
                i++;
                continue;
            }

            // mode === 'seek'
            const character = text[i];
            if (whitespace(character)) {
                i++;
                continue;
            }
            if (character === '"') {
                this.inString = true;
                this.escaped = false;
                this.strProbe = '';
                this.strTooLong = false;
                this.strFromKey = this.lastSig === '{' || this.lastSig === ',';
                i++;
                continue;
            }
            if (this.seekState === 'any') {
                this.lastSig = character;
                i++;
                continue;
            }
            if (this.seekState === 'wantColon') {
                this.seekState = character === ':' ? 'wantBracket' : 'any';
                this.lastSig = character;
                i++;
                continue;
            }
            // seekState === 'wantBracket'
            if (character === '[') {
                this.foundEntries = true;
                this.prefix += text.slice(0, i);
                if (Buffer.byteLength(this.prefix) > PREFIX_LIMIT) {
                    this.prefix = this.prefix.slice(0, Math.floor(PREFIX_LIMIT / 2));
                    this.prefixTruncated = true;
                }
                this.mode = 'entries';
                this.expectEntry = true;
                i++;
                continue;
            }
            this.seekState = 'any';
            this.lastSig = character;
            i++;
        }
        if (this.mode === 'entry') {
            this.entryParts.push(text.slice(this.entryStart));
            this.entryStart = 0;
        } else if (this.mode === 'seek') {
            this.prefix += text;
            if (Buffer.byteLength(this.prefix) > PREFIX_LIMIT) {
                this.prefix = this.prefix.slice(0, Math.floor(PREFIX_LIMIT / 2));
                this.prefixTruncated = true;
            }
        }
        return out;
    }

    // Возвращает хвостовые куски и сводку по документу. Один вызов на сканер.
    finish() {
        const chunks = [];
        if (this.mode === 'entry') {
            chunks.push({ index: this.index++, offset: this.entryOffset, raw: this.entryParts.join(''), truncated: true });
            this.entryParts = [];
            this.entryStart = -1;
        }
        return {
            chunks,
            foundEntries: this.foundEntries,
            closed: this.closed,
            prefix: this.prefix,
            prefixTruncated: this.prefixTruncated,
            trailing: this.trailing,
            trailingTruncated: this.trailingTruncated
        };
    }
}

// Заменяет вне строк голые NaN/-Infinity/Infinity/undefined на null — частый
// бой экспортёров на JS. Возвращает { text, changes }.
function repairLiterals(text) {
    let out = '';
    let changes = 0;
    let inString = false;
    let escaped = false;
    let i = 0;
    const n = text.length;
    const isWord = code => (code >= 97 && code <= 122) || (code >= 65 && code <= 90)
        || (code >= 48 && code <= 57) || code === 95 || code === 46; // [A-Za-z0-9_.]
    const literals = [];
    while (i < n) {
        const character = text[i];
        if (inString) {
            if (escaped) {
                escaped = false;
            } else if (character === '\\') {
                escaped = true;
            } else if (character === '"') {
                inString = false;
            }
            out += character;
            i++;
            continue;
        }
        if (character === '"') {
            inString = true;
            escaped = false;
            out += character;
            i++;
            continue;
        }
        literals.length = 0;
        if (character === '-') literals.push('-Infinity');
        else if (character === 'I') literals.push('Infinity');
        else if (character === 'N') literals.push('NaN');
        else if (character === 'u') literals.push('undefined');
        let replaced = false;
        for (const literal of literals) {
            if (!text.startsWith(literal, i)) continue;
            const prev = out.length ? out.charCodeAt(out.length - 1) : 0;
            const next = i + literal.length < n ? text.charCodeAt(i + literal.length) : 0;
            if (isWord(prev) || isWord(next) || next === 45) continue; // часть идентификатора
            out += 'null';
            changes++;
            i += literal.length;
            replaced = true;
            break;
        }
        if (replaced) continue;
        out += character;
        i++;
    }
    return { text: out, changes };
}

// Достраивает обрезанный JSON-фрагмент до синтаксически валидного: гасит
// незавершённые escape, закрывает строку и скобки, завершает или отрезает
// висячий литерал, убирает лишние запятые, дополняет "ключ": значением null.
// На цельном, но невалидном тексте возвращает его почти без изменений.
function repairTail(text) {
    const stack = [];
    let inString = false;
    let escaped = false;
    let escapeStart = -1;
    let uLeft = 0;
    let strWasKey = false;
    let lastSig = '';
    let primStart = -1;
    let i = 0;
    const n = text.length;
    while (i < n) {
        const character = text[i];
        if (inString) {
            if (escaped) {
                escaped = false;
                if (character === 'u') uLeft = 4;
                i++;
                continue;
            }
            if (character === '\\') {
                escaped = true;
                escapeStart = i;
                uLeft = 0;
                i++;
                continue;
            }
            if (uLeft > 0) {
                if (/[0-9a-fA-F]/.test(character)) {
                    uLeft--;
                    i++;
                    continue;
                }
                uLeft = 0;
            }
            if (character === '"') {
                inString = false;
                lastSig = '"';
                primStart = -1;
            }
            i++;
            continue;
        }
        if (whitespace(character)) {
            if (primStart >= 0) {
                primStart = -1;
                lastSig = '0'; // завершённый литерал
            }
            i++;
            continue;
        }
        if (character === '"') {
            inString = true;
            escaped = false;
            uLeft = 0;
            strWasKey = stack.length > 0 && stack[stack.length - 1] === '{'
                && (lastSig === '{' || lastSig === ',');
            primStart = -1;
            i++;
            continue;
        }
        if (character === '{' || character === '[') {
            stack.push(character);
            lastSig = character;
            primStart = -1;
            i++;
            continue;
        }
        if (character === '}' || character === ']') {
            if (stack.length) stack.pop();
            lastSig = character;
            primStart = -1;
            i++;
            continue;
        }
        if (character === ',') {
            lastSig = ',';
            primStart = -1;
            i++;
            continue;
        }
        if (character === ':') {
            lastSig = ':';
            primStart = -1;
            i++;
            continue;
        }
        if (primStart < 0) primStart = i;
        i++;
    }

    let base = text;
    let add = '';
    if (inString && (escaped || uLeft > 0) && escapeStart >= 0) {
        base = base.slice(0, escapeStart);
        escaped = false;
        uLeft = 0;
    }
    if (inString) {
        base += '"';
        if (strWasKey) add = ':null';
    } else if (primStart >= 0) {
        const verdict = completeLiteral(base.slice(primStart));
        if (verdict === null) base = base.slice(0, primStart);
        else if (verdict !== '') base = base.slice(0, primStart) + verdict;
    }
    if (!inString) {
        for (let guard = 0; guard < 16; guard++) {
            let k = base.length - 1;
            while (k >= 0 && whitespace(base[k])) k--;
            if (k < 0) break;
            const tail = base[k];
            if (tail === ',') {
                base = base.slice(0, k);
                continue;
            }
            if (tail === ':') add = 'null';
            break;
        }
    }
    for (let k = stack.length - 1; k >= 0; k--) add += stack[k] === '{' ? '}' : ']';
    return base + add;
}

// Чем дополнить незавершённый литерал: 'true'/'false'/'null' — дописать,
// '' — годен как есть, null — отрезать.
function completeLiteral(prim) {
    if (/^(?:t|tr|tru)$/.test(prim)) return 'true';
    if (/^(?:f|fa|fal|fals)$/.test(prim)) return 'false';
    if (/^(?:n|nu|nul)$/.test(prim)) return 'null';
    if (/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(prim) && /\d/.test(prim)) return '';
    return null;
}

// Второй шанс для обрывка хвоста: если досборка не сработала (обрыв попал в
// середину ключа или значения), отрезать хвост по последним запятым вне строк
// и достроить заново. Кандидаты — от последней запятой к первым, потери
// ограничены maxAttempts. Возвращает починенный текст или null.
function repairTrimTail(text, maxAttempts = 8) {
    const commas = [];
    let inString = false;
    let escaped = false;
    for (let i = 0; i < text.length; i++) {
        const character = text[i];
        if (inString) {
            if (escaped) escaped = false;
            else if (character === '\\') escaped = true;
            else if (character === '"') inString = false;
            continue;
        }
        if (character === '"') inString = true;
        else if (character === ',') commas.push(i);
    }
    for (let k = commas.length - 1, tried = 0; k >= 0 && tried < maxAttempts; k--, tried++) {
        const repaired = repairTail(text.slice(0, commas[k]));
        if (tryParse(repaired).ok) return repaired;
    }
    return null;
}

// Разбор одного куска: как есть → литералы → (для обрывка хвоста) досборка.
// outcome: 'ok' (сырой кусок валиден), 'repaired' (починен, entry готов),
// 'broken' (не спасён; error — причина без фрагментов тела).
function recoverChunk(chunk) {
    const first = tryParse(chunk.raw);
    if (first.ok) {
        if (isEntryObject(first.value)) return { outcome: 'ok', entry: first.value };
        return { outcome: 'broken', error: 'Кусок не является записью-объектом.' };
    }
    const lastError = sanitizeJsonError(first.error);
    const literals = repairLiterals(chunk.raw);
    let text = literals.text;
    const strategies = [];
    if (literals.changes) strategies.push(`literals(${literals.changes})`);
    const literalsParsed = tryParse(text);
    if (literalsParsed.ok && isEntryObject(literalsParsed.value)) {
        return { outcome: 'repaired', entry: literalsParsed.value, strategy: strategies.join('+'), error: lastError };
    }
    if (chunk.truncated) {
        strategies.push('tail-close');
        text = repairTail(text);
        let tailParsed = tryParse(text);
        if (!(tailParsed.ok && isEntryObject(tailParsed.value))) {
            strategies.push('trim-tail');
            const trimmed = repairTrimTail(literals.text);
            if (trimmed) {
                text = trimmed;
                tailParsed = tryParse(text);
            } else tailParsed = { ok: false };
        }
        if (tailParsed.ok && isEntryObject(tailParsed.value)) {
            return { outcome: 'repaired', entry: tailParsed.value, strategy: strategies.join('+'), error: lastError };
        }
    }
    return { outcome: 'broken', error: lastError };
}

// Перекройка склеенного куска: сначала тот же сканер в режиме массива
// записей ищет сбалансированные под-объекты. Если строка «дернулась» из-за
// нечётной кавычки, под-объекты не находятся — тогда ищем границу «},{» по
// байтам и пробуем чистый хвост свежим сканером (повреждение до границы,
// хвост после неё обычно цел). Оффсеты подкусков — байты внутри raw;
// вызывающий прибавляет оффсет родителя.
function resplitChunk(raw) {
    const scanner = new ChunkScanner({ startInEntries: true });
    const chunks = scanner.scan(raw);
    const finishInfo = scanner.finish();
    chunks.push(...finishInfo.chunks);
    const recovered = [];
    const broken = [];
    for (const sub of chunks) {
        const result = recoverChunk(sub);
        if (result.outcome === 'broken') broken.push({ chunk: sub, result });
        else recovered.push({ chunk: sub, result });
    }
    if (recovered.length) return { recovered, broken };
    const positions = [];
    for (let from = raw.indexOf('},{'); from >= 0 && positions.length < 16; from = raw.indexOf('},{', from + 1)) {
        positions.push(from);
    }
    for (let k = positions.length - 1, tried = 0; k >= 0 && tried < 8; k--, tried++) {
        const offset = positions[k] + 1;
        const tailScanner = new ChunkScanner({ startInEntries: true });
        const tailChunks = tailScanner.scan(raw.slice(offset));
        tailChunks.push(...tailScanner.finish().chunks);
        if (!tailChunks.length) continue;
        const tailRecovered = [];
        let allGood = true;
        for (const sub of tailChunks) {
            const shifted = { ...sub, offset: sub.offset + offset };
            const result = recoverChunk(shifted);
            if (result.outcome === 'broken') {
                allGood = false;
                break;
            }
            tailRecovered.push({ chunk: shifted, result });
        }
        if (!allGood || !tailRecovered.length) continue;
        const head = { index: 0, offset: 0, raw: raw.slice(0, offset), truncated: false };
        return {
            recovered: tailRecovered,
            broken: [{ chunk: head, result: { outcome: 'broken', error: 'Головная часть склеенного куска не разбирается; хвост спасён по границе «},{».' } }]
        };
    }
    return { recovered, broken };
}

// Дополняет починенную запись до минимума, нужного HAR 1.2 и DevTools:
// только отсутствующие (undefined) поля — значения, починенные литералами
// в null, не подменяются нулями, а синтетические значения честно помечены
// в _salvage (кастомное поле с подчёркиванием игнорируется потребителями HAR).
function completeEntry(entry, meta) {
    const completed = [];
    const ensure = (object, key, value, path) => {
        if (object[key] === undefined) {
            object[key] = value;
            completed.push(path || key);
        }
    };
    if (entry.startedDateTime === undefined) {
        entry.startedDateTime = '1970-01-01T00:00:00.000Z';
        completed.push('startedDateTime');
    }
    if (entry.time === undefined) {
        entry.time = 0;
        completed.push('time');
    }
    if (!isEntryObject(entry.request)) {
        entry.request = {};
        completed.push('request');
    }
    ensure(entry.request, 'method', '', 'request.method');
    ensure(entry.request, 'url', '', 'request.url');
    ensure(entry.request, 'httpVersion', 'unknown', 'request.httpVersion');
    ensure(entry.request, 'headersSize', -1, 'request.headersSize');
    ensure(entry.request, 'bodySize', -1, 'request.bodySize');
    if (!Array.isArray(entry.request.headers)) {
        entry.request.headers = [];
        completed.push('request.headers');
    }
    if (!Array.isArray(entry.request.cookies)) {
        entry.request.cookies = [];
        completed.push('request.cookies');
    }
    if (!Array.isArray(entry.request.queryString)) {
        entry.request.queryString = [];
        completed.push('request.queryString');
    }
    if (!isEntryObject(entry.response)) {
        entry.response = {};
        completed.push('response');
    }
    ensure(entry.response, 'status', 0, 'response.status');
    ensure(entry.response, 'statusText', '', 'response.statusText');
    ensure(entry.response, 'httpVersion', 'unknown', 'response.httpVersion');
    ensure(entry.response, 'redirectURL', '', 'response.redirectURL');
    ensure(entry.response, 'headersSize', -1, 'response.headersSize');
    ensure(entry.response, 'bodySize', -1, 'response.bodySize');
    if (!Array.isArray(entry.response.headers)) {
        entry.response.headers = [];
        completed.push('response.headers');
    }
    if (!Array.isArray(entry.response.cookies)) {
        entry.response.cookies = [];
        completed.push('response.cookies');
    }
    if (!isEntryObject(entry.response.content)) {
        entry.response.content = {};
        completed.push('response.content');
    }
    ensure(entry.response.content, 'size', 0, 'response.content.size');
    ensure(entry.response.content, 'mimeType', '', 'response.content.mimeType');
    entry._salvage = { ...(entry._salvage || {}), repaired: true, ...meta };
    if (completed.length) entry._salvage.completedFields = completed;
    return completed;
}

module.exports = {
    ChunkScanner,
    recoverChunk,
    resplitChunk,
    completeEntry,
    repairTail,
    repairTrimTail,
    repairLiterals,
    tryParse,
    sanitizeJsonError,
    PREFIX_LIMIT,
    TRAILING_LIMIT,
    PREVIEW_CHARS
};
