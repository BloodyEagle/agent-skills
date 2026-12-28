'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { project } = require('./helpers');
const { quarkusProject } = require('./quarkus-fixture');

test('quarkus: info — фреймворк, REST, расширения, профили и данные', (t) => {
  const p = quarkusProject(t);
  const info = p.query('op=info');
  assert.match(info, /Quarkus: 3\.15\.1/);
  assert.match(info, /; Java: 17/);
  assert.match(info, /REST: quarkus-rest \(реактивный\)/);
  assert.match(info, /расширения Quarkus: flyway, hibernate-orm-panache, jdbc-postgresql, messaging-kafka, rest, rest-jackson, smallrye-jwt/);
  assert.match(info, /профили: dev, test/);
  assert.match(info, /данные: БД \(db-kind\): postgresql; миграции: flyway/);
  assert.doesNotMatch(info, /Spring Boot: не найден/);
  assert.doesNotMatch(info, /ВНИМАНИЕ: скилл рассчитан на Quarkus/);
});

test('quarkus: роли файлов — ресурсы, бины, репозиторий, клиент, свойства', (t) => {
  const p = quarkusProject(t);
  const info = p.query('op=info');
  assert.match(info, /controller 2/);
  assert.match(info, /bean 3/);
  assert.match(info, /repository 1/);
  assert.match(info, /client 1/);
  assert.match(info, /properties 1/);
  assert.match(info, /test 1/);
});

test('quarkus: профиль в ключе — config query=quarkus.http.port', (t) => {
  const p = quarkusProject(t);
  const cfg = p.query('op=config', 'query=quarkus.http.port');
  assert.match(cfg, /quarkus\.http\.port = 8081\s+\[dev\]/);
  assert.match(cfg, /quarkus\.http\.port = 0\s+\[test\]/);
  assert.match(cfg, /application\.properties:5/);
  assert.match(cfg, /application\.properties:6/);
});

test('quarkus: config без query перечисляет профили', (t) => {
  const p = quarkusProject(t);
  assert.match(p.query('op=config'), /профили: default \(\d+\), dev \(1\), test \(1\)/);
});

test('quarkus: секретные значения application.properties маскируются в search', (t) => {
  const p = quarkusProject(t);
  const search = p.query('op=search', 'query=s3cret-props', 'ext=.properties');
  assert.ok(!search.includes('s3cret-props'), 'значение секретного ключа не должно попадать в вывод');
  assert.match(search, /quarkus\.datasource\.password=\*\*\*/);
});

test('quarkus: Spring-проект не получает строки Quarkus', (t) => {
  const p = project(t);
  p.write('pom.xml', '<project><modelVersion>4.0.0</modelVersion><parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>3.2.0</version></parent><properties><java.version>17</java.version></properties></project>');
  p.write('src/main/java/demo/App.java', 'package demo;\n@SpringBootApplication\npublic class App {}\n');
  const info = p.run('op=info').stdout;
  assert.match(info, /Spring Boot: 3\.2\.0/);
  assert.doesNotMatch(info, /Quarkus/);
});

test('quarkus: чистый Maven без фреймворка не получает строки Quarkus', (t) => {
  const p = project(t);
  p.write('pom.xml', '<project><modelVersion>4.0.0</modelVersion><groupId>demo</groupId><artifactId>plain</artifactId><version>1.0</version></project>');
  p.write('src/main/java/demo/Calc.java', 'package demo;\npublic class Calc {}\n');
  const info = p.run('op=info').stdout;
  assert.match(info, /Spring Boot: не найден/);
  assert.doesNotMatch(info, /Quarkus/);
});
