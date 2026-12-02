import { QueueTable } from "#app/components/dashboard/queue-table.tsx";

export function QueueTab() {
  return (
    <section>
      <h2 className="heading-section mb-4">Review queue</h2>
      <QueueTable />
    </section>
  );
}
