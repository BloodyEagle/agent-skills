'use strict';
// quarkus.js — профиль Quarkus поверх индекса: роли файлов, паспорт в info, HTTP- и WebSocket-эндпоинты (JAX-RS,
// REST-клиенты), CDI-бины и продюсеры, использования конфигурации, репозитории и запросы Panache, слушатели событий,
// каналов и планировщик. Работает с аннотациями, сохранёнными парсером (короткое имя + текст аргументов). Короткие имена,
// общие с другими фреймворками (Path, Produces, Singleton…), подтверждаются импортами файла (node.ns). spring.js не
// меняется: операции jv.js объединяют строки обоих профилей, поэтому Boot- и Quarkus-модули одного репозитория видны вместе.

const S = require('./spring');

// ---------- проверка коротких имён по импортам файла ----------
// пакеты, по которым подтверждается короткое имя: jakarta.* — Quarkus 3+ и 4.x, javax.* — Quarkus 2.x
const PKG = {
  rs: ['jakarta.ws.rs', 'javax.ws.rs'],
  reactive: ['org.jboss.resteasy.reactive'],
  cdi: ['jakarta.enterprise.inject', 'javax.enterprise.inject'],
  event: ['jakarta.enterprise.event', 'javax.enterprise.event'],
  scope: ['jakarta.enterprise.context', 'javax.enterprise.context', 'jakarta.inject', 'javax.inject'],
  config: ['org.eclipse.microprofile.config.inject'],
  mapping: ['io.smallrye.config'],
  restClient: ['org.eclipse.microprofile.rest.client.inject'], // @RegisterRestClient
  mongo: ['io.quarkus.mongodb.panache'], // @MongoEntity
  configRoot: ['io.quarkus.runtime.annotations'], // @ConfigRoot, @ConfigGroup (расширения Quarkus)
  scheduler: ['io.quarkus.scheduler'],
  ws: ['io.quarkus.websockets.next', 'jakarta.websocket', 'javax.websocket']
};
// имена, для которых index.js хранит импорты файла даже из «чужих» пакетов: явный импорт другого пакета опровергает коллизию
const WATCH = new Set(['Path', 'GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS', 'Produces', 'Consumes', 'Singleton', 'Dependent',
  'ApplicationScoped', 'RequestScoped', 'SessionScoped', 'Scheduled', 'Observes', 'ObservesAsync', 'Incoming', 'Outgoing', 'Channel', 'Emitter', 'Startup',
  'RegisterRestClient', 'ConfigProperty', 'ConfigMapping', 'MongoEntity', 'WebSocket', 'ServerEndpoint', 'IfBuildProfile', 'IfBuildProperty',
  'ConfigRoot', 'ConfigGroup', 'ConfigSection']);

/**
 * Принадлежит ли короткое имя name одному из пакетов pkgs — по импортам файла ns ({imp, wild}).
 * true — подтверждено; false — явный импорт указывает на другой пакет; null — импорта нет (тот же пакет, вложенный тип).
 */
function fromAny(ns, name, pkgs) {
  if (!ns) return null;
  const fqn = ns.imp.filter((x) => x.endsWith('.' + name));
  if (fqn.length) return fqn.some((x) => pkgs.some((p) => x.startsWith(p + '.')));
  return ns.wild.some((w) => pkgs.includes(w)) ? true : null;
}
/** Имя засчитывается, если импорт ему не противоречит. */
const by = (ns, name, pkgs) => fromAny(ns, name, pkgs) !== false;

// ---------- роли ----------
const TEST_ANN = new Set(['QuarkusTest', 'QuarkusIntegrationTest', 'QuarkusUnitTest', 'QuarkusMainTest', 'QuarkusMainIntegrationTest', 'QuarkusMainUnitTest']);
const SCOPE = ['ApplicationScoped', 'Singleton', 'RequestScoped', 'SessionScoped', 'Dependent'];

/** Роль Quarkus по аннотациям и заголовку главного типа; null — маркера нет, вызывающий берёт вид типа. */
function roleOf(d, ns) {
  const names = (d.ann || []).map((a) => a[0]);
  const has = (...xs) => xs.some((x) => names.includes(x));
  if (has('RegisterRestClient') && by(ns, 'RegisterRestClient', PKG.restClient)) return 'client';
  if (has('Path') && by(ns, 'Path', PKG.rs)) return 'controller';
  if (has('WebSocket', 'ServerEndpoint') && by(ns, has('WebSocket') ? 'WebSocket' : 'ServerEndpoint', PKG.ws)) return 'controller';
  if (/Panache(?:Mongo)?Repository(?:Base)?\s*</.test((d.implT || []).join(' '))) return 'repository'; // implements PanacheRepository<T>
  if (has('MongoEntity') && by(ns, 'MongoEntity', PKG.mongo)) return 'entity';
  if (has('ConfigMapping') && by(ns, 'ConfigMapping', PKG.mapping)) return 'properties';
  if (['ConfigRoot', 'ConfigGroup'].some((x) => has(x) && by(ns, x, PKG.configRoot)) || (has('ConfigSection') && by(ns, 'ConfigSection', PKG.mapping))) return 'config';
  if (SCOPE.some((s) => has(s) && by(ns, s, PKG.scope))) return 'bean';
  return null;
}

// ---------- паспорт (op=info) ----------
/** Строки паспорта сразу после строки фреймворка: модель REST и расширения Quarkus. */
function infoLines(b) {
  const ext = b.extensions || [];
  const rest = ['rest', 'resteasy'].filter((x) => ext.some((e) => e === x || e.startsWith(x + '-')));
  return ['REST: ' + (rest.length ? rest.map((x) => (x === 'rest' ? 'quarkus-rest (реактивный)' : 'quarkus-resteasy (classic)')).join(' + ') : 'не определён (нет quarkus-rest / quarkus-resteasy)'),
    ...(ext.length ? ['расширения Quarkus: ' + ext.join(', ')] : [])];
}

/** Строка данных после строки конфигурации: db-kind и движок миграций; пусто, если ничего не найдено. */
function dataLines(b, entries) {
  const kinds = [...new Set(entries.filter((e) => e.profile === 'default' && /^quarkus\.datasource(?:\.[^.]+)?\.db-kind$/.test(e.key)).map((e) => e.value).filter(Boolean))];
  const mig = ['flyway', 'liquibase'].filter((x) => (b.extensions || []).includes(x));
  const parts = [];
  if (kinds.length) parts.push('БД (db-kind): ' + kinds.join(', '));
  if (mig.length) parts.push('миграции: ' + mig.join(', '));
  return parts.length ? ['данные: ' + parts.join('; ')] : [];
}

// ==================== эндпоинты (задача 2) ====================
// как в spring.js: путь класса и метода склеиваются через один слэш
const joinPath = (a, b) => {
  const p = ('/' + a + '/' + b).replace(/\/+/g, '/');
  return p.length > 1 ? p.replace(/\/$/, '') : p;
};

const HTTP_ANN = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'];
const PARAM_RS = ['PathParam', 'QueryParam', 'HeaderParam', 'CookieParam', 'FormParam', 'MatrixParam', 'BeanParam'];
const PARAM_REACTIVE = ['RestPath', 'RestQuery', 'RestHeader', 'RestCookie', 'RestForm', 'RestMatrix'];
const SECURITY_ANN = ['RolesAllowed', 'PermitAll', 'DenyAll', 'Authenticated', 'PermissionsAllowed'];
const SECURITY_PKG = ['jakarta.annotation.security', 'javax.annotation.security', 'io.quarkus.security'];

/** HTTP-метод из аннотации метода: стандартные глаголы JAX-RS или строковый аргумент @HttpMethod. */
function httpOf(ann, ns) {
  for (const a of ann || []) if (HTTP_ANN.includes(a[0]) && by(ns, a[0], PKG.rs)) return a[0];
  const hm = (ann || []).find((a) => a[0] === 'HttpMethod' && by(ns, 'HttpMethod', PKG.rs));
  const v = hm ? (S.annArg(hm[1], 'value') || '').replace(/"/g, '').trim() : '';
  return v || null;
}

/** Строка параметра: аннотации JAX-RS/RESTEasy Reactive; параметр без них — тело запроса. */
function paramText(p, ns) {
  const anns = [];
  for (const name of p.a || []) {
    if (PARAM_RS.includes(name) && by(ns, name, PKG.rs)) anns.push('@' + name);
    else if (PARAM_REACTIVE.includes(name) && by(ns, name, PKG.reactive)) anns.push('@' + name);
    else if (name === 'Context' && by(ns, name, PKG.rs)) anns.push('@Context');
  }
  return (anns.length ? anns.map((x) => x + ' ').join('') : '') + p.t + ' ' + p.n;
}

/** Ограничение доступа с класса/метода: @RolesAllowed("user") и подобные; пусто — нет. */
function secText(list, ns) {
  const a = (list || []).find((x) => SECURITY_ANN.includes(x[0]) && by(ns, x[0], SECURITY_PKG));
  return a ? a[0] + (a[1] ? '(' + (a[1].length > 50 ? a[1].slice(0, 49) + '…' : a[1]) + ')' : '') : '';
}

/** @returns {Array<{http, path, cls, method, params, p, l, client?: boolean, sec?: string, kind?: string}>} */
function endpoints(idx, q) {
  const consts = S.constTable(idx);
  // имена проектных типов с @Path — нужны, чтобы узнать sub-resource locator по типу возврата
  const pathTypes = new Set();
  for (const n of idx.nodes) for (const d of n.decls) {
    if ((d.ann || []).some((a) => a[0] === 'Path' && by(n.ns, 'Path', PKG.rs))) pathTypes.add(d.n);
  }
  const rows = [];
  for (const n of idx.nodes) {
    const d = n.decls[0]; // главный тип файла; вложенные не обходить
    if (!d) continue;
    const ns = n.ns;
    const ws = (d.ann || []).find((a) => (a[0] === 'WebSocket' && by(ns, 'WebSocket', PKG.ws)) ||
      (a[0] === 'ServerEndpoint' && by(ns, 'ServerEndpoint', PKG.ws)));
    if (ws) { // WebSocket Next / legacy — одна строка на класс
      for (const wp of S.evalStrings(S.annArg(ws[1], 'value', 'path'), d.n, consts)) {
        rows.push({ http: 'WS', path: joinPath(wp, ''), cls: d.n, method: '', params: '', p: n.p, l: d.l, kind: 'ws' });
      }
      continue;
    }
    const isClient = (d.ann || []).some((a) => a[0] === 'RegisterRestClient' && by(ns, 'RegisterRestClient', PKG.restClient));
    const clsPath = (d.ann || []).find((a) => a[0] === 'Path' && by(ns, 'Path', PKG.rs));
    if (!isClient && !clsPath) continue;
    const clsPaths = clsPath ? S.evalStrings(S.annArg(clsPath[1], 'value', 'path'), d.n, consts) : [];
    const secCls = secText(d.ann, ns);
    for (const m of d.mem) {
      if (m.k !== 'method') continue;
      const http = httpOf(m.ann, ns);
      const mPathAnn = (m.ann || []).find((a) => a[0] === 'Path' && by(ns, 'Path', PKG.rs));
      const mPaths = mPathAnn ? S.evalStrings(S.annArg(mPathAnn[1], 'value', 'path'), d.n, consts) : [];
      const params = (m.ps || []).map((p) => paramText(p, ns)).join(', ');
      const sec = secText(m.ann, ns) || secCls; // метод перекрывает класс
      const targets = clsPaths.length ? clsPaths : [''];
      if (http) {
        for (const cp of targets) for (const mp of mPaths.length ? mPaths : ['']) {
          const row = { http, path: joinPath(cp, mp), cls: d.n, method: m.n, params, p: n.p, l: m.l, sec: sec || '' };
          if (isClient) row.client = true;
          rows.push(row);
        }
      } else if (mPathAnn && pathTypes.has(S.baseName(m.ret || '').split('.').pop())) {
        for (const cp of targets) for (const mp of mPaths) rows.push({ http: 'ANY', path: joinPath(cp, mp), cls: d.n, method: m.n, params, p: n.p, l: m.l, sec: sec || '', kind: 'locator' });
      }
    }
  }
  rows.sort((a, b) => a.path.localeCompare(b.path) || a.http.localeCompare(b.http));
  const lq = (q || '').toLowerCase();
  return rows.filter((r) => !lq || `${r.http} ${r.path} ${r.cls}#${r.method}`.toLowerCase().includes(lq));
}
// ==================== бины (задача 3) ====================
// контейнерные обёртки внедрения: распаковываются (Event<Created> → Created), сами в inj не попадают
const INJ_CONTAINER = new Set(['List', 'Instance', 'Iterable', 'Provider', 'Event', 'Emitter', 'Multi', 'Publisher']);
const NOTE_ANN = ['Named', 'Alternative', 'Priority', 'DefaultBean', 'Identifier', 'Unremovable', 'IfBuildProfile', 'IfBuildProperty'];

/** Типы внедрения: распаковка generics, отбрасывание примитивов (S.TRIVIAL) и контейнерных обёрток. */
function injTypes(list) {
  const topSplit = (s) => { // запятые верхнего уровня (вне <…>)
    const parts = [];
    let depth = 0, cur = '';
    for (const ch of String(s)) {
      if (ch === '<') depth++;
      else if (ch === '>') depth--;
      if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
    }
    if (cur.trim()) parts.push(cur);
    return parts;
  };
  const out = [];
  const walk = (t) => {
    t = String(t == null ? '' : t).trim();
    if (!t) return;
    const i = t.indexOf('<');
    if (i >= 0) { const inner = t.slice(i + 1, t.lastIndexOf('>')); for (const a of topSplit(inner)) walk(a); return; }
    const b = S.baseName(t);
    if (b && !S.TRIVIAL.has(b) && !INJ_CONTAINER.has(b)) out.push(b);
  };
  for (const t of list || []) walk(t);
  return [...new Set(out)];
}

/** Ноты бина — стиль spring.js: @Имя(значение до 40 символов). */
function binNotes(list) {
  return (list || []).filter((a) => NOTE_ANN.includes(a[0])).map((a) => {
    const raw = a[1] || '';
    const v = raw ? S.annArg(raw, 'value') || raw : '';
    return '@' + a[0] + (v ? '(' + v.slice(0, 40) + ')' : '');
  }).join(' ');
}

/** Скоуп-аннотации списка, подтверждённые импортами файла. */
const scopesOf = (list, ns) => (list || []).map((a) => a[0]).filter((s) => SCOPE.includes(s) && by(ns, s, PKG.scope));

/**
 * CDI-бины и продюсеры Quarkus. taken — Set «p:l» из Spring-строк: классы и методы, уже показанные там, не печатаются второй раз.
 * @returns {Array<{text, p, l, inj: string[]}>}
 */
function beans(idx, q, taken) {
  taken = taken || new Set();
  const stereotypes = new Set(); // свои стереотипы: типы @interface с @Stereotype
  for (const n of idx.nodes) for (const d of n.decls) if (d.k === '@interface' && S.hasAnn(d.ann, 'Stereotype') && by(n.ns, 'Stereotype', PKG.cdi)) stereotypes.add(d.n);
  const rows = [];
  const push = (n, text, l, inj) => { if (!taken.has(n.p + ':' + l)) rows.push({ text, p: n.p, l, inj: inj || [] }); };
  for (const n of idx.nodes) {
    const ns = n.ns;
    for (const d of n.decls) {
      const scope = scopesOf(d.ann, ns)[0];
      const stereo = (d.ann || []).map((a) => a[0]).find((a) => stereotypes.has(a));
      const impl = (d.implT || []).length ? '  implements ' + d.implT.join(', ') : '';
      const dNotes = binNotes(d.ann);
      const tail = dNotes ? '  ' + dNotes : '';
      if (scope || stereo) push(n, '@' + (scope || stereo) + ' ' + d.n + impl + tail, d.l, injTypes(d.di));
      else if (S.hasAnn(d.ann, 'Scheduled') && by(ns, 'Scheduled', PKG.scheduler)) push(n, '@Scheduled ' + d.n + impl + '  (Singleton по умолчанию)' + tail, d.l, injTypes(d.di));
      else if (S.hasAnn(d.ann, 'Startup') && by(ns, 'Startup', ['io.quarkus.runtime'])) push(n, '@Startup ' + d.n + impl + '  (ApplicationScoped по умолчанию)' + tail, d.l, injTypes(d.di));
      else if (d.mem.some((m) => m.k === 'method' && ['Observes', 'ObservesAsync'].some((a) => (m.ps || []).some((p) => (p.a || []).includes(a)) && by(ns, a, PKG.event)))) push(n, '@Dependent (наблюдатель событий) ' + d.n + impl + tail, d.l, injTypes(d.di)); // @Observes — аннотация параметра
      for (const m of d.mem) {
        if (m.k !== 'method' && m.k !== 'field') continue;
        const prod = S.hasAnn(m.ann, 'Produces') && by(ns, 'Produces', PKG.cdi);
        const mScope = m.k === 'method' ? scopesOf(m.ann, ns)[0] : '';
        const auto = !prod && !!mScope && !!m.ret && m.ret !== 'void'; // метод со скоупом и возвращаемым значением — авто-продюсер
        if (!prod && !auto) continue;
        const type = m.k === 'method' ? m.ret : m.t;
        const params = (m.ps || []).map((p) => (p.t ? p.t + ' ' + p.n : p.n)).join(', ');
        const sig = m.k === 'method' ? m.n + '(' + params + ')' : m.n;
        const pNotes = binNotes(m.ann);
        const notes = (prod ? scopesOf(m.ann, ns).map((s) => '@' + s) : []).concat(pNotes ? [pNotes] : []).join(' ');
        push(n, (prod ? '@Produces' : '@' + mScope) + ' ' + (type || '?') + ' → ' + sig + '  (' + d.n + ')' + (notes ? '  ' + notes : ''), m.l, injTypes((m.ps || []).map((p) => p.t)));
      }
    }
  }
  const lq = (q || '').toLowerCase();
  return rows.filter((r) => !lq || (r.text + ' ' + r.inj.join(' ')).toLowerCase().includes(lq));
}
// ==================== конфигурация (задача 6) ====================
const { norm } = require('./config');

/** camelCase → kebab-case (SmallRye Config: pageSize → page-size). */
const kebab = (s) => String(s).replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

/** Значение аргумента аннотации без кавычек; константы раскрываются так же, как в Spring-части propUsages. */
const argValue = (v, consts, owner) => (v === null || v === undefined ? '' : S.evalStrings(v, owner || '', consts)[0]);

/** Члены конфиг-группы: record-компоненты или методы без параметров. */
function mappingMembers(d) {
  if (d.comps) return d.comps.map((c) => ({ n: c.n, ret: c.t, l: c.l, av: c.av, ann: c.ann }));
  return (d.mem || []).filter((m) => m.k === 'method' && !(m.ps || []).length);
}

/** Типы-группы у типа с @ConfigMapping: вложенные типы и типы с @ConfigMapping/@ConfigGroup. Глубже не разворачиваем. */
function groupTypes(idx, d) {
  const set = new Set();
  for (const n of idx.nodes) for (const d2 of n.decls) {
    if (d2 === d) continue;
    if (d2.f.startsWith(d.f + '.') || (d2.ann || []).some((a) => a[0] === 'ConfigMapping' || a[0] === 'ConfigGroup')) set.add(d2.n);
  }
  return set;
}

/**
 * Использования конфигурации Quarkus: @ConfigProperty, @ConfigMapping (тип и ключи членов), getConfig().getValue/
 * getOptionalValue, @IfBuildProperty/@UnlessBuildProperty, @RegisterRestClient. Тот же формат, что у Spring-части
 * propUsages в jv.js — печать реализована там. Чистая функция: только индекс.
 * @returns {Array<{key, nkey, kind, p, l, owner}>}
 */
function propUsages(idx) {
  const consts = S.constTable(idx);
  const res = [];
  const add = (n, key, kind, l, owner) => res.push({ key, nkey: norm(key), kind, p: n.p, l, owner });
  for (const n of idx.nodes) {
    const ns = n.ns;
    // владелец: компонента record → поле на той же строке → метод/конструктор, покрывающий строку → тип
    const ownerOf = (line, a, argText) => {
      const pair = (x) => x[0] === a && x[1] === argText;
      for (const d of n.decls) {
        if (line < d.l || line > d.e) continue;
        const c = d.comps && d.comps.find((x) => (x.av || []).some(pair));
        if (c) return d.n + '#' + c.n;
        const f = d.mem.find((x) => x.k === 'field' && x.l === line && (x.ann || []).some(pair));
        if (f) return d.n + '#' + f.n;
        const m = d.mem.find((x) => (x.k === 'method' || x.k === 'ctor') && line >= x.l && line <= x.e);
        if (m) return m.k === 'ctor' ? d.n : d.n + '#' + m.n; // параметр конструктора: владелец — тип
        return d.n;
      }
      return '';
    };
    for (const [a, argText, line] of n.props || []) {
      if (a === 'ConfigProperty') { // без имени ключа нет — это член @ConfigMapping (обрабатывается ниже)
        if (!by(ns, 'ConfigProperty', PKG.config)) continue; // чужой @ConfigProperty из другого пакета — не MicroProfile Config
        const v = S.annArg(argText, 'name', 'value');
        if (v !== null) add(n, argValue(v, consts), '@ConfigProperty', line, ownerOf(line, a, argText));
      } else if (a === 'ConfigMapping') {
        if (!by(ns, 'ConfigMapping', PKG.mapping)) continue;
        const d = n.decls.find((x) => line >= x.l && line <= x.e);
        if (!d) continue;
        const prefix = argValue(S.annArg(argText, 'prefix', 'value'), consts);
        if (!prefix) continue;
        add(n, prefix, '@ConfigMapping', d.l, d.n); // usage на сам тип
        const groups = groupTypes(idx, d);
        for (const m of mappingMembers(d)) {
          const wn = (m.av || m.ann || []).find((x) => x[0] === 'WithName'); // @WithName("x") → x вместо kebab-имени
          const name = wn ? argValue(S.annArg(wn[1], 'name', 'value'), consts) : kebab(m.n);
          const isGroup = m.ret && groups.has(S.baseName(m.ret));
          add(n, prefix + '.' + name + (isGroup ? '  (группа)' : ''), '@ConfigMapping', m.l != null ? m.l : d.l, d.n + '#' + m.n);
        }
      } else if (a === 'getValue' || a === 'getOptionalValue') {
        // доказательство MicroProfile Config — импорт пакета в файле; иначе это чужой x.getValue("…")
        if (!ns || !(ns.imp.some((x) => x.startsWith('org.eclipse.microprofile.config.')) || ns.wild.includes('org.eclipse.microprofile.config'))) continue;
        add(n, argValue(argText, consts), a, line, ownerOf(line, a, argText));
      } else if (a === 'IfBuildProperty' || a === 'UnlessBuildProperty') {
        for (const v of S.evalStrings(S.annArg(argText, 'name', 'value'), '', consts)) add(n, v, '@' + a, line, ownerOf(line, a, argText));
      }
    }
    // @RegisterRestClient — не в n.props (PROP_ANN его не хранит): аннотация самого типа
    for (const d of n.decls) {
      const r = (d.ann || []).find((x) => x[0] === 'RegisterRestClient');
      if (!r || !by(ns, 'RegisterRestClient', PKG.restClient)) continue;
      const ck = S.annArg(r[1], 'configKey');
      add(n, 'quarkus.rest-client.' + (ck === null ? '"' + d.f + '"' : argValue(ck, consts)) + '.url', '@RegisterRestClient', d.l, d.n);
    }
  }
  return res;
}
// ==================== сущности (задача 4) ====================
/** @returns {Array<{d, n, kind: 'mongo', coll, repos: []}>} — сущности MongoDB (@MongoEntity); JPA печатает Spring-ветка */
function entities(idx, q) {
  const consts = S.constTable(idx);
  const rows = [];
  for (const n of idx.nodes) for (const d of n.decls) {
    const me = (d.ann || []).find((a) => a[0] === 'MongoEntity' && by(n.ns, 'MongoEntity', PKG.mongo)); // импорт из чужого пакета (хранится в WATCH) опровергает имя
    if (!me) continue;
    const cv = me[1] ? S.annArg(me[1], 'collection') : null; // @MongoEntity(collection = "pets"); по умолчанию — имя типа
    const coll = (cv && S.evalStrings(cv, d.n, consts)[0]) || d.n;
    rows.push({ d, n, kind: 'mongo', coll, repos: [] });
  }
  const lq = (q || '').toLowerCase();
  return rows.filter((r) => !lq || r.d.n.toLowerCase().includes(lq) || (r.coll || '').toLowerCase().includes(lq));
}

/** @returns {{repos: Array, calls: string[], notes: string[]}} — Panache-репозитории с запросами, обращения к сущности, пометки полей */
function entityDetails(idx, r) {
  // владелец строки — как в propUsages (jv.js): ближайший decl, затем метод → Владелец#метод, иначе имя типа
  const ownerOf = (n, line) => {
    for (const d of n.decls) {
      if (line < d.l || line > d.e) continue;
      const m = d.mem.find((x) => x.k === 'method' && line >= x.l && line <= x.e);
      return m ? `${d.n}#${m.n}` : d.n;
    }
    return '';
  };
  // репозитории Panache: любой decl с implements PanacheRepository<T> / PanacheMongoRepository<T> / …Base<T, Id>
  const repos = [];
  for (const n of idx.nodes) for (const d of n.decls) {
    const m = (d.implT || []).map((t) => /Panache(?:Mongo)?Repository(?:Base)?\s*<\s*([\w.]+)\s*[,>]/.exec(t)).find(Boolean);
    if (!m || m[1].split('.').pop() !== r.d.n) continue;
    const queries = new Map();
    for (const mm of d.mem) {
      if (mm.k !== 'method') continue;
      const pq = (n.pq || []).find((x) => x[0] === '' && mm.l <= x[3] && x[3] <= mm.e); // первый вызов запроса в теле метода
      if (pq) queries.set(mm.l, pq[1] + '("' + pq[2] + '")');
    }
    repos.push({ d, n, queries });
  }
  // пометка: id унаследован от библиотечного PanacheEntity
  const notes = (r.d.extT || []).some((t) => /PanacheEntity(Base)?/.test(t)) ? ['id Long  [PK]  (от PanacheEntity — библиотечный класс)'] : [];
  // обращения к сущности: Pet.find(...) из любого файла и вызов без получателя в её собственном файле
  // обращения — только для active record (extends PanacheEntity/PanacheEntityBase/PanacheMongoEntity): иначе статический Pet.find("…") — произвольный Java, а не Panache
  const activeRecord = (r.d.extT || []).some((t) => /^Panache(?:Mongo)?Entity(?:Base)?$/.test(String(t).split('<')[0].trim().split('.').pop()));
  const calls = [];
  if (activeRecord) for (const n of idx.nodes) for (const x of n.pq || []) {
    const [recv, meth, query, line] = x;
    if (recv !== r.d.n && !(recv === '' && n === r.n)) continue;
    calls.push(`${recv || r.d.n}.${meth}("${query}")  → ${ownerOf(n, line)}  ${n.p}:${line}`);
  }
  return { repos, calls, notes };
}
// ==================== слушатели (задача 5) ====================
// пакет, по которому подтверждается короткое имя Reactive Messaging: @Incoming/@Outgoing/@Channel/Emitter
const MSG = ['org.eclipse.microprofile.reactive.messaging'];

/** Канал/топик из переданных entries (конфигурация читается на лету, кэша нет): mp.messaging.<dir>.<ch>.connector|.topic. */
function chanInfo(dir, ch, entries) {
  const get = (suffix) => {
    const e = (entries || []).find((x) => x.key === 'mp.messaging.' + dir + '.' + ch + '.' + suffix);
    return e && e.value ? e.value : null;
  };
  return 'канал: ' + (get('connector') || 'не задан') + ', topic ' + (get('topic') || ch + ' (по умолчанию)');
}

/** Владелец строки внутри типа: `Тип#метод`, если строка в теле метода, иначе `Тип`. */
function ownerAt(d, line) {
  if (!d || line < d.l || line > d.e) return d ? d.n : '';
  for (const m of d.mem) if (m.k === 'method' && line >= m.l && line <= m.e) return d.n + '#' + m.n;
  return d.n;
}

/** @returns {Array<{text, p, l}>} */
function listeners(idx, q, entries) {
  const rows = [];
  for (const n of idx.nodes) {
    const ns = n.ns;
    for (const d of n.decls) {
      for (const m of d.mem) {
        if (m.k !== 'method') continue;
        // наблюдатели CDI: @Observes/@ObservesAsync на параметре
        for (const p of m.ps || []) {
          const obs = (p.a || []).find((a) => a === 'Observes' || a === 'ObservesAsync');
          if (!obs || !by(ns, obs, PKG.event)) continue;
          const type = (p.t || '').replace(/<[\s\S]*$/, '').trim();
          if (!type) continue;
          let info = '';
          if (obs === 'ObservesAsync') info = '  (async)';
          else {
            const av = (p.av || []).find((x) => x[0] === obs);
            const during = av ? S.annArg(av[1], 'during') : null;
            if (during) info = '  (during=' + during.trim().split('.').pop() + ')';
          }
          rows.push({ text: '@' + obs + ' ' + type + info + '  → ' + d.n + '#' + m.n, p: n.p, l: m.l });
        }
        // каналы Reactive Messaging: @Incoming/@Outgoing на методе (пара → две строки)
        for (const a of m.ann || []) {
          const dir = a[0] === 'Incoming' ? 'incoming' : a[0] === 'Outgoing' ? 'outgoing' : null;
          if (!dir || !by(ns, a[0], MSG)) continue;
          const arg = S.annArg(a[1], 'value');
          const ch = arg ? arg.trim().replace(/^"|"$/g, '') : '';
          if (!ch) continue;
          rows.push({ text: '@' + a[0] + '("' + ch + '")  ' + chanInfo(dir, ch, entries) + '  → ' + d.n + '#' + m.n, p: n.p, l: m.l });
        }
      }
    }
    // публикация CDI: publisher.fire/fireAsync — только с доказательством: поле-получатель типа Event<Тип> либо импорт CDI Event в файле;
    // тип — из new X, иначе из поля. Без доказательства строку не печатаем (обычный Java: executor.fire(new Job()))
    const hasEventImport = !!ns && (ns.imp.some((x) => PKG.event.some((p) => x === p + '.Event')) || ns.wild.some((w) => PKG.event.includes(w)));
    for (const [recv, meth, newType, line] of n.cdi || []) {
      const d = n.decls.find((x) => line >= x.l && line <= x.e) || n.decls[0];
      const f = d && d.mem.find((x) => x.k === 'field' && x.n === recv);
      const em = f && /Event\s*<\s*([\w.]+)/.exec(f.t || '');
      if (!em && (f || !hasEventImport)) continue; // получатель — известное поле не-Event, либо нет доказательства: ни импорта, ни поля Event<Тип>
      const type = newType && newType !== '?' ? newType : em ? em[1] : null;
      if (!type) continue; // тип не найден — строку не печатаем
      rows.push({ text: 'Event<' + type + '>.' + meth + '  → ' + ownerAt(d, line), p: n.p, l: line });
    }
    // каналы Emitter: поле с @Channel("ch") и типом Emitter<…>/MutinyEmitter<…>
    for (const [recv, meth, line] of n.ems || []) {
      const d = n.decls.find((x) => line >= x.l && line <= x.e) || n.decls[0];
      const f = d && d.mem.find((x) => x.k === 'field' && x.n === recv);
      const chAnn = f && (f.ann || []).find((x) => x[0] === 'Channel');
      const tname = f ? String(f.t || '').trim().split('<')[0].split('.').pop().trim() : '';
      if (!f || !chAnn || (tname !== 'Emitter' && tname !== 'MutinyEmitter') || !by(ns, 'Channel', MSG) || !by(ns, tname, MSG)) continue;
      const arg = S.annArg(chAnn[1], 'value');
      const ch = arg ? arg.trim().replace(/^"|"$/g, '') : '';
      if (!ch) continue;
      rows.push({ text: 'Emitter("' + ch + '").' + meth + '  ' + chanInfo('outgoing', ch, entries) + '  → ' + ownerAt(d, line), p: n.p, l: line });
    }
  }
  const lq = (q || '').toLowerCase();
  return lq ? rows.filter((r) => r.text.toLowerCase().includes(lq)) : rows;
}

// ---------- самопроверка (jv.js op=selftest): чистые функции на встроенных примерах, индекс проекта не нужен ----------
// группы build/core наполняет задача 1; endpoints/beans/config/entities/listeners — задачи 2–6
const checks = { build: () => {}, core: () => {}, endpoints: () => {}, beans: () => {}, config: () => {}, entities: () => {}, listeners: () => {} };
function selftest(chk) { for (const area of Object.values(checks)) area(chk); }

checks.build = (chk) => {
  const { quarkusMaven, quarkusGradle, pomProps } = require('./build');
  const pom = (deps) => '<properties><quarkus.platform.version>3.15.1</quarkus.platform.version></properties><dependencyManagement><dependencies><dependency>' +
    '<groupId>io.quarkus.platform</groupId><artifactId>quarkus-bom</artifactId><version>${quarkus.platform.version}</version><type>pom</type><scope>import</scope></dependency></dependencies></dependencyManagement>' +
    '<dependencies>' + deps + '</dependencies><build><plugins><plugin><groupId>io.quarkus.platform</groupId><artifactId>quarkus-maven-plugin</artifactId><version>${quarkus.platform.version}</version></plugin></plugins></build>';
  const text = pom('<dependency><groupId>io.quarkus</groupId><artifactId>quarkus-rest</artifactId></dependency>');
  const q1 = quarkusMaven(text, pomProps([text]));
  chk('quarkus: pom — плагин и BOM, версия из свойства', !!q1 && q1.marker === 'plugin' && q1.version === '3.15.1', JSON.stringify(q1));
  const boot = quarkusMaven('<parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>3.2.0</version></parent>', {});
  chk('quarkus: pom Spring Boot без Quarkus → null', boot === null, JSON.stringify(boot));
  const legacy = quarkusMaven('<dependencyManagement><dependencies><dependency><groupId>io.quarkus</groupId><artifactId>quarkus-universe-bom</artifactId><version>2.16.12.Final</version><type>pom</type><scope>import</scope></dependency></dependencies></dependencyManagement>', {});
  chk('quarkus: BOM 2.x — версия литералом', !!legacy && legacy.marker === 'bom' && legacy.version === '2.16.12.Final', JSON.stringify(legacy));
  const g1 = quarkusGradle({ build: ["plugins { id 'io.quarkus' }\ndef quarkusPlatformVersion = '3.2.9'\nimplementation 'io.quarkus:quarkus-rest'"], settings: [], props: [] });
  chk('quarkus: gradle groovy', !!g1 && g1.marker === 'plugin' && g1.version === '3.2.9', JSON.stringify(g1));
  const g2 = quarkusGradle({ build: ['plugins { java\n    id("io.quarkus")\n}'], settings: [], props: ['quarkusPlatformVersion=3.15.1\n'] });
  chk('quarkus: gradle kotlin dsl + gradle.properties', !!g2 && g2.marker === 'plugin' && g2.version === '3.15.1', JSON.stringify(g2));
  const g0 = quarkusGradle({ build: ["plugins { id 'java' }"], settings: [], props: [] });
  chk('quarkus: gradle без Quarkus → null', g0 === null, JSON.stringify(g0));
};

checks.core = (chk) => {
  const { parseJava } = require('./java');
  const { nsOf, roleOf } = require('./index'); // внутри функции: index.js подключает этот модуль на верхнем уровне
  const { splitProfile } = require('./config');
  const src = (imports, body) => 'package demo;\n' + imports.map((x) => 'import ' + x + ';').join('\n') + (imports.length ? '\n' : '') + body;
  const role = (imports, body, p) => { const r = parseJava(src(imports, body)); return roleOf(r.decls[0], p || 'src/main/java/demo/X.java', nsOf(r)); };
  chk('quarkus: роль controller — @Path (wildcard-импорт jakarta.ws.rs)', role(['jakarta.ws.rs.*'], '@Path("/x") class X {}') === 'controller');
  chk('quarkus: чужой @Path роль controller не даёт', role(['org.foo.Path'], '@Path("/x") class X {}') === 'class');
  chk('quarkus: роль bean — CDI-скоуп', role(['jakarta.enterprise.context.ApplicationScoped'], '@ApplicationScoped class X {}') === 'bean');
  chk('quarkus: роль repository — implements PanacheRepository', role(['io.quarkus.hibernate.orm.panache.PanacheRepository'], 'class X implements PanacheRepository<Pet> {}') === 'repository');
  chk('quarkus: роль client — @RegisterRestClient', role(['org.eclipse.microprofile.rest.client.inject.RegisterRestClient'], '@RegisterRestClient interface X {}') === 'client');
  chk('quarkus: роль test — src/integrationTest', role([], 'class X {}', 'src/integrationTest/java/demo/XIT.java') === 'test');
  chk('quarkus: чужие @RegisterRestClient и @MongoEntity ролей не дают', role(['org.foo.RegisterRestClient'], '@RegisterRestClient interface X {}') === 'interface' &&
    role(['org.foo.MongoEntity'], '@MongoEntity class X {}') === 'class');
  chk('quarkus: роль config — канонические @ConfigRoot и @ConfigGroup из io.quarkus.runtime.annotations', role(['io.quarkus.runtime.annotations.ConfigRoot'], '@ConfigRoot class X {}') === 'config' &&
    role(['io.quarkus.runtime.annotations.ConfigGroup'], '@ConfigGroup class X {}') === 'config');
  chk('quarkus: чужие @ConfigRoot и @ConfigGroup роли config не дают', role(['com.acme.annotations.ConfigRoot'], '@ConfigRoot class X {}') === 'class' &&
    role(['com.acme.annotations.ConfigGroup'], '@ConfigGroup class X {}') === 'class');
  const sp = ['%dev.quarkus.http.port', '%prod,dev.a.b', 'a.b'].map(splitProfile);
  chk('quarkus: профиль в ключе %dev.', sp[0].key === 'quarkus.http.port' && sp[0].profile === 'dev' && sp[1].profile === 'prod,dev' && sp[2].profile === null, JSON.stringify(sp));
  const b = { extensions: ['rest', 'rest-jackson', 'hibernate-orm-panache', 'flyway'] };
  chk('quarkus: паспорт — REST и расширения', infoLines(b).join('\n').includes('quarkus-rest (реактивный)') && infoLines(b).join('\n').includes('расширения Quarkus: rest, rest-jackson, hibernate-orm-panache, flyway'));
  chk('quarkus: паспорт — данные', dataLines(b, [{ profile: 'default', key: 'quarkus.datasource.db-kind', value: 'postgresql' }]).join('') === 'данные: БД (db-kind): postgresql; миграции: flyway');
};

checks.endpoints = (chk) => {
  const { parseJava } = require('./java');
  const { nsOf } = require('./index'); // внутри функции: index.js подключает этот модуль на верхнем уровне
  const node = (rel, imports, body) => {
    const r = parseJava('package demo;\n' + (imports.length ? imports.map((x) => 'import ' + x + ';').join('\n') + '\n' : '') + body);
    const n = { p: rel, decls: r.decls };
    const ns = nsOf(r);
    if (ns) n.ns = ns;
    return n;
  };
  const idx = { nodes: [
    node('src/main/java/demo/Greeting.java',
      ['jakarta.annotation.security.RolesAllowed', 'jakarta.ws.rs.GET', 'jakarta.ws.rs.Path', 'jakarta.ws.rs.PathParam'],
      '@Path("/hello")\npublic class Greeting {\n  @GET @Path("/{name}") @RolesAllowed("user")\n  public String greet(@PathParam("name") String name) { return name; }\n}\n'),
    node('src/main/java/demo/Paths.java', [], 'public class Paths { public static final String PETS = "/pets"; }\n'),
    node('src/main/java/demo/PetResource.java',
      ['jakarta.ws.rs.DELETE', 'jakarta.ws.rs.POST', 'jakarta.ws.rs.Path', 'jakarta.ws.rs.PathParam'],
      '@Path(Paths.PETS)\npublic class PetResource {\n  @POST public Pet create(Pet pet) { return pet; }\n  @DELETE @Path("/{id}") public void delete(@PathParam("id") Long id) {}\n}\n'),
    node('src/main/java/demo/RemoteClient.java',
      ['jakarta.ws.rs.GET', 'jakarta.ws.rs.Path', 'org.eclipse.microprofile.rest.client.inject.RegisterRestClient'],
      '@RegisterRestClient(configKey = "remote-api")\npublic interface RemoteClient {\n  @GET @Path("/status") String status();\n}\n')
  ] };
  const rows = endpoints(idx);
  chk('quarkus: endpoints — ресурс @Path класса и метода', rows.some((r) => r.http === 'GET' && r.path === '/hello/{name}' && r.cls === 'Greeting' && r.method === 'greet' && r.params === '@PathParam String name'), JSON.stringify(rows));
  chk('quarkus: endpoints — @RolesAllowed у метода', rows.some((r) => r.cls === 'Greeting' && r.sec === 'RolesAllowed("user")'), JSON.stringify(rows));
  chk('quarkus: endpoints — путь из константы @Path(Paths.PETS)', rows.some((r) => r.http === 'DELETE' && r.path === '/pets/{id}' && r.cls === 'PetResource'), JSON.stringify(rows));
  chk('quarkus: endpoints — тело запроса без аннотации', rows.some((r) => r.http === 'POST' && r.path === '/pets' && r.params === 'Pet pet'), JSON.stringify(rows));
  chk('quarkus: endpoints — клиент @RegisterRestClient', rows.some((r) => r.client === true && r.path === '/status' && r.cls === 'RemoteClient'), JSON.stringify(rows));
  const filtered = endpoints(idx, '/status');
  chk('quarkus: endpoints — фильтр q', filtered.length === 1 && filtered[0].cls === 'RemoteClient' && endpoints(idx, 'petresource').every((r) => r.cls === 'PetResource'), JSON.stringify(filtered));
  chk('quarkus: endpoints — чужой @Path строк не даёт', endpoints({ nodes: [node('src/main/java/demo/Foreign.java',
    ['jakarta.ws.rs.GET', 'org.foo.Path'], '@Path("/foreign")\npublic class Foreign {\n  @GET public String get() { return ""; }\n}\n')] }).length === 0);
};

checks.beans = (chk) => {
  const { parseJava } = require('./java');
  const { nsOf } = require('./index'); // внутри функции: index.js подключает этот модуль на верхнем уровне
  const src = (imports, body) => 'package demo;\n' + imports.map((x) => 'import ' + x + ';').join('\n') + (imports.length ? '\n' : '') + body;
  const idxOf = (imports, body, p) => { const r = parseJava(src(imports, body)); const node = { p: p || 'src/main/java/demo/X.java', decls: r.decls }; const ns = nsOf(r); if (ns) node.ns = ns; return { nodes: [node] }; };
  const texts = (rows) => rows.map((r) => r.text).join('\n');

  const scopes = beans(idxOf(['jakarta.enterprise.context.ApplicationScoped', 'jakarta.inject.Singleton', 'jakarta.enterprise.context.RequestScoped'],
    '@ApplicationScoped class A {}\n@Singleton class B {}\n@RequestScoped class C {}\nclass Plain {}\n'), '', new Set());
  chk('quarkus: beans — скоупы CDI (ApplicationScoped/Singleton/RequestScoped)', scopes.length === 3 && / A\b/.test(texts(scopes)) && / B\b/.test(texts(scopes)) && / C\b/.test(texts(scopes)), texts(scopes));

  const prod = beans(idxOf(['jakarta.enterprise.inject.Produces', 'jakarta.enterprise.context.ApplicationScoped'],
    'class P {\n  @Produces @ApplicationScoped public Clock clock(Svc s) { return null; }\n  @ApplicationScoped public Svc auto(Dep d) { return null; }\n}\n'), '', new Set());
  chk('quarkus: beans — @Produces-метод и авто-продюсер', prod.length === 2 && texts(prod).includes('@Produces Clock → clock(Svc s)  (P)  @ApplicationScoped') && texts(prod).includes('@ApplicationScoped Svc → auto(Dep d)  (P)'), texts(prod));

  const st = beans(idxOf(['jakarta.enterprise.inject.Stereotype', 'jakarta.enterprise.context.ApplicationScoped'],
    '@Stereotype @interface Upper { }\n@Upper class Svc {}\n'), '', new Set());
  chk('quarkus: beans — пользовательский стереотип', st.length === 1 && st[0].text === '@Upper Svc', texts(st));

  const sch = beans(idxOf(['io.quarkus.scheduler.Scheduled'], '@Scheduled(every = "1h") class Job {}\n'), '', new Set());
  chk('quarkus: beans — @Scheduled-класс без скоупа', sch.length === 1 && sch[0].text === '@Scheduled Job  (Singleton по умолчанию)', texts(sch));

  const notes = beans(idxOf(['jakarta.enterprise.context.ApplicationScoped', 'jakarta.inject.Named', 'jakarta.enterprise.inject.Alternative', 'io.quarkus.arc.DefaultBean'],
    '@ApplicationScoped @Named("x") @Alternative @DefaultBean class N {}\n'), '', new Set());
  chk('quarkus: beans — ноты @Named/@Alternative/@DefaultBean', notes.length === 1 && notes[0].text === '@ApplicationScoped N  @Named("x") @Alternative @DefaultBean', texts(notes));

  const inj = beans(idxOf(['jakarta.enterprise.context.ApplicationScoped', 'jakarta.inject.Inject', 'jakarta.enterprise.event.Event'],
    '@ApplicationScoped class R {\n  @Inject Repo repo;\n  @Inject Event<Created> ev;\n}\n'), '', new Set());
  chk('quarkus: beans — внедрения (generics распакован, контейнеры отброшены)', inj.length === 1 && inj[0].inj.join(',') === 'Repo,Created', JSON.stringify(inj[0] && inj[0].inj));

  const tk = new Set(['src/main/java/demo/X.java:3']);
  chk('quarkus: beans — taken подавляет повтор с Spring-строкой', beans(idxOf(['jakarta.enterprise.context.ApplicationScoped'], '@ApplicationScoped class X {}\n'), '', tk).length === 0);

  const ws = beans(idxOf(['jakarta.ws.rs.Produces', 'jakarta.ws.rs.core.MediaType', 'jakarta.enterprise.context.ApplicationScoped'],
    '@ApplicationScoped class Res {\n  @Produces(MediaType.TEXT_PLAIN) public String s() { return ""; }\n}\n'), '', new Set());
  chk('quarkus: beans — @Produces из jakarta.ws.rs не продюсер CDI', ws.length === 1 && ws[0].text === '@ApplicationScoped Res', texts(ws));
  const obs = beans(idxOf(['jakarta.enterprise.event.Observes', 'jakarta.enterprise.context.ApplicationScoped'],
    'class O {\n  void on(@Observes String e) {}\n}\n@ApplicationScoped class S {\n  void on(@Observes String e) {}\n}\n'), '', new Set());
  chk('quarkus: beans — класс-наблюдатель без скоупа (@Observes на параметре)', obs.length === 2 && texts(obs).includes('@Dependent (наблюдатель событий) O') && texts(obs).includes('@ApplicationScoped S'), texts(obs));
};

checks.entities = (chk) => {
  const { parseJava } = require('./java');
  const node = (p, src) => { const r = parseJava(src); return { p, decls: r.decls, pq: r.pq || [] }; };
  const idx = { nodes: [
    node('src/main/java/demo/Pet.java', 'package demo;\nimport io.quarkus.hibernate.orm.panache.PanacheEntity;\nimport jakarta.persistence.Entity;\nimport jakarta.persistence.Table;\n@Entity\n@Table(name = "pets")\npublic class Pet extends PanacheEntity {\n    public String name;\n}\n'),
    node('src/main/java/demo/PetRepository.java', 'package demo;\nimport io.quarkus.hibernate.orm.panache.PanacheRepository;\npublic class PetRepository implements PanacheRepository<Pet> {\n    public Pet findByName(String name) { return find("name = ?1", name).firstResult(); }\n    public long countAll() { return count(); }\n    @jakarta.transaction.Transactional\n    public void upd(String s) { update("status = ?1", s); }\n}\n'),
    node('src/main/java/demo/PetService.java', 'package demo;\npublic class PetService {\n    public java.util.List<Pet> alive() { return Pet.find("status = ?1", "alive").list(); }\n}\n'),
    node('src/main/java/demo/PetDoc.java', 'package demo;\nimport io.quarkus.mongodb.panache.MongoEntity;\nimport io.quarkus.mongodb.panache.PanacheMongoEntity;\n@MongoEntity(collection = "pets")\npublic class PetDoc extends PanacheMongoEntity { public String name; }\n'),
    node('src/main/java/demo/PetDocRepository.java', 'package demo;\nimport io.quarkus.mongodb.panache.PanacheMongoRepository;\npublic class PetDocRepository implements PanacheMongoRepository<PetDoc> {\n    public PetDoc byName(String n) { return find("name", n).firstResult(); }\n}\n')
  ] };
  const petNode = idx.nodes[0];
  const mongo = entities(idx, '');
  chk('quarkus: entities — только Mongo, JPA не дублируется', mongo.length === 1 && mongo[0].d.n === 'PetDoc' && mongo[0].kind === 'mongo' && mongo[0].coll === 'pets', JSON.stringify(mongo.map((r) => [r.d.n, r.coll])));
  chk('quarkus: entities — фильтр по коллекции', entities(idx, 'PETS').some((r) => r.d.n === 'PetDoc'), JSON.stringify(entities(idx, 'PETS').map((r) => r.d.n)));
  const det = entityDetails(idx, { d: petNode.decls[0], n: petNode });
  chk('quarkus: entityDetails — репозиторий по имени сущности', det.repos.length === 1 && det.repos[0].d.n === 'PetRepository', JSON.stringify(det.repos.map((r) => r.d.n)));
  const q = det.repos[0].queries;
  chk('quarkus: entityDetails — запросы по строкам методов', q.size === 2 && [...q.values()].includes('find("name = ?1")') && [...q.values()].includes('update("status = ?1")'), JSON.stringify([...q.entries()]));
  chk('quarkus: entityDetails — count() без строкового аргумента запроса не даёт', !det.repos[0].d.mem.some((m) => m.n === 'countAll' && q.has(m.l)), JSON.stringify([...q.entries()]));
  chk('quarkus: entityDetails — пометка поля id от PanacheEntity', det.notes.length === 1 && det.notes[0] === 'id Long  [PK]  (от PanacheEntity — библиотечный класс)', JSON.stringify(det.notes));
  chk('quarkus: entityDetails — активная запись Pet.find из другого файла', det.calls.some((c) => c.startsWith('Pet.find("status = ?1")  → PetService#alive')), JSON.stringify(det.calls));
  const plainIdx = { nodes: [
    node('src/main/java/demo/Item.java', 'package demo;\nimport jakarta.persistence.Entity;\n@Entity\npublic class Item {\n    public String name;\n}\n'),
    node('src/main/java/demo/ItemFinder.java', 'package demo;\npublic class ItemFinder {\n    public java.util.List<Item> all() { return Item.find("name", "x").list(); }\n}\n')
  ] };
  const plainDet = entityDetails(plainIdx, { d: plainIdx.nodes[0].decls[0], n: plainIdx.nodes[0] });
  chk('quarkus: entityDetails — обращения JPA-сущности без Panache не печатаются', plainIdx.nodes[1].pq.length === 1 && plainDet.calls.length === 0, JSON.stringify([plainIdx.nodes[1].pq, plainDet.calls]));
};

checks.listeners = (chk) => {
  const { parseJava } = require('./java');
  const { nsOf } = require('./index'); // внутри функции: index.js подключает этот модуль на верхнем уровне
  const src = (imports, body) => 'package demo;\n' + imports.map((x) => 'import ' + x + ';').join('\n') + '\n' + body;
  const node = (imports, body) => {
    const r = parseJava(src(imports, body));
    const n = { p: 'src/main/java/demo/H.java', decls: r.decls, cdi: r.cdi, ems: r.ems };
    const ns = nsOf(r);
    if (ns) n.ns = ns;
    return n;
  };
  const ev = ['jakarta.enterprise.event.Event', 'jakarta.enterprise.event.Observes', 'jakarta.enterprise.event.ObservesAsync', 'jakarta.enterprise.event.TransactionPhase', 'io.quarkus.runtime.StartupEvent'];
  const msg = ['org.eclipse.microprofile.reactive.messaging.Channel', 'org.eclipse.microprofile.reactive.messaging.Emitter', 'org.eclipse.microprofile.reactive.messaging.Incoming', 'org.eclipse.microprofile.reactive.messaging.Outgoing'];
  const entries = [
    { key: 'mp.messaging.incoming.pets-in.connector', value: 'smallrye-kafka' },
    { key: 'mp.messaging.incoming.pets-in.topic', value: 'pets' },
    { key: 'mp.messaging.outgoing.pets-out.topic', value: 'pets-out' }
  ];
  const body = [
    'public class H {',
    '    Event<PetCreated> events;',
    '    @Channel("pets-out") Emitter<String> emitter;',
    '    @Channel("bad-ch") Foo bad;',
    '    Foo other;',
    '    void onStart(@Observes StartupEvent e) {}',
    '    void onCreated(@Observes(during = TransactionPhase.AFTER_SUCCESS) PetCreated e) {}',
    '    void onAsync(@ObservesAsync PetCreated e) {}',
    '    @Incoming("pets-in") void consume(String m) {}',
    '    @Outgoing("pets-out") String produce() { return ""; }',
    '    void publish() { events.fire(new PetCreated()); events.fire(pet); other.fire(x); emitter.send("pet"); bad.send("x"); }',
    '}'
  ].join('\n');
  const rows = listeners({ nodes: [node([...ev, ...msg], body)] }, '', entries);
  const texts = rows.map((r) => r.text);
  const has = (s) => texts.some((x) => x.includes(s));
  chk('quarkus: @Observes — тип и during (последний сегмент)', has('@Observes PetCreated  (during=AFTER_SUCCESS)  → H#onCreated'), JSON.stringify(texts));
  chk('quarkus: @Observes без during', has('@Observes StartupEvent  → H#onStart'));
  chk('quarkus: @ObservesAsync — (async)', has('@ObservesAsync PetCreated  (async)  → H#onAsync'));
  chk('quarkus: Event<X>.fire — тип из new и из поля Event<…>', texts.filter((x) => x === 'Event<PetCreated>.fire  → H#publish').length === 2, JSON.stringify(texts));
  chk('quarkus: публикация без Event-поля не печатается', !has('other.fire'), JSON.stringify(texts));
  chk('quarkus: @Incoming — канал и топик из entries', has('@Incoming("pets-in")  канал: smallrye-kafka, topic pets  → H#consume'));
  chk('quarkus: @Outgoing — топик из entries, канал не задан', has('@Outgoing("pets-out")  канал: не задан, topic pets-out  → H#produce'));
  chk('quarkus: Emitter.send с @Channel и Emitter<…>', has('Emitter("pets-out").send  канал: не задан, topic pets-out  → H#publish'));
  chk('quarkus: поле не-Emitter с @Channel не печатается', !has('bad-ch'), JSON.stringify(texts));
  const def = listeners({ nodes: [node([...ev, ...msg], 'public class D { @Outgoing("x-out") String p() { return ""; } }')] }, '', []);
  chk('quarkus: нет ключа топика — «(ch) (по умолчанию)»', def.some((r) => r.text.includes('topic x-out (по умолчанию)')), JSON.stringify(def.map((r) => r.text)));
  const plain = listeners({ nodes: [node([], 'public class P {\n    Executor executor;\n    void run() { executor.fire(new Job()); callbacks.fire(new Job()); }\n}')] }, '', []);
  chk('quarkus: публикация без доказательства Event не печатается (обычный Java)', plain.length === 0, JSON.stringify(plain.map((r) => r.text)));
  const fq = listeners({ nodes: [node([], 'public class Q {\n    jakarta.enterprise.event.Event<PetCreated> events;\n    void publish() { events.fire(new PetCreated()); }\n}')] }, '', []);
  chk('quarkus: Event полностью прописанным типом — публикация печатается', fq.length === 1 && fq[0].text === 'Event<PetCreated>.fire  → Q#publish', JSON.stringify(fq.map((r) => r.text)));
};

checks.config = (chk) => {
  const { parseJava } = require('./java');
  const { nsOf } = require('./index');
  const src = (imports, body) => 'package demo;\n' + imports.map((x) => 'import ' + x + ';').join('\n') + (imports.length ? '\n' : '') + body;
  const rows = (imports, body) => {
    const r = parseJava(src(imports, body));
    return propUsages({ nodes: [{ p: 'src/main/java/demo/X.java', ns: nsOf(r), props: r.props, decls: r.decls }] });
  };
  const get = (list, key) => list.find((u) => u.key === key);
  const CP = ['org.eclipse.microprofile.config.inject.ConfigProperty'];
  const cp = rows(CP, '@Singleton public record R(@ConfigProperty(name = "app.a") String a) {}');
  chk('quarkus: config — @ConfigProperty на record-компоненте', !!get(cp, 'app.a') && get(cp, 'app.a').kind === '@ConfigProperty' && get(cp, 'app.a').owner === 'R#a', JSON.stringify(cp));
  const field = rows(CP, 'class F { @ConfigProperty(name = "app.f") String f; }');
  chk('quarkus: config — @ConfigProperty на поле', get(field, 'app.f') && get(field, 'app.f').owner === 'F#f', JSON.stringify(field));
  const ctor = rows(CP, 'class C { C(@ConfigProperty(name = "app.c") String c) {} }');
  chk('quarkus: config — @ConfigProperty на параметре конструктора', get(ctor, 'app.c') && get(ctor, 'app.c').owner === 'C', JSON.stringify(ctor));
  const map = rows(['io.smallrye.config.ConfigMapping', 'io.smallrye.config.WithName'],
    '@ConfigMapping(prefix = "app") interface M { int pageSize(); @WithName("mail-from") String mailFrom(); Group group(); interface Group { String host(); } }');
  chk('quarkus: config — @ConfigMapping: тип, kebab и @WithName', get(map, 'app') && get(map, 'app').owner === 'M' &&
    !!get(map, 'app.page-size') && get(map, 'app.mail-from') && get(map, 'app.mail-from').owner === 'M#mailFrom', JSON.stringify(map));
  chk('quarkus: config — вложенная группа', !!get(map, 'app.group  (группа)') && get(map, 'app.group  (группа)').owner === 'M#group', JSON.stringify(map));
  const gv = rows(['org.eclipse.microprofile.config.ConfigProvider'], 'class X { String r() { return ConfigProvider.getConfig().getValue("app.v", String.class); } }');
  chk('quarkus: config — getValue', get(gv, 'app.v') && get(gv, 'app.v').kind === 'getValue' && get(gv, 'app.v').owner === 'X#r', JSON.stringify(gv));
  const ib = rows([], '@IfBuildProperty(name = "app.on") class B {}');
  chk('quarkus: config — @IfBuildProperty', get(ib, 'app.on') && get(ib, 'app.on').kind === '@IfBuildProperty' && get(ib, 'app.on').owner === 'B', JSON.stringify(ib));
  const RC = ['org.eclipse.microprofile.rest.client.inject.RegisterRestClient'];
  const rc = rows(RC, '@RegisterRestClient(configKey = "api") interface C {}');
  const rc2 = rows(RC, '@RegisterRestClient interface C {}');
  chk('quarkus: config — @RegisterRestClient (configKey и FQCN)', get(rc, 'quarkus.rest-client.api.url') && get(rc, 'quarkus.rest-client.api.url').owner === 'C' &&
    !!get(rc2, 'quarkus.rest-client."demo.C".url'), JSON.stringify([rc, rc2]));
  const gv2 = rows([], 'class Y { String r() { return appConfig.getValue("app.v"); } }');
  chk('quarkus: config — getValue без импорта MicroProfile Config не печатается', !get(gv2, 'app.v'), JSON.stringify(gv2));
  const fcp = rows(['org.acme.annotations.ConfigProperty'], 'class Z { @ConfigProperty(name = "app.z") String z; }');
  chk('quarkus: config — чужой @ConfigProperty не печатается', !get(fcp, 'app.z'), JSON.stringify(fcp));
};

module.exports = { PKG, WATCH, TEST_ANN, SCOPE, fromAny, by, roleOf, infoLines, dataLines, endpoints, beans, propUsages, entities, entityDetails, listeners, selftest, checks };
