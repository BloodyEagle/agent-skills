'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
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
