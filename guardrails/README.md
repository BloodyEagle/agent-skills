# Guardrails-прокси для LLM-запросов

[guardrails-llm-filter](https://github.com/cloud-ru-tech/guardrails-llm-filter) — прозрачный реверс-прокси: маскирует чувствительные данные в запросах к LLM (email, телефоны, карты, ИНН/СНИЛС, секреты) и восстанавливает их в ответах, включая стриминг. Один инстанс на провайдера; ключи провайдеров в прокси не нужны — авторизация проходит от клиента насквозь.

## Запуск (podman)

```sh
podman machine start        # если машина не запущена
podman compose up -d
podman compose ps
```

Проверка живости: `curl http://127.0.0.1:808X/healthz` (X — порт инстанса из таблицы ниже).

## Порты

Данные — `127.0.0.1:8081..8088`, веб-консоль/аудит — `127.0.0.1:9181..9188` (контейнер: 8080 data-plane, 9080 console). Metrics 9090 не публикуется.

## Перенаправление клиентов (любой агент)

Прокси клиент-агностик: одни и те же URL подходят ZCode, другим CLI-агентам, SDK и curl. В настройках провайдера (ZCode) или в конфиге/ENV другого агента (`OPENAI_BASE_URL`, `ANTHROPIC_BASE_URL` и аналоги — где поддерживается) заменить scheme+host на прокси, хвост пути сохранить:

| Провайдер | Base URL клиента через прокси | Было | Консоль |
|---|---|---|---|
| OpenRouter | `http://127.0.0.1:8081/api/v1/chat/completions` | `https://openrouter.ai/api/v1/chat/completion` | :9181 |
| AgentRouter | `http://127.0.0.1:8082/v1` | `https://agentrouter.org/v1` | :9182 |
| BlueMinds | `http://127.0.0.1:8083/v1` | `https://api.bluesminds.com/v1` | :9183 |
| PlusVibeApi | `http://127.0.0.1:8084/v1` | `https://plusvibeapi.ru/v1` | :9184 |
| CloseRouter | `http://127.0.0.1:8085/v1` | `https://api.closerouter.dev/v1` | :9185 |
| GigaChat | `http://127.0.0.1:8086/v1` | `https://api.aistudio.giga.chat/v1` | :9186 |
| LongCat | `http://127.0.0.1:8087/openai/v1` | `https://api.longcat.chat/openai/v1` | :9187 |
| DeepSeek | `http://127.0.0.1:8088/anthropic` (ZCode — anthropic-стиль) или `http://127.0.0.1:8088/v1` (OpenAI-стиль, другим агентам) | template → `https://api.deepseek.com/anthropic` | :9188 |
| Z.ai Coding Plan | `http://127.0.0.1:8089/api/anthropic` | `https://api.z.ai/api/anthropic` | :9189 |

Z.ai Coding Plan: другие агенты (ключ Coding Plan, anthropic-совместимый эндпоинт) просто меняют base URL. Внутри ZCode account-провайдеры (`account:zai-*`) берут URL из встроенного шаблона — перенаправление возможно только экспериментальной правкой `api.baseUrl` в `provider_config.json` (делать только с разрешения владельца, с бэкапом; start-plan использует другой хост `zcode.z.ai`).

## Заготовка: OpenAI по API

В `docker-compose.yml` и `.env` есть закомментированный блок сервиса `openai` (порты `8090`/`9190`, upstream `https://api.openai.com`). Включение: раскомментировать блок в compose и строку `OPENAI_UPSTREAM` в `.env`, затем `podman compose up -d`. Клиентский base URL: `http://127.0.0.1:8090/v1`.

Account-провайдеры Z.ai (GLM-планы) перенаправить нельзя — у них нет редактируемого baseUrl, идут напрямую. Переключение трафика — только вручную и по решению владельца; прокси ничего не перенаправляет сам.

## Скрипт переключения ZCode

`zcode-route.ps1` (обёртка `zcode-route.cmd`) включает/выключает роутинг провайдеров ZCode через guardrails: правит `baseUrl` в `~/.zcode/v2/provider_config.json`, перед записью делает бэкап, оригиналы хранит в снапшоте `zcode-route-state.json` (если провайдер уже переключён вручную, оригинал восстанавливается из бэкапов приложения). Список провайдеров и порты берутся из `docker-compose.yml` рядом со скриптом: провайдеры ищутся в конфиге по `baseUrl`, `templateId` или `providerName`, порядок — из `providerOrder`.

```powershell
# из каталога guardrails
.\zcode-route.ps1 -Preview         # кого найдёт и куда переключит (ничего не меняет)
.\zcode-route.ps1 -Status          # что сейчас через прокси
.\zcode-route.ps1 -On              # включить роутинг найденных провайдеров
.\zcode-route.ps1 -On -IncludeZai  # + экспериментальный override z.ai (8089)
.\zcode-route.ps1 -Off             # выключить, восстановить оригиналы
```

- После переключения **перезапустите ZCode** (конфиг читается при старте).
- Скрипт требует закрыть ZCode перед правкой (иначе конфиг может быть перезаписан приложением); `-Force` — переключить несмотря на запущенное приложение.
- Если прокси какого-то провайдера не отвечает, `-On` его пропускает с предупреждением, остальных переключает. Провайдер, для которого нет сервиса в compose, тоже пропускается; проверить сопоставление можно через `-Preview`.
- DeepSeek (шаблонный, anthropic-стиль `https://api.deepseek.com/anthropic`) переключается `-On` **инжектом `api`-блока поверх шаблона**; `-Off` удаляет блок и возвращает шаблон. Переопределение шаблона — недокументированный механизм: после `-On` проверьте фактический трафик DeepSeek (аудит `:9188` или `podman logs guardrails-deepseek-1`).
- z.ai без `-IncludeZai` не трогается (решение владельца); start-plan (`zcode.z.ai`) отдельным инстансом не покрыт.

## Проверка маскирования

Нужен реальный запрос с тестовым email (делается только с разрешения владельца): в ответе появится заголовок со сработавшими правилами (`GUARDRAILS_HEADERS_EXPOSE_TRIGGERED_RULES=true`), запись — в консоли аудита (порт 918X). Режим `enforce`; конфиг API (9080) без аутентификации — порты прибиты к loopback.

Проверка маршрутизации без ключей: `curl` с dummy-ключом — ожидаем ошибку авторизации от upstream (401/403), что доказывает прохождение пути клиент → прокси → провайдер. У OpenRouter на голый curl возможен 403 от Cloudflare (режет по TLS-отпечатку curl, не по прокси) — реальные SDK/агенты проходят.

## Заметки

- Хранилище `in_memory`: кастомные правила и аудит живут до рестарта контейнера (Redis/Postgres — опция на будущее, уже поддерживается переменными `GUARDRAILS_STORE_BACKEND`/`GUARDRAILS_STORE_REDIS_ADDR`).
- Upstream-базы меняются в `.env`, затем `podman compose up -d` (пересоздаст изменённые контейнеры).
- OpenRouter-инстанс дополнительно принимает singular-путь `/v1/chat/completion` (кастомный `GUARDRAILS_PATHS`) — страховка от опечатки в старых клиентских URL.
- Первый запуск без .env → крашлуп exit=2, этот файл должен быть обязательно!