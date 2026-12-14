import { requireTeamAccess, type AuthenticatedTeamContext, type AuthenticatedUserContext } from "@core/lib/auth-middleware";
import { describeErrorResponse, describeSuccessResponse } from "@core/lib/api-docs";
import { requirePermission } from "@core/lib/permissions/permission-middleware";
import { getExtendedTeam } from "@peppol/data/teams";
import {
  getTeamBranding,
  isBrandingLogoEnabled,
  removeTeamBrandingLogo,
  saveTeamBranding,
  saveTeamBrandingLogo,
} from "@peppol/data/branding";
import { checkPeppolEntitlement, PEPPOL_ENTITLEMENTS } from "@peppol/lib/entitlements";
import {
  BRANDING_FONT_IDS,
  BRANDING_CORNER_RADIUS_MAX,
  BRANDING_CORNER_RADIUS_MIN,
  BRANDING_DISPLAY_NAME_MAX_LENGTH,
  BRANDING_LOGO_MAX_BYTES,
  BRANDING_LOGO_TYPES,
  normalizeHexColor,
} from "@peppol/lib/branding";
import { Server, type Context } from "@recommand/lib/api";
import { actionFailure, actionSuccess } from "@recommand/lib/utils";
import { zodValidator } from "@recommand/lib/zod-validator";
import { createMiddleware } from "hono/factory";
import { describeRoute } from "hono-openapi";
import { z } from "zod";
import "zod-openapi/extend";

const server = new Server();

const TAGS = ["Branding"];

const NOT_IN_PLAN = "The team's plan does not include branding";

const hexColorSchema = z.string().transform((value, ctx) => {
  const normalized = normalizeHexColor(value);
  if (!normalized) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Must be a hex colour, such as #1d4ed8" });
    return z.NEVER;
  }
  return normalized;
});

const brandingResponse = z
  .object({
    displayName: z.string().nullable().openapi({
      description: "The name shown to your customers instead of Recommand's. Null when not set.",
      examples: ["Acme Invoicing"],
    }),
    logoUrl: z.string().nullable().openapi({
      description:
        "A temporary URL of the logo, valid for seven days. Null when no logo is set. Fetch the branding again for a fresh URL.",
    }),
    primaryColor: z.string().nullable().openapi({
      description: "The primary colour, as `#rrggbb`. Null when not set.",
      examples: ["#1d4ed8"],
    }),
    primaryTextColor: z.string().nullable().openapi({
      description:
        "The text colour you chose for text on the primary colour, as `#rrggbb`. Null when a colour is picked automatically.",
      examples: ["#ffffff"],
    }),
    secondaryColor: z.string().nullable().openapi({
      description:
        "The secondary colour, used for the secondary surfaces such as the summary beside the verification form and the background of the status page, as `#rrggbb`. Null when the pages keep their own.",
      examples: ["#fff7e0"],
    }),
    secondaryTextColor: z.string().nullable().openapi({
      description:
        "The text colour you chose for text on the secondary colour, as `#rrggbb`. Null when a colour is picked automatically.",
      examples: ["#3b2f00"],
    }),
    backgroundColor: z.string().nullable().openapi({
      description:
        "The background colour of the pages' own surfaces, such as the form, cards, the top bar and the footer, as `#rrggbb`. Null when the pages keep their own.",
      examples: ["#fffdf7"],
    }),
    backgroundTextColor: z.string().nullable().openapi({
      description:
        "The text colour you chose for text on the background colour, as `#rrggbb`. Null when a colour is picked automatically.",
      examples: ["#1f2937"],
    }),
    cornerRadius: z.number().int().nullable().openapi({
      description:
        "How rounded buttons, inputs and cards are, as a corner size in pixels: 0 for square corners, up to 24. Null keeps the default rounding (8).",
      examples: [6],
    }),
    fontFamily: z.enum(BRANDING_FONT_IDS).nullable().openapi({
      description: "The font of the pages, from the fixed list of fonts. Null keeps the default font.",
      examples: ["inter"],
    }),
    supportEmail: z.string().nullable().openapi({
      description:
        "The email address your customers are pointed to with questions about the flow, instead of Recommand's support. Null when not set.",
      examples: ["support@acme.example"],
    }),
    effectivePrimaryTextColor: z.string().nullable().openapi({
      description:
        "The text colour used on the primary colour: yours, or the dark or light one picked for contrast. Null without a primary colour.",
      examples: ["#ffffff"],
    }),
  })
  .openapi({ ref: "Branding" });

const teamIdParamSchema = z.object({ teamId: z.string() });

type BrandingContext = Context<
  AuthenticatedUserContext & AuthenticatedTeamContext,
  string,
  { in: { param: { teamId?: string } }; out: { param: { teamId?: string } } }
>;

/** Refuses changes from a team without the branding entitlement, with the reason it gives. */
const requireBrandingEntitlement = () =>
  createMiddleware<AuthenticatedUserContext & AuthenticatedTeamContext>(async (c, next) => {
    const team = await getExtendedTeam(c.var.team.id);
    if (!team) {
      return c.json(actionFailure("Team not found"), 404);
    }
    const entitlement = await checkPeppolEntitlement(team, PEPPOL_ENTITLEMENTS.BRANDING);
    if (!entitlement.allowed) {
      return c.json(actionFailure(entitlement.message ?? NOT_IN_PLAN), 403);
    }
    await next();
  });

// Get

const getRouteDescription = describeRoute({
  operationId: "getBranding",
  summary: "Get Branding",
  description:
    "Returns the name, logo and colours your team shows its customers, and whether logos can be uploaded. Every field is null when nothing is set.",
  tags: TAGS,
  responses: {
    ...describeSuccessResponse(
      "The team's branding",
      z.object({
        branding: brandingResponse,
        logoUploadAvailable: z.boolean().openapi({ description: "Whether a logo can be uploaded." }),
      })
    ),
    ...describeErrorResponse(401, "Unauthorized"),
  },
});

async function getImplementation(c: BrandingContext) {
  try {
    return c.json(
      actionSuccess({
        branding: await getTeamBranding(c.var.team.id),
        logoUploadAvailable: isBrandingLogoEnabled(),
      })
    );
  } catch (error) {
    console.error(error);
    return c.json(actionFailure("Could not fetch branding"), 500);
  }
}

const _getMinimal = server.get("/branding", requireTeamAccess(), getRouteDescription, getImplementation);

const _get = server.get(
  "/:teamId/branding",
  requireTeamAccess(),
  describeRoute({ hide: true }),
  zodValidator("param", teamIdParamSchema),
  getImplementation
);

// Update

const updateBodySchema = z.object({
  displayName: z
    .string()
    .trim()
    .max(BRANDING_DISPLAY_NAME_MAX_LENGTH)
    .nullable()
    .transform((value) => (value ? value : null))
    .openapi({
      description: `The name shown to your customers, up to ${BRANDING_DISPLAY_NAME_MAX_LENGTH} characters. Null or empty to clear it.`,
      examples: ["Acme Invoicing"],
    }),
  primaryColor: hexColorSchema.nullable().openapi({
    description: "The primary colour, used for buttons and highlights, as `#rrggbb` or `#rgb`. Null to clear it.",
    examples: ["#1d4ed8"],
  }),
  primaryTextColor: hexColorSchema.nullable().optional().openapi({
    description:
      "The colour of text on the primary colour, as `#rrggbb` or `#rgb`. Leave it out or pass null to have a dark or light colour picked for contrast. Ignored without a primary colour.",
    examples: ["#ffffff"],
  }),
  secondaryColor: hexColorSchema.nullable().optional().openapi({
    description:
      "The secondary colour, used in both light and dark mode for the secondary surfaces, such as the summary beside the verification form and the background of the status page, as `#rrggbb` or `#rgb`. Cards, the form, the header and the footer keep their own background. Leave it out or pass null to keep the pages' own.",
    examples: ["#fff7e0"],
  }),
  secondaryTextColor: hexColorSchema.nullable().optional().openapi({
    description:
      "The colour of text on the secondary colour, as `#rrggbb` or `#rgb`. Leave it out or pass null to have a dark or light colour picked for contrast. Ignored without a secondary colour.",
    examples: ["#3b2f00"],
  }),
  backgroundColor: hexColorSchema.nullable().optional().openapi({
    description:
      "The background colour of the pages' own surfaces, such as the form, cards, the top bar and the footer, in both light and dark mode, as `#rrggbb` or `#rgb`. Leave it out or pass null to keep the pages' own.",
    examples: ["#fffdf7"],
  }),
  backgroundTextColor: hexColorSchema.nullable().optional().openapi({
    description:
      "The colour of text on the background colour, as `#rrggbb` or `#rgb`. Leave it out or pass null to have a dark or light colour picked for contrast. Ignored without a background colour.",
    examples: ["#1f2937"],
  }),
  cornerRadius: z
    .number()
    .int()
    .min(BRANDING_CORNER_RADIUS_MIN)
    .max(BRANDING_CORNER_RADIUS_MAX)
    .nullable()
    .optional()
    .openapi({
      description: `How rounded buttons, inputs and cards are, as a corner size in pixels: ${BRANDING_CORNER_RADIUS_MIN} for square corners, up to ${BRANDING_CORNER_RADIUS_MAX}. Leave it out or pass null for the default rounding (8).`,
      examples: [6],
    }),
  fontFamily: z
    .enum(BRANDING_FONT_IDS)
    .nullable()
    .optional()
    .openapi({
      description: `The font of the pages, from a fixed list of openly licensed fonts: ${BRANDING_FONT_IDS.map((id) => `\`${id}\``).join(", ")}. Leave it out or pass null for the default font.`,
      examples: ["inter"],
    }),
  supportEmail: z
    .string()
    .trim()
    .email()
    .max(254)
    .nullable()
    .optional()
    .openapi({
      description:
        "The email address your customers are pointed to with questions about the flow, instead of Recommand's support. Leave it out or pass null to show Recommand's support.",
      examples: ["support@acme.example"],
    }),
});

const updateRouteDescription = describeRoute({
  operationId: "updateBranding",
  summary: "Update Branding",
  description:
    "Replaces the name and colours your team shows its customers. The logo is uploaded separately. Requires a plan that includes branding and permission to manage the team.",
  tags: TAGS,
  responses: {
    ...describeSuccessResponse("The updated branding", z.object({ branding: brandingResponse })),
    ...describeErrorResponse(400, "Invalid request data"),
    ...describeErrorResponse(401, "Unauthorized"),
    ...describeErrorResponse(403, NOT_IN_PLAN),
  },
});

type UpdateContext = Context<
  AuthenticatedUserContext & AuthenticatedTeamContext,
  string,
  { in: { json: z.input<typeof updateBodySchema> }; out: { json: z.infer<typeof updateBodySchema> } }
>;

async function updateImplementation(c: UpdateContext) {
  try {
    const body = c.req.valid("json");
    const branding = await saveTeamBranding(c.var.team.id, {
      displayName: body.displayName,
      primaryColor: body.primaryColor,
      primaryTextColor: body.primaryTextColor ?? null,
      secondaryColor: body.secondaryColor ?? null,
      secondaryTextColor: body.secondaryTextColor ?? null,
      backgroundColor: body.backgroundColor ?? null,
      backgroundTextColor: body.backgroundTextColor ?? null,
      cornerRadius: body.cornerRadius ?? null,
      fontFamily: body.fontFamily ?? null,
      supportEmail: body.supportEmail ?? null,
    });
    return c.json(actionSuccess({ branding }));
  } catch (error) {
    console.error(error);
    return c.json(actionFailure("Could not save branding"), 500);
  }
}

const _updateMinimal = server.put(
  "/branding",
  requireTeamAccess(),
  requirePermission("core.team.manage"),
  requireBrandingEntitlement(),
  updateRouteDescription,
  zodValidator("json", updateBodySchema),
  updateImplementation
);

const _update = server.put(
  "/:teamId/branding",
  requireTeamAccess(),
  requirePermission("core.team.manage"),
  requireBrandingEntitlement(),
  describeRoute({ hide: true }),
  zodValidator("param", teamIdParamSchema),
  zodValidator("json", updateBodySchema),
  updateImplementation
);

// Upload logo

const uploadLogoRouteDescription = describeRoute({
  operationId: "uploadBrandingLogo",
  summary: "Upload Branding Logo",
  description:
    "Sets the logo your team shows its customers, replacing any previous one. Send it as `multipart/form-data` in the `logo` field: PNG, JPEG, WebP or SVG, up to 2 MB. PNG, JPEG and WebP are resized to fit 1024 × 256 pixels and stored as WebP; SVG is stored as it is. A wide logo, such as a wordmark, works best.",
  tags: TAGS,
  requestBody: {
    content: {
      "multipart/form-data": {
        schema: {
          type: "object",
          properties: { logo: { type: "string", format: "binary", description: "The logo file." } },
          required: ["logo"],
        },
      },
    },
  },
  responses: {
    ...describeSuccessResponse("The updated branding", z.object({ branding: brandingResponse })),
    ...describeErrorResponse(400, "No logo, an unsupported file type, a file over 2 MB, or logo upload not available"),
    ...describeErrorResponse(401, "Unauthorized"),
    ...describeErrorResponse(403, NOT_IN_PLAN),
  },
});

async function uploadLogoImplementation(c: BrandingContext) {
  if (!isBrandingLogoEnabled()) {
    return c.json(actionFailure("Logo upload is not available"), 400);
  }
  try {
    const body = await c.req.parseBody();
    const file = body["logo"];
    if (!(file instanceof File)) {
      return c.json(actionFailure("No logo file provided in the `logo` field"), 400);
    }
    if (!(BRANDING_LOGO_TYPES as readonly string[]).includes(file.type)) {
      return c.json(actionFailure("Unsupported file type. Use PNG, JPEG, WebP or SVG"), 400);
    }
    if (file.size > BRANDING_LOGO_MAX_BYTES) {
      return c.json(actionFailure("The logo is larger than 2 MB"), 400);
    }
    const branding = await saveTeamBrandingLogo(c.var.team.id, {
      data: await file.arrayBuffer(),
      type: file.type,
    });
    return c.json(actionSuccess({ branding }));
  } catch (error) {
    console.error(error);
    return c.json(actionFailure("Could not save the logo"), 500);
  }
}

const _uploadLogoMinimal = server.post(
  "/branding/logo",
  requireTeamAccess(),
  requirePermission("core.team.manage"),
  requireBrandingEntitlement(),
  uploadLogoRouteDescription,
  uploadLogoImplementation
);

const _uploadLogo = server.post(
  "/:teamId/branding/logo",
  requireTeamAccess(),
  requirePermission("core.team.manage"),
  requireBrandingEntitlement(),
  describeRoute({ hide: true }),
  zodValidator("param", teamIdParamSchema),
  uploadLogoImplementation
);

// Remove logo

const removeLogoRouteDescription = describeRoute({
  operationId: "deleteBrandingLogo",
  summary: "Delete Branding Logo",
  description:
    "Removes the logo your team shows its customers. Allowed without branding in the plan, so a team can always clear it.",
  tags: TAGS,
  responses: {
    ...describeSuccessResponse("The updated branding", z.object({ branding: brandingResponse })),
    ...describeErrorResponse(401, "Unauthorized"),
  },
});

async function removeLogoImplementation(c: BrandingContext) {
  try {
    const branding = await removeTeamBrandingLogo(c.var.team.id);
    return c.json(actionSuccess({ branding }));
  } catch (error) {
    console.error(error);
    return c.json(actionFailure("Could not remove the logo"), 500);
  }
}

const _removeLogoMinimal = server.delete(
  "/branding/logo",
  requireTeamAccess(),
  requirePermission("core.team.manage"),
  removeLogoRouteDescription,
  removeLogoImplementation
);

const _removeLogo = server.delete(
  "/:teamId/branding/logo",
  requireTeamAccess(),
  requirePermission("core.team.manage"),
  describeRoute({ hide: true }),
  zodValidator("param", teamIdParamSchema),
  removeLogoImplementation
);

export type BrandingApi =
  | typeof _getMinimal
  | typeof _get
  | typeof _updateMinimal
  | typeof _update
  | typeof _uploadLogoMinimal
  | typeof _uploadLogo
  | typeof _removeLogoMinimal
  | typeof _removeLogo;

export default server;
