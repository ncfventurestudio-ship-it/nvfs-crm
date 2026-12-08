export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startDbBackupAndFailoverScheduler } = await import("@/lib/db-sync-scheduler");
    startDbBackupAndFailoverScheduler();
  }
}
