'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { quarkusProject } = require('./quarkus-fixture');
const Q = require('../../skills/token-economy-java/scripts/lib/quarkus');
const { parseJava } = require('../../skills/token-economy-java/scripts/lib/java');

// расширенный репозиторий Panache: find/list/count/update (перекрывает версию фикстуры через p.write)
const PET_REPO = [
  'package org.acme;', '',
  'import io.quarkus.hibernate.orm.panache.PanacheRepository;',
  'import jakarta.enterprise.context.ApplicationScoped;',
  'import jakarta.transaction.Transactional;',
  '',
  '@ApplicationScoped',
  'public class PetRepository implements PanacheRepository<Pet> {',
  '    public Pet findByName(String name) { return find("name = ?1", name).firstResult(); }',
  '',
  '    public java.util.List<Pet> alive() { return list("status", PetStatus.ALIVE); }',
  '',
  '    public long countAll() { return count(); }',
  '',
  '    @Transactional',
  '    public int markAll(String status) { return update("status = ?1", status); }',
  '',
  '    @Transactional',
  '    public void add(Pet pet) { persist(pet); }',
  '}',
  ''
].join('\n');

// активная запись в другом файле: Pet.find(...).list()
const PET_SERVICE = [
  'package org.acme;', '',
  'public class PetService {',
  '    public java.util.List<Pet> alive() { return Pet.find("status = ?1", "alive").list(); }',
  '}',
  ''
].join('\n');

const MONGO_DOC = [
  'package org.acme;', '',
  'import io.quarkus.mongodb.panache.MongoEntity;',
  'import io.quarkus.mongodb.panache.PanacheMongoEntity;',
  '',
  '@MongoEntity(collection = "pets")',
  'public class PetDoc extends PanacheMongoEntity {',
  '    public String name;',
  '    public String status;',
  '}',
  ''
].join('\n');

const MONGO_REPO = [
  'package org.acme;', '',
  'import io.quarkus.mongodb.panache.PanacheMongoRepository;',
  'import jakarta.enterprise.context.ApplicationScoped;',
  '',
  '@ApplicationScoped',
  'public class PetDocRepository implements PanacheMongoRepository<PetDoc> {',
  '    public PetDoc byName(String name) { return find("name", name).firstResult(); }',
  '}',
  ''
].join('\n');

function withEntities(t) {
  const p = quarkusProject(t);
  p.write('src/main/java/org/acme/PetRepository.java', PET_REPO);
  p.write('src/main/java/org/acme/PetService.java', PET_SERVICE);
  p.write('src/main/java/org/acme/PetDoc.java', MONGO_DOC);
  p.write('src/main/java/org/acme/PetDocRepository.java', MONGO_REPO);
  return p;
}

test('quarkus: entityDetails — репозиторий, запросы и активная запись (юнит)', () => {
  const node = (p, src) => { const r = parseJava(src); return { p, decls: r.decls, pq: r.pq || [] }; };
  const petSrc = 'package org.acme;\nimport io.quarkus.hibernate.orm.panache.PanacheEntity;\n@Entity\npublic class Pet extends PanacheEntity { public String name; }\n';
  const nodes = [
    node('src/main/java/org/acme/Pet.java', petSrc),
    node('src/main/java/org/acme/PetRepository.java', PET_REPO),
    node('src/main/java/org/acme/PetService.java', PET_SERVICE)
  ];
  const det = Q.entityDetails({ nodes }, { d: nodes[0].decls[0], n: nodes[0] });
  assert.equal(det.repos.length, 1);
  assert.equal(det.repos[0].d.n, 'PetRepository');
  const q = det.repos[0].queries;
  assert.ok(q instanceof Map, 'queries — Map');
  const vals = [...q.values()];
  assert.ok(vals.includes('find("name = ?1")'), 'find: ' + JSON.stringify(vals));
  assert.ok(vals.includes('list("status")'), 'list: ' + JSON.stringify(vals));
  assert.ok(vals.includes('update("status = ?1")'), 'update: ' + JSON.stringify(vals));
  assert.equal(vals.length, 3, 'count() без строкового аргумента запроса не даёт');
  assert.deepEqual(det.notes, ['id Long  [PK]  (от PanacheEntity — библиотечный класс)']);
  const call = det.calls.find((c) => c.includes('PetService#alive'));
  assert.ok(call && /^Pet\.find\("status = \?1"\)\s+→ PetService#alive\s+src\/main\/java\/org\/acme\/PetService\.java:\d+$/.test(call), JSON.stringify(det.calls));
});

test('quarkus: entities query=Pet — JPA-сущность, поля, репозиторий и запросы Panache', (t) => {
  const p = withEntities(t);
  const out = p.query('op=entities', 'query=Pet');
  assert.match(out, /Pet\s+entity\s+таблица pets\s+src\/main\/java\/org\/acme\/Pet\.java:\d+-\d+/);
  assert.match(out, /^\s+name String$/m);
  assert.match(out, /^\s+id Long\s+\[PK\]\s+\(от PanacheEntity — библиотечный класс\)$/m);
  assert.match(out, /репозиторий: PetRepository \(PanacheRepository<Pet>\)\s+src\/main\/java\/org\/acme\/PetRepository\.java:\d+/);
  assert.match(out, /Panache: find\("name = \?1"\)/);
  assert.match(out, /Panache: list\("status"\)/);
  assert.match(out, /Panache: update\("status = \?1"\)/);
  assert.match(out, /Pet\.find\("status = \?1"\)\s+→ PetService#alive\s+src\/main\/java\/org\/acme\/PetService\.java:\d+/);
});

test('quarkus: entities query=PetDoc — Mongo @MongoEntity и PanacheMongoRepository', (t) => {
  const p = withEntities(t);
  const out = p.query('op=entities', 'query=PetDoc');
  assert.match(out, /PetDoc\s+mongo\s+коллекция pets\s+src\/main\/java\/org\/acme\/PetDoc\.java:\d+-\d+/);
  assert.match(out, /репозиторий: PetDocRepository \(PanacheMongoRepository<PetDoc>\)/);
  assert.match(out, /Panache: find\("name"\)/);
});

test('quarkus: table name=pets — коллекция MongoDB', (t) => {
  const p = withEntities(t);
  const out = p.query('op=table', 'name=pets');
  assert.match(out, /pets\s+\(MongoDB: PetDoc, коллекция pets, src\/main\/java\/org\/acme\/PetDoc\.java:\d+-\d+\)/);
  assert.match(out, /^\s+name String$/m);
});
