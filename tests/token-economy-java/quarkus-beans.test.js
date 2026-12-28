'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { quarkusProject } = require('./quarkus-fixture');

test('quarkus: beans — бины и продюсеры на фикстуре (Д2)', (t) => {
  const p = quarkusProject(t);
  const out = p.query('op=beans');
  // пример Д2; у PetRepository строка 7, а не 5: в фикстуре лишний импорт jakarta.transaction.Transactional
  assert.ok(out.includes('@ApplicationScoped GreetingService  src/main/java/org/acme/GreetingService.java:5'), out);
  assert.ok(out.includes('@Singleton MailConfig  src/main/java/org/acme/MailConfig.java:6'), out);
  assert.ok(out.includes('@ApplicationScoped PetRepository  implements PanacheRepository<Pet>  src/main/java/org/acme/PetRepository.java:7'), out);
  assert.ok(out.includes('@ApplicationScoped Handler  src/main/java/org/acme/Handler.java:13  ← PetCreated'), out);
  assert.ok(out.includes('@Produces Clock → clock(GreetingService service)  (Producers)  @ApplicationScoped  src/main/java/org/acme/Producers.java:8  ← GreetingService'), out);
  // ресурсы JAX-RS и сущность JPA — не CDI-бины Quarkus
  assert.doesNotMatch(out, /GreetingResource|PetResource|AppConfig/, out);
});

test('quarkus: beans — скоупы @ApplicationScoped/@Singleton/@RequestScoped', (t) => {
  const p = quarkusProject(t);
  p.write('src/main/java/org/acme/Scopes.java', [
    'package org.acme;', '',
    'import jakarta.enterprise.context.ApplicationScoped;',
    'import jakarta.enterprise.context.RequestScoped;',
    'import jakarta.inject.Singleton;',
    '',
    '@ApplicationScoped',
    'public class AppScopedBean {}',
    '@Singleton',
    'public class SingBean {}',
    '@RequestScoped',
    'public class ReqBean {}',
    ''
  ].join('\n'));
  const out = p.query('op=beans', 'query=Bean');
  assert.ok(out.includes('@ApplicationScoped AppScopedBean'), out);
  assert.ok(out.includes('@Singleton SingBean'), out);
  assert.ok(out.includes('@RequestScoped ReqBean'), out);
});

test('quarkus: beans — @Produces-метод и авто-продюсер со скоупом на методе', (t) => {
  const p = quarkusProject(t);
  p.write('src/main/java/org/acme/ExtraProducers.java', [
    'package org.acme;', '',
    'import jakarta.enterprise.context.ApplicationScoped;',
    'import jakarta.enterprise.inject.Produces;',
    'import java.time.Clock;',
    'import java.time.Instant;',
    '',
    'public class ExtraProducers {',
    '    @Produces',
    '    @ApplicationScoped',
    '    public Clock clock() { return null; }',
    '',
    '    @ApplicationScoped',
    '    public Instant auto() { return null; }',
    '}',
    ''
  ].join('\n'));
  const out = p.query('op=beans', 'query=ExtraProducers');
  assert.ok(out.includes('@Produces Clock → clock()  (ExtraProducers)  @ApplicationScoped'), out);
  assert.ok(out.includes('@ApplicationScoped Instant → auto()  (ExtraProducers)'), out);
});

test('quarkus: beans — пользовательский стереотип', (t) => {
  const p = quarkusProject(t);
  p.write('src/main/java/org/acme/Upper.java', [
    'package org.acme;', '',
    'import jakarta.enterprise.context.ApplicationScoped;',
    'import jakarta.enterprise.inject.Stereotype;',
    '',
    '@Stereotype',
    '@ApplicationScoped',
    'public @interface Upper {}',
    ''
  ].join('\n'));
  p.write('src/main/java/org/acme/UpperBean.java', [
    'package org.acme;', '',
    '@Upper',
    'public class UpperBean {}',
    ''
  ].join('\n'));
  const out = p.query('op=beans', 'query=UpperBean');
  assert.ok(out.includes('@Upper UpperBean'), out);
  assert.doesNotMatch(out, /@Stereotype/, out); // сама аннотация-стереотип бином не является
});

test('quarkus: beans — @Scheduled-класс без скоупа (Singleton по умолчанию)', (t) => {
  const p = quarkusProject(t);
  p.write('src/main/java/org/acme/CleanupJob.java', [
    'package org.acme;', '',
    'import io.quarkus.scheduler.Scheduled;',
    '',
    '@Scheduled(every = "1h")',
    'public class CleanupJob {}',
    ''
  ].join('\n'));
  const out = p.query('op=beans', 'query=CleanupJob');
  assert.ok(out.includes('@Scheduled CleanupJob  (Singleton по умолчанию)'), out);
});

test('quarkus: beans — ноты @Named/@Alternative/@DefaultBean', (t) => {
  const p = quarkusProject(t);
  p.write('src/main/java/org/acme/NotedBean.java', [
    'package org.acme;', '',
    'import io.quarkus.arc.DefaultBean;',
    'import jakarta.enterprise.context.ApplicationScoped;',
    'import jakarta.enterprise.inject.Alternative;',
    'import jakarta.inject.Named;',
    '',
    '@ApplicationScoped',
    '@Named("primary")',
    '@Alternative',
    '@DefaultBean',
    'public class NotedBean {}',
    ''
  ].join('\n'));
  const out = p.query('op=beans', 'query=NotedBean');
  assert.ok(out.includes('@ApplicationScoped NotedBean  @Named("primary") @Alternative @DefaultBean'), out);
});

test('quarkus: beans — внедрения: generics распакован, контейнеры отброшены', (t) => {
  const p = quarkusProject(t);
  p.write('src/main/java/org/acme/InjectedBean.java', [
    'package org.acme;', '',
    'import jakarta.enterprise.context.ApplicationScoped;',
    'import jakarta.enterprise.event.Event;',
    'import jakarta.inject.Inject;',
    'import java.util.List;',
    '',
    '@ApplicationScoped',
    'public class InjectedBean {',
    '    @Inject',
    '    GreetingService service;',
    '    @Inject',
    '    Event<PetCreated> events;',
    '    @Inject',
    '    List<PetRepository> repos;',
    '}',
    ''
  ].join('\n'));
  const out = p.query('op=beans', 'query=InjectedBean');
  assert.ok(out.includes('@ApplicationScoped InjectedBean  src/main/java/org/acme/InjectedBean.java:8  ← GreetingService, PetCreated, PetRepository'), out);
});

test('quarkus: beans — @Produces из jakarta.ws.rs не считается продюсером CDI', (t) => {
  const p = quarkusProject(t);
  p.write('src/main/java/org/acme/WsResource.java', [
    'package org.acme;', '',
    'import jakarta.enterprise.context.ApplicationScoped;',
    'import jakarta.ws.rs.Produces;',
    'import jakarta.ws.rs.core.MediaType;',
    '',
    '@ApplicationScoped',
    'public class WsResource {',
    '    @Produces(MediaType.TEXT_PLAIN)',
    '    public String text() { return "x"; }',
    '}',
    ''
  ].join('\n'));
  const out = p.query('op=beans', 'query=WsResource');
  assert.ok(out.includes('@ApplicationScoped WsResource'), out);
  assert.doesNotMatch(out, /→ text\(/, out);
});

test('quarkus: beans — нет дублирования с Spring-строками (taken)', (t) => {
  const p = quarkusProject(t);
  // класс, пойманный обеими ветвями: Spring печатает первым, Quarkus обязан пропустить тот же p:l
  p.write('src/main/java/org/acme/DualBean.java', [
    'package org.acme;', '',
    'import jakarta.enterprise.context.ApplicationScoped;',
    'import org.springframework.stereotype.Service;',
    '',
    '@Service',
    '@ApplicationScoped',
    'public class DualBean {}',
    ''
  ].join('\n'));
  const out = p.query('op=beans', 'query=DualBean');
  assert.equal(out.trim().split('\n').length, 1, out);
  assert.ok(out.includes('@Service DualBean'), out);
  assert.doesNotMatch(out, /@ApplicationScoped DualBean/, out);
});
