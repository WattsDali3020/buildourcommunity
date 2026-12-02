// Address-to-county box (9:25 PM scope). Uncontrolled input, nothing persisted; see lib/censusGeocoder.ts for the privacy rules.
import { useState } from "react";
import { GEOCODER_MESSAGES, GEOCODER_NOTICE, geocodeAddress, type Transport } from "@/lib/censusGeocoder";

/** findPlace: county-name search against the shipped index first ("Fulton County, Georgia"); no network call when it matches. */
export function AddressLookup({ onCounty, transport, findPlace }: { onCounty: (county: string, tract: string | null) => void; transport?: Transport; findPlace?: (text: string) => string | null }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <form className="text-sm" role="search" aria-label="Find your county from an address" data-testid="address-lookup" autoComplete="off"
      onSubmit={async (e) => {
        e.preventDefault();
        const input = (e.currentTarget.elements.namedItem("addr") as HTMLInputElement);
        setMsg(null);
        const named = findPlace?.(input.value) ?? null;
        if (named) { input.value = ""; onCounty(named, null); return; }
        setBusy(true);
        const r = await geocodeAddress(input.value, transport);
        setBusy(false);
        if (r.ok) { input.value = ""; onCounty(r.county, r.tract); } else setMsg(GEOCODER_MESSAGES[r.reason]);
      }}>
      <label htmlFor="addr" className="block">Or search a county name (for example, Fulton County, Georgia) or a street address</label>
      <div className="flex gap-2 mt-1">
        <input id="addr" name="addr" type="text" inputMode="text" autoComplete="off" spellCheck={false} className="border rounded px-2 py-1 bg-background min-w-0 flex-1 sm:w-80" aria-describedby="addr-note" />
        <button type="submit" className="px-3 py-1 rounded border bg-background" disabled={busy} data-testid="address-submit">{busy ? "Looking up\u2026" : "Find county"}</button>
      </div>
      <p id="addr-note" className="text-xs text-muted-foreground mt-1">{GEOCODER_NOTICE}</p>
      {msg && <p role="alert" className="text-xs mt-1" data-testid="address-error">{msg}</p>}
    </form>
  );
}
