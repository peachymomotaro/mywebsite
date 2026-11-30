import Link from "next/link";
import { NewTask, TaskList } from "@/components/pops/WorkViews";
import { getPopsDb } from "@/lib/pops/db";
import { listWork } from "@/lib/pops/lifecycle";
import { listProjects } from "@/lib/pops/projects-ideas";

export const metadata = { title: "Agent queue" };

export default async function AgentQueuePage({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  const { cursor } = await searchParams;
  const [{ tasks, nextCursor }, projects, preferences] = await Promise.all([
    listWork({ turn: "agent", cursor }),
    listProjects(),
    getPopsDb().popsPreferences.findUnique({ where: { id: 1 } }),
  ]);
  return <>
    <h1>Agent queue</h1>
    <NewTask projects={projects} />
    {tasks.length ? <TaskList tasks={tasks} projects={projects} autoEnabled={preferences?.autoGitHub} /> : <p className="pops-muted">No tasks awaiting agent work.</p>}
    {nextCursor && <Link href={`/pops/agent-queue?cursor=${nextCursor}`}>More tasks</Link>}
  </>;
}
