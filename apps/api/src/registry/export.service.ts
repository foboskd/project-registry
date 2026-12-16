import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import type { AuthUser } from '../auth/auth.decorators';
import { taskCode } from '../common/codes';
import type { ProjectStatus } from '../db/schema';
import type { ListProjectsQuery } from './dto';
import { ProjectsService } from './projects.service';
import { TasksService } from './tasks.service';
import { canSeeCosts } from './visibility';

export const STATUS_LABELS: Record<ProjectStatus, string> = {
  DRAFT: 'Черновик',
  PRICING: 'На оценке',
  PRICED: 'Оценён',
  IN_PROGRESS: 'В работе',
  DONE: 'Завершён',
};

const MONEY_FORMAT = '#,##0.00 "₽"';
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

function styleHeader(sheet: ExcelJS.Worksheet) {
  const header = sheet.getRow(1);
  header.font = { bold: true };
  header.alignment = { vertical: 'middle', wrapText: true };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
}

/**
 * Выгрузка в .xlsx. Колонки строятся по роли так же, как ответы API:
 * у РП в файле нет ни одной колонки со стоимостью.
 */
@Injectable()
export class ExportService {
  constructor(
    private readonly projects: ProjectsService,
    private readonly tasks: TasksService,
  ) {}

  async registry(q: ListProjectsQuery, user: AuthUser): Promise<Buffer> {
    const owner = canSeeCosts(user.role);
    const { items } = await this.projects.list(q, user, { all: true });

    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Реестр проектов');
    sheet.columns = [
      { header: 'Номер', key: 'code', width: 14 },
      { header: 'Наименование', key: 'name', width: 40 },
      { header: 'Статус', key: 'status', width: 14 },
      { header: 'РП', key: 'manager', width: 24 },
      { header: 'Владелец', key: 'owner', width: 24 },
      { header: 'Работ', key: 'tasksCount', width: 8 },
      { header: 'Срок план, раб. дни', key: 'plannedDays', width: 12 },
      { header: 'Срок факт, раб. дни', key: 'actualDays', width: 12 },
      ...(owner
        ? [
            { header: 'Фактическая стоимость', key: 'actualCost', width: 18, style: { numFmt: MONEY_FORMAT } },
            { header: 'Итоговая стоимость', key: 'finalCost', width: 18, style: { numFmt: MONEY_FORMAT } },
            { header: 'Оценено работ', key: 'priced', width: 10 },
            { header: 'Изменены после оценки', key: 'changed', width: 12 },
            { header: 'Документы подписаны заказчиком', key: 'signed', width: 14 },
            { header: 'Средства поступили, договор закрыт', key: 'paid', width: 14 },
          ]
        : []),
      { header: 'Обновлён', key: 'updatedAt', width: 18, style: { numFmt: 'dd.mm.yyyy hh:mm' } },
    ];
    for (const p of items) {
      sheet.addRow({
        code: p.code,
        name: p.name,
        status: STATUS_LABELS[p.status],
        manager: p.manager.fullName,
        owner: p.owner.fullName,
        tasksCount: p.totals.tasksCount,
        plannedDays: p.totals.plannedDays,
        actualDays: p.totals.actualDays,
        ...(owner
          ? {
              actualCost: num(p.totals.actualCost),
              finalCost: num(p.totals.finalCost),
              priced: `${p.totals.pricedTasksCount} из ${p.totals.tasksCount}`,
              changed: p.totals.changedAfterPricingCount,
              signed: p.customerSigned ? 'Да' : 'Нет',
              paid: p.paymentReceived ? 'Да' : 'Нет',
            }
          : {}),
        updatedAt: p.updatedAt,
      });
    }
    styleHeader(sheet);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  async project(code: string, user: AuthUser): Promise<Buffer> {
    const owner = canSeeCosts(user.role);
    const project = await this.projects.get(code, user);
    const rows = await this.tasks.rowsForProjects([project.id], user.role);
    const number = Number(project.code.slice(4));

    const wb = new ExcelJS.Workbook();
    const info = wb.addWorksheet('Проект');
    info.columns = [
      { header: 'Поле', key: 'k', width: 26 },
      { header: 'Значение', key: 'v', width: 70 },
    ];
    const infoRows: [string, unknown][] = [
      ['Номер', project.code],
      ['Наименование', project.name],
      ['Краткое описание', project.summary ?? ''],
      ['Статус', STATUS_LABELS[project.status]],
      ['РП', project.manager.fullName],
      ['Владелец', project.owner.fullName],
      ['Работ', project.totals.tasksCount],
      ['Срок план, раб. дни', project.totals.plannedDays],
      ['Срок факт, раб. дни', project.totals.actualDays],
    ];
    if (owner) {
      infoRows.push(
        ['Фактическая стоимость, ₽', num(project.totals.actualCost)],
        ['Итоговая стоимость, ₽', num(project.totals.finalCost)],
        ['Оценено работ', `${project.totals.pricedTasksCount} из ${project.totals.tasksCount}`],
        ['Договор', (project.documents?.contract ?? []).map((a) => a.title).join('\n')],
        ['Счёт', (project.documents?.invoice ?? []).map((a) => a.title).join('\n')],
        ['Документы подписаны заказчиком', project.customerSigned ? 'Да' : 'Нет'],
        ['Средства поступили, договор закрыт', project.paymentReceived ? 'Да' : 'Нет'],
      );
    }
    infoRows.push([
      'Постановка',
      project.attachments.map((a) => (a.kind === 'LINK' ? `${a.title}: ${a.url}` : a.title)).join('\n'),
    ]);
    for (const [k, v] of infoRows) info.addRow({ k, v });
    info.getColumn('v').alignment = { wrapText: true, vertical: 'top' };
    styleHeader(info);

    const sheet = wb.addWorksheet('Работы');
    sheet.columns = [
      { header: 'Номер', key: 'code', width: 16 },
      { header: 'Наименование', key: 'name', width: 40 },
      { header: 'Тип работ', key: 'type', width: 22 },
      { header: 'Срок план, раб. дни', key: 'planned', width: 12 },
      { header: 'Срок факт, раб. дни', key: 'actual', width: 12 },
      ...(owner
        ? [
            { header: 'Фактическая стоимость', key: 'actualCost', width: 18, style: { numFmt: MONEY_FORMAT } },
            { header: 'Итоговая стоимость', key: 'finalCost', width: 18, style: { numFmt: MONEY_FORMAT } },
            { header: 'Изменена после оценки', key: 'changed', width: 12 },
          ]
        : []),
      { header: 'Описание', key: 'description', width: 60 },
    ];
    for (const r of rows as Array<Record<string, unknown>>) {
      sheet.addRow({
        code: taskCode(number, r.number as number),
        name: r.name,
        type: r.workTypeName,
        planned: r.plannedDays,
        actual: r.actualDays,
        ...(owner
          ? {
              actualCost: num(r.actualCost),
              finalCost: num(r.finalCost),
              changed: r.changedAfterPricing ? 'да' : '',
            }
          : {}),
        description: r.description ?? '',
      });
    }
    const total = sheet.addRow({
      code: 'Итого',
      planned: project.totals.plannedDays,
      actual: project.totals.actualDays,
      ...(owner
        ? { actualCost: num(project.totals.actualCost), finalCost: num(project.totals.finalCost) }
        : {}),
    });
    total.font = { bold: true };
    styleHeader(sheet);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}
