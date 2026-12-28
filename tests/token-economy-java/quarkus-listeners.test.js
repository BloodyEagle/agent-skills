'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { quarkusProject } = require('./quarkus-fixture');

const EXTRA = [
  'package org.acme;', '',
  'import io.quarkus.scheduler.Scheduled;',
  'import jakarta.enterprise.context.ApplicationScoped;',
  'import jakarta.enterprise.event.Event;',
  'import jakarta.enterprise.event.ObservesAsync;',
  'import jakarta.inject.Inject;',
  'import org.eclipse.microprofile.reactive.messaging.Channel;',
  'import org.eclipse.microprofile.reactive.messaging.Emitter;',
  'import org.eclipse.microprofile.reactive.messaging.MutinyEmitter;',
  'import org.eclipse.microprofile.reactive.messaging.Outgoing;', '',
  '@ApplicationScoped',
  'public class Extra {',
  '    @Inject',
  '    Event<PetCreated> events;', '',
  '    @Inject',
  '    @Channel("pets-out")',
  '    Emitter<String> emitter;', '',
  '    @Inject',
  '    @Channel("pets-out")',
  '    MutinyEmitter<String> mutiny;', '',
  '    @Inject',
  '    @Channel("bad-ch")',
  '    String notEmitter;', '',
  '    void onAsync(@ObservesAsync PetCreated e) {}', '',
  '    @Scheduled(every = "1s")',
  '    void tick() {}', '',
  '    @Outgoing("pets-out")',
  '    String produce() { return ""; }', '',
  '    @Outgoing("no-cfg-out")',
  '    String produce2() { return ""; }', '',
  '    void publish() {',
  '        events.fire(pet);',
  '        emitter.send("a");',
  '        mutiny.send("b");',
  '        notEmitter.send("c");',
  '    }',
  '}',
  ''
].join('\n');

test('quarkus: слушатели — наблюдатели, каналы и публикация (Д4, фикстура)', (t) => {
  const p = quarkusProject(t);
  const out = p.query('op=listeners');
  assert.match(out, /@Observes StartupEvent  → Handler#onStart  src\/main\/java\/org\/acme\/Handler\.java:22/);
  assert.match(out, /@Observes PetCreated  \(during=AFTER_SUCCESS\)  → Handler#onCreated  src\/main\/java\/org\/acme\/Handler\.java:24/);
  assert.match(out, /@Incoming\("pets-in"\)  канал: smallrye-kafka, topic pets  → Handler#consume  src\/main\/java\/org\/acme\/Handler\.java:26/);
  assert.match(out, /Event<PetCreated>\.fire  → Handler#publish  src\/main\/java\/org\/acme\/Handler\.java:29/);
  assert.match(out, /Emitter\("pets-out"\)\.send  канал: не задан, topic pets-out  → Handler#publish  src\/main\/java\/org\/acme\/Handler\.java:29/);
});

test('quarkus: слушатели — async, канал по умолчанию, MutinyEmitter и негативы', (t) => {
  const p = quarkusProject(t, { 'src/main/java/org/acme/Extra.java': EXTRA });
  const out = p.query('op=listeners');
  assert.match(out, /@ObservesAsync PetCreated  \(async\)  → Extra#onAsync/);
  assert.match(out, /@Outgoing\("pets-out"\)  канал: не задан, topic pets-out  → Extra#produce/);
  assert.match(out, /@Outgoing\("no-cfg-out"\)  канал: не задан, topic no-cfg-out \(по умолчанию\)  → Extra#produce2/);
  // тип берётся из поля Event<…>, когда new в вызове нет
  assert.match(out, /Event<PetCreated>\.fire  → Extra#publish/);
  assert.match(out, /Emitter\("pets-out"\)\.send  канал: не задан, topic pets-out  → Extra#publish/);
  // поле не-Emitter с @Channel не печатается
  assert.ok(!out.includes('bad-ch'), 'поле не-Emitter с @Channel не должно печататься');
  // @Scheduled печатает Spring-ветка, Quarkus не дублирует
  assert.equal((out.match(/@Scheduled/g) || []).length, 1, '@Scheduled должен появиться ровно один раз (Spring-ветка)');
});

test('quarkus: слушатели — query фильтрует строки', (t) => {
  const p = quarkusProject(t);
  const out = p.query('op=listeners', 'query=onCreated');
  assert.match(out, /Handler#onCreated/);
  assert.ok(!out.includes('Handler#onStart'), 'строки без совпадения не должны попадать в вывод');
});
