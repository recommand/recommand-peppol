import { PageTemplate } from "@core/components/page-template";
import { Tabs, TabsList, TabsTrigger } from "@core/components/ui/tabs";
import { useTranslation } from "@core/hooks/use-translation";
import { DirectorySearch } from "@peppol/components/network-tools/directory-search";
import { ValidateXml } from "@peppol/components/network-tools/validate-xml";
import { VerifyRecipient } from "@peppol/components/network-tools/verify-recipient";
import { useSearchParams } from "react-router-dom";

const TABS = ["verify", "directory", "validate"] as const;
type Tab = (typeof TABS)[number];

function parseTab(value: string | null): Tab {
  return TABS.includes(value as Tab) ? (value as Tab) : "verify";
}

export default function Page() {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = parseTab(searchParams.get("tab"));

  const description = {
    verify: t`Check whether a recipient can receive over Peppol before you send`,
    directory: t`Find a recipient's Peppol ID in the Peppol Directory`,
    validate: t`Run a document through the same validation as sending, without sending it`,
  }[tab];

  const setTab = (next: Tab) => {
    if (next === tab) return;
    setSearchParams(
      (params) => {
        const updated = new URLSearchParams(params);
        if (next === "verify") updated.delete("tab");
        else updated.set("tab", next);
        return updated;
      },
      { replace: true },
    );
  };

  return (
    <PageTemplate breadcrumbs={[{ label: t`Network tools` }]} description={description}>
      <div className="flex flex-col gap-6">
        <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)}>
          <div className="-mx-gutter max-md:overflow-x-auto max-md:[scrollbar-width:none]">
            <TabsList variant="line" className="w-max min-w-full justify-start px-gutter">
              <TabsTrigger value="verify" className="font-normal">
                {t`Verify recipient`}
              </TabsTrigger>
              <TabsTrigger value="directory" className="font-normal">
                {t`Directory search`}
              </TabsTrigger>
              <TabsTrigger value="validate" className="font-normal">
                {t`Validate XML`}
              </TabsTrigger>
            </TabsList>
          </div>
        </Tabs>
        {tab === "verify" && <VerifyRecipient />}
        {tab === "directory" && <DirectorySearch />}
        {tab === "validate" && <ValidateXml />}
      </div>
    </PageTemplate>
  );
}
