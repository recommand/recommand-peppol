import { Cron } from "croner";
import { Logger } from "@recommand/lib/logger";
import { purgeExpiredDownloadLinks } from "./document-download-links";
import { purgeExpiredPreparedSends } from "./prepared-sends";

let initialized = false;

/**
 * Every hour, deletes what AI assistants left behind through MCP once nothing can use it anymore: prepared
 * documents, which hold a whole document each, and expired download links.
 */
export const initializeMcpCronJobs = async (logger: Logger) => {
  if (initialized || process.env.RUN_CRON !== "true") {
    return;
  }

  initialized = true;

  new Cron("0 * * * *", { name: "peppol.prepared-sends.purge" }, async () => {
    try {
      await purgeExpiredPreparedSends();
    } catch (error) {
      logger.error(
        `Failed to purge expired prepared sends: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  });

  new Cron("0 * * * *", { name: "peppol.document-download-links.purge" }, async () => {
    try {
      await purgeExpiredDownloadLinks();
    } catch (error) {
      logger.error(
        `Failed to purge expired download links: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  });
};
