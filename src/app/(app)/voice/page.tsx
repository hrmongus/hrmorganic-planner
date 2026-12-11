import { requireUser } from "@/lib/auth/user";
import { DEFAULT_STYLE, getStyle } from "@/lib/copywriter";
import { VoiceEditor } from "./voice-editor";

export default async function VoicePage() {
  await requireUser();
  const { style, custom } = await getStyle();
  return (
    <div className="flex max-w-4xl flex-col gap-5">
      <div>
        <p className="pg-meta mb-1">How the AI writes titles + captions</p>
        <h1 className="pg-h1">Voice<span className="text-brand">.</span></h1>
      </div>
      <div className="grid gap-4 border-2 border-ink bg-paper-2 p-4 text-sm leading-relaxed sm:grid-cols-2">
        <p><b>Rules.</b> The AI follows this text on every draft. Write it like you&apos;d brief a person. Change anything.</p>
        <p><b>It also learns from you.</b> Every draft copies the voice of your last 8 scheduled or posted videos, after your edits. Fix a draft before scheduling and the next one gets closer.</p>
      </div>
      <VoiceEditor initial={style} fallback={DEFAULT_STYLE} custom={custom} />
    </div>
  );
}
