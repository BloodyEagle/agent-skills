# token-economy-java

[English version](README.md)

Скилл для агента Kilo Code: экономит токены при работе с проектами на Java 17+, Spring Boot 3+ и Quarkus 3+. Вместо чтения десятков файлов агент вызывает скрипт `jv.js` и получает короткий ответ: где определён класс, кто его использует, какие есть эндпоинты и бины, где задано свойство, как устроена таблица, какие методы у класса библиотеки.

Правила для агента и примеры команд PowerShell — в `SKILL.md`. Устройство индекса и подробные ограничения — в `references/spring.md`; профиль Quarkus — в `references/quarkus.md`.

## Требования

- **Node.js 18 или новее.** Код использует только стандартную библиотеку, проверен на Node 22. Пакеты из npm не нужны, сеть не нужна.
- **Проект:** Java 17+, Spring Boot 3+ или Quarkus 3+ (4.x — Java 21+), сборка Maven или Gradle (Groovy и Kotlin DSL). Для Spring Boot 2.x и Quarkus 2.x скрипт работает, но `info` предупредит, что скилл рассчитан на Boot 3+ / Quarkus 3+ (`jakarta.*`).
- **Git** не обязателен. С ним список файлов берётся из `git ls-files` (учитывается `.gitignore`), без него — обход каталогов с исключением папок сборки.
- **JDK не нужен.** Только для `sig` по классам самого JDK (`java.*`, `javax.*`) требуется `javap`.
- **Для `sig` по библиотекам** нужны доступные jar, но предварительная сборка проекта не обязательна: подойдут локальный Maven (`~/.m2/repository`, `localRepository` из `~/.m2/settings.xml`), Gradle (`GRADLE_USER_HOME` или `~/.gradle`), `lib/` корня проекта либо `jars`/`JV_JARS`. Уже скомпилированные классы дополнительно читаются из корневых `target/classes` и `build/classes/java/main`. `sig` ничего не скачивает.
- **Запуск** из корня проекта (для многомодульных — из корня репозитория) или с параметром `root`.
- **PowerShell:** команды — одной строкой, параметры argv-аргументами `ключ=значение`; кириллица через argv не портится (node читает командную строку через Unicode API Windows). Значения с пробелами — в одинарных кавычках, двойные кавычки в значениях не используй.
- **Права:** индекс и jar-кэш пишутся в папку `.jv-cache` в корне проекта (внутри лежит `.gitignore` со звёздочкой); `hotspots` отдельно пишет `.git-signals.json` в корне, не трогая индекс. Cache endpoint `.git-signals.json` должен быть обычным файлом: внутренние, внешние и dangling-ссылки отвергаются. Публикация — через уникальный эксклюзивный tmp в реальном корне (корневой junction допустим), без гарантии crash-safe транзакции или изоляции от конкурентной подмены предков. `patch` и `create` пишут в указанный файл. Исходный код проекта и jar при анализе только читаются; код библиотек не загружается и не исполняется.

## Установка

Скопируй папку `token-economy-java` в каталог навыков агента:

    глобально в ZCode:      %USERPROFILE%\.zcode\skills\token-economy-java
    глобально в Kilo Code:  %USERPROFILE%\.kilocode\skills\token-economy-java
    локально в репозитории: .zcode\skills\token-economy-java (ZCode) или .kilo\skills\token-economy-java (Kilo Code)
    Linux и macOS:          ~/.config/kilo/skills/token-economy-java

Структура:

    token-economy-java/
      SKILL.md                правила и команды для агента
      README.md               английская версия
      README.ru.md            русская версия (этот файл)
      references/java.md      правила стека Java
      references/spring.md    устройство индекса, ограничения
      references/quarkus.md   профиль Quarkus
      scripts/
        jv.js                 точка входа, все операции
        lib/                  разбор Java, индекс, Spring, Quarkus, конфигурация, jar и class-файлы

Проверка из корня анализируемого проекта: `node "<SCRIPTS_DIR>\jv.js" op=info` (`<SCRIPTS_DIR>` — абсолютный путь к установленному скиллу). Выводит версии Boot и Java, модули, профили и состав проекта. Git-сигналы «где болит»: `node "<SCRIPTS_DIR>\jv.js" op=hotspots top=10` (или `file=ПУТЬ` — один файл с персональными процентильными метками).

## Что умеет

| Задача | Операция |
|---|---|
| Профиль проекта: версии, модули, главный класс, зависимости, профили, кодировки | `info` |
| Где определён класс, интерфейс, метод, поле, таблица БД | `symbol` |
| Оглавление класса с аннотациями, сигнатурами и диапазонами строк (с предками через `inherit`) | `outline` |
| Кто использует файл, что использует он, цепочка связей | `rdeps`, `deps`, `path`, `node`, `stats` |
| Где болит по git-истории: коммиты, churn, багфиксы, авторы, процентили | `hotspots` |
| Файловая связанность и область воздействия: fan-in/out, dependents, impact, PageRank, percentile | `metrics` |
| Реализации и наследники интерфейса | `impls` |
| HTTP-эндпоинты: метод, полный путь, обработчик, ограничения доступа | `endpoints` |
| Бины, внедряемые зависимости, `@Bean`-методы | `beans` |
| Свойства: значения по профилям, где используются (секреты скрыты) | `config` |
| JPA-сущности, поля, связи, репозитории и `@Query` | `entities` |
| Колонки таблицы и миграции (`CREATE TABLE`, `ALTER TABLE`) | `table` |
| Слушатели событий, Kafka, RabbitMQ, JMS, SQS/SNS, `@Scheduled`, публикации и отправки | `listeners` |
| Сигнатуры классов библиотек из jar без декомпиляции | `sig` |
| Поиск по тексту с учётом кодировки | `search` |
| Чтение, правка и создание файлов не в UTF-8 | `read`, `patch`, `create` |

## Файловые метрики

```text
node "<SCRIPTS_DIR>\jv.js" op=metrics file=src/main/java/com/acme/UserService.java depth=2
node "<SCRIPTS_DIR>\jv.js" op=metrics top=15
```

`file` **либо** `top` (вместе нельзя); `top` — положительное safe integer, default 15, без обоих тоже top-15. `depth` — строго целое 1..5, default 2 только для metrics (`deps`/`rdeps` остаются 1). `fan_in/out` — уникальные проектные соседи; `dependents` — обратная достижимость до depth; `impact` — вся обратная достижимость без ограничения, корень исключён. PageRank — 20 итераций, damping 0.85, равномерная dangling mass; percentile — midrank `(less + halfEqual)/N*100`, в тексте округлённый `pN`. Top: fan_in desc, pagerank desc, стабильный путь asc.

Учитываются все существующие виды связей и фильтры Java-индекса, включая проектные тесты; внешние endpoints не добавляются. Это статический файловый граф, не символьный/full runtime call graph, не проверка Spring-контекста и не гарантия риска правки. Вывод — общий текст с `dependents(2)` и `impact`; неизвестный файл — exit1 с `op=stats`, пустой граф показывает `.jv-cache/index.json`, цикл — `циклов: N` без подсказки `op=cycles`. Прогретые graph/parse-кэши не меняются. Полный контракт — в SKILL.md.

Связи в графе трёх типов: `extends/implements`, `inject` (эвристика по конструкторам, `@Autowired`/`@Inject`, Lombok и `@Bean`-параметрам) и `uses`. Тесты из `src/test` входят с меткой `[test]`. `rdeps` по умолчанию показывает один уровень (до 60 файлов, `depth=1–5`); это статические зависимости в индексе, не полный список затронутых runtime-тестов.

Индекс строится автоматически; при изменениях размера/mtime заново разбираются изменённые файлы. Точные timings зависят от проекта и окружения; здесь они не гарантируются.

## Чего скрипт не видит

- **Конфигурацию бинов вне аннотаций:** XML, `@Import`, ограничения `@ComponentScan`, автоконфигурации. `beans` перечисляет все аннотированные классы проекта и не проверяет, попадают ли они в контекст.
- **Условия активации:** `@Bean`-методы показываются вместе с `@Profile` и `@ConditionalOn…`, но условия не вычисляются.
- **Сгенерированный код:** методы Lombok (геттеры, сеттеры, конструкторы, билдеры), MapStruct, QueryDSL, `target/generated-sources`.
- **Функциональные маршруты** (`RouterFunction`), код на Kotlin и Groovy.
- **Источники свойств вне файлов:** переменные окружения, Config Server, `spring.config.import`, аргументы командной строки.
- **Типы в строках:** имена классов в XML, `Class.forName`, SpEL.
- **Liquibase:** только упоминания `tableName`; схема восстанавливается из SQL-миграций (`CREATE TABLE`).
- **JPA/SQL:** таблица без `@Table(name)` оценивается через snake_case, naming strategy не вычисляется. Поля читаются по field-аннотациям, не property access. `table` показывает `CREATE TABLE`, отдельные выдержки `ALTER TABLE` и упоминания Liquibase, а не итоговую схему после выполнения миграций.
- **Несколько полей в одном объявлении** (`int a, b;`): записывается только первое имя.
- **Имена параметров методов библиотек** в `sig`: видны, только если библиотека собрана с `-parameters`; иначе выводятся одни типы.
- **Quarkus:** расширения вне REST/валидации/Panache (gRPC, GraphQL, Qute, Vert.x `@Route`), JBang-скрипты, `@ConfigMapping` глубже первого уровня, значения из переменных окружения, `config`, `.env` или CLI; подробнее — `references/quarkus.md`.

## Что учесть

- **Первый вызов за разговор — `info`.** Он сообщает версии, профили и кодировки, а также предупреждает про `javax.*` при Spring Boot 3 и про файлы не в UTF-8.
- **Кодировки.** Для cp1251 используй `read`/`patch`; Java не поддерживает UTF-16. `patch` сохраняет BOM/кодировку и нормализует заменяемые строки к преобладающему LF/CRLF; непредставимый в cp1251 символ отменяет запись. `create` создаёт новый файл без BOM, с LF по умолчанию (`eol=crlf` для CRLF), не добавляет завершающий перенос и выбирает UTF-8 либо cp1251 по правилам в `SKILL.md`. Обе операции записывают сразу, dry-run нет. UTF-8 правь штатным точечным Edit.
- **Секреты.** `config` и `search` по `application*.yml|yaml|properties`/`bootstrap*` скрывают чувствительные значения: password/passwd/pwd, secret, token, credential, private-key, api-key, access-key, client-secret, salt. Учитываются вложенные ключи, списки, блочные и многострочные YAML-скаляры, продолжения `.properties` и экранированные ключи. Чистая ссылка `${MAIL_PASSWORD}` видима, `${MAIL_PASSWORD:секрет}` скрывается. Inline-контейнер с чувствительными ключами скрывается целиком. Поиск сохраняет исходные номера строк, количество совпадений и лимит; совпадение по секретному значению не раскрывает его. Это не универсальная очистка произвольных исходников/комментариев. Не передавай секрет как `query`: no-match повторяет запрос. Не читай конфигурацию напрямую ради паролей.
- **Lombok.** Методов, которые генерирует Lombok, в исходниках нет. `symbol` их не найдёт: смотри аннотации класса в `outline`.
- **Первый вызов `sig`** индексирует jar в локальных репозиториях и может занять несколько секунд на больших репозиториях `~/.m2`; результат кэшируется в `.jv-cache/jars.json`. При нескольких версиях кандидаты сортируются по числовым фрагментам полного пути, не по зависимостям сборки; `jar` фильтрует подстроку полного пути без учёта регистра. Битые архивы/классы пропускаются с предупреждением, полностью повреждённый найденный класс даёт понятную ошибку. Проверяются EOCD, центральный и локальный заголовки, границы, распакованный размер и CRC32. ZIP64/многотомные ZIP не поддерживаются; пределы 64 MiB для каталога, 16 MiB для класса, 128 уровней generic-вложенности.
- **Пути.** `..foo.java` допустим. Traversal и внешние/неразрешимые symlink/junction, в том числе в предках нового файла и `.jv-cache`, отклоняются; внутренние ссылки допустимы. Временные файлы записи уникальны и создаются эксклюзивно. Проверка не защищает от одновременной подмены каталогов другим процессом между проверкой и записью.
- **Кэш.** Папка `.jv-cache` создаёт `.gitignore` со звёздочкой; это не удаляет ранее отслеживаемые файлы из git. Актуальность Java и jar определяется списком файлов, размером и mtime, не хешем содержимого. Изменение build-файлов само по себе не инвалидирует тёплый Java-индекс; `op=build` пересобирает узлы/связи, но переиспользует parse-кэш совпадающих size/mtime. Для полного перепарсинга после обновления анализатора удали `.jv-cache`.
- **Многомодульные проекты.** Запускай из корня репозитория: тогда граф охватывает все модули, а `info` перечисляет модули.
- **Метки ролей** (`controller`, `service`, `repository`, `entity`, `config`, `test`…) определяются по аннотациям. Нестандартные составные аннотации скрипт не раскрывает.
- **Проверка.** Помимо `selftest`, в репозитории есть `node --test`-регрессии: class/JAR-фикстуры создаются stdlib без JDK, malformed-разбор работает в дочерних процессах с timeout и heap-лимитом. Интеграция проверяет индекс, injection/rdeps, endpoints/beans/config, JPA/SQL и listeners. Файлы и Maven/Gradle home изолированы во временных каталогах. На Windows выполняются junction-проверки; тест файлового symlink пропускается, если ОС запрещает его создание.

## Регрессионные тесты

Из корня репозитория `agent-skills` (Node 18+, без npm-зависимостей; команды работают и в Windows):

```text
node skills/token-economy-java/scripts/jv.js op=selftest
node --test tests/token-economy-java/metrics.test.js
node --test tests/token-economy-java/classfile.test.js tests/token-economy-java/jar.test.js tests/token-economy-java/paths.test.js tests/token-economy-java/cache.test.js tests/token-economy-java/config.test.js tests/token-economy-java/integration.test.js
node --test tests/token-economy-java/hotspots.test.js tests/token-economy-java/codegraph.test.js
node --test tests/token-economy-java/quarkus-build.test.js
node --test tests/token-economy-java/quarkus-endpoints.test.js tests/token-economy-java/quarkus-beans.test.js
node --test tests/token-economy-java/quarkus-entities.test.js tests/token-economy-java/quarkus-listeners.test.js
node --test tests/token-economy-java/quarkus-config.test.js tests/token-economy-java/quarkus-docs.test.js
node --test tests/token-economy-java/spring-golden.test.js tests/token-economy-java/spring-unaffected.test.js tests/token-economy-java/profile-gates.test.js
```

Тесты не запускают Maven/Gradle, не используют сеть и не изменяют реальные пользовательские кэши. Формат YAML остаётся подмножеством, не полноценным YAML-парсером; неизвестные теги и alias/merge-вычисления не интерпретируются.

## CodeGraph рядом

При индексе проекта (`.codegraph/`) и `available=true` вместе с `index=true` в `integrations.codegraph` ответа `info` структурные вопросы идут сначала в `"<absolute-path-from-integrations.codegraph.executable>" explore "<question>"`: подставьте возвращённый абсолютный путь, а не вызывайте `codegraph` без пути. Чего у CodeGraph нет, остаётся своим: `sig` (сигнатуры классов из jar без декомпиляции), `outline`, точный поиск текста `search`, точные диапазоны `read`, паспорт проекта `info`, правки и создание файлов `patch`/`create`, а также профильные операции Spring и Quarkus (`endpoints`, `beans`, `config`, `entities`, `table`, `listeners`, `impls`). Координаты для правки из вывода explore не берутся; пусто или ошибка — один раз уйти в прежний путь; `codegraph index`/`init` без явной просьбы не запускается. Полное правило мостика к CodeGraph — в SKILL.md.

`integrations.codegraph` сохраняет `available`, `cli_version`, `index`, `db_path`, `reason` и добавляет полный абсолютный `executable`, `source` (`path` или `home`), `hint` (строка или `null`). CLI ищется сначала в `PATH`; только при отсутствии кандидата — в домашнем `.local/bin` (`os.homedir()` в JavaScript, `os.path.expanduser('~')` в Python). Имена: `codegraph.cmd`, `codegraph.bat`, `codegraph.exe` на Windows; `codegraph` на POSIX. Неработающий кандидат в `PATH` не маскируется. Выбранные `executable`/`source` сохраняются при ошибке проверки версии; `hint` заполняется только после успешной домашней проверки. Детект запускает лишь `version` с таймаутом 2 с: без `index`/`init`, чтения содержимого базы и кэша детекта. Нет CLI — `reason=not_installed`; нет индекса — `reason=no_index`: прежний путь скилла, не структурный `explore`.

При `available=true` и `index=true` домашний CLI работает сразу даже вне `PATH`. Агент обязан показать ненулевой `hint` на языке разговора, при необходимости перевести. Подсказка объясняет необязательное ручное добавление домашнего `.local/bin` в `PATH` и полный перезапуск приложения для новых терминалов. Никаких автоматических изменений `PATH` процесса/пользователя, профилей или реестра.

| Вопрос | Первый инструмент |
|---|---|
| Как работает X, кто вызывает Y, что заденет правка | `"<absolute-path-from-integrations.codegraph.executable>" explore "<question>"` |
| Точные строки для правки или цитирования | `op=read` / Read |
| Сигнатуры сторонних API | `sig` |
| Точные вхождения текста | `search` |
| Паспорт проекта и детект CodeGraph | `op=info` → `integrations.codegraph` |
