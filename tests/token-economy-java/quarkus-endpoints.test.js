'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { project } = require('./helpers');
const { quarkusProject } = require('./quarkus-fixture');

// Spring-фикстура из integration.test.js (только для отрицательной проверки «без Quarkus»)
function springFixture(t) {
  const p = project(t);
  const sources = {
    'pom.xml': '<project><modelVersion>4.0.0</modelVersion><parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>3.2.0</version></parent><properties><java.version>17</java.version></properties></project>',
    'src/main/java/demo/App.java': 'package demo;\n@SpringBootApplication\npublic class App {}\n',
    'src/main/java/demo/ApiPaths.java': 'package demo;\npublic class ApiPaths { public static final String USERS = "/api/users"; }\n',
    'src/main/java/demo/UserController.java': [
      'package demo;', '@RestController', '@RequestMapping(ApiPaths.USERS)', 'public class UserController {',
      '  private final UserService service;', '  public UserController(UserService service) { this.service = service; }',
      '  @GetMapping("/{id}")', '  @PreAuthorize("hasRole(\'USER\')")',
      '  public User get(@PathVariable Long id) { return service.find(id); }',
      '  @PostMapping', '  public User create(@RequestBody User user) { return user; }', '}', ''
    ].join('\n'),
    'src/main/java/demo/UserService.java': 'package demo;\npublic interface UserService { User find(Long id); }\n'
  };
  for (const [file, source] of Object.entries(sources)) p.write(file, source);
  const run = (...args) => {
    const r = p.run(...args);
    assert.equal(r.error, undefined);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return r.stdout;
  };
  return { ...p, query: run };
}

test('quarkus: endpoints — ресурс, путь из константы, параметры, тело и безопасность', (t) => {
  const p = quarkusProject(t);
  const out = p.query('op=endpoints');
  // пример Приложения Д1: все строки на месте (порядок задаёт jv.js, поэтому проверяем по строкам)
  assert.match(out, /^DELETE \/pets\/\{id\}\s+→ PetResource#delete\(@PathParam Long id\)\s+src\/main\/java\/org\/acme\/PetResource\.java:27$/m);
  assert.match(out, /^GET \/hello\/\{name\}\s+→ GreetingResource#greet\(@PathParam String name\)\s+\[RolesAllowed\("user"\)\]\s+src\/main\/java\/org\/acme\/GreetingResource\.java:16$/m);
  assert.match(out, /^GET \/pets\/\{id\}\s+→ PetResource#get\(@PathParam Long id\)\s+src\/main\/java\/org\/acme\/PetResource\.java:23$/m);
  assert.match(out, /^POST \/pets\s+→ PetResource#create\(Pet pet\)\s+src\/main\/java\/org\/acme\/PetResource\.java:18$/m);
  assert.match(out, /^GET \/status\s+→ RemoteClient#status\(\)\s+\[client\]\s+src\/main\/java\/org\/acme\/RemoteClient\.java:9$/m);
});

test('quarkus: endpoints — @QueryParam, @Context и RESTEasy Reactive @RestPath', (t) => {
  const p = quarkusProject(t, {
    'src/main/java/org/acme/QueryResource.java': [
      'package org.acme;', '',
      'import jakarta.ws.rs.GET;',
      'import jakarta.ws.rs.Path;',
      'import jakarta.ws.rs.QueryParam;',
      'import jakarta.ws.rs.core.Context;',
      'import jakarta.ws.rs.core.UriInfo;',
      '',
      '@Path("/query")',
      'public class QueryResource {',
      '    @GET',
      '    public String list(@QueryParam("q") String q, @Context UriInfo uri) { return q; }',
      '}',
      ''
    ].join('\n'),
    'src/main/java/org/acme/ReactiveResource.java': [
      'package org.acme;', '',
      'import jakarta.ws.rs.GET;',
      'import jakarta.ws.rs.Path;',
      'import org.jboss.resteasy.reactive.RestPath;',
      '',
      '@Path("/reactive")',
      'public class ReactiveResource {',
      '    @GET',
      '    @Path("/{id}")',
      '    public String get(@RestPath Long id) { return ""; }',
      '}',
      ''
    ].join('\n')
  });
  assert.match(p.query('op=endpoints', 'query=/query'), /GET \/query\s+→ QueryResource#list\(@QueryParam String q, @Context UriInfo uri\)/);
  assert.match(p.query('op=endpoints', 'query=/reactive'), /GET \/reactive\/\{id\}\s+→ ReactiveResource#get\(@RestPath Long id\)/);
});

test('quarkus: endpoints — WebSocket Next и legacy @ServerEndpoint', (t) => {
  const p = quarkusProject(t, {
    'src/main/java/org/acme/ChatSocket.java': [
      'package org.acme;', '',
      'import io.quarkus.websockets.next.WebSocket;',
      '',
      '@WebSocket("/chat/{user}")',
      'public class ChatSocket {',
      '    public void onMessage(String message) {}',
      '}',
      ''
    ].join('\n'),
    'src/main/java/org/acme/LegacySocket.java': [
      'package org.acme;', '',
      'import jakarta.websocket.ServerEndpoint;',
      '',
      '@ServerEndpoint("/ws")',
      'public class LegacySocket {',
      '    public void onOpen() {}',
      '}',
      ''
    ].join('\n')
  });
  assert.match(p.query('op=endpoints', 'query=ws'), /WS \/chat\/\{user\}\s+→ ChatSocket#\(\)\s+\[ws\]/);
  assert.match(p.query('op=endpoints', 'query=ws'), /WS \/ws\s+→ LegacySocket#\(\)\s+\[ws\]/);
});

test('quarkus: endpoints — sub-resource locator', (t) => {
  const p = quarkusProject(t, {
    'src/main/java/org/acme/SubResource.java': [
      'package org.acme;', '',
      'import jakarta.ws.rs.GET;',
      'import jakarta.ws.rs.Path;',
      '',
      '@Path("/sub")',
      'public class SubResource {',
      '    @GET',
      '    public String hello() { return "hi"; }',
      '}',
      ''
    ].join('\n'),
    'src/main/java/org/acme/ParentResource.java': [
      'package org.acme;', '',
      'import jakarta.ws.rs.Path;',
      '',
      '@Path("/parent")',
      'public class ParentResource {',
      '    @Path("/child")',
      '    public SubResource child() { return new SubResource(); }',
      '}',
      ''
    ].join('\n')
  });
  assert.match(p.query('op=endpoints', 'query=parent'), /ANY \/parent\/child\s+→ ParentResource#child\(\)\s+\[locator\]/);
});

test('quarkus: endpoints — @Path из чужого пакета строк не даёт', (t) => {
  const p = quarkusProject(t, {
    'src/main/java/org/acme/ForeignResource.java': [
      'package org.acme;', '',
      'import jakarta.ws.rs.GET;',
      'import org.foo.Path;',
      '',
      '@Path("/foreign")',
      'public class ForeignResource {',
      '    @GET',
      '    public String get() { return ""; }',
      '}',
      ''
    ].join('\n')
  });
  assert.match(p.query('op=endpoints', 'query=foreign'), /эндпоинтов не найдено/);
});

test('quarkus: endpoints — Spring-фикстура не даёт Quarkus-строк', (t) => {
  const p = springFixture(t);
  const out = p.query('op=endpoints');
  assert.match(out, /GET \/api\/users\/\{id\}\s+→ UserController#get\(/);
  assert.match(out, /POST \/api\/users\s+→ UserController#create\(/);
  assert.doesNotMatch(out, /\[client\]|\[ws\]|\[locator\]/);
});
