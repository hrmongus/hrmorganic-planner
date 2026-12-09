"use client";

import { useActionState } from "react";
import { createApiKey, type KeyState } from "./actions";

export function CreateKeyForm({ siteUrl }: { siteUrl: string }) {
  const [state, action, pending] = useActionState<KeyState, FormData>(createApiKey, null);
  return (
    <div className="flex flex-col gap-3">
      <form action={action} className="flex gap-2">
        <input name="label" placeholder="Label, e.g. MacBook" className="rounded border px-3 py-1.5 text-sm" />
        <button disabled={pending} className="rounded bg-black px-3 py-1.5 text-sm text-white disabled:opacity-50">
          Generate key
        </button>
      </form>
      {state?.error && <p className="text-sm text-red-700">{state.error}</p>}
      {state?.key && (
        <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm">
          <p className="mb-2 font-medium">Copy it now. It won&apos;t be shown again.</p>
          <code className="block break-all rounded bg-white p-2">{state.key}</code>
          <p className="mb-1 mt-3">Connect Claude Code:</p>
          <code className="block break-all rounded bg-white p-2">
            claude mcp add --transport http hrmorganic {siteUrl}/api/mcp --header &quot;Authorization: Bearer {state.key}&quot;
          </code>
        </div>
      )}
    </div>
  );
}
