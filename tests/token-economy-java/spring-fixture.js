'use strict';

const { project } = require('./helpers');

// Операции эталона «без потерь»: ожидаемый текст (spring-golden.expected.txt) снят с token-economy-java 1.3.3 (коммит bd95518)
// и лежит в репозитории; перегенерировать его текущей версией запрещено. integrations=0 и фильтр integrations: — чтобы вывод
// не зависел от машины.
const GOLDEN_OPS = [
  'op=info integrations=0', 'op=endpoints', 'op=beans', 'op=config', 'op=config query=spring.datasource', 'op=config query=app.mail',
  'op=entities', 'op=entities query=Pet', 'op=table name=pets', 'op=listeners', 'op=search query=secret ext=.properties,.yml,.env',
  'op=search query=secret ext=.properties,.yml', 'op=stats', 'op=symbol name=Pet',
  'op=outline file=src/main/java/org/acme/service/PetService.java', 'op=node file=src/main/java/org/acme/service/PetService.java',
  'op=deps file=src/main/java/org/acme/service/PetService.java', 'op=rdeps file=src/main/java/org/acme/data/Pet.java',
  'op=metrics file=src/main/java/org/acme/data/Pet.java', 'op=impls name=PetRepository'
];
const GOLDEN_HEADER = '# эталон «без потерь»: token-economy-java 1.3.3 (bd95518), фикстура spring-fixture.js, ' + GOLDEN_OPS.length + ' операций\n';

// Spring Boot 3.2 / Java 17: контроллер, сервис, JPA, Spring Data, @Configuration/@Bean, @ConfigurationProperties, Feign, Kafka,
// @EventListener/@Scheduled/@Transactional, YAML + профиль, миграция, тест. Без Quarkus-маркеров и без задекларированных исключений
// (нет .env, ключей %dev., microprofile-config, CDI-скоупов, src/integrationTest, JAX-RS).
const L = (...lines) => lines.join('\n') + '\n';
const J = 'src/main/java/org/acme/';
const FILES = {
  'pom.xml': L(
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<project xmlns="http://maven.apache.org/POM/4.0.0">',
    '  <modelVersion>4.0.0</modelVersion>',
    '  <parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>3.2.0</version><relativePath/></parent>',
    '  <groupId>org.acme</groupId><artifactId>petclinic</artifactId><version>0.0.1-SNAPSHOT</version>',
    '  <properties><java.version>17</java.version></properties>',
    '  <dependencies>',
    '    <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-web</artifactId></dependency>',
    '    <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-data-jpa</artifactId></dependency>',
    '    <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-validation</artifactId></dependency>',
    '    <dependency><groupId>org.springframework.kafka</groupId><artifactId>spring-kafka</artifactId></dependency>',
    '    <dependency><groupId>org.flywaydb</groupId><artifactId>flyway-core</artifactId></dependency>',
    '    <dependency><groupId>org.postgresql</groupId><artifactId>postgresql</artifactId><scope>runtime</scope></dependency>',
    '  </dependencies>',
    '</project>'
  ),
  [J + 'DemoApplication.java']: L(
    'package org.acme;',
    'import org.springframework.boot.SpringApplication;',
    'import org.springframework.boot.autoconfigure.SpringBootApplication;',
    '@SpringBootApplication',
    'public class DemoApplication {',
    '    public static void main(String[] args) { SpringApplication.run(DemoApplication.class, args); }',
    '}'
  ),
  [J + 'web/PetController.java']: L(
    'package org.acme.web;',
    'import java.util.List;',
    'import org.acme.data.Pet;',
    'import org.acme.service.PetService;',
    'import org.springframework.security.access.prepost.PreAuthorize;',
    'import org.springframework.web.bind.annotation.*;',
    '@RestController',
    '@RequestMapping("/api/pets")',
    'public class PetController {',
    '    private final PetService service;',
    '',
    '    public PetController(PetService service) { this.service = service; }',
    '',
    '    @GetMapping',
    '    public List<Pet> all() { return service.findAll(); }',
    '',
    '    @GetMapping("/{id}")',
    '    @PreAuthorize("hasRole(\'USER\')")',
    '    public Pet one(@PathVariable Long id) { return service.find(id); }',
    '',
    '    @PostMapping',
    '    public Pet create(@RequestBody Pet pet) { return service.save(pet); }',
    '}'
  ),
  [J + 'service/PetService.java']: L(
    'package org.acme.service;',
    'import java.util.List;',
    'import org.acme.data.Pet;',
    'import org.acme.data.PetRepository;',
    'import org.springframework.context.ApplicationEventPublisher;',
    'import org.springframework.context.event.EventListener;',
    'import org.springframework.scheduling.annotation.Scheduled;',
    'import org.springframework.stereotype.Service;',
    'import org.springframework.transaction.annotation.Transactional;',
    '@Service',
    'public class PetService {',
    '    private final PetRepository repo;',
    '    private final ApplicationEventPublisher publisher;',
    '',
    '    public PetService(PetRepository repo, ApplicationEventPublisher publisher) { this.repo = repo; this.publisher = publisher; }',
    '',
    '    public List<Pet> findAll() { return repo.findAll(); }',
    '',
    '    public Pet find(Long id) { return repo.findById(id).orElseThrow(); }',
    '',
    '    @Transactional',
    '    public Pet save(Pet pet) {',
    '        Pet saved = repo.save(pet);',
    '        publisher.publishEvent(new PetCreated(saved.getId()));',
    '        return saved;',
    '    }',
    '',
    '    @Scheduled(cron = "0 0 * * * *")',
    '    public void audit() { repo.deleteByStatus("ARCHIVED"); }',
    '',
    '    @EventListener',
    '    public void onCreated(PetCreated event) { repo.count(); }',
    '}'
  ),
  [J + 'service/PetCreated.java']: L('package org.acme.service;', 'public record PetCreated(Long id) {}'),
  [J + 'data/Pet.java']: L(
    'package org.acme.data;',
    'import jakarta.persistence.Entity;',
    'import jakarta.persistence.GeneratedValue;',
    'import jakarta.persistence.Id;',
    'import jakarta.persistence.Table;',
    '@Entity',
    '@Table(name = "pets")',
    'public class Pet {',
    '    @Id @GeneratedValue',
    '    private Long id;',
    '    private String name;',
    '    private String status;',
    '}'
  ),
  [J + 'data/PetRepository.java']: L(
    'package org.acme.data;',
    'import java.util.List;',
    'import org.springframework.data.jpa.repository.JpaRepository;',
    'import org.springframework.data.jpa.repository.Query;',
    'public interface PetRepository extends JpaRepository<Pet, Long> {',
    '    @Query("select p from Pet p where p.status = ?1")',
    '    List<Pet> findByStatus(String status);',
    '',
    '    long deleteByStatus(String status);',
    '}'
  ),
  [J + 'config/AppConfig.java']: L(
    'package org.acme.config;',
    'import java.time.Clock;',
    'import org.springframework.boot.context.properties.ConfigurationProperties;',
    'import org.springframework.context.annotation.Bean;',
    'import org.springframework.context.annotation.Configuration;',
    '@Configuration',
    'public class AppConfig {',
    '    @Bean',
    '    public Clock clock() { return Clock.systemUTC(); }',
    '}',
    '',
    '@ConfigurationProperties(prefix = "app.mail")',
    'record MailProps(String from, String password) {}'
  ),
  [J + 'web/RemoteApi.java']: L(
    'package org.acme.web;',
    'import org.springframework.cloud.openfeign.FeignClient;',
    'import org.springframework.web.bind.annotation.GetMapping;',
    '@FeignClient(name = "remote", url = "${remote.url}")',
    'public interface RemoteApi {',
    '    @GetMapping("/status")',
    '    String status();',
    '}'
  ),
  [J + 'service/MsgService.java']: L(
    'package org.acme.service;',
    'import org.springframework.kafka.core.KafkaTemplate;',
    'import org.springframework.stereotype.Service;',
    '@Service',
    'public class MsgService {',
    '    private final KafkaTemplate<String, String> kafka;',
    '',
    '    public MsgService(KafkaTemplate<String, String> kafka) { this.kafka = kafka; }',
    '',
    '    public void send(String payload) { kafka.send("pets", payload); }',
    '}'
  ),
  'src/main/resources/application.yml': L(
    'spring:',
    '  application:',
    '    name: petclinic',
    '  datasource:',
    '    url: jdbc:postgresql://localhost:5432/pets',
    '    username: app',
    '    password: db-secret',
    '  jpa:',
    '    hibernate:',
    '      ddl-auto: validate',
    'app:',
    '  mail:',
    '    from: noreply@example.org',
    '    password: mail-secret'
  ),
  'src/main/resources/application-dev.properties': L(
    'spring.datasource.url=jdbc:postgresql://localhost:5432/pets_dev',
    'logging.level.org.acme=DEBUG'
  ),
  'src/main/resources/db/migration/V1__init.sql': L('CREATE TABLE pets (id BIGSERIAL PRIMARY KEY, name VARCHAR(255), status VARCHAR(32));'),
  'src/test/java/org/acme/DemoApplicationTests.java': L(
    'package org.acme;',
    'import org.junit.jupiter.api.Test;',
    'import org.springframework.boot.test.context.SpringBootTest;',
    '@SpringBootTest',
    'class DemoApplicationTests {',
    '    @Test',
    '    void contextLoads() {}',
    '}'
  )
};

/** Spring Boot-проект во временном каталоге; `extra` — дополнительные файлы, `query` — run с проверкой exit 0. */
function springProject(t, extra) {
  const p = project(t);
  for (const [rel, data] of Object.entries(FILES)) p.write(rel, data);
  for (const [rel, data] of Object.entries(extra || {})) p.write(rel, data);
  const query = (...args) => {
    const r = p.run(...args);
    if (r.error || r.status !== 0) throw new Error('jv.js упал: ' + (r.stdout || '') + (r.stderr || ''));
    return r.stdout;
  };
  return { ...p, query };
}

module.exports = { springProject, FILES, GOLDEN_OPS, GOLDEN_HEADER };
