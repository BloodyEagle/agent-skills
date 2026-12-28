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
const CLIENT_PKG = ['org.eclipse.microprofile.rest.client.inject'];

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
    const isClient = (d.ann || []).some((a) => a[0] === 'RegisterRestClient' && by(ns, 'RegisterRestClient', CLIENT_PKG));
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
/** @returns {Array<{text, p, l, inj: string[]}>} */
function beans() { return []; }
// ==================== конфигурация (задача 6) ====================
/** @returns {Array<{key, nkey, kind, p, l, owner}>} — тот же формат, что у Spring-части propUsages в jv.js */
function propUsages() { return []; }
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

module.exports = { PKG, WATCH, TEST_ANN, SCOPE, fromAny, by, roleOf, infoLines, dataLines, endpoints, beans, propUsages, entities, entityDetails, listeners, selftest, checks };
