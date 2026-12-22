import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible";
import { ChevronRightIcon } from "lucide-react";

/** What a section is written as (its spec, its HTML), closed until asked for. */
export const SourceDisclosure = ({ label, source }: { label: string; source: string }) => (
  <Collapsible>
    <CollapsibleTrigger className="group flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
      <ChevronRightIcon className="size-3.5 transition-transform group-data-panel-open:rotate-90" />
      {label}
    </CollapsibleTrigger>
    <CollapsibleContent>
      <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs">
        {source}
      </pre>
    </CollapsibleContent>
  </Collapsible>
);
