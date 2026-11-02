import type { RecommandApp } from "@recommand/lib/app";
import { Server } from "@recommand/lib/api";
import { Logger } from "@recommand/lib/logger";
import { withSortedParameters } from "./utils/openapi";
import reportingServer from "./api/reporting";
import companiesServer from "./api/companies";
import labelsServer from "@peppol/api/labels";
import mcpDownloadsServer from "./api/mcp-downloads";
import sendDocumentServer from "./api/send-document";
import documentDefaultsServer from "./api/document-defaults";
import previewDocumentServer from "./api/preview-document";
import generateDocumentServer from "./api/generate-document";
import parseDocumentServer from "./api/parse-document";
import receiveDocumentServer from "./api/internal/receive-document";
import diditWebhookServer from "./api/internal/didit-webhook";
import mollieVerificationWebhookServer from "./api/internal/mollie-verification-webhook";
import arratechWebhookServer from "./api/internal/arratech-webhook";
import postmarkWebhookServer from "./api/internal/postmark-webhook";
import postmarkInboundWebhookServer from "./api/internal/postmark-inbound-webhook";
import importsServer from "./api/v2/imports";
import inboundAddressesServer from "./api/v2/inbound-addresses";
import filesServer from "./api/v2/files";
import intakeDocumentTypesServer from "./api/intake-document-types";
import transmittedDocumentsServer from "./api/documents";
import overviewServer from "./api/overview";
import { generateSpecs, type GenerateSpecOptions } from "hono-openapi";
import type { Context } from "hono";
import webhooksServer from "./api/webhooks";
import integrationsServer from "./api/integrations";
import recipientServer from "./api/recipients";
import receivingCapabilitiesServer from "./api/receiving-capabilities";
import playgroundsServer from "./api/playgrounds";
import suppliersServer from "@peppol/api/suppliers";
import teamsServer from "./api/teams/get-team-extension";
import teamEntitlementsServer from "./api/teams/get-team-entitlements";
import customersServer from "@peppol/api/customers";
import { initializeIntegrationCronJobs } from "./data/integrations/cron";
import { initializeOffloadCronJobs } from "./data/offload/cron";
import { initializeProviderSentCronJobs } from "./data/provider-sent/cron";
import { initializeS3DeletionCronJobs } from "./data/s3-deletion/cron";
import { initializeMcpCronJobs } from "./data/mcp-cron";
import { initializeArratechOnboardingCron } from "./data/at/kyc-onboarding";
import { initializeFrenchReportingDeclarantCron } from "./data/fr-reporting-declarants";
import { initializeFrenchReportingStatusCron } from "./data/fr-reporting-submissions";
import { initializeDeliveryReconciliationCron } from "./data/deliveries/reconcile";
import { initializeEmailDeliveryReconciliationCron } from "./data/deliveries/reconcile-email";
import { initializeDeletedNorwegianOrganisationsCron } from "./data/bronnoysund/deleted-organisations";
import { initializeImportCronJobs } from "./data/imports/cron";
import { createMarkdownFromOpenApi } from "@scalar/openapi-to-markdown";
import { onTeamCreated, onTeamBeforeDelete } from "./lib/backend-events";
import { addBackendEventListener, CORE_BACKEND_EVENTS } from "@core/lib/backend-events";
import { oauth2SecurityScheme } from "@core/lib/oauth/security-scheme";
import { registerPeppolEventTypes } from "./lib/event-types";
import "./lib/permissions";
import "./mcp";

export let logger: Logger;

const server = new Server();

export async function init(app: RecommandApp, server: Server) {
  logger = new Logger(app);
  logger.info("Initializing peppol app");

  registerPeppolEventTypes();
  addBackendEventListener(CORE_BACKEND_EVENTS.TEAM_CREATED, onTeamCreated);
  addBackendEventListener(CORE_BACKEND_EVENTS.TEAM_BEFORE_DELETE, onTeamBeforeDelete);

  registerOpenApiRoutes(server);
}

/**
 * Serves the OpenAPI document of every route on `server` at `/openapi`, and the
 * same document as Markdown at `/llms-full.txt`. Exported so that tooling can
 * build the document exactly as it is served, without the rest of `init()`.
 */
export function registerOpenApiRoutes(server: Server) {
  const exclude: RegExp[] = [
    /^\/api\/core(?!\/auth\/verify).*$/, // Exclude all core API endpoints except the auth/verify endpoint
    /^\/api\/peppol.*$/, // Exclude all peppol API endpoints (these have been replaced by the new v1 API)
    /^\/api\/v1\/integrations.*$/, // Exclude all integrations API endpoints
  ];

  // Add OpenAPI documentation
  const specsOptions: Partial<GenerateSpecOptions> = {
    // An `Output` component is written over its input form, so the two don't
    // repeat each other's inline enumerations.
    composeOutputComponents: true,
    // `hono-openapi` would document a 400 on every validated route with the
    // body its own validator sends, but `zodValidator` answers with a body of
    // its own, so that response would describe a body that is never sent.
    defaultValidationErrorResponse: false,
    exclude,
    documentation: {
      info: {
        title: "Recommand Peppol API",
        version: "1.0.0",
        contact: {
          email: "support@recommand.eu",
          name: "Recommand support",
          url: "https://recommand.eu/en/contact",
        },
        termsOfService: "https://recommand.eu/en/legal/terms",
        description: `
Welcome to the Recommand Peppol API documentation. This API provides a comprehensive set of endpoints for managing and interacting with the Recommand Peppol platform.

## Getting Started

To get started with the API:

1. Create an API key and secret in the Recommand dashboard
2. Use Basic Authentication with your API key and secret
3. Make requests to the available endpoints

## Authentication

All API requests must be authenticated using Basic Authentication, JWT bearer authentication, or OAuth2. More information on the authentication methods can be found [in the Recommand authentication guide](https://docs.recommand.eu/docs/authentication).

> [!TIP]
> If you are signed in to the Recommand dashboard in this browser, you can use the API client that is embedded below without creating an API key, you will be authenticated via a session cookie.

## Team and company IDs

For some endpoints, you will need to provide a team or company ID.

- You can find your team ID [here](https://app.recommand.eu/api-keys).
- You can find your company IDs [here](https://app.recommand.eu/companies).

## Support

For additional support or questions, don't hesitate to contact our support team.`,
      },
      servers: [{ url: process.env.BASE_URL!, description: "Recommand API" }],
      components: {
        securitySchemes: {
          httpBasic: {
            type: "http",
            scheme: "basic",
            description:
              "Basic API key authentication. Create a new API key and secret in the Recommand dashboard.",
          },
          jwt: {
            type: "http",
            scheme: "bearer",
            bearerFormat: "JWT",
            description:
              "JWT authentication. Create a new JWT token in the Recommand dashboard.",
          },
          oauth2: oauth2SecurityScheme(),
        },
      },
      security: [{ httpBasic: [] }, { jwt: [] }],
      tags: [
        {
          name: "Authentication",
          description: "Authentication endpoints for the Recommand Peppol API.",
        },
        {
          name: "Sending",
          description: "Endpoints for sending documents",
        },
        {
          name: "Reporting",
          description:
            "French e-reporting: register a company as a declarant, then submit the daily B2C totals and cross-border invoices that Recommand reports to the French tax administration on its behalf. Available for companies registered in France.",
        },
        {
          name: "Recipients",
          description:
            "Interaction with the Peppol directory. For now, this always returns results from the production Peppol directory, even in playground teams.",
        },
        {
          name: "Documents",
          description: "Endpoints for managing documents.",
        },
        {
          name: "Companies",
          description:
            "You can manage all companies for a team. Each business you want to send or receive Peppol documents for needs to be registered as a company.",
        },
        {
          name: "Company Identifiers",
          description:
            "You can manage all Peppol identifiers for a company. Peppol identifiers are used to identify a company in the Peppol network. They are structured as scheme:identifier, e.g. '0208:1012081766' for the Belgian business with enterprise number 1012081766.",
        },
        {
          name: "Company Document Types",
          description:
            "You can manage all Peppol document types for a company. Peppol document types are used to identify the type of document that can be received by a company.",
        },
        {
          name: "Company Notification Email Addresses",
          description:
            "You can manage all notification email addresses for a company. Notification email addresses are used to receive notifications when a document is received or sent by a company.",
        },
        {
          name: "Webhooks",
          description:
            "Configure webhook endpoints that receive document and company events in real time.",
        },
        {
          name: "Playgrounds",
          description:
            "Endpoints for working with playgrounds. Playgrounds are used to test the Recommand API without affecting production data or communicating over the Peppol network. A new playground can be created via the Recommand dashboard by clicking the team switcher in the top left, or via the API outlined below. Usage of the playground is free.",
        },
        {
          name: "Imports",
          description:
            "Upload PDF and XML files to be processed into incoming documents, and follow how they were processed. Imports use the v2 conventions: responses without a success envelope, errors as Problem Details, cursor pagination and idempotency keys.",
        },
        {
          name: "Inbound Email Addresses",
          description:
            "Give a company email addresses that receive documents: the PDF and XML attachments of every email sent to an address are imported for the company.",
        },
        {
          name: "Files",
          description: "The files imports received or derived.",
        },
        {
          name: "Labels",
          description:
            "You can manage all labels for a team. Labels are used to organize and categorize your data.",
        },
        {
          name: "Suppliers",
          description:
            "You can manage all suppliers (supporting data) for a team. Suppliers are used to organize and categorize your supporting data.",
        },
        {
          name: "Customers",
          description:
            "You can manage all customers (supporting data) for a team. Customers are used to quickly fill in buyer information when sending documents.",
        },
        // {
        //   name: "Integrations",
        //   description: "You can manage all activated integrations for a team. Integrations allow you to connect external services and automate workflows.",
        // },
      ],
    },
  };
  // The routes do not change once the server runs, so generate the document
  // once and serve it from both routes, with every operation's parameters in a
  // fixed order (see withSortedParameters).
  let openApiDocument: ReturnType<typeof generateSpecs> | undefined;
  const getOpenApiDocument = (c: Context) => {
    openApiDocument ??= generateSpecs(server, specsOptions, c).then(
      withSortedParameters,
      (error) => {
        openApiDocument = undefined;
        throw error;
      }
    );
    return openApiDocument;
  };
  server.get("/openapi", async (c) => c.json(await getOpenApiDocument(c)));
  server.get("/llms-full.txt", async (c) => {
    const markdown = await createMarkdownFromOpenApi(
      await getOpenApiDocument(c)
    );
    return c.text(markdown);
  });
}

export function start() {
  initializeIntegrationCronJobs(logger);
  initializeOffloadCronJobs(logger);
  initializeProviderSentCronJobs(logger);
  initializeS3DeletionCronJobs(logger);
  initializeMcpCronJobs(logger);
  initializeArratechOnboardingCron(logger);
  initializeFrenchReportingDeclarantCron(logger);
  initializeFrenchReportingStatusCron(logger);
  initializeDeliveryReconciliationCron(logger);
  initializeEmailDeliveryReconciliationCron(logger);
  initializeDeletedNorwegianOrganisationsCron(logger);
  initializeImportCronJobs(logger);
}

for (const prefix of ["/peppol/", "/v1/"]) {
  server.route(prefix, sendDocumentServer);
  server.route(prefix, documentDefaultsServer);
  server.route(prefix, previewDocumentServer);
  server.route(prefix, generateDocumentServer);
  server.route(prefix, parseDocumentServer);
  server.route(prefix, companiesServer);
  server.route(prefix, transmittedDocumentsServer);
  server.route(prefix, overviewServer);
  server.route(prefix, recipientServer);
  server.route(prefix, receivingCapabilitiesServer);
  server.route(prefix, intakeDocumentTypesServer);
  server.route(prefix + "internal/", receiveDocumentServer);
  server.route(prefix + "internal/", diditWebhookServer);
  server.route(prefix + "internal/", mollieVerificationWebhookServer);
  server.route(prefix + "internal/", arratechWebhookServer);
  server.route(prefix + "internal/", postmarkWebhookServer);
  server.route(prefix + "internal/", postmarkInboundWebhookServer);

  server.route(prefix, webhooksServer);
  server.route(prefix, integrationsServer);
  server.route(prefix, playgroundsServer);

  server.route(prefix, suppliersServer);
  server.route(prefix, customersServer);
  server.route(prefix, labelsServer);
  server.route(prefix, mcpDownloadsServer);

  server.route(prefix, reportingServer);
  server.route(prefix, teamsServer);
  server.route(prefix, teamEntitlementsServer);
}

// The Services API v2 operations. Their requests and responses follow the v2
// conventions: no success envelope, errors as Problem Details.
server.route("/v2/", importsServer);
server.route("/v2/", inboundAddressesServer);
server.route("/v2/", filesServer);

export default server;
