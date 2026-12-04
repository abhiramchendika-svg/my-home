// Runs before each test file: point Prisma and uploads at test-only locations.
process.env.DATABASE_URL = "file:./test.db";
process.env.UPLOAD_DIR = "./storage/test-uploads";
process.env.MAX_UPLOAD_MB = "5";
process.env.NOTIFY_EMAIL_CHANNEL = "none";
process.env.NOTIFY_SMS_CHANNEL = "none";
process.env.APP_ENV = "test";
process.env.SHOW_DEMO_LOGINS = "false";
