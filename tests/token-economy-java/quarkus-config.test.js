'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { quarkusProject } = require('./quarkus-fixture');

// дополнения к фикстуре: использования вне её состава, YAML-профиль и .env
const EXTRA = {
  'src/main/java/org/acme/FieldConfig.java': [
    'package org.acme;', '',
    'import jakarta.inject.Singleton;',
    'import org.eclipse.microprofile.config.inject.ConfigProperty;',
    '',
    '@Singleton',
    'public class FieldConfig {',
    '    @ConfigProperty(name = "app.field.value")',
    '    String value;',
    '}',
    ''
  ].join('\n'),
  'src/main/java/org/acme/CtorConfig.java': [
    'package org.acme;', '',
    'import jakarta.inject.Singleton;',
    'import org.eclipse.microprofile.config.inject.ConfigProperty;',
    '',
    '@Singleton',
    'public class CtorConfig {',
    '    CtorConfig(@ConfigProperty(name = "app.ctor.value") String value) {',
    '    }',
    '}',
    ''
  ].join('\n'),
  'src/main/java/org/acme/RuntimeConfig.java': [
    'package org.acme;', '',
    'import jakarta.enterprise.context.ApplicationScoped;',
    'import org.eclipse.microprofile.config.ConfigProvider;',
    '',
    '@ApplicationScoped',
    'public class RuntimeConfig {',
    '    public String value() {',
    '        return ConfigProvider.getConfig().getValue("app.runtime.value", String.class);',
    '    }',
    '',
    '    public String optional() {',
    '        return ConfigProvider.getConfig().getOptionalValue("app.runtime.opt", String.class);',
    '    }',
    '}',
    ''
  ].join('\n'),
  'src/main/java/org/acme/FlagBean.java': [
    'package org.acme;', '',
    'import io.quarkus.arc.properties.IfBuildProperty;',
    'import jakarta.enterprise.context.ApplicationScoped;',
    '',
    '@IfBuildProperty(name = "app.flag.enabled", stringValue = "true")',
    '@ApplicationScoped',
    'public class FlagBean {',
    '}',
    ''
  ].join('\n'),
  'src/main/java/org/acme/NoKeyClient.java': [
    'package org.acme;', '',
    'import org.eclipse.microprofile.rest.client.inject.RegisterRestClient;',
    '',
    '@RegisterRestClient',
    'public interface NoKeyClient {',
    '}',
    ''
  ].join('\n'),
  'src/main/resources/application.yaml': [
    'quarkus:',
    '  application:',
    '    name: yaml-fixture',
    '"%dev":',
    '  quarkus.http.port: 9090',
    ''
  ].join('\n'),
  '.env': [
    'DB_PASSWORD=dotenv-secret-value',
    'APP_TOKEN=dotenv-token-value',
    'PLAIN_SETTING=visible-value',
    ''
  ].join('\n')
};

test('quarkus: config — @ConfigProperty на record-компоненте (фикстура)', (t) => {
  const p = quarkusProject(t, EXTRA);
  const out = p.query('op=config', 'query=app.mail.password');
  assert.match(out, /app\.mail\.password = \*\*\*/); // значение секретного ключа замаскировано
  assert.match(out, /@ConfigProperty app\.mail\.password  MailConfig#password  src\/main\/java\/org\/acme\/MailConfig\.java:8/);
});

test('quarkus: config — @ConfigProperty на поле', (t) => {
  const p = quarkusProject(t, EXTRA);
  const out = p.query('op=config', 'query=app.field.value');
  assert.match(out, /@ConfigProperty app\.field\.value  FieldConfig#value  src\/main\/java\/org\/acme\/FieldConfig\.java:8/);
});

test('quarkus: config — @ConfigProperty на параметре конструктора', (t) => {
  const p = quarkusProject(t, EXTRA);
  const out = p.query('op=config', 'query=app.ctor.value');
  assert.match(out, /@ConfigProperty app\.ctor\.value  CtorConfig  src\/main\/java\/org\/acme\/CtorConfig\.java:8/);
});

test('quarkus: config — @ConfigMapping: тип, kebab, @WithName, @WithDefault, группа', (t) => {
  const p = quarkusProject(t, EXTRA);
  const type = p.query('op=config', 'query=app');
  assert.match(type, /@ConfigMapping app  AppConfig  src\/main\/java\/org\/acme\/AppConfig\.java:7/);
  const kebab = p.query('op=config', 'query=app.page-size');
  assert.match(kebab, /@ConfigMapping app\.page-size  AppConfig#pageSize  src\/main\/java\/org\/acme\/AppConfig\.java:9/);
  const named = p.query('op=config', 'query=app.mail-from');
  assert.match(named, /@ConfigMapping app\.mail-from  AppConfig#mailFrom  src\/main\/java\/org\/acme\/AppConfig\.java:11/);
  const group = p.query('op=config', 'query=app.mail');
  assert.match(group, /@ConfigMapping app\.mail  \(группа\)  AppConfig#mail  src\/main\/java\/org\/acme\/AppConfig\.java:13/);
  assert.doesNotMatch(group, /WithDefault/); // @WithDefault в выводе не показывается
});

test('quarkus: config — ConfigProvider.getConfig().getValue/getOptionalValue', (t) => {
  const p = quarkusProject(t, EXTRA);
  const out = p.query('op=config', 'query=app.runtime');
  assert.match(out, /getValue app\.runtime\.value  RuntimeConfig#value  src\/main\/java\/org\/acme\/RuntimeConfig\.java:9/);
  assert.match(out, /getOptionalValue app\.runtime\.opt  RuntimeConfig#optional  src\/main\/java\/org\/acme\/RuntimeConfig\.java:13/);
});

test('quarkus: config — @IfBuildProperty', (t) => {
  const p = quarkusProject(t, EXTRA);
  const out = p.query('op=config', 'query=app.flag');
  assert.match(out, /@IfBuildProperty app\.flag\.enabled  FlagBean  src\/main\/java\/org\/acme\/FlagBean\.java:6/);
});

test('quarkus: config — @RegisterRestClient: configKey и FQCN по умолчанию', (t) => {
  const p = quarkusProject(t, EXTRA);
  const out = p.query('op=config', 'query=quarkus.rest-client');
  assert.match(out, /@RegisterRestClient quarkus\.rest-client\.remote-api\.url  RemoteClient  src\/main\/java\/org\/acme\/RemoteClient\.java:7/);
  assert.match(out, /@RegisterRestClient quarkus\.rest-client\."org\.acme\.NoKeyClient"\.url  NoKeyClient  src\/main\/java\/org\/acme\/NoKeyClient\.java:5/);
});

test('quarkus: config — профиль в YAML-блоке "%dev":', (t) => {
  const p = quarkusProject(t, EXTRA);
  const out = p.query('op=config', 'query=quarkus.http.port');
  assert.match(out, /quarkus\.http\.port = 8081  \[dev\]  src\/main\/resources\/application\.properties:5/);
  assert.match(out, /quarkus\.http\.port = 0  \[test\]  src\/main\/resources\/application\.properties:6/);
  assert.match(out, /quarkus\.http\.port = 9090  \[dev\]  src\/main\/resources\/application\.yaml:5/);
});

test('quarkus: config — значения секретных ключей .env маскируются в search', (t) => {
  const p = quarkusProject(t, EXTRA);
  const hidden = p.query('op=search', 'query=dotenv-secret-value', 'ext=.env');
  assert.match(hidden, /DB_PASSWORD=\*\*\*/);
  assert.ok(!hidden.includes('dotenv-secret-value'), 'значение секретного ключа .env не должно попадать в вывод');
  const plain = p.query('op=search', 'query=PLAIN_SETTING', 'ext=.env');
  assert.match(plain, /PLAIN_SETTING=visible-value/);
});
