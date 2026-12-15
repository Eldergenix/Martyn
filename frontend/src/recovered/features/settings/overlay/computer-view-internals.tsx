export function SettingsGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="sand-settings-group"><h3>{title}</h3>{children}</section>;
}
