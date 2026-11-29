import { FileText } from "lucide-react";
import { SectionCard } from "../../lib/cells";
import { useAuth } from "../../lib/auth";
import { can } from "../../lib/permissions";
import { useRefData } from "../../lib/data";
import DocumentTiles, { type StagedDocument } from "../DocumentTiles";
import type { LoadDocumentItem } from "../../lib/api";

/**
 * The load's paperwork, as a numbered section of the load form.
 *
 * Three documents decide whether a load gets paid: the rate confirmation the
 * broker tendered it with, the bill of lading signed at the pickup, and the
 * proof of delivery signed at the drop. The fourth tile is the catch-all for
 * lumper receipts and scale tickets.
 *
 * Everything below the section header is DocumentTiles, which expenses and
 * maintenance visits use too. What stays here is only what is specific to a
 * load: the section chrome, the permission key, and what the four kinds are
 * called.
 */

export type { StagedDocument };

/** What dispatchers actually call them. */
const TYPE_LABELS: Record<string, string> = {
  rate_confirmation: "Rate Confirmation",
  bol:               "Bill of Lading",
  pod:               "Proof of Delivery",
  other:             "Other",
};

const TYPE_HINTS: Record<string, string> = {
  rate_confirmation: "RC — what the load was booked against",
  bol:               "BOL — signed at pickup",
  pod:               "POD — signed at delivery",
  other:             "Lumper receipts, scale tickets, anything else",
};

const FALLBACK_TYPES = ["rate_confirmation", "bol", "pod", "other"];

type Props = {
  sectionNumber?: number;
} & (
  | {
      /** Booking page: files are held here until the load exists. */
      mode: "staged";
      staged: StagedDocument[];
      onStagedChange: (next: StagedDocument[]) => void;
    }
  | {
      /** Load page: every change goes straight to the API. */
      mode: "live";
      loadId: number;
      documents: LoadDocumentItem[];
      /** Refetch the load — the section does not hold its own copy. */
      onChanged: () => void;
    }
);

export default function DocumentsSection(props: Props) {
  const { sectionNumber = 8 } = props;
  const { user } = useAuth();
  const { data: ref } = useRefData();

  const types = ref?.loadDocumentTypes ?? FALLBACK_TYPES;
  const total = props.mode === "staged" ? props.staged.length : props.documents.length;

  return (
    <SectionCard
      n={sectionNumber}
      color="#a855f7"
      title="Documents"
      icon={FileText}
      meta={total ? <span className="text-xs font-mono text-muted-foreground">{total}</span> : undefined}
      collapsible
    >
      {props.mode === "staged" ? (
        <DocumentTiles
          scope="load"
          mode="staged"
          types={types}
          labels={TYPE_LABELS}
          hints={TYPE_HINTS}
          editable={can(user, "loads.upload_documents")}
          staged={props.staged}
          onStagedChange={props.onStagedChange}
        />
      ) : (
        <DocumentTiles
          scope="load"
          mode="live"
          types={types}
          labels={TYPE_LABELS}
          hints={TYPE_HINTS}
          editable={can(user, "loads.upload_documents")}
          parentId={props.loadId}
          documents={props.documents}
          onChanged={props.onChanged}
        />
      )}
    </SectionCard>
  );
}
