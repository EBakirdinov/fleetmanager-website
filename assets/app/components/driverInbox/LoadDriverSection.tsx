import { MessageSquare } from "lucide-react";
import { SectionCard } from "../../lib/cells";
import OfficeThread from "./OfficeThread";
import DriverReportsPanel from "./DriverReportsPanel";

/**
 * The load page's view of the Driver Portal: the conversation with the
 * load's driver about this load, and the reports filed on it.
 */
export default function LoadDriverSection({ sectionNumber, loadId, driverId }: {
  sectionNumber: number;
  loadId: number;
  driverId: number | null;
}) {
  return (
    <SectionCard n={sectionNumber} color="#0ea5e9" title="Driver Messages & Reports" icon={MessageSquare} collapsible>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="flex flex-col">
          <p className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground mb-2">Messages</p>
          {driverId
            ? <OfficeThread className="h-80" driverId={driverId} loadId={loadId} />
            : <p className="text-xs text-muted-foreground">Assign a driver to message them about this load.</p>}
        </div>
        <div>
          <p className="text-[10px] font-mono uppercase tracking-widest text-muted-foreground mb-2">Reports</p>
          <DriverReportsPanel loadId={loadId} showFilters={false} emptyText="The driver has not filed anything on this load." />
        </div>
      </div>
    </SectionCard>
  );
}
