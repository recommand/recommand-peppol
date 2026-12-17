import { PageTemplate } from "@core/components/page-template";
import { Tabs, TabsList, TabsTrigger } from "@core/components/ui/tabs";
import { useTranslation } from "@core/hooks/use-translation";
import { VerifyRecipient } from "@peppol/components/network-tools/verify-recipient";
import { useSearchParams } from "react-router-dom";

const TABS = ["verify"] as const;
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
            </TabsList>
          </div>
        </Tabs>
        {tab === "verify" && <VerifyRecipient />}
      </div>
    </PageTemplate>
  );
}
