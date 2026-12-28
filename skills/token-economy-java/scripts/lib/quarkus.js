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
/** @returns {Array<{key, nkey, kind, p, l, owner}>} — тот же формат, что у Spring-части propUsages в jv.js */
function propUsages() { return []; }
// ==================== сущности (задача 4) ====================
/** @returns {Array<{d, n, kind: 'mongo', coll, repos: []}>} — сущности MongoDB (@MongoEntity); JPA печатает Spring-ветка */
function entities(idx, q) {
  const consts = S.constTable(idx);
  const rows = [];
  for (const n of idx.nodes) for (const d of n.decls) {
    const me = (d.ann || []).find((a) => a[0] === 'MongoEntity'); // MongoEntity есть в WATCH: импорт сохранён даже из чужого пакета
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
  const calls = [];
  for (const n of idx.nodes) for (const x of n.pq || []) {
    const [recv, meth, query, line] = x;
    if (recv !== r.d.n && !(recv === '' && n === r.n)) continue;
    calls.push(`${recv || r.d.n}.${meth}("${query}")  → ${ownerOf(n, line)}  ${n.p}:${line}`);
  }
  return { repos, calls, notes };
}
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
};

module.exports = { PKG, WATCH, TEST_ANN, SCOPE, fromAny, by, roleOf, infoLines, dataLines, endpoints, beans, propUsages, entities, entityDetails, listeners, selftest, checks };
