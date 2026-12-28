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
  scheduler: ['io.quarkus.scheduler'],
  ws: ['io.quarkus.websockets.next', 'jakarta.websocket', 'javax.websocket']
};
// имена, для которых index.js хранит импорты файла даже из «чужих» пакетов: явный импорт другого пакета опровергает коллизию
const WATCH = new Set(['Path', 'GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS', 'Produces', 'Consumes', 'Singleton', 'Dependent',
  'ApplicationScoped', 'RequestScoped', 'SessionScoped', 'Scheduled', 'Observes', 'ObservesAsync', 'Incoming', 'Outgoing', 'Channel', 'Emitter', 'Startup',
  'RegisterRestClient', 'ConfigProperty', 'ConfigMapping', 'MongoEntity', 'WebSocket', 'ServerEndpoint', 'IfBuildProfile', 'IfBuildProperty']);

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
  if (has('RegisterRestClient')) return 'client';
  if (has('Path') && by(ns, 'Path', PKG.rs)) return 'controller';
  if (has('WebSocket', 'ServerEndpoint') && by(ns, has('WebSocket') ? 'WebSocket' : 'ServerEndpoint', PKG.ws)) return 'controller';
  if (/Panache(?:Mongo)?Repository(?:Base)?\s*</.test((d.implT || []).join(' '))) return 'repository'; // implements PanacheRepository<T>
  if (has('MongoEntity')) return 'entity';
  if (has('ConfigMapping') && by(ns, 'ConfigMapping', PKG.mapping)) return 'properties';
  if (has('ConfigRoot', 'ConfigGroup', 'ConfigSection')) return 'config';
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
/** @returns {Array<{http, path, cls, method, params, p, l, client?: boolean, sec?: string, kind?: string}>} */
function endpoints() { return []; }
// ==================== бины (задача 3) ====================
/** @returns {Array<{text, p, l, inj: string[]}>} */
function beans() { return []; }
// ==================== конфигурация (задача 6) ====================
const { norm } = require('./config');

// пакет @RegisterRestClient: короткое имя подтверждается импортом файла (ns)
const REST_CLIENT_PKG = ['org.eclipse.microprofile.rest.client.inject'];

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
        add(n, argValue(argText, consts), a, line, ownerOf(line, a, argText));
      } else if (a === 'IfBuildProperty' || a === 'UnlessBuildProperty') {
        for (const v of S.evalStrings(S.annArg(argText, 'name', 'value'), '', consts)) add(n, v, '@' + a, line, ownerOf(line, a, argText));
      }
    }
    // @RegisterRestClient — не в n.props (PROP_ANN его не хранит): аннотация самого типа
    for (const d of n.decls) {
      const r = (d.ann || []).find((x) => x[0] === 'RegisterRestClient');
      if (!r || !by(ns, 'RegisterRestClient', REST_CLIENT_PKG)) continue;
      const ck = S.annArg(r[1], 'configKey');
      add(n, 'quarkus.rest-client.' + (ck === null ? '"' + d.f + '"' : argValue(ck, consts)) + '.url', '@RegisterRestClient', d.l, d.n);
    }
  }
  return res;
}
// ==================== сущности (задача 4) ====================
/** @returns {Array<{d, n, kind, coll, repos: []}>} — сущности вне JPA (MongoDB) */
function entities() { return []; }
/** @returns {{repos: Array, calls: string[], notes: string[]}} — Panache-репозитории с запросами, обращения к сущности, пометки полей */
function entityDetails() { return { repos: [], calls: [], notes: [] }; }
// ==================== слушатели (задача 5) ====================
/** @returns {Array<{text, p, l}>} */
function listeners() { return []; }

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
  const sp = ['%dev.quarkus.http.port', '%prod,dev.a.b', 'a.b'].map(splitProfile);
  chk('quarkus: профиль в ключе %dev.', sp[0].key === 'quarkus.http.port' && sp[0].profile === 'dev' && sp[1].profile === 'prod,dev' && sp[2].profile === null, JSON.stringify(sp));
  const b = { extensions: ['rest', 'rest-jackson', 'hibernate-orm-panache', 'flyway'] };
  chk('quarkus: паспорт — REST и расширения', infoLines(b).join('\n').includes('quarkus-rest (реактивный)') && infoLines(b).join('\n').includes('расширения Quarkus: rest, rest-jackson, hibernate-orm-panache, flyway'));
  chk('quarkus: паспорт — данные', dataLines(b, [{ profile: 'default', key: 'quarkus.datasource.db-kind', value: 'postgresql' }]).join('') === 'данные: БД (db-kind): postgresql; миграции: flyway');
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
  const gv = rows([], 'class X { String r() { return ConfigProvider.getConfig().getValue("app.v", String.class); } }');
  chk('quarkus: config — getValue', get(gv, 'app.v') && get(gv, 'app.v').kind === 'getValue' && get(gv, 'app.v').owner === 'X#r', JSON.stringify(gv));
  const ib = rows([], '@IfBuildProperty(name = "app.on") class B {}');
  chk('quarkus: config — @IfBuildProperty', get(ib, 'app.on') && get(ib, 'app.on').kind === '@IfBuildProperty' && get(ib, 'app.on').owner === 'B', JSON.stringify(ib));
  const RC = ['org.eclipse.microprofile.rest.client.inject.RegisterRestClient'];
  const rc = rows(RC, '@RegisterRestClient(configKey = "api") interface C {}');
  const rc2 = rows(RC, '@RegisterRestClient interface C {}');
  chk('quarkus: config — @RegisterRestClient (configKey и FQCN)', get(rc, 'quarkus.rest-client.api.url') && get(rc, 'quarkus.rest-client.api.url').owner === 'C' &&
    !!get(rc2, 'quarkus.rest-client."demo.C".url'), JSON.stringify([rc, rc2]));
};

module.exports = { PKG, WATCH, TEST_ANN, SCOPE, fromAny, by, roleOf, infoLines, dataLines, endpoints, beans, propUsages, entities, entityDetails, listeners, selftest, checks };
