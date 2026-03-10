# PROMPT.md — Codex Task Prompt for TVL

## Задача

Реализовать Tool Virtualization Layer (TVL) — TypeScript модуль для проекта OpenClaw Ultra AGI. TVL — прослойка между LLM и MCP-серверами на любом языке программирования. LLM видит 7 абстрактных действий вместо сотен tool schemas. TVL прозрачно транслирует абстрактные вызовы в конкретные MCP-вызовы.

---

## Среда и версии

```
Runtime:         Node.js >= 20.0.0 (LTS)
Language:        TypeScript 5.7+
Module system:   ESM ("type": "module")
Target:          ES2022
Strict mode:     ОБЯЗАТЕЛЬНО (strict: true в tsconfig.json)
Package manager: npm
Test runner:     vitest 2.x
```

### Точные версии зависимостей (package.json)

```json
{
  "name": "@openclaw/tvl",
  "version": "0.1.0",
  "type": "module",
  "main": "dist/index.js",
  "types": "dist/index.d.ts",
  "bin": { "tvl-core": "dist/cli/index.js" },
  "engines": { "node": ">=20.0.0" },
  "scripts": {
    "build": "tsc",
    "test": "vitest run",
    "test:watch": "vitest",
    "test:coverage": "vitest run --coverage",
    "lint": "tsc --noEmit",
    "start": "node dist/cli/index.js serve"
  },
  "dependencies": {
    "@modelcontextprotocol/sdk": "^1.27.0",
    "better-sqlite3": "^11.7.0",
    "sqlite-vec": "^0.1.6",
    "onnxruntime-node": "^1.21.0",
    "ajv": "^8.17.1",
    "commander": "^13.1.0",
    "pino": "^9.6.0",
    "toml": "^3.0.0",
    "which": "^5.0.0",
    "zod": "^3.25.0"
  },
  "devDependencies": {
    "vitest": "^2.1.0",
    "@vitest/coverage-v8": "^2.1.0",
    "typescript": "^5.7.0",
    "@types/better-sqlite3": "^7.6.0",
    "@types/which": "^3.0.0",
    "@types/node": "^22.0.0"
  }
}
```

### tsconfig.json

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true
  },
  "include": ["src"],
  "exclude": ["node_modules", "dist", "test"]
}
```

### vitest.config.ts

```typescript
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    testTimeout: 30000,
    hookTimeout: 30000,
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/cli/**'],
      thresholds: { lines: 80, functions: 80, branches: 70, statements: 80 },
    },
  },
});
```

---

## Документы проекта

Прочитай ВСЕ документы перед началом работы. Порядок чтения:

1. **skill.md** — контекст проекта, стек, паттерны библиотек. Читай первым.
2. **TVL_SPEC.md** — полная техническая спецификация. Единственный источник истины.
3. **agent.md** — правила работы: стиль кода, фазы, что можно/нельзя, тесты.

При противоречиях: TVL_SPEC.md > agent.md > skill.md.

---

## Порядок реализации

Строго по фазам:

```
Phase 1:  Foundations — package.json, tsconfig, vitest.config, config/, persistence/, CLI skeleton, pino logging
Phase 2:  VTI — types, parser, normalizer
Phase 3:  Registry + Embedding — store, indexer, onnxruntime-node engine, sqlite-vec
Phase 4:  Process Lifecycle — обвязки для всех ЯП (node, python, rust, go, dotnet, docker, generic)
Phase 5:  Transport — @modelcontextprotocol/sdk Client wrapper, connection pool, circuit breaker
Phase 6:  MMU — 4-phase pipeline, entity resolver, capability matching, param mapper, schema validator (ajv), escalation
Phase 7:  TLB — LRU cache, persistence, warmup, invalidation
Phase 8:  Auth — credential encryption (AES-256-GCM), OAuth2 refresh, auth-aware routing
Phase 9:  Chain Compiler — pattern detection, compilation, confidence decay, chain execution
Phase 10: CLI + Observability — все CLI команды (commander.js), метрики, structured logging
Phase 11: Cross-language Integration Tests — mock MCP серверы на Python/Rust/Go, E2E сценарии
Phase 12: Polish — error messages, edge cases, README.md
```

---

## Критические технические моменты

1. **PYTHONUNBUFFERED=1** — обязательно при spawn Python MCP серверов. Без этого stdio transport зависнет на буферизации stdout.

2. **sqlite-vec** — `db.loadExtension('vec0')`. Виртуальная таблица `CREATE VIRTUAL TABLE ... USING vec0(embedding FLOAT[384])`.

3. **@modelcontextprotocol/sdk** — используй `Client` из SDK. `zod` — peer dependency SDK, нужен в зависимостях. Не реализуй JSON-RPC вручную.

4. **onnxruntime-node** — модель all-MiniLM-L6-v2 (~90MB ONNX, 384 dimensions). Скачивать при первом запуске или указывать путь в конфиге.

5. **better-sqlite3** — synchronous API. Это НОРМАЛЬНО и by design. Не оборачивай в async.

6. **LLM inference в MMU Phase 3 PATH B** — HTTP POST к llama.cpp серверу. Для тестов — mock endpoint.

7. **Circuit Breaker** — Closed→Open (5 failures/60s) →Half-Open (after 30s) →Closed.

---

## Что НЕ делать

- Не меняй архитектуру (7 VTI actions, 4-phase MMU, TLB)
- Не добавляй фичи вне TVL_SPEC.md
- Не используй `any` (только `unknown` + type guards)
- Не пиши `console.log` — только pino
- Не хардкодь пути, порты, credentials — всё через config
- Не устанавливай пакеты вне package.json выше
- Не пропускай тесты

---

## КРИТЕРИИ ЗАВЕРШЕНИЯ ЗАДАНИЯ

### ⚠️ Задание считается выполненным ТОЛЬКО когда ВСЕ пункты ниже выполнены. Не раньше.

#### 1. Код написан полностью
- Все 12 фаз реализованы
- Все файлы из §2.4 TVL_SPEC.md существуют и содержат рабочий код
- Структура пакета соответствует спецификации

#### 2. Всё компилируется без ошибок
```bash
npx tsc --noEmit
# Ноль ошибок. Ноль warnings при strict: true.
```

#### 3. ВСЕ тесты проходят
```bash
npx vitest run
# ВСЕ тесты зелёные. Ноль failed. Ноль skipped (кроме test.skip с обоснованием).
```

#### 4. Покрытие тестами достаточное
```bash
npx vitest run --coverage
# Lines:      >= 80%
# Functions:  >= 80%
# Branches:   >= 70%
# Statements: >= 80%
```

#### 5. Unit тесты покрывают ВСЕ сценарии из §15.1 TVL_SPEC.md
- VTI Parser: valid/invalid/edge cases
- TLB: insert/lookup/evict/invalidate/persistence/stale
- MMU: каждая фаза изолированно
- Registry: register/unregister/hot-plug/template generation
- Chain Compiler: pattern detection/compilation/decay
- Auth: encrypt/decrypt/scoring/refresh
- Circuit Breaker: все state transitions

#### 6. Integration тесты покрывают ВСЕ сценарии из §15.2 TVL_SPEC.md
- Mock MCP сервер на Node.js (stdio) — spawn, tools/list, tools/call, result
- Mock MCP сервер на Python (stdio) — spawn, same flow
- Mock MCP сервер на Rust (stdio) — если есть rustc, иначе test.skip с TODO
- Full pipeline: VTI call → TLB miss → MMU → MCP call → result → TLB populated
- Повторный вызов → TLB hit → skip MMU
- Server crash → restart → recovery
- Auth flow: token expired → refresh → call succeeds
- Chain compilation после 10+ идентичных sequences

#### 7. Mock MCP серверы созданы и работают
- `test/fixtures/mock-mcp-server.ts` — TypeScript mock
- `test/fixtures/mock-mcp-server.py` — Python mock (initialize + tools/list + tools/call over stdio)
- Rust/Go mocks: если компилятор доступен — скомпилировать. Если нет — test.skip с TODO.

#### 8. CLI работает
```bash
npx tvl-core --help           # показывает все команды
npx tvl-core serve --help     # показывает опции serve
npx tvl-core status           # работает (пустой статус если нет серверов)
```

#### 9. README.md написан
- Что такое TVL (2-3 предложения)
- Установка
- Быстрый старт
- CLI reference
- Конфигурация

#### 10. Финальная проверка — чистая сборка с нуля
```bash
rm -rf node_modules dist
npm install
npm run build                 # tsc — ноль ошибок
npm test                      # vitest — все тесты проходят
npm run test:coverage         # покрытие выше порогов
npm run lint                  # tsc --noEmit — ноль ошибок
npx tvl-core --help           # CLI запускается
```

Все 5 команд выше должны пройти без единой ошибки. Если хоть одна падает — задание НЕ завершено. Исправь и перепроверь.

---

## Резюме

Код написан — это 30% работы.
Код компилируется — 40%.
Тесты проходят — 60%.
Coverage достаточный — 70%.
CLI работает, README написан — 85%.
Чистая сборка с нуля проходит — 100%.

**НЕ завершай задание** пока не прошёл пункт 10 (чистая сборка). Это финальный чеклист. Всё остальное — промежуточные шаги.

Если тест не проходит — исправь код.
Если сценарий из спецификации не покрыт — напиши тест.
Если runtime недоступен (Rust/Go compiler) — test.skip с TODO.

Приоритет: **рабочий протестированный код > красивый код без тестов**.
