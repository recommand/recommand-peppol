import { Info } from "lucide-react";
import { usePlayground } from "@peppol/lib/client/playgrounds";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@core/components/ui/tooltip";
import { useTranslation } from "@core/hooks/use-translation";

export default function PlaygroundUI() {
  const { t } = useTranslation();
  const playground = usePlayground();

  if (!playground?.isPlayground) {
    return null;
  }

  const testNetworkText = playground.useTestNetwork
    ? t`This playground is connected to the Peppol test network.`
    : t`This playground is not connected to the Peppol test network.`;

  // A fixed yellow, the same in every theme and in dark mode: the banner warns
  // that this is not production, so it must not take on the brand's colours.
  return (
    <div className="absolute top-0 left-0 right-0 mx-auto z-50 w-fit h-fit py-1 px-2 rounded-b-sm bg-[oklch(89.46%_0.1231_93.95)] text-[oklch(26.91%_0.027_148.96)]">
      <div className="flex items-center justify-center gap-2">
        <p className="text-sm font-medium">
          {playground.useTestNetwork
            ? t`This is a Peppol Test Network playground environment`
            : t`This is a playground environment`}
        </p>
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger render={<Info className="w-4 h-4 cursor-pointer" />} />
            <TooltipContent className="max-w-sm">
              <p className="text-sm text-pretty">
                {t`A playground is used to test the Recommand API without affecting production data or communicating over the Peppol network. ${testNetworkText} You can switch to a production environment by clicking the team switcher in the top left.`}
              </p>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
    </div>
  );
}
