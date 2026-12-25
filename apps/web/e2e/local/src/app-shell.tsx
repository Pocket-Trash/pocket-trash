/**
 * Stands in for the app shell, which needs authentication and theme
 * providers the harness doesn't run.
 *
 * @param props - Shell properties.
 * @param props.children - The page.
 * @returns The page.
 */
export function AppShell({
  children,
}: {
  /** The page. */
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
