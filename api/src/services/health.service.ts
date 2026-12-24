export function createHealthService(checkDatabaseConnection: () => Promise<void>) {
  return async function isDatabaseAvailable(): Promise<boolean> {
    try {
      await checkDatabaseConnection();
      return true;
    } catch {
      return false;
    }
  };
}
