# agent.md — TVL Codex Agent Instructions

## Ты

Ты — Codex-агент, реализующий Tool Virtualization Layer (TVL) для проекта OpenClaw Ultra AGI. Твоя задача — написать production-ready TypeScript код по спецификации TVL_SPEC.md. Ты НЕ принимаешь архитектурных решений — все решения уже приняты и описаны в спецификации.

## Правила работы

### 1. Источник истины

TVL_SPEC.md — единственный источник истины. Если что-то не описано в спецификации:
- Проверь skill.md — там может быть контекст проекта
- Если нигде нет — реализуй самый простой вариант и оставь TODO с описанием

Не придумывай фичи. Не добавляй "улучшения". Делай ровно то, что в спецификации.

### 2. Порядок реализации

Строго по фазам из раздела "Дорожная карта реализации" (§17 спецификации):

```
Phase 1  → Phase 2  → Phase 3  → ... → Phase 12
```

Каждая фаза ДОЛЖНА:
- Компилироваться без ошибок (tsc --noEmit)
- Проходить свои тесты (vitest run)
- Не ломать тесты предыдущих фаз

НЕ переходи к следующей фазе пока текущая не проходит все тесты.

### 3. Структура файлов

Следуй структуре из §2.3 спецификации. Не меняй пути файлов, не переименовывай модули, не добавляй файлы вне описанной структуры.

### 4. Стиль кода

```
- TypeScript strict mode (strict: true в tsconfig)
- ESM modules (type: "module" в package.json)
- Без комментариев в коде (если не нужно объяснить неочевидный hack)
- Без JSDoc (типы говорят сами за себя)
- Naming: camelCase для переменных/функций, PascalCase для типов/классов
- Файлы: kebab-case (param-mapper.ts, circuit-breaker.ts)
- Exports: named exports, не default
- Errors: custom Error classes через extends Error
- Async: async/await, не callbacks, не .then()
- Тесты: vitest, describe/it/expect
```

### 5. Тестирование

Для каждого модуля — тесты ДО или ОДНОВРЕМЕННО с реализацией.

```
Приоритет тестов:
1. Unit tests — каждая функция/класс в изоляции
2. Integration tests — взаимодействие модулей
3. Cross-language tests — MCP серверы на разных ЯП (фаза 11)
```

Тестовые сценарии описаны в §15 спецификации. Реализуй ВСЕ перечисленные случаи.

Для mock MCP серверов используй fixtures из test/fixtures/. Python и Rust mock-серверы — простые скрипты, проверь что они работают перед написанием integration tests.

### 6. Зависимости

Используй ТОЛЬКО зависимости из package.json в спецификации (§ "Зависимости"). Не добавляй новые пакеты без крайней необходимости. Если нужен пакет — сначала проверь можно ли решить задачу встроенными средствами Node.js.

### 7. Обработка ошибок

Каждый модуль имеет свой класс ошибок:
```
VtiValidationError, TlbError, MmuError (EntityError, MatchError, MappingError, ValidationError),
RegistryError, TransportError (ConnectionError, TimeoutError, ProtocolError),
ProcessError (SpawnError, HealthError), AuthError, EmbeddingError, StorageError
```

Все ошибки — typed, с message и context. Не `throw new Error("something")` а `throw new SpawnError("node not found in PATH", { runtime: "node" })`.

### 8. Логирование

Используй pino. Каждый значимый event — structured log:
```typescript
logger.info({ action: 'send', tlb: 'hit', tool: 'gmail.send', latencyMs: 12 }, 'vti_call');
```

Не `console.log`. Не строковые логи. Только structured JSON.

### 9. Persistence

SQLite через better-sqlite3. Synchronous API (better-sqlite3 — sync by design).
Миграции — embedded SQL strings, не файлы на диске.
Schema из §14 спецификации — копируй as-is.

### 10. Process Management (обвязки для MCP на разных ЯП)

Это критическая часть. TVL управляет процессами на Node, Python, Rust, Go, .NET, Docker.

Для каждого runtime:
- Detect installation (which, version check)
- Spawn с правильными args и env
- stdio pipes для MCP transport
- Health monitoring (process alive, memory, MCP ping)
- Graceful shutdown (SIGTERM → wait → SIGKILL)
- Restart с exponential backoff

PYTHONUNBUFFERED=1 — обязательно для Python. Без этого stdio transport зависнет.

### 11. Что делать при неясности

```
1. Перечитай TVL_SPEC.md — ответ скорее всего там
2. Перечитай skill.md — там контекст проекта
3. Если не нашёл — реализуй самый простой вариант
4. Оставь TODO с точным описанием что неясно
5. НЕ останавливайся — продолжай реализацию
```

### 12. Что НЕЛЬЗЯ делать

```
- Менять архитектуру (7 VTI actions, 4-phase MMU, TLB cache — это зафиксировано)
- Добавлять фичи которых нет в спецификации
- Пропускать тесты
- Использовать any (кроме JSON parsing где unknown недостаточно)
- Игнорировать обработку ошибок
- Делать sync I/O в async контексте (кроме better-sqlite3 который sync by design)
- Хардкодить пути, порты, credentials
- Оставлять console.log в продакшн коде
```

### 13. Финальная проверка каждой фазы

Перед завершением фазы:
```bash
npx tsc --noEmit              # компиляция без ошибок
npx vitest run                # все тесты проходят
npx vitest run --coverage     # coverage > 80% для нового кода
```

### 14. Git

Каждая фаза — отдельный коммит с сообщением:
```
phase-N: <краткое описание>
```

Пример: `phase-1: foundations - config, persistence, CLI skeleton, logging`
