
import { app } from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./config/prisma.js";
import { startStorageCleanupJob } from "./jobs/storage-cleanup.job.js";

const stopStorageCleanupJob = startStorageCleanupJob();

const server = app.listen(env.PORT, () => {
  console.log(`Servidor iniciado en http://localhost:${env.PORT}`);
});

let shutdownStarted = false;

/**
 * Gracefully shuts down the HTTP server, cleanup job, and database connection.
 */
async function shutdown(signal: string): Promise<void> {
  if (shutdownStarted) {
    return;
  }

  shutdownStarted = true;

  console.log(`\nSeñal ${signal} recibida. Cerrando servidor...`);

  const cleanupStopped = stopStorageCleanupJob();

  server.close(async () => {
    try {
      await cleanupStopped;
      await prisma.$disconnect();

      console.log("Conexión con PostgreSQL cerrada.");
      process.exit(0);
    } catch (error) {
      console.error("Error durante el cierre del servidor:", error);
      process.exit(1);
    }
  });
}

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});
