import { LoginForm } from "./login-form";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold">hrmorganic planner</h1>
        <p className="text-sm text-neutral-500">Sign in with a magic link.</p>
      </div>
      {error === "not_allowed" && (
        <p className="rounded bg-red-50 p-3 text-sm text-red-700">This account is not on the allowlist.</p>
      )}
      {error === "link" && (
        <p className="rounded bg-red-50 p-3 text-sm text-red-700">
          That link is invalid or expired. Open it in the same browser you requested it from, or request a new one.
        </p>
      )}
      <LoginForm />
    </main>
  );
}
