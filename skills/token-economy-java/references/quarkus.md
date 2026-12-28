# token-economy-java: профиль Quarkus

Читай этот файл, только если `op=info` показал строку `Quarkus: …` или в проекте есть `jakarta.ws.rs.*`, CDI- или `org.eclipse.microprofile.*`-импорты. Общие правила — в `SKILL.md`; устройство индекса и общие ограничения — в `references/spring.md`.

## Что показывает `info`

- `Quarkus: <версия>`; при major < 3 — предупреждение (`javax.*`, Java 11+). Актуальные ветки: 4.x (Java 21+), 3.x (Java 17+), 2.x — legacy.
- `REST: quarkus-rest (реактивный)` или `quarkus-resteasy (classic)` — по расширениям `quarkus-rest*` / `quarkus-resteasy*`.
- `расширения Quarkus: …` — артефакты `io.quarkus:quarkus-*` из сборки (без плагинов, BOM, `-deployment` и тестовых библиотек).
- `данные: БД (db-kind): …; миграции: flyway|liquibase` — по `quarkus.datasource*.db-kind` и расширениям.
- `quarkus.profile=…` — активный профиль, если задан.
- В репозитории, где рядом есть Boot- и Quarkus-модули: `Spring Boot: … + Quarkus: …`; профильные операции показывают оба мира.

## Вопрос → операция

| Вопрос | Операция |
|---|---|
| Какие HTTP-эндпоинты, кто обслуживает URL | `endpoints` — ресурсы `@Path` + `@GET|@POST|…` (Jakarta REST), параметры `@Rest*` (quarkus-rest), клиенты `@RegisterRestClient` (`[client]`), WebSocket (`[ws]`), sub-resource (`[locator]`), ограничения `@RolesAllowed` |
| Какие бины, что куда внедряется, что создаёт `@Produces` | `beans` — классы с CDI-скоупом, стереотипы, продюсеры (в т.ч. авто-продюсеры со скоупом на методе), классы-наблюдатели без скоупа (`@Dependent`) |
| Где задано и где используется свойство | `config` — профиль в ключе `%dev.`, файл `application-<profile>.properties`, использования `@ConfigProperty`, `@ConfigMapping`, `getConfig().getValue` |
| Поля сущности, таблица/коллекция, репозиторий и запросы | `entities` — JPA (в т.ч. Panache: `PanacheRepository<T>`, `PanacheEntity`), MongoDB (`@MongoEntity(collection=…)`); `table` |
| Кто слушает событие, топик или очередь, что по расписанию | `listeners` — `@Observes`/`@ObservesAsync`, `Event.fire`, `@Incoming`/`@Outgoing` (канал→топик по конфигурации), `Emitter.send`, `@Scheduled` |

## Правила Quarkus

1. **Конфигурация.** Основа — `application.properties` (YAML — с расширением `quarkus-config-yaml`); профиль — префикс ключа `%dev.` (список: `%prod,dev.`), YAML-блок `"%dev":`, файл `application-<profile>.properties`. `build-time`-свойства требуют пересборки — не обсуждай их изменение в рантайме. `META-INF/microprofile-config.properties` — тоже источник. `.env` и `config/application.properties` в `config` не выводятся (обычно вне git), но `.env` в `search` маскируется.
2. **DI — CDI (ArC).** Бин — класс со скоупом (`@ApplicationScoped`, `@Singleton`, `@RequestScoped`); `@Inject` на единственном конструкторе можно опустить; класс без bean-defining-аннотации бином не является (в отличие от Spring), а неиспользуемые бины удаляются при сборке — статический список приблизителен. Spring-аннотации (`@Component`, `@Service`, `@Autowired`, `@Value`, `@ConfigurationProperties`) работают только с расширениями `quarkus-spring-*`; `@Profile` в Quarkus нет — `@IfBuildProfile`/`@IfBuildProperty`.
3. **REST.** `quarkus-rest` (реактивный, бывший resteasy-reactive) и `quarkus-resteasy` (classic) — обе на Jakarta REST; свои параметры quarkus-rest — `@RestPath/@RestQuery/@RestHeader/@RestCookie/@RestForm/@RestMatrix`. Spring-разметка (`@RestController`, `@GetMapping`, `@PathVariable`, `@RequestBody`) — только через `quarkus-spring-web`; её разбирает общий с Spring код скилла.
4. **Panache.** Репозиторий — `class X implements PanacheRepository<T>` (или `PanacheRepositoryBase<T, ID>`), активная запись — `class T extends PanacheEntity/PanacheEntityBase`; запросы — строковые аргументы `find/list/stream/count/update/delete` (фрагменты HQL, не полный JPQL). MongoDB — `@MongoEntity`, `PanacheMongoRepository`.
5. **Сообщения.** `@Incoming("канал")`/`@Outgoing("канал")`, `@Channel("…") Emitter<T>`; топик и коннектор — только из конфигурации (`mp.messaging.incoming.<канал>.topic|connector`). Аналогов `@KafkaListener`/`@RabbitListener` в Quarkus нет.
6. **Тесты.** `@QuarkusTest` (src/test), `@QuarkusIntegrationTest` (артефакт, `*IT`, Failsafe / Gradle `src/integrationTest/java`), `@QuarkusUnitTest` (расширения). Не запускай тесты и сборку — проверки выполняет пользователь.
7. **Сигнатуры библиотек** — через `sig`, например `sig name=io.quarkus.hibernate.orm.panache.PanacheRepository#find` (нужны jar в локальных репозиториях; jar без декомпиляции).

## Ограничения скрипта в Quarkus-проектах

- gRPC (`@GrpcService`), GraphQL, Qute-шаблоны, Vert.x `@Route`, `@WebHook` не выводятся.
- JBang-скрипты (`//DEPS io.quarkus:…`) не детектируются по сборке — ищи через `search`.
- `@ConfigMapping` разворачивается на один уровень; `@ConfigRoot`/`@ConfigItem` расширений не моделируются.
- Значения из переменных окружения, системных свойств, `.env`, `config/application.properties`, CLI не вычисляются и не выводятся.
- Маскировка: ключи с `token/secret/password/…` в имени скрываются всегда — включая заведомо не секретные (`quarkus.oidc.token.issuer`); прочитать такое значение можно `op=read`.
- Sub-resource locators — только пометка `[locator]`; вложенные ресурсы не раскрываются.
- Каналы без конфигурации показываются с пометкой «topic по умолчанию = имя канала».
- Короткие имена аннотаций подтверждаются импортами файла; класс без импортов опознаётся по имени (редкие коллизии возможны).
- Эвристики по форме вызова печатаются только с доказательством фреймворка в файле: публикация `Event.fire` — при импорте CDI `Event` или поле-получателе типа `Event<…>`; обращения `Тип.find("…")` — только для сущностей active record (`extends PanacheEntity…`); `getConfig().getValue` — при импорте `org.eclipse.microprofile.config`. Поэтому в проектах без Quarkus (Spring Boot, чистая Java) такие вызовы вывод не меняют.
