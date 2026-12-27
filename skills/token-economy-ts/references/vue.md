# Правила для Vue-проектов (projectType=vue)

Этот файл читается после `graph op=info`, когда он вернул `projectType: vue`, а также перед `op=component` независимо от projectType: у команды отдельный React/Vue-гейт. Сначала прочитай `typescript.md`, затем вызови `info`. Тип ставится по наличию пакета `vue` в любой из четырёх секций зависимостей; версия на гейт не влияет. Универсальные правила — в SKILL.md; здесь — Vue-дополнения, применяемые вместе с ними.

## Дополнительные правила

1. Структура SFC — `outline` (symbol-index.js, `file=…vue`): первым делом для файла от 300 строк. Ответ даёт строки блоков (`script`, `template`, `style` с диапазонами) и объявления скрипта — читай только нужный диапазон (`graph op=read` с `ref=файл:N-M`), а не весь файл. Импорты в outline не показываются — это дело графа.
2. Вопрос «где компонент использован» — `graph` (op: `component`): `definedIn` (SFC по имени файла: `UserCard.vue`, `user-card.vue`, `UserCard/index.vue`), `usedIn` (файл + строка + `tag` — имя тега так, как оно написано в шаблоне), `usedTotal`. Имя компонента нечувствительно к регистру и дефисам: `<UserCard`, `<user-card`, `<userCard` — один компонент; `name=user-card` и `name=UserCard.vue` — тот же запрос. Ничего не найдено — `found:false`, код 0. Считаются только теги в `<template>` файлов `.vue`: HTML-комментарии и нативные теги (`div`, `slot`, `template`) не индексируются; `<component :is>` не разрешается — `search`. Гейт — пакет `vue` (любая версия) либо `react` (≥ 16) в четырёх секциях package.json; без них одиночный вызов печатает «React или Vue не найден в проекте: команда неприменима ...», exit1.
3. Композаблы, сторы (pinia), утилиты — обычные ts-модули: `symbol`, `rdeps`, `path` работают как для любого TypeScript. Компонент — узел графа вида `sfc`: `rdeps` файла `.vue` показывает, кто его импортирует в `<script>`. С авто-импортами (`unplugin-vue-components`, каталог `components/` в Nuxt) использования без импорта граф не видит — только `op=component`.
4. Тело функции в `<script setup>` — `edit_symbol`: ищет и правит только код скрипта, шаблон и стили остаются байт в байт. Объявления `const x = ref(…)`, `computed(…)` и колбэки `watch`/`onMounted` телом не являются — их правят точечной заменой фрагмента по строкам из outline.
5. Текст в шаблонах — `search`: `.vue` входит в список расширений по умолчанию, отдельный `ext` не нужен.
6. Новый компонент, стор или композабл — штатным созданием файла; generate из Angular в Vue-проекте неприменим.
7. Приоритет projectType: angular → react → vue → nest → node → ts. Vue и React в одном package.json — тип react с предупреждением в `info`; для Vue-пакетов монорепозитория вызывай `info` в их каталоге. Для Vue 2 блоки SFC и `op=component` работают так же; примеры Composition API и `<script setup>` — про Vue 3 (доступны с 2.7).

Оглавление SFC и использования компонента:

    node "<SCRIPTS_DIR>\symbol-index.js" file=src/App.vue
    node "<SCRIPTS_DIR>\graph-tool.js" op=component name=UserCard
    node "<SCRIPTS_DIR>\graph-tool.js" op=component name=user-card

## Граф: связи Vue-файлов

| Тип | Расширения | Что связывается |
|---|---|---|
| sfc | `.vue` | импорты из `<script>` и `<script setup>`: компоненты, композаблы, сторы, `import()` (в том числе `defineAsyncComponent`); алиасы из tsconfig `paths` |
| ts / js, style | как в универсальном графе | импорты ts/js, отдельные файлы стилей |

Bare-импорты (`vue`, `vue-router`, `pinia`, `@vueuse/*` и другие) попадают в `external` и узлов не создают. Стили внутри `<style>` SFC граф не связывает: CSS-классы и `v-bind()` — через `search`.

Что граф не видит: тег в шаблоне не создаёт отдельного ребра (отвечает `op=component`); глобальную регистрацию `app.component(...)`, авто-импорты, `<component :is>`; шаблоны `lang="pug"`.

## sig для Vue-пакетов

Типы лежат в самих пакетах, отдельные `@types` не нужны (при установленных `vue`, `pinia`, `vue-router`; чтение из node_modules, без сети):

    node "<SCRIPTS_DIR>\sig-reader.js" name=vue#ref
    node "<SCRIPTS_DIR>\sig-reader.js" name=vue#computed
    node "<SCRIPTS_DIR>\sig-reader.js" name=vue#defineComponent
    node "<SCRIPTS_DIR>\sig-reader.js" name=pinia#defineStore
    node "<SCRIPTS_DIR>\sig-reader.js" name=vue-router#createRouter
