import { PageTemplate } from "@core/components/page-template";
import { SectionCard } from "@core/components/section-card";
import { AsyncButton } from "@core/components/async-button";
import { Alert, AlertDescription, AlertTitle } from "@core/components/ui/alert";
import { Button, ButtonLink } from "@core/components/ui/button";
import { Input } from "@core/components/ui/input";
import { Label } from "@core/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@core/components/ui/select";
import { Switch } from "@core/components/ui/switch";
import { toast } from "@core/components/ui/sonner";
import { useActiveTeam, useHasPermission } from "@core/hooks/user";
import { useTranslation } from "@core/hooks/use-translation";
import type { GetTeamEntitlements } from "@peppol/api/teams/get-team-entitlements";
import type { BrandingApi } from "@peppol/api/teams/branding";
import { BrandingPreview } from "@peppol/components/branding-preview";
import { PEPPOL_ENTITLEMENTS } from "@peppol/lib/entitlement-ids";
import {
  BRANDING_DISPLAY_NAME_MAX_LENGTH,
  BRANDING_LOGO_MAX_BYTES,
  BRANDING_CORNER_RADIUS_MAX,
  BRANDING_CORNER_RADIUS_MIN,
  DEFAULT_CORNER_RADIUS,
  BRANDING_FONTS,
  isBrandingFontId,
  type BrandingFontId,
  BRANDING_LOGO_TYPES,
  contrastRatio,
  MIN_NON_TEXT_CONTRAST,
  MIN_TEXT_CONTRAST,
  primaryOnPageContrast,
  normalizeHexColor,
  pickTextColor,
} from "@peppol/lib/branding";
import { rc } from "@recommand/lib/client";
import { stringifyActionFailure } from "@recommand/lib/utils";
import { Loader2, Palette, Upload, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";

const brandingClient = rc<BrandingApi>("v1");
const entitlementsClient = rc<GetTeamEntitlements>("v1");

const DEFAULT_PRIMARY_COLOR = "#1d4ed8";
const DEFAULT_SECONDARY_COLOR = "#f1f5f9";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Branding = {
  displayName: string | null;
  logoUrl: string | null;
  primaryColor: string | null;
  primaryTextColor: string | null;
  secondaryColor: string | null;
  secondaryTextColor: string | null;
  cornerRadius: number | null;
  fontFamily: BrandingFontId | null;
  supportEmail: string | null;
};

type Entitlement = { allowed: boolean; message: string | null; actionUrl: string | null };

type Form = {
  displayName: string;
  usePrimaryColor: boolean;
  primaryColor: string;
  customTextColor: boolean;
  primaryTextColor: string;
  useSecondaryColor: boolean;
  secondaryColor: string;
  customSecondaryTextColor: boolean;
  secondaryTextColor: string;
  /** In pixels; null keeps the theme's own rounding. */
  cornerRadius: number | null;
  fontFamily: BrandingFontId | null;
  supportEmail: string;
};

function toForm(branding: Branding): Form {
  return {
    displayName: branding.displayName ?? "",
    usePrimaryColor: branding.primaryColor !== null,
    primaryColor: branding.primaryColor ?? DEFAULT_PRIMARY_COLOR,
    customTextColor: branding.primaryTextColor !== null,
    primaryTextColor:
      branding.primaryTextColor ?? pickTextColor(branding.primaryColor ?? DEFAULT_PRIMARY_COLOR),
    useSecondaryColor: branding.secondaryColor !== null,
    secondaryColor: branding.secondaryColor ?? DEFAULT_SECONDARY_COLOR,
    customSecondaryTextColor: branding.secondaryTextColor !== null,
    secondaryTextColor:
      branding.secondaryTextColor ?? pickTextColor(branding.secondaryColor ?? DEFAULT_SECONDARY_COLOR),
    cornerRadius: branding.cornerRadius,
    fontFamily: branding.fontFamily,
    supportEmail: branding.supportEmail ?? "",
  };
}

function ColorField({
  id,
  label,
  value,
  onChange,
  disabled,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const normalized = normalizeHexColor(value);
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <Input
          type="color"
          aria-label={label}
          value={normalized ?? "#000000"}
          onChange={(event) => onChange(event.target.value)}
          className="h-10 w-16 p-1"
          disabled={disabled}
        />
        <Input
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="#1d4ed8"
          className="w-32 font-mono"
          aria-invalid={!normalized}
          disabled={disabled}
        />
      </div>
      {!normalized && <p className="text-xs text-destructive">{t`Enter a hex colour, such as #1d4ed8.`}</p>}
    </div>
  );
}

export default function BrandingPage() {
  const { t } = useTranslation();
  const activeTeam = useActiveTeam();
  const canManageTeam = useHasPermission("core.team.manage");
  const fileInput = useRef<HTMLInputElement>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [branding, setBranding] = useState<Branding | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [logoUploadAvailable, setLogoUploadAvailable] = useState(false);
  const [entitlement, setEntitlement] = useState<Entitlement | null>(null);
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const [isRemovingLogo, setIsRemovingLogo] = useState(false);

  const load = useCallback(async () => {
    if (!activeTeam?.id) return;
    setIsLoading(true);
    try {
      const [brandingResponse, entitlementsResponse] = await Promise.all([
        brandingClient[":teamId"]["branding"].$get({ param: { teamId: activeTeam.id } }),
        entitlementsClient[":teamId"].entitlements.$get({ param: { teamId: activeTeam.id } }),
      ]);
      const brandingJson = await brandingResponse.json();
      const entitlementsJson = await entitlementsResponse.json();
      if (!brandingJson.success) {
        throw new Error(stringifyActionFailure(brandingJson.errors));
      }
      setBranding(brandingJson.branding);
      setForm(toForm(brandingJson.branding));
      setLogoUploadAvailable(brandingJson.logoUploadAvailable);
      const found = entitlementsJson.success
        ? entitlementsJson.entitlements.find((candidate) => candidate.entitlementId === PEPPOL_ENTITLEMENTS.BRANDING)
        : undefined;
      setEntitlement(
        found
          ? { allowed: found.allowed, message: found.message, actionUrl: found.actionUrl }
          : { allowed: false, message: null, actionUrl: null }
      );
    } catch (error) {
      console.error("Error loading branding:", error);
      toast.error(t`Could not load branding`);
    } finally {
      setIsLoading(false);
    }
  }, [activeTeam?.id, t]);

  useEffect(() => {
    load();
  }, [load]);

  const canEdit = canManageTeam && entitlement?.allowed === true;

  const primaryColor = form?.usePrimaryColor ? normalizeHexColor(form.primaryColor) : null;
  const primaryTextColor = primaryColor && form?.customTextColor ? normalizeHexColor(form.primaryTextColor) : null;
  const secondaryColor = form?.useSecondaryColor ? normalizeHexColor(form.secondaryColor) : null;
  const secondaryTextColor =
    secondaryColor && form?.customSecondaryTextColor ? normalizeHexColor(form.secondaryTextColor) : null;
  const supportEmail = form?.supportEmail.trim() || null;
  const supportEmailValid = supportEmail === null || EMAIL.test(supportEmail);
  const colorsValid =
    !form ||
    ((!form.usePrimaryColor || primaryColor !== null) &&
      (!form.usePrimaryColor || !form.customTextColor || primaryTextColor !== null) &&
      (!form.useSecondaryColor || secondaryColor !== null) &&
      (!form.useSecondaryColor || !form.customSecondaryTextColor || secondaryTextColor !== null));
  const formValid = colorsValid && supportEmailValid;
  // Colours are used exactly as chosen, so the page warns where they contrast too
  // little instead of adjusting them. Text on buttons needs AA; an automatically
  // picked text colour always meets it.
  const textOnPrimary = primaryColor && primaryTextColor ? contrastRatio(primaryColor, primaryTextColor) : null;
  const textOnSecondary =
    secondaryColor && secondaryTextColor ? contrastRatio(secondaryColor, secondaryTextColor) : null;
  // Buttons, icons and links in the primary colour should stand out from what they
  // sit on: the theme's surfaces, and the secondary colour.
  const primaryOnPage = primaryColor ? primaryOnPageContrast(primaryColor, secondaryColor) : null;

  const handleSave = async () => {
    if (!activeTeam?.id || !form || !formValid) return;
    const response = await brandingClient[":teamId"]["branding"].$put({
      param: { teamId: activeTeam.id },
      json: {
        displayName: form.displayName.trim() || null,
        primaryColor,
        primaryTextColor,
        secondaryColor,
        secondaryTextColor,
        cornerRadius: form.cornerRadius,
        fontFamily: form.fontFamily,
        supportEmail,
      },
    });
    const json = await response.json();
    if (!json.success) {
      toast.error(stringifyActionFailure(json.errors));
      return;
    }
    setBranding(json.branding);
    setForm(toForm(json.branding));
    toast.success(t`Branding saved`);
  };

  const handleUploadLogo = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !activeTeam?.id) return;
    if (!(BRANDING_LOGO_TYPES as readonly string[]).includes(file.type)) {
      toast.error(t`Use a PNG, JPEG, WebP or SVG file.`);
      return;
    }
    if (file.size > BRANDING_LOGO_MAX_BYTES) {
      toast.error(t`The logo is larger than 2 MB.`);
      return;
    }
    setIsUploadingLogo(true);
    try {
      const formData = new FormData();
      formData.append("logo", file);
      const response = await fetch(`/api/v1/${activeTeam.id}/branding/logo`, {
        method: "POST",
        body: formData,
      });
      const json = await response.json();
      if (!json.success) {
        toast.error(stringifyActionFailure(json.errors));
        return;
      }
      setBranding((current) => (current ? { ...current, logoUrl: json.branding.logoUrl } : json.branding));
      toast.success(t`Logo uploaded`);
    } catch (error) {
      console.error("Error uploading logo:", error);
      toast.error(t`Could not upload the logo`);
    } finally {
      setIsUploadingLogo(false);
    }
  };

  const handleRemoveLogo = async () => {
    if (!activeTeam?.id) return;
    setIsRemovingLogo(true);
    try {
      const response = await brandingClient[":teamId"]["branding"].logo.$delete({
        param: { teamId: activeTeam.id },
      });
      const json = await response.json();
      if (!json.success) {
        toast.error(stringifyActionFailure(json.errors));
        return;
      }
      setBranding((current) => (current ? { ...current, logoUrl: null } : json.branding));
      toast.success(t`Logo removed`);
    } catch (error) {
      console.error("Error removing logo:", error);
      toast.error(t`Could not remove the logo`);
    } finally {
      setIsRemovingLogo(false);
    }
  };

  return (
    <PageTemplate
      breadcrumbs={[{ label: t`User Settings` }, { label: t`Branding` }]}
      description={t`Choose the name, logo and colours your customers see instead of Recommand's, for example while they verify a company for you.`}
    >
      {isLoading || !form || !branding ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t`Loading...`}
        </div>
      ) : (
        <div className="space-y-6">
          {entitlement && !entitlement.allowed && (
            <Alert>
              <Palette className="h-4 w-4" />
              <AlertTitle>{t`Branding is not included in your plan`}</AlertTitle>
              <AlertDescription>
                <p>
                  {entitlement.message ??
                    t`Upgrade your subscription to show your customers your own name, logo and colours.`}
                </p>
                {entitlement.actionUrl && (
                  <ButtonLink size="sm" className="mt-3" render={<Link to={entitlement.actionUrl} />}>
                    {t`View plans`}
                  </ButtonLink>
                )}
              </AlertDescription>
            </Alert>
          )}
          {entitlement?.allowed && !canManageTeam && (
            <Alert>
              <AlertDescription>{t`Only team managers can change the branding.`}</AlertDescription>
            </Alert>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-6">
              <SectionCard title={t`Name`} contentClassName="space-y-2 p-4">
                <Label htmlFor="branding-display-name">{t`Display name`}</Label>
                <Input
                  id="branding-display-name"
                  value={form.displayName}
                  maxLength={BRANDING_DISPLAY_NAME_MAX_LENGTH}
                  placeholder={activeTeam?.name ?? ""}
                  onChange={(event) => setForm({ ...form, displayName: event.target.value })}
                  disabled={!canEdit}
                />
                <p className="text-xs text-muted-foreground">
                  {t`Shown at the top of the page when there is no logo, and as the logo's alternative text.`}
                </p>
              </SectionCard>

              <SectionCard title={t`Logo`} contentClassName="space-y-3 p-4">
                <div className="flex h-16 items-center rounded-md border bg-background px-3">
                  {branding.logoUrl ? (
                    <img src={branding.logoUrl} alt={t`Logo`} className="h-12 max-w-full object-contain" />
                  ) : (
                    <span className="text-sm text-muted-foreground">{t`No logo`}</span>
                  )}
                </div>
                {logoUploadAvailable ? (
                  <>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!canEdit || isUploadingLogo}
                        onClick={() => fileInput.current?.click()}
                      >
                        {isUploadingLogo ? (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        ) : (
                          <Upload className="mr-2 h-4 w-4" />
                        )}
                        {branding.logoUrl ? t`Change logo` : t`Upload logo`}
                      </Button>
                      {branding.logoUrl && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={!canManageTeam || isRemovingLogo}
                          onClick={handleRemoveLogo}
                        >
                          {isRemovingLogo ? (
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          ) : (
                            <X className="mr-2 h-4 w-4" />
                          )}
                          {t`Remove`}
                        </Button>
                      )}
                    </div>
                    <input
                      ref={fileInput}
                      type="file"
                      accept={BRANDING_LOGO_TYPES.join(",")}
                      className="hidden"
                      onChange={handleUploadLogo}
                    />
                    <p className="text-xs text-muted-foreground">
                      {t`PNG, JPEG, WebP or SVG, up to 2 MB. A wide logo, such as a wordmark, works best.`}
                    </p>
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">{t`Logo upload is not available on this installation.`}</p>
                )}
              </SectionCard>

              <SectionCard title={t`Colours`} contentClassName="space-y-4 p-4">
                <div className="flex items-center justify-between gap-4">
                  <Label htmlFor="branding-use-primary">{t`Use your own primary colour`}</Label>
                  <Switch
                    id="branding-use-primary"
                    checked={form.usePrimaryColor}
                    onCheckedChange={(checked) => setForm({ ...form, usePrimaryColor: checked })}
                    disabled={!canEdit}
                  />
                </div>
                {form.usePrimaryColor && (
                  <>
                    <ColorField
                      id="branding-primary-color"
                      label={t`Primary colour`}
                      value={form.primaryColor}
                      onChange={(value) => setForm({ ...form, primaryColor: value })}
                      disabled={!canEdit}
                    />
                    <p className="text-xs text-muted-foreground">
                      {t`Used exactly as chosen for buttons, links, focus rings and the progress of the steps.`}
                    </p>
                    {primaryOnPage !== null && primaryOnPage < MIN_NON_TEXT_CONTRAST && (
                      <p className="text-xs text-destructive">
                        {t`Buttons and links stand out little from the white or dark surfaces, or from the secondary colour (contrast ${primaryOnPage.toFixed(1)}:1). Aim for at least 3:1.`}
                      </p>
                    )}
                  </>
                )}

                {form.usePrimaryColor && (
                  <>
                    <div className="flex items-center justify-between gap-4 border-t pt-4">
                      <Label htmlFor="branding-custom-text">{t`Choose the text colour on the primary colour`}</Label>
                      <Switch
                        id="branding-custom-text"
                        checked={form.customTextColor}
                        onCheckedChange={(checked) =>
                          setForm({
                            ...form,
                            customTextColor: checked,
                            primaryTextColor:
                              checked && primaryColor ? pickTextColor(primaryColor) : form.primaryTextColor,
                          })
                        }
                        disabled={!canEdit}
                      />
                    </div>
                    {form.customTextColor ? (
                      <ColorField
                        id="branding-text-color"
                        label={t`Text colour on the primary colour`}
                        value={form.primaryTextColor}
                        onChange={(value) => setForm({ ...form, primaryTextColor: value })}
                        disabled={!canEdit}
                      />
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        {t`A dark or light text colour is picked automatically for contrast.`}
                      </p>
                    )}
                    {textOnPrimary !== null && textOnPrimary < MIN_TEXT_CONTRAST && (
                      <p className="text-xs text-destructive">
                        {t`The text colour has too little contrast with the primary colour (contrast ${textOnPrimary.toFixed(1)}:1), so text on buttons is hard to read. Aim for at least 4.5:1.`}
                      </p>
                    )}
                  </>
                )}

                <div className="flex items-center justify-between gap-4 border-t pt-4">
                  <Label htmlFor="branding-use-secondary">{t`Use your own secondary colour`}</Label>
                  <Switch
                    id="branding-use-secondary"
                    checked={form.useSecondaryColor}
                    onCheckedChange={(checked) => setForm({ ...form, useSecondaryColor: checked })}
                    disabled={!canEdit}
                  />
                </div>
                {form.useSecondaryColor && (
                  <>
                    <ColorField
                      id="branding-secondary-color"
                      label={t`Secondary colour`}
                      value={form.secondaryColor}
                      onChange={(value) => setForm({ ...form, secondaryColor: value })}
                      disabled={!canEdit}
                    />
                    <p className="text-xs text-muted-foreground">
                      {t`Used in light and dark mode for the summary beside the form, the background of the status page and notes. The form, cards, header and footer keep their own background.`}
                    </p>

                    <div className="flex items-center justify-between gap-4 border-t pt-4">
                      <Label htmlFor="branding-custom-secondary-text">{t`Choose the text colour on the secondary colour`}</Label>
                      <Switch
                        id="branding-custom-secondary-text"
                        checked={form.customSecondaryTextColor}
                        onCheckedChange={(checked) =>
                          setForm({
                            ...form,
                            customSecondaryTextColor: checked,
                            secondaryTextColor:
                              checked && secondaryColor ? pickTextColor(secondaryColor) : form.secondaryTextColor,
                          })
                        }
                        disabled={!canEdit}
                      />
                    </div>
                    {form.customSecondaryTextColor ? (
                      <ColorField
                        id="branding-secondary-text-color"
                        label={t`Text colour on the secondary colour`}
                        value={form.secondaryTextColor}
                        onChange={(value) => setForm({ ...form, secondaryTextColor: value })}
                        disabled={!canEdit}
                      />
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        {t`A dark or light text colour is picked automatically for contrast.`}
                      </p>
                    )}
                    {textOnSecondary !== null && textOnSecondary < MIN_TEXT_CONTRAST && (
                      <p className="text-xs text-destructive">
                        {t`The text colour has too little contrast with the secondary colour (contrast ${textOnSecondary.toFixed(1)}:1), so the summary is hard to read. Aim for at least 4.5:1.`}
                      </p>
                    )}
                  </>
                )}
              </SectionCard>

              <SectionCard title={t`Font`} contentClassName="space-y-2 p-4">
                <Label htmlFor="branding-font">{t`Font of the pages`}</Label>
                <Select
                  value={form.fontFamily ?? "default"}
                  onValueChange={(value) => setForm({ ...form, fontFamily: isBrandingFontId(value) ? value : null })}
                  disabled={!canEdit}
                >
                  <SelectTrigger id="branding-font" className="w-full sm:w-72">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="default">{t`Default font`}</SelectItem>
                    <SelectGroup>
                      <SelectLabel>{t`Sans-serif`}</SelectLabel>
                      {BRANDING_FONTS.filter((font) => font.category === "sans-serif").map((font) => (
                        <SelectItem key={font.id} value={font.id}>
                          {font.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                    <SelectGroup>
                      <SelectLabel>{t`Serif`}</SelectLabel>
                      {BRANDING_FONTS.filter((font) => font.category === "serif").map((font) => (
                        <SelectItem key={font.id} value={font.id}>
                          {font.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {t`Used for all text on the pages, including buttons and input fields. All fonts are openly licensed and served by us.`}
                </p>
              </SectionCard>

              <SectionCard title={t`Corners`} contentClassName="space-y-3 p-4">
                <p className="text-xs text-muted-foreground">
                  {t`How rounded buttons, input fields and cards are. Round elements, such as radio buttons, stay round.`}
                </p>
                <div className="flex items-center gap-4">
                  <span
                    aria-hidden
                    className="h-9 w-16 shrink-0 border-2 border-foreground/40 bg-muted"
                    style={{ borderRadius: `${form.cornerRadius ?? DEFAULT_CORNER_RADIUS}px` }}
                  />
                  <input
                    type="range"
                    aria-label={t`Corner rounding`}
                    min={BRANDING_CORNER_RADIUS_MIN}
                    max={BRANDING_CORNER_RADIUS_MAX}
                    step={1}
                    value={form.cornerRadius ?? DEFAULT_CORNER_RADIUS}
                    onChange={(event) => setForm({ ...form, cornerRadius: Number(event.target.value) })}
                    disabled={!canEdit}
                    className="flex-1 accent-primary disabled:opacity-50"
                  />
                  <span className="w-14 shrink-0 text-right text-sm tabular-nums">
                    {form.cornerRadius ?? DEFAULT_CORNER_RADIUS} px
                  </span>
                </div>
                <div className="flex items-center justify-between gap-4 text-xs text-muted-foreground">
                  <span>{form.cornerRadius === null ? t`Default rounding` : t`Square at 0, most rounded at ${BRANDING_CORNER_RADIUS_MAX} px.`}</span>
                  {form.cornerRadius !== null && canEdit && (
                    <Button variant="ghost" size="sm" onClick={() => setForm({ ...form, cornerRadius: null })}>
                      {t`Reset to default`}
                    </Button>
                  )}
                </div>
              </SectionCard>

              <SectionCard title={t`Support`} contentClassName="space-y-2 p-4">
                <Label htmlFor="branding-support-email">{t`Support email address`}</Label>
                <Input
                  id="branding-support-email"
                  type="email"
                  value={form.supportEmail}
                  placeholder="support@recommand.eu"
                  onChange={(event) => setForm({ ...form, supportEmail: event.target.value })}
                  aria-invalid={!supportEmailValid}
                  disabled={!canEdit}
                />
                {!supportEmailValid && <p className="text-xs text-destructive">{t`Enter an email address.`}</p>}
                <p className="text-xs text-muted-foreground">
                  {t`Where your customers can ask questions about the flow, shown in the footer and wherever the pages point to support. Leave it empty to point them to Recommand's support.`}
                </p>
              </SectionCard>

              {canEdit && (
                <AsyncButton onClick={handleSave} disabled={!formValid}>
                  {t`Save`}
                </AsyncButton>
              )}
            </div>

            {/* Beside the settings, the preview stays in view while they scroll, and
                scrolls on its own if it is taller than the window. */}
            <div className="lg:sticky lg:top-4 lg:max-h-[calc(100svh-2rem)] lg:self-start lg:overflow-y-auto">
              <SectionCard
                title={t`Preview`}
                description={t`How the company verification page looks with these settings.`}
                contentClassName="p-4"
              >
                <BrandingPreview
                  displayName={form.displayName.trim() || null}
                  logoUrl={branding.logoUrl}
                  primaryColor={primaryColor}
                  primaryTextColor={primaryTextColor}
                  secondaryColor={secondaryColor}
                  secondaryTextColor={secondaryTextColor}
                  cornerRadius={form.cornerRadius}
                  fontFamily={form.fontFamily}
                  supportEmail={supportEmail}
                />
              </SectionCard>
            </div>
          </div>
        </div>
      )}
    </PageTemplate>
  );
}
