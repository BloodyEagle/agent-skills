'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { springProject } = require('./spring-fixture');

const L = (...lines) => lines.join('\n') + '\n';
const J = 'src/main/java/org/acme/';

// Вызовы по форме похожи на Quarkus, но доказательств фреймворка нет: вывод должен совпасть с базовым проектом.
const CASES = [
  { name: 'x.fire(new X()) не даёт строку Event<…>.fire', ops: ['op=listeners'], extra: { [J + 'service/JobBus.java']: L(
    'package org.acme.service;',
    'import java.util.concurrent.Executor;',
    'import org.springframework.stereotype.Service;',
    '',
    '@Service',
    'public class JobBus {',
    '    private final Executor executor;',
    '    private final Callbacks callbacks;',
    '',
    '    public JobBus(Executor executor, Callbacks callbacks) { this.executor = executor; this.callbacks = callbacks; }',
    '',
    '    public void run(Job job) { executor.fire(new Job()); callbacks.fire(job); }',
    '}'
  ) } },
  { name: 'x.send()/x.emit() не даёт строк в listeners', ops: ['op=listeners'], extra: { [J + 'service/Transport.java']: L(
    'package org.acme.service;',
    'import org.springframework.stereotype.Service;',
    '',
    '@Service',
    'public class Transport {',
    '    private final HttpClient client;',
    '    private final EventEmitter emitter;',
    '',
    '    public void push(String body) { client.send(body); emitter.emit(body); client.sendAsync(body); }',
    '}'
  ) } },
  { name: 'статический Pet.find("…")/Pet.delete("…") не даёт строк в entities', ops: ['op=entities', 'op=entities query=Pet', 'op=table name=pets'], extra: { [J + 'service/LegacyFinder.java']: L(
    'package org.acme.service;',
    'import java.util.List;',
    'import org.acme.data.Pet;',
    'import org.springframework.stereotype.Service;',
    '',
    '@Service',
    'public class LegacyFinder {',
    '    public List<Pet> active() { return Pet.find("status = ?1", "ACTIVE"); }',
    '',
    '    public long purge() { return Pet.delete("status = ?1", "ARCHIVED"); }',
    '}'
  ) } },
  { name: 'xConfig.getValue("…") не даёт использования в config', ops: ['op=config', 'op=config query=app.feature'], extra: { [J + 'service/Flags.java']: L(
    'package org.acme.service;',
    'import org.springframework.core.env.Environment;',
    'import org.springframework.stereotype.Service;',
    '',
    '@Service',
    'public class Flags {',
    '    private final Environment appConfig;',
    '',
    '    public Flags(Environment appConfig) { this.appConfig = appConfig; }',
    '',
    '    public boolean on() { return "true".equals(appConfig.getValue("app.feature.flag")); }',
    '}'
  ) } },
  { name: 'чужой @ConfigProperty не даёт использования в config', ops: ['op=config', 'op=config query=app.feature'], extra: {
    [J + 'annotations/ConfigProperty.java']: L(
      'package org.acme.annotations;',
      'import java.lang.annotation.Retention;',
      'import java.lang.annotation.RetentionPolicy;',
      '',
      '@Retention(RetentionPolicy.RUNTIME)',
      'public @interface ConfigProperty { String value(); }'
    ),
    [J + 'service/Toggles.java']: L(
      'package org.acme.service;',
      'import org.acme.annotations.ConfigProperty;',
      'import org.springframework.stereotype.Service;',
      '',
      '@Service',
      'public class Toggles {',
      '    @ConfigProperty("app.feature.flag")',
      '    private String flag;',
      '}'
    )
  } },
  { name: 'параметры с аннотациями без аннотации метода ничего не меняют', ops: ['op=beans', 'op=endpoints'], extra: { [J + 'service/Validator.java']: L(
    'package org.acme.service;',
    'import jakarta.validation.Valid;',
    'import jakarta.validation.constraints.NotNull;',
    'import org.acme.data.Pet;',
    '',
    'public class Validator {',
    '    public boolean ok(@NotNull String code, @Valid Pet pet) { return code != null; }',
    '}'
  ) } }
];

for (const c of CASES) {
  test('spring: добавка не меняет вывод — ' + c.name, (t) => {
    const base = springProject(t);
    const variant = springProject(t, c.extra);
    for (const op of c.ops) assert.equal(variant.query(...op.split(' ')), base.query(...op.split(' ')), op);
  });
}

// Задекларированные исключения исходного плана — закреплены, чтобы изменение стало явным.
test('spring: задекларировано — .env маскируется в search', (t) => {
  const p = springProject(t, { '.env': 'DB_PASSWORD=dotenv-secret-value\nPLAIN_SETTING=1\nexport API_TOKEN=abc\n' });
  const out = p.query('op=search', 'query=DB_PASSWORD', 'ext=.env');
  assert.match(out, /DB_PASSWORD=\*\*\*/);
  assert.ok(!out.includes('dotenv-secret-value'), 'значение секрета не должно попадать в вывод');
});

test('spring: задекларировано — ключ %dev. понимается как профиль', (t) => {
  const p = springProject(t, { 'src/main/resources/application.properties': 'spring.main.banner-mode=off\n%dev.spring.datasource.url=jdbc:h2:mem:dev\n' });
  const out = p.query('op=config', 'query=spring.datasource.url');
  assert.match(out, /spring\.datasource\.url = jdbc:h2:mem:dev  \[dev\]  src\/main\/resources\/application\.properties:2/);
});

test('spring: задекларировано — microprofile-config.properties стал источником и маскируется', (t) => {
  const p = springProject(t, { 'src/main/resources/META-INF/microprofile-config.properties': 'app.token=mp-secret-value\n' });
  assert.match(p.query('op=info'), /конфигурация: [^\n]*META-INF\/microprofile-config\.properties/);
  const out = p.query('op=search', 'query=secret', 'ext=.properties');
  assert.match(out, /app\.token=\*\*\*/);
  assert.ok(!out.includes('mp-secret-value'));
});

test('spring: задекларировано — @jakarta.inject.Singleton даёт роль bean и строку beans', (t) => {
  // Номера строк фиксированы ассертом: не добавлять пустых строк.
  const p = springProject(t, { [J + 'service/Registry.java']: L(
    'package org.acme.service;',
    'import jakarta.inject.Singleton;',
    '@Singleton',
    'public class Registry {',
    '    public void put(String k, String v) {}',
    '}'
  ) });
  assert.match(p.query('op=beans'), /@Singleton Registry  src\/main\/java\/org\/acme\/service\/Registry\.java:3/);
  assert.match(p.query('op=info'), /\bbean 1\b/);
});

test('spring: задекларировано — src/integrationTest даёт роль test', (t) => {
  const p = springProject(t, { 'src/integrationTest/java/org/acme/RepoIT.java': 'package org.acme;\n\npublic class RepoIT {\n    void runs() {}\n}\n' });
  assert.match(p.query('op=info'), /\btest 2\b/);
});

test('spring: задекларировано — JAX-RS-ресурс виден в endpoints', (t) => {
  const p = springProject(t, { [J + 'web/JaxResource.java']: L(
    'package org.acme.web;',
    'import jakarta.ws.rs.GET;',
    'import jakarta.ws.rs.Path;',
    'import jakarta.ws.rs.PathParam;',
    '@Path("/jax")',
    'public class JaxResource {',
    '    @GET @Path("/{id}")',
    '    public String get(@PathParam("id") String id) { return id; }',
    '}'
  ) });
  assert.match(p.query('op=endpoints'), /GET \/jax\/\{id\}  → JaxResource#get\(@PathParam String id\)  src\/main\/java\/org\/acme\/web\/JaxResource\.java:7/);
});
