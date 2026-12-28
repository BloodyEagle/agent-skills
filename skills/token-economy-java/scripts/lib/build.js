'use strict';
// build.js — сведения о сборке: инструмент, версии Java, Spring Boot и Quarkus, модули, стартеры, расширения Quarkus
// и ключевые библиотеки. Разбор текстовый (регулярные выражения): Maven и Gradle (Groovy и Kotlin DSL), без запуска сборки.

const fs = require('fs');
const path = require('path');
const { listFiles, readText } = require('./fsx');

const NOTABLE = ['kafka', 'amqp', 'rabbit', 'jms', 'flyway', 'liquibase', 'lombok', 'mapstruct', 'postgresql', 'mysql', 'mariadb', 'h2', 'mongodb', 'redis',
  'openfeign', 'resilience4j', 'springdoc', 'testcontainers', 'oauth2', 'jwt', 'querydsl', 'jooq', 'mybatis', 'hibernate', 'cache', 'quartz', 'batch', 'graphql', 'grpc'];
// артефакты io.quarkus, которые расширениями не являются: плагины, BOM, ядро сборки, deployment-артефакты, тестовые библиотеки
const QUARKUS_META = /^quarkus-(?:bom|universe-bom|universe-parent|maven-plugin|gradle-plugin|extension-maven-plugin|extension-gradle-plugin|extension-processor|build-parent|junit5|test-common)(?:-|$)|^quarkus-(?:bootstrap|platform|core)(?:-|$)|-deployment$/;
const QUARKUS_BOM = /^quarkus-(?:universe-)?bom$/;

function read(root, rel) { try { return readText(path.join(root, rel)).text; } catch (e) { return ''; } }

/** Свойства Maven из <properties> всех pom; первое вхождение выигрывает, поэтому корневой pom передаётся первым. */
function pomProps(texts) {
  const map = {};
  for (const t of texts) for (const block of t.matchAll(/<properties>([\s\S]*?)<\/properties>/g))
    for (const m of block[1].matchAll(/<([A-Za-z0-9_.-]+)>\s*([^<]*?)\s*<\/\1>/g)) if (!(m[1] in map)) map[m[1]] = m[2];
  return map;
}

/** Раскрывает ${name} по свойствам (до 5 уровней); неразрешённая ссылка даёт пустую строку. */
function expand(v, props, depth) {
  depth = depth || 0;
  if (v === null || v === undefined) return null;
  return depth > 5 ? String(v) : String(v).replace(/\$\{([^}]+)\}/g, (_, n) => (n in props ? expand(props[n], props, depth + 1) : ''));
}

/** Версия пригодна, если после раскрытия свойств не пуста и не содержит ссылок. */
const solid = (v, props) => { const s = expand(v, props); return s && !/\$\{/.test(s) ? s : null; };

// зависимости pom: {g: groupId, a: artifactId, v: version|undefined} — элементы <dependency> в порядке groupId → artifactId → version
const mavenDeps = (t) => [...t.matchAll(/<dependency>\s*<groupId>\s*(?<g>[^<]*?)\s*<\/groupId>\s*<artifactId>\s*(?<a>[^<]+?)\s*<\/artifactId>(?:\s*<version>\s*(?<v>[^<]*?)\s*<\/version>)?[\s\S]*?<\/dependency>/g)].map((m) => m.groups);
// расширение — зависимость io.quarkus:quarkus-*, кроме плагинов, BOM, ядра сборки и deployment-артефактов
const isExtension = (a) => /^quarkus-[A-Za-z0-9.-]+$/.test(a) && !QUARKUS_META.test(a);

/**
 * Маркер Quarkus в pom.xml: {marker, version|null}; marker — 'plugin' | 'bom' | 'parent' | 'dependency' | 'packaging'.
 * Версия — первый разрешённый кандидат: BOM платформы → плагин сборки → родитель quarkus-* → зависимость с версией;
 * ${quarkus.platform.version} и подобные раскрываются по свойствам всех pom.
 */
function quarkusMaven(t, props) {
  const name = (v) => (v === undefined ? '' : expand(v, props));
  let bom = null, plugin = null, parent = null, dep = null, hasDep = false;
  for (const m of t.matchAll(/<artifactId>\s*([^<]+?)\s*<\/artifactId>\s*<version>\s*([^<]+?)\s*<\/version>/g)) {
    if (bom === null && QUARKUS_BOM.test(name(m[1]))) bom = m[2];
    else if (plugin === null && /^quarkus-(?:maven|gradle|extension-maven|extension-gradle)-plugin$/.test(name(m[1]))) plugin = m[2];
  }
  parent = /<parent>\s*<groupId>[^<]*<\/groupId>\s*<artifactId>\s*(quarkus-[^<]+?)\s*<\/artifactId>\s*<version>\s*([^<]+?)\s*<\/version>/.exec(t);
  const deps = mavenDeps(t);
  hasDep = deps.some((d) => /^quarkus-/.test(d.a));
  dep = hasDep ? (deps.find((d) => isExtension(d.a) && d.v) || {}).v || null : null;
  const packaging = /<packaging>\s*quarkus\s*<\/packaging>/.test(t);
  const marker = plugin !== null ? 'plugin' : bom !== null ? 'bom' : parent ? 'parent' : hasDep ? 'dependency' : packaging ? 'packaging' : null;
  if (!marker) return null;
  return { marker, version: solid(bom, props) || solid(plugin, props) || solid(parent && parent[2], props) || solid(dep, props) || null };
}

/**
 * Маркер Quarkus в Gradle (Groovy и Kotlin DSL): {marker: 'plugin'|'platform'|'dependency', version|null}.
 * texts — {build: [...], settings: [...], props: [...]}: build.gradle*, settings.gradle*, gradle.properties.
 * Версия — литерал у плагина, литерал в enforcedPlatform(...) или свойство quarkusPlatformVersion/quarkusPluginVersion.
 */
function quarkusGradle(texts) {
  const all = [...texts.build, ...texts.settings, ...texts.props];
  const lit = (re) => { for (const t of all) { const m = re.exec(t); if (m) return m[1]; } return null; };
  const hasPlugin = /id\s*\(?\s*['"]io\.quarkus['"]\s*\)?/.test(texts.build.join('\n') + texts.settings.join('\n'));
  const hasPlatform = all.some((t) => /quarkus-bom|quarkusPlatform|quarkus\.platform/i.test(t));
  const hasDep = texts.build.some((t) => /["'][\w.$-]+:quarkus-[\w.-]+["']/.test(t));
  const marker = hasPlugin ? 'plugin' : hasPlatform ? 'platform' : hasDep ? 'dependency' : null;
  if (!marker) return null;
  const version = lit(/id\s*\(?\s*['"]io\.quarkus['"]\s*\)?\s*version\s*['"]([^'"]+)['"]/)
    || lit(/enforcedPlatform\(\s*["'][^"']*:(?:quarkus-bom|\$\{quarkusPlatformArtifactId\}):(\d[A-Za-z0-9.-]*)["']/)
    || lit(/^[ \t]*(?:def|val|var)[ \t]+(?:quarkusPlatformVersion|quarkusPluginVersion)[ \t]*(?::[ \t]*String[ \t]*)?[=:][ \t]*["']?(\d[A-Za-z0-9._-]*)/m)
    || lit(/^[ \t]*(?:quarkusPlatformVersion|quarkusPluginVersion)[ \t]*=[ \t]*["']?(\d[A-Za-z0-9._-]*)/m)
    || null;
  return { marker, version };
}

/**
 * @returns {{tool: string, boot: string|null, java: string|null, modules: string[], libs: string[], encoding: string|null,
 *   quarkus: {marker: string, version: string|null}|null, extensions: string[]}}
 */
function buildInfo(root) {
  const poms = listFiles(root, ['pom.xml']);
  const gradles = listFiles(root, ['build.gradle', 'build.gradle.kts']);
  const settings = listFiles(root, ['settings.gradle', 'settings.gradle.kts']);
  const propsFiles = listFiles(root, ['gradle.properties']);
  const res = { tool: poms.length ? 'Maven' : gradles.length ? 'Gradle' : 'не определён', boot: null, java: null, modules: [], libs: new Set(), encoding: null,
    quarkus: null, extensions: new Set() };
  const addArtifact = (a) => {
    if (a === 'spring-boot-starter-parent' || /^quarkus-/.test(a)) return; // расширения Quarkus идут отдельным списком
    if (/^spring-boot-starter-/.test(a)) res.libs.add(a.replace('spring-boot-starter-', ''));
    else if (/^spring-(cloud|kafka|security|data|amqp|batch|integration)/.test(a)) res.libs.add(a);
    else for (const n of NOTABLE) if (a.toLowerCase().includes(n)) { res.libs.add(a.replace(/^.*?(?=[a-z])/, '')); break; }
  };
  for (const rel of poms) {
    const t = read(root, rel);
    const dir = path.posix.dirname(rel);
    if (!res.boot) {
      const pm = /<parent>[\s\S]*?<artifactId>spring-boot-starter-parent<\/artifactId>\s*<version>([^<]+)<\/version>/.exec(t);
      if (pm) res.boot = pm[1].trim();
      const dm = /<artifactId>spring-boot-dependencies<\/artifactId>\s*<version>([^<]+)<\/version>/.exec(t);
      if (!res.boot && dm) res.boot = dm[1].trim();
    }
    if (!res.java) {
      const jm = /<(?:java\.version|maven\.compiler\.release|maven\.compiler\.source|release)>\s*([\d.]+)\s*</.exec(t);
      if (jm) res.java = jm[1];
    }
    if (!res.encoding) { const em = /<project\.build\.sourceEncoding>([^<]+)</.exec(t); if (em) res.encoding = em[1].trim(); }
    for (const m of t.matchAll(/<module>([^<]+)<\/module>/g)) res.modules.push(path.posix.join(dir === '.' ? '' : dir, m[1].trim()));
    for (const m of t.matchAll(/<artifactId>([^<]+)<\/artifactId>/g)) addArtifact(m[1].trim());
    for (const d of mavenDeps(t)) if (isExtension(d.a)) res.extensions.add(d.a.slice(8));
  }
  for (const rel of gradles) {
    const t = read(root, rel);
    if (!res.boot) {
      const m = /id\s*\(?\s*["']org\.springframework\.boot["']\s*\)?\s*version\s*["']([^"']+)["']/.exec(t) || /springBootVersion\s*=\s*["']([^"']+)["']/.exec(t) || /spring-boot-gradle-plugin:([\d.A-Za-z-]+)/.exec(t);
      if (m) res.boot = m[1];
    }
    if (!res.java) {
      const m = /JavaLanguageVersion\.of\(\s*(\d+)\s*\)/.exec(t) || /(?:sourceCompatibility|targetCompatibility)\s*=\s*['"]?(?:JavaVersion\.VERSION_)?([\d._]+)/.exec(t) || /jvmToolchain\(\s*(\d+)\s*\)/.exec(t);
      if (m) res.java = m[1].replace('_', '.');
    }
    for (const m of t.matchAll(/["']([\w.-]+):([\w.-]+)(?::[^"']*)?["']/g)) {
      addArtifact(m[2]);
      if (isExtension(m[2])) res.extensions.add(m[2].slice(8));
    }
  }
  for (const rel of settings) {
    for (const m of read(root, rel).matchAll(/include\s*\(?\s*((?:["'][^"']+["']\s*,?\s*)+)/g)) {
      for (const x of m[1].matchAll(/["']:?([^"']+)["']/g)) res.modules.push(x[1].replace(/:/g, '/'));
    }
  }
  // Quarkus: свойства Maven собираются от корневого pom к вложенным; версия — первый разрешённый кандидат
  const depth = (p) => p.split('/').length;
  const pomTexts = [...poms].sort((a, b) => depth(a) - depth(b) || a.localeCompare(b)).map((rel) => read(root, rel));
  const props = pomProps(pomTexts);
  for (const t of pomTexts) {
    const q = quarkusMaven(t, props);
    if (q && (!res.quarkus || (!res.quarkus.version && q.version))) res.quarkus = q;
  }
  if (!res.quarkus && (gradles.length || settings.length || propsFiles.length)) {
    res.quarkus = quarkusGradle({
      build: gradles.map((rel) => read(root, rel)), settings: settings.map((rel) => read(root, rel)), props: propsFiles.map((rel) => read(root, rel))
    });
  }
  res.modules = [...new Set(res.modules)];
  res.libs = [...res.libs].sort();
  res.extensions = [...res.extensions].sort();
  return res;
}

module.exports = { buildInfo, quarkusMaven, quarkusGradle, pomProps, mavenDeps, QUARKUS_META };
