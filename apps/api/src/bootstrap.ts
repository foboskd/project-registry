import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { AllExceptionsFilter } from './common/http-exception.filter';
import { STORAGE, type FileStorage } from './storage/storage';

/** Общая настройка приложения: используется и в main.ts, и в e2e-тестах. */
export async function configureApp(app: INestApplication) {
  (app as NestExpressApplication).set('trust proxy', 1);
  app.setGlobalPrefix('api/v1');
  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
  await app.get<FileStorage>(STORAGE).init();

  const config = new DocumentBuilder()
    .setTitle('Реестр проектов API')
    .setVersion('1.0')
    .addCookieAuth('sid')
    .build();
  SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, config));
  return app;
}
