// lib/sfc.js — разбор Vue SFC (.vue) на верхнеуровневые блоки. Без зависимостей.
// Script-проекция сохраняет длину и переводы строк файла, поэтому все смещения и номера
// строк в ней совпадают с исходником: TS/JS-разборы скилла работают с проекцией без изменений.

const WS = /[ \t\r\n\f\v]/;
const LANGS = ['ts', 'tsx', 'js', 'jsx'];
const OPEN_NAME = /^<([A-Za-z][\w:.-]*)/;
const OPEN_TEMPLATE = /^<template(?=[\s/>])/i;
const CLOSE_TEMPLATE = /^<\/template(?=[\s/>])/i;
const blank = (s) => s.replace(/[^\n]/g, ' ');
const blankComments = (s) => s.replace(/<!--[\s\S]*?-->/g, (c) => blank(c));
// Свёрнутое имя компонента: UserCard, user-card и userCard дают одно и то же.
const foldName = (s) => s.replace(/-/g, '').toLowerCase();

function lineStartsOf(text) {
    const starts = [0];
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
    return starts;
}

function lineAtOf(starts) {
    return (idx) => {
        let lo = 0, hi = starts.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (starts[mid] <= idx) lo = mid; else hi = mid - 1;
        }
        return lo + 1;
    };
}

function parseAttrs(source) {
    const attrs = Object.create(null);
    const re = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    let m;
    while ((m = re.exec(source))) {
        attrs[m[1]] = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : true;
    }
    return attrs;
}

/**
 * Разбирает содержимое .vue на верхнеуровневые блоки.
 * @param {string} content Текст файла.
 * @returns {{lang: string, blocks: object[], scriptText: string, scriptLines: number[][], template: object|null}}
 *   lang — атрибут lang первого script-блока с содержимым (ts | tsx | js | jsx), по умолчанию 'js';
 *   blocks — [{type, attrs, open, startLine, endLine}] в порядке следования, строки 1-based включительно,
 *            open — открывающий тег как в файле (например `<script setup lang="ts">`);
 *   scriptText — проекция: та же длина и те же переводы строк, вне script-блоков пробелы;
 *   scriptLines — [[from, to], …] диапазоны строк содержимого script-блоков;
 *   template — {startLine, endLine, contentStartLine, text} первого блока с содержимым или null;
 *              text — содержимое шаблона без HTML-комментариев (заменены пробелами),
 *              contentStartLine — строка первого символа содержимого.
 * Комментарии в корне файла пропускаются (закомментированный блок — не блок). Внутри <template>
 * вложенные <template> учитываются по глубине; script и style — raw text до первого закрывающего
 * тега после начала блока. Битый файл не бросает исключений: блок без закрывающего тега тянется
 * до конца файла.
 */
function parseSfc(content) {
    const text = content.replace(/^\uFEFF/, '');
    const lineAt = lineAtOf(lineStartsOf(text));
    const lower = text.toLowerCase();
    const n = text.length;
    const blocks = [];
    const scripts = [];
    let lang = null, template = null, i = 0;
    while (i < n) {
        while (i < n && WS.test(text[i])) i++;
        if (text.startsWith('<!--', i)) {
            const end = text.indexOf('-->', i + 4);
            i = end < 0 ? n : end + 3;
            continue;
        }
        if (i >= n) break;
        const open = OPEN_NAME.exec(text.slice(i, i + 200));
        if (!open || text[i] !== '<') {
            const next = text.indexOf('<', i + 1);
            if (next < 0) break;
            i = next;
            continue;
        }
        const type = open[1].toLowerCase();
        let j = i + 1 + open[1].length, quote = null;
        for (; j < n; j++) {
            const c = text[j];
            if (quote) { if (c === quote) quote = null; continue; }
            if (c === '"' || c === "'") quote = c;
            else if (c === '>') break;
        }
        if (j >= n) break;
        const head = text.slice(i + 1 + open[1].length, j);
        const selfClosing = /\/\s*$/.test(head);
        const attrs = parseAttrs(selfClosing ? head.replace(/\/\s*$/, '') : head);
        const startLine = lineAt(i);
        const cs = j + 1;
        let ce, k;
        if (selfClosing) {
            k = cs; ce = cs;
        } else if (type === 'template') {
            let depth = 1;
            k = cs;
            while (k < n) {
                const lt = text.indexOf('<', k);
                if (lt < 0 || lt >= n - 1) { k = n; break; }
                if (text.startsWith('<!--', lt)) { const e = text.indexOf('-->', lt + 4); k = e < 0 ? n : e + 3; continue; }
                if (CLOSE_TEMPLATE.test(text.slice(lt, lt + 12))) { if (--depth === 0) { k = lt; break; } k = lt + 10; continue; }
                if (OPEN_TEMPLATE.test(text.slice(lt, lt + 11))) { if (text[lt + 9] !== '/') depth++; k = lt + 9; continue; }
                k = lt + 1;
            }
            ce = k = Math.min(k, n);
        } else {
            // raw-text: содержимое до первого </type ПОСЛЕ начала блока (закрывающий тег в
            // закомментированном блоке выше по файлу не должен обрывать поиск)
            const marker = '</' + type;
            k = lower.indexOf(marker, cs);
            while (k >= 0 && !/[\s/>]/.test(lower[k + marker.length])) k = lower.indexOf(marker, k + 1);
            ce = k = k < 0 ? n : k;
        }
        const gt = selfClosing ? j : text.indexOf('>', k);
        const endLine = lineAt(gt < 0 ? n - 1 : gt);
        blocks.push({type, attrs: Object.assign({}, attrs), open: text.slice(i, j + 1), startLine, endLine});
        if (type === 'script' && ce > cs) {
            scripts.push([cs, ce]);
            if (!lang) lang = LANGS.includes(attrs.lang) ? attrs.lang : 'js';
        }
        if (type === 'template' && !template && ce > cs) {
            template = {startLine, endLine, contentStartLine: lineAt(cs), text: blankComments(text.slice(cs, ce))};
        }
        i = gt < 0 ? n : gt + 1;
    }
    let projection = blank(text);
    for (const [s, e] of scripts) projection = projection.slice(0, s) + text.slice(s, e) + projection.slice(e);
    return {
        lang: lang || 'js',
        blocks,
        scriptText: projection,
        scriptLines: scripts.map(([s, e]) => [lineAt(s), lineAt(e - 1)]),
        template
    };
}

module.exports = {parseSfc, foldName};
