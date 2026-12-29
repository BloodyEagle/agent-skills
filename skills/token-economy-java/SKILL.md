---
name: token-economy-java
version: 1.4.1
description: 'Экономный анализ проектов на Java 17+, Spring Boot 3+ и Quarkus 3+ скриптом jv.js — без чтения файлов целиком. Звать для поиска определений, статического графа связей (наследование, эвристики внедрения зависимостей), файловых метрик, git-хотспотов, оглавлений классов, реализаций интерфейса, HTTP-эндпоинтов, Spring- и CDI-бинов и конфигурации с маскированием секретов, JPA-полей и репозиториев (включая Panache), каталога таблиц и миграций, слушателей событий и очередей, сигнатур классов библиотек из jar без декомпиляции. Правила стека — references/java.md; профиль Quarkus — references/quarkus.md.'
---

# Skill: token-economy-java

## Режим планирования

В режиме планирования разрешены аналитические команды скилла и построение/обновление графа, включая создание и обновление штатных служебных файлов (кэши, индексы и данные графа). Это артефакты анализа, а не правки исходников проекта; запись этих файлов сама по себе не запрещает запуск команды.

Разрешение ограничено служебными артефактами анализа: оно не включает редактирование исходников или пользовательской конфигурации, генерацию сущностей, установку, компиляцию и тесты. Соблюдай ограничения путей и кэша. Если сам харнесс блокирует инструмент, не обходи блокировку: сообщи о ней пользователю; текст скилла не отменяет системные ограничения.

Правила стека — `references/java.md` в этом же каталоге скилла: прочитай перед первой командой сессии. Путь относительный от каталога скилла, а не от корня агента.

## Декларация инструментов (Kilo Code Agent Tool Schema)
```json
{
  "name": "token-economy-java",
  "description": "Запускает скрипт jv.js для минимизации контекста ИИ в Java / Spring Boot проектах.",
  "parameters": {
    "type": "object",
    "properties": {
      "op": {
        "type": "string",
        "description": "info | search | symbol | deps | rdeps | path | node | stats | metrics | outline | impls | beans | endpoints | config | entities | table | listeners | sig | read | patch | create | build | hotspots | selftest"
      },
      "payload": {
        "type": "object",
        "description": "JSON-объект с параметрами операции; при вызове передаётся argv-аргументами ключ=значение (универсально) или @файлом с JSON."
      }
    },
    "required": [
      "op"
    ]
  }
}
```

## Правила (строго)

1. Один раз за разговор, прежде чем читать или править файлы, вызови `info`: версии Spring Boot и Quarkus и Java, модули, главный класс, профили, кодировка файлов.

**CodeGraph рядом.** `info` сохраняет поля `integrations.codegraph` (`available`, `cli_version`, `index`, `db_path`, `reason`) и добавляет полный абсолютный `executable`, `source` (`path` или `home`), `hint` (строка или `null`). CLI ищется сначала в `PATH`; только при отсутствии кандидата — в домашнем `.local/bin` (`os.homedir()` в JavaScript, `os.path.expanduser('~')` в Python). Имена: `codegraph.cmd`, `codegraph.bat`, `codegraph.exe` на Windows; `codegraph` на POSIX. Неработающий кандидат в `PATH` не маскируется; выбранные `executable`/`source` сохраняются при ошибке проверки версии. Детект запускает лишь `version` с таймаутом 2 с: без `index`/`init`, чтения содержимого базы и кэша детекта. Нет CLI — `reason=not_installed`; нет индекса — `reason=no_index`: прежний путь, не структурный `explore`.

`hint` заполняется только после успешной домашней проверки. Если он не `null`, обязательно покажи его на языке разговора, при необходимости переведи. Подсказка объясняет необязательное ручное добавление домашнего `.local/bin` в `PATH` и полный перезапуск приложения для новых терминалов. Не меняй автоматически `PATH` процесса/пользователя, профили оболочки или реестр. Домашний CLI работает сразу только при `available=true` и `index=true`, даже если команда `codegraph` без пути отсутствует в `PATH`.

Если в проекте есть `.codegraph/` и CLI CodeGraph доступен (`op=info` показывает `available=true` и `index=true` в `integrations.codegraph`), структурный вопрос — сначала `"<absolute-path-from-integrations.codegraph.executable>" explore "<question>"`: обязательно подставь возвращённый абсолютный `executable`, а не вызывай `codegraph` без пути. Примеры структурных вопросов: как работает X, кто вызывает Y, что заденет правка Z, обзор незнакомой подсистемы — один вызов вместо серии `search` и чтений. Свои операции остаются на то, чего у CodeGraph нет: `sig` (сигнатуры классов библиотек из jar без декомпиляции), `outline`, точный поиск текста (`search`: конфигурация и ресурсы), точные диапазоны (`op=read`), паспорт проекта (`op=info`), правки и создание файлов (`patch`/`create`), а также профильные Spring-операции (`endpoints`, `beans`, `config`, `entities`, `table`, `listeners`, `impls`). Точные строки для правки или цитирования — не из вывода explore: он для понимания, координаты берутся `graph op=read` или штатным чтением файла. Пусто или ошибка — уйти в прежний путь один раз: не повторять вызов с другой формулировкой и не объяснять пользователю, что «граф не нашёл». `codegraph index`/`init` без явной просьбы не запускать: это перестройка индекса на минуты и запись в проект. Нет `integrations.codegraph.available` в ответе `info` — правило не действует, работаем как раньше.

2. Файл короче 300 строк читай напрямую. Файл от 300 строк — сначала `outline`, затем точечное чтение диапазона (Read(offset, limit)); диапазоны строк есть в выводе `outline` и `symbol`.
3. Где определён класс, интерфейс, метод, поле или таблица БД — `symbol`. Где встречается текст — `search` (для yml, properties, sql, xml передавай `ext`).
4. Перед правкой общего класса (интерфейс сервиса, сущность, DTO, конфигурация) вызови `rdeps`: он покажет статические использования, эвристические связи внедрения (`inject`) и тесты в пределах индекса. Реализации и наследники — `impls`; роль `service`/`repository` не доказывает активацию бина.
5. Вопросы по Spring и Quarkus решай профильными операциями, а не чтением файлов (профиль Quarkus — `references/quarkus.md`):
   - какие есть HTTP-эндпоинты, какой метод обслуживает URL — `endpoints`;
   - какие бины есть, что внедряется куда, что создаёт `@Bean` — `beans`;
   - где задано и где используется свойство — `config` (значения паролей, токенов и ключей скрыты; не читай `application*.yml` ради них и не выводи секреты в ответе);
   - поля сущности, таблица, репозиторий и его запросы — `entities`; колонки и миграции таблицы — `table`;
   - кто слушает событие, топик или очередь, что выполняется по расписанию — `listeners`.

В Quarkus-проекте `endpoints` показывает JAX-RS-ресурсы и `@RegisterRestClient`-клиенты, `beans` — CDI-бины, продюсеры и классы-наблюдатели, `config` понимает профиль в ключе `%dev.`, `entities` привязывает Panache-репозитории, `listeners` — наблюдателей событий и каналы Reactive Messaging.

6. Сигнатуры классов и методов библиотек (Spring, Jackson, Hibernate…) узнавай через `sig` по полному имени класса. Не угадывай API, не открывай jar и не декомпилируй.
7. Lombok-код (геттеры, сеттеры, конструкторы, билдеры) в исходниках отсутствует: не ищи такие методы через `symbol`, смотри аннотации класса в `outline`.
8. Правки штатным инструментом разрешены только в файлах UTF-8. Если `info` показал файлы не в UTF-8, читай их операцией `read`, правь `patch`, создавай `create`.
9. Если `info` предупредил про `javax.*` при Spring Boot 3, новые файлы пиши с `jakarta.*`.
10. Индекс строится и обновляется сам при каждом вызове — это анализ, не запуск проекта. Папку `.jv-cache` не читай.
11. Не запускай `mvn`, `gradle`, тесты и приложение — проверки выполняет пользователь.
12. Пути `read`/`patch`/`create`, исходники индекса и путь кэша ограничены корнем проекта (`root`, по умолчанию cwd): проверяются реальные пути и существующие предки. Внешние и неразрешимые symlink/junction отклоняются; внутренние ссылки и имя `..foo.java` разрешены. `sig` отдельно читает библиотеки из документированных внешних Maven/Gradle/JV_JARS-каталогов.

## Инструменты

| Задача | Операция → скрипт |
|---|---|
| Файловая связанность и область воздействия | metrics → jv.js |

### Обзор и поиск

info — сборка (Maven или Gradle, модули), версии Spring Boot и Java, главный класс, зависимости (стартеры и ключевые библиотеки), конфигурационные файлы и профили, состав проекта по ролям (controller, service, repository, entity…), кодировки, предупреждения (javax при Boot 3, файлы не в UTF-8).

search — поиск подстроки или регулярки (`regex=true`), по умолчанию с учётом регистра; `i=true` или `ignoreCase=true` отключает учёт регистра. `query` обязателен, `ext=.java`, `limit=30`; `path` — точный относительный путь или префикс каталога от `root`. Результат сгруппирован по файлам; итог считает все совпавшие строки, лимит ограничивает только вывод. В `application*.yml|yaml|properties` и `bootstrap*` значения чувствительных ключей маскируются как в `config`, в том числе во вложенных структурах и продолжениях строк. Совпадения и их номера считаются по исходнику; маскирование применяется до сокращения сниппета. Остальные файлы выводятся без маскирования: `search` не является универсальным сканером секретов. Не передавай секретное значение как `query`: сообщение об отсутствии совпадений повторяет запрос.

outline — оглавление: класс с аннотациями, поля, методы с сигнатурами и аннотациями (в том числе `@GetMapping("/{id}")`, `@Transactional`), диапазоны строк, список эвристических зависимостей (`inject`). `inherit=true` добавляет не-private методы по первой цепочке `extends` главного типа: до пяти предков, до 40 методов каждого; интерфейсы из `implements` не разворачиваются. `fields=false` скрывает поля. `file` (или `target`) принимает путь, имя класса (`UserController`) или полное имя.

read — чтение точного пути `file` внутри `root` с номерами строк и учётом кодировки: `offset=1` (1-based), `limit=200` по умолчанию. Ограничение размера индексируемых файлов не является ограничением прямого `read`; большие файлы читай диапазонами.

### Навигация

symbol — где определено: класс, интерфейс, enum, record (по простому или полному имени), `Класс#метод`, `Класс#поле` (например, `ApiPaths#USERS` или `demo.ApiPaths#USERS`), неквалифицированный член, имя таблицы БД. Явный `#` разделяет владельца и член независимо от регистра; имена членов (методов и полей) сравниваются с учётом регистра. Точечная форма `Класс.метод` поддерживается для lowercase-члена, но найденное полное имя типа имеет приоритет; для uppercase-поля используй `#`. Вывод: `имя  вид  файл:начало-конец`.

deps / rdeps / path / node / stats / metrics — граф связей между файлами. Типы связей в выводе:

| Тип | Что значит |
|---|---|
| extends/implements | наследование, реализация интерфейса, `permits` (sealed-иерархия) |
| inject | эвристика по типам: единственный конструктор без проверки, что класс — бин; `@Autowired`/`@Inject` на конструкторах и методах, `@Autowired`/`@Inject`/`@Resource` на полях, параметры `@Bean`, Lombok (`@RequiredArgsConstructor`, `@AllArgsConstructor`), компоненты record-бинов |
| uses | любое другое использование типа: поле, вызов, аннотация, generic, статический импорт |

Граф файловый и содержит только типы проекта. `deps`/`rdeps` требуют `file`, `depth=1` (диапазон 1–5), выводят до 60 файлов; `path` требует `from`/`to` и ищет направленную кратчайшую цепочку. `node` требует `file` и показывает до 40 прямых соседей в каждом направлении; `stats` — счётчики и 10 наиболее востребованных файлов. Пустой результат не доказывает отсутствия runtime-связи.

impls — наследники и реализации в индексируемых файлах (с глубиной `depth=3`, диапазон 1–6), до 60 результатов с ролью (service, repository…) и пометкой abstract. Принимает `name` или `file`; наличие роли не подтверждает попадание в Spring-контекст.

hotspots — «где болит» по git-истории, только чтение истории, индекс Java не строится (`.jv-cache` не трогается). По каждому файлу, менявшемуся за период: `коммитов`, `churn` (сумма добавленных и удалённых строк; бинарники — коммит считается, churn нет), `авторов`, `багфиксов` (subject по `/\b(fix|fixes|bug|hotfix|hotfixes|исправ|баг)\b/i`; `\b` в JS — ASCII-граница, кириллические ветки на практике не срабатывают) и `churn/стр` (только файлы от 50 текущих строк; размер — текущее число строк файла, чтение с потолком 5 МБ). Процентили `p50/p90/p97` считаются внутри репозитория: метка `pNN` — «значение достигло NN-процентильной границы по этой метке»; в таблице top у файла печатается старшая из его меток, в `file=` — метка каждой метрики. Аргументы: `top` (по умолчанию 15), `file=ПУТЬ` (один файл: персональные метки и дата последнего касания), `since` (`<N>d` или `YYYY-MM-DD`, по умолчанию 180d), `max_commits` (потолок прохода, по умолчанию 2000, упор отмечается «история могла быть обрезана»). Сбор — один проход `git log --no-merges --no-renames`: переименования не отслеживаются (rename приходит как удаление + добавление), merge-коммиты не считаются. shallow-клон помечается «история неполная»; пустая история — «коммитов за период нет» (exit 0); каталог без git — «Ошибка: не git-репозиторий» (exit 1). Кэш — `.git-signals.json` в корне проекта; HEAD читается файлами `.git`, поэтому валидный кэш отдаётся даже без git в PATH.

### Метрики файлового графа

`metrics` принимает `file=<путь>` **либо** `top=<N>`; вместе запрещены. `top` — положительное safe integer (≤ 9007199254740991), default 15; без обоих аргументов — top-15. `depth` — строго целое 1..5, default 2 **только для metrics**; default `deps`/`rdeps` остаётся 1.

- `fan_in` / `fan_out` — уникальные проектные файлы по входящим/исходящим рёбрам; разные типы одной пары считаются одной связью.
- `dependents(depth)` — уникально достижимые обратным BFS файлы не дальше `depth`; `impact` — все обратнодостижимые файлы **без ограничения глубины**. Корень исключён из обоих счётчиков.
- `pagerank` — 20 итераций с damping 0.85 и равномерным распределением dangling mass. `percentile` — midrank `(less + halfEqual) / N * 100`, округлённый в тексте до `pN`; вычисляется на всём графе.
- Top: `fan_in` desc, затем `pagerank` desc, затем стабильный путь asc.

Учитываются все существующие виды рёбер индекса (`extends/implements`, `inject`, `uses`) и прежние фильтры исходников, включая проектные тесты; внешние типы не добавляются. Это статический **файловый** граф, не символьный или полный runtime call graph, не проверка Spring-контекста и не гарантия риска правки.

Вывод — общий текст: `src/Foo.java  fan-in 12 (p95)  fan-out 4  dependents(2) 27  impact 41  pagerank 0.0132 (p95)`. Неизвестный файл — `Ошибка`, exit1, подсказка `op=stats`; пустой граф — `Граф пуст: <root>/.jv-cache/index.json`; цикл — `циклов: N` без подсказки `op=cycles` (такой операции нет). На прогретом индексе metrics не меняет граф и parse-кэш; холодный вызов законно строит их.

### Spring и Quarkus

Spring-специфика ниже; Quarkus-эквиваленты (JAX-RS, CDI, `@ConfigProperty`/`@ConfigMapping`, профили `%dev.`, `Event.fire`, `@Incoming`/`@Outgoing`, Panache) разбираются теми же операциями — см. `references/quarkus.md`.

beans — стереотипные классы (`@Service`, `@Component`, `@Repository`, `@Controller`, `@Configuration`, `@ConfigurationProperties`, `@FeignClient`…), репозитории Spring Data и `@Bean`-методы с типом результата, условиями (`@Profile`, `@Primary`, `@ConditionalOn…`) и внедряемыми зависимостями. Фильтр — `query`.

endpoints — HTTP-эндпоинты: метод, полный путь (путь класса + путь метода, константы вида `ApiPaths.USERS` разворачиваются), контроллер и метод с параметрами (`@PathVariable`, `@RequestBody`…), ограничения (`@PreAuthorize`, `@PostAuthorize`, `@Secured`, `@RolesAllowed`). Включает декларативные клиенты (`@HttpExchange`, `@FeignClient`) с пометкой `[client]`. Фильтр — `query` (часть пути, метода HTTP или имени).

config — ключи из `application*.yml|yaml|properties` и `bootstrap*` по всем профилям: значение, профиль, файл и строка. Секреты (password, passwd, pwd, secret, token, credential, private-key, api-key, access-key, client-secret, salt) показываются как `***`, чистые ссылки `${ENV}` без значения по умолчанию — как есть. `${ENV:секрет}` скрывается; inline-контейнер с чувствительным ключом маскируется целиком. Для каждого ключа показано, где он используется: `@Value`, `@ConfigurationProperties(prefix)`, `@ConditionalOnProperty`, `getProperty`/`getRequiredProperty`. Поиск не зависит от регистра и вида записи (`page-size`, `pageSize`, `page_size` совпадают). Без `query` — сводка по файлам, профилям и префиксам.

entities — JPA-сущности (`@Entity`, `@Embeddable`, `@MappedSuperclass`): таблица (явная или эвристическая snake_case), поля с типами и пометками (PK, generated, колонка, unique, связи с `mappedBy` и `join`), поля до четырёх проектных предков `@Entity`/`@MappedSuperclass`, репозиторий с методами и `@Query`. Это field-based разбор, не JPA metamodel: аннотации на геттерах и физическая naming strategy не вычисляются.

table — таблица БД по `name` (или `query`): JPA-сущность, `CREATE TABLE` из отобранных SQL-файлов с колонками и ключами, отдельные выдержки `ALTER TABLE`, упоминания `tableName` в Liquibase. Порядок миграций и итоговая схема после ALTER не вычисляются; область SQL и лимиты вывода — в `references/spring.md`.

listeners — слушатели `@EventListener`, `@TransactionalEventListener`, `@KafkaListener` (топики, группа), `@RabbitListener`, `@JmsListener`, `@SqsListener`, `@StreamListener`, `@Scheduled`, а также публикации `publishEvent(new X())` и отправка сообщений через шаблоны kafka/rabbit/jms/sqs/sns/amqp (`send`, `convertAndSend`, …) и `streamBridge`. Фильтр — `query` (имя события, топика, класса).

### Библиотеки

sig — сигнатуры класса из jar или готового `.class`, без загрузки кода библиотеки. Предварительная сборка не обязательна, если jar уже доступны. Источники: Maven `~/.m2/repository` (`localRepository` из `~/.m2/settings.xml`), Gradle (`GRADLE_USER_HOME` или `~/.gradle`)/`caches/modules-2/files-2.1`, `lib/` корня проекта, `jars` либо `JV_JARS`, затем корневые `target/classes` и `build/classes/java/main`. Списки `jars`/`JV_JARS` разделяются системным разделителем путей (`;` в Windows, `:` в Unix); `jars` заменяет `JV_JARS`, но не остальные источники. Относительные внешние каталоги разрешаются от cwd, не `root`. JDK нужен только для fallback `java.*`/`javax.*` через внешний `javap -public` (параметры `member`/`all` на этот fallback не действуют).

Принимает полное имя, член через `#` или `member`; короткое имя разрешается по первому обычному импорту в проекте, не по wildcard. При отсутствующем/битом parse-кэше импорты читаются из актуальных исходников. Выводит public/protected члены с generics, `throws` и `@Deprecated` (в том числе поля, маркер перед `static`/`final`); `all=true` добавляет private/package-private, но не synthetic/bridge и `<clinit>`. `member` сравнивается без учёта регистра; вывод ограничен 120 строками описания. Имена параметров видны при наличии `MethodParameters` (обычно `-parameters`). Кандидаты сортируются по числовым фрагментам полного пути, не по Maven dependency resolution; `jar` — регистронезависимая подстрока полного пути. Повреждённые архивы/классы пропускаются с предупреждением; если найденный class невозможно разобрать — exit 1, обычный no-match — текст и exit 0. Форматы и лимиты — в `references/spring.md`.

### Изменение

patch — точная замена непустого фрагмента с сохранением кодировки и BOM. `old`/`new` приводятся к преобладающему LF/CRLF файла. По умолчанию ровно одно вхождение; `all=true` — все. Операция пишет сразу, dry-run нет. Для UTF-8 предпочитай штатный точечный Edit.

create — новый файл (`file`, `text`), существующий файл отклоняется; пишет сразу, dry-run нет. Кодировка UTF-8 без BOM; для не-ASCII текста без `enc` выбирается cp1251, только если её файлов .java больше, чем файлов с меткой `utf8` (ASCII не входит в это сравнение). Явно: `enc=utf8` или `enc=cp1251`; любое другое непустое значение тоже выбирает UTF-8, валидации имени кодировки нет. LF по умолчанию, `eol=crlf` — CRLF; завершающий перенос не добавляется.

## Выполнение команд (PowerShell)

Команда — одна строка, параметры передаются argv-аргументами `ключ=значение` (разделитель значения — первый `=`), обязательный параметр каждой операции — `op`:

    node "<SCRIPTS_DIR>\jv.js" op=info

Не используй пайп (`|`), `;`, `&`, `$()`, backtick, `>` и переносы строк — права среды их отклоняют, прежние вызовы через stdin-пайп больше не проходят. Права разрешают вызов по имени скрипта, поэтому полный путь в двойных кавычках допустим: команда выглядит как `node "<SCRIPTS_DIR>\jv.js" ключ=значение…`.

`<SCRIPTS_DIR>` — папка `scripts` этого скилла: возьми полный путь этого SKILL.md и замени имя файла на `scripts`. Каталог скиллов агента: ZCode — `%USERPROFILE%\.zcode\skills\…` (в репозитории проекта — `.zcode\skills\…`), Kilo Code — `%USERPROFILE%\.kilocode\skills\…` (в репозитории — `.kilo\skills\…`, Linux/macOS — `~/.config/kilo/skills/…`).

Значения `query` всегда заключай в одинарные кавычки; значения с пробелами, `$` или другими спецсимволами PowerShell — тоже. Апостроф внутри значения удваивается (`''`); двойные кавычки `"` внутри значений не используй — PowerShell 5.1 их портит. Кириллица через argv не портится: node читает командную строку через Unicode API Windows. Для многострочных payload (`patch`/`create`) запиши UTF-8 JSON штатным инструментом в `.jv-cache/payload.json` и передай отдельным аргументом `'@.jv-cache/payload.json'`. Это рекомендуемый способ, не единственный интерфейс CLI: `op`, `file`, `old`, `new`, `text` принимаются и через argv. `@`-файл читается относительно cwd до применения `root` и не ограничивается `safePath`; используй только доверенный локальный JSON внутри проекта.

Общий параметр: `root` (корень проекта, по умолчанию текущая папка; для многомодульных проектов запускай из корня репозитория).

info:

    node "<SCRIPTS_DIR>\jv.js" op=info

symbol / outline / rdeps / impls:

    node "<SCRIPTS_DIR>\jv.js" op=symbol name=UserService
    node "<SCRIPTS_DIR>\jv.js" op=symbol name=UserController#get
    node "<SCRIPTS_DIR>\jv.js" op=outline file=UserController
    node "<SCRIPTS_DIR>\jv.js" op=rdeps file=UserService depth=2
    node "<SCRIPTS_DIR>\jv.js" op=impls name=UserService
    node "<SCRIPTS_DIR>\jv.js" op=hotspots top=10
    node "<SCRIPTS_DIR>\jv.js" op=hotspots file=src/main/java/com/acme/UserService.java

metrics (одна цель либо рейтинг):

    node "<SCRIPTS_DIR>\jv.js" op=metrics file=src/main/java/com/acme/UserService.java depth=2
    node "<SCRIPTS_DIR>\jv.js" op=metrics top=15

search (для ресурсов — `ext`):

    node "<SCRIPTS_DIR>\jv.js" op=search query='findByEmail' path=src/main
    node "<SCRIPTS_DIR>\jv.js" op=search query='user-events' ext=.java,.yml,.properties

Spring:

    node "<SCRIPTS_DIR>\jv.js" op=endpoints query='/api/users'
    node "<SCRIPTS_DIR>\jv.js" op=beans query='Security'
    node "<SCRIPTS_DIR>\jv.js" op=config query='app.mail'
    node "<SCRIPTS_DIR>\jv.js" op=entities query='User'
    node "<SCRIPTS_DIR>\jv.js" op=table name=users
    node "<SCRIPTS_DIR>\jv.js" op=listeners query='UserCreatedEvent'

Quarkus:

    node "<SCRIPTS_DIR>\jv.js" op=endpoints query='/api/users'
    node "<SCRIPTS_DIR>\jv.js" op=beans query='Security'
    node "<SCRIPTS_DIR>\jv.js" op=config query='app.mail'
    node "<SCRIPTS_DIR>\jv.js" op=entities query='User'
    node "<SCRIPTS_DIR>\jv.js" op=table name=users
    node "<SCRIPTS_DIR>\jv.js" op=listeners query='UserCreatedEvent'

sig:

    node "<SCRIPTS_DIR>\jv.js" op=sig name=org.springframework.web.client.RestClient
    node "<SCRIPTS_DIR>\jv.js" op=sig name=org.springframework.web.client.RestClient#get

read / patch / create (для не-UTF-8; `read` доступен и для UTF-8, `patch`/`create` записывают сразу):

    node "<SCRIPTS_DIR>\jv.js" '@.jv-cache/payload.json'

Содержимое `.jv-cache/payload.json` для правки:

    {"op":"patch","file":"src/main/java/com/acme/Foo.java","old":"return 1;","new":"return 2;"}

Подробности про индекс, определение ролей и ограничения: `references/spring.md`; профиль Quarkus — `references/quarkus.md`.

Самопроверка скрипта (индекс проекта не нужен):

    node "<SCRIPTS_DIR>\jv.js" op=selftest

