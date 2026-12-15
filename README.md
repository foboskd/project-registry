# Реестр проектов

Веб-сервис для учёта проектов команды разработки. РП заводит проект и его работы с оценкой сроков в рабочих днях. Владелец проставляет по каждой работе фактическую и итоговую стоимость. Стоимости видит только владелец: сервер не отдаёт их РП ни в API, ни в журнале, ни в выгрузке Excel.

Требования к сервису описаны в [`openspec/`](openspec/) в формате OpenSpec.

## Состав

| Компонент | Технологии | Папка |
| --- | --- | --- |
| Интерфейс | Next.js 15 (App Router), React 19, Ant Design 5, TanStack Query | `apps/web` |
| API | NestJS 11, Drizzle ORM, PostgreSQL 16, class-validator, Swagger | `apps/api` |
| Файлы | MinIO (S3) или папка на диске | — |
| Вход | nginx: `/api` → API, остальное → интерфейс | `infra/nginx` |

## Установка на сервер

Нужны Docker и Docker Compose v2.

```bash
git clone <адрес репозитория> project-registry
cd project-registry
cp .env.example .env
nano .env                      # пароли БД и MinIO, первый администратор, порт
docker compose up -d --build
```

Сервис откроется на `http://<сервер>:8080` (порт задаёт `HTTP_PORT`). Войдите под `ADMIN_EMAIL` / `ADMIN_PASSWORD` и в разделе «Администрирование» заведите РП и владельцев.

При каждом старте контейнер API сам применяет миграции БД и начальные данные: шесть типов работ и первого администратора. Повторный запуск ничего не перезаписывает.

### HTTPS

Проще всего поставить сервис за существующий обратный прокси с TLS (nginx, Traefik, Caddy) и направить его на `HTTP_PORT`. После перехода на HTTPS включите в `.env` `COOKIE_SECURE=true` и перезапустите API.

### Обновление

```bash
git pull
docker compose up -d --build
```

### Резервные копии

```bash
# База данных
docker compose exec -T postgres pg_dump -U registry registry | gzip > backup-$(date +%F).sql.gz
# Файлы вложений (том MinIO)
docker run --rm -v project-registry_miniodata:/data -v "$PWD":/backup alpine \
  tar czf /backup/files-$(date +%F).tar.gz -C /data .
```

Восстановление БД: `gunzip -c backup.sql.gz | docker compose exec -T postgres psql -U registry registry`.

### Хранение файлов без MinIO

Если в `.env` указать `STORAGE_DRIVER=local`, файлы будут храниться в томе `files` контейнера API. Тогда из `docker-compose.yml` можно убрать сервис `minio`, его том и блок `minio` в `depends_on` у `api`.

## Разработка

Нужны Node.js 22, pnpm 10 и PostgreSQL 16.

```bash
pnpm install
createdb registry                 # или любая пустая БД

cd apps/api
export DATABASE_URL=postgres://user:pass@localhost:5432/registry
export ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=admin12345
export STORAGE_DRIVER=local       # файлы в apps/api/storage
pnpm db:migrate && pnpm db:seed
pnpm start:dev                    # API на :3001, Swagger на /api/docs

cd ../web
pnpm dev                          # интерфейс на :3000, /api проксируется на :3001
```

### Изменение схемы БД

1. Правите `apps/api/src/db/schema.ts`.
2. Выполняете `pnpm --filter api db:generate`: в `apps/api/drizzle/` появится SQL-миграция.
3. Коммитите миграцию вместе с кодом. На сервере она применится при старте контейнера.

### Тесты

E2E-тесты API проходят по сценариям из спецификации: права ролей, отсутствие стоимостей во всех GET-ответах и в Excel для РП, статусы, вложения, журнал.

```bash
createdb registry_test
TEST_DATABASE_URL=postgres://user:pass@localhost:5432/registry_test pnpm test
```

Тестовая БД пересоздаётся при каждом прогоне. CI в GitHub Actions (`.github/workflows/ci.yml`) запускает проверку типов, тесты, сборку и сборку Docker-образов.

## Как устроено скрытие стоимостей

- Денежные поля перечислены в одном месте: `apps/api/src/registry/visibility.ts`.
- Для роли PM сервер вообще не запрашивает эти колонки из БД (`taskColumns(role)` в `tasks.service.ts`) и не считает денежные итоги.
- Стоимость меняется только через `PUT /api/v1/tasks/:code/costs`, доступный роли OWNER. Если РП передаст поле стоимости в любом другом запросе, получит 403.
- Журнал (`audit.service.ts`) и Excel (`export.service.ts`) фильтруют те же поля по роли.

## Структура

```
apps/api/src/
  auth/        вход, сессии в БД, AuthProvider (сюда подключается SSO), guard ролей
  registry/    проекты, работы, стоимости, вложения, журнал, экспорт
  admin/       пользователи и справочник типов работ
  storage/     S3 и локальное хранилище файлов
  db/          схема Drizzle
apps/api/drizzle/   SQL-миграции
apps/api/test/      e2e-тесты
apps/web/src/
  app/         страницы: /login, /projects, /projects/new, /projects/[code], /admin
  components/  карточка проекта, таблица работ, карточка работы, вложения, история
openspec/      спецификация в формате OpenSpec
infra/nginx/   конфигурация входного прокси
```
