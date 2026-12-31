import { afterAll, beforeAll, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { TEAM_ID, connectTestDatabase, testDatabaseUrl } from "./harness";

// The problems of a team that are not about one document: verification,
// registration and rule actions. The SMP, the SML and the webhook's endpoint are
// replaced by scripted answers; everything else is real.

const VERIFICATION = "exchange.verification_problem";
const REGISTRATION = "exchange.registration_problem";
const RULE_ACTION = "exchange.rule_action_problem";
const COMPANY = "c_problem";
const RULE = "rule_problem";
const HOUR_MS = 60 * 60 * 1000;

let pool: Pool;
let deleteCompanyIdentifier: typeof import("../../data/company-identifiers").deleteCompanyIdentifier;
let finalizeCompanyVerification: typeof import("../../data/company-verification").finalizeCompanyVerification;
let getCompanyById: typeof import("../../data/companies").getCompanyById;
let getTeamNotificationPreferences: typeof import("@core/data/notifications/preferences").getTeamNotificationPreferences;
let notifyUnverifiedCompanies: typeof import("../../data/notifications/verification-problems").notifyUnverifiedCompanies;
let processNotificationDeliveries: typeof import("@core/data/notifications").processNotificationDeliveries;
let processNotificationSummaries: typeof import("@core/data/notifications").processNotificationSummaries;
let processRuleDeliveries: typeof import("@core/data/rules/deliveries").processRuleDeliveries;
let publishCompanyVerificationEvent: typeof import("../../data/company-verification-webhooks").publishCompanyVerificationEvent;
let revokeOpenCompanyVerificationSessions: typeof import("../../data/company-verification").revokeOpenCompanyVerificationSessions;
let addSummary: typeof import("@core/data/notifications/summaries").addSummary;
let setTeamNotificationPreference: typeof import("@core/data/notifications/preferences").setTeamNotificationPreference;

const emails: { html: string; subject: string; to: string }[] = [];
const subjects = () => emails.map((email) => email.subject);
/** What the SMP answers a registration with, one per attempt. No entry is a success. */
const smpErrors: Error[] = [];
let isPublishedElsewhere = false;
let endpointStatus = 200;

const turnOn = (kind: string, userId = "usr_anna") => setTeamNotificationPreference(userId, TEAM_ID, kind, ["email"]);
const send = async () => {
  await processNotificationDeliveries();
  return subjects();
};
/** As if the emails so far went out more than 15 minutes ago. */
const endGroupInterval = () => pool.query("UPDATE notification_deliveries SET sent_at = sent_at - interval '16 minutes'");
const updatedAt = async () => (await pool.query("SELECT updated_at FROM peppol_companies WHERE id = $1", [COMPANY])).rows[0].updated_at;
const identifiers = async () =>
  (await pool.query("SELECT scheme || ':' || identifier AS address FROM peppol_company_identifiers ORDER BY id")).rows.map((row) => row.address);

async function addCompany({ ageHours = 0, id = COMPANY, name = "Esimerkki Oy", isVerified = false } = {}) {
  await pool.query(
    `INSERT INTO peppol_companies (id, team_id, name, address, postal_code, city, country, vat_number, is_smp_recipient, is_verified, access_point_provider, smp_provider, created_at)
     VALUES ($1, $2, $3, 'Katu 1', '00100', 'Helsinki', 'FI', 'FI02454583', true, $4, 'recommand-ap1', 'recommand-smp1', $5)`,
    [id, TEAM_ID, name, isVerified, new Date(Date.now() - ageHours * HOUR_MS)]
  );
}

let sessionCount = 0;
async function addSession(status = "opened", companyId = COMPANY) {
  sessionCount += 1;
  const id = `cvl_${sessionCount}`;
  await pool.query("INSERT INTO company_verification_log (id, company_id, status, company_name) VALUES ($1, $2, $3, 'Esimerkki Oy')", [id, companyId, status]);
  return id;
}

const finalize = async (sessionId: string, status: "rejected" | "verified", rejectionReason?: string) =>
  finalizeCompanyVerification({
    company: (await getCompanyById(COMPANY))!,
    companyVerificationLogId: sessionId,
    rejectionReason,
    status,
    verificationProofReference: "proof",
  });

describe.skipIf(!testDatabaseUrl)("notifications about a team's problems against PostgreSQL", () => {
  beforeAll(async () => {
    process.env.BASE_URL = "https://app.example.test";
    pool = await connectTestDatabase();
    mock.module("@recommand/db", () => ({ db: drizzle(pool) }));
    mock.module("@peppol/utils/system-notifications/telegram", () => ({ sendSystemAlert: async () => {} }));
    mock.module("@peppol/utils/naptr", () => ({
      resolveNaptr: async () => (isPublishedElsewhere ? { smpUrl: "https://smp.example", status: "found" } : { status: "absent" }),
      smlResolver: {},
    }));
    const smp = { ...(await import("@peppol/data/smp-providers")) };
    mock.module("@peppol/data/smp-providers", () => ({
      ...smp,
      unregisterCompanyIdentifier: async () => {},
      unregisterCompanyRegistrations: async () => {},
      upsertCompanyRegistrations: async () => {
        const error = smpErrors.shift();
        if (error) throw error;
      },
    }));
    spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(async () => new Response(null, { status: endpointStatus }), { preconnect: globalThis.fetch.preconnect })
    );

    const { render } = await import("@react-email/render");
    const notifications = await import("@core/data/notifications");
    ({ processNotificationDeliveries, processNotificationSummaries } = notifications);
    ({ addSummary } = await import("@core/data/notifications/summaries"));
    notifications.setNotificationEmailSender(async ({ email, subject, to }) => {
      emails.push({ html: await render(email as Parameters<typeof render>[0]), subject, to });
    });
    ({ getTeamNotificationPreferences, setTeamNotificationPreference } = await import("@core/data/notifications/preferences"));
    await import("@peppol/lib/permissions");
    await import("@core/lib/permissions");
    (await import("@peppol/lib/event-types")).registerPeppolEventTypes();

    const verification = await import("@peppol/data/notifications/verification-problems");
    ({ notifyUnverifiedCompanies } = verification);
    verification.registerVerificationProblemNotifications();
    (await import("@peppol/data/notifications/registration-problems")).registerRegistrationProblemNotifications();
    const ruleActions = await import("@peppol/data/notifications/rule-action-problems");
    ruleActions.registerRuleActionProblemNotifications();
    const { addBackendEventListener, CORE_BACKEND_EVENTS } = await import("@core/lib/backend-events");
    addBackendEventListener(CORE_BACKEND_EVENTS.RULE_ACTION_GIVEN_UP, ruleActions.notifyRuleActionGivenUp);
    ({ processRuleDeliveries } = await import("@core/data/rules/deliveries"));
    ({ publishCompanyVerificationEvent } = await import("@peppol/data/company-verification-webhooks"));
    ({ finalizeCompanyVerification, revokeOpenCompanyVerificationSessions } = await import("@peppol/data/company-verification"));
    ({ deleteCompanyIdentifier } = await import("@peppol/data/company-identifiers"));
    ({ getCompanyById } = await import("@peppol/data/companies"));

    await pool.query("INSERT INTO teams (id, name) VALUES ($1, 'Noordhaven Logistics')", [TEAM_ID]);
    await pool.query("INSERT INTO peppol_team_extensions (id, is_playground, use_test_network, verification_requirements) VALUES ($1, false, false, 'strict')", [TEAM_ID]);
    await pool.query("INSERT INTO users (id, email, password_hash, language) VALUES ('usr_anna', 'anna@example.com', 'unused', 'en'), ('usr_bert', 'bert@example.com', 'unused', 'en'), ('usr_carl', 'carl@example.com', 'unused', 'en')");
    await pool.query("INSERT INTO team_members (team_id, user_id) VALUES ($1, 'usr_anna'), ($1, 'usr_bert'), ($1, 'usr_carl')", [TEAM_ID]);
    for (const permission of ["exchange.companies.read", "exchange.identifiers.read", "core.rules.read"]) {
      await pool.query("INSERT INTO user_permissions (user_id, team_id, permission_id) VALUES ('usr_anna', $1, $2), ('usr_bert', $1, $2)", [TEAM_ID, permission]);
    }
  }, 60_000);
  beforeEach(async () => {
    await pool.query("TRUNCATE peppol_companies, notifications, notification_team_preferences, rules CASCADE");
    await pool.query("UPDATE peppol_team_extensions SET verification_requirements = 'strict'");
    emails.length = 0;
    smpErrors.length = 0;
    isPublishedElsewhere = false;
    endpointStatus = 200;
  });
  afterAll(async () => {
    await pool?.end();
  });

  it("shows a topic only to members with its permission", async () => {
    const kindsOf = async (userId: string) =>
      (await getTeamNotificationPreferences(userId, TEAM_ID, ((text: string) => text) as never)).groups.flatMap((group) => group.kinds.map(({ kind }) => kind));
    expect(await kindsOf("usr_anna")).toEqual([VERIFICATION, REGISTRATION, RULE_ACTION]);
    expect(await kindsOf("usr_carl")).toEqual([]);
    await expect(turnOn(VERIFICATION, "usr_carl")).rejects.toThrow("Unknown notification kind");
  });

  it("puts a topic in the summary of a member who chose that, without a message right away", async () => {
    const { groups } = await getTeamNotificationPreferences("usr_anna", TEAM_ID, ((text: string) => text) as never);
    expect(groups.flatMap((group) => group.kinds.map((kind) => kind.supportsSummary))).toEqual([true, true, true]);
    const { id, nextAt } = await addSummary("usr_anna", TEAM_ID, { frequency: "weekly", hour: 8, name: "Weekly", timeZone: "Europe/Brussels", weekday: 1 });
    await setTeamNotificationPreference("usr_anna", TEAM_ID, VERIFICATION, [], [id]);
    await addCompany();
    await finalize(await addSession(), "rejected", "The photo is not readable");
    expect(await send()).toEqual([]);
    await processNotificationSummaries({ now: nextAt });
    expect(subjects()).toEqual(["Weekly: 1 notification last week in Noordhaven Logistics"]);
    expect(emails[0]!.html).toContain("The verification of Esimerkki Oy was rejected");
    expect(emails[0]!.html).toContain(`https://app.example.test/companies/${COMPANY}?team=${TEAM_ID}`);
  });

  describe("a rejected verification", () => {
    it("is told once to each member who turned the topic on, with the reason", async () => {
      await turnOn(VERIFICATION);
      await addCompany();
      const session = await addSession();
      await finalize(session, "rejected", "The document was not readable");
      await finalize(session, "rejected", "The document was not readable");
      await turnOn(VERIFICATION, "usr_bert");
      expect(await send()).toEqual(["The verification of Esimerkki Oy was rejected"]);
      expect(emails[0]!.to).toBe("anna@example.com");
      for (const text of ["The document was not readable", `https://app.example.test/companies/${COMPANY}`]) {
        expect(emails[0]!.html).toContain(text);
      }
    });

    it("is not told again as a company that is still not verified, unless a new check was started", async () => {
      await turnOn(VERIFICATION);
      await addCompany({ ageHours: 25 });
      await finalize(await addSession(), "rejected");
      expect(await notifyUnverifiedCompanies()).toBe(0);
      expect(await send()).toHaveLength(1);
    });

    it("is not told when it is rejected silently", async () => {
      await turnOn(VERIFICATION);
      await addCompany();
      const company = (await getCompanyById(COMPANY))!;
      await finalizeCompanyVerification({ company, companyVerificationLogId: await addSession(), status: "rejected", tellTeam: false, verificationProofReference: "proof" });
      expect(await send()).toEqual([]);
    });

    it("is not told when the check succeeds", async () => {
      await turnOn(VERIFICATION);
      await addCompany();
      await finalize(await addSession(), "verified");
      expect(await send()).toEqual([]);
    });
  });

  describe("a company that is not verified", () => {
    it("is told a day after it was added, once", async () => {
      await turnOn(VERIFICATION);
      await addCompany({ ageHours: 23 });
      const before = await updatedAt();
      expect(await notifyUnverifiedCompanies()).toBe(0);
      const later = new Date(Date.now() + 2 * HOUR_MS);
      expect(await notifyUnverifiedCompanies(later)).toBe(1);
      expect(await notifyUnverifiedCompanies(later)).toBe(0);
      expect(await send()).toEqual(["Esimerkki Oy is not verified yet"]);
      expect(emails[0]!.html).toContain("was not started");
      expect(await updatedAt()).toEqual(before);
    });

    it("says when the verification was started", async () => {
      await turnOn(VERIFICATION);
      await addCompany({ ageHours: 25 });
      await addSession("idVerificationRequested");
      await notifyUnverifiedCompanies();
      await send();
      expect(emails[0]!.html).toContain("is not finished");
    });

    it("is not told to a member who turns the topic on later", async () => {
      await addCompany({ ageHours: 25 });
      await notifyUnverifiedCompanies();
      await turnOn(VERIFICATION);
      await notifyUnverifiedCompanies();
      expect(await send()).toEqual([]);
    });

    it("is not told when it was verified within the day, also when it loses that later", async () => {
      await turnOn(VERIFICATION);
      await addCompany({ ageHours: 25, isVerified: true });
      expect(await notifyUnverifiedCompanies()).toBe(0);
      await pool.query("UPDATE peppol_companies SET is_verified = false");
      expect(await notifyUnverifiedCompanies()).toBe(0);
    });

    it("is not told while we review it, or when the team needs no verification", async () => {
      await turnOn(VERIFICATION);
      await addCompany({ ageHours: 25 });
      await addSession("inReview");
      expect(await notifyUnverifiedCompanies()).toBe(0);
      await pool.query("TRUNCATE peppol_companies CASCADE");
      await pool.query("UPDATE peppol_team_extensions SET verification_requirements = 'lax'");
      await addCompany({ ageHours: 25 });
      expect(await notifyUnverifiedCompanies()).toBe(0);
    });

    it("is told when its check ended because its own numbers changed", async () => {
      await turnOn(VERIFICATION);
      await addCompany({ ageHours: 25 });
      await addSession();
      await revokeOpenCompanyVerificationSessions(COMPANY);
      expect(await send()).toEqual([]);
      expect(await notifyUnverifiedCompanies()).toBe(1);
    });

    it("is told in one email when there are many, by one of two runs", async () => {
      await turnOn(VERIFICATION);
      await pool.query(
        `INSERT INTO peppol_companies (id, team_id, name, address, postal_code, city, country, smp_provider, created_at)
         SELECT 'c_many_' || n, $1, 'Company ' || n, 'a', '1', 'c', 'BE', 'recommand-smp1', now() - interval '25 hours' FROM generate_series(1, 150) n`,
        [TEAM_ID]
      );
      const [first, second] = await Promise.all([notifyUnverifiedCompanies(), notifyUnverifiedCompanies()]);
      expect(first + second).toBe(150);
      expect(await send()).toEqual(["150 companies need verification"]);
      expect(emails[0]!.html).toContain("/companies?view=attention");
    });
  });

  describe("a registration", () => {
    it("is told when the company could not be registered after its check", async () => {
      await Promise.all([turnOn(REGISTRATION), turnOn(VERIFICATION)]);
      await addCompany({ ageHours: 25 });
      const session = await addSession();
      smpErrors.push(new Error("The SMP is down"));
      expect(await finalize(session, "verified")).toMatchObject({ status: "error" });
      expect(await finalize(session, "verified")).toMatchObject({ status: "error" });
      expect(await notifyUnverifiedCompanies()).toBe(0);
      expect(await send()).toEqual(["Esimerkki Oy could not be registered on Peppol"]);
      expect(emails[0]!.html).toContain("we could not activate your company on the Peppol network");
      expect(emails[0]!.html).not.toContain("The SMP is down");
    });

    it("is told when an identifier is left out of it", async () => {
      await turnOn(REGISTRATION);
      await addCompany();
      await pool.query("INSERT INTO peppol_company_identifiers (id, company_id, scheme, identifier) VALUES ('ci_ovt', $1, '0216', '003702454583')", [COMPANY]);
      isPublishedElsewhere = true;
      await finalize(await addSession(), "verified");
      expect(await identifiers()).toEqual([]);
      expect(await send()).toEqual(["0216:003702454583 was not registered for Esimerkki Oy"]);
      expect(emails[0]!.html).toContain("Another provider already publishes this identifier");
    });

    it("is told when the network refuses an identifier", async () => {
      await turnOn(REGISTRATION);
      await addCompany();
      await pool.query("INSERT INTO peppol_company_identifiers (id, company_id, scheme, identifier) VALUES ('ci_ovt', $1, '0216', '003702454583')", [COMPANY]);
      smpErrors.push(new Error("Could not register 0216:003702454583"));
      expect(await finalize(await addSession(), "verified")).toMatchObject({ status: "verified" });
      await send();
      expect(emails[0]!.html).toContain("The Peppol network refused this identifier");
    });

    it("is told when it is removed for the team, not when the team removes it", async () => {
      await turnOn(REGISTRATION);
      await addCompany({ isVerified: true });
      await pool.query("INSERT INTO peppol_company_identifiers (id, company_id, scheme, identifier) VALUES ('ci_1', $1, '0192', '923609016'), ('ci_2', $1, '0192', '974760673')", [COMPANY]);
      const removal = { companyId: COMPANY, skipSmpRegistration: false, useTestNetwork: false };
      await deleteCompanyIdentifier({ ...removal, identifierId: "ci_1" });
      expect(await send()).toEqual([]);
      await deleteCompanyIdentifier({
        ...removal,
        identifierId: "ci_2",
        tellTeam: { companyName: "Esimerkki Oy", reason: "organisationDeleted", teamId: TEAM_ID },
      });
      expect(await identifiers()).toEqual([]);
      expect(await send()).toEqual(["The registration of 0192:974760673 for Esimerkki Oy was removed"]);
    });
  });

  describe("a rule action", () => {
    let eventCount = 0;
    const addRule = (enabled = true) =>
      pool.query(
        `INSERT INTO rules (id, team_id, name, enabled, event_type, condition, actions, schema_version)
         VALUES ($1, $2, 'ERP sync', $3, 'peppol.company.verification.v1', null, $4, 1)`,
        [RULE, TEAM_ID, enabled, JSON.stringify([{ config: { url: "https://hooks.example.com/services/secret-token" }, type: "webhook", version: 1 }])]
      );
    /** One event for the rule, whose endpoint answers with `status`. On the last attempt, a failure is given up. */
    async function deliver(status: number, { attempts = 5 } = {}) {
      eventCount += 1;
      await publishCompanyVerificationEvent({ companyId: COMPANY, status: "verified", teamId: TEAM_ID, verificationEventId: `event_${eventCount}` });
      await pool.query("UPDATE rule_action_deliveries SET attempts = $1 WHERE status = 'pending'", [attempts]);
      endpointStatus = status;
      expect(await processRuleDeliveries()).toBe(1);
    }

    it("is told once it is not retried anymore, and once until it works again", async () => {
      await turnOn(RULE_ACTION);
      await addRule();
      await deliver(500, { attempts: 0 });
      expect(await send()).toEqual([]);

      await deliver(500);
      await deliver(500);
      expect(await send()).toEqual(['The webhook of "ERP sync" failed']);
      expect(emails[0]!.html).toContain("HTTP 500");
      expect(emails[0]!.html).toContain("hooks.example.com");
      expect(emails[0]!.html).not.toContain("secret-token");
      expect(emails[0]!.html).toContain(`/webhooks/${RULE}?tab=deliveries`);

      await endGroupInterval();
      await deliver(500);
      expect(await send()).toHaveLength(1);
      await deliver(200);
      await deliver(410, { attempts: 0 });
      expect(await send()).toHaveLength(2);
    });

    it("is not told when the rule was turned off in the meantime", async () => {
      await turnOn(RULE_ACTION);
      await addRule();
      await publishCompanyVerificationEvent({ companyId: COMPANY, status: "verified", teamId: TEAM_ID, verificationEventId: "event_off" });
      await pool.query("UPDATE rules SET enabled = false");
      endpointStatus = 410;
      expect(await processRuleDeliveries()).toBe(1);
      expect(await send()).toEqual([]);
    });
  });
});
