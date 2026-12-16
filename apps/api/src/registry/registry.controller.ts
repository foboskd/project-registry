import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser, Roles, type AuthUser } from '../auth/auth.decorators';
import { notFound } from '../common/errors';
import {
  AttachmentsService,
  DOC_CATEGORIES,
  maxUploadBytes,
  type DocKind,
  type UploadedFile as File,
} from './attachments.service';
import {
  AddAttachmentDto,
  CreateProjectDto,
  CreateTaskDto,
  ListProjectsQuery,
  ReorderTasksDto,
  SetDocStatusDto,
  SetCostsDto,
  TransitionDto,
  UpdateProjectDto,
  UpdateTaskDto,
} from './dto';
import { ExportService } from './export.service';
import { ProjectsService } from './projects.service';
import { TasksService } from './tasks.service';
import { InboxService, TrashService } from './workflow.service';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function sendFile(res: Response, buffer: Buffer, fileName: string, mime: string) {
  res.setHeader('Content-Type', mime);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${fileName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
  );
  res.send(buffer);
}

const fileUpload = () => FileInterceptor('file', { limits: { fileSize: maxUploadBytes() } });

@ApiTags('projects')
@Controller('projects')
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly tasks: TasksService,
    private readonly attachments: AttachmentsService,
    private readonly exporter: ExportService,
  ) {}

  @Get()
  list(@Query() q: ListProjectsQuery, @CurrentUser() user: AuthUser) {
    return this.projects.list(q, user);
  }

  @Get('export')
  async exportRegistry(
    @Query() q: ListProjectsQuery,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
  ) {
    const date = new Date().toISOString().slice(0, 10);
    sendFile(res, await this.exporter.registry(q, user), `Реестр проектов ${date}.xlsx`, XLSX);
  }

  @Post()
  @Roles('PM', 'OWNER')
  create(@Body() dto: CreateProjectDto, @CurrentUser() user: AuthUser) {
    return this.projects.create(dto, user);
  }

  @Get(':code')
  get(@Param('code') code: string, @CurrentUser() user: AuthUser) {
    return this.projects.get(code, user);
  }

  @Get(':code/export')
  async exportProject(
    @Param('code') code: string,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
  ) {
    const buffer = await this.exporter.project(code, user);
    sendFile(res, buffer, `${code.toUpperCase()}.xlsx`, XLSX);
  }

  @Patch(':code')
  @Roles('PM', 'OWNER')
  update(@Param('code') code: string, @Body() dto: UpdateProjectDto, @CurrentUser() user: AuthUser) {
    return this.projects.update(code, dto, user);
  }

  @Post(':code/transitions')
  @Roles('PM', 'OWNER')
  @HttpCode(HttpStatus.OK)
  transition(@Param('code') code: string, @Body() dto: TransitionDto, @CurrentUser() user: AuthUser) {
    return this.projects.transition(code, dto.to, user, dto.reason);
  }

  @Delete(':code')
  @Roles('PM', 'OWNER', 'ADMIN')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('code') code: string, @CurrentUser() user: AuthUser) {
    return this.projects.remove(code, user);
  }

  @Get(':code/history')
  history(@Param('code') code: string, @CurrentUser() user: AuthUser) {
    return this.projects.history(code, user);
  }

  @Get(':code/tasks')
  tasksList(@Param('code') code: string, @CurrentUser() user: AuthUser) {
    return this.tasks.listByProject(code, user);
  }

  @Post(':code/tasks')
  @Roles('PM', 'OWNER')
  createTask(@Param('code') code: string, @Body() dto: CreateTaskDto, @CurrentUser() user: AuthUser) {
    return this.tasks.create(code, dto, user);
  }

  @Patch(':code/tasks/reorder')
  @Roles('PM', 'OWNER')
  reorder(@Param('code') code: string, @Body() dto: ReorderTasksDto, @CurrentUser() user: AuthUser) {
    return this.tasks.reorder(code, dto, user);
  }

  @Post(':code/attachments')
  @Roles('PM', 'OWNER')
  @ApiConsumes('multipart/form-data', 'application/json')
  @UseInterceptors(fileUpload())
  addAttachment(
    @Param('code') code: string,
    @UploadedFile() file: File | undefined,
    @Body() dto: AddAttachmentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.attachments.addToProject(code, file, dto, user);
  }

  /** Отметки владельца: документы подписаны заказчиком / средства поступили, договор закрыт. */
  @Patch(':code/doc-status')
  @Roles('OWNER')
  setDocStatus(@Param('code') code: string, @Body() dto: SetDocStatusDto, @CurrentUser() user: AuthUser) {
    return this.projects.setDocStatus(code, dto, user);
  }

  /** Файлы договора (contract) или счёта (invoice). Только владелец, в любом статусе проекта. */
  @Post(':code/documents/:kind')
  @Roles('OWNER')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(fileUpload())
  addDocument(
    @Param('code') code: string,
    @Param('kind') kind: string,
    @UploadedFile() file: File | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    if (!(kind in DOC_CATEGORIES)) throw notFound('Неизвестный тип документа');
    return this.attachments.addDocument(code, kind as DocKind, file, user);
  }
}

@ApiTags('tasks')
@Controller('tasks')
export class TasksController {
  constructor(
    private readonly tasks: TasksService,
    private readonly attachments: AttachmentsService,
  ) {}

  @Get(':code')
  get(@Param('code') code: string, @CurrentUser() user: AuthUser) {
    return this.tasks.get(code, user);
  }

  @Patch(':code')
  @Roles('PM', 'OWNER')
  update(@Param('code') code: string, @Body() dto: UpdateTaskDto, @CurrentUser() user: AuthUser) {
    return this.tasks.update(code, dto, user);
  }

  @Put(':code/costs')
  @Roles('OWNER')
  setCosts(@Param('code') code: string, @Body() dto: SetCostsDto, @CurrentUser() user: AuthUser) {
    return this.tasks.setCosts(code, dto, user);
  }

  @Post(':code/confirm-pricing')
  @Roles('OWNER')
  @HttpCode(HttpStatus.OK)
  confirmPricing(@Param('code') code: string, @CurrentUser() user: AuthUser) {
    return this.tasks.confirmPricing(code, user);
  }

  @Delete(':code')
  @Roles('PM', 'OWNER')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('code') code: string, @CurrentUser() user: AuthUser) {
    return this.tasks.remove(code, user);
  }

  @Get(':code/history')
  history(@Param('code') code: string, @CurrentUser() user: AuthUser) {
    return this.tasks.history(code, user);
  }

  @Post(':code/attachments')
  @Roles('PM', 'OWNER')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(fileUpload())
  addAttachment(
    @Param('code') code: string,
    @UploadedFile() file: File | undefined,
    @Body() dto: AddAttachmentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.attachments.addToTask(code, file, dto, user);
  }
}

@ApiTags('attachments')
@Controller('attachments')
export class AttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  /** Файл отдаётся через API после проверки доступа; хранилище наружу не открыто. */
  @Get(':id/download')
  async download(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
  ) {
    const file = await this.attachments.download(id, user);
    res.setHeader('Content-Type', file.mimeType);
    if (file.size) res.setHeader('Content-Length', String(file.size));
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    );
    file.stream.pipe(res);
  }

  @Delete(':id')
  @Roles('PM', 'OWNER')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.attachments.remove(id, user);
  }
}

@ApiTags('inbox')
@Controller('inbox')
export class InboxController {
  constructor(private readonly inbox: InboxService) {}

  /** «Ждут моего действия» для текущего пользователя. */
  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.inbox.list(user);
  }
}

@ApiTags('admin')
@Controller('admin/trash')
@Roles('ADMIN')
export class TrashController {
  constructor(private readonly trash: TrashService) {}

  @Get()
  list() {
    return this.trash.list();
  }

  @Post(':code/restore')
  @HttpCode(HttpStatus.NO_CONTENT)
  restore(@Param('code') code: string, @CurrentUser() user: AuthUser) {
    return this.trash.restore(code, user);
  }

  @Delete(':code')
  @HttpCode(HttpStatus.NO_CONTENT)
  purge(@Param('code') code: string) {
    return this.trash.purge(code);
  }
}
