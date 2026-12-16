import { Controller, Get, Module } from '@nestjs/common';
import { AdminController, ReferenceController } from './admin/admin.controller';
import { Public } from './auth/auth.decorators';
import { AuthModule } from './auth/auth.module';
import { DbModule } from './db/db.module';
import { AttachmentsService } from './registry/attachments.service';
import { AuditService } from './registry/audit.service';
import { ExportService } from './registry/export.service';
import { ProjectsService } from './registry/projects.service';
import {
  AttachmentsController,
  ProjectsController,
  TasksController,
  InboxController,
  TrashController,
} from './registry/registry.controller';
import { TasksService } from './registry/tasks.service';
import { InboxService, TrashService } from './registry/workflow.service';
import { StorageModule } from './storage/storage';

@Controller('health')
class HealthController {
  @Public()
  @Get()
  health() {
    return { status: 'ok' };
  }
}

@Module({
  imports: [DbModule, StorageModule, AuthModule],
  controllers: [
    HealthController,
    ProjectsController,
    TasksController,
    AttachmentsController,
    AdminController,
    InboxController,
    TrashController,
    ReferenceController,
  ],
  providers: [AuditService, AttachmentsService, ProjectsService, TasksService, ExportService, InboxService, TrashService],
})
export class AppModule {}
