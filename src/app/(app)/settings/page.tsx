import { requireUser } from "@/lib/auth/user";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { CreateKeyForm } from "./create-key-form";
import { addAllowedUser, removeAllowedUser, revokeApiKey } from "./actions";

const fmt = (d: string | null) =>
  d ? new Date(d).toLocaleString("en-GB", { timeZone: env.timezone(), dateStyle: "medium", timeStyle: "short" }) : "—";

export default async function SettingsPage() {
  const user = await requireUser();
  const admin = createAdminClient();
  // key_hash is never selected.
  const keysQuery = admin
    .from("api_keys")
    .select("id, user_id, key_prefix, label, created_at, last_used_at, revoked_at, profiles(name, email)")
    .order("created_at", { ascending: false });
  const { data: keys } = user.isOwner ? await keysQuery : await keysQuery.eq("user_id", user.profileId);
  const { data: profiles } = user.isOwner
    ? await admin.from("profiles").select("id, email, name, user_id, created_at").order("created_at")
    : { data: null };

  return (
    <div className="flex max-w-3xl flex-col gap-10">
      <section className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold">MCP API keys</h2>
        <CreateKeyForm siteUrl={env.siteUrl()} />
        <table className="w-full text-left text-sm">
          <thead className="text-neutral-500">
            <tr><th>Key</th><th>Label</th>{user.isOwner && <th>User</th>}<th>Created</th><th>Last used</th><th /></tr>
          </thead>
          <tbody>
            {(keys ?? []).map((k) => {
              const owner = Array.isArray(k.profiles) ? k.profiles[0] : k.profiles;
              return (
                <tr key={k.id} className={k.revoked_at ? "text-neutral-400 line-through" : ""}>
                  <td className="font-mono">{k.key_prefix}…</td>
                  <td>{k.label}</td>
                  {user.isOwner && <td>{owner?.name}</td>}
                  <td>{fmt(k.created_at)}</td>
                  <td>{fmt(k.last_used_at)}</td>
                  <td>
                    {!k.revoked_at && (
                      <form action={revokeApiKey}>
                        <input type="hidden" name="id" value={k.id} />
                        <button className="text-red-700 underline">Revoke</button>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {user.isOwner && (
        <section className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">Allowlist (owner only)</h2>
          <form action={addAllowedUser} className="flex gap-2">
            <input name="email" type="email" required placeholder="editor@example.com" className="rounded border px-3 py-1.5 text-sm" />
            <input name="name" placeholder="Name" className="rounded border px-3 py-1.5 text-sm" />
            <button className="rounded bg-black px-3 py-1.5 text-sm text-white">Add</button>
          </form>
          <ul className="text-sm">
            {(profiles ?? []).map((p) => (
              <li key={p.id} className="flex items-center gap-3 py-1">
                <span>{p.name}</span>
                <span className="text-neutral-500">{p.email}</span>
                <span className="text-neutral-400">{p.user_id ? "has logged in" : "never logged in"}</span>
                {p.id !== user.profileId && (
                  <form action={removeAllowedUser} className="ml-auto">
                    <input type="hidden" name="id" value={p.id} />
                    <button className="text-red-700 underline">Remove</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
