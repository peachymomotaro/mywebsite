import Link from "next/link";
import { PasskeyControl } from "@/components/pops/PasskeyControl";
import { getPasswordConfig } from "@/lib/pops/auth";
import { workAction } from "@/app/pops/work-actions";
import { CopyButton } from "@/components/pops/CopyButton";
import { WorkForm } from "@/components/pops/WorkForm";
import { getPopsDb } from "@/lib/pops/db";
import { listWork } from "@/lib/pops/lifecycle";
import { maintenancePrompt } from "@/lib/pops/work-prompt";

export const metadata = { title: "Settings" };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  const { cursor } = await searchParams;
  const [settings, previous] = await Promise.all([
    getPopsDb().popsPreferences.findUnique({ where: { id: 1 } }), listWork({ turn: "legacy", cursor }),
  ]);
  return <>
    <h1>Settings</h1>
    <ul className="pops-work-evidence">
      <li><Link href="/pops/connect">Agent connections</Link></li>
      <li><Link href="/pops/pipelines">Pipelines</Link></li>
      <li><Link href="/pops/playbook">Playbook</Link></li>
    </ul>
    <h2>Passkeys</h2>
    <p>Use your device passcode, Face ID or Touch ID to sign in.</p>
    {getPasswordConfig().kind !== "missing" && <PasskeyControl register />}
    <h2>Automatic execution</h2>
    <WorkForm action={workAction.bind(null, { action: "preferences" })} label="Save preference">
      <input type="hidden" name="setting" value="autoGitHub" />
      <label className="pops-check"><input type="checkbox" name="enabled" defaultChecked={settings?.autoGitHub} />
        Allow automatic checks of pull requests selected on individual tasks
      </label>
      {!process.env.CRON_SECRET && <p className="pops-muted">Automatic execution requires the server cron credential.</p>}
    </WorkForm>
    <h2>Maintenance</h2>
    <p>Copy this prompt into a connected agent when you want it to reconcile tasks and review agent ideas.</p>
    <CopyButton text={maintenancePrompt} label="Copy maintenance prompt" />
    {!!previous.tasks.length && <details className="pops-more" open={!!cursor}><summary>Tasks awaiting migration review</summary>
      <ul className="pops-work-list">{previous.tasks.map((task) => <li key={task.id}><Link href={`/pops/tasks/${task.id}`}>{task.title}</Link></li>)}</ul>
      {previous.nextCursor && <Link href={`/pops/settings?cursor=${previous.nextCursor}`}>More legacy tasks</Link>}
    </details>}
  </>;
}
