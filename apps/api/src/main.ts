import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { hardenApiExpress } from './common/api-security';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('v1');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  hardenApiExpress(app.getHttpAdapter().getInstance());

  const configuredOrigins = process.env.CORS_ORIGIN
    ?.split(',')
    .map((value) => value.trim())
    .filter(Boolean);

  if (process.env.NODE_ENV === 'production' && !configuredOrigins?.length) {
    throw new Error('CORS_ORIGIN must be configured explicitly in production.');
  }

  const allowedOrigins = configuredOrigins?.length
    ? configuredOrigins
    : ['http://localhost:3000'];

  app.enableCors({
    // Reflect only explicitly allowed browser origins; allow non-browser requests.
    origin: (
      origin: string | undefined,
      callback: (error: Error | null, allow?: boolean) => void,
    ) => {
      callback(null, !origin || allowedOrigins.includes(origin));
    },
    credentials: true,
  });

  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port);
  console.log(`I-LEARN API listening on http://localhost:${port}/v1`);
}

bootstrap();
