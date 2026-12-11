import { LoginForm } from "./login-form";

export default function LoginPage() {
  return (
    <main className="grid min-h-screen md:grid-cols-2">
      <section className="relative hidden flex-col justify-between overflow-hidden bg-brand p-10 text-paper md:flex">
        <div className="flex items-center gap-2.5">
          <span className="inline-block h-3 w-3 rounded-full bg-paper" />
          <span className="text-[10px] font-bold uppercase tracking-[.22em]">Propagandistan</span>
        </div>
        <div aria-hidden className="absolute -right-24 top-24 h-80 w-80 rounded-full bg-ink" />
        <h1 className="relative font-slogan text-[7rem] uppercase leading-[.84]">
          Stop<br />renting<br />attention<span className="text-ink">.</span>
        </h1>
        <p className="relative text-[10px] font-bold uppercase tracking-[.2em] text-paper/75">hrmorganic · content planner</p>
      </section>
      <section className="flex flex-col justify-center gap-8 p-8 md:p-16">
        <div>
          <p className="pg-meta mb-3">hrmorganic planner</p>
          <h2 className="pg-h1">Sign in<span className="text-brand">.</span></h2>
        </div>
        <LoginForm />
      </section>
    </main>
  );
}
