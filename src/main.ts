import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // ─── CORS ───
  const defaultOrigins = [
    'http://localhost:3000',
    'http://localhost:3001',
    'http://localhost:3002',
    'https://app.clound.io.vn',
    'https://admin.clound.io.vn',
  ];
  const configuredOrigins = (process.env.CORS_ORIGIN ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const corsOrigin = configuredOrigins.length > 0 ? configuredOrigins : defaultOrigins;

  app.enableCors({
    origin: corsOrigin,
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    credentials: true,
  });

  // ─── Validation ───
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // ─── Swagger (non-production only: AUTH-12 / APP-12) ───
  if (process.env.NODE_ENV !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('TMS Group Service')
      .setDescription(
        'API quản lý nhóm (Groups) — Tạo nhóm, quản lý thành viên, phân quyền Leader/Staff.\n\n' +
        '**Lưu ý:** Sử dụng header `x-user-id` để xác định user (forward từ Gateway/Proxy).',
      )
      .setVersion('1.0')
      .addApiKey(
        { type: 'apiKey', name: 'x-user-id', in: 'header' },
        'x-user-id',
      )
      .build();

    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api', app, document);
  }

  // ─── Start ───
  const port = process.env.PORT || 3020;
  await app.listen(port);
  console.log(`🚀 TMS Group Service running on: http://localhost:${port}`);
}

bootstrap();
