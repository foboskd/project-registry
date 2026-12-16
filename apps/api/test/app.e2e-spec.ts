/**
 * Сквозные тесты API по сценариям спецификации (REQ-01…REQ-13).
 * Нужна пустая тестовая БД: TEST_DATABASE_URL (по умолчанию registry_test на localhost).
 * Схема пересоздаётся перед прогоном.
 */
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://registry:registry@localhost:5432/registry_test';
process.env.STORAGE_DRIVER = 'local';
process.env.LOCAL_STORAGE_DIR = require('node:path').join(require('node:os').tmpdir(), `reg-e2e-${process.pid}`);
process.env.MAX_UPLOAD_MB = '1';
process.env.ADMIN_EMAIL = 'admin@test.local';
process.env.ADMIN_PASSWORD = 'admin-password';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import ExcelJS from 'exceljs';
import { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { runMigrations } from '../src/migrate';
import { runSeed } from '../src/seed';

type Agent = ReturnType<typeof request.agent>;

/** Любой ключ, похожий на деньги, в любом месте ответа. */
const COST_KEY = /cost|changedAfterPricing|pricedTasksCount/i;
function findCostKeys(value: unknown, path = '$'): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => findCostKeys(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => [
      ...(COST_KEY.test(k) ? [`${path}.${k}`] : []),
      ...findCostKeys(v, `${path}.${k}`),
    ]);
  }
  return [];
}

function binaryParser(res: request.Response, cb: (err: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}

async function xlsxHeaders(buf: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const headers: string[] = [];
  wb.eachSheet((s) => s.getRow(1).eachCell((c) => headers.push(String(c.value))));
  const values: string[] = [];
  wb.eachSheet((s) => s.eachRow((r) => r.eachCell((c) => values.push(String(c.value)))));
  return { headers, values };
}

describe('Реестр проектов API (e2e)', () => {
  let app: INestApplication;
  let server: ReturnType<INestApplication['getHttpServer']>;
  let admin: Agent;
  let pm: Agent;
  let owner: Agent;
  const ids: Record<string, string> = {};
  let backendTypeId: string;
  let frontendTypeId: string;

  async function login(email: string, password: string) {
    const agent = request.agent(server);
    await agent.post('/api/v1/auth/login').send({ email, password }).expect(200);
    return agent;
  }

  beforeAll(async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    await pool.query('DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;');
    await pool.end();
    await runMigrations();
    await runSeed();

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await configureApp(app);
    await app.init();
    server = app.getHttpServer();

    admin = await login('admin@test.local', 'admin-password');
    for (const [key, role, name] of [
      ['pm', 'PM', 'Пётр РП'],
      ['pm2', 'PM', 'Павел РП'],
      ['owner', 'OWNER', 'Ольга Владелец'],
    ] as const) {
      const res = await admin
        .post('/api/v1/admin/users')
        .send({ email: `${key}@test.local`, fullName: name, role, password: 'password123' })
        .expect(201);
      ids[key] = res.body.id;
    }
    pm = await login('pm@test.local', 'password123');
    owner = await login('owner@test.local', 'password123');

    const types = await pm.get('/api/v1/work-types').expect(200);
    expect(types.body.items).toHaveLength(6);
    backendTypeId = types.body.items.find((t: { code: string }) => t.code === 'backend').id;
    frontendTypeId = types.body.items.find((t: { code: string }) => t.code === 'frontend').id;
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('REQ-01 вход', () => {
    it('без сессии — 401', async () => {
      await request(server).get('/api/v1/projects').expect(401);
    });

    it('неверный пароль — 401, после 5 неудач — 429', async () => {
      for (let i = 0; i < 5; i++) {
        await request(server)
          .post('/api/v1/auth/login')
          .send({ email: 'nobody@test.local', password: 'x' })
          .expect(401);
      }
      await request(server)
        .post('/api/v1/auth/login')
        .send({ email: 'nobody@test.local', password: 'x' })
        .expect(429);
    });

    it('me возвращает роль', async () => {
      const res = await pm.get('/api/v1/auth/me').expect(200);
      expect(res.body).toMatchObject({ email: 'pm@test.local', role: 'PM' });
    });

    it('РП не попадает в администрирование', async () => {
      await pm.get('/api/v1/admin/users').expect(403);
    });

    it('отключённый пользователь теряет сессию со следующего запроса', async () => {
      const res = await admin
        .post('/api/v1/admin/users')
        .send({ email: 'temp@test.local', fullName: 'Временный', role: 'PM', password: 'password123' })
        .expect(201);
      const temp = await login('temp@test.local', 'password123');
      await temp.get('/api/v1/projects').expect(200);
      await admin.patch(`/api/v1/admin/users/${res.body.id}`).send({ isActive: false }).expect(200);
      await temp.get('/api/v1/projects').expect(401);
    });
  });

  describe('REQ-04 создание проекта', () => {
    it('РП без владельца — 400', async () => {
      const res = await pm.post('/api/v1/projects').send({ name: 'Без владельца' }).expect(400);
      expect(res.body.code).toBe('OWNER_REQUIRED');
    });

    it('пустое наименование — 400', async () => {
      await pm.post('/api/v1/projects').send({ name: '  ', ownerId: ids.owner }).expect(400);
    });

    it('РП создаёт проект: номер PRJ-000001, черновик, РП — он сам', async () => {
      const res = await pm
        .post('/api/v1/projects')
        .send({ name: 'Портал поставщика', summary: 'Личный кабинет', ownerId: ids.owner })
        .expect(201);
      expect(res.body).toMatchObject({
        code: 'PRJ-000001',
        status: 'DRAFT',
        manager: { id: ids.pm },
        owner: { id: ids.owner },
      });
    });

    it('владелец создаёт проект: РП обязателен и должен иметь роль PM', async () => {
      await owner.post('/api/v1/projects').send({ name: 'Проект владельца' }).expect(400);
      await owner
        .post('/api/v1/projects')
        .send({ name: 'Проект владельца', managerId: ids.owner })
        .expect(400);
      const res = await owner
        .post('/api/v1/projects')
        .send({ name: 'Проект владельца', managerId: ids.pm2 })
        .expect(201);
      expect(res.body).toMatchObject({ code: 'PRJ-000002', owner: { id: ids.owner }, manager: { id: ids.pm2 } });
    });

    it('администратор проекты не создаёт', async () => {
      await admin.post('/api/v1/projects').send({ name: 'X', ownerId: ids.owner }).expect(403);
    });
  });

  describe('REQ-05, REQ-07, REQ-08 карточки и работы', () => {
    it('несуществующий номер — 404', async () => {
      await pm.get('/api/v1/projects/PRJ-999999').expect(404);
      await pm.get('/api/v1/projects/garbage').expect(404);
    });

    it('РП добавляет работы с номерами PRJ-000001-01…', async () => {
      const a = await pm
        .post('/api/v1/projects/PRJ-000001/tasks')
        .send({ name: 'API реестра', workTypeId: backendTypeId, plannedHours: 5 })
        .expect(201);
      const b = await pm
        .post('/api/v1/projects/PRJ-000001/tasks')
        .send({ name: 'Экран реестра', workTypeId: frontendTypeId, plannedHours: 3 })
        .expect(201);
      expect(a.body.code).toBe('PRJ-000001-01');
      expect(b.body.code).toBe('PRJ-000001-02');
      expect(b.body.project).toEqual({ code: 'PRJ-000001', name: 'Портал поставщика' });
    });

    it('плановый срок в часах — число больше 0, не больше двух знаков после запятой', async () => {
      await pm
        .post('/api/v1/projects/PRJ-000001/tasks')
        .send({ name: 'X', workTypeId: backendTypeId, plannedHours: 0 })
        .expect(400);
      await pm
        .post('/api/v1/projects/PRJ-000001/tasks')
        .send({ name: 'X', workTypeId: backendTypeId, plannedHours: 1.555 })
        .expect(400);
      await pm
        .post('/api/v1/projects/PRJ-000001/tasks')
        .send({ name: 'X', workTypeId: backendTypeId, plannedHours: 'много' })
        .expect(400);
    });

    it('выключенный тип работ нельзя выбрать', async () => {
      const wt = await admin
        .post('/api/v1/admin/work-types')
        .send({ code: 'qa', name: 'Тестировщик', sortOrder: 70 })
        .expect(201);
      await admin.patch(`/api/v1/admin/work-types/${wt.body.id}`).send({ isActive: false }).expect(200);
      const list = await pm.get('/api/v1/work-types').expect(200);
      expect(list.body.items.map((t: { code: string }) => t.code)).not.toContain('qa');
      await pm
        .post('/api/v1/projects/PRJ-000001/tasks')
        .send({ name: 'QA', workTypeId: wt.body.id, plannedHours: 2 })
        .expect(400);
    });

    it('порядок работ меняется', async () => {
      const list = await pm.get('/api/v1/projects/PRJ-000001/tasks').expect(200);
      const reversed = list.body.items.map((t: { id: string }) => t.id).reverse();
      const res = await pm
        .patch('/api/v1/projects/PRJ-000001/tasks/reorder')
        .send({ ids: reversed })
        .expect(200);
      expect(res.body.items.map((t: { code: string }) => t.code)).toEqual(['PRJ-000001-02', 'PRJ-000001-01']);
      await pm.patch('/api/v1/projects/PRJ-000001/tasks/reorder').send({ ids: [reversed[0]] }).expect(400);
    });

    it('поиск по номеру и по наименованию', async () => {
      const byCode = await pm.get('/api/v1/projects?search=PRJ-000002').expect(200);
      expect(byCode.body.items.map((p: { code: string }) => p.code)).toEqual(['PRJ-000002']);
      const byName = await pm.get('/api/v1/projects?search=портал').expect(200);
      expect(byName.body.items.map((p: { code: string }) => p.code)).toEqual(['PRJ-000001']);
    });
  });

  describe('REQ-02 стоимости скрыты от РП', () => {
    it('РП не может передать стоимость: 403', async () => {
      await pm
        .post('/api/v1/projects/PRJ-000001/tasks')
        .send({ name: 'X', workTypeId: backendTypeId, plannedHours: 1, finalCost: '100.00' })
        .expect(403);
      const task = await pm.get('/api/v1/tasks/PRJ-000001-01').expect(200);
      await pm
        .patch('/api/v1/tasks/PRJ-000001-01')
        .send({ version: task.body.version, finalCost: '100.00' })
        .expect(403);
      await pm.put('/api/v1/tasks/PRJ-000001-01/costs').send({ version: 1, finalCost: '1.00' }).expect(403);
    });

    it('владелец меняет стоимость только через /costs', async () => {
      const task = await owner.get('/api/v1/tasks/PRJ-000001-01').expect(200);
      const res = await owner
        .patch('/api/v1/tasks/PRJ-000001-01')
        .send({ version: task.body.version, finalCost: '100.00' })
        .expect(400);
      expect(res.body.code).toBe('USE_COSTS_ENDPOINT');
    });

    it('сортировка и фильтр по стоимости — 400', async () => {
      await pm.get('/api/v1/projects?sort=finalCost:desc').expect(400);
      await pm.get('/api/v1/projects?finalCost=1').expect(400);
    });
  });

  describe('REQ-09, REQ-10 ввод стоимостей и итоги', () => {
    it('некорректные суммы не сохраняются', async () => {
      const t = await owner.get('/api/v1/tasks/PRJ-000001-01').expect(200);
      for (const bad of ['-5', '1234567890123', '12.345', 'abc']) {
        await owner
          .put('/api/v1/tasks/PRJ-000001-01/costs')
          .send({ version: t.body.version, finalCost: bad })
          .expect(400);
      }
    });

    it('владелец вводит стоимость, итоги пересчитываются', async () => {
      const t = await owner.get('/api/v1/tasks/PRJ-000001-01').expect(200);
      const res = await owner
        .put('/api/v1/tasks/PRJ-000001-01/costs')
        .send({ version: t.body.version, actualCost: '98000', finalCost: '125000' })
        .expect(200);
      expect(res.body).toMatchObject({ actualCost: '98000.00', finalCost: '125000.00' });
      const project = await owner.get('/api/v1/projects/PRJ-000001').expect(200);
      expect(project.body.totals).toEqual({
        tasksCount: 2,
        plannedHours: 8,
        actualHours: 0,
        actualCost: '98000.00',
        finalCost: '125000.00',
        pricedTasksCount: 1,
        changedAfterPricingCount: 0,
      });
    });

    it('устаревшая версия — 409', async () => {
      const res = await owner
        .put('/api/v1/tasks/PRJ-000001-01/costs')
        .send({ version: 1, finalCost: '1.00' })
        .expect(409);
      expect(res.body.code).toBe('VERSION_CONFLICT');
    });
  });

  describe('Правка работы после оценки', () => {
    it('РП меняет плановый срок оценённой работы → отметка видна только владельцу', async () => {
      const t = await pm.get('/api/v1/tasks/PRJ-000001-01').expect(200);
      await pm
        .patch('/api/v1/tasks/PRJ-000001-01')
        .send({ version: t.body.version, plannedHours: 7 })
        .expect(200);
      const forOwner = await owner.get('/api/v1/tasks/PRJ-000001-01').expect(200);
      expect(forOwner.body.changedAfterPricing).toBe(true);
      const registry = await owner.get('/api/v1/projects').expect(200);
      const p1 = registry.body.items.find((p: { code: string }) => p.code === 'PRJ-000001');
      expect(p1.totals.changedAfterPricingCount).toBe(1);
    });

    it('правка фактического срока отметку не ставит', async () => {
      const t = await pm.get('/api/v1/tasks/PRJ-000001-02').expect(200);
      await pm.patch('/api/v1/tasks/PRJ-000001-02').send({ version: t.body.version, actualHours: 2 }).expect(200);
      const forOwner = await owner.get('/api/v1/tasks/PRJ-000001-02').expect(200);
      expect(forOwner.body.changedAfterPricing).toBe(false);
    });

    it('«Оценка актуальна» снимает отметку', async () => {
      const res = await owner.post('/api/v1/tasks/PRJ-000001-01/confirm-pricing').expect(200);
      expect(res.body.changedAfterPricing).toBe(false);
    });
  });

  describe('REQ-12 вложения', () => {
    let fileId: string;

    it('файл к проекту загружается и скачивается', async () => {
      const res = await pm
        .post('/api/v1/projects/PRJ-000001/attachments')
        .attach('file', Buffer.from('техническое задание'), 'ТЗ.txt')
        .expect(201);
      expect(res.body).toMatchObject({ kind: 'FILE', fileName: 'ТЗ.txt', title: 'ТЗ.txt' });
      fileId = res.body.id;
      const dl = await owner
        .get(`/api/v1/attachments/${fileId}/download`)
        .buffer(true)
        .parse(binaryParser)
        .expect(200);
      expect((dl.body as Buffer).toString('utf8')).toBe('техническое задание');
      expect(dl.headers['content-disposition']).toContain("filename*=UTF-8''%D0%A2%D0%97.txt");
    });

    it('ссылка к проекту — только http(s)', async () => {
      await pm.post('/api/v1/projects/PRJ-000001/attachments').send({ url: 'confluence/page' }).expect(400);
      const res = await pm
        .post('/api/v1/projects/PRJ-000001/attachments')
        .send({ url: 'https://wiki.example.com/spec', title: 'Спека в wiki' })
        .expect(201);
      expect(res.body).toMatchObject({ kind: 'LINK', title: 'Спека в wiki' });
    });

    it('к работе — только файлы', async () => {
      await pm
        .post('/api/v1/tasks/PRJ-000001-01/attachments')
        .send({ url: 'https://example.com' })
        .expect(400);
      await pm
        .post('/api/v1/tasks/PRJ-000001-01/attachments')
        .attach('file', Buffer.from('макет'), 'mockup.png')
        .expect(201);
      const list = await pm.get('/api/v1/projects/PRJ-000001/tasks').expect(200);
      const t1 = list.body.items.find((t: { code: string }) => t.code === 'PRJ-000001-01');
      expect(t1.attachmentsCount).toBe(1);
    });

    it('исполняемые файлы и файлы больше лимита отклоняются', async () => {
      await pm
        .post('/api/v1/projects/PRJ-000001/attachments')
        .attach('file', Buffer.from('MZ'), 'setup.exe')
        .expect(400);
      const res = await pm
        .post('/api/v1/projects/PRJ-000001/attachments')
        .attach('file', Buffer.alloc(1.5 * 1024 * 1024), 'big.bin')
        .expect(413);
      expect(res.body.code).toBe('FILE_TOO_LARGE');
    });

    it('вложение удаляется', async () => {
      await pm.delete(`/api/v1/attachments/${fileId}`).expect(204);
      await pm.get(`/api/v1/attachments/${fileId}/download`).expect(404);
    });
  });

  describe('REQ-02 полный обход GET-эндпоинтов под РП', () => {
    it('ни в одном ответе нет денежных ключей', async () => {
      const urls = [
        '/api/v1/projects',
        '/api/v1/projects?status=DRAFT',
        '/api/v1/projects/PRJ-000001',
        '/api/v1/projects/PRJ-000001/tasks',
        '/api/v1/projects/PRJ-000001/history',
        '/api/v1/tasks/PRJ-000001-01',
        '/api/v1/tasks/PRJ-000001-01/history',
      ];
      for (const url of urls) {
        const res = await pm.get(url).expect(200);
        expect({ url, keys: findCostKeys(res.body) }).toEqual({ url, keys: [] });
      }
      // А у владельца те же ответы денежные поля содержат.
      const ownerTask = await owner.get('/api/v1/tasks/PRJ-000001-01').expect(200);
      expect(findCostKeys(ownerTask.body).length).toBeGreaterThan(0);
      const ownerHistory = await owner.get('/api/v1/projects/PRJ-000001/history').expect(200);
      expect(ownerHistory.body.items.some((e: { field: string }) => e.field === 'finalCost')).toBe(true);
    });

    it('в Excel-выгрузке РП нет колонок и сумм стоимости', async () => {
      for (const url of ['/api/v1/projects/export', '/api/v1/projects/PRJ-000001/export']) {
        const pmFile = await pm.get(url).buffer(true).parse(binaryParser).expect(200);
        const pmXlsx = await xlsxHeaders(pmFile.body);
        expect(pmXlsx.headers.join('|')).not.toMatch(/стоимост|оценен/i);
        expect(pmXlsx.values.join('|')).not.toContain('125000');

        const ownerFile = await owner.get(url).buffer(true).parse(binaryParser).expect(200);
        const ownerXlsx = await xlsxHeaders(ownerFile.body);
        expect(ownerXlsx.headers.join('|')).toMatch(/Итоговая стоимость/);
      }
    });
  });

  describe('REQ-11 статусы', () => {
    it('пустой проект нельзя передать на оценку', async () => {
      const res = await owner
        .post('/api/v1/projects/PRJ-000002/transitions')
        .send({ to: 'PRICING' })
        .expect(409);
      expect(res.body.code).toBe('NO_TASKS');
    });

    it('РП передаёт на оценку; РП не может отметить «Оценён»', async () => {
      const res = await pm.post('/api/v1/projects/PRJ-000001/transitions').send({ to: 'PRICING' }).expect(200);
      expect(res.body.status).toBe('PRICING');
      expect(res.body.allowedTransitions).toEqual(['CANCELLED']);
      await pm.post('/api/v1/projects/PRJ-000001/transitions').send({ to: 'PRICED' }).expect(403);
    });

    it('«Оценён» запрещён, пока есть работы без итоговой стоимости', async () => {
      const res = await owner
        .post('/api/v1/projects/PRJ-000001/transitions')
        .send({ to: 'PRICED' })
        .expect(409);
      expect(res.body.code).toBe('UNPRICED_TASKS');
      expect(res.body.details.tasks.map((t: { code: string }) => t.code)).toEqual(['PRJ-000001-02']);
    });

    it('недопустимый переход — 409', async () => {
      await owner.post('/api/v1/projects/PRJ-000001/transitions').send({ to: 'DONE' }).expect(409);
    });

    it('полный цикл до «Завершён», после — только чтение', async () => {
      const t2 = await owner.get('/api/v1/tasks/PRJ-000001-02').expect(200);
      await owner
        .put('/api/v1/tasks/PRJ-000001-02/costs')
        .send({ version: t2.body.version, finalCost: '60000' })
        .expect(200);
      await owner.post('/api/v1/projects/PRJ-000001/transitions').send({ to: 'PRICED' }).expect(200);
      await pm.post('/api/v1/projects/PRJ-000001/transitions').send({ to: 'IN_PROGRESS' }).expect(403);
      await owner.post('/api/v1/projects/PRJ-000001/transitions').send({ to: 'IN_PROGRESS' }).expect(200);
      await pm.post('/api/v1/projects/PRJ-000001/transitions').send({ to: 'DONE' }).expect(200);

      const p = await pm.get('/api/v1/projects/PRJ-000001').expect(200);
      const res = await pm
        .patch('/api/v1/projects/PRJ-000001')
        .send({ version: p.body.version, name: 'Новое имя' })
        .expect(409);
      expect(res.body.code).toBe('PROJECT_DONE');
      await pm
        .post('/api/v1/projects/PRJ-000001/tasks')
        .send({ name: 'X', workTypeId: backendTypeId, plannedHours: 1 })
        .expect(409);
    });
  });

  describe('Документы и отметки владельца (договор, счёт, подписание, оплата)', () => {
    const OWNER_DOC_KEY = /^(documents|customerSigned|paymentReceived)$/;
    const findDocKeys = (value: unknown, path = '$'): string[] => {
      if (Array.isArray(value)) return value.flatMap((v, i) => findDocKeys(v, `${path}[${i}]`));
      if (value && typeof value === 'object') {
        return Object.entries(value).flatMap(([k, v]) => [
          ...(OWNER_DOC_KEY.test(k) ? [`${path}.${k}`] : []),
          ...findDocKeys(v, `${path}.${k}`),
        ]);
      }
      return [];
    };
    let contractId: string;

    it('владелец прикладывает договор и счёт даже к завершённому проекту', async () => {
      const c = await owner
        .post('/api/v1/projects/PRJ-000001/documents/contract')
        .attach('file', Buffer.from('договор'), 'Договор №15.pdf')
        .expect(201);
      expect(c.body).toMatchObject({ category: 'CONTRACT', fileName: 'Договор №15.pdf' });
      contractId = c.body.id;
      await owner
        .post('/api/v1/projects/PRJ-000001/documents/invoice')
        .attach('file', Buffer.from('счёт'), 'Счёт 42.pdf')
        .expect(201);
      await owner.post('/api/v1/projects/PRJ-000001/documents/act').attach('file', Buffer.from('x'), 'a.pdf').expect(404);
      await owner.post('/api/v1/projects/PRJ-000001/documents/invoice').send({ url: 'https://x.ru' }).expect(400);

      const p = await owner.get('/api/v1/projects/PRJ-000001').expect(200);
      expect(p.body.documents.contract.map((a: { title: string }) => a.title)).toEqual(['Договор №15.pdf']);
      expect(p.body.documents.invoice.map((a: { title: string }) => a.title)).toEqual(['Счёт 42.pdf']);
      // В постановку документы владельца не попадают.
      expect(p.body.attachments.some((a: { title: string }) => a.title === 'Договор №15.pdf')).toBe(false);
      expect(p.body).toMatchObject({ customerSigned: false, paymentReceived: false });
    });

    it('владелец ставит отметки; версия карточки не меняется', async () => {
      const before = await owner.get('/api/v1/projects/PRJ-000001').expect(200);
      const res = await owner
        .patch('/api/v1/projects/PRJ-000001/doc-status')
        .send({ customerSigned: true })
        .expect(200);
      expect(res.body).toMatchObject({ customerSigned: true, paymentReceived: false, version: before.body.version });
      await owner.patch('/api/v1/projects/PRJ-000001/doc-status').send({ paymentReceived: 'да' }).expect(400);
      await owner.patch('/api/v1/projects/PRJ-000001/doc-status').send({ paymentReceived: true }).expect(200);
      const list = await owner.get('/api/v1/projects').expect(200);
      expect(list.body.items[0]).toMatchObject({ customerSigned: true, paymentReceived: true });
      const history = await owner.get('/api/v1/projects/PRJ-000001/history').expect(200);
      const fields = history.body.items.map((e: { field: string }) => e.field);
      for (const f of ['contract', 'invoice', 'customerSigned', 'paymentReceived']) expect(fields).toContain(f);
    });

    it('РП документов и отметок не видит и менять не может', async () => {
      for (const url of [
        '/api/v1/projects',
        '/api/v1/projects/PRJ-000001',
        '/api/v1/projects/PRJ-000001/history',
      ]) {
        const res = await pm.get(url).expect(200);
        expect({ url, keys: findDocKeys(res.body) }).toEqual({ url, keys: [] });
        expect(JSON.stringify(res.body)).not.toMatch(/Договор №15|Счёт 42/);
      }
      await pm.get(`/api/v1/attachments/${contractId}/download`).expect(404);
      await pm.delete(`/api/v1/attachments/${contractId}`).expect(404);
      await pm.patch('/api/v1/projects/PRJ-000001/doc-status').send({ customerSigned: false }).expect(403);
      await pm
        .post('/api/v1/projects/PRJ-000001/documents/contract')
        .attach('file', Buffer.from('x'), 'x.pdf')
        .expect(403);
      const file = await pm.get('/api/v1/projects/PRJ-000001/export').buffer(true).parse(binaryParser).expect(200);
      const xlsx = await xlsxHeaders(file.body);
      expect(xlsx.values.join('|')).not.toMatch(/Договор|Счёт|подписаны|поступили/);
    });

    it('владелец скачивает и удаляет договор', async () => {
      const dl = await owner
        .get(`/api/v1/attachments/${contractId}/download`)
        .buffer(true)
        .parse(binaryParser)
        .expect(200);
      expect((dl.body as Buffer).toString('utf8')).toBe('договор');
      await owner.delete(`/api/v1/attachments/${contractId}`).expect(204);
      const p = await owner.get('/api/v1/projects/PRJ-000001').expect(200);
      expect(p.body.documents.contract).toEqual([]);
    });
  });

  describe('REQ-06 удаление проекта', () => {
    it('РП и владелец удаляют только черновик', async () => {
      await pm.delete('/api/v1/projects/PRJ-000001').expect(409);
      await owner.delete('/api/v1/projects/PRJ-000001').expect(409);
      await pm.delete('/api/v1/projects/PRJ-000002').expect(204);
      await pm.get('/api/v1/projects/PRJ-000002').expect(404);
      const list = await pm.get('/api/v1/projects').expect(200);
      expect(list.body.items.map((p: { code: string }) => p.code)).toEqual(['PRJ-000001']);
    });
  });

  describe('REQ-13 журнал', () => {
    it('фиксирует создание, правки, статусы и вложения с автором', async () => {
      const res = await owner.get('/api/v1/projects/PRJ-000001/history').expect(200);
      const fields = new Set(res.body.items.map((e: { field: string }) => e.field));
      for (const f of ['created', 'status', 'plannedHours', 'attachment', 'finalCost', 'changedAfterPricing']) {
        expect(fields).toContain(f);
      }
      const planned = res.body.items.find((e: { field: string }) => e.field === 'plannedHours');
      expect(planned).toMatchObject({ oldValue: '5', newValue: '7', user: { fullName: 'Пётр РП' } });
    });
  });

  describe('Отмена, корзина и «Ждут моего действия»', () => {
    it('дробные часы сохраняются и суммируются', async () => {
      const p = await pm
        .post('/api/v1/projects')
        .send({ name: 'Отменяемый проект', ownerId: ids.owner })
        .expect(201);
      expect(p.body.code).toBe('PRJ-000003');
      const t = await pm
        .post('/api/v1/projects/PRJ-000003/tasks')
        .send({ name: 'Аналитика', workTypeId: backendTypeId, plannedHours: 1.5 })
        .expect(201);
      expect(t.body.plannedHours).toBe(1.5);
      await pm
        .post('/api/v1/projects/PRJ-000003/tasks')
        .send({ name: 'Созвон', workTypeId: backendTypeId, plannedHours: 0.25 })
        .expect(201);
      const card = await pm.get('/api/v1/projects/PRJ-000003').expect(200);
      expect(card.body.totals.plannedHours).toBe(1.75);
    });

    it('владельцу приходит проект на оценку, РП — возвращённый черновик', async () => {
      await pm.post('/api/v1/projects/PRJ-000003/transitions').send({ to: 'PRICING' }).expect(200);
      const ownerInbox = await owner.get('/api/v1/inbox').expect(200);
      expect(ownerInbox.body.items).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: 'PRJ-000003', action: 'Проставить стоимости' })]),
      );
      await owner.post('/api/v1/projects/PRJ-000003/transitions').send({ to: 'DRAFT' }).expect(200);
      const pmInbox = await pm.get('/api/v1/inbox').expect(200);
      expect(pmInbox.body.items).toEqual([
        expect.objectContaining({ code: 'PRJ-000003', action: 'Доработать проект' }),
      ]);
      const adminInbox = await admin.get('/api/v1/inbox').expect(200);
      expect(adminInbox.body).toEqual({ items: [], total: 0 });
    });

    it('отмена требует причину, после отмены — только чтение', async () => {
      const res = await pm.post('/api/v1/projects/PRJ-000003/transitions').send({ to: 'CANCELLED' }).expect(400);
      expect(res.body.code).toBe('CANCEL_REASON_REQUIRED');
      await pm.post('/api/v1/projects/PRJ-000003/transitions').send({ to: 'CANCELLED', reason: '   ' }).expect(400);
      const ok = await pm
        .post('/api/v1/projects/PRJ-000003/transitions')
        .send({ to: 'CANCELLED', reason: 'Заказчик выбрал другого подрядчика' })
        .expect(200);
      expect(ok.body).toMatchObject({ status: 'CANCELLED', cancelReason: 'Заказчик выбрал другого подрядчика' });
      expect(ok.body.allowedTransitions).toEqual([]);
      const edit = await pm
        .patch('/api/v1/projects/PRJ-000003')
        .send({ version: ok.body.version, name: 'Новое' })
        .expect(409);
      expect(edit.body.code).toBe('PROJECT_CANCELLED');
      const list = await pm.get('/api/v1/projects?status=CANCELLED').expect(200);
      expect(list.body.items.map((p: { code: string }) => p.code)).toEqual(['PRJ-000003']);
      await pm.post('/api/v1/projects/PRJ-000001/transitions').send({ to: 'CANCELLED', reason: 'x' }).expect(409);
    });

    it('вернуть отменённый проект в черновик может только владелец', async () => {
      await pm.post('/api/v1/projects/PRJ-000003/transitions').send({ to: 'DRAFT' }).expect(403);
      const res = await owner.post('/api/v1/projects/PRJ-000003/transitions').send({ to: 'DRAFT' }).expect(200);
      expect(res.body).toMatchObject({ status: 'DRAFT', cancelReason: null });
      const history = await pm.get('/api/v1/projects/PRJ-000003/history').expect(200);
      expect(history.body.items).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'cancelReason', newValue: 'Заказчик выбрал другого подрядчика' })]),
      );
    });

    it('администратор удаляет проект в любом статусе; корзина, восстановление и окончательное удаление', async () => {
      const done = await admin.get('/api/v1/projects/PRJ-000001').expect(200);
      expect(done.body).toMatchObject({ status: 'DONE', canDelete: true });
      await admin.delete('/api/v1/projects/PRJ-000001').expect(204);
      await pm.get('/api/v1/projects/PRJ-000001').expect(404);
      await owner.delete('/api/v1/projects/PRJ-000003').expect(204);

      await pm.get('/api/v1/admin/trash').expect(403);
      const trash = await admin.get('/api/v1/admin/trash').expect(200);
      expect(trash.body.items.map((p: { code: string }) => p.code).sort()).toEqual([
        'PRJ-000001',
        'PRJ-000002',
        'PRJ-000003',
      ]);
      expect(trash.body.items.find((p: { code: string }) => p.code === 'PRJ-000003').deletedBy).toBe('Ольга Владелец');

      await admin.post('/api/v1/admin/trash/PRJ-000001/restore').expect(204);
      const back = await pm.get('/api/v1/projects/PRJ-000001').expect(200);
      expect(back.body.status).toBe('DONE');
      await admin.delete('/api/v1/admin/trash/PRJ-000001').expect(404);

      await admin.delete('/api/v1/admin/trash/PRJ-000003').expect(204);
      const after = await admin.get('/api/v1/admin/trash').expect(200);
      expect(after.body.items.map((p: { code: string }) => p.code)).toEqual(['PRJ-000002']);
    });
  });
});
