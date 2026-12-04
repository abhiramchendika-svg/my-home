// Node-only startup checks, loaded from instrumentation.ts.
export async function registerNode() {
  const { getConfig } = await import("@/server/config");
  const { log } = await import("@/server/log");
  let config;
  try {
    config = getConfig();
  } catch (e) {
    log.error("startup.config_invalid", { reason: (e as Error).message });
    // Refuse to serve traffic with an unsafe or incomplete configuration, and exit so the
    // process supervisor / orchestrator sees a failed deployment rather than a running one.
    process.exit(1);
  }
  const { ensureDatabaseReady, prisma } = await import("@/server/db");
  await ensureDatabaseReady();
  if (config.APP_ENV === "production") {
    const demoUsers = await prisma.user.count({ where: { isDemo: true } });
    if (demoUsers > 0) {
      // Demo users are also blocked at sign-in (see authenticate); this makes the problem visible.
      log.error("startup.demo_data_present", { demoUsers, action: "Remove demo data before launch; demo accounts cannot sign in." });
    }
  }
  log.info("startup.ready", { appEnv: config.APP_ENV, emailChannel: config.NOTIFY_EMAIL_CHANNEL, smsChannel: config.NOTIFY_SMS_CHANNEL });
}
