'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { quarkusProject } = require('./quarkus-fixture');

const L = (...lines) => lines.join('\n') + '\n';
const J = 'src/main/java/org/acme/';

test('quarkus: beans — класс-наблюдатель без скоупа (контракт Д2 плана)', (t) => {
  // Номера строк фиксированы ассертом: не добавлять пустых строк.
  const p = quarkusProject(t, { [J + 'ObserverOnly.java']: L(
    'package org.acme;',
    'import jakarta.enterprise.event.Observes;',
    'public class ObserverOnly {',
    '    void onCreated(@Observes PetCreated event) {}',
    '}'
  ) });
  assert.match(p.query('op=beans'), /@Dependent \(наблюдатель событий\) ObserverOnly  src\/main\/java\/org\/acme\/ObserverOnly\.java:3/);
});

test('quarkus: listeners — Event полностью прописанным типом без импорта печатается', (t) => {
  const p = quarkusProject(t, { [J + 'FqPublisher.java']: L(
    'package org.acme;',
    '',
    'public class FqPublisher {',
    '    jakarta.enterprise.event.Event<PetCreated> events;',
    '',
    '    void publish() { events.fire(new PetCreated(1L)); }',
    '}'
  ) });
  assert.match(p.query('op=listeners'), /Event<PetCreated>\.fire  → FqPublisher#publish/);
});

test('quarkus: fire у не-Event-получателя и getValue без MicroProfile Config не печатаются', (t) => {
  const p = quarkusProject(t, { [J + 'Mixed.java']: L(
    'package org.acme;',
    '',
    'import jakarta.enterprise.context.ApplicationScoped;',
    'import jakarta.inject.Inject;',
    '',
    '@ApplicationScoped',
    'public class Mixed {',
    '    @Inject',
    '    Executor executor;',
    '',
    '    @Inject',
    '    ConfigHolder appConfig;',
    '',
    '    void run() {',
    '        executor.fire(new Job());',
    '        appConfig.getValue("app.x");',
    '    }',
    '}'
  ) });
  const listenersOut = p.query('op=listeners');
  assert.ok(!listenersOut.includes('Event<Job>'), 'fire у поля не-Event не печатается даже в Quarkus-проекте: ' + listenersOut);
  assert.ok(!p.query('op=config', 'query=app.x').includes('getValue app.x'), 'getValue без импорта MicroProfile Config не печатается');
});

// ---- роли конфигурации расширений и версия индекса (починка до merge по ревью отчёта 1.4.1) ----
// Счётчик роли из строки паспорта «в индексе файлов: N (роль счёт, …)»; 0, если роли нет.
const roleCount = (out, role) => {
  const m = new RegExp('[(,]\\s*' + role + ' (\\d+)(?=[,)])').exec(out);
  return m ? Number(m[1]) : 0;
};

test('quarkus: роль config — канонические @ConfigRoot/@ConfigGroup из io.quarkus.runtime.annotations', (t) => {
  const base = quarkusProject(t).query('op=info');
  const out = quarkusProject(t, {
    [J + 'config/GreetingConfig.java']: L(
      'package org.acme.config;',
      'import io.quarkus.runtime.annotations.ConfigItem;',
      'import io.quarkus.runtime.annotations.ConfigRoot;',
      '@ConfigRoot(name = "greeting")',
      'public class GreetingConfig {',
      '    @ConfigItem(defaultValue = "hello") public String message;',
      '}'
    ),
    [J + 'config/LdapGroup.java']: L(
      'package org.acme.config;',
      'import io.quarkus.runtime.annotations.ConfigGroup;',
      '@ConfigGroup',
      'public class LdapGroup {}'
    ),
    [J + 'config/MappingConfig.java']: L(
      'package org.acme.config;',
      'import io.quarkus.runtime.annotations.ConfigRoot;',
      'import io.smallrye.config.ConfigMapping;',
      '@ConfigMapping(prefix = "map")',
      '@ConfigRoot(phase = ConfigRoot.Phase.RUN_TIME)',
      'public interface MappingConfig { String message(); }'
    )
  }).query('op=info');
  assert.equal(roleCount(out, 'config'), roleCount(base, 'config') + 2, out);
  assert.equal(roleCount(out, 'properties'), roleCount(base, 'properties') + 1, out);
  assert.equal(roleCount(out, 'class'), roleCount(base, 'class'), out);
});

test('quarkus: чужие @ConfigRoot/@ConfigGroup роли config не дают', (t) => {
  const base = quarkusProject(t).query('op=info');
  const out = quarkusProject(t, {
    [J + 'config/ForeignRoot.java']: L(
      'package org.acme.config;',
      'import com.acme.annotations.ConfigRoot;',
      '@ConfigRoot',
      'public class ForeignRoot {}'
    ),
    [J + 'config/ForeignGroup.java']: L(
      'package org.acme.config;',
      'import com.acme.annotations.ConfigGroup;',
      '@ConfigGroup',
      'public class ForeignGroup {}'
    )
  }).query('op=info');
  assert.equal(roleCount(out, 'config'), roleCount(base, 'config'), out);
  assert.equal(roleCount(out, 'class'), roleCount(base, 'class') + 2, out);
});

test('jv.js: индекс чужой версии не переиспользуется — роли пересчитываются (кэш от 1.4.0)', (t) => {
  // Роль хранится в узле индекса: пока версия индекса не поднята, кэш, построенный 1.4.0, отдаёт старые роли.
  const p = quarkusProject(t);
  const file = path.join(p.root, '.jv-cache', 'index.json');
  p.query('op=info');
  const idx = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(idx.v, 3, 'версия индекса поднята: роли из roleOf пересчитаны');
  fs.writeFileSync(file, JSON.stringify({ v: idx.v - 1, nodes: idx.nodes.map((x) => ({ ...x, kind: 'stale' })) }));
  const out = p.query('op=info');
  assert.ok(!/\bstale \d+\b/.test(out), 'индекс чужой версии переиспользован: ' + out);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).v, 3);
});
