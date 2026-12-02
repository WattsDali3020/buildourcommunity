// Minimal page shell for /map (Auditor finding 2): no site Header (wallet-gated nav links) and no site Footer
// (token / SPV / escrow text). Only a plain title strip and the page-level disclaimer. Pure markup, testable with renderToStaticMarkup.
import type { ReactNode } from "react";

export const SHELL_COPY = {
  site: "Build Our Community",
  footer: "Educational. Proposed design, not live, not an offer. Data: U.S. Census Bureau public files; not endorsed by the Census Bureau.",
} as const;

export function MapShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col" data-testid="map-shell">
      <header className="border-b">
        <div className="mx-auto px-5 md:px-10 py-2 md:py-3" style={{ maxWidth: "1200px" }}>
          <span className="font-serif text-lg">{SHELL_COPY.site}</span>
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t">
        <p className="mx-auto px-5 md:px-10 py-4 text-xs text-muted-foreground" style={{ maxWidth: "1200px" }}>{SHELL_COPY.footer}</p>
      </footer>
    </div>
  );
}
